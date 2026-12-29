import type { Conversation, Platform } from '../cuan/types.ts';
import { all, getSetting, one, setSetting } from '../db.ts';
import type { Ctx } from './context.ts';
import { shopStock } from './stock.ts';
import { listShops, shopCaps } from './sync.ts';

// Conversations are read live and never stored. What stays here is a count in memory and the seller's own ready replies.

/** How long a count holds. One open dashboard asks every two minutes, and each question may cost one call per shop. */
const COUNT_MS = 110_000;
/** A slow shop does not hold up the counts of the others: it is not known for now, and its answer is used at the next question. */
const PATIENCE_MS = 8_000;

export interface Waiting { /** null: the shop's chat could not be read. */ count: number | null; /** At least count: only the first page of conversations is read. */ more: boolean }
type Page = { conversations: Conversation[]; nextCursor: string | null };

const counts = new WeakMap<Ctx, Map<string, { at: number; waiting: Promise<Waiting> }>>();
const shopCounts = (ctx: Ctx) => {
  const known = counts.get(ctx) ?? new Map<string, { at: number; waiting: Promise<Waiting> }>();
  counts.set(ctx, known);
  return known;
};

/** The buyer wrote last and the platform still takes a reply. */
const waitingIn = (page: Page): Waiting => {
  const count = page.conversations.filter((c) => c.canReply && c.lastMessage?.from === 'buyer').length;
  // A page can come without conversations although more follow; that says nothing about how many wait.
  return page.conversations.length === 0 && page.nextCursor !== null ? { count: null, more: false } : { count, more: page.nextCursor !== null };
};

/** The first page was just read for the chat page: its count is used instead of asking the shop again. at: when that read began. */
export function noteWaiting(ctx: Ctx, platform: Platform, shopId: string, page: Page, at: number): void {
  shopCounts(ctx).set(`${platform}:${shopId}`, { at, waiting: Promise.resolve(waitingIn(page)) });
}

/** A reply that reached the shop after the count was read, by whatever way it was sent, makes that count old. */
function answeredSince(ctx: Ctx, platform: Platform, shopId: string, at: number): boolean {
  return one<{ n: number }>(ctx.db, `SELECT COUNT(*) AS n FROM outbox WHERE kind = 'message' AND status = 'sent' AND platform = ? AND shop_id = ? AND updated_at >= ?`,
    platform, shopId, new Date(at).toISOString())?.n !== 0;
}

async function orUnknown(waiting: Promise<Waiting>): Promise<Waiting> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<Waiting>((resolve) => { timer = setTimeout(() => resolve({ count: null, more: false }), PATIENCE_MS); });
  return Promise.race([waiting, late]).finally(() => clearTimeout(timer));
}

/** Conversations that wait for an answer, per shop. Counts of different shops are never added up here. */
export async function waitingChats(ctx: Ctx): Promise<Array<{ platform: Platform; shopId: string } & Waiting>> {
  const known = shopCounts(ctx);
  const now = ctx.clock().getTime();
  return Promise.all(listShops(ctx.db).filter((s) => shopCaps(ctx.db, s.platform, s.shop_id).has('chat')).map(async (s) => {
    const key = `${s.platform}:${s.shop_id}`;
    let entry = known.get(key);
    if (!entry || now - entry.at >= COUNT_MS || answeredSince(ctx, s.platform, s.shop_id, entry.at)) {
      // A failure is kept as long as a count, so a shop without permission is not asked at every poll.
      entry = { at: now, waiting: ctx.api.listConversations(s.platform, s.shop_id, null).then(waitingIn, () => ({ count: null, more: false })) };
      known.set(key, entry);
    }
    return { platform: s.platform, shopId: s.shop_id, ...await orUnknown(entry.waiting) };
  }));
}

/** What the seller needs to answer a question about an order. null: the order is not stored here. */
export function orderCard(ctx: Ctx, platform: Platform, shopId: string, orderId: string | null) {
  const order = orderId === null ? undefined : one<{ status: string; ship_by: string | null; carrier: string | null; tracking_number: string | null }>(ctx.db,
    'SELECT status, ship_by, carrier, tracking_number FROM orders WHERE platform = ? AND shop_id = ? AND order_id = ?', platform, shopId, orderId);
  return order ? { status: order.status, shipBy: order.ship_by, carrier: order.carrier, trackingNumber: order.tracking_number } : null;
}

/** The product with what can be sold of each variant. null: the product is not stored here. */
export function productCard(ctx: Ctx, platform: Platform, shopId: string, productId: string | null) {
  if (productId === null) return null;
  const variants = all<{ product_id: string; variant_id: string; product_name: string; variant_name: string | null; stock_quantity: number | null; refreshed_at: string; quantity: number | null; buffer: number | null }>(ctx.db,
    `SELECT v.*, s.quantity, s.buffer FROM variants v
     LEFT JOIN mappings m ON m.platform = v.platform AND m.shop_id = v.shop_id AND m.product_id = v.product_id AND m.variant_id = v.variant_id
     LEFT JOIN skus s ON s.id = m.sku_id
     WHERE v.platform = ? AND v.shop_id = ? AND v.product_id = ? ORDER BY v.variant_name, v.variant_id`, platform, shopId, productId);
  if (!variants[0]) return null;
  return {
    name: variants[0].product_name,
    // The master stock already lacks the newest orders. An unpaired variant only has the number the shop gave, or null.
    variants: variants.map((v) => ({ name: v.variant_name, stock: v.quantity === null ? shopStock(ctx.db, platform, shopId, v) : Math.max(0, v.quantity - (v.buffer ?? 0)) })),
  };
}

const TEMPLATES = 'chat_templates';
export const MAX_TEMPLATES = 20;
export const MAX_TEMPLATE = 500;
const FIRST_TEMPLATES = [
  'Halo Kak, stoknya ready. Silakan langsung dipesan ya.',
  'Pesanan Kakak sedang kami siapkan dan segera dikirim.',
  'Mohon maaf, Kak, stoknya sedang kosong.',
  'Terima kasih, Kak. Ditunggu pesanan berikutnya.',
];

/** Ready replies of the seller. They only fill the reply box; nothing is sent by itself. */
export function chatTemplates(ctx: Ctx): string[] {
  const saved = getSetting(ctx.db, TEMPLATES);
  return saved === null ? FIRST_TEMPLATES : JSON.parse(saved) as string[];
}

/** was: the list the seller started from, so a change made on another screen in the meantime is not overwritten. */
export function saveChatTemplates(ctx: Ctx, raw: unknown, was: unknown): { ok: true } | { ok: false; error: string } {
  if (!Array.isArray(raw) || !raw.every((t) => typeof t === 'string')) return { ok: false, error: 'Balasan siap pakai tidak lengkap.' };
  const texts = [...new Set((raw as string[]).map((t) => t.trim()).filter((t) => t !== ''))];
  if (texts.length > MAX_TEMPLATES) return { ok: false, error: `Balasan siap pakai paling banyak ${MAX_TEMPLATES}.` };
  if (texts.some((t) => t.length > MAX_TEMPLATE)) return { ok: false, error: `Balasan siap pakai paling panjang ${MAX_TEMPLATE} huruf.` };
  if (JSON.stringify(was) !== JSON.stringify(chatTemplates(ctx))) return { ok: false, error: 'Daftarnya sudah diubah di layar lain. Tutup lalu buka lagi sebelum mengubah.' };
  setSetting(ctx.db, TEMPLATES, JSON.stringify(texts));
  return { ok: true };
}
