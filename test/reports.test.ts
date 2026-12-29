import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { DemoApi } from '../src/cuan/demo.ts';
import { run, setSetting, type Db } from '../src/db.ts';
import type {
  FinanceReport, OperationsReport, OverviewReport, SalesReport, StockReport,
} from '../src/domain/report-types.ts';
import { readApi } from '../src/web/api.ts';
import { harness, type Harness } from './helpers.ts';
import { Client, listen, login } from './http.ts';

// The clock of the harness stands at 2026-12-24 10:00 WIB.

const PERIOD = 'from=2026-12-10&to=2026-12-12';
const opened: Array<() => Promise<void>> = [];
after(async () => { for (const close of opened) await close(); });

type Line = { product?: string | null; variant?: string | null; sku?: string | null; name?: string; qty: number; price?: string | null; currency?: string | null };

function addShop(db: Db, platform: string, shopId: string, caps: string, since = '2026-06-01T00:00:00.000Z'): void {
  run(db, 'INSERT INTO shops (platform, shop_id, capabilities) VALUES (?, ?, ?)', platform, shopId, caps);
  // The catch-up began long before the periods below, so their orders are complete.
  setSetting(db, `baseline_at:${platform}:${shopId}`, since);
}

function addOrder(db: Db, platform: string, shopId: string, id: string, createdAt: string | null, status: string, lines: Line[],
  extra: { cod?: string; carrier?: string; shipBy?: string; paidAt?: string; shippedAt?: string } = {}): void {
  run(db, `INSERT INTO orders (platform, shop_id, order_id, status, created_at, synced_at, total_amount, total_currency, cod, carrier, ship_by, paid_at)
    VALUES (?, ?, ?, ?, ?, '2026-12-24T00:00:00Z', '999999999', 'IDR', ?, ?, ?, ?)`,
  platform, shopId, id, status, createdAt, extra.cod ?? null, extra.carrier ?? null, extra.shipBy ?? null, extra.paidAt ?? null);
  lines.forEach((l, i) => run(db, `INSERT INTO order_lines (platform, shop_id, order_id, line_no, product_id, variant_id, sku, name, quantity, price_amount, price_currency)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, platform, shopId, id, i + 1, l.product ?? null, l.variant ?? null, l.sku ?? null, l.name ?? 'Barang',
  l.qty, l.price ?? null, l.currency === undefined ? 'IDR' : l.currency));
  if (extra.shippedAt) run(db, "INSERT INTO order_status_events VALUES (?, ?, ?, 'shipped', ?)", platform, shopId, id, extra.shippedAt);
}

function addSku(db: Db, id: number, sku: string, quantity: number, buffer: number): void {
  run(db, "INSERT INTO skus (id, sku, name, quantity, buffer, updated_at) VALUES (?, ?, ?, ?, ?, '')", id, sku, `Produk ${sku}`, quantity, buffer);
}

const addMapping = (db: Db, platform: string, shopId: string, product: string, variant: string, sku: number) =>
  run(db, "INSERT INTO mappings VALUES (?, ?, ?, ?, ?, '')", platform, shopId, product, variant, sku);
const addCost = (db: Db, sku: number, amount: number, from: string) =>
  run(db, "INSERT INTO sku_costs (sku_id, amount, valid_from, created_at) VALUES (?, ?, ?, '')", sku, amount, from);
const addExpense = (db: Db, date: string, category: string, amount: number, platform: string | null = null, shopId: string | null = null) =>
  run(db, "INSERT INTO expenses (date, category, amount, platform, shop_id, created_at) VALUES (?, ?, ?, ?, ?, '')", date, category, amount, platform, shopId);

function addFinance(db: Db, id: string, state: string, net: string, refund: string | null, fees: Record<string, string>): void {
  run(db, "INSERT INTO order_finance VALUES ('tiktok_shop', 's1', ?, ?, NULL, 'IDR', ?, ?, '')", id, state, net, refund);
  for (const [type, amount] of Object.entries(fees)) run(db, "INSERT INTO order_fees VALUES ('tiktok_shop', 's1', ?, ?, ?)", id, type, amount);
}

const addReturn = (db: Db, id: string, order: string, status: string, refund: string | null, createdAt: string, reason: string | null = null) =>
  run(db, "INSERT INTO returns VALUES ('tiktok_shop', 's1', ?, ?, ?, 'X', ?, ?, 'IDR', ?, ?)", id, order, status, reason, refund, createdAt, createdAt);

/** Three days (10 to 12 December) with every special case once. The numbers in the tests are added up by hand. */
function shopWeek(): Harness {
  const h = harness();
  const { db } = h;
  addShop(db, 'tiktok_shop', 's1', 'orders,finance,returns');
  addShop(db, 'tiktok_shop', 't1', 'orders');
  addShop(db, 'scalev', 'c1', 'orders');
  addSku(db, 1, 'A', 10, 2);
  addSku(db, 2, 'B', 3, 3);
  addSku(db, 3, 'C', 5, 0);
  addMapping(db, 'tiktok_shop', 's1', 'p1', 'v1', 1);
  addMapping(db, 'tiktok_shop', 's1', 'p1', 'v2', 2);
  addMapping(db, 'tiktok_shop', 't1', 'tp', 'v1', 1);
  addMapping(db, 'scalev', 'c1', 'sp', 'sv', 1);
  addCost(db, 1, 40_000, '2026-12-11');
  addCost(db, 1, 50_000, '2026-12-12');
  run(db, "INSERT INTO fee_rates VALUES ('tiktok_shop', 't1', 10)");
  const a = (qty: number, price = '100000'): Line => ({ product: 'p1', variant: 'v1', sku: 'a-shop', qty, price });

  // One second before midnight WIB, and exactly midnight, written with an offset.
  addOrder(db, 'tiktok_shop', 's1', 'O1', '2026-12-10T16:59:59Z', 'completed', [a(2)], { cod: '0' });
  addOrder(db, 'tiktok_shop', 's1', 'O2', '2026-12-11T00:00:00+07:00', 'shipped', [a(1), { product: 'p1', variant: 'v2', qty: 1, price: '50000' }], { cod: '1' });
  addOrder(db, 'tiktok_shop', 't1', 'O3', '2026-12-12T03:00:00.000Z', 'completed', [{ product: 'tp', variant: 'v1', qty: 1, price: '90000' }]);
  addOrder(db, 'scalev', 'c1', 'O4', '2026-12-12T05:00:00Z', 'shipped', [{ product: null, variant: 'sv', qty: 1, price: '80000', currency: null }]);
  addOrder(db, 'tiktok_shop', 's1', 'O5', '2026-12-11T05:00:00Z', 'cancelled', [a(5)]);
  addOrder(db, 'tiktok_shop', 's1', 'O6', '2026-12-11T05:00:00Z', 'unpaid', [a(7)]);
  addOrder(db, 'tiktok_shop', 't1', 'O7', '2026-12-11T10:00:00Z', 'processing', [{ product: 'x', variant: 'x', sku: 'X-1', name: 'Tanpa harga', qty: 3 }]);
  addOrder(db, 'tiktok_shop', 't1', 'O8', '2026-12-11T10:00:00Z', 'completed', [{ product: 'y', variant: 'y', qty: 4, price: '20', currency: 'MYR' }]);
  addOrder(db, 'tiktok_shop', 's1', 'O9', null, 'completed', [a(1)]);
  addOrder(db, 'tiktok_shop', 's1', 'O10', '2026-12-08T02:00:00Z', 'completed', [a(1)]);
  addOrder(db, 'tiktok_shop', 's1', 'O11', '2026-12-12T17:00:00Z', 'completed', [a(9)]);

  addFinance(db, 'O1', 'settled', '158499.5', null, { commission: '10000', service: '2000.50', shipping: '-500' });
  addFinance(db, 'O2', 'unsettled', '125000', '20000', { commission: '5000' });
  addFinance(db, 'O5', 'unsettled', '777', '500000', { commission: '999' });
  addReturn(db, 'R1', 'O1', 'accepted', '30000', '2026-12-12T01:00:00Z', 'Rusak');
  addReturn(db, 'R2', 'O2', 'accepted', '20000', '2026-12-12T02:00:00Z', 'Rusak');
  addReturn(db, 'R3', 'O3', 'open', '11000', '2026-12-12T03:00:00Z');

  addExpense(db, '2026-12-10', 'ads', 15_000);
  addExpense(db, '2026-12-12', 'packaging', 5_000, 'tiktok_shop', 's1');
  addExpense(db, '2026-12-09', 'rent', 7_000);
  addExpense(db, '2026-12-13', 'other', 1_000);
  return h;
}

async function report<T>(h: Harness, name: string, query = PERIOD): Promise<T> {
  const answer = await readApi(h.ctx, `/api/reports/${name}`, new URLSearchParams(query));
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  noStrangeNumbers(answer.body);
  return answer.body as T;
}

function noStrangeNumbers(value: unknown, path = ''): void {
  if (typeof value === 'number') assert.ok(Number.isFinite(value), `${path} is ${value}`);
  assert.notEqual(value, undefined, path);
  if (value !== null && typeof value === 'object') for (const [key, inner] of Object.entries(value)) noStrangeNumbers(inner, `${path}.${key}`);
}

test('overview: sales leave out unpaid, cancelled, foreign and undated orders, on WIB days', async () => {
  const r = await report<OverviewReport>(shopWeek(), 'overview');
  assert.deepEqual(r.period, { from: '2026-12-10', to: '2026-12-12', days: 3 });
  assert.deepEqual(r.previous, { from: '2026-12-07', to: '2026-12-09', days: 3 });
  assert.deepEqual(r.sales, { value: 520_000, before: 100_000 });
  assert.deepEqual(r.orders, { value: 5, before: 1 });
  assert.deepEqual(r.units, { value: 9, before: 1 });
  assert.deepEqual(r.average, { value: 130_000, before: 100_000 });
  assert.deepEqual(r.days, [
    { date: '2026-12-10', sales: 200_000, orders: 1 }, { date: '2026-12-11', sales: 150_000, orders: 2 }, { date: '2026-12-12', sales: 170_000, orders: 2 },
  ]);
  assert.deepEqual(r.previousDays.map((d) => d.sales), [0, 100_000, 0]);
  assert.equal(r.quality.ordersWithoutPrice, 1);
  assert.equal(r.quality.otherCurrency, 1);
  assert.deepEqual(r.profit, { value: 204_499.5, before: 53_000, estimated: true, costShare: 47 / 52, expensesLeftOut: 0 });
  assert.deepEqual(r.shops.map((s) => [s.platform, s.sales, s.orders, s.units]), [['scalev', 80_000, 1, 1], ['tiktok_shop', 350_000, 2, 4], ['tiktok_shop', 90_000, 2, 4]]);
  // A has 8 to sell and sold 5 in 3 days, so it runs out soon; B is out and was sold. R3 is open, B has no cost price.
  assert.deepEqual(r.attention, [{ kind: 'stockout', count: 2 }, { kind: 'no_cost', count: 1 }, { kind: 'return', count: 1 }]);
});

test('overview: profit is unknown without any cost price, and not an estimate when every part is known', async () => {
  const h = shopWeek();
  run(h.db, 'DELETE FROM sku_costs');
  assert.equal((await report<OverviewReport>(h, 'overview')).profit.value, null);

  const exact = await report<OverviewReport>(shopWeek(), 'overview', 'from=2026-12-10&to=2026-12-10');
  assert.equal(exact.profit.estimated, true, 'the cost price started a day later');
  const known = shopWeek();
  addCost(known.db, 1, 30_000, '2026-01-01');
  // 200000 - 2 x 30000 - 11500.5 - 30000 - 15000
  assert.deepEqual((await report<OverviewReport>(known, 'overview', 'from=2026-12-10&to=2026-12-10')).profit, { value: 83_499.5, before: null, estimated: false, costShare: 1, expensesLeftOut: 0 });
});

test('overview: nothing is compared with a period whose orders are not complete', async () => {
  const h = shopWeek();
  // The first catch-up reads 14 days, so data starts on the 9th.
  setSetting(h.db, 'baseline_at:tiktok_shop:s1', '2026-12-22T03:00:00.000Z');
  const r = await report<OverviewReport>(h, 'overview');
  assert.equal(r.quality.dataFrom, '2026-12-09');
  for (const c of [r.sales, r.orders, r.units, r.average, r.profit]) assert.equal(c.before, null);
  assert.equal((await report<FinanceReport>(h, 'finance')).before, null);
  assert.ok((await report<SalesReport>(h, 'sales')).products.every((p) => p.salesBefore === null));
  const ops = await report<OperationsReport>(h, 'operations');
  assert.equal(ops.cancelRate.before, null);
  assert.equal(ops.processHours.before, null);
});

test('overview: late orders count now; a loss and a clear rise of cancellations are named', async () => {
  const h = shopWeek();
  addOrder(h.db, 'tiktok_shop', 's1', 'L1', '2026-11-01T00:00:00Z', 'ready_to_ship', [], { shipBy: '2026-12-24T02:59:59Z' });
  addOrder(h.db, 'tiktok_shop', 's1', 'L2', '2026-11-01T00:00:00Z', 'ready_to_ship', [], { shipBy: '2026-12-24T03:00:01Z' });
  addCost(h.db, 2, 60_000, '2026-01-01');
  for (let i = 0; i < 20; i++) addOrder(h.db, 'tiktok_shop', 's1', `P${i}`, '2026-12-08T00:00:00Z', 'completed', []);
  const kinds = async () => Object.fromEntries((await report<OverviewReport>(h, 'overview')).attention.map((a) => [a.kind, a.count]));
  for (let i = 0; i < 3; i++) addOrder(h.db, 'tiktok_shop', 's1', `K${i}`, '2026-12-11T00:00:00Z', 'cancelled', []);
  const before = await kinds();
  assert.equal(before.late, 1);
  assert.equal(before.loss, 1);
  assert.equal(before.no_cost, undefined);
  assert.equal(before.cancel, undefined, 'four cancelled orders are too few');
  addOrder(h.db, 'tiktok_shop', 's1', 'K9', '2026-12-11T00:00:00Z', 'cancelled', []);
  assert.equal((await kinds()).cancel, 5);
});

test('sales: products by master SKU, hours, payment and a fixed shop order', async () => {
  const r = await report<SalesReport>(shopWeek(), 'sales');
  assert.deepEqual(r.products, [
    { sku: 'A', skuId: 1, name: 'Produk A', units: 5, sales: 470_000, orders: 4, salesBefore: 100_000, daily: [200_000, 100_000, 170_000] },
    { sku: 'B', skuId: 2, name: 'Produk B', units: 1, sales: 50_000, orders: 1, salesBefore: 0, daily: [0, 50_000, 0] },
    { sku: 'X-1', skuId: null, name: 'Tanpa harga', units: 3, sales: 0, orders: 1, salesBefore: 0, daily: [0, 0, 0] },
  ]);
  assert.equal(r.productCount, 3);
  assert.deepEqual(r.shopDays.map((s) => [s.shopId, s.sales]), [['c1', [0, 0, 80_000]], ['s1', [200_000, 150_000, 0]], ['t1', [0, 0, 90_000]]]);
  assert.deepEqual(r.payment, { cod: 1, prepaid: 1, unknown: 3 });
  // 10 December 2026 is a Thursday.
  assert.deepEqual([r.hours[3]![23], r.hours[4]![0], r.hours[4]![17], r.hours[5]![10], r.hours[5]![12]], [1, 1, 1, 1, 1]);
  assert.equal(r.hours.flat().reduce((a, b) => a + b, 0), 5);
});

test('sales: two pairs with the same variant never double a line; the line just stays unpaired', async () => {
  const h = shopWeek();
  addMapping(h.db, 'scalev', 'c1', 'other', 'sv', 2);
  const r = await report<SalesReport>(h, 'sales');
  assert.equal(r.shops.reduce((sum, s) => sum + s.sales, 0), 520_000);
  assert.equal(r.products.find((p) => p.skuId === 1)?.sales, 390_000);
  assert.equal(r.products.find((p) => p.sku === null)?.sales, 80_000);
});

test('finance: goods, fees, refunds and expenses add up, and every gap is counted', async () => {
  const r = await report<FinanceReport>(shopWeek(), 'finance');
  assert.deepEqual(r.total, { sales: 520_000, discounts: 0, goods: 220_000, fees: 25_500.5, refunds: 50_000, expenses: 20_000, profit: 204_499.5 });
  assert.deepEqual(r.before, { sales: 100_000, discounts: 0, goods: 40_000, fees: 0, refunds: 0, expenses: 7_000, profit: 53_000 });
  assert.deepEqual(r.steps, [
    { from: '2026-12-10', sales: 200_000, discounts: 0, goods: 80_000, fees: 11_500.5, refunds: 30_000, expenses: 15_000, profit: 63_499.5 },
    { from: '2026-12-11', sales: 150_000, discounts: 0, goods: 40_000, fees: 5_000, refunds: 20_000, expenses: 0, profit: 85_000 },
    { from: '2026-12-12', sales: 170_000, discounts: 0, goods: 100_000, fees: 9_000, refunds: 0, expenses: 5_000, profit: 56_000 },
  ]);
  assert.deepEqual(r.coverage, { salesWithCost: 470_000, salesTotal: 520_000, skusWithoutCost: 1, salesUnpaired: 0, costShareBefore: 1, feesActual: 2, feesEstimated: 1, feesUnknown: 2, unsettled: 1 });
  assert.deepEqual(r.fees, [{ type: 'commission', amount: 15_000 }, { type: 'service', amount: 2_000.5 }, { type: 'shipping', amount: -500 }]);
  assert.deepEqual(r.expenses, [{ category: 'ads', amount: 15_000 }, { category: 'packaging', amount: 5_000 }]);
  assert.deepEqual(r.margins, [{ skuId: 1, sku: 'A', name: 'Produk A', units: 5, sales: 470_000, goods: 220_000, margin: 25 / 47 }]);
  assert.deepEqual(r.shopsWithoutFinance.map((s) => s.shopId), ['c1', 't1']);
  assert.deepEqual(r.sync, { state: null, lastOkAt: null, error: null });
});

test('profit: a period with too few known cost prices is not something to compare with', async () => {
  const h = shopWeek();
  // 100000 of the 150000 sold before has a cost price; the rest is not paired with a SKU.
  addOrder(h.db, 'tiktok_shop', 's1', 'B1', '2026-12-08T03:00:00Z', 'completed', [{ product: 'z', variant: 'z', qty: 1, price: '50000' }]);
  const o = await report<OverviewReport>(h, 'overview');
  assert.equal(o.profit.before, null);
  assert.equal(o.sales.before, 150_000);
  const f = await report<FinanceReport>(h, 'finance');
  assert.equal(f.coverage.costShareBefore, 2 / 3);
  addOrder(h.db, 'tiktok_shop', 's1', 'B2', '2026-12-11T03:00:00Z', 'completed', [{ product: 'z', variant: 'z', qty: 2, price: '50000' }]);
  assert.equal((await report<FinanceReport>(h, 'finance')).coverage.salesUnpaired, 100_000);
});

test('finance: a refund of 0 counts only when the platform has settled the order', async () => {
  const h = shopWeek();
  run(h.db, "UPDATE order_finance SET refund_amount = '0' WHERE order_id = 'O2'");
  assert.equal((await report<FinanceReport>(h, 'finance')).total.refunds, 50_000, 'not settled: the accepted return counts');
  run(h.db, "UPDATE order_finance SET state = 'settled' WHERE order_id = 'O2'");
  assert.equal((await report<FinanceReport>(h, 'finance')).total.refunds, 30_000);
});

test('profit: a voucher the seller pays lowers it, although no fee shows it', async () => {
  const h = shopWeek();
  const before = (await report<FinanceReport>(h, 'finance')).total;
  // The same order, but 12000 less reaches the seller.
  run(h.db, "UPDATE order_finance SET net_amount = '146499.5' WHERE order_id = 'O1'");
  const now = (await report<FinanceReport>(h, 'finance')).total;
  assert.equal(now.discounts, 12_000);
  assert.equal(now.profit, before.profit - 12_000);
  // A return the platform has not taken off yet still counts once.
  run(h.db, "UPDATE order_finance SET refund_amount = '0', net_amount = '145000' WHERE order_id = 'O2'");
  assert.deepEqual((await report<FinanceReport>(h, 'finance')).total, now);
  // With an item without a price the difference says nothing.
  run(h.db, "UPDATE order_lines SET price_amount = NULL WHERE order_id = 'O2' AND line_no = 2");
  assert.equal((await report<FinanceReport>(h, 'finance')).total.discounts, 12_000);
});

test('a refused or cancelled return gives no money back', async () => {
  const h = shopWeek();
  const refund = (await report<OperationsReport>(h, 'operations')).returns.refund;
  addOrder(h.db, 'tiktok_shop', 's1', 'N1', '2026-12-11T03:00:00Z', 'completed', [{ product: 'p1', variant: 'v1', qty: 1, price: '100000' }]);
  addReturn(h.db, 'R9', 'N1', 'closed', '100000', '2026-12-12T03:00:00Z');
  assert.equal((await report<FinanceReport>(h, 'finance')).total.refunds, 50_000);
  assert.equal((await report<OperationsReport>(h, 'operations')).returns.refund, refund);
});

test('orders without any price give no false loss, no false average and no comparison', async () => {
  const h = shopWeek();
  run(h.db, "UPDATE order_lines SET price_amount = NULL WHERE order_id IN ('O1', 'O10')");
  const r = await report<OverviewReport>(h, 'overview');
  assert.deepEqual(r.average, { value: 106_666.67, before: null }, '320000 over the three orders with a price');
  assert.deepEqual([r.sales.before, r.orders.before, r.profit.before], [null, 1, null]);
  const day = await report<FinanceReport>(h, 'finance', 'from=2026-12-10&to=2026-12-10');
  assert.deepEqual([day.total.sales, day.total.fees, day.total.refunds, day.total.profit, day.fees], [0, 0, 0, -15_000, []], 'only the written cost');
});

test('Scalev: draft, pending, returned and unpaid closed orders are no sales', async () => {
  const h = shopWeek();
  const add = (id: string, state: string, paidAt?: string) => {
    addOrder(h.db, 'scalev', 'c1', id, '2026-12-12T05:00:00Z', 'other', [{ product: 'sp', variant: 'sv', qty: 1, price: '1000' }], paidAt ? { paidAt } : {});
    run(h.db, 'UPDATE orders SET platform_status = ? WHERE order_id = ?', state, id);
  };
  for (const state of ['draft', 'pending', 'rts', 'closed']) add(`S-${state}`, state);
  add('S-paid', 'closed', '2026-12-12T06:00:00Z');
  const query = `${PERIOD}&shop=scalev:c1`;
  const r = await report<OverviewReport>(h, 'overview', query);
  assert.deepEqual([r.sales.value, r.orders.value], [81_000, 2]);
  assert.equal((await report<OperationsReport>(h, 'operations', query)).status.unpaid, 2);
});

test('costs of the whole business that a report leaves out are named', async () => {
  const h = shopWeek();
  const query = `${PERIOD}&shop=tiktok_shop:s1`;
  assert.equal((await report<OverviewReport>(h, 'overview', query)).profit.expensesLeftOut, 15_000);
  assert.equal((await report<FinanceReport>(h, 'finance', query)).expensesLeftOut, 15_000);
  assert.equal((await report<FinanceReport>(h, 'finance')).expensesLeftOut, 0);
});

test('finance: a shop filter leaves out other shops and costs of the whole business', async () => {
  const r = await report<FinanceReport>(shopWeek(), 'finance', `${PERIOD}&shop=tiktok_shop:s1`);
  assert.deepEqual(r.total, { sales: 350_000, discounts: 0, goods: 120_000, fees: 16_500.5, refunds: 50_000, expenses: 5_000, profit: 158_499.5 });
  assert.equal(r.before?.expenses, 0);
  assert.deepEqual(r.shopsWithoutFinance, []);
  const other = await report<FinanceReport>(shopWeek(), 'finance', `${PERIOD}&shop=scalev:c1`);
  assert.equal(other.cash.available, false);
  assert.equal(other.total.expenses, 0);
});

test('finance: payouts of the period, open money of now, and the state of the money reads', async () => {
  const h = shopWeek();
  const pay = (id: string, status: string, amount: string, at: string, currency = 'IDR') =>
    run(h.db, "INSERT INTO payouts VALUES ('tiktok_shop', 's1', ?, ?, ?, ?, ?)", id, status, amount, currency, at);
  pay('W1', 'paid', '1000.25', '2026-12-09T17:00:00Z');
  pay('W2', 'paid', '500', '2026-12-12T16:59:59Z');
  pay('W3', 'processing', '70', '2026-12-11T00:00:00Z');
  pay('W4', 'failed', '9', '2026-12-11T01:00:00Z');
  pay('W5', 'paid', '8', '2026-12-12T17:00:00Z');
  pay('W6', 'paid', '8', '2026-12-11T17:00:00Z', 'USD');
  run(h.db, "INSERT INTO sync_state VALUES ('finance:tiktok_shop:s1', 'failed', '', '2026-12-20T00:00:00Z', 'NETWORK')");
  const r = await report<FinanceReport>(h, 'finance');
  assert.equal(r.cash.available, true);
  assert.equal(r.cash.paidOut, 1_500.25);
  assert.equal(r.cash.processing, 70);
  assert.equal(r.cash.unsettled, 125_000, 'the cancelled order is not expected money');
  assert.deepEqual(r.cash.payouts.map((p) => p.payoutId), ['W2', 'W4', 'W3', 'W1']);
  assert.equal(r.sync.state, 'failed');
  assert.equal(r.sync.error?.code, 'NETWORK');
});

test('finance: a long period is cut in weeks from Monday that hold every day', async () => {
  const r = await report<FinanceReport>(shopWeek(), 'finance', 'from=2026-10-01&to=2026-12-12');
  assert.equal(r.steps[0]!.from, '2026-09-28');
  assert.equal(r.steps.length, 11);
  assert.equal(r.steps.at(-1)!.from, '2026-12-07');
  assert.equal(r.steps.at(-1)!.sales, 620_000);
  assert.equal((await report<FinanceReport>(shopWeek(), 'finance', 'from=2026-10-12&to=2026-12-12')).steps.length, 62);
});

test('stock: speed over all shops, also with a shop filter, and the four groups', async () => {
  const h = shopWeek();
  const r = await report<StockReport>(h, 'stock', `${PERIOD}&shop=scalev:c1`);
  const [a, b, c] = r.skus;
  assert.equal(a!.sold, 5);
  assert.equal(a!.perDay, 5 / 3);
  assert.ok(Math.abs(a!.daysLeft! - 4.8) < 1e-9);
  assert.equal(a!.lastSoldAt, '2026-12-12T17:00:00.000Z');
  assert.equal(a!.value, 500_000);
  assert.deepEqual([b!.group, b!.daysLeft, b!.value, b!.sold], ['out', 0, null, 1]);
  assert.deepEqual([c!.group, c!.daysLeft, c!.lastSoldAt, c!.perDay], ['idle', null, null, 0]);
  assert.deepEqual(r.groups, { out: 1, soon: 1, ok: 0, idle: 1 });
  assert.equal(r.value, 500_000);
  assert.equal(r.units, 18);
  assert.equal(r.skusWithoutCost, 2);
  assert.equal(r.quality.otherCurrency, 1, 'the quality is of all shops too');
});

test('operations: status, deadlines, hours to ship, couriers and returns', async () => {
  const h = shopWeek();
  const { db } = h;
  const at = '2026-12-11T01:00:00Z';
  addOrder(db, 'tiktok_shop', 's1', 'T1', at, 'shipped', [], { shipBy: '2026-12-12T00:00:00Z', shippedAt: '2026-12-12T07:00:00+07:00', paidAt: '2026-12-11T02:00:00Z', carrier: 'JNE' });
  addOrder(db, 'tiktok_shop', 's1', 'T2', at, 'completed', [], { shipBy: '2026-12-12T00:00:00Z', shippedAt: '2026-12-12T01:00:00Z', carrier: 'JNE' });
  addOrder(db, 'tiktok_shop', 's1', 'T3', at, 'shipped', [], { shipBy: '2026-12-12T00:00:00Z' });
  addOrder(db, 'tiktok_shop', 's1', 'T4', at, 'ready_to_ship', [], { shipBy: '2026-12-12T00:00:00Z' });
  const r = await report<OperationsReport>(h, 'operations');
  assert.deepEqual(r.status, { completed: 4, shipped: 4, cancelled: 1, unpaid: 1, processing: 1, ready_to_ship: 1 });
  assert.deepEqual(r.onTime, { onTime: 1, late: 1, unknown: 1 });
  // Paid to shipped 22 hours, and created to shipped 24 hours.
  assert.deepEqual(r.processHours, { value: 23, before: null, measured: 2 });
  assert.equal(r.measuredFrom, '2026-12-12T00:00:00.000Z');
  assert.deepEqual(r.cancelRate, { value: 1 / 11, before: 0 });
  // On time and late stand on the day of the order, shipped on the day of shipping.
  assert.deepEqual(r.days, [
    { date: '2026-12-10', orders: 1, cancelled: 0, shipped: 0, onTime: 0, late: 0 },
    { date: '2026-12-11', orders: 8, cancelled: 1, shipped: 0, onTime: 1, late: 1 },
    { date: '2026-12-12', orders: 2, cancelled: 0, shipped: 2, onTime: 0, late: 0 },
  ]);
  assert.deepEqual(r.carriers, [{ carrier: null, orders: 6 }, { carrier: 'JNE', orders: 2 }]);
  assert.deepEqual(r.returns, {
    available: true, count: 3, open: 1, refund: 50_000, rate: 3 / 9, reasons: [{ reason: 'Rusak', count: 2 }, { reason: null, count: 1 }],
  });
});

test('an empty period and an empty installation give zeros and nulls, never NaN', async () => {
  for (const h of [shopWeek(), harness()]) {
    for (const query of ['from=2026-08-01&to=2026-08-10', '']) {
      if (query === '') run(h.db, 'DELETE FROM orders');
      const o = await report<OverviewReport>(h, 'overview', query);
      assert.equal(o.sales.value, 0);
      assert.equal(o.average.value, null);
      assert.equal(o.profit.value, null);
      assert.equal(o.days.length, query === '' ? 30 : 10);
      await report(h, 'sales', query);
      await report(h, 'finance', query);
      await report(h, 'stock', query);
      const ops = await report<OperationsReport>(h, 'operations', query);
      assert.equal(ops.cancelRate.value, null);
    }
  }
});

test('a removed shop leaves every total', async () => {
  const h = shopWeek();
  run(h.db, "DELETE FROM shops WHERE shop_id = 't1'");
  const r = await report<OverviewReport>(h, 'overview');
  assert.equal(r.sales.value, 430_000);
  assert.equal(r.quality.otherCurrency, 0);
});

test('Shopee data is never added up with other platforms', async () => {
  const h = shopWeek();
  addShop(h.db, 'shopee', 'x1', 'orders,finance');
  addShop(h.db, 'shopee', 'x2', 'orders');
  addOrder(h.db, 'shopee', 'x1', 'S1', '2026-12-11T03:00:00Z', 'completed', [{ product: 'q', variant: 'q', qty: 1, price: '7000' }]);
  addOrder(h.db, 'shopee', 'x2', 'S2', '2026-12-11T03:00:00Z', 'completed', [{ product: 'q', variant: 'q', qty: 1, price: '500' }]);
  for (const name of ['overview', 'sales', 'finance', 'operations']) {
    assert.equal((await readApi(h.ctx, `/api/reports/${name}`, new URLSearchParams(PERIOD))).status, 400, name);
  }
  assert.equal((await readApi(h.ctx, '/api/reports/sales', new URLSearchParams(`${PERIOD}&group=all`))).status, 400);
  assert.equal((await readApi(h.ctx, '/api/reports/sales', new URLSearchParams(`${PERIOD}&group=toString`))).status, 400);
  const shopee = await report<OverviewReport>(h, 'overview', `${PERIOD}&group=shopee`);
  assert.equal(shopee.sales.value, 7_500);
  assert.deepEqual(shopee.shops.map((s) => s.shopId), ['x1', 'x2']);
  const other = await report<FinanceReport>(h, 'finance', `${PERIOD}&group=other`);
  assert.equal(other.total.sales, 520_000);
  assert.equal(other.total.expenses, 5_000, 'costs of the whole business belong to no part of it');
  assert.equal((await readApi(h.ctx, '/api/reports/stock', new URLSearchParams(PERIOD))).status, 400, 'stock');
});

test('stock: Shopee sales never count in the speed of other platforms, also with one shop chosen', async () => {
  const h = shopWeek();
  assert.equal((await report<StockReport>(h, 'stock')).part, null, 'nothing is left out without a Shopee shop');
  addShop(h.db, 'shopee', 'x1', 'orders');
  addShop(h.db, 'shopee', 'x2', 'orders');
  for (const shop of ['x1', 'x2']) {
    addMapping(h.db, 'shopee', shop, 'q', 'q', 1);
    addOrder(h.db, 'shopee', shop, `S-${shop}`, '2026-12-11T03:00:00Z', 'completed', [{ product: 'q', variant: 'q', qty: 1, price: '7000' }]);
  }
  const read = async (query: string) => {
    const r = await report<StockReport>(h, 'stock', `${PERIOD}&${query}`);
    return [r.part, r.skus[0]!.sold, r.skus[0]!.group, r.units, r.value];
  };
  assert.deepEqual(await read('group=shopee'), ['shopee', 2, 'soon', 18, 500_000]);
  assert.deepEqual(await read('shop=shopee:x1'), ['shopee', 2, 'soon', 18, 500_000]);
  assert.deepEqual(await read('group=other'), ['other', 5, 'soon', 18, 500_000]);
  assert.deepEqual(await read('shop=scalev:c1'), ['other', 5, 'soon', 18, 500_000]);
  // B is sold out and sells only outside Shopee, so only that side warns about it.
  const warned = async (group: string) => (await report<OverviewReport>(h, 'overview', `${PERIOD}&group=${group}`)).attention.find((a) => a.kind === 'stockout')?.count;
  assert.equal(await warned('shopee'), 1);
  assert.equal(await warned('other'), 2);
});

test('bad dates and unknown shops are refused', async () => {
  const h = shopWeek();
  const status = async (query: string) => (await readApi(h.ctx, '/api/reports/sales', new URLSearchParams(query))).status;
  assert.equal(await status(''), 200);
  assert.equal(await status('from=2026-12-24&to=2026-12-24'), 200);
  for (const query of ['from=2026-02-30', 'from=x', 'to=2026-13-01', 'from=2026-12-12&to=2026-12-11', 'to=2026-12-25', 'from=2025-12-23&to=2026-12-24', 'shop=shopee', "shop=shopee:a'b"]) {
    assert.equal(await status(query), 400, query);
  }
  assert.equal(await status('from=2025-12-24&to=2026-12-24'), 200, '366 days');
  assert.equal(await status('shop=shopee:other'), 404);
  assert.equal(await status('shop=scalev:s1'), 404);
  assert.equal((await readApi(h.ctx, '/api/reports/none', new URLSearchParams())).status, 404);
});

test('reports and costs need a session, and work with one', async () => {
  const password = 'correct horse battery staple';
  const app = createApp(loadConfig({ APP_PASSWORD: password, CUAN_API_KEY: 'cuan_key_TESTVALUE_0123456789' }), { dbFile: ':memory:', timers: false, api: new DemoApi() });
  await app.start();
  const running = await listen(app);
  opened.push(async () => { await running.close(); app.close(); });
  const client = new Client(running.base);
  const paths = ['overview', 'sales', 'finance', 'stock', 'operations'].map((n) => `/api/reports/${n}`).concat('/api/costs');
  for (const path of paths) assert.equal((await client.get(path)).status, 401, path);
  await client.session();
  assert.equal((await client.post('/api/costs/expense', {})).status, 401);
  await login(client, password);
  for (const path of paths) assert.equal((await client.get(`${path}?group=other`)).status, 200, path);
  assert.equal((await client.post('/api/costs/expense', {}, 'wrong')).status, 403);
});
