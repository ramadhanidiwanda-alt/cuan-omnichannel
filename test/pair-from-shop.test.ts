import { test } from 'node:test';
import assert from 'node:assert/strict';
import { one, run, setSetting } from '../src/db.ts';
import type { Order, Platform } from '../src/cuan/types.ts';
import { confirmMapping, pairFromShop, removeMapping } from '../src/domain/stock.ts';
import { recordOrder, syncProducts } from '../src/domain/sync.ts';
import { addSku, connectAndBaseline, countRows, harness, skuQuantity, START, type Harness } from './helpers.ts';

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(START + ms).toISOString();
const SHOP = 'demo-shopee-1';
const SKU = 'KAOS-HITAM-M';
const TARGET = { platform: 'shopee' as const, shopId: SHOP, productId: 'P-1001', variantId: 'V-1' };
const TOTE = { platform: 'scalev' as const, shopId: 'demo-scalev-1', productId: 'P-3001', variantId: 'V-31' };

type Target = { platform: Platform; shopId: string; productId: string; variantId: string };

/** An order for two pieces of one variant. */
function record(h: Harness, id: string, createdAt: string, over: Partial<Order> = {}, target: Target = TARGET): void {
  recordOrder(h.ctx, target.platform, target.shopId, {
    orderId: id, status: 'ready_to_ship', platformStatus: 'READY_TO_SHIP', updatedAt: createdAt, createdAt, paidAt: createdAt, shipBy: null, total: null,
    items: [{ productId: target.productId, variantId: target.variantId, sku: null, name: 'Barang', quantity: 2, price: null }],
    packages: [], platformData: {}, ...over,
  }, false);
}

/** Connected at 0. The shop reported 20 pieces two hours later, and it is now hour five. */
async function shopWith20(target: Target = TARGET): Promise<Harness> {
  const h = harness({ webhookUrl: null });
  await connectAndBaseline(h);
  h.advance(5 * HOUR);
  run(h.db, 'UPDATE variants SET stock_quantity = 20, refreshed_at = ? WHERE platform = ? AND shop_id = ? AND product_id = ? AND variant_id = ?',
    iso(2 * HOUR), target.platform, target.shopId, target.productId, target.variantId);
  return h;
}

function pair(h: Harness, target: Target = TARGET) {
  const done = pairFromShop(h.ctx, target);
  assert.ok(done.ok, done.ok ? '' : done.error);
  return done;
}
const queued = (h: Harness) => (JSON.parse(one<{ payload: string }>(h.db,
  "SELECT payload FROM outbox WHERE kind = 'stock' AND status = 'pending' AND platform = 'shopee' ORDER BY id DESC LIMIT 1")!.payload) as { quantity: number }).quantity;

test('from the shop: an order before the read is not taken off again; later ones are, once', async () => {
  const h = await shopWith20();
  record(h, 'BEFORE', iso(HOUR));
  assert.deepEqual(pair(h), { ok: true, result: 'created', sku: SKU, stock: 20, quantity: 20 });
  assert.equal(queued(h), 20, 'the shop keeps its number');
  // Found by a late catch-up, but made before the read.
  record(h, 'BEFORE-LATE', iso(1.5 * HOUR));
  record(h, 'BEFORE', iso(HOUR), { status: 'shipped', updatedAt: iso(3 * HOUR) });
  assert.equal(skuQuantity(h.db, SKU), 20);
  for (let i = 0; i < 2; i++) record(h, 'AFTER', iso(3 * HOUR));
  assert.equal(skuQuantity(h.db, SKU), 18);
});

test('from the shop: stock older than the newest order starts with that number and takes the newer order off', async () => {
  const h = await shopWith20();
  record(h, 'BEFORE', iso(HOUR));
  record(h, 'AFTER', iso(3 * HOUR));
  assert.deepEqual(pair(h), { ok: true, result: 'created', sku: SKU, stock: 20, quantity: 18 });
  assert.equal(queued(h), 18);
});

test('from the shop: a cancellation after the read gives the goods back once; one before it does not', async () => {
  const h = await shopWith20();
  record(h, 'EARLY', iso(0.5 * HOUR));
  record(h, 'EARLY', iso(0.5 * HOUR), { status: 'cancelled', updatedAt: iso(HOUR) });
  record(h, 'BEFORE', iso(HOUR));
  record(h, 'AFTER', iso(3 * HOUR));
  pair(h);
  assert.equal(skuQuantity(h.db, SKU), 18);
  for (let i = 0; i < 2; i++) record(h, 'BEFORE', iso(HOUR), { status: 'cancelled', updatedAt: iso(4 * HOUR) });
  assert.equal(skuQuantity(h.db, SKU), 20);
  record(h, 'AFTER', iso(3 * HOUR), { status: 'cancelled', updatedAt: iso(4 * HOUR) });
  assert.equal(skuQuantity(h.db, SKU), 22);
});

