import { all, getSetting, one, run, setSetting, transaction, type Db } from '../db.ts';
import { CuanApiError, CuanTransportError, isShopWide } from '../cuan/api.ts';
import type { Capability, Order, OrderSummary, Platform, Shop, WebhookEventType } from '../cuan/types.ts';
import type { Ctx } from './context.ts';
import { logActivity, nowIso, platformLabel } from './context.ts';
import { itemKey, reconcileOrderStock, insertMovement, stockBaselineExists } from './stock.ts';
import { enqueueStockForSku } from './outbox.ts';

const WINDOW_MS = 14 * 24 * 3600 * 1000; // API allows at most 15 days per order query
const OVERLAP_MS = 5 * 60 * 1000;        // re-read a little before the last cursor
const MAX_PAGES = 500;
const DAY_MS = 24 * 3600 * 1000;
export const MAX_TRIES = 3;       // runs that ask for one order the platform cannot answer, before they go on without it
const MIN_FAILING_MS = 5 * 60 * 1000; // and for at least this long, so quick reloads during a short outage do not count
const MAX_FAILED = 20;            // failed reads after which a run stops asking
const MAX_RETRIES = 10;           // skipped orders tried again per run
const RETRY_BUDGET_MS = 30_000;   // and the time after which no new retry starts
const KEEP_UNREAD_MS = 30 * DAY_MS;
const GIVE_UP_TRIES = 100;        // so an order is not given up right after the server was off for a month
export const WEBHOOK_EVENTS: WebhookEventType[] = ['order.created', 'order.updated', 'order.cancelled'];

export type SyncOutcome = 'ok' | 'failed' | 'busy' | 'disabled';

export function scopeOrders(platform: Platform, shopId: string): string {
  return `orders:${platform}:${shopId}`;
}

export function scopeProducts(platform: Platform, shopId: string): string {
  return `products:${platform}:${shopId}`;
}

export function getSyncState(db: Db, scope: string) {
  return one<{ state: 'idle' | 'running' | 'ok' | 'failed'; last_run_at: string | null; last_ok_at: string | null; error_code: string | null }>(
    db, 'SELECT state, last_run_at, last_ok_at, error_code FROM sync_state WHERE scope = ?', scope);
}

/** Startup: a scope still marked running means the previous process stopped during it. */
export function recoverSyncStates(ctx: Ctx): void {
  run(ctx.db, `UPDATE sync_state SET state = 'failed', error_code = 'INTERRUPTED' WHERE state = 'running'`);
}

function setState(ctx: Ctx, scope: string, state: 'running' | 'ok' | 'failed', errorCode: string | null = null): void {
  const now = nowIso(ctx);
  run(ctx.db, `INSERT INTO sync_state (scope, state, last_run_at, last_ok_at, error_code) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (scope) DO UPDATE SET state = excluded.state, last_run_at = excluded.last_run_at,
      last_ok_at = COALESCE(excluded.last_ok_at, sync_state.last_ok_at), error_code = excluded.error_code`,
  scope, state, now, state === 'ok' ? now : null, errorCode);
}

/** Runs one job per scope at a time. Returns 'busy' when the same scope is already running here. */
export async function withScope(ctx: Ctx, scope: string, job: () => Promise<void>): Promise<SyncOutcome> {
  if (ctx.busy.has(scope)) return 'busy';
  ctx.busy.add(scope);
  setState(ctx, scope, 'running');
  try {
    await job();
    setState(ctx, scope, 'ok');
    return 'ok';
  } catch (error) {
    const code = error instanceof CuanApiError ? error.code : 'NETWORK';
    setState(ctx, scope, 'failed', code);
    logActivity(ctx, 'error', `Gagal memuat (${scope}): ${code}.`);
    return 'failed';
  } finally {
    ctx.busy.delete(scope);
  }
}

