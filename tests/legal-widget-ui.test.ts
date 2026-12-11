import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StandardProvider } from '../src/types.js';
import '../public/legal-widget.js';
import '../public/legal-chat.js';

/**
 * L3.4 Phase B — legal chat floating widget on Smart.Rail.
 * Pure helpers (no DOM) + static routes/headers + proxy allowlist.
 * The elib side is a stub: Phase A endpoints are coded against the
 * agreed contract {enabled, allowed, dailyLimit, remainingToday} and
 * [{so_hieu, ten_ngan}].
 */

const widgetHelpers = (globalThis as unknown as {
  __legalWidgetHelpers: {
    shouldShowWidget: (config: unknown) => boolean;
    shouldShowAnyWidget: (configs: unknown) => boolean;
    isCloseMessage: (data: unknown) => boolean;
    buildEmbedSrc: () => string;
    CLOSE_TYPE: string;
  };
}).__legalWidgetHelpers;

const chatHelpers = (globalThis as unknown as {
  __legalChatHelpers: {
    escapeHtml: (s: unknown) => string;
    renderSafeAnswerHtml: (s: unknown) => string;
    formatWarningMessage: (code: unknown) => string | null;
    formatCitationTitle: (c: Record<string, unknown>) => string;
    trimTurns: (turns: unknown) => unknown[];
    extractDocuments: (data: unknown) => unknown[];
    errorMessageFor: (status: number, code: string) => string;
    isStandardsAllowed: (config: unknown) => boolean;
    standardsGateMessage: (config: unknown) => string | null;
    formatStandardsCitationTitle: (c: Record<string, unknown>) => string;
    lifecycleWarning: (status: unknown) => string | null;
    STANDARDS_SUGGESTED_QUESTIONS: string[];
    MAX_TURNS: number;
  };
}).__legalChatHelpers;

const provider: StandardProvider = {
  search: async () => ({
    data: [{ code: 'TCVN 9143:2022', name: 'Công trình thủy lợi', source: 'TCVN_VN' as const }],
    pagination: { currentPage: 1, totalResults: 1 },
    source: 'MULTI' as const
  }),
  getDetail: async () => null
};

function startStubElib(): Promise<{ server: Server; url: string; hits: string[] }> {
  const hits: string[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    hits.push(`${req.method} ${url.pathname}`);
    const sendJson = (status: number, payload: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(payload));
    };
    if (req.method === 'GET' && url.pathname === '/api/legal/widget-config') {
      return sendJson(200, { enabled: true, allowed: true, dailyLimit: 30, remainingToday: 29 });
    }
    if (req.method === 'GET' && url.pathname === '/api/legal/documents') {
      return sendJson(200, { documents: [{ so_hieu: '67/2026/NĐ-CP', ten_ngan: 'Nghị định về xây dựng' }] });
    }
    if (req.method === 'GET' && url.pathname === '/api/standards/widget-config') {
      return sendJson(200, { enabled: true, allowed: true, dailyLimit: 30, remainingToday: 28 });
    }
    if (req.method === 'POST' && url.pathname === '/api/standards/chat') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        let parsed: { question?: string } = {};
        try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* ignore */ }
        sendJson(200, {
          answer: `Trả lời tiêu chuẩn cho: ${parsed.question ?? ''}`,
          citations: [{
            standard_code: 'TCVN 14575', year: 2025, section_clause: '1',
            heading_path: '1 Phạm vi áp dụng', pdf_page_start: 5, pdf_page_end: 5,
            lifecycle_status: 'Active', quote: 'Nguyên văn phạm vi.'
          }]
        });
      });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/legal/chat') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        let parsed: { question?: string } = {};
        try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* ignore */ }
        sendJson(200, { answer: `Trả lời cho: ${parsed.question ?? ''}`, citations: [], status: 'ok', warnings: [] });
      });
      return;
    }
    return sendJson(404, { error: { code: 'NOT_FOUND', message: 'stub: not found' } });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, url: `http://127.0.0.1:${port}`, hits });
    });
  });
}

