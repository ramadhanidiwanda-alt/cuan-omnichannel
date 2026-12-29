import { all, getSetting } from '../../db.ts';
import type { Ctx } from '../context.ts';
import { affiliateFromKey, scopeAffiliate } from '../affiliate-sync.ts';
import type { AffiliateReport } from '../report-types.ts';
import { dayOf, dayText, periodView, shopFilter, WIB, type Scope } from './scope.ts';
import { eachDay, inRange, money, refOf, syncOf } from './shared.ts';

const MAX_CREATORS = 50;
const MAX_PRODUCTS = 20;
const MAX_ROWS = 100;
const DAY = 86_400;

interface Row {
  platform: AffiliateReport['rows'][number]['platform']; shop_id: string; order_id: string; product_id: string; variant_id: string | null; name: string | null;
  quantity: number; creator: string | null; status: 'pending' | 'completed' | 'cancelled'; sales_amount: string | null; commission_amount: string | null;
  currency: string | null; commission_state: 'estimated' | 'final'; created_at: string; at: number; known: number; shop_name: string | null;
}

/** The amounts stay null when there are orders but none of them tells it. */
interface Sum { orders: Set<string>; units: number; sales: number | null; commission: number | null }
const nothing = (): Sum => ({ orders: new Set(), units: 0, sales: null, commission: null });
const plus = (sum: number | null, amount: string | null) => (amount === null ? sum : (sum ?? 0) + Number(amount));
const amount0 = ({ orders }: Pick<Sum, 'orders'>, amount: number | null) => (amount === null ? (orders.size > 0 ? null : 0) : money(amount));

/** What affiliates brought in and what they cost, from the orders the platforms report one by one. */
export function affiliateReport(ctx: Ctx, scope: Scope, describe: (code: string | null) => string): AffiliateReport {
  const { db } = ctx;
  const shops = scope.shops.filter((s) => s.caps.has('affiliate'));
  const filter = shopFilter('a', shops);
  // shop_name is the name of the whole product; the affiliate data may name one variant, or nothing.
  const rows = all<Row>(db, `SELECT a.*, unixepoch(a.created_at) AS at,
      EXISTS (SELECT 1 FROM orders o WHERE o.platform = a.platform AND o.shop_id = a.shop_id AND o.order_id = a.order_id) AS known,
      (SELECT v.product_name FROM variants v WHERE v.platform = a.platform AND v.shop_id = a.shop_id AND v.product_id = a.product_id LIMIT 1) AS shop_name
    FROM affiliate_orders a WHERE ${filter.sql} AND unixepoch(a.created_at) >= ? AND unixepoch(a.created_at) < ? ORDER BY at DESC, a.id DESC`,
  ...filter.params, scope.previous.from * DAY - WIB, (scope.range.to + 1) * DAY - WIB);

  const total = nothing();
  const before = nothing();
  const days = eachDay(scope.range, (day) => ({ date: dayText(day), sum: nothing() }));
  const creators = new Map<string | null, Sum>();
  const products = new Map<string, Sum & { row: Row }>();
  let final = 0;
  let withoutAmount = 0;
  let otherCurrency = 0;
  const cancelled = new Set<string>();
  const listed: Row[] = [];

  for (const row of rows) {
    const day = dayOf(row.at);
    const now = inRange(day, scope.range);
    const order = `${row.platform}|${row.shop_id}|${row.order_id}`;
    if (now) listed.push(row);
    if (row.status === 'cancelled') {
      if (now) cancelled.add(order);
      continue;
    }
    if (row.currency !== null && row.currency !== 'IDR') {
      if (now) otherCurrency++;
      continue;
    }
    const add = (sum: Sum) => {
      sum.orders.add(order);
      sum.units += row.quantity;
      sum.sales = plus(sum.sales, row.sales_amount);
      sum.commission = plus(sum.commission, row.commission_amount);
    };
    if (!now) {
      add(before);
      continue;
    }
    add(total);
    if (row.sales_amount === null || row.commission_amount === null) withoutAmount++;
    if (row.commission_state === 'final') final += Number(row.commission_amount ?? 0);
    add(days[day - scope.range.from]!.sum);
    let creator = creators.get(row.creator);
    if (!creator) creators.set(row.creator, creator = nothing());
    add(creator);
    const key = `${row.platform}|${row.shop_id}|${row.product_id}`;
    let product = products.get(key);
    if (!product) products.set(key, product = { ...nothing(), row });
    add(product);
  }

  // The first reading goes back a limited time. The period before can only be compared when all of it was read.
  const starts = shops.map((s) => getSetting(db, affiliateFromKey(s.platform, s.shopId)));
  const read = starts.filter((at) => at !== null);
  // That reading started in the middle of a day, so the next day is the first whole one.
  const dataFrom = read.length > 0 && read.length === starts.length ? Math.max(...read.map((at) => dayOf(Date.parse(at) / 1000))) + 1 : null;
  const compared = dataFrom !== null && scope.previous.from >= dataFrom;
  // Without any read day, nothing found does not mean nothing sold.
  const unread = shops.length > 0 && total.orders.size === 0 && (dataFrom === null || scope.range.to < dataFrom);
  const amounts = (of: (sum: Sum) => number | null) => ({ value: unread ? null : of(total), before: compared ? of(before) : null });
  const view = (sum: Sum) => ({ orders: sum.orders.size, units: sum.units, sales: amount0(sum, sum.sales), commission: amount0(sum, sum.commission) });
  const bySales = (a: { sales: number | null; orders: number }, b: { sales: number | null; orders: number }) => (b.sales ?? -1) - (a.sales ?? -1) || b.orders - a.orders;
  return {
    period: periodView(scope.range), previous: periodView(scope.previous),
    available: shops.length > 0,
    dataFrom: dataFrom === null ? null : dayText(dataFrom),
    shopsWithout: scope.shops.filter((s) => !s.caps.has('affiliate')).map(refOf),
    sync: syncOf(db, shops.map((s) => scopeAffiliate(s.platform, s.shopId)), describe),
    sales: amounts((s) => amount0(s, s.sales)),
    orders: amounts((s) => s.orders.size),
    commission: { ...amounts((s) => amount0(s, s.commission)), final: money(final) },
    cancelled: cancelled.size, withoutAmount, otherCurrency,
    days: days.map((d) => ({ date: d.date, sales: amount0(d.sum, d.sum.sales), commission: amount0(d.sum, d.sum.commission) })),
    creators: [...creators].map(([creator, sum]) => ({ creator, ...view(sum) })).sort(bySales).slice(0, MAX_CREATORS),
    creatorCount: creators.size,
    products: [...products.values()].map(({ row, ...sum }) => ({ platform: row.platform, shopId: row.shop_id, productId: row.product_id, name: row.shop_name ?? row.name, ...view(sum) }))
      .sort(bySales).slice(0, MAX_PRODUCTS),
    rows: listed.slice(0, MAX_ROWS).map((r) => {
      const rupiah = r.currency === null || r.currency === 'IDR';
      return {
        platform: r.platform, shopId: r.shop_id, orderId: r.order_id, name: r.name ?? r.shop_name, productId: r.product_id, quantity: r.quantity, creator: r.creator, status: r.status,
        sales: rupiah && r.sales_amount !== null ? Number(r.sales_amount) : null, commission: rupiah && r.commission_amount !== null ? Number(r.commission_amount) : null,
        final: r.commission_state === 'final', createdAt: r.created_at, known: r.known === 1,
      };
    }),
    rowCount: listed.length,
  };
}
