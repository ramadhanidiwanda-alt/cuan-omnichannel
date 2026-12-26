import { test } from 'node:test';
import assert from 'node:assert/strict';
import { all, run } from '../src/db.ts';
import { costOn, costSteps } from '../src/domain/costs.ts';
import { parseDay } from '../src/domain/reports/scope.ts';
import type { CostsData } from '../src/domain/report-types.ts';
import { readApi, writeApi } from '../src/web/api.ts';
import { addSku, countRows, harness, type Harness } from './helpers.ts';

function setup(): Harness & { skuId: number } {
  const h = harness();
  run(h.db, "INSERT INTO shops (platform, shop_id, capabilities) VALUES ('shopee', 's1', 'orders,finance'), ('scalev', 'c1', 'orders')");
  return { ...h, skuId: addSku(h, 'A', 5) };
}
const post = async (h: Harness, path: string, body: Record<string, unknown>) => (await writeApi(h.ctx, null, `/api/costs/${path}`, body)).status;
const read = async (h: Harness) => (await readApi(h.ctx, '/api/costs', new URLSearchParams())).body as CostsData;

test('a cost price holds from its day until the next one; earlier days use the first', () => {
  const h = setup();
  run(h.db, "INSERT INTO sku_costs (sku_id, amount, valid_from, created_at) VALUES (?, 20, '2026-12-10', ''), (?, 10, '2026-12-01', '')", h.skuId, h.skuId);
  const steps = costSteps(h.db).get(h.skuId);
  const on = (day: string) => costOn(steps, parseDay(day)!);
  assert.deepEqual(on('2026-11-30'), { amount: 10, backdated: true });
  assert.deepEqual(on('2026-12-01'), { amount: 10, backdated: false });
  assert.deepEqual(on('2026-12-09'), { amount: 10, backdated: false });
  assert.deepEqual(on('2026-12-10'), { amount: 20, backdated: false });
  assert.equal(costOn(undefined, 0), null);
});

test('cost prices: the same date is replaced, the newest is listed first, and one can be removed', async () => {
  const h = setup();
  const save = (amount: unknown, from: unknown, skuId: unknown = h.skuId) => post(h, 'sku', { skuId, amount, from });
  assert.equal(await save(1000, '2026-12-01'), 200);
  assert.equal(await save(1500, '2026-12-01'), 200);
  assert.equal(await save(2000, '2027-01-01'), 200);
  let sku = (await read(h)).skus[0]!;
  assert.deepEqual(sku.costs.map((c) => [c.amount, c.from]), [[2000, '2027-01-01'], [1500, '2026-12-01']]);
  assert.equal(sku.current, 1500, 'a future price is not used yet');
  assert.equal(await post(h, 'sku/remove', { id: sku.costs[1]!.id }), 200);
  assert.equal(await post(h, 'sku/remove', { id: sku.costs[1]!.id }), 404);
  sku = (await read(h)).skus[0]!;
  assert.equal(sku.costs.length, 1);

  for (const amount of [-1, Number.NaN, Infinity, 1e12 + 1, '1000', null]) assert.equal(await save(amount, '2026-12-01'), 400, String(amount));
  for (const from of ['2026-02-30', '', '01-12-2026', '2027-12-25', null]) assert.equal(await save(1, from), 400, String(from));
  assert.equal(await save(0, '2026-12-02'), 200, 'a gift can cost nothing');
  assert.equal(await save(1, '2026-12-01', 999), 404);
  assert.equal(await save(1, '2026-12-01', '1'), 404);
});

test('expenses: checked, stored for a shop or the whole business, and removed', async () => {
  const h = setup();
  const good = { date: '2026-12-10', category: 'ads', amount: 25_000.5, note: ' Iklan ', platform: '', shopId: '' };
  const save = (change: Record<string, unknown>) => post(h, 'expense', { ...good, ...change });
  assert.equal(await save({}), 200);
  assert.equal(await save({ platform: 'shopee', shopId: 's1', note: null, date: '2026-12-11' }), 200);
  for (const bad of [{ amount: 0 }, { amount: -5 }, { amount: '5' }, { amount: 2e12 }, { category: 'food' }, { date: '2026-11-31' }, { date: '2028-01-01' }, { note: 'x'.repeat(201) }]) {
    assert.equal(await save(bad), 400, JSON.stringify(bad));
  }
  for (const shop of [{ platform: 'shopee', shopId: 'other' }, { platform: 'shopee' }, { shopId: 's1' }]) assert.equal(await save(shop), 404, JSON.stringify(shop));
  const { expenses, today } = await read(h);
  assert.equal(today, '2026-12-24');
  assert.deepEqual(expenses.map(({ id: _, ...e }) => e), [
    { date: '2026-12-11', category: 'ads', amount: 25_000.5, note: null, shop: { platform: 'shopee', shopId: 's1' } },
    { date: '2026-12-10', category: 'ads', amount: 25_000.5, note: 'Iklan', shop: null },
  ]);
  assert.equal(await post(h, 'expense/remove', { id: expenses[0]!.id }), 200);
  assert.equal(await post(h, 'expense/remove', { id: expenses[0]!.id }), 404);
  assert.equal(await post(h, 'expense/remove', {}), 404);
  assert.equal(countRows(h.db, 'SELECT id FROM expenses'), 1);
});

test('fee estimate: 0 to 100 percent per shop; null removes it', async () => {
  const h = setup();
  const save = (percent: unknown, shopId = 'c1') => post(h, 'fee', { platform: 'scalev', shopId, percent });
  assert.equal(await save(8.5), 200);
  assert.deepEqual((await read(h)).fees, [
    { platform: 'scalev', shopId: 'c1', name: null, percent: 8.5, actual: false },
    { platform: 'shopee', shopId: 's1', name: null, percent: null, actual: true },
  ]);
  for (const percent of [-1, 101, '5', undefined]) assert.equal(await save(percent), 400, String(percent));
  assert.equal(await save(5, 'other'), 404);
  assert.equal(await save(null), 200);
  assert.equal((await read(h)).fees[0]!.percent, null);
});

test('the activity log names what changed, never an amount', async () => {
  const h = setup();
  await post(h, 'sku', { skuId: h.skuId, amount: 73_123, from: '2026-12-01' });
  await post(h, 'expense', { date: '2026-12-10', category: 'salary', amount: 73_123, note: 'rahasia 73123' });
  await post(h, 'fee', { platform: 'scalev', shopId: 'c1', percent: 73.123 });
  const text = all<{ message: string }>(h.db, 'SELECT message FROM activity').map((r) => r.message).join('\n');
  assert.match(text, /Harga modal A disimpan/);
  assert.match(text, /Biaya tanggal 2026-12-10 dicatat/);
  assert.doesNotMatch(text, /73|rahasia/);
});