describe('legal-widget helpers — cổng hiển thị + postMessage', () => {
  it('chỉ hiện khi enabled && allowed', () => {
    expect(widgetHelpers.shouldShowWidget({ enabled: true, allowed: true })).toBe(true);
    expect(widgetHelpers.shouldShowWidget({ enabled: false, allowed: true })).toBe(false);
    expect(widgetHelpers.shouldShowWidget({ enabled: true, allowed: false })).toBe(false);
    expect(widgetHelpers.shouldShowWidget(null)).toBe(false);
    expect(widgetHelpers.shouldShowWidget({})).toBe(false);
  });

  it('chỉ chấp nhận thông điệp đóng đúng cấu trúc', () => {
    expect(widgetHelpers.isCloseMessage({ type: 'legal-widget:close' })).toBe(true);
    expect(widgetHelpers.isCloseMessage({ type: 'khac' })).toBe(false);
    expect(widgetHelpers.isCloseMessage('legal-widget:close')).toBe(false);
    expect(widgetHelpers.isCloseMessage(null)).toBe(false);
  });

  it('một nút nổi hiện khi pháp lý HOẶC tiêu chuẩn được phép (Stage D)', () => {
    expect(widgetHelpers.shouldShowAnyWidget([{ enabled: true, allowed: true }, null])).toBe(true);
    expect(widgetHelpers.shouldShowAnyWidget([null, { enabled: true, allowed: true }])).toBe(true);
    expect(widgetHelpers.shouldShowAnyWidget([{ enabled: false, allowed: true }, { enabled: true, allowed: false }])).toBe(false);
    expect(widgetHelpers.shouldShowAnyWidget([])).toBe(false);
    expect(widgetHelpers.shouldShowAnyWidget(null)).toBe(false);
  });

  it('iframe trỏ tới trang embed cùng origin', () => {
    expect(widgetHelpers.buildEmbedSrc()).toBe('/legal-chat.html?embed=1');
  });
});

