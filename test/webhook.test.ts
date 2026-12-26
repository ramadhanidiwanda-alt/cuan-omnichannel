import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { verifyWebhookSignature, MAX_SKEW_SECONDS } from '../src/domain/webhook.ts';

const SECRET = 'whsec_test_secret_value_0123456789';
const BODY = '{"id":"evt_1","type":"order.created","platform":"shopee","shopId":"s1","orderId":"o1"}';
const NOW = 1_798_099_200;

function sign(secret: string, ts: number, body: string): string {
  return 'v1=' + createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
}

test('a correctly signed body within the time window is accepted', () => {
  const r = verifyWebhookSignature({ secret: SECRET, timestamp: String(NOW), signature: sign(SECRET, NOW, BODY), rawBody: BODY, nowSeconds: NOW });
  assert.deepEqual(r, { ok: true });
});

test('the whole secret, including the whsec_ prefix, is the HMAC key', () => {
  const withoutPrefix = SECRET.slice('whsec_'.length);
  const r = verifyWebhookSignature({ secret: SECRET, timestamp: String(NOW), signature: sign(withoutPrefix, NOW, BODY), rawBody: BODY, nowSeconds: NOW });
  assert.equal(r.ok, false);
});

test('a changed byte in the body is rejected', () => {
  const r = verifyWebhookSignature({ secret: SECRET, timestamp: String(NOW), signature: sign(SECRET, NOW, BODY), rawBody: BODY.replace('o1', 'o2'), nowSeconds: NOW });
  assert.deepEqual(r, { ok: false, reason: 'mismatch' });
});

test('a timestamp outside the five minute window is rejected, both old and new', () => {
  const old = NOW - MAX_SKEW_SECONDS - 1;
  const future = NOW + MAX_SKEW_SECONDS + 1;
  assert.deepEqual(verifyWebhookSignature({ secret: SECRET, timestamp: String(old), signature: sign(SECRET, old, BODY), rawBody: BODY, nowSeconds: NOW }), { ok: false, reason: 'stale' });
  assert.deepEqual(verifyWebhookSignature({ secret: SECRET, timestamp: String(future), signature: sign(SECRET, future, BODY), rawBody: BODY, nowSeconds: NOW }), { ok: false, reason: 'stale' });
});

test('missing or malformed headers are rejected without a crash', () => {
  assert.deepEqual(verifyWebhookSignature({ secret: SECRET, timestamp: undefined, signature: 'v1=x', rawBody: BODY, nowSeconds: NOW }), { ok: false, reason: 'missing' });
  assert.deepEqual(verifyWebhookSignature({ secret: SECRET, timestamp: String(NOW), signature: undefined, rawBody: BODY, nowSeconds: NOW }), { ok: false, reason: 'missing' });
  assert.deepEqual(verifyWebhookSignature({ secret: SECRET, timestamp: 'abc', signature: 'v1=x', rawBody: BODY, nowSeconds: NOW }), { ok: false, reason: 'missing' });
  assert.deepEqual(verifyWebhookSignature({ secret: SECRET, timestamp: String(NOW), signature: 'v1=short', rawBody: BODY, nowSeconds: NOW }), { ok: false, reason: 'mismatch' });
});

test('one valid v1 value among several is accepted; a wrong secret is rejected', () => {
  const good = sign(SECRET, NOW, BODY);
  const r = verifyWebhookSignature({ secret: SECRET, timestamp: String(NOW), signature: `v1=${'0'.repeat(64)} ${good}`, rawBody: BODY, nowSeconds: NOW });
  assert.equal(r.ok, true);
  const wrong = verifyWebhookSignature({ secret: 'whsec_other', timestamp: String(NOW), signature: good, rawBody: BODY, nowSeconds: NOW });
  assert.equal(wrong.ok, false);
});
