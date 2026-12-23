/* 브레인 화면 설정 (AX Hub 전용. Obsidian 설정과 따로 둔다).
 * 노트 이름이나 내용은 여기에 적지 않는다. 폴더 규칙만 둔다(공개 저장소).
 */
window.GRAPH_THEME = {
  // 그래프에서 숨길 폴더(브레인 기준 첫 폴더)와 파일 이름
  hideDirs: ['raw', 'inbox', 'guide'],
  hideFiles: ['AGENTS', 'CLAUDE', 'GEMINI'],
  hideOrphans: true,             // 연결이 하나도 없는 노트는 숨김

  // 폴더 → 몸 부위 (사람 그림 img/body.jpg). 위에서부터 먼저 맞는 것을 쓰고, 어디에도 안 맞으면 core
  // core = 머리 속 홀로그램 코어. 코어 노드는 구슬과 함께 돈다.
  regions: [
    ['wiki/projects', 'core'],
    ['wiki/dev', 'right'],
    ['wiki/study', 'left'],
    ['wiki/research', 'left'],
    ['journal', 'chest'],
    ['wiki/claude-code', 'lower'],
    ['wiki/taste', 'lower'],
  ],
  defaultRegion: 'core',

  // 부위 이름 (노드 정보 칸에 쓴다)
  regionInfo: {
    core:  { name: '코어',       desc: '프로젝트·허브' },
    left:  { name: '왼쪽 어깨',  desc: '공부·조사' },
    right: { name: '오른쪽 어깨', desc: '개발 기록' },
    chest: { name: '가슴',       desc: '일지' },
    lower: { name: '아래',       desc: '도구·취향' },
  },

  // 이름을 늘 보여 줄 노드: 연결 수 상위 비율과 최대 개수
  labelTop: 0.10,
  labelMax: 12,

  // 움직이는 빛 원
  pulse: { color: [140, 235, 255], speed: 0.55, ambientSpeed: 0.3 },
  coreSpin: 0.00012,             // 코어가 도는 빠르기 (1ms당 라디안)

  pollMs: 3000,                  // 화면을 연 동안 브레인 바뀜을 확인하는 간격
};