/** Reads the shop list, stores it, and registers the webhook when a public address is set. */
export async function connectShops(ctx: Ctx): Promise<SyncOutcome> {
  return withScope(ctx, 'shops', async () => {
    const shops = await ctx.api.listShops();
    transaction(ctx.db, () => {
      for (const shop of shops) upsertShop(ctx.db, shop);
      const keep = new Set(shops.map((s) => `${s.platform}|${s.shopId}`));
      for (const row of all<{ platform: Platform; shop_id: string }>(ctx.db, 'SELECT platform, shop_id FROM shops')) {
        if (!keep.has(`${row.platform}|${row.shop_id}`)) {
          run(ctx.db, 'DELETE FROM shops WHERE platform = ? AND shop_id = ?', row.platform, row.shop_id);
        }
      }
      logActivity(ctx, 'ok', `Daftar toko dimuat: ${shops.length} toko.`);
    });
    await ensureWebhook(ctx);
  });
}

function upsertShop(db: Db, shop: Shop): void {
  run(db, `INSERT INTO shops (platform, shop_id, capabilities) VALUES (?, ?, ?)
    ON CONFLICT (platform, shop_id) DO UPDATE SET capabilities = excluded.capabilities`,
  shop.platform, shop.shopId, shop.capabilities.join(','));
}

export function listShops(db: Db): Array<{ platform: Platform; shop_id: string; capabilities: string; label: string | null }> {
  return all(db, 'SELECT platform, shop_id, capabilities, label FROM shops ORDER BY platform, shop_id');
}

export function shopCaps(db: Db, platform: Platform, shopId: string): Set<Capability> {
  const row = one<{ capabilities: string }>(db, 'SELECT capabilities FROM shops WHERE platform = ? AND shop_id = ?', platform, shopId);
  return new Set((row?.capabilities ?? '').split(',').filter(Boolean) as Capability[]);
}

/**
 * Makes sure Cuan Insight posts to our address. The secret is shown only once, so it is stored
 * locally. If the stored secret is missing, the old webhook is deleted and a new one created.
 */
export async function ensureWebhook(ctx: Ctx): Promise<'ok' | 'disabled'> {
  const url = ctx.webhookUrl;
  if (url === null) return 'disabled';
  const hooks = await ctx.api.listWebhooks();
  const storedId = getSetting(ctx.db, 'webhook_id');
  const storedSecret = getSetting(ctx.db, 'webhook_secret');
  const storedUrl = getSetting(ctx.db, 'webhook_url');
  // A failing webhook is still retried by Cuan Insight; only a disabled one needs a new registration.
  const mine = hooks.find((h) => h.url === url && h.status !== 'disabled');
  if (mine && mine.id === storedId && storedSecret && storedUrl === url) return 'ok';

  for (const hook of hooks) {
    if (hook.id === storedId || hook.url === url) await ctx.api.deleteWebhook(hook.id);
  }
  const created = await ctx.api.createWebhook(url, WEBHOOK_EVENTS);
  transaction(ctx.db, () => {
    setSetting(ctx.db, 'webhook_id', created.webhook.id);
    setSetting(ctx.db, 'webhook_secret', created.secret);
    setSetting(ctx.db, 'webhook_url', url);
    logActivity(ctx, 'ok', 'Webhook pesanan didaftarkan ke alamat publik server ini.');
  });
  return 'ok';
}

/** Returns the stored webhook secret, or null before a webhook was registered. */
export function webhookSecret(db: Db): string | null {
  return getSetting(db, 'webhook_secret');
}

// ---- orders -----------------------------------------------------------------

/**
 * Catch-up for one shop. The first run is a baseline: existing orders (last 14 days) are recorded
 * and never move stock. Later runs read from the last cursor minus an overlap, in windows of at
 * most 14 days, so missed webhooks are found without any event. The cursor moves only after every
 * page and every detail was read, and the whole run commits in one transaction. One order that stays unreadable does not
 * hold back the others: it is kept in `unread_orders`, shown to the seller, and tried again in every run.
 */
