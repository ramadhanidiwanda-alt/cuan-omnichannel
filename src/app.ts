import { join, resolve } from 'node:path';
import type { RequestListener } from 'node:http';
import { backupDaily } from './backup.ts';
import type { Config } from './config.ts';
import { all, one, openDatabase, run, transaction, type Db } from './db.ts';
import type { CuanApi } from './cuan/api.ts';
import { MissingKeyApi } from './cuan/api.ts';
import { CuanHttpClient } from './cuan/http-client.ts';
import { DemoApi } from './cuan/demo.ts';
import type { Platform } from './cuan/types.ts';
import type { Ctx } from './domain/context.ts';
import { recoverInterrupted, dispatchDue } from './domain/outbox.ts';
import { syncAffiliate } from './domain/affiliate-sync.ts';
import { syncFinance, syncReturns, ordersToRead } from './domain/finance-sync.ts';
import { historyProgress, loadHistory, scopeHistory } from './domain/history.ts';
import { createSku, listSkus } from './domain/stock.ts';
import { connectShops, ensureWebhook, keepOldScalevOrdersOut, listShops, recoverSyncStates, syncOrders, syncProducts } from './domain/sync.ts';
import { LoginLimiter, SessionStore } from './web/security.ts';
import { createRequestHandler } from './web/server.ts';

export interface App {
  ctx: Ctx;
  db: Db;
  demo: DemoApi | null;
  sessions: SessionStore;
  limiter: LoginLimiter;
  handler: RequestListener;
  /** Starts timers and, in demo mode, prepares fictional data. */
  start(): Promise<void>;
  close(): void;
}

export interface AppOptions {
  /** Database file. Defaults to DATA_DIR/omnichannel.db, or DATA_DIR/demo.db in demo mode. Use ':memory:' in tests. */
  dbFile?: string;
  /** Replaces the API client, for tests. */
  api?: CuanApi;
  clock?: () => Date;
  /** The built web app. Defaults to dist/web. */
  staticDir?: string;
  /** Starts the background timers. Tests keep this off and call the functions directly. */
  timers?: boolean;
}

const DEMO_SEED_SKUS: Array<{ sku: string; name: string; quantity: number; buffer: number }> = [
  { sku: 'KAOS-HITAM-M', name: 'Kaos Katun Hitam M', quantity: 25, buffer: 3 },
  { sku: 'KAOS-PUTIH-L', name: 'Kaos Katun Putih L', quantity: 12, buffer: 2 },
  { sku: 'TOTE-BAG-01', name: 'Tote Bag Kanvas', quantity: 40, buffer: 5 },
  { sku: 'LINEN-SAGE-M', name: 'Kemeja Linen Sage M', quantity: 9, buffer: 2 },
  { sku: 'LINEN-SAGE-L', name: 'Kemeja Linen Sage L', quantity: 4, buffer: 2 },
  { sku: 'LINEN-NAVY-L', name: 'Kemeja Linen Navy L', quantity: 0, buffer: 1 },
];

