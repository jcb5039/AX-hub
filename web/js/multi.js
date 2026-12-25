/* 멀티에이전트 화면: Claude·GPT·Gemini 터미널을 최대 8개까지 바둑판으로 보여 준다.
 * 에이전트를 돌리고 서로 연결하는 일은 Python(desktop/multi.py)이 하고, 여기서는 api.multi(할 일, 값)으로 부르고 그린다.
 * 카드의 터미널은 다시 만들면 화면이 끊기므로, 카드는 한 번만 만들고 바뀐 글자만 고친다. */
(function () {
  'use strict';
  const root = document.getElementById('multi-view'), badge = document.getElementById('ag-multi-st');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MAX = 8, NAME = { claude: 'Claude', codex: 'GPT', gemini: 'Gemini' }, IMG = { claude: 'claude.png', codex: 'gpt.png', gemini: 'gemini.svg' };
  const TAB = { claude: 'Claude 탭', codex: 'GPT 탭', gemini: 'Antigravity 탭' };
  const logo = (ai) => `<span class="mt-lg" aria-hidden="true"><img src="img/${IMG[ai]}" alt=""></span>`;
  const svg = (d, n = 14, w = 2.4) => `<svg aria-hidden="true" width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
  const X = 'M6 6l12 12M18 6 6 18', PLUS = 'M12 5v14M5 12h14', DOWN = 'm5 9 7 7 7-7', DIR = 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', FIND = 'M4 11a7 7 0 1 0 14 0a7 7 0 1 0-14 0M20 20l-4-4';
  const clock = (t) => (t >= 3600 ? Math.floor(t / 3600) + ':' + String(Math.floor(t / 60) % 60).padStart(2, '0') : Math.floor(t / 60)) + ':' + String(t % 60).padStart(2, '0');

  async function call(op, a) {
    const api = window.pywebview && window.pywebview.api;
    if (!api) return { ok: false, error: '앱에서만 쓸 수 있습니다' };
    try { return await api.multi(op, a || {}); } catch (e) { return { ok: false, error: '요청을 처리하지 못했습니다' }; }
  }

  let cards = [], restored = false, folders = [], setups = [], shown = false, booted = false, tabs = {}, polling = false, msgT = 0;
  const C = new Map();   // 번호 → 화면 조각 { el, term, fit, ... }

  root.innerHTML = `<header class="mt-top"><h2>멀티에이전트</h2><span class="mt-count"></span><span class="mt-msg" role="status"></span>
    <button type="button" data-a="readall" aria-pressed="false">전체 읽기 모드</button><span class="mt-bar" aria-hidden="true"></span>
    ${Object.keys(NAME).map((k) => `<button type="button" class="mt-add mt-${k}" data-a="add" data-ai="${k}" aria-label="${NAME[k]} 추가">${logo(k)}${NAME[k]}${svg(PLUS, 11, 3)}</button>`).join('')}</header>
    <div class="mt-back" hidden><span><b>컴퓨터를 다시 켜서 화면 배치와 이전 대화를 되살렸습니다.</b> 하던 작업은 멈춰 있습니다.</span><button type="button" class="mt-ghost" data-a="leave">그대로 두기</button><button type="button" class="mt-solid" data-a="resumeall">모두 이어서 하기</button></div>
    <section class="mt-empty"><div><h3>어떤 AI부터 부를까요?</h3><p>누를 때마다 터미널이 하나씩 생깁니다. 같은 AI를 여러 번 불러도 됩니다.</p></div>
      <div class="mt-big">${Object.keys(NAME).map((k) => `<button type="button" class="mt-${k}" data-a="add" data-ai="${k}">${logo(k)}${NAME[k]}</button>`).join('')}</div>
      <div><div class="mt-shapes">${Array.from({ length: MAX }, (_, i) => { const s = shape(i + 1, 4); return `<div><div aria-hidden="true" style="grid-template-columns:repeat(${s.cols},minmax(0,1fr))">${Array.from({ length: i + 1 }, (_, k) => `<i${s.tall && !k ? ' style="grid-row:span 2"' : ''}></i>`).join('')}</div>${i + 1}개</div>`; }).join('')}</div><p>개수에 맞춰 화면이 저절로 나뉩니다. 최대 8개입니다.</p></div></section>
    <section class="mt-grid" aria-label="터미널" hidden></section>
    <footer class="mt-scope" hidden><span><b>‘나머지’, ‘저 터미널’은 이 앱 안에서 찾습니다:</b> <span class="mt-who"></span></span><span>앱 밖의 맥 터미널은 ‘맥 터미널’이라고 말할 때만</span></footer>`;
  const $ = (s, r = root) => r.querySelector(s);
  const grid = $('.mt-grid');

  // 왼쪽 메뉴 접기·펼치기: 메뉴와 터미널 사이 가운데 화살표. 멀티에이전트 화면에서만 적용한다 (모양은 multi.css)
  const navBtn = document.createElement('button');
  navBtn.type = 'button';
  navBtn.className = 'mt-nav';
  navBtn.innerHTML = svg('m15 6-6 6 6 6', 12, 3);
  root.append(navBtn);
  function navOff(off) {
    document.body.classList.toggle('mt-nav-off', off);
    navBtn.title = off ? '왼쪽 메뉴 펼치기' : '왼쪽 메뉴 접기';
    navBtn.setAttribute('aria-label', navBtn.title);
    try { localStorage.setItem('ax-mt-nav-off', off ? '1' : ''); } catch (e) { /* 저장 못 해도 동작 */ }
  }
  navBtn.addEventListener('click', () => navOff(!document.body.classList.contains('mt-nav-off')));
  let saved = false;
  try { saved = !!localStorage.getItem('ax-mt-nav-off'); } catch (e) { /* 무시 */ }
  navOff(saved);

  function shape(n, cap) {
    const cols = Math.min(cap, n < 2 ? 1 : n < 5 ? 2 : n < 7 ? 3 : 4);
    return { cols, tall: cols > 1 && n % 2 === 1 && (n + 1) % cols === 0 };
  }
  function say(t) { $('.mt-msg').textContent = t || ''; clearTimeout(msgT); if (t) msgT = setTimeout(() => { $('.mt-msg').textContent = ''; full(); }, 7000); }
  const total = () => cards.length + setups.length;
  function full() { if (total() >= MAX && !$('.mt-msg').textContent) $('.mt-msg').textContent = '8개가 모두 찼습니다. 하나를 닫으면 추가할 수 있습니다.'; }

  /* ---- 카드 ---- */
  function make(n, ai) {
    const el = document.createElement('article');
    el.className = `mt-card mt-${ai}`;
    el.dataset.n = n;
    el.setAttribute('aria-label', `${n}번 ${NAME[ai]}`);
    el.innerHTML = `<div class="mt-h"><div class="mt-r">${logo(ai)}<b class="mt-name">${n} ${NAME[ai]}</b>
        <button type="button" class="mt-t mt-orch" data-a="orch" aria-pressed="false">지휘</button><button type="button" class="mt-t mt-read" data-a="read" aria-pressed="false" title="대화를 글처럼 읽습니다">읽기</button>
        <button type="button" class="mt-x" data-a="close" aria-label="${n}번 ${NAME[ai]} 닫기" title="터미널 닫기">${svg(X)}</button></div>
      <div class="mt-r mt-live"><i class="mt-dot" aria-hidden="true"></i><span class="mt-now" aria-live="polite"></span><span class="mt-side"></span></div>
      <div class="mt-r mt-live"><button type="button" class="mt-pick model" data-a="menu" data-k="model" aria-expanded="false" title="모델 고르기"><span></span>${svg(DOWN, 9, 3.4)}</button><button type="button" class="mt-pick mode" data-a="menu" data-k="mode" aria-expanded="false" title="모드 고르기"><span></span>${svg(DOWN, 9, 3.4)}</button><span class="mt-dir"></span></div></div>
      <div class="mt-flow" aria-hidden="true"></div><div class="mt-lead" hidden></div>`;
    return { el, n, ai, read: false };
  }
  function setupBody(o) {
    const b = document.createElement('div');
    b.className = 'mt-set';
    const btn = (a, d, name, note, first, path) => `<button type="button" class="f${first ? ' first' : ''}" data-a="${a}"${path ? ` data-path="${esc(path)}" title="${esc(path)}"` : ''}>${svg(d, 16, 2)}<span>${esc(name)}</span><small>${note}</small></button>`;
    b.innerHTML = `<div><h3>어느 폴더에서 일할까요?</h3>${folders.map((f, i) => btn('folder', DIR, f.name, '최근', !i, f.path)).join('')}${btn('pick', FIND, '다른 폴더 고르기', 'Finder 열기')}${btn('newdir', PLUS, '새 폴더 만들기', '')}
      <form hidden><input name="q" aria-label="새 폴더 이름" placeholder="새 폴더 이름" autocomplete="off"><button class="mt-solid">만들고 시작</button></form><p class="mt-hint" hidden>홈 폴더 안에 만듭니다.</p><p class="err" role="alert" hidden></p></div>`;
    o.el.append(b);
    o.el.querySelectorAll('.mt-live, .mt-orch, .mt-read').forEach((x) => { x.hidden = true; });
  }
  function setupError(o, t) { const p = $('.err', o.el); if (p) { p.textContent = t; p.hidden = !t; } }

  function termBody(o) {
    const b = document.createElement('div');
    b.className = 'mt-body';
    b.innerHTML = '<div class="mt-term"></div><div class="mt-tx" tabindex="0" aria-label="대화 읽기" hidden></div>';
    o.el.append(b);
    o.pane = $('.mt-term', b); o.tx = $('.mt-tx', b);
    const t = window.AXShared.buildTerm(o.ai, o.pane, (data) => call('key', { n: o.n, data }));
    o.term = t.term; o.fit = t.fit;
    o.term.options.theme = { ...o.term.options.theme, background: '#0D121B', cursorAccent: '#0D121B' };
    o.term.options.fontSize = 12;
    o.ro = new ResizeObserver(() => { clearTimeout(o.rt); o.rt = setTimeout(() => refit(o), 80); });
    o.ro.observe(o.pane);
  }
  function refit(o) {
    if (!shown || !o.term || !o.pane.clientWidth) return;
    try { o.fit.fit(); } catch (e) { return; }
    const { cols, rows } = o.term;
    if (o.on === 'attached') { if (o.cols !== cols || o.rows !== rows) call('size', { n: o.n, cols, rows }); } else if (o.on === 'ready') attach(o);
    o.cols = cols; o.rows = rows;
  }
  async function attach(o) {
    o.on = 'attached';
    const r = await call('attach', { n: o.n, cols: o.term.cols, rows: o.term.rows });
    if (!r.ok) { o.on = 'ready'; say(r.error); }
  }
  function drop(o) {
    if (o.ro) o.ro.disconnect();
    clearTimeout(o.rt);
    if (o.term) o.term.dispose();
    o.el.remove();
  }

  /* ---- 그리기 ---- */
  const modelName = (c) => { const m = window.AXShared.agents[c.ai].models.find((x) => x.id === c.model); return m ? m.name.replace(' (기본)', '') : c.modelName || c.model || '기본 모델'; };
  const modeName = (c) => { const m = window.AXShared.agents[c.ai].modes.find((x) => x.id === c.mode); return m ? m.name : c.mode; };
  const text = (el, t) => { if (el.textContent !== t) el.textContent = t; };

  function render() {
    const want = [...cards.map((c) => ({ n: c.n, ai: c.ai, c })), ...setups].sort((a, b) => a.n - b.n);
    for (const [n, o] of C) { const w = want.find((x) => x.n === n); if (!w || w.ai !== o.ai || !w.c !== !!o.setup) { drop(o); C.delete(n); } }
    want.forEach((w, i) => {
      let o = C.get(w.n);
      if (!o) {
        o = make(w.n, w.ai);
        o.setup = !w.c;
        C.set(w.n, o);
        if (o.setup) setupBody(o);
      }
      if (grid.children[i] !== o.el) grid.insertBefore(o.el, grid.children[i] || null);
      if (w.c) paint(o, w.c);
    });
    layout();
    const n = total(), wait = cards.filter((c) => c.st === 'ask').length;
    text($('.mt-count'), `${n} / ${MAX}`);
    $('.mt-empty').hidden = n > 0; grid.hidden = !n; $('.mt-scope').hidden = !cards.length; $('.mt-back').hidden = !restored;
    root.querySelectorAll('.mt-add').forEach((b) => { b.disabled = n >= MAX; });
    const ra = $('[data-a="readall"]'), live = [...C.values()].filter((o) => !o.setup);
    ra.disabled = !live.length;
    ra.setAttribute('aria-pressed', String(live.length > 0 && live.every((o) => o.read)));
    text($('.mt-who'), [...cards.filter((c) => c.st !== 'stop' && c.st !== 'ended').map((c) => `${c.n}번 ${NAME[c.ai]}`), ...Object.keys(tabs).map((k) => TAB[k])].join(' · ') || '아직 없음');
    if (n < MAX && $('.mt-msg').textContent.startsWith('8개가')) say(''); else full();
    badge.className = 'ag-st' + (wait ? ' wait' : '');
    text(badge, wait ? `허락 ${wait}` : cards.length ? `${cards.length}개` : '');
  }
  function layout() {
    const n = total(); if (!n) return;
    const s = shape(n, Math.max(1, Math.floor(((grid.clientWidth || root.clientWidth) + 10) / 280)));
    const v = `repeat(${s.cols}, minmax(0, 1fr))`;
    if (grid.style.gridTemplateColumns !== v) grid.style.gridTemplateColumns = v;
    [...grid.children].forEach((el, i) => el.classList.toggle('tall', s.tall && !i));
  }
  /* 카드 오른쪽: 누가 시켰는지 · 걸린 시간 · 토큰 · (끝나면) API 환산 금액. 좁으면 CSS가 덜 급한 것부터 숨긴다 */
  function side(el, c) {
    const u = c.use, num = (v) => Math.round(v).toLocaleString('ko-KR');
    const won = !u ? '' : u.krw == null ? '금액 모름' : u.krw < 1 ? '1원 미만' : `약 ${num(u.krw)}원`;
    const parts = [['boss', c.boss ? `${c.boss}번이 시킴` : ''], ['time', c.sec ? clock(c.sec) : ''], ['tok', u ? `토큰 ${num(u.tokens)}` : ''], ['won', c.st === 'done' ? won : '']].filter((p) => p[1]);
    const html = parts.map(([k, v]) => `<span class="${k}">${v}</span>`).join('');
    if (el._html !== html) { el._html = html; el.innerHTML = html; }
    const tip = [c.boss ? `${c.boss}번이 시킴` : '', ...(u ? [`입력 ${num(u.input)} · 캐시 쓰기 ${num(u.cache_write)} · 캐시 읽기 ${num(u.cache_read)} · 출력 ${num(u.output)}`, `API로 환산하면 ${won} (추정치, 실제 청구액 아님)`] : [])].filter(Boolean).join('\n');
    if (el.title !== tip) el.title = tip;
  }
  function paint(o, c) {
    const el = o.el, old = o.c;
    o.c = c;
    ['run', 'ask', 'done'].forEach((k) => el.classList.toggle(k, c.st === k));
    el.classList.toggle('orch', c.orch);
    text($('.mt-now', el), c.now); $('.mt-now', el).title = c.now;
    side($('.mt-side', el), c);
    text($('.model span', el), modelName(c)); text($('.mode span', el), modeName(c));
    text($('.mt-dir', el), c.dir); $('.mt-dir', el).title = '작업 폴더 ' + c.folder;
    const ob = $('.mt-orch', el);
    text(ob, c.orch ? '지휘 그만' : '지휘'); ob.setAttribute('aria-pressed', String(c.orch));
    ob.title = c.orch ? '다른 터미널에 일을 시키는 권한을 거둡니다' : '다른 터미널에 일을 시킬 수 있게 합니다';
    const team = cards.filter((x) => x.boss === c.n).map((x) => `${x.n}번 ${NAME[x.ai]}`), lead = $('.mt-lead', el);
    const html = c.orch ? `<b>${team.length ? esc(team.join(', ')) + ' 지휘 중' : '앱 안의 다른 터미널에 일을 시킬 수 있습니다.'}</b>${total() < 7 ? ' 그만하라고 할 때까지 유지됩니다.' : ''}` : '';
    if (o.lead !== html) { o.lead = html; lead.innerHTML = html; lead.hidden = !html; }
    foot(o, c.need && !c.orch ? 'need' : c.yes ? 'yes' : '');
    const off = c.st === 'stop' ? '멈춰 있습니다' : c.st === 'ended' ? '세션이 끝났습니다' : '';
    if (off) cover(o, 'off', `<b>${c.n}번 ${NAME[c.ai]}</b><span>${off}. 이전 대화를 다시 열 수 있습니다.</span><div><button type="button" class="mt-solid" data-a="resume">이어서 하기</button></div>`);
    else {
      if (o.cover === 'off') cover(o, '');
      if (!o.term) { termBody(o); o.on = 'ready'; } else if (old && (old.st === 'stop' || old.st === 'ended')) { o.term.reset(); o.on = 'ready'; }
      if (o.on === 'ready') requestAnimationFrame(() => refit(o));
    }
  }
  function cover(o, kind, html) {
    if (o.cover === kind) return;
    const was = $('.mt-cover', o.el); if (was) was.remove();
    o.cover = kind;
    if (!kind) return;
    const d = document.createElement('div');
    d.className = 'mt-cover'; d.innerHTML = html;
    if (kind === 'close') d.setAttribute('role', 'alertdialog');
    o.el.append(d);
    const x = $('.mt-x', o.el); if (kind === 'off') { d.style.top = $('.mt-h', o.el).offsetHeight + 'px'; x.hidden = false; }
    const b = $('button', d); if (b && kind === 'close') b.focus();
  }
  function foot(o, kind) {
    if ((o.foot || '') === kind) return;
    const was = $('.mt-foot', o.el); if (was) was.remove();
    o.foot = kind;
    if (!kind) return;
    const [t, a, b] = kind === 'need' ? ['다른 터미널에 일을 시키려면 지휘를 맡겨야 합니다.', ['go', '지휘 맡기고 보내기'], ['noneed', '취소']] : ['위 작업을 해도 되는지 묻고 있습니다.', ['yes', '허락'], ['no', '거절']];
    o.el.insertAdjacentHTML('beforeend', `<div class="mt-foot" role="alert"><b>${t}</b><div><button type="button" class="mt-solid" data-a="${a[0]}">${a[1]}</button><button type="button" class="mt-ghost" data-a="${b[0]}">${b[1]}</button></div></div>`);
  }
  function closeMenu() {
    root.querySelectorAll('.mt-menu').forEach((m) => m.remove());
    root.querySelectorAll('.mt-pick').forEach((b) => b.setAttribute('aria-expanded', 'false'));
  }
  function openMenu(o, key, btn) {
    const was = btn.getAttribute('aria-expanded') === 'true';
    closeMenu();
    if (was) return;
    btn.setAttribute('aria-expanded', 'true');
    const cfg = window.AXShared.agents[o.ai], now = o.c[key];
    let list = key === 'model' ? cfg.models : cfg.modes;
    if (key === 'model' && now && list.length && !list.some((x) => x.id === now)) list = [{ id: now, name: o.c.modelName || now }, ...list];   // 목록에 없는 새 모델을 쓰고 있을 때
    const m = document.createElement('div');
    m.className = 'mt-menu';
    m.innerHTML = list.map((x) => `<button type="button" data-a="set" data-k="${key}" data-v="${esc(x.id)}" aria-pressed="${x.id === now}">${esc(x.name)}${x.desc ? `<small>${esc(x.desc)}</small>` : ''}</button>`).join('') || '<button type="button" disabled>목록을 받는 중입니다</button>';
    o.el.append(m);
    (m.querySelector('[aria-pressed="true"]') || m.firstChild).focus();
  }

  /* ---- 읽기 모드 ---- */
  function setRead(o, on) {
    if (o.setup || o.read === on || !o.tx) return;
    o.read = on;
    o.el.classList.toggle('reading', on);
    o.tx.hidden = !on;
    $('.mt-read', o.el).setAttribute('aria-pressed', String(on));
    if (on) { o.rd = { offset: 0, sid: null, count: 0 }; o.tx.innerHTML = '<p class="news-msg">불러오는 중…</p>'; readMore(o); } else { o.rd = null; o.tx.innerHTML = ''; }
  }
  async function readMore(o) {
    const rd = o.rd;
    if (!rd || rd.busy) return;
    rd.busy = true;
    const r = await call('read', { n: o.n, offset: rd.offset });
    rd.busy = false;
    if (o.rd !== rd) return;
    if (!r.ok) { if (!rd.count) o.tx.innerHTML = `<p class="news-msg">${esc(r.error)}</p>`; return; }
    if (rd.sid && r.sid !== rd.sid) { Object.assign(rd, { offset: 0, sid: r.sid, count: 0 }); o.tx.innerHTML = ''; return readMore(o); }   // 새 대화로 바뀜
    rd.sid = r.sid; rd.offset = r.offset;
    if (!r.items.length) { if (!rd.count) o.tx.innerHTML = `<p class="news-msg">${esc(r.empty || '아직 보여 줄 대화가 없습니다.')}</p>`; return; }
    const near = o.tx.scrollHeight - o.tx.scrollTop - o.tx.clientHeight < 80;
    const html = r.items.map((i) => (i.role === 'user' ? `<div class="tx-u">${esc(i.text)}</div>` : i.kind === 'tool' ? `<div class="tx-tool">${esc(i.text)}</div>` : `<div class="tx-a">${window.AXShared.markdown(i.text)}</div>`)).join('');
    const first = !rd.count || r.reset;
    if (first) o.tx.innerHTML = html; else o.tx.insertAdjacentHTML('beforeend', html);
    rd.count += r.items.length;
    if (first || near) o.tx.scrollTop = o.tx.scrollHeight;
  }

  /* ---- 누르기 ---- */
  function take(r) { if (r.cards) { cards = r.cards; restored = !!r.restored; render(); } if (!r.ok && r.error) say(r.error); return r.ok; }
  const size = (o) => (o && o.term ? { cols: o.term.cols, rows: o.term.rows } : { cols: 80, rows: 24 });
  async function startAt(o, folder) {
    if (o.busy) return;
    o.busy = true;
    setupError(o, '');
    const r = await call('start', { n: o.n, ai: o.ai, folder, ...size([...C.values()].find((x) => x.term)) });
    o.busy = false;
    if (!r.ok) { setupError(o, r.error); return; }
    setups = setups.filter((s) => s.n !== o.n);
    folders = [{ path: folder, name: folder.split('/').pop() }, ...folders.filter((f) => f.path !== folder)].slice(0, 4);
    take(r);
    setTimeout(() => { const x = C.get(o.n); if (x && x.term) x.term.focus(); }, 200);
  }
  async function close(o) {
    if (o.setup) { setups = setups.filter((s) => s.n !== o.n); render(); return; }
    if (o.cover === 'close') cover(o, '');
    take(await call('close', { n: o.n }));
  }
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) { if (!e.target.closest('.mt-menu')) closeMenu(); return; }
    const art = b.closest('.mt-card'), o = art && C.get(+art.dataset.n), a = b.dataset.a;
    if (a !== 'menu') closeMenu();
    if (a === 'add') {
      if (total() >= MAX) return;
      let n = 1; while (cards.some((c) => c.n === n) || setups.some((s) => s.n === n)) n++;
      setups.push({ n, ai: b.dataset.ai }); render();
      const f = $('.f', C.get(n).el); if (f) f.focus();
    } else if (a === 'readall') { const live = [...C.values()].filter((x) => !x.setup && x.tx), on = !live.every((x) => x.read); live.forEach((x) => setRead(x, on)); render(); }
    else if (a === 'leave') take(await call('leave'));
    else if (a === 'resumeall') { b.disabled = true; take(await call('resume', size([...C.values()].find((x) => x.term)))); b.disabled = false; }
    else if (!o) return;
    else if (a === 'folder') startAt(o, b.dataset.path);
    else if (a === 'pick') { const r = await call('pick'); if (r.path) startAt(o, r.path); else if (!r.ok) setupError(o, r.error); }
    else if (a === 'newdir') { $('form', o.el).hidden = false; $('.mt-hint', o.el).hidden = false; $('input', o.el).focus(); }
    else if (a === 'read') { setRead(o, !o.read); render(); if (!o.read) o.term.focus(); }
    else if (a === 'orch') take(await call('orch', { n: o.n, on: !o.c.orch }));
    else if (a === 'go') take(await call('go', { n: o.n }));
    else if (a === 'noneed') take(await call('need', { n: o.n }));
    else if (a === 'yes' || a === 'no') { take(await call('answer', { n: o.n, yes: a === 'yes' })); o.term.focus(); }
    else if (a === 'menu') openMenu(o, b.dataset.k, b);
    else if (a === 'set') { if (o.c[b.dataset.k] !== b.dataset.v) { say(''); take(await call('set', { n: o.n, key: b.dataset.k, val: b.dataset.v, ...size(o) })); } if (o.term) o.term.focus(); }
    else if (a === 'resume') take(await call('resume', { n: o.n, ...size(o) }));
    else if (a === 'close') {
      if (o.c && (o.c.st === 'run' || o.c.st === 'ask')) cover(o, 'close', `<b>${o.n}번 ${NAME[o.ai]}를 닫을까요?</b><span>지금 일하고 있습니다. 닫으면 하던 일이 멈춥니다.</span><div><button type="button" class="mt-ghost" data-a="keep">계속 작업</button><button type="button" class="mt-danger" data-a="kill">멈추고 닫기</button></div>`);
      else close(o);
    } else if (a === 'keep') { cover(o, ''); o.term.focus(); } else if (a === 'kill') close(o);
  });
  root.addEventListener('submit', async (e) => {
    e.preventDefault();
    const o = C.get(+e.target.closest('.mt-card').dataset.n), r = await call('newdir', { name: e.target.elements.q.value });
    if (r.ok) startAt(o, r.path); else setupError(o, r.error);
  });
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const m = $('.mt-menu'), t = e.target.closest('.mt-tx');
    if (m) { const p = $('.mt-pick[aria-expanded="true"]'); closeMenu(); if (p) p.focus(); } else if (t) { const o = C.get(+t.closest('.mt-card').dataset.n); setRead(o, false); render(); o.term.focus(); }
  });

  /* ---- 1초마다 ---- */
  async function poll() {
    if (polling) return;
    polling = true;
    tabs = window.AXShared.tabs();
    const r = await call('poll', { tabs });
    polling = false;
    if (!r.ok) return;
    take(r);
    if (shown) C.forEach((o) => { if (o.read) readMore(o); });
  }
  new ResizeObserver(() => { if (shown) layout(); }).observe(root);

  window.MultiView = {
    async boot() {   // 앱을 켤 때: 남아 있는 터미널 수를 왼쪽 메뉴에 보인다
      const r = await call('open');
      if (r.folders) folders = r.folders;
      booted = true;
      take(r);
      setInterval(poll, 1000);
    },
    open() { shown = true; if (booted) render(); requestAnimationFrame(() => { layout(); C.forEach(refit); }); },
    close() { shown = false; closeMenu(); },
    feed(tag, bytes) { const o = C.get(+String(tag).slice(1)); if (o && o.term) o.term.write(bytes); },
  };
})();
