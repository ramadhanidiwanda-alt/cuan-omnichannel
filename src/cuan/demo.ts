import { randomBytes, randomUUID } from 'node:crypto';
import type {
  CuanApi, LabelBody, MessageBody, OrderQuery, PriceBody, RangeQuery, ShipBody, StockBody,
} from './api.ts';
import { CuanApiError } from './api.ts';
import type {
  AffiliateOrder, Capability, ChatMessage, Conversation, FeeType, LabelResult, Order, OrderFinance, OrderItem, OrderReturn, OrderStatus, Payout, Platform, Product, Shop, ShippingOption, Variant, Webhook,
  WebhookEventType, Write,
} from './types.ts';

// Fictional shops, products and buyers. Nothing here refers to a real seller or buyer.
const DEMO_SHOPS: Shop[] = [
  { platform: 'shopee', shopId: 'demo-shopee-1', capabilities: ['orders', 'products', 'stock', 'prices', 'ship', 'label', 'webhooks', 'finance', 'returns', 'affiliate'] },
  { platform: 'tiktok_shop', shopId: 'demo-tiktok-1', capabilities: ['orders', 'products', 'stock', 'prices', 'ship', 'label', 'webhooks', 'finance', 'returns', 'chat', 'chat_reply', 'affiliate'] },
  // Only TikTok Shop gives chat. Scalev: no stock, shipping, label or money data through the API.
  { platform: 'scalev', shopId: 'demo-scalev-1', capabilities: ['orders', 'products', 'prices'] },
];

/** A one-page label of 4 x 6 inch that opens in a PDF reader. It holds no buyer data. */
function demoLabel(lines: string[]): string {
  const text = lines.map((line, i) => `${i === 0 ? '24 380 Td' : '0 -30 Td'} (${line.replace(/[^A-Za-z0-9 .:_-]/g, ' ')}) Tj`).join('\n');
  const stream = `BT\n/F1 14 Tf\n${text}\nET\n12 12 264 408 re S`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 288 432] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1').toString('base64');
}

const HOUR_MS = 3600_000;
const DAY_MS = 24 * HOUR_MS;
const WIB_MS = 7 * HOUR_MS;
/** A little more than the history load reads, so its first day is complete. */
const HISTORY_DAYS = 100;
/** A completed order is settled this long after its last change. */
const SETTLE_MS = 3 * DAY_MS;

/** Orders per WIB weekday, Monday first, and per WIB hour, compared with each other. */
const WEEKDAY = [0.9, 0.8, 0.9, 1, 1.1, 1.3, 1.25];
const HOUR = [2, 1, 1, 1, 1, 2, 4, 6, 8, 11, 13, 13, 15, 12, 9, 8, 8, 9, 12, 16, 18, 15, 9, 4];
/** How well a variant sells. Anything not named here sells now and then. */
const POPULAR: Record<string, number> = {
  'KAOS-PUTIH-L': 10, 'TOTE-BAG-01': 9, 'KAOS-HITAM-M': 7, 'LINEN-SAGE-M': 5, 'LINEN-SAGE-L': 2.5, 'BOTOL-600-HTM': 2, 'PAKET-KAOS-3': 4,
};
const RETURN_REASONS = ['Ukuran tidak pas', 'Barang rusak saat diterima', 'Warna berbeda dari foto', 'Barang kurang', 'Berubah pikiran'];
const PAYMENTS = ['Dompet digital', 'Transfer bank', 'Kartu kredit', 'Paylater'];

/** A moment an order changed its status, which only the demo knows for the past. */
export interface DemoStatusMoment { platform: Platform; shopId: string; orderId: string; status: OrderStatus; at: string }

type ProductMap = Map<string, Product[]>;

export interface DemoOptions {
  /** Called after a simulated order change, as the webhook would be. */
  onOrderChange?: (platform: Platform, shopId: string, orderId: string) => void;
  /** Test hook: throw from here to simulate a failure before the operation runs. */
  fault?: (operation: string) => void;
  now?: () => Date;
  /** Adds more fictional products and orders, so the dashboard has something to show. */
  showcase?: boolean;
}

/** An in-memory stand-in for the public API, used in demo mode and tests. */
export class DemoApi implements CuanApi {
  readonly shops: Shop[] = DEMO_SHOPS.map((s) => ({ ...s, capabilities: [...s.capabilities] }));
  private readonly products: ProductMap = new Map();
  private readonly orders = new Map<string, Order[]>();
  private readonly labels = new Set<string>();
  private readonly idempotent = new Map<string, { fingerprint: string; response: Write }>();
  private readonly returns = new Map<string, OrderReturn[]>();
  private readonly chats = new Map<string, Array<{ id: string; unread: number; canReply: boolean; messages: ChatMessage[] }>>();
  private webhooks: Webhook[] = [];
  /** Filled with showcase only. */
  readonly statusMoments: DemoStatusMoment[] = [];
  private counter = 0;
  /** Number of write calls actually executed (not replays). Tests read this. */
  writeCount = 0;
  private readonly now: () => Date;

  private readonly options: DemoOptions;

  constructor(options: DemoOptions = {}) {
    this.options = options;
    this.now = options.now ?? (() => new Date());
    this.seed();
    if (options.showcase) this.seedShowcase();
  }

  // ---- reads ----------------------------------------------------------------

  async listShops(): Promise<Shop[]> {
    this.fault('listShops');
    return this.shops.map((s) => ({ ...s, capabilities: [...s.capabilities] }));
  }

