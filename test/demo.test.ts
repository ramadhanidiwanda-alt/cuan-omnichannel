import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.ts';
import { createApp, type App } from '../src/app.ts';
import { dispatchDue, outboxCounts } from '../src/domain/outbox.ts';
import { listMappings } from '../src/domain/stock.ts';
import { historyProgress } from '../src/domain/history.ts';
import { listShops } from '../src/domain/sync.ts';
import { one, run } from '../src/db.ts';
import { Client, listen, login, type Running } from './http.ts';

const PASSWORD = 'demo-password-12345';
let app: App;
let running: Running;
let client: Client;
/** Stops the app's clock while set. */
let stopped: Date | null = null;

after(async () => {
  await running?.close();
  app?.close();
});

test('demo: starts with fictional shops, seeded SKUs and existing orders recorded as the baseline', async () => {
  app = createApp(loadConfig({ DEMO: '1', APP_PASSWORD: PASSWORD }), { dbFile: ':memory:', timers: false, clock: () => stopped ?? new Date() });
  await app.start();
  running = await listen(app);
  client = new Client(running.base);
  await login(client, PASSWORD);

  const shops = app.db.prepare('SELECT platform, shop_id FROM shops ORDER BY platform').all();
  assert.equal(shops.length, 3, 'three fictional shops');
  assert.equal(one<{ quantity: number }>(app.db, "SELECT quantity FROM skus WHERE sku = 'KAOS-HITAM-M'")?.quantity, 25);
  const baselined = one<{ n: number }>(app.db, "SELECT COUNT(*) AS n FROM stock_movements WHERE kind = 'baseline'");
  assert.ok((baselined?.n ?? 0) >= 3, 'existing demo orders were recorded as baseline');
});

test('demo: the report data is complete at the start: 90 days of orders, money, returns and costs', () => {
  const n = (sql: string) => one<{ n: number }>(app.db, sql)!.n;
  const shops = listShops(app.db).map((s) => ({ platform: s.platform, shopId: s.shop_id }));
  assert.deepEqual(historyProgress(app.db, shops), { state: 'done', doneDays: 270, totalDays: 270 });
  const perDay = n("SELECT COUNT(*) AS n FROM orders WHERE platform = 'shopee' AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-90 days')") / 90;
  assert.ok(perDay >= 4 && perDay <= 8, `${perDay} orders a day`);
  for (const platform of ['shopee', 'tiktok_shop', 'scalev']) {
    assert.ok(n(`SELECT COUNT(*) AS n FROM orders WHERE platform = '${platform}' AND created_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-80 days')`) > 0, platform);
  }
  assert.equal(n("SELECT COUNT(*) AS n FROM orders WHERE detail IS NOT '2'"), 0);
  assert.equal(n("SELECT COUNT(*) AS n FROM stock_movements WHERE kind <> 'baseline'"), 0, 'loading the past moved no stock');
  assert.equal(n('SELECT COUNT(*) AS n FROM outbox'), 0, 'and queued nothing');
  assert.equal(n("SELECT COUNT(*) AS n FROM order_finance WHERE platform = 'scalev'"), 0);
  assert.equal(n(`SELECT COUNT(*) AS n FROM orders o WHERE status IN ('shipped', 'completed') AND platform <> 'scalev'
    AND NOT EXISTS (SELECT 1 FROM order_finance f WHERE f.order_id = o.order_id)`), 0, 'every sent order has its fees');
  for (const table of ['payouts', 'returns', 'sku_costs', 'expenses', 'fee_rates', 'order_status_events']) assert.ok(n(`SELECT COUNT(*) AS n FROM ${table}`) > 0, table);
  assert.ok(n("SELECT COUNT(*) AS n FROM skus s WHERE NOT EXISTS (SELECT 1 FROM sku_costs c WHERE c.sku_id = s.id)") > 0, 'an incomplete state can be seen');
  assert.equal(n("SELECT COUNT(*) AS n FROM sync_state WHERE state <> 'ok'"), 0);
});

const SHOP = '/api/shops/shopee/demo-shopee-1';
const read = async (path: string) => JSON.parse((await client.get(path)).text);
const master = () => one<{ quantity: number; buffer: number }>(app.db, "SELECT quantity, buffer FROM skus WHERE sku = 'KAOS-HITAM-M'")!;
const newestReady = () => one<{ order_id: string }>(app.db, "SELECT order_id FROM orders WHERE platform = 'shopee' AND status = 'ready_to_ship' ORDER BY rowid DESC LIMIT 1")!.order_id;
const demoOrder = (action: string) => client.post('/api/demo/order', { platform: 'shopee', shopId: 'demo-shopee-1', action });

