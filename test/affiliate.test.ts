import { test } from 'node:test';
import assert from 'node:assert/strict';
import { all, one } from '../src/db.ts';
import { CuanApiError, CuanTransportError, type RangeQuery } from '../src/cuan/api.ts';
import { DemoApi } from '../src/cuan/demo.ts';
import type { AffiliateOrder } from '../src/cuan/types.ts';
import { syncAffiliate } from '../src/domain/affiliate-sync.ts';
import type { AffiliateReport } from '../src/domain/report-types.ts';
import { connectShops, getSyncState } from '../src/domain/sync.ts';
import { readApi } from '../src/web/api.ts';
import { harness, START, type Harness } from './helpers.ts';

const SHOPEE = ['shopee', 'demo-shopee-1'] as const;
const TIKTOK = ['tiktok_shop', 'demo-tiktok-1'] as const;
const DAY = 24 * 3600_000;
const ago = (days: number) => new Date(START - days * DAY).toISOString();
const idr = (amount: string) => ({ amount, currency: 'IDR' });
const row = (orderId: string, days: number, more: Partial<AffiliateOrder> = {}): AffiliateOrder => ({
  orderId, productId: 'P-1001', variantId: 'V-1', name: 'Kaos', quantity: 1, creator: 'rina', status: 'pending', platformStatus: 'X',
  sales: idr('100000'), commission: idr('8000'), commissionState: 'estimated', createdAt: ago(days), ...more,
});

/** Answers in pages of two, with the end of a range left out as the API does. */
class AffiliateApi extends DemoApi {
  rows: AffiliateOrder[] = [];
  asked: RangeQuery[] = [];
  failOnPage: { cursor: string | null; error: Error } | null = null;
  override async listAffiliateOrders(query: RangeQuery) {
    this.asked.push(query);
    if (this.failOnPage && query.cursor === this.failOnPage.cursor) throw this.failOnPage.error;
    const found = this.rows.filter((r) => Date.parse(r.createdAt) >= Date.parse(query.from) && Date.parse(r.createdAt) < Date.parse(query.to));
    const i = Number(query.cursor ?? 0);
    return { affiliateOrders: structuredClone(found.slice(i, i + 2)), nextCursor: i + 2 < found.length ? String(i + 2) : null };
  }
}
async function shop(rows: AffiliateOrder[]): Promise<{ h: Harness; api: AffiliateApi }> {
  const h = harness({ webhookUrl: null });
  const api = new AffiliateApi({ now: h.ctx.clock });
  api.rows = rows;
  h.api = h.ctx.api = api;
  await connectShops(h.ctx);
  return { h, api };
}
const stored = (h: Harness) => all<{ order_id: string; status: string; commission_state: string }>(h.db, 'SELECT * FROM affiliate_orders ORDER BY created_at DESC, id').map((r) => `${r.order_id} ${r.status} ${r.commission_state}`);
async function report(h: Harness, query: string): Promise<{ status: number; body: AffiliateReport }> {
  return await readApi(h.ctx, '/api/reports/affiliate', new URLSearchParams(query)) as { status: number; body: AffiliateReport };
}
const near = (h: Harness, extra = '') => report(h, `from=2026-12-18&to=2026-12-24&shop=shopee:demo-shopee-1${extra}`);

test('affiliate: the first run reads 90 days in short ranges, and equal rows of one order are both kept', async () => {
  const { h, api } = await shop([row('A', 1), row('A', 1), row('B', 1), row('OLD', 80), row('TOO-OLD', 95)]);
  assert.equal(await syncAffiliate(h.ctx, ...SHOPEE), 'ok');
  assert.deepEqual(stored(h), ['A pending estimated', 'A pending estimated', 'B pending estimated', 'OLD pending estimated']);
  for (const q of api.asked) assert.ok(Date.parse(q.to) - Date.parse(q.from) <= 15 * DAY);
  await syncAffiliate(h.ctx, ...SHOPEE);
  assert.equal(stored(h).length, 4, 'reading again adds nothing');
});

