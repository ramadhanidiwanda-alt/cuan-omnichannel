import { test } from 'node:test';
import assert from 'node:assert/strict';
import { all, one, run } from '../src/db.ts';
import { CuanApiError, CuanTransportError, type RangeQuery } from '../src/cuan/api.ts';
import { DemoApi } from '../src/cuan/demo.ts';
import { CuanHttpClient } from '../src/cuan/http-client.ts';
import type { FeeType, OrderFinance, OrderReturn, Payout, Platform } from '../src/cuan/types.ts';
import { getSyncState } from '../src/domain/sync.ts';
import { syncFinance, syncReturns } from '../src/domain/finance-sync.ts';
import { connectAndBaseline, countRows, harness, START, type Harness } from './helpers.ts';

const SHOP = ['shopee', 'demo-shopee-1'] as const;
const DAY = 24 * 3600_000;
const iso = (daysAgo: number) => new Date(START - daysAgo * DAY).toISOString();

class MoneyApi extends DemoApi {
  answers = new Map<string, OrderFinance | Error>();
  payouts: Payout[] = [];
  returned: OrderReturn[] = [];
  asked: string[] = [];
  ranges: RangeQuery[] = [];
  rangeError: Error | null = null;

  override async getOrderFinance(_p: Platform, _s: string, orderId: string): Promise<OrderFinance> {
    this.asked.push(orderId);
    const answer = this.answers.get(orderId) ?? new CuanApiError('ORDER_NOT_FOUND', 404, false, 'ORDER_NOT_FOUND');
    if (answer instanceof Error) throw answer;
    return structuredClone(answer);
  }

  /** Pages of one, so the cursor is followed. */
  private page<T>(rows: T[], at: (row: T) => string, query: RangeQuery) {
    this.ranges.push(query);
    if (this.rangeError && query.cursor !== null) throw this.rangeError;
    const found = rows.filter((r) => at(r) >= query.from && at(r) <= query.to);
    const i = Number(query.cursor ?? 0);
    return { rows: found.slice(i, i + 1), nextCursor: i + 1 < found.length ? String(i + 1) : null };
  }

  override async listPayouts(query: RangeQuery) {
    const { rows, nextCursor } = this.page(this.payouts, (p) => p.at, query);
    return { payouts: rows, nextCursor };
  }

  override async listReturns(query: RangeQuery) {
    const { rows, nextCursor } = this.page(this.returned, (r) => r.updatedAt!, query);
    return { returns: rows, nextCursor };
  }
}

const fee = (type: FeeType, amount: string): OrderFinance['fees'][number] => ({ type, amount: { amount, currency: 'IDR' } });
const finance = (orderId: string, state: 'settled' | 'unsettled', fees = [fee('commission', '5000')]): OrderFinance => ({
  orderId, state, settledAt: state === 'settled' ? iso(0) : null, net: { amount: '60000', currency: 'IDR' }, refund: null, fees,
});

/** A shop with only these orders, all shipped, the first one newest. */
async function shop(orderIds: string[]): Promise<{ h: Harness; api: MoneyApi }> {
  const h = harness({ webhookUrl: null });
  const api = new MoneyApi({ now: h.ctx.clock });
  h.api = h.ctx.api = api;
  await connectAndBaseline(h);
  run(h.db, 'DELETE FROM orders');
  orderIds.forEach((id, i) => run(h.db, `INSERT INTO orders (platform, shop_id, order_id, status, source_updated_at, created_at, synced_at)
    VALUES ('shopee', 'demo-shopee-1', ?, 'shipped', ?, ?, ?)`, id, iso(1), iso(2 + i / 100), iso(0)));
  return { h, api };
}

const stored = (h: Harness) => all<{ order_id: string; state: string }>(h.db, 'SELECT order_id, state FROM order_finance ORDER BY order_id').map((r) => `${r.order_id} ${r.state}`);
const fees = (h: Harness, id: string) => all<{ type: string; amount: string }>(h.db, 'SELECT type, amount FROM order_fees WHERE order_id = ? ORDER BY type', id).map((r) => `${r.type} ${r.amount}`);
const state = (h: Harness, scope: string) => getSyncState(h.db, `${scope}:shopee:demo-shopee-1`);

