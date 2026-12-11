/* Legal + standards chat floating widget (L3.4 Phase B + Stage D) —
 * Smart.Rail pages only. One button for both modes: renders nothing
 * unless elib's legal OR standards widget-config says the current user
 * may use that mode (enabled + allowed); the embed page gates each tab.
 * The chat itself lives in a same-origin
 * iframe (/legal-chat.html?embed=1) loaded lazily on first open.
 * No tokens or secrets here: auth rides the httpOnly session cookie
 * on same-origin requests. postMessage is accepted only from our own
 * iframe on our own origin, with the single defined shape below. */
(function () {
  'use strict';

  var CONFIG_URLS = ['/api/elib/legal/widget-config', '/api/elib/standards/widget-config'];
  var EMBED_SRC = '/legal-chat.html?embed=1';
  var STORAGE_KEY = 'legal-widget-open-v1';
  var CLOSE_TYPE = 'legal-widget:close';

  function shouldShowWidget(config) {
    return Boolean(config && config.enabled === true && config.allowed === true);
  }

  function shouldShowAnyWidget(configs) {
    return Array.isArray(configs) && configs.some(shouldShowWidget);
  }

  function isCloseMessage(data) {
    return Boolean(data && typeof data === 'object' && data.type === CLOSE_TYPE);
  }

  function buildEmbedSrc() {
    return EMBED_SRC;
  }

  // Pure helpers for unit tests (same pattern as playground.js).
  if (typeof globalThis !== 'undefined') {
    globalThis.__legalWidgetHelpers = {
      shouldShowWidget: shouldShowWidget,
      shouldShowAnyWidget: shouldShowAnyWidget,
      isCloseMessage: isCloseMessage,
      buildEmbedSrc: buildEmbedSrc,
      CLOSE_TYPE: CLOSE_TYPE
    };
  }

  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (document.getElementById('legal-widget-host')) return; // load once

  function storedOpen() {
    try { return sessionStorage.getItem(STORAGE_KEY) === '1'; } catch (e) { return false; }
  }
  function storeOpen(open) {
    try { sessionStorage.setItem(STORAGE_KEY, open ? '1' : '0'); } catch (e) { /* ignore */ }
  }

  var CSS = [
    ':host{all:initial}',
    '.lw-btn{position:fixed;right:18px;bottom:18px;z-index:10000;width:56px;height:56px;border-radius:50%;border:0;background:#0a3d2c;color:#fff;cursor:pointer;box-shadow:0 6px 20px rgba(10,61,44,.35);display:flex;align-items:center;justify-content:center;font:600 13px system-ui,-apple-system,"Segoe UI",sans-serif}',
    '.lw-btn:hover{background:#0d4d37}',
    '.lw-btn:focus-visible{outline:3px solid #c75b2a;outline-offset:2px}',
    '.lw-panel{position:fixed;right:18px;bottom:86px;z-index:10000;width:min(380px,calc(100vw - 32px));height:min(600px,calc(100vh - 110px));border:1px solid #c9d5ce;border-radius:12px;overflow:hidden;background:#fff;box-shadow:0 12px 36px rgba(20,32,27,.28);display:none}',
    '.lw-panel.open{display:block}',
    '.lw-panel iframe{width:100%;height:100%;border:0;display:block}',
    '@media (max-width:600px){.lw-panel{right:0;bottom:0;width:100vw;height:100dvh;border:0;border-radius:0}}'
  ].join('');

  function init() {
    var host = document.createElement('div');
    host.id = 'legal-widget-host';
    var shadow = host.attachShadow({ mode: 'open' });

    var style = document.createElement('style');
    style.textContent = CSS;
    shadow.appendChild(style);

    var panel = document.createElement('div');
    panel.className = 'lw-panel';
    panel.id = 'legal-widget-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Trợ lý tra cứu pháp lý và tiêu chuẩn');

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lw-btn';
    btn.textContent = 'Tra cứu';
    btn.setAttribute('aria-label', 'Mở trợ lý tra cứu pháp lý và tiêu chuẩn');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', 'legal-widget-panel');

    shadow.appendChild(panel);
    shadow.appendChild(btn);
    document.body.appendChild(host);

    var iframe = null;
    var open = false;

    function ensureIframe() {
      if (iframe) return iframe;
      iframe = document.createElement('iframe');
      iframe.src = buildEmbedSrc();
      iframe.title = 'Trợ lý tra cứu pháp lý và tiêu chuẩn';
      iframe.setAttribute('loading', 'lazy');
      panel.appendChild(iframe);
      return iframe;
    }

    function setOpen(next, focus) {
      open = next;
      storeOpen(open);
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      btn.setAttribute('aria-label', open ? 'Đóng trợ lý tra cứu pháp lý và tiêu chuẩn' : 'Mở trợ lý tra cứu pháp lý và tiêu chuẩn');
      if (open) {
        ensureIframe();
        panel.classList.add('open');
        if (focus !== false && iframe) iframe.focus();
      } else {
        panel.classList.remove('open');
        if (focus !== false) btn.focus();
      }
    }

    btn.addEventListener('click', function () { setOpen(!open); });

    document.addEventListener('keydown', function (e) {
      if (open && e.key === 'Escape') setOpen(false);
    });

    window.addEventListener('message', function (e) {
      if (e.origin !== window.location.origin) return;
      if (!iframe || e.source !== iframe.contentWindow) return;
      if (isCloseMessage(e.data)) setOpen(false);
    });

    if (storedOpen()) setOpen(true, false);
  }

  Promise.all(CONFIG_URLS.map(function (url) {
    return fetch(url, { headers: { Accept: 'application/json' } })
      .then(function (res) { return res.ok ? res.json() : null; })
      .catch(function () { return null; });
  }))
    .then(function (configs) { if (shouldShowAnyWidget(configs)) init(); })
    .catch(function () { /* elib down / flags off: widget stays hidden */ });
})();
