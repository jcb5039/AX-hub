/* Local AX Hub 화면 스크립트.
 * 왼쪽에서 에이전트(Claude / GPT / Gemini)를 고르면 가운데·오른쪽이 그 에이전트 화면으로 바뀐다.
 * - 터미널: 에이전트마다 xterm.js 하나. 키 입력은 Python(desktop/app.py)의 진짜 프로그램(claude / codex / gemini)으로 보낸다.
 *   다른 탭을 보는 동안에도 각 프로그램은 계속 돈다.
 * - 위 상태 2칸: Python이 hook·상태표시줄(Claude) 또는 대화 기록 파일(Codex·Gemini)에서 읽어 준 값을 1초마다 받아 그린다.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ---------- 아이콘 ---------- */
  const SVG = (d, size) => `<svg width="${size || 18}" height="${size || 18}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const ICON = {
    hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11.5V4a1.5 1.5 0 0 1 3 0v7.5M14 11V5.5a1.5 1.5 0 0 1 3 0V12M17 9.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-1.2a7 7 0 0 1-5.4-2.6L3.6 15a1.6 1.6 0 0 1 2.4-2.1L8 15"/>',
    code: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5"/>',
    plan: '<path d="M7 4h11a2 2 0 0 1 2 2v1h-4M7 4a2 2 0 0 0-2 2v12a2 2 0 0 1-2 2h11a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2M8 10h5M8 14h5"/>',
    bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    shield: '<path d="M12 3 5 6v6c0 4.4 3 7.8 7 9 4-1.2 7-4.6 7-9V6z"/>',
  };

  /* ---------- 에이전트별 설정 ---------- */
  const AGENTS = {
    claude: {
      name: 'Claude', live: true,   // live: 대화를 끊지 않고 모델·모드·깊이를 바꿀 수 있음
      models: [
        { id: 'claude-fable-5-2', name: 'Fable 5.2' }, { id: 'claude-opus-5-6', name: 'Opus 5.6' }, { id: 'claude-opus-5-5', name: 'Opus 5.5' },
        { id: 'claude-sonnet-5-6', name: 'Sonnet 5.6' }, { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5' }, { id: 'claude-haiku-5-5', name: 'Haiku 5.5' },
      ],
      modes: [
        { id: 'default', name: '기본', desc: '편집과 대부분의 명령 전에 물어봅니다', icon: 'hand' },
        { id: 'acceptEdits', name: '편집 자동 허용', desc: '프로젝트 파일 편집·삭제는 묻지 않고 합니다', icon: 'code' },
        { id: 'plan', name: '플랜', desc: '먼저 살펴보고 계획을 보여 준 뒤 편집합니다', icon: 'plan' },
        { id: 'auto', name: '자동', desc: '위험이 낮다고 판단한 것은 실행하고, 나머지는 막고, 거의 묻지 않습니다', icon: 'bolt' },
      ],
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      theme: { cursor: '#E0805C', selection: 'rgba(217, 119, 87, .35)' },
    },
    codex: {
      name: 'GPT', live: false,
      models: [],   // Python에서 받음
      modes: [
        { id: 'read-only', name: '읽기 전용', desc: '파일을 읽기만 하고, 바꾸거나 실행하기 전에 묻습니다', icon: 'eye' },
        { id: 'auto', name: '기본', desc: '작업 폴더 안에서는 편집·실행하고, 그 밖은 묻습니다', icon: 'code' },
        { id: 'full', name: '전체 권한', desc: '묻지 않고 컴퓨터 어디서든 편집·실행합니다 (주의)', icon: 'bolt' },
      ],
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      theme: { cursor: '#19C37D', selection: 'rgba(25, 195, 125, .3)' },
    },
    gemini: {
      // 탭 이름표는 Antigravity. 개인 Google 계정은 Gemini CLI 로그인이 막혀 Antigravity CLI(agy)를 실행한다
      name: 'Antigravity', live: false,
      models: [],   // 로그인 뒤 Python이 `agy models`로 받음
      modes: [
        { id: 'accept-edits', name: '편집 자동 허용', desc: '파일 편집은 묻지 않고, 명령 실행은 물어봅니다', icon: 'code' },
        { id: 'plan', name: '플랜', desc: '먼저 살펴보고 계획을 세웁니다', icon: 'plan' },
        { id: 'auto', name: '자동', desc: '파일 편집과 안전한 명령은 묻지 않고 실행합니다', icon: 'bolt' },
      ],
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      theme: { cursor: '#7C8CFF', selection: 'rgba(124, 140, 255, .35)' },
    },
  };
  const EFFORT_NAMES = { low: '낮음', medium: '보통', high: '높음', xhigh: '매우 높음', max: '최대' };
  const ORDER = ['claude', 'codex', 'gemini'];

  let api = null;
  let reloadModels = null;   // boot()에서 채움: 탭을 열 때 모델 목록을 다시 받는다
  let active = 'claude';
  const S = {};   // 에이전트별 실행 상태

  /* ---------- 터미널 (에이전트마다 하나) ---------- */
  function makeTerm(agent) {
    const pane = document.createElement('div');
    pane.className = 'term-pane';
    pane.hidden = agent !== active;
    $('term-host').appendChild(pane);
    const t = buildTerm(agent, pane, (d) => api && api.write(agent, d));
    new ResizeObserver(() => { clearTimeout(S[agent].rt); S[agent].rt = setTimeout(() => refit(agent), 60); }).observe(pane);
    return { ...t, pane };
  }
  // 터미널 한 칸을 만든다 (탭과 멀티에이전트가 같이 쓴다)
  function buildTerm(agent, pane, send) {
    const cfg = AGENTS[agent];
    const term = new (window.Terminal.Terminal || window.Terminal)({
      fontFamily: '"SF Mono", Menlo, "D2Coding", monospace',
      fontSize: 13,
      lineHeight: 1.15,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: true,
      macOptionIsMeta: true,
      // 링크: 기본 동작(window.open)은 앱 창에서 막힌다. 평소 쓰는 브라우저로 연다
      linkHandler: { activate: (e, url) => openTermLink(url) },
      theme: {
        // 어두운 테마 (web/css/dark.css와 같은 남색 톤)
        background: '#131A26', foreground: '#E8EDF5', cursor: cfg.theme.cursor, cursorAccent: '#131A26',
        selectionBackground: cfg.theme.selection,
        black: '#1B2230', red: '#F0776E', green: '#5FD08A', yellow: '#E3B04B', blue: '#6CA0FF', magenta: '#C08CFF', cyan: '#5CC8D6', white: '#C9D1DE',
        brightBlack: '#6B768A', brightRed: '#FF8F86', brightGreen: '#7FE0A2', brightYellow: '#F2C66B', brightBlue: '#8DB6FF', brightMagenta: '#D3A8FF', brightCyan: '#7FDCE6', brightWhite: '#F4F7FB',
      },
    });
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    term.open(pane);
    // 그래픽 카드(WebGL)로 그린다: 기본(DOM) 방식보다 스크롤이 훨씬 부드럽다. 안 되면 기본 방식 그대로 둔다
    try {
      const gl = new WebglAddon.WebglAddon();
      gl.onContextLoss(() => gl.dispose());   // 그래픽 기능이 끊기면 기본 방식으로 돌아간다
      term.loadAddon(gl);
    } catch (e) { /* 기본 방식 사용 */ }
    // Tab·Shift+Tab은 화면 포커스 이동이 아니라 프로그램에 보낸다 (Shift+Tab = 모드 바꾸기)
    // Shift+Enter는 보내지 않고 줄만 바꾼다 (Ctrl+J와 같은 글자. Claude·GPT·Antigravity가 모두 줄바꿈으로 받는다)
    term.attachCustomKeyEventHandler((e) => {
      if (e.key === 'Enter' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        if (e.type === 'keydown') send('\n');
        return false;
      }
      if (e.key !== 'Tab') return true;
      e.preventDefault();
      if (e.type === 'keydown') send(e.shiftKey ? '\x1b[Z' : '\t');
      return false;
    });
    term.onData(send);
    term.onBinary(send);
    attachIme(term, send);
    return { term, fit };
  }

  // claude.ai는 바로 열고, 다른 주소는 실제 주소를 보여 주고 한 번 묻는다
  function openTermLink(url) {
    let u;
    try { u = new URL(url); } catch (e) { return; }
    if (!api || !/^https?:$/.test(u.protocol)) return;
    const trusted = u.protocol === 'https:' && u.host === 'claude.ai' && !u.username && !u.password;
    if (trusted || confirm(`이 주소를 열까요?\n\n${u.href}`)) api.open_term_link(u.href);
  }

  function refit(agent) {
    const s = S[agent];
    if (!s || s.pane.hidden) return;
    try { s.fit.fit(); } catch (e) { return; }
    if (api && s.started) api.resize(agent, s.term.cols, s.term.rows);
  }

  /* ---------- 글자 입력 (한글 포함) ----------
   * macOS의 WebKit은 한글을 "조합 이벤트" 대신 "앞 글자 바꿔 끼우기"(ㅇ → 아 → 안)로 넣는 경우가 있어,
   * xterm.js 기본 처리로는 자모가 분리된다.
   * 그래서 글자 입력은 이 코드가 맡는다: 숨은 입력칸(textarea)의 실제 내용과 이미 보낸 내용을
   * 비교해서, 달라진 만큼 지우기(DEL)와 새 글자를 보낸다. 조합 방식과 상관없이 최종 글자가 맞게 남는다.
   * Enter·방향키·Ctrl 조합 같은 특수 키와 붙여넣기는 그대로 xterm이 처리한다. */
  function attachIme(term, send) {
    const host = term.element;
    const ta = term.textarea;
    const DEL = '\x7f';
    let sent = '';
    let composing = false;
    const mine = (e) => e.target === ta;
    const chars = (s) => Array.from(s);
    const isTextKey = (e) => e.key && chars(e.key).length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;

    function sync() {
      const now = chars(ta.value);
      const before = chars(sent);
      let p = 0;
      while (p < now.length && p < before.length && now[p] === before[p]) p++;
      const out = DEL.repeat(before.length - p) + now.slice(p).join('');
      if (out) send(out);
      sent = ta.value;
      if (!composing && now.length > 40) ta.value = sent = now[now.length - 1];
    }
    function reset() { ta.value = ''; sent = ''; }

    host.addEventListener('compositionstart', (e) => { if (mine(e)) { e.stopPropagation(); composing = true; } }, true);
    host.addEventListener('compositionupdate', (e) => { if (mine(e)) e.stopPropagation(); }, true);
    host.addEventListener('compositionend', (e) => {
      if (!mine(e)) return;
      e.stopPropagation();
      composing = false;
      setTimeout(sync, 0);
    }, true);
    host.addEventListener('input', (e) => { if (!mine(e)) return; e.stopPropagation(); sync(); }, true);
    host.addEventListener('keypress', (e) => { if (mine(e) && isTextKey(e)) e.stopPropagation(); }, true);
    host.addEventListener('keydown', (e) => {
      if (!mine(e)) return;
      if (composing || e.isComposing || e.keyCode === 229 || isTextKey(e)) { e.stopPropagation(); return; }
      if (e.key !== 'Shift' && e.key !== 'Control' && e.key !== 'Alt' && e.key !== 'Meta' && e.key !== 'CapsLock') reset();
    }, true);
  }

  const b64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  window.AXT = {
    feed(agent, b64) { if (S[agent]) S[agent].term.write(b64ToBytes(b64)); else window.MultiView.feed(agent, b64ToBytes(b64)); },
    exited(agent, code) {
      const s = S[agent];
      if (!s || s.restarting) return;
      s.ended = true;
      s.termState = '종료됨' + (code ? ' (코드 ' + code + ')' : '');
      setNow(agent, 'off', AGENTS[agent].name + ' 세션이 끝났습니다');
      if (agent === active) renderTermHead();
    },
    // 기획 탭: Claude 입력칸에 글을 넣기만 한다(엔터는 사용자가 누른다). 넣지 못하면 이유를 돌려준다.
    // 일하는 중이거나 허용을 묻는 중이면 글자가 답으로 잘못 들어갈 수 있어 넣지 않는다.
    handoff(text) {
      const n = S.claude.now;
      if (!api || S.claude.ended || n.kind === 'off') return 'Claude 대화가 꺼져 있습니다. Claude 탭에서 새 대화를 연 뒤 다시 눌러 주세요';
      if (n.kind !== 'idle' && !/waiting for your input/i.test(n.text)) return 'Claude가 일하는 중이거나 확인을 기다리고 있습니다. 끝난 뒤 다시 눌러 주세요';
      hideNews();
      if (active !== 'claude') switchTo('claude'); else requestAnimationFrame(() => { refit('claude'); S.claude.term.focus(); });
      api.write('claude', '\x1b[200~' + text + '\x1b[201~');
      return '';
    },
  };

  // 멀티에이전트 탭(multi.js)이 같이 쓰는 것. tabs(): 탭 대화창의 상태와 화면 글자 (다른 터미널이 일을 맡길 수 있게)
  window.AXShared = {
    agents: AGENTS, buildTerm, markdown: (t) => renderNotionMd(t),
    tabs() {
      const out = {};
      ORDER.forEach((a) => { const s = S[a]; if (s.started && !s.ended && s.now.kind !== 'off') out[a] = { st: s.now.kind, now: s.now.text, screen: screenTail(a, 60) }; });
      return out;
    },
  };

  /* ---------- 시작 / 다시 열기 ---------- */
  async function start(agent, resumeId, title, opts) {
    const s = S[agent];
    s.ended = false;
    s.currentId = resumeId || null;
    s.title = title || '';
    s.history = [];
    s.lastStatus = null;
    s.screen = null;
    s.restarting = true;   // 앞 프로그램이 꺼지며 보내는 "종료"는 무시
    if (opts === undefined) s.opts = {};
    if (agent === active) { renderSteps(); renderList(); renderLimits(null); renderTermHead(); }
    loadUsage(agent);
    s.term.reset();
    if (!s.pane.hidden) { try { s.fit.fit(); } catch (e) { /* 무시 */ } }
    const info = await api.start(agent, s.term.cols, s.term.rows, resumeId || null, s.opts || {});
    s.restarting = false;
    s.started = true;
    if (!info.ok) {
      s.term.write('\r\n  \x1b[31m' + info.error + '\x1b[0m\r\n');
      setNow(agent, 'off', '시작하지 못했습니다');
      return false;
    }
    s.cwd = info.cwd;
    s.termState = '실행 중';
    setNow(agent, 'busy', resumeId ? '지난 대화를 불러오는 중…' : AGENTS[agent].name + ' 시작하는 중…');
    if (agent !== 'claude') {
      // Codex·Gemini는 시작 신호(hook)가 없으므로 잠시 뒤 '대기'로 둔다 (그 뒤는 화면·기록으로 판단)
      setTimeout(() => { if (S[agent].now.kind === 'busy' && !S[agent].screen) setNow(agent, 'idle', '대기 중 · 입력을 기다립니다'); }, 3000);
    }
    if (agent === active) { renderTermHead(); s.term.focus(); }
    return true;
  }

  // Codex·Gemini: 모델·모드·생각 깊이를 바꾸면 같은 대화를 새 설정으로 다시 연다
  async function restartWith(agent, change) {
    const s = S[agent];
    s.opts = Object.assign({}, s.opts, change);
    if (await start(agent, s.currentId, s.title, s.opts)) addStep(agent, '새 설정으로 대화를 다시 열었습니다');
  }

  /* ---------- 탭 전환 ---------- */
  function switchTo(agent) {
    if (agent === active) { S[agent].term.focus(); return; }
    active = agent;
    document.body.dataset.agent = agent;
    ORDER.forEach((a) => {
      const on = a === agent;
      S[a].pane.hidden = !on;
      const b = $('ag-' + a);
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    });
    $('q').value = '';
    renderAll();
    if (!S[agent].started) start(agent);
    loadSessions(agent);
    // 앱을 켤 때 agy가 로그인 전이었으면 Gemini 목록이 비어 있다 → 탭을 열 때마다 다시 받아 본다
    if (agent === 'gemini' && reloadModels && AGENTS.gemini.models.length <= 1) {
      reloadModels('gemini');
      setTimeout(() => reloadModels('gemini'), 8000);
    }
    requestAnimationFrame(() => { refit(agent); S[agent].term.focus(); });
  }

  function renderAll() {
    $('side-title').textContent = AGENTS[active].name + ' 대화';
    renderModelOptions();
    renderMenu();
    renderTermHead();
    renderSteps();
    renderNow();
    renderTasks();
    renderElapsed();
    $('now-scroll').scrollTop = 0;
    renderList();
    renderLimits(S[active].lastStatus || null);
  }

  function renderTermHead() {
    const s = S[active];
    $('term-title').textContent = s.title || AGENTS[active].name + ' 터미널';
    $('term-state').textContent = s.termState || '';
    $('ended').hidden = !s.ended;
    $('ended-text').textContent = AGENTS[active].name + ' 세션이 끝났습니다.';
    $('cwd').textContent = s.cwd || '';
    $('read-mode').hidden = active !== 'claude';
    if (active !== 'claude' && txOn) closeTx();
  }

  $('new-chat').addEventListener('click', () => api && start(active));
  $('again').addEventListener('click', () => api && start(active));

  // Claude가 허락을 묻는 화면이면 true. 이때 앱이 글자나 Enter를 보내면 그 질문의 답으로 들어간다
  function claudeAsking() {
    const tail = screenTail('claude', S.claude.term.rows).trimEnd().split('\n').slice(-24).join('\n');   // 화면 아래가 비어 있어도 마지막 글을 본다
    const asking = S.claude.now.kind === 'wait'
      || (/^[\s│]*[❯›>]\s*(\d+\.\s|Yes\b|No\b)/m.test(tail) && /esc to cancel|enter to (select|confirm)|do you want|would you like/i.test(tail));
    if (asking) setNow('claude', 'wait', '확인이 필요합니다 · 터미널의 질문에 먼저 답해 주세요');
    return asking;
  }

  /* ---------- 모델 ---------- */
  function renderModelOptions() {
    const sel = $('model');
    const s = S[active];
    const list = AGENTS[active].models.slice();
    const st = s.lastStatus && s.lastStatus.model;
    const cur = (st && st.id) || (s.opts && s.opts.model) || '';
    if (cur && !list.some((m) => m.id === cur)) list.unshift({ id: cur, name: (st && st.display_name) || cur });
    sel.innerHTML = (cur ? '' : '<option value="">기본 모델</option>') + list.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('');
    sel.value = s.modelPending || cur || '';
    $('model-wrap').title = AGENTS[active].live ? '대화를 끊지 않고 모델만 바꿉니다' : '바꾸면 같은 대화를 새 모델로 다시 엽니다';
  }
  $('model').addEventListener('change', async (e) => {
    const id = e.target.value;
    const agent = active;
    if (!api || !id) return;
    if (AGENTS[agent].live) {
      if (claudeAsking()) { renderModelOptions(); return; }
      S[agent].modelPending = id;
      const ok = await api.set_model(agent, id);
      addStep(agent, ok ? '모델 변경 요청 · ' + e.target.selectedOptions[0].text : '모델을 바꾸지 못했습니다');
      S[agent].term.focus();
    } else {
      restartWith(agent, { model: id });
    }
  });
  function showModel(agent, st) {
    const id = st && st.model && st.model.id;
    if (!id) return;
    const s = S[agent];
    if (s.modelPending && s.modelPending !== id) return;   // 바뀌는 중에는 고른 값을 유지
    s.modelPending = null;
    if (agent === active && document.activeElement !== $('model')) renderModelOptions();
  }

  /* ---------- 지난 대화 ---------- */
  const listEl = $('list');

  function dayLabel(ms) {
    const d = new Date(ms); const now = new Date();
    const start0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (ms >= start0) return '오늘';
    if (ms >= start0 - 864e5) return '어제';
    if (ms >= start0 - 6 * 864e5) return '지난 7일';
    if (d.getFullYear() === now.getFullYear()) return (d.getMonth() + 1) + '월';
    return d.getFullYear() + '년';
  }
  function timeLabel(ms) {
    const d = new Date(ms); const now = new Date();
    return d.toDateString() === now.toDateString() ? d.toTimeString().slice(0, 5) : (d.getMonth() + 1) + '/' + d.getDate();
  }

  function renderList() {
    const s = S[active];
    const sessions = s.sessions || [];
    const q = $('q').value.trim().toLowerCase();
    const rows = sessions.filter((x) => !q || x.title.toLowerCase().includes(q) || x.folder.toLowerCase().includes(q));
    if (!rows.length) {
      listEl.innerHTML = `<p class="muted small pad">${s.sessionsLoaded ? (sessions.length ? '찾는 대화가 없어요' : '지난 대화가 없어요') : '불러오는 중…'}</p>`;
      return;
    }
    let html = '', grp = '';
    rows.forEach((x) => {
      const g = dayLabel(x.mtime * 1000);
      if (g !== grp) { grp = g; html += `<div class="grp">${g}</div>`; }
      const on = x.id === s.currentId;
      html += `<button type="button" class="item${on ? ' on' : ''}" data-id="${esc(x.id)}" title="${esc(x.title)}&#10;${esc(x.folder)}"${on ? ' aria-current="true"' : ''}>
        <span class="t">${esc(x.title)}</span><span class="m">${esc(x.folder || '')} · ${timeLabel(x.mtime * 1000)}</span></button>`;
    });
    listEl.innerHTML = html;
  }

  async function loadSessions(agent) {
    if (!api) return;
    try {
      S[agent].sessions = await api.sessions(agent);
      S[agent].sessionsLoaded = true;
      if (agent === active) renderList();
    } catch (e) { /* 다음에 다시 */ }
  }

  listEl.addEventListener('click', (e) => {
    const b = e.target.closest('.item');
    if (!b || !api) return;
    const s = S[active];
    const x = (s.sessions || []).find((y) => y.id === b.dataset.id);
    if (x && x.id !== s.currentId) start(active, x.id, x.title);
  });
  $('q').addEventListener('input', renderList);

  // 양옆 칸 접기 (왼쪽 에이전트 칸, 오른쪽 지난 대화 목록) — 각각 따로 기억한다
  function foldable(side, btn, key, name) {
    const apply = (on) => {
      side.classList.toggle('folded', on);
      btn.setAttribute('aria-label', name + (on ? ' 펼치기' : ' 접기'));
      try { localStorage.setItem(key, on ? '1' : ''); } catch (e) { /* 저장 못 해도 동작 */ }
    };
    btn.addEventListener('click', () => apply(!side.classList.contains('folded')));
    try { if (localStorage.getItem(key)) apply(true); } catch (e) { /* 무시 */ }
  }
  foldable($('side'), $('fold'), 'ax-fold', '지난 대화 목록');
  foldable($('side-gpt'), $('fold-gpt'), 'ax-fold-gpt', '에이전트 칸');

  // 왼쪽 에이전트 목록
  document.querySelectorAll('.sec-h').forEach((h) => h.addEventListener('click', () => {
    const open = h.getAttribute('aria-expanded') !== 'true';
    h.setAttribute('aria-expanded', open ? 'true' : 'false');
    h.parentElement.classList.toggle('closed', !open);
  }));
  let noteT = 0;
  function soonNote(b) {
    $('agent-note').textContent = b.dataset.name + '은(는) 아직 준비 중이에요.';
    clearTimeout(noteT);
    noteT = setTimeout(() => { $('agent-note').textContent = ''; }, 2500);
  }
  $('agent-list').addEventListener('click', (e) => {
    const b = e.target.closest('.agent');
    if (!b) return;
    if (b.dataset.view) { showView(b.dataset.view); return; }
    if (b.dataset.agent) {
      const wasNews = !!viewOn;
      hideNews();
      if (!api) return;
      if (wasNews && b.dataset.agent === active) { requestAnimationFrame(() => { refit(active); S[active].term.focus(); }); return; }
      switchTo(b.dataset.agent);
      return;
    }
    soonNote(b);
  });
  // 업무 묶음 (Gmail, Notion): 아직 연결 기능이 없어 안내만 띄운다
  $('work-list').addEventListener('click', (e) => {
    const b = e.target.closest('.agent');
    if (!b) return;
    if (b.dataset.view) showView(b.dataset.view);
    else soonNote(b);
  });

  /* ---------- 지금 하는 일 ---------- */
  const AGENT_ST = { busy: '실행 중', idle: '대기', wait: '확인 필요', off: '꺼짐' };

  function setNow(agent, kind, text) {
    const s = S[agent];
    if (kind === 'busy') { if (!s.busySince) s.busySince = Date.now(); } else s.busySince = 0;
    s.now = { kind, text };
    const st = $('ag-' + agent + '-st');
    st.className = 'ag-st ' + kind;
    st.innerHTML = `<i class="sdot ${kind}"></i><span>${AGENT_ST[kind] || ''}</span>`;
    if (agent === active) { renderNow(); renderSteps(); }
  }
  function renderNow() {
    const n = S[active].now;
    $('now-dot').className = 'dot ' + n.kind;
    $('now-text').textContent = n.text;
    $('now-text').title = n.text;
  }

  const short = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const base = (p) => String(p || '').split('/').pop();

  function toolText(name, input) {
    input = input || {};
    switch (name) {
      case 'Read': return '파일 읽는 중 · ' + base(input.file_path);
      case 'Write': return '파일 만드는 중 · ' + base(input.file_path);
      case 'Edit': case 'MultiEdit': case 'NotebookEdit': return '파일 고치는 중 · ' + base(input.file_path || input.notebook_path);
      case 'Bash': return '명령 실행 중 · ' + short(input.description || input.command, 60);
      case 'Grep': case 'Glob': return '찾는 중 · ' + short(input.pattern, 40);
      case 'WebSearch': return '웹 검색 중 · ' + short(input.query, 50);
      case 'WebFetch': return '웹 페이지 읽는 중';
      case 'Task': case 'Agent': return '하위 작업 실행 중 · ' + short(input.description, 50);
      case 'TodoWrite': return '할 일 목록 정리 중';
      default:
        if (String(name).startsWith('mcp__')) return '연결된 도구 사용 중 · ' + String(name).split('__').pop();
        return '도구 사용 중 · ' + name;
    }
  }

  function applyEvent(agent, ev) {
    const name = ev.hook_event_name;
    let kind = null, text = null, log = null;
    if (name === 'SessionStart') { kind = 'idle'; text = '대기 중 · 입력을 기다립니다'; }
    else if (name === 'UserPromptSubmit') { kind = 'busy'; text = '생각 중'; log = '요청 · ' + short(ev.prompt, 70); }
    else if (name === 'PreToolUse') { kind = 'busy'; text = toolText(ev.tool_name, ev.tool_input); log = text; }
    else if (name === 'PostToolUse') { kind = 'busy'; text = '생각 중'; }
    else if (name === 'Notification' && ev.waiting) { if (S[agent].now.kind === 'wait') { kind = 'idle'; text = '완료 · 다음 입력을 기다립니다'; } }
    else if (name === 'Notification') { kind = 'wait'; text = '확인이 필요합니다 · ' + short(ev.message, 60); log = text; }
    else if (name === 'Stop' && ev.behind) { kind = 'busy'; text = `답변 완료 · 하위 작업 ${ev.behind}개가 뒤에서 진행 중`; log = text; }
    else if (name === 'Stop') { const w = ev.stopped ? '멈춤' : '완료'; kind = 'idle'; text = w + ' · 다음 입력을 기다립니다'; log = w; }
    if (kind) setNow(agent, kind, text);
    if (log) addStep(agent, log, ev._t ? new Date(ev._t * 1000) : new Date());
    if (name === 'Stop' || name === 'SessionStart' || name === 'UserPromptSubmit') setTimeout(() => loadSessions(agent), 800);
  }

  function addStep(agent, log, t) {
    const s = S[agent];
    s.history.unshift({ t: t || new Date(), log });
    s.history.length = Math.min(s.history.length, 4);
    if (agent === active) renderSteps();
  }
  // 진행 상황은 일하는 동안에만 보인다. 끝나면 그 자리에 작업 기록이 올라온다.
  function renderSteps() {
    const s = S[active], working = s.now.kind === 'busy' || s.now.kind === 'wait';
    $('steps').innerHTML = !working ? '' : s.history.map((h) =>
      `<li><time>${h.t.toTimeString().slice(0, 8)}</time><span>${esc(h.log)}</span></li>`).join('');
  }

  /* 작업 기록: 걸린 시간 · 토큰 · API로 썼다면 얼마였을지(원) */
  function durText(sec) {
    sec = Math.max(0, Math.floor(sec));
    const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60;
    return (h ? h + '시간 ' : '') + (h || m ? m + '분 ' : '') + (sec % 60) + '초';
  }
  const num = (n) => Math.round(n).toLocaleString('ko-KR');
  const wonText = (krw) => krw == null ? '금액 모름' : krw > 0 && krw < 1 ? '1원 미만' : `약 ${num(krw)}원`;

  function renderTasks() {
    const list = S[active].tasks || [], today = new Date().toDateString();
    $('log-h').hidden = !list.length;
    $('tasks').innerHTML = list.map((r) => {
      const at = new Date(r.start * 1000), hm = at.toTimeString().slice(0, 5);
      const when = at.toDateString() === today ? hm : `${at.getMonth() + 1}/${at.getDate()} ${hm}`;
      const known = r.tokens != null;
      const tip = (known ? [
        `입력 ${num(r.input)} · 캐시 쓰기 ${num(r.cache_write)} · 캐시 읽기 ${num(r.cache_read)} · 출력 ${num(r.output)}`,
        `모델: ${r.models.join(', ')}`,
        r.krw == null ? '단가를 모르는 모델이 있어 금액을 계산하지 못했습니다' : `API 환산 $${r.usd.toFixed(4)} × ${num(r.rate)}원 (환율: ExchangeRate-API)`,
        '실제로 청구된 돈이 아니라 추정치입니다',
      ] : ['대화 기록에서 토큰 수를 찾지 못했습니다']).join('\n');
      const use = known ? `토큰 ${num(r.tokens)} · ${wonText(r.krw)}` : '토큰 확인 불가';
      return `<li title="${esc(r.prompt + '\n' + tip)}"><time>${when}</time><b>${esc(r.prompt || '(내용 없음)')}</b>` +
        `<span>${durText(r.sec)} · ${use}${r.stopped ? ' · 중간에 멈춤' : ''}</span></li>`;
    }).join('');
  }
  async function loadTasks(agent) {
    try {
      S[agent].tasks = await api.task_log(agent);
      if (agent === active) renderTasks();
    } catch (e) { S[agent].logV = null; /* 다음 주기에 다시 */ }
  }

  function renderElapsed() {
    const s = S[active];
    if (!s) return;
    const from = s.task ? s.task.start * 1000 : s.busySince;
    $('elapsed').textContent = !from ? '' : durText((Date.now() - from) / 1000) +
      (s.task ? ' · ' + (s.task.tokens ? `토큰 ${num(s.task.tokens)}` : '토큰 세는 중') : '');
  }
  setInterval(renderElapsed, 1000);

  // Codex·Gemini: 작업 중 표시·확인 질문을 터미널 화면 글자로도 알아낸다 (기록 파일은 늦게 써질 수 있어서)
  const BUSY_RE = /esc to (interrupt|cancel)/i;
  const WAIT_RE = /(Would you like to|Allow execution|Apply this change|Do you want to proceed|Allow command)/i;
  function screenWatch(agent) {
    const s = S[agent];
    if (!s.started || s.ended) return;
    if (WAIT_RE.test(screenTail(agent, 20))) {
      if (s.now.kind !== 'wait') { setNow(agent, 'wait', '확인이 필요합니다 · 터미널을 보세요'); addStep(agent, '확인 요청'); }
      s.screen = 'wait';
    } else if (BUSY_RE.test(screenTail(agent, 8))) {
      if (s.now.kind !== 'busy') setNow(agent, 'busy', '생각 중');
      s.screen = 'busy';
    } else if (s.screen) {
      if (s.now.kind === 'busy' || s.now.kind === 'wait') setNow(agent, 'idle', '완료 · 다음 입력을 기다립니다');
      s.screen = null;
    }
  }

  /* ---------- 한도 사용량 ---------- */
  // Claude: 요금제 사용량 조회(1분마다), 실패하면 상태표시줄 값. GPT: Codex 기록의 사용량. Antigravity: `agy usage` 명령(5분마다).
  const WIDE_PLANS = /max|team|enterprise/i;   // Max 이상에서만 모델별 주간 줄을 보여 준다
  const toMs = (v) => (v == null ? NaN : typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : Date.parse(v));

  function resetText(ms) {
    if (isNaN(ms)) return '';
    const at = new Date(ms), now = new Date();
    const time = at.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
    return (at.toDateString() === now.toDateString() ? time : `${at.getMonth() + 1}월 ${at.getDate()}일 ${time}`) + '에 초기화';
  }

  function paceText(ms, hours) {
    if (isNaN(ms)) return { frac: null, text: '' };
    const total = hours * 3600e3;
    const passed = Math.max(0, Math.min(total, total - (ms - Date.now())));
    if (hours <= 24) {
      const m = Math.floor(passed / 60000);
      const h = Math.floor(m / 60);
      return { frac: passed / total, text: `현재: ${hours}시간 중 ${h ? h + '시간 ' : ''}${m % 60}분` };
    }
    const days = Math.round(hours / 24);
    return { frac: passed / total, text: `현재: ${days}일 중 ${Math.min(days, Math.floor(passed / 864e5) + 1)}일째` };
  }

  function row(label, pct, resetsAt, hours) {
    const p = Math.max(0, Math.min(100, Number(pct) || 0));
    const cls = p >= 90 ? ' err' : p >= 75 ? ' warn' : '';
    const ms = toMs(resetsAt);
    const pace = paceText(ms, hours);
    const mark = pace.frac == null ? '' : `<b style="left:${(pace.frac * 100).toFixed(1)}%" title="기간 중 지난 시간"></b>`;
    return `<div class="limit-row">
      <div class="who"><span class="lab">${esc(label)}</span><span class="reset">${resetText(ms)}</span></div>
      <div class="meter">
        <div class="bar${cls}" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(p)}" aria-label="${esc(label)} 사용량"><i style="width:${p}%"></i>${mark}</div>
        <span class="pace">${pace.text}</span>
      </div>
      <span class="pct">${Math.round(p)}%</span>
    </div>`;
  }

  function renderLimits(st) {
    const s = S[active];
    if (st !== undefined) {
      const ctx = st && st.context_window;
      $('ctx').textContent = ctx && ctx.used_percentage != null ? `대화 길이 ${Math.round(ctx.used_percentage)}%` : '';
    }
    const cost = s.lastStatus && s.lastStatus.cost && s.lastStatus.cost.total_cost_usd;
    $('limit-note').textContent = cost ? `이번 대화 $${cost.toFixed(2)} 상당` : (s.usage && s.usage.note) || '';
    const usage = s.usage;
    const parts = [];
    if (usage && usage.ok && usage.limits.length) {
      usage.limits
        .filter((l) => l.kind !== 'weekly_scoped' || WIDE_PLANS.test(usage.plan))
        .forEach((l) => parts.push(row(l.label, l.percent, l.resets_at, l.hours)));
    } else {
      const rl = s.lastStatus && s.lastStatus.rate_limits;
      if (rl && rl.five_hour) parts.push(row('현재 세션', rl.five_hour.used_percentage, rl.five_hour.resets_at, 5));
      if (rl && rl.seven_day) parts.push(row('이번 주', rl.seven_day.used_percentage, rl.seven_day.resets_at, 168));
      if (usage && !usage.ok && usage.error) parts.push(`<p class="note">${esc(usage.error)}</p>`);
    }
    $('limits').innerHTML = parts.length ? parts.join('') : '<p class="muted small">사용량을 불러오는 중…</p>';
  }

  async function loadUsage(agent) {
    if (!api) return;
    try {
      S[agent].usage = await api.usage(agent);
      if (agent === active) renderLimits();
    } catch (e) { /* 다음에 다시 */ }
  }

  async function poll() {
    if (!api) return;
    for (const agent of ORDER) {
      const s = S[agent];
      if (!s.started) continue;
      try {
        const r = await api.state(agent);
        s.task = r.task || null;
        if (r.log_v !== s.logV) { s.logV = r.log_v; loadTasks(agent); }
        (r.events || []).forEach((ev) => applyEvent(agent, ev));
        if (r.status && JSON.stringify(r.status) !== JSON.stringify(s.lastStatus)) {
          const prevLimits = JSON.stringify(s.lastStatus && s.lastStatus.rate_limits);
          s.lastStatus = r.status;
          if (r.status.session_id && r.status.session_id !== s.currentId) {
            s.currentId = r.status.session_id;
            loadSessions(agent);
          }
          showModel(agent, r.status);
          showEffort(agent, r.status);
          if (r.status.mode) s.statusMode = r.status.mode;
          if (agent === active) renderLimits(r.status);
          if (agent === 'codex' && JSON.stringify(r.status.rate_limits) !== prevLimits) loadUsage(agent);
        }
      } catch (e) { /* 다음 주기에 다시 */ }
      if (agent !== 'claude') screenWatch(agent);
    }
    readMode();
  }

  /* ---------- 모드 메뉴 + 생각 깊이 ---------- */
  // Claude: 터미널 맨 아래 몇 줄의 표시("plan mode on" 등)를 읽어 지금 모드를 알아내고, Shift+Tab으로 바꾼다.
  // GPT: Codex 기록의 권한 설정(또는 실행할 때 고른 값)으로 알아내고, 바꾸면 대화를 다시 연다.
  // Gemini: 화면 아래 표시로 알아내고(없으면 실행할 때 고른 값), 바꾸면 대화를 다시 연다.
  const CLAUDE_MODE_TEXT = [
    ['default', /manual mode on/i], ['plan', /plan mode on/i], ['acceptEdits', /accept edits on/i],
    ['auto', /auto mode on/i], ['bypassPermissions', /bypass permissions on/i],
  ];
  const GEMINI_MODE_TEXT = [];   // agy는 화면 글자로 모드를 알아내지 않고, 앱이 고른 모드를 그대로 쓴다
  const menu = $('mode-menu'), modeBtn = $('mode-btn');
  let modeBusy = false;

  function screenTail(agent, n) {
    const t = S[agent].term;
    const b = t.buffer.active;
    const end = b.baseY + t.rows;
    let out = '';
    for (let i = Math.max(0, end - n); i < end; i++) {
      const line = b.getLine(i);
      if (line) out += line.translateToString(true) + '\n';
    }
    return out;
  }
  function detectMode(agent) {
    const s = S[agent];
    if (agent === 'claude') {
      const tail = screenTail(agent, 4);
      for (const [id, re] of CLAUDE_MODE_TEXT) if (re.test(tail)) return id;
      return 'default';
    }
    if (agent === 'gemini') {
      const tail = screenTail(agent, 6);
      for (const [id, re] of GEMINI_MODE_TEXT) if (re.test(tail)) return id;
      return (s.opts && s.opts.mode) || 'accept-edits';
    }
    return s.statusMode || (s.opts && s.opts.mode) || 'auto';
  }
  function modeInfo(agent, id) {
    return AGENTS[agent].modes.find((m) => m.id === id) || { id, name: id === 'bypassPermissions' ? '권한 확인 생략' : id, icon: 'shield', desc: '' };
  }
  function renderMenu() {
    const cfg = AGENTS[active];
    $('mm-key').innerHTML = cfg.live ? '<kbd>⇧</kbd> + <kbd>tab</kbd> 으로 바꾸기' : '바꾸면 대화를 다시 엽니다';
    $('mm-items').innerHTML = cfg.modes.map((m) => `
      <button type="button" class="mi" role="menuitemradio" aria-checked="false" data-mode="${m.id}">
        <span class="mi-ic" aria-hidden="true">${SVG(ICON[m.icon])}</span>
        <span class="mi-tx"><b>${esc(m.name)}</b><span>${esc(m.desc)}</span></span>
        <svg class="mi-ok" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>
      </button>`).join('');
    const hasEff = cfg.efforts.length > 0;
    $('eff-row').hidden = !hasEff;
    $('eff-sep').hidden = !hasEff;
    S[active].shownMode = null;
    showMode(detectMode(active));
    paintEffort(S[active].effort || null);
  }
  function showMode(id) {
    const s = S[active];
    if (id === s.shownMode) return;
    s.shownMode = id;
    const m = modeInfo(active, id);
    $('mode-name').textContent = m.name;
    $('mode-ic').innerHTML = SVG(ICON[m.icon], 14);
    menu.querySelectorAll('.mi').forEach((el) => {
      const on = el.dataset.mode === id;
      el.classList.toggle('on', on);
      el.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }
  function readMode() {
    if (modeBusy || !S[active]) return;
    showMode(detectMode(active));
  }

  function showEffort(agent, st) {
    const lv = st && st.effort && st.effort.level;
    if (!lv) return;
    const s = S[agent];
    if (s.effortPending && s.effortPending !== lv) return;   // 바뀌는 중에는 고른 값을 유지
    s.effortPending = null;
    s.effort = lv;
    if (agent === active) paintEffort(lv);
  }
  function paintEffort(lv) {
    const has = AGENTS[active].efforts.length > 0;
    const idx = AGENTS[active].efforts.indexOf(lv);
    $('eff-name').textContent = EFFORT_NAMES[lv] ? '(' + EFFORT_NAMES[lv] + ')' : '';
    $('mode-eff').textContent = has && EFFORT_NAMES[lv] ? '· 깊이 ' + EFFORT_NAMES[lv] : '';
    $('eff-dots').querySelectorAll('button').forEach((d, i) => {
      d.classList.toggle('on', i === idx);
      d.setAttribute('aria-checked', i === idx ? 'true' : 'false');
    });
  }

  function openMenu(on) {
    menu.hidden = !on;
    modeBtn.setAttribute('aria-expanded', on ? 'true' : 'false');
    if (on) { readMode(); (menu.querySelector('.mi.on') || menu.querySelector('.mi')).focus(); }
  }
  modeBtn.addEventListener('click', () => openMenu(menu.hidden));
  document.addEventListener('mousedown', (e) => {
    if (!menu.hidden && !menu.contains(e.target) && !modeBtn.contains(e.target)) openMenu(false);
  });
  menu.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { openMenu(false); modeBtn.focus(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...menu.querySelectorAll('.mi')];
    const i = items.indexOf(document.activeElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
  });

  menu.addEventListener('click', async (e) => {
    const m = e.target.closest('.mi');
    if (!m || !api) return;
    const want = m.dataset.mode;
    const agent = active;
    openMenu(false);
    if (want === detectMode(agent)) return;
    if (!AGENTS[agent].live) {
      S[agent].statusMode = null;
      showMode(want);
      restartWith(agent, { mode: want });
      return;
    }
    if (claudeAsking()) return;
    modeBusy = true;
    let now = detectMode(agent);
    for (let i = 0; i < 6 && now !== want && !claudeAsking(); i++) {
      api.write(agent, '\x1b[Z');          // Shift+Tab
      await wait(450);
      now = detectMode(agent);
    }
    modeBusy = false;
    const nm = modeInfo(agent, want).name;
    addStep(agent, now === want ? '모드 변경 · ' + nm : nm + '(으)로 바꿀 수 없습니다');
    readMode();
    S[agent].term.focus();
  });

  $('eff-dots').addEventListener('click', async (e) => {
    const d = e.target.closest('button');
    const agent = active;
    if (!d || !api || !AGENTS[agent].efforts.length) return;
    const lv = d.dataset.eff;
    const s = S[agent];
    if (lv === s.effort) return;
    if (AGENTS[agent].live && claudeAsking()) { openMenu(false); return; }
    s.effortPending = lv;
    s.effort = lv;
    paintEffort(lv);
    if (AGENTS[agent].live) {
      const ok = await api.set_effort(agent, lv);
      addStep(agent, ok ? '생각 깊이 변경 요청 · ' + EFFORT_NAMES[lv] : '생각 깊이를 바꾸지 못했습니다');
    } else {
      openMenu(false);
      restartWith(agent, { effort: lv });
    }
  });

  /* ---------- News ----------
   * 오른쪽 큰 칸을 Claude | GPT | Gemini 세 칸으로 나눠 각 회사 공식 소식을 보여 준다.
   * 받는 때: 매일 오전 10시. 10시에 앱이 꺼져 있었으면 10시 이후 처음 열 때. 그리고 "최신 뉴스 가져오기" 버튼.
   * (오늘 10시 이후에 받은 기록이 없으면 받는다 → 위 두 경우를 한 규칙으로 처리) */
  let viewOn = null;   // 터미널 대신 보이는 화면: 'news' / 'gmail' / 'notion' / null
  let news = null;
  let newsBusy = false;
  const NEWS_SRC = ['claude', 'codex', 'gemini', 'meta', 'mistral', 'hf'];

  const VIEW_BTN = { news: 'ag-news', debate: 'ag-debate', gmail: 'wk-gmail', notion: 'wk-notion', mail: 'wk-mail', brain: 'ag-brain', rec: 'wk-rec', plan: 'ag-pl', multi: 'ag-multi' };
  function showView(name) {
    viewOn = name;
    document.body.classList.add('news-on');
    $('news-view').hidden = name !== 'news';
    $('debate-view').hidden = name !== 'debate';
    $('mail-view').hidden = name !== 'mail';
    $('brain-view').hidden = name !== 'brain';
    $('rec-view').hidden = name !== 'rec';
    $('plan-view').hidden = name !== 'plan';
    $('multi-view').hidden = name !== 'multi';
    document.body.classList.toggle('brain-on', name === 'brain');
    $('work-view').hidden = name !== 'gmail' && name !== 'notion';
    ORDER.forEach((a) => { const b = $('ag-' + a); b.classList.remove('on'); b.removeAttribute('aria-current'); });
    Object.entries(VIEW_BTN).forEach(([v, id]) => {
      $(id).classList.toggle('on', v === name);
      if (v === name) $(id).setAttribute('aria-current', 'true'); else $(id).removeAttribute('aria-current');
    });
    if (name !== 'brain') window.BrainView.close();
    if (name !== 'rec') window.RecView.close();
    if (name !== 'plan') window.PlanView.close();
    if (name !== 'multi') window.MultiView.close();
    if (name === 'news') renderNews(); else if (name === 'debate') openDebate(); else if (name === 'mail') openMail();
    else if (name === 'brain') window.BrainView.open(); else if (name === 'rec') window.RecView.open();
    else if (name === 'plan') window.PlanView.open(); else if (name === 'multi') window.MultiView.open(); else openWork(name);
  }
  function hideView() {
    if (!viewOn) return;
    viewOn = null;
    document.body.classList.remove('news-on');
    $('news-view').hidden = true;
    $('debate-view').hidden = true;
    $('mail-view').hidden = true;
    $('brain-view').hidden = true;
    $('rec-view').hidden = true;
    window.RecView.close();
    $('plan-view').hidden = true;
    window.PlanView.close();
    $('multi-view').hidden = true;
    window.MultiView.close();
    document.body.classList.remove('brain-on');
    window.BrainView.close();
    $('work-view').hidden = true;
    Object.values(VIEW_BTN).forEach((id) => { $(id).classList.remove('on'); $(id).removeAttribute('aria-current'); });
    const b = $('ag-' + active);
    b.classList.add('on');
    b.setAttribute('aria-current', 'true');
  }
  const showNews = () => showView('news');
  const hideNews = hideView;

  function newsDate(d) {
    if (!d) return '';
    const [y, m, day] = d.split('-').map(Number);
    const now = new Date();
    const t = new Date(y, m - 1, day);
    const diff = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - t) / 86400000);
    if (diff === 0) return '오늘';
    if (diff === 1) return '어제';
    return (y !== now.getFullYear() ? y + '년 ' : '') + m + '월 ' + day + '일';
  }

  // Python(News)이 붙인 분류. other(연구·제휴·정책 등)는 숨기고, 분류에 실패한 글(cat 없음)은 보인다
  const NEWS_CAT = { model: '🚀 모델', feature: '✨ 기능', incident: '⚠️ 장애' };
  const NEWS_SHOW = 10;
  function renderNews() {
    const at = news && news.fetched_at ? new Date(news.fetched_at * 1000) : null;
    $('news-when').textContent = newsBusy ? '가져와서 분류하고 한국어로 번역하는 중…'
      : at ? '마지막 업데이트: ' + newsDate(at.getFullYear() + '-' + (at.getMonth() + 1) + '-' + at.getDate()) + ' '
        + at.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' }) + ' · 매일 오전 10시 자동'
      : '매일 오전 10시에 자동으로 받습니다. 지금 보려면 버튼을 누르세요.';
    $('news-refresh').disabled = newsBusy;
    NEWS_SRC.forEach((k) => {
      const all = (news && news.items && news.items[k]) || [];
      const list = all.filter((it) => it.cat !== 'other').slice(0, NEWS_SHOW);
      const hidden = all.filter((it) => it.cat === 'other').length;
      const err = news && news.errors && news.errors[k];
      let html = '';
      if (err) html += `<li class="news-msg err">${esc(err)}${list.length ? ' · 이전에 받은 글을 보여 줍니다.' : ''}</li>`;
      if (!list.length && !err) html += `<li class="news-msg">${newsBusy ? '가져오는 중…' : all.length ? '알아 둘 만한 새 소식이 없습니다.' : '아직 받은 글이 없습니다.'}</li>`;
      list.forEach((it) => {
        html += `<li><a href="#" data-url="${esc(it.url)}" title="${esc(it.url)}"><span class="nd">${esc(newsDate(it.date))}${NEWS_CAT[it.cat] ? `<span class="new">${NEWS_CAT[it.cat]}</span>` : ''}</span><span class="nt">${esc(it.ko || it.title)}</span>${it.ko ? `<span class="no">${esc(it.title)}</span>` : ''}</a></li>`;
      });
      if (hidden) html += `<li class="news-msg">연구·제휴·정책 등 ${hidden}개는 숨겼습니다.</li>`;
      $('news-' + k).innerHTML = html;
    });
  }

  async function loadNews() {
    try { news = await api.news(); } catch (e) { /* 무시 */ }
    renderNews();
  }
  async function refreshNews() {
    if (!api || newsBusy) return;
    newsBusy = true;
    renderNews();
    try { news = await api.news_refresh(); } catch (e) { /* 무시 */ }
    newsBusy = false;
    renderNews();
  }
  function newsDue() {
    const ten = new Date();
    ten.setHours(10, 0, 0, 0);
    const last = news && news.fetched_at ? news.fetched_at * 1000 : 0;
    return Date.now() >= ten.getTime() && last < ten.getTime();
  }
  $('news-refresh').addEventListener('click', refreshNews);
  NEWS_SRC.map((k) => 'news-' + k).forEach((id) => $(id).addEventListener('click', (e) => {
    const a = e.target.closest('a[data-url]');
    if (!a) return;
    e.preventDefault();
    if (api) api.open_url(a.dataset.url);
  }));

  /* ---------- 메일 정리 (읽기 전용) ----------
   * Python(MailDigest)이 Gmail 계정 여러 개의 최근 메일을 할 일·일정·돈·채용·보안·숨김으로 나눠 준다.
   * 저장해 둔 결과를 먼저 보여 주고, 매일 오전 7시 이후 처음 켤 때(또는 화면을 처음 열 때) 새로 받는다. */
  let mail = null;
  let mailBusy = false;
  let mailTried = 0;   // 마지막으로 받아 본 때 (실패했을 때 1분마다 다시 부르지 않게)
  const MAIL_HOUR = 7;
  const MAIL_RETRY = 30 * 60000;
  const MAIL_COLS = ['todo', 'schedule', 'check', 'job', 'security', 'hide'];
  const ymdOf = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const todayYmd = () => ymdOf(new Date());
  const dDay = (ymd) => {
    const [y, m, d] = ymd.split('-').map(Number);
    const n = new Date();
    return Math.round((new Date(y, m - 1, d) - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 86400000);
  };
  const mdOf = (ymd) => { const [, m, d] = ymd.split('-').map(Number); return m + '월 ' + d + '일'; };
  const gotOf = (iso) => { const t = new Date(iso); return isNaN(t) ? '' : newsDate(ymdOf(t)); };
  const accOf = (a) => (a || '').split('@')[0];
  function dueText(it, word) {
    const n = dDay(it.due);
    const dd = n === 0 ? '오늘' : n < 0 ? (-n) + '일 지남' : 'D-' + n;
    return mdOf(it.due) + (it.time ? ' ' + it.time : '') + (word ? ' ' + word : '') + ' · ' + dd;
  }
  // 받은 지 얼마나 됐는지: 방금 / 35분 전 / 1시간 전 / 1일 4시간 전
  function agoText(iso) {
    const t = new Date(iso).getTime();
    if (isNaN(t)) return '';
    const m = Math.max(0, Math.floor((Date.now() - t) / 60000));
    if (m < 1) return '방금';
    if (m < 60) return m + '분 전';
    const h = Math.floor(m / 60);
    if (h < 24) return h + '시간 전';
    const d = Math.floor(h / 24), r = h % 24;
    return d + '일' + (r ? ' ' + r + '시간' : '') + ' 전';
  }
  function tickAgo() {
    document.querySelectorAll('.mail-col .ago[data-t]').forEach((el) => { el.textContent = agoText(el.dataset.t); });
  }
  function mailRow(url, d, t, o, opt = {}) {
    const ago = opt.date ? `<span class="ago" data-t="${esc(opt.date)}">${esc(agoText(opt.date))}</span>` : '';
    return `<li><a href="#" data-url="${esc(url)}"><span class="nd${opt.due ? ' due' : ''}">${ago}${esc(d)}</span>`
      + `<span class="nt${opt.plain ? ' plain' : ''}">${esc(t)}</span>${o ? `<span class="no">${esc(o)}</span>` : ''}</a></li>`;
  }
  function renderMail() {
    const at = mail && mail.fetched_at ? new Date(mail.fetched_at * 1000) : null;
    $('mail-when').textContent = mailBusy ? '메일을 가져와서 분류하는 중… (1~2분)'
      : at ? '마지막 업데이트: ' + newsDate(ymdOf(at)) + ' ' + at.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })
        + ' · 매일 오전 ' + MAIL_HOUR + '시 자동'
      : '아직 받지 않았습니다. 버튼을 누르면 가져옵니다.';
    $('mail-refresh').disabled = mailBusy;
    const errs = (mail && mail.errors) || [];
    const cut = (mail && mail.cut) || [];
    $('mail-err').hidden = !errs.length && !cut.length;
    $('mail-err').textContent = errs.length ? errs.join(' · ') + (at ? ' 이전에 받은 메일을 보여 줍니다.' : '')
      : cut.length ? `메일이 많아 오래된 메일 일부는 받지 못한 계정: ${cut.map(accOf).join(', ')}` : '';
    const all = (mail && mail.items) || [];
    const by = (c) => all.filter((it) => it.cat === c);
    const today = todayYmd();
    const soon = (it) => it.due && dDay(it.due) <= 3;
    const html = {};
    // 할 일: 마감 가까운 순, 마감 없는 것은 받은 순
    const todo = by('todo').sort((a, b) => (a.due || '9999') .localeCompare(b.due || '9999') || b.date.localeCompare(a.date));
    html.todo = todo.map((it) => mailRow(it.url, it.due ? dueText(it, '마감') : gotOf(it.date) + ' · ' + accOf(it.account),
      it.title, it.note, { due: soon(it), date: it.date }));
    // 일정: 지난 일정은 빼고 가까운 순
    const sch = by('schedule').filter((it) => !it.due || it.due >= today).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
    html.schedule = sch.map((it) => mailRow(it.url, it.due ? dueText(it) : gotOf(it.date), it.title, it.note,
      { due: soon(it), date: it.date }));
    // 확인 필요: 문의·심사 결과·결제처럼 직접 열어 봐야 하는 메일. 가장 최근 메일이 위로 (예전 "돈" 분류도 여기로)
    const check = all.filter((it) => it.cat === 'check' || it.cat === 'money').sort((a, b) => b.date.localeCompare(a.date));
    html.check = check.map((it) => mailRow(it.url, gotOf(it.date) + (it.amount ? ' · ' + it.amount : '') + ' · ' + accOf(it.account),
      it.title, it.note, { date: it.date }));
    // 채용: 메일 속 공고 가운데 조건에 맞는 것만. 같은 회사·직무는 한 번만, 마감 지난 공고는 뺀다
    const jobs = [];
    const seenJob = new Set();
    const shown = new Set();   // 채용 칸에 공고가 하나라도 보이는 메일
    by('job').forEach((it) => (it.jobs || []).forEach((j) => {
      const k = j.company + '|' + j.role;
      if (seenJob.has(k) || (j.deadline && j.deadline < today)) return;
      seenJob.add(k);
      shown.add(it);
      jobs.push({ ...j, url: it.url, date: it.date });
    }));
    jobs.sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999'));
    html.job = jobs.map((j) => mailRow(j.url, [j.place, j.deadline ? mdOf(j.deadline) + ' 마감' : ''].filter(Boolean).join(' · '),
      j.company.replace(/\(주\)|㈜|주식회사/g, '').trim() + ' · ' + j.role, '', { date: j.date }));
    const sec = by('security');
    html.security = sec.map((it) => mailRow(it.url, gotOf(it.date) + ' · ' + accOf(it.account), it.title, '', { date: it.date }));
    // 숨긴 메일: 보낸 사람별로 묶어 개수만
    const groups = new Map();
    // 보여 줄 공고가 없는 채용 메일도 사라지지 않게 여기에 센다
    const hidden = all.filter((it) => it.cat === 'hide' || (it.cat === 'job' && !shown.has(it)));
    hidden.forEach((it) => {
      const g = groups.get(it.from) || { n: 0, reason: it.cat === 'job' ? '채용 · 새로 보여 줄 공고 없음' : it.reason, url: it.url, date: it.date };
      g.n += 1;
      groups.set(it.from, g);
    });
    html.hide = [...groups.entries()].sort((a, b) => b[1].n - a[1].n)
      .map(([from, g]) => mailRow(g.url, (g.reason || '숨김') + ' · ' + g.n + '통', from, '', { plain: true, date: g.date }));
    const count = { todo: todo.length, schedule: sch.length, check: check.length, job: jobs.length ? '조건 맞는 ' + jobs.length + '개' : '',
      security: sec.length, hide: hidden.length };
    const empty = { todo: '해야 할 일이 없습니다.', schedule: '다가오는 일정이 없습니다.', check: '확인할 메일이 없습니다.',
      job: '조건(서울·신입·개발)에 맞는 공고가 없습니다.', security: '보안 알림이 없습니다.', hide: '숨긴 메일이 없습니다.' };
    MAIL_COLS.forEach((c) => {
      $('mc-' + c).textContent = count[c] || '';
      $('mail-' + c).innerHTML = html[c].length ? html[c].join('')
        : `<li class="news-msg">${mailBusy && !all.length ? '가져오는 중…' : all.length ? empty[c] : '아직 받은 메일이 없습니다.'}</li>`;
    });
  }
  async function loadMail() {
    try { mail = await api.mail(); } catch (e) { /* 무시 */ }
    renderMail();
  }
  async function refreshMail() {
    if (!api || mailBusy) return;
    mailBusy = true;
    mailTried = Date.now();
    renderMail();
    renderWork();
    try { mail = await api.mail_refresh(); } catch (e) { /* 무시 */ }
    mailBusy = false;
    renderMail();
    try { work.gmail = await api.work('gmail'); } catch (e) { /* 무시 */ }   // Gmail 화면도 같은 메일을 보여 준다
    renderWork();
  }
  function mailDue() {
    const t = new Date();
    t.setHours(MAIL_HOUR, 0, 0, 0);
    const last = mail && mail.fetched_at ? mail.fetched_at * 1000 : 0;
    return Date.now() >= t.getTime() && last < t.getTime() && Date.now() - mailTried >= MAIL_RETRY;
  }
  function openMail() {
    renderMail();
    if (!mail || !mail.fetched_at) refreshMail();
  }
  $('mail-refresh').addEventListener('click', refreshMail);
  MAIL_COLS.forEach((c) => $('mail-' + c).addEventListener('click', (e) => {
    const a = e.target.closest('a[data-url]');
    if (!a) return;
    e.preventDefault();
    if (api && a.dataset.url) api.open_url(a.dataset.url);
  }));

  /* ---------- 업무: Gmail, Notion (읽기 전용) ----------
   * Python이 claude -p(Haiku)로 이미 연결된 claude.ai 커넥터를 불러 목록을 받는다. 읽기 도구만 허용.
   * 앱을 켠 뒤 처음 열 때 한 번 새로 받고, 그 뒤로는 "새로고침" 버튼으로 받는다. 받은 목록은 저장돼 바로 보인다. */
  const WORK = {
    gmail: { name: 'Gmail', logo: 'img/gmail.png', size: 14, sub: '받은편지함 · 메일 정리가 받아 온 최근 2주 메일' },
    notion: { name: 'Notion', logo: 'img/notion.png', size: 16, sub: '최근에 본 페이지' },
    notion_private: { sub: '개인 페이지 (맨 위 페이지) · 누르면 안의 내용과 하위 페이지를 볼 수 있습니다' },
    notion_shared: { sub: '나에게 공유된 페이지' },
    notion_favorites: { sub: '즐겨찾기한 페이지' },
  };
  const NOTION_TABS = ['notion', 'notion_private', 'notion_shared', 'notion_favorites'];
  const work = {};
  const workBusy = {};
  const workFresh = {};   // 이번에 앱을 켠 뒤 받았는지
  let notionTab = 'notion';
  let notionSearch = null;   // { q, items, error, busy }
  let reader = null;         // Notion 페이지 읽기: { stack: [url...], page, busy, error }
  const isNotionUrl = (u) => /^https:\/\/(app\.notion\.com|www\.notion\.so|notion\.so)\//.test(u || '');

  function whenText(sec) {
    if (!sec) return '';
    const d = new Date(sec * 1000);
    return '마지막으로 받음: ' + d.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
  function mailTime(s) {
    const d = new Date(s);
    if (isNaN(d)) return s || '';
    const now = new Date();
    return d.toDateString() === now.toDateString()
      ? d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })
      : d.toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' });
  }
  function link(it, inner) {
    return it.url ? `<a href="#" data-url="${esc(it.url)}" title="${esc(it.url)}">${inner}</a>` : `<div class="nolink">${inner}</div>`;
  }

  /* Notion 본문 그리기: 먼저 모든 글자를 이스케이프하고, 허용한 태그만 속성 없이 되살린 뒤 마크다운을 바꾼다.
   * 링크는 href 없이 data-url로만 두고, 누르면 Notion 주소는 앱 안에서, 그 밖은 브라우저로 연다. */
  const NR_TAGS = { b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u', s: 's', del: 's', code: 'code', mark: 'mark', span: 'span',
    br: 'br', p: 'p', table: 'table', tr: 'tr', td: 'td', th: 'th', h: 'h4', h1: 'h3', h2: 'h4', h3: 'h5',
    toggle: 'div class="nr-tg"', details: 'div class="nr-tg"', summary: 'div class="nr-sum"', callout: 'div class="nr-co"',
    columns: 'div class="nr-cols"', column: 'div' };
  const NR_BLOCK = /^(<\/?(p|table|tr|td|th|h[3-5]|div[^>]*)>|<br>)+$/;
  function nrInline(t) {
    t = esc(t).replace(/&lt;(\/?)([a-z][a-z0-9-]*)(?:\s(?:[^&]|&quot;|&#39;|&amp;)*?)?\s*(\/?)&gt;/gi, (m, close, name, self) => {
      const tag = NR_TAGS[name.toLowerCase()];
      if (!tag) return '';                       // 모르는 태그는 지우고 안의 글자만 남긴다
      const base = tag.split(' ')[0];
      if (base === 'br') return '<br>';
      if (self) return base === 'p' ? '<br>' : '';  // <p /> 같은 빈 태그는 줄바꿈으로
      return close ? `</${base}>` : `<${tag}>`;
    });
    t = t.replace(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, (m, txt, url) =>
      `<a href="#" data-url="${url}" title="${url}" class="${isNotionUrl(url.replace(/&amp;/g, '&')) ? 'np' : ''}">${txt || url}</a>`);
    t = t.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
    return t.replace(/\\([\\`*_{}\[\]()#+\-.!|>~])/g, '$1');
  }
  function renderNotionMd(md) {
    const lines = String(md || '').split('\n');
    let html = '', para = [];
    const lists = [];   // 열린 목록: { tag, ind } — 들여쓰기로 하위 목록을 만든다
    const flushP = () => { if (para.length) { html += `<p>${para.join('<br>')}</p>`; para = []; } };
    const closeTo = (ind) => { while (lists.length && lists[lists.length - 1].ind > ind) html += `</li></${lists.pop().tag}>`; };
    const closeList = () => closeTo(-1);
    const indentOf = (raw) => { const m = raw.match(/^[\t ]*/)[0]; return m.replace(/\t/g, '  ').length; };
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      const line = raw.replace(/^\t+/, '').trimEnd();
      if (/^\s*```/.test(line)) {
        flushP(); closeList();
        const code = [];
        while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i]);
        html += `<pre>${esc(code.join('\n'))}</pre>`;
        continue;
      }
      if (/^\|.*\|$/.test(line.trim())) {   // 마크다운 표
        flushP(); closeList();
        const rows = [];
        for (; i < lines.length && /^\|.*\|\s*$/.test(lines[i].trim()); i++) rows.push(lines[i].trim());
        i--;
        html += '<table>' + rows.filter((r) => !/^\|[\s:|-]+\|$/.test(r)).map((r, n) =>
          '<tr>' + r.slice(1, -1).split('|').map((c) => `<${n ? 'td' : 'th'}>${nrInline(c.trim())}</${n ? 'td' : 'th'}>`).join('') + '</tr>').join('') + '</table>';
        continue;
      }
      if (!line.trim()) { flushP(); continue; }   // 빈 줄: 문단만 끝낸다 (목록은 다음 줄을 보고 정한다)
      let m;
      const ul = line.match(/^\s*[-*+]\s+(?:\[( |x)\]\s+)?(.*)$/);
      const ol = !ul && line.match(/^\s*(\d+)[.)]\s+(.*)$/);
      if (ul || ol) {
        flushP();
        const ind = indentOf(raw);
        const tag = ul ? 'ul' : 'ol';
        closeTo(ind);
        let top = lists[lists.length - 1];
        if (top && top.ind === ind && top.tag !== tag) { html += `</li></${lists.pop().tag}>`; top = lists[lists.length - 1]; }
        if (!top || top.ind < ind) {
          html += ol && ol[1] !== '1' ? `<ol start="${Number(ol[1])}">` : `<${tag}>`;
          lists.push({ tag, ind });
        } else {
          html += '</li>';
        }
        html += '<li>' + (ul ? (ul[1] !== undefined ? (ul[1] === 'x' ? '☑ ' : '☐ ') : '') + nrInline(ul[2]) : nrInline(ol[2]));
        continue;
      }
      if (lists.length && indentOf(raw) > 0) { html += '<br>' + nrInline(line.trim()); continue; }   // 목록 항목이 이어지는 줄
      closeList();
      if ((m = line.match(/^(#{1,4})\s+(.*)$/))) { flushP(); const lv = Math.min(m[1].length + 2, 5); html += `<h${lv}>${nrInline(m[2])}</h${lv}>`; continue; }
      if (/^(-{3,}|\*{3,})$/.test(line.trim())) { flushP(); html += '<hr>'; continue; }
      if ((m = line.match(/^>\s?(.*)$/))) { flushP(); html += `<blockquote>${nrInline(m[1])}</blockquote>`; continue; }
      const inl = nrInline(line.trim());
      if (!inl) continue;
      if (NR_BLOCK.test(inl)) { flushP(); html += inl; continue; }
      para.push(inl);
    }
    flushP(); closeList();
    return html;
  }

  function renderReader() {
    const box = $('work-reader');
    const r = reader;
    const back = r.stack.length > 1 ? '← 이전 페이지' : '← 목록으로';
    const p = r.page;
    let html = `<div class="nr-bar"><a href="#" id="nr-back">${back}</a><span class="nr-sp"></span>`
      + `<button type="button" class="btn" id="nr-reload"${r.busy ? ' disabled' : ''}>새로 읽기</button>`
      + `<button type="button" class="btn" id="nr-open">브라우저로 열기</button></div><div class="nr-body">`;
    if (r.busy) html += `<p class="news-msg">페이지를 읽는 중… (10~20초쯤 걸립니다)</p>`;
    else if (r.error) html += `<p class="news-msg err">${esc(r.error)}</p>`;
    else if (p) {
      html += `<h2 class="nr-title">${p.icon ? esc(p.icon) + ' ' : ''}${esc(p.title || '(제목 없음)')}</h2>`;
      if (p.edited) {
        const d = new Date(p.edited);
        if (!isNaN(d)) html += `<p class="muted small">마지막 편집: ${d.toLocaleString('ko-KR', { year: 'numeric', month: 'numeric', day: 'numeric' })}</p>`;
      }
      html += renderNotionMd(p.markdown) || '<p class="news-msg">내용이 없습니다.</p>';
    }
    box.innerHTML = html + '</div>';
    if (!r.busy) box.querySelector('.nr-body').scrollTop = 0;
  }

  async function openPage(url, fresh) {
    if (!api || !url) return;
    if (!reader) reader = { stack: [] };
    if (reader.stack[reader.stack.length - 1] !== url) reader.stack.push(url);
    Object.assign(reader, { page: null, busy: true, error: '' });
    renderWork();
    let r = { ok: false, error: '페이지를 읽지 못했습니다' };
    try { r = await api.notion_page(url, !!fresh); } catch (e) { /* 무시 */ }
    if (!reader || reader.stack[reader.stack.length - 1] !== url) return;   // 그 사이 다른 페이지로 갔으면 버린다
    Object.assign(reader, { busy: false, page: r.ok ? r : null, error: r.ok ? '' : (r.error || '페이지를 읽지 못했습니다') });
    renderWork();
  }

  function renderWork() {
    const kind = viewOn;
    if (kind !== 'gmail' && kind !== 'notion') return;
    const cfg = WORK[kind];
    $('work-title').textContent = cfg.name;
    $('work-logo').src = cfg.logo;
    $('work-logo').width = cfg.size; $('work-logo').height = cfg.size;
    $('work-search').hidden = kind !== 'notion';
    $('work-tabs').hidden = kind !== 'notion';
    const reading = kind === 'notion' && !!reader;
    $('work-items').hidden = reading;
    $('work-sub').hidden = reading;
    $('work-reader').hidden = !reading;
    const lk = kind === 'notion' ? notionTab : kind;   // 지금 보이는 목록
    $('work-tabs').querySelectorAll('button').forEach((b) => {
      const on = !notionSearch && b.dataset.kind === notionTab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const busy = (kind === 'gmail' ? mailBusy : workBusy[lk]) || (kind === 'notion' && notionSearch && notionSearch.busy);
    $('work-refresh').disabled = busy;
    const data = work[lk] || { items: [], fetched_at: 0, error: '' };
    $('work-when').textContent = busy ? (kind === 'gmail' ? '메일을 가져오는 중… (1~2분)' : '불러오는 중… (10~30초쯤 걸립니다)') : whenText(data.fetched_at);
    if (reading) { renderReader(); return; }

    let items = data.items || [];
    let err = data.error;
    let sub = WORK[lk].sub;
    if (kind === 'notion' && notionSearch) {
      items = notionSearch.items || [];
      err = notionSearch.error;
      sub = `검색 결과: “${esc(notionSearch.q)}” · <a href="#" id="search-clear">목록으로 돌아가기</a>`;
    } else if (kind === 'notion' && items.length) {
      sub += ` · ${items.length}개`;
    }
    $('work-sub').innerHTML = kind === 'notion' && notionSearch ? sub : esc(sub);
    let html = '';
    if (err) html += `<li class="news-msg err">${esc(err)}${items.length ? ' · 이전에 받은 목록을 보여 줍니다.' : ''}</li>`;
    if (!items.length && !err) html += `<li class="news-msg">${busy ? '불러오는 중…' : (data.fetched_at || notionSearch ? '항목이 없습니다.' : '아직 받지 않았습니다. 새로고침을 누르세요.')}</li>`;
    items.forEach((it) => {
      if (kind === 'gmail') {
        html += `<li class="${it.unread ? 'unread' : ''}">${link(it, `<span class="mail-h"><span class="mail-from">${esc(it.from || '(보낸 사람 없음)')}</span><span class="nd">${esc(mailTime(it.date))}</span></span><span class="nt">${esc(it.subject || '(제목 없음)')}</span>${it.snippet ? `<span class="no">${esc(it.snippet)}</span>` : ''}`)}</li>`;
      } else {
        html += `<li>${link(it, `<span class="nt">${it.icon ? esc(it.icon) + ' ' : ''}${esc(it.title || '(제목 없음)')}</span>${it.where ? `<span class="no">${esc(it.where)}</span>` : ''}`)}</li>`;
      }
    });
    $('work-items').innerHTML = html;
    const c = $('search-clear');
    if (c) c.addEventListener('click', (e) => { e.preventDefault(); notionSearch = null; $('work-q').value = ''; renderWork(); });
  }

  async function openWork(kind) {
    const lk = kind === 'notion' ? notionTab : kind;
    if (!work[lk] && api) { try { work[lk] = await api.work(lk); } catch (e) { /* 무시 */ } }
    renderWork();
    if (kind === 'gmail') { if (work.gmail && !work.gmail.fetched_at) refreshMail(); return; }   // 받은 때는 메일 정리를 따른다
    if (!workFresh[lk]) refreshWork(lk);
  }
  async function refreshWork(kind) {
    if (!api || workBusy[kind]) return;
    workFresh[kind] = true;
    workBusy[kind] = true;
    renderWork();
    try { work[kind] = await api.work_refresh(kind); } catch (e) { /* 무시 */ }
    workBusy[kind] = false;
    renderWork();
  }
  $('work-refresh').addEventListener('click', () => {
    if (viewOn === 'notion' && reader) { const u = reader.stack[reader.stack.length - 1]; if (u && !reader.busy) openPage(u, true); return; }
    if (viewOn === 'notion' && notionSearch) { runNotionSearch(notionSearch.q); return; }
    if (viewOn === 'gmail') refreshMail();
    if (viewOn === 'notion') refreshWork(notionTab);
  });
  $('work-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-kind]');
    if (!b) return;
    notionTab = b.dataset.kind;
    notionSearch = null; reader = null; $('work-q').value = '';
    openWork('notion');
  });
  async function runNotionSearch(q) {
    q = (q || '').trim();
    if (!q) { notionSearch = null; renderWork(); return; }
    if (!api) return;
    reader = null;
    notionSearch = { q, items: [], error: '', busy: true };
    renderWork();
    let r = { items: [], error: '검색하지 못했습니다' };
    try { r = await api.notion_search(q); } catch (e) { /* 무시 */ }
    if (!notionSearch || notionSearch.q !== q) return;   // 그 사이 다른 검색을 했으면 버린다
    notionSearch = { q, items: r.items || [], error: r.error || '', busy: false };
    renderWork();
  }
  $('work-search').addEventListener('submit', (e) => { e.preventDefault(); runNotionSearch($('work-q').value); });
  $('work-items').addEventListener('click', (e) => {
    const a = e.target.closest('a[data-url]');
    if (!a) return;
    e.preventDefault();
    if (viewOn === 'notion' && isNotionUrl(a.dataset.url)) { reader = null; openPage(a.dataset.url); return; }
    if (api) api.open_url(a.dataset.url);
  });
  $('work-reader').addEventListener('click', (e) => {
    if (!reader) return;
    const t = e.target;
    if (t.closest('#nr-back')) {
      e.preventDefault();
      reader.stack.pop();
      const prev = reader.stack[reader.stack.length - 1];
      if (prev) openPage(prev); else { reader = null; renderWork(); }
      return;
    }
    if (t.closest('#nr-reload')) { const u = reader.stack[reader.stack.length - 1]; if (u) openPage(u, true); return; }
    if (t.closest('#nr-open')) { const u = (reader.page && reader.page.url) || reader.stack[reader.stack.length - 1]; if (u && api) api.open_url(u); return; }
    const a = t.closest('a[data-url]');
    if (!a) return;
    e.preventDefault();
    if (isNotionUrl(a.dataset.url)) openPage(a.dataset.url);
    else if (api) api.open_url(a.dataset.url);
  });

  /* ---------- 읽기 모드 ----------
   * 터미널은 줄 단위로만 움직여 스크롤이 끊겨 보인다. 그래서 Claude 대화 기록 파일을 읽어 웹 글처럼 그려
   * 브라우저의 보통 스크롤(픽셀 단위)로 읽게 한다. 입력은 터미널에서 한다. 1초마다 새로 붙은 부분만 받는다. */
  let txOn = false;
  let tx = null;   // { sid, offset, items, lastRole, busy }
  function txRender(items, append) {
    const box = $('tx');
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    let html = '';
    items.forEach((it) => {
      if (it.role === 'user') {
        html += `<div class="tx-u">${esc(it.text)}</div>`;
      } else if (it.kind === 'tool') {
        html += `<div class="tx-tool">${esc(it.text)}</div>`;
      } else {
        html += `<div class="tx-a">${renderNotionMd(it.text)}</div>`;
      }
    });
    if (append) box.insertAdjacentHTML('beforeend', html); else box.innerHTML = html;
    if (!append || nearBottom) box.scrollTop = box.scrollHeight;
  }
  async function txPoll() {
    if (!txOn || !api || tx.busy) return;
    const sid = S.claude.currentId;
    if (!sid) { $('tx').innerHTML = '<p class="news-msg">아직 대화 기록이 없습니다. 첫 질문을 보내면 보입니다.</p>'; return; }
    if (tx.sid !== sid) Object.assign(tx, { sid, offset: 0, count: 0 });
    tx.busy = true;
    let r = null;
    try { r = await api.transcript(sid, tx.offset); } catch (e) { /* 무시 */ }
    tx.busy = false;
    if (!txOn || tx.sid !== sid || !r) return;
    if (!r.ok) { if (!tx.count) $('tx').innerHTML = `<p class="news-msg">${esc(r.error)}</p>`; return; }
    const first = tx.offset === 0 || r.reset;
    tx.offset = r.offset;
    if (!r.items.length) { if (first && !tx.count) $('tx').innerHTML = '<p class="news-msg">아직 보여 줄 대화가 없습니다.</p>'; return; }
    txRender(r.items, !first && tx.count > 0);
    tx.count = (first ? 0 : tx.count) + r.items.length;
  }
  function openTx() {
    if (active !== 'claude') return;
    txOn = true;
    tx = { sid: null, offset: 0, count: 0, busy: false };
    $('tx').innerHTML = '<p class="news-msg">불러오는 중…</p>';
    $('tx').hidden = false;
    $('read-mode').textContent = '터미널로 돌아가기';
    $('read-mode').classList.add('on');
    $('tx').focus();
    txPoll();
    tx.timer = setInterval(txPoll, 1000);
  }
  function closeTx() {
    txOn = false;
    if (tx) clearInterval(tx.timer);
    tx = null;
    $('tx').hidden = true;
    $('tx').innerHTML = '';
    $('read-mode').textContent = '읽기 모드';
    $('read-mode').classList.remove('on');
    if (S[active] && S[active].term) S[active].term.focus();
  }
  $('read-mode').addEventListener('click', () => (txOn ? closeTx() : openTx()));
  $('tx').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closeTx(); } });
  $('tx').addEventListener('click', (e) => {
    const a = e.target.closest('a[data-url]');
    if (!a) return;
    e.preventDefault();   // 대화 속 링크는 앱이 아는 주소가 아니라서 열지 않는다 (복사해서 쓰기)
  });

  /* ---------- 시작 ---------- */
  ORDER.forEach((a) => {
    S[a] = { started: false, ended: false, history: [], now: { kind: 'off', text: '아직 시작하지 않았습니다' }, busySince: 0, opts: {} };
    Object.assign(S[a], makeTerm(a));
  });
  document.body.dataset.agent = active;
  S.claude.now = { kind: 'off', text: 'Claude 시작하는 중…' };
  renderAll();


  /* ---------- 토론 ----------
   * Claude·GPT·Gemini가 같이 토론해 기획서·디자인을 만든다. 실제 실행은 Python(Debate)이 하고,
   * 화면은 토론 파일을 1.5초마다 다시 읽어 말풍선을 그린다.
   * 기획서·디자인 모드일 때만 브레인 취향 파일을 넣는다(자료조사는 안 넣음 → 토큰 절약). */
  const DB_NAMES = { claude: 'Claude', codex: 'GPT', gemini: 'Gemini' };
  const DB_LOGO = {
    claude: '<img src="img/claude.png" alt="" width="22" height="22" style="border-radius:5px">',
    codex: '<img src="img/gpt.png" alt="" width="15" height="15">',
    gemini: '<img src="img/gemini.svg" alt="" width="15" height="15">',
  };
  const DB_MODES = { research: '자료조사', plan: '기획서', design: '디자인' };
  const DB_KIND = { answer: '1라운드', review: '디자인 검토', final: '합의안', design: '디자인' };
  let db = null;            // 지금 보는 토론 (id가 없으면 아직 안 보낸 새 대화)
  let dbModels = null;      // 고를 수 있는 모델 목록
  let dbMode = localStorage.getItem('db.mode') || 'research';   // 지금 탭: 대화는 탭마다 따로
  let dbPoll = null;
  let dbSending = false;
  let dbAct = 'debate';     // 보내는 방식: 토론 / 바로 실행(Claude 탭)
  let dbList = [];          // 모든 탭의 대화 목록
  const dbPref = () => { try { return JSON.parse(localStorage.getItem('db.pref') || '{}'); } catch (e) { return {}; } };
  const dbSavePref = (p) => localStorage.setItem('db.pref', JSON.stringify(p));
  const dbDraft = () => ({ id: null, title: '새 대화', mode: dbMode, msgs: [], queue: [], cands: [], busy: '' });

  async function openDebate() {
    if (!api) return;
    await loadDbModels();
    // Gemini 목록은 agy가 몇 초 걸려 받아 온다 → 아직 비어 있으면 잠시 뒤 한 번 더
    if (dbModels.gemini.length <= 1 && dbModels.gemini_login !== false) setTimeout(loadDbModels, 8000);
    await refreshDbList();
    if (!db || db.mode !== dbMode) await pickForMode();
    else if (db.id) await loadDebate(db.id);
    renderDebate();
    setTimeout(() => $('db-input').focus(), 0);
  }
  // 이 탭에서 마지막으로 보던 대화 → 없으면 이 탭의 가장 최근 대화 → 없으면 새 대화
  async function pickForMode() {
    const mine = dbList.filter((x) => x.mode === dbMode);
    const last = localStorage.getItem('db.last.' + dbMode);
    const pick = mine.find((x) => x.id === last) || mine[0];
    if (pick) await loadDebate(pick.id); else db = dbDraft();
  }
  async function loadDebate(id) {
    const r = await api.debate_get(id);
    if (r && r.ok) {
      db = r;
      if (!DB_MODES[db.mode]) db.mode = 'research';
      localStorage.setItem('db.last.' + db.mode, id);
    }
  }
  async function refreshDbList() {
    try { dbList = await api.debate_list(); } catch (e) { dbList = []; }
    renderHist();
  }
  function dbAgo(t) {
    const s = Math.max(0, Date.now() / 1000 - (t || 0));
    if (s < 60) return '방금';
    if (s < 3600) return Math.floor(s / 60) + '분 전';
    if (s < 86400) return Math.floor(s / 3600) + '시간 전';
    return Math.floor(s / 86400) + '일 전';
  }
  // 오른쪽: 지금 탭의 지난 대화
  function renderHist() {
    $('db-hist-t').textContent = DB_MODES[dbMode] + ' 대화';
    const mine = dbList.filter((x) => x.mode === dbMode);
    $('db-hist-list').innerHTML = mine.length ? mine.map((x) => {
      const on = db && db.id === x.id;
      return `<button type="button" class="db-hist-it${on ? ' on' : ''}" data-id="${esc(x.id)}"${on ? ' aria-current="true"' : ''}>`
        + `<span class="t">${esc(x.title)}</span>`
        + `<span class="m">${x.busy ? '<i class="db-dot" aria-hidden="true"></i>진행 중 · ' : ''}${esc(dbAgo(x.updated))}</span></button>`;
    }).join('') : '<p class="muted small db-hist-empty">아직 대화가 없어요</p>';
    const anyBusy = dbList.some((x) => x.busy);
    $('ag-debate-st').textContent = anyBusy ? '진행 중' : '';
  }

  async function loadDbModels() {
    try { dbModels = await api.debate_models(); } catch (e) { dbModels = dbModels || { claude: [], codex: [], gemini: [], default: {} }; }
    renderDbModels();
    $('db-gem-note').hidden = dbModels.gemini_login !== false;
  }

  function fillSelect(sel, items, value) {
    sel.innerHTML = items.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('');
    if (items.some((m) => m.id === value)) sel.value = value;
    if (sel._sync) sel._sync();
  }

  /* 모델 고르기 메뉴: macOS 기본 select는 목록이 칸 위에 겹쳐 뜬다 → 칸 바로 아래로 펼쳐지는 메뉴로 바꾼다.
     값은 원래 select에 그대로 두고(숨김), 버튼과 목록만 새로 그린다. */
  function dbDrop(sel) {
    const wrap = document.createElement('span');
    wrap.className = 'dd';
    sel.parentNode.insertBefore(wrap, sel);
    wrap.appendChild(sel);
    sel.hidden = true;
    sel.tabIndex = -1;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dd-btn';
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-label', sel.getAttribute('aria-label') || '');
    const list = document.createElement('div');
    list.className = 'dd-list';
    list.setAttribute('role', 'listbox');
    list.hidden = true;
    wrap.append(btn, list);
    const chev = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
    sel._sync = () => { const o = sel.options[sel.selectedIndex]; btn.innerHTML = `<span>${esc(o ? o.textContent : '')}</span>${chev}`; };
    const close = (focus) => { list.hidden = true; btn.setAttribute('aria-expanded', 'false'); if (focus) btn.focus(); };
    const open = () => {
      document.querySelectorAll('.dd-list').forEach((l) => { if (l !== list) l.hidden = true; });
      list.innerHTML = [...sel.options].map((o, i) => `<button type="button" role="option" class="dd-opt${i === sel.selectedIndex ? ' on' : ''}" aria-selected="${i === sel.selectedIndex}" data-i="${i}">${esc(o.textContent)}</button>`).join('');
      list.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      const cur = list.querySelector('.on') || list.firstElementChild;
      if (cur) { cur.focus(); cur.scrollIntoView({ block: 'nearest' }); }
    };
    btn.addEventListener('click', () => (list.hidden ? open() : close()));
    btn.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(); } });
    list.addEventListener('click', (e) => {
      const b = e.target.closest('[data-i]');
      if (!b) return;
      sel.selectedIndex = Number(b.dataset.i);
      sel._sync();
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      close(true);
    });
    list.addEventListener('keydown', (e) => {
      const items = [...list.children];
      const i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); (items[i + 1] || items[0]).focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); (items[i - 1] || items[items.length - 1]).focus(); }
      else if (e.key === 'Escape' || e.key === 'Tab') { close(e.key === 'Escape'); }
    });
    document.addEventListener('click', (e) => { if (!wrap.contains(e.target)) close(); });
    sel._sync();
  }
  document.querySelectorAll('#db-models select').forEach(dbDrop);

  function renderDbModels() {
    const p = dbPref();
    const def = dbModels.default || {};
    document.querySelectorAll('#db-models select[data-agent]').forEach((sel) => {
      const a = sel.dataset.agent;
      fillSelect(sel, dbModels[a] || [], (p.models || {})[a] ?? def[a] ?? '');
    });
    const w = p.writer || { agent: 'claude', model: def.claude };
    $('db-w-agent').value = w.agent;
    $('db-w-agent')._sync();
    fillSelect($('db-w-model'), dbModels[w.agent] || [], w.model);
  }

  function dbChoice() {
    const models = {};
    document.querySelectorAll('#db-models select[data-agent]').forEach((sel) => { models[sel.dataset.agent] = sel.value; });
    const writer = { agent: $('db-w-agent').value, model: $('db-w-model').value };
    return { models, writer };
  }

  $('db-models').addEventListener('change', (e) => {
    if (e.target.id === 'db-w-agent') {
      const a = e.target.value;
      fillSelect($('db-w-model'), dbModels[a] || [], (dbPref().models || {})[a] || (dbModels.default || {})[a] || '');
    }
    dbSavePref(dbChoice());
  });

  // 탭을 누르면 그 탭 전용 대화로 바뀐다 (다른 탭에서 도는 토론은 뒤에서 계속 돈다)
  $('db-modes').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-mode]');
    if (!b || b.dataset.mode === dbMode) return;
    dbMode = b.dataset.mode;
    localStorage.setItem('db.mode', dbMode);
    await refreshDbList();
    await pickForMode();
    renderDebate();
    $('db-input').focus();
  });
  $('db-new').addEventListener('click', () => {
    db = dbDraft();
    renderHist();
    renderDebate();
    $('db-input').focus();
  });
  $('db-hist-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-id]');
    if (!b) return;
    await loadDebate(b.dataset.id);
    renderHist();
    renderDebate();
    $('db-input').focus();
  });

  async function renderDbHead() {
    document.querySelectorAll('#db-modes button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === dbMode)));
    const on = dbMode !== 'research';
    const t = on ? await api.debate_taste(dbMode) : null;
    const badge = $('db-badge');
    badge.classList.toggle('on', on);
    badge.textContent = on ? '취향 적용 · ' + (t.file || '') : '취향 안 읽음 · 토큰 절약';
    $('db-writer-l').textContent = dbMode === 'design' ? '최종 디자인' : '최종 정리';
    // 오른쪽: 지금 모드의 취향 파일 (자료조사면 기획서 취향을 '안 읽음'으로 보여 줌)
    const show = t || await api.debate_taste('plan');
    $('db-taste-file').textContent = show.file || '취향 파일';
    $('db-taste-tag').textContent = on ? '이번 토론에 적용' : '안 읽음';
    $('db-taste-tag').classList.toggle('on', on);
    $('db-taste-body').innerHTML = show.text
      ? esc(show.text).replace(/^(#{2,3} .*)$/gm, '<span class="h">$1</span>')
      : '<span class="muted">' + esc(show.error || '아직 없음') + '</span>';
  }

  function dbBubble(m) {
    if (m.who === 'system') {
      if (m.kind === 'run') return `<div class="db-note run"><span>${esc(m.text)}</span><button type="button" class="btn" data-goclaude="1">Claude 탭 보기</button></div>`;
      if (m.kind === 'switch' || m.kind === 'note') return `<div class="db-note"><span>${esc(m.text)}</span></div>`;
      return `<div class="db-msg error"><div class="db-bub">${esc(m.text)}</div></div>`;
    }
    if (m.who === 'user') {
      const imgs = (m.images || []).map((n) => {
        const src = dbImgCache[db.id + '/' + n];
        return `<img class="db-img" data-img="${esc(n)}" alt="첨부 이미지 ${esc(n)}"${src ? ` src="${src}"` : ''}>`;
      }).join('');
      const head = m.kind === 'feedback' ? '<b>평가</b>\n' : m.kind === 'run' ? '<b>바로 실행</b>\n' : m.kind === 'queued' ? '<b>대기 중</b> · 지금 토론이 끝나면 이어서 보내요 (Esc로 빼기)\n' : '';
      return `<div class="db-msg user${m.kind === 'feedback' ? ' feedback' : ''}${m.kind === 'run' ? ' run' : ''}${m.kind === 'queued' ? ' queued' : ''}"><div class="db-bub">`
        + (imgs ? `<div class="db-imgs">${imgs}</div>` : '')
        + `${head}${esc(m.text)}</div></div>`;
    }
    const name = DB_NAMES[m.who] || m.who;
    let label = m.kind === 'rebut' ? '2라운드' : (DB_KIND[m.kind] || '');
    if (m.kind === 'design') label = '디자인 v' + (m.ver || 1) + (m.final ? ' · 최종' : '');
    const tag = m.tag ? ` <span class="db-tagc ${esc(m.tag)}">${esc(m.tag)}</span>` : '';
    const model = m.model ? ` <small>${esc(m.model)}</small>` : '';
    let body = m.kind === 'error' ? esc(m.text) : renderNotionMd(m.text || '');
    if (m.kind === 'design' && m.file) {
      body += `<div class="db-open"><button type="button" class="btn primary" data-open="${esc(m.file)}">브라우저에서 열기</button>`
        + `<span class="muted">이 맥에서만 열리는 링크 · ${esc(m.file)}</span></div>`;
    }
    const cls = ['db-msg', m.who, m.kind].join(' ');
    return `<div class="${cls}"><span class="av" aria-hidden="true">${DB_LOGO[m.who] || ''}</span>`
      + `<div class="db-bub"><div class="who">${esc(name)} · ${esc(label)}${tag}${model}</div>${body}</div></div>`;
  }

  function renderDebate() {
    if (!db) return;
    $('db-title').textContent = db.title || '새 대화';
    const busy = db.busy || '';
    $('db-sub').textContent = 'Claude · GPT · Gemini · ' + DB_MODES[db.mode || dbMode] + ' 대화';
    const log = $('db-log');
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    const queued = (db.queue || []).map((q) => ({ who: 'user', kind: 'queued', text: q.text, images: q.images }));
    const all = (db.msgs || []).concat(queued);
    log.innerHTML = all.length ? all.map(dbBubble).join('')
      : '<p class="db-empty">자료를 붙여 넣거나 요청을 적으면 Claude, GPT, Gemini가 각자 답하고(1라운드), '
        + '서로 반박·보충한 뒤(2라운드), 고른 AI가 최종 정리를 씁니다.<br>디자인 모드에서는 최종 담당이 HTML로 그리고 나머지 둘이 검토해요.</p>';
    if (atBottom || dbSending) log.scrollTop = log.scrollHeight;
    fillDbImgs();
    const st = $('db-stage');
    st.textContent = busy ? busy + ' · Esc로 취소' : '';
    st.classList.toggle('db-stage-on', !!busy);
    $('db-send').textContent = busy && dbAct === 'debate' ? '대기열에 넣기' : '보내기';
    // 평가 칸과 취향 후보
    const ev = db.eval && db.eval.open;
    $('db-eval').hidden = !ev || !!busy;
    $('db-cands').innerHTML = (db.cands || []).map((c) => {
      const meta = [c.kind, c.scope, c.area, c.action].map((x) => `<span>${esc(x)}</span>`).join('');
      const target = c.target ? `<span class="why">기존: ${esc(c.target)}</span>` : '';
      let foot = '';
      if (c.state === 'open') foot = `<div class="db-row"><button type="button" class="btn primary" data-ok="${esc(c.id)}">승인</button><button type="button" class="btn" data-no="${esc(c.id)}">보류</button></div>`;
      else if (c.state === 'note') foot = '<span class="done no">이번만 → 저장하지 않아요 (이번 결과 수정에만)</span>';
      else if (c.state === 'ok') foot = '<span class="done">승인됨 · 브레인에 저장하고 커밋했어요</span>';
      else if (c.state === 'err') foot = `<span class="done err">저장 못 함: ${esc(c.error || '')}</span>`;
      else foot = '<span class="done no">보류됨</span>';
      return `<div class="card db-cand"><div class="meta">${meta}</div><span>${esc(c.text || '(삭제)')}</span>${target}<span class="why">근거: ${esc(c.why || '')}</span>${foot}</div>`;
    }).join('');
    if ((db.cands || []).length) $('db-cands').insertAdjacentHTML('afterbegin', '<b style="font-size:13px">새 취향 후보</b>');
    renderDbHead();
    clearInterval(dbPoll);
    if (busy) dbPoll = setInterval(pollDebate, 1500);
  }

  async function pollDebate() {
    if (!db || viewOn !== 'debate') { clearInterval(dbPoll); return; }
    if (!db.id) { clearInterval(dbPoll); return; }
    const key = () => db.msgs.length + '|' + db.busy + '|' + (db.cands || []).length + '|' + (db.queue || []).length;
    const before = key();
    const was = db.id;
    await loadDebate(db.id);
    if (db.id !== was) return;
    const after = key();
    if (before !== after) renderDebate();
    if (!db.busy) { clearInterval(dbPoll); await refreshDbList(); }
  }

  /* ---- 이미지 첨부: ⌘V 붙여넣기, 끌어다 놓기, 버튼 ---- */
  const dbImgCache = {};   // "토론id/img-1.png" → data URL (대화창에 다시 그릴 때 또 받지 않게)
  let dbAtt = [];          // 보낼 이미지 data URL
  const DB_IMG_MAX = 4;
  const DB_IMG_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

  // 큰 이미지는 긴 변 1600px로 줄여 JPEG로 (AI마다 크기 제한이 있고, 앱 안에서 주고받기도 가볍게)
  function dbShrink(file) {
    return new Promise((resolve) => {
      const rd = new FileReader();
      rd.onload = () => {
        const url = rd.result;
        if (file.type === 'image/gif' || file.size < 1.5 * 1024 * 1024) {
          const im0 = new Image();
          im0.onload = () => resolve(Math.max(im0.width, im0.height) <= 1600 || file.type === 'image/gif' ? url : shrink(im0));
          im0.onerror = () => resolve(null);
          im0.src = url;
          return;
        }
        const im = new Image();
        im.onload = () => resolve(shrink(im));
        im.onerror = () => resolve(null);
        im.src = url;
      };
      rd.onerror = () => resolve(null);
      rd.readAsDataURL(file);
    });
    function shrink(im) {
      const k = Math.min(1, 1600 / Math.max(im.width, im.height));
      const c = document.createElement('canvas');
      c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);   // 투명 부분은 흰색으로
      g.drawImage(im, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.9);
    }
  }

  async function dbAddFiles(files) {
    const list = [...files].filter((f) => DB_IMG_TYPES.includes(f.type));
    if (!list.length) return false;
    for (const f of list) {
      if (dbAtt.length >= DB_IMG_MAX) { $('db-stage').textContent = `이미지는 한 번에 ${DB_IMG_MAX}장까지 보낼 수 있습니다`; break; }
      if (f.size > 20 * 1024 * 1024) { $('db-stage').textContent = '너무 큰 이미지는 뺐습니다 (20MB 넘음)'; continue; }
      const url = await dbShrink(f);
      if (url) dbAtt.push(url);
    }
    renderDbAtt();
    return true;
  }

  function renderDbAtt() {
    const box = $('db-att');
    box.hidden = !dbAtt.length;
    box.innerHTML = dbAtt.map((u, i) => `<span class="db-att-it"><img src="${u}" alt="첨부 ${i + 1}">`
      + `<button type="button" data-del="${i}" aria-label="첨부 ${i + 1} 빼기">×</button></span>`).join('');
  }
  $('db-att').addEventListener('click', (e) => {
    const b = e.target.closest('[data-del]');
    if (!b) return;
    dbAtt.splice(Number(b.dataset.del), 1);
    renderDbAtt();
    $('db-input').focus();
  });
  $('db-clip').addEventListener('click', () => $('db-file').click());
  $('db-file').addEventListener('change', async (e) => { await dbAddFiles(e.target.files); e.target.value = ''; $('db-input').focus(); });
  $('db-input').addEventListener('paste', async (e) => {
    const files = [...(e.clipboardData ? e.clipboardData.files : [])];
    if (files.some((f) => DB_IMG_TYPES.includes(f.type))) { e.preventDefault(); await dbAddFiles(files); }
  });
  $('db-form').addEventListener('dragover', (e) => { e.preventDefault(); $('db-form').classList.add('drop'); });
  $('db-form').addEventListener('dragleave', () => $('db-form').classList.remove('drop'));
  $('db-form').addEventListener('drop', async (e) => {
    e.preventDefault();
    $('db-form').classList.remove('drop');
    if (e.dataTransfer) await dbAddFiles(e.dataTransfer.files);
  });

  // 대화창의 첨부 이미지는 Python에서 받아 채운다 (한 번 받은 것은 기억)
  async function fillDbImgs() {
    if (!db) return;
    for (const im of document.querySelectorAll('#db-log img[data-img]:not([src])')) {
      const key = db.id + '/' + im.dataset.img;
      if (!dbImgCache[key]) {
        try { dbImgCache[key] = await api.debate_image(db.id, im.dataset.img) || ''; } catch (e) { dbImgCache[key] = ''; }
      }
      if (dbImgCache[key]) im.src = dbImgCache[key];
    }
  }

  async function ensureDebate() {
    if (db && db.id) return true;
    const r = await api.debate_new(dbMode);
    if (!r || !r.ok) { $('db-stage').textContent = (r && r.error) || '대화를 만들지 못했습니다'; return false; }
    db = r;
    localStorage.setItem('db.last.' + dbMode, db.id);
    return true;
  }

  async function sendDebate() {
    const text = $('db-input').value.trim();
    if ((!text && !dbAtt.length) || !db || dbSending) return;
    if (dbAct === 'run') { runInClaude(text); return; }
    dbSending = true;
    try {
      if (!(await ensureDebate())) return;
      const { models, writer } = dbChoice();
      $('db-stage').textContent = dbAtt.length ? '이미지 보내는 중…' : '';
      const r = await api.debate_send(db.id, text, db.mode, models, writer, dbAtt);
      if (!r.ok) { $('db-stage').textContent = r.error || '보내지 못했습니다'; return; }
      $('db-input').value = '';
      $('db-hint').hidden = true;
      dbAtt = [];
      renderDbAtt();
      await loadDebate(db.id);
      renderDebate();
      await refreshDbList();
    } finally {
      dbSending = false;
    }
  }

  // Esc: 대기 중인 메시지가 있으면 마지막 것을 빼고, 없으면 지금 회차를 멈추고 보낸 글·이미지를 입력칸에 되돌린다
  async function cancelDebate() {
    if (!db || !db.id || (!db.busy && !(db.queue || []).length)) return;
    const r = await api.debate_cancel(db.id);
    if (!r || !r.ok) { $('db-stage').textContent = (r && r.error) || '되돌리지 못했습니다'; return; }
    const cur = $('db-input').value;
    $('db-input').value = r.text + (cur.trim() ? '\n' + cur : '');
    dbAtt = (r.images || []).concat(dbAtt).slice(0, DB_IMG_MAX);
    renderDbAtt();
    await loadDebate(db.id);
    renderDebate();
    await refreshDbList();
    $('db-stage').textContent = r.from === 'queue' ? '대기 중이던 메시지를 입력칸으로 되돌렸어요' : '토론을 멈추고 보낸 메시지를 입력칸으로 되돌렸어요';
    const ta = $('db-input');
    ta.focus();
    ta.setSelectionRange(r.text.length, r.text.length);
  }

  // 바로 실행: 토론 없이 Claude 탭(진짜 Claude Code)에 넘긴다. 파일 수정은 Claude 탭에서 승인받는다.
  async function runInClaude(text) {
    if (!text) { $('db-stage').textContent = '바로 실행은 글로 요청을 적어 주세요'; return; }
    if (S.claude.started && !S.claude.ended && claudeAsking()) { $('db-stage').textContent = 'Claude 탭이 확인을 기다리고 있습니다. 먼저 답한 뒤 다시 눌러 주세요'; return; }
    dbSending = true;
    try {
      if (!(await ensureDebate())) return;
      const r = await api.debate_run(db.id, text);
      if (!r || !r.ok) { $('db-stage').textContent = (r && r.error) || '넘기지 못했습니다'; return; }
      $('db-input').value = '';
      $('db-hint').hidden = true;
      setDbAct('debate');
      await loadDebate(db.id);
      renderDebate();
      await refreshDbList();
      if (!(await pasteToClaude(r.brief))) {
        $('db-input').value = text;
        $('db-stage').textContent = 'Claude를 켜지 못해 넘기지 못했습니다. 요청은 입력칸에 되돌렸습니다';
      }
    } finally {
      dbSending = false;
    }
  }
  async function pasteToClaude(brief) {
    const ended = S.claude.started && S.claude.ended, fresh = !S.claude.started || ended;
    $('ag-claude').click();   // Claude 탭으로 (꺼져 있으면 켠다)
    if (ended && !(await start('claude'))) return false;   // 끝난 대화에는 넘길 수 없으므로 새 대화를 연다
    const t0 = Date.now();
    // 막 켰으면 화면이 뜰 때까지 기다린다 (최대 20초). 이미 일하는 중이면 Claude Code가 받아서 줄 세운다.
    while (Date.now() - t0 < 20000 && (!S.claude.started || (fresh && S.claude.now.kind !== 'idle' && Date.now() - t0 < 12000))) {
      await new Promise((r) => setTimeout(r, 500));
    }
    await new Promise((r) => setTimeout(r, fresh ? 1500 : 400));
    if (!S.claude.started || S.claude.ended || S.claude.now.kind === 'off') return false;
    api.write('claude', '\x1b[200~' + brief + '\x1b[201~');   // 붙여넣기로 넣어 줄바꿈이 보내기로 읽히지 않게
    await new Promise((r) => setTimeout(r, 400));
    api.write('claude', '\r');
    return true;
  }

  function setDbAct(a) {
    dbAct = a;
    document.querySelectorAll('#db-act button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.act === a)));
    $('db-form').classList.toggle('run', a === 'run');
    $('db-input').placeholder = a === 'run'
      ? 'Claude 탭에 넘길 작업을 적어 주세요. 토론 결과 파일 위치를 같이 넘겨요 (Enter 보내기)'
      : '자료나 이미지를 붙여 넣거나 요청을 적어 주세요 (Enter 보내기 · Shift+Enter 줄바꿈 · 토론 중 Esc 취소)';
    if (db) renderDebate();
  }
  $('db-act').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    setDbAct(b.dataset.act);
    $('db-hint').hidden = true;
    $('db-input').focus();
  });
  $('db-hint').addEventListener('click', () => { setDbAct('run'); $('db-hint').hidden = true; $('db-input').focus(); });
  // "반영해·적용해·바꿔 줘"처럼 실제로 고치라는 말이면 바로 실행을 한 줄 제안만 한다 (자동으로 바꾸지는 않음)
  const DB_RUN_WORDS = /(반영\s*해|적용\s*해|바꿔\s*줘|고쳐\s*줘|수정\s*해\s*줘|그대로\s*해\s*줘)/;
  $('db-input').addEventListener('input', () => {
    $('db-hint').hidden = !(dbAct === 'debate' && DB_RUN_WORDS.test($('db-input').value));
  });

  $('db-form').addEventListener('submit', (e) => { e.preventDefault(); sendDebate(); });
  $('db-input').addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendDebate(); return; }
    if (e.key === 'Escape') { e.preventDefault(); cancelDebate(); }
  });
  // 입력칸 밖에 있어도 토론 화면이면 Esc로 취소 (모델 메뉴·평가 칸에서는 제외)
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || viewOn !== 'debate' || e.defaultPrevented) return;
    const t = e.target;
    if (t && t.closest && (t.id === 'db-input' || t.closest('.dd') || t.id === 'db-eval-in')) return;
    cancelDebate();
  });

  $('db-log').addEventListener('click', async (e) => {
    if (e.target.closest('[data-goclaude]')) { $('ag-claude').click(); return; }
    const a = e.target.closest('a[data-url]');
    if (a) {
      e.preventDefault();
      if (db && !(await api.debate_link(db.id, a.dataset.url))) $('db-stage').textContent = '링크를 열지 못했습니다';
      return;
    }
    const b = e.target.closest('[data-open]');
    if (!b || !db) return;
    const r = await api.debate_open(db.id, b.dataset.open);
    if (!r.ok) $('db-stage').textContent = r.error || '열지 못했습니다';
  });

  $('db-eval').addEventListener('submit', async (e) => {
    e.preventDefault();
    const t = $('db-eval-in').value.trim();
    if (!t) return;
    const r = await api.debate_feedback(db.id, t, false);
    if (!r.ok) { $('db-stage').textContent = r.error || ''; return; }
    $('db-eval-in').value = '';
    await loadDebate(db.id);
    renderDebate();
  });
  $('db-eval-skip').addEventListener('click', async () => {
    await api.debate_feedback(db.id, '', true);
    await loadDebate(db.id);
    renderDebate();
  });
  $('db-cands').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-ok], [data-no]');
    if (!b || !db) return;
    b.disabled = true;
    const r = await api.debate_decide(db.id, b.dataset.ok || b.dataset.no, !!b.dataset.ok);
    if (!r.ok && r.error) $('db-stage').textContent = r.error;
    await loadDebate(db.id);
    renderDebate();
  });

  /* ---------- 닫아도 계속 작업 ---------- */
  function renderAwake(r) {
    const b = $('awake');
    b.disabled = !!r.pending;
    b.setAttribute('aria-checked', String(!!r.on));
    $('awake-note').textContent = r.pending ? '바꾸는 중… 비밀번호 창이 뜨면 입력해 주세요'
      : r.note || (!r.on ? '' : r.own ? '작업이 끝나면 자동으로 꺼집니다. 가방에는 넣지 마세요' : '앱 밖에서 켠 설정입니다. 자동으로 꺼지지 않습니다');
  }
  async function loadAwake() {
    try { renderAwake(await api.awake()); } catch (e) { /* 다음에 다시 */ }
  }
  $('awake').addEventListener('click', async () => {
    const on = $('awake').getAttribute('aria-checked') !== 'true';
    $('awake').disabled = true;
    $('awake-note').textContent = on ? '맥 비밀번호를 입력하면 켜집니다' : '끄는 중…';
    try { renderAwake(await api.awake_set(on)); } catch (e) { loadAwake(); }
  });

  async function boot() {
    api = window.pywebview.api;
    start('claude');
    ORDER.forEach(loadSessions);
    ORDER.forEach(loadUsage);
    setInterval(poll, 1000);
    loadAwake();
    setInterval(loadAwake, 4000);
    window.MultiView.boot();
    // News: 저장해 둔 글을 먼저 보여 주고, 오늘 10시 이후 받은 적이 없으면 받는다. 켜져 있는 동안은 1분마다 확인
    // 분류·번역이 안 된 글이 남아 있어도(이전 버전이 받았거나 번역 실패) 다시 받아 번역한다
    const untranslated = () => NEWS_SRC.some((k) => {
      const l = news && news.items && news.items[k];
      return !l || !l.length || l.some((it) => !it.cat);   // 새로 추가된 회사(아직 안 받음), 분류 전 글도 포함
    });
    loadNews().then(() => { if (newsDue() || untranslated()) refreshNews(); });
    setInterval(() => { if (newsDue()) refreshNews(); }, 60000);
    // 메일 정리: 저장한 결과를 먼저 보여 주고, 오늘 오전 7시 이후 받은 적이 없으면 받는다
    loadMail().then(() => { if (mailDue()) refreshMail(); });
    setInterval(() => { if (mailDue()) refreshMail(); else tickAgo(); }, 60000);
    setInterval(() => ORDER.forEach(loadSessions), 30000);
    setInterval(() => ORDER.forEach(loadUsage), 60000);   // 사용량은 1분마다 (Python 쪽도 1분 캐시)
    setInterval(() => renderLimits(), 30000);             // 남은 시간·세로선 위치 갱신
    // GPT·Gemini 모델 목록 (Gemini 목록은 처음에 몇 초 걸려서 한 번 더 받아 본다)
    const loadModels = async (a) => {
      try {
        const r = await api.models(a);
        if (r.models && r.models.length) AGENTS[a].models = r.models;
        if (r.efforts) AGENTS[a].efforts = r.efforts;
        if (a === active) { renderModelOptions(); renderMenu(); }
      } catch (e) { /* 무시 */ }
    };
    reloadModels = loadModels;
    loadModels('codex');
    loadModels('gemini');
    setTimeout(() => loadModels('gemini'), 15000);
  }

  if (window.pywebview && window.pywebview.api) boot();
  else window.addEventListener('pywebviewready', boot);

  setTimeout(() => {
    if (!api) {
      refit('claude');
      S.claude.term.write('  이 화면은 Local AX Hub 앱 안에서 열어야 에이전트와 연결됩니다.\r\n');
      setNow('claude', 'off', '앱 밖에서 열렸습니다');
    }
  }, 1500);
})();