export function createApp(config: Config, options: AppOptions = {}): App {
  const clock = options.clock ?? (() => new Date());
  // Fictional demo shops and stock must never end up in the database of real shops.
  const dbFile = options.dbFile ?? join(config.dataDir, config.demo ? 'demo.db' : 'omnichannel.db');
  const db = openDatabase(dbFile);
  const demo = config.demo && options.api === undefined ? new DemoApi({ now: () => clock(), showcase: true }) : null;
  const api: CuanApi = options.api
    ?? demo
    ?? (config.apiKey ? new CuanHttpClient(config.apiUrl, config.apiKey) : new MissingKeyApi());
  const webhookUrl = config.demo || config.publicUrl === null
    ? null
    : new URL('webhooks/cuan', `${config.publicUrl.toString().replace(/\/?$/, '/')}`).toString();

  const ctx: Ctx = { db, api, clock, demo: config.demo, webhookUrl, busy: new Set(), dispatching: null };
  recoverSyncStates(ctx);
  recoverInterrupted(ctx);
  keepOldScalevOrdersOut(ctx);

  const sessions = new SessionStore(() => clock().getTime());
  const limiter = new LoginLimiter(() => clock().getTime());
  const handler = createRequestHandler({
    ctx, config, sessions, limiter, demo,
    staticDir: options.staticDir ?? resolve(import.meta.dirname, '../web'),
  });
  let timers: NodeJS.Timeout[] = [];

  async function catchUpAll(): Promise<void> {
    for (const shop of listShops(db)) {
      await syncOrders(ctx, shop.platform as Platform, shop.shop_id);
      await syncProducts(ctx, shop.platform as Platform, shop.shop_id);
    }
  }

  /** What the reports need besides the current orders. Each part does a limited amount and goes on in the next round. */
  async function loadReportData(): Promise<void> {
    for (const { platform, shop_id: shopId } of listShops(db)) {
      for (const load of [loadHistory, syncFinance, syncReturns, syncAffiliate]) {
        await load(ctx, platform, shopId).catch((e) => logError(load.name, e));
      }
    }
  }

  async function startDemo(): Promise<void> {
    if (listSkus(db).length === 0) {
      for (const seed of DEMO_SEED_SKUS) createSku(ctx, seed);
    }
    await connectShops(ctx);
    // The fictional shops are made anew around the current time at every start, so a demo database on disk reads them again
    // as a first connection. That moves no stock, and it brings a database of an earlier version up to date.
    for (const { platform, shop_id: shopId } of listShops(db)) {
      for (const key of [`baseline:${platform}:${shopId}`, `cursor:${platform}:${shopId}`, scopeHistory(platform, shopId)]) {
        run(db, 'DELETE FROM settings WHERE key = ?', key);
      }
    }
    await catchUpAll();
    for (const { platform, shop_id: shopId } of listShops(db)) {
      while (historyProgress(db, [{ platform, shopId }]).state !== 'done' && await loadHistory(ctx, platform, shopId) === 'ok');
      while (await syncFinance(ctx, platform, shopId) === 'ok' && ordersToRead(ctx, platform, shopId, 1).length > 0);
      await syncReturns(ctx, platform, shopId);
      await syncAffiliate(ctx, platform, shopId);
    }
    if (demo) transaction(db, () => seedDemoReports(ctx, demo));
  }

  async function start(): Promise<void> {
    if (config.demo) {
      // Many small commits. The demo can always be made again, so it does not wait for the disk after each one.
      db.exec('PRAGMA synchronous = OFF');
      await startDemo().finally(() => db.exec('PRAGMA synchronous = FULL'));
    }
    if (options.timers !== false) {
      if (!config.demo && dbFile !== ':memory:') void backupDaily(ctx, dbFile);
      // The first start with a key loads the shops by itself; the seller does not have to press anything.
      if (!config.demo && config.apiKey && listShops(db).length === 0) {
        void connectShops(ctx).then(catchUpAll).then(loadReportData).catch((e) => logError('first load', e));
      }
      timers = [
        setInterval(() => { void dispatchDue(ctx).catch((e) => logError('dispatch', e)); }, 10_000),
        // Checked every hour, so a failed backup is tried again and a new day gets its own.
        setInterval(() => { if (!config.demo && dbFile !== ':memory:') void backupDaily(ctx, dbFile); }, 3_600_000),
        setInterval(() => {
          void (async () => {
            if (config.demo) return;
            if (config.apiKey) {
              await connectShops(ctx).catch((e) => logError('connect', e));
              if (webhookUrl) await ensureWebhook(ctx).catch((e) => logError('webhook', e));
            }
            await catchUpAll().catch((e) => logError('catch-up', e));
            if (config.apiKey) await loadReportData().catch((e) => logError('report data', e));
          })();
        }, config.syncIntervalMs),
      ];
      timers.forEach((t) => t.unref());
    }
  }

  function close(): void {
    for (const t of timers) clearInterval(t);
    timers = [];
    db.close();
  }

  return { ctx, db, demo, sessions, limiter, handler, start, close };
}

