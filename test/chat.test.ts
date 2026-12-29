import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { all, one, openDatabase, run } from '../src/db.ts';
import { CuanApiError, CuanTransportError, type MessageBody } from '../src/cuan/api.ts';
import { DemoApi } from '../src/cuan/demo.ts';
import { CuanHttpClient } from '../src/cuan/http-client.ts';
import type { ChatMessage, Platform, Write } from '../src/cuan/types.ts';
import { checkUnknown, dispatchDue, enqueueMessage, getOutboxRow, recoverInterrupted, resendAfterCheck, retryFailed, sendNow, setSendEnabled } from '../src/domain/outbox.ts';
import { confirmMapping, createSku } from '../src/domain/stock.ts';
import { connectShops } from '../src/domain/sync.ts';
import { readApi, writeApi } from '../src/web/api.ts';
import { harness, type Harness } from './helpers.ts';

const SHOP = { platform: 'tiktok_shop', shopId: 'demo-tiktok-1' } as const;
const CHAT = '7100000000000004821';
const BASE = '/api/shops/tiktok_shop/demo-tiktok-1/chat';
const TEXT = 'Masih ada kak, bisa dikirim hari ini';

/** Each reply first takes the next step: an error is thrown before anything happens, 'lost' delivers it and loses the answer. */
class ChatApi extends DemoApi {
  steps: Array<Error | 'lost'> = [];
  keys: string[] = [];
  override async postMessage(platform: Platform, shopId: string, id: string, body: MessageBody, key: string): Promise<Write> {
    this.keys.push(key);
    const step = this.steps.shift();
    if (step instanceof Error) throw step;
    const answer = await super.postMessage(platform, shopId, id, body, key);
    if (step === 'lost') throw new CuanTransportError('connection reset');
    return answer;
  }
}

async function shop(send = true): Promise<{ h: Harness; api: ChatApi }> {
  const h = harness({ webhookUrl: null });
  const api = new ChatApi({ now: h.ctx.clock });
  h.api = h.ctx.api = api;
  await connectShops(h.ctx);
  setSendEnabled(h.ctx, send);
  return { h, api };
}
const write = (h: Harness, text: string = TEXT) => enqueueMessage(h.ctx, { ...SHOP, conversationId: CHAT, text });
const inShop = async (api: ChatApi): Promise<ChatMessage[]> => (await api.listMessages(SHOP.platform, SHOP.shopId, CHAT, null)).messages;
const get = (h: Harness, path: string) => readApi(h.ctx, path, new URLSearchParams());
const everything = (h: Harness) => JSON.stringify([all(h.db, 'SELECT * FROM outbox'), all(h.db, 'SELECT * FROM activity'), all(h.db, 'SELECT * FROM settings')]);

test('chat: conversations and messages are read from the shop and nothing of them is stored', async () => {
  const { h } = await shop();
  const list = await get(h, BASE);
  assert.equal(list.status, 200);
  const { conversations, canReply } = list.body as any;
  assert.equal(conversations[0].conversationId, CHAT);
  assert.equal(conversations[0].unread, 2);
  assert.equal(canReply, true);
  const open = await get(h, `${BASE}/${CHAT}`);
  assert.equal((open.body as any).messages[0].text, 'Kalau beli 3 bisa dikirim hari ini?', 'newest first');
  assert.equal((open.body as any).reply, null);
  assert.doesNotMatch(everything(h), /dikirim hari ini/);
});

test('chat: a card names an order as known only when it is stored here', async () => {
  const { h } = await shop();
  const card = async () => ((await get(h, `${BASE}/7100000000000003307`)).body as any).messages.find((m: any) => m.orderId === 'DEMO-TT-4100').order;
  assert.equal(await card(), null);
  run(h.db, "INSERT INTO orders (platform, shop_id, order_id, status, synced_at) VALUES ('tiktok_shop', 'demo-tiktok-1', 'DEMO-TT-4100', 'shipped', '')");
  assert.equal((await card()).status, 'shipped');
});

