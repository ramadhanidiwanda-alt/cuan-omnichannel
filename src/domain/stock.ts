import { stockEffect, type OrderState } from './order-state.ts';
import { all, getSetting, one, run, transaction, type Db } from '../db.ts';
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
  /** Stock from a file or a shop: when that number was true. null for stock typed in here. */
  counted_at: string | null;
  /** The shop variant the number was read from (variantRef). null when it covers the orders of every shop. */
  counted_from: string | null;
}

export interface SkuInput { sku: string; name: string; quantity: number; buffer: number }
export interface VariantTarget { platform: Platform; shopId: string; productId: string; variantId: string }
export interface MappingTarget extends VariantTarget { skuId: number }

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

export function createSku(ctx: Ctx, input: SkuInput): Result<{ id: number }> {
  const checked = validateSku(input);
  if (!checked.ok) return checked;
  const sku = input.sku.trim();
  if (findSku(ctx.db, sku)) return { ok: false, error: 'SKU ini sudah ada.' };
  const id = transaction(ctx.db, () => {
    const created = insertSku(ctx, input, null);
    logActivity(ctx, 'info', `SKU ${sku} dibuat dengan stok ${input.quantity}.`);
    return created;
  });
  return { ok: true, id };
}

function findSku(db: Db, sku: string): SkuRow | undefined {
  return one<SkuRow>(db, 'SELECT * FROM skus WHERE upper(trim(sku)) = ?', normalizeSku(sku));
}

/**
 * Adds a checked, new SKU and its first stock number. countedAt is when that number was true, and countedFrom the shop
 * variant it was read from: such a number says nothing about the orders of other shops. Must run inside a transaction.
 */
