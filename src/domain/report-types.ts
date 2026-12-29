// The JSON contract of /api/reports/* and /api/costs*. The browser side is web/src/lib/reports.ts: keep both files the same.
import type { Platform } from '../cuan/types.ts';

export interface ShopRef { platform: Platform; shopId: string }
export interface SyncState {
  state: 'idle' | 'running' | 'ok' | 'failed' | null
  lastOkAt: string | null
  error: { code: string | null; message: string } | null
}

/*
 * GET /api/reports/{overview|sales|finance|stock|operations}?from=YYYY-MM-DD&to=YYYY-MM-DD&shop=platform:shopId
 * Dates are WIB days, both included, at most 366 days. Without from/to: the last 30 days. Without shop: all shops together.
 *
 * All money is a number in rupiah. Orders or lines in another currency are left out and counted in quality.otherCurrency.
 * Sales ("omzet") = item price x quantity of the orders CREATED in the period, without unpaid and cancelled orders,
 * and for Scalev without draft, pending and returned (rts) ones.
 * null always means "not known". It is never shown as 0.
 */

/** Below this part of the sales with a known cost price, a profit is clearly too high: it is called incomplete and not compared. */
export const COST_SHARE = 0.99

export interface Period { from: string; to: string; days: number }

/** What is missing behind the numbers, so a page can say it instead of hiding it. */
export interface Quality {
  /** Orders in the period with at least one item without a stored price. Those items are not in the sales. */
  ordersWithoutPrice: number
  otherCurrency: number
  /** Orders of the chosen shops that could not be read, whatever the period: their date is not known. */
  unreadOrders: number
  /** First WIB day with complete order data for the chosen shops, or null while no order was read. */
  dataFrom: string | null
  /** The load of older orders, over the chosen shops. */
  history: { state: "running" | "done" | "failed" | "waiting"; doneDays: number; totalDays: number }
}

interface ReportBase { period: Period; previous: Period; quality: Quality }

/** value for the period, before for the equally long period just before it (null: that period has no complete data). */
export interface Compare { value: number; before: number | null }
export interface DayPoint { date: string; sales: number; orders: number }
export interface ShopShare extends ShopRef { name: string | null; sales: number; orders: number; units: number }

export interface OverviewReport extends ReportBase {
  sales: Compare
  orders: Compare
  units: Compare
  /** Average sales per order; null without orders. */
  average: { value: number | null; before: number | null }
  /** Profit after goods, platform fees and written costs. null while no cost price is known for anything sold. */
  profit: {
    value: number | null
    /** Also null when less than 99% of the sales before had a known cost price: that profit would be too high to compare with. */
    before: number | null
    estimated: boolean
    /** Part of the sales with a known cost price, 0 to 1. Below 1 the real profit is lower than value. null without sales. */
    costShare: number | null
    /** Costs of the whole business in this period that are not in value, because not every shop is in this report. */
    expensesLeftOut: number
  }
  /** Every day of the period, zero days included. */
  days: DayPoint[]
  previousDays: DayPoint[]
  shops: ShopShare[]
  attention: Array<{ kind: "late" | "stockout" | "cancel" | "no_cost" | "loss" | "return"; count: number }>
}

export interface ProductSale {
  /** Master SKU when paired, else the shop's SKU text, else null. */
  sku: string | null
  skuId: number | null
  name: string
  units: number
  sales: number
  orders: number
  salesBefore: number | null
  /** Sales per day of the period, same day order as days. */
  daily: number[]
}

export interface SalesReport extends ReportBase {
  days: DayPoint[]
  /** Sales per day and shop, same day order as days. */
  shopDays: Array<ShopRef & { name: string | null; sales: number[] }>
  shops: ShopShare[]
  /** By sales, at most 50. */
  products: ProductSale[]
  productCount: number
  /** Orders per WIB weekday (0 = Monday) and hour. 7 rows of 24. */
  hours: number[][]
  /** Orders by payment kind; unknown when the platform does not tell. */
  payment: { cod: number; prepaid: number; unknown: number }
}

export type FeeType = "commission" | "service" | "transaction" | "shipping" | "affiliate" | "ads" | "tax" | "other"
export type ExpenseCategory = "ads" | "packaging" | "salary" | "rent" | "shipping" | "other"

/**
 * profit = sales - discounts - goods - fees - refunds - expenses. discounts is what the platform's net amount shows beyond the
 * item prices: vouchers and coins the seller pays, or negative when the platform adds money. A part that is not known counts as nothing and is named in coverage.
 */
export interface ProfitLoss { sales: number; discounts: number; goods: number; fees: number; refunds: number; expenses: number; profit: number }

export interface FinanceReport extends ReportBase {
  total: ProfitLoss
  before: ProfitLoss | null
  /** Per WIB week (Monday) when the period is longer than 62 days, else per day. */
  steps: Array<{ from: string } & ProfitLoss>
  coverage: {
    /** Sales whose cost price is known, and all sales. */
    salesWithCost: number
    salesTotal: number
    skusWithoutCost: number
    /** Sales of items not paired with a master SKU, which can have no cost price. */
    salesUnpaired: number
    /** The part of the sales of the period before with a known cost price, or null. */
    costShareBefore: number | null
    /** Orders with the platform's own fees, with the seller's percentage, and with neither. */
    feesActual: number
    feesEstimated: number
    feesUnknown: number
    /** Orders whose own money data the platform may still change. */
    unsettled: number
  }
  /** Costs of the whole business in this period that are not in total, because not every shop is in this report. */
  expensesLeftOut: number
  /** Only the platform's own fees. */
  fees: Array<{ type: FeeType; amount: number }>
  expenses: Array<{ category: ExpenseCategory; amount: number }>
  margins: Array<{ skuId: number; sku: string; name: string; units: number; sales: number; goods: number; /** (sales - goods) / sales, 0 to 1 */ margin: number }>
  cash: {
    /** false: none of the chosen shops gives money data. */
    available: boolean
    paidOut: number
    processing: number
    /** Net amount of orders the platform has not settled yet, now. */
    unsettled: number
    payouts: Array<ShopRef & { name: string | null; payoutId: string; status: "paid" | "processing" | "failed"; amount: number; at: string }>
  }
  shopsWithoutFinance: Array<ShopRef & { name: string | null }>
  sync: SyncState
}

