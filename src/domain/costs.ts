import { all, one, run, type Db } from '../db.ts';
import type { Platform } from '../cuan/types.ts';
import type { Ctx } from './context.ts';
import { logActivity, nowIso, platformLabel } from './context.ts';
import type { CostsData, ExpenseCategory } from './report-types.ts';
import { dayText, parseDay, reportShops, todayOf } from './reports/scope.ts';
import { getSku, listSkus, type Result } from './stock.ts';

/** What the seller writes down: cost prices, expenses and an estimate of platform fees. Nothing here reaches a shop. */

export const MAX_AMOUNT = 1e12;
const MAX_NOTE = 200;
const EXPENSES_SHOWN = 200;
export const EXPENSE_CATEGORIES: ExpenseCategory[] = ['ads', 'packaging', 'salary', 'rent', 'shipping', 'other'];

export interface CostStep { id: number; amount: number; day: number }

/** Every cost price by SKU, oldest first. */
export function costSteps(db: Db): Map<number, CostStep[]> {
  const steps = new Map<number, CostStep[]>();
  for (const row of all<{ id: number; sku_id: number; amount: number; valid_from: string }>(db,
    'SELECT id, sku_id, amount, valid_from FROM sku_costs ORDER BY sku_id, valid_from')) {
    const day = parseDay(row.valid_from);
    if (day === null) continue;
    const list = steps.get(row.sku_id);
    if (list) list.push({ id: row.id, amount: row.amount, day });
    else steps.set(row.sku_id, [{ id: row.id, amount: row.amount, day }]);
  }
  return steps;
}

/**
 * The cost price of one piece on a day: the newest one that had started by then. A day before the first
 * cost price uses that first one, because a seller who starts writing costs today would otherwise see no
 * profit for anything sold earlier. backdated tells that this happened, so the result is called an estimate.
 */
export function costOn(steps: CostStep[] | undefined, day: number): { amount: number; backdated: boolean } | null {
  const first = steps?.[0];
  if (!steps || !first) return null;
  let found: CostStep | null = null;
  for (const step of steps) {
    if (step.day > day) break;
    found = step;
  }
  return found ? { amount: found.amount, backdated: false } : { amount: first.amount, backdated: true };
}

export function costsData(ctx: Ctx): CostsData {
  const today = todayOf(ctx);
  const steps = costSteps(ctx.db);
  const rates = all<{ platform: string; shop_id: string; percent: number }>(ctx.db, 'SELECT platform, shop_id, percent FROM fee_rates');
  return {
    today: dayText(today),
    skus: listSkus(ctx.db).map((s) => {
      const costs = steps.get(s.id);
      return {
        id: s.id, sku: s.sku, name: s.name,
        costs: (costs ?? []).map((c) => ({ id: c.id, amount: c.amount, from: dayText(c.day) })).reverse(),
        current: costOn(costs, today)?.amount ?? null,
      };
    }),
    expenses: all<{ id: number; date: string; category: ExpenseCategory; amount: number; note: string | null; platform: Platform | null; shop_id: string | null }>(ctx.db,
      'SELECT id, date, category, amount, note, platform, shop_id FROM expenses ORDER BY date DESC, id DESC LIMIT ?', EXPENSES_SHOWN).map((e) => ({
      id: e.id, date: e.date, category: e.category, amount: e.amount, note: e.note,
      shop: e.platform !== null && e.shop_id !== null ? { platform: e.platform, shopId: e.shop_id } : null,
    })),
    fees: reportShops(ctx.db).map((s) => ({
      platform: s.platform, shopId: s.shopId, name: s.name,
      percent: rates.find((r) => r.platform === s.platform && r.shop_id === s.shopId)?.percent ?? null,
      actual: s.caps.has('finance'),
    })),
  };
}

/** Saves the cost price of a SKU from a date on. The same SKU and date is replaced. */
export function setSkuCost(ctx: Ctx, input: { skuId: number; amount: number; from: string }): Result {
  const sku = getSku(ctx.db, input.skuId);
  if (!sku) return { ok: false, error: 'SKU tidak ditemukan.' };
  if (!Number.isFinite(input.amount) || input.amount < 0 || input.amount > MAX_AMOUNT) return { ok: false, error: 'Harga modal harus angka 0 atau lebih.' };
  const bad = dateProblem(ctx, input.from);
  if (bad) return { ok: false, error: bad };
  writeSkuCost(ctx, input);
  logActivity(ctx, 'info', `Harga modal ${sku.sku} disimpan, berlaku mulai ${input.from}.`);
  return { ok: true };
}

