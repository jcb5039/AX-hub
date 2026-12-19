(function (AX) {
  'use strict';
  const e = AX.esc;
  const ui = AX.ui;

  const DONE = {
    approved: ['승인됨', 'bg-ok'], edited: ['수정 후 승인', 'bg-ok'],
    rejected: ['반려됨', 'bg-err'], blocked: ['차단됨 · 메일 출처', 'bg-warn'],
  };

  AX.page('queue', {
    title: 'Approval Queue',
    status: '승인 모드 · 자동 발송 꺼짐',
    render(st) {
      const all = AX.mock.queue;
      const conns = AX.registry.connectors.filter((c) => all.some((q) => q.connector === c.id));
      const rows = all.filter((q) => st.queueConn === 'all' || q.connector === st.queueConn);
      const sel = all.find((q) => q.id === st.queueSel) || rows[0] || all[0];
      const pending = AX.pendingCount();

      const tr = (q) => {
        const d = AX.decisionOf(q.id);
        const c = AX.connector(q.connector);
        const actions = d === 'pending' ? `
          <div style="display:flex;justify-content:flex-end;gap:6px">
            <button type="button" class="btn sm btn-danger" data-act="decide" data-q="${q.id}" data-v="rejected">반려</button>
            ${q.emailId ? `<a class="btn sm btn-secondary" href="#/gmail" data-act="open-mail" data-id="${q.emailId}">수정</a>` : ''}
            <button type="button" class="btn sm btn-primary" data-act="decide" data-q="${q.id}" data-v="approved">승인</button>
          </div>` : `<div style="display:flex;justify-content:flex-end"><span class="pill ${DONE[d][1]}">${DONE[d][0]}</span></div>`;
        return `<tr class="${sel && sel.id === q.id ? 'sel' : ''}">
          <td><button type="button" class="row-btn" data-act="queue-select" data-id="${q.id}"><b style="font-weight:600">${e(q.title)}</b><span class="muted" style="font-size:11.5px">${e(q.from)}</span></button></td>
          <td><div style="display:flex;flex-direction:column;gap:5px;align-items:flex-start">${ui.actorTag(q.agent, AX.nameOf(q.agent) + ' · ' + c.name)}<span class="mono" style="font-size:11.5px;color:var(--text-body)">${e(q.action)}</span></div></td>
          <td style="color:var(--text-body);line-height:1.5">${e(q.reason)}</td>
          <td class="mono muted" style="font-size:11.5px">${e(q.time)}</td>
          <td>${actions}</td>
        </tr>`;
      };

      return `
      <div class="wrap" style="max-width:1320px">
        <div class="split">
          <main class="grow">
            <div class="sec-h">
              <span style="font-size:22px;font-weight:650;letter-spacing:-.02em">${pending}</span><span class="muted">건이 승인을 기다리고 있어요</span>${ui.mock()}
              <div class="seg" role="tablist" aria-label="커넥터 필터" style="margin-left:auto">
                <button type="button" role="tab" aria-selected="${st.queueConn === 'all'}" data-act="queue-conn" data-c="all">전체</button>
                ${conns.map((c) => `<button type="button" role="tab" aria-selected="${st.queueConn === c.id}" data-act="queue-conn" data-c="${c.id}">${e(c.name)}</button>`).join('')}
              </div>
            </div>
            <div class="card tbl-wrap">
              <table class="tbl" style="min-width:700px">
                <thead><tr>
                  <th scope="col" style="width:27%">작업 · 출처</th><th scope="col" style="width:18%">AI · 실행 예정 액션</th>
                  <th scope="col" style="width:25%">판단 이유</th><th scope="col" style="width:8%">생성</th><th scope="col" style="width:22%;text-align:right">동작</th>
                </tr></thead>
                <tbody>${rows.map(tr).join('')}</tbody>
              </table>
            </div>
            <p class="muted" style="font-size:12px">자동 모드는 꺼져 있습니다. 규칙별 승인율을 보고 <a href="#/analytics">Analytics</a>에서 직접 켤 수 있어요.</p>
          </main>
          ${sel ? `
          <aside class="side card" aria-label="선택한 작업" style="overflow:hidden">
            <div class="card-h" style="flex-direction:column;align-items:flex-start;gap:3px"><span class="muted" style="font-size:11.5px">선택한 작업</span><h2 style="font-size:15px">${e(sel.title)}</h2></div>
            <dl class="dl" style="padding:14px 18px;grid-template-columns:72px 1fr">
              <dt>출처</dt><dd>${e(sel.from)}</dd>
              <dt>사용한 AI</dt><dd>${ui.actorTag(sel.agent)}</dd>
              <dt>서비스</dt><dd>${e(AX.connector(sel.connector).name)}</dd>
              <dt>판단 이유</dt><dd style="color:var(--text-body)">${e(sel.reason)}</dd>
              <dt>생성</dt><dd class="mono" style="font-size:12px">${e(sel.time)}</dd>
              <dt>상태</dt><dd>${AX.decisionOf(sel.id) === 'pending' ? '<span class="pill bg-claude">승인 대기</span>' : `<span class="pill ${DONE[AX.decisionOf(sel.id)][1]}">${DONE[AX.decisionOf(sel.id)][0]}</span>`}</dd>
            </dl>
            <div style="padding:0 18px 18px;display:flex;flex-direction:column;gap:6px"><span class="muted" style="font-size:11.5px">실행 예정 액션</span><pre class="code" style="white-space:pre-wrap;word-break:break-all">${e(sel.payload)}</pre></div>
          </aside>` : ''}
        </div>
      </div>`;
    },
  });

  AX.act('queue-select', (d) => AX.set({ queueSel: d.id }));
  AX.act('queue-conn', (d) => AX.set({ queueConn: d.c }));
  AX.act('open-mail', (d) => { AX.state.gmailSel = d.id; AX.state.gmailFilter = 'all'; });
})(window.AX);
