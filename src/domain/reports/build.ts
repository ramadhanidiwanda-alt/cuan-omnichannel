import { all, one, type Db } from '../../db.ts';
import type { Ctx } from '../context.ts';
import { dataFrom, historyProgress } from '../history.ts';
import { scopeFinance } from '../finance-sync.ts';
import { getSyncState } from '../sync.ts';
import { notSoldSql } from '../order-state.ts';
import { listSkus } from '../stock.ts';
import { costOn, costSteps, EXPENSE_CATEGORIES } from '../costs.ts';
import { COST_SHARE } from '../report-types.ts';
import type {
  Compare, DayPoint, ExpenseCategory, FinanceReport, OperationsReport, OverviewReport, ProductSale, ProfitLoss, Quality,
  SalesReport, ShopShare, StockReport, SyncState,
} from '../report-types.ts';
import { addMoney, FEE_TYPES, loadFacts, soldPieces, type Facts, type LineFact } from './facts.ts';
import { dayOf, dayText, parseDay, periodView, shopFilter, weekday, WIB, type Range, type ReportShop, type Scope } from './scope.ts';

const MAX_PRODUCTS = 50;
/** Longer periods are drawn per week. */
const DAILY_STEPS = 62;
/** Stock that lasts at most this many days is running out. */
const SOON_DAYS = 14;

/** Whole cents, so sums of decimal prices show no rounding noise. */
const money = (value: number): number => Math.round(value * 100) / 100 || 0;
const inRange = (day: number, range: Range): boolean => day >= range.from && day <= range.to;
const ratio = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null);
const refs = (shops: ReportShop[]) => shops.map((s) => ({ platform: s.platform, shopId: s.shopId }));
const refOf = (s: ReportShop) => ({ platform: s.platform, shopId: s.shopId, name: s.name });
const eachDay = <T>(range: Range, make: (day: number) => T): T[] => Array.from({ length: range.days }, (_, i) => make(range.from + i));

// ---- shared parts -----------------------------------------------------------

interface Base { period: ReturnType<typeof periodView>; previous: ReturnType<typeof periodView>; quality: Quality }

function base(db: Db, scope: Scope, facts: Facts, shops = scope.shops): Base {
  const quality: Quality = {
    ordersWithoutPrice: 0, otherCurrency: 0, dataFrom: dataFrom(db, refs(shops)), history: historyProgress(db, refs(shops)),
  };
  for (const order of facts.orders) {
    if (!inRange(order.day, scope.range)) continue;
    if (order.unpriced) quality.ordersWithoutPrice++;
    if (order.foreign) quality.otherCurrency++;
  }
  return { period: periodView(scope.range), previous: periodView(scope.previous), quality };
}

/** Orders of the period before can only be compared when all of them are stored. */
function previousStored(b: Base): boolean {
  return b.quality.dataFrom !== null && b.quality.dataFrom <= b.previous.from;
}

/** Money can only be compared when nearly all those orders have their prices as well. */
function previousKnown(b: Base, facts: Facts, scope: Scope): boolean {
  if (!previousStored(b)) return false;
  const before = facts.orders.filter((o) => o.sold && inRange(o.day, scope.previous));
  return before.filter((o) => o.unpriced).length <= before.length * (1 - COST_SHARE);
}

interface Totals { sales: number; orders: number; units: number; pricedOrders: number }

function totals(facts: Facts, range: Range): Totals {
  const sum: Totals = { sales: 0, orders: 0, units: 0, pricedOrders: 0 };
  for (const order of facts.orders) {
    if (!order.sold || !inRange(order.day, range)) continue;
    sum.sales += order.sales;
    sum.orders++;
    sum.units += order.units;
    if (order.priced) sum.pricedOrders++;
  }
  return sum;
}

