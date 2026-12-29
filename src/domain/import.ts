import { all, getSetting, transaction, type Db } from '../db.ts';
import type { Platform } from '../cuan/types.ts';
import type { Ctx } from './context.ts';
import { logActivity, normalizeSku } from './context.ts';
import { MAX_AMOUNT, writeSkuCost } from './costs.ts';
import { dayOf, dayText } from './reports/scope.ts';
import { confirmMappings, insertSku, listMappings, listSkus, validateSku, type MappingTarget, type Result } from './stock.ts';

/**
 * SKUs, stock, cost prices and product pairs from a file of another application. The browser reads the file and sends the
 * chosen columns; every decision is made here. A check and the save after it use the same plan, so the seller sees what
 * will happen. Existing SKUs keep their stock: an old file must not undo sales that were counted here.
 */

export const MAX_ROWS = 20_000;
const MAX_TEXT = 300;
const NAME_LENGTH = 120;

type Cell = string | number | null;
type Duplicates = 'sum' | 'first';

export interface SkuPlanRow {
  row: number;
  sku: string;
  name: string;
  quantity: number | null;
  buffer: number;
  cost: number | null;
  /** create: new SKU. cost: known SKU that only gets its first cost price. same: nothing to do. error: left out, see note. */
  result: 'create' | 'cost' | 'same' | 'error';
  note: string | null;
}
export interface SkuPlan {
  rows: SkuPlanRow[];
  counts: { create: number; cost: number; same: number; error: number };
  /** New SKUs on more than one row. The seller has to say what that means before anything is saved. */
  duplicates: number;
  /** Every stock number looks like "5.000" and is read as thousands. */
  unclearStock: boolean;
  /** Shops where orders between the file and the connection are missing from both the file and the ledger. */
  gaps: Array<{ platform: Platform; shopId: string }>;
}

/** Excel cuts long codes to 15 digits and may write them as 1.72938E+18. The real code cannot be told from that. */
const CUT_CODE = /^\d([.,]\d+)?e\+\d+$/i;
const CUT_NOTE = 'Kode ini terpotong oleh Excel. Ubah format kolomnya menjadi Teks, isi lagi kode yang lengkap, lalu impor ulang.';
const MAX_NUMBER = 40;

/** "1.250", "1,250", "Rp 12.500,50" and real numbers. null: empty. NaN: not a number. With threeDecimals, "5.000" is 5. */
export function readNumber(cell: Cell, threeDecimals = false): number | null {
  if (cell === null || typeof cell === 'number') return cell;
  if (cell.length > MAX_NUMBER) return Number.NaN;
  const text = cell.replace(/^\s*(rp|idr)\.?/i, '').replace(/\s/g, '').replace(/,-$/, '');
  if (text === '' || text === '-') return null;
  if (!/^-?[\d.,]*\d[\d.,]*$/.test(text)) return Number.NaN;
  const last = Math.max(text.lastIndexOf('.'), text.lastIndexOf(','));
  if (last === -1) return Number(text);
  const mark = text[last]!;
  const other = mark === '.' ? ',' : '.';
  // One kind of mark, in groups of three, separates thousands. Otherwise the last mark is the decimal one.
  if (!threeDecimals && !text.includes(other) && new RegExp(`^-?[1-9]\\d{0,2}(\\${mark}\\d{3})+$`).test(text)) return Number(text.replaceAll(mark, ''));
  const whole = text.slice(0, last).replaceAll(other, '');
  return whole.includes(mark) ? Number.NaN : Number(`${whole}.${text.slice(last + 1)}`);
}

/**
 * Some applications write every number with three decimals. "0.500", "1250.000" or "1,250.000" anywhere in the column proves
 * it. When every number looks like "5.000", nothing in the file tells 5 from 5000, and the seller has to look.
 */