describe('legal-chat helpers — escape, cảnh báo, hạn mức, lịch sử hiển thị', () => {
  it('escapeHtml chặn HTML/script chèn vào câu trả lời', () => {
    expect(chatHelpers.escapeHtml('<script>alert(1)</script>')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(chatHelpers.renderSafeAnswerHtml('dòng 1\n<img src=x onerror=alert(1)>'))
      .toBe('dòng 1<br>&lt;img src=x onerror=alert(1)&gt;');
  });

  it('mã cảnh báo được dịch sang tiếng Việt, mã lạ bị bỏ', () => {
    expect(chatHelpers.formatWarningMessage('do_khop_thap')).toContain('Độ khớp');
    expect(chatHelpers.formatWarningMessage('quy_dinh_da_bi_bai_bo:67/2026/NĐ-CP')).toContain('67/2026/NĐ-CP');
    expect(chatHelpers.formatWarningMessage('ma_la_hoan_toan')).toBeNull();
  });

  it('tiêu đề trích dẫn gồm văn bản + Điều/Khoản/Điểm', () => {
    expect(chatHelpers.formatCitationTitle({ so_hieu: '67/2026/NĐ-CP', ten_van_ban: 'Nghị định', dieu: '30', khoan: '2' }))
      .toBe('Nghị định (67/2026/NĐ-CP) – Điều 30, Khoản 2');
  });

  it('lịch sử hiển thị tối đa 20 lượt', () => {
    const turns = Array.from({ length: 25 }, (_, i) => ({ q: `q${i}` }));
    expect(chatHelpers.trimTurns(turns)).toHaveLength(chatHelpers.MAX_TURNS);
    expect(chatHelpers.MAX_TURNS).toBe(20);
  });

  it('extractDocuments khớp hợp đồng Phase A {documents:[...]} và các dạng dự phòng', () => {
    const docs = [{ so_hieu: '67/2026/NĐ-CP', ten_ngan: null }];
    expect(chatHelpers.extractDocuments({ documents: docs })).toEqual(docs);
    expect(chatHelpers.extractDocuments(docs)).toEqual(docs);
    expect(chatHelpers.extractDocuments({ data: docs })).toEqual(docs);
    expect(chatHelpers.extractDocuments(null)).toEqual([]);
    expect(chatHelpers.extractDocuments({})).toEqual([]);
  });

  it('thông điệp lỗi thân thiện theo trạng thái/mã', () => {
    expect(chatHelpers.errorMessageFor(429, 'LEGAL_DAILY_LIMIT')).toContain('hết số lượt hỏi trong hôm nay');
    expect(chatHelpers.errorMessageFor(429, 'RATE_LIMIT_EXCEEDED')).toContain('quá nhanh');
    expect(chatHelpers.errorMessageFor(401, 'UNAUTHORIZED')).toContain('đăng nhập lại');
    expect(chatHelpers.errorMessageFor(503, 'LEGAL_RAG_NOT_CONFIGURED')).toContain('chưa sẵn sàng');
    expect(chatHelpers.errorMessageFor(429, 'STANDARDS_DAILY_LIMIT')).toContain('hết số lượt hỏi trong hôm nay');
    expect(chatHelpers.errorMessageFor(401, 'UNAUTHORIZED')).toContain('đăng nhập lại');
  });

  it('cổng Tiêu chuẩn: chỉ mở khi enabled && allowed, kèm thông điệp thân thiện', () => {
    expect(chatHelpers.isStandardsAllowed({ enabled: true, allowed: true })).toBe(true);
    expect(chatHelpers.isStandardsAllowed({ enabled: false, allowed: true })).toBe(false);
    expect(chatHelpers.isStandardsAllowed({ enabled: true, allowed: false })).toBe(false);
    expect(chatHelpers.isStandardsAllowed(null)).toBe(false);
    expect(chatHelpers.standardsGateMessage({ enabled: true, allowed: true })).toBeNull();
    expect(chatHelpers.standardsGateMessage({ enabled: false, allowed: false })).toContain('chưa được bật');
    expect(chatHelpers.standardsGateMessage(null)).toContain('chưa được bật');
    expect(chatHelpers.standardsGateMessage({ enabled: true, allowed: false })).toContain('chưa được cấp quyền');
  });

  it('tiêu đề trích dẫn tiêu chuẩn gồm mã:năm, điều khoản, trang PDF', () => {
    expect(chatHelpers.formatStandardsCitationTitle({
      standard_code: 'TCVN 14575', year: 2025, section_clause: '1',
      heading_path: '1 Phạm vi áp dụng', pdf_page_start: 5, pdf_page_end: 7
    })).toBe('TCVN 14575:2025 – 1 – 1 Phạm vi áp dụng – trang PDF 5–7');
    expect(chatHelpers.formatStandardsCitationTitle({
      standard_code: 'TCVN 14575:2025', year: 2025, pdf_page_start: 5, pdf_page_end: 5
    })).toBe('TCVN 14575:2025 – trang PDF 5');
    expect(chatHelpers.formatStandardsCitationTitle({ standard_code: 'TCVN 14575' })).toBe('TCVN 14575');
  });

  it('cảnh báo vòng đời chỉ cho Superseded/Withdrawn', () => {
    expect(chatHelpers.lifecycleWarning('Superseded')).toContain('đã bị thay thế');
    expect(chatHelpers.lifecycleWarning('Withdrawn')).toContain('đã bị thu hồi');
    expect(chatHelpers.lifecycleWarning('Active')).toBeNull();
    expect(chatHelpers.lifecycleWarning(null)).toBeNull();
  });

  it('câu hỏi gợi ý tiêu chuẩn nêu mã hiệu thật của pilot', () => {
    expect(chatHelpers.STANDARDS_SUGGESTED_QUESTIONS.length).toBeGreaterThan(0);
    expect(chatHelpers.STANDARDS_SUGGESTED_QUESTIONS[0]).toContain('TCVN 14575:2025');
  });
});

describe('legal widget — route tĩnh, header embed, allowlist proxy', () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let stub: Awaited<ReturnType<typeof startStubElib>>;

  beforeAll(async () => {
    stub = await startStubElib();
    app = await createApp(provider, { elib: { baseUrl: stub.url, enabled: true, timeoutMs: 5000 } });
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolve) => stub.server.close(() => resolve()));
  });

  it('trang embed có frame-ancestors self + X-Frame-Options SAMEORIGIN + no-store', async () => {
    const res = await app.inject({ method: 'GET', url: '/legal-chat.html?embed=1' });
    expect(res.statusCode).toBe(200);
    expect(String(res.headers['content-security-policy'])).toContain("frame-ancestors 'self'");
    expect(String(res.headers['content-security-policy'])).not.toContain("frame-ancestors *");
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toContain('Công cụ tra cứu, cần đối chiếu văn bản gốc trước khi áp dụng.');
    expect(res.body).toContain('Mỗi câu hỏi được xử lý độc lập: hãy nêu rõ tên văn bản hoặc Điều');
    expect(res.body).toContain('Xóa hội thoại');
  });

  it('route khác không bị nới frame-ancestors', async () => {
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(String(res.headers['content-security-policy'] ?? '')).not.toContain("frame-ancestors *");
  });

  it('index.html gắn script widget (trang Smart.Rail, không có trang đăng nhập riêng)', async () => {
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.body).toContain('<script src="/legal-widget.js" defer></script>');
  });

  it('file widget + chat được phục vụ dạng javascript', async () => {
    const w = await app.inject({ method: 'GET', url: '/legal-widget.js' });
    expect(w.statusCode).toBe(200);
    expect(String(w.headers['content-type'])).toContain('text/javascript');
    const c = await app.inject({ method: 'GET', url: '/legal-chat.js' });
    expect(c.statusCode).toBe(200);
    expect(String(c.headers['content-type'])).toContain('text/javascript');
  });

  it('widget-config + documents + chat đi qua proxy đúng method', async () => {
    const cfg = await app.inject({ method: 'GET', url: '/api/elib/legal/widget-config' });
    expect(cfg.statusCode).toBe(200);
    expect(JSON.parse(cfg.body)).toEqual({ enabled: true, allowed: true, dailyLimit: 30, remainingToday: 29 });

    const docs = await app.inject({ method: 'GET', url: '/api/elib/legal/documents' });
    expect(docs.statusCode).toBe(200);
    expect(JSON.parse(docs.body)).toEqual({ documents: [{ so_hieu: '67/2026/NĐ-CP', ten_ngan: 'Nghị định về xây dựng' }] });

    const chat = await app.inject({
      method: 'POST',
      url: '/api/elib/legal/chat',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ question: 'Điều 30 quy định gì?' })
    });
    expect(chat.statusCode).toBe(200);
    expect(JSON.parse(chat.body).answer).toContain('Điều 30 quy định gì?');
  });

  it('standards widget-config + chat đi qua proxy đúng method (Stage D)', async () => {
    const cfg = await app.inject({ method: 'GET', url: '/api/elib/standards/widget-config' });
    expect(cfg.statusCode).toBe(200);
    expect(JSON.parse(cfg.body)).toEqual({ enabled: true, allowed: true, dailyLimit: 30, remainingToday: 28 });

    const chat = await app.inject({
      method: 'POST',
      url: '/api/elib/standards/chat',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ question: 'Phạm vi áp dụng của TCVN 14575:2025 là gì?' })
    });
    expect(chat.statusCode).toBe(200);
    const body = JSON.parse(chat.body);
    expect(body.answer).toContain('TCVN 14575:2025');
    expect(body.citations[0].standard_code).toBe('TCVN 14575');
  });

  it('sai method / route legal lạ bị proxy chặn 404, không chạm elib', async () => {
    const before = stub.hits.length;
    for (const [method, url] of [
      ['DELETE', '/api/elib/legal/chat'],
      ['GET', '/api/elib/legal/chat'],
      ['POST', '/api/elib/legal/widget-config'],
      ['POST', '/api/elib/legal/documents'],
      ['GET', '/api/elib/legal/unknown'],
      ['POST', '/api/elib/standards/widget-config'],
      ['GET', '/api/elib/standards/chat'],
      ['DELETE', '/api/elib/standards/chat'],
      ['GET', '/api/elib/standards/unknown']
    ] as const) {
      const res = await app.inject({ method, url });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
      expect(JSON.parse(res.body).error.code).toBe('ELIB_ROUTE_NOT_FOUND');
    }
    expect(stub.hits.length).toBe(before);
  });
});

