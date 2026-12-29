import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, one, run, type Db } from '../src/db.ts';
import type { CuanApi, LabelBody, MessageBody, OrderQuery, PriceBody, RangeQuery, ShipBody, StockBody } from '../src/cuan/api.ts';
import { CuanApiError, CuanTransportError } from '../src/cuan/api.ts';
import { DemoApi } from '../src/cuan/demo.ts';
import type { Ctx } from '../src/domain/context.ts';
import {
  checkUnknown, dispatchDue, enqueuePrice, enqueueShip, sendNow, getOutboxRow, listOutbox, recoverInterrupted, resendAfterCheck, retryFailed,
  sendEnabled, setSendEnabled,
} from '../src/domain/outbox.ts';
import { confirmMapping, createSku, updateSku } from '../src/domain/stock.ts';
import { connectShops, syncOrders } from '../src/domain/sync.ts';
import { syncAllProducts, skuQuantity, harness, connectAndBaseline, addSku, type Harness } from './helpers.ts';
import type { Platform, Write } from '../src/cuan/types.ts';

type Step = 'ok' | Error | 'applied_lost';

/**
 * Delegates to the demo API, but each write first takes the next scripted step:
 * 'ok' runs normally; an Error is thrown before anything happens; 'applied_lost' runs the write
 * and then throws a transport error, as if the answer was lost on the way back.
 */
class ScriptedApi implements CuanApi {
  readonly writes: Array<{ op: string; key: string }> = [];
  steps: Step[] = [];

  private readonly demo: DemoApi;

  constructor(demo: DemoApi) {
    this.demo = demo;
  }

  private async write(op: string, key: string, call: () => Promise<Write>): Promise<Write> {
    this.writes.push({ op, key });
    const step = this.steps.shift() ?? 'ok';
    if (step instanceof Error) throw step;
    const result = await call();
    if (step === 'applied_lost') throw new CuanTransportError('connection reset');
    return result;
  }

  listShops() { return this.demo.listShops(); }
  listOrders(q: OrderQuery) { return this.demo.listOrders(q); }
  getOrder(p: Platform, s: string, o: string) { return this.demo.getOrder(p, s, o); }
  getOrderFinance(p: Platform, s: string, o: string) { return this.demo.getOrderFinance(p, s, o); }
  listPayouts(q: RangeQuery) { return this.demo.listPayouts(q); }
  listReturns(q: RangeQuery) { return this.demo.listReturns(q); }
  listProducts(p: Platform, s: string, c: string | null) { return this.demo.listProducts(p, s, c); }
  listShippingOptions(p: Platform, s: string, o: string, pk: string | null) { return this.demo.listShippingOptions(p, s, o, pk); }
  getLabel(p: Platform, s: string, o: string, pk: string | null) { return this.demo.getLabel(p, s, o, pk); }
  postStock(p: Platform, s: string, body: StockBody, key: string) { return this.write('stock', key, () => this.demo.postStock(p, s, body, key)); }
  postPrice(p: Platform, s: string, body: PriceBody, key: string) { return this.write('price', key, () => this.demo.postPrice(p, s, body, key)); }
  postShip(p: Platform, s: string, o: string, body: ShipBody, key: string) { return this.write('ship', key, () => this.demo.postShip(p, s, o, body, key)); }
  postLabel(p: Platform, s: string, o: string, body: LabelBody, key: string) { return this.write('label', key, () => this.demo.postLabel(p, s, o, body, key)); }
  listAffiliateOrders(q: RangeQuery) { return this.demo.listAffiliateOrders(q); }
  listConversations(p: Platform, s: string, c: string | null) { return this.demo.listConversations(p, s, c); }
  listMessages(p: Platform, s: string, id: string, c: string | null) { return this.demo.listMessages(p, s, id, c); }
  postMessage(p: Platform, s: string, id: string, body: MessageBody, key: string) { return this.write('message', key, () => this.demo.postMessage(p, s, id, body, key)); }
  listWebhooks() { return this.demo.listWebhooks(); }
  createWebhook(url: string, events: Parameters<DemoApi['createWebhook']>[1]) { return this.demo.createWebhook(url, events); }
  deleteWebhook(id: string) { return this.demo.deleteWebhook(id); }
}