test('typed stock: every order since the connection is taken off when pairing, as before', async () => {
  const h = await shopWith20();
  record(h, 'BEFORE', iso(HOUR));
  record(h, 'AFTER', iso(3 * HOUR));
  assert.ok(confirmMapping(h.ctx, { ...TARGET, skuId: addSku(h, SKU, 20) }).ok);
  assert.equal(skuQuantity(h.db, SKU), 16);
});

test('from the shop: an existing SKU is only paired and keeps its typed stock', async () => {
  const h = await shopWith20();
  addSku(h, ' kaos-hitam-m ', 50);
  record(h, 'BEFORE', iso(HOUR));
  assert.deepEqual(pair(h), { ok: true, result: 'paired', sku: 'kaos-hitam-m' });
  assert.equal(countRows(h.db, 'SELECT id FROM skus'), 1);
  assert.equal(skuQuantity(h.db, 'kaos-hitam-m'), 48);
});

test('from the shop: the number of one shop does not lack the orders of another shop', async () => {
  const h = await shopWith20(TOTE);
  const other = { platform: 'shopee' as const, shopId: SHOP, productId: 'P-1002', variantId: '0' };
  record(h, 'SCALEV', iso(HOUR), {}, TOTE);
  record(h, 'SHOPEE', iso(HOUR), {}, other);
  pair(h, TOTE);
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 20);
  const skuId = one<{ id: number }>(h.db, "SELECT id FROM skus WHERE sku = 'TOTE-BAG-01'")!.id;
  assert.ok(confirmMapping(h.ctx, { ...other, skuId }).ok);
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 18);
});

test('from the shop: a Scalev draft at the read is taken off when it is confirmed; a confirmed order already is', async () => {
  const h = await shopWith20(TOTE);
  const draft = { status: 'other' as const, platformStatus: 'draft', paidAt: null };
  record(h, 'DRAFT', iso(HOUR), draft, TOTE);
  record(h, 'CONFIRMED', iso(HOUR), { platformStatus: 'confirmed', paidAt: null }, TOTE);
  pair(h, TOTE);
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 20);
  record(h, 'DRAFT', iso(HOUR), { platformStatus: 'confirmed', paidAt: null, updatedAt: iso(3 * HOUR) }, TOTE);
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 18);
});

test('from the shop: a cancellation from before the read that is heard of later gives nothing back', async () => {
  const h = await shopWith20();
  record(h, 'BEFORE', iso(HOUR));
  pair(h);
  for (let i = 0; i < 2; i++) record(h, 'BEFORE', iso(HOUR), { status: 'cancelled', updatedAt: iso(1.5 * HOUR) });
  assert.equal(skuQuantity(h.db, SKU), 20);
});

test('from the shop: an item put on an older order after the read is taken off', async () => {
  const h = await shopWith20();
  record(h, 'EDITED', iso(HOUR), { items: [line('V-2')] });
  record(h, 'EDITED-EARLY', iso(HOUR), { items: [line('V-2')] });
  pair(h);
  record(h, 'EDITED-EARLY', iso(HOUR), { items: [line('V-2'), line('V-1')], updatedAt: iso(1.5 * HOUR) });
  assert.equal(skuQuantity(h.db, SKU), 20, 'added before the read: the number lacks it');
  for (let i = 0; i < 2; i++) record(h, 'EDITED', iso(HOUR), { items: [line('V-2'), line('V-1')], updatedAt: iso(4 * HOUR) });
  assert.equal(skuQuantity(h.db, SKU), 18);
});

const line = (variantId: string, quantity = 2) => ({ productId: 'P-1001', variantId, sku: null, name: 'Barang', quantity, price: null });

test('from the shop: an item added and cancelled in one read gives nothing back, also when it is read again', async () => {
  const h = await shopWith20();
  record(h, 'EDITED', iso(HOUR), { items: [line('V-2')] });
  pair(h);
  for (let i = 0; i < 3; i++) record(h, 'EDITED', iso(HOUR), { items: [line('V-2'), line('V-1')], status: 'cancelled', updatedAt: iso(4 * HOUR) });
  assert.equal(skuQuantity(h.db, SKU), 20);
});

