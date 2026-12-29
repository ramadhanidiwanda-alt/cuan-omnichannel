import type {
  CuanApi, LabelBody, MessageBody, OrderQuery, PriceBody, RangeQuery, ShipBody, StockBody,
} from './api.ts';
import { CuanApiError, CuanTransportError } from './api.ts';
import type {
  AffiliateOrder, ChatMessage, Conversation, Label, LabelResult, Order, OrderFinance, OrderReturn, OrderSummary, Payout, Platform, Product, Shop, ShippingOption, Webhook, WebhookEventType, Write,
} from './types.ts';

interface RequestOptions {
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  idempotencyKey?: string;
}

/** One request can stand for several calls to the platform, so the API asks its clients to wait this long. */
const TIMEOUT_MS = 60_000;

/** Calls the public API over HTTPS with a bearer key. The key never leaves this module. */
export class CuanHttpClient implements CuanApi {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(baseUrl: string, apiKey: string, fetchImpl: typeof fetch = fetch) {
    this.baseUrl = baseUrl;
    this.apiKey = apiKey;
    this.fetchImpl = fetchImpl;
  }

  async listShops(): Promise<Shop[]> {
    const body = await this.request<{ shops: Shop[] }>('GET', '/shops');
    return body.shops;
  }

  listOrders(query: OrderQuery) {
    const { platform, shopId } = query;
    return this.request<{ orders: OrderSummary[]; nextCursor: string | null }>(
      'GET', shopPath(platform, shopId, '/orders'),
      {
        query: {
          updatedFrom: query.updatedFrom,
          updatedTo: query.updatedTo,
          status: query.status,
          cursor: query.cursor ?? undefined,
          limit: query.limit,
        },
      },
    );
  }

  getOrder(platform: Platform, shopId: string, orderId: string): Promise<Order> {
    return this.request<{ order: Order }>('GET', shopPath(platform, shopId, `/orders/${seg(orderId)}`))
      .then((b) => b.order);
  }

  getOrderFinance(platform: Platform, shopId: string, orderId: string): Promise<OrderFinance> {
    return this.request<{ finance: OrderFinance }>('GET', shopPath(platform, shopId, `/orders/${seg(orderId)}/finance`))
      .then((b) => b.finance);
  }

  listPayouts(query: RangeQuery) {
    return this.request<{ payouts: Payout[]; nextCursor: string | null }>(
      'GET', shopPath(query.platform, query.shopId, '/payouts'),
      { query: { from: query.from, to: query.to, cursor: query.cursor ?? undefined, limit: query.limit } });
  }

  listReturns(query: RangeQuery) {
    return this.request<{ returns: OrderReturn[]; nextCursor: string | null }>(
      'GET', shopPath(query.platform, query.shopId, '/returns'),
      { query: { updatedFrom: query.from, updatedTo: query.to, cursor: query.cursor ?? undefined, limit: query.limit } });
  }

  listAffiliateOrders(query: RangeQuery) {
    return this.request<{ affiliateOrders: AffiliateOrder[]; nextCursor: string | null }>(
      'GET', shopPath(query.platform, query.shopId, '/affiliate-orders'),
      { query: { from: query.from, to: query.to, cursor: query.cursor ?? undefined, limit: query.limit } });
  }

  listConversations(platform: Platform, shopId: string, cursor: string | null) {
    return this.request<{ conversations: Conversation[]; nextCursor: string | null }>(
      'GET', shopPath(platform, shopId, '/conversations'), { query: { cursor: cursor ?? undefined, limit: 20 } });
  }

  listMessages(platform: Platform, shopId: string, conversationId: string, cursor: string | null) {
    return this.request<{ messages: ChatMessage[]; nextCursor: string | null }>(
      'GET', shopPath(platform, shopId, `/conversations/${seg(conversationId)}/messages`), { query: { cursor: cursor ?? undefined, limit: 20 } });
  }

  listProducts(platform: Platform, shopId: string, cursor: string | null) {
    return this.request<{ products: Product[]; nextCursor: string | null }>(
      'GET', shopPath(platform, shopId, '/products'), { query: { cursor: cursor ?? undefined, limit: 50 } },
    );
  }

