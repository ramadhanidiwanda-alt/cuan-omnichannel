import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DemoApi } from '../src/cuan/demo.ts';
import { CuanTransportError } from '../src/cuan/api.ts';
import type { Ctx } from '../src/domain/context.ts';
import { connectShops, handleWebhookEvent, recordOrder, syncOrders } from '../src/domain/sync.ts';
import { confirmMapping } from '../src/domain/stock.ts';
import { all, one, getSetting, openDatabase, transaction } from '../src/db.ts';
import { addSku, connectAndBaseline, harness, skuQuantity, START } from './helpers.ts';

test('catch-up finds an order that no webhook reported, and does not count it twice', async () => {
  const h = harness({ webhookUrl: null });
  addSku(h, 'KAOS-HITAM-M', 25);
  await connectAndBaseline(h);
  confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: 1 });
  h.advance(10 * 60 * 1000);
  // A sale happens in the shop; nothing is sent to us.
  const orderId = h.demo.simulateNewOrder('shopee', 'demo-shopee-1');
  const qty = (await h.api.getOrder('shopee', 'demo-shopee-1', orderId)).items.find((i) => i.sku === 'KAOS-HITAM-M')?.quantity ?? 0;
  assert.ok(qty > 0);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 25, 'no webhook, so nothing has happened yet');

  assert.equal(await syncOrders(h.ctx, 'shopee', 'demo-shopee-1'), 'ok');
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 25 - qty, 'catch-up found the missed order');

  h.advance(5 * 60 * 1000);
  assert.equal(await syncOrders(h.ctx, 'shopee', 'demo-shopee-1'), 'ok');
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 25 - qty, 'the overlapping window re-reads it and changes nothing');
});

test('catch-up after 20 days without running reads in windows of at most 14 days and finds the order', async () => {
  const h = harness({ webhookUrl: null });
  addSku(h, 'KAOS-HITAM-M', 25);
  await connectAndBaseline(h);
  confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: 1 });
  h.advance(20 * 24 * 3600 * 1000);
  const orderId = h.demo.simulateNewOrder('shopee', 'demo-shopee-1');
  const qty = (await h.api.getOrder('shopee', 'demo-shopee-1', orderId)).items.find((i) => i.sku === 'KAOS-HITAM-M')?.quantity ?? 0;
  // The last cursor is the baseline run, 20 days ago: the window must be split to be allowed.
  assert.equal(await syncOrders(h.ctx, 'shopee', 'demo-shopee-1'), 'ok');
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 25 - qty);
  assert.equal(getSetting(h.db, 'cursor:shopee:demo-shopee-1'), new Date(START + 20 * 24 * 3600 * 1000).toISOString());
});

test('a failed catch-up does not move the cursor, so the next run still covers the gap', async () => {
  let failNext = false;
  let now = START;
  const demo = new DemoApi({ now: () => new Date(now), fault: (op) => { if (failNext && op === 'getOrder') throw new CuanTransportError('reset'); } });
  const demoRef = demo;
  const db = openDatabase(':memory:');
  const ctx: Ctx = { db, api: demo, clock: () => new Date(now), demo: true, webhookUrl: null, busy: new Set(), dispatching: null };
  await connectShops(ctx);
  await syncOrders(ctx, 'shopee', 'demo-shopee-1');
  const cursorBefore = getSetting(db, 'cursor:shopee:demo-shopee-1');

  now += 60 * 60 * 1000;
  demoRef.simulateNewOrder('shopee', 'demo-shopee-1');
  failNext = true;
  assert.equal(await syncOrders(ctx, 'shopee', 'demo-shopee-1'), 'failed');
  assert.equal(getSetting(db, 'cursor:shopee:demo-shopee-1'), cursorBefore, 'cursor did not move');
  assert.equal(one<{ state: string; error_code: string }>(db, "SELECT state, error_code FROM sync_state WHERE scope = 'orders:shopee:demo-shopee-1'")?.state, 'failed');

  failNext = false;
  assert.equal(await syncOrders(ctx, 'shopee', 'demo-shopee-1'), 'ok');
  assert.equal(one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM orders WHERE order_id LIKE ?', 'DEMO-%')?.n, 4, 'the missed order is now stored');
});

test('two catch-ups running at the same time for one shop: the second one is refused', async () => {
  const h = harness({ webhookUrl: null });
  await connectAndBaseline(h);
  const first = syncOrders(h.ctx, 'shopee', 'demo-shopee-1');
  const second = await syncOrders(h.ctx, 'shopee', 'demo-shopee-1');
  assert.equal(second, 'busy');
  assert.equal(await first, 'ok');
});

test('item prices, payment and cash on delivery are stored; what the platform does not tell stays null', async () => {
  const h = harness({ webhookUrl: null });
  await connectAndBaseline(h);
  const order = await h.api.getOrder('shopee', 'demo-shopee-1', 'DEMO-00001');
  const store = (platformData: Record<string, unknown>) => transaction(h.db, () => recordOrder(h.ctx, 'shopee', 'demo-shopee-1', { ...order, platformData }, false));
  const row = () => ({ ...one<object>(h.db, "SELECT paid_at, payment_method, cod, detail FROM orders WHERE order_id = 'DEMO-00001'") });
  assert.deepEqual(row(), { paid_at: order.paidAt, payment_method: null, cod: null, detail: '2' });
  store({ cod: true, paymentMethod: 'Bayar di tempat' });
  assert.deepEqual(row(), { paid_at: order.paidAt, payment_method: 'Bayar di tempat', cod: '1', detail: '2' });
  store({ cod: false, paymentMethod: 7 });
  assert.deepEqual(row(), { paid_at: order.paidAt, payment_method: null, cod: '0', detail: '2' });
  assert.deepEqual({ ...one<object>(h.db, "SELECT price_amount, price_currency FROM order_lines WHERE order_id = 'DEMO-00001'") }, { price_amount: '89000', price_currency: 'IDR' });
});

test('status moments are recorded only for changes seen here, not for the status an old order already had', async () => {
  const h = harness({ webhookUrl: null });
  await connectAndBaseline(h);
  const events = () => all<{ order_id: string; status: string; at: string }>(h.db, 'SELECT order_id, status, at FROM order_status_events ORDER BY at, status').map((e) => ({ ...e }));
  assert.deepEqual(events(), [], 'the baseline has no known moments');

  h.advance(3600_000);
  const cancelledAt = h.ctx.clock().toISOString();
  h.demo.silentlyCancel('shopee', 'demo-shopee-1', 'DEMO-00001');
  h.advance(3600_000);
  const createdAt = h.ctx.clock().toISOString();
  const fresh = h.demo.simulateNewOrder('shopee', 'demo-shopee-1');
  h.advance(60_000);
  await syncOrders(h.ctx, 'shopee', 'demo-shopee-1');
  const expected = [{ order_id: 'DEMO-00001', status: 'cancelled', at: cancelledAt }, { order_id: fresh, status: 'ready_to_ship', at: createdAt }];
  assert.deepEqual(events(), expected, 'the moment is that of the platform');

  h.advance(60_000);
  await handleWebhookEvent(h.ctx, { id: 'evt_again', type: 'order.updated', platform: 'shopee', shopId: 'demo-shopee-1', orderId: fresh });
  assert.deepEqual(events(), expected, 'the same status again adds nothing');
});
