import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Config } from '../config.ts';
import type { Ctx } from '../domain/context.ts';
import type { DemoApi } from '../cuan/demo.ts';
import { sendEnabled } from '../domain/outbox.ts';
import { handleWebhookEvent, shopCaps, webhookSecret } from '../domain/sync.ts';
import { verifyWebhookSignature } from '../domain/webhook.ts';
import { apiFailure, decode, ID_PATTERN, orderStatus, readApi, shopPath, writeApi, type ApiAnswer } from './api.ts';
import {
  applySecurityHeaders, clearSessionCookie, csrfMatches, LoginLimiter, parseCookies, passwordMatches, SESSION_COOKIE,
  SessionStore, setSessionCookie, type Session,
} from './security.ts';

export interface WebDeps {
  ctx: Ctx;
  config: Config;
  sessions: SessionStore;
  limiter: LoginLimiter;
  demo: DemoApi | null;
  /** The built React app (dist/web). */
  staticDir: string;
}

interface Statics { index: string | null; assets: Map<string, { type: string; body: Buffer }> }

const MAX_JSON_BYTES = 64 * 1024;
/** A whole file of SKUs or pairs. Only for a signed-in seller. */
const MAX_IMPORT_BYTES = 8 * 1024 * 1024;
const MAX_WEBHOOK_BYTES = 256 * 1024;
const TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
};

export function createRequestHandler(deps: WebDeps) {
  const statics = loadStatics(deps.staticDir);
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      await route(req, res, deps, statics);
    } catch (error) {
      const name = error instanceof Error ? error.name : 'Error';
      console.error(`[http] ${req.method ?? '-'} ${(req.url ?? '').split('?')[0]} failed: ${name}`);
      if (res.headersSent) res.end();
      else sendJson(res, { status: 500, body: { error: { message: 'Server gagal memproses permintaan ini. Detail ada di log server.' } } });
    }
  };
}

async function route(req: IncomingMessage, res: ServerResponse, deps: WebDeps, statics: Statics): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const path = url.pathname;
  const method = req.method ?? 'GET';
  applySecurityHeaders(res);

  if (method === 'GET' && path === '/healthz') return send(res, 200, 'text/plain; charset=utf-8', 'ok');
  if (method === 'POST' && path === '/webhooks/cuan') return handleWebhookRequest(req, res, deps);
  if (path.startsWith('/api/')) return handleApi(req, res, deps, method, path, url.searchParams);
  if (method !== 'GET') return sendJson(res, notFound());

  if (path.startsWith('/assets/')) {
    const file = statics.assets.get(path.slice('/assets/'.length));
    if (!file) return send(res, 404, 'text/plain; charset=utf-8', 'not found');
    // File names carry a content hash, so they can be cached for good.
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return send(res, 200, file.type, file.body);
  }
  // Every other address is a page of the React app. The page itself holds no shop data; /api needs a session.
  if (statics.index === null) return send(res, 503, 'text/plain; charset=utf-8', 'The web app is not built. Run: npm run build');
  const nonce = randomBytes(16).toString('base64');
  applySecurityHeaders(res, { styleNonce: nonce });
  return send(res, 200, 'text/html; charset=utf-8', statics.index.replace('__STYLE_NONCE__', nonce));
}

