/* 공통 UI 부품: 사이드바, 상단 헤더, 작은 표시들.
   부품은 HTML 문자열을 돌려주는 함수다. 값은 모두 AX.esc로 감싼다. */
(function (AX) {
  'use strict';
  const e = AX.esc;
  const ic = AX.icon;

  const ui = {};

  ui.mock = () => '<span class="mock" title="실제 연동 전 예시 데이터">MOCK</span>';

  /* AI 아이콘 타일 */
  ui.agentTile = (agent, size = 36) => {
    const c = AX.colorsOf(agent.id);
    const inner = Math.round(size * 0.55);
    return `<span class="tile" style="width:${size}px;height:${size}px;background:${c.tint};color:${c.main}">${ic(agent.icon, inner, 2.2)}</span>`;
  };

  /* 커넥터 아이콘. 아이콘이 없는 새 커넥터는 이름 첫 글자로 표시 */
  ui.connIcon = (conn, size = 18) =>
    AX.hasIcon(conn.icon) ? ic(conn.icon, size) : `<span style="font-weight:700;font-size:${Math.round(size * 0.8)}px">${e(conn.name.slice(0, 1).toUpperCase())}</span>`;

  /* 실행 주체 태그 (Claude, GPT, Rule …) */
  ui.actorTag = (id, label) => {
    const c = AX.colorsOf(id);
    return `<span class="tag" style="background:${c.tint};color:${c.text}">${e(label || AX.nameOf(id))}</span>`;
  };

  /* 에이전트 실행 상태 pill */
  ui.runPill = (agentId, state) => {
    const run = AX.RUN[state] || AX.RUN.idle;
    const c = AX.colorsOf(agentId);
    if (state === 'idle') return `<span class="pill bg-idle"><span class="dot" style="background:var(--muted)"></span>${run.label}</span>`;
    if (state === 'error') return `<span class="pill bg-err"><span class="dot" style="background:var(--err)"></span>${run.label}</span>`;
    const pulse = run.pulse && (agentId === 'claude' || agentId === 'gemini') ? ` pulse-${agentId}` : '';
    return `<span class="pill" style="background:${c.tint};color:${c.text}"><span class="dot${pulse}" style="background:${c.main}"></span>${run.label}</span>`;
  };

  /* 커넥터 상태 */
  ui.statusDot = (status) => {
    const s = AX.STATUS[status] || AX.STATUS.disconnected;
    return s.dot ? `<span class="dot" style="background:${s.dot}"></span>` : '<span class="dot ring"></span>';
  };
  ui.statusPill = (status) => {
    const s = AX.STATUS[status] || AX.STATUS.disconnected;
    return `<span class="pill ${s.cls}">${ui.statusDot(status)}${e(s.label)}</span>`;
  };

  /* 작업 결과 */
  const RESULT = {
    ok: ['성공', 'ok', 'var(--ok)'], fail: ['실패', 'err', 'var(--err)'], retry: ['재시도', 'warn', 'var(--warn)'],
    skip: ['건너뜀', 'muted', 'var(--muted)'], blocked: ['차단', 'warn', 'var(--warn)'],
  };
  ui.result = (key, label) => {
    const r = RESULT[key] || RESULT.ok;
    return `<span style="display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600" class="${r[1]}"><span class="dot" style="background:${r[2]}"></span>${e(label || r[0])}</span>`;
  };

  /* ---------- 사이드바 ---------- */
  ui.sidebar = (route) => {
    const st = AX.state;
    const g = st.groups;
    const pins = st.pins;

    const group = (key, title, extra, body) => `
      <div class="group">
        <button type="button" class="group-h" aria-expanded="${g[key] ? 'true' : 'false'}" data-act="toggle-group" data-key="${key}">
          <span class="chev">${ic('chev', 10, 3)}</span><span class="grow">${title}</span>${extra || ''}
        </button>
        <div class="group-body"${g[key] ? '' : ' hidden'}>${body}</div>
      </div>`;

    const agents = AX.registry.agents.filter((a) => pins[a.id]).map((a) => {
      const run = AX.mock.agentRun[a.id] || { state: 'idle' };
      const c = AX.colorsOf(a.id);
      const label = (AX.RUN[run.state] || AX.RUN.idle).label;
      const color = run.state === 'idle' ? 'var(--text-2)' : c.text;
      const dot = run.state === 'idle' ? 'var(--muted)' : c.main;
      return `<a class="nav${a.primary ? ' agent-sel' : ''}" href="#/dashboard" title="${e(a.name)}">
        <span class="ic">${ui.agentTile(a, 22)}</span><span class="lbl">${e(a.name)}</span>
        <span class="meta" style="color:${color}"><span class="dot" style="width:6px;height:6px;background:${dot}"></span>${label}</span></a>`;
    }).join('');

    const services = AX.registry.connectors.filter((c) => pins[c.id] && c.status !== 'soon').map((c) => {
      const href = c.page ? '#/' + c.page : '#/connectors';
      const active = c.page && route.id === c.page;
      const n = AX.pendingByConnector(c.id);
      const s = AX.STATUS[c.status];
      const showText = c.status !== 'connected';
      return `<a class="nav${active ? ' active' : ''}" href="${href}" title="${e(c.name)}">
        <span class="ic">${ui.connIcon(c, 16)}</span><span class="lbl">${e(c.name)}</span>
        <span class="meta">${showText ? `<span class="${s.cls === 'bg-warn' ? 'warn' : ''}">${e(s.label)}</span>` : ''}${ui.statusDot(c.status)}${n ? `<span class="count">${n}</span>` : ''}</span></a>`;
    }).join('');
    const totalConn = AX.registry.connectors.length;
    const pinnedConn = AX.registry.connectors.filter((c) => pins[c.id] && c.status !== 'soon').length;

    const nav = AX.registry.nav.map((n) => {
      const badge = n.badge === 'pending' ? AX.pendingCount() : 0;
      return `<a class="nav${route.id === n.id ? ' active' : ''}" href="#/${n.id}" title="${e(n.label)}"${route.id === n.id ? ' aria-current="page"' : ''}>
        <span class="ic">${ic(n.icon)}</span><span class="lbl">${e(n.label)}</span>${badge ? `<span class="meta"><span class="count">${badge}</span></span>` : ''}</a>`;
    }).join('');

    const addRow = (label, href, extra) => `<a class="nav add" href="${href}"><span class="ic"><span class="add-box">${ic('plus', 10, 2.6)}</span></span><span class="lbl">${label}</span>${extra ? `<span class="meta">${extra}</span>` : ''}</a>`;

    return `
    <nav class="sidebar" aria-label="주 메뉴">
      <div class="sb-head">
        <span class="logo" style="color:#fff">${ic('hub', 16, 2)}</span>
        <span class="sb-title"><b>Local AX Hub</b><span>personal workspace</span></span>
        <button type="button" class="icon-btn" data-act="toggle-sidebar" aria-label="${st.collapsed ? '사이드바 펼치기' : '사이드바 접기'}">${ic('panel')}</button>
      </div>
      <div class="sb-scroll">
        ${group('agents', 'AI AGENTS', ui.mock(), agents + addRow('에이전트 추가', '#/connectors/agents'))}
        ${group('services', 'PINNED SERVICES', `<span style="letter-spacing:0;font-weight:500">${pinnedConn}</span>`, services + addRow('커넥터 추가', '#/connectors', `전체 ${totalConn} →`))}
        ${group('workspace', 'WORKSPACE', '', nav)}
      </div>
      <div class="sb-foot">
        <div style="display:flex;align-items:center;gap:7px;font-size:12px;font-weight:500"><span class="dot" style="background:var(--ok)"></span>Local Engine</div>
        <div class="mono">127.0.0.1:8000 · v0.1 · Mock</div>
      </div>
    </nav>`;
  };

  /* ---------- 상단 헤더 ---------- */
  ui.topbar = (page, route) => {
    const n = AX.pendingCount();
    const status = typeof page.status === 'function' ? page.status(AX.state, route) : page.status;
    return `
    <header class="topbar">
      <div class="crumb"><span>${e(page.section || 'Workspace')}</span><span aria-hidden="true" style="color:#C9C2B8">/</span><h1>${e(page.title)}</h1></div>
      <div class="tb-right">
        <span class="conn"><span class="dot" style="background:var(--ok)"></span>${e(status || 'Gmail 연결됨')}</span>
        <span class="muted" style="display:flex;align-items:center;gap:6px">${ic('refresh', 14)}마지막 동기화 2분 전</span>
        <span class="mock" style="padding:6px 8px;font-size:10.5px">MOCK DATA</span>
        <span class="divider" aria-hidden="true"></span>
        <a class="icon-btn" href="#/queue" aria-label="승인 대기 ${n}건">${ic('bell', 17)}${n ? `<span class="notif-dot">${n}</span>` : ''}</a>
        <a class="icon-btn" href="#/settings" aria-label="설정">${ic('settings', 17)}</a>
        <button type="button" class="avatar" aria-label="사용자 메뉴" data-act="toast" data-msg="사용자 메뉴는 아직 준비 중입니다">${ic('user', 15)}</button>
      </div>
    </header>`;
  };

  AX.ui = ui;

  /* ---------- 공통 동작 ---------- */
  AX.act('toggle-sidebar', () => AX.set({ collapsed: !AX.state.collapsed }));
  AX.act('toggle-group', (d) => AX.set({ groups: { ...AX.state.groups, [d.key]: !AX.state.groups[d.key] } }));
  AX.act('toast', (d) => AX.toast(d.msg));

  /* 승인·반려 (Gmail, Approval Queue가 같이 쓴다) */
  AX.decide = (qid, decision) => {
    const q = AX.mock.queue.find((x) => x.id === qid);
    AX.set({ decisions: { ...AX.state.decisions, [qid]: decision } });
    const msg = {
      approved: '승인했습니다 · 발송 대기열에 추가 (Mock, 실제로 보내지 않음)',
      edited: '수정한 초안으로 승인했습니다 (Mock)',
      rejected: '반려했습니다 · 보내지 않습니다',
    }[decision];
    AX.toast((q ? q.title + ' — ' : '') + msg);
  };
  AX.act('decide', (d) => AX.decide(d.q, d.v));
})(window.AX);
