/* 코어: 공통 도구, 상태, 라우터, 이벤트.
   모듈(import) 대신 window.AX 하나에 모아서, index.html을 더블클릭해도 열리게 한다. */
window.AX = window.AX || {};

(function (AX) {
  'use strict';

  /* ---------- HTML 이스케이프 ---------- */
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  AX.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]);

  /* ---------- 아이콘 (선 아이콘 한 벌) ---------- */
  const P = {
    dashboard: '<rect x="3" y="3" width="7.5" height="9" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="5" rx="1.5"/><rect x="13.5" y="11" width="7.5" height="10" rx="1.5"/><rect x="3" y="15" width="7.5" height="6" rx="1.5"/>',
    queue: '<path d="M3 13h5l1.5 3h5l1.5-3h5"/><path d="M5.5 5h13L21 13v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z"/>',
    logs: '<path d="M9 6h12M9 12h12M9 18h12M4 6h.5M4 12h.5M4 18h.5"/>',
    compare: '<rect x="3" y="4" width="7.5" height="16" rx="1.5"/><rect x="13.5" y="4" width="7.5" height="16" rx="1.5"/>',
    analytics: '<path d="M5 20v-8M11 20V5M17 20v-5M3 20h18"/>',
    connectors: '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0z"/><path d="M12 17v4"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M2.5 12h3M18.5 12h3M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 7 8.5 6 8.5-6"/>',
    doc: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
    term: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/>',
    hash: '<path d="M9.5 3 7.5 21M16.5 3l-2 18M4 8.5h17M3 15.5h17"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 21h4"/>',
    user: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c1.3-3.5 4-5 7-5s5.7 1.5 7 5"/>',
    panel: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16"/>',
    chev: '<path d="m9 6 6 6-6 6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    pin: '<path d="M9 3h6l-1 6 4 3v2H6v-2l4-3z"/><path d="M12 14v7"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4-4"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5h.01"/>',
    alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    bolt: '<path d="M13 3 5 14h6l-1 7 8-11h-6z"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/>',
    rule: '<path d="M4 6h16M4 12h10M4 18h6"/>',
    hub: '<path d="M12 12 6 6M12 12l6-6M12 12v7"/><circle cx="12" cy="12" r="2.4" fill="currentColor"/><circle cx="5.5" cy="5.5" r="1.6"/><circle cx="18.5" cy="5.5" r="1.6"/><circle cx="12" cy="20" r="1.6"/>',
    claude: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.8" fill="currentColor" stroke="none"/>',
    gpt: '<path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/>',
    gemini: '<path d="M12 3l8 9-8 9-8-9z"/>',
  };
  AX.icon = (name, size = 16, sw = 1.8) => {
    const body = P[name];
    if (!body) return '';
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  };
  AX.hasIcon = (name) => !!P[name];

  /* ---------- 상태 ---------- */
  const PREF_KEY = 'ax-hub-ui-v1';
  const PREF_FIELDS = ['collapsed', 'groups', 'pins'];
  AX.state = {};
  AX.loadPrefs = () => {
    try { return JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch (e) { return {}; }
  };
  const savePrefs = () => {
    const out = {};
    PREF_FIELDS.forEach((k) => { out[k] = AX.state[k]; });
    try { localStorage.setItem(PREF_KEY, JSON.stringify(out)); } catch (e) { /* 저장 못 해도 화면은 동작 */ }
  };
  AX.set = (patch) => {
    Object.assign(AX.state, patch);
    savePrefs();
    AX.render();
  };

  /* ---------- 화면 등록 ---------- */
  AX.pages = {};
  AX.page = (id, def) => { AX.pages[id] = def; };

  /* ---------- 라우터: #/페이지/옵션 ---------- */
  AX.route = () => {
    const parts = (location.hash || '#/dashboard').replace(/^#\/?/, '').split('/');
    const id = AX.pages[parts[0]] ? parts[0] : 'dashboard';
    return { id, arg: parts[1] || '' };
  };
  AX.go = (path) => { location.hash = '#/' + path; };

  /* ---------- 이벤트: data-act / data-change / data-input ---------- */
  AX.actions = {};
  AX.act = (name, fn) => { AX.actions[name] = fn; };
  const run = (attr, e) => {
    const el = e.target.closest('[' + attr + ']');
    if (!el || el.disabled) return;
    const fn = AX.actions[el.getAttribute(attr)];
    if (fn) fn(el.dataset, el, e);
  };
  document.addEventListener('click', (e) => run('data-act', e));
  document.addEventListener('change', (e) => run('data-change', e));
  document.addEventListener('input', (e) => run('data-input', e));

  /* ---------- 토스트 ---------- */
  AX.toast = (msg) => {
    let box = document.querySelector('.toast-box');
    if (!box) {
      box = document.createElement('div');
      box.className = 'toast-box';
      box.setAttribute('role', 'status');
      box.setAttribute('aria-live', 'polite');
      document.body.appendChild(box);
    }
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    box.appendChild(t);
    setTimeout(() => t.remove(), 2800);
  };

  /* ---------- 그리기 ---------- */
  let lastRoute = '';
  AX.render = () => {
    const root = document.getElementById('app');
    if (!root) return;
    const r = AX.route();
    const page = AX.pages[r.id];
    // 다시 그려도 입력 중인 칸의 커서를 지킨다
    const act = document.activeElement;
    const keep = act && act.id ? { id: act.id, s: act.selectionStart, e: act.selectionEnd } : null;
    const routeKey = r.id + '/' + r.arg;
    const changed = routeKey !== lastRoute;
    lastRoute = routeKey;

    root.className = 'app' + (AX.state.collapsed ? ' collapsed' : '');
    root.innerHTML =
      AX.ui.sidebar(r) +
      '<div class="main">' +
        AX.ui.topbar(page, r) +
        `<div class="page${changed ? ' enter' : ''}" id="page">${page.render(AX.state, r)}</div>` +
      '</div>';
    document.title = page.title + ' · Local AX Hub';

    if (keep) {
      const el = document.getElementById(keep.id);
      if (el) {
        el.focus();
        try { el.setSelectionRange(keep.s, keep.e); } catch (e) { /* select 등은 범위가 없음 */ }
      }
    }
    if (changed) window.scrollTo(0, 0);
  };
})(window.AX);
