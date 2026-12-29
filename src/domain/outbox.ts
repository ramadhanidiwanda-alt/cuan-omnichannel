import { randomUUID } from 'node:crypto';
import { all, getSetting, one, run, setSetting, transaction, type Db } from '../db.ts';
import { CuanApiError, CuanTransportError } from '../cuan/api.ts';
import type { Platform, Variant, Write } from '../cuan/types.ts';
import type { Ctx } from './context.ts';
import { logActivity, nowIso, platformLabel } from './context.ts';
import { getSku } from './stock.ts';

export type OutboxKind = 'stock' | 'price' | 'ship' | 'label' | 'message';
export type OutboxStatus = 'pending' | 'sending' | 'sent' | 'failed' | 'unknown' | 'superseded';

export interface OutboxRow {
  id: number;
  idempotency_key: string;
  kind: OutboxKind;
  platform: Platform;
  shop_id: string;
  product_id: string | null;
  variant_id: string | null;
  order_id: string | null;
  sku_id: number | null;
  conversation_id: string | null;
  expires_at: string | null;
  message_id: string | null;
  payload: string;
  summary: string;
  status: OutboxStatus;
  attempts: number;
  next_attempt_at: string | null;
  change_id: string | null;
  error_code: string | null;
  error_note: string | null;
  check_result: string | null;
  created_at: string;
  updated_at: string;
}

/** Attempts before a retryable change is parked as failed. */
export const MAX_ATTEMPTS = 5;
const BACKOFF_SECONDS = [60, 300, 900, 3600];
/** A reply is sent within this time after the seller wrote or retried it, or not at all: later it may no longer fit the conversation. */
const MESSAGE_WAIT_MS = 30 * 60_000;
/** The text of a failed reply is kept this long for a retry. */
const MESSAGE_KEEP_MS = 24 * 3600_000;
/** How far the clock of the shop may differ from ours when a reply is looked for. */
const CLOCK_SLACK_MS = 60_000;

export function sendEnabled(db: Db): boolean {
  return getSetting(db, 'send_enabled') === '1';
}

export function setSendEnabled(ctx: Ctx, enabled: boolean): void {
  transaction(ctx.db, () => {
    setSetting(ctx.db, 'send_enabled', enabled ? '1' : '0');
    logActivity(ctx, 'warn', enabled
      ? 'Kirim perubahan ke toko DIAKTIFKAN. Perubahan yang menunggu akan dikirim.'
      : 'Kirim perubahan ke toko dimatikan. Perubahan hanya dicatat.');
  });
}

export function getOutboxRow(db: Db, id: number): OutboxRow | undefined {
  return one<OutboxRow>(db, 'SELECT * FROM outbox WHERE id = ?', id);
}

/** The newest changes. Failed and uncertain ones come before the limit, so none of them is hidden by newer rows. */
export function listOutbox(db: Db, limit: number): OutboxRow[] {
  return all<OutboxRow>(db, `SELECT * FROM (SELECT * FROM outbox ORDER BY status IN ('failed', 'unknown') DESC, id DESC LIMIT ?) ORDER BY id DESC`, limit);
}

export function outboxCounts(db: Db): Record<OutboxStatus, number> {
  const counts: Record<OutboxStatus, number> = { pending: 0, sending: 0, sent: 0, failed: 0, unknown: 0, superseded: 0 };
  for (const row of all<{ status: OutboxStatus; n: number }>(db, 'SELECT status, COUNT(*) AS n FROM outbox GROUP BY status')) {
    counts[row.status] = row.n;
  }
  return counts;
}

/** Latest non-superseded outbox row for one shop variant, used to show the state next to a mapping. */
export function latestForTarget(db: Db, kind: 'stock' | 'price', platform: Platform, shopId: string, productId: string, variantId: string): OutboxRow | undefined {
  return one<OutboxRow>(db, `
    SELECT * FROM outbox
    WHERE kind = ? AND platform = ? AND shop_id = ? AND product_id = ? AND variant_id = ? AND status <> 'superseded'
    ORDER BY id DESC LIMIT 1`, kind, platform, shopId, productId, variantId);
}