function notationOf(cells: Cell[]): 'plain' | 'decimals' | 'unclear' {
  const texts = cells.filter((c): c is string => typeof c === 'string' && c.trim() !== '')
    .map((c) => c.slice(0, MAX_NUMBER).replace(/^\s*(rp|idr)\.?/i, '').trim());
  if (texts.some((t) => /^-?(0|\d{4,})[.,]\d{3}$|^-?\d{1,3}(,\d{3})+\.\d{3}$|^-?\d{1,3}(\.\d{3})+,\d{3}$/.test(t))) return 'decimals';
  return texts.length > 0 && texts.every((t) => /^-?\d{1,3}[.,]\d{3}$/.test(t)) ? 'unclear' : 'plain';
}

export function checkSkus(ctx: Ctx, body: Record<string, unknown>): Result<{ plan: SkuPlan }> {
  const input = readSkuInput(ctx, body);
  return input.ok ? { ok: true, plan: planSkus(ctx, input) } : input;
}

export function applySkus(ctx: Ctx, body: Record<string, unknown>): Result<{ created: number; costs: number }> {
  const input = readSkuInput(ctx, body);
  if (!input.ok) return input;
  return transaction(ctx.db, (): Result<{ created: number; costs: number }> => {
    const plan = planSkus(ctx, input);
    if (plan.duplicates > 0 && input.duplicates === null) return { ok: false, error: 'Ada SKU di beberapa baris. Pilih dulu cara menghitungnya.' };
    if (plan.counts.create + plan.counts.cost === 0) return { ok: false, error: 'Tidak ada data baru untuk disimpan.' };
    const known = new Map(listSkus(ctx.db).map((s) => [normalizeSku(s.sku), s.id]));
    const from = dayText(dayOf(Date.parse(input.countedAt) / 1000));
    let created = 0;
    let costs = 0;
    for (const row of plan.rows) {
      if (row.result !== 'create' && row.result !== 'cost') continue;
      let skuId = known.get(normalizeSku(row.sku));
      if (row.result === 'create') {
        skuId = insertSku(ctx, { sku: row.sku, name: row.name, quantity: row.quantity!, buffer: row.buffer }, input.countedAt);
        created++;
      }
      if (row.cost !== null && skuId !== undefined) {
        writeSkuCost(ctx, { skuId, amount: row.cost, from });
        costs++;
      }
    }
    logActivity(ctx, 'info', `Impor: ${created} SKU dibuat dan ${costs} harga modal disimpan.`);
    return { ok: true, created, costs };
  });
}

interface SkuFileRow { row: number; sku: string; name: string; quantity: Cell; buffer: Cell; cost: Cell }
interface SkuInputFile { rows: SkuFileRow[]; countedAt: string; duplicates: Duplicates | null }

function readSkuInput(ctx: Ctx, body: Record<string, unknown>): Result<SkuInputFile> {
  const rows = readRows(body.rows);
  if (!rows.ok) return rows;
  const at = typeof body.countedAt === 'string' ? Date.parse(body.countedAt) : Number.NaN;
  const now = ctx.clock().getTime();
  // The browser's clock may be a little ahead of the server's.
  if (Number.isNaN(at) || at > now + 5 * 60_000) return { ok: false, error: 'Waktu ekspor file tidak benar. Isi waktu yang sudah lewat.' };
  return {
    ok: true,
    countedAt: new Date(Math.min(at, now)).toISOString(),
    duplicates: body.duplicates === 'sum' || body.duplicates === 'first' ? body.duplicates : null,
    rows: rows.rows.map((r) => ({
      row: r.row, sku: textOf(r.cells.sku), name: textOf(r.cells.name),
      quantity: cellOf(r.cells.quantity), buffer: cellOf(r.cells.buffer), cost: cellOf(r.cells.cost),
    })),
  };
}