  async listOrders(query: OrderQuery) {
    this.fault('listOrders');
    this.requireShop(query.platform, query.shopId);
    const from = Date.parse(query.updatedFrom);
    const to = Date.parse(query.updatedTo);
    const rows = this.ordersOf(query.platform, query.shopId)
      .filter((o) => {
        const t = Date.parse(o.updatedAt ?? '');
        return Number.isFinite(t) && t >= from && t <= to && (query.status === undefined || o.status === query.status);
      })
      .sort((a, b) => Date.parse(a.updatedAt ?? '') - Date.parse(b.updatedAt ?? '') || a.orderId.localeCompare(b.orderId));
    const start = query.cursor === null ? 0 : Number(query.cursor);
    const limit = Math.min(Math.max(query.limit, 1), 50);
    const page = rows.slice(start, start + limit).map(summaryOf);
    const next = start + limit < rows.length ? String(start + limit) : null;
    return { orders: page, nextCursor: next };
  }

  async getOrder(platform: Platform, shopId: string, orderId: string): Promise<Order> {
    this.fault('getOrder');
    const order = this.ordersOf(platform, shopId).find((o) => o.orderId === orderId);
    if (!order) throw new CuanApiError('ORDER_NOT_FOUND', 404, false, 'ORDER_NOT_FOUND');
    return structuredClone(order);
  }

  async getOrderFinance(platform: Platform, shopId: string, orderId: string): Promise<OrderFinance> {
    this.fault('getOrderFinance');
    this.requireCapability(platform, shopId, 'finance');
    const finance = this.financeOf(platform, shopId, this.findOrder(platform, shopId, orderId));
    if (!finance) throw new CuanApiError('ORDER_NOT_FOUND', 404, false, 'ORDER_NOT_FOUND');
    return finance;
  }

  /** Every Monday 10:00 WIB the platform pays what was settled in the seven days before. */
  async listPayouts(query: RangeQuery): Promise<{ payouts: Payout[]; nextCursor: string | null }> {
    this.fault('listPayouts');
    this.requireCapability(query.platform, query.shopId, 'finance');
    const weeks = new Map<number, number>();
    for (const order of this.ordersOf(query.platform, query.shopId)) {
      const finance = this.financeOf(query.platform, query.shopId, order);
      if (!finance?.settledAt) continue;
      const at = nextPayout(Date.parse(finance.settledAt));
      weeks.set(at, (weeks.get(at) ?? 0) + Number(finance.net.amount));
    }
    const now = this.now().getTime();
    const rows = [...weeks].sort(([a], [b]) => a - b)
      .filter(([at, amount]) => at <= now && amount > 0 && at >= Date.parse(query.from) && at <= Date.parse(query.to))
      .map(([at, amount]): Payout => ({
        payoutId: `DEMO-CAIR-${wibDate(at).replaceAll('-', '')}`, status: now - at < 2 * DAY_MS ? 'processing' : 'paid',
        amount: { amount: String(amount), currency: 'IDR' }, at: new Date(at).toISOString(),
      }));
    const { page, nextCursor } = pageOf(rows, query);
    return { payouts: page, nextCursor };
  }

  async listReturns(query: RangeQuery): Promise<{ returns: OrderReturn[]; nextCursor: string | null }> {
    this.fault('listReturns');
    this.requireCapability(query.platform, query.shopId, 'returns');
    const rows = (this.returns.get(key(query.platform, query.shopId)) ?? []).filter((r) => {
      const at = Date.parse(r.updatedAt ?? '');
      return at >= Date.parse(query.from) && at <= Date.parse(query.to);
    });
    const { page, nextCursor } = pageOf(rows, query);
    return { returns: structuredClone(page), nextCursor };
  }

  /** The orders that carry an affiliate fee, with the same commission as that fee. */
  async listAffiliateOrders(query: RangeQuery): Promise<{ affiliateOrders: AffiliateOrder[]; nextCursor: string | null }> {
    this.fault('listAffiliateOrders');
    this.requireCapability(query.platform, query.shopId, 'affiliate');
    const orders = this.ordersOf(query.platform, query.shopId).filter((o) => {
      const at = Date.parse(o.createdAt ?? '');
      return at >= Date.parse(query.from) && at < Date.parse(query.to);
    });
    const { page, nextCursor } = pageOf(orders.flatMap((o) => this.affiliateOf(query.platform, query.shopId, o)), query);
    return { affiliateOrders: page, nextCursor };
  }

  async listConversations(platform: Platform, shopId: string, cursor: string | null): Promise<{ conversations: Conversation[]; nextCursor: string | null }> {
    this.fault('listConversations');
    this.requireCapability(platform, shopId, 'chat');
    const last = (messages: ChatMessage[]) => messages.at(-1) ?? null;
    const rows = [...(this.chats.get(key(platform, shopId)) ?? [])].sort((a, b) => (last(b.messages)?.sentAt ?? '').localeCompare(last(a.messages)?.sentAt ?? ''));
    const { page, nextCursor } = pageOf(rows, { cursor, limit: 20 });
    return { conversations: page.map((c) => structuredClone({ conversationId: c.id, unread: c.unread, canReply: c.canReply, lastMessage: last(c.messages), createdAt: c.messages[0]?.sentAt ?? null })), nextCursor };
  }

  async listMessages(platform: Platform, shopId: string, conversationId: string, cursor: string | null): Promise<{ messages: ChatMessage[]; nextCursor: string | null }> {
    this.fault('listMessages');
    this.requireCapability(platform, shopId, 'chat');
    const { page, nextCursor } = pageOf([...this.findChat(platform, shopId, conversationId).messages].reverse(), { cursor, limit: 10 });
    return { messages: structuredClone(page), nextCursor };
  }

