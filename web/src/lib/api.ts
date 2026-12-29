// The JSON contract with src/web/api.ts and src/web/server.ts. Keep both sides in step.

export type Platform = "shopee" | "tiktok_shop" | "scalev"
export type Capability = "orders" | "products" | "stock" | "prices" | "ship" | "label" | "webhooks" | "finance" | "returns" | "chat" | "chat_reply" | "affiliate"
export type OrderStatus = "unpaid" | "ready_to_ship" | "processing" | "shipped" | "completed" | "cancelled" | "other"
export type ChangeStatus = "pending" | "sending" | "sent" | "failed" | "unknown" | "superseded"
export type Outcome = ChangeStatus | "recorded"

export interface Money { amount: string; currency: string }
export interface SyncState {
  state: "idle" | "running" | "ok" | "failed" | null
  lastOkAt: string | null
  error: { code: string | null; message: string } | null
}
export interface ShopRef { platform: Platform; shopId: string }
/** GET /api/shops */
export interface Shop extends ShopRef { name: string | null; caps: Capability[]; orders: SyncState; /** IDs of orders the shop listed but could not give; tried again in every load. */ unreadOrders: string[]; products: SyncState; /** Product variants read so far. */ variants: number }
export interface ShopsData { shops: Shop[]; webhook: "on" | "missing" | "off"; loading: boolean }

/** GET /api/session */
export interface Session {
  authenticated: boolean
  csrf: string
  demo?: boolean
  authEnabled?: boolean
  keyMissing?: boolean
  sendOn?: boolean
}

/** Deadline groups that never overlap: passed, within 6 hours, within 24, until the end of tomorrow (WIB), later or no deadline. */
export type Due = "late" | "h6" | "h24" | "tomorrow" | "later"
/** GET /api/home. The groups in due add up to ready; firstDue is the earliest deadline among them. */
export interface HomeData {
  shops: Array<Shop & { ready: number; due: Record<Due, number>; firstDue: string | null }>
  lowStock: { count: number; limit: number; items: Array<{ id: number; sku: string; name: string; sellable: number }> }
  unmapped: number
  variants: number
  skuCount: number
  queue: Record<ChangeStatus, number>
  webhook: ShopsData["webhook"]
  shopsSync: SyncState
}

/** GET {shop}/orders?status=&q=&page=&due= (due keeps only orders to ship in that deadline group) */
export interface OrderView {
  orderId: string
  status: OrderStatus
  platformStatus: string | null
  updatedAt: string | null
  createdAt: string | null
  shipBy: string | null
  carrier: string | null
  trackingNumber: string | null
  total: Money | null
}
export interface OrderRow extends OrderView {
  items: Array<{ name: string; sku: string | null; quantity: number }>
  /** Latest shipping and label change made from this dashboard, if any. */
  shipping: ChangeStatus | null
  label: ChangeStatus | null
}
export interface OrdersData {
  counts: Partial<Record<OrderStatus, number>>
  total: number
  page: number
  pageSize: number
  caps: Capability[]
  sync: SyncState
  /** As in Shop. */
  unreadOrders: string[]
  orders: OrderRow[]
}

/** GET {shop}/orders/{orderId} */
export interface OrderDetail {
  order: OrderView
  lines: Array<{ name: string; sku: string | null; quantity: number; masterSku: string | null; effect: string }>
  caps: Capability[]
  actions: Change[]
}
/** GET {shop}/orders/{orderId}/shipping. requiredInput holds field names such as "dropoff.sender_real_name". */
export interface ShippingOption { method: "pickup" | "dropoff" | "self" | "other"; label: string; requiredInput: string[] }
/** POST {shop}/orders/{orderId}/ship. With a method, the server takes the first option of that method that needs no input. */
export type ShipBody =
  | { method: ShippingOption["method"] }
  | { optionIndex: number; optionLabel: string; fields: Record<string, string> }