const DEMO_COSTS: Array<[sku: string, amount: number, daysAgo: number]> = [
  // LINEN-NAVY-L has no cost price, so the "not complete" state can be seen.
  ['KAOS-HITAM-M', 42_000, 120], ['KAOS-PUTIH-L', 39_000, 120], ['KAOS-PUTIH-L', 42_000, 40], ['TOTE-BAG-01', 24_000, 120],
  ['LINEN-SAGE-M', 78_000, 120], ['LINEN-SAGE-L', 78_000, 120],
];

/** Fictional costs, pairings and past status moments, so the demo reports have something to show. Filled tables are left alone. */
function seedDemoReports(ctx: Ctx, demo: DemoApi): void {
  const { db } = ctx;
  const now = ctx.clock();
  const day = (daysAgo: number) => new Date(now.getTime() + (7 - 24 * daysAgo) * 3600_000).toISOString().slice(0, 10);
  const empty = (table: 'mappings' | 'sku_costs' | 'expenses' | 'fee_rates') => one(db, `SELECT 1 FROM ${table} LIMIT 1`) === undefined;

  // Without a pairing no sale has a cost price. The black shirt stays unpaired, to show how pairing works. Written directly:
  // the shops already have these numbers, so nothing has to be queued for them.
  if (empty('mappings')) {
    run(db, `INSERT INTO mappings (platform, shop_id, product_id, variant_id, sku_id, created_at)
      SELECT v.platform, v.shop_id, v.product_id, v.variant_id, s.id, ? FROM variants v JOIN skus s ON upper(trim(s.sku)) = upper(trim(v.sku))
      WHERE s.sku <> 'KAOS-HITAM-M'`, now.toISOString());
  }
  if (empty('sku_costs')) {
    for (const [sku, amount, daysAgo] of DEMO_COSTS) {
      run(db, 'INSERT INTO sku_costs (sku_id, amount, valid_from, created_at) SELECT id, ?, ?, ? FROM skus WHERE sku = ?', amount, day(daysAgo), now.toISOString(), sku);
    }
  }
  if (empty('expenses')) {
    const add = (daysAgo: number, category: string, amount: number, note: string) => run(db,
      'INSERT INTO expenses (date, category, amount, note, created_at) VALUES (?, ?, ?, ?, ?)', day(daysAgo), category, amount, note, now.toISOString());
    for (let week = 0; week < 13; week++) add(week * 7 + 2, 'ads', 350_000 + (week * 3 % 5) * 40_000, 'Iklan toko (contoh)');
    for (let month = 0; month < 3; month++) {
      add(month * 30 + 5, 'packaging', 425_000, 'Kardus dan lakban (contoh)');
      add(month * 30 + 8, 'salary', 2_500_000, 'Gaji admin paruh waktu (contoh)');
      add(month * 30 + 12, 'rent', 1_000_000, 'Sewa gudang kecil (contoh)');
    }
  }
  if (empty('fee_rates')) {
    run(db, "INSERT INTO fee_rates (platform, shop_id, percent) SELECT platform, shop_id, 3.5 FROM shops WHERE platform = 'scalev'");
  }
  // A real shop gets these moments only from changes seen while the app runs. The demo knows its own past.
  const known = new Set(all<{ k: string }>(db, "SELECT platform || '|' || shop_id || '|' || order_id AS k FROM orders").map((r) => r.k));
  for (const m of demo.statusMoments) {
    if (!known.has(`${m.platform}|${m.shopId}|${m.orderId}`)) continue;
    run(db, 'INSERT OR IGNORE INTO order_status_events (platform, shop_id, order_id, status, at) VALUES (?, ?, ?, ?, ?)',
      m.platform, m.shopId, m.orderId, m.status, m.at);
  }
}

function logError(where: string, error: unknown): void {
  // Logs the kind of failure only: no request data, keys or buyer details.
  const code = error instanceof Error && 'code' in error ? String((error as { code: unknown }).code) : 'error';
  console.error(`[${where}] ${error instanceof Error ? error.name : 'Error'} ${code}`);
}
