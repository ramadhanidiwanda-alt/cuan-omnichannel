import { test } from 'node:test';
import assert from 'node:assert/strict';
import { all, getSetting, one, run } from '../src/db.ts';
import { CuanApiError, CuanTransportError, type OrderQuery } from '../src/cuan/api.ts';
import { DemoApi } from '../src/cuan/demo.ts';
import type { Order, Platform } from '../src/cuan/types.ts';
import { confirmMapping } from '../src/domain/stock.ts';
import { getSyncState, syncOrders } from '../src/domain/sync.ts';
import { dataFrom, historyProgress, loadHistory } from '../src/domain/history.ts';
import { addSku, connectAndBaseline, countRows, harness, skuQuantity, START, type Harness } from './helpers.ts';

const SHOP = ['shopee', 'demo-shopee-1'] as const;
const REF = { platform: 'shopee' as const, shopId: 'demo-shopee-1' };
const DAY = 24 * 3600_000;

/** The demo shop with extra old orders, an error on demand, and a record of what was read. */
class OldOrders extends DemoApi {
  extra: Order[] = [];
  reads: string[] = [];
  ranges: OrderQuery[] = [];
  failOn: ((orderId: string) => Error | null) | null = null;
  staleCursor = false;

  override async listOrders(query: OrderQuery) {
    if (query.platform !== 'shopee') return super.listOrders(query);
    this.ranges.push(query);
    if (this.staleCursor && query.cursor !== null) throw new CuanApiError('INVALID_REQUEST', 400, false, 'INVALID_REQUEST');
    const base = (await super.listOrders({ ...query, cursor: null })).orders;
    const extra = this.extra.filter((o) => o.updatedAt! >= query.updatedFrom && o.updatedAt! <= query.updatedTo)
      .map(({ orderId, status, platformStatus, updatedAt }) => ({ orderId, status, platformStatus, updatedAt }));
    const rows = [...base, ...extra];
    const start = Number(query.cursor ?? 0);
    return { orders: rows.slice(start, start + 50), nextCursor: start + 50 < rows.length ? String(start + 50) : null };
  }

  override async getOrder(platform: Platform, shopId: string, orderId: string) {
    this.reads.push(orderId);
    const error = this.failOn?.(orderId);
    if (error) throw error;
    const found = this.extra.find((o) => o.orderId === orderId);
    return found ? structuredClone(found) : super.getOrder(platform, shopId, orderId);
  }
}

function oldOrder(id: string, daysAgo: number, patch: Partial<Order> = {}): Order {
  const at = new Date(START - daysAgo * DAY).toISOString();
  return {
    orderId: id, status: 'completed', platformStatus: 'COMPLETED', createdAt: at, updatedAt: at, paidAt: at, shipBy: null, total: null, packages: [], platformData: {},
    items: [{ productId: 'P-1001', variantId: 'V-1', sku: 'KAOS-HITAM-M', name: 'Kaos', quantity: 1, price: { amount: '89000', currency: 'IDR' } }], ...patch,
  };
}

async function shopWith(extra: Order[]): Promise<{ h: Harness; api: OldOrders }> {
  const h = harness({ webhookUrl: null });
  const api = new OldOrders({ now: h.ctx.clock });
  h.api = h.ctx.api = api;
  addSku(h, 'KAOS-HITAM-M', 25);
  await connectAndBaseline(h);
  confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: 1 });
  api.extra = extra;
  api.reads = [];
  api.ranges = [];
  return { h, api };
}

const count = (h: Harness, like: string) => countRows(h.db, 'SELECT 1 FROM orders WHERE order_id LIKE ?', like);

