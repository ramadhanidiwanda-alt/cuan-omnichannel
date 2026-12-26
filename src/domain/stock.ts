import { stockEffect, type OrderState } from './order-state.ts';
import { all, one, run, transaction, type Db } from '../db.ts';
import type { Ctx } from './context.ts';
import { logActivity, nowIso, normalizeSku, platformLabel } from './context.ts';
import { enqueueStockForSku, supersedeTarget } from './outbox.ts';
import type { Platform } from '../cuan/types.ts';

export interface SkuRow {
  id: number;
  sku: string;
  name: string;
  quantity: number;
  buffer: number;
  updated_at: string;
}

export interface MappingRow {
  platform: Platform;
  shop_id: string;
  product_id: string;
  variant_id: string;
  sku_id: number;
  sku: string;
}

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const MAX_QTY = 1_000_000;

export function listSkus(db: Db): SkuRow[] {
  return all<SkuRow>(db, 'SELECT * FROM skus ORDER BY sku');
}

export function getSku(db: Db, id: number): SkuRow | undefined {
  return one<SkuRow>(db, 'SELECT * FROM skus WHERE id = ?', id);
}

export function listMappings(db: Db): MappingRow[] {
  return all<MappingRow>(db, `
    SELECT m.platform, m.shop_id, m.product_id, m.variant_id, m.sku_id, s.sku
    FROM mappings m JOIN skus s ON s.id = m.sku_id
    ORDER BY s.sku, m.platform, m.shop_id`);
}

export function createSku(ctx: Ctx, input: { sku: string; name: string; quantity: number; buffer: number }): Result<{ id: number }> {
  const checked = validateSku(input);
  if (!checked.ok) return checked;
  const sku = input.sku.trim();
  const dup = one<{ id: number }>(ctx.db, 'SELECT id FROM skus WHERE upper(trim(sku)) = ?', normalizeSku(sku));
  if (dup) return { ok: false, error: 'SKU ini sudah ada.' };
  const id = transaction(ctx.db, () => {
    run(ctx.db, 'INSERT INTO skus (sku, name, quantity, buffer, updated_at) VALUES (?, ?, ?, ?, ?)',
      sku, input.name.trim(), input.quantity, input.buffer, nowIso(ctx));
    const row = one<{ id: number }>(ctx.db, 'SELECT id FROM skus WHERE sku = ?', sku);
    if (!row) throw new Error('sku insert failed');
    recordEdit(ctx, row.id, 'created', 0, input.quantity);
    logActivity(ctx, 'info', `SKU ${sku} dibuat dengan stok ${input.quantity}.`);
    return row.id;
  });
  return { ok: true, id };
}

/**
 * Sets name, absolute quantity and buffer of a SKU. Any change is queued to mapped shops. expectedQuantity is the
 * number the seller was looking at: if an order changed it since then, nothing is saved, so no sale is overwritten.
 */
export function updateSku(ctx: Ctx, id: number, input: { name: string; quantity: number; buffer: number; expectedQuantity?: number }): Result {
  const current = getSku(ctx.db, id);
  if (!current) return { ok: false, error: 'SKU tidak ditemukan.' };
  if (input.expectedQuantity !== undefined && input.expectedQuantity !== current.quantity) {
    return { ok: false, error: `Stok sudah berubah menjadi ${current.quantity}, misalnya karena ada pesanan. Belum ada yang disimpan, periksa angkanya lagi.` };
  }
  const checked = validateSku({ sku: current.sku, ...input });
  if (!checked.ok) return checked;
  transaction(ctx.db, () => {
    run(ctx.db, 'UPDATE skus SET name = ?, quantity = ?, buffer = ?, updated_at = ? WHERE id = ?',
      input.name.trim(), input.quantity, input.buffer, nowIso(ctx), id);
    if (input.quantity !== current.quantity) {
      recordEdit(ctx, id, 'edited', current.quantity, input.quantity);
      logActivity(ctx, 'info', `Stok ${current.sku} diubah manual dari ${current.quantity} menjadi ${input.quantity}.`);
    }
    enqueueStockForSku(ctx, id);
  });
  return { ok: true };
}