export async function syncOrders(ctx: Ctx, platform: Platform, shopId: string): Promise<SyncOutcome> {
  if (!shopCaps(ctx.db, platform, shopId).has('orders')) return 'disabled';
  return withScope(ctx, scopeOrders(platform, shopId), async () => {
    const db = ctx.db;
    const nowMs = ctx.clock().getTime();
    const baselineKey = `baseline:${platform}:${shopId}`;
    const cursorKey = `cursor:${platform}:${shopId}`;
    const baselineDone = getSetting(db, baselineKey) === '1';
    const cursor = getSetting(db, cursorKey);
    const start = baselineDone && cursor !== null ? Date.parse(cursor) - OVERLAP_MS : nowMs - WINDOW_MS;

    const summaries = new Map<string, OrderSummary>();
    for (let from = start; from < nowMs; from += WINDOW_MS) {
      const to = Math.min(from + WINDOW_MS, nowMs);
      let pageCursor: string | null = null;
      for (let page = 0; ; page++) {
        if (page >= MAX_PAGES) throw new CuanApiError('TOO_MANY_PAGES', 0, false, 'TOO_MANY_PAGES');
        const answer = await ctx.api.listOrders({
          platform, shopId, updatedFrom: new Date(from).toISOString(), updatedTo: new Date(to).toISOString(),
          cursor: pageCursor, limit: 50,
        });
        for (const summary of answer.orders) summaries.set(summary.orderId, summary);
        if (answer.nextCursor === null) break;
        pageCursor = answer.nextCursor;
      }
    }

    const details: Order[] = [];
    const skipped: OrderSummary[] = [];
    // The run goes on after a failed order, so that several bad ones are counted together and not one after another.
    let failure: unknown = null;
    let failed = 0;
    for (const summary of [...summaries.values()].filter((s) => !baselineDone || !isUnchanged(db, platform, shopId, s))) {
      try {
        details.push(await ctx.api.getOrder(platform, shopId, summary.orderId));
      } catch (error) {
        if (isShopWide(error)) throw error;
        if (noteUnread(ctx, platform, shopId, summary.orderId, error, summary)) {
          skipped.push(summary);
          continue;
        }
        failure ??= error;
        if (++failed >= MAX_FAILED || error instanceof CuanTransportError) break; // a timeout takes a minute
      }
    }
    if (failure !== null) throw failure;

    let changed = 0;
    transaction(db, () => {
      for (const order of details) {
        recordOrder(ctx, platform, shopId, order, !baselineDone);
        changed++;
      }
      for (const summary of skipped) skipOrder(ctx, platform, shopId, summary, !baselineDone);
      if (!baselineDone) {
        setSetting(db, baselineKey, '1');
        setSetting(db, `baseline_at:${platform}:${shopId}`, new Date(nowMs).toISOString());
      }
      setSetting(db, cursorKey, new Date(nowMs).toISOString());
    });
    if (!baselineDone) {
      logActivity(ctx, 'ok', `Pesanan ${platformLabel(platform)} (${shopId}) dicatat sebagai awal. Stok tidak diubah: ${changed} pesanan.`);
    } else if (changed > 0) {
      logActivity(ctx, 'info', `Sinkron pesanan ${platformLabel(platform)} (${shopId}): ${changed} pesanan diperbarui.`);
    }
    await retryUnread(ctx, platform, shopId, new Set(summaries.keys()));
  });
}

/** Skipped orders of a shop, the one tried longest ago first. */
export function unreadOrders(db: Db, platform: Platform, shopId: string): string[] {
  return all<{ order_id: string }>(db, `SELECT order_id FROM unread_orders WHERE platform = ? AND shop_id = ? AND skipped = '1'
    ORDER BY tried_at, order_id`, platform, shopId).map((r) => r.order_id);
}

/**
 * Counts a failed read of one order, and says whether the run may go on without it. Only ORDER_NOT_FOUND is a definite answer about
 * the order. The API marks every failed read of a platform as repeatable, so any other failure counts as lasting after some runs.
 */
function noteUnread(ctx: Ctx, platform: Platform, shopId: string, orderId: string, error: unknown, listed: OrderSummary | null): boolean {
  const now = nowIso(ctx);
  const code = error instanceof CuanApiError ? error.code : 'NETWORK';
  run(ctx.db, `INSERT INTO unread_orders (platform, shop_id, order_id, tries, error_code, source_updated_at, failing_since, tried_at, listed_at)
    VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`, platform, shopId, orderId, code, listed?.updatedAt ?? null, now, now, now);
  if (listed) {
    run(ctx.db, 'UPDATE unread_orders SET source_updated_at = ?, listed_at = ? WHERE platform = ? AND shop_id = ? AND order_id = ?',
      listed.updatedAt, now, platform, shopId, orderId);
  }
  const row = all<{ tries: number; skipped: string; failing_since: string }>(ctx.db, `UPDATE unread_orders SET tries = tries + 1, error_code = ?, tried_at = ?
    WHERE platform = ? AND shop_id = ? AND order_id = ? RETURNING tries, skipped, failing_since`, code, now, platform, shopId, orderId)[0]!;
  return code === 'ORDER_NOT_FOUND' || row.skipped === '1'
    || (row.tries >= MAX_TRIES && Date.parse(now) - Date.parse(row.failing_since) >= MIN_FAILING_MS);
}

