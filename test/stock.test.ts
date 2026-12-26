import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addSku, connectAndBaseline, countRows, harness, skuQuantity } from './helpers.ts';
import { getSku, stockHistory, updateSku, confirmMapping, reconcileOrderStock, suggestMappings } from '../src/domain/stock.ts';
import { recordOrder, handleWebhookEvent } from '../src/domain/sync.ts';
import { one } from '../src/db.ts';
import type { Order } from '../src/cuan/types.ts';

function order(id: string, status: Order['status'], qty: number, updatedAt: string, variant = 'V-1'): Order {
  return {
    orderId: id, status, platformStatus: status.toUpperCase(), updatedAt, createdAt: updatedAt, paidAt: updatedAt,
    shipBy: null, total: null,
    items: [{ productId: 'P-1001', variantId: variant, sku: 'KAOS-HITAM-M', name: 'Kaos', quantity: qty, price: null }],
    packages: [], platformData: {},
  };
}

const T1 = '2026-12-24T04:00:00.000Z';
const T2 = '2026-12-24T04:10:00.000Z';
const T3 = '2026-12-24T04:20:00.000Z';

test('a new sale lowers stock once; cancellation restores it once', async () => {
  const h = harness();
  addSku(h, 'KAOS-HITAM-M', 10);
  await connectAndBaseline(h);
  // Baseline orders from the demo never move stock.
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 10);
  // Map the SKU to the demo variant V-1 (Shopee). Baseline lines stay untouched.
  const suggestion = suggestMappings(h.db).find((s) => s.variant_sku === 'KAOS-HITAM-M')!;
  assert.ok(suggestion, 'suggestion exists by equal SKU text');
  assert.equal(confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: suggestion.sku_id }).ok, true);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 10, 'baseline orders must not lower stock after mapping');

  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('NEW-1', 'ready_to_ship', 3, T1), false);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 7);
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('NEW-1', 'ready_to_ship', 3, T1), false);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 7, 'same state again changes nothing');

  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('NEW-1', 'cancelled', 3, T2), false);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 10, 'cancellation restores the sold quantity');
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('NEW-1', 'cancelled', 3, T2), false);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 10, 'a second cancellation restores nothing more');
});

test('reconciling the same order repeatedly never lowers stock twice', async () => {
  const h = harness();
  addSku(h, 'KAOS-HITAM-M', 20);
  await connectAndBaseline(h);
  confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: 1 });
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('X-1', 'ready_to_ship', 2, T1), false);
  for (let i = 0; i < 5; i++) {
    h.db.exec('BEGIN');
    reconcileOrderStock(h.ctx, 'shopee', 'demo-shopee-1', 'X-1');
    h.db.exec('COMMIT');
  }
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 18);
  assert.equal(countRows(h.db, "SELECT id FROM stock_movements WHERE order_id = 'X-1' AND kind = 'sale'"), 1);
});

test('out of order: a stale active state after a newer cancellation changes nothing', async () => {
  const h = harness();
  addSku(h, 'KAOS-HITAM-M', 10);
  await connectAndBaseline(h);
  confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: 1 });
  // The cancellation is applied first (for example it was read first), then the older 'created' read arrives late.
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('OOO-1', 'cancelled', 4, T2), false);
  const applied = recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('OOO-1', 'ready_to_ship', 4, T1), false);
  assert.equal(applied, false, 'older state is ignored');
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 10);
  assert.equal(one<{ status: string }>(h.db, "SELECT status FROM orders WHERE order_id = 'OOO-1'")?.status, 'cancelled');
});

test('out of order: cancellation read before the sale never leaves stock lowered', async () => {
  const h = harness();
  addSku(h, 'KAOS-HITAM-M', 10);
  await connectAndBaseline(h);
  confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: 1 });
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('OOO-2', 'cancelled', 1, T3), false);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 10, 'a cancelled order that was never counted does not restore or lower');
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('OOO-2', 'cancelled', 1, T3), false);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 10);
});

test('an order that arrives before its SKU is mapped is counted when the mapping is confirmed', async () => {
  const h = harness();
  addSku(h, 'KAOS-HITAM-M', 10);
  await connectAndBaseline(h);
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('LATE-1', 'ready_to_ship', 2, T1), false);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 10, 'unmapped line does not move stock yet');
  confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: 1 });
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 8);
  // Repeated mapping flows must not count it again.
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('LATE-1', 'ready_to_ship', 2, T1), false);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 8);
});

test('a line that is sold, cancelled and sold again is counted exactly once per active period', async () => {
  const h = harness();
  addSku(h, 'KAOS-HITAM-M', 10);
  await connectAndBaseline(h);
  confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: 1 });
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('CYC-1', 'ready_to_ship', 2, T1), false);
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('CYC-1', 'cancelled', 2, T2), false);
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('CYC-1', 'ready_to_ship', 2, T3), false);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 8);
});

test('the buffer is kept back from the shop and stock never goes below zero in the push value', async () => {
  const h = harness();
  addSku(h, 'KAOS-HITAM-M', 5, 3);
  await connectAndBaseline(h);
  confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: 1 });
  const pushed = one<{ payload: string }>(h.db, "SELECT payload FROM outbox WHERE kind = 'stock' AND status = 'pending' ORDER BY id DESC LIMIT 1");
  assert.equal(JSON.parse(pushed!.payload).quantity, 2, 'quantity minus buffer');
});