function recordEdit(ctx: Ctx, skuId: number, kind: 'created' | 'edited', from: number, to: number): void {
  run(ctx.db, `INSERT INTO stock_edits (sku_id, kind, from_quantity, to_quantity, after_movement, created_at)
    VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(id), 0) FROM stock_movements), ?)`, skuId, kind, from, to, nowIso(ctx));
}

export interface StockEvent {
  kind: 'created' | 'edited' | 'sale' | 'restore';
  at: string;
  /** How much the stock went up or down. */
  change: number;
  /** The stock right after it, or null when an unrecorded edit may lie in between (databases from before stock_edits). */
  after: number | null;
  order: { platform: Platform; shopId: string; orderId: string } | null;
}

/** Everything that changed the stock of a SKU, newest first. */
export function stockHistory(db: Db, sku: SkuRow, limit: number): { events: StockEvent[]; more: boolean } {
  const rows = all<{ edit: number; pos: number; kind: StockEvent['kind']; at: string; change: number; platform: Platform | null; shop_id: string | null; order_id: string | null }>(db, `
    SELECT 0 AS edit, id AS pos, id, kind, created_at AS at, CASE kind WHEN 'sale' THEN -quantity ELSE quantity END AS change, platform, shop_id, order_id
      FROM stock_movements WHERE sku_id = ? AND kind <> 'baseline'
    UNION ALL
    SELECT 1, after_movement, id, kind, created_at, to_quantity - from_quantity, NULL, NULL, NULL FROM stock_edits WHERE sku_id = ?
    ORDER BY pos DESC, edit DESC, id DESC LIMIT ?`, sku.id, sku.id, limit + 1);
  const recordedSince = one<{ pos: number }>(db, 'SELECT after_movement AS pos FROM stock_edits WHERE sku_id = ? ORDER BY id LIMIT 1', sku.id)?.pos ?? Infinity;
  let quantity = sku.quantity;
  const events = rows.slice(0, limit).map((row): StockEvent => {
    const after = quantity;
    quantity -= row.change;
    return {
      kind: row.kind, at: row.at, change: row.change, after: row.edit === 1 || row.pos > recordedSince ? after : null,
      order: row.platform && row.shop_id && row.order_id ? { platform: row.platform, shopId: row.shop_id, orderId: row.order_id } : null,
    };
  });
  return { events, more: rows.length > limit };
}

/** Suggests variants whose SKU text equals a master SKU. Suggestions are not mappings. */
export function suggestMappings(db: Db): Array<{ platform: Platform; shop_id: string; product_id: string; variant_id: string; variant_sku: string; product_name: string; variant_name: string | null; sku_id: number; sku: string }> {
  return all(db, `
    SELECT v.platform, v.shop_id, v.product_id, v.variant_id, v.sku AS variant_sku, v.product_name, v.variant_name,
           s.id AS sku_id, s.sku
    FROM variants v
    JOIN skus s ON upper(trim(s.sku)) = upper(trim(v.sku))
    LEFT JOIN mappings m ON m.platform = v.platform AND m.shop_id = v.shop_id
      AND m.product_id = v.product_id AND m.variant_id = v.variant_id
    WHERE v.sku IS NOT NULL AND trim(v.sku) <> '' AND m.sku_id IS NULL
    ORDER BY s.sku, v.platform, v.shop_id`);
}

/**
 * Confirms a mapping chosen by the seller. Orders that arrived before the mapping are applied now,
 * and the new stock for the SKU is queued to the mapped variant.
 */
