import { getSetting, one, run, setSetting, transaction } from '../db.ts';
import type { AffiliateOrder, Platform } from '../cuan/types.ts';
import type { Ctx } from './context.ts';
import { dailyMark, FIRST_MS, range, readRanges } from './finance-sync.ts';
import { shopCaps, withScope, type SyncOutcome } from './sync.ts';

export function scopeAffiliate(platform: Platform, shopId: string): string {
  return `affiliate:${platform}:${shopId}`;
}

/** The moment from which the stored rows are complete. */
export const affiliateFromKey = (platform: Platform, shopId: string) => `affiliate_from:${platform}:${shopId}`;

/** Reads the orders that came through affiliates: 90 days the first time, later the last days and, once a day, everything still open. */
export async function syncAffiliate(ctx: Ctx, platform: Platform, shopId: string): Promise<SyncOutcome> {
  if (!shopCaps(ctx.db, platform, shopId).has('affiliate')) return 'disabled';
  return withScope(ctx, scopeAffiliate(platform, shopId), async () => {
    const first = new Date(ctx.clock().getTime() - FIRST_MS).toISOString();
    let rows: AffiliateOrder[] = [];
    await readRanges(ctx, `affiliate_read:${platform}:${shopId}`, async (from, to, cursor) => {
      if (cursor === null) rows = [];
      const page = await ctx.api.listAffiliateOrders(range(platform, shopId, from, to, cursor));
      rows.push(...page.affiliateOrders);
      // Stored only once the range is complete: a failed page leaves the rows of before as they were.
      if (page.nextCursor === null) replaceRange(ctx, platform, shopId, from, to, rows);
      return page.nextCursor;
    }, oldestOpen(ctx, platform, shopId));
    if (getSetting(ctx.db, affiliateFromKey(platform, shopId)) === null) setSetting(ctx.db, affiliateFromKey(platform, shopId), first);
  });
}

/** One order can hold the same product twice without anything that tells the rows apart, so rows are replaced per range and not one by one. */
function replaceRange(ctx: Ctx, platform: Platform, shopId: string, from: string, to: string, rows: AffiliateOrder[]): void {
  // The API counts in whole seconds and leaves the end out.
  const seconds = (at: string) => Math.floor(Date.parse(at) / 1000);
  const [start, end] = [seconds(from), seconds(to)];
  transaction(ctx.db, () => {
    run(ctx.db, 'DELETE FROM affiliate_orders WHERE platform = ? AND shop_id = ? AND unixepoch(created_at) >= ? AND unixepoch(created_at) < ?', platform, shopId, start, end);
    for (const r of rows) {
      const at = seconds(r.createdAt);
      if (!(at >= start && at < end)) continue;
      // Two currencies in one row cannot be stored as one; the platforms never do this.
      const currency = r.sales?.currency ?? r.commission?.currency ?? null;
      run(ctx.db, `INSERT INTO affiliate_orders (platform, shop_id, order_id, product_id, variant_id, name, quantity, creator, status, sales_amount, commission_amount, currency, commission_state, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, platform, shopId, r.orderId, r.productId, r.variantId, r.name?.slice(0, 300) ?? null, r.quantity, r.creator?.slice(0, 120) ?? null,
      r.status, r.sales?.amount ?? null, r.commission?.currency === currency ? r.commission?.amount ?? null : null, currency, r.commissionState, r.createdAt);
    }
  });
}

/** A commission becomes final weeks after the order, so once a day the reading starts at the oldest order that is still open. */
function oldestOpen(ctx: Ctx, platform: Platform, shopId: string): number {
  if (!dailyMark(ctx, `affiliate_open_read:${platform}:${shopId}`)) return Infinity;
  const at = one<{ at: number | null }>(ctx.db, `SELECT MIN(unixepoch(created_at)) AS at FROM affiliate_orders
    WHERE platform = ? AND shop_id = ? AND status <> 'cancelled' AND commission_state = 'estimated'`, platform, shopId)?.at ?? null;
  return at === null ? Infinity : at * 1000;
}