  async listProducts(platform: Platform, shopId: string, cursor: string | null) {
    this.fault('listProducts');
    this.requireShop(platform, shopId);
    const rows = this.products.get(key(platform, shopId)) ?? [];
    const start = cursor === null ? 0 : Number(cursor);
    const limit = 2; // small pages so the demo exercises pagination
    const page = rows.slice(start, start + limit).map((p) => structuredClone(p));
    return { products: page, nextCursor: start + limit < rows.length ? String(start + limit) : null };
  }

  async listShippingOptions(platform: Platform, shopId: string, orderId: string, _packageId?: string | null): Promise<ShippingOption[]> {
    this.fault('listShippingOptions');
    const order = await this.getOrder(platform, shopId, orderId);
    if (order.status !== 'ready_to_ship') return [];
    return [
      { method: 'pickup', label: 'Dijemput kurir (contoh)', option: { code: 'DEMO-PICKUP' }, requiredInput: [] },
      { method: 'dropoff', label: 'Antar ke gerai (contoh)', option: { dropoff: { branch_id: 1 } }, requiredInput: ['dropoff.sender_real_name'] },
    ];
  }

  async getLabel(platform: Platform, shopId: string, orderId: string, _packageId?: string | null): Promise<LabelResult> {
    this.fault('getLabel');
    const k = `${key(platform, shopId)}|${orderId}`;
    // TikTok Shop gives the label directly, without a creation step.
    if (platform !== 'tiktok_shop' && !this.labels.has(k)) return { status: 'processing' };
    const parcel = this.findOrder(platform, shopId, orderId).packages[0];
    const base64 = demoLabel(['LABEL CONTOH', `Pesanan: ${orderId}`, `Kurir: ${parcel?.carrier ?? '-'}`, `Resi: ${parcel?.trackingNumber ?? 'belum ada'}`, 'Bukan untuk pengiriman asli']);
    return { status: 'ready', label: { contentType: 'application/pdf', url: null, base64, expiresAt: null } };
  }

  // ---- writes ---------------------------------------------------------------

  async postStock(platform: Platform, shopId: string, body: StockBody, idempotencyKey: string): Promise<Write> {
    return this.write(idempotencyKey, 'stock', { platform, shopId, body }, () => {
      const variant = this.findVariant(platform, shopId, body.productId, body.variantId);
      if (variant.stock === null) throw new CuanApiError('NOT_SUPPORTED_BY_PLATFORM', 409, false, 'NOT_SUPPORTED_BY_PLATFORM');
      if (variant.stock.length === 0) variant.stock.push({ warehouseId: null, quantity: body.quantity });
      else variant.stock[0]!.quantity = body.quantity;
      return { stock: body.quantity };
    });
  }

  async postPrice(platform: Platform, shopId: string, body: PriceBody, idempotencyKey: string): Promise<Write> {
    return this.write(idempotencyKey, 'price', { platform, shopId, body }, () => {
      const variant = this.findVariant(platform, shopId, body.productId, body.variantId);
      variant.price = { amount: body.price, currency: body.currency ?? variant.price?.currency ?? 'IDR' };
      return { price: body.price };
    });
  }

  async postShip(platform: Platform, shopId: string, orderId: string, body: ShipBody, idempotencyKey: string): Promise<Write> {
    return this.write(idempotencyKey, 'ship', { platform, shopId, orderId, body }, () => {
      const order = this.findOrder(platform, shopId, orderId);
      if (order.status !== 'ready_to_ship') throw new CuanApiError('INVALID_REQUEST', 400, false, 'INVALID_REQUEST');
      order.status = 'shipped';
      order.platformStatus = 'SHIPPED';
      order.updatedAt = this.now().toISOString();
      const pkg = order.packages[0];
      if (pkg) pkg.trackingNumber = `DEMO-TRK-${String(++this.counter).padStart(4, '0')}`;
      return { status: 'shipped' };
    });
  }

  async postLabel(platform: Platform, shopId: string, orderId: string, _body: LabelBody, idempotencyKey: string): Promise<Write> {
    return this.write(idempotencyKey, 'label', { platform, shopId, orderId }, () => {
      this.findOrder(platform, shopId, orderId);
      this.labels.add(`${key(platform, shopId)}|${orderId}`);
      return { label: 'ready' };
    });
  }

  async postMessage(platform: Platform, shopId: string, conversationId: string, body: MessageBody, idempotencyKey: string): Promise<Write> {
    return this.write(idempotencyKey, 'message', { platform, shopId, conversationId, body }, () => {
      this.requireCapability(platform, shopId, 'chat_reply');
      const chat = this.findChat(platform, shopId, conversationId);
      if (!chat.canReply) throw new CuanApiError('PROVIDER_ERROR', 500, false, 'PROVIDER_ERROR');
      const messageId = `DEMO-MSG-${++this.counter}`;
      chat.messages.push(demoMessage(messageId, 'seller', body.text, this.now().getTime()));
      chat.unread = 0;
      return { conversationId, messageId };
    });
  }

  async listWebhooks(): Promise<Webhook[]> {
    this.fault('listWebhooks');
    return this.webhooks.map((w) => ({ ...w, events: [...w.events] }));
  }

  async createWebhook(url: string, events: WebhookEventType[]) {
    this.fault('createWebhook');
    if (this.webhooks.length >= 5) throw new CuanApiError('WEBHOOK_LIMIT_REACHED', 409, false, 'WEBHOOK_LIMIT_REACHED');
    const webhook: Webhook = {
      id: `wh_${randomUUID()}`, url, events: [...events], status: 'active',
      createdAt: this.now().toISOString(), lastDeliveredAt: null,
    };
    this.webhooks.push(webhook);
    return { webhook, secret: `whsec_${randomBytes(24).toString('base64url')}` };
  }