function dayPoints(facts: Facts, range: Range): DayPoint[] {
  const days = eachDay(range, (day) => ({ date: dayText(day), sales: 0, orders: 0 }));
  for (const order of facts.orders) {
    const point = order.sold ? days[order.day - range.from] : undefined;
    if (!point) continue;
    point.sales += order.sales;
    point.orders++;
  }
  for (const point of days) point.sales = money(point.sales);
  return days;
}

function shopShares(scope: Scope, facts: Facts): ShopShare[] {
  const shares: ShopShare[] = scope.shops.map((s) => ({ ...refOf(s), sales: 0, orders: 0, units: 0 }));
  for (const order of facts.orders) {
    if (!order.sold || !inRange(order.day, scope.range)) continue;
    const share = shares[order.shop]!;
    share.sales += order.sales;
    share.orders++;
    share.units += order.units;
  }
  for (const share of shares) share.sales = money(share.sales);
  return shares;
}

// ---- profit -----------------------------------------------------------------

type Costs = Omit<ProfitLoss, 'profit'>;
const noCosts = (): Costs => ({ sales: 0, discounts: 0, goods: 0, fees: 0, refunds: 0, expenses: 0 });

function closed(sum: Costs): ProfitLoss {
  const parts = { sales: money(sum.sales), discounts: money(sum.discounts), goods: money(sum.goods), fees: money(sum.fees), refunds: money(sum.refunds), expenses: money(sum.expenses) };
  return { ...parts, profit: money(parts.sales - parts.discounts - parts.goods - parts.fees - parts.refunds - parts.expenses) };
}

function sumCosts(list: Costs[]): Costs {
  const sum = noCosts();
  for (const item of list) for (const key of Object.keys(sum) as Array<keyof Costs>) sum[key] += item[key];
  return sum;
}

interface ExpenseRow { day: number; category: ExpenseCategory; amount: number }

/** Costs of the whole business in the period that this report leaves out, because it does not hold every shop. */
function expensesLeftOut(db: Db, scope: Scope): number {
  if (!scope.filtered) return 0;
  return money(one<{ n: number | null }>(db, 'SELECT SUM(amount) AS n FROM expenses WHERE platform IS NULL AND date BETWEEN ? AND ?',
    dayText(scope.range.from), dayText(scope.range.to))?.n ?? 0);
}

/**
 * Expenses by their own date. With one shop chosen only the costs written for that shop count: rent or salary of
 * the whole business cannot be divided over shops without guessing. The page says so.
 */
function loadExpenses(db: Db, scope: Scope): ExpenseRow[] {
  const filter = shopFilter('e', scope.shops);
  return all<{ date: string; category: ExpenseCategory; amount: number }>(db,
    `SELECT e.date, e.category, e.amount FROM expenses e WHERE e.date BETWEEN ? AND ? AND (${filter.sql}${scope.filtered ? '' : ' OR e.platform IS NULL'})`,
    dayText(scope.previous.from), dayText(scope.range.to), ...filter.params)
    .map((e) => ({ day: parseDay(e.date) ?? Number.NaN, category: e.category, amount: e.amount }));
}

/** The parts of the profit for every day of a range. Fees and refunds belong to the day the order was created. */
function profitDays(facts: Facts, expenses: ExpenseRow[], range: Range): Costs[] {
  const days = eachDay(range, noCosts);
  for (const order of facts.orders) {
    // An order without any price is missing from the sales, so its fees and refund stay out as well.
    const day = order.sold && order.priced ? days[order.day - range.from] : undefined;
    if (!day) continue;
    day.sales += order.sales;
    day.discounts += order.discount;
    day.goods += order.goods;
    day.fees += order.fee;
    day.refunds += order.refund;
  }
  for (const expense of expenses) {
    const day = days[expense.day - range.from];
    if (day) day.expenses += expense.amount;
  }
  return days;
}

interface Coverage { salesUnpaired: number; salesWithCost: number; salesTotal: number; feesActual: number; feesEstimated: number; feesUnknown: number; unsettled: number; costKnown: boolean; estimated: boolean }

