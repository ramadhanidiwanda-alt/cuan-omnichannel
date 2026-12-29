import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.ts';
import { createApp, type App } from '../src/app.ts';
import { DemoApi } from '../src/cuan/demo.ts';
import { openDatabase, setSetting } from '../src/db.ts';
import { Client, listen, login, type Running } from './http.ts';
import { createHmac } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const PASSWORD = 'correct horse battery staple';
const API_KEY = 'cuan_key_TESTVALUE_0123456789';
const SECRET = 'whsec_webhook_test_secret_value_0001';

const opened: Array<{ app: App; running: Running }> = [];
after(async () => {
  for (const { app, running } of opened) {
    await running.close();
    app.close();
  }
});

async function server(env: Record<string, string>, options: { demo?: boolean; staticDir?: string } = {}): Promise<{ app: App; client: Client }> {
  const config = loadConfig({ ...env });
  const demo = new DemoApi();
  const app = createApp(config, { dbFile: ':memory:', timers: false, api: options.demo === false ? undefined : demo, staticDir: options.staticDir });
  await app.start();
  const running = await listen(app);
  opened.push({ app, running });
  return { app, client: new Client(running.base) };
}

// ---- configuration ----

test('config: APP_PASSWORD is required outside demo and must be long enough', () => {
  assert.throws(() => loadConfig({}), /APP_PASSWORD is required/);
  assert.throws(() => loadConfig({ APP_PASSWORD: 'short' }), /at least 12 characters/);
  assert.equal(loadConfig({ APP_PASSWORD: PASSWORD }).demo, false);
});

test('config: demo mode needs no key or password; the default API address is https', () => {
  const c = loadConfig({ DEMO: '1' });
  assert.equal(c.demo, true);
  assert.equal(c.appPassword, null);
  assert.equal(c.apiUrl, 'https://api.cuaninsight.com/v1');
});

test('config: the API key is never sent over plain http to a remote host', () => {
  assert.throws(() => loadConfig({ APP_PASSWORD: PASSWORD, CUAN_API_URL: 'http://api.example.test/v1' }), /must use https/);
  assert.doesNotThrow(() => loadConfig({ APP_PASSWORD: PASSWORD, CUAN_API_URL: 'http://localhost:8080/v1' }));
});

// ---- login, session, CSRF ----

test('auth: the page has no data; every endpoint needs a session; login needs the CSRF token', async () => {
  const { client } = await server({ APP_PASSWORD: PASSWORD, CUAN_API_KEY: API_KEY });
  for (const path of ['/api/home', '/api/shops', '/api/stock', '/api/queue', '/api/activity', '/api/shops/shopee/demo-shopee-1/orders']) {
    assert.equal((await client.get(path)).status, 401, path);
  }
  assert.equal(client.cookie, '', 'a refused read does not open a session');
  const session = await client.session();
  assert.deepEqual(Object.keys(session).sort(), ['authenticated', 'csrf'], 'nothing else is told before login');
  assert.equal(session.authenticated, false);
  assert.match(client.lastSetCookie, /HttpOnly/);
  assert.match(client.lastSetCookie, /SameSite=Strict/);
  assert.equal((await client.post('/api/login', { password: PASSWORD }, 'wrong')).status, 403);
  assert.equal((await client.post('/api/send', { on: true })).status, 401, 'a valid token without login is not enough');
});

test('auth: a wrong password is refused, and repeated failures lock the address for a while', async () => {
  const { client } = await server({ APP_PASSWORD: PASSWORD, CUAN_API_KEY: API_KEY });
  await client.session();
  for (let i = 0; i < 5; i++) assert.equal((await client.post('/api/login', { password: 'wrong-password-value' })).status, 401);
  const locked = await client.post('/api/login', { password: PASSWORD });
  assert.equal(locked.status, 429, 'even the right password waits while locked');
});

