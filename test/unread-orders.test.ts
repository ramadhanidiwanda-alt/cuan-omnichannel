import { test } from 'node:test';
import assert from 'node:assert/strict';
import { all, getSetting, one, transaction, type Db } from '../src/db.ts';
import { CuanApiError, CuanTransportError } from '../src/cuan/api.ts';
import { DemoApi } from '../src/cuan/demo.ts';
import type { Order, Platform } from '../src/cuan/types.ts';
import { loadHistory } from '../src/domain/history.ts';
import { confirmMapping } from '../src/domain/stock.ts';
import { connectShops, getSyncState, handleWebhookEvent, recordOrder, syncOrders, unreadOrders } from '../src/domain/sync.ts';
import { readApi } from '../src/web/api.ts';
import { addSku, harness, skuQuantity, START, syncAllProducts, type Harness } from './helpers.ts';

const SHOP = ['shopee', 'demo-shopee-1'] as const;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** The demo shop with orders of our own, and an error per order on demand. */
class Shop extends DemoApi {
  mine: Order[] = [];
  reads: string[] = [];
  errors = new Map<string, Error>();
  /** Runs before an order is answered, to let something else happen in between. */
  onRead: (orderId: string) => Promise<void> | void = () => {};

  override async listOrders(query: Parameters<DemoApi['listOrders']>[0]) {
    if (query.platform !== 'shopee') return super.listOrders(query);
    const orders = this.mine.filter((o) => o.updatedAt! >= query.updatedFrom && o.updatedAt! <= query.updatedTo)
      .map(({ orderId, status, platformStatus, updatedAt }) => ({ orderId, status, platformStatus, updatedAt }));
    return { orders, nextCursor: null };
  }

  override async getOrder(platform: Platform, shopId: string, orderId: string) {
    this.reads.push(orderId);
    await this.onRead(orderId);
    const error = this.errors.get(orderId);
    if (error) throw error;
    const found = this.mine.find((o) => o.orderId === orderId);
    return found ? structuredClone(found) : super.getOrder(platform, shopId, orderId);
  }
}

function order(id: string, at: number, quantity = 1, patch: Partial<Order> = {}): Order {
  const time = new Date(at).toISOString();
  return {
    orderId: id, status: 'ready_to_ship', platformStatus: 'READY_TO_SHIP', createdAt: time, updatedAt: time, paidAt: time, shipBy: null, total: null, packages: [], platformData: {},
    items: [{ productId: 'P-1001', variantId: 'V-1', sku: 'KAOS', name: 'Kaos', quantity, price: { amount: '89000', currency: 'IDR' } }], ...patch,
  };
}

// The two answers of the API for one order it cannot give. It marks every failed read of a platform as repeatable.
const notFound = () => new CuanApiError('ORDER_NOT_FOUND', 404, false, 'ORDER_NOT_FOUND');
const refused = () => new CuanApiError('PROVIDER_ERROR', 500, true, 'PROVIDER_ERROR');

/** A connected shop whose product is paired with a SKU of 25 pieces. `before` are the orders of the first catch-up. */
async function shopWith(before: Order[], errors: Array<[string, Error]> = [], runs = 1): Promise<{ h: Harness; api: Shop }> {
  const h = harness({ webhookUrl: null });
  const api = new Shop({ now: h.ctx.clock });
  h.api = h.ctx.api = api;
  api.mine = before;
  api.errors = new Map(errors);
  await connectShops(h.ctx);
  for (let i = 0; i < runs; i++) {
    if (i > 0) h.advance(5 * MINUTE);
    await syncOrders(h.ctx, ...SHOP);
  }
  await syncAllProducts(h);
  addSku(h, 'KAOS', 25);
  confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: 1 });
  return { h, api };
}

const stored = (db: Db) => all<{ order_id: string }>(db, 'SELECT order_id FROM orders ORDER BY order_id').map((r) => r.order_id);
const cursor = (h: Harness) => getSetting(h.db, 'cursor:shopee:demo-shopee-1');
const logged = (h: Harness, text: string) => all<{ message: string }>(h.db, 'SELECT message FROM activity').filter((a) => a.message.includes(text)).length;