function coverage(facts: Facts, range: Range): Coverage {
  const c: Coverage = { salesUnpaired: 0, salesWithCost: 0, salesTotal: 0, feesActual: 0, feesEstimated: 0, feesUnknown: 0, unsettled: 0, costKnown: false, estimated: false };
  for (const order of facts.orders) {
    if (!inRange(order.day, range)) continue;
    // Part of an order in another currency is missing from every number.
    if (order.foreign) c.estimated = true;
    if (!order.sold) continue;
    c.salesWithCost += order.salesWithCost;
    c.salesTotal += order.sales;
    if (order.feeKind === 'actual') c.feesActual++;
    else if (order.feeKind === 'estimated') c.feesEstimated++;
    else c.feesUnknown++;
    if (order.unsettled) c.unsettled++;
    if (order.unpriced || order.backdated || order.unsettled || order.feeKind !== 'actual') c.estimated = true;
  }
  for (const line of facts.lines) {
    if (!inRange(line.order.day, range) || line.sales === null) continue;
    if (line.skuId === null) c.salesUnpaired += line.sales;
    if (line.goods === null) c.estimated = true;
    else c.costKnown = true;
  }
  return c;
}

function margins(facts: Facts, range: Range): FinanceReport['margins'] {
  const rows = new Map<number, FinanceReport['margins'][number]>();
  for (const line of facts.lines) {
    if (line.skuId === null || line.sales === null || line.goods === null || !inRange(line.order.day, range)) continue;
    let row = rows.get(line.skuId);
    if (!row) rows.set(line.skuId, row = { skuId: line.skuId, sku: line.sku ?? '', name: line.name, units: 0, sales: 0, goods: 0, margin: 0 });
    row.units += line.units;
    row.sales += line.sales;
    row.goods += line.goods;
  }
  // A SKU that was only given away has no sales to take a share of; its goods are still in the total.
  return [...rows.values()].filter((r) => r.sales > 0)
    .map((r) => ({ ...r, sales: money(r.sales), goods: money(r.goods), margin: (r.sales - r.goods) / r.sales }))
    .sort((a, b) => b.sales - a.sales || a.skuId - b.skuId);
}

/** Master SKUs sold in the period that have no cost price at all. */
function soldWithoutCost(facts: Facts, range: Range): number {
  const ids = new Set<number>();
  for (const line of facts.lines) {
    if (line.skuId !== null && !facts.costs.has(line.skuId) && inRange(line.order.day, range)) ids.add(line.skuId);
  }
  return ids.size;
}

// ---- overview ---------------------------------------------------------------

export function overviewReport(ctx: Ctx, scope: Scope): OverviewReport {
  const { db } = ctx;
  const facts = loadFacts(db, scope.shops, scope.previous.from, scope.range.to);
  addMoney(db, scope.shops, facts, scope.range, scope.previous.from);
  const b = base(db, scope, facts);
  const known = previousKnown(b, facts, scope);
  const stored = previousStored(b);
  const now = totals(facts, scope.range);
  const before = stored ? totals(facts, scope.previous) : null;
  const compare = (value: number, past: number | undefined): Compare => ({ value, before: past ?? null });
  const expenses = loadExpenses(db, scope);
  const profit = (range: Range): number => closed(sumCosts(profitDays(facts, expenses, range))).profit;
  const covered = coverage(facts, scope.range);
  const past = coverage(facts, scope.previous);
  return {
    ...b,
    sales: compare(money(now.sales), known && before ? money(before.sales) : undefined),
    orders: compare(now.orders, before?.orders),
    units: compare(now.units, before?.units),
    average: { value: average(now), before: known && before ? average(before) : null },
    profit: {
      value: covered.costKnown ? profit(scope.range) : null,
      before: known && past.costKnown && (ratio(past.salesWithCost, past.salesTotal) ?? 0) >= COST_SHARE ? profit(scope.previous) : null,
      estimated: covered.estimated,
      expensesLeftOut: expensesLeftOut(db, scope),
      costShare: ratio(covered.salesWithCost, covered.salesTotal),
    },
    days: dayPoints(facts, scope.range),
    previousDays: dayPoints(facts, scope.previous),
    shops: shopShares(scope, facts),
    attention: attention(ctx, scope, facts, stored),
  };
}