// ---- enqueueing -------------------------------------------------------------

/** Queues the desired stock (quantity minus buffer) for every mapped variant whose shop accepts stock writes. */
export function enqueueStockForSku(ctx: Ctx, skuId: number): void {
  const sku = getSku(ctx.db, skuId);
  if (!sku) return;
  const desired = Math.max(0, sku.quantity - sku.buffer);
  const mappings = all<{ platform: Platform; shop_id: string; product_id: string; variant_id: string; capabilities: string }>(ctx.db, `
    SELECT m.platform, m.shop_id, m.product_id, m.variant_id, s.capabilities
    FROM mappings m JOIN shops s ON s.platform = m.platform AND s.shop_id = m.shop_id
    WHERE m.sku_id = ?`, skuId);
  for (const m of mappings) {
    const caps = m.capabilities.split(',');
    const label = `${platformLabel(m.platform)} (${m.shop_id})`;
    if (!caps.includes('stock')) {
      // Shown as "stok tidak bisa diubah lewat API"; nothing is queued for it.
      continue;
    }
    enqueueWrite(ctx, {
      kind: 'stock',
      platform: m.platform,
      shopId: m.shop_id,
      productId: m.product_id,
      variantId: m.variant_id,
      skuId,
      payload: { productId: m.product_id, variantId: m.variant_id, quantity: desired },
      summary: `Stok ${sku.sku} menjadi ${desired} di ${label}`,
      supersede: true,
    });
  }
}

export function enqueuePrice(ctx: Ctx, input: { platform: Platform; shopId: string; productId: string; variantId: string; price: string; currency: string }): number | null {
  return enqueueWrite(ctx, {
    kind: 'price',
    platform: input.platform,
    shopId: input.shopId,
    productId: input.productId,
    variantId: input.variantId,
    skuId: null,
    payload: { productId: input.productId, variantId: input.variantId, price: input.price, currency: input.currency },
    summary: `Harga menjadi ${input.currency === 'IDR' ? 'Rp' : `${input.currency} `}${new Intl.NumberFormat('id-ID').format(Number(input.price))} di ${platformLabel(input.platform)} (${input.shopId})`,
    supersede: true,
  });
}

/**
 * The ship or label action of an order that is not settled. A second shipment must wait for it, also
 * when its result is unknown; making a label again is harmless, so only a running one counts.
 */
export function openOrderAction(db: Db, kind: 'ship' | 'label', platform: Platform, shopId: string, orderId: string): OutboxRow | undefined {
  return one<OutboxRow>(db, `SELECT * FROM outbox WHERE kind = ? AND platform = ? AND shop_id = ? AND order_id = ?
    AND (status IN ('pending', 'sending') OR (status = 'unknown' AND kind = 'ship')) ORDER BY id DESC LIMIT 1`, kind, platform, shopId, orderId);
}

/** Returns null when another shipment of this order is not settled yet. */
export function enqueueShip(ctx: Ctx, input: { platform: Platform; shopId: string; orderId: string; packageId: string | null; option: Record<string, unknown>; optionLabel: string }): number | null {
  if (openOrderAction(ctx.db, 'ship', input.platform, input.shopId, input.orderId)) return null;
  return enqueueWrite(ctx, {
    kind: 'ship',
    platform: input.platform,
    shopId: input.shopId,
    orderId: input.orderId,
    payload: { orderId: input.orderId, packageId: input.packageId ?? undefined, option: input.option },
    summary: `Atur pengiriman ${input.optionLabel} untuk pesanan ${input.orderId}`,
    supersede: false,
  });
}

export function enqueueLabel(ctx: Ctx, input: { platform: Platform; shopId: string; orderId: string; packageId: string | null }): number | null {
  if (openOrderAction(ctx.db, 'label', input.platform, input.shopId, input.orderId)) return null;
  return enqueueWrite(ctx, {
    kind: 'label',
    platform: input.platform,
    shopId: input.shopId,
    orderId: input.orderId,
    payload: { orderId: input.orderId, packageId: input.packageId ?? undefined, format: 'thermal' },
    summary: `Buat label untuk pesanan ${input.orderId}`,
    supersede: false,
  });
}