async function handleApi(req: IncomingMessage, res: ServerResponse, deps: WebDeps, method: string, path: string, query: URLSearchParams): Promise<void> {
  const { ctx, config, sessions } = deps;
  const authEnabled = config.appPassword !== null;
  let session = sessions.get(parseCookies(req.headers.cookie)[SESSION_COOKIE]);
  // Demo mode without a password signs the visitor in directly.
  if (!session?.authenticated && (!authEnabled || (path === '/api/session' && !session))) {
    session = sessions.create(!authEnabled);
    setSessionCookie(res, session.id, config.secureCookies);
  }

  if (method === 'GET' && path === '/api/session') {
    return sendJson(res, { status: 200, body: {
      authenticated: session?.authenticated ?? false,
      csrf: session?.csrf ?? '',
      ...(session?.authenticated ? {
        demo: config.demo, authEnabled, keyMissing: !config.demo && config.apiKey === null, sendOn: sendEnabled(ctx.db),
      } : {}),
    } });
  }

  if (method === 'POST') {
    const body = await readJson(req, session?.authenticated && path.startsWith('/api/import/') ? MAX_IMPORT_BYTES : MAX_JSON_BYTES);
    if (!session || !csrfMatches(headerValue(req, 'x-csrf-token'), session.csrf)) {
      return sendJson(res, { status: session ? 403 : 401, body: { error: { message: 'Sesi sudah berakhir. Muat ulang halaman lalu coba lagi.' } } });
    }
    if (path === '/api/login') return login(req, res, deps, session, body);
    if (!session.authenticated) return sendJson(res, signedOut());
    if (path === '/api/logout') {
      sessions.destroy(session.id);
      clearSessionCookie(res, config.secureCookies);
      return sendJson(res, { status: 200, body: {} });
    }
    if (body === null) return sendJson(res, { status: 400, body: { error: { message: 'Data yang dikirim tidak terbaca.' } } });
    return sendJson(res, await writeApi(ctx, deps.demo, path, body));
  }

  if (!session?.authenticated) return sendJson(res, signedOut());
  if (method !== 'GET') return sendJson(res, notFound());
  const label = /^orders\/([^/]+)\/label$/.exec(shopPath(ctx, path)?.rest ?? '');
  if (label) return streamLabel(res, ctx, path, decode(label[1]));
  return sendJson(res, await readApi(ctx, path, query));
}

function login(req: IncomingMessage, res: ServerResponse, deps: WebDeps, session: Session, body: Record<string, unknown> | null): void {
  const { config, sessions, limiter } = deps;
  const ip = req.socket.remoteAddress ?? 'unknown';
  const wait = limiter.retryAfter(ip);
  if (wait > 0) {
    return sendJson(res, { status: 429, body: { error: { message: `Terlalu banyak percobaan. Coba lagi dalam ${Math.ceil(wait / 60)} menit.` } } });
  }
  if (config.appPassword !== null) {
    const given = typeof body?.password === 'string' ? body.password : '';
    if (!passwordMatches(given, config.appPassword)) {
      limiter.recordFailure(ip);
      return sendJson(res, { status: 401, body: { error: { message: 'Kata sandi salah.' } } });
    }
    limiter.recordSuccess(ip);
  }
  const fresh = sessions.rotate(session.id);
  setSessionCookie(res, fresh.id, config.secureCookies);
  return sendJson(res, { status: 200, body: {} });
}

async function handleWebhookRequest(req: IncomingMessage, res: ServerResponse, deps: WebDeps): Promise<void> {
  const secret = webhookSecret(deps.ctx.db);
  if (!secret || deps.config.demo) return sendJson(res, notFound());
  const raw = await readRaw(req, MAX_WEBHOOK_BYTES);
  if (raw === null) return send(res, 413, 'text/plain; charset=utf-8', 'too large');
  const check = verifyWebhookSignature({
    secret,
    timestamp: headerValue(req, 'cuan-webhook-timestamp'),
    signature: headerValue(req, 'cuan-webhook-signature'),
    rawBody: raw,
    nowSeconds: Math.floor(deps.ctx.clock().getTime() / 1000),
  });
  if (!check.ok) {
    // The reason stays in the server log only; the caller learns just that it was refused.
    console.error(`[webhook] refused: ${check.reason}`);
    return send(res, 401, 'text/plain; charset=utf-8', 'refused');
  }
  let event: { id?: unknown; type?: unknown; platform?: unknown; shopId?: unknown; orderId?: unknown };
  try {
    event = JSON.parse(raw) as typeof event;
  } catch {
    return send(res, 400, 'text/plain; charset=utf-8', 'bad request');
  }
  if (typeof event.id !== 'string' || typeof event.type !== 'string' || typeof event.platform !== 'string'
    || typeof event.shopId !== 'string' || typeof event.orderId !== 'string' || !ID_PATTERN.test(event.id)) {
    return send(res, 400, 'text/plain; charset=utf-8', 'bad request');
  }
  try {
    const outcome = await handleWebhookEvent(deps.ctx, {
      id: event.id, type: event.type, platform: event.platform, shopId: event.shopId, orderId: event.orderId,
    });
    return sendJson(res, { status: 200, body: { ok: true, outcome } });
  } catch {
    // Non-2xx makes Cuan Insight deliver it again later.
    return send(res, 500, 'text/plain; charset=utf-8', 'retry');
  }
}

