import Fastify from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { config } from './config.js';
import { MergedStandardProvider } from './providers/merged.provider.js';
import { registerElibProxy, type ElibProxyOptions } from './elib-proxy.js';
import { VsqiError } from './errors.js';
import { CachedStandardProvider, type StandardsDbIntegration } from './services/response-cache.js';
import { StandardsDbClient } from './standards-db/client.js';
import type { StandardProvider, StandardSource } from './types.js';

/** Organisation words that may start a standard code. Kept in step with
 *  STANDARD_CODE_RE in src/parsers/detail/helpers.ts, which recognises the
 *  same set (plus multi-word "ST SEV", covered by ST + SEV here) when
 *  extracting codes from detail pages — a code the UI/search can surface
 *  must not be rejected by the detail endpoint. */
const KNOWN_CODE_ORGS = new Set([
  'TCVN', 'QCVN', 'TCXD', 'TCN', 'TCCS', 'ISO', 'IEC', 'ASTM', 'BS', 'DIN',
  'EN', 'JIS', 'UL', 'ANSI', 'AS', 'GB', 'GOST', 'ST', 'SEV'
]);

/**
 * Normalise a user-supplied standard code, or return null when it is not a
 * plausible code. Accepts multi-organisation codes ("EN ISO 9001",
 * "DIN EN ISO 9001", "GB/T 19001", "ASTM E8/E8M", "JIS Q 9001"), codes
 * with or without a year ("ISO 9001", "TCVN 9143:2022"), parenthesised
 * suffixes ("ISO 9001:2015 (E)"), and the old
 * TCVN|QCVN-only shapes. Rejects anything without a digit, without a known
 * leading organisation, or with characters outside the code alphabet.
 */
export function normalizeStandardCode(raw: string): string | null {
  const code = raw.trim().replace(/\s+/g, ' ').replace(/\s*:\s*/, ':');
  if (code.length < 3 || code.length > 80) return null;
  if (!/[0-9]/.test(code)) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9 ./:+\/()\-]*$/.test(code)) return null;
  const firstToken = code.split(' ')[0]?.split('/')[0]?.toUpperCase();
  if (!firstToken || !KNOWN_CODE_ORGS.has(firstToken)) return null;
  // Upper-case the leading organisation tokens ("en iso 9001" -> "EN ISO 9001").
  const tokens = code.split(' ');
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index] as string;
    const head = token.split('/')[0]?.toUpperCase();
    if (!head || !KNOWN_CODE_ORGS.has(head)) break;
    tokens[index] = token.toUpperCase();
    index++;
  }
  return tokens.join(' ');
}

const standardCodeSchema = z.string()
  .transform((raw) => normalizeStandardCode(raw))
  .refine((code): code is string => code !== null, { message: 'Invalid standard code' });

const sourceSchema = z.enum(['VSQI', 'TCVN_VN', 'TCVN_QT']);

