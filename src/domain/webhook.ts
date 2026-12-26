import { createHmac, timingSafeEqual } from 'node:crypto';

/** Five minutes, as the contract requires. */
export const MAX_SKEW_SECONDS = 300;

export type SignatureCheck = { ok: true } | { ok: false; reason: 'missing' | 'stale' | 'mismatch' };

/**
 * Checks Cuan-Webhook-Timestamp and Cuan-Webhook-Signature (v1 = HMAC-SHA256 of
 * "timestamp.rawBody" with the whole secret, prefix included). The comparison is constant time.
 */
export function verifyWebhookSignature(input: {
  secret: string;
  timestamp: string | undefined;
  signature: string | undefined;
  rawBody: string;
  nowSeconds: number;
}): SignatureCheck {
  if (!input.timestamp || !input.signature) return { ok: false, reason: 'missing' };
  if (!/^\d{1,12}$/.test(input.timestamp)) return { ok: false, reason: 'missing' };
  const ts = Number(input.timestamp);
  if (Math.abs(input.nowSeconds - ts) > MAX_SKEW_SECONDS) return { ok: false, reason: 'stale' };

  const expected = createHmac('sha256', input.secret).update(`${input.timestamp}.${input.rawBody}`).digest('hex');
  const candidates = input.signature.split(/[\s,]+/).filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  const expectedBuf = Buffer.from(expected, 'utf8');
  for (const candidate of candidates) {
    const candidateBuf = Buffer.from(candidate, 'utf8');
    if (candidateBuf.length === expectedBuf.length && timingSafeEqual(candidateBuf, expectedBuf)) return { ok: true };
  }
  return { ok: false, reason: 'mismatch' };
}