function skipOrder(ctx: Ctx, platform: Platform, shopId: string, summary: OrderSummary, baseline: boolean): void {
  const db = ctx.db;
  const target = [platform, shopId, summary.orderId] as const;
  if (baseline) {
    // Sold before the connection. Marked now, so it never moves stock, whenever and by whomever it is read later.
    if (!stockBaselineExists(db, ...target)) insertMovement(ctx, ...target, '', 'baseline', 1, null, 0);
  } else if (isUnchanged(db, platform, shopId, summary)) {
    // A webhook stored the listed state in the meantime.
    run(db, 'DELETE FROM unread_orders WHERE platform = ? AND shop_id = ? AND order_id = ?', ...target);
    return;
  }
  const changes = run(db, `UPDATE unread_orders SET skipped = '1' WHERE platform = ? AND shop_id = ? AND order_id = ? AND skipped = '0'`, ...target);
  if (changes) logActivity(ctx, 'error', `Pesanan ${summary.orderId} di ${platformLabel(platform)} (${shopId}) belum bisa dibaca dan dilewati dulu. Dicoba lagi otomatis.`);
}

/** Asks again for orders skipped earlier. It comes after everything else is stored, and never fails the run. */
async function retryUnread(ctx: Ctx, platform: Platform, shopId: string, tried: Set<string>): Promise<void> {
  const started = ctx.clock().getTime();
  for (const orderId of unreadOrders(ctx.db, platform, shopId).filter((id) => !tried.has(id)).slice(0, MAX_RETRIES)) {
    if (ctx.clock().getTime() - started >= RETRY_BUDGET_MS) break;
    try {
      const order = await ctx.api.getOrder(platform, shopId, orderId);
      transaction(ctx.db, () => recordOrder(ctx, platform, shopId, order, false));
    } catch (error) {
      if (!(error instanceof CuanApiError || error instanceof CuanTransportError)) throw error;
      noteUnread(ctx, platform, shopId, orderId, error, null);
      if (isShopWide(error) || error instanceof CuanTransportError) break;
    }
  }
  forgetUnread(ctx, platform, shopId);
}

/** Counts of single failures end after a day. A skipped order the shop has not listed for 30 days is given up, and the log says so. */
function forgetUnread(ctx: Ctx, platform: Platform, shopId: string): void {
  const before = (ms: number) => new Date(ctx.clock().getTime() - ms).toISOString();
  run(ctx.db, "DELETE FROM unread_orders WHERE platform = ? AND shop_id = ? AND skipped = '0' AND tried_at < ?", platform, shopId, before(DAY_MS));
  for (const { order_id: orderId } of all<{ order_id: string }>(ctx.db, `DELETE FROM unread_orders
    WHERE platform = ? AND shop_id = ? AND skipped = '1' AND listed_at < ? AND tries >= ? RETURNING order_id`, platform, shopId, before(KEEP_UNREAD_MS), GIVE_UP_TRIES)) {
    logActivity(ctx, 'error', `Pesanan ${orderId} di ${platformLabel(platform)} (${shopId}) tidak bisa dibaca selama 30 hari dan tidak dicoba lagi. Periksa stok barangnya.`);
  }
}

/** A successful read settles an unread order, unless the shop already listed a newer state than the one that was read. */
function settleUnread(ctx: Ctx, platform: Platform, shopId: string, order: Order): void {
  const row = one<{ source_updated_at: string | null }>(ctx.db, 'SELECT source_updated_at FROM unread_orders WHERE platform = ? AND shop_id = ? AND order_id = ?',
    platform, shopId, order.orderId);
  if (!row) return;
  if (row.source_updated_at && order.updatedAt && Date.parse(order.updatedAt) < Date.parse(row.source_updated_at)) {
    run(ctx.db, 'UPDATE unread_orders SET tried_at = ? WHERE platform = ? AND shop_id = ? AND order_id = ?', nowIso(ctx), platform, shopId, order.orderId);
  } else {
    run(ctx.db, 'DELETE FROM unread_orders WHERE platform = ? AND shop_id = ? AND order_id = ?', platform, shopId, order.orderId);
  }
}

