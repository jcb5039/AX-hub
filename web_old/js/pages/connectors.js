(function (AX) {
  'use strict';
  const e = AX.esc;
  const ic = AX.icon;
  const ui = AX.ui;

  const GUIDE = {
    connectors: {
      title: '새 커넥터 만들기',
      steps: [
        ['connectors/ 폴더에 파일 하나 추가', '예: connectors/slack.py'],
        ['BaseConnector를 상속', 'execute(action, params) 하나만 구현'],
        ['기능마다 JSON 스키마 정의', '나중에 Claude 도구 호출 규격으로 그대로 사용'],
        ['가짜 커넥터도 함께', 'fake_slack.py로 pytest 먼저 통과'],
        ['앱을 다시 켜면 자동 등록', '이 화면의 “추가 가능”에 나타나고, 연결 후 고정'],
      ],
      file: 'connectors/slack.py (예시)',
      code: 'class SlackConnector(BaseConnector):\n    name = "slack"\n    actions = {\n        "send_message": SEND_SCHEMA,\n    }\n\n    def execute(self, action, params):\n        ...',
      note: '코어 코드는 고치지 않습니다. 출처 태그 검사와 발송 한도는 코어가 모든 커넥터에 똑같이 적용합니다.',
    },
    agents: {
      title: '새 AI 에이전트 연결',
      steps: [
        ['llm/ 폴더에 공급자 파일 추가', '예: llm/openai.py'],
        ['Decider 규격 구현', '분류·초안·이유를 같은 JSON 형식으로 반환'],
        ['API 키는 Keychain에 저장', 'Settings에서 입력, 화면과 로그엔 평문 없음'],
        ['비교 모드로 먼저 돌리기', 'Decision Compare에서 Claude와 나란히 비교'],
      ],
      file: 'llm/openai.py (예시)',
      code: 'class OpenAIDecider(Decider):\n    name = "gpt"\n\n    def decide(self, mail):\n        ...  # Decision(reply, label,\n             #          draft, reason)',
      note: '폴더와 클래스 이름은 예시입니다. 기획서 v2의 Decider 인터페이스를 그대로 따릅니다.',
    },
  };

  const card = (item, isAgent) => {
    const pins = AX.state.pins;
    const soon = !isAgent && item.status === 'soon';
    const pinned = !!pins[item.id] && !soon;
    const status = isAgent
      ? (item.linked ? `<span class="pill bg-ok"><span class="dot" style="background:var(--ok)"></span>${item.primary ? 'Primary' : '연결됨'}</span>` : '<span class="pill bg-idle"><span class="dot ring"></span>미연동</span>')
      : ui.statusPill(item.status);
    const tile = isAgent ? ui.agentTile(item, 36)
      : `<span class="tile" style="width:36px;height:36px;background:var(--sidebar);color:var(--text-body)">${ui.connIcon(item, 18)}</span>`;
    const needs = isAgent ? !item.linked : item.status === 'setup' || item.status === 'disconnected';
    const action = soon
      ? '<button type="button" class="btn sm btn-secondary" disabled style="margin-left:auto">준비 중</button>'
      : needs
        ? `<button type="button" class="btn sm btn-primary" style="margin-left:auto" data-act="toast" data-msg="${e(item.name)} 연결은 백엔드가 생긴 뒤에 동작합니다 (Mock)">${isAgent ? '연동' : '연결'}</button>`
        : `<a class="btn sm btn-secondary" style="margin-left:auto" href="${item.page ? '#/' + item.page : '#/settings'}">${item.page ? '열기' : '설정'}</a>`;
    return `
    <article class="card ccard${isAgent && item.primary ? ' claude' : ''}">
      <div style="display:flex;align-items:flex-start;gap:12px">
        ${tile}
        <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:3px"><b style="font-size:14px;font-weight:600">${e(item.name)}</b><span class="mono muted" style="font-size:11px;word-break:break-all">${e(item.module)}</span></div>
        ${status}
      </div>
      <p style="font-size:12.5px;color:var(--text-body);line-height:1.5">${e(item.desc)}</p>
      <div class="c-foot">
        <button type="button" class="btn sm ${pinned ? 'btn-secondary' : 'btn-secondary'}" ${soon ? 'disabled' : ''} aria-pressed="${pinned}" data-act="pin" data-id="${item.id}"
          style="${pinned ? 'background:var(--claude-tint);border-color:var(--claude-border);color:var(--claude-text)' : ''}" aria-label="${pinned ? '사이드바 고정 해제' : '사이드바에 고정'}: ${e(item.name)}">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="${pinned ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h6l-1 6 4 3v2H6v-2l4-3z"/><path d="M12 14v7"/></svg>${soon ? '고정 불가' : pinned ? '고정됨' : '고정'}
        </button>
        ${action}
      </div>
    </article>`;
  };

  AX.page('connectors', {
    title: 'Connectors',
    status: (st) => {
      const c = AX.registry.connectors.filter((x) => x.status === 'connected' || x.status === 'syncing').length;
      const a = AX.registry.agents.filter((x) => x.linked).length;
      return `커넥터 ${c} · 에이전트 ${a} 연결됨`;
    },
    render(st, route) {
      const tab = route.arg === 'agents' ? 'agents' : 'connectors';
      const isA = tab === 'agents';
      const q = st.connQuery.trim().toLowerCase();
      const items = (isA ? AX.registry.agents : AX.registry.connectors).filter((x) => !q || x.name.toLowerCase().includes(q));
      const on = items.filter((x) => (isA ? x.linked : x.status !== 'soon'));
      const off = items.filter((x) => (isA ? !x.linked : x.status === 'soon'));
      const pinCount = AX.registry.agents.concat(AX.registry.connectors).filter((x) => st.pins[x.id] && x.status !== 'soon').length;
      const g = GUIDE[tab];
      const section = (title, list, withNew) => `
        <section style="display:flex;flex-direction:column;gap:10px">
          <h2 style="font-size:13px;font-weight:600;color:var(--text-body)">${title} <span class="muted" style="font-weight:500">${list.length}</span></h2>
          <div class="cgrid">
            ${list.map((x) => card(x, isA)).join('')}
            ${withNew ? `<a class="new-card" href="#guide" data-act="focus-guide"><span class="tile" style="width:36px;height:36px;background:var(--claude-tint);color:var(--claude-main)">${ic('plus', 18, 2.4)}</span><b style="font-weight:600">${g.title}</b><span class="muted" style="font-size:12px">${isA ? 'llm/ 폴더에 공급자 하나' : 'connectors/ 폴더에 파일 하나'}</span></a>` : ''}
          </div>
        </section>`;

      return `
      <div class="wrap" style="max-width:1320px">
        <div class="split">
          <main class="grow" style="gap:16px">
            <div class="sec-h">
              <div class="seg" role="tablist" aria-label="종류">
                <button type="button" role="tab" aria-selected="${!isA}" data-act="conn-tab" data-t="">커넥터 <span class="muted" style="font-weight:500">${AX.registry.connectors.length}</span></button>
                <button type="button" role="tab" aria-selected="${isA}" data-act="conn-tab" data-t="agents">AI 에이전트 <span class="muted" style="font-weight:500">${AX.registry.agents.length}</span></button>
              </div>
              <label class="search" style="flex:1 1 200px;max-width:320px">${ic('search', 14, 2)}<input id="conn-q" type="search" placeholder="이름으로 찾기" aria-label="이름으로 찾기" value="${e(st.connQuery)}" data-input="conn-query"></label>
              <a class="btn btn-primary" style="margin-left:auto" href="#guide" data-act="focus-guide">${ic('plus', 13, 2.6)}${isA ? '새 에이전트' : '새 커넥터'}</a>
            </div>
            <p class="muted" style="font-size:12.5px">사이드바에는 <b style="color:var(--text);font-weight:600">고정한 항목만</b> 보입니다. 지금 ${pinCount}개 고정됨 · 카드의 핀 버튼으로 바꿀 수 있어요. ${ui.mock()}</p>
            ${section('연결됨', on, false)}
            ${section(isA ? '추가 가능' : '추가 가능 · 준비 중', off, true)}
            ${items.length ? '' : '<div class="empty">찾는 이름이 없어요</div>'}
          </main>
          <aside class="side card" id="guide" tabindex="-1" aria-labelledby="guide-h" style="overflow:hidden;max-width:380px">
            <div class="card-h" style="flex-direction:column;align-items:flex-start;gap:3px;background:#FFFBF9"><span style="font-size:11.5px;color:var(--claude-text);font-weight:600">추가하는 방법</span><h2 id="guide-h" style="font-size:15px">${g.title}</h2></div>
            <ol class="steps">${g.steps.map((s, i) => `<li><span class="n">${i + 1}</span><span style="display:flex;flex-direction:column;gap:3px;line-height:1.5"><b style="font-weight:600">${e(s[0])}</b><span class="muted" style="font-size:12px">${e(s[1])}</span></span></li>`).join('')}</ol>
            <div style="padding:10px 18px 18px;display:flex;flex-direction:column;gap:6px">
              <span class="muted" style="font-size:11.5px">${e(g.file)}</span>
              <pre class="code" style="white-space:pre-wrap;word-break:break-word">${e(g.code)}</pre>
              <span class="muted" style="font-size:11.5px;line-height:1.5">${e(g.note)}</span>
            </div>
          </aside>
        </div>
      </div>`;
    },
  });

  AX.act('pin', (d) => {
    const on = !AX.state.pins[d.id];
    AX.set({ pins: { ...AX.state.pins, [d.id]: on } });
    AX.toast(`${AX.nameOf(d.id)}: ${on ? '사이드바에 고정했습니다' : '사이드바에서 뺐습니다'}`);
  });
  AX.act('conn-tab', (d) => AX.go('connectors' + (d.t ? '/' + d.t : '')));
  AX.act('conn-query', (d, el) => AX.set({ connQuery: el.value }));
  AX.act('focus-guide', (d, el, ev) => {
    ev.preventDefault();
    const g = document.getElementById('guide');
    if (g) { g.scrollIntoView({ behavior: 'smooth', block: 'start' }); g.focus({ preventScroll: true }); }
  });
})(window.AX);
