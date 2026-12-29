import { readFileSync } from 'node:fs';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StandardProvider } from '../src/types.js';
import '../public/playground.js';

const provider: StandardProvider = {
  search: async () => ({ data: [], pagination: { currentPage: 1 }, source: 'MULTI' as const }),
  getDetail: async () => null
};

interface FileHelpers {
  loginErrorKey: (status: number, code: string | null) => string;
}

const helpers = (globalThis as unknown as { __smartrailFileHelpers: FileHelpers }).__smartrailFileHelpers;

describe('Phase 4 — elib OIDC /auth/* proxy', () => {
  let server: Server;
  let app: Awaited<ReturnType<typeof createApp>>;
  let hits = 0;
  let lastMethod = '';
  let lastUrl = '';
  let lastBody = '';
  let lastHeaders: Record<string, string | string[] | undefined> = {};

  beforeAll(async () => {
    server = createServer((req, res) => {
      hits += 1;
      lastMethod = req.method || '';
      lastUrl = req.url || '';
      lastHeaders = req.headers;
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        lastBody = Buffer.concat(chunks).toString('utf8');
        if (lastUrl.startsWith('/auth/login')) {
          res.writeHead(302, {
            location: 'https://auth.smart-rail.vn/realms/smartrail/protocol/openid-connect/auth?state=abc',
            'set-cookie': 'elib_oidc_tx=signed-tx; HttpOnly; SameSite=Lax; Secure; Path=/auth; Max-Age=600'
          });
          return res.end();
        }
        if (lastUrl.startsWith('/auth/callback')) {
          res.writeHead(302, {
            location: '/',
            'set-cookie': [
              'elib_oidc_tx=; Path=/auth; Max-Age=0',
              'elib_session=sess-token; HttpOnly; SameSite=Lax; Secure; Path=/'
            ]
          });
          return res.end();
        }
        if (req.method === 'GET' && lastUrl.startsWith('/auth/logout')) {
          res.writeHead(302, {
            location: 'https://auth.smart-rail.vn/realms/smartrail/protocol/openid-connect/logout',
            'set-cookie': 'elib_session=; Path=/; Max-Age=0'
          });
          return res.end();
        }
        if (req.method === 'POST' && lastUrl === '/auth/logout') {
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify({ ok: true, logoutUrl: 'https://auth.smart-rail.vn/logout' }));
        }
        if (req.method === 'POST' && lastUrl === '/auth/backchannel-logout') {
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify({ ok: true, received: lastBody }));
        }
        res.writeHead(404);
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as { port: number }).port;
    app = await createApp(provider, {
      elib: { baseUrl: `http://127.0.0.1:${port}`, enabled: true, timeoutMs: 3000 }
    });
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('forwards GET /auth/login preserving 302 Location, Set-Cookie, and proxy headers while stripping X-Internal-Token', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/auth/login?return_to=%2Fdocs',
      headers: {
        host: 'elib.smart-rail.vn',
        'x-forwarded-for': '87.81.226.56',
        'x-forwarded-proto': 'https',
        'x-real-ip': '87.81.226.56',
        'x-internal-token': 'evil-secret'
      }
    });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toContain('https://auth.smart-rail.vn/realms/smartrail/protocol/openid-connect/auth');
    expect(String(res.headers['set-cookie'])).toContain('elib_oidc_tx=signed-tx');
    expect(lastMethod).toBe('GET');
    expect(lastUrl).toBe('/auth/login?return_to=%2Fdocs');
    expect(lastHeaders['x-forwarded-host']).toBe('elib.smart-rail.vn');
    expect(lastHeaders['x-forwarded-for']).toBe('87.81.226.56');
    expect(lastHeaders['x-forwarded-proto']).toBe('https');
    expect(lastHeaders['x-real-ip']).toBe('87.81.226.56');
    expect(lastHeaders['x-internal-token']).toBeUndefined();
  });

  it('forwards GET /auth/callback preserving query string and cookies', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/auth/callback?code=abc&state=xyz',
      headers: {
        host: 'elib.smart-rail.vn',
        cookie: 'elib_oidc_tx=signed-tx'
      }
    });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/');
    expect(lastUrl).toBe('/auth/callback?code=abc&state=xyz');
    expect(lastHeaders.cookie).toBe('elib_oidc_tx=signed-tx');
    const setCookies = res.headers['set-cookie'];
    expect(Array.isArray(setCookies) ? setCookies.join('\n') : String(setCookies)).toContain('elib_session=sess-token');
  });

  it('forwards GET and POST /auth/logout', async () => {
    const getRes = await app.inject({
      method: 'GET',
      url: '/auth/logout',
      headers: { cookie: 'elib_session=sess-token' }
    });
    expect(getRes.statusCode).toBe(302);
    expect(getRes.headers.location).toContain('https://auth.smart-rail.vn/realms/smartrail/protocol/openid-connect/logout');

    const postRes = await app.inject({
      method: 'POST',
      url: '/auth/logout',
      headers: { cookie: 'elib_session=sess-token' }
    });
    expect(postRes.statusCode).toBe(200);
    expect(postRes.json()).toEqual({ ok: true, logoutUrl: 'https://auth.smart-rail.vn/logout' });
  });

  it('streams POST /auth/backchannel-logout x-www-form-urlencoded body verbatim', async () => {
    const payload = 'logout_token=eyJhbGciOiJSUzI1NiJ9.eyJldmVudHMiOnt9fQ.sig';
    const res = await app.inject({
      method: 'POST',
      url: '/auth/backchannel-logout',
      headers: {
        host: 'elib.smart-rail.vn',
        'content-type': 'application/x-www-form-urlencoded'
      },
      payload
    });
    expect(res.statusCode).toBe(200);
    expect(lastMethod).toBe('POST');
    expect(lastUrl).toBe('/auth/backchannel-logout');
    expect(lastBody).toBe(payload);
    expect(res.json().ok).toBe(true);
  });

  it('rejects non-allowlisted /auth/* paths and wrong methods with 404 without forwarding', async () => {
    const before = hits;
    const blocked: Array<[string, string]> = [
      ['POST', '/auth/login'],
      ['POST', '/auth/callback'],
      ['GET', '/auth/backchannel-logout'],
      ['DELETE', '/auth/logout'],
      ['PUT', '/auth/backchannel-logout'],
      ['GET', '/auth/admin'],
      ['GET', '/auth/login/extra'],
      ['POST', '/auth/token']
    ];
    for (const [method, url] of blocked) {
      const res = await app.inject({ method: method as never, url });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
      expect(res.json().error.code).toBe('ELIB_ROUTE_NOT_FOUND');
    }
    expect(hits).toBe(before);
  });

  it('rejects path traversal under /auth/* with 400 ELIB_BAD_PATH without forwarding', async () => {
    const before = hits;
    await app.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.server.address() as { port: number }).port;
    const rawGet = (path: string) => new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port, path, method: 'GET' }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
      });
      req.on('error', reject);
      req.end();
    });
    for (const path of [
      '/auth/../api/auth/me',
      '/auth/%2e%2e/api/auth/me',
      '/auth/login%2f..%2fcallback'
    ]) {
      const res = await rawGet(path);
      expect(res.status, path).toBe(400);
      expect(JSON.parse(res.body).error.code).toBe('ELIB_BAD_PATH');
    }
    expect(hits).toBe(before);
  });
});

