(function (AX) {
  'use strict';
  const e = AX.esc;
  const ic = AX.icon;
  const ui = AX.ui;

  const IMP = { high: ['높음', 'bg-err'], normal: ['보통', 'bg-idle'], low: ['낮음', 'bg-idle'] };

  /* 메일 한 통의 현재 처리 상태 */
  const stateOf = (m) => {
    if (m.queueId) {
      const d = AX.decisionOf(m.queueId);
      if (d === 'pending') return { key: 'pending', label: '승인 대기', cls: 'bg-claude' };
      if (d === 'rejected') return { key: 'rejected', label: '반려', cls: 'bg-err' };
      return { key: 'approved', label: '승인됨', cls: 'bg-ok' };
    }
    if (m.done === 'sent') return { key: 'sent', label: '발송 완료', cls: 'bg-ok' };
    if (m.done === 'rejected') return { key: 'rejected', label: '반려', cls: 'bg-err' };
    return { key: 'skipped', label: '건너뜀', cls: 'bg-idle' };
  };
  const mismatch = (m) => m.claude && m.rule && m.claude.reply !== m.rule.reply;

  const FILTERS = [
    ['all', '전체', () => true],
    ['pending', '승인 대기', (m) => stateOf(m).key === 'pending'],
    ['mismatch', '불일치', mismatch],
    ['skipped', '건너뜀', (m) => stateOf(m).key === 'skipped'],
  ];

  const listItem = (m, sel) => {
    const s = stateOf(m);
    const imp = IMP[m.importance];
    const extra = m.queueId && s.key === 'pending'
      ? (mismatch(m) ? '<span class="tag bg-warn">판단 불일치</span>' : `<span class="tag bg-idle">답장 ${m.claude.reply ? '필요' : '불필요'} · 일치</span>`)
      : s.key === 'skipped' ? `<span class="tag bg-idle">${e(m.skipReason.split(' ')[0])}</span>` : '';
    return `<li><button type="button" class="mail-item${sel ? ' sel' : ''}" data-act="mail-select" data-id="${m.id}" aria-current="${sel ? 'true' : 'false'}">
      <span style="display:flex;align-items:center;gap:8px;width:100%"><span class="dot" style="width:6px;height:6px;background:${s.key === 'pending' ? 'var(--claude-main)' : 'transparent'}"></span>
        <span style="flex:1;font-weight:${s.key === 'pending' ? 600 : 500}">${e(m.from)}${m.role ? ' · ' + e(m.role) : ''}</span><span class="mono muted" style="font-size:11px">${e(m.time)}</span></span>
      <span class="subj" style="width:100%;${s.key === 'pending' ? 'font-weight:500' : 'color:var(--text-body)'}">${e(m.subject)}</span>
      <span class="chips" style="gap:5px"><span class="tag ${imp[1]}">${imp[0]}</span><span class="tag ${s.cls}">${s.label}</span>${extra}</span>
    </button></li>`;
  };

  const deciderCard = (who, d, active) => {
    const isClaude = who === 'claude';
    const head = isClaude
      ? `${ui.agentTile(AX.agent('claude'), 22)}<b>ClaudeDecider</b><span style="margin-left:auto;font-size:11px;font-weight:600;color:var(--claude-text)">${active ? '사용 중' : ''}</span>`
      : `<span class="tile" style="width:22px;height:22px;border-radius:6px;background:#EAE6E0;color:var(--idle-text)">${ic('rule', 13, 2)}</span><b>RuleDecider</b><span class="muted" style="margin-left:auto;font-size:11px">비교용</span>`;
    return `<div class="${isClaude ? 'card claude' : ''}" style="${isClaude ? '' : 'background:var(--surface);border:1px solid var(--border);'}border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;gap:10px">
      <div style="display:flex;align-items:center;gap:8px">${head}</div>
      <dl class="dl"><dt>답장 여부</dt><dd style="font-weight:600">${d.reply ? '필요' : '불필요'}</dd><dt>분류</dt><dd>${e(d.label)}</dd><dt>판단 이유</dt><dd style="color:var(--text-body)">${e(d.reason)}</dd></dl>
    </div>`;
  };

  const draftPanel = (m) => {
    const st = AX.state;
    const s = stateOf(m);
    const draft = st.drafts[m.id] != null ? st.drafts[m.id] : m.draft;
    const editing = st.editing === m.id;
    const open = s.key === 'pending';
    const statusText = editing ? '수정 중' : { pending: '승인 대기 · 생성 10:42', approved: '승인됨 · 발송 대기열에 추가 (Mock)', rejected: '반려됨 · 발송하지 않음', sent: '발송 완료' }[s.key] || '';
    const body = editing
      ? `<label class="lab" style="padding:14px 18px 0" for="draft-${m.id}">초안 수정<textarea class="draft" id="draft-${m.id}" rows="6" data-input="draft-input" data-id="${m.id}">${e(draft)}</textarea></label>`
      : `<div class="mail-body" style="padding:16px 18px">${e(draft)}</div>`;
    const btns = open && m.queueId ? `
      <button type="button" class="btn btn-danger" data-act="decide" data-q="${m.queueId}" data-v="rejected">반려</button>
      <button type="button" class="btn btn-secondary" data-act="mail-edit" data-id="${m.id}">${editing ? '수정 취소' : '수정'}</button>
      ${editing
        ? `<button type="button" class="btn btn-primary" data-act="mail-approve-edit" data-id="${m.id}" data-q="${m.queueId}">${ic('check', 13, 2.6)}수정 후 승인</button>`
        : `<button type="button" class="btn btn-primary" data-act="decide" data-q="${m.queueId}" data-v="approved">${ic('check', 13, 2.6)}승인 후 발송</button>`}` : '';
    return `<div class="card" style="overflow:hidden">
      <div class="card-h" style="background:#FFFBF9"><h3>Claude 답장 초안</h3><span class="muted" style="font-size:12px">${statusText}</span></div>
      ${body}
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:12px 18px;border-top:1px solid var(--border-soft);background:var(--bg)">
        <span class="muted" style="font-size:11.5px;flex:1 1 200px">${open ? '승인하면 Gmail 커넥터의 send_reply()로 발송됩니다' : '처리가 끝난 메일입니다'}</span>${btns}
      </div>
    </div>`;
  };

  const detail = (m) => {
    if (!m) return '<div class="empty">메일을 고르세요</div>';
    const imp = IMP[m.importance];
    const ai = m.claude ? `
      <div style="display:flex;flex-direction:column;gap:10px">
        <div class="sec-h"><h3 style="font-size:14px;font-weight:600">AI 판단 결과</h3>
          ${mismatch(m) ? '<span class="pill bg-warn">판단 불일치</span>' : `<span class="pill bg-ok">${ic('check', 12, 2.6)}두 판단 일치</span>`}
          <a href="#/compare/${m.id}" style="margin-left:auto;font-size:12px;font-weight:500">자세히 비교 →</a></div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px">${deciderCard('rule', m.rule)}${deciderCard('claude', m.claude, true)}</div>
      </div>
      ${draftPanel(m)}` : `
      <div class="card card-b" style="display:flex;gap:10px;align-items:flex-start;color:var(--text-body)">${ic('info', 16)}<span>안전장치에 걸려 판단기로 보내지 않았습니다 — <b>${e(m.skipReason)}</b>. 답장하지 않습니다.</span></div>`;
    return `
      <header style="display:flex;flex-direction:column;gap:10px">
        <div class="chips">${ui.mock()}<span class="tag ${imp[1]}">중요도 ${imp[0]}</span><span class="tag bg-idle mono">source: gmail</span></div>
        <h2 style="font-size:20px;font-weight:650;letter-spacing:-.015em">${e(m.subject)}</h2>
        <div class="muted" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:12.5px">
          <span class="avatar" style="width:28px;height:28px;font-weight:600;font-size:12px;background:#EDE6DD">${e(m.from.slice(0, 1))}</span>
          <span><b style="color:var(--text);font-weight:600">${e(m.from)}</b> &lt;${e(m.addr)}&gt;</span><span>→ 나</span>
          <span class="mono" style="margin-left:auto;font-size:12px">${e(m.date)}</span>
        </div>
      </header>
      <div class="card card-b mail-body">${e(m.body)}</div>
      ${m.checks.length ? `<div class="chips"><span class="muted" style="font-size:11.5px;margin-right:2px;align-self:center">안전장치</span>${m.checks.map((c) => `<span class="chk bg-ok">✓ ${e(c)}</span>`).join('')}</div>` : ''}
      ${ai}`;
  };

  AX.page('gmail', {
    title: 'Gmail',
    section: 'Pinned Services',
    status: 'Gmail 연결됨 · 승인 모드',
    render(st) {
      const f = FILTERS.find((x) => x[0] === st.gmailFilter) || FILTERS[0];
      const q = st.gmailQuery.trim().toLowerCase();
      const list = AX.mock.emails.filter(f[2]).filter((m) => !q || (m.from + m.subject).toLowerCase().includes(q));
      const sel = AX.mock.emails.find((m) => m.id === st.gmailSel) || list[0];
      return `
      <div class="mail-layout">
        <section class="mail-list" aria-label="받은 메일">
          <div style="padding:14px 16px 10px;display:flex;flex-direction:column;gap:10px">
            <label class="search">${ic('search', 14, 2)}<input id="gmail-q" type="search" placeholder="발신자, 제목 검색" aria-label="메일 검색" value="${e(st.gmailQuery)}" data-input="gmail-query"></label>
            <div class="seg" role="tablist" aria-label="메일 상태" style="flex-wrap:wrap">
              ${FILTERS.map((x) => `<button type="button" role="tab" aria-selected="${x[0] === f[0]}" data-act="gmail-filter" data-f="${x[0]}">${x[1]} ${AX.mock.emails.filter(x[2]).length}</button>`).join('')}
            </div>
          </div>
          <ul style="list-style:none;margin:0;padding:0 8px 12px;display:flex;flex-direction:column;gap:2px">
            ${list.length ? list.map((m) => listItem(m, sel && m.id === sel.id)).join('') : '<li class="muted" style="padding:16px">해당하는 메일이 없어요</li>'}
          </ul>
        </section>
        <section class="mail-detail" aria-label="메일 상세">${detail(sel)}</section>
      </div>`;
    },
  });

  AX.act('mail-select', (d) => AX.set({ gmailSel: d.id, editing: null }));
  AX.act('gmail-filter', (d) => AX.set({ gmailFilter: d.f }));
  AX.act('gmail-query', (d, el) => AX.set({ gmailQuery: el.value }));
  AX.act('mail-edit', (d) => AX.set({ editing: AX.state.editing === d.id ? null : d.id }));
  /* 입력할 때마다 다시 그리지 않고 값만 저장한다 */
  AX.act('draft-input', (d, el) => { AX.state.drafts[d.id] = el.value; });
  AX.act('mail-approve-edit', (d) => { AX.state.editing = null; AX.decide(d.q, 'edited'); });
})(window.AX);
