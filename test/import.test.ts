import { test } from 'node:test';
import assert from 'node:assert/strict';
import { all, one, setSetting } from '../src/db.ts';
import type { Order } from '../src/cuan/types.ts';
import { applyPairs, applySkus, checkPairs, checkSkus, readNumber, type PairPlan, type SkuPlan } from '../src/domain/import.ts';
import { confirmMapping, removeMapping } from '../src/domain/stock.ts';
import { recordOrder } from '../src/domain/sync.ts';
import { addSku, connectAndBaseline, countRows, harness, skuQuantity, START, type Harness } from './helpers.ts';

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(START + ms).toISOString();
const SHOP = 'demo-shopee-1';

function order(id: string, createdAt: string, status: Order['status'] = 'ready_to_ship', updatedAt = createdAt): Order {
  return {
    orderId: id, status, platformStatus: status.toUpperCase(), updatedAt, createdAt, paidAt: createdAt, shipBy: null, total: null,
    items: [{ productId: 'P-1001', variantId: 'V-1', sku: 'KAOS-HITAM-M', name: 'Kaos', quantity: 2, price: null }], packages: [], platformData: {},
  };
}
const record = (h: Harness, o: Order) => recordOrder(h.ctx, 'shopee', SHOP, o, false);

function skuPlan(h: Harness, body: Record<string, unknown>): SkuPlan {
  const result = checkSkus(h.ctx, { countedAt: iso(0), ...body });
  assert.ok(result.ok, result.ok ? '' : result.error);
  return result.plan;
}
function pairPlan(h: Harness, rows: unknown[]): PairPlan {
  const result = checkPairs(h.ctx, { rows });
  assert.ok(result.ok, result.ok ? '' : result.error);
  return result.plan;
}

test('numbers: thousands and decimals in both notations, and text is not a number', () => {
  const cases: Array<[string | number | null, number | null]> = [
    ['1.250', 1250], ['1,250', 1250], ['1.250.000', 1250000], ['Rp 12.500,50', 12500.5], ['12,500.50', 12500.5], ['12,5', 12.5], ['12500.00', 12500],
    ['345.6781', 345.6781], ['12345.678', 12345.678], ['0.125', 0.125], ['-3', -3], ['Rp25.000', 25000], ['Rp 25.000,-', 25000], [' 7 ', 7], ['', null], ['-', null], [null, null], [345.678, 345.678],
  ];
  for (const [text, value] of cases) assert.equal(readNumber(text), value, String(text));
  const started = performance.now();
  assert.ok(Number.isNaN(readNumber(`${'1'.repeat(100_000)}x`)));
  assert.ok(performance.now() - started < 1000, 'a broken cell must not hold up the server');
  for (const text of ['habis', '1.2.3', '1,2,3', '12 pcs', '.', '1.250,00.5']) assert.ok(Number.isNaN(readNumber(text)), text);
});

test('skus: a check saves nothing; the import creates SKUs with stock, buffer and cost price', () => {
  const h = harness();
  const body = { countedAt: iso(-HOUR), rows: [
    { row: 2, sku: 'A-1', name: 'Kaos', quantity: '1.200', buffer: 5, cost: 'Rp 25.000' },
    { row: 3, sku: 8991234567890, name: null, quantity: 0, cost: 0 },
  ] };
  assert.deepEqual(skuPlan(h, body).counts, { create: 2, cost: 0, same: 0, error: 0 });
  assert.equal(countRows(h.db, 'SELECT id FROM skus'), 0);
  assert.deepEqual(applySkus(h.ctx, body), { ok: true, created: 2, costs: 1 });
  assert.deepEqual(all(h.db, 'SELECT sku, name, quantity, buffer, counted_at FROM skus ORDER BY id').map((r) => ({ ...(r as object) })), [
    { sku: 'A-1', name: 'Kaos', quantity: 1200, buffer: 5, counted_at: iso(-HOUR) },
    { sku: '8991234567890', name: '8991234567890', quantity: 0, buffer: 0, counted_at: iso(-HOUR) },
  ]);
  assert.deepEqual({ ...one<object>(h.db, 'SELECT sku_id, amount, valid_from FROM sku_costs') }, { sku_id: 1, amount: 25000, valid_from: '2026-12-24' }, 'a cost of 0 is not known, so not saved');
  assert.equal(countRows(h.db, "SELECT id FROM stock_edits WHERE kind = 'created'"), 2);
  assert.deepEqual(applySkus(h.ctx, body), { ok: false, error: 'Tidak ada data baru untuk disimpan.' }, 'the same file again changes nothing');
});