function scripted(options: { webhookUrl?: string | null } = {}): { h: Harness; api: ScriptedApi } {
  let api!: ScriptedApi;
  const h = harness({ api: (demo) => (api = new ScriptedApi(demo)), webhookUrl: options.webhookUrl });
  return { h, api };
}

/** Creates KAOS-HITAM-M, connects the demo, turns sending on and maps it; the first send happens here. */
async function mappedSetup(h: Harness, quantity = 10, buffer = 0) {
  addSku(h, 'KAOS-HITAM-M', quantity, buffer);
  await connectAndBaseline(h);
  setSendEnabled(h.ctx, true);
  confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: 1 });
  await dispatchDue(h.ctx);
}

function stockRow(db: Db) {
  return one<{ id: number; status: string; idempotency_key: string; attempts: number; check_result: string | null; payload: string }>(db,
    "SELECT * FROM outbox WHERE kind = 'stock' AND status <> 'superseded' ORDER BY id DESC LIMIT 1");
}

function later(h: Harness, ms: number): void {
  h.advance(ms);
}

test('a retryable answer keeps the same Idempotency-Key on the retry', async () => {
  const { h, api } = scripted();
  api.steps = [new CuanApiError('RATE_LIMITED', 429, true, 'RATE_LIMITED')];
  await mappedSetup(h);
  const first = stockRow(h.db)!;
  assert.equal(first.status, 'pending', 'rate limited: back to pending');
  later(h, 2 * 3600_000);
  await dispatchDue(h.ctx);
  assert.equal(stockRow(h.db)!.status, 'sent');
  const keys = [...new Set(api.writes.map((w) => w.key))];
  assert.equal(keys.length, 1, 'one key for every attempt of this change');
  assert.equal(keys[0], first.idempotency_key);
});

test('503 is retried even without retrySafe, and gives up after the maximum attempts', async () => {
  const { h, api } = scripted();
  api.steps = Array.from({ length: 6 }, () => new CuanApiError('HUB_BUSY', 503, false, 'HUB_BUSY'));
  await mappedSetup(h);
  for (let i = 0; i < 6; i++) {
    later(h, 2 * 3600_000);
    await dispatchDue(h.ctx);
  }
  assert.equal(stockRow(h.db)!.status, 'failed');
  assert.equal(api.writes.length, 5, 'five attempts, then failed');
});

test('a non-retryable provider error is failed and not sent again by the queue', async () => {
  const { h, api } = scripted();
  api.steps = [new CuanApiError('PROVIDER_ERROR', 502, false, 'PROVIDER_ERROR')];
  await mappedSetup(h);
  assert.equal(stockRow(h.db)!.status, 'failed');
  later(h, 3600_000);
  await dispatchDue(h.ctx);
  assert.equal(api.writes.length, 1);
  // The seller may retry explicitly. The API replays the refusal of a used key, so this needs a new one.
  const key = stockRow(h.db)!.idempotency_key;
  assert.equal(retryFailed(h.ctx, stockRow(h.db)!.id), true);
  await dispatchDue(h.ctx);
  assert.equal(stockRow(h.db)!.status, 'sent');
  assert.notEqual(api.writes[1]?.key, key);
});

test('EXECUTION_OUTCOME_UNKNOWN is never sent again by the queue', async () => {
  const { h, api } = scripted();
  api.steps = [new CuanApiError('EXECUTION_OUTCOME_UNKNOWN', 502, false, 'EXECUTION_OUTCOME_UNKNOWN')];
  await mappedSetup(h);
  assert.equal(stockRow(h.db)!.status, 'unknown');
  later(h, 24 * 3600_000);
  await dispatchDue(h.ctx);
  assert.equal(api.writes.length, 1, 'no blind resend');
});

test('a transport failure on a write is unknown, not retried', async () => {
  const { h, api } = scripted();
  api.steps = [new CuanTransportError('timeout')];
  await mappedSetup(h);
  assert.equal(stockRow(h.db)!.status, 'unknown');
  later(h, 24 * 3600_000);
  await dispatchDue(h.ctx);
  assert.equal(api.writes.length, 1);
});