/** Stores a checked cost price. */
export function writeSkuCost(ctx: Ctx, input: { skuId: number; amount: number; from: string }): void {
  run(ctx.db, `INSERT INTO sku_costs (sku_id, amount, valid_from, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (sku_id, valid_from) DO UPDATE SET amount = excluded.amount, created_at = excluded.created_at`,
  input.skuId, input.amount, input.from, nowIso(ctx));
}

/** False when there is no such row. */
export function removeSkuCost(ctx: Ctx, id: number): boolean {
  const row = one<{ sku: string; valid_from: string }>(ctx.db,
    'SELECT s.sku, c.valid_from FROM sku_costs c JOIN skus s ON s.id = c.sku_id WHERE c.id = ?', id);
  if (!row) return false;
  run(ctx.db, 'DELETE FROM sku_costs WHERE id = ?', id);
  logActivity(ctx, 'info', `Harga modal ${row.sku} mulai ${row.valid_from} dihapus.`);
  return true;
}

/** shop null: a cost of the whole business. The caller has checked that a given shop is connected here. */
export function addExpense(ctx: Ctx, input: { date: string; category: string; amount: number; note: string; shop: { platform: Platform; shopId: string } | null }): Result<{ id: number }> {
  const bad = dateProblem(ctx, input.date);
  if (bad) return { ok: false, error: bad };
  const category = EXPENSE_CATEGORIES.find((c) => c === input.category);
  if (!category) return { ok: false, error: 'Pilih jenis biaya.' };
  if (!Number.isFinite(input.amount) || input.amount <= 0 || input.amount > MAX_AMOUNT) return { ok: false, error: 'Jumlah biaya harus angka lebih dari 0.' };
  const note = input.note.trim();
  if (note.length > MAX_NOTE) return { ok: false, error: `Catatan maksimal ${MAX_NOTE} karakter.` };
  const row = one<{ id: number }>(ctx.db, `INSERT INTO expenses (date, category, amount, note, platform, shop_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
  input.date, category, input.amount, note || null, input.shop?.platform ?? null, input.shop?.shopId ?? null, nowIso(ctx));
  logActivity(ctx, 'info', `Biaya tanggal ${input.date} dicatat.`);
  return { ok: true, id: row!.id };
}

export function removeExpense(ctx: Ctx, id: number): boolean {
  const row = one<{ date: string }>(ctx.db, 'SELECT date FROM expenses WHERE id = ?', id);
  if (!row) return false;
  run(ctx.db, 'DELETE FROM expenses WHERE id = ?', id);
  logActivity(ctx, 'info', `Biaya tanggal ${row.date} dihapus.`);
  return true;
}

/** percent null removes the estimate of this shop. */
export function setFeeRate(ctx: Ctx, platform: Platform, shopId: string, percent: number | null): Result {
  if (percent === null) {
    run(ctx.db, 'DELETE FROM fee_rates WHERE platform = ? AND shop_id = ?', platform, shopId);
    logActivity(ctx, 'info', `Perkiraan biaya platform ${platformLabel(platform)} (${shopId}) dihapus.`);
    return { ok: true };
  }
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) return { ok: false, error: 'Persen harus angka 0 sampai 100.' };
  run(ctx.db, `INSERT INTO fee_rates (platform, shop_id, percent) VALUES (?, ?, ?)
    ON CONFLICT (platform, shop_id) DO UPDATE SET percent = excluded.percent`, platform, shopId, percent);
  logActivity(ctx, 'info', `Perkiraan biaya platform ${platformLabel(platform)} (${shopId}) disimpan.`);
  return { ok: true };
}

function dateProblem(ctx: Ctx, value: string): string | null {
  const day = parseDay(value);
  if (day === null) return 'Tanggal tidak benar.';
  return day > todayOf(ctx) + 365 ? 'Tanggal paling jauh satu tahun dari sekarang.' : null;
}
