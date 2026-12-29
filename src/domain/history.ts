import { getSetting, one, setSetting, transaction, type Db } from '../db.ts';
import { CuanApiError, isShopWide } from '../cuan/api.ts';
import type { Order, OrderSummary, Platform } from '../cuan/types.ts';
import { logActivity, platformLabel, type Ctx } from './context.ts';
import { getSyncState, MAX_TRIES, recordOrder, shopCaps, unreadOrders, withScope, type SyncOutcome } from './sync.ts';

const DAY_MS = 24 * 3600 * 1000;
const WIB_MS = 7 * 3600 * 1000;
export const HISTORY_DAYS = 90;
const WINDOW_DAYS = 14;    // API allows at most 15 days per order query
const BASELINE_DAYS = 14;  // what the first catch-up reads
const MAX_DETAILS = 200;   // per run, so the load leaves room in the organisation's quota per minute
const MAX_LISTS = 300;

/** How far the load came. Everything updated between `to` and `start` is stored; `cursor` is the next page before `to`.
 * `tries` counts the failed reads of orders on this page. */
interface Progress { start: string; to: string; cursor: string | null; tries?: Record<string, number> }

export interface HistoryProgress { state: 'running' | 'done' | 'failed' | 'waiting'; doneDays: number; totalDays: number }

export function scopeHistory(platform: Platform, shopId: string): string {
  return `history:${platform}:${shopId}`;
}

function readProgress(db: Db, platform: Platform, shopId: string): Progress | null {
  const saved = getSetting(db, scopeHistory(platform, shopId));
  return saved === null ? null : JSON.parse(saved) as Progress;
}

const endOf = (p: Progress): number => Date.parse(p.start) - HISTORY_DAYS * DAY_MS;
const isDone = (p: Progress | null): boolean => p !== null && Date.parse(p.to) <= endOf(p);

/**
 * Loads the orders of the last 90 days for the reports, newest first, and reads older rows without prices again.
 * One call does a limited part; the next call goes on where it stopped, also after an error. It never moves the
 * cursor of the catch-up, and an order it finds first is marked as sold before the connection, so no stock moves.
 */
export async function loadHistory(ctx: Ctx, platform: Platform, shopId: string): Promise<SyncOutcome> {
  const db = ctx.db;
  if (!shopCaps(db, platform, shopId).has('orders')) return 'disabled';
  // Starts at the catch-up cursor: whatever changed after it belongs to the catch-up, which counts it in the stock.
  const caughtUp = getSetting(db, `cursor:${platform}:${shopId}`);
  if (caughtUp === null || getSetting(db, `baseline:${platform}:${shopId}`) !== '1') return 'disabled';
  const saved = readProgress(db, platform, shopId);
  if (isDone(saved)) return 'ok';

  return withScope(ctx, scopeHistory(platform, shopId), async () => {
    const save = (p: Progress) => setSetting(db, scopeHistory(platform, shopId), JSON.stringify(p));
    let progress: Progress = saved ?? { start: caughtUp, to: caughtUp, cursor: null };
    let details = 0;
    for (let lists = 0; lists < MAX_LISTS && !isDone(progress); lists++) {
      const from = new Date(Math.max(Date.parse(progress.to) - WINDOW_DAYS * DAY_MS, endOf(progress))).toISOString();
      const page = await ctx.api.listOrders({
        platform, shopId, updatedFrom: from, updatedTo: progress.to, cursor: progress.cursor, limit: 50,
      }).catch((error: unknown) => {
        // A cursor kept since an earlier run can be too old. The window then starts again; stored orders are skipped.
        if (progress.cursor !== null && error instanceof CuanApiError && error.status === 400) save({ ...progress, cursor: null });
        throw error;
      });

      const orders: Order[] = [];
      let full = false;
      let failure: unknown = null;
      const unread = new Set(unreadOrders(db, platform, shopId)); // the catch-up keeps trying these
      for (const summary of page.orders) {
        if (isStored(db, platform, shopId, summary) || unread.has(summary.orderId) || (progress.tries?.[summary.orderId] ?? 0) >= MAX_TRIES) continue;
        if (details >= MAX_DETAILS) { full = true; break; }
        details++;
        try {
          orders.push(await ctx.api.getOrder(platform, shopId, summary.orderId));
        } catch (error) {
          if (error instanceof CuanApiError && error.code === 'ORDER_NOT_FOUND') continue;
          failure = error;
          if (!isShopWide(error)) {
            const tries = (progress.tries?.[summary.orderId] ?? 0) + 1;
            progress = { ...progress, tries: { ...progress.tries, [summary.orderId]: tries } };
            if (tries === MAX_TRIES) logActivity(ctx, 'error', `Pesanan ${summary.orderId} di ${platformLabel(platform)} (${shopId}) tidak bisa dibaca dan dilewati dari riwayat laporan.`);
          }
          break;
        }
      }
      // What was read is kept in any case. A page that is not complete is listed again by the next run.
      if (!full && failure === null) {
        progress = page.nextCursor === null ? { start: progress.start, to: from, cursor: null } : { start: progress.start, to: progress.to, cursor: page.nextCursor };
      }
      transaction(db, () => {
        for (const order of orders) storeOrder(ctx, platform, shopId, order);
        save(progress);
      });
      if (failure !== null) throw failure;
      if (full) return;
    }
  });
}