test('applied but the answer was lost: the check reads the product and marks it sent, without sending again', async () => {
  const { h, api } = scripted();
  api.steps = ['applied_lost'];
  await mappedSetup(h, 10, 0);
  const row = stockRow(h.db)!;
  assert.equal(row.status, 'unknown');
  assert.equal(await checkUnknown(h.ctx, row.id), 'match');
  assert.equal(stockRow(h.db)!.status, 'sent');
  later(h, 24 * 3600_000);
  await dispatchDue(h.ctx);
  assert.equal(api.writes.length, 1, 'the change was applied once and never repeated');
});

test('a check that finds a different value keeps the row unknown; resending is a new change with a new key', async () => {
  const { h, api } = scripted();
  api.steps = [new CuanTransportError('reset')]; // not applied
  await mappedSetup(h, 10, 0);
  const row = stockRow(h.db)!;
  assert.equal(await checkUnknown(h.ctx, row.id), 'mismatch');
  assert.equal(stockRow(h.db)!.status, 'unknown', 'mismatch is not a success');
  assert.equal(resendAfterCheck(h.ctx, row.id).ok, true);
  await dispatchDue(h.ctx);
  const sent = stockRow(h.db)!;
  assert.equal(sent.status, 'sent');
  assert.notEqual(sent.idempotency_key, row.idempotency_key, 'new change, new key');
  assert.equal(h.demo.stockOf('shopee', 'demo-shopee-1', 'P-1001', 'V-1'), 10);
});

test('superseding: an older unsent quantity is replaced, and only the newest is sent', async () => {
  const { h, api } = scripted();
  addSku(h, 'KAOS-HITAM-M', 10, 0);
  await connectAndBaseline(h);
  // Sending is off: changes queue up as pending.
  confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: 1 });
  updateSku(h.ctx, 1, { name: 'Produk', quantity: 7, buffer: 0 });
  updateSku(h.ctx, 1, { name: 'Produk', quantity: 4, buffer: 0 });
  const pending = h.db.prepare("SELECT status FROM outbox WHERE kind = 'stock' ORDER BY id").all() as Array<{ status: string }>;
  assert.deepEqual(pending.map((r) => r.status), ['superseded', 'superseded', 'pending']);
  setSendEnabled(h.ctx, true);
  await dispatchDue(h.ctx);
  assert.equal(api.writes.length, 1);
  assert.equal(h.demo.stockOf('shopee', 'demo-shopee-1', 'P-1001', 'V-1'), 4);
});

test('dry run: nothing is sent while sending is off, and the intended change stays listed', async () => {
  const { h, api } = scripted();
  addSku(h, 'KAOS-HITAM-M', 10, 0);
  await connectAndBaseline(h);
  assert.equal(sendEnabled(h.db), false);
  confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: 1 });
  await dispatchDue(h.ctx);
  assert.equal(api.writes.length, 0);
  assert.equal(stockRow(h.db)!.status, 'pending');
});

