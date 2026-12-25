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

describe('copy giao diện sạch, không còn clutter nguồn/API/PDF', () => {
  it('loại bỏ thông báo API metadata, nút xem tại nguồn gốc, liên kết VSQI/TCVN ngoài và nâng cấp bìa sách', () => {
    expect(indexHtml).not.toContain('API hiện chỉ cung cấp metadata');
    expect(indexHtml).not.toContain('chưa có file PDF');
    expect(indexHtml).not.toContain('Xem tại nguồn gốc');
    expect(indexHtml).not.toContain('id="detail-nopdf-note"');
    expect(indexHtml).not.toContain('id="detail-source-link"');
    expect(indexHtml).not.toContain('id="detail-source-badge"');
    expect(indexHtml).not.toContain('VSQI ↗');
    expect(indexHtml).not.toContain('tracuu.tcvn.vn');
    expect(indexHtml).toContain('cover-spine');
    expect(indexHtml).toContain('cover-band');
    expect(indexHtml).toContain('cover-body');
    expect(indexHtml).toContain('cover-footer');
    expect(indexHtml).toContain('detail-cover-year');
  });

  it('previewNote, recentNote, collectionsNote dùng copy sạch VI/EN khớp HTML + i18n', () => {
    expect(indexHtml).toContain('Thông tin tóm tắt của tiêu chuẩn.');
    expect(playgroundJs).toContain("previewNote: 'Thông tin tóm tắt của tiêu chuẩn.'");
    expect(playgroundJs).toContain("previewNote: 'Summary information for this standard.'");
    expect(indexHtml).toContain('Các tài liệu mới nhất trong thư viện số.');
    expect(playgroundJs).toContain("recentNote: 'Các tài liệu mới nhất trong thư viện số.'");
    expect(playgroundJs).toContain("recentNote: 'The newest documents added to the digital library.'");
    expect(indexHtml).toContain('Khám phá nhanh tài liệu theo các chủ đề trọng tâm.');
    expect(playgroundJs).toContain("collectionsNote: 'Khám phá nhanh tài liệu theo các chủ đề trọng tâm.'");
    expect(playgroundJs).toContain("collectionsNote: 'Quickly explore documents by core topics.'");
    expect(indexHtml).not.toContain('tải trực tiếp từ API tìm kiếm và sắp xếp theo năm');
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

describe('debug UI, Raw JSON, Thông tin nguồn và inspector đã bị gỡ khỏi giao diện', () => {
  it('endpoint chip hidden; Raw JSON, detail-source, search-inspector và detail-inspector đã bị xóa khỏi HTML gốc', () => {
    const chips = indexHtml.match(/<div class="endpoint-chip"[^>]*>/g) ?? [];
    expect(chips.length).toBeGreaterThan(0);
    for (const chip of chips) expect(chip).toContain('hidden');
    expect(indexHtml).not.toContain('data-response-tab="detail-raw"');
    expect(indexHtml).not.toContain('id="detail-raw-pane"');
    expect(indexHtml).not.toContain('id="detail-source"');
    expect(indexHtml).not.toContain('id="search-inspector"');
    expect(indexHtml).not.toContain('id="detail-inspector"');
  });

  it('renderDebugTools luôn giữ mọi debug element ẩn và được gọi từ renderHeaderAuth', () => {
    const debug = sliceBetween('function renderDebugTools()', 'function renderHeaderAuth()');
    expect(debug).toContain("$$('.endpoint-chip').forEach(chip => { chip.hidden = true; });");
    expect(debug).toContain('#detail-source');
    expect(debug).toContain('if (box) box.hidden = true;');
    const header = sliceBetween('function renderHeaderAuth()', 'async function refreshElibAuth()');
    expect(header).toContain('renderDebugTools()');
  });

  it('renderRaw không văng lỗi khi panel Raw JSON đã bị gỡ (search/detail không kẹt loading)', () => {
    expect(indexHtml).not.toContain('id="search-raw-json"');
    expect(indexHtml).not.toContain('id="detail-raw-json"');
    const renderRaw = sliceBetween('function renderRaw(kind, raw)', 'async function fetchApi(path)');
    expect(renderRaw).toContain('if (!box) return;');
  });

  it('updateInspector luôn giữ inspector ẩn', () => {
    const inspector = sliceBetween('function updateInspector(kind, result)', '// ---- localStorage');
    expect(inspector).toContain('box.hidden = true;');
    expect(inspector).not.toContain('box.hidden = false');
  });

  it('thẻ danh mục mới (.category-icon-box, .category-sub-chip, .category-foot, is-topics) và hero SVG không đóng khung hộp', () => {
    expect(playgroundCss).toContain('.category-icon-box');
    expect(playgroundCss).toContain('.category-sub-chip');
    expect(playgroundCss).toContain('.category-foot');
    expect(playgroundJs).toContain('is-topics');
    expect(playgroundJs).toContain("subtopics: 'chuyên đề'");
    expect(playgroundJs).toContain("exploreCategory: 'Khám phá danh mục'");
    expect(indexHtml).toContain('id="heroBlueprint"');
    expect(indexHtml).not.toContain('id="heroCardBg"');
  });

  it('cache-bust asset playground lên ?v=25', () => {
    expect(indexHtml).toContain('playground.css?v=25');
    expect(indexHtml).toContain('playground.js?v=25');
  });
});