export interface StockReport extends ReportBase {
  /** Whose sales are counted: all Shopee shops, all other shops, or null when every connected shop is counted. */
  part: "shopee" | "other" | null
  /** Stock x current cost price, for SKUs with a cost price and stock above 0. */
  value: number
  skusWithoutCost: number
  units: number
  /** Quantities are the shared master stock. Speed counts the paired sales of every shop in `part` in the period. */
  skus: Array<{
    id: number; sku: string; name: string; quantity: number; buffer: number; sellable: number
    sold: number
    perDay: number
    /** sellable / perDay; null when nothing was sold. */
    daysLeft: number | null
    lastSoldAt: string | null
    value: number | null
    group: "out" | "soon" | "ok" | "idle"
  }>
  /** out: sellable 0. soon: at most 14 days left. idle: in stock and nothing sold in the period. */
  groups: Record<"out" | "soon" | "ok" | "idle", number>
}

export interface OperationsReport extends ReportBase {
  status: Partial<Record<"unpaid" | "ready_to_ship" | "processing" | "shipped" | "completed" | "cancelled" | "other", number>>
  /** Orders with a deadline whose shipping moment is known (from order_status_events). */
  onTime: { onTime: number; late: number; unknown: number }
  /** Median hours from paid (or created) to shipped; null without measured orders. */
  processHours: { value: number | null; before: number | null; measured: number }
  /** First moment order_status_events was filled, or null. */
  measuredFrom: string | null
  cancelRate: { value: number | null; before: number | null }
  /** shipped counts the day of shipping. onTime and late count the day the order was created, so they add up to onTime above. */
  days: Array<{ date: string; orders: number; cancelled: number; shipped: number; onTime: number; late: number }>
  carriers: Array<{ carrier: string | null; orders: number }>
  returns: {
    /** false: none of the chosen shops gives return data. */
    available: boolean
    count: number
    open: number
    refund: number
    /** Returns / orders of the period. */
    rate: number | null
    reasons: Array<{ reason: string | null; count: number }>
  }
}

export interface MaybeCompare { value: number | null; before: number | null }
/*
 * GET /api/reports/affiliate, with the same address as the other reports.
 * Orders that came through an affiliate and were placed in the period, without cancelled ones. sales is what the buyer pays after refunds;
 * commission is what the seller pays for the promotion. Amounts in another currency are counted in otherCurrency and left out.
 */
export interface AffiliateReport {
  period: Period
  previous: Period
  /** false: none of the chosen shops gives affiliate orders. */
  available: boolean
  /** First WIB day with complete affiliate data for the chosen shops, or null while it was not read. */
  dataFrom: string | null
  /** Chosen shops without affiliate data. */
  shopsWithout: Array<ShopRef & { name: string | null }>
  sync: SyncState
  /** A value of null is not known: no day of the period was read, or no order tells the amount. */
  sales: MaybeCompare
  orders: MaybeCompare
  /** final is the part of value the platform has settled; the rest can still change. */
  commission: MaybeCompare & { final: number }
  cancelled: number
  /** Products of an order without a sales amount or a commission. They are missing from the sums. */
  withoutAmount: number
  otherCurrency: number
  days: Array<{ date: string; sales: number | null; commission: number | null }>
  /** By sales, at most 50. creator is null when the platform does not name one. Amounts no order tells are null. */
  creators: Array<{ creator: string | null; orders: number; units: number; sales: number | null; commission: number | null }>
  creatorCount: number
  /** By sales, at most 20. */
  products: Array<ShopRef & { productId: string; name: string | null; orders: number; units: number; sales: number | null; commission: number | null }>
  /** The newest 100, cancelled ones included. */
  rows: Array<ShopRef & {
    orderId: string; name: string | null; productId: string; quantity: number; creator: string | null; status: "pending" | "completed" | "cancelled"
    sales: number | null; commission: number | null; final: boolean; createdAt: string
    /** The order is stored here, so it can be opened. */
    known: boolean
  }>
  rowCount: number
}

/** GET /api/costs */
export interface CostsData {
  today: string
  skus: Array<{ id: number; sku: string; name: string; /** Newest first. */ costs: Array<{ id: number; amount: number; from: string }>; current: number | null }>
  /** The newest 200. */
  expenses: Array<{ id: number; date: string; category: ExpenseCategory; amount: number; note: string | null; shop: ShopRef | null }>
  fees: Array<ShopRef & { name: string | null; percent: number | null; /** The platform gives its own fees. */ actual: boolean }>
}

/*
 * Writes (POST, JSON body), each answers WriteAnswer:
 *   /api/costs/sku { skuId, amount, from }       amount in rupiah per piece; the same SKU and date is replaced
 *   /api/costs/sku/remove { id }
 *   /api/costs/expense { date, category, amount, note, platform, shopId }   platform and shopId empty: whole business
 *   /api/costs/expense/remove { id }
 *   /api/costs/fee { platform, shopId, percent }  percent null removes it
 */
