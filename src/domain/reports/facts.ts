import { all, type Db } from '../../db.ts';
import type { FeeType } from '../report-types.ts';
import { notSoldSql, waitingSql } from '../order-state.ts';
import { costOn, costSteps, type CostStep } from '../costs.ts';
import { shopFilter, shopKey, weekday, WIB, type Range, type ReportShop } from './scope.ts';

/**
 * The orders of a period and the one before it, read once and added up in one pass. All reports count from
 * these rows, so the same order can never be a sale on one page and not on another.
 */

const DAY = 86_400;
/** unixepoch reads every ISO form the platforms send; comparing the text itself would not. */
const created = `unixepoch(o.created_at) + ${WIB}`;
const NOT_SOLD = notSoldSql('o');

export interface OrderFact {
  id: number;
  /** Position in the list of shops. */
  shop: number;
  day: number;
  /** Monday is 0. */
  weekday: number;
  hour: number;
  /** Scalev orders nobody confirmed yet are unpaid here too. */
  status: string;
  cod: string | null;
  carrier: string | null;
  /** Counts as a sale: not unpaid, cancelled or sent back, and not completely in another currency. */
  sold: boolean;
  sales: number;
  units: number;
  /** Sales whose price is known, whose SKU has a cost price, and the cost of those pieces. */
  salesWithCost: number;
  goods: number;
  /** A cost price was used for a day before it started. */
  backdated: boolean;
  priced: boolean;
  unpriced: boolean;
  foreign: boolean;
  fee: number;
  feeKind: 'actual' | 'estimated' | 'unknown';
  /** The platform may still change its own numbers. */
  unsettled: boolean;
  refund: number;
  /** What the platform's net amount shows beyond item prices, fees and refund: vouchers and coins paid by the seller. */
  discount: number;
}

export interface LineFact {
  order: OrderFact;
  skuId: number | null;
  sku: string | null;
  name: string;
  units: number;
  /** null: no stored price. */
  sales: number | null;
  /** null: no cost price, or no stored price to set it against. */
  goods: number | null;
}

export interface Facts { orders: OrderFact[]; byId: Map<number, OrderFact>; lines: LineFact[]; costs: Map<number, CostStep[]> }

export type FindSku = (platform: string, shopId: string, productId: string | null, variantId: string | null) => number | null;

/**
 * Finds the master SKU of an order line. Looked up in memory instead of joined, so a line can never be
 * counted twice. Scalev sometimes sends no product: then the variant decides, if only one pair has it.
 */
export function skuFinder(db: Db): FindSku {
  const exact = new Map<string, number>();
  const byVariant = new Map<string, number | null>();
  for (const m of all<{ platform: string; shop_id: string; product_id: string; variant_id: string; sku_id: number }>(db,
    'SELECT platform, shop_id, product_id, variant_id, sku_id FROM mappings')) {
    const shop = shopKey(m.platform, m.shop_id);
    exact.set(`${shop}|${m.product_id}|${m.variant_id}`, m.sku_id);
    const key = `${shop}|${m.variant_id}`;
    byVariant.set(key, byVariant.has(key) ? null : m.sku_id);
  }
  return (platform, shopId, productId, variantId) => {
    if (variantId === null) return null;
    const shop = shopKey(platform, shopId);
    return (productId === null ? byVariant.get(`${shop}|${variantId}`) : exact.get(`${shop}|${productId}|${variantId}`)) ?? null;
  };
}

// CROSS JOIN below keeps SQLite reading the orders first: the period drops most of them before any line is looked up.

/** Condition and values for orders of these shops created from the first to the last day. */
function periodFilter(shops: ReportShop[], from: number, to: number): { sql: string; params: Array<string | number> } {
  const filter = shopFilter('o', shops);
  return { sql: `${filter.sql} AND ${created} BETWEEN ? AND ?`, params: [...filter.params, from * DAY, to * DAY + DAY - 1] };
}

/** Rows as arrays instead of objects: a year of order lines is read about a third faster. */
function tuples<T extends unknown[]>(db: Db, sql: string, params: Array<string | number>): T[] {
  const statement = db.prepare(sql);
  statement.setReturnArrays(true);
  return statement.all(...params) as unknown as T[];
}

