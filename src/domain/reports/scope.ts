import type { Db } from '../../db.ts';
import type { Platform } from '../../cuan/types.ts';
import type { Ctx } from '../context.ts';
import { listShops } from '../sync.ts';
import type { Period } from '../report-types.ts';

/** Days are counted as whole numbers since 1970-01-01 in WIB. That keeps every comparison free of text formats. */
export const WIB = 7 * 3600;
const DAY = 86_400;
const MAX_DAYS = 366;
const DEFAULT_DAYS = 30;

export interface ReportShop { platform: Platform; shopId: string; name: string | null; caps: Set<string> }

/** The days of a period as day numbers, both included. */
export interface Range { from: number; to: number; days: number }

export interface Scope {
  range: Range;
  previous: Range;
  /** The chosen shops, always in the order (platform, shop_id): chart colours follow the position. */
  shops: ReportShop[];
  /** For the speed of master stock: every Shopee shop or every other shop, whichever side the chosen shops are on. */
  stockShops: ReportShop[];
  /** The side stockShops covers, or null when no connected shop is left out of it. */
  part: 'shopee' | 'other' | null;
  /** True when connected shops are left out. */
  filtered: boolean;
  /** Unix seconds and the WIB day of this moment. */
  now: number;
  today: number;
}

export type ScopeResult = { ok: true; scope: Scope } | { ok: false; status: 400 | 404; error: string };

export function dayOf(unixSeconds: number): number {
  return Math.floor((unixSeconds + WIB) / DAY);
}

export function dayText(day: number): string {
  return new Date(day * DAY * 1000).toISOString().slice(0, 10);
}

/** The day number of a real calendar date, or null. 2026-02-30 is not a date. */
export function parseDay(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const ms = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value) return null;
  return ms / 1000 / DAY;
}

/** Monday is 0. Day 0 was a Thursday. */
export function weekday(day: number): number {
  return (((day + 3) % 7) + 7) % 7;
}

export function todayOf(ctx: Ctx): number {
  return dayOf(Math.floor(ctx.clock().getTime() / 1000));
}

export function reportShops(db: Db): ReportShop[] {
  return listShops(db).map((s) => ({
    platform: s.platform, shopId: s.shop_id, name: s.label, caps: new Set(s.capabilities.split(',').filter(Boolean)),
  }));
}

/**
 * Shopee's terms do not allow its data to be shown mixed with other data, so a report holds Shopee shops or
 * other shops, never both. This is refused here and not only hidden on the page.
 */
const GROUPS: Record<'shopee' | 'other', (shop: ReportShop) => boolean> = {
  shopee: (s) => s.platform === 'shopee',
  other: (s) => s.platform !== 'shopee',
};

/** Reads from, to, and shop or group of a report address. */
export function parseScope(ctx: Ctx, query: URLSearchParams): ScopeResult {
  const no = (error: string, status: 400 | 404 = 400): ScopeResult => ({ ok: false, status, error });
  const now = Math.floor(ctx.clock().getTime() / 1000);
  const today = dayOf(now);
  const fromText = query.get('from') ?? '';
  const toText = query.get('to') ?? '';
  const to = toText === '' ? today : parseDay(toText);
  if (to === null) return no('Tanggal akhir tidak benar.');
  const from = fromText === '' ? to - DEFAULT_DAYS + 1 : parseDay(fromText);
  if (from === null) return no('Tanggal awal tidak benar.');
  if (from > to) return no('Tanggal awal harus sebelum tanggal akhir.');
  if (to > today) return no('Tanggal akhir tidak boleh setelah hari ini.');
  const days = to - from + 1;
  if (days > MAX_DAYS) return no(`Rentang tanggal paling lama ${MAX_DAYS} hari.`);

  const allShops = reportShops(ctx.db);
  const wanted = query.get('shop') ?? '';
  const group = query.get('group') ?? '';
  const mixed = allShops.some(GROUPS.shopee) && allShops.some(GROUPS.other);
  let shops = allShops;
  if (wanted !== '') {
    // A shop ID may hold a colon, so only the first one separates.
    const match = /^([a-z_]+):([A-Za-z0-9._:-]{1,120})$/.exec(wanted);
    if (!match) return no('Pilihan toko tidak benar.');
    shops = allShops.filter((s) => s.platform === match[1] && s.shopId === match[2]);
    if (shops.length === 0) return no('Toko tidak ditemukan.', 404);
  } else if (group !== '') {
    if (group !== 'shopee' && group !== 'other') return no('Pilihan toko tidak benar.');
    shops = allShops.filter(GROUPS[group]);
  } else if (mixed) {
    return no('Pilih toko dulu. Data Shopee tidak digabung dengan platform lain.');
  }
  // With both sides connected, the checks above leave shops of one side only.
  const part = !mixed ? null : shops.some(GROUPS.shopee) ? 'shopee' : 'other';
  const stockShops = part ? allShops.filter(GROUPS[part]) : allShops;
  return {
    ok: true,
    scope: { range: { from, to, days }, previous: { from: from - days, to: from - 1, days }, shops, stockShops, part, filtered: shops.length < allShops.length, now, today },
  };
}

export function periodView(range: Range): Period {
  return { from: dayText(range.from), to: dayText(range.to), days: range.days };
}

/** Condition that keeps the rows of these shops. Without shops it keeps nothing. */
export function shopFilter(alias: string, shops: ReportShop[]): { sql: string; params: string[] } {
  if (shops.length === 0) return { sql: '0', params: [] };
  return {
    sql: `(${alias}.platform, ${alias}.shop_id) IN (VALUES ${shops.map(() => '(?, ?)').join(', ')})`,
    params: shops.flatMap((s) => [s.platform, s.shopId]),
  };
}

export function shopKey(platform: string, shopId: string): string {
  return `${platform}|${shopId}`;
}