test('chat: a product card tells what can be sold: the master stock when paired, else the number of the shop, never a made-up 0', async () => {
  const { h, api } = await shop();
  const [message] = await inShop(api);
  api.listMessages = async () => ({ messages: [{ ...message!, type: 'product', text: null, productId: 'P1' }, { ...message!, productId: 'GONE' }], nextCursor: null });
  const products = async () => ((await get(h, `${BASE}/${CHAT}`)).body as any).messages.map((m: any) => m.product);
  assert.deepEqual(await products(), [null, null]);
  const variant = (id: string, stock: number | null) => run(h.db, `INSERT INTO variants (platform, shop_id, product_id, variant_id, product_name, variant_name, stock_quantity, refreshed_at)
    VALUES ('tiktok_shop', 'demo-tiktok-1', 'P1', ?, 'Kaos', ?, ?, '2026-12-24T00:00:00Z')`, id, id, stock);
  variant('L', 7);
  variant('M', 99);
  variant('S', null);
  const sku = createSku(h.ctx, { sku: 'KAOS-M', name: 'Kaos M', quantity: 5, buffer: 2 });
  assert.ok(sku.ok);
  confirmMapping(h.ctx, { ...SHOP, productId: 'P1', variantId: 'M', skuId: sku.id });
  assert.deepEqual(await products(), [{ name: 'Kaos', variants: [{ name: 'L', stock: 7 }, { name: 'M', stock: 3 }, { name: 'S', stock: null }] }, null]);
});

test('chat: waiting counts only open conversations where the buyer wrote last, and asks the shop once in two minutes', async () => {
  const { h, api } = await shop();
  let calls = 0;
  const read = api.listConversations.bind(api);
  api.listConversations = async (...args) => { calls++; return read(...args); };
  const waiting = async () => ((await get(h, '/api/chat/waiting')).body as any).shops;
  const rows = (await read(SHOP.platform, SHOP.shopId, null)).conversations;
  const expected = rows.filter((c) => c.canReply && c.lastMessage?.from === 'buyer').length;
  assert.ok(expected > 0 && expected < rows.length);
  assert.deepEqual(await waiting(), [{ ...SHOP, count: expected, more: false }]);
  h.advance(1_000);
  await Promise.all([waiting(), waiting()]);
  assert.equal(calls, 1);
  assert.equal((await writeApi(h.ctx, null, `${BASE}/${CHAT}/reply`, { text: TEXT })).status, 200);
  h.advance(1_000);
  assert.equal((await waiting())[0].count, expected - 1, 'an answer counts at once');
  assert.equal(calls, 2);
  h.advance(120_000);
  // The chat page reads the same list, so the count costs no second call.
  await get(h, BASE);
  await waiting();
  assert.equal(calls, 3);
  assert.doesNotMatch(everything(h), /dikirim hari ini/);
});

test('chat: a count that could not be read is unknown, not 0, and is asked again later; a full page says there may be more', async () => {
  const { h, api } = await shop();
  const page = await api.listConversations(SHOP.platform, SHOP.shopId, null);
  let calls = 0;
  api.listConversations = async () => { calls++; throw new CuanTransportError('connection reset'); };
  const waiting = async () => ((await get(h, '/api/chat/waiting')).body as any).shops[0];
  assert.deepEqual(await waiting(), { ...SHOP, count: null, more: false });
  await waiting();
  assert.equal(calls, 1);
  h.advance(120_000);
  const open = page.conversations.filter((c) => c.canReply && c.lastMessage?.from === 'buyer');
  api.listConversations = async () => ({ conversations: open, nextCursor: 'next' });
  assert.deepEqual(await waiting(), { ...SHOP, count: open.length, more: true });
  run(h.db, "UPDATE shops SET capabilities = 'orders'");
  assert.deepEqual(((await get(h, '/api/chat/waiting')).body as any).shops, []);
});

test('chat: ready replies start with examples, are replaced as a whole and may be empty', async () => {
  const { h } = await shop();
  const read = async () => ((await get(h, '/api/chat/templates')).body as any).templates as string[];
  const save = async (templates: unknown) => writeApi(h.ctx, null, '/api/chat/templates', { templates, was: await read() });
  const examples = await read();
  assert.ok(examples.length > 0);
  for (const bad of [undefined, 'x', [1], ['x'.repeat(501)], Array.from({ length: 21 }, (_, i) => `t${i}`)]) assert.equal((await save(bad)).status, 400);
  assert.deepEqual(await read(), examples, 'a refused list changes nothing');
  assert.equal((await save([' Halo Kak ', '', 'Halo Kak', 'Baris 1\nBaris 2'])).status, 200);
  assert.deepEqual(await read(), ['Halo Kak', 'Baris 1\nBaris 2']);
  assert.equal((await save([])).status, 200);
  assert.deepEqual(await read(), []);
  assert.equal(all(h.db, 'SELECT id FROM outbox').length, 0);
  const stale = await writeApi(h.ctx, null, '/api/chat/templates', { templates: ['Baru'], was: examples });
  assert.equal(stale.status, 400, 'a list changed elsewhere is not overwritten');
  assert.deepEqual(await read(), []);
});