test('from the shop: an item changed or removed before the read and heard of later moves nothing; a later change does', async () => {
  for (const items of [[line('V-2')], [line('V-2'), line('V-1', 1)], [line('V-2'), line('V-1', 5)]]) {
    const h = await shopWith20();
    record(h, 'EDITED', iso(HOUR), { items: [line('V-2'), line('V-1')] });
    pair(h);
    for (let i = 0; i < 2; i++) record(h, 'EDITED', iso(HOUR), { items, updatedAt: iso(1.5 * HOUR) });
    assert.equal(skuQuantity(h.db, SKU), 20);
    const now = items[1]?.quantity ?? 0;
    record(h, 'EDITED', iso(HOUR), { items: [line('V-2'), line('V-1', now + 3)], updatedAt: iso(3 * HOUR) });
    assert.equal(skuQuantity(h.db, SKU), 17);
  }
});

test('from the shop: an order cancelled before the read and opened again after it is taken off', async () => {
  const h = await shopWith20();
  record(h, 'REOPENED', iso(HOUR));
  pair(h);
  record(h, 'REOPENED', iso(HOUR), { status: 'cancelled', updatedAt: iso(1.5 * HOUR) });
  record(h, 'REOPENED', iso(HOUR), { updatedAt: iso(3 * HOUR) });
  assert.equal(skuQuantity(h.db, SKU), 18);
});

test('from the shop: a cancellation while the shop was answering may be in the number, so nothing is given back', async () => {
  const h = await shopWith20();
  record(h, 'BEFORE', iso(HOUR));
  pair(h);
  record(h, 'BEFORE', iso(HOUR), { status: 'cancelled', updatedAt: iso(2 * HOUR + 1000) });
  assert.equal(skuQuantity(h.db, SKU), 20);
});

test('from the shop: a draft that waited on an earlier SKU is in a number read after it was confirmed', async () => {
  const h = await shopWith20(TOTE);
  record(h, 'DRAFT', iso(HOUR), { status: 'other', platformStatus: 'draft', paidAt: null }, TOTE);
  pair(h, TOTE);
  removeMapping(h.ctx, TOTE);
  assert.equal(pairFromShop(h.ctx, { ...TOTE }, { sku: 'BARU', name: 'Baru', stock: 20 }).ok, false, 'read before the last pairing');
  record(h, 'DRAFT', iso(HOUR), { platformStatus: 'confirmed', paidAt: null, updatedAt: iso(3 * HOUR) }, TOTE);
  h.advance(2 * HOUR);
  run(h.db, "UPDATE variants SET stock_quantity = 18, refreshed_at = ? WHERE platform = 'scalev' AND variant_id = 'V-31'", iso(6 * HOUR));
  const done = pairFromShop(h.ctx, TOTE, { sku: 'BARU', name: 'Baru', stock: 18 });
  assert.ok(done.ok && done.result === 'created' && done.quantity === 18, JSON.stringify(done));
});

test('from the shop: an order in the seconds around the read counts as later', async () => {
  const h = await shopWith20();
  record(h, 'SAME-SECOND', iso(2 * HOUR));
  record(h, 'JUST-BEFORE', iso(2 * HOUR - 6000));
  assert.deepEqual(pair(h), { ok: true, result: 'created', sku: SKU, stock: 20, quantity: 18 });
});

test('from the shop: a number from before an order of the previous SKU, or before a sent stock, is refused until the next read', async () => {
  for (const send of [false, true]) {
    const h = await shopWith20();
    const old = addSku(h, 'LAMA', 30);
    if (!send) record(h, 'COUNTED', iso(3 * HOUR));
    assert.ok(confirmMapping(h.ctx, { ...TARGET, skuId: old }).ok);
    if (send) run(h.db, "UPDATE outbox SET status = 'sent', updated_at = ? WHERE kind = 'stock'", iso(4 * HOUR));
    removeMapping(h.ctx, TARGET);
    const refused = pairFromShop(h.ctx, TARGET);
    assert.match(refused.ok ? '' : refused.error, /Muat ulang produk/);
    assert.equal(countRows(h.db, 'SELECT id FROM skus'), 1);
    h.advance(HOUR);
    run(h.db, "UPDATE variants SET stock_quantity = 18, refreshed_at = ? WHERE variant_id = 'V-1'", iso(6 * HOUR));
    assert.deepEqual(pair(h), { ok: true, result: 'created', sku: SKU, stock: 18, quantity: 18 });
  }
});