/** The reply of a conversation that is not settled. The next one must wait, or the buyer could get the same answer twice. */
export function openMessage(db: Db, platform: Platform, shopId: string, conversationId: string): OutboxRow | undefined {
  return one<OutboxRow>(db, `SELECT * FROM outbox WHERE kind = 'message' AND platform = ? AND shop_id = ? AND conversation_id = ?
    AND status IN ('pending', 'sending', 'unknown') ORDER BY id DESC LIMIT 1`, platform, shopId, conversationId);
}

/** Returns null when another reply in this conversation is not settled yet. The summary never holds the text: it goes to the activity log. */
export function enqueueMessage(ctx: Ctx, input: { platform: Platform; shopId: string; conversationId: string; text: string }): number | null {
  const { platform, shopId, conversationId, text } = input;
  const open = openMessage(ctx.db, platform, shopId, conversationId);
  if (open) {
    // A waiting reply is known not to have reached the shop, and with sending off nothing will send it now.
    if (open.status !== 'pending' || sendEnabled(ctx.db)) return null;
    drop(ctx, open.id, 'Diganti balasan yang lebih baru.');
  }
  // An older answer must not follow a newer one, so failed ones can no longer be retried.
  for (const { id } of all<{ id: number }>(ctx.db, `SELECT id FROM outbox WHERE kind = 'message' AND status = 'failed'
    AND platform = ? AND shop_id = ? AND conversation_id = ?`, platform, shopId, conversationId)) drop(ctx, id, 'Diganti balasan yang lebih baru.');
  return enqueueWrite(ctx, {
    kind: 'message', platform, shopId, conversationId, payload: { text },
    summary: `Balasan chat …${conversationId.slice(-4)} di ${platformLabel(platform)} (${shopId})`,
    supersede: false,
  });
}

/** Closes a reply that will not be sent, together with its text. */
function drop(ctx: Ctx, id: number, note: string): void {
  run(ctx.db, `UPDATE outbox SET status = 'superseded', payload = '{}', error_note = ?, updated_at = ? WHERE id = ?`, note, nowIso(ctx), id);
}

const expiry = (ctx: Ctx): string => new Date(ctx.clock().getTime() + MESSAGE_WAIT_MS).toISOString();

/** Closes replies whose time is over. Runs also while sending is off, so no text stays here for longer than it is useful. */
function expireMessages(ctx: Ctx): void {
  const now = nowIso(ctx);
  for (const row of all<OutboxRow>(ctx.db, `SELECT * FROM outbox WHERE kind = 'message' AND status = 'pending' AND expires_at <= ?`, now)) {
    if (row.attempts === 0 && !sendEnabled(ctx.db)) {
      drop(ctx, row.id, 'Hanya dicatat di mode uji, tidak dikirim. Teksnya sudah dihapus.');
      continue;
    }
    // The seller expected this one to arrive, so it stays in view.
    run(ctx.db, `UPDATE outbox SET status = 'failed', error_note = 'Terlalu lama menunggu, jadi tidak dikirim. Coba lagi kalau masih sesuai.', updated_at = ? WHERE id = ?`, now, row.id);
    logActivity(ctx, 'error', `Tidak dikirim karena terlalu lama menunggu: ${row.summary}.`);
  }
  const old = new Date(ctx.clock().getTime() - MESSAGE_KEEP_MS).toISOString();
  for (const { id, summary } of all<OutboxRow>(ctx.db, `SELECT * FROM outbox WHERE kind = 'message' AND status = 'failed' AND updated_at <= ?`, old)) {
    drop(ctx, id, 'Gagal dikirim dan tidak dicoba lagi dalam sehari. Teksnya sudah dihapus.');
    logActivity(ctx, 'warn', `Ditutup tanpa terkirim: ${summary}.`);
  }
}

interface EnqueueInput {
  kind: OutboxKind;
  platform: Platform;
  shopId: string;
  productId?: string;
  variantId?: string;
  orderId?: string;
  conversationId?: string;
  skuId?: number | null;
  payload: Record<string, unknown>;
  summary: string;
  supersede: boolean;
}

