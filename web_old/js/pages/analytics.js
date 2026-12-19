(function (AX) {
  'use strict';
  const e = AX.esc;
  const ui = AX.ui;

  AX.page('analytics', {
    title: 'Analytics',
    status: '최근 14일',
    render(st) {
      const M = AX.mock;
      const total = M.daily.reduce((a, b) => a + b, 0);
      const max = Math.max(...M.daily);
      const ap = M.approvals;
      const apTotal = ap.approved + ap.edited + ap.rejected;
      const pc = (n) => Math.round((n / apTotal) * 100);
      const reqMax = Math.max(...Object.values(M.agentRequests));
      const firstDay = 5;

      const bars = M.daily.map((v, i) => {
        const today = i === M.daily.length - 1;
        return `<div class="bar-col"><span style="${today ? 'color:var(--claude-text);font-weight:600' : ''}">${v}</span><div class="bar${today ? ' today' : ''}" style="height:${Math.round((v / max) * 132)}px"></div></div>`;
      }).join('');

      const rules = M.rules.map((r) => {
        const mode = st.ruleModes[r.id];
        const ready = r.rate >= 90 && r.rejected === 0;
        const rateCls = r.rate >= 90 ? 'ok' : r.rate < 60 ? 'err' : '';
        const cell = mode === 'auto'
          ? `<button type="button" class="btn sm btn-primary" data-act="rule-mode" data-id="${r.id}" data-v="manual" title="다시 승인 모드로">자동 켜짐</button>`
          : ready
            ? `<button type="button" class="btn sm btn-secondary" style="border-color:var(--claude-border);color:var(--claude-text)" data-act="rule-mode" data-id="${r.id}" data-v="auto">자동 켜기</button>`
            : '<span class="muted" style="font-size:11.5px">승인 모드</span>';
        return `<tr><td style="font-weight:500">${e(r.name)}</td><td class="num">${r.handled}</td><td style="text-align:right;font-weight:600" class="${rateCls}">${r.rate}%</td><td class="num">${r.rejected}</td><td style="text-align:right">${cell}</td></tr>`;
      }).join('');

      return `
      <div class="wrap">
        <section class="kpis" aria-label="핵심 지표">
          <div class="card kpi"><span class="k-label">이메일 처리량</span><span class="k-val" style="font-size:26px">${total}</span><span class="k-sub">14일 · 하루 평균 ${Math.round(total / M.daily.length)}건</span></div>
          <div class="card kpi claude"><span class="k-label">평균 처리 시간 (도착 → 발송)</span><span class="k-val" style="font-size:26px;color:var(--claude-text)">7분 12초</span><span class="k-sub">도입 전 기준 23분 · <b class="ok">−69%</b></span></div>
          <div class="card kpi"><span class="k-label">Rule ↔ Claude 판단 일치율</span><span class="k-val" style="font-size:26px">${Math.round((M.compare.match / M.compare.total) * 100)}%</span><span class="k-sub">비교 ${M.compare.total}건 중 ${M.compare.match}건</span></div>
          <div class="card kpi"><span class="k-label">Claude API 비용 (이번 달)</span><span class="k-val" style="font-size:26px">$${M.cost.used.toFixed(2)}</span><span class="k-sub">입력 ${e(M.cost.tokensIn)} · 출력 ${e(M.cost.tokensOut)} 토큰</span></div>
        </section>

        <div class="split">
          <section class="card card-b grow" aria-labelledby="vol-h" style="flex:3 1 460px">
            <div class="sec-h"><h2 id="vol-h" style="flex:1">일별 이메일 처리량</h2>${ui.mock()}</div>
            <div class="bars" role="img" aria-label="최근 14일 일별 처리량, 최소 ${Math.min(...M.daily)}건, 최대 ${max}건(오늘)">${bars}</div>
            <div class="bar-x">${M.daily.map((_, i) => `<span>${firstDay + i}</span>`).join('')}</div>
          </section>
          <section class="card card-b side" aria-labelledby="ap-h" style="flex:2 1 300px;max-width:none;display:flex;flex-direction:column;gap:14px">
            <h2 id="ap-h" style="font-size:14px;font-weight:600">승인 결과</h2>
            <div class="stack" role="img" aria-label="수정 없이 승인 ${pc(ap.approved)}%, 수정 후 승인 ${pc(ap.edited)}%, 반려 ${pc(ap.rejected)}%">
              <div style="width:${pc(ap.approved)}%;background:var(--claude-main)"></div><div style="width:${pc(ap.edited)}%;background:#EDB49C"></div><div style="width:${pc(ap.rejected)}%;background:#C9C2B8"></div>
            </div>
            ${[['수정 없이 승인', ap.approved, 'var(--claude-main)'], ['수정 후 승인', ap.edited, '#EDB49C'], ['반려', ap.rejected, '#C9C2B8']].map((x) => `
              <div style="display:flex;align-items:center;gap:10px"><span style="width:10px;height:10px;border-radius:3px;background:${x[2]}"></span><span style="flex:1">${x[0]}</span><b style="font-weight:600">${pc(x[1])}%</b><span class="mono muted" style="width:44px;text-align:right;font-size:12px">${x[1]}건</span></div>`).join('')}
            <div style="margin-top:auto;padding-top:12px;border-top:1px solid var(--border-soft);display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px">
              <div><div class="muted" style="font-size:11.5px">오류</div><b style="font-size:17px">3</b></div>
              <div><div class="muted" style="font-size:11.5px">재시도</div><b style="font-size:17px">5</b></div>
              <div><div class="muted" style="font-size:11.5px">안전장치 차단</div><b style="font-size:17px">11</b></div>
            </div>
          </section>
        </div>

        <div class="split">
          <section class="card card-b side" aria-labelledby="ai-h" style="flex:2 1 300px;max-width:none;display:flex;flex-direction:column;gap:14px">
            <div class="sec-h"><h2 id="ai-h" style="flex:1">AI별 요청 수</h2><span class="muted" style="font-size:11.5px">GPT · Gemini는 예시</span></div>
            ${AX.registry.agents.map((a) => {
              const n = M.agentRequests[a.id] || 0;
              return `<div style="display:flex;flex-direction:column;gap:6px"><div style="display:flex;justify-content:space-between"><b style="font-weight:600">${e(a.name)}</b><span class="mono" style="font-size:12px">${n}</span></div>
                <div class="meter" style="height:10px;background:#F5F1EC"><div style="width:${Math.max(2, (n / reqMax) * 100)}%;background:var(--${a.color}-main)"></div></div></div>`;
            }).join('')}
          </section>
          <section class="card grow" aria-labelledby="rule-h" style="flex:3 1 460px;gap:0;overflow:hidden">
            <div class="card-h"><h2 id="rule-h">규칙별 자동 전환 판단</h2><span class="muted" style="font-size:11.5px">승인율 90% 이상 · 반려 0건이면 켤 수 있어요</span></div>
            <div class="tbl-wrap"><table class="tbl" style="min-width:520px">
              <thead><tr><th scope="col" style="width:34%">규칙</th><th scope="col" style="width:14%;text-align:right">처리</th><th scope="col" style="width:16%;text-align:right">승인율</th><th scope="col" style="width:14%;text-align:right">반려</th><th scope="col" style="width:22%;text-align:right">모드</th></tr></thead>
              <tbody>${rules}</tbody>
            </table></div>
          </section>
        </div>
      </div>`;
    },
  });

  AX.act('rule-mode', (d) => {
    AX.set({ ruleModes: { ...AX.state.ruleModes, [d.id]: d.v } });
    const r = AX.mock.rules.find((x) => x.id === d.id);
    AX.toast(d.v === 'auto' ? `${r.name} 자동 모드를 켰습니다 (Mock)` : `${r.name} 승인 모드로 돌렸습니다`);
  });
})(window.AX);