test('finance: only sent orders are read; equal fee types are added up', async () => {
  const { h, api } = await shop(['A', 'B', 'C']);
  run(h.db, "UPDATE orders SET status = 'cancelled' WHERE order_id = 'B'");
  run(h.db, "UPDATE orders SET status = 'ready_to_ship' WHERE order_id = 'C'");
  api.answers.set('A', finance('A', 'settled', [fee('commission', '0.1'), fee('shipping', '-1500'), fee('commission', '0.2')]));
  assert.equal(await syncFinance(h.ctx, ...SHOP), 'ok');
  assert.deepEqual(api.asked, ['A']);
  assert.deepEqual(fees(h, 'A'), ['commission 0.3', 'shipping -1500']);
});

test('finance: unsettled money is read again after a day, settled money only when the order changes', async () => {
  const { h, api } = await shop(['A']);
  api.answers.set('A', finance('A', 'unsettled'));
  await syncFinance(h.ctx, ...SHOP);
  h.advance(DAY - 1000);
  await syncFinance(h.ctx, ...SHOP);
  assert.equal(api.asked.length, 1, 'not before a day has passed');
  api.answers.set('A', finance('A', 'settled', [fee('service', '700')]));
  h.advance(1000);
  await syncFinance(h.ctx, ...SHOP);
  assert.deepEqual(stored(h), ['A settled']);
  assert.deepEqual(fees(h, 'A'), ['service 700'], 'the old fees are replaced');
  h.advance(10 * DAY);
  await syncFinance(h.ctx, ...SHOP);
  assert.equal(api.asked.length, 2, 'settled money is not asked again');

  // A cancel afterwards, e.g. a refund.
  run(h.db, "UPDATE orders SET status = 'cancelled', source_updated_at = ?", h.ctx.clock().toISOString());
  h.advance(1000);
  await syncFinance(h.ctx, ...SHOP);
  await syncFinance(h.ctx, ...SHOP);
  assert.equal(api.asked.length, 3, 'once after the change');
});

test('finance: no money data yet is not an error and is asked again after a day', async () => {
  const { h, api } = await shop(['A']);
  assert.equal(await syncFinance(h.ctx, ...SHOP), 'ok');
  await syncFinance(h.ctx, ...SHOP);
  assert.equal(api.asked.length, 1);
  assert.deepEqual(stored(h), []);
  api.answers.set('A', finance('A', 'unsettled'));
  h.advance(DAY);
  await syncFinance(h.ctx, ...SHOP);
  assert.deepEqual(stored(h), ['A unsettled']);
  assert.equal(countRows(h.db, "SELECT key FROM settings WHERE key LIKE 'finance_missing:%'"), 0);
});

test('finance: a failure in the middle keeps the orders already read, and the next run goes on', async () => {
  const { h, api } = await shop(['A', 'B', 'C']);
  for (const id of ['A', 'C']) api.answers.set(id, finance(id, 'settled'));
  api.answers.set('B', new CuanApiError('RATE_LIMITED', 429, true, 'RATE_LIMITED'));
  assert.equal(await syncFinance(h.ctx, ...SHOP), 'failed');
  assert.deepEqual(stored(h), ['A settled']);
  assert.equal(state(h, 'finance')?.state, 'failed');
  api.answers.set('B', finance('B', 'settled'));
  assert.equal(await syncFinance(h.ctx, ...SHOP), 'ok');
  assert.deepEqual(api.asked, ['A', 'B', 'B', 'C']);
});

test('finance: an order that always times out waits a day; a lost connection marks no order', async () => {
  const { h, api } = await shop(['A', 'B']);
  api.answers.set('A', new CuanTransportError('timeout'));
  api.answers.set('B', finance('B', 'settled'));
  assert.equal(await syncFinance(h.ctx, ...SHOP), 'failed');
  assert.deepEqual(stored(h), ['B settled']);
  assert.equal(await syncFinance(h.ctx, ...SHOP), 'ok');
  assert.deepEqual(api.asked, ['A', 'B']);

  const lost = await shop(['A', 'B']);
  for (const id of ['A', 'B']) lost.api.answers.set(id, new CuanTransportError('reset'));
  await syncFinance(lost.h.ctx, ...SHOP);
  for (const id of ['A', 'B']) lost.api.answers.set(id, finance(id, 'settled'));
  assert.equal(await syncFinance(lost.h.ctx, ...SHOP), 'ok');
  assert.deepEqual(stored(lost.h), ['A settled', 'B settled'], 'read as soon as the connection is back');
});