/**
 * Writes one outbox row with a fresh Idempotency-Key. The key is kept for every automatic retry of this row.
 * Older pending rows for the same target are superseded. Returns null when the newest answer
 * already matches the desired value.
 */
function enqueueWrite(ctx: Ctx, input: EnqueueInput): number | null {
  // Callers run this inside their own transaction.
  const payloadJson = JSON.stringify(input.payload);
  if (input.supersede && input.productId !== undefined && input.variantId !== undefined) {
    const replaced = supersedeTarget(ctx, input.kind, input.platform, input.shopId, input.productId, input.variantId);
    const last = latestForTarget(ctx.db, input.kind as 'stock' | 'price', input.platform, input.shopId, input.productId, input.variantId);
    // A replaced row means the value moved since the last send (for example a sale lowered the shop's own stock),
    // so the last sent value no longer proves what the shop holds.
    if (replaced === 0 && last && last.status === 'sent' && last.payload === payloadJson) return null;
  }
  const now = nowIso(ctx);
  const result = ctx.db.prepare(`INSERT INTO outbox
    (idempotency_key, kind, platform, shop_id, product_id, variant_id, order_id, conversation_id, expires_at, sku_id, payload, summary, status, attempts, next_attempt_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?)`).run(
    `omni-${randomUUID()}`, input.kind, input.platform, input.shopId,
    input.productId ?? null, input.variantId ?? null, input.orderId ?? null, input.conversationId ?? null, input.kind === 'message' ? expiry(ctx) : null, input.skuId ?? null,
    payloadJson, input.summary, now, now, now);
  return Number(result.lastInsertRowid);
}

/** Marks pending rows of one target as superseded by a newer change and returns how many. Sent or unknown rows are untouched. */
export function supersedeTarget(ctx: Ctx, kind: OutboxKind, platform: Platform, shopId: string, productId: string, variantId: string): number {
  return run(ctx.db, `UPDATE outbox SET status = 'superseded', error_note = 'Diganti perubahan yang lebih baru.', updated_at = ?
    WHERE status = 'pending' AND kind = ? AND platform = ? AND shop_id = ? AND product_id = ? AND variant_id = ?`,
  nowIso(ctx), kind, platform, shopId, productId, variantId);
}

// ---- sending ----------------------------------------------------------------

/** Sends every due pending row, one at a time, in queue order. Does nothing while sending is off. */
export function dispatchDue(ctx: Ctx): Promise<void> {
  if (ctx.dispatching) return ctx.dispatching;
  ctx.dispatching = (async () => {
    expireMessages(ctx);
    if (!sendEnabled(ctx.db)) return;
    const due = all<{ id: number }>(ctx.db,
      `SELECT id FROM outbox WHERE status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY id LIMIT 50`,
      nowIso(ctx));
    for (const row of due) {
      if (!sendEnabled(ctx.db)) break;
      await sendRow(ctx, row.id);
    }
  })().finally(() => {
    ctx.dispatching = null;
  });
  return ctx.dispatching;
}

/**
 * Claims one pending row and sends it with its stored key. Outcomes:
 * - applied: sent
 * - EXECUTION_OUTCOME_UNKNOWN, a transport failure, a 5xx without an API error code, or a crash mid-send: unknown, never re-sent;
 *   for a chat reply also a 503 without a code, and an earlier try that is still running
 * - retrySafe, 429 or 503 and attempts left: pending again after a backoff
 * - anything else: failed, retry only by the seller
 */