test('auth: login changes the session id; a write without the CSRF token is refused; logout ends it', async () => {
  const { app, client } = await server({ APP_PASSWORD: PASSWORD, CUAN_API_KEY: API_KEY });
  await client.session();
  const before = client.cookie;
  await login(client, PASSWORD);
  assert.notEqual(client.cookie, before);
  const stock = await client.get('/api/stock');
  assert.equal(stock.status, 200);
  assert.equal(stock.headers.get('cache-control'), 'no-store');
  assert.equal(stock.headers.get('x-frame-options'), 'DENY');

  const sku = { sku: 'X-1', name: 'Tes', quantity: 1, buffer: 0 };
  assert.equal((await client.post('/api/skus', sku, '')).status, 403, 'no CSRF token: refused');
  assert.equal((await client.post('/api/skus', sku, 'not-the-token')).status, 403);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM skus').get()!.n, 0);
  assert.equal((await client.post('/api/skus', sku)).status, 200);
  const history = await client.get('/api/skus/1/history');
  const bare = { platform: 'shopee', shopId: 'S1', productId: 'P', variantId: 'V' };
  assert.equal((await client.post('/api/mappings/from-shop', bare, '')).status, 403, 'pairing from the shop needs the token too');
  assert.equal((await client.post('/api/mappings/from-shop', { ...bare, variantId: '' })).status, 400);
  assert.equal((await client.post('/api/mappings/from-shop', bare)).status, 400, 'a product that was never read');
  assert.match((await client.post('/api/mappings/from-shop', { ...bare, sku: 'A', name: 'A', stock: '5' })).json.error.message, /Data stok tidak lengkap/);
  assert.deepEqual(JSON.parse(history.text).events.map((e: { kind: string; after: number }) => [e.kind, e.after]), [['created', 1]]);
  assert.equal((await client.get('/api/skus/999/history')).status, 404);
  assert.equal((await new Client(client.base).get('/api/skus/1/history')).status, 401, 'not without logging in');

  assert.equal((await client.post('/api/logout')).status, 200);
  assert.equal((await client.get('/api/stock')).status, 401, 'logged out');
});

test('page: every address answers the app with a strict policy and a fresh style nonce', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'omni-web-'));
  try {
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<meta name="style-nonce" content="__STYLE_NONCE__">');
    writeFileSync(join(dir, 'assets', 'app-1.js'), '1');
    const { client } = await server({ APP_PASSWORD: PASSWORD }, { staticDir: dir });
    const nonces = new Set<string>();
    for (const path of ['/', '/pesanan', '/toko']) {
      const page = await client.get(path);
      const nonce = /content="([^"]+)"/.exec(page.text)?.[1] ?? '';
      const policy = page.headers.get('content-security-policy') ?? '';
      assert.equal(page.status, 200);
      assert.match(policy, /default-src 'self'; script-src 'self'; style-src 'self' 'nonce-/);
      assert.ok(nonce.length > 20 && policy.includes(`'nonce-${nonce}'`));
      nonces.add(nonce);
    }
    assert.equal(nonces.size, 3);
    assert.match((await client.get('/assets/app-1.js')).headers.get('cache-control') ?? '', /immutable/);
    assert.equal((await client.get('/assets/..%2Findex.html')).status, 404);
    assert.equal((await client.get('/api/unknown')).status, 401);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('requests: a body that is not a JSON object, or has the wrong types, is refused', async () => {
  const { client } = await server({ APP_PASSWORD: PASSWORD, CUAN_API_KEY: API_KEY });
  await login(client, PASSWORD);
  assert.equal((await client.post('/api/skus', [] as never)).status, 400);
  assert.equal((await client.post('/api/skus', { sku: 'A', name: 'B', quantity: '5', buffer: 0 })).status, 400, 'text is not a number');
  assert.equal((await client.post('/api/send', { on: 'yes' })).status, 400);
  assert.equal((await client.get('/api/shops/shopee/%E0%A4%A/orders')).status, 404, 'a broken address is not a server error');
});

// ---- secrets ----

test('secrets: the API key and the webhook secret never appear in any answer', async () => {
  const { app, client } = await server({ APP_PASSWORD: PASSWORD, CUAN_API_KEY: API_KEY, PUBLIC_URL: 'https://shop.example.test' });
  setSetting(app.db, 'webhook_secret', SECRET);
  await login(client, PASSWORD);
  await client.post('/api/shops/refresh');
  await client.post('/api/skus', { sku: 'SEC-1', name: 'Tes', quantity: 1, buffer: 0 });
  for (const path of ['/api/session', '/api/home', '/api/shops', '/api/stock', '/api/queue', '/api/activity']) {
    const r = await client.get(path);
    assert.equal(r.status, 200, path);
    assert.ok(!r.text.includes(API_KEY), `${path} must not contain the API key`);
    assert.ok(!r.text.includes(SECRET), `${path} must not contain the webhook secret`);
    assert.ok(!r.text.includes('Bearer'), `${path} must not contain an Authorization header`);
  }
});