test('chat: a count read before a reply arrived is old, also when it came in later or the queue sent the reply', async () => {
  const { h, api } = await shop();
  const waiting = async () => ((await get(h, '/api/chat/waiting')).body as any).shops[0].count;
  const before = await waiting();
  h.advance(1_000);
  // The list is read, then a reply is sent, and only then the old list comes in.
  const read = api.listConversations.bind(api);
  let release = () => undefined as void;
  api.listConversations = async (...args) => { const page = await read(...args); await new Promise<void>((resolve) => { release = resolve; }); return page; };
  const slow = get(h, BASE);
  await new Promise((resolve) => setImmediate(resolve));
  h.advance(1_000);
  write(h);
  await dispatchDue(h.ctx);
  h.advance(1_000);
  release();
  await slow;
  api.listConversations = read;
  assert.equal(await waiting(), before - 1);
});

test('chat: one shop that fails leaves the count of the other; only the first page is counted, and that is said', async () => {
  const { h, api } = await shop();
  run(h.db, `INSERT INTO shops (platform, shop_id, capabilities) SELECT platform, 'second', capabilities FROM shops WHERE shop_id = 'demo-tiktok-1'`);
  const page = await api.listConversations(SHOP.platform, SHOP.shopId, null);
  api.listConversations = async (_platform, shopId) => {
    if (shopId === 'second') throw new CuanApiError('ACCESS_DENIED', 403, false, 'ACCESS_DENIED');
    return { ...page, nextCursor: 'next' };
  };
  const rows = async () => Object.fromEntries(((await get(h, '/api/chat/waiting')).body as any).shops.map((s: any) => [s.shopId, [s.count, s.more]]));
  const count = page.conversations.filter((c) => c.canReply && c.lastMessage?.from === 'buyer').length;
  assert.deepEqual(await rows(), { 'demo-tiktok-1': [count, true], second: [null, false] });
  h.advance(120_000);
  api.listConversations = async () => ({ conversations: [], nextCursor: 'next' });
  assert.deepEqual((await rows())['demo-tiktok-1'], [null, false], 'an empty page with more behind it says nothing');
});

test('chat: a failed read is a failure, not an empty list; a shop without chat is refused without a call', async () => {
  const { h, api } = await shop();
  api.listConversations = async () => { throw new CuanApiError('ACCESS_DENIED', 403, false, 'ACCESS_DENIED'); };
  const answer = await get(h, BASE);
  assert.equal(answer.status, 502);
  assert.match((answer.body as any).error.message, /izin/);
  api.listConversations = async () => { throw new Error('must not be called'); };
  assert.equal((await get(h, '/api/shops/shopee/demo-shopee-1/chat')).status, 409);
  assert.equal((await get(h, `${BASE}/${encodeURIComponent('../../orders')}`)).status, 404);
});

test('reply: sent once; the text is not kept here and never in the summary or the log', async () => {
  const { h, api } = await shop();
  const answer = await writeApi(h.ctx, null, `${BASE}/${CHAT}/reply`, { text: `  ${TEXT}\n` });
  assert.equal((answer.body as any).outcome, 'sent');
  assert.equal((await inShop(api))[0]!.text, TEXT);
  assert.equal(api.keys.length, 1);
  assert.match(api.keys[0]!, /^omni-/);
  assert.doesNotMatch(everything(h), /Masih ada kak/);
});

