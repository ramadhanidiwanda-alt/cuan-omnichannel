import { copyFileSync, chmodSync, existsSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { BACKUP_NAME, backupDir, verifyDatabase } from './backup.ts';
import { openDatabase, setSetting } from './db.ts';

/**
 * Puts a backup in place of the database. The app must be stopped. The current database is kept under another name,
 * and sending to the shops is switched off: the restored numbers are old and must be checked first.
 * Returns the name of the kept database, or null when there was none.
 */
export function restoreBackup(dbFile: string, name: string, now = new Date()): string | null {
  if (!BACKUP_NAME.test(name)) throw new Error('Nama cadangan harus seperti omnichannel-2026-12-24.db.');
  const source = join(backupDir(dbFile), name);
  if (!existsSync(source)) throw new Error('Cadangan itu tidak ditemukan di folder backups.');
  verifyDatabase(source);

  const incoming = `${dbFile}.incoming`;
  rmSync(incoming, { force: true });
  copyFileSync(source, incoming);
  chmodSync(incoming, 0o600);
  const db = openDatabase(incoming);
  try {
    setSetting(db, 'send_enabled', '0');
    db.exec('PRAGMA journal_mode = DELETE');
  } finally {
    db.close();
  }

  let kept: string | null = null;
  if (existsSync(dbFile)) {
    try {
      assertNotInUse(dbFile);
    } catch (error) {
      rmSync(incoming, { force: true });
      throw error;
    }
    kept = `${dbFile}.sebelum-pulih-${now.toISOString().replace(/[:.]/g, '-')}`;
    for (const suffix of ['-wal', '-shm', '']) {
      if (existsSync(dbFile + suffix)) renameSync(dbFile + suffix, kept + suffix);
    }
  }
  renameSync(incoming, dbFile);
  return kept;
}

/** Leaving WAL mode needs the database to itself, so it fails while the app has it open. A damaged file may be replaced. */
function assertNotInUse(file: string): void {
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode = DELETE');
  } catch (error) {
    const code = (error as { errcode?: number }).errcode ?? 0;
    // 5 is SQLITE_BUSY, 6 is SQLITE_LOCKED.
    if ([5, 6].includes(code & 0xff)) throw new Error('Aplikasi masih berjalan. Hentikan dulu, lalu ulangi.');
  } finally {
    db?.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const kept = restoreBackup(join(process.env.DATA_DIR?.trim() || './data', 'omnichannel.db'), process.argv[2] ?? '');
    console.log(`Database dipulihkan. Pengiriman ke toko dimatikan.${kept ? ' Database sebelumnya disimpan di folder yang sama.' : ''}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Pemulihan gagal.');
    process.exit(1);
  }
}