test('skus: an existing SKU keeps its stock and only gets a missing cost price', () => {
  const h = harness();
  addSku(h, 'KAOS-HITAM-M', 7);
  const rows = [{ row: 2, sku: ' kaos-hitam-m ', name: 'Lain', quantity: 99, cost: 30000 }];
  assert.equal(skuPlan(h, { rows }).rows[0]?.result, 'cost');
  assert.deepEqual(applySkus(h.ctx, { rows, countedAt: iso(0) }), { ok: true, created: 0, costs: 1 });
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 7);
  assert.equal(skuPlan(h, { rows: [{ ...rows[0], cost: 1 }] }).rows[0]?.result, 'same', 'a cost price that is there stays');
});

test('skus: bad rows are named and left out, the good ones are saved', () => {
  const h = harness();
  const rows = [
    { row: 2, sku: '', quantity: 1 }, { row: 3, sku: 'B', quantity: 'habis' }, { row: 4, sku: 'C', quantity: null }, { row: 5, sku: 'D', quantity: 1.5 },
    { row: 6, sku: 'x'.repeat(65), quantity: 1 }, { row: 7, sku: 'E', quantity: 1, cost: 'murah' }, { row: 8, sku: 'F', quantity: 4 },
  ];
  const plan = skuPlan(h, { rows });
  assert.deepEqual(plan.rows.map((r) => r.result), ['error', 'error', 'error', 'error', 'error', 'error', 'create']);
  assert.ok(plan.rows.every((r) => r.result === 'create' || r.note));
  assert.deepEqual(applySkus(h.ctx, { rows, countedAt: iso(0) }), { ok: true, created: 1, costs: 0 });
});

test('skus: rows with the same SKU need a choice: add them up or take the first', () => {
  const h = harness();
  const rows = [{ row: 2, sku: 'A', quantity: 10 }, { row: 3, sku: 'a', quantity: '5' }];
  assert.equal(skuPlan(h, { rows }).duplicates, 1);
  assert.equal(applySkus(h.ctx, { rows, countedAt: iso(0) }).ok, false);
  assert.equal(countRows(h.db, 'SELECT id FROM skus'), 0);
  assert.equal(skuPlan(h, { rows, duplicates: 'first' }).rows[0]?.quantity, 10);
  assert.equal(skuPlan(h, { rows: [...rows, { row: 4, sku: 'A', quantity: null }], duplicates: 'sum' }).rows[0]?.result, 'error', 'an unknown part makes the sum unknown');
  assert.ok(applySkus(h.ctx, { rows, countedAt: iso(0), duplicates: 'sum' }).ok);
  assert.equal(skuQuantity(h.db, 'A'), 15);
  const buffers = [{ row: 2, sku: 'B', quantity: 1, buffer: 5 }, { row: 3, sku: 'B', quantity: 1, buffer: null }];
  assert.equal(skuPlan(h, { rows: buffers, duplicates: 'sum' }).rows[0]?.buffer, 5, 'an empty buffer does not erase a known one');
});