test('history: 90 days in windows of at most 14 days, newest first, without touching stock, the queue or the cursor', async () => {
  const { h, api } = await shopWith([
    oldOrder('OLD-20', 20), oldOrder('OLD-NULL', 40, { createdAt: null }), oldOrder('OLD-89', 89), oldOrder('OLD-95', 95),
  ]);
  const cursor = getSetting(h.db, 'cursor:shopee:demo-shopee-1');
  const outbox = countRows(h.db, 'SELECT id FROM outbox');
  assert.deepEqual(historyProgress(h.db, [REF]), { state: 'waiting', doneDays: 0, totalDays: 90 });
  // The baseline began on 10 December 10:00 WIB, so the 11th is the first full day.
  assert.equal(dataFrom(h.db, [REF]), '2026-12-11');

  h.advance(60 * 60_000);
  assert.equal(await loadHistory(h.ctx, ...SHOP), 'ok');
  assert.deepEqual(historyProgress(h.db, [REF]), { state: 'done', doneDays: 90, totalDays: 90 });
  assert.equal(dataFrom(h.db, [REF]), '2026-09-26');
  assert.equal(count(h, 'OLD-%'), 3, 'an order older than 90 days is not read');
  assert.ok(api.ranges.every((q) => Date.parse(q.updatedTo) - Date.parse(q.updatedFrom) <= 14 * DAY));
  assert.ok(api.ranges.every((q, i) => i === 0 || q.updatedTo <= api.ranges[i - 1]!.updatedTo), 'newest window first');

  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 25);
  assert.equal(countRows(h.db, "SELECT id FROM stock_movements WHERE order_id LIKE 'OLD-%' AND kind = 'baseline'"), 3);
  assert.equal(countRows(h.db, "SELECT id FROM stock_movements WHERE kind <> 'baseline'"), 0);
  assert.equal(countRows(h.db, 'SELECT id FROM outbox'), outbox);
  assert.equal(getSetting(h.db, 'cursor:shopee:demo-shopee-1'), cursor);
  assert.equal(countRows(h.db, 'SELECT order_id FROM order_status_events'), 0, 'the real moment of an old status is not known');

  const lists = api.ranges.length;
  assert.equal(await loadHistory(h.ctx, ...SHOP), 'ok');
  assert.equal(api.ranges.length, lists, 'a finished load asks nothing more');
});

test('history: an order it loaded and that is cancelled later gives no stock back, but the change is seen', async () => {
  const order = oldOrder('OLD-20', 20, { status: 'shipped' });
  const { h } = await shopWith([order]);
  await loadHistory(h.ctx, ...SHOP);
  h.advance(3600_000);
  order.status = 'cancelled';
  order.updatedAt = h.ctx.clock().toISOString();
  h.advance(1000);
  await syncOrders(h.ctx, ...SHOP);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 25);
  assert.deepEqual(all<{ status: string }>(h.db, "SELECT status FROM order_status_events WHERE order_id = 'OLD-20'").map((e) => e.status), ['cancelled']);
});

test('history: a rate limit in the middle keeps what was read, and the next run goes on there', async () => {
  const { h, api } = await shopWith(Array.from({ length: 70 }, (_, i) => oldOrder(`OLD-${100 + i}`, 20)));
  api.failOn = (id) => id === 'OLD-160' ? new CuanApiError('RATE_LIMITED', 429, true, 'RATE_LIMITED') : null;
  assert.equal(await loadHistory(h.ctx, ...SHOP), 'failed');
  assert.equal(count(h, 'OLD-%'), 60);
  assert.equal(getSyncState(h.db, 'history:shopee:demo-shopee-1')?.error_code, 'RATE_LIMITED');
  const stopped = historyProgress(h.db, [REF]);
  assert.equal(stopped.state, 'failed');
  assert.equal(stopped.doneDays, 14);
  assert.equal(dataFrom(h.db, [REF]), '2026-12-11', 'a window that is not finished does not count');

  api.failOn = null;
  api.reads = [];
  assert.equal(await loadHistory(h.ctx, ...SHOP), 'ok');
  assert.equal(count(h, 'OLD-%'), 70);
  assert.equal(api.reads.length, 10, 'orders already stored are not read again');
  assert.equal(historyProgress(h.db, [REF]).state, 'done');
});

test('history: a page cursor that is too old by the next run starts the window again', async () => {
  const { h, api } = await shopWith(Array.from({ length: 70 }, (_, i) => oldOrder(`OLD-${100 + i}`, 20)));
  api.failOn = (id) => id === 'OLD-160' ? new CuanApiError('PROVIDER_ERROR', 502, true, 'PROVIDER_ERROR') : null;
  await loadHistory(h.ctx, ...SHOP);
  api.failOn = null;
  api.staleCursor = true;
  assert.equal(await loadHistory(h.ctx, ...SHOP), 'failed');
  api.staleCursor = false;
  assert.equal(await loadHistory(h.ctx, ...SHOP), 'ok');
  assert.equal(count(h, 'OLD-%'), 70);
});

test('history: one run reads at most 200 orders; the next runs do the rest; an order that is gone is skipped', async () => {
  const { h, api } = await shopWith(Array.from({ length: 230 }, (_, i) => oldOrder(`OLD-${100 + i}`, 20)));
  api.failOn = (id) => id === 'OLD-101' ? new CuanApiError('ORDER_NOT_FOUND', 404, false, 'ORDER_NOT_FOUND') : null;
  assert.equal(await loadHistory(h.ctx, ...SHOP), 'ok');
  assert.equal(api.reads.length, 200);
  assert.equal(count(h, 'OLD-%'), 199);
  assert.equal(historyProgress(h.db, [REF]).state, 'waiting');
  assert.equal(await loadHistory(h.ctx, ...SHOP), 'ok');
  assert.equal(count(h, 'OLD-%'), 229);
  assert.equal(historyProgress(h.db, [REF]).state, 'done');
});