test('demo: three shops with what each can do; Scalev has no stock, shipping or label', async () => {
  const { shops } = await read('/api/shops');
  assert.deepEqual(shops.map((s: any) => s.platform).sort(), ['scalev', 'shopee', 'tiktok_shop']);
  assert.deepEqual(shops.find((s: any) => s.platform === 'scalev').caps, ['orders', 'products', 'prices']);
  await client.post(`${SHOP}/name`, { name: 'Toko Utama' });
  await client.post('/api/shops/refresh');
  assert.equal((await read('/api/shops')).shops.find((s: any) => s.platform === 'shopee').name, 'Toko Utama', 'a refresh keeps the own name');
});

test('demo: stock suggests the SKU match; the seller confirms it', async () => {
  const { suggestions } = await read('/api/stock');
  const s = suggestions.find((x: any) => x.platform === 'shopee' && x.sku === 'KAOS-HITAM-M');
  assert.ok(s, 'suggestion exists by equal SKU text');
  const seeded = listMappings(app.db).length;
  assert.ok(!listMappings(app.db).some((m) => m.sku === 'KAOS-HITAM-M'), 'a suggestion is not a mapping');
  const res = await client.post('/api/mappings', { platform: s.platform, shopId: s.shopId, productId: s.productId, variantId: s.variantId, skuId: s.skuId });
  assert.equal(res.status, 200);
  assert.equal(listMappings(app.db).length, seeded + 1);
  const row = (await read('/api/stock')).skus.find((x: any) => x.sku === 'KAOS-HITAM-M');
  assert.equal(row.channels.length, 1);
  assert.equal(row.channels[0].stock, 30, "the shop's own number is shown, not the master stock");
  const { variants, counts } = await read(`${SHOP}/products`);
  assert.equal(variants.find((v: any) => v.variantId === 'V-1').masterSku, 'KAOS-HITAM-M');
  assert.equal(counts.unpaired, variants.filter((v: any) => v.masterSku === null).length);
});

test('demo: orders are paged per shop, with counts, search and the earliest deadline first', async () => {
  const all = await read(`${SHOP}/orders`);
  assert.equal(all.orders.length, 50);
  assert.equal(all.total, Object.values<number>(all.counts).reduce((a, b) => a + b, 0));
  const second = await read(`${SHOP}/orders?page=2`);
  assert.equal(second.orders.length, Math.min(50, all.total - 50));
  assert.ok(!second.orders.some((o: any) => all.orders.some((x: any) => x.orderId === o.orderId)), 'no order twice');
  assert.ok(all.orders.every((o: any) => !o.orderId.startsWith('DEMO-TT')), 'no order of another shop');

  const ready = await read(`${SHOP}/orders?status=ready_to_ship`);
  assert.equal(ready.total, ready.counts.ready_to_ship);
  const deadlines = ready.orders.map((o: any) => o.shipBy).filter(Boolean);
  assert.ok(deadlines.length > 3);
  assert.deepEqual(deadlines, [...deadlines].sort());

  const found = await read(`${SHOP}/orders?q=BOTOL-600`);
  assert.ok(found.total > 0 && found.orders.every((o: any) => o.items.some((i: any) => i.sku?.includes('BOTOL-600'))));
  assert.equal((await read(`${SHOP}/orders?q=%25`)).total, 0, 'a wildcard in the search is plain text');
});

test('demo: the start page counts what is waiting', async (t) => {
  // Some demo deadlines lie exactly on a limit, so an order may change groups when a second passes between two reads.
  stopped = new Date();
  t.after(() => { stopped = null; });
  const home = await read('/api/home');
  const shopee = home.shops.find((s: any) => s.platform === 'shopee');
  assert.equal(shopee.ready, (await read(`${SHOP}/orders`)).counts.ready_to_ship);
  const { late, h6, h24, tomorrow, later } = shopee.due;
  assert.ok(late > 0 && h6 + h24 > 0);
  assert.equal(late + h6 + h24 + tomorrow + later, shopee.ready, 'every order to ship is in exactly one deadline group');
  for (const due of ['late', 'h6', 'h24', 'tomorrow', 'later']) {
    const list = await read(`${SHOP}/orders?due=${due}`);
    assert.equal(list.total, shopee.due[due], `the ${due} number opens the same orders`);
    assert.ok(list.orders.every((o: any) => o.status === 'ready_to_ship'));
  }
  const all = (await read(`${SHOP}/orders`)).total;
  assert.equal((await read(`${SHOP}/orders?due=nonsense`)).total, all, 'an unknown group filters nothing');
  assert.ok(home.lowStock.items.some((i: any) => i.sku === 'LINEN-NAVY-L' && i.sellable === 0));
  assert.equal(home.unmapped, home.variants - listMappings(app.db).length);
});