test('a crash after the change was committed and before it was sent: the restart sends it once with the stored key', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'omni-crash-'));
  try {
    const file = join(dir, 'crash.db');
    const demo = new DemoApi({ now: () => new Date() });
    // Process 1: commits the change, then "crashes" before the send.
    const db1 = openDatabase(file);
    const api1 = new ScriptedApi(demo);
    const ctx1 = makeCtx(db1, api1);
    addSkuIn(ctx1, 'KAOS-HITAM-M', 10);
    await connectShops(ctx1);
    await syncOrders(ctx1, 'shopee', 'demo-shopee-1');
    await syncAllProducts({ ctx: ctx1, db: db1, demo, api: api1, advance: () => undefined });
    setSendEnabled(ctx1, true);
    confirmMapping(ctx1, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: 1 });
    const committed = one<{ id: number; idempotency_key: string }>(db1, "SELECT id, idempotency_key FROM outbox WHERE kind = 'stock' AND status = 'pending'");
    assert.ok(committed, 'row committed as pending');
    db1.close();

    // Process 2: restarts on the same file.
    const db2 = openDatabase(file);
    const api2 = new ScriptedApi(demo);
    const ctx2 = makeCtx(db2, api2);
    assert.equal(recoverInterrupted(ctx2), 0, 'nothing was in sending');
    await dispatchDue(ctx2);
    await dispatchDue(ctx2);
    assert.equal(api2.writes.length, 1, 'sent exactly once');
    assert.equal(api2.writes[0]?.key, committed.idempotency_key, 'with the stored key');
    assert.equal(getOutboxRow(db2, committed.id)?.status, 'sent');
    db2.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a crash while sending: the restart marks the row unknown and does not resend it', async () => {
  const { h, api } = scripted();
  addSku(h, 'KAOS-HITAM-M', 10, 0);
  await connectAndBaseline(h);
  setSendEnabled(h.ctx, false);
  confirmMapping(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-1', skuId: 1 });
  setSendEnabled(h.ctx, true);
  // The process dies in the middle of a send: the row is left in 'sending'.
  const row = stockRow(h.db)!;
  run(h.db, "UPDATE outbox SET status = 'sending' WHERE id = ?", row.id);
  assert.equal(recoverInterrupted(h.ctx), 1);
  assert.equal(getOutboxRow(h.db, row.id)?.status, 'unknown');
  later(h, 24 * 3600_000);
  await dispatchDue(h.ctx);
  assert.equal(api.writes.length, 0, 'an interrupted send is never repeated by the queue');
});

test('the demo API answers a repeated key with the stored answer and no second effect', async () => {
  const demo = new DemoApi({ now: () => new Date() });
  const body = { productId: 'P-1001', variantId: 'V-1', quantity: 3 };
  const first = await demo.postStock('shopee', 'demo-shopee-1', body, 'omni-same-key-0001');
  const again = await demo.postStock('shopee', 'demo-shopee-1', body, 'omni-same-key-0001');
  assert.equal(again.changeId, first.changeId);
  assert.equal(demo.writeCount, 1);
  await assert.rejects(demo.postStock('shopee', 'demo-shopee-1', { ...body, quantity: 9 }, 'omni-same-key-0001'), (e: unknown) => e instanceof CuanApiError && e.code === 'IDEMPOTENCY_KEY_REUSED');
});