test('affiliate: an old commission that becomes final is seen within a day, and a row that is gone disappears', async () => {
  const { h, api } = await shop([row('OLD', 60), row('GONE', 2)]);
  await syncAffiliate(h.ctx, ...SHOPEE);
  api.rows = [row('OLD', 60, { status: 'completed', commissionState: 'final' })];
  h.advance(3600_000);
  await syncAffiliate(h.ctx, ...SHOPEE);
  assert.deepEqual(stored(h), ['OLD pending estimated'], 'the usual run reads only the last days');
  h.advance(DAY);
  await syncAffiliate(h.ctx, ...SHOPEE);
  assert.deepEqual(stored(h), ['OLD completed final']);
});

test('affiliate: when the daily reading of open orders fails, the next run does it', async () => {
  const { h, api } = await shop([row('OLD', 60)]);
  await syncAffiliate(h.ctx, ...SHOPEE);
  api.rows = [row('OLD', 60, { status: 'completed', commissionState: 'final' })];
  h.advance(DAY + 1000);
  api.failOnPage = { cursor: null, error: new CuanTransportError('timeout') };
  assert.equal(await syncAffiliate(h.ctx, ...SHOPEE), 'failed');
  api.failOnPage = null;
  h.advance(3600_000);
  await syncAffiliate(h.ctx, ...SHOPEE);
  assert.deepEqual(stored(h), ['OLD completed final']);
});

test('affiliate: an old range that keeps failing does not hold back the newest orders', async () => {
  const { h, api } = await shop([row('OLD', 60)]);
  await syncAffiliate(h.ctx, ...SHOPEE);
  h.advance(DAY + 1000);
  api.rows.push(row('NEW', -1));
  const read = api.listAffiliateOrders.bind(api);
  api.listAffiliateOrders = async (query) => {
    if (Date.parse(query.from) < START - 30 * DAY) throw new CuanTransportError('timeout');
    return read(query);
  };
  assert.equal(await syncAffiliate(h.ctx, ...SHOPEE), 'failed');
  assert.deepEqual(stored(h), ['NEW pending estimated', 'OLD pending estimated']);
});

test('affiliate: a page that fails keeps the old rows and the run is read again in full', async () => {
  const { h, api } = await shop([row('A', 1), row('B', 1.1), row('C', 1.2)]);
  await syncAffiliate(h.ctx, ...SHOPEE);
  api.rows = [row('A', 1, { status: 'cancelled' }), row('B', 1.1), row('C', 1.2)];
  for (const error of [new CuanTransportError('timeout'), new CuanApiError('ACCESS_DENIED', 403, false, 'ACCESS_DENIED')]) {
    api.failOnPage = { cursor: '2', error };
    assert.equal(await syncAffiliate(h.ctx, ...SHOPEE), 'failed');
    assert.equal(stored(h)[0], 'A pending estimated');
  }
  assert.equal(getSyncState(h.db, 'affiliate:shopee:demo-shopee-1')?.error_code, 'ACCESS_DENIED');
  const failed = await near(h);
  assert.equal(failed.body.sync.state, 'failed');
  assert.match(failed.body.sync.error!.message, /izin/);
  api.failOnPage = null;
  assert.equal(await syncAffiliate(h.ctx, ...SHOPEE), 'ok');
  assert.equal(stored(h)[0], 'A cancelled estimated');
});

test('affiliate: a shop without the permission is not asked', async () => {
  const { h, api } = await shop([]);
  assert.equal(await syncAffiliate(h.ctx, 'scalev', 'demo-scalev-1'), 'disabled');
  assert.equal(api.asked.length, 0);
});