test('demo: dry run: a new sale lowers master stock and queues the change, but nothing is sent', async () => {
  const before = master().quantity;
  assert.equal((await demoOrder('new')).status, 200);
  assert.ok(master().quantity < before, 'master stock went down');
  assert.equal(outboxCounts(app.db).pending, 1);
  const price = await client.post(`${SHOP}/price`, { productId: 'P-1002', variantId: '0', price: '70000' });
  assert.equal(price.json.outcome, 'recorded', 'a recorded change is not called sent');
  const label = await client.post(`${SHOP}/orders/${newestReady()}/label`);
  assert.equal(label.json.outcome, 'recorded');
  assert.equal(app.demo!.writeCount, 0, 'dry run: no write reached the shop');
  assert.equal((await client.session()).sendOn, false);
});

test('demo: turning sending on delivers the queued stock as quantity minus buffer', async () => {
  assert.equal((await client.post('/api/send', { on: true })).status, 200);
  await dispatchDue(app.ctx);
  const { quantity, buffer } = master();
  assert.equal(app.demo!.stockOf('shopee', 'demo-shopee-1', 'P-1001', 'V-1'), Math.max(0, quantity - buffer));
  const row = (await read('/api/stock')).skus.find((x: any) => x.sku === 'KAOS-HITAM-M');
  assert.equal(row.channels[0].status, 'sent');
  assert.equal(row.channels[0].stock, row.sellable, 'the number just sent is shown before the next product read');
});

test('demo: saving stock from an old screen is refused, so a sale is not overwritten', async () => {
  const { id, name, quantity, buffer } = (await read('/api/stock')).skus.find((x: any) => x.sku === 'KAOS-HITAM-M');
  const stale = await client.post(`/api/skus/${id}`, { name, quantity: 99, buffer, expectedQuantity: quantity + 2 });
  assert.equal(stale.status, 400);
  assert.equal((await client.post(`/api/skus/${id}`, { name, quantity: 99, buffer })).status, 400, 'the number on screen must be named');
  assert.equal(master().quantity, quantity, 'nothing was saved');
  assert.equal((await client.post(`/api/skus/${id}`, { name, quantity: quantity + 1, buffer, expectedQuantity: quantity })).status, 200);
  assert.equal(master().quantity, quantity + 1);
  await dispatchDue(app.ctx);
});

test('demo: cancelling the new order restores its stock exactly once', async () => {
  const before = master().quantity;
  assert.equal((await demoOrder('cancel')).status, 200);
  assert.ok(master().quantity > before, 'stock came back');
  await dispatchDue(app.ctx);
  assert.equal(one<{ n: number }>(app.db, "SELECT COUNT(*) AS n FROM stock_movements WHERE kind = 'restore'")?.n, 1);
  const { quantity, buffer } = master();
  assert.equal(app.demo!.stockOf('shopee', 'demo-shopee-1', 'P-1001', 'V-1'), Math.max(0, quantity - buffer));
});

test('demo: a label is made, then streams to the browser and is not stored', async () => {
  await demoOrder('new');
  const orderId = newestReady();
  const early = await client.get(`${SHOP}/orders/${orderId}/label`);
  assert.equal(early.status, 409);
  assert.equal(JSON.parse(early.text).error.code, 'LABEL_PROCESSING');
  const made = await client.post(`${SHOP}/orders/${orderId}/label`);
  assert.equal(made.json.outcome, 'sent');
  const download = await client.get(`${SHOP}/orders/${orderId}/label`);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('content-type'), 'application/pdf');
  assert.match(download.headers.get('content-disposition') ?? '', /^attachment; filename="label-/);
  assert.equal(download.headers.get('cache-control'), 'no-store');
  assert.ok(download.text.startsWith('%PDF'));
});

