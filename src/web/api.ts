import { randomUUID } from 'node:crypto';
import type { Ctx } from '../domain/context.ts';
import { logActivity, recentActivity } from '../domain/context.ts';
import { all, one, run, transaction } from '../db.ts';
import { CuanApiError } from '../cuan/api.ts';
import type { DemoApi } from '../cuan/demo.ts';
import type { Platform, ShippingOption } from '../cuan/types.ts';
import {
  confirmMapping, createSku, getSku, itemKey, listMappings, listSkus, pairFromShop, removeMapping, shopStock, suggestMappings,
  updateSku, stockHistory, type VariantTarget,
} from '../domain/stock.ts';
import {
  checkUnknown, dispatchDue, enqueueLabel, enqueueMessage, enqueuePrice, enqueueShip, getOutboxRow, latestForTarget, listOutbox,
  outboxCounts, resendAfterCheck, retryFailed, sendEnabled, sendNow, setSendEnabled, type OutboxRow, type OutboxStatus,
} from '../domain/outbox.ts';
import {
  connectShops, getSyncState, handleWebhookEvent, listShops, refreshOrder, scopeOrders, scopeProducts, shopCaps, syncOrders,
  syncProducts, unreadOrders, webhookSecret,
} from '../domain/sync.ts';
import { chatTemplates, noteWaiting, orderCard, productCard, saveChatTemplates, waitingChats } from '../domain/chat.ts';
import { syncAffiliate } from '../domain/affiliate-sync.ts';
import { addExpense, costsData, removeExpense, removeSkuCost, setFeeRate, setSkuCost } from '../domain/costs.ts';
import { applyPairs, applySkus, checkPairs, checkSkus } from '../domain/import.ts';
import { financeReport, operationsReport, overviewReport, salesReport, stockReport } from '../domain/reports/build.ts';
import { affiliateReport } from '../domain/reports/affiliate.ts';
import { parseScope } from '../domain/reports/scope.ts';
import { describeError, describeOutcome } from './messages.ts';

/** JSON endpoints behind the dashboard. server.ts has already checked the session and the CSRF token. */

export interface ApiAnswer { status: number; body: unknown }

const PLATFORMS = new Set<string>(['shopee', 'tiktok_shop', 'scalev']);
export const ID_PATTERN = /^[A-Za-z0-9._:-]{1,120}$/;
const PAGE_SIZE = 50;
/** The longest reply the API takes. */
const MAX_REPLY = 2000;
/** A SKU counts as low when this many or fewer pieces can still be sold in the shops. */
const LOW_STOCK = 5;
const HOUR = 3600;
const WIB_OFFSET = 7 * HOUR;

/** Shipping deadlines in groups that never overlap. An order without a deadline counts as later. */
const DUE = ['late', 'h6', 'h24', 'tomorrow', 'later'] as const;
type Due = (typeof DUE)[number];
const DUE_SQL = `CASE WHEN unixepoch(ship_by) IS NULL THEN 'later' WHEN unixepoch(ship_by) < ? THEN 'late'
  WHEN unixepoch(ship_by) < ? THEN 'h6' WHEN unixepoch(ship_by) < ? THEN 'h24' WHEN unixepoch(ship_by) < ? THEN 'tomorrow' ELSE 'later' END`;
/** The limits for DUE_SQL. Tomorrow ends at midnight in Jakarta, always at least 24 hours away. */
function dueLimits(ctx: Ctx): number[] {
  const now = Math.floor(ctx.clock().getTime() / 1000);
  const endOfTomorrow = (Math.floor((now + WIB_OFFSET) / (24 * HOUR)) + 2) * 24 * HOUR - WIB_OFFSET;
  return [now, now + 6 * HOUR, now + 24 * HOUR, endOfTomorrow];
}

const ok = (body: unknown): ApiAnswer => ({ status: 200, body });
const refuse = (message: string, status = 400): ApiAnswer => ({ status, body: { error: { message } } });
const missing = (): ApiAnswer => refuse('Data tidak ditemukan.', 404);

// ---- reads ------------------------------------------------------------------

export async function readApi(ctx: Ctx, path: string, query: URLSearchParams): Promise<ApiAnswer> {
  if (path === '/api/home') return ok(home(ctx));
  if (path === '/api/shops') return ok({ shops: shopViews(ctx), webhook: webhookState(ctx), loading: ctx.busy.has('shops') });
  if (path === '/api/stock') return ok(stock(ctx));
  const history = /^\/api\/skus\/(\d{1,12})\/history$/.exec(path);
  if (history) {
    const sku = getSku(ctx.db, Number(history[1]));
    return sku ? ok(stockHistory(ctx.db, sku, 50)) : missing();
  }
  if (path === '/api/queue') return ok({ rows: listOutbox(ctx.db, 200).map(queueView), counts: outboxCounts(ctx.db) });
  if (path === '/api/activity') return ok({ rows: recentActivity(ctx, 200) });
  if (path === '/api/costs') return ok(costsData(ctx));
  if (path === '/api/chat/waiting') return ok({ shops: await waitingChats(ctx) });
  if (path === '/api/chat/templates') return ok({ templates: chatTemplates(ctx) });
  const named = /^\/api\/reports\/(overview|sales|finance|stock|operations|affiliate)$/.exec(path);
  if (named) return report(ctx, named[1] ?? '', query);

  const target = shopPath(ctx, path);
  if (!target) return missing();
  const { platform, shopId, rest } = target;
  if (rest === 'orders') return ok(orders(ctx, platform, shopId, query));
  if (rest === 'products') return ok(products(ctx, platform, shopId, query));
  if (rest === 'chat') return chat(ctx, platform, shopId, query);
  const talk = /^chat\/([^/]+)$/.exec(rest);
  if (talk) return chatMessages(ctx, platform, shopId, decode(talk[1]), query);
  const order = /^orders\/([^/]+)(\/shipping)?$/.exec(rest);
  if (order) {
    const orderId = decode(order[1]);
    return order[2] ? shippingOptions(ctx, platform, shopId, orderId) : orderDetail(ctx, platform, shopId, orderId);
  }
  return missing();
}