/** Passes the label straight to the browser: it holds buyer data and is never written to disk. */
async function streamLabel(res: ServerResponse, ctx: Ctx, path: string, orderId: string): Promise<void> {
  const shop = shopPath(ctx, path);
  if (!shop || !shopCaps(ctx.db, shop.platform, shop.shopId).has('label') || !orderStatus(ctx, shop.platform, shop.shopId, orderId)) {
    return sendJson(res, notFound());
  }
  let answer;
  try {
    answer = await ctx.api.getLabel(shop.platform, shop.shopId, orderId, null);
  } catch (error) {
    return sendJson(res, apiFailure(error));
  }
  if (answer.status !== 'ready') {
    return sendJson(res, { status: 409, body: { error: { code: 'LABEL_PROCESSING', message: 'Label masih diproses di toko. Coba unduh lagi sebentar lagi.' } } });
  }
  const unavailable = (): void => sendJson(res, { status: 502, body: { error: { message: 'Berkas label belum bisa diambil dari toko. Coba lagi.' } } });
  const pdfHeaders = (): void => {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="label-${orderId.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf"`);
  };
  const { label } = answer;
  if (label.base64) {
    pdfHeaders();
    res.end(Buffer.from(label.base64, 'base64'));
    return;
  }
  if (!label.url || !URL.canParse(label.url) || new URL(label.url).protocol !== 'https:') return unavailable();
  const upstream = await fetch(label.url, { redirect: 'error', signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!upstream?.ok || !upstream.body) return unavailable();
  pdfHeaders();
  // A broken download must end the response, not the process.
  Readable.fromWeb(upstream.body as never).on('error', () => res.destroy()).pipe(res);
}

// ---- helpers ----------------------------------------------------------------

function notFound(): ApiAnswer {
  return { status: 404, body: { error: { message: 'Data tidak ditemukan.' } } };
}

function signedOut(): ApiAnswer {
  return { status: 401, body: { error: { code: 'SIGNED_OUT', message: 'Masuk dulu untuk melanjutkan.' } } };
}

function sendJson(res: ServerResponse, answer: ApiAnswer): void {
  if (!res.hasHeader('X-Content-Type-Options')) applySecurityHeaders(res);
  send(res, answer.status, 'application/json; charset=utf-8', JSON.stringify(answer.body));
}

function send(res: ServerResponse, status: number, type: string, body: string | Buffer): void {
  res.statusCode = status;
  res.setHeader('Content-Type', type);
  res.end(body);
}

async function readJson(req: IncomingMessage, limit: number): Promise<Record<string, unknown> | null> {
  const raw = await readRaw(req, limit);
  if (raw === null) return null;
  if (raw === '') return {};
  try {
    const value = JSON.parse(raw) as unknown;
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function readRaw(req: IncomingMessage, limit: number): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(tooLarge ? null : Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function headerValue(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function loadStatics(dir: string): Statics {
  const assets: Statics['assets'] = new Map();
  try {
    for (const name of readdirSync(join(dir, 'assets'))) {
      const type = TYPES[extname(name)];
      if (type) assets.set(name, { type, body: readFileSync(join(dir, 'assets', name)) });
    }
    return { index: readFileSync(join(dir, 'index.html'), 'utf8'), assets };
  } catch {
    console.error('[static] The web app is not built. Run: npm run build');
    return { index: null, assets };
  }
}
