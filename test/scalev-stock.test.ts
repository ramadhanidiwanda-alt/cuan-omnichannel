import { test } from 'node:test';
import assert from 'node:assert/strict';
import { one, run } from '../src/db.ts';
import type { OrderStatus } from '../src/cuan/types.ts';
import { confirmMapping } from '../src/domain/stock.ts';
import { connectShops, keepOldScalevOrdersOut, refreshOrder, syncOrders, syncProducts } from '../src/domain/sync.ts';
import { loadHistory } from '../src/domain/history.ts';
import { addSku, connectAndBaseline, countRows, harness, skuQuantity, type Harness } from './helpers.ts';

const SHOP = ['scalev', 'demo-scalev-1'] as const;

/** Connected, with the Scalev tote bag paired to the master SKU. */
async function scalevShop(): Promise<Harness> {
  const h = harness({ webhookUrl: null });
  addSku(h, 'TOTE-BAG-01', 40);
  await connectAndBaseline(h);
  pair(h);
  h.advance(60_000);
  return h;
}

function pair(h: Harness): void {
  const result = confirmMapping(h.ctx, { platform: 'scalev', shopId: 'demo-scalev-1', productId: 'P-3001', variantId: 'V-31', skuId: 1 });
  assert.equal(result.ok, true);
}

/** A new order in the shop, without a product ID as in the real API. */
async function newOrder(h: Harness): Promise<{ orderId: string; quantity: number }> {
  const orderId = h.demo.simulateNewOrder(...SHOP);
  const item = (await h.api.getOrder(...SHOP, orderId)).items[0]!;
  assert.equal(item.productId, null);
  assert.equal(item.variantId, 'V-31');
  h.advance(60_000);
  return { orderId, quantity: item.quantity };
}

const productOf = (h: Harness, orderId: string) => one<{ product_id: string | null }>(h.db, 'SELECT product_id FROM order_lines WHERE order_id = ?', orderId)?.product_id;

test('Scalev: an order lowers the master stock exactly once, and a cancel restores it once', async () => {
  const h = await scalevShop();
  // The same SKU in Shopee must hear of it.
  confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1002', variantId: '0', skuId: 1 });
  const { orderId, quantity } = await newOrder(h);
  await syncOrders(h.ctx, ...SHOP);
  await refreshOrder(h.ctx, ...SHOP, orderId);
  await syncProducts(h.ctx, ...SHOP);
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 40 - quantity);
  assert.equal(one<{ payload: string }>(h.db, "SELECT payload FROM outbox WHERE platform = 'shopee' AND status = 'pending'")?.payload.includes(`"quantity":${40 - quantity}`), true);

  h.demo.silentlyCancel(...SHOP, orderId);
  h.advance(60_000);
  await syncOrders(h.ctx, ...SHOP);
  await refreshOrder(h.ctx, ...SHOP, orderId);
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 40);
  assert.equal(countRows(h.db, 'SELECT id FROM stock_movements WHERE order_id = ?', orderId), 2);
});

test('Scalev: an order from before the products were loaded is counted when they are', async () => {
  const h = await scalevShop();
  run(h.db, "DELETE FROM variants WHERE platform = 'scalev'");
  const { orderId, quantity } = await newOrder(h);
  await syncOrders(h.ctx, ...SHOP);
  assert.equal(productOf(h, orderId), null);
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 40);
  await syncProducts(h.ctx, ...SHOP);
  assert.equal(productOf(h, orderId), 'P-3001');
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 40 - quantity);
  await syncProducts(h.ctx, ...SHOP);
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 40 - quantity, 'once');
});

test('Scalev: a variant ID on two products stays unknown and moves no stock', async () => {
  const h = await scalevShop();
  run(h.db, `INSERT INTO variants (platform, shop_id, product_id, variant_id, product_name, refreshed_at) VALUES ('scalev', 'demo-scalev-1', 'P-OTHER', 'V-31', 'Lain', '2026-12-24')`);
  const { orderId, quantity } = await newOrder(h);
  await syncOrders(h.ctx, ...SHOP);
  assert.equal(productOf(h, orderId), null);
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 40);
  // The next product read has it once, so it is clear again.
  await syncProducts(h.ctx, ...SHOP);
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 40 - quantity);
});