function report(ctx: Ctx, name: string, query: URLSearchParams): ApiAnswer {
  const asked = parseScope(ctx, query);
  if (!asked.ok) return refuse(asked.error, asked.status);
  switch (name) {
    case 'overview': return ok(overviewReport(ctx, asked.scope));
    case 'sales': return ok(salesReport(ctx, asked.scope));
    case 'finance': return ok(financeReport(ctx, asked.scope, describeError));
    case 'stock': return ok(stockReport(ctx, asked.scope));
    case 'affiliate': return ok(affiliateReport(ctx, asked.scope, describeError));
    default: return ok(operationsReport(ctx, asked.scope));
  }
}

function home(ctx: Ctx) {
  const limits = dueLimits(ctx);
  const shops = shopViews(ctx).map((shop) => {
    const due: Record<Due, number> = { late: 0, h6: 0, h24: 0, tomorrow: 0, later: 0 };
    for (const row of all<{ due: Due; n: number }>(ctx.db, `SELECT ${DUE_SQL} AS due, COUNT(*) AS n FROM orders
      WHERE platform = ? AND shop_id = ? AND status = 'ready_to_ship' GROUP BY 1`, ...limits, shop.platform, shop.shopId)) due[row.due] = row.n;
    return {
      ...shop, due,
      ready: DUE.reduce((sum, key) => sum + due[key], 0),
      firstDue: one<{ ship_by: string }>(ctx.db, `SELECT ship_by FROM orders WHERE platform = ? AND shop_id = ? AND status = 'ready_to_ship'
        AND unixepoch(ship_by) IS NOT NULL ORDER BY unixepoch(ship_by) LIMIT 1`, shop.platform, shop.shopId)?.ship_by ?? null,
    };
  });
  const skus = listSkus(ctx.db);
  const low = skus.map((s) => ({ id: s.id, sku: s.sku, name: s.name, sellable: Math.max(0, s.quantity - s.buffer) }))
    .filter((s) => s.sellable <= LOW_STOCK).sort((a, b) => a.sellable - b.sellable);
  return {
    shops,
    lowStock: { count: low.length, items: low.slice(0, 8), limit: LOW_STOCK },
    unmapped: one<{ n: number }>(ctx.db, `SELECT COUNT(*) AS n FROM variants v LEFT JOIN mappings m
      ON m.platform = v.platform AND m.shop_id = v.shop_id AND m.product_id = v.product_id AND m.variant_id = v.variant_id
      WHERE m.sku_id IS NULL`)?.n ?? 0,
    variants: one<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM variants')?.n ?? 0,
    skuCount: skus.length,
    queue: outboxCounts(ctx.db),
    webhook: webhookState(ctx),
    shopsSync: syncView(ctx, 'shops'),
  };
}

function shopViews(ctx: Ctx) {
  return listShops(ctx.db).map((s) => ({
    platform: s.platform,
    shopId: s.shop_id,
    name: s.label,
    caps: s.capabilities.split(',').filter(Boolean),
    orders: syncView(ctx, scopeOrders(s.platform, s.shop_id)),
    unreadOrders: unreadOrders(ctx.db, s.platform, s.shop_id),
    products: syncView(ctx, scopeProducts(s.platform, s.shop_id)),
    variants: one<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM variants WHERE platform = ? AND shop_id = ?', s.platform, s.shop_id)?.n ?? 0,
  }));
}

function webhookState(ctx: Ctx): 'on' | 'missing' | 'off' {
  return webhookSecret(ctx.db) ? 'on' : ctx.webhookUrl ? 'missing' : 'off';
}

function syncView(ctx: Ctx, scope: string) {
  const state = getSyncState(ctx.db, scope);
  return {
    state: state?.state ?? null,
    lastOkAt: state?.last_ok_at ?? null,
    error: state?.state === 'failed' ? { code: state.error_code, message: describeError(state.error_code) } : null,
  };
}

interface OrderRow {
  order_id: string; status: string; platform_status: string | null; source_updated_at: string | null; created_at: string | null;
  ship_by: string | null; total_amount: string | null; total_currency: string | null; carrier: string | null; tracking_number: string | null;
}