test('an order that is gone does not hold back the others, and counts once when it can be read later', async () => {
  const { h, api } = await shopWith([]);
  h.advance(10 * MINUTE);
  api.mine = [order('A', START + 5 * MINUTE), order('BAD', START + 6 * MINUTE, 3), order('C', START + 7 * MINUTE)];
  api.errors.set('BAD', notFound());

  assert.equal(await syncOrders(h.ctx, ...SHOP), 'ok');
  assert.deepEqual(stored(h.db), ['A', 'C']);
  assert.equal(skuQuantity(h.db, 'KAOS'), 23);
  assert.deepEqual(unreadOrders(h.db, ...SHOP), ['BAD']);
  assert.equal(logged(h, 'BAD'), 1);

  // The cursor is past it now, so only the kept row brings it back.
  h.advance(60 * MINUTE);
  assert.equal(await syncOrders(h.ctx, ...SHOP), 'ok');
  assert.deepEqual(unreadOrders(h.db, ...SHOP), ['BAD'], 'still kept');
  assert.equal(logged(h, 'BAD'), 1, 'told once');

  api.errors.clear();
  for (let i = 0; i < 2; i++) {
    h.advance(60 * MINUTE);
    assert.equal(await syncOrders(h.ctx, ...SHOP), 'ok');
    assert.equal(skuQuantity(h.db, 'KAOS'), 20, 'taken off exactly once');
  }
  assert.deepEqual(unreadOrders(h.db, ...SHOP), []);
});

test('an order skipped in the first catch-up never moves stock, also when its age is not known', async () => {
  const { h, api } = await shopWith([order('OLD', START - DAY), order('BAD', START - DAY, 3, { createdAt: null })], [['BAD', notFound()]]);
  assert.equal(getSetting(h.db, 'baseline:shopee:demo-shopee-1'), '1', 'the first catch-up is finished');
  assert.deepEqual(stored(h.db), ['OLD']);

  api.errors.clear();
  h.advance(10 * MINUTE);
  assert.equal(await syncOrders(h.ctx, ...SHOP), 'ok');
  assert.deepEqual(stored(h.db), ['BAD', 'OLD']);
  assert.equal(skuQuantity(h.db, 'KAOS'), 25);
  api.mine[1] = order('BAD', START - DAY, 3, { createdAt: null, status: 'cancelled', updatedAt: new Date(START + 15 * MINUTE).toISOString() });
  h.advance(10 * MINUTE);
  await syncOrders(h.ctx, ...SHOP);
  assert.equal(skuQuantity(h.db, 'KAOS'), 25, 'nor does its cancellation');
});

for (const [name, error] of [['a refusal of the platform', refused()], ['a timeout', new CuanTransportError('TimeoutError')]] as const) {
  test(`${name} fails the run and keeps the cursor; only an order that keeps failing is skipped`, async () => {
    const { h, api } = await shopWith([]);
    const before = cursor(h);
    h.advance(10 * MINUTE);
    api.mine = [order('A', START + 5 * MINUTE), order('BAD', START + 6 * MINUTE)];
    api.errors.set('BAD', error);
    for (let i = 0; i < 2; i++) {
      assert.equal(await syncOrders(h.ctx, ...SHOP), 'failed');
      assert.equal(cursor(h), before);
      assert.deepEqual(stored(h.db), []);
      assert.deepEqual(unreadOrders(h.db, ...SHOP), [], 'a failed run is shown as failed, not as a skipped order');
      h.advance(5 * MINUTE);
    }
    assert.equal(await syncOrders(h.ctx, ...SHOP), 'ok');
    assert.notEqual(cursor(h), before);
    assert.deepEqual(stored(h.db), ['A']);
    assert.deepEqual(unreadOrders(h.db, ...SHOP), ['BAD']);

    h.advance(60 * MINUTE);
    assert.equal(await syncOrders(h.ctx, ...SHOP), 'ok', 'a skipped order never fails a later run');
  });
}