/** Sales per order with a price. Unknown when not one order has a price, because 0 would look like an answer. */
function average(t: Totals): number | null {
  return t.pricedOrders > 0 ? money(t.sales / t.pricedOrders) : null;
}

function attention(ctx: Ctx, scope: Scope, facts: Facts, known: boolean): OverviewReport['attention'] {
  const { db } = ctx;
  const filter = shopFilter('x', scope.shops);
  const count = (sql: string, ...params: Array<string | number>) => one<{ n: number }>(db, sql, ...params)?.n ?? 0;
  // Late orders and open returns wait for the seller now, whatever period is on screen.
  const late = count(`SELECT COUNT(*) AS n FROM orders x WHERE ${filter.sql} AND x.status = 'ready_to_ship' AND unixepoch(x.ship_by) < ?`,
    ...filter.params, scope.now);
  const open = count(`SELECT COUNT(*) AS n FROM returns x WHERE ${filter.sql} AND x.status = 'open'`, ...filter.params);
  const stockout = stockRows(ctx, scope, false).filter((s) => s.sold > 0 && (s.group === 'out' || s.group === 'soon')).length;
  const items: OverviewReport['attention'] = [
    { kind: 'late', count: late },
    { kind: 'stockout', count: stockout },
    { kind: 'cancel', count: risingCancellations(facts, scope, known) },
    { kind: 'no_cost', count: soldWithoutCost(facts, scope.range) },
    { kind: 'loss', count: margins(facts, scope.range).filter((m) => m.margin < 0).length },
    { kind: 'return', count: open },
  ];
  return items.filter((item) => item.count > 0);
}

/** Orders created in a range without the unpaid ones, and how many of them are cancelled now. */
function cancellations(facts: Facts, range: Range): { orders: number; cancelled: number } {
  const sum = { orders: 0, cancelled: 0 };
  for (const order of facts.orders) {
    if (order.status === 'unpaid' || !inRange(order.day, range)) continue;
    sum.orders++;
    if (order.status === 'cancelled') sum.cancelled++;
  }
  return sum;
}

/**
 * The cancelled orders of the period, but only when the rate clearly rose: at least 5 cancelled, at least one and
 * a half times the rate before, and at least 3 percentage points more. With under 20 orders before, one
 * cancellation moves the rate too much to compare.
 */
function risingCancellations(facts: Facts, scope: Scope, known: boolean): number {
  if (!known) return 0;
  const now = cancellations(facts, scope.range);
  const before = cancellations(facts, scope.previous);
  if (now.cancelled < 5 || before.orders < 20) return 0;
  const rate = now.cancelled / now.orders;
  const past = before.cancelled / before.orders;
  return rate >= past * 1.5 && rate - past >= 0.03 ? now.cancelled : 0;
}

// ---- sales ------------------------------------------------------------------

export function salesReport(ctx: Ctx, scope: Scope): SalesReport {
  const facts = loadFacts(ctx.db, scope.shops, scope.previous.from, scope.range.to);
  const b = base(ctx.db, scope, facts);
  const shopDays = scope.shops.map((s) => ({ ...refOf(s), sales: eachDay(scope.range, () => 0) }));
  const hours = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  const payment = { cod: 0, prepaid: 0, unknown: 0 };
  for (const order of facts.orders) {
    if (!order.sold || !inRange(order.day, scope.range)) continue;
    shopDays[order.shop]!.sales[order.day - scope.range.from]! += order.sales;
    hours[order.weekday]![order.hour]!++;
    payment[order.cod === '1' ? 'cod' : order.cod === '0' ? 'prepaid' : 'unknown']++;
  }
  for (const shop of shopDays) shop.sales = shop.sales.map(money);
  const products = productSales(facts, scope, previousKnown(b, facts, scope));
  const top = products.slice(0, MAX_PRODUCTS);
  return {
    ...b, days: dayPoints(facts, scope.range), shopDays, shops: shopShares(scope, facts),
    products: withDays(facts, scope, top), productCount: products.length, hours, payment,
  };
}