export function insertSku(ctx: Ctx, input: SkuInput, countedAt: string | null, countedFrom: VariantTarget | null = null): number {
  const row = one<{ id: number }>(ctx.db, 'INSERT INTO skus (sku, name, quantity, buffer, updated_at, counted_at, counted_from) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id',
    input.sku.trim(), input.name.trim(), input.quantity, input.buffer, nowIso(ctx), countedAt,
    countedFrom && variantRef(countedFrom.platform, countedFrom.shopId, itemKey(countedFrom.productId, countedFrom.variantId)));
  if (!row) throw new Error('sku insert failed');
  recordEdit(ctx, row.id, 'created', 0, input.quantity);
  return row.id;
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
export function confirmMapping(ctx: Ctx, target: MappingTarget): Result {
  const checked = checkMapping(ctx.db, target);
  if (!checked.ok) return checked;
  transaction(ctx.db, () => { pairVariant(ctx, target, checked.sku.sku, checked.variant); });
  return { ok: true };
}

/** Saves a checked mapping, applies its waiting orders and queues the stock. Must run inside a transaction. */
function pairVariant(ctx: Ctx, target: MappingTarget, sku: string, variant: VariantRow): void {
  insertMapping(ctx, target);
  logActivity(ctx, 'info', `${sku} dipasangkan ke ${variantTitle(variant)} di ${platformLabel(target.platform)}.`);
  const touched = applyPendingLinesForTarget(ctx, target.platform, target.shopId, target.productId, target.variantId);
  for (const skuId of new Set([target.skuId, ...touched])) enqueueStockForSku(ctx, skuId);
}

/**
 * Pairs a shop variant to the SKU with the shop's own SKU text. A missing SKU is created with the stock the shop reported,
 * which already lacks the orders made before it was read. An existing SKU keeps its stock. stock is the number the SKU
 * starts with, quantity what is left after the orders since then. Nothing is saved when the shop gives no SKU or stock.
 * With chosen, the seller picked the SKU text and name of a new SKU and saw that stock: an existing SKU, or another number
 * read since then, is refused.
 */
export function pairFromShop(ctx: Ctx, target: VariantTarget, chosen?: { sku: string; name: string; stock: number }): Result<
  { result: 'created'; sku: string; stock: number; quantity: number } | { result: 'paired'; sku: string } | { result: 'no_sku' } | { result: 'no_stock' }> {
  const checked = checkVariant(ctx.db, target);
  if (!checked.ok) return checked;
  const { variant } = checked;
  const code = (chosen ? chosen.sku : variant.sku ?? '').trim();
  if (code === '' && !chosen) return { ok: true, result: 'no_sku' };
  const existing = findSku(ctx.db, code);
  if (existing && chosen) return { ok: false, error: 'SKU ini sudah ada.' };
  if (existing) {
    transaction(ctx.db, () => { pairVariant(ctx, { ...target, skuId: existing.id }, existing.sku, variant); });
    return { ok: true, result: 'paired', sku: existing.sku };
  }
  const problem = unusableStock(ctx.db, target, variant);
  if (problem !== null) return { ok: false, error: problem };
  const stock = variant.stock_quantity;
  if (chosen && stock !== chosen.stock) {
    return { ok: false, error: `Stok di toko sudah berubah${stock === null ? '' : ` menjadi ${stock}`}. Belum ada yang disimpan, periksa angkanya lagi.` };
  }
  if (stock === null) return { ok: true, result: 'no_stock' };
  const input = { sku: code, name: chosen?.name ?? variantTitle(variant).slice(0, 120), quantity: stock, buffer: 0 };
  const valid = validateSku(input);
  if (!valid.ok) return valid;
  const id = transaction(ctx.db, () => {
    const created = insertSku(ctx, input, variant.refreshed_at, target);
    logActivity(ctx, 'info', `SKU ${code} dibuat dengan stok ${stock} dari ${platformLabel(target.platform)}.`);
    pairVariant(ctx, { ...target, skuId: created }, code, variant);
    return created;
  });
  return { ok: true, result: 'created', sku: code, stock, quantity: getSku(ctx.db, id)!.quantity };
}

/** The shop's stock as last read, or the number sent after that read. */
export function shopStock(db: Db, platform: Platform, shopId: string, v: Pick<VariantRow, 'product_id' | 'variant_id' | 'stock_quantity' | 'refreshed_at'>): number | null {
  return sentSince(db, platform, shopId, v) ?? v.stock_quantity;
}

function sentSince(db: Db, platform: Platform, shopId: string, v: Pick<VariantRow, 'product_id' | 'variant_id' | 'refreshed_at'>): number | null {
  const sent = one<{ payload: string; updated_at: string }>(db, `SELECT payload, updated_at FROM outbox
    WHERE kind = 'stock' AND status = 'sent' AND platform = ? AND shop_id = ? AND product_id = ? AND variant_id = ? ORDER BY updated_at DESC LIMIT 1`,
  platform, shopId, v.product_id, v.variant_id);
  return sent && sent.updated_at > v.refreshed_at ? (JSON.parse(sent.payload) as { quantity: number }).quantity : null;
}

/** Why the last read stock of a variant cannot start a new SKU, or null when it can. A newer product read solves both. */
function unusableStock(db: Db, { platform, shopId }: VariantTarget, v: VariantRow): string | null {
  // Orders from before the first order read never move stock, so one made after the product read would be in neither number.
  const reads = one<{ capabilities: string }>(db, 'SELECT capabilities FROM shops WHERE platform = ? AND shop_id = ?', platform, shopId)?.capabilities.split(',').includes('orders');
  const connectedAt = getSetting(db, `baseline_at:${platform}:${shopId}`);
  if (reads && (getSetting(db, `baseline:${platform}:${shopId}`) !== '1' || (connectedAt !== null && connectedAt > v.refreshed_at))) {
    return 'Pesanan toko ini belum selesai dimuat saat stoknya dibaca. Tunggu pesanan selesai dimuat, muat ulang produk, lalu coba lagi. Kalau tetap tidak bisa, buat SKU di halaman Stok, lalu pasangkan.';
  }
  // Orders counted on the SKU this variant had before stay there, so the number has to be from after them.
  const moved = one(db, `SELECT 1 FROM stock_movements WHERE platform = ? AND shop_id = ? AND item_key = ? AND created_at >= ? LIMIT 1`,
    platform, shopId, itemKey(v.product_id, v.variant_id), v.refreshed_at);
  return moved || sentSince(db, platform, shopId, v) !== null
    ? 'Stok produk ini sudah berubah sejak terakhir dibaca dari toko. Muat ulang produk, lalu coba lagi.' : null;
}

/**
 * Confirms many mappings the seller has reviewed, all in one transaction. One that is no longer possible is left out and
 * counted as refused. Waiting orders are applied after every mapping is in, and each SKU is queued once.
 */
export function confirmMappings(ctx: Ctx, targets: MappingTarget[]): { done: number; refused: number } {
  return transaction(ctx.db, () => {
    const added = new Set<string>();
    const touched = new Set<number>();
    for (const target of targets) {
      if (!checkMapping(ctx.db, target).ok) continue;
      insertMapping(ctx, target);
      added.add(JSON.stringify([target.platform, target.shopId, target.productId, target.variantId]));
      touched.add(target.skuId);
    }
    const orders = new Map<string, { platform: Platform; shop_id: string; order_id: string }>();
    if (added.size > 0) {
      for (const line of all<{ platform: Platform; shop_id: string; order_id: string; product_id: string; variant_id: string }>(ctx.db,
        'SELECT DISTINCT platform, shop_id, order_id, product_id, variant_id FROM order_lines WHERE product_id IS NOT NULL AND variant_id IS NOT NULL')) {
        if (!added.has(JSON.stringify([line.platform, line.shop_id, line.product_id, line.variant_id]))) continue;
        orders.set(JSON.stringify([line.platform, line.shop_id, line.order_id]), line);
      }
    }
    for (const o of orders.values()) {
      for (const skuId of reconcileOrderStock(ctx, o.platform, o.shop_id, o.order_id)) touched.add(skuId);
    }
    for (const skuId of touched) enqueueStockForSku(ctx, skuId);
    if (added.size > 0) logActivity(ctx, 'info', `Impor: ${added.size} produk toko dipasangkan ke SKU.`);
    return { done: added.size, refused: targets.length - added.size };
  });
}

function insertMapping(ctx: Ctx, target: MappingTarget): void {
  run(ctx.db, 'INSERT INTO mappings (platform, shop_id, product_id, variant_id, sku_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    target.platform, target.shopId, target.productId, target.variantId, target.skuId, nowIso(ctx));
}

interface VariantRow { product_id: string; variant_id: string; product_name: string; variant_name: string | null; sku: string | null; stock_quantity: number | null; refreshed_at: string }

const variantTitle = (v: VariantRow) => `${v.product_name}${v.variant_name ? ` (${v.variant_name})` : ''}`;

function checkMapping(db: Db, target: MappingTarget): Result<{ sku: SkuRow; variant: VariantRow }> {
  const sku = getSku(db, target.skuId);
  if (!sku) return { ok: false, error: 'SKU tidak ditemukan.' };
  const checked = checkVariant(db, target);
  return checked.ok ? { ok: true, sku, variant: checked.variant } : checked;
}

/** The variant must be loaded and not paired yet. */
function checkVariant(db: Db, target: VariantTarget): Result<{ variant: VariantRow }> {
  const variant = one<VariantRow>(db,
    'SELECT product_id, variant_id, product_name, variant_name, sku, stock_quantity, refreshed_at FROM variants WHERE platform = ? AND shop_id = ? AND product_id = ? AND variant_id = ?',
    target.platform, target.shopId, target.productId, target.variantId);
  if (!variant) return { ok: false, error: 'Varian belum dimuat. Muat ulang produk toko dulu.' };
  const existing = one<{ sku_id: number }>(db,
    'SELECT sku_id FROM mappings WHERE platform = ? AND shop_id = ? AND product_id = ? AND variant_id = ?',
    target.platform, target.shopId, target.productId, target.variantId);
  if (existing) return { ok: false, error: 'Varian ini sudah dipasangkan ke SKU lain.' };
  return { ok: true, variant };
}

export function removeMapping(ctx: Ctx, target: VariantTarget): Result {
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

function variantRef(platform: Platform, shopId: string, key: string): string {
  return `${platform}|${shopId}|${key}`;
}

/**
 * Brings the stock movements of an order in line with its current state, per product variant: the
 * net counted quantity becomes the ordered quantity while the order is a real one (stockEffect), and zero when
 * it is cancelled or when the item was removed. Only the difference moves stock, so repeating this call, or
 * running it on events that arrive out of order, cannot lower or restore stock twice.
 * A counted item stays with the SKU it was counted on. An item that was already in a stock number from a file or from this
 * shop variant starts from that quantity (a baseline row), so only what changes afterwards moves stock. A change from before
 * the number was true that is heard of later gets a baseline row with the difference, which can be negative. Must run inside
 * a transaction. added names items that this read of the order found for the first time on an order known before.
 * Returns the SKU ids whose stock changed.
 */
export function reconcileOrderStock(ctx: Ctx, platform: Platform, shopId: string, orderId: string, added: ReadonlySet<string> = new Set()): Set<number> {
  const touched = new Set<number>();
  const order = one<OrderState & OrderMoments>(ctx.db,
    'SELECT platform, status, platform_status, created_at, source_updated_at, paid_at FROM orders WHERE platform = ? AND shop_id = ? AND order_id = ?', platform, shopId, orderId);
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

  const items = new Map<string, { ordered: number; listed: number; name: string; mapped: number | null }>();
  for (const line of lines) {
    if (line.product_id === null || line.variant_id === null) continue;
    const key = itemKey(line.product_id, line.variant_id);
    const item = items.get(key) ?? {
      ordered: 0, listed: 0, name: line.name, mapped: mappingFor(ctx.db, platform, shopId, line.product_id, line.variant_id)?.sku_id ?? null,
    };
    item.listed += line.quantity;
    if (active) item.ordered += line.quantity;
    items.set(key, item);
  }
  const counted = new Map<string, { net: number; seq: number; skuId: number | null; started: boolean }>();
  for (const m of all<{ item_key: string; kind: string; seq: number; sku_id: number | null; quantity: number }>(ctx.db,
    'SELECT item_key, kind, seq, sku_id, quantity FROM stock_movements WHERE platform = ? AND shop_id = ? AND order_id = ? ORDER BY id',
    platform, shopId, orderId)) {
    const c = counted.get(m.item_key) ?? { net: 0, seq: 0, skuId: null, started: false };
    if (m.kind === 'baseline') c.started = true;
    c.net += m.kind === 'restore' ? -m.quantity : m.quantity;
    c.seq = Math.max(c.seq, m.seq);
    c.skuId = m.sku_id;
    counted.set(m.item_key, c);
  }

  for (const [key, item] of items) {
    if (counted.has(key) || item.mapped === null) continue;
    const moment = countedMoment(ctx.db, item.mapped, platform, shopId, key)?.sure ?? null;
    if (moment === null || !madeBefore(order, moment)) continue;
    // Put on the order after the number was true, or nobody knows when.
    const addedLater = added.has(key) && !notAfter(order.source_updated_at, moment);
    const net = !addedLater && takenAt(ctx.db, platform, shopId, orderId, active, order.paid_at, moment) ? item.listed : 0;
    insertMovement(ctx, platform, shopId, orderId, key, 'baseline', 0, item.mapped, net);
    counted.set(key, { net, seq: 0, skuId: item.mapped, started: true });
  }

  for (const key of new Set([...items.keys(), ...counted.keys()])) {
    const item = items.get(key);
    const past = counted.get(key) ?? { net: 0, seq: 0, skuId: null, started: false };
    const diff = (item?.ordered ?? 0) - past.net;
    // Unmapped items wait until the SKU is confirmed.
    const skuId = past.net > 0 ? past.skuId : item?.mapped ?? null;
    if (diff === 0 || skuId === null) continue;
    // Heard of only now, but already so when the number was true: that number has it, so the stock stays.
    const moment = past.started ? countedMoment(ctx.db, skuId, platform, shopId, key) : null;
    const limit = moment && (diff > 0 ? moment.sure : moment.latest);
    if (limit && (notAfter(order.source_updated_at, limit) || (!active && cancelledBy(ctx.db, platform, shopId, orderId, limit)))) {
      insertMovement(ctx, platform, shopId, orderId, key, 'baseline', past.seq + 1, skuId, diff);
      continue;
    }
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

/**
 * Platforms may give order times in whole seconds, their clock is not exactly ours, and a product read takes a moment. What
 * happens this close to the read counts the way that leaves less stock: too low is safer than selling goods twice.
 */
const READ_MARGIN_MS = 5000;

/**
 * When the first number of a SKU was true for the orders of this shop variant, or null when it says nothing about them.
 * Goods taken by sure are certainly off a number read from a shop, and goods given back by latest may already be in it.
 */
function countedMoment(db: Db, skuId: number, platform: Platform, shopId: string, key: string): { sure: string; latest: string } | null {
  const { counted_at: at, counted_from: from } = getSku(db, skuId)!;
  if (at === null) return null;
  if (from === null) return { sure: at, latest: at };
  // A number read from one shop variant does not lack the orders of another one.
  if (from !== variantRef(platform, shopId, key)) return null;
  const shifted = (ms: number) => new Date(Date.parse(at) + ms).toISOString();
  return { sure: shifted(-READ_MARGIN_MS), latest: shifted(READ_MARGIN_MS) };
}

const notAfter = (at: string | null, moment: string) => at !== null && Date.parse(at) <= Date.parse(moment);

function cancelledBy(db: Db, platform: Platform, shopId: string, orderId: string, moment: string): boolean {
  return all<{ at: string }>(db,
    "SELECT at FROM order_status_events WHERE platform = ? AND shop_id = ? AND order_id = ? AND status = 'cancelled'", platform, shopId, orderId)
    .some((e) => notAfter(e.at, moment));
}

interface OrderMoments { created_at: string | null; source_updated_at: string | null; paid_at: string | null }

/** Without a creation time, the last update says the order existed by then. */
function madeBefore(order: OrderMoments, moment: string): boolean {
  const at = order.created_at ?? order.source_updated_at;
  return at !== null && Date.parse(at) <= Date.parse(moment);
}

/**
 * Whether an order made before that moment was taking its items then, as far as its recorded statuses tell. A cancellation
 * that came later means it was. A Scalev order can wait as a draft for days, so it needs proof that it was confirmed by then:
 * a recorded status or its payment. Without proof (cash on delivery, first read later) it is taken off now, because a stock
 * number that is too low is safer than one that sells goods twice.
 */
function takenAt(db: Db, platform: Platform, shopId: string, orderId: string, active: boolean, paidAt: string | null, moment: string): boolean {
  const events = all<{ status: string; at: string }>(db,
    'SELECT status, at FROM order_status_events WHERE platform = ? AND shop_id = ? AND order_id = ?', platform, shopId, orderId);
  const before = events.filter((e) => Date.parse(e.at) <= Date.parse(moment)).map((e) => e.status);
  if (before.includes('cancelled')) return false;
  // First seen when it was already cancelled: nobody knows since when, so nothing is given back.
  const seen = active || events.some((e) => e.status !== 'cancelled');
  if (platform !== 'scalev') return seen;
  return before.some((status) => status !== 'other') || (seen && paidAt !== null && Date.parse(paidAt) <= Date.parse(moment));
}

/** True when the order existed before the shop was connected. */
export function stockBaselineExists(db: Db, platform: Platform, shopId: string, orderId: string): boolean {
  return one<{ id: number }>(db,
    "SELECT id FROM stock_movements WHERE platform = ? AND shop_id = ? AND order_id = ? AND kind = 'baseline' AND item_key = ''",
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

export function validateSku(input: SkuInput): Result {
  const sku = input.sku.trim();
  if (sku.length < 1 || sku.length > 64) return { ok: false, error: 'SKU wajib diisi, maksimal 64 karakter.' };
  if (input.name.trim().length < 1 || input.name.trim().length > 120) return { ok: false, error: 'Nama wajib diisi, maksimal 120 karakter.' };
  if (!Number.isInteger(input.quantity) || Math.abs(input.quantity) > MAX_QTY) return { ok: false, error: 'Stok harus bilangan bulat.' };
  if (!Number.isInteger(input.buffer) || input.buffer < 0 || input.buffer > MAX_QTY) return { ok: false, error: 'Buffer harus bilangan bulat 0 atau lebih.' };
  return { ok: true };
}