test('the first catch-up also gets past an order the platform keeps refusing', async () => {
  const { h } = await shopWith([order('A', START - DAY), order('BAD', START - DAY)], [['BAD', refused()]], 3);
  assert.equal(getSetting(h.db, 'baseline:shopee:demo-shopee-1'), '1');
  assert.deepEqual(stored(h.db), ['A']);
});

test('the count of an order that failed once and is no longer listed is cleaned up', async () => {
  const { h, api } = await shopWith([]);
  h.advance(10 * MINUTE);
  api.mine = [order('A', START + 5 * MINUTE)];
  api.errors.set('A', refused());
  assert.equal(await syncOrders(h.ctx, ...SHOP), 'failed');
  api.mine = [];
  h.advance(2 * DAY);
  assert.equal(await syncOrders(h.ctx, ...SHOP), 'ok');
  assert.deepEqual(all(h.db, 'SELECT * FROM unread_orders'), []);
  assert.equal(logged(h, 'Pesanan A'), 0, 'it was never skipped, so there is nothing to tell');
});

for (const [code, status] of [['ACCESS_DENIED', 403], ['API_KEY_INVALID', 401], ['RATE_LIMITED', 429], ['HUB_BUSY', 503], ['SHOP_NOT_FOUND', 404]] as const) {
  test(`${code} is about the shop or the key: no order is ever skipped for it`, async () => {
    const { h, api } = await shopWith([]);
    const before = cursor(h);
    h.advance(10 * MINUTE);
    api.mine = [order('A', START + 5 * MINUTE)];
    api.errors.set('A', new CuanApiError(code, status, false, code));
    for (let i = 0; i < 5; i++) {
      assert.equal(await syncOrders(h.ctx, ...SHOP), 'failed');
      h.advance(5 * MINUTE);
    }
    assert.equal(getSyncState(h.db, 'orders:shopee:demo-shopee-1')?.error_code, code);
    assert.equal(cursor(h), before);
    assert.deepEqual(unreadOrders(h.db, ...SHOP), []);
    api.errors.clear();
    assert.equal(await syncOrders(h.ctx, ...SHOP), 'ok');
    assert.equal(skuQuantity(h.db, 'KAOS'), 24);
  });
}

test('a webhook that can read a skipped order settles it, and the catch-up does not count it again', async () => {
  const { h, api } = await shopWith([]);
  h.advance(10 * MINUTE);
  api.mine = [order('BAD', START + 5 * MINUTE, 2)];
  api.errors.set('BAD', notFound());
  await syncOrders(h.ctx, ...SHOP);
  api.errors.clear();
  await handleWebhookEvent(h.ctx, { id: 'e1', type: 'order.updated', platform: 'shopee', shopId: 'demo-shopee-1', orderId: 'BAD' });
  assert.deepEqual(unreadOrders(h.db, ...SHOP), []);
  assert.equal(skuQuantity(h.db, 'KAOS'), 23);
  await syncOrders(h.ctx, ...SHOP);
  assert.equal(skuQuantity(h.db, 'KAOS'), 23);
});

test('a change that cannot be read leaves the stored order as it was until it can', async () => {
  const { h, api } = await shopWith([]);
  h.advance(10 * MINUTE);
  api.mine = [order('A', START + 5 * MINUTE, 2)];
  await syncOrders(h.ctx, ...SHOP);
  h.advance(10 * MINUTE);
  api.mine = [order('A', START + 5 * MINUTE, 2, { status: 'cancelled', updatedAt: new Date(START + 15 * MINUTE).toISOString() })];
  api.errors.set('A', notFound());
  await syncOrders(h.ctx, ...SHOP);
  assert.equal(skuQuantity(h.db, 'KAOS'), 23);
  assert.equal(one<{ status: string }>(h.db, "SELECT status FROM orders WHERE order_id = 'A'")?.status, 'ready_to_ship');
  api.errors.clear();
  h.advance(60 * MINUTE);
  await syncOrders(h.ctx, ...SHOP);
  assert.equal(skuQuantity(h.db, 'KAOS'), 25);
});