test('affiliate report: sums, creators and what is missing', async () => {
  const { h } = await shop([
    row('A', 1), row('A', 1, { productId: 'P-1002', name: 'Tote', sales: idr('50000.50'), commission: idr('4000'), commissionState: 'final', status: 'completed' }),
    row('B', 2, { creator: 'budi', quantity: 3, sales: idr('300000'), commission: null }),
    row('C', 2, { status: 'cancelled' }), row('D', 3, { sales: { amount: '10', currency: 'USD' }, commission: { amount: '1', currency: 'USD' } }),
    row('BEFORE', 9, { creator: null }),
  ]);
  await syncAffiliate(h.ctx, ...SHOPEE);
  const { status, body } = await near(h);
  assert.equal(status, 200);
  assert.deepEqual(body.sales, { value: 450000.5, before: 100000 });
  assert.deepEqual(body.orders, { value: 2, before: 1 });
  assert.deepEqual(body.commission, { value: 12000, before: 8000, final: 4000 });
  assert.deepEqual([body.cancelled, body.withoutAmount, body.otherCurrency, body.rowCount], [1, 1, 1, 5]);
  assert.deepEqual(body.creators, [
    { creator: 'budi', orders: 1, units: 3, sales: 300000, commission: null },
    { creator: 'rina', orders: 1, units: 2, sales: 150000.5, commission: 12000 },
  ]);
  assert.equal(body.days.length, 7);
  assert.equal(body.days.reduce((sum, d) => sum + (d.sales ?? 0), 0), body.sales.value);
  assert.equal(body.rows.find((r) => r.orderId === 'B')!.commission, null, 'not told is not zero');
  assert.equal(body.rows.find((r) => r.orderId === 'D')!.sales, null);
});

test('affiliate report: nothing is compared with days that were never read', async () => {
  const { h } = await shop([row('A', 1)]);
  const unread = (await near(h)).body;
  assert.deepEqual([unread.sales, unread.orders, unread.commission.value], [{ value: null, before: null }, { value: null, before: null }, null], 'not read is not zero');
  assert.equal((await near(h)).body.sync.state, null);
  await syncAffiliate(h.ctx, ...SHOPEE);
  assert.equal((await near(h)).body.dataFrom, '2026-09-26');
  assert.equal((await near(h)).body.sales.before, 0);
  assert.equal((await report(h, 'from=2026-09-01&to=2026-09-10&shop=shopee:demo-shopee-1')).body.sales.value, null, 'before the first read day');
  assert.equal((await report(h, 'from=2026-10-20&to=2026-12-24&shop=shopee:demo-shopee-1')).body.sales.before, null);
});

test('affiliate report: Shopee is never added to another platform', async () => {
  const { h } = await shop([row('A', 1)]);
  await syncAffiliate(h.ctx, ...SHOPEE);
  await syncAffiliate(h.ctx, ...TIKTOK);
  assert.equal((await report(h, '')).status, 400);
  const other = await report(h, 'group=other&from=2026-12-18&to=2026-12-24');
  assert.deepEqual(other.body.rows.map((r) => r.platform), ['tiktok_shop']);
  assert.deepEqual(other.body.shopsWithout.map((s) => s.platform), ['scalev']);
  const none = await report(h, 'shop=scalev:demo-scalev-1');
  assert.deepEqual([none.body.available, none.body.sales], [false, { value: 0, before: null }]);
});

test('affiliate: in the demo the commission is the affiliate fee of the same order', async () => {
  const h = harness({ webhookUrl: null });
  const demo = new DemoApi({ now: h.ctx.clock, showcase: true });
  h.api = h.ctx.api = demo;
  await connectShops(h.ctx);
  await syncAffiliate(h.ctx, ...TIKTOK);
  const first = one<{ order_id: string; total: number }>(h.db, "SELECT order_id, SUM(commission_amount) AS total FROM affiliate_orders WHERE platform = 'tiktok_shop' GROUP BY order_id LIMIT 1")!;
  const fee = (await demo.getOrderFinance('tiktok_shop', 'demo-tiktok-1', first.order_id)).fees.find((f) => f.type === 'affiliate')!;
  assert.ok(Math.abs(Number(fee.amount.amount) - first.total) <= 1);
});