function planSkus(ctx: Ctx, input: SkuInputFile): SkuPlan {
  const known = new Map(listSkus(ctx.db).map((s) => [normalizeSku(s.sku), s]));
  const priced = new Set(all<{ sku_id: number }>(ctx.db, 'SELECT DISTINCT sku_id FROM sku_costs').map((r) => r.sku_id));
  const groups = new Map<string, SkuFileRow[]>();
  const rows: SkuPlanRow[] = [];
  for (const r of input.rows) {
    if (r.sku === '') {
      rows.push({ row: r.row, sku: '', name: r.name, quantity: null, buffer: 0, cost: null, result: 'error', note: 'SKU kosong.' });
      continue;
    }
    const key = normalizeSku(r.sku);
    const group = groups.get(key);
    if (group) group.push(r);
    else groups.set(key, [r]);
  }

  // Stock and buffer are both pieces, so one proves it for the other. Cost prices are judged by their own column: a file with
  // "5.000" pieces can still hold "25.000" rupiah.
  const notation = notationOf(input.rows.flatMap((r) => [r.quantity, r.buffer]));
  const costDecimals = notationOf(input.rows.map((r) => r.cost)) === 'decimals';
  let duplicates = 0;
  for (const [key, group] of groups) {
    const first = group[0]!;
    const quantities = group.map((r) => readNumber(r.quantity, notation === 'decimals'));
    const costs = group.map((r) => readNumber(r.cost, costDecimals));
    const buffers = group.map((r) => readNumber(r.buffer, notation === 'decimals'));
    const sum = (values: Array<number | null>) => values.reduce<number>((total, v) => total + (v ?? 0), 0);
    // A warehouse without a number makes the total unknown. An empty buffer only means that none was set there.
    const quantity = input.duplicates !== 'sum' ? quantities[0] ?? null : quantities.includes(null) ? null : sum(quantities);
    // Applications write 0 for a cost price that was never filled in. A cost of 0 would look like pure profit.
    const cost = costs.find((c) => c !== null && c !== 0) ?? null;
    const name = (group.find((r) => r.name !== '')?.name ?? first.sku).slice(0, NAME_LENGTH).trim();
    const planned: SkuPlanRow = { row: first.row, sku: first.sku, name, quantity, buffer: input.duplicates === 'sum' ? sum(buffers) : buffers[0] ?? 0, cost, result: 'error', note: null };
    rows.push(planned);

    if (CUT_CODE.test(planned.sku)) {
      planned.note = CUT_NOTE;
      continue;
    }
    if (cost !== null && !(cost >= 0 && cost <= MAX_AMOUNT)) {
      planned.cost = null;
      planned.note = 'Harga modal bukan angka yang benar.';
      continue;
    }
    const existing = known.get(key);
    if (existing) {
      planned.name = existing.name;
      // The number in the file is not used, so it is not shown as if it were.
      planned.quantity = null;
      planned.buffer = 0;
      planned.result = cost !== null && !priced.has(existing.id) ? 'cost' : 'same';
      planned.note = planned.result === 'cost' ? `Stoknya tetap ${existing.quantity}, hanya harga modal yang ditambahkan.` : `Tidak ada yang diubah. Stoknya tetap ${existing.quantity}.`;
      continue;
    }
    if (group.length > 1) duplicates++;
    if (quantity === null) {
      planned.note = 'Stok kosong, jadi SKU baru tidak dibuat.';
      continue;
    }
    if (Number.isNaN(quantity) || Number.isNaN(planned.buffer)) {
      if (Number.isNaN(quantity)) planned.quantity = null;
      if (Number.isNaN(planned.buffer)) planned.buffer = 0;
      planned.note = 'Stok atau cadangan bukan angka.';
      continue;
    }
    const valid = validateSku({ sku: planned.sku, name, quantity, buffer: planned.buffer });
    if (valid.ok) planned.result = 'create';
    else planned.note = valid.error;
  }

  rows.sort((a, b) => a.row - b.row);
  const counts = { create: 0, cost: 0, same: 0, error: 0 };
  for (const r of rows) counts[r.result]++;
  return { rows, counts, duplicates, unclearStock: notation === 'unclear' && counts.create > 0, gaps: counts.create > 0 ? gapsSince(ctx.db, input.countedAt) : [] };
}