/** One message with a buyer. text is only set for type "text"; the platform does not name the buyer. */
export interface ChatMessage {
  messageId: string
  from: "buyer" | "seller" | "system"
  type: "text" | "image" | "video" | "order" | "product" | "other"
  text: string | null
  orderId: string | null
  productId: string | null
  sentAt: string | null
}
export interface Conversation {
  conversationId: string
  unread: number | null
  /** false: the platform closed this conversation for replies. */
  canReply: boolean
  lastMessage: ChatMessage | null
  createdAt: string | null
}
/** GET {shop}/chat?cursor=, read live from the shop and never stored. canReply says whether the shop allows replies at all. */
export interface ChatData { conversations: Conversation[]; nextCursor: string | null; canReply: boolean; readAt: string }
/** GET {shop}/chat/{conversationId}?cursor=, newest first. reply is the last answer from this dashboard while it is not settled. */
export interface ThreadData {
  messages: Array<ChatMessage & {
    /** null: no order card, or an order that is not stored here. */
    order: Pick<OrderView, "status" | "shipBy" | "carrier" | "trackingNumber"> | null
    /** null: no product card, or a product that is not stored here. stock: what can be sold, or null when not known. */
    product: { name: string; variants: Array<{ name: string | null; stock: number | null }> } | null
  }>
  nextCursor: string | null
  reply: (Change & { text: string }) | null
}

/** GET /api/chat/waiting: conversations that wait for an answer. count is null when it is not known; more means at least that many. */
export interface ChatWaiting { shops: Array<ShopRef & { count: number | null; more: boolean }> }
/** GET /api/chat/templates */
export interface ChatTemplates { templates: string[] }

/** GET {shop}/products?q=&unpaired=1&page= */
export interface VariantRow {
  productId: string
  variantId: string
  productName: string
  variantName: string | null
  sku: string | null
  price: Money | null
  /** null: the shop does not give a stock number. */
  stock: number | null
  masterSku: string | null
  priceChange: { status: ChangeStatus; price: string } | null
}
export interface ProductsData {
  total: number
  page: number
  pageSize: number
  counts: { all: number; unpaired: number }
  caps: Capability[]
  sync: SyncState
  skus: Array<{ id: number; sku: string; name: string; sellable: number }>
  variants: VariantRow[]
}

/** GET /api/stock. sellable = quantity - buffer, never below 0: the number sent to the shops. */
export interface Channel extends ShopRef {
  productId: string
  variantId: string
  productName: string | null
  variantName: string | null
  stock: number | null
  /** false: this shop's stock cannot be changed through the API. */
  writable: boolean
  status: ChangeStatus | null
}
export interface SkuRow { id: number; sku: string; name: string; quantity: number; buffer: number; sellable: number; channels: Channel[] }
/** GET /api/skus/{id}/history: the newest 50 changes. after is null when it is not known for certain. */
export interface StockEvent { kind: "created" | "edited" | "sale" | "restore"; at: string; change: number; after: number | null; order: (ShopRef & { orderId: string }) | null }
export interface StockHistoryData { events: StockEvent[]; more: boolean }
export interface Suggestion extends ShopRef { productId: string; variantId: string; productName: string; variantName: string | null; skuId: number; sku: string }
export interface StockData { limit: number; skus: SkuRow[]; suggestions: Suggestion[] }

/** GET /api/queue */
export interface Change extends ShopRef {
  id: number
  kind: "stock" | "price" | "ship" | "label" | "message"
  orderId: string | null
  /** Only for a chat reply. */
  conversationId: string | null
  summary: string
  status: ChangeStatus
  note: string | null
  code: string | null
  /** Result of the last manual check; "mismatch" allows the resend action. */
  check: "match" | "mismatch" | "notfound" | "unsupported" | "error" | null
  createdAt: string
  updatedAt: string
}
export interface QueueData { rows: Change[]; counts: Record<ChangeStatus, number> }

/** GET /api/activity */
export interface ActivityData { rows: Array<{ id: number; at: string; level: "info" | "ok" | "warn" | "error"; message: string }> }

/** POST /api/import/skus/check: what the import would do. Rows are in file order; problems carry a note. */
export interface ImportSkuRow {
  row: number
  sku: string
  name: string
  quantity: number | null
  buffer: number
  cost: number | null
  result: "create" | "cost" | "same" | "error"
  note: string | null
}
export interface ImportSkuPlan {
  rows: ImportSkuRow[]
  counts: Record<ImportSkuRow["result"], number>
  /** New SKUs on more than one row: saving needs `duplicates` in the body. */
  duplicates: number
  /** Every stock number looks like "5.000" and is read as thousands. */
  unclearStock: boolean
  /** Shops connected after the file was made. */
  gaps: ShopRef[]
}
/** POST /api/import/pairs/check */
export interface ImportPair extends ShopRef {
  row: number
  productId: string
  variantId: string
  productName: string
  variantName: string | null
  variantSku: string | null
  skuId: number
  sku: string
}
export interface ImportPairPlan { pairs: ImportPair[]; already: number; problems: Array<{ row: number; label: string; note: string }> }

