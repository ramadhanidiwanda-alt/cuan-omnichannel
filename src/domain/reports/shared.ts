import type { Db } from '../../db.ts';
import { getSyncState } from '../sync.ts';
import type { SyncState } from '../report-types.ts';
import type { Range, ReportShop } from './scope.ts';

/** Whole cents, so sums of decimal prices show no rounding noise. */
export const money = (value: number): number => Math.round(value * 100) / 100 || 0;
export const inRange = (day: number, range: Range): boolean => day >= range.from && day <= range.to;
export const refOf = (s: ReportShop) => ({ platform: s.platform, shopId: s.shopId, name: s.name });
export const eachDay = <T>(range: Range, make: (day: number) => T): T[] => Array.from({ length: range.days }, (_, i) => make(range.from + i));

/** One state for the reads of several shops: failed when one failed, and as old as the oldest. */
export function syncOf(db: Db, scopes: string[], describe: (code: string | null) => string): SyncState {
  const states = scopes.map((scope) => getSyncState(db, scope));
  const failed = states.find((s) => s?.state === 'failed');
  const state = failed ? 'failed' : states.some((s) => s?.state === 'running') ? 'running'
    : states.length > 0 && states.every((s) => s?.state === 'ok') ? 'ok' : states.some((s) => s) ? 'idle' : null;
  const reads = states.map((s) => s?.last_ok_at ?? null);
  const complete = reads.filter((at) => at !== null);
  return {
    state,
    lastOkAt: complete.length > 0 && complete.length === reads.length ? complete.sort()[0]! : null,
    error: failed ? { code: failed.error_code, message: describe(failed.error_code) } : null,
  };
}
