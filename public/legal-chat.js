/* Legal + standards chat embed page logic (L3.4 Phase B + Stage D).
 * Talks only to same-origin /api/elib/legal/* and
 * /api/elib/standards/* (Reverse_proxy -> elib). One page, two modes
 * (tabs "Pháp lý | Tiêu chuẩn"); legal behavior is unchanged.
 * Every question is independent: history is kept for DISPLAY in
 * sessionStorage (max 20 turns per mode) and is never sent to the backend.
 * All server/user text is rendered via textContent or escapeHtml —
 * never raw innerHTML. */
(function () {
  'use strict';

  var STORAGE_KEYS = { legal: 'legal-chat-turns-v1', standards: 'standards-chat-turns-v1' };
  var MODE_STORAGE_KEY = 'legal-chat-mode-v1';
  var MAX_TURNS = 20;
  var SUGGESTED_QUESTIONS = [
    'Điều kiện cấp giấy phép xây dựng là gì?',
    'Thủ tục cấp giấy phép xây dựng gồm những bước nào?',
    'Thời hạn thẩm định thiết kế xây dựng được quy định thế nào?',
    'Trách nhiệm của chủ đầu tư trong quản lý dự án đầu tư xây dựng là gì?'
  ];
  var STANDARDS_SUGGESTED_QUESTIONS = [
    'Phạm vi áp dụng của TCVN 14575:2025 là gì?',
    'TCVN 14575:2025 gồm những nội dung chính nào?',
    'TCVN 14575:2025 áp dụng cho những đối tượng nào?'
  ];

  var ESCAPE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function escapeHtml(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, function (ch) { return ESCAPE_MAP[ch] || ch; });
  }
  function renderSafeAnswerHtml(answer) {
    return escapeHtml(answer).replace(/\r\n|\r|\n/g, '<br>');
  }

  function formatWarningMessage(code) {
    var trimmed = String(code == null ? '' : code).trim();
    if (!trimmed) return null;
    if (trimmed === 'do_khop_thap') {
      return 'Độ khớp với văn bản trong kho ở mức trung bình — nên đối chiếu kỹ điều khoản gốc.';
    }
    if (trimmed === 'llm_khong_du_thong_tin') {
      return 'Các văn bản hiện có trong kho chưa đủ căn cứ để trả lời trực tiếp câu hỏi này.';
    }
    if (trimmed === 'trich_dan_ban_goc_da_bi_sua_doi') {
      return 'Hệ thống đã bỏ qua trích dẫn tới quy định gốc đã bị sửa đổi vì văn bản sửa đổi mới hơn đã có trong ngữ cảnh.';
    }
    if (trimmed.indexOf('trich_dan_') === 0) {
      return 'Một số trích dẫn chưa khớp nguyên văn đã được tự động loại bỏ khi đối chiếu.';
    }
    if (trimmed.indexOf('quy_dinh_da_bi_sua_doi:') === 0) {
      var sh1 = trimmed.slice('quy_dinh_da_bi_sua_doi:'.length).trim();
      return sh1 ? 'Quy định được trích dẫn thuộc ' + sh1 + ' đã có nội dung được sửa đổi, bổ sung bởi văn bản sau.' : null;
    }
    if (trimmed.indexOf('quy_dinh_da_bi_bai_bo:') === 0) {
      var sh2 = trimmed.slice('quy_dinh_da_bi_bai_bo:'.length).trim();
      return sh2 ? 'Quy định được trích dẫn thuộc ' + sh2 + ' đã bị bãi bỏ một phần hoặc toàn bộ bởi văn bản sau.' : null;
    }
    if (trimmed.indexOf('phu_luc_chua_nap:') === 0) {
      var rest = trimmed.slice('phu_luc_chua_nap:'.length);
      var sep = rest.indexOf(':');
      if (sep <= 0) return null;
      var sh3 = rest.slice(0, sep).trim();
      var list = rest.slice(sep + 1).trim();
      return sh3 && list ? 'Một số phụ lục (' + list + ') của ' + sh3 + ' chưa được nạp vào kho tra cứu.' : null;
    }
    if (trimmed.indexOf('van_ban_goc_chua_nap:') === 0) {
      var sh4 = trimmed.slice('van_ban_goc_chua_nap:'.length).trim();
      return sh4 ? 'Văn bản gốc ' + sh4 + ' chưa được nạp vào kho tra cứu; câu trả lời có thể chưa đầy đủ.' : null;
    }
    return null;
  }

  function mapWarningsForDisplay(warnings) {
    var out = [];
    var seen = {};
    (Array.isArray(warnings) ? warnings : []).forEach(function (w) {
      var msg = formatWarningMessage(w);
      if (!msg || seen[msg]) return;
      seen[msg] = true;
      out.push(msg);
    });
    return out;
  }

  function formatCitationTitle(c) {
    var docPart = c.ten_van_ban ? c.ten_van_ban + ' (' + c.so_hieu + ')' : (c.so_hieu || '');
    var loc = [];
    if (c.dieu) loc.push('Điều ' + c.dieu);
    if (c.khoan) loc.push('Khoản ' + c.khoan);
    if (c.diem) loc.push('Điểm ' + c.diem);
    return loc.length > 0 ? docPart + ' – ' + loc.join(', ') : docPart;
  }

  function buildClarificationFollowUpQuestion(originalQuestion, doc) {
    var base = String(originalQuestion || '').trim();
    var soHieu = String(doc.so_hieu || '').trim();
    var nameHint = String(doc.ten_ngan || doc.ten_van_ban || '').trim();
    var prefix = '';
    if (/^Luật\b/i.test(nameHint)) prefix = nameHint;
    else if (/^Nghị\s+định\b/i.test(nameHint) || /NĐ-CP/i.test(soHieu)) prefix = 'Nghị định';
    else if (/^Thông\s+tư\b/i.test(nameHint) || /TT-/i.test(soHieu)) prefix = 'Thông tư';
    else if (/^Nghị\s+quyết\b/i.test(nameHint) || /NQ-/i.test(soHieu)) prefix = 'Nghị quyết';
    var docSuffix = prefix && prefix.indexOf(soHieu) < 0 ? prefix + ' ' + soHieu : soHieu;
    return base ? base + ' ' + docSuffix : docSuffix;
  }

  function isStandardsAllowed(config) {
    return Boolean(config && config.enabled === true && config.allowed === true);
  }

  function standardsGateMessage(config) {
    if (isStandardsAllowed(config)) return null;
    if (!config || config.enabled !== true) {
      return 'Chế độ tra cứu Tiêu chuẩn hiện chưa được bật. Bạn vẫn có thể dùng chế độ Pháp lý.';
    }
    return 'Tài khoản của bạn chưa được cấp quyền dùng chế độ tra cứu Tiêu chuẩn. Vui lòng đăng nhập lại trên Smart.Rail hoặc liên hệ quản trị viên.';
  }

  function formatStandardsCitationTitle(c) {
    c = c || {};
    var code = String(c.standard_code || '').trim();
    var year = c.year == null ? '' : String(c.year).trim();
    var head = code && year && code.slice(-(year.length + 1)) !== ':' + year ? code + ':' + year : code;
    var parts = [];
    if (head) parts.push(head);
    var clause = String(c.section_clause || '').trim();
    var heading = String(c.heading_path || '').trim();
    if (clause) parts.push(clause);
    if (heading && heading !== clause) parts.push(heading);
    var start = c.pdf_page_start == null ? '' : String(c.pdf_page_start).trim();
    var end = c.pdf_page_end == null ? '' : String(c.pdf_page_end).trim();
    if (start && end && end !== start) parts.push('trang PDF ' + start + '–' + end);
    else if (start) parts.push('trang PDF ' + start);
    else if (end) parts.push('trang PDF ' + end);
    return parts.join(' – ');
  }

  function lifecycleWarning(status) {
    var v = String(status == null ? '' : status).trim().toLowerCase();
    if (v === 'superseded') return 'Lưu ý: tiêu chuẩn được trích dẫn đã bị thay thế (Superseded) — cần đối chiếu bản hiện hành trước khi áp dụng.';
    if (v === 'withdrawn') return 'Lưu ý: tiêu chuẩn được trích dẫn đã bị thu hồi/hủy bỏ (Withdrawn) — không nên áp dụng.';
    return null;
  }

  function trimTurns(turns) {
    var arr = Array.isArray(turns) ? turns : [];
    return arr.length > MAX_TURNS ? arr.slice(arr.length - MAX_TURNS) : arr;
  }

  // Phase A returns { documents: [...] }; tolerate a bare array / {data} too.
  function extractDocuments(data) {
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.documents)) return data.documents;
    if (data && Array.isArray(data.data)) return data.data;
    return [];
  }

  function errorMessageFor(status, code) {
    if (status === 429 && (code === 'LEGAL_DAILY_LIMIT' || code === 'STANDARDS_DAILY_LIMIT')) {
      return 'Bạn đã dùng hết số lượt hỏi trong hôm nay. Vui lòng quay lại vào ngày mai hoặc liên hệ quản trị viên nếu cần thêm lượt.';
    }
    if (status === 429) {
      return 'Bạn đang hỏi quá nhanh. Vui lòng chờ một chút rồi thử lại.';
    }
    if (status === 401 || status === 403) {
      return 'Phiên đăng nhập đã hết hạn hoặc tài khoản chưa được cấp quyền dùng trợ lý. Vui lòng đăng nhập lại trên Smart.Rail.';
    }
    if (status === 503) {
      return 'Trợ lý tra cứu văn bản pháp luật hiện chưa sẵn sàng. Vui lòng thử lại sau.';
    }
    return 'Không thể xử lý câu hỏi lúc này. Vui lòng thử lại sau.';
  }

  // Pure helpers for unit tests (same pattern as playground.js).
  if (typeof globalThis !== 'undefined') {
    globalThis.__legalChatHelpers = {
      escapeHtml: escapeHtml,
      renderSafeAnswerHtml: renderSafeAnswerHtml,
      formatWarningMessage: formatWarningMessage,
      formatCitationTitle: formatCitationTitle,
      trimTurns: trimTurns,
      extractDocuments: extractDocuments,
      errorMessageFor: errorMessageFor,
      isStandardsAllowed: isStandardsAllowed,
      standardsGateMessage: standardsGateMessage,
      formatStandardsCitationTitle: formatStandardsCitationTitle,
      lifecycleWarning: lifecycleWarning,
      STANDARDS_SUGGESTED_QUESTIONS: STANDARDS_SUGGESTED_QUESTIONS,
      MAX_TURNS: MAX_TURNS
    };
  }

  // ---- DOM wiring (browser only) ----
  if (typeof document === 'undefined') return;

  var form = document.getElementById('chat-form');
  var textarea = document.getElementById('question');
  var sendBtn = document.getElementById('send-btn');
  var clearBtn = document.getElementById('clear-btn');
  var closeBtn = document.getElementById('close-btn');
  var turnsArea = document.getElementById('turns-area');
  var loadingBox = document.getElementById('loading-box');
  var loadingText = document.getElementById('loading-text');
  var scrollArea = document.getElementById('scroll-area');
  var docsListEl = document.getElementById('docs-list');
  var suggestBox = document.getElementById('suggest-box');
  var tabLegal = document.getElementById('tab-legal');
  var tabStandards = document.getElementById('tab-standards');
  var standardsNote = document.getElementById('standards-note');
  var headTitle = document.getElementById('head-title');
  var disclaimerEl = document.getElementById('disclaimer');
  var greetEl = document.getElementById('greet');
  var docsBox = document.getElementById('docs-box');
  var footNote = document.getElementById('foot-note');
  if (!form || !textarea || !turnsArea) return;

  var mode = 'legal';
  var standardsAllowed = false;
  var inFlight = false;
  var timerHandle = null;

  closeBtn.addEventListener('click', function () {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'legal-widget:close' }, window.location.origin);
    }
  });

  function loadTurns(forMode) {
    try {
      var raw = sessionStorage.getItem(STORAGE_KEYS[forMode || mode]);
      var parsed = raw ? JSON.parse(raw) : [];
      return trimTurns(Array.isArray(parsed) ? parsed : []);
    } catch (e) {
      return [];
    }
  }

  function saveTurns(turns, forMode) {
    try {
      sessionStorage.setItem(STORAGE_KEYS[forMode || mode], JSON.stringify(trimTurns(turns)));
    } catch (e) { /* storage full/unavailable: display still works */ }
  }

  function scrollToBottom() {
    if (scrollArea) scrollArea.scrollTop = scrollArea.scrollHeight;
  }

  function renderCitations(container, citations) {
    if (!Array.isArray(citations) || citations.length === 0) return;
    var section = document.createElement('div');
    section.className = 'citations-section';
    var h = document.createElement('h3');
    h.textContent = 'Trích dẫn đối chiếu';
    section.appendChild(h);
    citations.forEach(function (cit) {
      var card = document.createElement('div');
      card.className = 'citation-card';
      var title = document.createElement('div');
      title.className = 'citation-title';
      title.textContent = formatCitationTitle(cit || {});
      card.appendChild(title);
      if (cit && cit.quote) {
        var details = document.createElement('details');
        var summary = document.createElement('summary');
        summary.textContent = 'Xem nguyên văn';
        var bq = document.createElement('blockquote');
        bq.className = 'citation-quote';
        bq.textContent = cit.quote;
        details.appendChild(summary);
        details.appendChild(bq);
        card.appendChild(details);
      }
      section.appendChild(card);
    });
    container.appendChild(section);
  }

  function renderTurn(question, result, animate) {
    var card = document.createElement('section');
    card.className = 'turn';
    var status = result && result.status ? String(result.status) : 'ok';
    var isClarify = status === 'can_lam_ro';
    var isNotFound = status === 'reference_not_found';
    if (isClarify) card.className += ' info-card';
    else if (isNotFound) card.className += ' notice-card';

    var echo = document.createElement('p');
    echo.className = 'question-echo';
    echo.textContent = 'Câu hỏi: ' + question;
    card.appendChild(echo);

    var badge = document.createElement('span');
    if (isClarify) {
      badge.className = 'status-badge badge-info';
      badge.textContent = 'Cần làm rõ văn bản';
    } else if (isNotFound) {
      badge.className = 'status-badge badge-notice';
      badge.textContent = 'Chưa tìm thấy căn cứ';
    } else {
      badge.className = 'status-badge badge-answered';
      badge.textContent = 'Đã trả lời';
    }
    card.appendChild(badge);

    var body = document.createElement('div');
    body.className = 'answer-body';
    body.innerHTML = renderSafeAnswerHtml(result && result.answer ? result.answer : '');
    card.appendChild(body);

    var warnings = mapWarningsForDisplay(result && result.warnings);
    if (warnings.length > 0) {
      var wbox = document.createElement('div');
      wbox.className = 'warnings-box';
      var wtitle = document.createElement('div');
      wtitle.textContent = 'Lưu ý khi áp dụng:';
      wbox.appendChild(wtitle);
      var ul = document.createElement('ul');
      warnings.forEach(function (w) {
        var li = document.createElement('li');
        li.textContent = w;
        ul.appendChild(li);
      });
      wbox.appendChild(ul);
      card.appendChild(wbox);
    }

    if (isClarify && result && Array.isArray(result.clarificationDocs) && result.clarificationDocs.length > 0) {
      var list = document.createElement('div');
      list.className = 'clarify-list';
      result.clarificationDocs.forEach(function (doc) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'clarify-btn';
        btn.textContent = doc.ten_ngan || doc.ten_van_ban || doc.so_hieu || 'Văn bản';
        btn.addEventListener('click', function () {
          ask(buildClarificationFollowUpQuestion(question, doc), 'legal');
        });
        list.appendChild(btn);
      });
      card.appendChild(list);
    }

    renderCitations(card, result && result.citations);
    turnsArea.appendChild(card);
    if (animate !== false) scrollToBottom();
  }

  function renderStandardsCitations(container, citations) {
    if (!Array.isArray(citations) || citations.length === 0) return;
    var section = document.createElement('div');
    section.className = 'citations-section';
    var h = document.createElement('h3');
    h.textContent = 'Trích dẫn đối chiếu';
    section.appendChild(h);
    citations.forEach(function (cit) {
      cit = cit || {};
      var card = document.createElement('div');
      card.className = 'citation-card';
      var title = document.createElement('div');
      title.className = 'citation-title';
      title.textContent = formatStandardsCitationTitle(cit);
      card.appendChild(title);
      var warn = lifecycleWarning(cit.lifecycle_status);
      if (warn) {
        var w = document.createElement('div');
        w.className = 'citation-lifecycle';
        w.textContent = warn;
        card.appendChild(w);
      }
      if (cit.quote) {
        var details = document.createElement('details');
        var summary = document.createElement('summary');
        summary.textContent = 'Xem nguyên văn';
        var bq = document.createElement('blockquote');
        bq.className = 'citation-quote';
        bq.textContent = cit.quote;
        details.appendChild(summary);
        details.appendChild(bq);
        card.appendChild(details);
      }
      section.appendChild(card);
    });
    container.appendChild(section);
  }

  function renderStandardsTurn(question, result, animate) {
    var card = document.createElement('section');
    card.className = 'turn';
    var echo = document.createElement('p');
    echo.className = 'question-echo';
    echo.textContent = 'Câu hỏi: ' + question;
    card.appendChild(echo);
    var badge = document.createElement('span');
    badge.className = 'status-badge badge-answered';
    badge.textContent = 'Đã trả lời';
    card.appendChild(badge);
    var body = document.createElement('div');
    body.className = 'answer-body';
    body.innerHTML = renderSafeAnswerHtml(result && result.answer ? result.answer : '');
    card.appendChild(body);
    renderStandardsCitations(card, result && result.citations);
    turnsArea.appendChild(card);
    if (animate !== false) scrollToBottom();
  }

  function renderTurnForMode(forMode, question, result, animate) {
    if (forMode === 'standards') renderStandardsTurn(question, result, animate);
    else renderTurn(question, result, animate);
  }

  function renderErrorTurn(question, message) {
    var card = document.createElement('section');
    card.className = 'turn error-card';
    var echo = document.createElement('p');
    echo.className = 'question-echo';
    echo.textContent = 'Câu hỏi: ' + question;
    card.appendChild(echo);
    var badge = document.createElement('span');
    badge.className = 'status-badge badge-error';
    badge.textContent = 'Không thể xử lý yêu cầu';
    card.appendChild(badge);
    var body = document.createElement('div');
    body.className = 'answer-body';
    body.textContent = message;
    card.appendChild(body);
    turnsArea.appendChild(card);
    scrollToBottom();
  }

  function setBusy(busy) {
    inFlight = busy;
    sendBtn.disabled = busy;
    textarea.disabled = busy;
    if (busy) {
      var started = Date.now();
      loadingBox.classList.add('active');
      var loadingLabel = mode === 'standards' ? 'Đang tra cứu và đối chiếu tiêu chuẩn...' : 'Đang tra cứu và đối chiếu văn bản...';
      loadingText.textContent = loadingLabel + ' (có thể mất 3–20 giây)';
      timerHandle = setInterval(function () {
        var sec = Math.floor((Date.now() - started) / 1000);
        loadingText.textContent = loadingLabel + ' (' + sec + ' giây — có thể mất 3–20 giây)';
      }, 1000);
      scrollToBottom();
    } else {
      loadingBox.classList.remove('active');
      if (timerHandle) {
        clearInterval(timerHandle);
        timerHandle = null;
      }
    }
  }

  async function ask(question, forMode) {
    var askMode = forMode || mode;
    var q = String(question || '').trim();
    if (!q || inFlight) return;
    if (askMode === 'standards' && !standardsAllowed) return;
    setBusy(true);
    try {
      var res = await fetch(askMode === 'standards' ? '/api/elib/standards/chat' : '/api/elib/legal/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q })
      });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok) {
        var code = data && data.error && data.error.code ? String(data.error.code) : '';
        renderErrorTurn(q, errorMessageFor(res.status, code));
        return;
      }
      renderTurnForMode(askMode, q, data, true);
      var turns = loadTurns(askMode);
      turns.push({
        q: q,
        result: {
          answer: data.answer || '',
          citations: Array.isArray(data.citations) ? data.citations : [],
          warnings: Array.isArray(data.warnings) ? data.warnings : [],
          status: data.status || 'ok',
          clarificationDocs: Array.isArray(data.clarificationDocs) ? data.clarificationDocs : undefined
        }
      });
      saveTurns(turns, askMode);
    } catch (e) {
      renderErrorTurn(q, 'Không kết nối được tới máy chủ. Vui lòng thử lại sau.');
    } finally {
      setBusy(false);
    }
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var q = textarea.value;
    textarea.value = '';
    ask(q);
  });
  textarea.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit();
    }
  });

  clearBtn.addEventListener('click', function () {
    try { sessionStorage.removeItem(STORAGE_KEYS[mode]); } catch (e) { /* ignore */ }
    turnsArea.innerHTML = '';
  });

  function renderSuggest() {
    suggestBox.innerHTML = '';
    var questions = mode === 'standards' ? STANDARDS_SUGGESTED_QUESTIONS : SUGGESTED_QUESTIONS;
    questions.forEach(function (q) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = q;
      btn.addEventListener('click', function () { ask(q); });
      suggestBox.appendChild(btn);
    });
  }

  function renderHistory() {
    turnsArea.innerHTML = '';
    loadTurns(mode).forEach(function (t) {
      if (t && t.q && t.result) renderTurnForMode(mode, t.q, t.result, false);
    });
  }

  function setMode(next, persist) {
    if (next === 'standards' && !standardsAllowed) next = 'legal';
    mode = next === 'standards' ? 'standards' : 'legal';
    if (persist !== false) { try { sessionStorage.setItem(MODE_STORAGE_KEY, mode); } catch (e) { /* ignore */ } }
    if (tabLegal) tabLegal.setAttribute('aria-selected', mode === 'legal' ? 'true' : 'false');
    if (tabStandards) tabStandards.setAttribute('aria-selected', mode === 'standards' ? 'true' : 'false');
    var isStd = mode === 'standards';
    if (headTitle) headTitle.textContent = isStd ? 'Trợ lý tra cứu tiêu chuẩn' : 'Trợ lý tra cứu văn bản pháp luật';
    if (disclaimerEl) disclaimerEl.textContent = isStd
      ? 'Công cụ tra cứu, cần đối chiếu tiêu chuẩn gốc trước khi áp dụng.'
      : 'Công cụ tra cứu, cần đối chiếu văn bản gốc trước khi áp dụng.';
    if (greetEl) greetEl.textContent = isStd
      ? 'Xin chào! Bạn có thể hỏi về các tiêu chuẩn hiện có trong kho. Mỗi câu trả lời đều kèm trích dẫn nguyên văn để đối chiếu.'
      : 'Xin chào! Bạn có thể hỏi về các văn bản pháp luật hiện có trong kho. Mỗi câu trả lời đều kèm trích dẫn nguyên văn để đối chiếu.';
    if (docsBox) docsBox.style.display = isStd ? 'none' : '';
    if (footNote) footNote.textContent = isStd
      ? 'Mỗi câu hỏi được xử lý độc lập: hãy nêu rõ mã hiệu tiêu chuẩn'
      : 'Mỗi câu hỏi được xử lý độc lập: hãy nêu rõ tên văn bản hoặc Điều';
    textarea.placeholder = isStd
      ? 'Ví dụ: Phạm vi áp dụng của TCVN 14575:2025 là gì?'
      : 'Ví dụ: Điều 30 Nghị định 67/2026 quy định gì?';
    textarea.setAttribute('aria-label', isStd ? 'Câu hỏi tra cứu tiêu chuẩn' : 'Câu hỏi tra cứu pháp luật');
    renderSuggest();
    renderHistory();
    scrollToBottom();
  }

  if (tabLegal) tabLegal.addEventListener('click', function () { setMode('legal'); });
  if (tabStandards) tabStandards.addEventListener('click', function () { setMode('standards'); });

  async function loadStandardsConfig() {
    var config = null;
    try {
      var res = await fetch('/api/elib/standards/widget-config', { headers: { Accept: 'application/json' } });
      if (res.ok) config = await res.json().catch(function () { return null; });
    } catch (e) { config = null; }
    standardsAllowed = isStandardsAllowed(config);
    if (tabStandards) tabStandards.disabled = !standardsAllowed;
    var gateMsg = standardsGateMessage(config);
    if (standardsNote) {
      standardsNote.textContent = gateMsg || '';
      standardsNote.hidden = !gateMsg;
    }
    var stored = null;
    try { stored = sessionStorage.getItem(MODE_STORAGE_KEY); } catch (e) { stored = null; }
    if (standardsAllowed && stored === 'standards' && mode !== 'standards') setMode('standards');
    else if (!standardsAllowed && mode === 'standards') setMode('legal');
  }

  async function loadDocuments() {
    try {
      var res = await fetch('/api/elib/legal/documents');
      if (!res.ok) throw new Error('bad status');
      var data = await res.json();
      var docs = extractDocuments(data);
      docsListEl.innerHTML = '';
      if (docs.length === 0) {
        var p = document.createElement('p');
        p.className = 'docs-empty';
        p.textContent = 'Chưa có văn bản nào trong kho tra cứu.';
        docsListEl.appendChild(p);
        return;
      }
      var ul = document.createElement('ul');
      docs.forEach(function (d) {
        var li = document.createElement('li');
        var name = d.ten_ngan || '';
        li.textContent = name ? d.so_hieu + ' — ' + name : String(d.so_hieu || '');
        ul.appendChild(li);
      });
      docsListEl.appendChild(ul);
    } catch (e) {
      docsListEl.innerHTML = '';
      var p2 = document.createElement('p');
      p2.className = 'docs-empty';
      p2.textContent = 'Không tải được danh sách văn bản lúc này.';
      docsListEl.appendChild(p2);
    }
  }

  if (tabStandards) tabStandards.disabled = true; // until widget-config confirms
  loadDocuments();
  setMode('legal', false); // keep stored mode until standards gate resolves
  loadStandardsConfig();
  scrollToBottom();
})();