/** One page of the orders of one shop. Orders of different shops are never put in one list. */
function orders(ctx: Ctx, platform: Platform, shopId: string, query: URLSearchParams) {
  const status = /^[a-z_]{1,30}$/.test(query.get('status') ?? '') ? query.get('status') : null;
  const search = (query.get('q') ?? '').trim().slice(0, 80);
  const where = ['o.platform = ?', 'o.shop_id = ?'];
  const params: Array<string | number> = [platform, shopId];
  const due = DUE.find((d) => d === query.get('due'));
  if (due) {
    where.push(`o.status = 'ready_to_ship' AND ${DUE_SQL} = ?`);
    params.push(...dueLimits(ctx), due);
  }
  if (status) { where.push('o.status = ?'); params.push(status); }
  if (search) {
    const like = likeText(search);
    where.push(`(o.order_id LIKE ? ESCAPE '\\' OR o.tracking_number LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM order_lines l
      WHERE l.platform = o.platform AND l.shop_id = o.shop_id AND l.order_id = o.order_id AND (l.name LIKE ? ESCAPE '\\' OR l.sku LIKE ? ESCAPE '\\')))`);
    params.push(like, like, like, like);
  }
  const filter = where.join(' AND ');
  const total = one<{ n: number }>(ctx.db, `SELECT COUNT(*) AS n FROM orders o WHERE ${filter}`, ...params)?.n ?? 0;
  const page = pageOf(query, total);
  // Orders to ship come first by deadline; the others by the newest change.
  const sort = status === 'ready_to_ship' ? 'o.ship_by IS NULL, o.ship_by, o.created_at' : 'o.source_updated_at DESC';
  const rows = all<OrderRow>(ctx.db, `SELECT o.* FROM orders o WHERE ${filter} ORDER BY ${sort}, o.order_id LIMIT ? OFFSET ?`,
    ...params, PAGE_SIZE, (page - 1) * PAGE_SIZE);
  const counts: Record<string, number> = {};
  for (const row of all<{ status: string; n: number }>(ctx.db,
    'SELECT status, COUNT(*) AS n FROM orders WHERE platform = ? AND shop_id = ? GROUP BY status', platform, shopId)) counts[row.status] = row.n;
  return {
    counts, total, page, pageSize: PAGE_SIZE,
    caps: [...shopCaps(ctx.db, platform, shopId)],
    sync: syncView(ctx, scopeOrders(platform, shopId)),
    unreadOrders: unreadOrders(ctx.db, platform, shopId),
    orders: rows.map((row) => ({
      ...orderView(row),
      items: all<{ name: string; sku: string | null; quantity: number }>(ctx.db,
        'SELECT name, sku, quantity FROM order_lines WHERE platform = ? AND shop_id = ? AND order_id = ? ORDER BY line_no', platform, shopId, row.order_id),
      shipping: latestOrderAction(ctx, 'ship', platform, shopId, row.order_id),
      label: latestOrderAction(ctx, 'label', platform, shopId, row.order_id),
    })),
  };
}

function orderView(row: OrderRow) {
  return {
    orderId: row.order_id, status: row.status, platformStatus: row.platform_status, updatedAt: row.source_updated_at,
    createdAt: row.created_at, shipBy: row.ship_by, carrier: row.carrier, trackingNumber: row.tracking_number,
    total: row.total_amount === null ? null : { amount: row.total_amount, currency: row.total_currency ?? 'IDR' },
  };
}

function latestOrderAction(ctx: Ctx, kind: 'ship' | 'label', platform: Platform, shopId: string, orderId: string): OutboxStatus | null {
  return one<{ status: OutboxStatus }>(ctx.db,
    "SELECT status FROM outbox WHERE kind = ? AND platform = ? AND shop_id = ? AND order_id = ? AND status <> 'superseded' ORDER BY id DESC LIMIT 1",
    kind, platform, shopId, orderId)?.status ?? null;
}

function orderDetail(ctx: Ctx, platform: Platform, shopId: string, orderId: string): ApiAnswer {
  const row = one<OrderRow>(ctx.db, 'SELECT * FROM orders WHERE platform = ? AND shop_id = ? AND order_id = ?', platform, shopId, orderId);
  if (!row) return missing();
  const mappings = listMappings(ctx.db).filter((m) => m.platform === platform && m.shop_id === shopId);
  const movements = all<{ item_key: string; kind: string; quantity: number }>(ctx.db,
    'SELECT item_key, kind, quantity FROM stock_movements WHERE platform = ? AND shop_id = ? AND order_id = ?', platform, shopId, orderId);
  const lines = all<{ product_id: string | null; variant_id: string | null; sku: string | null; name: string; quantity: number }>(ctx.db,
    'SELECT product_id, variant_id, sku, name, quantity FROM order_lines WHERE platform = ? AND shop_id = ? AND order_id = ? ORDER BY line_no',
    platform, shopId, orderId).map((line) => {
    const mapping = mappings.find((m) => m.product_id === line.product_id && m.variant_id === line.variant_id);
    const own = movements.filter((m) => line.product_id !== null && line.variant_id !== null && m.item_key === itemKey(line.product_id, line.variant_id));
    const kinds = new Set(own.map((m) => m.kind));
    const atStart = own.reduce((sum, m) => sum + (m.kind === 'baseline' ? m.quantity : 0), 0) > 0;
    const effect = movements.some((m) => m.kind === 'baseline' && m.item_key === '') ? 'Sudah ada sebelum tersambung. Stok tidak diubah.'
      : atStart && row.status !== 'cancelled' ? (own.length > 1 ? 'Sudah terhitung di stok awal SKU. Perubahan sesudahnya juga dihitung.' : 'Sudah terhitung di stok awal SKU.')
      : kinds.has('restore') && !kinds.has('sale') ? 'Stok dikembalikan.'
      : kinds.has('sale') && row.status !== 'cancelled' ? 'Mengurangi stok.'
      : kinds.has('sale') ? 'Stok sudah dikembalikan.'
      : mapping ? 'Belum berpengaruh.' : 'Belum dipasangkan: stok tidak diubah.';
    return { name: line.name, sku: line.sku, quantity: line.quantity, masterSku: mapping?.sku ?? null, effect };
  });
  const actions = all<OutboxRow>(ctx.db,
    'SELECT * FROM outbox WHERE platform = ? AND shop_id = ? AND order_id = ? ORDER BY id DESC LIMIT 20', platform, shopId, orderId);
  return ok({ order: orderView(row), lines, caps: [...shopCaps(ctx.db, platform, shopId)], actions: actions.map(queueView) });
}