export async function sendRow(ctx: Ctx, id: number): Promise<OutboxStatus | null> {
  const waiting = getOutboxRow(ctx.db, id);
  // Its time can run out while the rows before it are sent.
  if (waiting?.expires_at && waiting.status === 'pending' && waiting.expires_at <= nowIso(ctx)) {
    expireMessages(ctx);
    return getOutboxRow(ctx.db, id)?.status ?? null;
  }
  const claimed = run(ctx.db,
    `UPDATE outbox SET status = 'sending', attempts = attempts + 1, updated_at = ? WHERE id = ? AND status = 'pending'`,
    nowIso(ctx), id);
  if (claimed === 0) return null;
  const row = getOutboxRow(ctx.db, id);
  if (!row) return null;

  try {
    const write = await perform(ctx, row);
    // The text of a sent reply is in the shop's chat; it is not kept here.
    run(ctx.db, `UPDATE outbox SET status = 'sent', change_id = ?, message_id = ?, error_code = NULL, error_note = NULL, updated_at = ?, payload = CASE kind WHEN 'message' THEN '{}' ELSE payload END WHERE id = ?`,
      write.changeId, row.kind === 'message' && typeof write.result.messageId === 'string' ? write.result.messageId : null, nowIso(ctx), id);
    logActivity(ctx, 'ok', `Terkirim: ${row.summary}.`);
    return 'sent';
  } catch (error) {
    if (error instanceof CuanApiError) {
      if (error.code === 'EXECUTION_OUTCOME_UNKNOWN') {
        return park(ctx, row, 'unknown', error.code, row.kind === 'label'
          ? 'Hasil belum pasti. Lihat di dasbor toko apakah labelnya sudah ada sebelum membuat lagi.'
          : 'Hasil belum pasti. Periksa dulu, jangan dikirim ulang otomatis.');
      }
      // An earlier try with this key is still running. A buyer must not get an answer twice, so a waiting reply is always one
      // that did not reach the shop; every other one is looked for in the chat first.
      if (error.code === 'REQUEST_IN_PROGRESS' && (row.kind === 'message' || row.attempts >= MAX_ATTEMPTS)) {
        return park(ctx, row, 'unknown', error.code, 'Permintaan ini masih berjalan. Periksa dulu, jangan dikirim ulang otomatis.');
      }
      // A gateway answered instead of the API: the change may have been applied.
      if (/^HTTP_5\d\d$/.test(error.code) && (row.kind === 'message' || error.status !== 503)) {
        return park(ctx, row, 'unknown', error.code, 'Tidak ada jawaban yang pasti dari Cuan Insight. Periksa dulu, jangan dikirim ulang otomatis.');
      }
      const retryable = error.retrySafe || error.status === 429 || error.status === 503;
      if (retryable && row.attempts < MAX_ATTEMPTS) {
        const wait = BACKOFF_SECONDS[Math.min(row.attempts - 1, BACKOFF_SECONDS.length - 1)] ?? 3600;
        const next = new Date(ctx.clock().getTime() + wait * 1000).toISOString();
        run(ctx.db, `UPDATE outbox SET status = 'pending', next_attempt_at = ?, error_code = ?, error_note = ?, updated_at = ? WHERE id = ?`,
          next, error.code, `Dicoba lagi otomatis (percobaan ${row.attempts}).`, nowIso(ctx), id);
        logActivity(ctx, 'warn', `Belum terkirim: ${row.summary}. Dicoba lagi nanti.`);
        return 'pending';
      }
      return park(ctx, row, 'failed', error.code, 'Toko menolak perubahan ini. Periksa lalu coba lagi.');
    }
    // Transport failure or an answer we cannot read: the change may have been applied.
    const code = error instanceof CuanTransportError ? 'NETWORK' : 'UNCERTAIN';
    return park(ctx, row, 'unknown', code, 'Tidak ada jawaban yang pasti dari Cuan Insight. Periksa dulu, jangan dikirim ulang otomatis.');
  }
}

function park(ctx: Ctx, row: OutboxRow, status: 'failed' | 'unknown', code: string, note: string): OutboxStatus {
  run(ctx.db, `UPDATE outbox SET status = ?, error_code = ?, error_note = ?, updated_at = ? WHERE id = ?`,
    status, code, note, nowIso(ctx), row.id);
  logActivity(ctx, status === 'failed' ? 'error' : 'warn',
    status === 'failed' ? `Gagal: ${row.summary} (${code}).` : `Belum pasti: ${row.summary}. Cek di Sinkronisasi.`);
  return status;
}

