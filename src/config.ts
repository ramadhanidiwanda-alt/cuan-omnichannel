export interface Config {
  demo: boolean;
  port: number;
  /** Address to listen on. Localhost unless the operator opens it on purpose (the container sets 0.0.0.0). */
  host: string;
  dataDir: string;
  apiKey: string | null;
  apiUrl: string;
  appPassword: string | null;
  /** Public https base of this server, or null when webhooks are not used. */
  publicUrl: URL | null;
  /** Interval for the periodic order catch-up. */
  syncIntervalMs: number;
  /** Marks cookies Secure when the public address is https. */
  secureCookies: boolean;
}

const DEFAULT_API_URL = 'https://api.cuaninsight.com/v1';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const demo = env.DEMO === '1';

  const apiKey = nonEmpty(env.CUAN_API_KEY);
  const apiUrl = (nonEmpty(env.CUAN_API_URL) ?? DEFAULT_API_URL).replace(/\/+$/, '');
  const apiParsed = parseUrl(apiUrl, 'CUAN_API_URL');
  if (apiParsed.protocol !== 'https:' && !(apiParsed.protocol === 'http:' && LOCAL_HOSTS.has(apiParsed.hostname))) {
    // The key is sent as a bearer token: refuse to send it in clear text to any other host.
    throw new Error('CUAN_API_URL must use https (http is allowed only for localhost).');
  }

  const appPassword = nonEmpty(env.APP_PASSWORD);
  if (!demo && (appPassword === null || appPassword.length < 12)) {
    throw new Error('APP_PASSWORD is required outside demo mode and must be at least 12 characters. Refusing to start.');
  }

  const publicRaw = nonEmpty(env.PUBLIC_URL);
  const publicUrl = publicRaw === null ? null : parseUrl(publicRaw, 'PUBLIC_URL');
  if (publicUrl !== null && publicUrl.protocol !== 'https:' && publicUrl.protocol !== 'http:') {
    throw new Error('PUBLIC_URL must be an http or https address.');
  }

  const port = Number(env.PORT ?? '3000');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }

  return {
    demo,
    port,
    host: nonEmpty(env.HOST) ?? '127.0.0.1',
    dataDir: nonEmpty(env.DATA_DIR) ?? './data',
    apiKey: demo ? null : apiKey,
    apiUrl,
    appPassword,
    publicUrl,
    syncIntervalMs: 5 * 60 * 1000,
    secureCookies: publicUrl?.protocol === 'https:',
  };
}

function nonEmpty(value: string | undefined): string | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function parseUrl(value: string, name: string): URL {
  try {
    return new URL(value);
  } catch {
    throw new Error(`${name} is not a valid URL.`);
  }
}