describe('Phase 4 — Caddyfile & Smart.Rail UI SSO wiring', () => {
  const caddyfile = readFileSync(new URL('../Caddyfile', import.meta.url), 'utf8');
  const indexHtml = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const playgroundJs = readFileSync(new URL('../public/playground.js', import.meta.url), 'utf8');

  it('routes exactly the 4 OIDC paths in Caddyfile to elib-service:3200 with forwarded headers', () => {
    expect(caddyfile).toContain('@elib_auth path /auth/login /auth/callback /auth/logout /auth/backchannel-logout');
    expect(caddyfile).toContain('handle @elib_auth');
    expect(caddyfile).toContain('reverse_proxy elib-service:3200');
    expect(caddyfile).toContain('header_up Host {http.request.hostport}');
    expect(caddyfile).toContain('header_up X-Forwarded-For {remote_host}');
    expect(caddyfile).toContain('header_up X-Forwarded-Proto {scheme}');
    expect(caddyfile).toContain('header_up X-Real-IP {remote_host}');
    expect(caddyfile.indexOf('handle @elib_auth')).toBeLessThan(caddyfile.indexOf('handle /api/elib/*'));
  });

  it('shows staff SSO login button pointing to /auth/login while preserving local external login form', () => {
    expect(indexHtml).toContain('id="elib-sso-login-btn"');
    expect(indexHtml).toContain('href="/auth/login"');
    expect(indexHtml).toContain('Đăng nhập SSO nhân viên');
    expect(indexHtml).toContain('id="elib-sso-note"');
    expect(indexHtml).toContain('id="elib-login-form"');
    expect(indexHtml).toContain('id="elib-email"');
    expect(indexHtml).toContain('id="elib-password"');
    expect(indexHtml).toContain('id="elib-show-register"');
  });

  it('maps SSO_REQUIRED (403) error key, includes VI/EN i18n strings, and redirects OIDC logout', () => {
    expect(helpers.loginErrorKey(403, 'SSO_REQUIRED')).toBe('loginSsoRequired');
    expect(playgroundJs).toContain("elibSsoLogin: 'Đăng nhập SSO nhân viên'");
    expect(playgroundJs).toContain("elibSsoLogin: 'Staff SSO sign-in'");
    expect(playgroundJs).toContain("loginSsoRequired:");
    expect(playgroundJs).toContain("if (elibUser?.authMethod === 'oidc')");
    expect(playgroundJs).toContain("window.location.assign('/auth/logout')");
  });
});
