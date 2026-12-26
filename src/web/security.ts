import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { ServerResponse } from 'node:http';

export const SESSION_COOKIE = 'omni_session';
const SESSION_TTL_MS = 12 * 3600 * 1000;
const MAX_SESSIONS = 1000;

export interface Session {
  id: string;
  csrf: string;
  authenticated: boolean;
  expiresAt: number;
}

/** In-memory sessions. A restart signs everyone out, which is acceptable for a single-seller starter. */
export class SessionStore {
  private readonly sessions = new Map<string, Session>();

  private readonly now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  create(authenticated: boolean): Session {
    this.prune();
    const session: Session = {
      id: randomBytes(32).toString('base64url'),
      csrf: randomBytes(32).toString('base64url'),
      authenticated,
      expiresAt: this.now() + SESSION_TTL_MS,
    };
    this.sessions.set(session.id, session);
    return session;
  }

  get(id: string | undefined): Session | null {
    if (!id) return null;
    const session = this.sessions.get(id);
    if (!session) return null;
    if (session.expiresAt <= this.now()) {
      this.sessions.delete(id);
      return null;
    }
    return session;
  }

  /** New id after login, so a pre-login id cannot be reused (session fixation). */
  rotate(oldId: string | undefined): Session {
    if (oldId) this.sessions.delete(oldId);
    return this.create(true);
  }

  destroy(id: string | undefined): void {
    if (id) this.sessions.delete(id);
  }

  private prune(): void {
    if (this.sessions.size < MAX_SESSIONS) return;
    const now = this.now();
    for (const [id, s] of this.sessions) if (s.expiresAt <= now) this.sessions.delete(id);
    while (this.sessions.size >= MAX_SESSIONS) {
      const oldest = this.sessions.keys().next().value;
      if (oldest === undefined) break;
      this.sessions.delete(oldest);
    }
  }
}

/** Refuses further attempts from one address for 15 minutes after 5 failures in 15 minutes. */
export class LoginLimiter {
  private readonly failures = new Map<string, { count: number; windowStart: number; lockedUntil: number }>();
  private static readonly MAX_FAILURES = 5;
  private static readonly WINDOW_MS = 15 * 60 * 1000;
  private static readonly LOCK_MS = 15 * 60 * 1000;

  private readonly now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  /** Returns seconds to wait, or 0 when an attempt is allowed. */
  retryAfter(ip: string): number {
    const entry = this.failures.get(ip);
    if (!entry) return 0;
    const remaining = entry.lockedUntil - this.now();
    return remaining > 0 ? Math.ceil(remaining / 1000) : 0;
  }

  recordFailure(ip: string): void {
    const now = this.now();
    const entry = this.failures.get(ip);
    if (!entry || now - entry.windowStart > LoginLimiter.WINDOW_MS) {
      this.failures.set(ip, { count: 1, windowStart: now, lockedUntil: 0 });
      return;
    }
    entry.count++;
    if (entry.count >= LoginLimiter.MAX_FAILURES) entry.lockedUntil = now + LoginLimiter.LOCK_MS;
    if (this.failures.size > 5000) this.failures.clear();
  }

  recordSuccess(ip: string): void {
    this.failures.delete(ip);
  }
}

/** Compares two secrets in constant time. Both are hashed first so the lengths match. */
export function passwordMatches(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given, 'utf8').digest();
  const b = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(a, b) && given.length > 0;
}

export function csrfMatches(given: string | undefined, expected: string): boolean {
  if (!given) return false;
  const a = createHash('sha256').update(given, 'utf8').digest();
  const b = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(a, b);
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (name && !(name in out)) out[name] = decodeURIComponent(value);
  }
  return out;
}

export function setSessionCookie(res: ServerResponse, id: string, secure: boolean): void {
  const parts = [`${SESSION_COOKIE}=${id}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${SESSION_TTL_MS / 1000}`];
  if (secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res: ServerResponse, secure: boolean): void {
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0'];
  if (secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

/** Content-Security-Policy and other headers sent with every response. Scripts and styles come from this server only; the nonce lets dialogs add their scroll lock style. */
export function applySecurityHeaders(res: ServerResponse, options: { styleNonce?: string } = {}): void {
  res.setHeader('Content-Security-Policy',
    `default-src 'self'; script-src 'self'; style-src 'self'${options.styleNonce ? ` 'nonce-${options.styleNonce}'` : ''}; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cache-Control', 'no-store');
}