  async deleteWebhook(id: string): Promise<void> {
    this.fault('deleteWebhook');
    const before = this.webhooks.length;
    this.webhooks = this.webhooks.filter((w) => w.id !== id);
    if (this.webhooks.length === before) throw new CuanApiError('WEBHOOK_NOT_FOUND', 404, false, 'WEBHOOK_NOT_FOUND');
  }

  // ---- demo-only controls (not part of CuanApi) -----------------------------

  /** Creates a new paid order from the first mapped products and reports it like a webhook would. */
  simulateNewOrder(platform: Platform, shopId: string): string {
    const shopProducts = this.products.get(key(platform, shopId)) ?? [];
    const variant = shopProducts.flatMap((p) => p.variants.map((v) => ({ product: p, variant: v })))[this.counter % 3];
    if (!variant) throw new Error('demo shop has no products');
    const orderId = `DEMO-${String(++this.counter).padStart(5, '0')}`;
    const now = this.now().toISOString();
    const item: OrderItem = {
      productId: itemProduct(platform, variant.product), variantId: variant.variant.variantId,
      sku: variant.variant.sku, name: variant.product.name, quantity: 1 + (this.counter % 2),
      price: variant.variant.price,
    };
    this.ordersOf(platform, shopId).push({
      orderId, status: 'ready_to_ship', platformStatus: 'READY_TO_SHIP', updatedAt: now,
      createdAt: now, paidAt: now, shipBy: new Date(this.now().getTime() + 48 * 3600_000).toISOString(),
      total: totalOf([item]), items: [item],
      packages: [{ packageId: `PKG-${orderId}`, status: null, trackingNumber: null, carrier: null }],
      platformData: {},
    });
    this.options.onOrderChange?.(platform, shopId, orderId);
    return orderId;
  }

  /** Cancels the most recent order in a shop and reports it. */
  simulateCancel(platform: Platform, shopId: string): string | null {
    const orders = this.ordersOf(platform, shopId).filter((o) => o.status !== 'cancelled' && o.status !== 'completed');
    const order = orders.at(-1);
    if (!order) return null;
    order.status = 'cancelled';
    order.platformStatus = 'CANCELLED';
    order.updatedAt = this.now().toISOString();
    this.options.onOrderChange?.(platform, shopId, order.orderId);
    return order.orderId;
  }

  /** Lets tests change an order without reporting it, to simulate a missed webhook. */
  silentlyCancel(platform: Platform, shopId: string, orderId: string): void {
    const order = this.findOrder(platform, shopId, orderId);
    order.status = 'cancelled';
    order.platformStatus = 'CANCELLED';
    order.updatedAt = this.now().toISOString();
  }

  /** Current stock of a variant as the shop sees it. */
  stockOf(platform: Platform, shopId: string, productId: string, variantId: string): number | null {
    const variant = this.findVariant(platform, shopId, productId, variantId);
    return variant.stock === null ? null : variant.stock.reduce((sum, s) => sum + s.quantity, 0);
  }

  priceOf(platform: Platform, shopId: string, productId: string, variantId: string): string | null {
    return this.findVariant(platform, shopId, productId, variantId).price?.amount ?? null;
  }

  // ---- internals ------------------------------------------------------------

  private async write(
    idempotencyKey: string,
    operation: string,
    fingerprintInput: unknown,
    apply: () => Record<string, unknown>,
  ): Promise<Write> {
    this.fault(operation);
    const fingerprint = JSON.stringify(fingerprintInput);
    const seen = this.idempotent.get(idempotencyKey);
    if (seen) {
      if (seen.fingerprint !== fingerprint) throw new CuanApiError('IDEMPOTENCY_KEY_REUSED', 409, false, 'IDEMPOTENCY_KEY_REUSED');
      return structuredClone(seen.response); // replay: same answer, no second effect
    }
    const result = apply();
    this.writeCount++;
    const response: Write = { status: 'applied', changeId: `chg_${randomUUID()}`, result };
    this.idempotent.set(idempotencyKey, { fingerprint, response });
    return structuredClone(response);
  }

  private fault(operation: string): void {
    this.options.fault?.(operation);
  }

  private requireShop(platform: Platform, shopId: string): void {
    if (!this.shops.some((s) => s.platform === platform && s.shopId === shopId)) {
      throw new CuanApiError('SHOP_NOT_FOUND', 404, false, 'SHOP_NOT_FOUND');
    }
  }

  private requireCapability(platform: Platform, shopId: string, capability: Capability): void {
    this.requireShop(platform, shopId);
    if (!this.shops.some((s) => s.platform === platform && s.shopId === shopId && s.capabilities.includes(capability))) {
      throw new CuanApiError('NOT_SUPPORTED_BY_PLATFORM', 409, false, 'NOT_SUPPORTED_BY_PLATFORM');
    }
  }