async function perform(ctx: Ctx, row: OutboxRow): Promise<Write> {
  const payload = JSON.parse(row.payload) as Record<string, unknown>;
  const key = row.idempotency_key;
  const { platform, shop_id: shopId } = row;
  switch (row.kind) {
    case 'stock':
      return ctx.api.postStock(platform, shopId, payload as never, key);
    case 'price':
      return ctx.api.postPrice(platform, shopId, payload as never, key);
    case 'ship': {
      const { orderId, ...rest } = payload as { orderId: string; packageId?: string; option: Record<string, unknown> };
      return ctx.api.postShip(platform, shopId, orderId, rest, key);
    }
    case 'label': {
      const { orderId, ...rest } = payload as { orderId: string; packageId?: string; format?: 'thermal' | 'a4' };
      return ctx.api.postLabel(platform, shopId, orderId, rest, key);
    }
    case 'message':
      return ctx.api.postMessage(platform, shopId, row.conversation_id ?? '', payload as { text: string }, key);
  }
}

/** Sends a row now, outside the queue loop (used for ship and label, where the seller waits). */
export async function sendNow(ctx: Ctx, id: number): Promise<OutboxStatus | null> {
  if (!sendEnabled(ctx.db)) return null;
  return sendRow(ctx, id);
}

/**
 * The seller tries a failed change again. It gets a new key: the API keeps the answer of a used key,
 * so the old one would only return the same refusal. A failed row is known not to have been applied.
 */
export function retryFailed(ctx: Ctx, id: number): boolean {
  const row = getOutboxRow(ctx.db, id);
  if (row?.order_id && (row.kind === 'ship' || row.kind === 'label')
    && openOrderAction(ctx.db, row.kind, row.platform, row.shop_id, row.order_id)) return false;
  if (row?.kind === 'message' && openMessage(ctx.db, row.platform, row.shop_id, row.conversation_id ?? '')) return false;
  const changed = run(ctx.db, `UPDATE outbox SET status = 'pending', idempotency_key = ?, attempts = 0, next_attempt_at = ?, error_note = 'Diulang oleh pengguna.', updated_at = ?,
    expires_at = CASE kind WHEN 'message' THEN ? END WHERE id = ? AND status = 'failed'`, `omni-${randomUUID()}`, nowIso(ctx), nowIso(ctx), expiry(ctx), id);
  if (changed) logActivity(ctx, 'info', `Coba lagi: ${getOutboxRow(ctx.db, id)?.summary ?? id}.`);
  return changed > 0;
}

/** Called once at startup: a row still marked sending means the process stopped during the send. */
export function recoverInterrupted(ctx: Ctx): number {
  const changed = run(ctx.db, `UPDATE outbox SET status = 'unknown', error_code = 'INTERRUPTED',
    error_note = 'Proses berhenti saat mengirim. Hasil belum pasti: periksa dulu.', updated_at = ? WHERE status = 'sending'`, nowIso(ctx));
  if (changed > 0) logActivity(ctx, 'warn', `${changed} pengiriman terhenti saat proses berhenti. Cek di Sinkronisasi sebelum mengirim ulang.`);
  return changed;
}

// ---- checking an uncertain change -----------------------------------------

export type CheckResult = 'match' | 'mismatch' | 'notfound' | 'unsupported' | 'error';

/**
 * Reads the product again to see whether an uncertain stock or price change is already there.
 * A match marks the row sent. A mismatch leaves it unknown; resending is a separate, explicit action.
 */