test('retries of skipped orders are limited per run and take turns; the report history leaves them alone', async () => {
  const bad = Array.from({ length: 15 }, (_, i) => `BAD-${String(i).padStart(2, '0')}`);
  const { h, api } = await shopWith(bad.map((id) => order(id, START - DAY)), bad.map((id) => [id, notFound()]));
  api.reads = [];
  h.advance(60 * MINUTE);
  await syncOrders(h.ctx, ...SHOP);
  assert.equal(api.reads.length, 10);
  h.advance(5 * MINUTE);
  await syncOrders(h.ctx, ...SHOP);
  assert.equal(new Set(api.reads).size, 15, 'each one got its turn');

  api.errors = new Map(bad.map((id) => [id, new CuanTransportError('TimeoutError')]));
  api.reads = [];
  h.advance(5 * MINUTE);
  assert.equal(await syncOrders(h.ctx, ...SHOP), 'ok');
  assert.equal(api.reads.length, 1, 'one timeout is enough for a run');

  api.reads = [];
  assert.equal(await loadHistory(h.ctx, ...SHOP), 'ok');
  assert.deepEqual(api.reads, []);
});

test('an order the shop has not listed for 30 days is given up after enough tries, and the log says so', async () => {
  const { h, api } = await shopWith([order('OLD', START - DAY, 3, { createdAt: null })], [['OLD', notFound()]]);
  h.advance(31 * DAY);
  await syncOrders(h.ctx, ...SHOP);
  assert.deepEqual(unreadOrders(h.db, ...SHOP), ['OLD'], 'not right after the server was off for a month');
  for (let i = 0; i < 100; i++) {
    h.advance(5 * MINUTE);
    await syncOrders(h.ctx, ...SHOP);
  }
  assert.deepEqual(unreadOrders(h.db, ...SHOP), []);
  assert.equal(logged(h, 'Pesanan OLD'), 2);

  // The shop lists it once more after all. It was sold before the connection, so it still moves nothing.
  api.errors.clear();
  api.mine = [order('OLD', START, 3, { createdAt: null, updatedAt: h.ctx.clock().toISOString() })];
  h.advance(5 * MINUTE);
  await syncOrders(h.ctx, ...SHOP);
  assert.deepEqual(stored(h.db), ['OLD']);
  assert.equal(skuQuantity(h.db, 'KAOS'), 25);
});

test('several refused orders are counted together, so the shop is not held up for each of them', async () => {
  const { h, api } = await shopWith([]);
  h.advance(10 * MINUTE);
  const bad = Array.from({ length: 8 }, (_, i) => `BAD-${i}`);
  api.mine = [...bad.map((id) => order(id, START + 5 * MINUTE)), order('Z', START + 5 * MINUTE)];
  for (const id of bad) api.errors.set(id, refused());
  const outcomes = [];
  for (let i = 0; i < 3; i++) {
    outcomes.push(await syncOrders(h.ctx, ...SHOP));
    h.advance(5 * MINUTE);
  }
  assert.deepEqual(outcomes, ['failed', 'failed', 'ok']);
  assert.deepEqual(stored(h.db), ['Z']);
  assert.equal(unreadOrders(h.db, ...SHOP).length, 8);
});

test('quick reloads during a short outage skip nothing', async () => {
  const { h, api } = await shopWith([]);
  h.advance(10 * MINUTE);
  api.mine = [order('A', START + 5 * MINUTE)];
  api.errors.set('A', refused());
  for (let i = 0; i < 6; i++) {
    assert.equal(await syncOrders(h.ctx, ...SHOP), 'failed');
    h.advance(10_000);
  }
  assert.deepEqual(unreadOrders(h.db, ...SHOP), []);
});

test('an answer without an API code is not taken for a missing order', async () => {
  const { h, api } = await shopWith([]);
  h.advance(10 * MINUTE);
  api.mine = [order('A', START + 5 * MINUTE)];
  api.errors.set('A', new CuanApiError('HTTP_404', 404, false, 'HTTP_404'));
  assert.equal(await syncOrders(h.ctx, ...SHOP), 'failed');
});

