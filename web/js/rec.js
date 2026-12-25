/* 녹음 분석 화면: 파일 넣기 → 나 고르기 → 검색 → 전체 대화 · 지난 기록.
 * 분석과 저장은 Python(desktop/recorder.py)이 하고, 여기서는 api.rec(할 일, 값)으로 부르고 그리기만 한다. */
(function () {
  'use strict';
  const root = document.getElementById('rec-view');
  const $ = (s, r = root) => r.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = (d, n = 16, f) => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="${f ? 'currentColor' : 'none'}" stroke="${f ? 'none' : 'currentColor'}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = {
    녹음: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>',
    영상: '<rect x="3" y="6" width="12" height="12" rx="2"/><path d="m15 10.5 6-3.5v10l-6-3.5"/>',
    링크: '<path d="M10 14a4 4 0 0 0 5.7 0l3.1-3.1a4 4 0 0 0-5.7-5.7L12 6.3M14 10a4 4 0 0 0-5.7 0l-3.1 3.1a4 4 0 0 0 5.7 5.7l1.1-1.1"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>', trash: '<path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13"/>',
    play: '<path d="M7 4.5v15l12.5-7.5z"/>', pause: '<path d="M6 5h4v14H6zM14 5h4v14h-4z"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3"/>',
    ctx: '<path d="M8 8l4-4 4 4M8 16l4 4 4-4M5 12h14"/>', out: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    back: '<path d="m14 6-6 6 6 6"/>', up: '<path d="m6 15 6-6 6 6"/>', down: '<path d="m6 9 6 6 6-6"/>', pen: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', find: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>', info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01"/>',
  };
  const fmt = (s) => [s / 3600, s / 60 % 60, s % 60].map((v) => String(Math.floor(v)).padStart(2, '0')).join(':');

  async function call(op, a) {
    const api = window.pywebview && window.pywebview.api;
    if (!api) return { ok: false, error: '앱에서만 쓸 수 있습니다' };
    try { return await api.rec(op, a || {}); } catch (e) { return { ok: false, error: '요청을 처리하지 못했습니다' }; }
  }

  /* ---- 상태 ---- */
  const S = { tab: 'files', slots: [null, null, null, null, null], tool: '', recs: [], q: '', want: '', batch: [], mode: 'situ', scope: 'all',
    phase: 'idle', p: 0, res: {}, err: '', open: {}, file: null, from: 'search', picks: [], pick: 0, ren: null };
  const cache = {};      // 기록 id → { meta, lines, audio }
  const audio = new Audio();
  audio.preload = 'metadata';
  let playing = { id: null, end: 0 };   // end: 짧게 듣기를 멈출 시각 (0이면 끝까지)
  let opened = false, pollT = 0;

  const rec = (id) => S.recs.find((r) => r.id === id);
  const isYt = (r) => /^https?:\/\/([\w-]+\.)*(youtube\.com|youtu\.be)\//i.test(r.url || '');
  const dateOf = (r) => { const d = new Date(r.at * 1000), z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}.${z(d.getMonth() + 1)}.${z(d.getDate())}`; };
  const speaker = (r, w) => r.me === w ? '<span class="ra-who me">나</span>' : `<span class="ra-who" title="${esc(r.who[w])}">${esc(r.who[w])}</span>`;
  const isOn = (id, l) => !audio.paused && playing.id === id && audio.currentTime >= l.t - .3 && audio.currentTime < l.e + .3;

  /* ---- 대화 띠 ---- 위 막대 = 나, 아래 막대 = 상대방. 높이 = 그 구간에서 말한 비율 */
  function strip(r, { hits = [], at = null, seek = false } = {}) {
    const N = r.strip.length;
    const out = r.strip.map(([w, v], i) => {
      const h = w < 0 ? .6 : 2 + v * 16, me = w >= 0 && w === r.me;
      return `<rect class="${me ? 'me' : 'ot'}" x="${i + .2}" width=".6" y="${me ? 19.4 - h : 20.6}" height="${h}"/>`;
    }).join('');
    return `<div class="strip"${seek ? '' : ' aria-hidden="true"'}><svg viewBox="0 0 ${N} 40" preserveAspectRatio="none">${out}</svg>${hits.map((l) => `<i style="left:${l.t / r.len * 100}%"></i>`).join('')}${at === null ? '' : `<b style="left:${at / r.len * 100}%"></b>`}${seek ? `<input type="range" min="0" max="${Math.floor(r.len)}" value="${Math.floor(at)}" data-seek aria-label="재생 위치">` : ''}</div>`;
  }

  /* ---- 1. 파일 넣기 ---- */
  const etaText = (s) => !s.eta ? '남은 시간 계산 중' : s.eta < 60 ? `약 ${s.eta}초 남음` : `약 ${Math.ceil(s.eta / 60)}분 남음`;
  const waitText = (s) => !s.eta || s.eta < 10 ? '곧 시작' : s.eta < 60 ? `약 ${Math.round(s.eta)}초 뒤 시작` : `약 ${Math.ceil(s.eta / 60)}분 뒤 시작`;
  function slotHtml(s, i) {
    const rm = `<button type="button" class="btn quiet icon" data-act="rm" data-i="${i}" aria-label="빼기" title="빼기">${ic(I.x)}</button>`;
    if (!s) return `<li class="slot empty"><span class="slot-ic">${i + 1}</span><div class="slot-add"><button type="button" class="btn" data-act="add" data-i="${i}">파일 넣기</button><span class="ra-hint or">또는</span><form class="slot-link" data-link="${i}">${ic(I.링크, 14)}<input aria-label="${i + 1}번 칸 링크" placeholder="영상 링크 붙여넣기" autocomplete="off" spellcheck="false"><button class="btn">받기</button></form></div></li>`;
    const base = `<span>${s.kind}</span>${s.len ? `<span class="ra-mono">${fmt(s.len)}</span>` : ''}`;
    const bar = `<div class="bar" role="progressbar" aria-valuenow="${Math.round(s.p)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${s.p}%"></i></div>`;
    const cancel = `<button type="button" class="btn" data-act="rm" data-i="${i}">취소</button>`;
    const V = {
      ready: [`<div class="slot-meta">${base}</div>`, rm],
      down: [`${bar}<div class="slot-meta"><span class="st go">링크에서 받는 중</span><span class="pct">${Math.round(s.p)}%</span></div>`, cancel],
      wait: [`<div class="slot-meta"><span class="st">차례 기다리는 중</span><span class="eta">${waitText(s)}</span>${base}</div>`, rm],
      run: [`${bar}<div class="slot-meta"><span class="st go">분석 중</span><span class="pct">${Math.round(s.p)}%</span><span class="eta">${etaText(s)}</span></div>`, cancel],
      done: [`<div class="slot-meta"><span class="st ok">완료</span>${base}</div>`, `<button type="button" class="btn" data-act="open" data-id="${s.id}" data-from="files">전체 대화</button>${rm}`],
      fail: [`<div class="slot-err">${esc(s.why)}</div>`, `${s.kind === '링크' ? `<button type="button" class="btn" data-act="add" data-i="${i}">파일 넣기</button>` : ''}<button type="button" class="btn" data-act="retry" data-i="${i}">다시 시도</button>${rm}`],
    }[s.st];
    return `<li class="slot ${s.st === 'fail' ? 'fail wide' : ''}" data-slot="${i}"><span class="slot-ic">${ic(I[s.kind], 18)}</span><div style="min-width:0"><div class="slot-name" title="${esc(s.name)}">${esc(s.name)}</div>${V[0]}</div><div class="slot-act">${V[1]}</div></li>`;
  }
  const seg = () => `<div class="seg" role="group" aria-label="찾는 방법"><button type="button" data-act="mode" data-m="word" aria-pressed="${S.mode === 'word'}">단어 검색</button><button type="button" data-act="mode" data-m="situ" aria-pressed="${S.mode !== 'word'}">상황 검색</button></div>`;
  const doneIds = () => S.slots.filter((s) => s && s.st === 'done').map((s) => s.id);
  const newOnes = () => doneIds().filter((id) => rec(id) && rec(id).me === null);   // 아직 '나'를 고르지 않은 파일
  function filesHtml() {
    const c = (st) => S.slots.filter((s) => s && s.st === st).length;
    const ready = c('ready'), run = c('run') + c('wait'), done = c('done');
    const right = run ? `<span class="ra-hint" role="status">${run + done}개 중 ${done}개 완료</span>${ready ? `<button type="button" class="btn primary big" data-act="start">${ready}개 더 분석</button>` : '<button type="button" class="btn primary big" disabled>분석 중</button>'}`
      : done && !ready ? `<button type="button" class="btn primary big" data-act="pick">${newOnes().length && S.mode === 'situ' ? '다음: 나 고르기' : S.want.trim() ? '결과 보기' : '검색하러 가기'}</button>`
      : `<button type="button" class="btn primary big" data-act="start" ${ready ? '' : 'disabled'}>${ready ? ready + '개 ' : ''}분석 시작</button>`;
    const hint = { ok: '최신 상태입니다', fail: '업데이트하지 못했습니다. 인터넷 연결을 확인하세요' }[S.tool] || '링크가 안 받아질 때 누르세요';
    return `<div class="ra-card"><ol class="slots">${S.slots.map(slotHtml).join('')}</ol><form class="ra-ask" data-ask><label for="ra-want">무엇을 찾을까요?</label><span class="q-box">${ic(I.find, 16)}<input id="ra-want" value="${esc(S.want)}" autocomplete="off" spellcheck="false"></span>${seg()}</form><div class="ra-foot"><button type="button" class="btn" data-act="tool" ${S.tool === 'busy' ? 'disabled' : ''}>${S.tool === 'busy' ? '업데이트하는 중…' : '영상 받기 도구 업데이트'}</button><span class="ra-hint opt">${hint}</span><span class="sp"></span>${right}</div></div>`;
  }

  /* ---- 2. 나 고르기 ---- */
  function pickHtml() {
    const c = cache[S.picks[S.pick]]; if (!c) return '<div class="ra-card"></div>';
    const r = c.meta;
    const rows = r.who.map((nm, w) => {
      const on = r.me === w;
      // 그 사람 말 가운데 알아보기 쉬운(긴) 문장 두 개를 나온 순서대로
      const qs = c.lines.filter((l) => l.w === w).sort((a, b) => Math.min(b.o.length, 40) - Math.min(a.o.length, 40)).slice(0, 2).sort((a, b) => a.t - b.t);
      const name = S.ren === w ? `<form data-ren="${w}"><input value="${esc(nm)}" aria-label="이름" maxlength="30"></form>` : `<b>${esc(nm)}</b>${on ? '<span class="ra-who me">나</span>' : ''}<button type="button" class="btn quiet icon" data-act="ren" data-w="${w}" aria-label="${esc(nm)} 이름 바꾸기" title="이름 바꾸기">${ic(I.pen, 14)}</button>`;
      return `<div class="pick ${on ? 'on' : ''}"><div class="pick-n">${name}</div><ul class="pick-q">${qs.map((l) => { const p = isOn(r.id, l); return `<li><button type="button" class="btn icon" data-act="play" data-id="${r.id}" data-t="${l.t}" data-e="${l.e}" aria-label="${p ? '멈춤' : '재생'}">${ic(p ? I.pause : I.play, 13, 1)}</button><span>${esc(l.o)}</span></li>`; }).join('')}</ul><button type="button" class="btn ${on ? 'primary' : ''}" data-act="me" data-w="${w}" aria-pressed="${on}">${on ? '나로 선택됨' : '이 사람이 나'}</button></div>`;
    }).join('');
    const last = S.pick === S.picks.length - 1;
    return `<div class="ra-card"><div class="pick-h"><h3>이 중에 누가 나인가요?</h3><div class="ra-hint">${S.pick + 1}/${S.picks.length} · ${esc(r.name)}</div></div><div class="ra-scroll">${rows}</div><div class="ra-foot"><button type="button" class="btn" data-act="skip">이 파일에는 내가 없어요</button><span class="sp"></span><button type="button" class="btn primary big" data-act="next" ${r.me === null || r.me < 0 ? 'disabled' : ''}>${!last ? '다음 파일' : S.from === 'talk' ? '대화로 돌아가기' : S.want.trim() ? '결과 보기' : '검색하러 가기'}</button></div></div>`;
  }

  /* ---- 3. 검색과 결과 ---- */
  function mark(txt, spans) {
    let out = '', p = 0;
    (spans || []).forEach(([a, b]) => { out += esc(txt.slice(p, a)) + '<mark>' + esc(txt.slice(a, b)) + '</mark>'; p = b; });
    return out + esc(txt.slice(p));
  }
  const text = (l, h, near) => `<div class="ra-tx">${mark(l.o, h && h.o)}${near ? '<span class="near" title="다르게 적혔지만 소리가 비슷합니다. 재생해서 확인하세요">비슷하게 들림</span>' : ''}${l.k ? `<span class="tr">${mark(l.k, h && h.k)}</span>` : ''}</div>`;
  const fileHead = (r, hits, plain) => `<div class="grp-h ${plain ? 'ra-plain' : ''}"><div class="grp-t">${ic(I[r.kind], 17)}<div><b title="${esc(r.name)}">${esc(r.name)}</b><small>${hits ? hits.length + '곳 · ' : ''}<span class="ra-mono">${fmt(r.len)}</span></small></div></div>${strip(r, { hits: (hits || []).map((h) => h.line) })}<button type="button" class="btn" data-act="open" data-id="${r.id}" data-from="search">전체 대화</button></div>`;
  function hitHtml(r, h) {
    const l = h.line, key = r.id + ':' + h.n, op = S.open[key] && cache[r.id], on = isOn(r.id, l);
    const ctx = (a, b) => op ? cache[r.id].lines.slice(Math.max(0, a), b).map((x) => `<div class="ln ctx"><time>${fmt(x.t)}</time>${speaker(r, x.w)}${text(x)}</div>`).join('') : '';
    const site = isYt(r) ? '유튜브' : '링크 열기';
    const play = `<button type="button" class="btn" data-act="play" data-id="${r.id}" data-t="${l.t}" data-e="${l.e}" title="${on ? '멈춤' : '재생'}">${ic(on ? I.pause : I.play, 13, 1)}<span class="lb">${on ? '멈춤' : '재생'}</span></button>`
      + (r.url ? `<button type="button" class="btn" data-act="site" data-id="${r.id}" data-t="${l.t}" title="${isYt(r) ? '유튜브에서 이 장면 열기' : '원래 페이지 열기'}">${ic(I.out, 14)}<span class="lb">${site}</span></button>` : '');
    return `<div class="hit ${on ? 'play' : ''}" data-hit="${key}">${ctx(h.n - 2, h.n)}<div class="ln"><time>${fmt(l.t)}</time>${speaker(r, l.w)}${text(l, h, h.near)}<div class="act">${play}<button type="button" class="btn quiet" data-act="ctx" data-id="${r.id}" data-k="${key}" aria-expanded="${!!op}" title="앞뒤 대화">${ic(I.ctx, 15)}<span class="lb">${op ? '접기' : '앞뒤 대화'}</span></button><button type="button" class="btn quiet icon" data-act="copy" data-id="${r.id}" data-n="${h.n}" aria-label="복사" title="복사">${ic(I.copy, 15)}</button></div></div>${ctx(h.n + 1, h.n + 3)}</div>`;
  }
  function searchHtml() {
    const fs = S.recs.filter((r) => S.scope === 'all' || S.scope === r.id || (S.scope === 'batch' && S.batch.includes(r.id))), word = S.mode === 'word';
    if (!S.recs.length) return `<div class="ra-card"><div class="ra-empty"><h3>검색할 파일이 없습니다</h3><p>먼저 녹음이나 동영상을 분석해 주세요.</p><div class="row"><button type="button" class="btn primary" data-act="tab" data-t="files">파일 넣기</button></div></div></div>`;
    const bar = `<form class="q" data-search><div class="q-row"><label class="q-box">${ic(I.find, 17)}<input id="ra-q" value="${esc(S.q)}" aria-label="검색어" autocomplete="off" spellcheck="false"></label>${S.phase === 'busy' ? '<button type="button" class="btn primary" data-act="stop">멈추기</button>' : '<button class="btn primary">검색</button>'}</div><div class="q-opt">${seg()}<label class="scope">찾을 범위<select data-scope><option value="all">전체 파일 (${S.recs.length}개)</option>${S.batch.length ? `<option value="batch" ${S.scope === 'batch' ? 'selected' : ''}>방금 분석한 파일 (${S.batch.length}개)</option>` : ''}${S.recs.map((r) => `<option value="${r.id}" ${S.scope === r.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label></div></form>`;
    const list = () => `<div class="ra-scroll">${fs.map((r) => fileHead(r, null, 1)).join('')}</div>`;
    let body;
    if (S.phase === 'idle') body = `<div class="ra-card"><div class="res-h"><h3>검색할 파일 ${fs.length}개</h3><p class="ra-hint">위로 솟은 막대는 나, 아래 막대는 상대방이 말한 부분입니다. 검색하면 찾은 곳이 노란 선으로 표시됩니다.</p></div>${list()}</div>`;
    else if (S.phase === 'busy') body = `<div class="ra-card"><div class="ra-busy" role="status"><b>검색 중…</b> <span class="ra-hint">“${esc(S.q)}”</span><div class="bar"><i style="width:${Math.max(2, S.p)}%"></i></div></div>${list()}</div>`;
    else if (S.phase === 'error') body = `<div class="ra-card"><div class="ra-empty"><h3>검색하지 못했습니다</h3><p>${esc(S.err)}</p></div></div>`;
    else {
      const g = fs.filter((r) => S.res[r.id]).map((r) => [r, S.res[r.id]]), n = g.reduce((a, x) => a + x[1].length, 0), near = g.reduce((a, x) => a + x[1].filter((h) => h.near).length, 0);
      const noMe = !word && fs.some((r) => r.me === null);
      body = (n ? `<div class="ra-card"><div class="res-h"><h3>“${esc(S.q)}” <span>총 ${n}곳</span></h3>${near ? `<p class="ra-hint">이 중 ${near}곳은 다르게 적혔지만 소리가 비슷한 곳입니다. 꼭 재생해서 확인하세요.</p>` : ''}</div><div class="ra-scroll">${g.map(([r, h]) => `<section>${fileHead(r, h)}${h.map((x) => hitHtml(r, x)).join('')}</section>`).join('')}</div></div><p class="note-l">${ic(I.info, 15)}잘못 들은 부분이 있을 수 있으니 중요한 내용은 재생해서 확인하세요${word ? '' : '. 상황 검색은 놓치는 곳이 있을 수 있어 단어 검색도 함께 써 보세요'}</p>`
        : `<div class="ra-card"><div class="ra-empty"><h3>“${esc(S.q)}” 검색 결과가 없습니다</h3><p>${word ? '말이 조금 달랐을 수 있습니다. 상황 검색은 비슷한 뜻의 대화까지 찾습니다.' : '상황을 다르게 적거나, 실제로 나온 단어로 찾아보세요.'}</p><div class="row"><button type="button" class="btn" data-act="mode" data-m="${word ? 'situ' : 'word'}">${word ? '상황 검색' : '단어 검색'}으로 바꾸기</button>${S.scope !== 'all' ? '<button type="button" class="btn" data-act="allscope">전체 파일에서 찾기</button>' : ''}</div></div></div>`)
        + (noMe ? `<p class="note-l">${ic(I.info, 15)}‘나’를 고르지 않은 파일이 있습니다. 전체 대화에서 ‘나 고르기’를 하면 더 정확해집니다</p>` : '');
    }
    return bar + body;
  }

  /* ---- 4. 전체 대화 ---- */
  const nowT = () => (S.file && playing.id === S.file ? audio.currentTime : 0);
  const nowLine = (c) => { const t = nowT() + .05; let a = -1; for (let i = 0; i < c.lines.length && c.lines[i].t <= t; i++) a = i; return a; };
  const hitsOf = (id) => (S.phase === 'done' && S.res[id]) || [];
  function talkHtml() {
    const c = cache[S.file]; if (!c) return '<div class="ra-card"></div>';
    const r = c.meta, h = hitsOf(r.id), by = {}, cur = nowLine(c);
    h.forEach((x) => { by[x.n] = x; });
    const rows = c.lines.map((l, i) => `<div class="ln ${i === cur ? 'ra-now' : ''}" data-ln="${i}" ${i === cur ? 'aria-current="true"' : ''}><button type="button" class="tm" data-act="seek" data-t="${l.t}" title="여기부터 재생">${fmt(l.t)}</button>${speaker(r, l.w)}${text(l, by[i])}</div>`).join('');
    const on = !audio.paused && playing.id === r.id;
    return `<div class="ra-card"><div class="tr-h"><button type="button" class="btn quiet icon" data-act="back" aria-label="뒤로" title="뒤로">${ic(I.back, 18)}</button><div class="ra-t"><b title="${esc(r.name)}">${esc(r.name)}</b><small>${r.kind} · ${dateOf(r)} 분석</small></div>${h.length ? `<div class="hitnav"><span>검색된 문장 ${h.length}곳</span><button type="button" class="btn quiet icon" data-act="hit" data-d="-1" aria-label="이전 검색 문장">${ic(I.up)}</button><button type="button" class="btn quiet icon" data-act="hit" data-d="1" aria-label="다음 검색 문장">${ic(I.down)}</button></div>` : ''}<button type="button" class="btn" data-act="repick" data-id="${r.id}">나 ${r.me === null ? '' : '다시 '}고르기</button>${r.url ? `<button type="button" class="btn" data-act="site" data-id="${r.id}">${ic(I.out, 14)}${isYt(r) ? '유튜브에서 열기' : '링크 열기'}</button>` : ''}</div><div class="ra-scroll lines">${rows}</div><div class="player"><button type="button" class="pp" data-act="toggle" aria-label="${on ? '멈춤' : '재생'}">${ic(on ? I.pause : I.play, 17, 1)}</button><span class="ra-mono cur">${fmt(nowT())}</span>${strip(r, { hits: h.map((x) => x.line), at: nowT(), seek: true })}<span class="ra-mono tot">${fmt(r.len)}</span></div></div>`;
  }

  /* ---- 5. 지난 기록 ---- */
  function histHtml() {
    if (!S.recs.length) return '<div class="ra-card"><div class="ra-empty"><h3>아직 분석한 기록이 없습니다</h3><p>파일을 분석하면 여기에 남아, 다시 분석하지 않고 바로 열 수 있습니다.</p><div class="row"><button type="button" class="btn primary" data-act="tab" data-t="files">파일 넣기</button></div></div></div>';
    return `<div class="ra-card"><div class="rec-h"><b>기록 ${S.recs.length}개</b><span class="ra-sp"></span><button type="button" class="btn quiet" data-act="del" data-id="all">전체 지우기</button></div><div class="ra-scroll">${S.recs.map((r) => `<div class="rec"><span class="slot-ic">${ic(I[r.kind], 18)}</span><b title="${esc(r.name)}">${esc(r.name)}</b><span class="d">${dateOf(r)}</span><span class="l ra-mono">${fmt(r.len)}</span><span class="k">${r.kind}</span><span class="act"><button type="button" class="btn" data-act="open" data-id="${r.id}" data-from="hist">열기</button><button type="button" class="btn quiet icon" data-act="del" data-id="${r.id}" aria-label="${esc(r.name)} 지우기" title="지우기">${ic(I.trash)}</button></span></div>`).join('')}</div></div>`;
  }
  function ask(id) {
    const d = $('#ra-dlg'), all = id === 'all';
    d.innerHTML = `<h3>${all ? `기록 ${S.recs.length}개를 모두 지울까요?` : `“${esc(rec(id).name)}” 기록을 지울까요?`}</h3><p>지우면 되돌릴 수 없습니다</p><div><button type="button" class="btn" data-act="no" autofocus>취소</button><button type="button" class="btn danger" data-act="yes" data-id="${id}">${all ? '전체 지우기' : '지우기'}</button></div>`;
    d.showModal();
  }

  /* ---- 그리기 ---- */
  let composing = false, late = false;
  function render(keep) {
    if (composing && keep) { late = true; return; }   // 한글을 조합하는 중에 다시 그리면 글자가 깨진다
    const sc = $('.ra-scroll, .slots'), y = keep && sc ? sc.scrollTop : 0;
    // 다시 그려도 쓰던 글자와 커서가 사라지지 않게 한다 (링크 칸, 검색칸)
    const typed = [...root.querySelectorAll('.slot-link input')].map((e) => [e.closest('form').dataset.link, e.value]);
    const f = document.activeElement, fk = f && root.contains(f) && f.tagName === 'INPUT' && f.type !== 'range' ? (f.id ? '#' + f.id : f.closest('[data-link]') ? `[data-link="${f.closest('[data-link]').dataset.link}"] input` : '') : '';
    const pos = fk ? f.selectionStart : 0;
    const q0 = $('#ra-q'), was = q0 && q0.defaultValue, draft = q0 && q0.value;
    $('#ra-body').innerHTML = { files: filesHtml, pick: pickHtml, search: searchHtml, talk: talkHtml, hist: histHtml }[S.tab]();
    typed.forEach(([i, v]) => { const e = $(`[data-link="${i}"] input`); if (e) e.value = v; });
    const q1 = $('#ra-q'); if (q0 && q1 && q1.defaultValue === was) q1.value = draft;   // 검색어가 바뀐 것이 아니면 쓰던 글자를 둔다
    const nf = fk && $(fk); if (nf) { nf.focus(); nf.setSelectionRange(pos, pos); }
    const on = { pick: S.from === 'talk' ? 'search' : 'files', talk: S.from }[S.tab] || S.tab;
    root.querySelectorAll('#ra-tabs button').forEach((b) => { b.classList.toggle('on', b.dataset.t === on); b.setAttribute('aria-current', b.dataset.t === on ? 'page' : 'false'); });
    const s2 = $('.ra-scroll, .slots'); if (s2) s2.scrollTop = y;
  }
  let tt;
  const toast = (m) => { const t = $('#ra-toast'); t.textContent = m; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => { t.hidden = true; }, 2600); };
  const fail = (r) => { if (!r.ok) toast(r.error); return r.ok; };
  const scrollLn = (i) => { const e = $(`[data-ln="${i}"]`), b = $('.lines'); if (e && b) b.scrollTop = e.offsetTop - b.offsetTop - b.clientHeight / 2 + 20; };

  async function loadRecs() { const r = await call('records'); if (r.ok) S.recs = r.records; }
  async function load(id) {
    if (cache[id]) return cache[id];
    const r = await call('record', { id });
    if (!fail(r)) return null;
    return (cache[id] = { meta: r.meta, lines: r.lines, audio: r.audio });
  }
  function setMeta(m) { if (cache[m.id]) cache[m.id].meta = m; const i = S.recs.findIndex((r) => r.id === m.id); if (i >= 0) S.recs[i] = m; }

  /* ---- 상태 받아오기: 받거나 분석하거나 찾는 동안에만 0.7초마다 ---- */
  const shape = (s) => JSON.stringify([s.slots.map((x) => x && [x.st, x.name, x.len, x.why, x.id]), s.tool]);
  async function poll() {
    clearTimeout(pollT); pollT = 0;
    const r = await call('state');
    if (r.ok) {
      const ch = shape(r) !== shape(S), fin = r.slots.some((s, i) => s && s.st === 'done' && !(S.slots[i] && S.slots[i].id === s.id));
      S.slots = r.slots; S.tool = r.tool;
      if (fin) await loadRecs();
      side();
      if (S.tab === 'files') { if (ch) render(1); else bars(); } else if (fin && S.tab !== 'pick' && S.tab !== 'talk' && S.phase !== 'busy') render(1);
    }
    if (S.phase === 'busy') await pollFind();
    const live = S.tool === 'busy' || S.phase === 'busy' || S.slots.some((s) => s && /^(down|wait|run)$/.test(s.st));
    if (live && !pollT) pollT = setTimeout(poll, 700);
  }
  function bars() {
    S.slots.forEach((s, i) => {
      const e = $(`[data-slot="${i}"]`), b = e && $('.bar', e); if (!s || !e) return;
      if (!b) { const t = $('.eta', e); if (t) t.textContent = waitText(s); return; }
      $('i', b).style.width = s.p + '%'; b.setAttribute('aria-valuenow', Math.round(s.p)); $('.pct', e).textContent = Math.round(s.p) + '%';
      const t = $('.eta', e); if (t) t.textContent = s.st === 'wait' ? waitText(s) : etaText(s);
    });
  }
  function side() {   // 왼쪽 메뉴: 다른 화면에 있어도 진행을 알 수 있게
    const n = S.slots.filter((s) => s && (s.st === 'run' || s.st === 'wait')).length;
    document.getElementById('wk-rec-st').textContent = n ? '분석 중' : '';
  }
  async function pollFind() {
    const key = S.key, f = await call('search_state');
    if (!f.ok || S.key !== key || f.key !== key) return;
    if (f.phase === 'busy') { S.p = f.p; const i = $('.ra-busy .bar i'); if (i) i.style.width = Math.max(2, f.p) + '%'; return; }
    S.phase = f.phase; S.res = f.res || {}; S.err = f.error || '';
    if (S.tab === 'search') render();
  }
  async function search() {
    stopPlay();
    if (!S.q.trim()) { S.phase = 'idle'; S.res = {}; return render(); }
    S.phase = 'busy'; S.p = 0; S.res = {}; S.open = {}; S.key = null; render();
    const r = await call('search', { q: S.q, mode: S.mode, scope: S.scope === 'batch' ? S.batch : S.scope });
    if (!r.ok) { S.phase = 'error'; S.err = r.error; return render(); }
    S.key = r.key; S.phase = r.phase; S.res = r.res || {};
    if (r.phase === 'busy') poll(); else render();
  }

  /* ---- 재생 ---- */
  function stopPlay() { audio.pause(); }
  async function playAt(id, t, end) {
    const c = await load(id); if (!c) return;
    if (playing.id !== id || !audio.src) audio.src = c.audio;
    playing = { id, end: end || 0 };
    const go = () => { audio.currentTime = t; audio.play().catch(() => toast('재생하지 못했습니다')); };
    if (audio.readyState >= 1) go(); else audio.addEventListener('loadedmetadata', go, { once: true });
  }
  function paint() {   // 재생 위치만 바꾼다
    const c = S.tab === 'talk' && cache[S.file]; if (!c || playing.id !== S.file) return;
    $('.player .cur').textContent = fmt(audio.currentTime);
    $('.player .strip b').style.left = audio.currentTime / c.meta.len * 100 + '%';
    $('[data-seek]').value = audio.currentTime;
    const n = nowLine(c), old = $('.ln.ra-now');
    if (old && +old.dataset.ln === n) return;
    if (old) { old.classList.remove('ra-now'); old.removeAttribute('aria-current'); }
    const e = $(`[data-ln="${n}"]`); if (!e) return;
    e.classList.add('ra-now'); e.setAttribute('aria-current', 'true');
    const b = $('.lines').getBoundingClientRect(), q = e.getBoundingClientRect();
    if (!audio.paused && (q.bottom > b.bottom || q.top < b.top)) scrollLn(n);
  }
  audio.addEventListener('timeupdate', () => { if (playing.end && audio.currentTime >= playing.end) audio.pause(); paint(); });
  ['play', 'pause'].forEach((n) => audio.addEventListener(n, () => { if (opened && S.tab !== 'files' && S.tab !== 'hist' && S.ren === null) render(1); }));
  audio.addEventListener('error', () => { if (audio.getAttribute('src')) toast('소리를 불러오지 못했습니다'); });

  async function openTalk(id, from, t) {
    stopPlay(); if (!(await load(id))) return;
    if (playing.id !== id) { audio.src = cache[id].audio; playing = { id, end: 0 }; }
    S.file = id; S.from = from; S.tab = 'talk'; playing.end = 0;
    if (t !== undefined) audio.currentTime = t;
    render();
    const h = hitsOf(id); if (from === 'search' && h.length) scrollLn(h[0].n);
  }
  async function openPick(ids, from) { S.picks = ids; S.pick = 0; S.from = from; S.ren = null; if (!(await load(ids[0]))) return; S.tab = 'pick'; render(); }
  async function nextPick() {
    S.ren = null; stopPlay();
    if (S.pick < S.picks.length - 1) { S.pick++; if (await load(S.picks[S.pick])) render(); return; }
    if (S.from === 'talk') return openTalk(S.picks[0], S.back || 'hist');
    toResults();
  }
  // 처음 화면에 적어 둔 내용이 있으면 바로 찾는다
  function toResults() {
    S.tab = 'search'; S.batch = doneIds(); S.scope = S.batch.length ? 'batch' : 'all'; S.phase = 'idle'; S.res = {};
    if (S.want.trim()) { S.q = S.want.trim(); search(); } else render();
  }
  const pickId = () => S.picks[S.pick];

  const A = {
    tab: async (d) => { stopPlay(); S.tab = d.t; if (d.t !== 'files') await loadRecs(); render(); },
    add: async (d) => { const r = await call('pick', { i: +d.i }); if (fail(r) && r.left) toast(`칸이 모자라 ${r.left}개는 넣지 못했습니다`); poll(); },
    rm: async (d) => { fail(await call('rm', { i: +d.i })); poll(); },
    retry: async (d) => { fail(await call('retry', { i: +d.i })); poll(); },
    start: async () => { fail(await call('start')); poll(); },
    tool: async () => { fail(await call('tool')); poll(); },
    pick: async () => { await loadRecs(); const n = newOnes(); if (n.length && S.mode === 'situ') openPick(n, 'files'); else toResults(); },
    repick: (d) => { S.back = S.from; openPick([d.id], 'talk'); },
    me: async (d) => { const r = await call('set', { id: pickId(), me: +d.w }); if (fail(r)) { setMeta(r.meta); render(1); } },
    skip: async () => { const r = await call('set', { id: pickId(), me: -1 }); if (fail(r)) { setMeta(r.meta); nextPick(); } },
    next: nextPick,
    ren: (d) => { S.ren = +d.w; render(1); const i = $('[data-ren] input'); i.focus(); i.select(); },
    mode: (d) => { if (S.tab === 'files') { S.mode = d.m; return render(1); } const v = $('#ra-q'); if (v) S.q = v.value; if (S.phase === 'busy') A.stop(); S.mode = d.m; if (S.phase === 'done' && S.q.trim()) search(); else render(); },
    allscope: () => { S.scope = 'all'; search(); },
    stop: () => { S.key = null; S.phase = 'idle'; call('search_stop'); render(); },
    play: (d) => { const l = { t: +d.t, e: +d.e }; if (isOn(d.id, l)) audio.pause(); else playAt(d.id, Math.max(0, l.t - .2), l.e + .3); },
    toggle: () => { if (!audio.paused) return audio.pause(); return playAt(S.file, nowT()); },
    seek: (d) => playAt(S.file, +d.t),
    ctx: async (d) => { if (await load(d.id)) { S.open[d.k] = !S.open[d.k]; render(1); } },
    copy: async (d) => {
      const c = await load(d.id); if (!c) return;
      const l = c.lines[d.n], m = c.meta;
      try { await navigator.clipboard.writeText(`[${fmt(l.t)}] ${m.me === l.w ? '나' : m.who[l.w]}: ${l.o}${l.k ? '\n(번역) ' + l.k : ''}`); toast('복사했습니다'); } catch (e) { toast('복사하지 못했습니다'); }
    },
    site: async (d) => { stopPlay(); fail(await call('open_at', { id: d.id, t: d.t === undefined ? nowT() : +d.t })); },
    open: (d) => openTalk(d.id, d.from),
    back: async () => { stopPlay(); S.tab = S.from; await loadRecs(); render(); },
    hit: (d) => {
      const h = hitsOf(S.file), t = nowT(), up = +d.d > 0;
      const x = up ? h.find((k) => k.line.t > t + .1) || h[0] : [...h].reverse().find((k) => k.line.t < t - .1) || h[h.length - 1];
      audio.currentTime = x.line.t; paint(); scrollLn(x.n);
    },
    del: (d) => ask(d.id), no: () => $('#ra-dlg').close(),
    yes: async (d) => {
      $('#ra-dlg').close(); stopPlay(); audio.removeAttribute('src'); playing = { id: null, end: 0 };
      if (!fail(await call('delete', { id: d.id }))) return;
      Object.keys(cache).forEach((k) => { if (d.id === 'all' || d.id === k) delete cache[k]; });
      S.batch = d.id === 'all' ? [] : S.batch.filter((x) => x !== d.id);
      if (S.scope === 'batch' && !S.batch.length) S.scope = 'all';
      S.phase = 'idle'; S.res = {}; if (S.scope === d.id || d.id === 'all') S.scope = 'all';
      await loadRecs(); await poll(); render(1); toast('지웠습니다');
    },
  };
  root.addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b && !b.disabled) A[b.dataset.act](b.dataset); });
  root.addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target;
    if (f.dataset.link) { const i = f.querySelector('input'); if (i.value.trim() && fail(await call('link', { i: +f.dataset.link, url: i.value }))) { i.value = ''; poll(); } }
    else if (f.dataset.ren) { if (S.ren === null) return; S.ren = null; const r = await call('set', { id: pickId(), w: +f.dataset.ren, name: f.querySelector('input').value }); if (fail(r)) setMeta(r.meta); render(1); }
    else if (f.matches('[data-ask]')) { const b = $('.ra-foot .btn.primary'); if (b && !b.disabled) b.click(); }
    else { S.q = $('#ra-q').value; search(); }
  });
  root.addEventListener('focusout', (e) => { const f = e.target.closest('[data-ren]'); if (f && S.ren !== null) setTimeout(() => S.ren !== null && f.isConnected && f.requestSubmit(), 0); });
  root.addEventListener('change', (e) => { if (e.target.matches('[data-scope]')) { S.scope = e.target.value; S.q = $('#ra-q').value; if (S.phase === 'done' && S.q.trim()) search(); else if (S.phase === 'busy') A.stop(); else render(); } });
  root.addEventListener('compositionstart', () => { composing = true; });
  root.addEventListener('compositionend', () => { composing = false; if (late) { late = false; setTimeout(() => render(1), 0); } });
  root.addEventListener('input', (e) => {
    if (e.target.id === 'ra-want') { S.want = e.target.value; const b = $('.ra-foot [data-act=pick]'); if (b && b.textContent !== '다음: 나 고르기') b.textContent = S.want.trim() ? '결과 보기' : '검색하러 가기'; }
    if (e.target.matches('[data-seek]')) { playing.end = 0; audio.currentTime = +e.target.value; paint(); } });

  window.RecView = {
    async open() { opened = true; await loadRecs(); await poll(); render(1); },
    close() { opened = false; stopPlay(); },
  };
})();