export async function checkUnknown(ctx: Ctx, id: number): Promise<CheckResult | null> {
  const row = getOutboxRow(ctx.db, id);
  if (!row || row.status !== 'unknown') return null;
  let result: CheckResult;
  let note: string;
  let messageId: string | null = null;
  try {
    if (row.kind === 'stock' || row.kind === 'price') {
      const payload = JSON.parse(row.payload) as { productId: string; variantId: string; quantity?: number; price?: string };
      const variant = await findVariantById(ctx, row.platform, row.shop_id, payload.productId, payload.variantId);
      if (!variant) {
        result = 'notfound';
        note = 'Produk tidak ditemukan saat dibaca ulang. Belum diubah.';
      } else if (row.kind === 'stock') {
        const actual = variant.stock === null ? null : variant.stock.reduce((sum, s) => sum + s.quantity, 0);
        if (actual === null) {
          result = 'unsupported';
          note = 'Toko tidak memberi angka stok, jadi perubahan ini tidak bisa diperiksa.';
        } else if (actual === payload.quantity) {
          result = 'match';
          note = 'Dicek ulang lewat pembacaan produk: sudah sama dengan yang dikirim.';
        } else {
          result = 'mismatch';
          note = `Di toko ${actual}, yang dikirim ${payload.quantity}. Belum diubah otomatis.`;
        }
      } else {
        const actual = variant.price?.amount ?? null;
        if (actual === null) {
          result = 'unsupported';
          note = 'Toko tidak memberi harga, jadi perubahan ini tidak bisa diperiksa.';
        } else if (Number(actual) === Number(payload.price)) {
          result = 'match';
          note = 'Dicek ulang lewat pembacaan produk: harga sudah sama.';
        } else {
          result = 'mismatch';
          note = `Harga di toko ${actual}, yang dikirim ${payload.price}. Belum diubah otomatis.`;
        }
      }
    } else if (row.kind === 'ship') {
      const order = await ctx.api.getOrder(row.platform, row.shop_id, row.order_id ?? '');
      const shipped = ['processing', 'shipped', 'completed'].includes(order.status) || order.packages.some((p) => p.trackingNumber !== null);
      result = shipped ? 'match' : 'mismatch';
      note = shipped ? 'Dicek ulang: pengiriman pesanan ini sudah diatur di toko.' : 'Pengiriman belum terlihat di toko. Tunggu beberapa menit dan periksa lagi sebelum mengatur ulang.';
    } else if (row.kind === 'message') {
      messageId = await findMessage(ctx, row);
      const found = messageId !== null;
      result = found ? 'match' : 'mismatch';
      note = found ? 'Dicek ulang: balasan ini sudah ada di percakapan.' : 'Balasan belum terlihat di percakapan. Tunggu sebentar dan periksa lagi sebelum mengirim ulang.';
    } else {
      result = 'unsupported';
      note = 'Label tidak bisa diperiksa otomatis. Cek di dasbor toko sebelum membuat ulang.';
    }
  } catch (error) {
    const code = error instanceof CuanApiError ? error.code : 'NETWORK';
    result = 'error';
    note = `Pembacaan ulang gagal (${code}). Coba periksa lagi nanti.`;
  }

  // The seller may have sent it again while the shop was read: then there is nothing left to settle.
  return transaction(ctx.db, () => {
    if (getOutboxRow(ctx.db, id)?.status !== 'unknown') return null;
    if (result === 'match') {
      run(ctx.db, `UPDATE outbox SET status = 'sent', message_id = ?, error_code = NULL, error_note = ?, check_result = 'match', updated_at = ?, payload = CASE kind WHEN 'message' THEN '{}' ELSE payload END WHERE id = ?`,
        messageId, note, nowIso(ctx), id);
      logActivity(ctx, 'ok', `Diperiksa, sudah terkirim: ${row.summary}.`);
    } else {
      run(ctx.db, `UPDATE outbox SET error_note = ?, check_result = ?, updated_at = ? WHERE id = ?`,
        note, result, nowIso(ctx), id);
      logActivity(ctx, 'warn', `Hasil cek ${row.summary}: ${note}`);
    }
    return result;
  });
}

