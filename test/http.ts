import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { App } from '../src/app.ts';

export interface Running {
  base: string;
  server: Server;
  close(): Promise<void>;
}

export async function listen(app: App): Promise<Running> {
  const server = createServer(app.handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    base: `http://127.0.0.1:${port}`,
    server,
    close: () => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }),
  };
}

/** A tiny browser stand-in: keeps the session cookie and never follows redirects. */
export class Client {
  cookie = '';
  lastSetCookie = '';
  csrf = '';

  readonly base: string;

  constructor(base: string) {
    this.base = base;
  }

  async get(path: string): Promise<{ status: number; text: string; headers: Headers }> {
    const res = await fetch(this.base + path, { redirect: 'manual', headers: this.headers() });
    this.capture(res);
    return { status: res.status, text: await res.text(), headers: res.headers };
  }

  /** Posts JSON with the CSRF token of the current session, unless another token is given. */
  async post(path: string, body: Record<string, unknown> = {}, csrf: string = this.csrf): Promise<{ status: number; json: any; headers: Headers }> {
    const res = await fetch(this.base + path, {
      method: 'POST', redirect: 'manual',
      headers: { ...this.headers(), 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify(body),
    });
    this.capture(res);
    return { status: res.status, json: await res.json().catch(() => null), headers: res.headers };
  }

  /** Reads the session, as the page does first, and keeps its CSRF token. */
  async session(): Promise<any> {
    const session = JSON.parse((await this.get('/api/session')).text);
    this.csrf = session.csrf;
    return session;
  }

  private headers(): Record<string, string> {
    return this.cookie ? { Cookie: this.cookie } : {};
  }

  private capture(res: Response): void {
    const set = res.headers.getSetCookie();
    for (const value of set) {
      this.lastSetCookie = value;
      const pair = value.split(';')[0] ?? '';
      if (pair.startsWith('omni_session=')) this.cookie = pair;
    }
  }
}

/** Logs in with the given password and picks up the new session's CSRF token. */
export async function login(client: Client, password: string): Promise<void> {
  await client.session();
  const res = await client.post('/api/login', { password });
  if (res.status !== 200) throw new Error(`login failed with ${res.status}`);
  await client.session();
}