function isUnchanged(db: Db, platform: Platform, shopId: string, summary: OrderSummary): boolean {
  if (summary.updatedAt === null) return false;
  const row = one<{ status: string; source_updated_at: string | null }>(db,
    'SELECT status, source_updated_at FROM orders WHERE platform = ? AND shop_id = ? AND order_id = ?',
    platform, shopId, summary.orderId);
  return row !== undefined && row.status === summary.status && row.source_updated_at === summary.updatedAt;
}

/**
 * Stores the current state of an order and brings its stock in line. Runs inside the caller's
 * transaction. In baseline mode the lines are only marked as known.
 */
export function recordOrder(ctx: Ctx, platform: Platform, shopId: string, order: Order, baseline: boolean): boolean {
  const db = ctx.db;
  settleUnread(ctx, platform, shopId, order);
  // Two reads of the same order can finish in either order. An older state never replaces a newer one.
  const prior = one<{ source_updated_at: string | null; status: string }>(db,
    'SELECT source_updated_at, status FROM orders WHERE platform = ? AND shop_id = ? AND order_id = ?', platform, shopId, order.orderId);
  if (prior?.source_updated_at && order.updatedAt && Date.parse(order.updatedAt) < Date.parse(prior.source_updated_at)) {
    return false;
  }
  const first = baseline || (!prior && stockBaselineExists(db, platform, shopId, order.orderId)); // skipped by the first catch-up
  const { paymentMethod, cod } = order.platformData;
  const parcel = order.packages.find((p) => p.trackingNumber !== null) ?? order.packages[0];
  run(db, `INSERT INTO orders (platform, shop_id, order_id, status, platform_status, source_updated_at, created_at, synced_at,
      ship_by, total_amount, total_currency, carrier, tracking_number, paid_at, payment_method, cod, detail)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '2')
    ON CONFLICT (platform, shop_id, order_id) DO UPDATE SET status = excluded.status,
      platform_status = excluded.platform_status, source_updated_at = excluded.source_updated_at, synced_at = excluded.synced_at,
      ship_by = excluded.ship_by, total_amount = excluded.total_amount, total_currency = excluded.total_currency,
      carrier = excluded.carrier, tracking_number = excluded.tracking_number, created_at = COALESCE(excluded.created_at, orders.created_at),
      paid_at = excluded.paid_at, payment_method = excluded.payment_method, cod = excluded.cod, detail = excluded.detail`,
  platform, shopId, order.orderId, order.status, order.platformStatus, order.updatedAt, order.createdAt, nowIso(ctx),
  order.shipBy, order.total?.amount ?? null, order.total?.currency ?? null, parcel?.carrier ?? null, parcel?.trackingNumber ?? null,
  order.paidAt, typeof paymentMethod === 'string' ? paymentMethod.slice(0, 100) : null, typeof cod === 'boolean' ? (cod ? '1' : '0') : null);

  // Lines are replaced; stock movements keep the quantity they were counted with. A product found for a variant earlier
  // stays, also when the product is gone from the shop now: losing it would look like a removed item and restore its stock.
  const known = all<{ variant_id: string | null; product_id: string | null }>(db,
    'SELECT variant_id, product_id FROM order_lines WHERE platform = ? AND shop_id = ? AND order_id = ?', platform, shopId, order.orderId);
  const found = new Map(known.flatMap((l) => (l.variant_id !== null && l.product_id !== null ? [[l.variant_id, l.product_id] as const] : [])));
  const added = new Set<string>();
  run(db, 'DELETE FROM order_lines WHERE platform = ? AND shop_id = ? AND order_id = ?', platform, shopId, order.orderId);
  order.items.forEach((item, index) => {
    const productId = item.productId ?? (item.variantId === null ? null
      : found.get(item.variantId) ?? productOfVariant(db, platform, shopId, item.variantId));
    if (known.length > 0 && productId !== null && item.variantId !== null
      && !known.some((l) => l.variant_id === item.variantId && (l.product_id === null || l.product_id === productId))) {
      added.add(itemKey(productId, item.variantId));
    }
    run(db, `INSERT INTO order_lines (platform, shop_id, order_id, line_no, product_id, variant_id, sku, name, quantity, price_amount, price_currency)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    platform, shopId, order.orderId, index + 1, productId, item.variantId, item.sku, item.name.slice(0, 200), item.quantity,
    item.price?.amount ?? null, item.price?.currency ?? null);
  });

  // The baseline read covers a limited period. An older order that shows up later was also sold before the connection.
  const connectedAt = getSetting(db, `baseline_at:${platform}:${shopId}`);
  const old = !prior && connectedAt !== null && order.createdAt !== null && Date.parse(order.createdAt) < Date.parse(connectedAt);
  // Only a change seen here has a known moment. The status an old order already had is not a change.
  if (prior ? prior.status !== order.status : !first && !old) {
    run(db, 'INSERT OR IGNORE INTO order_status_events (platform, shop_id, order_id, status, at) VALUES (?, ?, ?, ?, ?)',
      platform, shopId, order.orderId, order.status, order.updatedAt ?? nowIso(ctx));
  }
  if (first || old) {
    if (!stockBaselineExists(db, platform, shopId, order.orderId)) insertMovement(ctx, platform, shopId, order.orderId, '', 'baseline', 1, null, 0);
    return true;
  }
  for (const skuId of reconcileOrderStock(ctx, platform, shopId, order.orderId, added)) {
    enqueueStockForSku(ctx, skuId);
  }
  return true;
}

/**
 * Scalev names only the variant in an order item. The product is known when exactly one loaded variant of the shop has
 * that ID; anything else stays unknown. Other platforms name the product, and Shopee's variant "0" exists on many products.
 */
function productOfVariant(db: Db, platform: Platform, shopId: string, variantId: string): string | null {
  if (platform !== 'scalev') return null;
  const rows = all<{ product_id: string }>(db, 'SELECT product_id FROM variants WHERE platform = ? AND shop_id = ? AND variant_id = ? LIMIT 2',
    platform, shopId, variantId);
  return rows.length === 1 ? rows[0]!.product_id : null;
}

/** Fills in the product of order items that came before the products were loaded, and counts them in the stock. */
function resolveWaitingLines(ctx: Ctx, platform: Platform, shopId: string): void {
  const db = ctx.db;
  const orders = new Set<string>();
  for (const { variant_id: variantId } of all<{ variant_id: string }>(db, `SELECT DISTINCT variant_id FROM order_lines
    WHERE platform = ? AND shop_id = ? AND product_id IS NULL AND variant_id IS NOT NULL`, platform, shopId)) {
    const productId = productOfVariant(db, platform, shopId, variantId);
    if (productId === null) continue;
    const target = [platform, shopId, variantId] as const;
    const where = 'platform = ? AND shop_id = ? AND variant_id = ? AND product_id IS NULL';
    for (const row of all<{ order_id: string }>(db, `SELECT DISTINCT order_id FROM order_lines WHERE ${where}`, ...target)) orders.add(row.order_id);
    run(db, `UPDATE order_lines SET product_id = ? WHERE ${where}`, productId, ...target);
  }
  const touched = new Set<number>();
  for (const orderId of orders) {
    for (const skuId of reconcileOrderStock(ctx, platform, shopId, orderId)) touched.add(skuId);
  }
  for (const skuId of touched) enqueueStockForSku(ctx, skuId);
}

/**
 * Startup, for a database of an earlier version: that version never counted Scalev orders in the stock, and the seller may
 * have corrected the numbers by hand. Those orders (stored without the newer details) become known-before-connection
 * instead of being counted now. Orders stored by this version always have the details, so running it again does nothing.
 */
export function keepOldScalevOrdersOut(ctx: Ctx): void {
  transaction(ctx.db, () => {
    for (const row of all<{ shop_id: string; order_id: string }>(ctx.db, `SELECT o.shop_id, o.order_id FROM orders o
      WHERE o.platform = 'scalev' AND o.detail IS NULL AND NOT EXISTS (SELECT 1 FROM stock_movements m
        WHERE m.platform = o.platform AND m.shop_id = o.shop_id AND m.order_id = o.order_id)`)) {
      insertMovement(ctx, 'scalev', row.shop_id, row.order_id, '', 'baseline', 1, null, 0);
    }
  });
}

/** Reads one order again and applies it, e.g. right after a successful ship so the page is not stale. */
export async function refreshOrder(ctx: Ctx, platform: Platform, shopId: string, orderId: string): Promise<void> {
  const order = await ctx.api.getOrder(platform, shopId, orderId);
  transaction(ctx.db, () => {
    recordOrder(ctx, platform, shopId, order, false);
  });
}

// ---- products ---------------------------------------------------------------

/** Reads every product page of a shop and replaces the cached variants. Read-only for the shop. */
export async function syncProducts(ctx: Ctx, platform: Platform, shopId: string): Promise<SyncOutcome> {
  if (!shopCaps(ctx.db, platform, shopId).has('products')) return 'disabled';
  return withScope(ctx, scopeProducts(platform, shopId), async () => {
    const collected: Array<{ productId: string; productName: string; variantId: string; variantName: string | null; sku: string | null; priceAmount: string | null; priceCurrency: string | null; stock: number | null; readAt: string }> = [];
    let cursor: string | null = null;
    for (let page = 0; ; page++) {
      if (page >= MAX_PAGES) throw new CuanApiError('TOO_MANY_PAGES', 0, false, 'TOO_MANY_PAGES');
      // Taken before the call: an order made while the shop answers may be missing from its stock number, so it counts as later.
      const readAt = nowIso(ctx);
      const answer = await ctx.api.listProducts(platform, shopId, cursor);
      for (const product of answer.products) {
        for (const variant of product.variants) {
          collected.push({
            productId: product.productId,
            productName: product.name.slice(0, 200),
            variantId: variant.variantId,
            variantName: variant.name,
            sku: variant.sku,
            priceAmount: variant.price?.amount ?? null,
            priceCurrency: variant.price?.currency ?? null,
            stock: variant.stock === null ? null : variant.stock.reduce((sum, s) => sum + s.quantity, 0),
            readAt,
          });
        }
      }
      if (answer.nextCursor === null) break;
      cursor = answer.nextCursor;
    }
    transaction(ctx.db, () => {
      run(ctx.db, 'DELETE FROM variants WHERE platform = ? AND shop_id = ?', platform, shopId);
      for (const row of collected) {
        run(ctx.db, `INSERT INTO variants (platform, shop_id, product_id, variant_id, product_name, variant_name, sku, price_amount, price_currency, stock_quantity, refreshed_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        platform, shopId, row.productId, row.variantId, row.productName, row.variantName, row.sku,
        row.priceAmount, row.priceCurrency, row.stock, row.readAt);
      }
      resolveWaitingLines(ctx, platform, shopId);
    });
  });
}