/** Shops first read after the stock was counted: orders in between are in neither number. */
function gapsSince(db: Db, countedAt: string): SkuPlan['gaps'] {
  return all<{ platform: Platform; shop_id: string }>(db,
    "SELECT platform, shop_id FROM shops WHERE ',' || capabilities || ',' LIKE '%,orders,%' ORDER BY platform, shop_id")
    .filter((s) => {
      const connectedAt = getSetting(db, `baseline_at:${s.platform}:${s.shop_id}`);
      // Shops connected by the first version have no recorded moment; they were read long ago.
      return connectedAt !== null ? Date.parse(connectedAt) > Date.parse(countedAt) : getSetting(db, `baseline:${s.platform}:${s.shop_id}`) !== '1';
    })
    .map((s) => ({ platform: s.platform, shopId: s.shop_id }));
}

// ---- product pairs ----------------------------------------------------------

export interface Pair extends MappingTarget {
  row: number;
  sku: string;
  productName: string;
  variantName: string | null;
  variantSku: string | null;
}
export interface PairPlan {
  pairs: Pair[];
  /** Rows whose products are paired to that same SKU already. */
  already: number;
  problems: Array<{ row: number; label: string; note: string }>;
}

interface VariantRow { platform: Platform; shop_id: string; product_id: string; variant_id: string; product_name: string; variant_name: string | null; sku: string | null }

/** Finds the shop products each row is about. Nothing is paired here: the seller reviews the list first. */
export function checkPairs(ctx: Ctx, body: Record<string, unknown>): Result<{ plan: PairPlan }> {
  const read = readRows(body.rows);
  if (!read.ok) return read;
  const skus = new Map(listSkus(ctx.db).map((s) => [normalizeSku(s.sku), s]));
  const idOf = (v: { platform: string; shop_id: string; product_id: string; variant_id: string }) => JSON.stringify([v.platform, v.shop_id, v.product_id, v.variant_id]);
  const mapped = new Map(listMappings(ctx.db).map((m) => [idOf(m), m]));
  const byProduct = new Map<string, VariantRow[]>();
  const bySku = new Map<string, VariantRow[]>();
  const put = (map: Map<string, VariantRow[]>, key: string, v: VariantRow) => { const list = map.get(key); if (list) list.push(v); else map.set(key, [v]); };
  for (const v of all<VariantRow>(ctx.db, 'SELECT platform, shop_id, product_id, variant_id, product_name, variant_name, sku FROM variants ORDER BY platform, shop_id, product_id, variant_id')) {
    put(byProduct, v.product_id, v);
    if (v.sku !== null && v.sku.trim() !== '') put(bySku, normalizeSku(v.sku), v);
  }

  const plan: PairPlan = { pairs: [], already: 0, problems: [] };
  const found = new Map<string, Pair>();
  const conflicts = new Set<string>();
  for (const { row, cells } of read.rows) {
    const skuText = textOf(cells.sku);
    const shopSku = textOf(cells.shopSku);
    const productId = textOf(cells.productId);
    const variantId = textOf(cells.variantId);
    const label = shopSku || [productId, variantId].filter(Boolean).join(' / ') || '-';
    const problem = (note: string) => { plan.problems.push({ row, label, note }); };
    if (skuText === '') { problem('SKU stok kosong.'); continue; }
    if ([skuText, shopSku, productId, variantId].some((code) => CUT_CODE.test(code))) { problem(CUT_NOTE); continue; }
    if (shopSku === '' && productId === '') { problem('SKU toko dan ID produk kosong.'); continue; }
    const sku = skus.get(normalizeSku(skuText));
    if (!sku) { problem(`SKU stok ${skuText} belum ada. Impor SKU dan stok dulu.`); continue; }

    const inShop = (v: VariantRow) => (textOf(cells.platform) === '' || v.platform === cells.platform) && (textOf(cells.shopId) === '' || v.shop_id === textOf(cells.shopId));
    const sameText = (v: VariantRow) => shopSku !== '' && v.sku !== null && normalizeSku(v.sku) === normalizeSku(shopSku);
    let matches: VariantRow[] = [];
    if (productId !== '') {
      matches = (byProduct.get(productId) ?? []).filter((v) => inShop(v) && (variantId === '' || v.variant_id === variantId));
      if (matches.length > 1 && matches.some(sameText)) matches = matches.filter(sameText);
      if (matches.length > 1) { problem('Produk ini punya beberapa varian. Tambahkan ID varian atau SKU toko.'); continue; }
    }
    // One SKU text can be on several listings of a shop; they are the same goods, and the seller still reviews each.
    if (matches.length === 0 && shopSku !== '') matches = (bySku.get(normalizeSku(shopSku)) ?? []).filter(inShop);
    if (matches.length === 0) { problem('Tidak ditemukan di produk toko yang sudah dimuat.'); continue; }

    let same = true;
    for (const v of matches) {
      const id = idOf(v);
      const current = mapped.get(id);
      if (current) {
        if (current.sku_id !== sku.id) { same = false; problem(`${v.product_name} sudah dipasangkan ke SKU ${current.sku}. Tidak diubah.`); }
        continue;
      }
      same = false;
      const earlier = found.get(id);
      if (earlier) {
        if (earlier.skuId !== sku.id) { conflicts.add(id); problem(`${v.product_name} ditulis untuk dua SKU: ${earlier.sku} (baris ${earlier.row}) dan ${sku.sku}. Pilih satu di file.`); }
        continue;
      }
      found.set(id, {
        row, skuId: sku.id, sku: sku.sku, platform: v.platform, shopId: v.shop_id, productId: v.product_id, variantId: v.variant_id,
        productName: v.product_name, variantName: v.variant_name, variantSku: v.sku,
      });
    }
    if (same) plan.already++;
  }
  plan.pairs = [...found].filter(([id]) => !conflicts.has(id)).map(([, pair]) => pair);
  return { ok: true, plan };
}

