(function (AX) {
  'use strict';
  const e = AX.esc;
  const ic = AX.icon;
  const ui = AX.ui;

  const TOGGLES = [
    ['notifyQueue', '승인 대기가 생기면 macOS 알림'],
    ['notifyError', '오류 · 실패 알림'],
    ['notifyDaily', '매일 18시 요약 알림'],
    ['fakeConnectors', '개발 중 가짜 커넥터 사용 (실제 발송 안 함)'],
  ];

  AX.page('settings', {
    title: 'Settings',
    status: '로컬 전용 · 127.0.0.1',
    render(st) {
      const conns = AX.registry.connectors;
      const soon = conns.filter((c) => c.status === 'soon').length;
      return `
      <div class="wrap">
        <div class="split" style="gap:20px">
          <nav aria-label="설정 항목" style="flex:1 1 180px;max-width:200px;display:flex;flex-direction:column;gap:2px">
            ${[['svc', '연결된 서비스'], ['api', 'Claude API'], ['agents', 'AI 에이전트'], ['rules', '자동화 규칙 · 실행 모드'], ['sec', '보안'], ['noti', '알림']].map((x, i) =>
              `<a class="nav${i === 0 ? ' active' : ''}" href="#s-${x[0]}" data-act="scroll-to" data-id="s-${x[0]}" style="height:32px">${x[1]}</a>`).join('')}
          </nav>
          <div class="grow" style="gap:16px">
            <section id="s-svc" class="card card-b" aria-labelledby="svc-h" style="display:flex;align-items:center;gap:16px;flex-wrap:wrap">
              <div style="flex:1 1 280px;display:flex;flex-direction:column;gap:8px">
                <h2 id="svc-h" style="font-size:14px;font-weight:600">연결된 서비스 · 커넥터</h2>
                <div class="chips">${conns.filter((c) => c.status !== 'soon').map((c) => `<span class="pill" style="background:var(--surface);border:1px solid #EDE9E3;font-weight:500;color:var(--text)">${ui.statusDot(c.status)}${e(c.name)}</span>`).join('')}${soon ? `<span class="muted" style="font-size:12px;align-self:center">+ 준비 중 ${soon}</span>` : ''}</div>
                <span class="muted" style="font-size:12px">연결·해제, 사이드바 고정, 새 커넥터 추가는 Connectors 화면에서 합니다. 토큰은 Keychain에만 저장됩니다.</span>
              </div>
              <a class="btn btn-secondary" href="#/connectors">커넥터 관리 →</a>
            </section>

            <div class="split">
              <section id="s-api" class="card card-b" aria-labelledby="api-h" style="flex:1 1 320px;min-width:0;display:flex;flex-direction:column;gap:14px">
                <h2 id="api-h" style="font-size:14px;font-weight:600">Claude API</h2>
                <div class="lab">API 키
                  <div style="display:flex;gap:8px">
                    <span class="field mono" style="flex:1;display:flex;align-items:center;background:var(--surface)" aria-label="저장된 API 키 (가려짐)">sk-ant-••••••••••••</span>
                    <button type="button" class="btn btn-secondary" data-act="toast" data-msg="키 변경은 백엔드가 생긴 뒤 Keychain에 저장됩니다 (Mock)">변경</button>
                  </div>
                  <span style="font-size:11.5px">macOS Keychain에만 저장, 화면과 로그에 평문으로 보이지 않음</span>
                </div>
                <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px">
                  <label class="lab" for="model">모델<select id="model" class="field" data-change="set-model"><option${st.model === 'claude-sonnet-5-5' ? ' selected' : ''}>claude-sonnet-5-5</option><option${st.model === 'claude-opus-5-5' ? ' selected' : ''}>claude-opus-5-5</option><option${st.model === 'claude-haiku-5-5' ? ' selected' : ''}>claude-haiku-5-5</option></select></label>
                  <label class="lab" for="limit">월 사용 한도 (USD)<input id="limit" class="field" type="number" min="1" value="${e(st.limit)}" data-change="set-limit"></label>
                </div>
              </section>
              <section id="s-agents" class="card card-b" aria-labelledby="ag-h" style="flex:1 1 320px;min-width:0;display:flex;flex-direction:column;gap:10px">
                <div style="display:flex;align-items:center"><h2 id="ag-h" style="font-size:14px;font-weight:600;flex:1">AI 에이전트</h2><a href="#/connectors/agents" style="font-size:12px;font-weight:500">+ 에이전트 추가</a></div>
                ${AX.registry.agents.map((a) => `
                  <div style="display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:10px;border:1px solid ${a.primary ? 'var(--claude-border)' : 'var(--border)'};${a.primary ? 'background:#FFFBF9' : ''}">
                    ${ui.agentTile(a, 28)}
                    <span style="flex:1;display:flex;flex-direction:column;gap:2px"><b style="font-weight:600">${e(a.name)}</b><span class="muted" style="font-size:11.5px">${e(a.desc)}</span></span>
                    ${a.primary ? '<span style="font-size:11.5px;font-weight:600;color:var(--claude-text)">Primary</span>' : a.linked ? '<span class="pill bg-ok">연결됨</span>' : '<a class="btn sm btn-secondary" href="#/connectors/agents">연동</a>'}
                  </div>`).join('')}
              </section>
            </div>

            <section id="s-rules" class="card" aria-labelledby="rules-h" style="overflow:hidden">
              <div class="card-h"><h2 id="rules-h">자동화 규칙 · 실행 모드</h2><button type="button" class="btn sm btn-secondary" data-act="toast" data-msg="규칙 편집기는 다음 단계에서 만듭니다">+ 규칙 추가</button></div>
              ${AX.mock.rules.map((r) => {
                const auto = st.ruleModes[r.id] === 'auto';
                return `<div style="display:flex;align-items:center;gap:14px;padding:12px 18px;border-bottom:1px solid #F5F2ED;flex-wrap:wrap">
                  <div style="flex:1 1 240px;display:flex;flex-direction:column;gap:3px"><b style="font-weight:600">${e(r.name)}</b><span class="muted" style="font-size:12px">${e(r.desc)}</span></div>
                  <span class="muted" style="font-size:11.5px">판단기 <b style="color:var(--claude-text);font-weight:600">Claude</b> · 승인율 ${r.rate}%</span>
                  <div class="seg" role="radiogroup" aria-label="${e(r.name)} 실행 모드">
                    <button type="button" role="radio" aria-checked="${!auto}" data-act="rule-mode" data-id="${r.id}" data-v="manual">승인</button>
                    <button type="button" role="radio" class="on-auto" aria-checked="${auto}" data-act="rule-mode" data-id="${r.id}" data-v="auto">자동</button>
                  </div>
                </div>`;
              }).join('')}
            </section>

            <div class="split">
              <section id="s-sec" class="card card-b" aria-labelledby="sec-h" style="flex:1 1 320px;min-width:0;display:flex;flex-direction:column;gap:12px">
                <h2 id="sec-h" style="font-size:14px;font-weight:600">보안</h2>
                ${[['메일에서 시작된 작업은 Terminal 금지', '코어에서 항상 막음 · 끌 수 없음'], ['메일 본문은 데이터로만 전달', 'Claude 출력은 정해진 JSON 형식만 받음']].map((x) => `
                  <div style="display:flex;gap:10px;align-items:flex-start"><span style="color:var(--claude-text);flex:none;margin-top:1px">${ic('lock', 16, 2)}</span><span style="display:flex;flex-direction:column;gap:2px"><b style="font-weight:600">${x[0]}</b><span class="muted" style="font-size:12px">${x[1]}</span></span></div>`).join('')}
                <div style="display:flex;flex-direction:column;gap:6px"><span class="muted" style="font-size:12px">Terminal 화이트리스트</span>
                  <div class="chips">${['pytest', 'git status', 'ls'].map((c) => `<code class="mono" style="padding:3px 8px;border-radius:6px;background:var(--sidebar);font-size:12px">${c}</code>`).join('')}</div></div>
              </section>
              <section id="s-noti" class="card card-b" aria-labelledby="noti-h" style="flex:1 1 320px;min-width:0;display:flex;flex-direction:column;gap:4px">
                <h2 id="noti-h" style="font-size:14px;font-weight:600;margin-bottom:6px">알림 · 개발 모드</h2>
                ${TOGGLES.map((t) => `<div style="display:flex;align-items:center;gap:12px;min-height:40px"><span id="lbl-${t[0]}" style="flex:1">${t[1]}</span>
                  <button type="button" class="switch" role="switch" aria-checked="${!!st.toggles[t[0]]}" aria-labelledby="lbl-${t[0]}" data-act="flip" data-k="${t[0]}"></button></div>`).join('')}
              </section>
            </div>
          </div>
        </div>
      </div>`;
    },
  });

  AX.act('flip', (d) => AX.set({ toggles: { ...AX.state.toggles, [d.k]: !AX.state.toggles[d.k] } }));
  AX.act('set-model', (d, el) => { AX.set({ model: el.value }); AX.toast('모델을 ' + el.value + '로 바꿨습니다 (Mock)'); });
  AX.act('set-limit', (d, el) => AX.set({ limit: el.value }));
  AX.act('scroll-to', (d, el, ev) => {
    ev.preventDefault();
    const t = document.getElementById(d.id);
    if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
})(window.AX);