test('finance: a cancelled order whose money stays unsettled is not read every day', async () => {
  const { h, api } = await shop(['A']);
  api.answers.set('A', finance('A', 'unsettled'));
  await syncFinance(h.ctx, ...SHOP);
  h.advance(1000);
  run(h.db, "UPDATE orders SET status = 'cancelled', source_updated_at = ?", h.ctx.clock().toISOString());
  for (let i = 0; i < 3; i++) { h.advance(2 * DAY); await syncFinance(h.ctx, ...SHOP); }
  assert.equal(api.asked.length, 2, 'once after the cancel');
});

test('finance: one order the platform cannot answer does not block the older ones forever', async () => {
  const { h, api } = await shop(['A', 'B']);
  api.answers.set('A', new CuanApiError('PROVIDER_ERROR', 502, true, 'PROVIDER_ERROR'));
  api.answers.set('B', finance('B', 'settled'));
  assert.equal(await syncFinance(h.ctx, ...SHOP), 'failed', 'the failure is shown');
  assert.deepEqual(stored(h), ['B settled'], 'the others are read in the same run');
  assert.equal(await syncFinance(h.ctx, ...SHOP), 'ok');
  assert.deepEqual(api.asked, ['A', 'B']);
});

test('finance: a platform that is down is not asked for every order', async () => {
  const { h, api } = await shop(['A', 'B', 'C', 'D', 'E', 'F', 'G']);
  for (const id of ['A', 'B', 'C', 'D', 'E', 'F', 'G']) api.answers.set(id, new CuanApiError('PROVIDER_ERROR', 502, true, 'PROVIDER_ERROR'));
  assert.equal(await syncFinance(h.ctx, ...SHOP), 'failed');
  assert.equal(api.asked.length, 5);
});

test('finance: the answer as the API contract writes it is stored through the real client; an unusable one does not block', async () => {
  const { h, api } = await shop(['A', 'B']);
  const idr = (amount: string) => ({ amount, currency: 'IDR' });
  const bodies: Record<string, unknown> = {
    A: { finance: { orderId: 'A', state: 'settled', settledAt: null, net: idr('60000') } },
    B: { finance: { orderId: 'B', state: 'settled', settledAt: null, net: idr('60000'), refund: null, fees: [{ type: 'commission', amount: idr('5000') }, { type: 'shipping', amount: idr('-250.5') }] } },
  };
  const client = new CuanHttpClient('https://api.example.test/v1', 'key', async (input) =>
    Response.json(bodies[/orders\/([AB])\/finance/.exec(String(input))![1]!]));
  api.getOrderFinance = (...args) => client.getOrderFinance(...args);
  assert.equal(await syncFinance(h.ctx, ...SHOP), 'failed');
  assert.deepEqual(stored(h), ['B settled']);
  assert.deepEqual(fees(h, 'B'), ['commission 5000', 'shipping -250.5']);
});

test('finance: a revoked permission fails with its code and keeps the old numbers; a removed capability asks nothing', async () => {
  const { h, api } = await shop(['A', 'B']);
  api.answers.set('A', finance('A', 'settled'));
  await syncFinance(h.ctx, ...SHOP);
  h.advance(DAY);
  api.answers.set('B', new CuanApiError('FORBIDDEN', 403, false, 'FORBIDDEN'));
  assert.equal(await syncFinance(h.ctx, ...SHOP), 'failed');
  assert.equal(state(h, 'finance')?.error_code, 'FORBIDDEN');
  assert.ok(state(h, 'finance')?.last_ok_at, 'the last good read is still named');
  assert.deepEqual(stored(h), ['A settled']);
  const asked = api.asked.length;
  run(h.db, "UPDATE shops SET capabilities = 'orders'");
  assert.equal(await syncFinance(h.ctx, ...SHOP), 'disabled');
  assert.equal(await syncReturns(h.ctx, ...SHOP), 'disabled');
  assert.equal(api.asked.length, asked);
});

test('finance: at most 100 orders in a run, newest first, and every order gets its turn', async () => {
  const ids = Array.from({ length: 130 }, (_, i) => `O-${String(i).padStart(3, '0')}`);
  const { h, api } = await shop(ids);
  for (const id of ids) api.answers.set(id, finance(id, 'unsettled'));
  await syncFinance(h.ctx, ...SHOP);
  assert.deepEqual(api.asked, ids.slice(0, 100));
  await syncFinance(h.ctx, ...SHOP);
  assert.deepEqual(api.asked, ids);
});

