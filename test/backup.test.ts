import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backupDaily, backupDir, KEEP_BACKUPS } from '../src/backup.ts';
import { getSetting, one, openDatabase, setSetting } from '../src/db.ts';
import { recentActivity } from '../src/domain/context.ts';
import { restoreBackup } from '../src/restore.ts';
import { addSku, harness, skuQuantity, type Harness } from './helpers.ts';

const DAY = 24 * 3_600_000;

function onDisk(t: TestContext): { h: Harness; file: string } {
  const dir = mkdtempSync(join(tmpdir(), 'omni-backup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'omnichannel.db');
  const h = harness();
  h.db.close();
  h.db = openDatabase(file);
  h.ctx.db = h.db;
  t.after(() => { if (h.db.isOpen) h.db.close(); });
  return { h, file };
}

test('a backup is one complete private file, made once a day while the app is open', async (t) => {
  const { h, file } = onDisk(t);
  addSku(h, 'A', 7);
  const made = await backupDaily(h.ctx, file);
  assert.ok(made);
  assert.ok(made.endsWith('omnichannel-2026-12-24.db'));
  assert.deepEqual(readdirSync(backupDir(file)), ['omnichannel-2026-12-24.db']);
  assert.equal(statSync(made).mode & 0o777, 0o600);
  const copy = openDatabase(made);
  assert.equal(skuQuantity(copy, 'A'), 7);
  copy.close();
  assert.equal(await backupDaily(h.ctx, file), null, 'the second run of the day does nothing');
});

test('only the newest backups stay, and other files are left alone', async (t) => {
  const { h, file } = onDisk(t);
  mkdirSync(backupDir(file));
  writeFileSync(join(backupDir(file), 'catatan.txt'), 'x');
  for (let i = 0; i < KEEP_BACKUPS + 2; i++) { await backupDaily(h.ctx, file); h.advance(DAY); }
  const names = readdirSync(backupDir(file)).sort();
  assert.equal(names.length, KEEP_BACKUPS + 1);
  assert.equal(names[0], 'catatan.txt');
  assert.equal(names[1], 'omnichannel-2026-12-26.db');
});

test('a failed backup is reported, removes nothing and is tried again', async (t) => {
  const { h, file } = onDisk(t);
  writeFileSync(backupDir(file), 'a file where the folder should be');
  assert.equal(await backupDaily(h.ctx, file), null);
  assert.equal(recentActivity(h.ctx, 1)[0]?.level, 'error');
  rmSync(backupDir(file));
  assert.ok(await backupDaily(h.ctx, file));
});

test('restoring brings the old numbers back, keeps the current database and switches sending off', async (t) => {
  const { h, file } = onDisk(t);
  addSku(h, 'A', 7);
  setSetting(h.db, 'send_enabled', '1');
  await backupDaily(h.ctx, file);
  addSku(h, 'B', 3);

  assert.throws(() => restoreBackup(file, 'omnichannel-2026-12-24.db'), /masih berjalan/);
  assert.equal(skuQuantity(h.db, 'B'), 3, 'a refused restore changes nothing');
  h.db.close();

  const kept = restoreBackup(file, 'omnichannel-2026-12-24.db');
  assert.ok(kept && existsSync(kept));
  const restored = openDatabase(file);
  assert.equal(skuQuantity(restored, 'A'), 7);
  assert.equal(one(restored, "SELECT id FROM skus WHERE sku = 'B'"), undefined);
  assert.equal(getSetting(restored, 'send_enabled'), '0');
  restored.close();
  const before = openDatabase(kept);
  assert.equal(skuQuantity(before, 'B'), 3);
  before.close();
});

test('a damaged or unknown backup is refused, and a damaged database can be replaced', async (t) => {
  const { h, file } = onDisk(t);
  addSku(h, 'A', 7);
  await backupDaily(h.ctx, file);
  h.db.close();
  writeFileSync(join(backupDir(file), 'omnichannel-2026-12-20.db'), 'not a database');
  assert.throws(() => restoreBackup(file, 'omnichannel-2026-12-20.db'));
  assert.throws(() => restoreBackup(file, 'omnichannel-2026-12-01.db'), /tidak ditemukan/);
  assert.throws(() => restoreBackup(file, '../omnichannel.db'), /Nama cadangan/);

  writeFileSync(file, 'the database got damaged');
  restoreBackup(file, 'omnichannel-2026-12-24.db');
  const restored = openDatabase(file);
  assert.equal(skuQuantity(restored, 'A'), 7);
  restored.close();
});