async function shippingOptions(ctx: Ctx, platform: Platform, shopId: string, orderId: string): Promise<ApiAnswer> {
  if (!orderStatus(ctx, platform, shopId, orderId)) return missing();
  if (!shopCaps(ctx.db, platform, shopId).has('ship')) return refuse('Toko ini tidak menyediakan pengiriman lewat API.');
  try {
    const options = await ctx.api.listShippingOptions(platform, shopId, orderId, null);
    return ok({ options: options.map((o) => ({ method: o.method, label: o.label, requiredInput: o.requiredInput })) });
  } catch (error) {
    return apiFailure(error);
  }
}

/** Where the platform's own list goes on. It has no meaning here and only goes back to the API. */
const cursorOf = (query: URLSearchParams) => { const cursor = query.get('cursor'); return cursor && cursor.length <= 4000 ? cursor : null; };

/** Conversations are read from the shop at every request and never stored: they can hold personal data of buyers. */
async function chat(ctx: Ctx, platform: Platform, shopId: string, query: URLSearchParams): Promise<ApiAnswer> {
  const caps = shopCaps(ctx.db, platform, shopId);
  if (!caps.has('chat')) return refuse('Chat toko ini tidak bisa dibaca lewat API.', 409);
  try {
    const cursor = cursorOf(query);
    const began = ctx.clock().getTime();
    const page = await ctx.api.listConversations(platform, shopId, cursor);
    if (cursor === null) noteWaiting(ctx, platform, shopId, page, began);
    return ok({ conversations: page.conversations, nextCursor: page.nextCursor, canReply: caps.has('chat_reply'), readAt: ctx.clock().toISOString() });
  } catch (error) {
    return apiFailure(error);
  }
}

async function chatMessages(ctx: Ctx, platform: Platform, shopId: string, conversationId: string, query: URLSearchParams): Promise<ApiAnswer> {
  if (!ID_PATTERN.test(conversationId)) return missing();
  if (!shopCaps(ctx.db, platform, shopId).has('chat')) return refuse('Chat toko ini tidak bisa dibaca lewat API.', 409);
  try {
    const page = await ctx.api.listMessages(platform, shopId, conversationId, cursorOf(query));
    // A card can name an order or product that is not stored here; only a stored one gets a link and details.
    const messages = page.messages.map((m) => ({ ...m, order: orderCard(ctx, platform, shopId, m.orderId), product: productCard(ctx, platform, shopId, m.productId) }));
    return ok({ messages, nextCursor: page.nextCursor, reply: openReply(ctx, platform, shopId, conversationId) });
  } catch (error) {
    return apiFailure(error);
  }
}

/** The last reply from this dashboard, as long as it needs attention. Sent ones are among the messages. */
function openReply(ctx: Ctx, platform: Platform, shopId: string, conversationId: string) {
  const row = one<OutboxRow>(ctx.db, `SELECT * FROM outbox WHERE kind = 'message' AND platform = ? AND shop_id = ? AND conversation_id = ?
    ORDER BY id DESC LIMIT 1`, platform, shopId, conversationId);
  if (!row || row.status === 'sent' || row.status === 'superseded') return null;
  return { ...queueView(row), text: (JSON.parse(row.payload) as { text?: string }).text ?? '' };
}

function products(ctx: Ctx, platform: Platform, shopId: string, query: URLSearchParams) {
  const search = (query.get('q') ?? '').trim().slice(0, 80);
  const unpairedOnly = query.get('unpaired') === '1';
  const from = `FROM variants v LEFT JOIN mappings m ON m.platform = v.platform AND m.shop_id = v.shop_id
      AND m.product_id = v.product_id AND m.variant_id = v.variant_id LEFT JOIN skus s ON s.id = m.sku_id
    WHERE v.platform = ? AND v.shop_id = ?`;
  const params: string[] = [platform, shopId];
  let filter = '';
  if (unpairedOnly) filter += ' AND s.id IS NULL';
  if (search) {
    filter += " AND (v.product_name LIKE ? ESCAPE '\\' OR v.variant_name LIKE ? ESCAPE '\\' OR v.sku LIKE ? ESCAPE '\\')";
    params.push(likeText(search), likeText(search), likeText(search));
  }
  const count = (extra: string, ...values: string[]) => one<{ n: number }>(ctx.db, `SELECT COUNT(*) AS n ${from}${extra}`, ...values)?.n ?? 0;
  const total = count(filter, ...params);
  const page = pageOf(query, total);
  const rows = all<{ product_id: string; variant_id: string; product_name: string; variant_name: string | null; sku: string | null; price_amount: string | null; price_currency: string | null; stock_quantity: number | null; refreshed_at: string; master_sku: string | null }>(ctx.db,
    `SELECT v.*, s.sku AS master_sku ${from}${filter} ORDER BY v.product_name, v.product_id, v.variant_id LIMIT ? OFFSET ?`,
    ...params, PAGE_SIZE, (page - 1) * PAGE_SIZE);
  return {
    total, page, pageSize: PAGE_SIZE,
    counts: { all: count('', platform, shopId), unpaired: count(' AND s.id IS NULL', platform, shopId) },
    caps: [...shopCaps(ctx.db, platform, shopId)],
    sync: syncView(ctx, scopeProducts(platform, shopId)),
    skus: listSkus(ctx.db).map((s) => ({ id: s.id, sku: s.sku, name: s.name, sellable: Math.max(0, s.quantity - s.buffer) })),
    variants: rows.map((v) => {
      const price = latestForTarget(ctx.db, 'price', platform, shopId, v.product_id, v.variant_id);
      return {
        productId: v.product_id, variantId: v.variant_id, productName: v.product_name, variantName: v.variant_name, sku: v.sku,
        price: v.price_amount === null ? null : { amount: v.price_amount, currency: v.price_currency ?? 'IDR' },
        stock: shopStock(ctx.db, platform, shopId, v), masterSku: v.master_sku,
        priceChange: price && (price.status !== 'sent' || price.updated_at > v.refreshed_at)
          ? { status: price.status, price: (JSON.parse(price.payload) as { price: string }).price } : null,
      };
    }),
  };
}

