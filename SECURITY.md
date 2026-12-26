# Security

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use the repository's private vulnerability reporting (GitHub "Report a vulnerability") so the maintainers can respond before details are public.

Include: the version or commit, steps to reproduce, and the expected impact. Do not include real API keys, webhook secrets, buyer data, or labels in the report; redact them first.

## Supported versions

Only the latest release on the default branch receives security fixes.

## Design notes

- **Secrets.** `CUAN_API_KEY` is sent only from the server, as a bearer token, and only to an https API address (plain http is allowed only for localhost). The webhook secret is stored in the local SQLite file in `DATA_DIR`, is never shown, and is never logged. Neither value is part of any answer to the browser; a test checks this.
- **Sessions.** Random 256-bit identifiers in an `HttpOnly`, `SameSite=Strict` cookie; `Secure` when `PUBLIC_URL` is https. Sessions are kept in memory and expire after 12 hours; the id is rotated at login.
- **CSRF.** Every state-changing POST requires a per-session token compared in constant time. Webhook deliveries are authenticated by signature instead.
- **Login throttling.** Five failures within 15 minutes lock the client address for 15 minutes. The limit is keyed on the socket address; if you run behind a proxy, the proxy address is what is limited.
- **Headers.** Content-Security-Policy (`default-src 'self'`, no inline scripts, inline styles only with a per-page nonce), `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, `no-store` on pages and labels.
- **Output.** React escapes every value; markup from data is never inserted raw.
- **Webhooks.** The signature covers `timestamp.body` exactly as received. The check uses `timingSafeEqual` and rejects timestamps more than 5 minutes away. Event ids are stored, so a repeated delivery is ignored. The body is size-limited (256 KB) before parsing.
- **Labels.** Labels contain buyer data. They are streamed to the browser with `Content-Disposition: attachment`, never written to disk or the database.
- **Container.** Runs as the non-root `node` user; the image contains only the compiled server and web app. Compose publishes the port on `127.0.0.1` only.
- **Demo mode.** `DEMO=1` without `APP_PASSWORD` has no login at all. Keep it on localhost. With `DEMO=1` the app never calls the network.

## Known limits

- Passwords are compared as SHA-256 digests with a constant-time comparison; there is no per-user account system. This is a single-seller starter.
- There is no TLS termination in the app. Put a TLS reverse proxy in front before exposing it beyond localhost.
- Sessions do not survive a restart.