test('demo: shipping one chosen option: changed lists and missing input are refused, then it is sent once', async () => {
  const orderId = newestReady();
  const path = `${SHOP}/orders/${orderId}`;
  const { options } = await read(`${path}/shipping`);
  const writes = app.demo!.writeCount;
  assert.equal((await client.post(`${path}/ship`, { optionIndex: 0, optionLabel: 'Pilihan lama', fields: {} })).status, 400);
  assert.equal((await client.post(`${path}/ship`, { optionIndex: 1, optionLabel: options[1].label, fields: {} })).status, 400, 'required input is missing');
  assert.equal(app.demo!.writeCount, writes, 'nothing was sent');
  const res = await client.post(`${path}/ship`, { optionIndex: 1, optionLabel: options[1].label, fields: { 'dropoff.sender_real_name': 'Contoh' } });
  assert.equal(res.json.outcome, 'sent');
  const detail = await read(path);
  assert.equal(detail.order.status, 'shipped', 'the local record is refreshed at once');
  assert.match(detail.order.trackingNumber, /^DEMO-TRK/);
  assert.equal(detail.actions[0].kind, 'ship');
  assert.equal((await client.post(`${path}/ship`, { method: 'pickup' })).status, 400, 'no longer ready to ship');
});

test('demo: shipping by method, as for several orders: a method that needs input is refused, not guessed', async () => {
  const path = `${SHOP}/orders/${newestReady()}`;
  const dropoff = await client.post(`${path}/ship`, { method: 'dropoff' });
  assert.equal(dropoff.status, 400);
  assert.match(dropoff.json.error.message, /isian tambahan/);
  assert.equal((await client.post(`${path}/ship`, { method: 'self' })).status, 400);
  assert.equal((await client.post(`${path}/ship`, { method: 'pickup' })).json.outcome, 'sent');
});

test('demo: a price change is sent and read back in the shop', async () => {
  const res = await client.post(`${SHOP}/price`, { productId: 'P-1001', variantId: 'V-2', price: '91000' });
  assert.equal(res.json.outcome, 'sent');
  assert.equal(app.demo!.priceOf('shopee', 'demo-shopee-1', 'P-1001', 'V-2'), '91000');
  for (const price of ['abc', '0', '-5', '']) {
    assert.equal((await client.post(`${SHOP}/price`, { productId: 'P-1001', variantId: 'V-2', price })).status, 400, price);
  }
});

test('demo: unknown shops and orders are not found; Scalev refuses shipping, label and stock is untouched', async () => {
  for (const path of ['/api/shops/shopee/not-a-shop/orders', `${SHOP}/orders/NO-SUCH-ORDER`, `${SHOP}/orders/NO-SUCH-ORDER/label`, `${SHOP}/orders/NO-SUCH-ORDER/shipping`]) {
    assert.equal((await client.get(path)).status, 404, path);
  }
  const scalev = '/api/shops/scalev/demo-scalev-1/orders';
  const { orders } = await read(`${scalev}?status=ready_to_ship`);
  assert.equal((await client.post(`${scalev}/${orders[0].orderId}/ship`, { method: 'pickup' })).status, 400);
  assert.equal((await client.post(`${scalev}/${orders[0].orderId}/label`)).status, 400);
  assert.equal((await client.get(`${scalev}/${orders[0].orderId}/label`)).status, 404);
});

test('demo: a write without the CSRF token does nothing', async () => {
  assert.equal((await client.post('/api/send', { on: false }, '')).status, 403);
  assert.equal((await client.session()).sendOn, true);
});

test('demo: a second start on the same file, days later, reads the new days and moves no stock', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'omni-demo-'));
  let now = new Date('2026-12-01T05:00:00Z');
  const options = { dbFile: join(dir, 'demo.db'), timers: false, clock: () => now };
  const open = () => createApp(loadConfig({ DEMO: '1', APP_PASSWORD: PASSWORD }), options);
  try {
    let again = open();
    await again.start();
    const costs = one(again.db, 'SELECT COUNT(*) AS n FROM expenses');
    // As an earlier version left it: no money capabilities and no details.
    run(again.db, "UPDATE shops SET capabilities = 'orders,products,stock'");
    run(again.db, 'UPDATE orders SET detail = NULL');
    again.close();
    now = new Date('2026-12-24T05:00:00Z');
    again = open();
    await again.start();
    const shops = listShops(again.db).map((s) => ({ platform: s.platform, shopId: s.shop_id }));
    assert.equal(historyProgress(again.db, shops).state, 'done');
    assert.ok(one(again.db, "SELECT 1 FROM orders WHERE platform = 'shopee' AND created_at LIKE '2026-12-05%'"), 'a day between the two starts');
    assert.equal(one(again.db, "SELECT 1 FROM stock_movements WHERE kind <> 'baseline'"), undefined);
    assert.deepEqual(one(again.db, 'SELECT COUNT(*) AS n FROM expenses'), costs, 'seeded once');
    again.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