  listShippingOptions(platform: Platform, shopId: string, orderId: string, packageId: string | null): Promise<ShippingOption[]> {
    return this.request<{ options: ShippingOption[] }>(
      'GET', shopPath(platform, shopId, `/orders/${seg(orderId)}/shipping-options`),
      { query: { packageId: packageId ?? undefined } },
    ).then((b) => b.options);
  }

  async getLabel(platform: Platform, shopId: string, orderId: string, packageId: string | null): Promise<LabelResult> {
    const body = await this.request<{ status: 'ready'; label: Label } | { status: 'processing' }>(
      'GET', shopPath(platform, shopId, `/orders/${seg(orderId)}/label`),
      { query: { packageId: packageId ?? undefined, format: 'thermal' } },
    );
    return body.status === 'ready' ? { status: 'ready', label: body.label } : { status: 'processing' };
  }

  postStock(platform: Platform, shopId: string, body: StockBody, idempotencyKey: string) {
    return this.write(shopPath(platform, shopId, '/stock'), body, idempotencyKey);
  }

  postPrice(platform: Platform, shopId: string, body: PriceBody, idempotencyKey: string) {
    return this.write(shopPath(platform, shopId, '/prices'), body, idempotencyKey);
  }

  postShip(platform: Platform, shopId: string, orderId: string, body: ShipBody, idempotencyKey: string) {
    return this.write(shopPath(platform, shopId, `/orders/${seg(orderId)}/ship`), body, idempotencyKey);
  }

  postLabel(platform: Platform, shopId: string, orderId: string, body: LabelBody, idempotencyKey: string) {
    return this.write(shopPath(platform, shopId, `/orders/${seg(orderId)}/label`), body, idempotencyKey);
  }

  postMessage(platform: Platform, shopId: string, conversationId: string, body: MessageBody, idempotencyKey: string) {
    return this.write(shopPath(platform, shopId, `/conversations/${seg(conversationId)}/messages`), body, idempotencyKey);
  }

  listWebhooks(): Promise<Webhook[]> {
    return this.request<{ webhooks: Webhook[] }>('GET', '/webhooks').then((b) => b.webhooks);
  }

  createWebhook(url: string, events: WebhookEventType[]) {
    return this.request<{ webhook: Webhook; secret: string }>('POST', '/webhooks', { body: { url, events } });
  }

  async deleteWebhook(id: string): Promise<void> {
    await this.request('POST', `/webhooks/${seg(id)}/delete`, { body: {} });
  }

  private async write(path: string, body: unknown, idempotencyKey: string): Promise<Write> {
    const answer = await this.request<Write>('POST', path, { body, idempotencyKey });
    if (answer?.status !== 'applied' || typeof answer.changeId !== 'string') {
      // A success answer we cannot read still means the change may have happened.
      throw new CuanTransportError('Unexpected write answer.');
    }
    return answer;
  }

  private async request<T>(method: 'GET' | 'POST', path: string, options: RequestOptions = {}): Promise<T> {
    const url = new URL(this.baseUrl + path);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      Accept: 'application/json',
    };
    if (options.idempotencyKey !== undefined) headers['Idempotency-Key'] = options.idempotencyKey;
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new CuanTransportError(error instanceof Error ? error.name : 'network error');
    }

    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      if (response.ok) throw new CuanTransportError('Unreadable answer.');
      parsed = null;
    }

    if (!response.ok) {
      throw toApiError(response.status, parsed);
    }
    return parsed as T;
  }
}

function toApiError(status: number, parsed: unknown): CuanApiError {
  const error = (parsed as { error?: { code?: unknown; message?: unknown; retrySafe?: unknown } } | null)?.error;
  const code = typeof error?.code === 'string' ? error.code : `HTTP_${status}`;
  const retrySafe = error?.retrySafe === true;
  // The provider's message is never shown to the seller; only the code is kept.
  return new CuanApiError(code, status, retrySafe, code);
}

function seg(value: string): string {
  return encodeURIComponent(value);
}

function shopPath(platform: Platform, shopId: string, rest: string): string {
  return `/shops/${seg(platform)}/${seg(shopId)}${rest}`;
}

