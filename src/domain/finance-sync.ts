import { all, getSetting, one, run, setSetting, transaction, type Db } from '../db.ts';
import { CuanApiError, CuanTransportError, isShopWide, type RangeQuery } from '../cuan/api.ts';
import type { OrderFinance, Platform } from '../cuan/types.ts';
import type { Ctx } from './context.ts';
import { nowIso } from './context.ts';
import { shopCaps, withScope, type SyncOutcome } from './sync.ts';

const DAY_MS = 24 * 3600 * 1000;
const WINDOW_MS = 14 * DAY_MS;   // API allows at most 15 days per range
export const FIRST_MS = 90 * DAY_MS;
const OVERLAP_MS = 7 * DAY_MS;   // a payout or return can still change some days later
const MAX_ORDERS = 100;          // per run, so the reads leave room in the organisation's quota per minute
const MAX_PAGES = 500;
const MAX_FAILURES = 5;          // in a row, then the platform itself is taken to be down

export function scopeFinance(platform: Platform, shopId: string): string {
  return `finance:${platform}:${shopId}`;
}

export function scopeReturns(platform: Platform, shopId: string): string {
  return `returns:${platform}:${shopId}`;
}

/** Reads what the platform says about the money of orders, and its payouts. */
export async function syncFinance(ctx: Ctx, platform: Platform, shopId: string): Promise<SyncOutcome> {
  if (!shopCaps(ctx.db, platform, shopId).has('finance')) return 'disabled';
  return withScope(ctx, scopeFinance(platform, shopId), async () => {
    // One part that fails does not hold back the other, but the run still counts as failed.
    let failure: unknown = null;
    await syncOrderFinance(ctx, platform, shopId).catch((error: unknown) => { failure = error; });
    await readRanges(ctx, `payouts_read:${platform}:${shopId}`, async (from, to, cursor) => {
      const page = await ctx.api.listPayouts(range(platform, shopId, from, to, cursor));
      transaction(ctx.db, () => {
        for (const p of page.payouts) {
          run(ctx.db, `INSERT INTO payouts (platform, shop_id, payout_id, status, amount, currency, at) VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (platform, shop_id, payout_id) DO UPDATE SET amount = excluded.amount, currency = excluded.currency,
              -- A range without the last step of a payout says "processing" again, and one without its first step gives a later time.
              status = CASE WHEN excluded.status = 'processing' THEN payouts.status ELSE excluded.status END,
              at = CASE WHEN unixepoch(payouts.at) < unixepoch(excluded.at) THEN payouts.at ELSE excluded.at END`,
          platform, shopId, p.payoutId, p.status, p.amount.amount, p.amount.currency, p.at);
        }
      });
      return page.nextCursor;
    }, { key: `payouts_open_read:${platform}:${shopId}`, oldest: () => oldestOpenPayout(ctx.db, platform, shopId) });
    if (failure !== null) throw failure;
  });
}

export async function syncReturns(ctx: Ctx, platform: Platform, shopId: string): Promise<SyncOutcome> {
  if (!shopCaps(ctx.db, platform, shopId).has('returns')) return 'disabled';
  return withScope(ctx, scopeReturns(platform, shopId), () => readRanges(ctx, `returns_read:${platform}:${shopId}`, async (from, to, cursor) => {
    const page = await ctx.api.listReturns(range(platform, shopId, from, to, cursor));
    transaction(ctx.db, () => {
      for (const r of page.returns) {
        run(ctx.db, `INSERT INTO returns (platform, shop_id, return_id, order_id, status, platform_status, reason, refund_amount, currency, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (platform, shop_id, return_id) DO UPDATE SET order_id = excluded.order_id, status = excluded.status,
            platform_status = excluded.platform_status, reason = excluded.reason, refund_amount = excluded.refund_amount,
            currency = excluded.currency, created_at = excluded.created_at, updated_at = excluded.updated_at`,
        platform, shopId, r.returnId, r.orderId, r.status, r.platformStatus, r.reason?.slice(0, 300) ?? null,
        r.refund?.amount ?? null, r.refund?.currency ?? null, r.createdAt, r.updatedAt);
      }
    });
    return page.nextCursor;
  }));
}

// ---- money of one order -----------------------------------------------------

/** Remembers when an order had no money data, so it is asked again after a day and not in every run. */
const missingKey = (platform: Platform, shopId: string, orderId: string) => `finance_missing:${platform}:${shopId}:${orderId}`;

/** Orders whose money must be read now, newest first. Each read order drops out for a day, so older ones get their turn. */
export function ordersToRead(ctx: Ctx, platform: Platform, shopId: string, limit = MAX_ORDERS): string[] {
  const dayAgo = new Date(ctx.clock().getTime() - DAY_MS).toISOString();
  return all<{ order_id: string }>(ctx.db, `SELECT o.order_id FROM orders o
    LEFT JOIN order_finance f ON f.platform = o.platform AND f.shop_id = o.shop_id AND f.order_id = o.order_id
    LEFT JOIN settings missing ON missing.key = ? || o.order_id
    WHERE o.platform = ? AND o.shop_id = ?
      AND (o.status IN ('shipped', 'completed') OR (o.status = 'cancelled' AND f.order_id IS NOT NULL))
      AND (missing.value IS NULL OR missing.value <= ?)
      AND (f.order_id IS NULL OR (f.state = 'unsettled' AND o.status <> 'cancelled' AND f.synced_at <= ?)
        OR ((f.state = 'settled' OR o.status = 'cancelled') AND julianday(COALESCE(o.source_updated_at, o.synced_at)) > julianday(f.synced_at)))
    ORDER BY COALESCE(o.created_at, o.source_updated_at, o.synced_at) DESC, o.order_id LIMIT ?`,
  missingKey(platform, shopId, ''), platform, shopId, dayAgo, dayAgo, limit).map((r) => r.order_id);
}

