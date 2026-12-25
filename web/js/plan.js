/* 기획 화면: 초안(내가 먼저) → 검토(AI가 질문) → 조사 → 검증 루프 → 확정 · 비교.
 * 저장·첨부·AI 호출은 Python(desktop/planner.py)이 하고, 여기서는 api.plan(할 일, 값)으로 부르고 그리기만 한다.
 * 원칙: 무엇이든 내가 먼저 쓰고, AI와의 상의는 그다음이다. */
(function () {
  'use strict';
  const root = document.getElementById('plan-view'), dialog = document.getElementById('pl-dlg');
  const $ = (s, r = root) => r.querySelector(s), $$ = (s, r = root) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const copy = (o) => JSON.parse(JSON.stringify(o));
  const STEP = [['draft', '초안'], ['review', '검토'], ['research', '조사'], ['loop', '검증 루프'], ['final', '확정']];
  const RES = ['무엇을 모르나', '어떤 결정에 필요한가', '어디서 찾나', '언제 끝내나'], LOOP = [['확인', 'how'], ['안 되면', 'fail'], ['나를 부를 때', 'call']];
  const CTX = [['왜', 'why'], ['누구를 위해', 'who'], ['상황', 'sit'], ['하지 않을 것', 'not']];

  async function call(op, a) {
    const api = window.pywebview && window.pywebview.api;
    if (!api) return { ok: false, error: '앱에서만 쓸 수 있습니다' };
    try { return await api.plan(op, a || {}); } catch (e) { return { ok: false, error: '요청을 처리하지 못했습니다' }; }
  }

  /* ---- 상태 ---- */
  let P = [], N = { pairs: {} };
  const S = { tab: 'plan', proj: '', on: null, step: 'draft', view: 'doc', a: null, b: null, pop: null, base: '', projects: [], video: true };
  const AI = {};     // 기획 id → 지금 도는 AI 일
  const ERR = {};    // 기획 id → 마지막 AI 오류
  let opened = false, loaded = false;
  const cur = () => P.find((p) => p.id === S.on);
  const mineP = () => P.filter((p) => p.proj === S.proj);
  const blank = (title) => ({ id: [...crypto.getRandomValues(new Uint8Array(6))].map((x) => x.toString(16).padStart(2, '0')).join(''), proj: S.proj, title, prob: '', why: '', who: '', sit: '', not: '', feat: [''], ord: [['', ''], ['', '']], res: [['', '', '', '']], how: '', fail: '', call: '', top: 0, orig: null, rev: false, q: [], nq: 0, plus: 0, chk: [], sug: [], auto: [], talk: {}, loop0: null, fixed: 0, pub: false, stale: false, att: {}, dr: {}, made: Date.now() / 1000 });
  const left = (p) => p.q.filter((q) => !q.a).length;
  const day = (t) => { const d = new Date(t * 1000); return `${d.getFullYear() === new Date().getFullYear() ? '' : d.getFullYear() + '년 '}${d.getMonth() + 1}월 ${d.getDate()}일`; };
  const slug = (t) => t.trim().replace(/[\s/\\:*?"<>|#%[\]()`]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') || '기획';
  const file = (p) => esc(slug(p.title)) + '.md';
  const loopOk = (p) => !!(p.how.trim() && p.fail.trim() && p.call.trim()), resOk = (p) => p.res.some((r) => r[0].trim());

  /* ---- 저장 ---- 바뀐 것이 있으면 0.3초 뒤에 저장한다. 한 번에 하나씩, 순서대로 보낸다 */
  const SV = {};
  let seq = Date.now();
  const clean = (p) => { const { orig, busy, pub, ...r } = p; return { ...r, sug: p.sug.map(({ ask, ...g }) => (ask ? { ...g, st: null } : g)), auto: p.auto.map(({ ed, ...a }) => a) }; };
  const status = (t, bad) => { const e = $('#pl-sv'); if (e) { e.textContent = t; e.classList.toggle('bad', !!bad); } };
  const bodyOf = (p) => JSON.stringify({ ...clean(p), stale: false });
  function keep(p = cur()) {
    if (!p) return;
    const s = SV[p.id] ||= { last: '' }, j = JSON.stringify(clean(p));
    if (j === s.last) return;
    const body = bodyOf(p);
    if (p.pub && s.last && s.body !== body && !p.stale) p.stale = true;   // '다시 공개'가 표시를 지운 것은 고친 것이 아니다
    s.body = body;
    s.last = JSON.stringify(clean(p)); s.dirty = true;
    if (p === cur()) status('저장하는 중');
    clearTimeout(s.t); s.t = setTimeout(() => flush(p), 300);
  }
  async function flush(p) {
    const s = SV[p.id] ||= { last: '' };
    clearTimeout(s.t);
    if (s.run) return s.run;
    s.run = (async () => {
      while (s.dirty) {
        s.dirty = false;
        const r = await call('save', { plan: clean(p), seq: ++seq, md: p.fixed ? md(p) : null });
        if (!r.ok) { s.dirty = true; if (p === cur()) status('저장하지 못했습니다. 다시 해 보는 중입니다', true); s.t = setTimeout(() => flush(p), 3000); return false; }
      }
      if (p === cur()) status('저장됨');
      return true;
    })();
    const r = await s.run; s.run = null; return r;
  }
  let nt = 0;
  const keepNote = () => { clearTimeout(nt); nt = setTimeout(() => call('note', { note: N, seq: ++seq }).then((r) => { if (!r.ok) toast(r.error); }), 300); };
  const pair = () => N.pairs[`${S.a}|${S.b}`] ||= { t: '', att: {} };

  /* ---- 첨부 ---- 입력칸마다 링크·사진·동영상을 붙인다. 열쇠는 입력칸 이름 */
  const CLIP = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m20 11.5-8.2 8.2a5 5 0 0 1-7.1-7.1l8.6-8.6a3.4 3.4 0 0 1 4.8 4.8l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.7-7.7"/></svg>';
  const PLAY = '<i class="pl-play" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 12 12"><path d="M3 1.5v9l7.5-4.5z" fill="#fff"/></svg></i>';
  const home = (k) => (k === 'note' ? 'compare' : S.on), box = (k) => (k === 'note' ? pair().att : cur().att);
  const src = (x, id) => `${S.base}/${id}/${x.f}`;
  const url = (t) => esc(t).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}">${u}</a>`);
  const media = (x, id) => (x.k === 'vid' ? `<video src="${esc(src(x, id))}#t=0.1" preload="metadata" muted playsinline></video>` : `<img src="${esc(src(x, id))}" alt="" loading="lazy">`);
  function atts(list, key, id = S.on) {
    if (!list || !list.length) return '';
    return `<div class="pl-at">${list.map((x, i) => `<div class="${x.k === 'link' ? 'pl-ln' : 'pl-md'}">${x.k === 'link' ? `<a href="${esc(x.u)}" title="${esc(x.u)}">${esc(x.u.replace(/^https?:\/\/(www\.)?/, ''))}</a>` : `<button type="button" data-act="see" data-u="${esc(src(x, id))}" data-k="${x.k}" data-n="${esc(x.n)}" aria-label="${esc(x.n)} 크게 보기">${media(x, id)}${x.k === 'vid' ? PLAY : ''}</button>`}${key ? `<button type="button" class="rm" data-act="rmatt" data-key="${esc(key)}" data-i="${i}" aria-label="${esc(x.n || x.u)} 빼기">×</button>` : ''}</div>`).join('')}</div>`;
  }
  /* 모든 입력칸의 겉 틀: 글 + 첨부 단추 + 붙인 것 */
  const wrap = (key, inner) => `<div class="pl-fw" data-key="${esc(key)}">${inner}<button type="button" class="pl-clip" data-act="clip" data-key="${esc(key)}" title="링크·사진·동영상 첨부" aria-label="링크·사진·동영상 첨부" aria-expanded="${S.pop === key}">${CLIP}</button>${S.pop === key ? `<div class="pl-pop"><button type="button" data-act="pick" data-key="${esc(key)}">사진·동영상 고르기</button><div><input type="url" data-link="${esc(key)}" aria-label="링크 주소" placeholder="링크 붙여 넣기"><button type="button" class="btn" data-act="addlink" data-key="${esc(key)}">넣기</button></div></div>` : ''}${atts(box(key)[key], key, home(key))}</div>`;
  const ta = (f, v, ph, cls = '') => wrap(f, `<textarea class="pl-ta ${cls} ${v ? '' : 'no'}" rows="1" data-f="${f}" aria-label="${ph}" placeholder="${ph}">${esc(v)}</textarea>`);
  const cell = (f, v, ph) => ta(f, v, ph, 'pl-cell');
  /* 아직 답하기를 누르지 않은 글. 화면을 다시 그리거나 앱을 껐다 켜도 남는다 */
  const draft = (key, l, ph, v = '', rows = 1) => wrap(key, `<textarea class="pl-dr" rows="${rows}" data-dr="${esc(key)}" aria-label="${esc(l)}" placeholder="${ph}">${esc(cur().dr[key] ?? v)}</textarea>`);
  function addAtt(id, key, x, to) { (to[key] ||= []).push(x); S.pop = null; if (id === 'compare') keepNote(); else keep(P.find((p) => p.id === id)); render(true); }
  async function files(key, fs) {
    const id = home(key), to = box(key);
    if (!S.base) return toast('첨부를 받을 준비가 되지 않았습니다. 앱을 다시 켜 주세요');
    for (const f of fs) {
      toast(`붙이는 중 · ${f.name || '사진'}`, true);
      const name = f.name || '붙여 넣은 사진.' + ((f.type.split('/')[1] || 'png').replace('jpeg', 'jpg'));
      let r;
      try { r = await (await fetch(`${S.base}/${id}/${encodeURIComponent(name)}`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: f })).json(); } catch (e) { r = { ok: false, error: '파일을 붙이지 못했습니다' }; }
      if (!r.ok) return toast(r.error);
      addAtt(id, key, r.att, to);
    }
    toast('붙였습니다');
  }
  /* 줄이 빠지면 뒤쪽 줄의 첨부도 한 칸씩 당긴다 */
  function pull(p, name, at) { const n = {}; Object.entries(p.att).forEach(([k, v]) => { const m = k.match(new RegExp(`^${name}\\.(\\d+)(.*)$`)); if (!m || +m[1] < at) n[k] = v; else if (+m[1] > at) n[`${name}.${m[1] - 1}${m[2]}`] = v; }); p.att = n; }

  /* ---- AI ---- */
  async function ask(p, kind, extra) {
    if (AI[p.id]) return null;
    AI[p.id] = kind; delete ERR[p.id]; badge(); if (p === cur()) soft();
    const r = await call('ai', { id: p.id, kind, plan: clean(p), ...extra });
    delete AI[p.id]; badge();
    if (!r.ok) ERR[p.id] = r.error;
    else if (r.miss && r.miss.length) toast(`AI에게 보여 주지 못한 첨부가 있습니다: ${r.miss.join(', ')}`);
    return r.ok && !r.stopped ? r : null;
  }
  const badge = () => { document.getElementById('ag-pl-st').textContent = Object.keys(AI).length ? '진행 중' : ''; };
  async function review(p) {
    const r = await ask(p, 'review');
    if (r) {
      Object.assign(p, { q: r.questions.map((q) => ({ t: q.t, d: q.d, n: q.n })), auto: r.decided, sug: [...p.sug, ...r.suggestions.map((g) => ({ s: 'review', t: g.t, w: g.w }))], rev: true });
      p.nq = p.q.length; keep(p);
    }
    if (p === cur()) soft();
  }
  /* 내 답 때문에 새로 생긴 질문이 있는지 뒤에서 확인한다. 그동안 다음 질문에 답할 수 있다.
   * 늘어나는 질문은 기획 하나에 PLUS개까지만 묻고, 넘은 것은 'AI가 정한 것'에 넣는다. 처음 질문은 줄이지 않는다 */
  const PLUS = 3;
  async function more(p) {
    while (p.chk.length && !AI[p.id]) {
      const now = [...p.chk], r = await ask(p, 'more', { new: now });
      if (!r) break;
      p.chk = p.chk.filter((t) => !now.includes(t));
      const all = r.questions.filter((q) => !p.q.some((x) => x.t === q.t) && !p.auto.some((x) => x.t === q.t)), add = all.splice(0, Math.max(0, PLUS - p.plus)), rest = all;
      add.forEach((q) => { q.plus = true; q.n = `${p.q.some((x) => x.t === q.because) ? `'${q.because}'에 답해서` : '방금 답 때문에'} 질문이 ${add.length}개 늘었습니다${q.n ? '. ' + q.n : ''}`; delete q.because; });
      p.q.push(...add); p.nq += add.length; p.plus += add.length;   // 처음 질문을 다 물은 뒤에 묻는다
      if (rest.length) { p.auto.push(...rest.map((q) => ({ t: q.t, d: q.d }))); if (p === cur()) toast(`더 묻지 않고 'AI가 정한 것'에 ${rest.length}개를 넣었습니다`); }
      keep(p);
      if (p === cur()) soft();
    }
    if (p === cur()) soft();
  }
  async function talk(p, kind) {
    if (kind === 'loop' && !p.loop0) p.loop0 = { how: p.how, fail: p.fail, call: p.call };
    const r = await ask(p, kind);
    if (r) {
      p.talk[kind] = true;
      p.sug.push(...r.suggestions.filter((g) => !p.sug.some((x) => x.t === g.t)).map((g) => (kind === 'loop' ? { s: kind, t: g.t, w: g.w, f: g.field, x: g.text } : { s: kind, t: g.t, w: g.w, row: [g.what || g.t, g.why, g.where, g.until] })));
      keep(p);
    } else if (ERR[p.id]) toast(ERR[p.id]);
    if (p === cur()) { soft(); const c = $('.pl-sc'); if (r && c && S.step === kind) c.scrollTop = c.scrollHeight; }
  }

  /* ---- 화면 ---- */
  const add = (a, t) => `<button type="button" class="pl-add" data-act="${a}">+ ${t}</button>`;
  const next = (t, b) => `<footer class="pl-next"><span>${t}</span>${b}</footer>`;
  const LG = '<span class="pl-lg"><img src="img/claude.png" alt="Claude"></span>';
  const tag = (k) => ({ add: '<span class="pl-tag m">내가 추가</span>', me: '<span class="pl-tag m">내가 정함</span>', y: '<span class="pl-tag y">받아들임</span>', x: '<span class="pl-tag x">거절</span>' }[k]);
  const wait = (t) => `<div class="pl-wait" role="status"><i></i><span>${t}</span><button type="button" class="btn" data-act="halt">멈추기</button></div>`;
  function sugs(p, s) {
    const l = p.sug.map((g, i) => (g.s !== s ? '' : `<li><div class="t"><div><b>${esc(g.t)}</b><small>${esc(g.st && !g.ask ? '이유: ' + (g.r || '적지 않음') : g.w)}</small>${g.x ? `<small>덧붙일 글: ${esc(g.x)}</small>` : ''}${g.st && !g.ask ? atts(p.att['why:' + g.t]) : ''}</div>${g.st && !g.ask ? `${tag(g.st)}<button type="button" class="pl-link" data-act="undo" data-i="${i}">바꾸기</button>` : g.ask ? '' : `<button type="button" class="btn" data-act="sug" data-i="${i}" data-v="x">거절</button><button type="button" class="btn" data-act="sug" data-i="${i}" data-v="y">받기</button>`}</div>${g.ask ? `<form class="pl-rs" data-why="${i}">${draft('why:' + g.t, '이유', g.st === 'y' ? '왜 받나요?' : '왜 거절하나요?')}<button type="button" class="btn" data-act="undo" data-i="${i}">취소</button><button class="btn primary">${g.st === 'y' ? '받기' : '거절'}</button></form>` : ''}</li>`)).join('');
    return l ? `<ul class="pl-sg">${l}</ul>` : '<p class="pl-none">더 제안할 것이 없다고 합니다.</p>';
  }
  const V = {
    draft: (p) => [`<div class="pl-sc"><section class="pl-s"><h4>문제</h4>${ta('prob', p.prob, '지금 무엇이 불편하거나 잘못됐나요?')}</section>
      <section class="pl-s"><h4>컨텍스트</h4><div class="pl-g"><div><h5>왜 만드나요</h5>${ta('why', p.why, '이것으로 이루려는 것')}</div><div><h5>누구를 위한 건가요</h5>${ta('who', p.who, '쓰는 사람')}</div><div><h5>지금 상황</h5>${ta('sit', p.sit, 'AI가 알아야 할 사정')}</div><div><h5>하지 않을 것</h5>${ta('not', p.not, '이번에 만들지 않는 것')}</div></div></section>
      <section class="pl-s"><h4>기능</h4><table class="pl-tb"><tbody>${p.feat.map((f, i) => `<tr><td>${cell(`feat.${i}`, f, '누르면 무엇이 보이나요?')}</td></tr>`).join('')}</tbody></table>${add('addfeat', '기능 추가')}</section>
      <section class="pl-s"><h4>순서와 통과 기준</h4><table class="pl-tb pl-or"><thead><tr><th></th><th>무엇부터 만드나요</th><th style="width:52%">무엇이 되면 다음으로 가나요</th></tr></thead><tbody>${p.ord.map((o, i) => `<tr><td>${i + 1}</td><td>${cell(`ord.${i}.0`, o[0], '만들 것')}</td><td>${cell(`ord.${i}.1`, o[1], '○○하면 ○○가 보인다')}</td></tr>`).join('')}</tbody></table>${add('addord', '단계 추가')}</section></div>`,
      p.orig ? next('첫 원본은 따로 보관돼 있습니다', '<button type="button" class="pl-link" data-act="orig">원본 보기</button><button type="button" class="btn primary" data-act="step" data-s="review">검토로 가기</button>') : next('누르는 순간의 글이 첫 원본으로 보관됩니다', '<button type="button" class="btn primary" data-act="review">검토받기</button>')],
    review: (p) => {
      if (!p.rev) return [`<div class="pl-sc"><section class="pl-s">${AI[p.id] ? wait('Claude가 초안과 브레인을 읽고 있습니다. 1~2분쯤 걸리고, 다른 탭을 써도 됩니다.') : `<h4>${ERR[p.id] ? '질문을 받지 못했습니다' : '아직 질문을 받지 않았습니다'}</h4><p class="pl-none">${esc(ERR[p.id] || '초안은 그대로 있습니다.')}</p><button type="button" class="btn primary" data-act="again">질문받기</button>`}</section></div>`, ''];
      const n = left(p), i = p.q.findIndex((q) => !q.a), q = p.q[i], au = p.auto.filter((a) => !a.m).length, done = p.q.filter((x) => x.a), chk = AI[p.id] === 'more' && p.chk.length > 0, bad = !chk && p.chk.length && ERR[p.id];
      return [`<div class="pl-bar" role="status">${n ? `<b>꼭 답할 것 ${n}개 남음</b>` : chk ? '<b>마지막 답을 확인하는 중</b>' : '<b class="z">꼭 답할 것을 다 답했습니다</b>'}<span class="pl-pips" aria-hidden="true">${p.q.map((x) => `<i class="${x.a ? 'ok' : ''}"></i>`).join('')}</span><span class="f">${n && chk ? '방금 답 때문에 늘어날 질문이 있는지 보는 중' : ''}</span><button type="button" class="pl-link" data-act="toauto">AI가 정한 것 ${au}개</button>${n || chk ? '<button type="button" class="btn" data-act="stop">그만하기</button>' : ''}</div>
        <div class="pl-sc">${q ? `<form class="pl-card" data-ans="${i}">${q.n ? `<p class="n">${esc(q.n)}</p>` : ''}<div class="h">${LG}<p>${esc(q.t)}</p></div><p class="pl-if">답하지 않으면 AI가 이렇게 정합니다: <em>${esc(q.d)}</em></p>${draft('ans:' + q.t, '답', '내 생각을 적으세요', '', 2)}<div class="pl-fr"><button type="button" class="btn" data-act="asai" data-i="${i}">AI 생각대로</button><button class="btn primary">답하기</button></div></form>` : ''}
        ${bad ? `<p class="pl-warn">새로 생긴 질문이 있는지 확인하지 못했습니다. ${esc(ERR[p.id])} <button type="button" class="pl-link" data-act="more">다시 확인</button></p>` : ''}
        <section class="pl-s"><h4>AI의 기능 제안</h4>${sugs(p, 'review')}</section>
        <section class="pl-s" data-sec="auto"><h4>묻지 않고 AI가 정한 것</h4>${p.auto.length ? `<ul class="pl-au">${p.auto.map((a, k) => `<li><span>${esc(a.t)}</span>${a.ed ? `<form class="pl-rs" style="flex:1;margin:0" data-au="${k}">${draft('au:' + a.t, a.t, '', a.m || a.d)}<button class="btn primary">저장</button></form>` : `<span>${esc(a.m || a.d)}${atts(p.att['au:' + a.t])}</span>${a.m ? tag('me') : ''}<button type="button" class="pl-link" data-act="mine" data-i="${k}">${a.m ? '바꾸기' : '내가 정하기'}</button>`}</li>`).join('')}</ul>` : '<p class="pl-none">없음</p>'}</section>
        ${done.length ? `<section class="pl-s"><h4>답한 것</h4><ul class="pl-lg2">${done.map((x) => `<li>${tag(x.by)}<span>${esc(x.t)}</span><small>${url(x.a)} <button type="button" class="pl-link" data-act="reans" data-i="${p.q.indexOf(x)}">바꾸기</button>${atts(p.att['ans:' + x.t])}</small></li>`).join('')}</ul></section>` : ''}</div>`,
        next(n ? `${n}개를 더 답하면 다음으로 갈 수 있습니다` : chk ? '새로 생긴 질문이 없으면 다음으로 갈 수 있습니다' : '결과가 크게 달라질 질문은 더 없습니다', `<button type="button" class="btn primary" data-act="step" data-s="research" ${n || chk ? 'disabled' : ''}>조사할 것 정하기</button>`)];
    },
    research: (p) => {
      const ok = resOk(p), go = AI[p.id] === 'research';
      return [`<div class="pl-sc"><p class="pl-lead">답을 모르면 결정을 못 하는 것만 적으세요. 없으면 넘어가도 됩니다.</p><section class="pl-s" style="padding-top:8px"><table class="pl-tb pl-rt"><thead><tr>${RES.map((h) => `<th style="width:25%">${h}</th>`).join('')}</tr></thead><tbody>${p.res.map((r, i) => `<tr>${r.map((c, k) => `<td data-l="${RES[k]}">${cell(`res.${i}.${k}`, c, ['모르는 것', '정해야 할 것', '볼 곳', '여기까지 알면 끝'][k])}</td>`).join('')}</tr>`).join('')}</tbody></table>${add('addres', '조사할 것 추가')}</section>${p.talk.research ? `<section class="pl-s"><h4>AI가 더 조사하자고 한 것</h4>${sugs(p, 'research')}</section>` : go ? wait('빠진 조사가 있는지 찾고 있습니다') : ''}</div>`,
        next(p.talk.research || go ? '' : ok ? '빠진 것이 있는지 물어봐도 되고, 묻지 않아도 됩니다' : '하나라도 먼저 적으면 AI에게 물어볼 수 있습니다', `${p.talk.research || go ? '' : `<button type="button" class="btn" data-act="talk" data-s="research" ${ok ? '' : 'disabled'}>AI에게 물어보기</button>`}<button type="button" class="btn primary" data-act="step" data-s="loop">검증 루프 정하기</button>`)];
    },
    loop: (p) => {
      const ok = loopOk(p), c = p.ord.filter((o) => o[1].trim()), go = AI[p.id] === 'loop';
      return [`<div class="pl-sc"><p class="pl-lead">AI가 혼자 만들고, 확인하고, 고치기를 되풀이하는 규칙입니다.</p><section class="pl-s"><h4>무엇이 되면 통과인가요</h4><div class="pl-rd" style="padding:0">${c.length ? `<ol>${c.map((o) => `<li>${esc(o[1])}</li>`).join('')}</ol>` : '<p>초안에 통과 기준이 없습니다.</p>'}<button type="button" class="pl-link" data-act="step" data-s="draft">초안에서 고치기</button></div></section><section class="pl-s"><h4>어떻게 확인하나요</h4>${ta('how', p.how, 'AI가 무엇을 해 보고 된다/안 된다를 판단할까요?')}</section><section class="pl-s"><h4>안 되면 어떻게 하나요</h4>${ta('fail', p.fail, '무엇을 고치고, 몇 번까지 다시 해 볼까요?')}</section><section class="pl-s"><h4>언제 멈추고 나를 부르나요</h4>${ta('call', p.call, 'AI가 혼자 정하면 안 되는 것')}</section>${p.talk.loop ? `<section class="pl-s"><h4>AI와 상의한 것</h4>${sugs(p, 'loop')}</section>` : go ? wait('놓치거나 끝나지 않을 곳을 찾고 있습니다') : ''}</div>`,
        next(p.talk.loop || go || ok ? '' : '세 칸을 먼저 적으면 AI와 상의할 수 있습니다', `${p.talk.loop || go ? '' : `<button type="button" class="btn" data-act="talk" data-s="loop" ${ok ? '' : 'disabled'}>AI와 상의하기</button>`}<button type="button" class="btn primary" data-act="step" data-s="final" ${ok ? '' : 'disabled'}>기획서 보기</button>`)];
    },
    final: (p) => (S.view === 'log' && p.orig ? [record(p), foot(p)] : [`<div class="pl-sc">${doc(p)}</div>`, foot(p)]),
  };
  const foot = (p) => (p.fixed ? next(p.pub ? (p.stale ? '공개용 파일을 만든 뒤에 고친 내용이 있습니다' : `docs/에 공개용 파일이 있습니다. 푸시하면 GitHub에 보입니다`) : '나만 볼 수 있습니다', `${p.pub ? `<button type="button" class="btn" data-act="unpub">비공개로 바꾸기</button>${p.stale ? '<button type="button" class="btn" data-act="pub">다시 공개</button>' : ''}` : '<button type="button" class="btn" data-act="pub">GitHub에 공개</button>'}<button type="button" class="btn primary" data-act="term">Claude에게 넘기기</button>`) : next(`확정하면 ${file(p)} 파일이 생깁니다`, '<button type="button" class="btn primary" data-act="fix">기획 확정</button>'));
  const ul = (a, t = 'ul') => (a.length ? `<${t}>${a.map((x) => `<li>${x}</li>`).join('')}</${t}>` : '<p>없음</p>');
  const doc = (p) => [['문제', `<p>${url(p.prob)}</p>${atts(p.att.prob)}`], ['컨텍스트', ul(CTX.filter((x) => p[x[1]] || (p.att[x[1]] || []).length).map(([a, b]) => `${a}: ${url(p[b])}${atts(p.att[b])}`))], ['기능', ul(p.feat.map((f, i) => f && url(f) + atts(p.att['feat.' + i])).filter(Boolean))], ['정한 것', ul([...p.q.filter((q) => q.a).map((q) => `${esc(q.t)} <b>${url(q.a)}</b>${atts(p.att['ans:' + q.t])}`), ...p.auto.map((a) => `${esc(a.t)}: ${esc(a.m || a.d)}${atts(p.att['au:' + a.t])}`)])], ['순서와 통과 기준', ul(p.ord.map((o, i) => (o[0] || o[1]) && `<b>${esc(o[0])}</b><br>${url(o[1])}${atts(p.att[`ord.${i}.0`])}${atts(p.att[`ord.${i}.1`])}`).filter(Boolean), 'ol')], ['조사할 것', ul(p.res.map((r, i) => r[0] && `<b>${esc(r[0])}</b><br>${url(r.slice(1).filter(Boolean).join(' · '))}${[0, 1, 2, 3].map((c) => atts(p.att[`res.${i}.${c}`])).join('')}`).filter(Boolean))], ['검증 루프', ul(LOOP.map(([a, b]) => `${a}: ${url(p[b])}${atts(p.att[b])}`))]].map(([h, b]) => `<section class="pl-rd"><h4>${h}</h4>${b}</section>`).join('');

  /* 만든 과정: 원본과 지금을 비교해 내가 추가한 것을 찾는다 */
  function log(p) {
    const o = p.orig || p;
    return [...p.feat.filter((f) => f && !o.feat.includes(f) && !p.sug.some((g) => g.t === f)).map((f) => ['add', f, '기능']), ...p.ord.filter((x) => x[0] && !o.ord.some((y) => y[0] === x[0])).map((x) => ['add', x[0], '순서']),
      ...p.q.filter((q) => q.a).map((q) => [q.by, q.t, q.a, 'ans:' + q.t]), ...p.auto.filter((a) => a.m).map((a) => ['me', a.t, `${a.d} → ${a.m}`, 'au:' + a.t]), ...p.sug.filter((g) => g.st && !g.ask).map((g) => [g.st, g.t, '이유: ' + (g.r || '적지 않음'), 'why:' + g.t])];
  }
  const count = (L) => [['내가 추가', 'add'], ['내가 정함', 'me'], ['AI 제안을 받아들임', 'y'], ['AI 제안을 거절', 'x']].map(([t, k]) => [t, L.filter((x) => x[0] === k).length]);
  function record(p) {
    const L = log(p), o = p.orig, O = o.ord.map((x) => x[0]), M = p.ord.map((x) => x[0]);
    const lst = (a, b) => a.filter(Boolean).map((x) => `<p class="${b && !b.includes(x) ? 'add' : ''}">${b && !b.includes(x) ? '+ ' : ''}${esc(x)}</p>`).join('') || '<p>없음</p>';
    return `<div class="pl-sc"><div class="pl-cn">${count(L).map(([t, n]) => `<span>${t}<b>${n}</b></span>`).join('')}</div><section class="pl-s"><h4>처음과 지금</h4><table class="pl-vs"><thead><tr><th></th><th>첫 원본</th><th>지금</th></tr></thead><tbody>${[['문제', [o.prob], [p.prob]], ['기능', o.feat, p.feat], ['순서', O, M]].map(([t, a, b]) => `<tr><td>${t}</td><td>${lst(a)}</td><td>${a.filter(Boolean).join('\n') === b.filter(Boolean).join('\n') ? '<p style="color:var(--text-2)">바뀌지 않음</p>' : lst(b, a)}</td></tr>`).join('')}</tbody></table></section><section class="pl-s"><h4>결정한 것과 이유</h4>${L.length ? `<ul class="pl-lg2">${L.map(([k, t, r, key]) => `<li>${tag(k)}<span>${esc(t)}</span><small>${url(r)}${atts(p.att[key])}</small></li>`).join('')}</ul>` : '<p class="pl-none">없음</p>'}</section></div>`;
  }

  /* ---- 기획서 파일 ---- {{att:파일}} 자리는 Python이 실제 위치로 바꾼다. open: 공개용(체크를 푼 첨부는 뺀다. 첫 원본에만 남은 것도 공개 창에서 고를 수 없으므로 뺀다) */
  function md(p, open) {
    const nl = (t, pad = '') => String(t || '').trim().replace(/\n/g, '\n' + pad), li = (t, pad = '  ') => `- ${nl(t, pad)}`;
    const inc = new Set(Object.values(p.att).flat().filter((x) => !x.off).map((x) => x.f || x.u));
    const at = (box, k, pad = '') => (box[k] || []).filter((x) => !open || (!x.off && inc.has(x.f || x.u))).map((x) => `\n${pad}${pad ? '- ' : ''}${x.k === 'link' ? `<${x.u}>` : x.k === 'img' ? `![사진]({{att:${x.f}}})` : `[동영상 보기]({{att:${x.f}}})`}`).join(pad ? '' : '\n');
    const A = p.att, H = (t, a, no = '없음') => `## ${t}\n\n${a.filter(Boolean).join('\n') || no}\n`;
    const d = [`# ${p.title.trim()}\n`, H('문제', [nl(p.prob) + at(A, 'prob')]), H('컨텍스트', CTX.filter((x) => p[x[1]] || (A[x[1]] || []).length).map(([a, b]) => li(`${a}: ${p[b]}`) + at(A, b, '  '))),
      H('기능', p.feat.map((f, i) => f && li(f) + at(A, 'feat.' + i, '  '))), H('정한 것', [...p.q.filter((q) => q.a).map((q) => li(`${q.t} **${nl(q.a)}**`) + at(A, 'ans:' + q.t, '  ')), ...p.auto.map((a) => li(`${a.t}: ${a.m || a.d}`) + at(A, 'au:' + a.t, '  '))]),
      H('순서와 통과 기준', p.ord.filter((o) => o[0] || o[1]).map((o) => { const i = p.ord.indexOf(o); return `1. **${nl(o[0], '   ')}**\n   - 통과: ${nl(o[1], '     ') || '정하지 않음'}${at(A, `ord.${i}.0`, '   ')}${at(A, `ord.${i}.1`, '   ')}`; })),
      H('조사할 것', p.res.map((r, i) => r[0] && li(`**${nl(r[0])}**`) + RES.slice(1).map((h, k) => (r[k + 1] ? `\n  - ${h}: ${nl(r[k + 1], '    ')}` : '')).join('') + [0, 1, 2, 3].map((c) => at(A, `res.${i}.${c}`, '  ')).join(''))),
      H('검증 루프', LOOP.map(([a, b]) => li(`${a}: ${p[b]}`) + at(A, b, '  ')))];
    const L = log(p), o = p.orig || p, B = o.att || {}, name = { add: '내가 추가', me: '내가 정함', y: '받아들임', x: '거절' };
    const l = [`# ${p.title.trim()}: 만든 과정\n`, 'AI가 돕기 전에 직접 쓴 첫 원본과, 그 뒤에 정한 것을 이유와 함께 남긴 기록입니다.\n', count(L).map(([t, n]) => `- ${t}: ${n}`).join('\n') + '\n',
      '## 첫 원본\n', `### 문제\n\n${nl(o.prob)}${at(B, 'prob')}\n`, `### 컨텍스트\n\n${CTX.filter((x) => o[x[1]]).map(([a, b]) => li(`${a}: ${o[b]}`) + at(B, b, '  ')).join('\n') || '없음'}\n`, `### 기능\n\n${o.feat.map((f, i) => f && li(f) + at(B, 'feat.' + i, '  ')).filter(Boolean).join('\n') || '없음'}\n`, `### 순서와 통과 기준\n\n${o.ord.map((x, i) => x[0] && `1. ${nl(x[0], '   ')}${x[1] ? ' → ' + nl(x[1], '   ') : ''}${at(B, `ord.${i}.0`, '   ')}${at(B, `ord.${i}.1`, '   ')}`).filter(Boolean).join('\n') || '없음'}\n`,
      p.loop0 ? `### 검증 루프 (AI와 상의하기 전)\n\n${LOOP.map(([a, b]) => li(`${a}: ${p.loop0[b]}`)).join('\n')}\n` : '', '## 결정한 것과 이유\n', L.map(([k, t, r, key]) => li(`**${name[k]}** ${nl(t)}\n${nl(r)}`) + at(A, key, '  ')).join('\n') || '없음', ''];
    return { doc: d.join('\n'), log: l.filter((x) => x !== '').join('\n') + '\n' };
  }

  function docHtml(p) {
    const at = STEP.findIndex((s) => s[0] === S.step), [b, f] = V[S.step](p);
    return `<article class="pl-doc"><header class="pl-dh"><div><input class="pl-tt" data-f="title" value="${esc(p.title)}" aria-label="기획 이름"><p class="pl-sv">${p.fixed ? `확정됨 · <code>${file(p)}</code> · ` : ''}<span id="pl-sv">저장됨</span></p></div>${S.step === 'final' && p.orig ? `<div class="pl-seg" style="flex:none;margin:0" role="group" aria-label="보기"><button type="button" data-act="view" data-v="doc" aria-pressed="${S.view !== 'log'}">기획서</button><button type="button" data-act="view" data-v="log" aria-pressed="${S.view === 'log'}">만든 과정</button></div>` : ''}</header><nav class="pl-nav" aria-label="기획 단계">${STEP.map(([k, t], i) => `<button type="button" data-act="step" data-s="${k}" class="${i < p.top || p.fixed ? 'ok' : ''}" ${i === at ? 'aria-current="step"' : ''} ${i > p.top ? 'disabled' : ''}><i></i>${t}</button>`).join('')}</nav>${b}${f}</article>`;
  }
  const listHtml = () => `<nav class="pl-list" aria-label="기획 목록">${[[false, '쓰는 중'], [true, '확정']].map(([f, t]) => { const l = mineP().filter((p) => !!p.fixed === f); return l.length ? `<h3>${t}</h3>${l.map((p) => `<button type="button" class="pl-it ${S.on === p.id ? 'on' : ''}" data-act="open" data-id="${p.id}"><b>${esc(p.title)}</b><span>${p.fixed ? `${day(p.fixed)}${p.pub ? ' · 공개' : ''}` : STEP[p.top][1] + (p.top === 1 && left(p) ? ` · ${left(p)}개 남음` : '')}</span></button>`).join('')}` : ''; }).join('')}</nav>`;
  const newHtml = () => '<div class="pl-new"><form data-new><h3>무엇을 만들고 싶나요?</h3><p>이름만 정하고 초안부터 직접 씁니다. AI는 초안을 다 쓴 뒤에 질문합니다.</p><textarea rows="1" aria-label="기획 이름" placeholder="예: 메일 정리"></textarea><div class="r"><span></span><button class="btn primary">초안 쓰기</button></div></form></div>';

  /* ---- 한 달 비교 ---- 같은 항목을 첫 원본끼리 나란히 본다 */
  function cmp() {
    const F = P.filter((p) => p.fixed).sort((x, y) => x.fixed - y.fixed);
    if (F.length < 2) return '<div class="pl-gr"><header><div><h3>한 달 전의 나와 비교</h3><p>확정한 기획이 두 개가 되면 비교할 수 있습니다.</p></div></header></div>';
    if (!F.some((p) => p.id === S.b)) S.b = F[F.length - 1].id;
    const b = F.find((p) => p.id === S.b), far = (p) => Math.abs(b.fixed - p.fixed - 30 * 86400);
    if (!F.some((p) => p.id === S.a)) S.a = F.filter((p) => p !== b).sort((x, y) => far(x) - far(y))[0].id;   // 한 달 전에 가장 가까운 것
    const a = F.find((p) => p.id === S.a);
    const sel = (k, v) => `<select data-cmp="${k}" aria-label="${k === 'a' ? '예전' : '최근'} 기획">${F.map((p) => `<option value="${p.id}" ${p.id === v ? 'selected' : ''}>${esc(day(p.fixed))} · ${esc(p.title)}</option>`).join('')}</select>`;
    const one = (x) => (x === null ? '<span class="pl-none">아직 없음</span>' : `<span class="num">${x}</span>`);
    const num = (t, x, y) => { const d = x === null || y === null ? 0 : y - x; return `<tr><td>${t}</td><td>${one(x)}</td><td>${d ? `<span class="num">${y}<small ${d > 0 ? 'style="color:var(--warn)"' : ''}>${Math.abs(d)} ${d < 0 ? '줄음' : '늘음'}</small></span>` : one(y)}</td></tr>`; };
    const oo = (p) => p.orig || p, ls = (p) => oo(p).ord.filter((o) => o[0]).map((o, i) => `<p>${i + 1}. ${esc(o[0])}${o[1] ? ` <span style="color:var(--text-2)">→ ${esc(o[1])}</span>` : ''}</p>`).join('') || '<p>없음</p>';
    const lp = (p) => LOOP.map(([t, k]) => `<p><span style="color:var(--text-2)">${t}:</span> ${esc((p.loop0 || p)[k])}</p>`).join('');
    return `<div class="pl-gr"><header><div><h3>한 달 전의 나와 비교</h3><p>AI가 돕기 전, 내가 처음 쓴 원본끼리 비교합니다.</p></div></header><table class="pl-vs"><thead><tr><th></th><th>${sel('a', S.a)}</th><th>${sel('b', S.b)}</th></tr></thead><tbody><tr><td>문제 정의</td><td>${esc(oo(a).prob)}</td><td>${esc(oo(b).prob)}</td></tr><tr><td>스캐폴딩</td><td>${ls(a)}</td><td>${ls(b)}</td></tr><tr><td>검증 루프</td><td>${lp(a)}</td><td>${lp(b)}</td></tr></tbody></table><h4>숫자로 보기</h4><p style="color:var(--text-2);font-size:13px">기획의 크기가 다르면 숫자도 달라집니다. 위의 글과 함께 보세요. '아직 없음'은 터미널 창이 생기면 셀 수 있습니다.</p><table class="pl-vs"><tbody>${num('꼭 답할 것', a.nq, b.nq)}${num('만드는 중에 바꾼 순서', null, null)}${num('AI는 통과, 나는 되돌림', null, null)}</tbody></table><h4>내가 보기에 달라진 점</h4>${wrap('note', `<textarea class="pl-ta ${pair().t ? '' : 'no'}" rows="2" data-note aria-label="달라진 점" placeholder="무엇이 나아졌고, 무엇이 아직 약한가요?">${esc(pair().t)}</textarea>`)}</div>`;
  }

  /* ---- 그리기 ---- */
  const fit = () => $$('.pl-ta, .pl-dr').forEach((t) => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; });
  function render(same) {
    if (!loaded) return;
    if (S.on && !mineP().includes(cur())) S.on = null;
    const box = $('.pl-sc, .pl-gr'), y = same && box ? box.scrollTop : 0, one = S.tab === 'cmp' || !mineP().length, el = document.activeElement;
    const hold = same && el && root.contains(el) && el.matches('textarea, input') ? [['f', 'dr', 'link', 'note'].map((k) => (k in el.dataset ? [k, el.dataset[k]] : null)).find(Boolean), el.selectionStart, el.selectionEnd] : null;
    $$('.pl-top .pl-seg button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.t === S.tab));
    $('#pl-new').hidden = one; $('#pl-proj').hidden = S.tab === 'cmp';
    $('#pl-proj').innerHTML = S.projects.map(([k, n]) => `<option value="${k}" ${k === S.proj ? 'selected' : ''}>${esc(n)}</option>`).join('');
    const b = $('#pl-body'); b.className = 'pl-body' + (one ? ' one' : '');
    b.innerHTML = S.tab === 'cmp' ? cmp() : (one ? '' : listHtml()) + (cur() ? docHtml(cur()) : newHtml());
    fit();
    if ($('.pl-sc, .pl-gr')) $('.pl-sc, .pl-gr').scrollTop = y;
    if (hold && hold[0]) { const t = $$('textarea, input').find((x) => x.dataset[hold[0][0]] === hold[0][1]); if (t) { t.focus({ preventScroll: true }); try { t.setSelectionRange(hold[1], hold[2]); } catch (e) { /* 주소 칸은 위치를 정할 수 없다 */ } } }
    const p = cur(), s = p && SV[p.id]; if (s && (s.dirty || s.run)) status('저장하는 중');
  }
  /* AI 답이 늦게 왔을 때 다시 그리기. 한글을 조합하는 중이면 끝난 뒤에 그린다 */
  let composing = false, late = false;
  const soft = () => { if (!opened) return; if (composing) late = true; else render(true); };
  let tt = 0;
  const toast = (m, stay) => { const t = $('#pl-toast'); t.textContent = m; t.hidden = false; clearTimeout(tt); if (!stay) tt = setTimeout(() => (t.hidden = true), 3600); };
  const dlg = (h, big) => { dialog.classList.toggle('big', !!big); dialog.innerHTML = h; if (!dialog.open) dialog.showModal(); }, shut = () => { if (dialog.open) dialog.close(); dialog.innerHTML = ''; };
  const goStep = (k) => { const p = cur(), i = STEP.findIndex((s) => s[0] === k); p.top = Math.max(p.top, i); S.step = k; S.view = 'doc'; S.pop = null; render(); };
  const openPlan = (id) => { S.on = id; S.pop = null; const p = cur(); S.step = p.fixed ? 'final' : STEP[p.top][0]; S.view = 'doc'; render(); if (p.chk.length) more(p); };

  /* ---- 공개 ---- */
  let PUB = null;
  async function pubDlg() {
    const p = cur(), r = await call('check', { id: p.id, md: md(p, true) });
    if (!r.ok) return toast(r.error);
    if (p !== cur()) return;
    const j = JSON.stringify(r.hits);
    if (!PUB || PUB.id !== p.id || PUB.j !== j) PUB = { id: p.id, j, hid: PUB && PUB.id === p.id && PUB.hid && r.hits.every((h) => PUB.j.includes(JSON.stringify(h))) };
    PUB.hits = r.hits;
    const m = Object.entries(p.att).flatMap(([k, l]) => l.map((x, i) => [k, x, i]));
    dlg(`<h3>이 기획을 공개할까요?</h3><p>프로젝트의 docs 폴더에 아래 파일을 만듭니다. 푸시하면 면접관을 포함해 누구나 볼 수 있습니다.</p><ul><li><code>docs/${file(p)}</code><span>기획서</span></li><li><code>docs/${file(p).replace(/\.md$/, '-과정.md')}</code><span>첫 원본, 결정과 이유</span></li>${m.map(([k, x, i]) => { const no = r.cannot.includes(x.f); return `<li><label class="pl-inc"><input type="checkbox" data-skip="${esc(k)}" data-i="${i}" ${x.off || no ? '' : 'checked'} ${no ? 'disabled' : ''}><span class="th">${x.k === 'link' ? '' : media(x, p.id)}</span><code>${esc(x.n)}</code></label><span>${no ? '올릴 수 없음' : { img: '사진', vid: '동영상', link: '링크' }[x.k]}</span></li>`; }).join('')}</ul>${m.some(([, x]) => x.k !== 'link') ? '<p class="pl-warn">사진과 동영상 속 개인정보는 자동으로 찾지 못합니다. 눈으로 확인하고, 뺄 것은 체크를 푸세요. 촬영 위치 같은 숨은 정보는 지우고 넣습니다.</p>' : ''}${r.hits.length ? (PUB.hid ? '<div class="pl-al ok" role="status"><b>찾은 개인정보를 가렸습니다.</b> 놓친 것이 있을 수 있으니 한 번 읽어 보세요.</div>' : `<div class="pl-al"><b>개인정보로 보이는 글 ${r.hits.length}개를 찾았습니다</b><code>${r.hits.map((h) => `${esc(h.kind)} · ${esc(h.text)}`).join('<br>')}</code><button type="button" class="btn" data-act="hide">가리기</button></div>`) : '<div class="pl-al ok" role="status"><b>이메일·전화번호·비밀 키를 찾지 못했습니다.</b> 이름이나 회사 이름은 찾지 못하니 한 번 읽어 보세요.</div>'}<div class="pl-ft"><button type="button" class="btn" data-act="shut">취소</button><button type="button" class="btn primary" data-act="pubok" ${r.hits.length && !PUB.hid ? 'disabled' : ''}>공개용 파일 만들기</button></div>`);
  }

  /* ---- 누르기 ---- */
  const last = (s) => { const t = $$(s).pop(); if (t) t.focus({ preventScroll: true }); };
  const A = {
    clip: (d) => { S.pop = S.pop === d.key ? null : d.key; render(true); const m = $('.pl-pop'), c = $('.pl-sc, .pl-gr'); if (m && c) { const o = m.getBoundingClientRect().bottom + 10 - c.getBoundingClientRect().bottom; if (o > 0) c.scrollTop += o; } if (m) $('button', m).focus({ preventScroll: true }); },
    pick: async (d) => { const id = home(d.key), to = box(d.key), r = await call('pick', { id }); if (!r.ok) return toast(r.error); r.atts.forEach((x) => addAtt(id, d.key, x, to)); },
    addlink: (d) => { const i = $('[data-link]'), v = i.value.trim(), u = /^https?:\/\//i.test(v) ? v : 'https://' + v; if (!/^https?:\/\/[^\s/<>"]+\.[^\s<>"]+$/i.test(u)) { toast('링크 주소를 확인해 주세요'); return i.focus(); } addAtt(home(d.key), d.key, { k: 'link', u, n: u }, box(d.key)); },
    rmatt: async (d) => { const id = home(d.key), p = cur(), [x] = box(d.key)[d.key].splice(+d.i, 1); render(true); if (id === 'compare') { clearTimeout(nt); await call('note', { note: N, seq: ++seq }); } else { keep(p); if (!await flush(p)) return; } if (x.f) call('rmatt', { id, f: x.f }); },
    see: (d) => dlg(`<h3 style="overflow-wrap:anywhere">${esc(d.n)}</h3><div class="pl-see">${d.k === 'vid' ? `<video src="${esc(d.u)}" controls autoplay muted playsinline></video>` : `<img src="${esc(d.u)}" alt="${esc(d.n)}">`}</div><div class="pl-ft"><button type="button" class="btn primary" data-act="shut" autofocus>닫기</button></div>`, 1),
    tab: (d) => { S.tab = d.t; S.pop = null; render(); }, new: () => { S.on = null; render(); $('.pl-new textarea').focus(); }, open: (d) => openPlan(d.id),
    step: (d) => goStep(d.s), view: (d) => { S.view = d.v; render(); }, shut,
    addfeat: () => { cur().feat.push(''); render(true); last('[data-f^="feat."]'); }, addord: () => { cur().ord.push(['', '']); render(true); last('[data-f^="ord."][data-f$=".0"]'); }, addres: () => { cur().res.push(['', '', '', '']); render(true); last('[data-f^="res."][data-f$=".0"]'); },
    review: async () => {
      const p = cur(), m = [!p.prob.trim() && '문제', !p.feat.some((f) => f.trim()) && '기능', !p.ord.some((o) => o[0].trim()) && '순서'].filter(Boolean);
      if (m.length) return toast(`${m.join(', ')}부터 적어 주세요`);
      const r = await call('orig', { id: p.id, orig: copy(clean(p)) });
      if (!r.ok) return toast(r.error);
      p.orig = r.orig; if (p === cur()) goStep('review'); toast('첫 원본을 보관했습니다'); keep(p); review(p);
    },
    again: () => review(cur()), more: () => more(cur()), halt: () => call('stop', { id: S.on }),
    orig: () => { const p = cur(), o = p.orig, t = (h, b) => `<div class="pl-rd"><h4>${h}</h4>${b}</div>`; dlg(`<h3>첫 원본</h3><p>${day(o.at)}, 검토받기 전에 쓴 글입니다. 고칠 수 없습니다.</p>${t('문제', `<p>${esc(o.prob)}</p>${atts(o.att.prob)}`)}${t('컨텍스트', ul(CTX.filter((x) => o[x[1]]).map(([a, b]) => `${a}: ${esc(o[b])}${atts(o.att[b])}`)))}${t('기능', ul(o.feat.map((f, i) => f && esc(f) + atts(o.att['feat.' + i])).filter(Boolean)))}${t('순서와 통과 기준', ul(o.ord.filter((x) => x[0]).map((x) => esc(x[0]) + (x[1] ? ' → ' + esc(x[1]) : '')), 'ol'))}<div class="pl-ft"><button type="button" class="btn primary" data-act="shut">닫기</button></div>`); },
    asai: (d) => { const q = cur().q[d.i]; q.a = q.d; q.by = 'y'; delete cur().dr['ans:' + q.t]; render(); },
    reans: (d) => { const p = cur(), q = p.q[d.i]; if (q.by === 'me') p.dr['ans:' + q.t] = q.a; q.a = ''; q.by = ''; p.chk = p.chk.filter((t) => t !== q.t); p.q.splice(d.i, 1); const at = p.q.findIndex((x) => !x.a); p.q.splice(at < 0 ? p.q.length : at, 0, q); render(); last('.pl-card textarea'); },
    sug: (d) => { const g = cur().sug[d.i]; g.st = d.v; g.ask = true; render(true); last(`[data-why="${d.i}"] textarea`); },
    undo: (d) => { const p = cur(), g = p.sug[d.i], was = g.st === 'y' && !g.ask; g.st = null; g.ask = false; if (was) { const a = g.s === 'review' ? p.feat.indexOf(g.t) : -1, b = g.row ? p.res.findIndex((r) => r[0] === g.row[0]) : -1; if (a > -1) { p.feat.splice(a, 1); pull(p, 'feat', a); } if (b > -1) { p.res.splice(b, 1); pull(p, 'res', b); } if (g.x) p[g.f] = p[g.f].replace('\n' + g.x, ''); } render(true); },
    mine: (d) => { cur().auto[d.i].ed = true; render(true); const t = $(`[data-au="${d.i}"] textarea`); t.focus({ preventScroll: true }); t.select(); },
    toauto: () => { const c = $('.pl-sc'); c.scrollTop += $('[data-sec=auto]').getBoundingClientRect().top - c.getBoundingClientRect().top; },
    stop: () => { const l = cur().q.filter((q) => !q.a); if (!l.length) return A.stopok(); dlg(`<h3>${l.length}개를 AI에게 맡길까요?</h3><p>답하지 않은 것은 이렇게 정해집니다. 나중에 바꿀 수 있습니다.</p><ul>${l.map((q) => `<li style="display:block">${esc(q.t)}<br><b>${esc(q.d)}</b></li>`).join('')}</ul><div class="pl-ft"><button type="button" class="btn" data-act="stopok">AI에게 맡기기</button><button type="button" class="btn primary" data-act="shut" autofocus>계속 답하기</button></div>`); },
    stopok: () => { const p = cur(); p.chk = []; if (AI[p.id]) call('stop', { id: p.id }); p.q = p.q.filter((q) => q.a || (p.auto.push({ t: q.t, d: q.d }), false)); shut(); render(); },
    talk: (d) => talk(cur(), d.s),
    fix: async () => { const p = cur(); if (!p.loop0) p.loop0 = { how: p.how, fail: p.fail, call: p.call }; p.fixed = Date.now() / 1000; keep(p); await flush(p); const r = await call('fix', { id: p.id, md: md(p) }); if (!r.ok) p.fixed = 0; keep(p); if (p === cur()) render(); toast(r.ok ? '기획서 파일을 만들었습니다' : r.error); },
    term: async () => {
      const p = cur(), r = await call('fix', { id: p.id, md: md(p) });
      if (!r.ok) return toast(r.error);
      const e = window.AXT.handoff(`기획서를 읽고 '순서와 통과 기준'의 순서대로 만들어 줘. '검증 루프'대로 직접 확인하고 고치면서 진행하고, '나를 부를 때'에 해당할 때만 물어봐. ${p.proj === 'axhub' ? '' : `만들 프로젝트는 ${(S.projects.find((x) => x[0] === p.proj) || [])[1]}야. `}기획서: "${r.file}"`);
      if (e) toast(e);
    },
    pub: () => { PUB = null; pubDlg(); }, hide: () => { PUB.hid = true; pubDlg(); },
    pubok: async () => { const p = cur(); await flush(p); const r = await call('publish', { id: p.id, md: md(p, true) }); shut(); if (!r.ok) return toast(r.error); p.pub = true; p.stale = false; keep(p); render(); toast(`${r.file}를 만들었습니다${r.lost.length ? `. ${r.lost.length}개는 넣지 못했습니다` : ''}. 아직 GitHub에는 올라가지 않았습니다`); },
    unpub: async () => { const p = cur(), r = await call('unpublish', { id: p.id }); if (!r.ok) return toast(r.error); p.pub = false; p.stale = false; keep(p); render(); toast(r.kept ? '직접 고친 파일은 docs에 남겨 두었습니다' : 'docs의 공개용 파일을 지웠습니다. 이미 푸시했다면 GitHub에는 남아 있습니다'); },
  };
  const click = (e) => {
    if (S.pop && !e.target.closest('.pl-pop, .pl-clip')) { S.pop = null; $$('.pl-pop').forEach((x) => x.remove()); }
    const l = e.target.closest('a[href]');
    if (l) { e.preventDefault(); call('open', { url: l.getAttribute('href') }).then((r) => { if (!r.ok) toast(r.error); }); return; }
    const b = e.target.closest('[data-act]');
    if (b && A[b.dataset.act]) { A[b.dataset.act](b.dataset); keep(); }
  };
  root.addEventListener('click', click); dialog.addEventListener('click', click);
  dialog.addEventListener('close', () => { dialog.innerHTML = ''; });   // 재생 중인 동영상도 멈춘다

  /* 파일을 끌어다 놓거나 캡처한 사진을 붙여 넣기 */
  const zone = (e) => e.target.closest && e.target.closest('.pl-fw'), dim = () => $$('.pl-fw.over').forEach((x) => x.classList.remove('over'));
  root.addEventListener('dragover', (e) => { if (![...e.dataTransfer.types].includes('Files')) return; e.preventDefault(); dim(); const z = zone(e); if (z) z.classList.add('over'); });
  root.addEventListener('dragleave', (e) => { if (!e.relatedTarget) dim(); });
  root.addEventListener('drop', (e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); dim(); const z = zone(e); if (z) files(z.dataset.key, [...e.dataTransfer.files]); else toast('입력칸 위에 놓아 주세요'); });
  root.addEventListener('paste', (e) => { const z = zone(e); if (z && e.clipboardData.files.length) { e.preventDefault(); files(z.dataset.key, [...e.clipboardData.files]); } });
  root.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.target.dataset.link && e.key === 'Enter') { e.preventDefault(); A.addlink({ key: e.target.dataset.link }); }
    if (e.key === 'Escape' && S.pop) { S.pop = null; render(true); }
  });
  root.addEventListener('compositionstart', () => { composing = true; });
  root.addEventListener('compositionend', () => { composing = false; if (late) { late = false; setTimeout(() => render(true)); } });
  root.addEventListener('input', (e) => {
    const t = e.target, d = t.dataset, p = cur();
    if (d.dr) { p.dr[d.dr] = t.value; keep(p); return fit(); }
    if ('note' in d) { pair().t = t.value; t.classList.toggle('no', !t.value); keepNote(); return fit(); }
    if (!d.f || !p) return;
    const k = d.f.split('.'), end = k.pop(), ready = () => (S.step === 'research' ? resOk(p) : loopOk(p)), was = ready();
    k.reduce((o, x) => o[x], p)[end] = t.value;
    if (d.f !== 'title') t.classList.toggle('no', !t.value);
    fit();
    if (was !== ready() && (S.step === 'research' || S.step === 'loop')) $('.pl-next').outerHTML = V[S.step](p)[1];
    keep(p);
  });
  const change = (e) => {
    const t = e.target, d = t.dataset;
    if (t.id === 'pl-proj') { S.proj = t.value; const f = mineP()[0]; S.on = null; if (f) openPlan(f.id); else render(); return; }
    if (d.skip) { cur().att[d.skip][+d.i].off = !t.checked; keep(); pubDlg(); return; }
    if (d.cmp) { S[d.cmp] = t.value; render(); return; }
    if (d.f === 'title') { if (!t.value.trim()) { cur().title = t.value = '이름 없는 기획'; keep(); } if ($('.pl-list')) $('.pl-list').outerHTML = listHtml(); if (cur().fixed) render(true); }
  };
  root.addEventListener('change', change); dialog.addEventListener('change', change);
  root.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target, d = f.dataset, i = f.querySelector('textarea, input'), v = i.value.trim(), p = cur();
    if ('new' in d) { if (!v) return i.focus(); const n = blank(v.replace(/\s*\n\s*/g, ' ')); P.unshift(n); S.on = n.id; S.step = 'draft'; render(); keep(n); $('[data-f=prob]').focus(); return; }
    if (d.ans) { const q = p.q[d.ans]; if (!v) return i.focus(); q.a = v; q.by = 'me'; delete p.dr['ans:' + q.t]; if (!q.plus) p.chk.push(q.t); render(); last('.pl-card textarea'); more(p); }
    if (d.why) { const g = p.sug[d.why]; g.r = v; g.ask = false; delete p.dr['why:' + g.t]; if (g.st === 'y') { if (g.row) { const z = p.res.findIndex((r) => !r.some((c) => c.trim())); if (z > -1 && !Object.keys(p.att).some((k) => k.startsWith(`res.${z}.`))) p.res[z] = [...g.row]; else p.res.push([...g.row]); } else if (g.x) p[g.f] += '\n' + g.x; else p.feat.push(g.t); } render(true); }
    if (d.au) { const a = p.auto[d.au]; a.ed = false; delete p.dr['au:' + a.t]; if (v) a.m = v === a.d ? '' : v; render(true); }
    keep(p);
  });
  addEventListener('resize', () => { if (opened) fit(); });
  addEventListener('blur', () => Object.values(P).forEach((p) => { if (SV[p.id] && SV[p.id].dirty) flush(p); }));

  async function load() {
    const r = await call('state');
    if (!r.ok) { $('#pl-body').className = 'pl-body one'; $('#pl-body').innerHTML = `<div class="pl-gr"><header><div><h3>기획을 불러오지 못했습니다</h3><p>${esc(r.error)}</p></div></header></div>`; return; }
    P = r.plans.map((p) => ({ ...blank(''), ...p, plus: p.plus ?? 0 }));
    // 제한이 생기기 전에 늘어난 질문도 센다
    P.forEach((p) => { p.q.forEach((q) => { if (/질문이 \d+개 늘었습니다/.test(q.n || '')) q.plus = true; }); p.plus = Math.max(p.plus, p.q.filter((q) => q.plus).length); }); 
    P.forEach((p) => { SV[p.id] = { last: JSON.stringify(clean(p)), body: bodyOf(p) }; });
    N = { pairs: {}, ...r.note }; S.base = r.base; S.projects = r.projects; S.video = r.video;
    S.proj = (P[0] && r.projects.some((x) => x[0] === P[0].proj) ? P[0].proj : (r.projects[0] || ['axhub'])[0]);
    loaded = true;
    const f = mineP()[0]; if (f) openPlan(f.id); else render();
    if (r.bad) toast(`읽지 못한 기획이 ${r.bad}개 있습니다. 파일은 그대로 두었습니다`);
  }
  window.PlanView = { open() { opened = true; if (loaded) render(true); else load(); }, close() { opened = false; shut(); } };
})();