function stock(ctx: Ctx) {
  const mappings = listMappings(ctx.db);
  return {
    limit: LOW_STOCK,
    skus: listSkus(ctx.db).map((s) => ({
      id: s.id, sku: s.sku, name: s.name, quantity: s.quantity, buffer: s.buffer, sellable: Math.max(0, s.quantity - s.buffer),
      channels: mappings.filter((m) => m.sku_id === s.id).map((m) => {
        const variant = one<{ product_id: string; variant_id: string; product_name: string; variant_name: string | null; stock_quantity: number | null; refreshed_at: string }>(ctx.db,
          'SELECT * FROM variants WHERE platform = ? AND shop_id = ? AND product_id = ? AND variant_id = ?', m.platform, m.shop_id, m.product_id, m.variant_id);
        const writable = shopCaps(ctx.db, m.platform, m.shop_id).has('stock');
        return {
          platform: m.platform, shopId: m.shop_id, productId: m.product_id, variantId: m.variant_id,
          productName: variant?.product_name ?? null, variantName: variant?.variant_name ?? null,
          stock: variant ? shopStock(ctx.db, m.platform, m.shop_id, variant) : null, writable,
          status: writable ? latestForTarget(ctx.db, 'stock', m.platform, m.shop_id, m.product_id, m.variant_id)?.status ?? null : null,
        };
      }),
    })),
    suggestions: suggestMappings(ctx.db).map((s) => ({
      platform: s.platform, shopId: s.shop_id, productId: s.product_id, variantId: s.variant_id,
      productName: s.product_name, variantName: s.variant_name, skuId: s.sku_id, sku: s.sku,
    })),
  };
}