  /** The money of a shipped or completed order; null for any other, as the platform has nothing to say about it yet. */
  private financeOf(platform: Platform, shopId: string, order: Order): OrderFinance | null {
    if (order.status !== 'shipped' && order.status !== 'completed') return null;
    const sales = Number(totalOf(order.items).amount);
    const random = randomFrom(order.orderId);
    const part = (percent: number) => Math.round(sales * percent / 100);
    const fees: Array<[FeeType, number]> = platform === 'shopee'
      ? [['commission', part(6.5)], ['service', part(4)], ['transaction', part(2)]]
      : [['commission', part(5.5)], ['transaction', part(2)]];
    if (random() < 0.3) fees.push(['shipping', 1000 * (1 + Math.floor(random() * 5))]);
    if (random() < (platform === 'shopee' ? 0.15 : 0.45)) fees.push(['affiliate', part(8)]);
    const back = (this.returns.get(key(platform, shopId)) ?? []).find((r) => r.orderId === order.orderId && r.status !== 'open');
    const refund = back?.refund ?? null;
    const voucher = random() < 0.2 ? part(5) : 0;
    const net = sales - voucher - fees.reduce((sum, [, amount]) => sum + amount, 0) - Number(refund?.amount ?? 0);
    const settled = Date.parse(order.updatedAt ?? '') + SETTLE_MS;
    const isSettled = order.status === 'completed' && settled <= this.now().getTime();
    return {
      orderId: order.orderId, state: isSettled ? 'settled' : 'unsettled', settledAt: isSettled ? new Date(settled).toISOString() : null,
      net: { amount: String(net), currency: 'IDR' }, refund, fees: fees.map(([type, amount]) => ({ type, amount: { amount: String(amount), currency: 'IDR' } })),
    };
  }

  private affiliateOf(platform: Platform, shopId: string, order: Order): AffiliateOrder[] {
    const finance = this.financeOf(platform, shopId, order);
    if (!finance?.fees.some((f) => f.type === 'affiliate')) return [];
    const random = randomFrom(`${order.orderId}|creator`);
    const creator = pick(DEMO_CREATORS, ([, weight]) => weight, random).value[0];
    return order.items.map((item) => {
      const sales = Number(item.price?.amount ?? 0) * item.quantity;
      return {
        orderId: order.orderId, productId: item.productId ?? '0', variantId: item.variantId, name: platform === 'shopee' ? item.name : null, quantity: item.quantity, creator,
        status: order.status === 'completed' ? 'completed' as const : 'pending' as const, platformStatus: order.platformStatus,
        sales: { amount: String(sales), currency: 'IDR' }, commission: { amount: String(Math.round(sales * 0.08)), currency: 'IDR' },
        commissionState: finance.state === 'settled' ? 'final' as const : 'estimated' as const, createdAt: order.createdAt ?? this.now().toISOString(),
      };
    });
  }

  private findChat(platform: Platform, shopId: string, conversationId: string) {
    const chat = (this.chats.get(key(platform, shopId)) ?? []).find((c) => c.id === conversationId);
    if (!chat) throw new CuanApiError('PROVIDER_ERROR', 500, true, 'PROVIDER_ERROR');
    return chat;
  }

  private ordersOf(platform: Platform, shopId: string): Order[] {
    const k = key(platform, shopId);
    let list = this.orders.get(k);
    if (!list) {
      list = [];
      this.orders.set(k, list);
    }
    return list;
  }

  private findOrder(platform: Platform, shopId: string, orderId: string): Order {
    const order = this.ordersOf(platform, shopId).find((o) => o.orderId === orderId);
    if (!order) throw new CuanApiError('ORDER_NOT_FOUND', 404, false, 'ORDER_NOT_FOUND');
    return order;
  }

  private findVariant(platform: Platform, shopId: string, productId: string, variantId: string): Variant {
    const product = (this.products.get(key(platform, shopId)) ?? []).find((p) => p.productId === productId);
    if (!product) throw new CuanApiError('PRODUCT_NOT_FOUND', 404, false, 'PRODUCT_NOT_FOUND');
    const variant = product.variants.find((v) => v.variantId === variantId);
    if (!variant) throw new CuanApiError('PRODUCT_NOT_FOUND', 404, false, 'PRODUCT_NOT_FOUND');
    return variant;
  }