test('payouts and returns: 90 days first, then from the last success minus 7 days; reading twice stores once', async () => {
  const { h, api } = await shop([]);
  const payout = (payoutId: string, daysAgo: number, status: Payout['status']): Payout => ({ payoutId, status, amount: { amount: '100000', currency: 'IDR' }, at: iso(daysAgo) });
  const back = (returnId: string, daysAgo: number, status: OrderReturn['status']): OrderReturn => ({
    returnId, orderId: 'A', status, platformStatus: 'X', reason: 'Ukuran tidak pas', refund: null, createdAt: iso(daysAgo), updatedAt: iso(daysAgo),
  });
  api.payouts = [payout('P1', 80, 'paid'), payout('P2', 2, 'processing'), payout('P3', 1, 'paid')];
  api.returned = [back('R1', 80, 'closed'), back('R2', 2, 'open'), back('R3', 1, 'open')];
  for (const sync of [syncFinance, syncReturns]) assert.equal(await sync(h.ctx, ...SHOP), 'ok');
  assert.ok(api.ranges.every((q) => Date.parse(q.to) - Date.parse(q.from) <= 14 * DAY));
  assert.equal(Math.min(...api.ranges.map((q) => Date.parse(q.from))), START - 90 * DAY);

  api.ranges = [];
  api.payouts[1]!.status = 'paid';
  api.returned[1] = { ...back('R2', 0, 'accepted'), refund: { amount: '89000', currency: 'IDR' } };
  h.advance(3600_000);
  for (const sync of [syncFinance, syncReturns]) assert.equal(await sync(h.ctx, ...SHOP), 'ok');
  assert.equal(Math.min(...api.ranges.map((q) => Date.parse(q.from))), START - 7 * DAY);
  assert.deepEqual(all<{ s: string }>(h.db, "SELECT payout_id || ' ' || status AS s FROM payouts ORDER BY payout_id").map((r) => r.s), ['P1 paid', 'P2 paid', 'P3 paid']);
  assert.deepEqual(all<{ s: string }>(h.db, "SELECT return_id || ' ' || status AS s FROM returns ORDER BY return_id").map((r) => r.s), ['R1 closed', 'R2 accepted', 'R3 open']);
  assert.equal(one<{ a: string }>(h.db, "SELECT refund_amount AS a FROM returns WHERE return_id = 'R2'")?.a, '89000');
});

test('payouts and returns: a failure between two pages does not move the mark, so nothing is missed', async () => {
  const { h, api } = await shop([]);
  api.returned = [1, 2].map((n) => ({ returnId: `R${n}`, orderId: 'A', status: 'open', platformStatus: 'X', reason: null, refund: null, createdAt: iso(60), updatedAt: iso(60) }));
  api.rangeError = new CuanTransportError('reset');
  assert.equal(await syncReturns(h.ctx, ...SHOP), 'failed');
  assert.equal(countRows(h.db, 'SELECT 1 FROM returns'), 1);
  api.rangeError = null;
  assert.equal(await syncReturns(h.ctx, ...SHOP), 'ok');
  assert.equal(countRows(h.db, 'SELECT 1 FROM returns'), 2, 'the first run still reached back 90 days');
});

test('payouts: a later read of one step does not undo what is known', async () => {
  const { h, api } = await shop([]);
  const first = iso(3);
  api.payouts = [{ payoutId: 'P', status: 'paid', amount: { amount: '100000', currency: 'IDR' }, at: first }];
  await syncFinance(h.ctx, ...SHOP);
  api.payouts = [{ ...api.payouts[0]!, status: 'processing', at: iso(2) }];
  h.advance(DAY);
  await syncFinance(h.ctx, ...SHOP);
  assert.deepEqual({ ...one<{ status: string; at: string }>(h.db, 'SELECT status, at FROM payouts') }, { status: 'paid', at: first });
  api.payouts = [{ ...api.payouts[0]!, status: 'failed' }];
  h.advance(DAY);
  await syncFinance(h.ctx, ...SHOP);
  assert.equal(one<{ status: string }>(h.db, 'SELECT status FROM payouts')?.status, 'failed', 'money sent back by the bank');
});

test('payouts: one that stays in progress for weeks is still read again until it is paid', async () => {
  const { h, api } = await shop([]);
  api.payouts = [{ payoutId: 'SLOW', status: 'processing', amount: { amount: '100000', currency: 'IDR' }, at: iso(3) }];
  await syncFinance(h.ctx, ...SHOP);
  h.advance(20 * DAY);
  await syncFinance(h.ctx, ...SHOP);
  api.payouts[0]!.status = 'paid';
  h.advance(DAY);
  await syncFinance(h.ctx, ...SHOP);
  assert.equal(one<{ status: string }>(h.db, 'SELECT status FROM payouts')?.status, 'paid');
});