test('history: rows of an earlier version get their prices, and a counted sale keeps its stock', async () => {
  const { h, api } = await shopWith([]);
  h.advance(60_000);
  const sold = api.simulateNewOrder('shopee', 'demo-shopee-1');
  h.advance(60_000);
  await syncOrders(h.ctx, ...SHOP);
  const left = skuQuantity(h.db, 'KAOS-HITAM-M');
  assert.ok(left < 25);
  // As the earlier version stored them.
  run(h.db, 'UPDATE orders SET detail = NULL, paid_at = NULL');
  run(h.db, 'UPDATE order_lines SET price_amount = NULL, price_currency = NULL');
  assert.equal(await loadHistory(h.ctx, ...SHOP), 'ok');
  assert.equal(countRows(h.db, "SELECT 1 FROM orders WHERE platform = 'shopee' AND (detail IS NOT '2' OR paid_at IS NULL)"), 0);
  assert.equal(countRows(h.db, "SELECT 1 FROM order_lines WHERE platform = 'shopee' AND price_amount IS NULL"), 0);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), left);
  assert.equal(countRows(h.db, "SELECT id FROM stock_movements WHERE order_id = ? AND kind = 'baseline'", sold), 0, 'still a counted sale');
});

test('history: a sale that comes in during the load is left to the catch-up, which counts it', async () => {
  const { h, api } = await shopWith([]);
  h.advance(60_000);
  // Found by the list with an old update time, though it was created after the connection.
  const sale = oldOrder('NEW-1', 1, { createdAt: h.ctx.clock().toISOString(), status: 'ready_to_ship' });
  api.extra = [sale];
  await loadHistory(h.ctx, ...SHOP);
  assert.equal(count(h, 'NEW-1'), 0);
  sale.updatedAt = h.ctx.clock().toISOString();
  h.advance(60_000);
  await syncOrders(h.ctx, ...SHOP);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 24);
});

test('history: nothing to load without a baseline or an order shop; one shop without data holds back the common start', async () => {
  const h = harness({ webhookUrl: null });
  assert.deepEqual(historyProgress(h.db, []), { state: 'done', doneDays: 0, totalDays: 0 });
  assert.equal(dataFrom(h.db, []), null);
  await connectAndBaseline(h);
  run(h.db, "INSERT INTO shops (platform, shop_id, capabilities) VALUES ('shopee', 'new-shop', 'orders'), ('shopee', 'no-orders', 'products')");
  assert.equal(await loadHistory(h.ctx, 'shopee', 'new-shop'), 'disabled');
  assert.equal(await loadHistory(h.ctx, 'shopee', 'no-orders'), 'disabled');
  assert.equal(one(h.db, "SELECT 1 FROM sync_state WHERE scope LIKE 'history:%'"), undefined);
  assert.equal(dataFrom(h.db, [REF, { platform: 'shopee', shopId: 'new-shop' }]), null);
  assert.equal(dataFrom(h.db, [REF, { platform: 'shopee', shopId: 'no-orders' }]), '2026-12-11');
  assert.equal(historyProgress(h.db, [REF, { platform: 'shopee', shopId: 'no-orders' }]).totalDays, 90);
});

test('history: one order the platform cannot answer is left out after three runs, and named', async () => {
  for (const error of [new CuanApiError('PROVIDER_ERROR', 502, true, 'PROVIDER_ERROR'), new CuanTransportError('timeout')]) {
    const { h, api } = await shopWith(Array.from({ length: 70 }, (_, i) => oldOrder(`OLD-${100 + i}`, 20)));
    api.failOn = (id) => id === 'OLD-160' ? error : null;
    for (let i = 0; i < 3; i++) assert.equal(await loadHistory(h.ctx, ...SHOP), 'failed');
    assert.equal(await loadHistory(h.ctx, ...SHOP), 'ok');
    assert.equal(count(h, 'OLD-%'), 69);
    assert.equal(historyProgress(h.db, [REF]).state, 'done');
    assert.equal(countRows(h.db, "SELECT id FROM activity WHERE message LIKE '%OLD-160%'"), 1);
  }
});

test('history: a quota that is used up never makes it leave an order out', async () => {
  const { h, api } = await shopWith([oldOrder('OLD-1', 20)]);
  api.failOn = () => new CuanApiError('RATE_LIMITED', 429, true, 'RATE_LIMITED');
  for (let i = 0; i < 5; i++) await loadHistory(h.ctx, ...SHOP);
  api.failOn = null;
  assert.equal(await loadHistory(h.ctx, ...SHOP), 'ok');
  assert.equal(count(h, 'OLD-%'), 1);
});
