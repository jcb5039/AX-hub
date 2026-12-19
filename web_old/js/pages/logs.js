(function (AX) {
  'use strict';
  const e = AX.esc;
  const ui = AX.ui;

  AX.page('logs', {
    title: 'Activity Logs',
    status: '기록 중 · SQLite',
    render(st) {
      // 필터 목록은 레지스트리에서 만든다. AI나 커넥터가 늘면 메뉴 항목만 늘어난다.
      const actors = AX.registry.agents.concat(AX.registry.actors.filter((a) => a.id !== 'user'));
      const conns = AX.registry.connectors.filter((c) => c.status !== 'soon');
      const rows = AX.mock.logs.filter((l) => (st.logActor === 'all' || l.actor === st.logActor) && (st.logConn === 'all' || l.connector === st.logConn));
      const sel = (id, act, value, all, items) => `
        <select id="${id}" class="field" data-change="${act}" style="min-width:160px;height:34px;cursor:pointer">
          <option value="all"${value === 'all' ? ' selected' : ''}>${all}</option>
          ${items.map((x) => `<option value="${x.id}"${value === x.id ? ' selected' : ''}>${e(x.name)}</option>`).join('')}
        </select>`;
      const filtered = st.logActor !== 'all' || st.logConn !== 'all';

      return `
      <div class="wrap">
        <div class="sec-h" style="gap:10px 16px">
          <label style="display:flex;align-items:center;gap:8px;font-size:12px" class="muted">AI ${sel('log-actor', 'log-actor', st.logActor, '전체 AI', actors)}</label>
          <label style="display:flex;align-items:center;gap:8px;font-size:12px" class="muted">커넥터 ${sel('log-conn', 'log-conn', st.logConn, '전체 커넥터', conns)}</label>
          ${st.logActor !== 'all' ? ui.actorTag(st.logActor) : ''}
          ${filtered ? '<button type="button" class="btn sm btn-ghost" data-act="log-reset">필터 지우기</button>' : ''}
          <span class="muted" style="margin-left:auto;font-size:12px">${rows.length}건 표시 · 오늘</span>${ui.mock()}
        </div>
        <div class="card tbl-wrap">
          <table class="tbl" style="min-width:860px">
            <thead><tr>
              <th scope="col" style="width:9%">실행 시간</th><th scope="col" style="width:11%">AI</th><th scope="col" style="width:10%">커넥터</th>
              <th scope="col" style="width:34%">작업 내용</th><th scope="col" style="width:10%">결과</th><th scope="col" style="width:9%;text-align:right">처리 시간</th><th scope="col" style="width:17%">오류</th>
            </tr></thead>
            <tbody>
              ${rows.map((l) => `<tr>
                <td class="mono muted" style="font-size:12px">${e(l.time)}</td>
                <td>${ui.actorTag(l.actor)}</td>
                <td style="color:var(--text-body)">${e(AX.nameOf(l.connector))}</td>
                <td>${e(l.task)}</td>
                <td>${ui.result(l.result)}</td>
                <td class="num">${e(l.dur)}</td>
                <td style="font-size:12px;color:${l.err ? 'var(--text-body)' : 'var(--muted)'}">${e(l.err || '—')}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
        ${rows.length ? '' : '<div class="empty">조건에 맞는 기록이 없어요. 필터를 바꿔 보세요.</div>'}
      </div>`;
    },
  });

  AX.act('log-actor', (d, el) => AX.set({ logActor: el.value }));
  AX.act('log-conn', (d, el) => AX.set({ logConn: el.value }));
  AX.act('log-reset', () => AX.set({ logActor: 'all', logConn: 'all' }));
})(window.AX);
