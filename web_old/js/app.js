/* 앱 시작: 처음 상태를 만들고 화면을 그린다. */
(function (AX) {
  'use strict';
  const prefs = AX.loadPrefs();

  const defaultPins = {};
  AX.registry.agents.forEach((a) => { defaultPins[a.id] = true; });
  AX.registry.connectors.forEach((c) => { defaultPins[c.id] = c.status !== 'soon'; });

  AX.state = {
    /* 저장되는 값 (사이드바 접기, 그룹 펼침, 고정 목록) */
    collapsed: !!prefs.collapsed,
    groups: Object.assign({ agents: true, services: true, workspace: true }, prefs.groups),
    pins: Object.assign(defaultPins, prefs.pins),

    /* 새로고침하면 처음으로 돌아가는 값 (Mock) */
    decisions: {},
    drafts: {},
    editing: null,
    gmailSel: 'e1',
    gmailFilter: 'all',
    gmailQuery: '',
    queueSel: 'q1',
    queueConn: 'all',
    logActor: 'all',
    logConn: 'all',
    compareSel: 'e2',
    connQuery: '',
    ruleModes: { r3: 'manual', r5: 'manual', r7: 'manual' },
    toggles: { notifyQueue: true, notifyError: true, notifyDaily: false, fakeConnectors: true },
    model: 'claude-sonnet-5-5',
    limit: '10',
  };

  window.addEventListener('hashchange', AX.render);
  AX.render();
})(window.AX);
