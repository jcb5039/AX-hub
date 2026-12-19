(function (AX) {
  'use strict';
  const e = AX.esc;
  const ic = AX.icon;
  const ui = AX.ui;

  const kpi = (label, val, sub, claude) => `
    <div class="card kpi${claude ? ' claude' : ''}"><span class="k-label">${label}</span><span class="k-val" style="font-size:26px${claude ? ';color:var(--claude-text)' : ''}">${val}</span>${sub}</div>`;

  AX.page('compare', {
    title: 'Decision Compare',
    status: 'RuleDecider + ClaudeDecider 병행',
    render(st, route) {
      const list = AX.mock.emails.filter((m) => m.claude && m.rule);
      const id = route.arg || st.compareSel;
      const m = list.find((x) => x.id === id) || list.find((x) => x.claude.reply !== x.rule.reply) || list[0];
      const c = AX.mock.compare;
      const pct = Math.round((c.match / c.total) * 100);
      const mism = list.filter((x) => x.claude.reply !== x.rule.reply);
      const pickedClaude = mism.filter((x) => x.approvedSide === 'claude').length;
      const pickedRule = mism.filter((x) => x.approvedSide === 'rule').length;

      const diffReply = m.rule.reply !== m.claude.reply;
      const diffLabel = m.rule.label !== m.claude.label;
      const diffCount = (diffReply ? 1 : 0) + (diffLabel ? 1 : 0);
      const W = 'background:#FFFAF0';
      const C = 'background:#FFFCFA';
      const badge = (diff) => diff ? '<span class="pill bg-warn">불일치</span>' : '<span class="pill bg-ok">일치</span>';
      const d = m.queueId ? AX.decisionOf(m.queueId) : null;
      const approved = m.approvedSide || (d === 'approved' || d === 'edited' ? 'claude' : null);
      const approvedLabel = d === 'edited' || m.approvedSide === 'claude' ? '수정 후 승인' : '승인';
      const chosen = `<span class="pill" style="background:var(--claude-btn);color:#fff">${ic('check', 12, 2.6)}${approvedLabel}</span>`;

      return `
      <div class="wrap">
        <section class="kpis" aria-label="비교 요약">
          ${kpi('판단 일치율', pct + '%', `<div class="meter" role="img" aria-label="${c.total}건 중 ${c.match}건 일치" style="height:6px"><div style="width:${pct}%;background:var(--claude-main)"></div></div>`)}
          ${kpi('비교한 메일', c.total, `<span class="k-sub">일치 ${c.match} · 불일치 ${c.total - c.match}</span>`)}
          ${kpi('불일치 때 내가 고른 판단', `Claude ${pickedClaude} <span class="muted" style="font-size:15px;font-weight:500">/ Rule ${pickedRule}</span>`, `<span class="k-sub">이 화면의 예시 ${mism.length}건 기준</span>`, true)}
          ${kpi('평균 판단 시간', '4.1s <span class="muted" style="font-size:15px;font-weight:500">vs 0.02s</span>', '<span class="k-sub">Claude vs Rule</span>')}
        </section>
        <div class="split">
          <nav class="card side" aria-label="비교한 메일" style="max-width:280px;padding:8px;display:flex;flex-direction:column;gap:2px">
            <div class="muted" style="padding:8px 10px 6px;font-size:11px;font-weight:600;letter-spacing:.06em;display:flex;justify-content:space-between">최근 비교${ui.mock()}</div>
            ${list.map((x) => {
              const diff = x.claude.reply !== x.rule.reply;
              const on = x.id === m.id;
              return `<button type="button" data-act="compare-select" data-id="${x.id}" aria-current="${on}" style="display:flex;align-items:center;gap:10px;padding:10px;border-radius:9px;border:0;background:${on ? 'var(--claude-tint)' : 'transparent'};text-align:left">
                <span class="${diff ? 'bg-warn' : 'bg-ok'}" style="width:20px;height:20px;border-radius:50%;display:grid;place-items:center;font-weight:700;font-size:12px;flex:none">${diff ? '≠' : '='}</span>
                <span style="flex:1;min-width:0;display:flex;flex-direction:column;gap:2px"><span style="font-weight:${on ? 600 : 500};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${e(x.subject)}</span><span class="muted" style="font-size:11.5px">${e(x.from)} · ${e(x.time)}</span></span>
              </button>`;
            }).join('')}
          </nav>
          <section class="grow" aria-labelledby="cmp-h">
            <div class="sec-h"><h2 id="cmp-h" style="font-size:16px;font-weight:650">${e(m.subject)}</h2>
              ${diffCount ? `<span class="pill bg-warn">${diffCount}개 항목 불일치</span>` : `<span class="pill bg-ok">${ic('check', 12, 2.6)}모두 일치</span>`}
              <a href="#/gmail" data-act="open-mail" data-id="${m.id}" style="margin-left:auto;font-size:12px;font-weight:500">메일 열기 →</a></div>
            <div class="card tbl-wrap">
              <table class="tbl" style="min-width:680px">
                <thead><tr>
                  <th scope="col" style="width:16%">항목</th><th scope="col" style="width:33%">RuleDecider</th>
                  <th scope="col" style="width:37%;background:var(--claude-tint);color:var(--claude-text)">ClaudeDecider</th><th scope="col" style="width:14%">일치</th>
                </tr></thead>
                <tbody>
                  <tr><th scope="row" class="muted" style="font-weight:500;text-align:left;padding:13px 14px;${diffReply ? W : ''}">답장 필요 여부</th>
                    <td style="font-weight:600;${diffReply ? W : ''}">${m.rule.reply ? '필요' : '불필요'}</td><td style="font-weight:600;color:var(--claude-text);${diffReply ? 'background:#FFF6F1' : C}">${m.claude.reply ? '필요' : '불필요'}</td><td style="${diffReply ? W : ''}">${badge(diffReply)}</td></tr>
                  <tr><th scope="row" class="muted" style="font-weight:500;text-align:left;padding:13px 14px;${diffLabel ? W : ''}">이메일 분류</th>
                    <td style="${diffLabel ? W : ''}">${e(m.rule.label)}</td><td style="${diffLabel ? 'background:#FFF6F1' : C}">${e(m.claude.label)}</td><td style="${diffLabel ? W : ''}">${badge(diffLabel)}</td></tr>
                  <tr><th scope="row" class="muted" style="font-weight:500;text-align:left;padding:13px 14px">판단 이유</th>
                    <td style="color:var(--text-body);line-height:1.55">${e(m.rule.reason)}</td><td style="color:var(--text-body);line-height:1.55;${C}">${e(m.claude.reason)}</td><td class="muted">—</td></tr>
                  <tr><th scope="row" class="muted" style="font-weight:500;text-align:left;padding:13px 14px">답장 초안</th>
                    <td class="muted">규칙 판단기는 초안을 만들지 않음</td><td style="line-height:1.6;white-space:pre-line;${C}">${e(m.draft)}</td><td class="muted">—</td></tr>
                  <tr><th scope="row" class="muted" style="font-weight:500;text-align:left;padding:13px 14px">내가 승인한 판단</th>
                    <td>${approved === 'rule' ? chosen : ''}</td><td style="${C}">${approved === 'claude' ? chosen : approved ? '' : '<span class="muted">아직 승인 전</span>'}</td>
                    <td class="muted" style="font-size:11.5px">${approved ? (approved === 'claude' ? 'Claude 쪽' : 'Rule 쪽') : '—'}</td></tr>
                </tbody>
              </table>
            </div>
            ${diffCount ? `<div style="display:flex;gap:10px;align-items:flex-start;padding:12px 14px;border-radius:12px;background:var(--surface);border:1px solid #EDE9E3;font-size:12.5px;color:var(--text-body);line-height:1.55">
              <span style="color:var(--icon);flex:none;margin-top:2px">${ic('info')}</span>
              <span>규칙은 “${e(m.rule.label)}”, Claude는 “${e(m.claude.label)}”로 봤어요. 이런 불일치가 쌓이면 규칙을 고칠 근거가 됩니다. <a href="#/settings" style="font-weight:500">규칙 보기</a></span></div>` : ''}
          </section>
        </div>
      </div>`;
    },
  });

  AX.act('compare-select', (d) => { AX.state.compareSel = d.id; AX.go('compare/' + d.id); });
})(window.AX);