// ---- webhook events ---------------------------------------------------------

export type WebhookOutcome = 'applied' | 'duplicate' | 'ignored';

const EVENT_TYPES = new Set<string>(WEBHOOK_EVENTS);

/**
 * Handles one verified webhook. The order is read again from the API, so the payload's status is
 * only a hint and an out-of-order event cannot undo a newer state. The event ID is stored after
 * success, so a failed read is redelivered. Events for shops not yet baselined are ignored: the
 * baseline reads those orders anyway.
 */
export async function handleWebhookEvent(ctx: Ctx, event: { id: string; type: string; platform: string; shopId: string; orderId: string }): Promise<WebhookOutcome> {
  if (one<{ id: string }>(ctx.db, 'SELECT id FROM webhook_events WHERE id = ?', event.id)) return 'duplicate';
  const platform = event.platform as Platform;
  const ready = shopCaps(ctx.db, platform, event.shopId).has('orders')
    && getSetting(ctx.db, `baseline:${platform}:${event.shopId}`) === '1';
  if (!ready || !EVENT_TYPES.has(event.type)) {
    run(ctx.db, 'INSERT OR IGNORE INTO webhook_events (id, received_at, outcome) VALUES (?, ?, ?)', event.id, nowIso(ctx), 'ignored');
    return 'ignored';
  }
  const order = await ctx.api.getOrder(platform, event.shopId, event.orderId);
  transaction(ctx.db, () => {
    recordOrder(ctx, platform, event.shopId, order, false);
    run(ctx.db, 'INSERT OR IGNORE INTO webhook_events (id, received_at, outcome) VALUES (?, ?, ?)', event.id, nowIso(ctx), 'applied');
  });
  return 'applied';
}