/** Every write answers a message for the seller; ship, label, price and chat replies also say what happened (outcome). */
export interface WriteAnswer { message: string; outcome?: Outcome; id?: number; orderId?: string }

/** POST /api/mappings/from-shop. skipped: nothing was saved, and message says why. */
export interface MapFromShopAnswer { message: string; skipped: boolean }

/*
 * Writes (POST, JSON body):
 *   /api/shops/refresh {}                      /api/send { on: boolean }
 *   {shop}/orders/sync {}                      {shop}/products/sync {}
 *   {shop}/name { name }                       {shop}/price { productId, variantId, price: "89000" }
 *   {shop}/orders/{id}/ship ShipBody           {shop}/orders/{id}/label {}
 *   {shop}/chat/{id}/reply { text }            {shop}/affiliate/sync {}
 *   /api/chat/templates { templates: string[], was: string[] }   (the whole list, and the list it started from)
 *   /api/skus { sku, name, quantity, buffer }  /api/skus/{id} { name, quantity, buffer, expectedQuantity }
 *     (numbers; expectedQuantity is the stock on screen, and a sale since then refuses the save)
 *   /api/mappings { platform, shopId, productId, variantId, skuId }
 *   /api/mappings/remove { platform, shopId, productId, variantId }
 *   /api/mappings/from-shop { platform, shopId, productId, variantId, sku?, name?, stock? }  answers MapFromShopAnswer
 *     (pairs to the SKU with the shop's SKU text, or creates it; the server uses the shop stock it read itself.
 *     With sku, name and stock it creates that new SKU; stock is the number on screen, and another one refuses the save)
 *   /api/queue/{id}/check | retry | resend {}
 *   /api/import/skus/check | skus { countedAt: ISO time, duplicates?: "sum" | "first", rows: [{ row, sku, name?, quantity?, buffer?, cost? }] }
 *   /api/import/pairs/check { rows: [{ row, sku, shopSku?, productId?, variantId?, platform?, shopId? }] }
 *     (cells as they are in the file; the server reads the numbers)
 *   /api/import/pairs { pairs: [{ platform, shopId, productId, variantId, skuId }] }
 *   /api/demo/order { platform, shopId, action: "new" | "cancel" }   (demo only)
 * Label file: GET {shop}/orders/{id}/label (use downloadLabel).
 */

export class ApiError extends Error {
  readonly status: number
  readonly code: string | null
  constructor(status: number, message: string, code: string | null = null) {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.code = code
  }
}

let csrf = ""
let onSignedOut: () => void = () => {}
export function configureApi(options: { onSignedOut: () => void }) {
  onSignedOut = options.onSignedOut
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  let res: Response
  try {
    res = await fetch(path, { ...init, credentials: "same-origin" })
  } catch {
    throw new ApiError(0, init?.method === "POST"
      ? "Jawaban server tidak diterima. Hasilnya belum pasti, jadi periksa dulu di Sinkronisasi."
      : "Server dashboard tidak bisa dihubungi. Periksa apakah aplikasinya masih berjalan.")
  }
  if (res.ok) return res
  const body = (await res.json().catch(() => null)) as { error?: { message?: string; code?: string } } | null
  if (res.status === 401 && path !== "/api/login") onSignedOut()
  throw new ApiError(res.status, body?.error?.message ?? "Server dashboard gagal menjawab. Coba lagi.", body?.error?.code ?? null)
}

export async function get<T>(path: string): Promise<T> {
  return (await (await request(path)).json()) as T
}

export async function getSession(): Promise<Session> {
  const session = await get<Session>("/api/session")
  csrf = session.csrf
  return session
}

export async function post<T = WriteAnswer>(path: string, body: unknown = {}): Promise<T> {
  const res = await request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
    body: JSON.stringify(body),
  })
  return (await res.json()) as T
}

/** Base path of one shop, for example shopApi(shop) + "/orders". */
export function shopApi(shop: ShopRef): string {
  return `/api/shops/${shop.platform}/${encodeURIComponent(shop.shopId)}`
}

/** Saves the label PDF. It holds buyer data and goes only to the seller's download. */
export async function downloadLabel(shop: ShopRef, orderId: string): Promise<void> {
  const res = await request(`${shopApi(shop)}/orders/${encodeURIComponent(orderId)}/label`)
  const url = URL.createObjectURL(await res.blob())
  const link = document.createElement("a")
  link.href = url
  link.download = `label-${orderId}.pdf`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