describe('legal widget — kiểm tra tĩnh trên file', () => {
  const widgetJs = readFileSync(new URL('../public/legal-widget.js', import.meta.url), 'utf8');
  const chatJs = readFileSync(new URL('../public/legal-chat.js', import.meta.url), 'utf8');
  const chatHtml = readFileSync(new URL('../public/legal-chat.html', import.meta.url), 'utf8');

  it('widget dùng Shadow DOM, lazy iframe, kiểm tra origin chặt, không chứa khóa/token', () => {
    expect(widgetJs).toContain('attachShadow');
    expect(widgetJs).toContain('e.origin !== window.location.origin');
    expect(widgetJs).toContain('e.source !== iframe.contentWindow');
    const codeOnly = widgetJs.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(codeOnly).not.toMatch(/api[_-]?key|bearer|secret|authorization/i);
    expect(widgetJs.split('\n').length).toBeLessThanOrEqual(250);
  });

  it('trang chat không gửi lịch sử cho backend, chỉ gửi {question}', () => {
    expect(chatJs).toContain('body: JSON.stringify({ question: q })');
    expect(chatJs).not.toMatch(/JSON\.stringify\(\{[^}]*\b(turns|history|messages)\b/);
  });

  it('trang embed có tab Pháp lý | Tiêu chuẩn và cổng widget-config tiêu chuẩn', () => {
    expect(chatHtml).toContain('id="tab-legal"');
    expect(chatHtml).toContain('>Pháp lý</button>');
    expect(chatHtml).toContain('id="tab-standards"');
    expect(chatHtml).toContain('>Tiêu chuẩn</button>');
    expect(chatHtml).toContain('id="standards-note"');
    expect(chatJs).toContain("'/api/elib/standards/widget-config'");
    expect(chatJs).toContain("'/api/elib/standards/chat'");
    expect(chatJs).toContain('tabStandards.disabled = !standardsAllowed');
  });

  it('chế độ tiêu chuẩn: lịch sử riêng theo mode, trích dẫn render bằng textContent/escape', () => {
    expect(chatJs).toContain("standards: 'standards-chat-turns-v1'");
    expect(chatJs).toContain("legal: 'legal-chat-turns-v1'");
    expect(chatJs).toContain('bq.textContent = cit.quote');
    expect(chatJs).toContain('title.textContent = formatStandardsCitationTitle(cit)');
    // Answer bodies (both modes) only via the escaping helper.
    expect(chatJs).not.toMatch(/body\.innerHTML = (?!renderSafeAnswerHtml)/);
    expect(widgetJs).toContain("'/api/elib/standards/widget-config'");
    expect(widgetJs).toContain("'/api/elib/legal/widget-config'");
  });

  it('trang chat có 4 câu hỏi gợi ý và nút đóng gửi postMessage cùng origin', () => {
    expect(chatJs).toContain('SUGGESTED_QUESTIONS');
    expect(chatJs).toContain("postMessage({ type: 'legal-widget:close' }, window.location.origin)");
    expect(chatHtml).toContain('id="close-btn"');
    expect(chatHtml).toContain('aria-label="Đóng trợ lý tra cứu"');
  });
});