  private seed(): void {
    const t = this.now();
    const hoursAgo = (h: number) => new Date(t.getTime() - h * 3600_000).toISOString();
    const set = (platform: Platform, shopId: string, products: Product[]) => {
      this.products.set(key(platform, shopId), products);
    };
    set('shopee', 'demo-shopee-1', [
      {
        productId: 'P-1001', name: 'Kaos Katun Basic', status: 'NORMAL', platformData: {},
        variants: [
          { variantId: 'V-1', sku: 'KAOS-HITAM-M', name: 'Hitam, M', price: { amount: '89000', currency: 'IDR' }, stock: [{ warehouseId: null, quantity: 30 }] },
          { variantId: 'V-2', sku: 'KAOS-PUTIH-L', name: 'Putih, L', price: { amount: '89000', currency: 'IDR' }, stock: [{ warehouseId: null, quantity: 14 }] },
        ],
      },
      {
        productId: 'P-1002', name: 'Tote Bag Kanvas', status: 'NORMAL', platformData: {},
        variants: [{ variantId: '0', sku: 'TOTE-BAG-01', name: null, price: { amount: '65000', currency: 'IDR' }, stock: [{ warehouseId: null, quantity: 45 }] }],
      },
      {
        productId: 'P-1003', name: 'Topi Contoh (tanpa SKU)', status: 'NORMAL', platformData: {},
        variants: [{ variantId: 'V-9', sku: null, name: 'Krem', price: { amount: '40000', currency: 'IDR' }, stock: [{ warehouseId: null, quantity: 8 }] }],
      },
    ]);
    set('tiktok_shop', 'demo-tiktok-1', [
      {
        productId: 'P-2001', name: 'Kaos Katun Basic', status: 'ACTIVATE', platformData: {},
        variants: [{ variantId: 'V-11', sku: 'kaos-hitam-m', name: 'Hitam, M', price: { amount: '99000', currency: 'IDR' }, stock: [{ warehouseId: null, quantity: 20 }] }],
      },
    ]);
    set('scalev', 'demo-scalev-1', [
      {
        productId: 'P-3001', name: 'Tote Bag Kanvas', status: 'ACTIVE', platformData: {},
        variants: [{ variantId: 'V-31', sku: 'TOTE-BAG-01', name: null, price: { amount: '95000', currency: 'IDR' }, stock: null }],
      },
    ]);

    const shopeeOrder = (id: string, status: OrderStatus, hours: number, lines: OrderItem[]): Order => ({
      orderId: id, status, platformStatus: status.toUpperCase(), updatedAt: hoursAgo(hours), createdAt: hoursAgo(hours + 1),
      paidAt: hoursAgo(hours), shipBy: null, total: null, items: lines,
      packages: [{ packageId: `PKG-${id}`, status: null, trackingNumber: null, carrier: null }], platformData: {},
    });
    const kaos: OrderItem = { productId: 'P-1001', variantId: 'V-1', sku: 'KAOS-HITAM-M', name: 'Kaos Katun Basic', quantity: 2, price: { amount: '89000', currency: 'IDR' } };
    const tote: OrderItem = { productId: 'P-1002', variantId: '0', sku: 'TOTE-BAG-01', name: 'Tote Bag Kanvas', quantity: 1, price: { amount: '65000', currency: 'IDR' } };
    // Orders that exist before the first connection: they must not lower stock.
    this.ordersOf('shopee', 'demo-shopee-1').push(
      shopeeOrder('DEMO-00001', 'ready_to_ship', 30, [kaos]),
      shopeeOrder('DEMO-00002', 'completed', 60, [tote]),
      shopeeOrder('DEMO-00003', 'cancelled', 90, [kaos]),
    );
    this.counter = 3;

    const minutesAgo = (m: number) => t.getTime() - m * 60_000;
    const card = (id: string, type: 'image' | 'order' | 'product', ago: number, more: Partial<ChatMessage> = {}): ChatMessage =>
      ({ ...demoMessage(id, 'buyer', null, minutesAgo(ago)), type, platformType: type === 'image' ? 'IMAGE' : `${type.toUpperCase()}_CARD`, ...more });
    const say = (id: string, from: ChatMessage['from'], text: string, ago: number) => demoMessage(id, from, text, minutesAgo(ago));
    this.chats.set(key('tiktok_shop', 'demo-tiktok-1'), [
      { id: '7100000000000004821', unread: 2, canReply: true, messages: [
        card('m1', 'product', 16, { productId: 'P-2001' }), say('m2', 'buyer', 'Kak, kaos hitam ukuran M masih ada?', 15), say('m3', 'buyer', 'Kalau beli 3 bisa dikirim hari ini?', 14)] },
      { id: '7100000000000003307', unread: 1, canReply: true, messages: [
        card('m1', 'order', 95, { orderId: 'DEMO-TT-4100' }), say('m2', 'buyer', 'Pesanan ini kapan dikirim ya?', 94), say('m3', 'seller', 'Halo kak, sedang kami siapkan. Paling lambat besok pagi sudah diserahkan ke kurir.', 80), say('m4', 'buyer', 'Oke kak, ditunggu resinya', 41)] },
      { id: '7100000000000002264', unread: 0, canReply: true, messages: [
        ...Array.from({ length: 11 }, (_, i) => say(`h${i}`, i % 2 ? 'seller' : 'buyer', i % 2 ? 'Baik kak, kami cek dulu ya.' : `Pertanyaan contoh nomor ${i / 2 + 1}`, 1700 - i * 9)),
        say('m1', 'buyer', 'Botolnya tahan panas berapa jam?', 320), say('m2', 'seller', 'Tahan panas sekitar 6 jam kak, dingin sampai 12 jam.', 300), card('m3', 'image', 290), say('m4', 'seller', 'Betul kak, tutupnya yang model sedotan seperti di foto.', 280)] },
      { id: '7100000000000001198', unread: 0, canReply: false, messages: [
        say('m1', 'buyer', 'Barang sudah sampai, terima kasih', 5900), say('m2', 'system', 'Percakapan ini sudah ditutup.', 4300)] },
    ]);
  }