/** Paired items by master SKU. Others by the shop's SKU text, and without that by name. */
const productKey = (p: Pick<LineFact, 'skuId' | 'sku' | 'name'>): string =>
  (p.skuId !== null ? `m${p.skuId}` : p.sku !== null ? `s${p.sku}` : `n${p.name}`);

/** Adds the sales per day, only for the products that are sent: a year of days for every product would be a large answer. */
function withDays(facts: Facts, scope: Scope, products: Array<Omit<ProductSale, 'daily'>>): ProductSale[] {
  const daily = new Map(products.map((p) => [productKey(p), eachDay(scope.range, () => 0)]));
  for (const line of facts.lines) {
    if (line.sales === null || !inRange(line.order.day, scope.range)) continue;
    const days = daily.get(productKey(line));
    if (days) days[line.order.day - scope.range.from]! += line.sales;
  }
  return products.map((p) => ({ ...p, daily: daily.get(productKey(p))!.map(money) }));
}

function productSales(facts: Facts, scope: Scope, known: boolean): Array<Omit<ProductSale, 'daily'>> {
  const rows = new Map<string, Omit<ProductSale, 'daily'> & { seen: Set<number> }>();
  const before = new Map<string, number>();
  for (const line of facts.lines) {
    const key = productKey(line);
    if (!inRange(line.order.day, scope.range)) {
      before.set(key, (before.get(key) ?? 0) + (line.sales ?? 0));
      continue;
    }
    let row = rows.get(key);
    if (!row) rows.set(key, row = { sku: line.sku, skuId: line.skuId, name: line.name, units: 0, sales: 0, orders: 0, salesBefore: null, seen: new Set() });
    row.units += line.units;
    row.sales += line.sales ?? 0;
    row.seen.add(line.order.id);
  }
  return [...rows].map(([key, { seen, ...row }]) => ({
    ...row, sales: money(row.sales), orders: seen.size, salesBefore: known ? money(before.get(key) ?? 0) : null,
  })).sort((a, b) => b.sales - a.sales || b.units - a.units || a.name.localeCompare(b.name));
}

// ---- finance ----------------------------------------------------------------

/** describe turns an error code into words for the page. */
export function financeReport(ctx: Ctx, scope: Scope, describe: (code: string | null) => string): FinanceReport {
  const { db } = ctx;
  const { range } = scope;
  const facts = loadFacts(db, scope.shops, scope.previous.from, range.to);
  const types = addMoney(db, scope.shops, facts, range, scope.previous.from);
  const b = base(db, scope, facts);
  const expenses = loadExpenses(db, scope);
  const days = profitDays(facts, expenses, range);
  const covered = coverage(facts, range);
  const past = coverage(facts, scope.previous);
  const known = previousKnown(b, facts, scope);

  const steps = new Map<number, Costs[]>();
  days.forEach((costs, i) => {
    const day = range.from + i;
    // The first week starts on its Monday, also when the period starts later in that week.
    const from = range.days > DAILY_STEPS ? day - weekday(day) : day;
    const step = steps.get(from);
    if (step) step.push(costs);
    else steps.set(from, [costs]);
  });
  const byCategory = (category: ExpenseCategory) =>
    money(expenses.reduce((sum, e) => (e.category === category && inRange(e.day, range) ? sum + e.amount : sum), 0));

  return {
    ...b,
    total: closed(sumCosts(days)),
    before: known ? closed(sumCosts(profitDays(facts, expenses, scope.previous))) : null,
    steps: [...steps].map(([from, list]) => ({ from: dayText(from), ...closed(sumCosts(list)) })),
    coverage: {
      salesWithCost: money(covered.salesWithCost), salesTotal: money(covered.salesTotal), skusWithoutCost: soldWithoutCost(facts, range),
      salesUnpaired: money(covered.salesUnpaired), costShareBefore: known ? ratio(past.salesWithCost, past.salesTotal) : null,
      feesActual: covered.feesActual, feesEstimated: covered.feesEstimated, feesUnknown: covered.feesUnknown, unsettled: covered.unsettled,
    },
    expensesLeftOut: expensesLeftOut(db, scope),
    fees: FEE_TYPES.map((type) => ({ type, amount: money(types.get(type) ?? 0) })).filter((f) => f.amount !== 0),
    expenses: EXPENSE_CATEGORIES.map((category) => ({ category, amount: byCategory(category) })).filter((e) => e.amount !== 0),
    margins: margins(facts, range),
    cash: cash(db, scope),
    shopsWithoutFinance: scope.shops.filter((s) => !s.caps.has('finance')).map(refOf),
    sync: financeSync(db, scope.shops, describe),
  };
}