test('skus: unusable input is refused', () => {
  const h = harness();
  const rows = [{ row: 2, sku: 'A', quantity: 1 }];
  for (const body of [{ rows }, { rows, countedAt: iso(HOUR) }, { rows, countedAt: 'kemarin' }, { rows: [], countedAt: iso(0) }, { rows: [null], countedAt: iso(0) },
    { rows: [{ sku: 'A' }], countedAt: iso(0) }, { rows: Array(20_001).fill(rows[0]), countedAt: iso(0) }]) {
    assert.equal(applySkus(h.ctx, body).ok, false);
  }
});

test('skus: a failure halfway saves nothing', () => {
  const h = harness();
  h.db.exec("CREATE TRIGGER stop BEFORE INSERT ON skus WHEN NEW.sku = 'B' BEGIN SELECT RAISE(ABORT, 'disk'); END");
  assert.throws(() => applySkus(h.ctx, { countedAt: iso(0), rows: [{ row: 2, sku: 'A', quantity: 1, cost: 5 }, { row: 3, sku: 'B', quantity: 1 }] }));
  assert.equal(countRows(h.db, 'SELECT id FROM skus'), 0);
  assert.equal(countRows(h.db, 'SELECT id FROM sku_costs'), 0);
});

test('skus: shops connected after the file was made are reported, because orders in between are missing', async () => {
  const h = harness();
  await connectAndBaseline(h);
  const rows = [{ row: 2, sku: 'A', quantity: 1 }];
  assert.ok(skuPlan(h, { rows, countedAt: iso(-HOUR) }).gaps.some((g) => g.shopId === SHOP));
  assert.deepEqual(skuPlan(h, { rows, countedAt: iso(0) }).gaps, []);
  setSetting(h.db, `baseline:shopee:${SHOP}`, '0');
  h.db.exec(`DELETE FROM settings WHERE key = 'baseline_at:shopee:${SHOP}'`);
  assert.deepEqual(skuPlan(h, { rows, countedAt: iso(0) }).gaps, [{ platform: 'shopee', shopId: SHOP }], 'a shop that was never read');
});

test('stock: orders made before the export are not taken off again; later ones are', async () => {
  const h = harness();
  await connectAndBaseline(h);
  h.advance(3 * HOUR);
  record(h, order('BEFORE', iso(HOUR)));
  record(h, order('AFTER', iso(2.5 * HOUR)));
  const rows = [{ row: 2, sku: 'KAOS-HITAM-M', quantity: 20 }];
  assert.ok(applySkus(h.ctx, { rows, countedAt: iso(2 * HOUR) }).ok);
  const plan = pairPlan(h, [{ row: 2, sku: 'KAOS-HITAM-M', shopSku: 'KAOS-HITAM-M', platform: 'shopee', shopId: SHOP }]);
  assert.deepEqual(applyPairs(h.ctx, { pairs: plan.pairs }), { ok: true, done: 1, refused: 0 });
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 18);

  record(h, order('BEFORE', iso(HOUR), 'shipped', iso(3 * HOUR)));
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 18, 'shipping an order that is in the file changes nothing');
  record(h, order('AFTER', iso(2.5 * HOUR), 'cancelled', iso(4 * HOUR)));
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 20);
});

/** Stock 20 for the variant of order(), true at countedAt and paired now. */
function importAndPair(h: Harness, countedAt: string): void {
  assert.ok(applySkus(h.ctx, { countedAt, rows: [{ row: 2, sku: 'KAOS-HITAM-M', quantity: 20 }] }).ok);
  const plan = pairPlan(h, [{ row: 2, sku: 'KAOS-HITAM-M', shopSku: 'KAOS-HITAM-M', platform: 'shopee', shopId: SHOP }]);
  assert.equal(applyPairs(h.ctx, { pairs: plan.pairs }).ok, true);
}
const stockNow = (h: Harness) => skuQuantity(h.db, 'KAOS-HITAM-M');

