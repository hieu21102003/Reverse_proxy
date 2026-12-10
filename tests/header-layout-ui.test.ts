import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Header 2 tầng (2026-12-10): hàng trên (logo, VI/EN, đăng nhập/đăng ký)
 * cuộn đi, chỉ hàng menu sticky; hamburger ở ≤960px; menu nowrap +
 * cuộn ngang; hai mục admin gom vào dropdown "Quản trị"; thanh viewer
 * gọn một hàng. Kiểm bằng đọc source (cùng mẫu tests/quick-fixes-ui).
 */

const indexHtml = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const playgroundJs = readFileSync(new URL('../public/playground.js', import.meta.url), 'utf8');
const playgroundCss = readFileSync(new URL('../public/playground.css', import.meta.url), 'utf8');

const cssBlock = (selector: string) => {
  const from = playgroundCss.indexOf(selector);
  expect(from, selector).toBeGreaterThanOrEqual(0);
  const to = playgroundCss.indexOf('}', from);
  return playgroundCss.slice(from, to);
};

const sliceBetween = (start: string, end: string) => {
  const from = playgroundJs.indexOf(start);
  const to = playgroundJs.indexOf(end, from);
  expect(from, start).toBeGreaterThanOrEqual(0);
  expect(to, end).toBeGreaterThan(from);
  return playgroundJs.slice(from, to);
};

describe('header 2 tầng: chỉ hàng menu sticky', () => {
  it('HTML: hàng trên chứa brand + tools, hàng menu riêng chứa hamburger + nav', () => {
    const headerEnd = indexHtml.indexOf('</header>');
    const menuRow = indexHtml.indexOf('class="header-menu-row"');
    expect(menuRow).toBeGreaterThan(headerEnd);
    const topRow = indexHtml.slice(0, headerEnd);
    expect(topRow).toContain('header-top-inner');
    expect(topRow).toContain('class="brand"');
    expect(topRow).toContain('header-tools');
    expect(topRow).not.toContain('main-nav');
    const menu = indexHtml.slice(menuRow, indexHtml.indexOf('<main'));
    expect(menu).toContain('id="mobile-menu"');
    expect(menu).toContain('aria-controls="main-nav"');
    expect(menu).toContain('id="main-nav"');
  });

  it('CSS: .site-header không sticky, .header-menu-row sticky top 0', () => {
    expect(cssBlock('.site-header {')).not.toContain('position: sticky');
    const menuRow = cssBlock('.header-menu-row {');
    expect(menuRow).toContain('position: sticky');
    expect(menuRow).toContain('top: 0');
  });

  it('menu nowrap + cuộn ngang, item flex:none (không tự xuống hàng)', () => {
    const nav = cssBlock('.main-nav {');
    expect(nav).toContain('flex-wrap: nowrap');
    expect(nav).toContain('overflow-x: auto');
    expect(cssBlock('.nav-item {')).toContain('flex: none');
  });

  it('hamburger ở ≤960px, không còn rule menu trong breakpoint 600px', () => {
    const bp960 = playgroundCss.slice(
      playgroundCss.indexOf('@media (max-width: 960px)'),
      playgroundCss.indexOf('@media (max-width: 820px)'),
    );
    expect(bp960).toContain('.mobile-menu { display: inline-flex');
    expect(bp960).toContain('.main-nav.is-open { display: flex; }');
    expect(bp960).toContain('flex-direction: column');
    const bp600 = playgroundCss.slice(
      playgroundCss.indexOf('@media (max-width: 600px)'),
      playgroundCss.indexOf('@media (prefers-reduced-motion'),
    );
    expect(bp600).not.toContain('.mobile-menu');
    expect(bp600).not.toContain('.main-nav');
  });
});

describe('dropdown Quản trị gom hai mục admin', () => {
  it('HTML: toggle aria + panel chứa admin-users/admin-tocs, ẩn mặc định', () => {
    expect(indexHtml).toContain('id="nav-admin-dropdown" hidden');
    expect(indexHtml).toContain('id="nav-admin-toggle"');
    expect(indexHtml).toContain('aria-haspopup="true"');
    expect(indexHtml).toContain('aria-expanded="false" aria-controls="nav-admin-panel"');
    expect(indexHtml).toContain('data-i18n="navAdmin">Quản trị');
    const panel = indexHtml.slice(
      indexHtml.indexOf('id="nav-admin-panel"'),
      indexHtml.indexOf('data-view="library"'),
    );
    expect(panel).toContain('data-view="admin-users"');
    expect(panel).toContain('data-view="admin-tocs"');
    expect(panel).toContain('navAdminUsers');
    expect(panel).toContain('navAdminTocs');
    expect(playgroundJs).toContain("navAdmin: 'Quản trị'");
    expect(playgroundJs).toContain("navAdmin: 'Admin'");
  });

  it('renderHeaderAuth chỉ hiện dropdown cho admin đã đăng nhập', () => {
    const header = sliceBetween('function renderHeaderAuth()', 'async function refreshElibAuth()');
    expect(header).toContain("$('#nav-admin-dropdown')");
    expect(header).toContain('adminDropdown.hidden = !(loggedIn && isAdminUser(elibUser))');
    expect(header).toContain('closeAdminDropdown()');
  });

  it('đóng khi chọn mục / bấm ngoài / Escape; toggle sáng khi ở màn admin', () => {
    expect(playgroundJs).toContain("$$('.nav-item[data-view]')");
    const showView = sliceBetween('function showView(name, push = true)', 'function goSearch');
    expect(showView).toContain("$('#nav-admin-toggle')?.classList.toggle('is-active', name === 'admin-users' || name === 'admin-tocs')");
    expect(showView).toContain('closeAdminDropdown()');
    expect(playgroundJs).toContain("document.addEventListener('click'");
    expect(playgroundJs).toContain('!dropdown.contains(event.target)');
    const escape = sliceBetween("if (event.key === 'Escape')", "if (event.key === '/'");
    expect(escape).toContain('closeAdminDropdown()');
  });
});

describe('thanh viewer gọn một hàng', () => {
  it('.doc-viewer-bar nowrap + cuộn ngang, tiêu đề ellipsis, actions nowrap', () => {
    const bar = cssBlock('.doc-viewer-bar {');
    expect(bar).toContain('flex-wrap: nowrap');
    expect(bar).toContain('overflow-x: auto');
    const title = cssBlock('.doc-viewer-title {');
    expect(title).toContain('min-width: 0');
    expect(title).toContain('text-overflow: ellipsis');
    expect(cssBlock('.doc-viewer-actions {')).toContain('flex-wrap: nowrap');
    expect(playgroundCss).toContain('.doc-viewer-bar { padding: 6px 8px; gap: 6px; }');
  });

  it('cache-bust asset playground lên ?v=21', () => {
    expect(indexHtml).toContain('playground.css?v=21');
    expect(indexHtml).toContain('playground.js?v=21');
  });
});