  private seedShowcase(): void {
    const t = this.now().getTime();
    const at = (hours: number) => new Date(t + hours * 3600_000).toISOString();
    const add = (platform: Platform, shopId: string, productId: string, name: string, price: string, variants: Array<[id: string, sku: string | null, name: string | null, stock: number | null]>) => {
      this.products.get(key(platform, shopId))!.push({
        productId, name, status: 'NORMAL', platformData: {},
        variants: variants.map(([variantId, sku, variant, stock]) => ({
          variantId, sku, name: variant, price: { amount: price, currency: 'IDR' }, stock: stock === null ? null : [{ warehouseId: null, quantity: stock }],
        })),
      });
    };
    add('shopee', 'demo-shopee-1', 'P-1004', 'Kemeja Linen Lengan Pendek', '149000', [['V-41', 'LINEN-SAGE-M', 'Sage, M', 9], ['V-42', 'LINEN-SAGE-L', 'Sage, L', 4], ['V-43', 'LINEN-NAVY-L', 'Navy, L', 0]]);
    add('shopee', 'demo-shopee-1', 'P-1005', 'Botol Minum Stainless 600 ml dengan Tutup Sedotan', '119000', [['V-51', 'BOTOL-600-HTM', 'Hitam', 32], ['V-52', 'BOTOL-600-PTH', 'Putih', 27]]);
    add('tiktok_shop', 'demo-tiktok-1', 'P-2002', 'Kemeja Linen Lengan Pendek', '155000', [['V-21', 'LINEN-SAGE-M', 'Sage, M', 9], ['V-22', 'LINEN-SAGE-L', 'Sage, L', 4]]);
    add('tiktok_shop', 'demo-tiktok-1', 'P-2003', 'Botol Minum Stainless 600 ml', '125000', [['V-23', 'BOTOL-600-HTM', 'Hitam', 30]]);
    add('scalev', 'demo-scalev-1', 'P-3002', 'Paket Hemat 3 Kaos', '239000', [['V-32', 'PAKET-KAOS-3', null, null]]);

    const statuses: OrderStatus[] = ['ready_to_ship', 'ready_to_ship', 'ready_to_ship', 'processing', 'shipped', 'shipped', 'completed', 'completed', 'cancelled', 'unpaid', 'ready_to_ship', 'completed'];
    const deadlines = [-5, 6, 20, 30, 44];
    const seedOrders = (platform: Platform, shopId: string, prefix: string, count: number, hoursApart: number, carriers: string[]) => {
      const choices = this.products.get(key(platform, shopId))!.flatMap((p) => p.variants.map((v) => ({ p, v })));
      for (let i = 0; i < count; i++) {
        const status = statuses[i % statuses.length]!;
        const items: OrderItem[] = Array.from({ length: i % 4 === 1 ? 2 : 1 }, (_, n) => {
          const { p, v } = choices[(i * 3 + n * 2) % choices.length]!;
          return { productId: itemProduct(platform, p), variantId: v.variantId, sku: v.sku, name: v.name ? `${p.name} - ${v.name}` : p.name, quantity: 1 + ((i + n) % 3), price: v.price };
        });
        const age = 3 + i * hoursApart;
        const moving = status === 'shipped' || status === 'completed' || status === 'processing';
        const orderId = `${prefix}${String(4100 + i * 37)}`;
        this.ordersOf(platform, shopId).push({
          orderId, status, platformStatus: status.toUpperCase(), createdAt: at(-age - 2), paidAt: status === 'unpaid' ? null : at(-age - 1), updatedAt: at(-age),
          shipBy: status === 'ready_to_ship' ? at(deadlines[i % deadlines.length]!) : null, total: totalOf(items), items,
          packages: [{ packageId: `PKG-${orderId}`, status: null, carrier: carriers[i % carriers.length] ?? null, trackingNumber: moving ? `DEMO-RESI-${prefix}${i}` : null }],
          platformData: paymentOf(platform, i % 4 === 2, PAYMENTS[i % PAYMENTS.length]!),
        });
        if (status === 'shipped' || status === 'cancelled') this.statusMoments.push({ platform, shopId, orderId, status, at: at(-age) });
      }
    };
    seedOrders('shopee', 'demo-shopee-1', 'DEMO-SP-', 64, 5, ['Kurir Contoh A', 'Kurir Contoh B']);
    seedOrders('tiktok_shop', 'demo-tiktok-1', 'DEMO-TT-', 23, 9, ['Kurir Contoh A']);
    seedOrders('scalev', 'demo-scalev-1', 'DEMO-SC-', 9, 14, ['Kurir Contoh C']);
    // The time before those orders, up to the oldest of them.
    this.seedHistory('shopee', 'demo-shopee-1', 'DEMO-SP-', 5.5, 13.5, ['Kurir Contoh A', 'Kurir Contoh B']);
    this.seedHistory('tiktok_shop', 'demo-tiktok-1', 'DEMO-TT-', 2.8, 8.7, ['Kurir Contoh A']);
    this.seedHistory('scalev', 'demo-scalev-1', 'DEMO-SC-', 1.6, 5.2, ['Kurir Contoh C']);
  }