export function loadFacts(db: Db, shops: ReportShop[], from: number, to: number): Facts {
  const position = new Map(shops.map((s, i) => [shopKey(s.platform, s.shopId), i]));
  const where = periodFilter(shops, from, to);
  const byId = new Map<number, OrderFact>();
  const orders = all<{ id: number; platform: string; shop_id: string; status: string; sold: number; t: number; cod: string | null; carrier: string | null }>(db,
    `SELECT o.rowid AS id, o.platform, o.shop_id, CASE WHEN ${waitingSql('o')} THEN 'unpaid' ELSE o.status END AS status, NOT ${NOT_SOLD} AS sold, ${created} AS t, o.cod, o.carrier FROM orders o WHERE ${where.sql}`, ...where.params)
    .map((row): OrderFact => {
      const day = Math.floor(row.t / DAY);
      const order: OrderFact = {
        id: row.id, shop: position.get(shopKey(row.platform, row.shop_id))!, day, weekday: weekday(day), hour: Math.floor((row.t - day * DAY) / 3600),
        status: row.status, cod: row.cod, carrier: row.carrier, sold: row.sold === 1,
        sales: 0, units: 0, salesWithCost: 0, goods: 0, backdated: false, priced: false, unpriced: false, foreign: false,
        fee: 0, feeKind: 'unknown', unsettled: false, refund: 0, discount: 0,
      };
      byId.set(row.id, order);
      return order;
    });

  const findSku = skuFinder(db);
  const skus = new Map(all<{ id: number; sku: string; name: string }>(db, 'SELECT id, sku, name FROM skus').map((s) => [s.id, s]));
  const costs = costSteps(db);
  const lines: LineFact[] = [];
  for (const [id, productId, variantId, shopSku, name, units, amount, currency] of tuples<
    [number, string | null, string | null, string | null, string, number, string | null, string | null]>(db,
    `SELECT o.rowid, l.product_id, l.variant_id, l.sku, l.name, l.quantity, l.price_amount, l.price_currency
      FROM orders o CROSS JOIN order_lines l ON l.platform = o.platform AND l.shop_id = o.shop_id AND l.order_id = o.order_id
      WHERE ${where.sql} AND NOT ${NOT_SOLD}`, where.params)) {
    const order = byId.get(id)!;
    if (currency !== null && currency !== 'IDR') {
      order.foreign = true;
      continue;
    }
    const shop = shops[order.shop]!;
    const skuId = findSku(shop.platform, shop.shopId, productId, variantId);
    const master = skuId === null ? undefined : skus.get(skuId);
    const price = amount === null || amount.trim() === '' ? Number.NaN : Number(amount);
    const sales = Number.isFinite(price) ? price * units : null;
    const cost = skuId === null || sales === null ? null : costOn(costs.get(skuId), order.day);
    const goods = cost === null ? null : cost.amount * units;
    order.units += units;
    if (sales === null) order.unpriced = true;
    else {
      order.priced = true;
      order.sales += sales;
      // The goods of an item without a price stay out as well: its sale is missing, so its cost alone would look like a loss.
      if (cost !== null && goods !== null) {
        order.goods += goods;
        order.salesWithCost += sales;
        order.backdated ||= cost.backdated;
      }
    }
    lines.push({ order, skuId, sku: master?.sku ?? (shopSku?.trim() || null), name: master?.name ?? name, units, sales, goods });
  }
  for (const order of orders) {
    if (!order.sold || order.priced || order.unpriced) continue;
    if (order.foreign) order.sold = false;
    // Stored without any item: its sales are just as unknown as with an item without a price.
    else order.unpriced = true;
  }
  return { orders, byId, lines, costs };
}

/**
 * Adds platform fees and refunds to the sold orders, on the day the order was created. Fees come from the
 * platform when it gave them, else from the seller's percentage, else they stay unknown. A refund is taken
 * from one source only: the platform's money data, or the returns when that has none, or says 0 while it is not settled yet.
 * Returns the platform's own fees per type inside range.
 */