function isStored(db: Db, platform: Platform, shopId: string, summary: OrderSummary): boolean {
  return one(db, "SELECT 1 FROM orders WHERE platform = ? AND shop_id = ? AND order_id = ? AND detail = '2' AND status = ?",
    platform, shopId, summary.orderId, summary.status) !== undefined;
}

function storeOrder(ctx: Ctx, platform: Platform, shopId: string, order: Order): void {
  const known = one(ctx.db, 'SELECT 1 FROM orders WHERE platform = ? AND shop_id = ? AND order_id = ?', platform, shopId, order.orderId) !== undefined;
  const connectedAt = getSetting(ctx.db, `baseline_at:${platform}:${shopId}`);
  // A new order is a sale the stock must count. Marking it as old here would lose it, so it is left to the catch-up.
  if (!known && connectedAt !== null && order.createdAt !== null && Date.parse(order.createdAt) >= Date.parse(connectedAt)) return;
  recordOrder(ctx, platform, shopId, order, !known);
}

/** How much of the 90 days is loaded, over the chosen shops together. */
export function historyProgress(db: Db, shops: Array<{ platform: Platform; shopId: string }>): HistoryProgress {
  let doneDays = 0;
  let totalDays = 0;
  let open = 0;
  const states = new Set<string>();
  for (const { platform, shopId } of shops) {
    if (!shopCaps(db, platform, shopId).has('orders')) continue;
    totalDays += HISTORY_DAYS;
    const progress = readProgress(db, platform, shopId);
    if (progress !== null) doneDays += Math.min(HISTORY_DAYS, Math.floor((Date.parse(progress.start) - Date.parse(progress.to)) / DAY_MS));
    if (isDone(progress)) continue;
    open++;
    states.add(getSyncState(db, scopeHistory(platform, shopId))?.state ?? 'idle');
  }
  const state = open === 0 ? 'done' : states.has('running') ? 'running' : states.has('failed') ? 'failed' : 'waiting';
  return { state, doneDays, totalDays };
}

/** First WIB day (YYYY-MM-DD) from which every chosen shop has all its orders, or null while one has none read yet. */
export function dataFrom(db: Db, shops: Array<{ platform: Platform; shopId: string }>): string | null {
  let latest: number | null = null;
  for (const { platform, shopId } of shops) {
    if (!shopCaps(db, platform, shopId).has('orders')) continue;
    const connectedAt = getSetting(db, `baseline_at:${platform}:${shopId}`);
    if (connectedAt === null) return null;
    const progress = readProgress(db, platform, shopId);
    const from = Math.min(Date.parse(connectedAt) - BASELINE_DAYS * DAY_MS, progress === null ? Infinity : Date.parse(progress.to));
    latest = Math.max(latest ?? from, from);
  }
  // The day the data starts in is only partly there, so the next one is the first complete day.
  return latest === null ? null : new Date(Math.ceil((latest + WIB_MS) / DAY_MS) * DAY_MS).toISOString().slice(0, 10);
}
