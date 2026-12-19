/* 레지스트리: 앱이 아는 AI 에이전트·커넥터·메뉴 목록.
   새 AI나 커넥터를 추가할 때 고치는 곳은 여기 하나다.
   사이드바, 필터, Connectors 화면, 대시보드가 모두 이 목록을 읽는다.
   (나중에 백엔드가 connectors/ 폴더를 읽어 이 목록을 API로 내려주면 된다) */
(function (AX) {
  'use strict';

  AX.registry = {
    /* color: tokens.css의 --<id>-* 변수 이름 */
    agents: [
      {
        id: 'claude', name: 'Claude', icon: 'claude', color: 'claude', role: 'Primary · ClaudeDecider',
        module: 'llm/claude.py · ClaudeDecider', linked: true, primary: true,
        desc: '메일 분류, 답장 초안, 판단 이유. 도구는 직접 실행하지 않음',
      },
      {
        id: 'gpt', name: 'GPT', icon: 'gpt', color: 'gpt', role: 'Secondary · 미연동',
        module: 'llm/openai.py 없음', linked: false,
        desc: '코드 검증, 테스트 결과 요약',
      },
      {
        id: 'gemini', name: 'Gemini', icon: 'gemini', color: 'gemini', role: 'Secondary · 미연동',
        module: 'llm/gemini.py 없음', linked: false,
        desc: '긴 문서와 회의록 분석',
      },
    ],

    /* status: connected | syncing | setup | disconnected | soon */
    connectors: [
      { id: 'gmail', name: 'Gmail', icon: 'mail', status: 'connected', page: 'gmail', module: 'connectors/gmail.py · 2 actions', desc: '새 메일 감지와 답장 발송. historyId로 밀린 메일부터 처리', sync: '2분 전' },
      { id: 'notion', name: 'Notion', icon: 'doc', status: 'syncing', module: 'connectors/notion.py · 1 action', desc: '받은 메일 요약을 Meetings DB에 기록', sync: '방금' },
      { id: 'terminal', name: 'Terminal', icon: 'term', status: 'setup', module: 'connectors/terminal.py · 1 action', desc: '화이트리스트 명령만 실행. 메일에서 시작된 작업은 항상 차단', sync: '—' },
      { id: 'slack', name: 'Slack', icon: 'hash', status: 'soon', module: 'connectors/slack.py 없음', desc: '승인 대기 알림을 채널로 보내기' },
      { id: 'calendar', name: 'Google Calendar', icon: 'cal', status: 'soon', module: 'connectors/calendar.py 없음', desc: '면접·미팅 메일의 일정 충돌 확인' },
    ],

    /* AI가 아닌 실행 주체 (로그 필터용) */
    actors: [
      { id: 'rule', name: 'Rule', color: 'idle' },
      { id: 'system', name: 'System', color: 'idle' },
      { id: 'user', name: '사용자', color: 'idle' },
    ],

    nav: [
      { id: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
      { id: 'queue', label: 'Approval Queue', icon: 'queue', badge: 'pending' },
      { id: 'logs', label: 'Activity Logs', icon: 'logs' },
      { id: 'compare', label: 'Decision Compare', icon: 'compare' },
      { id: 'analytics', label: 'Analytics', icon: 'analytics' },
      { id: 'connectors', label: 'Connectors', icon: 'connectors' },
      { id: 'settings', label: 'Settings', icon: 'settings' },
    ],
  };

  AX.STATUS = {
    connected: { label: 'Connected', cls: 'bg-ok', dot: 'var(--ok)' },
    syncing: { label: 'Syncing', cls: 'bg-warn', dot: 'var(--warn)' },
    setup: { label: '설정 필요', cls: 'bg-idle', dot: '' },
    disconnected: { label: 'Disconnected', cls: 'bg-idle', dot: '' },
    soon: { label: '준비 중', cls: 'bg-idle', dot: 'var(--muted)' },
  };

  /* 에이전트 실행 상태 (Mock) */
  AX.RUN = {
    running: { label: 'Running', pulse: true },
    processing: { label: 'Processing', pulse: true },
    idle: { label: 'Idle', pulse: false },
    error: { label: 'Error', pulse: false },
  };

  AX.agent = (id) => AX.registry.agents.find((a) => a.id === id);
  AX.connector = (id) => AX.registry.connectors.find((c) => c.id === id);

  /* 실행 주체(에이전트 또는 Rule/System)의 색 묶음 */
  AX.colorsOf = (id) => {
    const a = AX.agent(id);
    if (a) return { main: `var(--${a.color}-main)`, tint: `var(--${a.color}-tint)`, text: `var(--${a.color}-text)` };
    return { main: 'var(--icon)', tint: 'var(--idle-tint)', text: 'var(--text-body)' };
  };
  AX.nameOf = (id) => (AX.agent(id) || AX.registry.actors.find((x) => x.id === id) || AX.connector(id) || { name: id }).name;
})(window.AX);