function queueView(row: OutboxRow) {
  return {
    id: row.id, kind: row.kind, platform: row.platform, shopId: row.shop_id, orderId: row.order_id, conversationId: row.conversation_id, summary: row.summary,
    status: row.status, note: row.error_note, code: row.error_code, check: row.check_result, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

// ---- writes -----------------------------------------------------------------

function mapFromShop(ctx: Ctx, target: VariantTarget, chosen?: { sku: string; name: string; stock: number }): ApiAnswer {
  const done = pairFromShop(ctx, target, chosen);
  if (!done.ok) return refuse(done.error);
  if (done.result === 'no_sku') return ok({ skipped: true, message: 'Produk ini tidak punya SKU di toko. Pasangkan satu per satu.' });
  if (done.result === 'no_stock') return ok({ skipped: true, message: 'Toko tidak memberi angka stok. Pasangkan satu per satu.' });
  kick(ctx);
  if (done.result === 'paired') return ok({ skipped: false, message: `Dipasangkan ke SKU ${done.sku}.` });
  const text = (n: number) => n.toLocaleString('id-ID');
  const since = done.quantity === done.stock ? '' : ` Sekarang ${text(done.quantity)}, karena ada pesanan yang masuk atau berubah setelah stok toko dibaca.`;
  return ok({ skipped: false, message: `SKU ${done.sku} dibuat dengan stok ${text(done.stock)}.${since}` });
}

export async function writeApi(ctx: Ctx, demo: DemoApi | null, path: string, body: Record<string, unknown>): Promise<ApiAnswer> {
  const text = (name: string) => (typeof body[name] === 'string' ? (body[name] as string).trim() : '');
  const number = (name: string) => (typeof body[name] === 'number' ? (body[name] as number) : Number.NaN);

  if (path === '/api/shops/refresh') {
    const outcome = await connectShops(ctx);
    if (outcome === 'failed') return refuse(`Daftar toko belum bisa dimuat. ${describeError(getSyncState(ctx.db, 'shops')?.error_code ?? null)}`, 502);
    for (const shop of listShops(ctx.db)) {
      background(ctx, (async () => {
        await syncOrders(ctx, shop.platform, shop.shop_id);
        await syncProducts(ctx, shop.platform, shop.shop_id);
      })());
    }
    return ok({ message: 'Daftar toko dimuat. Pesanan dan produk menyusul.' });
  }

  if (path === '/api/send') {
    if (typeof body.on !== 'boolean') return refuse('Pilihan tidak lengkap.');
    setSendEnabled(ctx, body.on);
    if (body.on) background(ctx, dispatchDue(ctx));
    return ok({ message: body.on ? 'Kirim ke toko diaktifkan.' : 'Kirim ke toko dimatikan. Perubahan hanya dicatat.' });
  }

  if (path === '/api/chat/templates') {
    const saved = saveChatTemplates(ctx, body.templates, body.was);
    return saved.ok ? ok({ message: 'Balasan siap pakai disimpan.' }) : refuse(saved.error);
  }

  if (path === '/api/skus') {
    const result = createSku(ctx, { sku: text('sku'), name: text('name'), quantity: number('quantity'), buffer: number('buffer') });
    return result.ok ? ok({ id: result.id, message: 'SKU dibuat.' }) : refuse(result.error);
  }
  const sku = /^\/api\/skus\/(\d{1,12})$/.exec(path);
  if (sku) {
    const id = Number(sku[1]);
    if (!getSku(ctx.db, id)) return missing();
    if (!Number.isInteger(body.expectedQuantity)) return refuse('Data stok tidak lengkap. Muat ulang halaman.');
    const result = updateSku(ctx, id, { name: text('name'), quantity: number('quantity'), buffer: number('buffer'), expectedQuantity: number('expectedQuantity') });
    if (!result.ok) return refuse(result.error);
    kick(ctx);
    return ok({ message: 'Stok disimpan.' });
  }

  if (path === '/api/mappings' || path === '/api/mappings/remove' || path === '/api/mappings/from-shop') {
    const target = { platform: text('platform') as Platform, shopId: text('shopId'), productId: text('productId'), variantId: text('variantId') };
    if (!PLATFORMS.has(target.platform) || ![target.shopId, target.productId, target.variantId].every((v) => ID_PATTERN.test(v))) {
      return refuse('Data produk tidak lengkap.');
    }
    if (path.endsWith('/remove')) {
      removeMapping(ctx, target);
      return ok({ message: 'Pasangan dilepas. Stok varian itu tidak lagi diubah dari sini.' });
    }
    if (path.endsWith('/from-shop')) {
      if (body.sku === undefined) return mapFromShop(ctx, target);
      if (!Number.isInteger(body.stock)) return refuse('Data stok tidak lengkap. Muat ulang halaman.');
      return mapFromShop(ctx, target, { sku: text('sku'), name: text('name'), stock: number('stock') });
    }
    const result = confirmMapping(ctx, { ...target, skuId: number('skuId') });
    if (!result.ok) return refuse(result.error);
    kick(ctx);
    return ok({ message: 'Produk dipasangkan.' });
  }

  const row = /^\/api\/queue\/(\d{1,12})\/(check|retry|resend)$/.exec(path);
  if (row) return queueAction(ctx, Number(row[1]), row[2] ?? '');

  if (path.startsWith('/api/import/')) return writeImport(ctx, path, body);
  if (path.startsWith('/api/costs/')) return writeCosts(ctx, path, body, text, number);

  if (path === '/api/demo/order') return demoOrder(ctx, demo, text('platform'), text('shopId'), text('action'));

  const target = shopPath(ctx, path);
  if (!target) return missing();
  const { platform, shopId, rest } = target;
  if (rest === 'name') {
    run(ctx.db, 'UPDATE shops SET label = ? WHERE platform = ? AND shop_id = ?', text('name').slice(0, 60) || null, platform, shopId);
    return ok({ message: 'Nama toko disimpan.' });
  }
  if (rest === 'orders/sync') {
    background(ctx, syncOrders(ctx, platform, shopId));
    return ok({ message: 'Pesanan sedang dimuat.' });
  }
  if (rest === 'products/sync') {
    background(ctx, syncProducts(ctx, platform, shopId));
    return ok({ message: 'Produk sedang dimuat.' });
  }
  if (rest === 'price') return changePrice(ctx, platform, shopId, text('productId'), text('variantId'), text('price'));
  if (rest === 'affiliate/sync') {
    background(ctx, syncAffiliate(ctx, platform, shopId));
    return ok({ message: 'Pesanan afiliasi sedang dimuat.' });
  }
  const talk = /^chat\/([^/]+)\/reply$/.exec(rest);
  if (talk) return reply(ctx, platform, shopId, decode(talk[1]), typeof body.text === 'string' ? body.text : '');
  const order = /^orders\/([^/]+)\/(ship|label)$/.exec(rest);
  if (order) {
    const orderId = decode(order[1]);
    return order[2] === 'ship' ? ship(ctx, platform, shopId, orderId, body) : label(ctx, platform, shopId, orderId);
  }
  return missing();
}

/** Data from another application. The check answers what would happen; only the second call saves it. */
function writeImport(ctx: Ctx, path: string, body: Record<string, unknown>): ApiAnswer {
  switch (path) {
    case '/api/import/skus/check': {
      const result = checkSkus(ctx, body);
      return result.ok ? ok(result.plan) : refuse(result.error);
    }
    case '/api/import/skus': {
      const result = applySkus(ctx, body);
      return result.ok ? ok({ message: `Impor selesai: ${result.created} SKU dibuat, ${result.costs} harga modal disimpan.` }) : refuse(result.error);
    }
    case '/api/import/pairs/check': {
      const result = checkPairs(ctx, body);
      return result.ok ? ok(result.plan) : refuse(result.error);
    }
    case '/api/import/pairs': {
      const result = applyPairs(ctx, body);
      if (!result.ok) return refuse(result.error);
      kick(ctx);
      return ok({ message: `${result.done} produk dipasangkan.${result.refused ? ` ${result.refused} dilewati karena datanya sudah berubah.` : ''}` });
    }
    default: return missing();
  }
}

/** Costs stay in this database; none of these writes goes to a shop. */
function writeCosts(ctx: Ctx, path: string, body: Record<string, unknown>, text: (name: string) => string, number: (name: string) => number): ApiAnswer {
  const id = number('id');
  switch (path) {
    case '/api/costs/sku': {
      if (!Number.isSafeInteger(number('skuId')) || !getSku(ctx.db, number('skuId'))) return refuse('SKU tidak ditemukan.', 404);
      const result = setSkuCost(ctx, { skuId: number('skuId'), amount: number('amount'), from: text('from') });
      return result.ok ? ok({ message: 'Harga modal disimpan.' }) : refuse(result.error);
    }
    case '/api/costs/sku/remove':
      return Number.isSafeInteger(id) && removeSkuCost(ctx, id) ? ok({ message: 'Harga modal dihapus.' }) : missing();
    case '/api/costs/expense': {
      const platform = text('platform');
      const shopId = text('shopId');
      const wholeBusiness = platform === '' && shopId === '';
      if (!wholeBusiness && !knownShop(ctx, platform, shopId)) return refuse('Toko tidak ditemukan.', 404);
      const result = addExpense(ctx, {
        date: text('date'), category: text('category'), amount: number('amount'), note: text('note'),
        shop: wholeBusiness ? null : { platform: platform as Platform, shopId },
      });
      return result.ok ? ok({ id: result.id, message: 'Biaya dicatat.' }) : refuse(result.error);
    }
    case '/api/costs/expense/remove':
      return Number.isSafeInteger(id) && removeExpense(ctx, id) ? ok({ message: 'Biaya dihapus.' }) : missing();
    case '/api/costs/fee': {
      if (!knownShop(ctx, text('platform'), text('shopId'))) return refuse('Toko tidak ditemukan.', 404);
      const result = setFeeRate(ctx, text('platform') as Platform, text('shopId'), body.percent === null ? null : number('percent'));
      return result.ok ? ok({ message: body.percent === null ? 'Perkiraan biaya dihapus.' : 'Perkiraan biaya disimpan.' }) : refuse(result.error);
    }
    default: return missing();
  }
}

async function changePrice(ctx: Ctx, platform: Platform, shopId: string, productId: string, variantId: string, price: string): Promise<ApiAnswer> {
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(price) || Number(price) <= 0) return refuse('Harga harus angka, misalnya 89000.');
  if (!shopCaps(ctx.db, platform, shopId).has('prices')) return refuse('Toko ini tidak mengizinkan perubahan harga lewat API.');
  const variant = one<{ price_currency: string | null }>(ctx.db,
    'SELECT price_currency FROM variants WHERE platform = ? AND shop_id = ? AND product_id = ? AND variant_id = ?', platform, shopId, productId, variantId);
  if (!variant) return refuse('Varian tidak ditemukan. Muat ulang produk dulu.', 404);
  const id = enqueuePrice(ctx, { platform, shopId, productId, variantId, price, currency: variant.price_currency ?? 'IDR' });
  if (id === null) return ok({ outcome: 'sent', message: 'Harga itu sudah sama dengan yang terakhir terkirim.' });
  return settle(ctx, id, 'Harga terkirim ke toko.');
}

/**
 * Ships one order. The option is read again from the API and never trusted from the browser. The browser
 * names either one option (index and label, so a changed list is noticed) or, for several orders at once, a method.
 */
async function ship(ctx: Ctx, platform: Platform, shopId: string, orderId: string, body: Record<string, unknown>): Promise<ApiAnswer> {
  const status = orderStatus(ctx, platform, shopId, orderId);
  if (!status) return missing();
  if (!shopCaps(ctx.db, platform, shopId).has('ship')) return refuse('Toko ini tidak menyediakan pengiriman lewat API.');
  if (status !== 'ready_to_ship') return refuse('Pengiriman hanya bisa diatur untuk pesanan yang perlu dikirim.');
  let options: ShippingOption[];
  try {
    options = await ctx.api.listShippingOptions(platform, shopId, orderId, null);
  } catch (error) {
    return apiFailure(error);
  }
  let chosen: ShippingOption | undefined;
  if (typeof body.method === 'string') {
    const sameMethod = options.filter((o) => o.method === body.method);
    chosen = sameMethod.find((o) => o.requiredInput.length === 0);
    if (!chosen) {
      return refuse(sameMethod.length > 0 ? 'Cara kirim ini perlu isian tambahan. Atur dari halaman pesanannya.' : 'Cara kirim ini tidak tersedia untuk pesanan ini.');
    }
  } else {
    chosen = typeof body.optionIndex === 'number' ? options[body.optionIndex] : undefined;
    if (!chosen || chosen.label !== body.optionLabel) return refuse('Pilihan pengiriman sudah berubah. Pilih lagi.');
  }
  // A name may be a path inside option, for example dropoff.sender_real_name.
  const option = structuredClone(chosen.option);
  const fields = body.fields !== null && typeof body.fields === 'object' ? body.fields as Record<string, unknown> : {};
  for (const name of chosen.requiredInput) {
    const given = Object.hasOwn(fields, name) ? fields[name] : undefined;
    const value = typeof given === 'string' ? given.trim() : '';
    if (!/^[A-Za-z0-9_]{1,40}(\.[A-Za-z0-9_]{1,40}){0,3}$/.test(name) || value === '' || value.length > 120) return refuse(`Isi ${name} untuk cara kirim ini.`);
    setPath(option, name.split('.'), value);
  }
  const id = enqueueShip(ctx, { platform, shopId, orderId, packageId: null, option, optionLabel: chosen.label });
  if (id === null) return refuse('Pengiriman pesanan ini belum selesai. Periksa dulu di Sinkronisasi.', 409);
  const answer = await settle(ctx, id, 'Pengiriman diatur.');
  // Read the order again so the page shows the new state at once; a failure here is harmless.
  if (getOutboxRow(ctx.db, id)?.status === 'sent') await refreshOrder(ctx, platform, shopId, orderId).catch(() => undefined);
  return answer;
}

async function reply(ctx: Ctx, platform: Platform, shopId: string, conversationId: string, raw: string): Promise<ApiAnswer> {
  if (!ID_PATTERN.test(conversationId)) return missing();
  if (!shopCaps(ctx.db, platform, shopId).has('chat_reply')) return refuse('Chat toko ini tidak bisa dibalas lewat API.');
  const text = raw.trim();
  if (text === '') return refuse('Tulis balasannya dulu.');
  if (text.length > MAX_REPLY) return refuse(`Balasan paling panjang ${MAX_REPLY} huruf.`);
  const id = transaction(ctx.db, () => enqueueMessage(ctx, { platform, shopId, conversationId, text }));
  if (id === null) return refuse('Balasan sebelumnya di percakapan ini belum pasti terkirim. Periksa dulu.', 409);
  return settle(ctx, id, 'Balasan terkirim.');
}

async function label(ctx: Ctx, platform: Platform, shopId: string, orderId: string): Promise<ApiAnswer> {
  if (!orderStatus(ctx, platform, shopId, orderId)) return missing();
  if (!shopCaps(ctx.db, platform, shopId).has('label')) return refuse('Toko ini tidak menyediakan label lewat API.');
  const id = enqueueLabel(ctx, { platform, shopId, orderId, packageId: null });
  if (id === null) return refuse('Pembuatan label pesanan ini masih menunggu di Sinkronisasi.', 409);
  return settle(ctx, id, 'Label dibuat.');
}

/** Sends the row now when sending is on, and reports what really happened to it. */
async function settle(ctx: Ctx, id: number, done: string): Promise<ApiAnswer> {
  if (!sendEnabled(ctx.db)) return ok({ outcome: 'recorded', message: describeOutcome('recorded', done) });
  await sendNow(ctx, id);
  const status = getOutboxRow(ctx.db, id)?.status ?? 'unknown';
  return ok({ outcome: status, message: describeOutcome(status, done) });
}

async function queueAction(ctx: Ctx, id: number, action: string): Promise<ApiAnswer> {
  if (!getOutboxRow(ctx.db, id)) return missing();
  if (action === 'check') {
    const result = await checkUnknown(ctx, id);
    if (result === null) return refuse('Perubahan ini tidak perlu diperiksa.', 409);
    return ok({ message: getOutboxRow(ctx.db, id)?.error_note ?? 'Pemeriksaan selesai.' });
  }
  if (action === 'retry') {
    if (!retryFailed(ctx, id)) return refuse('Hanya perubahan yang gagal yang bisa dicoba lagi.', 409);
    kick(ctx);
    return ok({ message: 'Perubahan dijadwalkan ulang.' });
  }
  const result = resendAfterCheck(ctx, id);
  if (!result.ok) return refuse(result.error, 409);
  kick(ctx);
  return ok({ message: 'Diproses sebagai perubahan baru.' });
}

async function demoOrder(ctx: Ctx, demo: DemoApi | null, platform: string, shopId: string, action: string): Promise<ApiAnswer> {
  if (demo === null || !knownShop(ctx, platform, shopId)) return missing();
  const p = platform as Platform;
  const orderId = action === 'cancel' ? demo.simulateCancel(p, shopId) : demo.simulateNewOrder(p, shopId);
  if (orderId === null) return refuse('Tidak ada pesanan yang bisa dibatalkan di toko contoh ini.');
  // What the webhook would do: the order is read again and applied.
  await handleWebhookEvent(ctx, { id: `demo-${randomUUID()}`, type: 'order.updated', platform: p, shopId, orderId });
  kick(ctx);
  return ok({ orderId, message: action === 'cancel' ? `Pesanan contoh ${orderId} dibatalkan.` : `Pesanan contoh ${orderId} masuk.` });
}

// ---- helpers ----------------------------------------------------------------

/** Splits /api/shops/{platform}/{shopId}/{rest} and accepts only a shop that is stored here. */
export function shopPath(ctx: Ctx, path: string): { platform: Platform; shopId: string; rest: string } | null {
  const match = /^\/api\/shops\/([a-z_]+)\/([^/]+)\/(.+)$/.exec(path);
  if (!match) return null;
  const shopId = decode(match[2]);
  if (!knownShop(ctx, match[1] ?? '', shopId)) return null;
  return { platform: match[1] as Platform, shopId, rest: match[3] ?? '' };
}

function knownShop(ctx: Ctx, platform: string, shopId: string): boolean {
  return PLATFORMS.has(platform) && ID_PATTERN.test(shopId)
    && one<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM shops WHERE platform = ? AND shop_id = ?', platform, shopId)?.n === 1;
}

/** The stored status of an order, or null when this shop has no such order here. */
export function orderStatus(ctx: Ctx, platform: Platform, shopId: string, orderId: string): string | null {
  if (!ID_PATTERN.test(orderId)) return null;
  return one<{ status: string }>(ctx.db, 'SELECT status FROM orders WHERE platform = ? AND shop_id = ? AND order_id = ?', platform, shopId, orderId)?.status ?? null;
}

export function decode(value: string | undefined): string {
  try {
    return decodeURIComponent(value ?? '');
  } catch {
    return '';
  }
}

export function apiFailure(error: unknown): ApiAnswer {
  const code = error instanceof CuanApiError ? error.code : 'NETWORK';
  return { status: 502, body: { error: { code, message: describeError(code) } } };
}

function likeText(value: string): string {
  return `%${value.replace(/[\\%_]/g, '\\$&')}%`;
}

function pageOf(query: URLSearchParams, total: number): number {
  const wanted = Number(query.get('page') ?? '1');
  const last = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return Number.isInteger(wanted) && wanted >= 1 ? Math.min(wanted, last) : 1;
}

/** Sends waiting changes soon after the seller's action instead of at the next timer tick. */
function kick(ctx: Ctx): void {
  if (sendEnabled(ctx.db)) background(ctx, dispatchDue(ctx));
}

function background(ctx: Ctx, job: Promise<unknown>): void {
  void job.catch((error: unknown) => {
    const name = error instanceof Error ? error.name : 'Error';
    logActivity(ctx, 'error', `Tugas latar gagal: ${name}.`);
  });
}

/** Fills one required field at its path inside the option; names come from the API, checked before. */
function setPath(target: Record<string, unknown>, path: string[], value: string): void {
  let at = target;
  for (const part of path.slice(0, -1)) {
    const next = Object.hasOwn(at, part) ? at[part] : undefined;
    if (next === null || typeof next !== 'object' || Array.isArray(next)) {
      const made: Record<string, unknown> = Object.create(null);
      at[part] = made;
      at = made;
    } else at = next as Record<string, unknown>;
  }
  Object.defineProperty(at, path.at(-1)!, { value, enumerable: true, configurable: true, writable: true });
}
