/* Mock 데이터. 실제 API가 생기기 전까지 화면을 채우는 가짜 값이다.
   모든 항목은 source: 'mock'으로 표시하고, 화면에는 MOCK 표시를 붙인다.
   이름과 주소는 지어낸 예시다. */
(function (AX) {
  'use strict';

  const emails = [
    {
      id: 'e1', source: 'mock', queueId: 'q1',
      from: '김서연', role: '채용 담당', addr: 'recruit@example.com', time: '10:38', date: '2026-12-18 10:38',
      subject: '다음 주 면접 일정 확인 부탁드립니다', importance: 'high',
      body: '안녕하세요, 지원해 주셔서 감사합니다.\n1차 면접을 다음 주 화요일(12/22) 오후 2시 또는 목요일(12/24) 오전 10시 중에 진행하려고 합니다. 가능하신 시간을 회신 부탁드립니다. 면접은 화상으로 진행되며 링크는 확정 후 보내드리겠습니다.\n감사합니다. 김서연 드림',
      checks: ['처음 받은 메일', '자동 발송 헤더 없음', 'noreply 아님', '시간당 발송 2 / 10'],
      rule: { reply: true, label: '일정 조율', reason: '제목 키워드 “면접”, “일정” 일치 · 규칙 #3 채용 메일' },
      claude: { reply: true, label: '일정 조율 · 채용', reason: '두 시간 중 하나를 골라 회신해 달라는 요청. 마감은 없지만 채용 건이라 빠른 회신이 좋음' },
      draft: '김서연 님, 안녕하세요.\n면접 기회를 주셔서 감사합니다. 다음 주 화요일(12/22) 오후 2시에 참석 가능합니다.\n화상 링크를 보내 주시면 미리 접속 환경을 확인해 두겠습니다.\n감사합니다.',
    },
    {
      id: 'e2', source: 'mock', queueId: 'q2',
      from: '이하늘', role: '', addr: 'haneul@example.net', time: '09:51', date: '2026-12-18 09:51',
      subject: '웹사이트 제작 견적 문의드립니다', importance: 'high',
      body: '안녕하세요. 포트폴리오 보고 연락드립니다.\n소규모 회사 소개 사이트(5페이지 내외)를 1월 중에 만들고 싶은데, 대략적인 견적과 가능한 일정을 알려주실 수 있을까요?\n이하늘 드림',
      checks: ['처음 받은 메일', '자동 발송 헤더 없음', 'noreply 아님', '시간당 발송 2 / 10'],
      rule: { reply: false, label: '광고 · 영업', reason: '제목에 “견적” 포함 · 처음 보는 도메인 → 규칙 #7 영업 메일로 분류' },
      claude: { reply: true, label: '업무 문의 · 견적', reason: '본문이 내게 직접 작업 범위와 가능 일정을 묻는 1:1 문의. 대량 발송 흔적(List-Id, 수신 거부 링크) 없음' },
      draft: '이하늘 님, 문의 감사합니다.\n원하시는 페이지 수와 일정 알려 주시면 이번 주 안에 견적을 정리해 보내 드리겠습니다.\n감사합니다.',
      approvedSide: 'claude',
    },
    {
      id: 'e3', source: 'mock', queueId: null, done: 'sent',
      from: '박준호', role: '', addr: 'junho@example.org', time: '10:12', date: '2026-12-18 10:12',
      subject: '프로젝트 미팅 자료 공유', importance: 'normal',
      body: '내일 미팅 전에 자료 먼저 공유드립니다. 확인 부탁드려요.',
      checks: ['처음 받은 메일', '자동 발송 헤더 없음', 'noreply 아님', '시간당 발송 1 / 10'],
      rule: { reply: true, label: '업무 · 자료 공유', reason: '같은 조직 도메인 + 첨부 파일 · 규칙 #5' },
      claude: { reply: true, label: '업무 · 자료 공유', reason: '자료 확인 요청. 짧은 수신 확인 답장이면 충분' },
      draft: '자료 잘 받았습니다. 미팅 전에 확인해 두겠습니다.',
    },
    {
      id: 'e4', source: 'mock', queueId: null, done: 'skipped', skipReason: 'List-Id 헤더 (자동 발송 메일)',
      from: 'GitHub', role: '', addr: 'notifications@github.com', time: '10:05', date: '2026-12-18 10:05',
      subject: '[ax-hub] CI passed on main', importance: 'low',
      body: 'All checks have passed.',
      checks: [], rule: { reply: false, label: '알림', reason: '자동 발송 헤더' }, claude: null,
    },
    {
      id: 'e5', source: 'mock', queueId: null, done: 'skipped', skipReason: 'noreply 주소',
      from: 'Notion', role: '', addr: 'notify@mail.notion.so', time: '09:30', date: '2026-12-18 09:30',
      subject: 'Weekly digest', importance: 'low',
      body: 'Here is what happened in your workspace this week.',
      checks: [], rule: { reply: false, label: '알림', reason: 'noreply 주소' }, claude: null,
    },
    {
      id: 'e6', source: 'mock', queueId: null, done: 'rejected',
      from: '최민재', role: '', addr: 'minjae@example.com', time: '09:02', date: '2026-12-18 09:02',
      subject: '점심 약속 시간 변경', importance: 'normal',
      body: '내일 점심 12시 반으로 옮겨도 될까?',
      checks: ['처음 받은 메일', '자동 발송 헤더 없음', 'noreply 아님', '시간당 발송 0 / 10'],
      rule: { reply: false, label: '개인', reason: '일치하는 규칙 없음' },
      claude: { reply: true, label: '개인 · 일정', reason: '시간 변경 확인 요청' },
      draft: '좋아, 12시 반에 보자!',
      approvedSide: 'rule',
    },
  ];

  const queue = [
    { id: 'q1', source: 'mock', emailId: 'e1', title: '면접 일정 회신', from: '메일 · 김서연', agent: 'claude', connector: 'gmail', action: 'send_reply()', reason: '두 시간 중 하나를 골라 달라는 요청. 화요일 14시로 회신 제안', time: '10:42',
      payload: '{\n  "connector": "gmail",\n  "action": "send_reply",\n  "thread_id": "18c3…a91",\n  "origin": "mail",\n  "decider": "claude"\n}' },
    { id: 'q2', source: 'mock', emailId: 'e2', title: '견적 문의 답장', from: '메일 · 이하늘', agent: 'claude', connector: 'gmail', action: 'send_reply()', reason: '견적 요청으로 판단. 규칙은 “답장 불필요”로 판단해 불일치', time: '09:52',
      payload: '{\n  "connector": "gmail",\n  "action": "send_reply",\n  "origin": "mail",\n  "decider": "claude",\n  "rule_match": false\n}' },
    { id: 'q3', source: 'mock', emailId: null, title: '미팅 자료 요약 기록', from: '메일 · 박준호', agent: 'gemini', connector: 'notion', action: 'create_page()', reason: '첨부 자료를 요약해 회의 DB에 기록', time: '10:13',
      payload: '{\n  "connector": "notion",\n  "action": "create_page",\n  "database": "Meetings",\n  "origin": "mail"\n}' },
    { id: 'q4', source: 'mock', emailId: null, title: '세미나 참석 확인', from: '메일 · 운영팀', agent: 'claude', connector: 'gmail', action: 'send_reply()', reason: '참석 여부 회신 요청. 일정 충돌 없음', time: '08:47',
      payload: '{\n  "connector": "gmail",\n  "action": "send_reply",\n  "origin": "mail",\n  "decider": "claude"\n}' },
    { id: 'q5', source: 'mock', emailId: null, title: '테스트 실행 요청', from: '메일 · 외부 발신자', agent: 'gpt', connector: 'terminal', action: 'run("pytest")', reason: '출처가 메일인 작업은 Terminal 커넥터를 호출할 수 없어 코어에서 막음', time: '08:20', blocked: true,
      payload: '{\n  "connector": "terminal",\n  "action": "run",\n  "origin": "mail",\n  "blocked": "mail_origin_terminal"\n}' },
  ];

  /* [시각, 실행 주체, 커넥터, 내용, 결과, 처리 시간, 오류] */
  const logs = [
    ['10:42:18', 'claude', 'gmail', '“면접 일정 확인” 분류 · 답장 초안 작성', 'ok', '4.3s', ''],
    ['10:42:15', 'rule', 'gmail', '같은 메일 규칙 판단 (규칙 #3 채용)', 'ok', '0.02s', ''],
    ['10:40:02', 'gemini', 'notion', '회의록 문서 요약', 'ok', '6.8s', ''],
    ['10:31:44', 'system', 'gmail', 'send_reply() — 박준호 답장 발송', 'ok', '1.2s', ''],
    ['10:13:09', 'gemini', 'notion', '미팅 자료 요약 → 승인함 등록', 'ok', '5.1s', ''],
    ['10:05:30', 'system', 'gmail', 'GitHub 알림 메일 거르기', 'skip', '0.01s', 'List-Id 헤더'],
    ['09:58:12', 'gpt', 'terminal', 'Codex 테스트 실행 (pytest)', 'ok', '18.4s', ''],
    ['09:52:40', 'claude', 'gmail', '“견적 문의” 판단 — 규칙과 불일치', 'ok', '3.9s', ''],
    ['09:30:05', 'system', 'gmail', 'Notion digest 거르기', 'skip', '0.01s', 'noreply 주소'],
    ['09:12:51', 'claude', 'gmail', '“세미나 안내” 분류', 'retry', '31.0s', 'timeout 30s · 1회 재시도'],
    ['08:20:17', 'gpt', 'terminal', '메일 출처 작업의 pytest 실행 요청', 'blocked', '0.00s', 'mail_origin_terminal'],
    ['08:02:33', 'claude', 'gmail', '밀린 메일 6건 처리 (잠자기 해제 후)', 'fail', '2.2s', '429 rate limit · 다음 주기에 처리'],
  ].map((r) => ({ time: r[0], actor: r[1], connector: r[2], task: r[3], result: r[4], dur: r[5], err: r[6], source: 'mock' }));

  const activity = [
    { t: '10:42', actor: 'claude', text: '새 이메일을 분석함', where: 'Gmail', result: 'ok', label: '성공' },
    { t: '10:42', actor: 'rule', text: '규칙 엔진과 Claude의 판단 결과가 일치함', where: '답장 필요 / 일정', result: 'ok', label: '일치', tagName: 'Rule ↔ Claude' },
    { t: '10:31', actor: 'user', text: '답장 초안을 승인함', where: 'Gmail', result: 'ok', label: '승인' },
    { t: '10:31', actor: 'system', text: 'Gmail 커넥터가 답장을 발송함', where: '1.2초', result: 'ok', label: '성공', tagName: 'Gmail' },
    { t: '10:05', actor: 'system', text: '자동 발송 메일이라 답장하지 않음', where: 'List-Id 헤더', result: 'skip', label: '건너뜀', tagName: '안전장치' },
    { t: '09:58', actor: 'gpt', text: 'Codex가 테스트 실행을 완료함', where: 'Terminal', result: 'ok', label: '성공', tagName: 'GPT · Codex' },
    { t: '09:40', actor: 'gemini', text: '회의록 문서를 분석함', where: 'Notion', result: 'ok', label: '성공' },
    { t: '09:12', actor: 'claude', text: '분류 응답 시간 초과, 1회 재시도 후 성공', where: 'Gmail', result: 'retry', label: '재시도' },
  ];

  AX.mock = {
    emails, queue, logs, activity,
    agentRun: {
      claude: { state: 'running', kind: 'Email Analysis', task: '답장 초안 작성 중 — “다음 주 면접 일정 확인 부탁드립니다”', last: '10:42', result: '성공', today: '18건', avg: '4.1초', step: 2 },
      gpt: { state: 'idle', kind: 'Code Verification', task: 'Codex 테스트 실행 완료', last: '09:58', result: '24 passed' },
      gemini: { state: 'processing', kind: 'Document Analysis', task: 'Notion 회의록 요약', last: '10:40', result: '진행 중' },
    },
    today: { processed: 18, delta: '+4', auto: 0, errors: 1 },
    cost: { used: 3.42, limit: 10, tokensIn: '412k', tokensOut: '96k', forecast: 7.9 },
    daily: [6, 9, 7, 11, 8, 4, 3, 10, 12, 9, 13, 8, 8, 18],
    approvals: { approved: 64, edited: 18, rejected: 8 },
    agentRequests: { claude: 412, gpt: 38, gemini: 21 },
    compare: { total: 18, match: 14 },
    rules: [
      { id: 'r3', name: '#3 채용 · 일정 회신', desc: '보낸 주소가 채용 도메인이거나 “면접”, “일정” 포함', handled: 42, rate: 95, rejected: 0 },
      { id: 'r5', name: '#5 미팅 자료 · 수신 확인', desc: '같은 조직 도메인 + 첨부 파일', handled: 27, rate: 81, rejected: 2 },
      { id: 'r7', name: '#7 영업 · 견적 문의', desc: '처음 보는 도메인 + “견적”, “제안” 포함', handled: 21, rate: 52, rejected: 6 },
    ],
  };

  /* 상태에서 계산하는 값 */
  AX.decisionOf = (qid) => AX.state.decisions[qid] || (AX.mock.queue.find((q) => q.id === qid) || {}).blocked && 'blocked' || 'pending';
  AX.pendingCount = () => AX.mock.queue.filter((q) => AX.decisionOf(q.id) === 'pending').length;
  AX.pendingByConnector = (cid) => AX.mock.queue.filter((q) => q.connector === cid && AX.decisionOf(q.id) === 'pending').length;
})(window.AX);
