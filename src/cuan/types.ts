// Shapes from the public API contract (HTTP and data sections). Every ID is a string.

export type Platform = 'shopee' | 'tiktok_shop' | 'scalev';
export type Capability = 'orders' | 'products' | 'stock' | 'prices' | 'ship' | 'label' | 'webhooks' | 'finance' | 'returns'
  | 'chat' | 'chat_reply' | 'affiliate';
export type OrderStatus = 'unpaid' | 'ready_to_ship' | 'processing' | 'shipped' | 'completed' | 'cancelled' | 'other';

export interface Shop {
  platform: Platform;
  shopId: string;
  capabilities: Capability[];
}

export interface OrderSummary {
  orderId: string;
  status: OrderStatus;
  platformStatus: string;
  updatedAt: string | null;
}

export interface Money {
  amount: string;
  currency: string;
}

export interface OrderItem {
  productId: string | null;
  variantId: string | null;
  sku: string | null;
  name: string;
  quantity: number;
  price: Money | null;
}

export interface Package {
  packageId: string;
  status: string | null;
  trackingNumber: string | null;
  carrier: string | null;
}

export interface Order extends OrderSummary {
  createdAt: string | null;
  paidAt: string | null;
  shipBy: string | null;
  total: Money | null;
  items: OrderItem[];
  packages: Package[];
  platformData: Record<string, unknown>;
}

export interface Stock {
  warehouseId: string | null;
  quantity: number;
}

export interface Variant {
  variantId: string;
  sku: string | null;
  name: string | null;
  price: Money | null;
  stock: Stock[] | null;
}

export interface Product {
  productId: string;
  name: string;
  status: string;
  variants: Variant[];
  platformData: Record<string, unknown>;
}

export interface ShippingOption {
  method: 'pickup' | 'dropoff' | 'self' | 'other';
  label: string;
  option: Record<string, unknown>;
  requiredInput: string[];
}

export interface Label {
  contentType: 'application/pdf';
  url: string | null;
  base64: string | null;
  expiresAt: string | null;
}

export type LabelResult = { status: 'ready'; label: Label } | { status: 'processing' };

export interface Write {
  status: 'applied';
  changeId: string;
  result: Record<string, unknown>;
}

export type FeeType = 'commission' | 'service' | 'transaction' | 'shipping' | 'affiliate' | 'ads' | 'tax' | 'other';

/** The platform's own statement of the money of one order. Decimals as text; a fee is positive when it costs the seller. */
export interface OrderFinance {
  orderId: string;
  state: 'settled' | 'unsettled';
  settledAt: string | null;
  net: Money;
  refund: Money | null;
  fees: Array<{ type: FeeType; amount: Money }>;
}

/** Money sent from the platform balance to the seller's bank account. */
export interface Payout {
  payoutId: string;
  status: 'paid' | 'processing' | 'failed';
  amount: Money;
  at: string;
}

export interface OrderReturn {
  returnId: string;
  orderId: string;
  /** closed: refused, cancelled or withdrawn, so no money goes back. */
  status: 'open' | 'accepted' | 'closed';
  platformStatus: string;
  reason: string | null;
  refund: Money | null;
  createdAt: string | null;
  updatedAt: string | null;
}

/** One message with a buyer. The API never names the buyer; the text is what was typed, so it can hold personal data. */
export interface ChatMessage {
  messageId: string;
  from: 'buyer' | 'seller' | 'system';
  type: 'text' | 'image' | 'video' | 'order' | 'product' | 'other';
  platformType: string;
  /** Only for type "text". */
  text: string | null;
  orderId: string | null;
  productId: string | null;
  sentAt: string | null;
}

export interface Conversation {
  conversationId: string;
  unread: number | null;
  /** false: the platform's own rules close this conversation for replies. */
  canReply: boolean;
  lastMessage: ChatMessage | null;
  createdAt: string | null;
}

/** One product of an order that came through an affiliate. null amounts are not told by the platform. */
export interface AffiliateOrder {
  orderId: string;
  productId: string;
  variantId: string | null;
  name: string | null;
  quantity: number;
  creator: string | null;
  status: 'pending' | 'completed' | 'cancelled';
  platformStatus: string;
  sales: Money | null;
  commission: Money | null;
  commissionState: 'estimated' | 'final';
  createdAt: string;
}

export type WebhookEventType = 'order.created' | 'order.updated' | 'order.cancelled';

export interface Webhook {
  id: string;
  url: string;
  events: WebhookEventType[];
  status: 'active' | 'failing' | 'disabled';
  createdAt: string;
  lastDeliveredAt: string | null;
}

/** Body of an incoming webhook from Cuan Insight. */
export interface WebhookEvent {
  id: string;
  type: WebhookEventType;
  platform: Platform;
  shopId: string;
  orderId: string;
  status: OrderStatus;
  platformStatus: string;
  occurredAt: string;
}