export async function createApp(
  provider?: StandardProvider,
  options?: {
    elib?: Partial<ElibProxyOptions>;
    /** Test/override hook for the public UI config (contact channel). */
    uiConfig?: { elibContactText?: string; elibContactUrl?: string };
    /** Test/override hook for the standards metadata DB integration.
     *  When omitted, the integration is built from config
     *  (STANDARDS_DB_ENABLED etc.) and is off by default. */
    standardsDb?: StandardsDbIntegration;
  }
) {
  const app = Fastify({
    trustProxy: config.TRUST_PROXY,
    logger: {
      level: config.LOG_LEVEL,
      redact: {
        paths: ['req.headers.authorization', 'req.headers.cookie', 'req.url'],
        censor: '[Redacted]'
      }
    },
    bodyLimit: 16 * 1024
  });
  const standardsDb: StandardsDbIntegration | undefined =
    options?.standardsDb ??
    (config.STANDARDS_DB_ENABLED
      ? {
          client: new StandardsDbClient({ logger: app.log }),
          staleDays: config.STANDARDS_STALE_DAYS
        }
      : undefined);
  if (standardsDb && config.STANDARDS_INTERNAL_TOKEN === null && !options?.standardsDb) {
    app.log.warn('STANDARDS_DB_ENABLED=true but STANDARDS_INTERNAL_TOKEN is unset; elib will answer 503 and DB features stay inert');
  }
  const cachedProvider = new CachedStandardProvider(
    provider ?? new MergedStandardProvider(undefined, app.log),
    undefined,
    standardsDb
  );

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        connectSrc: ["'self'", 'https:', 'http://localhost:*', 'http://127.0.0.1:*']
      }
    }
  });
  await app.register(rateLimit, {
    max: config.RATE_LIMIT_MAX,
    timeWindow: config.RATE_LIMIT_WINDOW,
    global: false,
    errorResponseBuilder: (_request, context) => Object.assign(
      new Error('Too many requests; please try again later'),
      { code: 'RATE_LIMIT_EXCEEDED', statusCode: context.statusCode }
    )
  });

  app.setErrorHandler((error, request, reply) => {
    const errorCode = error instanceof Error && 'code' in error ? error.code : undefined;
    if (errorCode === 'RATE_LIMIT_EXCEEDED') {
      return reply.code(429).send({
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Too many requests; please try again later'
        }
      });
    }

    request.log.error({ err: error }, 'Unhandled request error');
    return reply.code(500).send({
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' }
    });
  });

  app.addHook('onRequest', async (request, reply) => {
    const origin = request.headers.origin;
    if (config.CORS_ORIGIN) {
      reply.header('Vary', 'Origin');
      if (origin === config.CORS_ORIGIN) {
        reply.header('Access-Control-Allow-Origin', config.CORS_ORIGIN);
      }
      if (origin === config.CORS_ORIGIN && request.method === 'OPTIONS') {
        reply.header('Access-Control-Allow-Methods', 'GET, OPTIONS');
        reply.header('Access-Control-Allow-Headers', 'Authorization, Content-Type');
        reply.header('Access-Control-Max-Age', '600');
      }
    }
    if (config.CORS_ORIGIN && request.method === 'OPTIONS' && request.url.startsWith('/api/v1/')) {
      return reply.code(204).send();
    }
  });

  app.get('/health', async () => ({
    status: 'ok',
    service: 'vsqi-proxy-api',
    timestamp: new Date().toISOString()
  }));

  // Public UI config for the Smart.Rail frontend: only non-sensitive
  // display strings (the contact channel shown at the end of a
  // limited-page document preview). No secrets, no internal URLs.
  app.get('/api/v1/ui-config', async () => ({
    elibContactText: options?.uiConfig?.elibContactText ?? config.ELIB_CONTACT_TEXT,
    elibContactUrl: options?.uiConfig?.elibContactUrl ?? config.ELIB_CONTACT_URL
  }));

  // Elib document service proxy: /api/elib/* -> {ELIB_BASE_URL}/api/*
  // (streaming; see src/elib-proxy.ts). Registered before the standards
  // routes so /api/elib/* never collides with /api/v1/*.
  registerElibProxy(app, options?.elib ?? {});

  app.get('/', async (_request, reply) => {
    reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-cache');
    return reply.send(await readFile(new URL('../public/index.html', import.meta.url)));
  });
  app.get('/playground.css', async (_request, reply) => {
    reply.type('text/css; charset=utf-8').header('Cache-Control', 'no-cache');
    return reply.send(await readFile(new URL('../public/playground.css', import.meta.url)));
  });
  app.get('/playground.js', async (_request, reply) => {
    reply.type('text/javascript; charset=utf-8').header('Cache-Control', 'no-cache');
    return reply.send(await readFile(new URL('../public/playground.js', import.meta.url)));
  });

  // Legal + standards chat widget (L3.4 Phase B + Stage D): one floating
  // button script + embed page with Pháp lý | Tiêu chuẩn tabs. The widget
  // script is inert until elib's legal or standards widget-config says
  // the current user may use that mode; the embed page itself holds no
  // data — every API call goes through /api/elib/{legal,standards}/*
  // with the session cookie.
  app.get('/legal-widget.js', async (_request, reply) => {
    reply.type('text/javascript; charset=utf-8').header('Cache-Control', 'no-cache');
    return reply.send(await readFile(new URL('../public/legal-widget.js', import.meta.url)));
  });
  app.get('/legal-chat.js', async (_request, reply) => {
    reply.type('text/javascript; charset=utf-8').header('Cache-Control', 'no-cache');
    return reply.send(await readFile(new URL('../public/legal-chat.js', import.meta.url)));
  });
  // Embed page: explicit same-origin framing policy for THIS route only.
  // The CSP value mirrors the helmet defaults + the app connectSrc above
  // (setting the header replaces helmet's, so nothing is loosened);
  // frame-ancestors 'self' + X-Frame-Options SAMEORIGIN let Smart.Rail
  // itself iframe it and nobody else.
  app.get('/legal-chat.html', async (_request, reply) => {
    reply
      .type('text/html; charset=utf-8')
      .header('Cache-Control', 'private, no-store')
      .header(
        'Content-Security-Policy',
        "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'; " +
          "img-src 'self' data:; object-src 'none'; script-src 'self'; " +
          "script-src-attr 'none'; style-src 'self' 'unsafe-inline'; " +
          "connect-src 'self' https: http://localhost:* http://127.0.0.1:*"
      )
      .header('X-Frame-Options', 'SAMEORIGIN');
    return reply.send(await readFile(new URL('../public/legal-chat.html', import.meta.url)));
  });

  // pdf.js (vendored locally, lazy-loaded by the document viewer only —
  // not part of the initial page bundle). Worker is same-origin, which
  // the helmet CSP allows via script-src 'self' fallback for worker-src.
  const PDFJS_FILES: Record<string, string> = {
    'pdf.min.mjs': 'text/javascript; charset=utf-8',
    'pdf.worker.min.mjs': 'text/javascript; charset=utf-8'
  };
  app.get('/vendor/pdfjs/:file', async (request, reply) => {
    const file = String((request.params as Record<string, string>)['file'] ?? '');
    const type = PDFJS_FILES[file];
    if (!type) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Not found' } });
    }
    reply.type(type).header('Cache-Control', 'public, max-age=86400');
    return reply.send(await readFile(new URL(`../public/vendor/pdfjs/${file}`, import.meta.url)));
  });
  app.get('/vendor/pdfjs/standard_fonts/:file', async (request, reply) => {
    const file = String((request.params as Record<string, string>)['file'] ?? '');
    // Font file names come from pdf.js itself; accept only plain .pfb/.ttf names.
    if (!/^[A-Za-z0-9._-]+\.(pfb|ttf)$/.test(file)) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Not found' } });
    }
    reply.type('application/octet-stream').header('Cache-Control', 'public, max-age=86400');
    return reply.send(await readFile(new URL(`../public/vendor/pdfjs/standard_fonts/${file}`, import.meta.url)));
  });

  app.get('/api/v1/standards/search', {
    config: { rateLimit: { max: config.RATE_LIMIT_MAX, timeWindow: config.RATE_LIMIT_WINDOW } }
  }, async (request, reply) => {
    const schema = z.object({
      q: z.string().trim().min(2).max(120),
      page: z.coerce.number().int().min(1).max(1000).default(1)
    });
    const parsed = schema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({
        error: { code: 'INVALID_QUERY', message: 'q must be 2-120 characters and page must be >= 1' }
      });
    }

    try {
      const result = await cachedProvider.search({ query: parsed.data.q, page: parsed.data.page });
      return reply.send(result);
    } catch (error) {
      request.log.error({ err: error }, 'Merged search failed');
      if (error instanceof VsqiError) {
        return reply.code(error.statusCode).send({
          error: { code: error.code, message: error.message },
          source: 'MULTI'
        });
      }
      return reply.code(502).send({
        error: { code: 'UPSTREAM_ERROR', message: 'Unable to retrieve standards from upstream sources' },
        source: 'MULTI'
      });
    }
  });

  app.get('/api/v1/standards/:code', {
    config: { rateLimit: { max: config.RATE_LIMIT_MAX, timeWindow: config.RATE_LIMIT_WINDOW } }
  }, async (request, reply) => {
    const codeParsed = standardCodeSchema.safeParse(
      (request.params as { code: string }).code
    );
    if (!codeParsed.success) {
      return reply.code(400).send({ error: { code: 'INVALID_CODE', message: 'Invalid standard code' } });
    }
    const sourceParsed = sourceSchema.optional().safeParse(
      (request.query as { source?: string }).source
    );
    if (!sourceParsed.success) {
      return reply.code(400).send({
        error: { code: 'INVALID_SOURCE', message: 'source must be VSQI, TCVN_VN or TCVN_QT' }
      });
    }
    const requestedSource: StandardSource | undefined = sourceParsed.data;
    const errorSource: StandardSource | 'MULTI' = requestedSource ?? 'MULTI';

    try {
      const result = await cachedProvider.getDetail(codeParsed.data, requestedSource);
      if (!result) {
        return reply.code(404).send({
          error: { code: 'NOT_FOUND', message: 'Standard not found' },
          source: errorSource
        });
      }
      return reply.send({ data: result });
    } catch (error) {
      request.log.error({ err: error }, 'Detail lookup failed');
      if (error instanceof VsqiError) {
        return reply.code(error.statusCode).send({
          error: { code: error.code, message: error.message },
          source: errorSource
        });
      }
      return reply.code(502).send({
        error: { code: 'UPSTREAM_ERROR', message: 'Unable to retrieve standard detail' },
        source: errorSource
      });
    }
  });

  app.route({
    method: 'OPTIONS',
    url: '/api/v1/standards/search',
    config: { rateLimit: false },
    handler: async (_request, reply) => reply.code(204).send()
  });
  app.route({
    method: 'OPTIONS',
    url: '/api/v1/standards/:code',
    config: { rateLimit: false },
    handler: async (_request, reply) => reply.code(204).send()
  });

  app.setNotFoundHandler((_request, reply) => {
    reply.code(404).send({ error: { code: 'ROUTE_NOT_FOUND', message: 'Route not found' } });
  });

  return app;
}