test('price changes use the same queue: sent once, and a check reads the price back', async () => {
  const { h, api } = scripted();
  await connectAndBaseline(h);
  setSendEnabled(h.ctx, true);
  api.steps = ['applied_lost'];
  const id = enqueuePrice(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', productId: 'P-1001', variantId: 'V-2', price: '91000', currency: 'IDR' })!;
  await dispatchDue(h.ctx);
  assert.equal(getOutboxRow(h.db, id)?.status, 'unknown');
  assert.equal(await checkUnknown(h.ctx, id), 'match');
  assert.equal(h.demo.priceOf('shopee', 'demo-shopee-1', 'P-1001', 'V-2'), '91000');
  assert.equal(api.writes.length, 1);
});

test('a product that cannot be read back is reported as unsupported, not as synced', async () => {
  const { h, api } = scripted();
  addSku(h, 'TOTE-BAG-01', 40, 0);
  await connectAndBaseline(h);
  // Scalev has no stock capability, so no stock row exists for it. A manual check on a stock row
  // from a shop that reports stock as null is the unsupported path.
  run(h.db, `INSERT INTO outbox (idempotency_key, kind, platform, shop_id, product_id, variant_id, sku_id, payload, summary, status, attempts, created_at, updated_at)
    VALUES ('omni-unsup-0001', 'stock', 'scalev', 'demo-scalev-1', 'P-3001', 'V-31', 1, '{"productId":"P-3001","variantId":"V-31","quantity":40}', 'test', 'unknown', 1, ?, ?)`,
  new Date(h.ctx.clock()).toISOString(), new Date(h.ctx.clock()).toISOString());
  const id = one<{ id: number }>(h.db, "SELECT id FROM outbox WHERE idempotency_key = 'omni-unsup-0001'")!.id;
  assert.equal(await checkUnknown(h.ctx, id), 'unsupported');
  assert.equal(getOutboxRow(h.db, id)?.status, 'unknown');
  assert.equal(api.writes.length, 0);
});

test('stock pushed to the shop is quantity minus buffer, and the master keeps its own number', async () => {
  const { h } = scripted();
  await mappedSetup(h, 10, 2);
  assert.equal(h.demo.stockOf('shopee', 'demo-shopee-1', 'P-1001', 'V-1'), 8);
  assert.equal(skuQuantity(h.db, 'KAOS-HITAM-M'), 10);
});

// ---- small helpers used by the crash test ----

function makeCtx(db: Db, api: CuanApi): Ctx {
  const demoClock = () => new Date();
  return { db, api, clock: demoClock, demo: true, webhookUrl: null, busy: new Set(), dispatching: null };
}

function addSkuIn(ctx: Ctx, sku: string, quantity: number): void {
  const r = createSku(ctx, { sku, name: `Produk ${sku}`, quantity, buffer: 0 });
  if (!r.ok) throw new Error(r.error);
}

test('a gateway 502 or 504 without an API error code is unknown, never called refused', async () => {
  const { h, api } = scripted();
  api.steps = [new CuanApiError('HTTP_504', 504, false, 'HTTP_504')];
  await mappedSetup(h);
  assert.equal(stockRow(h.db)!.status, 'unknown');
  later(h, 24 * 3600_000);
  await dispatchDue(h.ctx);
  assert.equal(api.writes.length, 1);
});

test('a value that returns to the last sent one is sent again when an unsent change stood between', async () => {
  const { h, api } = scripted();
  await mappedSetup(h, 10, 0);
  assert.equal(stockRow(h.db)!.status, 'sent');
  const before = api.writes.length;
  updateSku(h.ctx, 1, { name: 'Produk', quantity: 9, buffer: 0 });
  updateSku(h.ctx, 1, { name: 'Produk', quantity: 10, buffer: 0 });
  await dispatchDue(h.ctx);
  assert.equal(api.writes.length, before + 1);
  assert.equal(stockRow(h.db)!.status, 'sent');
});

test('an order whose shipment result is unknown cannot be shipped again until it was checked and released', async () => {
  const { h, api } = scripted();
  await connectAndBaseline(h);
  setSendEnabled(h.ctx, true);
  const orderId = h.demo.simulateNewOrder('shopee', 'demo-shopee-1');
  const ship = () => enqueueShip(h.ctx, { platform: 'shopee', shopId: 'demo-shopee-1', orderId, packageId: null, option: { pickup: {} }, optionLabel: 'x' });
  api.steps = [new CuanApiError('EXECUTION_OUTCOME_UNKNOWN', 502, false, 'EXECUTION_OUTCOME_UNKNOWN')];
  const first = ship()!;
  assert.equal(ship(), null, 'a waiting shipment blocks a second one');
  assert.equal(await sendNow(h.ctx, first), 'unknown');
  assert.equal(ship(), null, 'an unknown shipment blocks a second one');
  assert.equal(resendAfterCheck(h.ctx, first).ok, false, 'not before the check');
  assert.equal(await checkUnknown(h.ctx, first), 'mismatch');
  assert.equal(resendAfterCheck(h.ctx, first).ok, true);
  assert.equal(await sendNow(h.ctx, ship()!), 'sent');
});

test('list: an old failed or uncertain change is not pushed out by newer ones', () => {
  const h = harness();
  const add = (key: string, status: string) => run(h.db, `INSERT INTO outbox (idempotency_key, kind, platform, shop_id, payload, summary, status, created_at, updated_at)
    VALUES (?, 'price', 'shopee', 's', '{}', ?, ?, '2026-01-01', '2026-01-01')`, key, key, status);
  add('old-unknown', 'unknown');
  for (let i = 0; i < 5; i++) add(`sent-${i}`, 'sent');
  assert.deepEqual(listOutbox(h.db, 3).map((r) => r.idempotency_key), ['sent-4', 'sent-3', 'old-unknown']);
});