test('an old answer that arrives late does not settle an order whose newer state could not be read', async () => {
  const { h, api } = await shopWith([]);
  h.advance(10 * MINUTE);
  const before = order('A', START + 5 * MINUTE, 2);
  const after = order('A', START + 5 * MINUTE, 2, { status: 'cancelled', updatedAt: new Date(START + 15 * MINUTE).toISOString() });
  api.mine = [before];
  await syncOrders(h.ctx, ...SHOP);
  assert.equal(skuQuantity(h.db, 'KAOS'), 23);

  h.advance(10 * MINUTE);
  api.mine = [after, order('Z', START + 16 * MINUTE)];
  api.errors.set('A', notFound());
  api.onRead = (id) => { if (id === 'Z') transaction(h.db, () => recordOrder(h.ctx, ...SHOP, before, false)); };
  await syncOrders(h.ctx, ...SHOP);
  assert.deepEqual(unreadOrders(h.db, ...SHOP), ['A']);

  // The same for a retry that still gets the old state.
  api.onRead = () => {};
  api.errors.clear();
  const list = api.mine;
  api.mine = [before];
  h.advance(60 * MINUTE);
  await syncOrders(h.ctx, ...SHOP);
  assert.deepEqual(unreadOrders(h.db, ...SHOP), ['A']);

  api.mine = list;
  h.advance(5 * MINUTE);
  await syncOrders(h.ctx, ...SHOP);
  assert.deepEqual(unreadOrders(h.db, ...SHOP), []);
  assert.equal(skuQuantity(h.db, 'KAOS'), 24, 'the cancelled pieces are back, Z is taken off');
});

test('an order a webhook stored during the run is not shown as unread', async () => {
  const { h, api } = await shopWith([]);
  h.advance(10 * MINUTE);
  const a = order('A', START + 5 * MINUTE);
  api.mine = [a];
  api.errors.set('A', notFound());
  api.onRead = () => { transaction(h.db, () => recordOrder(h.ctx, ...SHOP, a, false)); };
  assert.equal(await syncOrders(h.ctx, ...SHOP), 'ok');
  assert.deepEqual(unreadOrders(h.db, ...SHOP), []);
  assert.equal(skuQuantity(h.db, 'KAOS'), 24);
});

test('new orders are stored before skipped ones are tried again, and one refused by the key does not stay first', async () => {
  const { h, api } = await shopWith([order('BAD', START - DAY), order('GOOD', START - DAY)], [['BAD', notFound()], ['GOOD', notFound()]]);
  api.errors = new Map([['BAD', new CuanApiError('ACCESS_DENIED', 403, false, 'ACCESS_DENIED')]]);
  h.advance(60 * MINUTE);
  api.mine = [...api.mine, order('NEW', START + 50 * MINUTE)];
  let storedAtRetry: string[] = [];
  api.onRead = (id) => { if (id === 'BAD') storedAtRetry = stored(h.db); };
  assert.equal(await syncOrders(h.ctx, ...SHOP), 'ok');
  assert.deepEqual(storedAtRetry, ['NEW']);
  h.advance(5 * MINUTE);
  await syncOrders(h.ctx, ...SHOP);
  assert.deepEqual(stored(h.db), ['GOOD', 'NEW']);
});

test('the pages and reports say how many orders are missing, per shop', async () => {
  const { h } = await shopWith([order('BAD', START - DAY)], [['BAD', notFound()]]);
  const ask = async (path: string, query = '') => (await readApi(h.ctx, path, new URLSearchParams(query))).body as Record<string, unknown>;
  const shops = (await ask('/api/shops')).shops as Array<{ platform: string; unreadOrders: string[] }>;
  assert.deepEqual(shops.map((s) => [s.platform, s.unreadOrders.length]).filter(([, n]) => n), [['shopee', 1]]);
  assert.deepEqual((await ask('/api/shops/shopee/demo-shopee-1/orders')).unreadOrders, ['BAD']);
  const missing = async (shop: string) => ((await ask('/api/reports/finance', `shop=${shop}`)).quality as { unreadOrders: number }).unreadOrders;
  assert.equal(await missing('shopee:demo-shopee-1'), 1);
  assert.equal(await missing('tiktok_shop:demo-tiktok-1'), 0);
});