export function confirmMapping(ctx: Ctx, target: { platform: Platform; shopId: string; productId: string; variantId: string; skuId: number }): Result {
  const sku = getSku(ctx.db, target.skuId);
  if (!sku) return { ok: false, error: 'SKU tidak ditemukan.' };
  const variant = one<{ product_name: string; variant_name: string | null }>(ctx.db,
    'SELECT product_name, variant_name FROM variants WHERE platform = ? AND shop_id = ? AND product_id = ? AND variant_id = ?',
    target.platform, target.shopId, target.productId, target.variantId);
  if (!variant) return { ok: false, error: 'Varian belum dimuat. Muat ulang produk toko dulu.' };
  const existing = one<{ sku_id: number }>(ctx.db,
    'SELECT sku_id FROM mappings WHERE platform = ? AND shop_id = ? AND product_id = ? AND variant_id = ?',
    target.platform, target.shopId, target.productId, target.variantId);
  if (existing) return { ok: false, error: 'Varian ini sudah dipasangkan ke SKU lain.' };

  transaction(ctx.db, () => {
    run(ctx.db, 'INSERT INTO mappings (platform, shop_id, product_id, variant_id, sku_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      target.platform, target.shopId, target.productId, target.variantId, target.skuId, nowIso(ctx));
    logActivity(ctx, 'info', `${sku.sku} dipasangkan ke ${variant.product_name}${variant.variant_name ? ` (${variant.variant_name})` : ''} di ${platformLabel(target.platform)}.`);
    const touched = applyPendingLinesForTarget(ctx, target.platform, target.shopId, target.productId, target.variantId);
    for (const skuId of new Set([target.skuId, ...touched])) enqueueStockForSku(ctx, skuId);
  });
  return { ok: true };
}

export function removeMapping(ctx: Ctx, target: { platform: Platform; shopId: string; productId: string; variantId: string }): Result {
  transaction(ctx.db, () => {
    const removed = run(ctx.db, 'DELETE FROM mappings WHERE platform = ? AND shop_id = ? AND product_id = ? AND variant_id = ?',
      target.platform, target.shopId, target.productId, target.variantId);
    if (removed === 0) return;
    supersedeTarget(ctx, 'stock', target.platform, target.shopId, target.productId, target.variantId);
    logActivity(ctx, 'info', `Pemetaan ${platformLabel(target.platform)} dilepas. Stok varian itu tidak lagi diubah dari sini.`);
  });
  return { ok: true };
}

// ---- stock ledger -----------------------------------------------------------

/** One product variant inside an order. Line positions can change between reads, so they are not used. */
export function itemKey(productId: string, variantId: string): string {
  return `${productId}|${variantId}`;
}

/**
 * Brings the stock movements of an order in line with its current state, per product variant: the
 * net counted quantity becomes the ordered quantity while the order is a real one (stockEffect), and zero when
 * it is cancelled or when the item was removed. Only the difference moves stock, so repeating this call, or
 * running it on events that arrive out of order, cannot lower or restore stock twice.
 * A counted item stays with the SKU it was counted on. Must run inside a transaction.
 * Returns the SKU ids whose stock changed.
 */
export function reconcileOrderStock(ctx: Ctx, platform: Platform, shopId: string, orderId: string): Set<number> {
  const touched = new Set<number>();
  const order = one<OrderState>(ctx.db,
    'SELECT platform, status, platform_status FROM orders WHERE platform = ? AND shop_id = ? AND order_id = ?', platform, shopId, orderId);
  // Recorded as existing before the connection: never moves stock.
  if (!order || stockBaselineExists(ctx.db, platform, shopId, orderId)) return touched;
  const effect = stockEffect(order);
  if (effect === 'keep') return touched;
  const active = effect === 'take';
  const lines = all<{ product_id: string | null; variant_id: string | null; quantity: number; name: string }>(ctx.db,
    'SELECT product_id, variant_id, quantity, name FROM order_lines WHERE platform = ? AND shop_id = ? AND order_id = ? ORDER BY line_no',
    platform, shopId, orderId);
  // An active order without any item is an incomplete answer, not a removal of everything.
  if (active && lines.length === 0) return touched;

  const items = new Map<string, { ordered: number; name: string; mapped: number | null }>();
  for (const line of lines) {
    if (line.product_id === null || line.variant_id === null) continue;
    const key = itemKey(line.product_id, line.variant_id);
    const item = items.get(key) ?? {
      ordered: 0, name: line.name, mapped: mappingFor(ctx.db, platform, shopId, line.product_id, line.variant_id)?.sku_id ?? null,
    };
    if (active) item.ordered += line.quantity;
    items.set(key, item);
  }
  const counted = new Map<string, { net: number; seq: number; skuId: number | null }>();
  for (const m of all<{ item_key: string; kind: string; seq: number; sku_id: number | null; quantity: number }>(ctx.db,
    'SELECT item_key, kind, seq, sku_id, quantity FROM stock_movements WHERE platform = ? AND shop_id = ? AND order_id = ? ORDER BY id',
    platform, shopId, orderId)) {
    const c = counted.get(m.item_key) ?? { net: 0, seq: 0, skuId: null };
    c.net += m.kind === 'sale' ? m.quantity : -m.quantity;
    c.seq = Math.max(c.seq, m.seq);
    c.skuId = m.sku_id;
    counted.set(m.item_key, c);
  }

  for (const key of new Set([...items.keys(), ...counted.keys()])) {
    const item = items.get(key);
    const past = counted.get(key) ?? { net: 0, seq: 0, skuId: null };
    const diff = (item?.ordered ?? 0) - past.net;
    // Unmapped items wait until the SKU is confirmed.
    const skuId = past.net > 0 ? past.skuId : item?.mapped ?? null;
    if (diff === 0 || skuId === null) continue;
    insertMovement(ctx, platform, shopId, orderId, key, diff > 0 ? 'sale' : 'restore', past.seq + 1, skuId, Math.abs(diff));
    run(ctx.db, 'UPDATE skus SET quantity = quantity - ?, updated_at = ? WHERE id = ?', diff, nowIso(ctx), skuId);
    const sku = getSku(ctx.db, skuId)?.sku ?? '-';
    logActivity(ctx, 'info', diff > 0
      ? `Pesanan ${orderId}: ${item?.name ?? '-'} x${diff} mengurangi stok ${sku}.`
      : `Pesanan ${orderId} ${active ? 'berubah' : 'dibatalkan'}: stok ${sku} dikembalikan ${-diff}.`);
    touched.add(skuId);
  }
  return touched;
}

/** Applies orders that were recorded while their line had no mapping, for one shop variant. */
export function applyPendingLinesForTarget(ctx: Ctx, platform: Platform, shopId: string, productId: string, variantId: string): Set<number> {
  const touched = new Set<number>();
  const orderIds = all<{ order_id: string }>(ctx.db,
    'SELECT DISTINCT order_id FROM order_lines WHERE platform = ? AND shop_id = ? AND product_id = ? AND variant_id = ?',
    platform, shopId, productId, variantId);
  for (const row of orderIds) {
    for (const id of reconcileOrderStock(ctx, platform, shopId, row.order_id)) touched.add(id);
  }
  return touched;
}

/** True when the order existed before the shop was connected. */
export function stockBaselineExists(db: Db, platform: Platform, shopId: string, orderId: string): boolean {
  return one<{ id: number }>(db,
    "SELECT id FROM stock_movements WHERE platform = ? AND shop_id = ? AND order_id = ? AND kind = 'baseline'",
    platform, shopId, orderId) !== undefined;
}

export function insertMovement(ctx: Ctx, platform: Platform, shopId: string, orderId: string, key: string,
  kind: 'baseline' | 'sale' | 'restore', seq: number, skuId: number | null, quantity: number): void {
  // The unique key makes a second insert for the same step fail, which is the exactly-once guarantee.
  run(ctx.db, `INSERT INTO stock_movements (platform, shop_id, order_id, item_key, kind, seq, sku_id, quantity, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, platform, shopId, orderId, key, kind, seq, skuId, quantity, nowIso(ctx));
}

function mappingFor(db: Db, platform: Platform, shopId: string, productId: string, variantId: string) {
  return one<{ sku_id: number }>(db,
    'SELECT sku_id FROM mappings WHERE platform = ? AND shop_id = ? AND product_id = ? AND variant_id = ?',
    platform, shopId, productId, variantId);
}

function validateSku(input: { sku: string; name: string; quantity: number; buffer: number }): Result {
  const sku = input.sku.trim();
  if (sku.length < 1 || sku.length > 64) return { ok: false, error: 'SKU wajib diisi, maksimal 64 karakter.' };
  if (input.name.trim().length < 1 || input.name.trim().length > 120) return { ok: false, error: 'Nama wajib diisi, maksimal 120 karakter.' };
  if (!Number.isInteger(input.quantity) || Math.abs(input.quantity) > MAX_QTY) return { ok: false, error: 'Stok harus bilangan bulat.' };
  if (!Number.isInteger(input.buffer) || input.buffer < 0 || input.buffer > MAX_QTY) return { ok: false, error: 'Buffer harus bilangan bulat 0 atau lebih.' };
  return { ok: true };
}