test('from the shop: a stock read before the first order read is refused, because orders in between are in neither number', async () => {
  const h = await shopWith20();
  const refused = () => { const r = pairFromShop(h.ctx, TARGET); return r.ok ? '' : r.error; };
  setSetting(h.db, `baseline_at:shopee:${SHOP}`, iso(2 * HOUR + 1));
  assert.match(refused(), /Pesanan toko ini belum selesai dimuat/);
  h.db.exec(`DELETE FROM settings WHERE key LIKE 'baseline%shopee:${SHOP}'`);
  assert.match(refused(), /Pesanan toko ini belum selesai dimuat/);
  assert.equal(countRows(h.db, 'SELECT id FROM skus'), 0);
  // Connected by the first version: read long ago, without a recorded moment.
  setSetting(h.db, `baseline:shopee:${SHOP}`, '1');
  pair(h);
});

test('from the shop: a new SKU with the text and name the seller chose; an existing SKU or another number is refused', async () => {
  const h = await shopWith20();
  addSku(h, 'ADA', 5);
  record(h, 'BEFORE', iso(HOUR));
  record(h, 'AFTER', iso(3 * HOUR));
  const chosen = { sku: ' BARU ', name: 'Kaos baru', stock: 20 };
  for (const wrong of [{ sku: 'ada' }, { stock: 19 }, { sku: ' ' }, { name: '' }]) {
    assert.equal(pairFromShop(h.ctx, TARGET, { ...chosen, ...wrong }).ok, false, JSON.stringify(wrong));
  }
  assert.equal(countRows(h.db, 'SELECT id FROM skus'), 1);
  assert.equal(countRows(h.db, 'SELECT sku_id FROM mappings'), 0);
  assert.deepEqual(pairFromShop(h.ctx, TARGET, chosen), { ok: true, result: 'created', sku: 'BARU', stock: 20, quantity: 18 });
  assert.equal(one<{ name: string }>(h.db, "SELECT name FROM skus WHERE sku = 'BARU'")?.name, 'Kaos baru');
});

test('from the shop: without a SKU text, a stock number or a free variant nothing is saved', async () => {
  const h = await shopWith20();
  const saved = () => countRows(h.db, 'SELECT id FROM skus') + countRows(h.db, 'SELECT sku_id FROM mappings');
  run(h.db, "UPDATE variants SET stock_quantity = NULL WHERE variant_id = 'V-1'");
  assert.deepEqual(pair(h), { ok: true, result: 'no_stock' });
  run(h.db, "UPDATE variants SET stock_quantity = 20, sku = ' ' WHERE variant_id = 'V-1'");
  assert.deepEqual(pair(h), { ok: true, result: 'no_sku' });
  assert.equal(pairFromShop(h.ctx, { ...TARGET, variantId: 'V-GONE' }).ok, false);
  assert.equal(saved(), 0);

  run(h.db, 'UPDATE variants SET sku = ? WHERE variant_id = ?', SKU, 'V-1');
  h.db.exec("CREATE TRIGGER stop BEFORE INSERT ON mappings BEGIN SELECT RAISE(ABORT, 'disk'); END");
  assert.throws(() => pairFromShop(h.ctx, TARGET));
  assert.equal(saved(), 0, 'a failure halfway leaves no SKU without its pair');
  h.db.exec('DROP TRIGGER stop');
  pair(h);
  assert.equal(pairFromShop(h.ctx, TARGET).ok, false, 'already paired');
  assert.equal(saved(), 2);
});

test('product read: the stock counts as read before the shop answered, and a failed read keeps the old moment', async () => {
  const h = harness({ webhookUrl: null });
  await connectAndBaseline(h);
  const readAt = () => one<{ refreshed_at: string }>(h.db, "SELECT refreshed_at FROM variants WHERE platform = 'shopee' AND shop_id = ? AND variant_id = 'V-1'", SHOP)!.refreshed_at;
  const real = h.api.listProducts.bind(h.api);
  h.api.listProducts = async (...args) => {
    const answer = await real(...args);
    h.advance(HOUR);
    return answer;
  };
  h.advance(HOUR);
  assert.equal(await syncProducts(h.ctx, 'shopee', SHOP), 'ok');
  assert.equal(readAt(), iso(HOUR));
  h.api.listProducts = async () => { throw new Error('offline'); };
  assert.equal(await syncProducts(h.ctx, 'shopee', SHOP), 'failed');
  assert.equal(readAt(), iso(HOUR));
});
