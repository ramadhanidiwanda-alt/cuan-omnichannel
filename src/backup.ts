import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import type { Ctx } from './domain/context.ts';
import { logActivity } from './domain/context.ts';

export const KEEP_BACKUPS = 14;
export const BACKUP_NAME = /^omnichannel-\d{4}-\d{2}-\d{2}\.db$/;

/** The backup folder next to the database. */
export const backupDir = (dbFile: string): string => join(dirname(dbFile), 'backups');

/** Throws unless the file is a readable, undamaged database of this app. */
export function verifyDatabase(file: string): void {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const result = db.prepare('PRAGMA quick_check').get() as { quick_check: string } | undefined;
    if (result?.quick_check !== 'ok') throw new Error('The database file is damaged.');
    db.prepare('SELECT COUNT(*) FROM skus').get();
    db.prepare('SELECT COUNT(*) FROM settings').get();
  } finally {
    db.close();
  }
}

/**
 * Writes today's backup, unless it exists. The copy is made while the app runs, checked, and only then given its
 * final name, so a file with that name is always complete. Old backups are removed only after a new one succeeded.
 * Returns the new file, or null when nothing had to be done or it failed (the failure is in the activity log).
 */
export async function backupDaily(ctx: Ctx, dbFile: string): Promise<string | null> {
  const dir = backupDir(dbFile);
  // The day in Indonesia (WIB, UTC+7).
  const day = new Date(ctx.clock().getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
  const file = join(dir, `omnichannel-${day}.db`);
  const partial = `${file}.partial`;
  try {
    if (existsSync(file)) return null;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    rmSync(partial, { force: true });
    await backup(ctx.db, partial);
    chmodSync(partial, 0o600);
    // One self-contained file: no -wal file that could be forgotten when copying it.
    const copy = new DatabaseSync(partial);
    try { copy.exec('PRAGMA journal_mode = DELETE'); } finally { copy.close(); }
    verifyDatabase(partial);
    renameSync(partial, file);
    const old = readdirSync(dir).filter((name) => BACKUP_NAME.test(name)).sort().slice(0, -KEEP_BACKUPS);
    for (const name of old) rmSync(join(dir, name), { force: true });
    logActivity(ctx, 'ok', `Cadangan database ${day} dibuat.`);
    return file;
  } catch (error) {
    try { rmSync(partial, { force: true }); } catch { /* the folder itself may be the problem */ }
    const code = error instanceof Error && 'code' in error ? String((error as { code: unknown }).code) : 'error';
    console.error(`[backup] ${code}`);
    logActivity(ctx, 'error', `Cadangan database ${day} gagal dibuat (${code}). Dicoba lagi satu jam lagi.`);
    return null;
  }
}
