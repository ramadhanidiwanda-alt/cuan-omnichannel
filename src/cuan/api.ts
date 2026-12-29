import type {
  AffiliateOrder, Capability, ChatMessage, Conversation, LabelResult, Order, OrderFinance, OrderReturn, OrderStatus, OrderSummary, Payout, Platform, Product, Shop,
  ShippingOption, Webhook, WebhookEventType, Write,
} from './types.ts';

/** Every public call the app makes. Nothing outside this list is used. */
export interface CuanApi {
  listShops(): Promise<Shop[]>;
  listOrders(query: OrderQuery): Promise<{ orders: OrderSummary[]; nextCursor: string | null }>;
  getOrder(platform: Platform, shopId: string, orderId: string): Promise<Order>;
  /** The platform's own numbers for one order. ORDER_NOT_FOUND also when the platform has no money data for it yet. */
  getOrderFinance(platform: Platform, shopId: string, orderId: string): Promise<OrderFinance>;
  listPayouts(query: RangeQuery): Promise<{ payouts: Payout[]; nextCursor: string | null }>;
  /** Returns updated in the range. */
  listReturns(query: RangeQuery): Promise<{ returns: OrderReturn[]; nextCursor: string | null }>;
  /** Affiliate orders placed in the range, one row per product. */
  listAffiliateOrders(query: RangeQuery): Promise<{ affiliateOrders: AffiliateOrder[]; nextCursor: string | null }>;
  listConversations(platform: Platform, shopId: string, cursor: string | null): Promise<{ conversations: Conversation[]; nextCursor: string | null }>;
  /** Newest first. */
  listMessages(platform: Platform, shopId: string, conversationId: string, cursor: string | null): Promise<{ messages: ChatMessage[]; nextCursor: string | null }>;
  listProducts(platform: Platform, shopId: string, cursor: string | null): Promise<{ products: Product[]; nextCursor: string | null }>;
  listShippingOptions(platform: Platform, shopId: string, orderId: string, packageId: string | null): Promise<ShippingOption[]>;
  getLabel(platform: Platform, shopId: string, orderId: string, packageId: string | null): Promise<LabelResult>;
  postStock(platform: Platform, shopId: string, body: StockBody, idempotencyKey: string): Promise<Write>;
  postPrice(platform: Platform, shopId: string, body: PriceBody, idempotencyKey: string): Promise<Write>;
  postShip(platform: Platform, shopId: string, orderId: string, body: ShipBody, idempotencyKey: string): Promise<Write>;
  postLabel(platform: Platform, shopId: string, orderId: string, body: LabelBody, idempotencyKey: string): Promise<Write>;
  postMessage(platform: Platform, shopId: string, conversationId: string, body: MessageBody, idempotencyKey: string): Promise<Write>;
  listWebhooks(): Promise<Webhook[]>;
  createWebhook(url: string, events: WebhookEventType[]): Promise<{ webhook: Webhook; secret: string }>;
  deleteWebhook(id: string): Promise<void>;
}

export interface OrderQuery {
  platform: Platform;
  shopId: string;
  updatedFrom: string;
  updatedTo: string;
  cursor: string | null;
  limit: number;
  status?: OrderStatus;
}

/** At most 15 days between from and to. */
export interface RangeQuery {
  platform: Platform;
  shopId: string;
  from: string;
  to: string;
  cursor: string | null;
  limit: number;
}

export interface StockBody { productId: string; variantId: string; quantity: number; warehouseId?: string }
export interface PriceBody { productId: string; variantId: string; price: string; currency?: string }
export interface ShipBody { packageId?: string; option: Record<string, unknown> }
export interface MessageBody { text: string }
export interface LabelBody { packageId?: string; format?: 'thermal' | 'a4' }

/** A structured error answered by the API: safe to show by code and to decide retries. */
export class CuanApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retrySafe: boolean;

  constructor(code: string, status: number, retrySafe: boolean, message: string) {
    super(message);
    this.name = 'CuanApiError';
    this.code = code;
    this.status = status;
    this.retrySafe = retrySafe;
  }
}

/**
 * The request may or may not have reached Cuan (timeout, connection reset, unreadable answer).
 * For writes this means the outcome is unknown.
 */
export class CuanTransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CuanTransportError';
  }
}

/** An answer about the key, the shop or the quota. It would be the same for every other order. */
export function isShopWide(error: unknown): boolean {
  return error instanceof CuanApiError && ([0, 401, 403, 409, 429, 503].includes(error.status) || error.code === 'SHOP_NOT_FOUND');
}

export const CAPABILITY_LABEL: Record<Capability, string> = {
  orders: 'pesanan',
  products: 'produk',
  stock: 'stok (bisa diubah lewat API)',
  prices: 'harga',
  ship: 'pengiriman',
  label: 'label',
  webhooks: 'webhook',
  finance: 'biaya dan pencairan',
  returns: 'retur',
  chat: 'baca chat',
  chat_reply: 'balas chat',
  affiliate: 'pesanan afiliasi',
};

export const PLATFORM_LABEL: Record<Platform, string> = {
  shopee: 'Shopee',
  tiktok_shop: 'TikTok Shop',
  scalev: 'Scalev',
};

/** Used when no API key is configured: every call fails with a clear code. */
export class MissingKeyApi implements CuanApi {
  private fail(): never {
    throw new CuanApiError('API_KEY_MISSING', 0, false, 'CUAN_API_KEY is not set.');
  }
  listShops() { return this.fail(); }
  listOrders() { return this.fail(); }
  getOrder() { return this.fail(); }
  getOrderFinance() { return this.fail(); }
  listPayouts() { return this.fail(); }
  listReturns() { return this.fail(); }
  listAffiliateOrders() { return this.fail(); }
  listConversations() { return this.fail(); }
  listMessages() { return this.fail(); }
  listProducts() { return this.fail(); }
  listShippingOptions() { return this.fail(); }
  getLabel() { return this.fail(); }
  postStock() { return this.fail(); }
  postPrice() { return this.fail(); }
  postShip() { return this.fail(); }
  postLabel() { return this.fail(); }
  postMessage() { return this.fail(); }
  listWebhooks() { return this.fail(); }
  createWebhook() { return this.fail(); }
  deleteWebhook() { return this.fail(); }
}