/** Saves exactly the pairs the seller left ticked. */
export function applyPairs(ctx: Ctx, body: Record<string, unknown>): Result<{ done: number; refused: number }> {
  const bad = { ok: false, error: 'Data pasangan tidak lengkap.' } as const;
  if (!Array.isArray(body.pairs) || body.pairs.length === 0 || body.pairs.length > MAX_ROWS) return bad;
  const targets: MappingTarget[] = [];
  for (const p of body.pairs as unknown[]) {
    if (p === null || typeof p !== 'object') return bad;
    const { platform, shopId, productId, variantId, skuId } = p as Record<string, unknown>;
    if (typeof platform !== 'string' || typeof shopId !== 'string' || typeof productId !== 'string' || typeof variantId !== 'string' || !Number.isSafeInteger(skuId)) return bad;
    targets.push({ platform: platform as Platform, shopId, productId, variantId, skuId: skuId as number });
  }
  return { ok: true, ...confirmMappings(ctx, targets) };
}

// ---- helpers ----------------------------------------------------------------

function readRows(value: unknown): Result<{ rows: Array<{ row: number; cells: Record<string, unknown> }> }> {
  if (!Array.isArray(value) || value.length === 0) return { ok: false, error: 'File ini tidak berisi baris data.' };
  if (value.length > MAX_ROWS) return { ok: false, error: `Maksimal ${new Intl.NumberFormat('id-ID').format(MAX_ROWS)} baris sekali impor. Bagi filenya dulu.` };
  const rows: Array<{ row: number; cells: Record<string, unknown> }> = [];
  for (const item of value as unknown[]) {
    if (item === null || typeof item !== 'object' || !Number.isSafeInteger((item as { row?: unknown }).row)) return { ok: false, error: 'Data file tidak terbaca.' };
    rows.push({ row: (item as { row: number }).row, cells: item as Record<string, unknown> });
  }
  return { ok: true, rows };
}

function cellOf(value: unknown): Cell {
  return typeof value === 'number' || typeof value === 'string' ? value : null;
}

function textOf(value: unknown): string {
  return typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim().slice(0, MAX_TEXT) : '';
}