/** Payouts whose date is in the period. The money not settled yet is the state of now, over all orders. Rupiah only. */
function cash(db: Db, scope: Scope): FinanceReport['cash'] {
  const filter = shopFilter('x', scope.shops);
  const rows = all<{ platform: string; shop_id: string; payout_id: string; status: 'paid' | 'processing' | 'failed'; amount: number; at: string }>(db,
    `SELECT x.platform, x.shop_id, x.payout_id, x.status, CAST(x.amount AS REAL) AS amount, x.at FROM payouts x
      WHERE ${filter.sql} AND x.currency = 'IDR' AND unixepoch(x.at) + ${WIB} BETWEEN ? AND ?
      ORDER BY unixepoch(x.at) DESC, x.payout_id`, ...filter.params, scope.range.from * 86_400, scope.range.to * 86_400 + 86_399);
  const sum = (status: string) => money(rows.reduce((total, r) => (r.status === status ? total + r.amount : total), 0));
  const unsettled = one<{ amount: number | null }>(db,
    `SELECT SUM(CAST(x.net_amount AS REAL)) AS amount FROM order_finance x
      JOIN orders o ON o.platform = x.platform AND o.shop_id = x.shop_id AND o.order_id = x.order_id
      WHERE ${filter.sql} AND x.state = 'unsettled' AND x.currency = 'IDR' AND NOT ${notSoldSql('o')}`, ...filter.params)?.amount;
  return {
    available: scope.shops.some((s) => s.caps.has('finance')),
    paidOut: sum('paid'), processing: sum('processing'), unsettled: money(unsettled ?? 0),
    payouts: rows.map((r) => {
      const shop = scope.shops.find((s) => s.platform === r.platform && s.shopId === r.shop_id)!;
      return { ...refOf(shop), payoutId: r.payout_id, status: r.status, amount: money(r.amount), at: r.at };
    }),
  };
}

/** One state for the money data of all chosen shops: the worst one, and the oldest moment all of them were read. */
function financeSync(db: Db, shops: ReportShop[], describe: (code: string | null) => string): SyncState {
  const states = shops.filter((s) => s.caps.has('finance')).map((s) => getSyncState(db, scopeFinance(s.platform, s.shopId)));
  const failed = states.find((s) => s?.state === 'failed');
  const state = failed ? 'failed' : states.some((s) => s?.state === 'running') ? 'running'
    : states.length > 0 && states.every((s) => s?.state === 'ok') ? 'ok' : states.some((s) => s) ? 'idle' : null;
  const reads = states.map((s) => s?.last_ok_at ?? null);
  const complete = reads.filter((at) => at !== null);
  return {
    state,
    lastOkAt: complete.length > 0 && complete.length === reads.length ? complete.sort()[0]! : null,
    error: failed ? { code: failed.error_code, message: describe(failed.error_code) } : null,
  };
}