test('reply: empty, too long, or in a shop that cannot be answered is refused before the queue', async () => {
  const { h, api } = await shop();
  for (const text of ['', '  \n', 'x'.repeat(2001), 5]) assert.equal((await writeApi(h.ctx, null, `${BASE}/${CHAT}/reply`, { text })).status, 400);
  run(h.db, "UPDATE shops SET capabilities = 'orders,chat' WHERE platform = 'tiktok_shop'");
  assert.equal((await writeApi(h.ctx, null, `${BASE}/${CHAT}/reply`, { text: TEXT })).status, 400);
  assert.equal(((await get(h, BASE)).body as any).canReply, false);
  assert.equal(one<{ n: number }>(h.db, 'SELECT COUNT(*) AS n FROM outbox')!.n, 0);
  assert.equal(api.keys.length, 0);
});

test('reply: dry run records it, a newer one takes its place, and it is never sent late', async () => {
  const { h, api } = await shop(false);
  const first = write(h, 'Balasan pertama')!;
  assert.equal(await sendNow(h.ctx, first), null);
  const second = write(h, 'Balasan kedua')!;
  assert.deepEqual([getOutboxRow(h.db, first)!.status, getOutboxRow(h.db, first)!.payload], ['superseded', '{}']);
  assert.equal(((await get(h, `${BASE}/${CHAT}`)).body as any).reply.text, 'Balasan kedua');
  h.advance(31 * 60_000);
  await dispatchDue(h.ctx);
  assert.deepEqual([getOutboxRow(h.db, second)!.status, getOutboxRow(h.db, second)!.payload], ['superseded', '{}'], 'its text is removed while sending is off');
  const third = write(h, 'Balasan ketiga')!;
  h.advance(31 * 60_000);
  setSendEnabled(h.ctx, true);
  await dispatchDue(h.ctx);
  assert.equal(getOutboxRow(h.db, third)!.status, 'failed');
  assert.equal(api.keys.length, 0);
});

test('reply: a busy API is tried again with the same key, and the next reply waits for it', async () => {
  const { h, api } = await shop();
  api.steps = [new CuanApiError('RATE_LIMITED', 429, true, 'RATE_LIMITED')];
  const id = write(h)!;
  assert.equal(await sendNow(h.ctx, id), 'pending');
  assert.equal(write(h, 'Yang lain'), null);
  h.advance(61_000);
  await dispatchDue(h.ctx);
  assert.equal(getOutboxRow(h.db, id)!.status, 'sent');
  assert.equal(new Set(api.keys).size, 1);
});

test('reply: a refused one keeps its text for a retry with a new key', async () => {
  const { h, api } = await shop();
  api.steps = [new CuanApiError('PROVIDER_ERROR', 500, false, 'PROVIDER_ERROR')];
  const id = write(h)!;
  assert.equal(await sendNow(h.ctx, id), 'failed');
  assert.equal(((await get(h, `${BASE}/${CHAT}`)).body as any).reply.text, TEXT);
  h.advance(3 * 3600_000);
  assert.equal(retryFailed(h.ctx, id), true);
  await dispatchDue(h.ctx);
  assert.equal(getOutboxRow(h.db, id)!.status, 'sent');
  assert.equal(new Set(api.keys).size, 2);
});

test('reply: once a newer one is written, an older failed one can no longer be sent', async () => {
  const { h, api } = await shop();
  api.steps = [new CuanApiError('PROVIDER_ERROR', 500, false, 'PROVIDER_ERROR')];
  const old = write(h, 'Besok dikirim')!;
  assert.equal(await sendNow(h.ctx, old), 'failed');
  assert.equal(await sendNow(h.ctx, write(h, 'Maaf, stoknya habis')!), 'sent');
  assert.deepEqual([getOutboxRow(h.db, old)!.status, getOutboxRow(h.db, old)!.payload], ['superseded', '{}']);
  assert.equal(retryFailed(h.ctx, old), false);
});

test('reply: tries that keep failing end after 30 minutes, and the text is gone a day later', async () => {
  const { h, api } = await shop();
  api.steps = Array.from({ length: 9 }, () => new CuanApiError('RATE_LIMITED', 429, true, 'RATE_LIMITED'));
  const id = write(h)!;
  await sendNow(h.ctx, id);
  for (let minute = 0; minute < 31; minute++) {
    h.advance(60_000);
    await dispatchDue(h.ctx);
  }
  const tries = api.keys.length;
  assert.equal(getOutboxRow(h.db, id)!.status, 'failed');
  api.steps = [];
  h.advance(2 * 3600_000);
  await dispatchDue(h.ctx);
  assert.equal(api.keys.length, tries, 'never sent late');
  h.advance(24 * 3600_000);
  await dispatchDue(h.ctx);
  assert.deepEqual([getOutboxRow(h.db, id)!.status, getOutboxRow(h.db, id)!.payload], ['superseded', '{}']);
});