test('stock: a later change or cancellation of an order that is in the file moves only the difference, once', async () => {
  const h = harness();
  await connectAndBaseline(h);
  h.advance(3 * HOUR);
  record(h, order('OLD', iso(HOUR)));
  importAndPair(h, iso(2 * HOUR));
  assert.equal(stockNow(h), 20);
  const more = order('OLD', iso(HOUR), 'ready_to_ship', iso(3 * HOUR));
  more.items[0]!.quantity = 5;
  record(h, more);
  assert.equal(stockNow(h), 17, 'three more pieces');
  const cancelled = { ...more, status: 'cancelled' as const, updatedAt: iso(4 * HOUR) };
  for (let i = 0; i < 2; i++) record(h, cancelled);
  assert.equal(stockNow(h), 22, 'all five come back, also the two the file already lacked');
});

test('stock: a cancellation between the export and the import gives the goods back; one before the export does not', async () => {
  const h = harness();
  await connectAndBaseline(h);
  h.advance(5 * HOUR);
  record(h, order('EARLY', iso(0.2 * HOUR)));
  record(h, order('EARLY', iso(0.2 * HOUR), 'cancelled', iso(HOUR)));
  record(h, order('LATE', iso(HOUR)));
  record(h, order('LATE', iso(HOUR), 'cancelled', iso(3 * HOUR)));
  record(h, order('UNSEEN', iso(HOUR), 'cancelled', iso(3 * HOUR)));
  importAndPair(h, iso(2 * HOUR));
  assert.equal(stockNow(h), 22, 'only LATE is known to have been taken off the number in the file');
});

test('stock: an order at the very moment of the export is in the file; without a creation time the last update decides', async () => {
  const h = harness();
  await connectAndBaseline(h);
  h.advance(3 * HOUR);
  record(h, order('SAME', iso(2 * HOUR)));
  record(h, { ...order('NO-TIME', iso(HOUR)), createdAt: null });
  record(h, { ...order('NO-TIME-LATER', iso(2.5 * HOUR)), createdAt: null });
  importAndPair(h, iso(2 * HOUR));
  assert.equal(stockNow(h), 18);
  // The browser's clock may be ahead of this server by a moment, but an order made after now is never in the file.
  assert.ok(applySkus(h.ctx, { countedAt: iso(3 * HOUR + 60_000), rows: [{ row: 2, sku: 'LAIN', quantity: 1 }] }).ok);
  assert.equal(one<{ counted_at: string }>(h.db, "SELECT counted_at FROM skus WHERE sku = 'LAIN'")?.counted_at, iso(3 * HOUR));
});

test('stock: a Scalev draft at the export is taken off when it is confirmed later; a confirmed one is in the file', async () => {
  const h = harness();
  await connectAndBaseline(h);
  h.advance(4 * HOUR);
  const scalev = (id: string, status: Order['status'], platformStatus: string, updatedAt: string, paidAt: string | null = null) => recordOrder(h.ctx, 'scalev', 'demo-scalev-1', {
    ...order(id, iso(HOUR), status, updatedAt), platformStatus, paidAt,
    items: [{ productId: 'P-3001', variantId: 'V-31', sku: 'TOTE-BAG-01', name: 'Tote', quantity: 2, price: null }],
  }, false);
  scalev('DRAFT', 'other', 'draft', iso(HOUR));
  scalev('CONFIRMED', 'ready_to_ship', 'confirmed', iso(HOUR));
  // First read when it had already moved on: the payment shows that it was real at the export.
  scalev('PAID', 'shipped', 'shipped', iso(2.1 * HOUR), iso(HOUR));
  assert.ok(applySkus(h.ctx, { countedAt: iso(2 * HOUR), rows: [{ row: 2, sku: 'TOTE-BAG-01', quantity: 20 }] }).ok);
  const plan = pairPlan(h, [{ row: 2, sku: 'TOTE-BAG-01', shopSku: 'TOTE-BAG-01', platform: 'scalev', shopId: 'demo-scalev-1' }]);
  assert.ok(applyPairs(h.ctx, { pairs: plan.pairs }).ok);
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 20);
  // Paid after the export, or never: nothing proves that the number already lacked it.
  scalev('PAID-LATER', 'shipped', 'shipped', iso(2.5 * HOUR), iso(2.4 * HOUR));
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 18);
  scalev('PAID-LATER', 'cancelled', 'canceled', iso(2.6 * HOUR), iso(2.4 * HOUR));
  // First read as cancelled: nobody knows since when, so nothing is given back.
  scalev('GONE', 'cancelled', 'canceled', iso(3 * HOUR), iso(HOUR));
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 20);
  scalev('DRAFT', 'ready_to_ship', 'confirmed', iso(3 * HOUR));
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 18);
  scalev('DRAFT', 'cancelled', 'canceled', iso(4 * HOUR));
  assert.equal(skuQuantity(h.db, 'TOTE-BAG-01'), 20);
});