// ---- stock ------------------------------------------------------------------

/** Master stock belongs to all shops, so one shop is widened to its whole side. Shopee sales are never added to others. */
function stockRows(ctx: Ctx, scope: Scope, everLast: boolean): StockReport['skus'] {
  const sold = soldPieces(ctx.db, scope.stockShops, scope.range, everLast);
  const costs = costSteps(ctx.db);
  return listSkus(ctx.db).map((s) => {
    const sales = sold.get(s.id);
    const units = sales?.units ?? 0;
    const sellable = Math.max(0, s.quantity - s.buffer);
    const perDay = units / scope.range.days;
    const daysLeft = units > 0 ? sellable / perDay : null;
    const cost = costOn(costs.get(s.id), scope.today);
    return {
      id: s.id, sku: s.sku, name: s.name, quantity: s.quantity, buffer: s.buffer, sellable, sold: units, perDay, daysLeft,
      lastSoldAt: sales ? new Date(sales.last * 1000).toISOString() : null,
      value: cost === null ? null : money(Math.max(0, s.quantity) * cost.amount),
      group: sellable === 0 ? 'out' : daysLeft === null ? 'idle' : daysLeft <= SOON_DAYS ? 'soon' : 'ok',
    };
  });
}

export function stockReport(ctx: Ctx, scope: Scope): StockReport {
  const skus = stockRows(ctx, scope, true);
  const groups = { out: 0, soon: 0, ok: 0, idle: 0 };
  for (const s of skus) groups[s.group]++;
  return {
    ...base(ctx.db, scope, loadFacts(ctx.db, scope.stockShops, scope.range.from, scope.range.to), scope.stockShops),
    part: scope.part,
    value: money(skus.reduce((sum, s) => sum + (s.value ?? 0), 0)),
    skusWithoutCost: skus.filter((s) => s.quantity > 0 && s.value === null).length,
    units: skus.reduce((sum, s) => sum + Math.max(0, s.quantity), 0),
    skus, groups,
  };
}

// ---- operations -------------------------------------------------------------

export function operationsReport(ctx: Ctx, scope: Scope): OperationsReport {
  const { db } = ctx;
  const { range } = scope;
  const facts = loadFacts(db, scope.shops, scope.previous.from, range.to);
  const b = base(db, scope, facts);
  const known = previousStored(b);
  const filter = shopFilter('x', scope.shops);

  const status: OperationsReport['status'] = {};
  const days = eachDay(range, (day) => ({ date: dayText(day), orders: 0, cancelled: 0, shipped: 0, onTime: 0, late: 0 }));
  const carriers = new Map<string | null, number>();
  for (const order of facts.orders) {
    if (!inRange(order.day, range)) continue;
    const key = order.status as keyof typeof status;
    status[key] = (status[key] ?? 0) + 1;
    // Unpaid orders may never become real ones, so they are only in status.
    if (order.status !== 'unpaid') days[order.day - range.from]!.orders++;
    if (order.status === 'cancelled') days[order.day - range.from]!.cancelled++;
    // Before an order is shipped a missing courier is normal, not a gap in the data.
    if (order.status === 'shipped' || order.status === 'completed' || (order.carrier && order.status !== 'cancelled' && order.status !== 'unpaid')) {
      const carrier = order.carrier?.trim() || null;
      carriers.set(carrier, (carriers.get(carrier) ?? 0) + 1);
    }
  }

  const onTime = { onTime: 0, late: 0, unknown: 0 };
  const hours: number[] = [];
  const hoursBefore: number[] = [];
  for (const row of shipments(db, scope)) {
    if (row.shipped !== null) {
      // Days count the moment of shipping, whenever the order was created.
      const day = days[dayOf(row.shipped) - range.from];
      if (day) day.shipped++;
    }
    const order = facts.byId.get(row.id);
    if (!order || order.status === 'cancelled' || order.status === 'unpaid') continue;
    const current = inRange(order.day, range);
    if (current && row.ship_by !== null) {
      if (row.shipped !== null) {
        const result = row.shipped <= row.ship_by ? 'onTime' : 'late';
        onTime[result]++;
        days[order.day - range.from]![result]++;
      } else if (order.status === 'shipped' || order.status === 'completed') onTime.unknown++;
    }
    if (row.shipped !== null && row.start !== null && row.shipped >= row.start) (current ? hours : hoursBefore).push((row.shipped - row.start) / 3600);
  }

  const now = cancellations(facts, range);
  const before = known ? cancellations(facts, scope.previous) : null;
  const from = one<{ at: number | null }>(db, `SELECT MIN(unixepoch(x.at)) AS at FROM order_status_events x WHERE ${filter.sql}`, ...filter.params)?.at ?? null;
  return {
    ...b, status, onTime,
    processHours: { value: median(hours), before: known ? median(hoursBefore) : null, measured: hours.length },
    measuredFrom: from === null ? null : new Date(from * 1000).toISOString(),
    cancelRate: { value: ratio(now.cancelled, now.orders), before: before ? ratio(before.cancelled, before.orders) : null },
    days,
    carriers: [...carriers].map(([carrier, orders]) => ({ carrier, orders })).sort((a, b) => b.orders - a.orders || (a.carrier ?? '').localeCompare(b.carrier ?? '')),
    returns: returnsPart(db, scope, totals(facts, range).orders),
  };
}

