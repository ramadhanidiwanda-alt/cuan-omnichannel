import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

// The browser code is not part of the server build: Node reads it as it is, with the "@/" path of the bundler.
const WEB = pathToFileURL(resolve('web/src') + '/').href;
registerHooks({ resolve: (name, context, next) => next(name.startsWith('@/') ? `${WEB}${name.slice(2)}.ts` : name, context) });
type Shop = { platform: string; shopId: string; name: string | null; caps: string[] };
const { sidesOf } = await import(`${WEB}lib/report-scope.ts`) as { sidesOf: (shops: Shop[]) => Array<{ key: string; query: string; shops: Shop[] }> };

const shop = (platform: string, shopId: string, caps = ['orders']): Shop => ({ platform, shopId, name: null, caps });
const sides = (...shops: Shop[]) => sidesOf(shops).map((s) => [s.query, ...s.shops.map((x) => `${x.platform}:${x.shopId}`)]);

test('report scope: Shopee never shares a block with another platform', () => {
  assert.deepEqual(sides(shop('tiktok_shop', 't'), shop('shopee', 'a'), shop('scalev', 'c'), shop('shopee', 'b')), [
    ['group=shopee', 'shopee:a', 'shopee:b'], ['group=other', 'tiktok_shop:t', 'scalev:c'],
  ]);
});

test('report scope: one block when only one side is connected, and none without shops', () => {
  assert.deepEqual(sides(shop('shopee', 'a'), shop('shopee', 'b')), [['', 'shopee:a', 'shopee:b']]);
  assert.deepEqual(sides(shop('tiktok_shop', 't'), shop('scalev', 'c')), [['', 'tiktok_shop:t', 'scalev:c']]);
  assert.deepEqual(sides(), []);
});

test('report scope: a Shopee shop without orders still keeps the request of the others apart, as the server demands', () => {
  assert.deepEqual(sides(shop('shopee', 'a', ['products']), shop('tiktok_shop', 't')), [['group=other', 'tiktok_shop:t']]);
});