test('stock: unpairing and pairing again after an import counts nothing twice, and typed stock works as before', async () => {
  const h = harness();
  await connectAndBaseline(h);
  h.advance(3 * HOUR);
  record(h, order('IN-FILE', iso(HOUR)));
  importAndPair(h, iso(2 * HOUR));
  record(h, order('NEW', iso(2.5 * HOUR)));
  const target = { platform: 'shopee' as const, shopId: SHOP, productId: 'P-1001', variantId: 'V-1' };
  removeMapping(h.ctx, target);
  assert.ok(confirmMapping(h.ctx, { ...target, skuId: 1 }).ok);
  assert.equal(stockNow(h), 18);
  removeMapping(h.ctx, target);
  const typed = addSku(h, 'KETIK', 10);
  record(h, order('WAITING', iso(2.6 * HOUR)));
  assert.ok(confirmMapping(h.ctx, { ...target, skuId: typed }).ok);
  assert.equal(skuQuantity(h.db, 'KETIK'), 8);
});

test('codes that Excel has cut are refused, long codes in full are kept', async () => {
  const h = harness();
  await connectAndBaseline(h);
  const plan = skuPlan(h, { rows: ['8,99123E+12', '1.72938e+18', '1729382256910270464', '1E5'].map((sku, i) => ({ row: i + 2, sku, quantity: 1 })) });
  assert.deepEqual(plan.rows.map((r) => r.result), ['error', 'error', 'create', 'create']);
  assert.match(pairPlan(h, [{ row: 2, sku: 'A', productId: '1.72938e+18', shopSku: 'KAOS-HITAM-M' }]).problems[0]!.note, /terpotong/);
});

test('stock with three decimals is not read as thousands when the column shows it, and is pointed out when unclear', () => {
  const h = harness();
  const read = (...quantities: Array<string | number>) => skuPlan(h, { rows: quantities.map((quantity, i) => ({ row: i + 2, sku: `S${i}`, quantity })) });
  assert.deepEqual(read('5.000', '0.000', '1250.000').rows.map((r) => r.quantity), [5, 0, 1250]);
  assert.deepEqual(read('1,250.000', '5.000').rows.map((r) => r.quantity), [1250, 5], 'both marks with three last digits prove it too');
  const mixed = skuPlan(h, { rows: [{ row: 2, sku: 'M1', quantity: '20.000', buffer: '5.000', cost: '25.000' }, { row: 3, sku: 'M2', quantity: '0.000', buffer: '0.000', cost: '500.000' }] });
  assert.deepEqual(mixed.rows.map((r) => [r.quantity, r.buffer, r.cost]), [[20, 5, 25_000], [0, 0, 500_000]], 'the buffer follows the stock, the cost price its own column');
  const costs = skuPlan(h, { rows: [{ row: 2, sku: 'C1', quantity: 1, cost: '25000.000' }, { row: 3, sku: 'C2', quantity: 1, cost: '500.000' }] });
  assert.deepEqual(costs.rows.map((r) => r.cost), [25_000, 500]);
  const unclear = read('5.000', '12.000');
  assert.deepEqual([unclear.unclearStock, unclear.rows[0]?.quantity], [true, 5000]);
  const plain = read('1.200', '15');
  assert.deepEqual([plain.unclearStock, plain.rows[0]?.quantity], [false, 1200]);
  assert.equal(read(5, 12).unclearStock, false);
});