test('reply: one that may still be running at the API is unknown at once, never replaced or tried with a new key', async () => {
  for (const error of [new CuanApiError('REQUEST_IN_PROGRESS', 409, true, 'REQUEST_IN_PROGRESS'), new CuanApiError('HTTP_503', 503, true, 'HTTP_503')]) {
    const { h, api } = await shop();
    api.steps = [error];
    const id = write(h)!;
    assert.equal(await sendNow(h.ctx, id), 'unknown', error.code);
    setSendEnabled(h.ctx, false);
    assert.equal(write(h, 'Yang lain'), null);
    h.advance(3600_000);
    await dispatchDue(h.ctx);
    assert.equal(getOutboxRow(h.db, id)!.status, 'unknown');
    assert.equal(retryFailed(h.ctx, id), false);
  }
});

test('reply: a check that ends after the seller sent it again changes nothing', async () => {
  const { h, api } = await shop();
  api.steps = [new CuanTransportError('connection reset')];
  const id = write(h)!;
  await sendNow(h.ctx, id);
  assert.equal(await checkUnknown(h.ctx, id), 'mismatch');
  const read = api.listMessages.bind(api);
  api.listMessages = async (...args) => {
    api.listMessages = read;
    assert.equal(resendAfterCheck(h.ctx, id).ok, true);
    await dispatchDue(h.ctx);
    return read(...args);
  };
  assert.equal(await checkUnknown(h.ctx, id), null);
  assert.deepEqual(all<{ status: string }>(h.db, "SELECT status FROM outbox WHERE kind = 'message' ORDER BY id").map((r) => r.status), ['superseded', 'sent']);
});

test('reply: switching sending off while one waits for its next try leaves the chat usable', async () => {
  const { h, api } = await shop();
  api.steps = [new CuanApiError('RATE_LIMITED', 429, true, 'RATE_LIMITED')];
  const id = write(h)!;
  assert.equal(await sendNow(h.ctx, id), 'pending');
  setSendEnabled(h.ctx, false);
  assert.notEqual(write(h, 'Yang lain'), null);
  assert.equal(getOutboxRow(h.db, id)!.status, 'superseded');
});

test('reply: the same words sent a moment before do not count as this one', async () => {
  const { h, api } = await shop();
  assert.equal(await sendNow(h.ctx, write(h, 'Ya kak')!), 'sent');
  h.advance(40_000);
  api.steps = [new CuanTransportError('connection reset')];
  const id = write(h, 'Ya kak')!;
  assert.equal(await sendNow(h.ctx, id), 'unknown');
  assert.equal(await checkUnknown(h.ctx, id), 'mismatch');
});

test('reply: a lost answer is unknown and never sent again; reading the chat settles it', async () => {
  const { h, api } = await shop();
  api.steps = ['lost'];
  const id = write(h)!;
  assert.equal(await sendNow(h.ctx, id), 'unknown');
  h.advance(3600_000);
  await dispatchDue(h.ctx);
  assert.equal(api.keys.length, 1);
  assert.equal(write(h, 'Yang lain'), null, 'the next reply waits');
  assert.equal(await checkUnknown(h.ctx, id), 'match');
  assert.deepEqual([getOutboxRow(h.db, id)!.status, getOutboxRow(h.db, id)!.payload], ['sent', '{}']);
});

test('reply: one that did not arrive is sent again only by the seller, once, as a new change', async () => {
  const { h, api } = await shop();
  // The same words from before do not count as this reply.
  assert.equal(await sendNow(h.ctx, write(h)!), 'sent');
  h.advance(10 * 60_000);
  api.steps = [new CuanApiError('EXECUTION_OUTCOME_UNKNOWN', 500, false, 'EXECUTION_OUTCOME_UNKNOWN')];
  const id = write(h)!;
  assert.equal(await sendNow(h.ctx, id), 'unknown');
  assert.equal(resendAfterCheck(h.ctx, id).ok, false, 'not before a check');
  assert.equal(await checkUnknown(h.ctx, id), 'mismatch');
  assert.equal(resendAfterCheck(h.ctx, id).ok, true);
  await dispatchDue(h.ctx);
  assert.equal(new Set(api.keys).size, 3);
  assert.equal((await inShop(api)).filter((m) => m.text === TEXT).length, 2);
  assert.equal(resendAfterCheck(h.ctx, id).ok, false, 'not twice');
});

