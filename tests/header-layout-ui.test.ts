import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * App Shell + Light Left Sidebar + Compact Topbar (thay thế header 2 tầng),
 * drawer < 1024px kèm focus trap, auto-rail cho admin-tocs, và thanh viewer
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

describe('App Shell: Light Left Sidebar và Topbar gọn 56px', () => {
  it('HTML: .app-shell gồm aside.app-sidebar (3 nhóm nav + footer auth) và .app-workspace > header.app-topbar', () => {
    expect(indexHtml).toContain('class="app-shell"');
    expect(indexHtml).toContain('class="app-sidebar" id="app-sidebar"');
    expect(indexHtml).toContain('class="app-workspace"');
    expect(indexHtml).toContain('class="site-header app-topbar"');
    expect(indexHtml).not.toContain('class="header-menu-row"');
    expect(indexHtml).not.toContain('id="nav-admin-dropdown"');
    expect(indexHtml).toContain('id="mobile-menu"');
    expect(indexHtml).toContain('aria-controls="app-sidebar"');
    expect(indexHtml).toContain('id="main-nav"');
    expect(indexHtml).toContain('id="topbar-title"');
  });

  it('CSS: Light Sidebar (--card, --line), sticky topbar 56px, rail thu gọn ≥1024px và drawer <1024px', () => {
    const sidebar = cssBlock('.app-sidebar {');
    expect(sidebar).toContain('position: sticky');
    expect(sidebar).toContain('width: var(--sidebar-w)');
    expect(sidebar).toContain('background: var(--card)');
    const topbar = cssBlock('.site-header {');
    expect(topbar).toContain('position: sticky');
    expect(topbar).toContain('height: var(--topbar-h)');
    expect(playgroundCss).toContain('@media (min-width: 1024px)');
    expect(playgroundCss).toContain('body.sidebar-is-collapsed .app-sidebar');
    expect(playgroundCss).toContain('@media (max-width: 1023px)');
    expect(playgroundCss).toContain('.app-sidebar.is-open');
    expect(playgroundCss).toContain('.sidebar-backdrop');
  });

  it('CSS: định nghĩa .button-primary, .elib-auth-grid và .detail-hero-top', () => {
    expect(playgroundCss).toContain('.button-primary {');
    expect(playgroundCss).toContain('.elib-auth-grid {');
    expect(playgroundCss).toContain('.detail-hero-top {');
  });
});

describe('nhóm Quản trị trong sidebar, auto-rail và focus trap drawer', () => {
  it('HTML & JS: #nav-group-admin ẩn mặc định, renderHeaderAuth cập nhật theo quyền admin', () => {
    expect(indexHtml).toContain('id="nav-group-admin" hidden');
    const panel = indexHtml.slice(
      indexHtml.indexOf('id="nav-group-admin"'),
      indexHtml.indexOf('class="sidebar-footer"'),
    );
    expect(panel).toContain('data-view="admin-users"');
    expect(panel).toContain('data-view="admin-tocs"');
    const header = sliceBetween('function renderHeaderAuth()', 'async function refreshElibAuth()');
    expect(header).toContain("$('#nav-group-admin')");
    expect(header).toContain('computeAdminNavVisibility');
    expect(header).toContain('renderDebugTools()');
  });

  it('JS: quản lý drawer focus trap, trả focus về #mobile-menu và auto-rail cho admin-tocs', () => {
    const showView = sliceBetween('function showView(name, push = true)', 'function goSearch');
    expect(showView).toContain('closeMobileDrawer');
    expect(showView).toContain('applySidebarCollapsed(name)');
    expect(showView).toContain('updateTopbarTitle(name)');
    const openDrawer = sliceBetween('function openMobileDrawer()', 'function closeMobileDrawer');
    expect(openDrawer).toContain('getFocusableInDrawer');
    expect(openDrawer).toContain("event.key !== 'Tab'");
    const closeDrawer = sliceBetween('function closeMobileDrawer', 'function showView');
    expect(closeDrawer).toContain("$('#mobile-menu')?.focus()");
    const escape = sliceBetween("if (event.key === 'Escape')", "if (event.key === '/'");
    expect(escape).toContain('closeMobileDrawer({ restoreFocus: true })');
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

  it('cache-bust asset playground lên ?v=22', () => {
    expect(indexHtml).toContain('playground.css?v=22');
    expect(indexHtml).toContain('playground.js?v=22');
  });
});
