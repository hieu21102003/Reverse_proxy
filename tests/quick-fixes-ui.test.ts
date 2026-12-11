import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../public/playground.js';

/**
 * Gói sửa nhanh (2026-12-10): copy PDF/trang chủ, CTA Đăng ký ở header,
 * ẩn debug inspector + endpoint chip với khách/non-admin.
 * Helper thuần test không cần DOM; phần gắn DOM kiểm bằng đọc source
 * (cùng mẫu với tests/user-registration-ui.test.ts).
 */

interface FileHelpers {
  canSeeDebugTools: (user: unknown) => boolean;
}

const helpers = (globalThis as unknown as { __smartrailFileHelpers: FileHelpers }).__smartrailFileHelpers;

const playgroundJs = readFileSync(new URL('../public/playground.js', import.meta.url), 'utf8');
const indexHtml = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const playgroundCss = readFileSync(new URL('../public/playground.css', import.meta.url), 'utf8');

const sliceBetween = (start: string, end: string) => {
  const from = playgroundJs.indexOf(start);
  const to = playgroundJs.indexOf(end, from);
  expect(from, start).toBeGreaterThanOrEqual(0);
  expect(to, end).toBeGreaterThan(from);
  return playgroundJs.slice(from, to);
};

describe('canSeeDebugTools — chỉ admin đang hoạt động mới thấy debug UI', () => {
  it('admin active -> true; editor/viewer/disabled/pending/thiếu status/null -> false', () => {
    expect(helpers.canSeeDebugTools({ id: 'u1', role: 'admin', status: 'active' })).toBe(true);
    expect(helpers.canSeeDebugTools({ id: 'u2', role: 'editor', status: 'active' })).toBe(false);
    expect(helpers.canSeeDebugTools({ id: 'u3', role: 'viewer', status: 'active' })).toBe(false);
    expect(helpers.canSeeDebugTools({ id: 'u4', role: 'admin', status: 'disabled' })).toBe(false);
    expect(helpers.canSeeDebugTools({ id: 'u5', role: 'admin', status: 'pending' })).toBe(false);
    expect(helpers.canSeeDebugTools({ id: 'u6', role: 'admin' })).toBe(false);
    expect(helpers.canSeeDebugTools(null)).toBe(false);
    expect(helpers.canSeeDebugTools(undefined)).toBe(false);
    expect(helpers.canSeeDebugTools({})).toBe(false);
  });
});

describe('copy PDF + trang chủ không còn ngôn ngữ kỹ thuật gây hiểu nhầm', () => {
  it('previewNote nói thư viện chưa có file PDF cho tiêu chuẩn này (VI/EN, HTML + i18n)', () => {
    expect(indexHtml).toContain('Thư viện chưa có file PDF cho tiêu chuẩn này');
    expect(playgroundJs).toContain('Thư viện chưa có file PDF cho tiêu chuẩn này');
    expect(playgroundJs).toContain('The library does not have a PDF file for this standard yet');
    expect(indexHtml).not.toContain('chưa có trình xem PDF trực tuyến');
    expect(playgroundJs).not.toContain('chưa có trình xem PDF trực tuyến');
    expect(playgroundJs).not.toContain('no online PDF viewer');
  });

  it('recentNote tĩnh khớp i18n render (file elib mới nhất), collectionsNote bỏ chữ API', () => {
    const recent = 'Các file mới nhất được tải lên thư viện số (elib), mới nhất trước.';
    expect(indexHtml).toContain(recent);
    expect(playgroundJs).toContain(recent);
    expect(indexHtml).not.toContain('tải trực tiếp từ API tìm kiếm và sắp xếp theo năm');
    expect(indexHtml).toContain('Các bộ sưu tập là lối tắt tìm kiếm theo chủ đề trong thư viện.');
    expect(playgroundJs).toContain('Các bộ sưu tập là lối tắt tìm kiếm theo chủ đề trong thư viện.');
    expect(playgroundJs).toContain('Collections are topic shortcuts for searching the library.');
    expect(indexHtml).not.toContain('kết quả luôn được tra cứu trực tiếp từ API');
    expect(playgroundJs).not.toContain('results are always queried live from the API');
  });
});