/** After a mismatch, the seller may send the same stock or price again as a new change with a new key. */
export function resendAfterCheck(ctx: Ctx, id: number): { ok: true; newId: number | null } | { ok: false; error: string } {
  const row = getOutboxRow(ctx.db, id);
  if (!row || row.status !== 'unknown' || row.check_result !== 'mismatch') {
    return { ok: false, error: 'Hanya perubahan yang sudah diperiksa dan tidak cocok yang bisa dikirim ulang.' };
  }
  if (row.kind === 'ship') {
    // Not sent again by itself: the seller chooses the shipping option again on the order page.
    transaction(ctx.db, () => {
      run(ctx.db, `UPDATE outbox SET status = 'superseded', error_note = 'Dilepas setelah pemeriksaan. Atur pengiriman lagi dari halaman pesanan.', updated_at = ? WHERE id = ?`, nowIso(ctx), id);
      logActivity(ctx, 'info', `Dilepas setelah pemeriksaan: ${row.summary}.`);
    });
    return { ok: true, newId: null };
  }
  if (row.kind === 'message') {
    const { text } = JSON.parse(row.payload) as { text: string };
    const newId = transaction(ctx.db, () => {
      drop(ctx, id, 'Diganti kirim ulang setelah pemeriksaan.');
      logActivity(ctx, 'info', `Kirim ulang sebagai perubahan baru: ${row.summary}.`);
      return enqueueMessage(ctx, { platform: row.platform, shopId: row.shop_id, conversationId: row.conversation_id ?? '', text });
    });
    return { ok: true, newId };
  }
  if (row.kind !== 'stock' && row.kind !== 'price') return { ok: false, error: 'Jenis perubahan ini tidak bisa dikirim ulang.' };
  if (row.kind === 'price') {
    const newer = one<{ n: number }>(ctx.db,
      `SELECT COUNT(*) AS n FROM outbox WHERE kind = 'price' AND status IN ('pending','sending') AND platform = ? AND shop_id = ? AND product_id = ? AND variant_id = ?`,
      row.platform, row.shop_id, row.product_id ?? '', row.variant_id ?? '');
    if ((newer?.n ?? 0) > 0) return { ok: false, error: 'Sudah ada perubahan harga lain yang menunggu untuk varian ini.' };
  }
  transaction(ctx.db, () => {
    run(ctx.db, `UPDATE outbox SET status = 'superseded', error_note = 'Diganti kirim ulang setelah pemeriksaan.', updated_at = ? WHERE id = ?`, nowIso(ctx), id);
    if (row.kind === 'stock' && row.sku_id !== null) enqueueStockForSku(ctx, row.sku_id);
    if (row.kind === 'price') {
      enqueuePrice(ctx, {
        platform: row.platform, shopId: row.shop_id, productId: row.product_id ?? '', variantId: row.variant_id ?? '',
        price: (JSON.parse(row.payload) as { price: string }).price,
        currency: (JSON.parse(row.payload) as { currency: string }).currency,
      });
    }
    logActivity(ctx, 'info', `Kirim ulang sebagai perubahan baru: ${row.summary}.`);
  });
  return { ok: true, newId: null };
}

/** The seller's own message with this text, from the moment the reply was written or retried. One that belongs to another reply does not count. */
async function findMessage(ctx: Ctx, row: OutboxRow): Promise<string | null> {
  const { text } = JSON.parse(row.payload) as { text: string };
  const since = (row.expires_at ? Date.parse(row.expires_at) - MESSAGE_WAIT_MS : Date.parse(row.created_at)) - CLOCK_SLACK_MS;
  let cursor: string | null = null;
  for (let page = 0; page < 20; page++) {
    const answer = await ctx.api.listMessages(row.platform, row.shop_id, row.conversation_id ?? '', cursor);
    const taken = new Set(all<{ message_id: string }>(ctx.db, `SELECT message_id FROM outbox WHERE platform = ? AND shop_id = ? AND conversation_id = ?
      AND message_id IS NOT NULL`, row.platform, row.shop_id, row.conversation_id).map((r) => r.message_id));
    for (const m of answer.messages) {
      const at = Date.parse(m.sentAt ?? '');
      if (at < since) return null;
      if (m.from === 'seller' && m.text?.trim() === text.trim() && !taken.has(m.messageId)) return m.messageId;
    }
    if (answer.nextCursor === null) return null;
    cursor = answer.nextCursor;
  }
  throw new CuanTransportError('Too many message pages.');
}

async function findVariantById(ctx: Ctx, platform: Platform, shopId: string, productId: string, variantId: string): Promise<Variant | null> {
  let cursor: string | null = null;
  for (let page = 0; page < 200; page++) {
    const answer = await ctx.api.listProducts(platform, shopId, cursor);
    for (const product of answer.products) {
      if (product.productId !== productId) continue;
      return product.variants.find((v) => v.variantId === variantId) ?? null;
    }
    if (answer.nextCursor === null) return null;
    cursor = answer.nextCursor;
  }
  throw new CuanTransportError('Too many product pages.');
}

export { findVariantById };
