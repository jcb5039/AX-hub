(function (AX) {
  'use strict';
  const e = AX.esc;
  const ic = AX.icon;
  const ui = AX.ui;

  const kpis = () => {
    const t = AX.mock.today;
    const pending = AX.pendingCount();
    return `
    <section class="kpis" aria-label="오늘 요약">
      <div class="card kpi">
        <div class="k-label">오늘 처리한 이메일<span style="color:var(--claude-main)">${ic('mail')}</span></div>
        <div class="k-val">${t.processed}</div>
        <div class="k-sub"><b class="ok">${e(t.delta)}</b> 어제보다</div>
      </div>
      <div class="card kpi claude">
        <div class="k-label">승인 대기<span class="dot" style="width:8px;height:8px;background:var(--claude-main)"></span></div>
        <div class="k-val" style="color:var(--claude-text)">${pending}</div>
        <a class="k-sub" style="color:var(--claude-text);font-weight:500" href="#/queue">${pending ? '가장 오래된 건 38분 전 · ' : ''}승인함 열기 →</a>
      </div>
      <div class="card kpi">
        <div class="k-label">자동 처리<span style="color:var(--icon)">${ic('bolt')}</span></div>
        <div class="k-val">${t.auto}</div>
        <div class="k-sub">자동 모드 꺼짐 · 모든 발송은 승인 후</div>
      </div>
      <div class="card kpi">
        <div class="k-label">오류 · 실패<span style="color:var(--err)">${ic('alert')}</span></div>
        <div class="k-val">${t.errors}</div>
        <div class="k-sub">분류 시간 초과 · 재시도 후 해결</div>
      </div>
    </section>`;
  };

  const STEPS = ['감지', '안전장치', '판단 · 초안', '승인 대기'];

  const agentCard = (a) => {
    const run = AX.mock.agentRun[a.id] || { state: 'idle', kind: '—', task: '아직 작업 없음', last: '—', result: '—' };
    const c = AX.colorsOf(a.id);
    const steps = a.primary && run.step != null ? `
      <div style="display:grid;grid-template-columns:repeat(${STEPS.length},minmax(0,1fr));gap:6px">
        ${STEPS.map((s, i) => {
          const done = i < run.step, cur = i === run.step;
          const bar = done ? c.main : cur ? `linear-gradient(90deg,${c.main} 55%,#F3DCD1 55%)` : '#EDE9E3';
          return `<div style="display:flex;flex-direction:column;gap:6px"><span style="height:4px;border-radius:2px;background:${bar}"></span><span style="font-size:11.5px;${cur ? `color:${c.text};font-weight:600` : done ? 'color:var(--text-body)' : 'color:var(--text-2)'}">${e(s)}${done ? ' ✓' : ''}</span></div>`;
        }).join('')}
      </div>` : '';
    const meta = a.primary
      ? `<span>마지막 완료 <b>${e(run.last)}</b></span><span>결과 <b class="ok">${e(run.result)}</b></span><span>오늘 <b>${e(run.today)}</b></span><span>평균 <b>${e(run.avg)}</b></span>`
      : `<span>${run.state === 'idle' ? '마지막' : '시작'} <b>${e(run.last)}</b></span><span>결과 <b style="color:${run.state === 'idle' ? c.text : 'var(--text)'}">${e(run.result)}</b></span>`;
    return `
    <article class="card${a.primary ? ' claude' : ''}" style="${a.primary ? 'grid-column:span 2;' : ''}padding:18px 20px;display:flex;flex-direction:column;gap:14px">
      <div style="display:flex;align-items:center;gap:12px">
        ${ui.agentTile(a, 36)}
        <div style="flex:1;min-width:0"><div style="font-size:15px;font-weight:650">${e(a.name)}</div><div class="muted" style="font-size:12px">${e(a.role)}</div></div>
        ${ui.runPill(a.id, run.state)}
      </div>
      <div style="display:flex;flex-direction:column;gap:4px">
        <div class="muted" style="font-size:11.5px">${run.state === 'idle' ? '최근 작업' : '현재 작업'} · ${e(run.kind)}</div>
        <div style="font-size:14px;font-weight:500">${e(run.task)}</div>
      </div>
      ${steps}
      <div class="muted" style="display:flex;flex-wrap:wrap;gap:8px 18px;padding-top:12px;margin-top:auto;border-top:1px solid var(--border-soft);font-size:12px">${meta.replace(/<b>/g, '<b style="color:var(--text);font-weight:500">')}</div>
    </article>`;
  };

  const activity = () => AX.mock.activity.map((a) => `
    <li><span class="t">${e(a.t)}</span>${ui.actorTag(a.actor, a.tagName)}
      <span class="txt">${e(a.text)} <span class="muted">· ${e(a.where)}</span></span>
      ${ui.result(a.result, a.label)}</li>`).join('');

  const services = () => AX.registry.connectors.filter((c) => c.status !== 'soon').map((c) => {
    const n = AX.pendingByConnector(c.id);
    const s = AX.STATUS[c.status];
    const href = c.page ? '#/' + c.page : '#/connectors';
    return `<a class="svc-row" href="${href}" style="color:inherit">
      <span style="color:var(--text-body)">${ui.connIcon(c, 18)}</span>
      <span style="flex:1;display:flex;flex-direction:column;gap:2px"><span style="font-weight:500">${e(c.name)}</span><span class="muted" style="font-size:11.5px">동기화 ${e(c.sync)}${n ? ` · 대기 ${n}건` : ''}</span></span>
      <span style="display:flex;align-items:center;gap:6px;font-size:12px;font-weight:500" class="${s.cls === 'bg-ok' ? 'ok' : s.cls === 'bg-warn' ? 'warn' : 'muted'}">${ui.statusDot(c.status)}${e(s.label)}</span>
    </a>`;
  }).join('');

  AX.page('dashboard', {
    title: 'Dashboard',
    status: 'Gmail 연결됨',
    render() {
      const cost = AX.mock.cost;
      const pct = Math.round((cost.used / cost.limit) * 100);
      const soon = AX.registry.connectors.filter((c) => c.status === 'soon').map((c) => c.name).join(', ');
      return `
      <div class="wrap">
        ${kpis()}
        <section style="display:flex;flex-direction:column;gap:12px" aria-labelledby="ag-h">
          <div class="sec-h"><h2 id="ag-h">AI Agent Monitor</h2>${ui.mock()}<span class="muted" style="font-size:12px">실제 연동 전 예시 상태입니다</span>
            <a class="btn sm btn-dashed" style="margin-left:auto" href="#/connectors/agents">${ic('plus', 11, 2.6)}에이전트 추가</a></div>
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px">
            ${AX.registry.agents.map(agentCard).join('')}
          </div>
        </section>
        <div class="split">
          <section class="card grow" aria-labelledby="act-h" style="gap:0;overflow:hidden">
            <div class="card-h"><h2 id="act-h">Recent Activity</h2><a href="#/logs" style="font-size:12px;font-weight:500">전체 로그 →</a></div>
            <ol class="feed">${activity()}</ol>
          </section>
          <div class="side" style="display:flex;flex-direction:column;gap:14px">
            <section class="card" aria-labelledby="svc-h" style="overflow:hidden">
              <div class="card-h"><h2 id="svc-h">Service Status</h2><a href="#/connectors" style="font-size:12px;font-weight:500">커넥터 관리 →</a></div>
              ${services()}
              <a class="svc-row muted" href="#/connectors" style="border-top:1px solid #F5F2ED;font-size:12.5px"><span class="add-box">${ic('plus', 10, 2.6)}</span>커넥터 추가${soon ? ` · ${e(soon)} 준비 중` : ''}</a>
            </section>
            <section class="card card-b" aria-labelledby="cost-h" style="display:flex;flex-direction:column;gap:10px">
              <div style="display:flex;align-items:baseline;justify-content:space-between"><h2 id="cost-h" style="font-size:14px;font-weight:600">Claude API 이번 달</h2><span class="muted" style="font-size:12px">한도 $${cost.limit.toFixed(2)}</span></div>
              <div style="display:flex;align-items:baseline;gap:6px"><span style="font-size:22px;font-weight:650;letter-spacing:-.02em">$${cost.used.toFixed(2)}</span><span class="muted" style="font-size:12px">· ${pct}% 사용</span></div>
              <div class="meter" role="img" aria-label="월 한도의 ${pct}% 사용"><div style="width:${pct}%;background:var(--claude-main)"></div></div>
              <div class="muted" style="font-size:11.5px">입력 ${e(cost.tokensIn)} · 출력 ${e(cost.tokensOut)} 토큰 · 이 속도면 월말 $${cost.forecast} 예상</div>
            </section>
          </div>
        </div>
      </div>`;
    },
  });
})(window.AX);