/**
 * Orders created in both periods, or shipped in the chosen one, with the moment shipping was seen. shipped is null when
 * the change to "shipped" was not seen here: it is never taken from another status.
 */
function shipments(db: Db, scope: Scope): Array<{ id: number; ship_by: number | null; start: number | null; shipped: number | null }> {
  const filter = shopFilter('o', scope.shops);
  const day = 86_400;
  return all(db, `SELECT o.rowid AS id, unixepoch(o.ship_by) AS ship_by, COALESCE(unixepoch(o.paid_at), unixepoch(o.created_at)) AS start, unixepoch(e.at) AS shipped
    FROM orders o LEFT JOIN order_status_events e
      ON e.platform = o.platform AND e.shop_id = o.shop_id AND e.order_id = o.order_id AND e.status = 'shipped'
    WHERE ${filter.sql} AND (unixepoch(o.created_at) + ${WIB} BETWEEN ? AND ? OR unixepoch(e.at) + ${WIB} BETWEEN ? AND ?)`,
  ...filter.params, scope.previous.from * day, scope.range.to * day + day - 1, scope.range.from * day, scope.range.to * day + day - 1);
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** Returns asked for in the period, whenever the order was made. The refund counts accepted ones only, in rupiah: closed means refused or cancelled. */
function returnsPart(db: Db, scope: Scope, orders: number): OperationsReport['returns'] {
  const filter = shopFilter('x', scope.shops);
  const rows = all<{ status: string; reason: string | null; refund: number | null }>(db,
    `SELECT x.status, x.reason, CASE WHEN COALESCE(x.currency, 'IDR') = 'IDR' THEN CAST(x.refund_amount AS REAL) END AS refund FROM returns x
      WHERE ${filter.sql} AND unixepoch(COALESCE(x.created_at, x.updated_at)) + ${WIB} BETWEEN ? AND ?`,
    ...filter.params, scope.range.from * 86_400, scope.range.to * 86_400 + 86_399);
  const reasons = new Map<string | null, number>();
  for (const row of rows) {
    const reason = row.reason?.trim() || null;
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  return {
    available: scope.shops.some((s) => s.caps.has('returns')),
    count: rows.length,
    open: rows.filter((r) => r.status === 'open').length,
    refund: money(rows.reduce((sum, r) => (r.status === 'accepted' ? sum + (r.refund ?? 0) : sum), 0)),
    rate: ratio(rows.length, orders),
    reasons: [...reasons].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || (a.reason ?? '').localeCompare(b.reason ?? '')),
  };
}