test('pairs: a different shop SKU finds its product in the chosen shop; nothing is saved by the check', async () => {
  const h = harness();
  await connectAndBaseline(h);
  addSku(h, 'INDUK-1', 10, 3);
  const row = { row: 2, sku: 'induk-1', shopSku: 'kaos-hitam-m' };
  const everywhere = pairPlan(h, [row]);
  assert.ok(new Set(everywhere.pairs.map((p) => p.shopId)).size > 1, 'without a shop, every shop is searched');
  const plan = pairPlan(h, [{ ...row, platform: 'shopee', shopId: SHOP }]);
  assert.deepEqual(plan.pairs.map((p) => [p.productId, p.variantId, p.sku]), [['P-1001', 'V-1', 'INDUK-1']]);
  assert.equal(countRows(h.db, 'SELECT sku_id FROM mappings'), 0);

  assert.ok(applyPairs(h.ctx, { pairs: plan.pairs }).ok);
  const queued = all<{ payload: string; status: string }>(h.db, "SELECT payload, status FROM outbox WHERE kind = 'stock'");
  assert.equal(queued.length, 1);
  assert.equal(JSON.parse(queued[0]!.payload).quantity, 7);
  assert.equal(queued[0]!.status, 'pending', 'dry run: recorded, not sent');
  assert.deepEqual(pairPlan(h, [{ ...row, platform: 'shopee', shopId: SHOP }]), { pairs: [], already: 1, problems: [] });
  assert.deepEqual(applyPairs(h.ctx, { pairs: plan.pairs }), { ok: true, done: 0, refused: 1 }, 'a repeated save pairs nothing twice');
});

test('pairs: by product ID, and every row that cannot be paired says why', async () => {
  const h = harness();
  await connectAndBaseline(h);
  addSku(h, 'S1', 1);
  addSku(h, 'S2', 1);
  const at = { platform: 'shopee', shopId: SHOP };
  assert.deepEqual(pairPlan(h, [{ row: 2, sku: 'S1', productId: 'P-1001', variantId: 'V-2', ...at }]).pairs.map((p) => p.variantId), ['V-2']);
  const plan = pairPlan(h, [
    { row: 2, sku: 'S1', productId: 'P-1001', ...at },
    { row: 3, sku: 'BELUM-ADA', shopSku: 'KAOS-HITAM-M', ...at },
    { row: 4, sku: 'S1', shopSku: 'TIDAK-ADA', ...at },
    { row: 5, sku: '', shopSku: 'KAOS-HITAM-M' },
    { row: 6, sku: 'S1' },
    { row: 7, sku: 'S1', shopSku: 'KAOS-HITAM-M', ...at },
    { row: 8, sku: 'S2', shopSku: 'KAOS-HITAM-M', ...at },
  ]);
  assert.deepEqual(plan.pairs, [], 'one product written for two SKUs is paired to neither');
  assert.deepEqual(plan.problems.map((p) => p.row), [2, 3, 4, 5, 6, 8]);

  const other = pairPlan(h, [{ row: 2, sku: 'S1', shopSku: 'KAOS-HITAM-M', ...at }]);
  assert.ok(applyPairs(h.ctx, { pairs: other.pairs }).ok);
  assert.match(pairPlan(h, [{ row: 2, sku: 'S2', shopSku: 'KAOS-HITAM-M', ...at }]).problems[0]!.note, /sudah dipasangkan ke SKU S1/);
  assert.equal(applyPairs(h.ctx, { pairs: [{ platform: 'shopee' }] }).ok, false);
});