test('a shop without the stock capability gets no queued stock change', async () => {
  const h = harness();
  addSku(h, 'TOTE-BAG-01', 40, 5);
  await connectAndBaseline(h);
  const suggestion = suggestMappings(h.db).find((s) => s.platform === 'scalev');
  assert.ok(suggestion, 'Scalev variant is suggested by SKU text');
  assert.equal(confirmMapping(h.ctx, { platform: 'scalev', shopId: 'demo-scalev-1', productId: 'P-3001', variantId: 'V-31', skuId: suggestion.sku_id }).ok, true);
  assert.equal(countRows(h.db, "SELECT id FROM outbox WHERE platform = 'scalev'"), 0);
});

test('webhook: a duplicate event id is handled once and stock moves once', async () => {
  const h = harness();
  addSku(h, 'KAOS-HITAM-M', 10);
  await connectAndBaseline(h);
  confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: 1 });
  const orderId = h.demo.simulateNewOrder('shopee', 'demo-shopee-1');
  const qty = (await h.api.getOrder('shopee', 'demo-shopee-1', orderId)).items.find((i) => i.sku === 'KAOS-HITAM-M')?.quantity ?? 0;
  assert.ok(qty > 0, 'the simulated order contains the mapped SKU');
  const event = { id: 'evt_dup_1', type: 'order.created', platform: 'shopee', shopId: 'demo-shopee-1', orderId };
  assert.equal(await handleWebhookEvent(h.ctx, event), 'applied');
  assert.equal(await handleWebhookEvent(h.ctx, event), 'duplicate');
  assert.equal(await handleWebhookEvent(h.ctx, { ...event, id: 'evt_dup_2' }), 'applied', 'a new event id for the same state is safe');
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 10 - qty);
});

test('webhook: events for a shop before its first sync are ignored, the sync covers them', async () => {
  const h = harness();
  addSku(h, 'KAOS-HITAM-M', 10);
  const orderId = h.demo.simulateNewOrder('shopee', 'demo-shopee-1');
  const outcome = await handleWebhookEvent(h.ctx, { id: 'evt_early', type: 'order.created', platform: 'shopee', shopId: 'demo-shopee-1', orderId });
  assert.equal(outcome, 'ignored');
  assert.equal(countRows(h.db, 'SELECT order_id FROM orders'), 0);
});

test('a changed quantity moves only the difference, and cancelling gives everything back', async () => {
  const h = harness();
  addSku(h, 'KAOS-HITAM-M', 25);
  await connectAndBaseline(h);
  confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: 1 });
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('C-1', 'ready_to_ship', 2, T1), false);
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('C-1', 'ready_to_ship', 3, T2), false);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 22);
  const moved = order('C-1', 'ready_to_ship', 1, T2);
  moved.items = [{ ...moved.items[0]!, variantId: 'V-2' }, moved.items[0]!];
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', moved, false);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 24, 'the position of the line does not matter');
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('C-1', 'cancelled', 1, T3), false);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 25);
});

test('an item removed from an order is given back; an answer without any item changes nothing', async () => {
  const h = harness();
  addSku(h, 'KAOS-HITAM-M', 25);
  await connectAndBaseline(h);
  confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: 1 });
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('R-1', 'ready_to_ship', 2, T1), false);
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', { ...order('R-1', 'ready_to_ship', 2, T2), items: [] }, false);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 23);
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('R-1', 'ready_to_ship', 1, T3, 'V-2'), false);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 25);
});

test('an order made before the connection never moves stock, also when it is first seen later', async () => {
  const h = harness();
  addSku(h, 'KAOS-HITAM-M', 25);
  await connectAndBaseline(h);
  confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: 1 });
  const old = { ...order('OLD-1', 'ready_to_ship', 2, T1), createdAt: '2026-12-01T00:00:00.000Z' };
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', old, false);
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', { ...old, status: 'cancelled', updatedAt: T2 }, false);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 25);
});

test('the stock history lists sales, returns and edits in order, each with the stock after it', async () => {
  const h = harness();
  addSku(h, 'KAOS-HITAM-M', 25);
  addSku(h, 'LAIN', 4);
  await connectAndBaseline(h);
  confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: 1 });
  // The clock stands still: the order of events must not depend on it.
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('H-1', 'ready_to_ship', 2, T1), false);
  assert.ok(updateSku(h.ctx, 1, { name: 'Kaos', quantity: 30, buffer: 0 }).ok);
  assert.ok(updateSku(h.ctx, 1, { name: 'Kaos baru', quantity: 30, buffer: 1 }).ok, 'the stock stays the same');
  assert.equal(updateSku(h.ctx, 1, { name: 'Kaos', quantity: 9, buffer: 0, expectedQuantity: 1 }).ok, false);
  recordOrder(h.ctx, 'shopee', 'demo-shopee-1', order('H-1', 'cancelled', 2, T2), false);

  const seen = (limit: number) => {
    const { events, more } = stockHistory(h.db, getSku(h.db, 1)!, limit);
    return { events: events.map((e) => [e.kind, e.change, e.after, e.order?.orderId ?? null]), more };
  };
  assert.deepEqual(seen(50), { more: false, events: [
    ['restore', 2, 32, 'H-1'], ['edited', 7, 30, null], ['sale', -2, 23, 'H-1'], ['created', 25, 25, null],
  ] });
  assert.deepEqual(seen(1), { more: true, events: [['restore', 2, 32, 'H-1']] });

  // A database from before edits were recorded: the numbers up to the first recorded edit are not certain.
  h.db.exec("DELETE FROM stock_edits WHERE kind = 'created'");
  assert.deepEqual(seen(50).events, [['restore', 2, 32, 'H-1'], ['edited', 7, 30, null], ['sale', -2, null, 'H-1']]);
});