test('database: a database from the first release gets the new columns and keeps its rows', () => {
  const dir = mkdtempSync(join(tmpdir(), 'omni-old-'));
  try {
    const file = join(dir, 'old.db');
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE shops (platform TEXT NOT NULL, shop_id TEXT NOT NULL, capabilities TEXT NOT NULL, PRIMARY KEY (platform, shop_id));
      INSERT INTO shops VALUES ('shopee', '1', 'orders');`);
    old.close();
    for (let i = 0; i < 2; i++) {
      const db = openDatabase(file);
      assert.deepEqual({ ...db.prepare('SELECT shop_id, label FROM shops').get() }, { shop_id: '1', label: null });
      db.close();
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('secure cookie flag is set when PUBLIC_URL is https', async () => {
  const { client } = await server({ APP_PASSWORD: PASSWORD, CUAN_API_KEY: API_KEY, PUBLIC_URL: 'https://shop.example.test' });
  await client.session();
  assert.match(client.lastSetCookie, /Secure/);
});

// ---- webhook over HTTP ----

function signed(body: string, ts: number, secret = SECRET): Record<string, string> {
  const sig = 'v1=' + createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
  return { 'Content-Type': 'application/json', 'Cuan-Webhook-Id': 'evt_x', 'Cuan-Webhook-Timestamp': String(ts), 'Cuan-Webhook-Signature': sig };
}

async function rawPost(base: string, path: string, body: string, headers: Record<string, string>) {
  const res = await fetch(base + path, { method: 'POST', headers, body, redirect: 'manual' });
  return { status: res.status, text: await res.text() };
}

test('webhook: 404 until a webhook secret is registered', async () => {
  const { app, client } = await server({ APP_PASSWORD: PASSWORD, CUAN_API_KEY: API_KEY });
  const body = '{"id":"evt_1","type":"order.created","platform":"shopee","shopId":"demo-shopee-1","orderId":"DEMO-00001"}';
  const r = await rawPost(client.base, '/webhooks/cuan', body, signed(body, Math.floor(Date.now() / 1000)));
  assert.equal(r.status, 404);
  void app;
});

test('webhook: a valid signed event is accepted once; tampered, stale and unsigned requests are refused', async () => {
  const { app, client } = await server({ APP_PASSWORD: PASSWORD, CUAN_API_KEY: API_KEY });
  setSetting(app.db, 'webhook_secret', SECRET);
  const now = Math.floor(Date.now() / 1000);
  const body = '{"id":"evt_http_1","type":"order.created","platform":"shopee","shopId":"demo-shopee-1","orderId":"DEMO-00001"}';

  const ok = await rawPost(client.base, '/webhooks/cuan', body, signed(body, now));
  assert.equal(ok.status, 200);
  assert.match(ok.text, /"ok":true/);

  const tampered = await rawPost(client.base, '/webhooks/cuan', body.replace('DEMO-00001', 'DEMO-00002'), signed(body, now));
  assert.equal(tampered.status, 401);

  const stale = await rawPost(client.base, '/webhooks/cuan', body, signed(body, now - 3600));
  assert.equal(stale.status, 401);

  const unsigned = await rawPost(client.base, '/webhooks/cuan', body, { 'Content-Type': 'application/json' });
  assert.equal(unsigned.status, 401);

  const wrongSecret = await rawPost(client.base, '/webhooks/cuan', body, signed(body, now, 'whsec_someone_else'));
  assert.equal(wrongSecret.status, 401);
});

test('webhook: the signature is checked before the body is parsed; oversized bodies are refused', async () => {
  const { app, client } = await server({ APP_PASSWORD: PASSWORD, CUAN_API_KEY: API_KEY });
  setSetting(app.db, 'webhook_secret', SECRET);
  const big = '{"id":"' + 'a'.repeat(300_000) + '"}';
  const r = await rawPost(client.base, '/webhooks/cuan', big, { 'Content-Type': 'application/json' });
  assert.equal(r.status, 413);
});

test('health check answers without a session', async () => {
  const { client } = await server({ APP_PASSWORD: PASSWORD, CUAN_API_KEY: API_KEY });
  const r = await client.get('/healthz');
  assert.equal(r.status, 200);
  assert.equal(r.text, 'ok');
});

test('demo data and real data are kept in separate files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'omni-'));
  try {
    createApp(loadConfig({ DEMO: '1', DATA_DIR: dir }), { timers: false }).close();
    assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith('.db')), ['demo.db']);
    createApp(loadConfig({ APP_PASSWORD: PASSWORD, DATA_DIR: dir }), { timers: false }).close();
    assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith('.db')).sort(), ['demo.db', 'omnichannel.db']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---- import ----

test('import: needs a login, takes a file larger than other requests may be, and checks before it saves', async () => {
  const { app, client } = await server({ APP_PASSWORD: PASSWORD, CUAN_API_KEY: API_KEY });
  const rows = Array.from({ length: 3000 }, (_, i) => ({ row: i + 2, sku: `IMPOR-${i}`, name: 'Barang dengan nama yang cukup panjang', quantity: '1.000', cost: 5000 }));
  const body = { countedAt: new Date(Date.now() - 1000).toISOString(), rows };
  assert.ok(JSON.stringify(body).length > 64 * 1024);
  await client.session();
  assert.equal((await client.post('/api/import/skus', { ...body, rows: rows.slice(0, 1) })).status, 401);
  await login(client, PASSWORD);

  const check = await client.post('/api/import/skus/check', body);
  assert.equal(check.status, 200);
  assert.equal(check.json.counts.create, 3000);
  assert.equal(app.ctx.db.prepare('SELECT COUNT(*) AS n FROM skus').get()!.n, 0);
  assert.equal((await client.post('/api/import/skus', body, 'wrong')).status, 403);
  assert.match((await client.post('/api/import/skus', body)).json.message, /3000 SKU dibuat/);
  assert.equal(app.ctx.db.prepare("SELECT quantity FROM skus WHERE sku = 'IMPOR-7'").get()!.quantity, 1000);
  assert.equal((await client.post('/api/import/pairs/check', { rows: [] })).status, 400);
  assert.equal((await client.post('/api/import/lain', {})).status, 404);
});

test('import: a database from before the import gets the new column; the order page says what the file already counted', async () => {
  const { app, client } = await server({ APP_PASSWORD: PASSWORD, CUAN_API_KEY: API_KEY });
  await login(client, PASSWORD);
  const dir = mkdtempSync(join(tmpdir(), 'cuan-import-'));
  try {
    const file = join(dir, 'lama.db');
    openDatabase(file).close();
    const old = new DatabaseSync(file);
    old.exec("ALTER TABLE skus DROP COLUMN counted_at; ALTER TABLE skus DROP COLUMN counted_from; INSERT INTO skus (sku, name, quantity, buffer, updated_at) VALUES ('A', 'A', 3, 0, '2026-01-01T00:00:00Z')");
    old.close();
    const upgraded = openDatabase(file);
    assert.deepEqual({ ...upgraded.prepare('SELECT quantity, counted_at, counted_from FROM skus').get() }, { quantity: 3, counted_at: null, counted_from: null });
    upgraded.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const { db } = app.ctx;
  db.exec(`INSERT INTO shops (platform, shop_id, capabilities) VALUES ('shopee', 'S1', 'orders');
    INSERT INTO skus (id, sku, name, quantity, buffer, updated_at, counted_at) VALUES (900, 'X', 'X', 9, 0, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z');
    INSERT INTO mappings VALUES ('shopee', 'S1', 'P', 'V', 900, '2026-01-02T00:00:00Z');
    INSERT INTO orders (platform, shop_id, order_id, status, synced_at) VALUES ('shopee', 'S1', 'O1', 'shipped', '2026-01-02T00:00:00Z');
    INSERT INTO order_lines (platform, shop_id, order_id, line_no, product_id, variant_id, name, quantity) VALUES ('shopee', 'S1', 'O1', 1, 'P', 'V', 'Barang', 2);
    INSERT INTO stock_movements (platform, shop_id, order_id, item_key, kind, seq, sku_id, quantity, created_at) VALUES ('shopee', 'S1', 'O1', 'P|V', 'baseline', 0, 900, 2, '2026-01-02T00:00:00Z')`);
  const effect = async () => JSON.parse((await client.get('/api/shops/shopee/S1/orders/O1')).text).lines[0].effect as string;
  assert.equal(await effect(), 'Sudah terhitung di stok awal SKU.');
  db.exec("UPDATE stock_movements SET quantity = 0 WHERE order_id = 'O1'");
  assert.equal(await effect(), 'Belum berpengaruh.', 'a draft at the export is not in the file');
});

test('pairing from the shop: created, skipped and refused each say so', async () => {
  const { app, client } = await server({ DEMO: '1', APP_PASSWORD: PASSWORD }, { demo: false }); // the app's own, larger demo
  await login(client, PASSWORD);
  const from = (productId: string, variantId: string, extra: object = {}, platform = 'shopee', shopId = 'demo-shopee-1') =>
    client.post('/api/mappings/from-shop', { platform, shopId, productId, variantId, ...extra });
  const made = await from('P-1005', 'V-51');
  assert.deepEqual([made.status, made.json], [200, { skipped: false, message: 'SKU BOTOL-600-HTM dibuat dengan stok 32.' }]);
  assert.equal((await from('P-1005', 'V-51')).status, 400, 'already paired');
  assert.deepEqual([(await from('P-1003', 'V-9')).json.skipped, (await from('P-3002', 'V-32', {}, 'scalev', 'demo-scalev-1')).json.skipped], [true, true], 'no SKU text, no stock number');
  assert.match((await from('P-1005', 'V-52', { sku: 'PTH', name: 'Botol', stock: 26 })).json.error.message, /berubah menjadi 27/);
  assert.equal((await from('P-1005', 'V-52', { sku: 'PTH', name: 'Botol', stock: 27 })).status, 200);
  assert.equal(app.db.prepare("SELECT quantity FROM skus WHERE sku = 'PTH'").get()!.quantity, 27);
});