export function addMoney(db: Db, shops: ReportShop[], facts: Facts, range: Range, from: number): Map<FeeType, number> {
  const rates = new Map(all<{ platform: string; shop_id: string; percent: number }>(db, 'SELECT platform, shop_id, percent FROM fee_rates')
    .map((r) => [shopKey(r.platform, r.shop_id), r.percent]));
  const percents = shops.map((s) => rates.get(shopKey(s.platform, s.shopId)));
  const where = periodFilter(shops, from, range.to);
  const refunded = new Set<number>();
  const nets = new Map<OrderFact, { net: number; refund: number | null }>();
  const same = 'x.platform = o.platform AND x.shop_id = o.shop_id AND x.order_id = o.order_id';

  for (const row of all<{ id: number; state: string; net: number; refund: number | null }>(db,
    `SELECT o.rowid AS id, x.state, CAST(x.net_amount AS REAL) AS net, CAST(x.refund_amount AS REAL) AS refund FROM orders o CROSS JOIN order_finance x ON ${same}
      WHERE ${where.sql} AND x.currency = 'IDR'`, ...where.params)) {
    const order = facts.byId.get(row.id);
    if (!order?.sold) continue;
    order.feeKind = 'actual';
    order.unsettled = row.state === 'unsettled';
    nets.set(order, row);
    if (row.refund !== null && (row.refund !== 0 || row.state === 'settled')) {
      order.refund = row.refund;
      refunded.add(row.id);
    }
  }
  const types = new Map<FeeType, number>();
  for (const [id, name, amount] of tuples<[number, string, number]>(db,
    `SELECT o.rowid, x.type, CAST(x.amount AS REAL) FROM orders o CROSS JOIN order_fees x ON ${same} WHERE ${where.sql}`, where.params)) {
    const order = facts.byId.get(id);
    // Without any price the sale is missing, so its fee alone would look like a loss.
    if (!order?.sold || !order.priced || order.feeKind !== 'actual') continue;
    order.fee += amount;
    if (order.day < range.from) continue;
    const type = FEE_TYPES.find((t) => t === name) ?? 'other';
    types.set(type, (types.get(type) ?? 0) + amount);
  }
  for (const row of all<{ id: number; refund: number }>(db,
    `SELECT o.rowid AS id, SUM(CAST(x.refund_amount AS REAL)) AS refund FROM orders o CROSS JOIN returns x ON ${same}
      WHERE ${where.sql} AND x.status = 'accepted' AND x.refund_amount IS NOT NULL AND COALESCE(x.currency, 'IDR') = 'IDR'
      GROUP BY o.rowid`, ...where.params)) {
    const order = facts.byId.get(row.id);
    if (order?.sold && !refunded.has(row.id)) order.refund = row.refund;
  }
  // The platform's own refund is the one its net amount already holds; without it, the return is.
  for (const [order, { net, refund }] of nets) {
    if (order.priced && !order.unpriced && !order.foreign) order.discount = order.sales - (refund ?? order.refund) - order.fee - net;
  }
  for (const order of facts.orders) {
    const percent = percents[order.shop];
    // A percentage of an unknown price is unknown too.
    if (!order.sold || order.feeKind === 'actual' || percent === undefined || !order.priced) continue;
    order.fee = order.sales * percent / 100;
    order.feeKind = 'estimated';
  }
  return types;
}

/** Fixed order, so a type keeps its place and colour in every chart. */
export const FEE_TYPES: FeeType[] = ['commission', 'service', 'transaction', 'shipping', 'affiliate', 'ads', 'tax', 'other'];

/**
 * Pieces sold per master SKU over all these shops, and when the last one was sold. Items in another currency or
 * without a price count here: the goods left the shelf either way. everLast also looks for the last sale outside
 * the period, which reads all orders.
 */
export function soldPieces(db: Db, shops: ReportShop[], range: Range, everLast: boolean): Map<number, { units: number; last: number }> {
  const findSku = skuFinder(db);
  const filter = shopFilter('o', shops);
  const [first, end] = [range.from * DAY, range.to * DAY + DAY - 1];
  const sold = new Map<number, { units: number; last: number }>();
  for (const row of all<{ platform: string; shop_id: string; product_id: string | null; variant_id: string; units: number; last: number }>(db,
    `SELECT o.platform, o.shop_id, l.product_id, l.variant_id, MAX(unixepoch(o.created_at)) AS last,
        SUM(CASE WHEN ${created} BETWEEN ? AND ? THEN l.quantity ELSE 0 END) AS units
      FROM orders o CROSS JOIN order_lines l ON l.platform = o.platform AND l.shop_id = o.shop_id AND l.order_id = o.order_id
      WHERE ${filter.sql} AND NOT ${NOT_SOLD} AND l.variant_id IS NOT NULL AND l.quantity > 0
        AND ${created} BETWEEN ? AND ?
      GROUP BY 1, 2, 3, 4`, first, end, ...filter.params, everLast ? 0 : first, everLast ? Number.MAX_SAFE_INTEGER : end)) {
    const skuId = findSku(row.platform, row.shop_id, row.product_id, row.variant_id);
    if (skuId === null) continue;
    const total = sold.get(skuId) ?? { units: 0, last: 0 };
    sold.set(skuId, { units: total.units + row.units, last: Math.max(total.last, row.last) });
  }
  return sold;
}