test('Scalev: a product removed from the shop later does not give the stock of a counted order back', async () => {
  const h = await scalevShop();
  const { orderId, quantity } = await newOrder(h);
  await syncOrders(h.ctx, ...SHOP);
  run(h.db, "DELETE FROM variants WHERE platform = 'scalev'");
  await refreshOrder(h.ctx, ...SHOP, orderId);
  assert.equal(productOf(h, orderId), 'P-3001');
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 40 - quantity);
});

test('Scalev: orders of an earlier version never lower the stock after the upgrade, new ones do', async () => {
  const h = await scalevShop();
  const old = await newOrder(h);
  await syncOrders(h.ctx, ...SHOP);
  // As the earlier version left it: no product, no details, no movement.
  run(h.db, "DELETE FROM stock_movements WHERE order_id = ?", old.orderId);
  run(h.db, "UPDATE order_lines SET product_id = NULL WHERE platform = 'scalev'");
  run(h.db, "UPDATE orders SET detail = NULL WHERE platform = 'scalev'");
  run(h.db, 'UPDATE skus SET quantity = 40');

  keepOldScalevOrdersOut(h.ctx);
  keepOldScalevOrdersOut(h.ctx);
  assert.equal(countRows(h.db, "SELECT id FROM stock_movements WHERE order_id = ? AND kind = 'baseline'", old.orderId), 1);
  await syncProducts(h.ctx, ...SHOP);
  await loadHistory(h.ctx, ...SHOP);
  await refreshOrder(h.ctx, ...SHOP, old.orderId);
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 40);
  h.demo.silentlyCancel(...SHOP, old.orderId);
  await refreshOrder(h.ctx, ...SHOP, old.orderId);
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 40, 'and a cancel gives nothing back');

  // The next simulated order may be another variant, so the old one is made to look new instead.
  const order = { ...(await h.api.getOrder(...SHOP, old.orderId)), orderId: 'SC-NEW', status: 'processing' as const };
  const api = { ...h.ctx, api: Object.assign(Object.create(h.api), { getOrder: async () => order }) };
  await refreshOrder(api, ...SHOP, 'SC-NEW');
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 40 - old.quantity);
});

test('Scalev: a fresh database marks nothing, also when it is opened again', async () => {
  const h = harness({ webhookUrl: null });
  addSku(h, 'TOTE-BAG-01', 40);
  keepOldScalevOrdersOut(h.ctx);
  await connectShops(h.ctx);
  await syncOrders(h.ctx, ...SHOP);
  await syncProducts(h.ctx, ...SHOP);
  h.advance(60_000);
  const { orderId, quantity } = await newOrder(h);
  await syncOrders(h.ctx, ...SHOP);
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 40, 'not paired yet');
  keepOldScalevOrdersOut(h.ctx);
  assert.equal(countRows(h.db, 'SELECT id FROM stock_movements WHERE order_id = ?', orderId), 0);
  pair(h);
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 40 - quantity);
});

test('Scalev: a draft or pending order moves no stock until it is confirmed; one that comes back is left to the seller', async () => {
  const h = await scalevShop();
  const { orderId, quantity } = await newOrder(h);
  const real = h.api.getOrder.bind(h.api);
  let platformStatus = 'pending';
  let status: OrderStatus = 'other';
  h.api.getOrder = async (...args) => ({ ...await real(...args), status, platformStatus });
  const left = async (next: string, as: OrderStatus) => {
    platformStatus = next;
    status = as;
    await refreshOrder(h.ctx, ...SHOP, orderId);
    return skuQuantity(h.db, 'TOTE-BAG-01');
  };
  assert.equal(await left('draft', 'other'), 40);
  assert.equal(await left('pending', 'other'), 40);
  assert.equal(countRows(h.db, "SELECT id FROM outbox WHERE kind = 'stock' AND order_id = ?", orderId), 0);
  assert.equal(await left('confirmed', 'processing'), 40 - quantity);
  assert.equal(await left('shipped', 'shipped'), 40 - quantity);
  assert.equal(await left('rts', 'other'), 40 - quantity, 'the seller counts returned goods');
  assert.equal(await left('closed', 'other'), 40 - quantity);
  assert.equal(await left('canceled', 'cancelled'), 40);
});