describe('CTA Đăng ký ở header thay thanh nhắc đăng nhập khó hiểu', () => {
  it('có nút Đăng ký cạnh Đăng nhập, không còn login-note bar (HTML/CSS/i18n)', () => {
    expect(indexHtml).toContain('id="header-register-btn"');
    expect(indexHtml).toContain('data-i18n="register"');
    expect(indexHtml).not.toContain('header-login-note');
    expect(indexHtml).not.toContain('Đăng nhập tại mục Tài liệu');
    expect(playgroundJs).toContain("register: 'Đăng ký'");
    expect(playgroundJs).toContain("register: 'Register'");
    expect(playgroundJs).not.toContain('loginNote');
    expect(playgroundCss).toContain('.register-btn');
    expect(playgroundCss).not.toContain('.login-note');
  });

  it('renderHeaderAuth ẩn Đăng ký khi đã đăng nhập, hiện khi khách', () => {
    const header = sliceBetween('function renderHeaderAuth()', 'async function refreshElibAuth()');
    expect(header).toContain("$('#header-register-btn')");
    expect(header).toContain('registerBtn.hidden = loggedIn');
    expect(header).not.toContain('header-login-note');
  });

  it('bấm Đăng ký -> mục Tài liệu + mở form đăng ký (ẩn form đăng nhập) khi là khách', () => {
    const handler = sliceBetween("$('#header-register-btn')?.addEventListener('click'", "$('#header-upload-btn')");
    expect(handler).toContain('pendingRegisterOpen = true');
    expect(handler).toContain("showView('documents')");
    const loader = sliceBetween('async function loadDocumentsView()', 'function updateDropzoneDisplay()');
    expect(loader).toContain('const openRegister = pendingRegisterOpen');
    expect(loader).toContain('pendingRegisterOpen = false');
    expect(loader).toContain("$('#elib-register-box').hidden = false");
    expect(loader).toContain("$('#elib-login-box').hidden = true");
  });
});

describe('debug UI ẩn mặc định, chỉ admin đang hoạt động mới thấy', () => {
  it('endpoint chip + tab Raw JSON chi tiết + inspector đều hidden trong HTML gốc', () => {
    const chips = indexHtml.match(/<div class="endpoint-chip"[^>]*>/g) ?? [];
    expect(chips.length).toBeGreaterThan(0);
    for (const chip of chips) expect(chip).toContain('hidden');
    expect(indexHtml).toContain('data-response-tab="detail-raw" type="button" role="tab" hidden');
    expect(indexHtml).toContain('id="search-inspector" hidden');
    expect(indexHtml).toContain('id="detail-inspector" hidden');
  });

  it('renderDebugTools gate theo canSeeDebugTools và được gọi từ renderHeaderAuth', () => {
    const debug = sliceBetween('function renderDebugTools()', 'function renderHeaderAuth()');
    expect(debug).toContain("elibAuthStatus === 'ok' && canSeeDebugTools(elibUser)");
    expect(debug).toContain("$$('.endpoint-chip')");
    expect(debug).toContain('detail-raw');
    const header = sliceBetween('function renderHeaderAuth()', 'async function refreshElibAuth()');
    expect(header).toContain('renderDebugTools()');
  });

  it('updateInspector không tự hiện inspector cho khách/non-admin', () => {
    const inspector = sliceBetween('function updateInspector(kind, result)', '// ---- localStorage');
    expect(inspector).toContain("box.hidden = !(elibAuthStatus === 'ok' && canSeeDebugTools(elibUser))");
    expect(inspector).not.toContain('box.hidden = false');
  });

  it('cache-bust asset playground lên ?v=22', () => {
    expect(indexHtml).toContain('playground.css?v=22');
    expect(indexHtml).toContain('playground.js?v=22');
  });
});