test('reply: a check that cannot read the chat leaves the reply unknown; so does a stop in the middle', async () => {
  const { h, api } = await shop();
  api.steps = ['lost'];
  const id = write(h)!;
  await sendNow(h.ctx, id);
  const read = api.listMessages.bind(api);
  api.listMessages = async () => { throw new CuanTransportError('timeout'); };
  assert.equal(await checkUnknown(h.ctx, id), 'error');
  assert.equal(getOutboxRow(h.db, id)!.status, 'unknown');
  api.listMessages = read;
  run(h.db, "UPDATE outbox SET status = 'sending' WHERE id = ?", id);
  assert.equal(recoverInterrupted(h.ctx), 1);
  assert.equal(getOutboxRow(h.db, id)!.status, 'unknown');
});

test('http client: chat addresses, page size and the reply with its key', async () => {
  const seen: Array<{ url: string; method: string; key: string | null; body: unknown }> = [];
  const client = new CuanHttpClient('https://api.example.test/v1', 'k', (async (url: URL, init: RequestInit) => {
    seen.push({ url: String(url), method: init.method!, key: new Headers(init.headers).get('Idempotency-Key'), body: init.body ?? null });
    return Response.json(init.method === 'POST' ? { status: 'applied', changeId: 'c', result: {} } : { conversations: [], messages: [], nextCursor: null });
  }) as typeof fetch);
  await client.listConversations('tiktok_shop', 's', null);
  await client.listMessages('tiktok_shop', 's', 'a/b', 'next');
  await client.postMessage('tiktok_shop', 's', 'c1', { text: 'x' }, 'omni-1');
  assert.deepEqual(seen, [
    { url: 'https://api.example.test/v1/shops/tiktok_shop/s/conversations?limit=20', method: 'GET', key: null, body: null },
    { url: 'https://api.example.test/v1/shops/tiktok_shop/s/conversations/a%2Fb/messages?cursor=next&limit=20', method: 'GET', key: null, body: null },
    { url: 'https://api.example.test/v1/shops/tiktok_shop/s/conversations/c1/messages', method: 'POST', key: 'omni-1', body: '{"text":"x"}' },
  ]);
});

test('database: a queue from before chat replies keeps its rows and then takes one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'omni-chat-'));
  try {
    const file = join(dir, 'old.db');
    openDatabase(file).close();
    const old = new DatabaseSync(file);
    const made = (old.prepare("SELECT sql FROM sqlite_master WHERE name = 'outbox'").get() as { sql: string }).sql;
    const before = made.replace(", 'message'", '').replace(/ {2}-- Only for a chat reply:.*\n {2}conversation_id TEXT,\n {2}expires_at TEXT,\n {2}message_id TEXT,\n/, '');
    assert.doesNotMatch(before, /message|conversation/);
    old.exec(`DROP TABLE outbox; ${before};
      INSERT INTO outbox (id, idempotency_key, kind, platform, shop_id, payload, summary, status, created_at, updated_at) VALUES (7, 'omni-old', 'ship', 'shopee', 's', '{}', 'lama', 'unknown', 'a', 'b')`);
    old.close();
    for (let start = 0; start < 2; start++) {
      const db = openDatabase(file);
      assert.deepEqual({ ...one<object>(db, 'SELECT id, idempotency_key, status, conversation_id FROM outbox WHERE id = 7') }, { id: 7, idempotency_key: 'omni-old', status: 'unknown', conversation_id: null });
      run(db, "INSERT INTO outbox (idempotency_key, kind, platform, shop_id, payload, summary, status, created_at, updated_at) VALUES (?, 'message', 'tiktok_shop', 's', '{}', 'baru', 'sent', 'a', 'b')", `omni-${start}`);
      assert.deepEqual(all<{ name: string }>(db, "SELECT name FROM sqlite_master WHERE tbl_name LIKE 'outbox%' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((r) => r.name), ['outbox', 'outbox_due', 'outbox_target']);
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