/** One order that cannot be read does not hold back the others, but the run still counts as failed. */
async function syncOrderFinance(ctx: Ctx, platform: Platform, shopId: string): Promise<void> {
  let failure: unknown = null;
  let failures = 0;
  const unanswered: string[] = [];
  const later = (orderId: string) => setSetting(ctx.db, missingKey(platform, shopId, orderId), nowIso(ctx));
  // Without any answer it can be the order or the connection. Another order that is answered tells which.
  const answered = () => { failures = 0; unanswered.splice(0).forEach(later); };
  for (const orderId of ordersToRead(ctx, platform, shopId)) {
    try {
      const finance = await ctx.api.getOrderFinance(platform, shopId, orderId);
      transaction(ctx.db, () => storeFinance(ctx, platform, shopId, orderId, finance));
      answered();
    } catch (error) {
      if (isShopWide(error)) throw error;
      if (error instanceof CuanTransportError) unanswered.push(orderId);
      // An order without an answer that can be used waits a day. Otherwise it would block every older order forever.
      else later(orderId);
      if (error instanceof CuanApiError && error.code === 'ORDER_NOT_FOUND') {
        answered();
        continue;
      }
      failure ??= error;
      if (++failures >= MAX_FAILURES) break;
    }
  }
  if (failure !== null) throw failure;
}

function storeFinance(ctx: Ctx, platform: Platform, shopId: string, orderId: string, finance: OrderFinance): void {
  const db = ctx.db;
  run(db, `INSERT INTO order_finance (platform, shop_id, order_id, state, settled_at, currency, net_amount, refund_amount, synced_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (platform, shop_id, order_id) DO UPDATE SET state = excluded.state, settled_at = excluded.settled_at, currency = excluded.currency,
      net_amount = excluded.net_amount, refund_amount = excluded.refund_amount, synced_at = excluded.synced_at`,
  platform, shopId, orderId, finance.state, finance.settledAt, finance.net.currency, finance.net.amount, finance.refund?.amount ?? null, nowIso(ctx));
  const fees = new Map<string, string>();
  for (const { type, amount: { amount } } of finance.fees) {
    const before = fees.get(type);
    fees.set(type, before === undefined ? amount : addDecimals(before, amount));
  }
  run(db, 'DELETE FROM order_fees WHERE platform = ? AND shop_id = ? AND order_id = ?', platform, shopId, orderId);
  for (const [type, amount] of fees) {
    run(db, 'INSERT INTO order_fees (platform, shop_id, order_id, type, amount) VALUES (?, ?, ?, ?, ?)', platform, shopId, orderId, type, amount);
  }
  run(db, 'DELETE FROM settings WHERE key = ?', missingKey(platform, shopId, orderId));
}

/** Rounded, so that 0.1 + 0.2 stays 0.3. */
function addDecimals(a: string, b: string): string {
  return String(Math.round((Number(a) + Number(b)) * 10_000) / 10_000);
}

// ---- lists over a time range ------------------------------------------------

export function range(platform: Platform, shopId: string, from: string, to: string, cursor: string | null): RangeQuery {
  return { platform, shopId, from, to, cursor, limit: 50 };
}

/** When the oldest payout still on its way was made. It can take longer than the overlap, and must not stay "processing" here. */
function oldestOpenPayout(db: Db, platform: Platform, shopId: string): number {
  const at = one<{ at: number | null }>(db, `SELECT MIN(unixepoch(at)) AS at FROM payouts
    WHERE platform = ? AND shop_id = ? AND status = 'processing'`, platform, shopId)?.at ?? null;
  return at === null ? Infinity : at * 1000;
}

type ReadPage = (from: string, to: string, cursor: string | null) => Promise<string | null>;

/**
 * Reads 90 days the first time, later from the last success with an overlap. After that, once a day, it reads on from the oldest row that
 * is still open (90 days at most); not in every run, because a row that never closes would make each one read 90 days. The two parts have
 * their own mark, moved only after every page was stored, so an old range that keeps failing never holds back the newest days.
 */
export async function readRanges(ctx: Ctx, markKey: string, readPage: ReadPage, open?: { key: string; oldest: () => number }): Promise<void> {
  const now = ctx.clock().getTime();
  const mark = readMark(ctx.db, markKey);
  const start = mark === null ? now - FIRST_MS : mark - OVERLAP_MS;
  await readSpan(start, now, readPage);
  setSetting(ctx.db, markKey, new Date(now).toISOString());
  if (!open || now - (readMark(ctx.db, open.key) ?? 0) < DAY_MS) return;
  await readSpan(Math.max(open.oldest(), now - FIRST_MS), start, readPage);
  setSetting(ctx.db, open.key, new Date(now).toISOString());
}

async function readSpan(start: number, end: number, readPage: ReadPage): Promise<void> {
  for (let from = start; from < end; from += WINDOW_MS) {
    const to = new Date(Math.min(from + WINDOW_MS, end)).toISOString();
    let cursor: string | null = null;
    for (let page = 0; ; page++) {
      if (page >= MAX_PAGES) throw new CuanApiError('TOO_MANY_PAGES', 0, false, 'TOO_MANY_PAGES');
      cursor = await readPage(new Date(from).toISOString(), to, cursor);
      if (cursor === null) break;
    }
  }
}

function readMark(db: Db, key: string): number | null {
  const value = getSetting(db, key);
  return value === null ? null : Date.parse(value);
}