  /**
   * Older orders, made from their WIB date: a later start of the demo makes the same orders for the same days, so a demo
   * database on disk stays right.
   */
  private seedHistory(platform: Platform, shopId: string, prefix: string, perDay: number, untilDaysAgo: number, carriers: string[]): void {
    const now = this.now().getTime();
    const today = Math.floor((now + WIB_MS) / DAY_MS);
    const choices = this.products.get(key(platform, shopId))!.flatMap((p) => p.variants.map((v) => ({ p, v, weight: POPULAR[v.sku?.toUpperCase() ?? ''] ?? 0.5 })));
    const iso = (ms: number) => new Date(ms).toISOString();
    const orders: Order[] = [];
    const returns: OrderReturn[] = [];
    for (let day = today - HISTORY_DAYS; day <= today; day++) {
      const date = new Date(day * DAY_MS).toISOString().slice(0, 10);
      const dayRandom = randomFrom(prefix + date);
      const trend = 1.15 - 0.4 * (today - day) / HISTORY_DAYS;
      // 1 January 1970 was a Thursday.
      const count = Math.round(perDay * WEEKDAY[(day + 3) % 7]! * trend * (0.7 + dayRandom() * 0.6));
      for (let i = 0; i < count; i++) {
        const orderId = `${prefix}${date.slice(2).replaceAll('-', '')}-${String(i + 1).padStart(2, '0')}`;
        const random = randomFrom(orderId);
        const created = day * DAY_MS - WIB_MS + (pick(HOUR, (w) => w, random).index + random()) * HOUR_MS;
        if (created > now - untilDaysAgo * DAY_MS) continue;
        const items = Array.from({ length: random() < 0.18 ? 2 : 1 }, (): OrderItem => {
          const { p, v } = pick(choices, (c) => c.weight, random).value;
          const quantity = random() < 0.75 ? 1 : random() < 0.75 ? 2 : 3;
          return { productId: itemProduct(platform, p), variantId: v.variantId, sku: v.sku, name: v.name ? `${p.name} - ${v.name}` : p.name, quantity, price: v.price };
        });
        const cod = platform !== 'tiktok_shop' && random() < 0.3;
        const payment = PAYMENTS[Math.floor(random() * PAYMENTS.length)]!;
        const cancelled = random() < 0.07;
        const late = random() < 0.06;
        const paid = cod ? null : created + (2 + random() * 50) * 60_000;
        const shipped = created + (late ? 50 + random() * 24 : 3 + random() * 30) * HOUR_MS;
        const completed = shipped + (2 + random() * 3) * DAY_MS;
        const [status, changed]: [OrderStatus, number] = cancelled ? ['cancelled', created + (1 + random() * 8) * HOUR_MS]
          : completed <= now ? ['completed', completed] : ['shipped', shipped];
        orders.push({
          orderId, status, platformStatus: status.toUpperCase(), createdAt: iso(created), paidAt: paid === null ? null : iso(paid), updatedAt: iso(changed),
          shipBy: platform === 'scalev' ? null : iso(created + 48 * HOUR_MS), total: totalOf(items), items,
          packages: [{ packageId: `PKG-${orderId}`, status: null, carrier: carriers[i % carriers.length]!, trackingNumber: cancelled ? null : `DEMO-RESI-${orderId}` }],
          platformData: paymentOf(platform, cod, payment),
        });
        const moment = (s: OrderStatus, ms: number) => this.statusMoments.push({ platform, shopId, orderId, status: s, at: iso(ms) });
        if (cancelled) moment('cancelled', changed);
        else {
          moment('shipped', shipped);
          if (status === 'completed') moment('completed', completed);
        }
        if (status === 'completed' && platform !== 'scalev' && random() < 0.05) {
          const opened = completed + random() * DAY_MS;
          const answered = opened + (1 + random()) * DAY_MS;
          if (opened > now) continue;
          const open = answered > now;
          const first = items[0]!;
          returns.push({
            returnId: `DEMO-RT-${orderId.slice(5)}`, orderId, status: open ? 'open' : 'accepted',
            platformStatus: open ? 'REQUESTED' : 'REFUND_PAID', reason: RETURN_REASONS[Math.floor(random() * RETURN_REASONS.length)]!,
            refund: totalOf([first]), createdAt: iso(opened), updatedAt: iso(open ? opened : answered),
          });
        }
      }
    }
    // First in the list: the newest order must stay the last one, which "cancel" in the demo takes.
    this.ordersOf(platform, shopId).unshift(...orders);
    this.returns.set(key(platform, shopId), returns.sort((a, b) => Date.parse(a.updatedAt!) - Date.parse(b.updatedAt!)));
  }
}

/** Fictional creators and how often they bring an order. */
const DEMO_CREATORS: Array<[name: string, weight: number]> = [['kreator.contoh.satu', 5], ['ulasan.contoh', 3], ['gaya.contoh', 2], ['dapur.contoh', 1], ['belanja.contoh', 1]];

function demoMessage(messageId: string, from: ChatMessage['from'], text: string | null, at: number): ChatMessage {
  return { messageId, from, type: 'text', platformType: 'TEXT', text, orderId: null, productId: null, sentAt: new Date(at).toISOString() };
}

/** Scalev names only the variant in an order item, as in the real API. */
function itemProduct(platform: Platform, product: Product): string | null {
  return platform === 'scalev' ? null : product.productId;
}

/** What each platform tells about the payment. TikTok Shop tells nothing. */
function paymentOf(platform: Platform, cod: boolean, method: string): Record<string, unknown> {
  if (platform === 'shopee') return { cod, paymentMethod: cod ? 'Bayar di tempat' : method };
  return platform === 'scalev' ? { paymentMethod: cod ? 'cod' : 'bank_transfer' } : {};
}

/** Numbers from 0 to 1 that are always the same for one text (FNV-1a, then mulberry32). */
function randomFrom(text: string): () => number {
  let seed = 2166136261;
  for (let i = 0; i < text.length; i++) seed = Math.imul(seed ^ text.charCodeAt(i), 16777619);
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(list: T[], weightOf: (value: T) => number, random: () => number): { value: T; index: number } {
  let left = random() * list.reduce((sum, value) => sum + weightOf(value), 0);
  const index = list.findIndex((value) => (left -= weightOf(value)) < 0);
  const at = index === -1 ? list.length - 1 : index;
  return { value: list[at]!, index: at };
}

function wibDate(ms: number): string {
  return new Date(ms + WIB_MS).toISOString().slice(0, 10);
}

/** The first Monday 10:00 WIB after a moment. */
function nextPayout(ms: number): number {
  const week = 7 * DAY_MS;
  const firstMonday = 4 * DAY_MS + 3 * HOUR_MS; // 5 January 1970, 10:00 WIB
  return firstMonday + (Math.floor((ms - firstMonday) / week) + 1) * week;
}

function pageOf<T>(rows: T[], query: Pick<RangeQuery, 'cursor' | 'limit'>): { page: T[]; nextCursor: string | null } {
  const start = query.cursor === null ? 0 : Number(query.cursor);
  const end = start + Math.min(Math.max(query.limit, 1), 50);
  return { page: rows.slice(start, end), nextCursor: end < rows.length ? String(end) : null };
}

function totalOf(items: OrderItem[]) {
  return { amount: String(items.reduce((sum, i) => sum + Number(i.price?.amount ?? 0) * i.quantity, 0)), currency: 'IDR' };
}

function key(platform: string, shopId: string): string {
  return `${platform}|${shopId}`;
}

function summaryOf(order: Order) {
  return { orderId: order.orderId, status: order.status, platformStatus: order.platformStatus, updatedAt: order.updatedAt };
}

export { DEMO_SHOPS };
