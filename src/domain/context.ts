import type { Db } from '../db.ts';
import { all, run } from '../db.ts';
import type { CuanApi } from '../cuan/api.ts';
import type { Platform } from '../cuan/types.ts';

export interface Ctx {
  db: Db;
  api: CuanApi;
  clock: () => Date;
  demo: boolean;
  /** Full webhook address registered with Cuan Insight, or null when webhooks are off. */
  webhookUrl: string | null;
  /** Scopes with a sync in progress in this process. */
  busy: Set<string>;
  /** The running outbox dispatch, if any. */
  dispatching: Promise<void> | null;
}

export function nowIso(ctx: Ctx): string {
  return ctx.clock().toISOString();
}

export type ActivityLevel = 'info' | 'ok' | 'warn' | 'error';

/** One line of the activity log. Never pass tokens, keys or buyer data here. */
export function logActivity(ctx: Ctx, level: ActivityLevel, message: string): void {
  run(ctx.db, 'INSERT INTO activity (at, level, message) VALUES (?, ?, ?)', nowIso(ctx), level, message.slice(0, 500));
}

export function recentActivity(ctx: Ctx, limit: number) {
  return all<{ id: number; at: string; level: ActivityLevel; message: string }>(
    ctx.db, 'SELECT id, at, level, message FROM activity ORDER BY id DESC LIMIT ?', limit,
  );
}

export function platformLabel(platform: Platform): string {
  return platform === 'shopee' ? 'Shopee' : platform === 'tiktok_shop' ? 'TikTok Shop' : 'Scalev';
}

/** Normalises SKU text for suggestions only. Mappings always need the seller's confirmation. */
export function normalizeSku(value: string): string {
  return value.trim().toUpperCase();
}
