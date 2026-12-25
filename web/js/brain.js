/* 브레인 화면: 사람 그림(img/body.jpg) 위에 ~/.brain 노트 그래프를 그리고, 브레인에게 질문한다.
 * - 노트 목록·연결은 Python(api.brain_graph)이 그때그때 읽어 준다. 파일로 남기지 않는다.
 * - 머리 속에는 홀로그램 코어(빛 입자 구슬)가 돌고, 코어 부위 노드는 구슬 안에서 함께 돈다.
 * - 나머지 노드는 몸에 그려진 빛나는 점 위에 앉고, 빛 원은 몸의 빛나는 선을 따라 흐른다.
 * - 화면을 연 동안 3초마다 브레인 바뀜(api.brain_stamp)을 확인해 바뀌었을 때만 다시 그린다.
 * - 설정(숨길 폴더, 부위, 색)은 graph-theme.js.
 */
(function () {
  'use strict';
  const T = window.GRAPH_THEME;
  const REGION = T.regionInfo;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const api = () => (window.pywebview && window.pywebview.api) || null;

  const root = $('brain-view'), cv = $('bv-canvas'), ctx = cv.getContext('2d');
  const msg = $('bv-msg'), insp = $('bv-insp'), answerEl = $('bv-answer');
  let opened = false, raf = 0, pollT = 0, stamp = '', loading = false;

  /* ---------- 그림 속 자리 (img/body.jpg 픽셀 좌표) ---------- */
  const IMG_SRC = 'img/body.jpg';
  const CORE = { x: 1005, y: 450, r: 232 };              // 홀로그램 구슬
  const HEAD = { x: 1005, y: 440, rx: 218, ry: 204 };    // 머리 안쪽: 구슬이 이 안에서 부드럽게 사라짐
  const FACE = { x: 1000, y: 735, rx: 215, ry: 200 };    // 얼굴: 노드를 두지 않음
  const ANCH = { id: '@core', x: CORE.x, y: CORE.y + CORE.r * 0.95 };   // 코어 ↔ 몸 길의 출입구
  const ZONE = {
    left:  (x, y) => x < 900 && y > 1000,
    right: (x, y) => x > 1100 && y > 1000,
    chest: (x, y) => x >= 880 && x <= 1120 && y >= 1070 && y < 1260,
    lower: (x, y) => y >= 1230,
  };

  /* ---------- 그림 읽기: 바탕 빼기, 몸 윤곽, 빛나는 선·점 ---------- */
  let IW = 0, IH = 0, bodyLayer = null, lineLayer = null, bodyMask = null, slots = [], imgReady = false;
  const GS = 3; let GW = 0, GH = 0, gcost = null;     // 길찾기 격자 (1/3 크기)
  const img = new Image();
  img.onload = () => {
    try { analyze(); initBodyFx(); imgReady = true; } catch (err) { showMsg('그림을 읽지 못했습니다: ' + err); return; }
    buildIfReady();
  };
  img.onerror = () => showMsg('사람 그림(img/body.jpg)을 불러오지 못했습니다.');

  function boxBlur(src, w, h, r) {
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h), n = 2 * r + 1;
    for (let y = 0; y < h; y++) {
      const o = y * w; let acc = 0;
      for (let x = -r; x <= r; x++) acc += src[o + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) { tmp[o + x] = acc / n; acc += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)]; }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) { out[y * w + x] = acc / n; acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x]; }
    }
    return out;
  }
  function solve(M, b) {   // 가우스 소거 (바탕색 곡면 맞추기용)
    const n = b.length;
    for (let i = 0; i < n; i++) {
      let p = i; for (let k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[p][i])) p = k;
      [M[i], M[p]] = [M[p], M[i]]; [b[i], b[p]] = [b[p], b[i]];
      for (let k = i + 1; k < n; k++) { const f = M[k][i] / M[i][i]; for (let j = i; j < n; j++) M[k][j] -= f * M[i][j]; b[k] -= f * b[i]; }
    }
    const x = new Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j]; x[i] = s / M[i][i]; }
    return x;
  }
  function analyze() {
    IW = img.naturalWidth; IH = img.naturalHeight;
    const W = IW, H = IH, N = W * H;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, W, H).data;
    // 1) 바탕색: 몸이 없는 가장자리 표본으로 2차 곡면을 맞춘다
    const feat = (x, y) => { const u = x / W - 0.5, v = y / H - 0.5; return [1, u, v, u * u, u * v, v * v]; };
    const fitc = [];
    for (let ch = 0; ch < 3; ch++) {
      const M = Array.from({ length: 6 }, () => new Array(6).fill(0)), b = new Array(6).fill(0);
      for (let y = 0; y < H; y += 6) for (let x = 0; x < W; x += 6) {
        const bgArea = x < 360 || x > W - 360 || y < 170 || (y < 520 && Math.abs(x - 1000) > 330);
        if (!bgArea || (x > 1800 && y > 1200)) continue;   // 오른쪽 아래 워터마크 자리는 뺀다
        const f = feat(x, y), val = d[(y * W + x) * 4 + ch];
        for (let i = 0; i < 6; i++) { b[i] += f[i] * val; for (let j = 0; j < 6; j++) M[i][j] += f[i] * f[j]; }
      }
      fitc.push(solve(M, b));
    }
    const L = new Float32Array(N), diff = new Float32Array(N);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, f = feat(x, y); let dd = 0;
      for (let ch = 0; ch < 3; ch++) { let s = 0; for (let k = 0; k < 6; k++) s += f[k] * fitc[ch][k]; const e = d[i * 4 + ch] - s; dd += e * e; }
      L[i] = 0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2];
      diff[i] = Math.sqrt(dd);
    }
    // 2) 몸 윤곽: 바탕과 비슷한 칸을 가장자리부터 채우고, 남은 것 중 가장 큰 덩어리(워터마크는 빠진다)
    const dS = boxBlur(diff, W, H, 3), reach = new Uint8Array(N), q = new Int32Array(N); let qh = 0, qt = 0;
    const push = (i) => { if (!reach[i] && dS[i] < 11) { reach[i] = 1; q[qt++] = i; } };
    for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); }
    for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
    while (qh < qt) { const i = q[qh++], x = i % W, y = (i / W) | 0; if (x > 0) push(i - 1); if (x < W - 1) push(i + 1); if (y > 0) push(i - W); if (y < H - 1) push(i + W); }
    const comp = new Int32Array(N).fill(-1); let best = -1, bestN = 0, cid = 0;
    for (let s = 0; s < N; s++) {
      if (reach[s] || comp[s] >= 0) continue;
      let n = 0; qh = qt = 0; q[qt++] = s; comp[s] = cid;
      while (qh < qt) {
        const i = q[qh++]; n++; const x = i % W, y = (i / W) | 0;
        if (x > 0 && !reach[i - 1] && comp[i - 1] < 0) { comp[i - 1] = cid; q[qt++] = i - 1; }
        if (x < W - 1 && !reach[i + 1] && comp[i + 1] < 0) { comp[i + 1] = cid; q[qt++] = i + 1; }
        if (y > 0 && !reach[i - W] && comp[i - W] < 0) { comp[i - W] = cid; q[qt++] = i - W; }
        if (y < H - 1 && !reach[i + W] && comp[i + W] < 0) { comp[i + W] = cid; q[qt++] = i + W; }
      }
      if (n > bestN) { bestN = n; best = cid; } cid++;
    }
    const mask = new Uint8Array(N); for (let i = 0; i < N; i++) mask[i] = comp[i] === best ? 1 : 0;
    // 3) 빛나는 선(주변보다 밝은 정도)과 빛나는 점
    const Lb = boxBlur(L, W, H, 4), Lb2 = boxBlur(L, W, H, 9);
    const line = new Float32Array(N), peak = new Float32Array(N);
    for (let i = 0; i < N; i++) if (mask[i]) { line[i] = Math.max(0, Math.min(1, (L[i] - Lb[i] - 1.5) / 12)); peak[i] = L[i] - Lb2[i]; }
    // 4) 어두운 배경용 몸: 원본 명암은 두고 밝기 곡선만 낮춘다. 바탕과 비슷한 칸은 투명하게
    const mf = new Float32Array(N); for (let i = 0; i < N; i++) mf[i] = mask[i];
    const soft = boxBlur(boxBlur(mf, W, H, 4), W, H, 4);
    bodyLayer = document.createElement('canvas'); bodyLayer.width = W; bodyLayer.height = H;
    const bg = bodyLayer.getContext('2d'), out = bg.createImageData(W, H), od = out.data;
    const curve = (v) => { const u = Math.max(0, (v - 70) / 185); return 255 * Math.pow(u, 1.55); };
    for (let i = 0; i < N; i++) {
      const o = i * 4, a = Math.min(1, soft[i] * 1.15);
      if (a <= 0.01) continue;
      const near = Math.max(0, 1 - diff[i] / 40), a0 = a * Math.pow(1 - near, 1.5), alpha = Math.max(0, Math.min(1, (a0 - 0.30) / 0.45));
      od[o] = curve(d[o]) * 0.92; od[o + 1] = curve(d[o + 1]); od[o + 2] = Math.min(255, curve(d[o + 2]) * 1.08 + 10);
      od[o + 3] = 255 * alpha;
    }
    bg.putImageData(out, 0, 0);
    // 몸 효과용: 빛나는 선만 담은 층과 몸 윤곽
    lineLayer = document.createElement('canvas'); lineLayer.width = W; lineLayer.height = H;
    { const lg = lineLayer.getContext('2d'), im = lg.createImageData(W, H), ld = im.data;
      for (let i = 0; i < N; i++) { const v = line[i]; if (v <= 0.02) continue; const o = i * 4;
        ld[o] = 120; ld[o + 1] = 225; ld[o + 2] = 255; ld[o + 3] = Math.min(255, v * 300); }
      lg.putImageData(im, 0, 0); }
    bodyMask = mask;
    // 5) 노드 자리: 몸의 빛나는 점(둘레에서 가장 밝은 곳). 얼굴은 뺀다
    slots = [];
    for (let y = 600; y < H - 8; y += 2) for (let x = 400; x < W - 400; x += 2) {
      const i = y * W + x; if (!mask[i] || peak[i] < 7) continue;
      const ex = (x - FACE.x) / FACE.rx, ey = (y - FACE.y) / FACE.ry; if (ex * ex + ey * ey < 1) continue;
      let ok = true;
      for (let dy = -9; dy <= 9 && ok; dy += 3) for (let dx = -9; dx <= 9; dx += 3) if (peak[i + dy * W + dx] > peak[i]) { ok = false; break; }
      if (ok) slots.push({ x, y, v: peak[i] });
    }
    // 6) 길찾기 비용: 빛나는 선은 싸고, 몸 밖·얼굴은 비싸게 (콧날 가운데 줄은 지나갈 수 있음)
    GW = Math.floor(W / GS); GH = Math.floor(H / GS); gcost = new Float32Array(GW * GH);
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
      const i = (y * GS) * W + x * GS;
      if (!mask[i]) { gcost[y * GW + x] = 400; continue; }
      const s = Math.max(line[i], line[i + 1], line[i + W]);
      const inCore = Math.hypot(x * GS - CORE.x, y * GS - CORE.y) < CORE.r;
      const ex = (x * GS - FACE.x) / FACE.rx, ey = (y * GS - FACE.y) / FACE.ry;
      const face = ex * ex + ey * ey < 0.85 && Math.abs(x * GS - 1000) > 14;
      gcost[y * GW + x] = 1 + 26 * (1 - s) * (1 - s) + (inCore ? 4 : 0) + (face ? 30 : 0);
    }
  }

  /* ---------- 길찾기: 빛나는 선을 따라가는 최단길 ---------- */
  class Heap {
    constructor() { this.a = []; }
    push(v) { const a = this.a; a.push(v); let i = a.length - 1; while (i) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
    pop() { const a = this.a, top = a[0], last = a.pop(); if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return top; }
    get size() { return this.a.length; }
  }
  const NB8 = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
  let trees = new Map(), paths = new Map();
  function treeFrom(p) {
    const key = '#' + p.id; if (trees.has(key)) return trees.get(key);
    const n = GW * GH, dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), h = new Heap();   // Float64: Float32는 끝없이 다시 계산해 멈춘다
    const s = Math.min(GH - 1, Math.round(p.y / GS)) * GW + Math.min(GW - 1, Math.round(p.x / GS));
    dist[s] = 0; h.push([0, s]);
    while (h.size) {
      const [dd, i] = h.pop(); if (dd > dist[i]) continue;
      const x = i % GW, y = (i / GW) | 0;
      for (const [dx, dy, w] of NB8) {
        const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= GW || ny >= GH) continue;
        const j = ny * GW + nx, nd = dd + w * (gcost[i] + gcost[j]) / 2;
        if (nd < dist[j]) { dist[j] = nd; prev[j] = i; h.push([nd, j]); }
      }
    }
    trees.set(key, prev); return prev;
  }
  function measure(pts) {
    const cum = [0]; for (let j = 1; j < pts.length; j++) cum.push(cum[j - 1] + Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]));
    return { pts, cum, len: cum[cum.length - 1] };
  }
  function bodyPath(a, b) {   // 몸 위 두 점 사이 (한 번 구하면 기억)
    const key = a.id + '→' + b.id; if (paths.has(key)) return paths.get(key);
    const tree = treeFrom(a);
    let i = Math.min(GH - 1, Math.round(b.y / GS)) * GW + Math.min(GW - 1, Math.round(b.x / GS)), pts = [], guard = 0;
    while (i >= 0 && guard++ < 20000) { pts.push([(i % GW) * GS, ((i / GW) | 0) * GS]); i = tree[i]; }
    pts.reverse(); pts[0] = [a.x, a.y]; pts.push([b.x, b.y]);
    for (let k = 0; k < 3; k++) pts = pts.map((p, j) => (j === 0 || j === pts.length - 1 ? p
      : [(pts[j - 1][0] + p[0] * 2 + pts[j + 1][0]) / 4, (pts[j - 1][1] + p[1] * 2 + pts[j + 1][1]) / 4]));
    const fp = measure(pts); paths.set(key, fp); return fp;
  }
  function route(a, b) {   // 코어 노드는 계속 움직이므로 매번 이어 붙인다
    if (a.core && b.core) return measure([[a.x, a.y], [b.x, b.y]]);
    if (a.core) return measure([[a.x, a.y], ...bodyPath(ANCH, b).pts]);
    if (b.core) return measure([...bodyPath(ANCH, a).pts].reverse().concat([[b.x, b.y]]));
    return bodyPath(a, b);
  }
  function pointAt(fp, s) {
    let lo = 0, hi = fp.cum.length - 1; if (hi <= 0) return fp.pts[0];
    while (lo < hi - 1) { const m = (lo + hi) >> 1; if (fp.cum[m] <= s) lo = m; else hi = m; }
    const seg = fp.cum[hi] - fp.cum[lo] || 1, r = (s - fp.cum[lo]) / seg;
    return [fp.pts[lo][0] + (fp.pts[hi][0] - fp.pts[lo][0]) * r, fp.pts[lo][1] + (fp.pts[hi][1] - fp.pts[lo][1]) * r];
  }

  /* ---------- 몸 효과: 빛의 물결 · 흐르는 입자 · 선 숨쉬기 · 빛 먼지 ---------- */
  const FACE_Y = 950, FACE_FADE = 40, FACE_K = 0.7;   // 턱(그림 y 950) 위 얼굴은 효과를 70%로
  const faceK = (y) => (y < FACE_Y - FACE_FADE ? FACE_K : y > FACE_Y + FACE_FADE ? 1 : FACE_K + (1 - FACE_K) * (y - FACE_Y + FACE_FADE) / (2 * FACE_FADE));
  let flows = [], dust = [], fxCv = null;
  function initBodyFx() {
    // 몸 곳곳의 빛나는 점 36곳을 고르게 골라, 코어 출입구에서 그곳까지 선을 따라가는 길
    const pick = slots.filter((s) => s.y > 900).sort((a, b) => hash(a.x + ',' + a.y) - hash(b.x + ',' + b.y)), chosen = [];
    for (const s of pick) { if (chosen.length >= 36) break; if (chosen.every((c) => Math.hypot(c.x - s.x, c.y - s.y) > 110)) chosen.push(s); }
    flows = chosen.map((s, k) => ({ p: bodyPath(ANCH, { id: 'flow' + k, x: s.x, y: s.y }), ph: [Math.random(), Math.random(), Math.random()], v: 0.00005 + Math.random() * 0.00003 }));
    dust = []; for (let k = 0; k < 160; k++) dust.push(newDust(true));
  }
  function newDust(any) {
    for (let tries = 0; tries < 50; tries++) {
      const x = 430 + Math.random() * 1140, y = any ? 620 + Math.random() * 760 : 1300 + Math.random() * 80;
      if (bodyMask[(y | 0) * IW + (x | 0)]) return { x, y, vy: -(0.006 + Math.random() * 0.012), vx: (Math.random() - 0.5) * 0.004, s: 0.6 + Math.random() * 1.3, tw: Math.random() * 6.28, life: 0 };
    }
    return { x: 1000, y: 1300, vy: -0.01, vx: 0, s: 1, tw: 0, life: 0 };
  }
  function drawBodyFx(now, dt) {
    if (!fxCv || fxCv.width !== cv.width || fxCv.height !== cv.height) { fxCv = document.createElement('canvas'); fxCv.width = cv.width; fxCv.height = cv.height; }
    const g = fxCv.getContext('2d'); g.setTransform(DPR, 0, 0, DPR, 0, 0); g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, W, H);
    // 빛의 물결: 코어 출입구에서 아래로 퍼지는 고리 모양으로 선을 밝힌다
    const period = 4600, ph = (now % period) / period, R = (60 + ph * 1000) * view.k, band = 120 * view.k;
    g.drawImage(lineLayer, sx(0), sy(0), IW * view.k, IH * view.k);
    g.globalCompositeOperation = 'destination-in';
    const cx = sx(ANCH.x), cy = sy(ANCH.y), rg = g.createRadialGradient(cx, cy, Math.max(0, R - band), cx, cy, R + band), fade = 1 - ph * 0.7;
    rg.addColorStop(0, 'rgba(0,0,0,0)'); rg.addColorStop(0.5, `rgba(0,0,0,${fade})`); rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg; g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'lighter';
    g.drawImage(fxCv, 0, 0, W, H);
    // 선 숨쉬기: 늘 아주 옅게 선을 밝힌다
    g.globalAlpha = 0.18 + 0.06 * Math.sin(now * 0.0012);
    g.drawImage(lineLayer, sx(0), sy(0), IW * view.k, IH * view.k);
    g.globalAlpha = 1;
    // 얼굴 부분은 30% 덜어낸다
    g.globalCompositeOperation = 'destination-out';
    const lg = g.createLinearGradient(0, sy(FACE_Y - FACE_FADE), 0, sy(FACE_Y + FACE_FADE));
    lg.addColorStop(0, `rgba(0,0,0,${1 - FACE_K})`); lg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = lg; g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'source-over';
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.95; ctx.drawImage(fxCv, 0, 0); ctx.restore();
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    // 흐르는 입자: 코어에서 몸 쪽으로
    const pr = 1.6 * Math.max(0.8, view.k * 1.6);
    for (const f of flows) for (const p0 of f.ph) {
      const u = (now * f.v + p0) % 1, [x, y] = pointAt(f.p, u * f.p.len), X = sx(x), Y = sy(y);
      const a = Math.min(1, u * 6, (1 - u) * 6) * 0.85 * faceK(y);
      const gl = ctx.createRadialGradient(X, Y, 0, X, Y, pr * 5);
      gl.addColorStop(0, `rgba(150,235,255,${0.45 * a})`); gl.addColorStop(1, 'rgba(150,235,255,0)');
      ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(X, Y, pr * 5, 0, 7); ctx.fill();
      ctx.fillStyle = `rgba(230,250,255,${a})`; ctx.beginPath(); ctx.arc(X, Y, pr, 0, 7); ctx.fill();
    }
    // 빛 먼지: 몸 안에서 천천히 떠오른다
    const dr = Math.max(0.7, view.k * 1.4);
    for (let k = 0; k < dust.length; k++) {
      const d = dust[k]; d.x += d.vx * dt; d.y += d.vy * dt; d.life += dt;
      if (d.y < 600 || !bodyMask[(d.y | 0) * IW + (d.x | 0)]) { dust[k] = newDust(false); continue; }
      const a = Math.min(1, d.life / 1500) * (0.35 + 0.35 * Math.sin(now * 0.003 + d.tw)) * faceK(d.y);
      ctx.fillStyle = `rgba(190,230,255,${a})`; ctx.beginPath(); ctx.arc(sx(d.x), sy(d.y), d.s * dr, 0, 7); ctx.fill();
    }
    ctx.restore();
  }

  /* ---------- 그래프 데이터 → 화면에 보일 노드 ---------- */
  let graph = null;
  function visibleGraph(g) {
    const hideDirs = new Set(T.hideDirs), hideFiles = new Set(T.hideFiles);
    const keep = g.notes.filter((n) => !hideDirs.has(n.path.split('/')[0]) && !hideFiles.has(n.id));
    const ids = new Set(keep.map((n) => n.id));
    const links = g.links.filter(([a, b]) => ids.has(a) && ids.has(b) && a !== b);
    const deg = {}; links.forEach(([a, b]) => { deg[a] = (deg[a] || 0) + 1; deg[b] = (deg[b] || 0) + 1; });
    const shown = keep.filter((n) => !T.hideOrphans || deg[n.id]);
    const regionOfPath = (p) => { const r = T.regions.find(([pre]) => p === pre || p.startsWith(pre + '/')); return r ? r[1] : T.defaultRegion; };
    return {
      notes: shown.map((n) => ({ id: n.id, region: regionOfPath(n.path), deg: deg[n.id] || 0 })),
      links, orphans: keep.length - shown.length,
    };
  }

  /* ---------- 노드 배치 ---------- */
  const hash = (s) => { let h = 2166136261; for (const c of s) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
  let nodes = [], byId = new Map(), sorted = [], orphans = 0;
  function buildLayout(vg) {
    trees = new Map(); paths = new Map(); pulses = [];
    const idx = new Map(vg.notes.map((n, i) => [n.id, i]));
    nodes = vg.notes.map((n, i) => ({ ...n, i, nb: [] }));
    vg.links.forEach(([a, b]) => { const p = idx.get(a), q = idx.get(b); nodes[p].nb.push(q); nodes[q].nb.push(p); });
    byId = new Map(nodes.map((n) => [n.id, n]));
    sorted = [...nodes].sort((p, q) => q.deg - p.deg || hash(p.id) - hash(q.id));
    const big = new Set();
    if (nodes.length) {
      const cut = Math.max(1, Math.round(nodes.length * T.labelTop)), cutDeg = sorted[cut - 1].deg;
      sorted.filter((n) => n.deg >= cutDeg).slice(0, T.labelMax).forEach((n) => big.add(n.i));
    }
    // 몸 자리가 없으면(그림 읽기 실패) 모두 코어로
    for (const n of nodes) if (!slots.length || !ZONE[n.region]) n.core = true;
    // 코어: 구슬 안 3D 자리. 연결이 많을수록 가운데 쪽
    const coreList = sorted.filter((n) => n.core), m = coreList.length;
    coreList.forEach((n, k) => {
      const yy = 1 - (k + 0.5) / m * 2, rad = Math.sqrt(1 - yy * yy), th = k * 2.399963;
      const rr = n.deg >= 8 ? 0.38 + (k % 3) * 0.08 : 0.56 + (hash(n.id) % 100) / 450;
      n.p3 = [Math.cos(th) * rad * rr, yy * rr, Math.sin(th) * rad * rr];
      n.x = CORE.x; n.y = CORE.y; n.depth = 1;
    });
    // 몸: 부위 안의 빛나는 점. 큰 노드는 서로 떨어지게, 작은 노드는 이름 해시로 늘 같은 자리
    const used = new Set();
    for (const n of sorted) {
      if (n.core) continue;
      let cand = []; slots.forEach((s, k) => { if (!used.has(k) && ZONE[n.region](s.x, s.y)) cand.push(k); });
      if (!cand.length) slots.forEach((s, k) => { if (!used.has(k)) cand.push(k); });
      if (!cand.length) { n.core = true; n.p3 = [0, 0, 0]; continue; }
      let pick = cand[hash(n.id) % cand.length];
      if (big.has(n.i) || n.deg >= 4) {
        let bs = -Infinity;
        for (const k of cand) {
          const s = slots[k]; let md = 1e9;
          for (const u of used) md = Math.min(md, Math.hypot(slots[u].x - s.x, slots[u].y - s.y));
          const sc = Math.min(md, 160) + s.v * 2; if (sc > bs) { bs = sc; pick = k; }
        }
      }
      used.add(pick); n.x = slots[pick].x; n.y = slots[pick].y;
    }
    for (const n of nodes) { n.big = big.has(n.i); n.rad = 2 + Math.sqrt(n.deg) * 1.15; }
    orphans = vg.orphans;
    $('bv-sync').textContent = `노드 ${nodes.length} · ${Math.round(T.pollMs / 1000)}초마다 갱신`;
    $('bv-sync').parentElement.title = `연결 없는 노트 ${orphans}개는 숨김`;
    // 바뀐 뒤에도 같은 노트를 계속 보고 있게 이름으로 다시 잇는다
    if (selected) selected = byId.get(selected.id) || null;
    if (hover) hover = byId.get(hover.id) || null;
    cited = cited.map((n) => byId.get(n.id)).filter(Boolean);
    renderInspector();
  }
  function buildIfReady() {
    if (!imgReady || !graph) return;
    buildLayout(visibleGraph(graph));
    showMsg(nodes.length ? '' : '연결된 노트가 없습니다.');
  }

  /* ---------- 화면 크기: 몸(가로 1240px 부분)이 들어가게, 머리는 위쪽 질문 칸 아래에 ---------- */
  let W = 0, H = 0, DPR = 1, view = { k: 1, x: 0, y: 0 }, fitView = view;
  function fit() {
    const ih = IH || 1383, headTop = 200;   // 그림에서 머리 꼭대기 y
    const k = Math.min(W / 1240, (H + 40) / ih, (H - 110) / (ih - headTop));
    return { k, x: W / 2 - 1000 * k, y: H - (IH || 1383) * k + 20 };
  }
  function resize() {
    const r = root.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const changed = r.width !== W || r.height !== H;
    DPR = window.devicePixelRatio || 1; W = r.width; H = r.height;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR); cv.style.width = W + 'px'; cv.style.height = H + 'px';
    if (changed) { fitView = fit(); view = { ...fitView }; }
  }
  new ResizeObserver(() => { if (opened) resize(); }).observe(root);
  const sx = (x) => view.x + x * view.k, sy = (y) => view.y + y * view.k;

  /* ---------- 홀로그램 코어 ---------- */
  const SPR_COLS = [[110, 235, 255], [140, 215, 255], [205, 170, 255], [235, 245, 255], [175, 150, 255], [120, 255, 235]];
  let particles = [], sprites = [], coreCv = null, spin = 0;
  function makeParticles() {
    sprites = SPR_COLS.map(([r, g, b]) => {
      const o = document.createElement('canvas'); o.width = o.height = 32;
      const x = o.getContext('2d'), gr = x.createRadialGradient(16, 16, 0, 16, 16, 16);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.18, `rgba(${r},${g},${b},1)`);
      gr.addColorStop(0.45, `rgba(${r},${g},${b},.28)`); gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
      x.fillStyle = gr; x.fillRect(0, 0, 32, 32); return o;
    });
    const n = 4200; particles = [];
    for (let i = 0; i < n; i++) {
      const y = 1 - (i / (n - 1)) * 2, rad = Math.sqrt(1 - y * y), th = i * 2.399963;
      const shell = Math.random() < 0.72 ? 0.86 + Math.random() * 0.14 : Math.cbrt(Math.random()) * 0.9;   // 바깥 껍질이 촘촘
      const r = shell * (0.96 + Math.random() * 0.08), ci = (Math.random() * SPR_COLS.length) | 0;
      particles.push({ p: [Math.cos(th) * rad * r, y * r, Math.sin(th) * rad * r], ci,
        s: Math.random() < 0.06 ? 2.2 + Math.random() * 1.6 : 0.8 + Math.random() * 1.1, tw: Math.random() * 6.28, star: Math.random() < 0.01 });
    }
  }
  makeParticles();
  const TILT = 0.32, CT = Math.cos(TILT), ST = Math.sin(TILT);
  function project(v) {   // 구슬 안 3D 점 → [x, y, 앞쪽일수록 1]
    const ca = Math.cos(spin), sa = Math.sin(spin);
    const x = v[0] * ca + v[2] * sa, z = -v[0] * sa + v[2] * ca, y = v[1];
    return [x, y * CT - z * ST, (y * ST + z * CT + 1) / 2];
  }
  function drawCore(now) {
    if (!coreCv || coreCv.width !== cv.width || coreCv.height !== cv.height) { coreCv = document.createElement('canvas'); coreCv.width = cv.width; coreCv.height = cv.height; }
    const g = coreCv.getContext('2d');
    g.setTransform(DPR, 0, 0, DPR, 0, 0); g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, W, H);
    const cx = sx(CORE.x), cy = sy(CORE.y), R = CORE.r * view.k;
    // 원래 그림의 주황 빛을 덮는 어두운 구
    let gr = g.createRadialGradient(cx, cy, 0, cx, cy, R * 1.28);
    gr.addColorStop(0, 'rgba(6,10,24,.96)'); gr.addColorStop(0.72, 'rgba(8,14,32,.9)'); gr.addColorStop(1, 'rgba(8,14,32,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, R * 1.28, 0, 7); g.fill();
    g.globalCompositeOperation = 'lighter';
    gr = g.createRadialGradient(cx, cy, R * 0.7, cx, cy, R * 1.35);
    gr.addColorStop(0, 'rgba(90,200,255,0)'); gr.addColorStop(0.3, 'rgba(90,200,255,.30)'); gr.addColorStop(0.55, 'rgba(150,140,255,.10)'); gr.addColorStop(1, 'rgba(90,200,255,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, R * 1.35, 0, 7); g.fill();
    const zoom = Math.max(0.7, view.k * 1.6);
    for (const p of particles) {
      const [x, y, depth] = project(p.p), k = 0.35 + 0.65 * depth, tw = 0.65 + 0.35 * Math.sin(now * 0.002 + p.tw);
      const px = cx + x * R, py = cy + y * R, sz = p.s * (0.6 + 0.6 * depth) * zoom, q = sz * 3.2;
      g.globalAlpha = Math.min(1, (0.3 + 0.7 * k) * tw);
      g.drawImage(sprites[p.ci], px - q / 2, py - q / 2, q, q);
      g.globalAlpha = 1;
      if (p.star && depth > 0.45) {
        const [r, gg, b] = SPR_COLS[p.ci], L = sz * 7 * tw;
        g.fillStyle = `rgba(${r},${gg},${b},${0.35 * tw})`;
        g.fillRect(px - L, py - 0.5, L * 2, 1); g.fillRect(px - 0.5, py - L, 1, L * 2);
        g.beginPath(); g.arc(px, py, sz * 1.6, 0, 7); g.fill();
      }
    }
    // 머리 안쪽 타원 모양으로 가장자리를 부드럽게 사라지게
    g.globalCompositeOperation = 'destination-in';
    g.save(); g.translate(sx(HEAD.x), sy(HEAD.y)); g.scale(1, HEAD.ry / HEAD.rx);
    const hr = HEAD.rx * view.k, m = g.createRadialGradient(0, 0, 0, 0, 0, hr);
    m.addColorStop(0, 'rgba(0,0,0,1)'); m.addColorStop(0.8, 'rgba(0,0,0,1)'); m.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = m; g.fillRect(-hr, -hr, hr * 2, hr * 2); g.restore();
    g.globalCompositeOperation = 'source-over';
    ctx.drawImage(coreCv, 0, 0, W, H);
  }

  /* ---------- 그리기 ---------- */
  let hover = null, selected = null, cited = [], searchHits = null;
  let pulses = [], lastWave = 0, lastAmbient = 0, lastNow = 0;
  const PC = T.pulse.color.join(',');
  function sendPulse(a, b, delay, now, strong = true) {
    if (a !== b) pulses.push({ a, b, start: now + delay, speed: strong ? T.pulse.speed : T.pulse.ambientSpeed, strong });
  }
  const FONT = 'Inter, "Apple SD Gothic Neo", sans-serif';
  function strokePath(fp, color, width) {
    ctx.beginPath(); fp.pts.forEach(([x, y], j) => (j ? ctx.lineTo(sx(x), sy(y)) : ctx.moveTo(sx(x), sy(y))));
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
  }

  // 배경의 보랏빛이 몸 가장자리에 살짝 묻은 그림 (얼굴 가운데는 원래 파랑)
  let lit = null;
  function litBody() {
    if (lit) return lit;
    lit = document.createElement('canvas'); lit.width = IW; lit.height = IH;
    const g = lit.getContext('2d'); g.drawImage(bodyLayer, 0, 0);
    const paint = (op, stops, a, b) => { const l = g.createLinearGradient(...a, ...b); stops.forEach(([o, c]) => l.addColorStop(o, c)); g.globalCompositeOperation = op; g.fillStyle = l; g.fillRect(0, 0, IW, IH); };
    g.globalAlpha = 0.5;
    paint('color', [[0, 'rgba(140,115,225,.42)'], [0.30, 'rgba(125,120,235,.22)'], [0.42, 'rgba(110,120,245,0)'], [0.58, 'rgba(110,120,245,0)'], [0.70, 'rgba(125,120,235,.22)'], [1, 'rgba(150,112,220,.44)']], [420, 0], [1580, 0]);
    paint('multiply', [[0, 'rgba(255,255,255,1)'], [1, 'rgba(150,152,190,1)']], [0, 1040], [0, IH]);
    g.globalAlpha = 1; g.globalCompositeOperation = 'destination-in'; g.drawImage(bodyLayer, 0, 0); g.globalCompositeOperation = 'source-over';
    return lit;
  }

  function draw(now) {
    raf = 0;
    if (!opened) return;
    const dt = Math.min(50, lastNow ? now - lastNow : 16); lastNow = now;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = '#0B0F17'; ctx.fillRect(0, 0, W, H);
    const space = window.BrainSpace.draw(ctx, W, H, DPR, now, { x: sx(1000), y: sy(820), r: 620 * view.k });
    if (!imgReady || !nodes.length) { raf = requestAnimationFrame(draw); return; }

    const active = hover || selected;
    // 코어 노드에 마우스를 올리면 구슬이 멈춘다 (누르기 쉽게)
    if (!(hover && hover.core)) spin += dt * T.coreSpin;
    const focus = active ? new Set([active.i, ...active.nb]) : (cited.length ? new Set(cited.map((n) => n.i)) : searchHits);

    const halo = ctx.createRadialGradient(W / 2, sy(CORE.y), 0, W / 2, sy(CORE.y), W * 0.7);
    halo.addColorStop(0, space ? 'rgba(40,110,170,.03)' : 'rgba(40,110,170,.22)'); halo.addColorStop(1, 'rgba(11,15,23,0)');
    ctx.fillStyle = halo; ctx.fillRect(0, 0, W, H);
    ctx.drawImage(space ? litBody() : bodyLayer, sx(0), sy(0), IW * view.k, IH * view.k);
    drawBodyFx(now, dt);
    drawCore(now);
    for (const n of nodes) if (n.core) { const [x, y, dz] = project(n.p3); n.x = CORE.x + x * CORE.r; n.y = CORE.y + y * CORE.r; n.depth = dz; }

    // 선택/마우스 올린 노드 → 이어진 노드까지 길을 빛나게
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.globalCompositeOperation = 'lighter';
    if (active) {
      for (const j of active.nb) { const fp = route(active, nodes[j]); strokePath(fp, 'rgba(110,220,255,.18)', 5); strokePath(fp, 'rgba(170,240,255,.55)', 1.2); }
      if (now - lastWave > 1800) { active.nb.forEach((j, k) => sendPulse(active, nodes[j], Math.min(k * 35, 800), now)); lastWave = now; }
    } else if (cited.length) {
      for (let k = 0; k < cited.length - 1; k++) strokePath(route(cited[k], cited[k + 1]), 'rgba(150,248,255,.35)', 2);
      if (now - lastWave > 2400) { for (let k = 0; k < cited.length - 1; k++) sendPulse(cited[k], cited[k + 1], k * 450, now); lastWave = now; }
    } else if (now - lastAmbient > 650) {
      // 평소: 큰 노드 하나에서 이웃으로 희미한 신호가 흐른다
      const hubs = sorted.slice(0, 18), a = hubs[Math.floor(Math.random() * hubs.length)];
      if (a && a.nb.length) sendPulse(a, nodes[a.nb[Math.floor(Math.random() * a.nb.length)]], 0, now, false);
      lastAmbient = now;
    }

    // 빛 원 (꼬리)
    pulses = pulses.filter((p) => {
      const s = (now - p.start) * p.speed; if (s < 0) return true;
      const fp = route(p.a, p.b); if (s > fp.len) return false;
      const alpha = p.strong ? 1 : 0.8, r0 = p.strong ? 3.2 : 2.6;
      for (let k = 0; k < 6; k++) {
        const ss = s - k * 9 / view.k; if (ss < 0) break;
        const [x, y] = pointAt(fp, ss), X = sx(x), Y = sy(y), a = (1 - k / 6) * alpha, r = r0 * (1 - k * 0.1);
        if (k === 0) {
          const gl = ctx.createRadialGradient(X, Y, 0, X, Y, r * 5);
          gl.addColorStop(0, `rgba(${PC},${0.55 * a})`); gl.addColorStop(1, `rgba(${PC},0)`);
          ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(X, Y, r * 5, 0, 7); ctx.fill();
        }
        ctx.fillStyle = k ? `rgba(${PC},${a})` : `rgba(235,250,255,${a})`;
        ctx.beginPath(); ctx.arc(X, Y, r, 0, 7); ctx.fill();
      }
      return true;
    });

    // 노드
    const zk = Math.max(0.8, Math.min(1.8, view.k / fitView.k));
    for (const n of nodes) {
      const X = sx(n.x), Y = sy(n.y), on = focus && focus.has(n.i), dim = focus && !on, isActive = n === active;
      const isCited = !active && cited.includes(n), pul = isCited ? 0.5 + 0.5 * Math.sin(now / 260) : 0;
      const dk = n.core ? 0.55 + 0.6 * n.depth : 1, tw = (0.8 + 0.2 * Math.sin(now * 0.002 + (hash(n.id) % 100))) * (n.core ? 0.45 + 0.55 * n.depth : 1);
      const r = n.rad * (isActive ? 1.4 : on ? 1.2 : 1) * dk * zk;
      ctx.globalAlpha = (n.core ? 0.5 + 0.5 * n.depth : 1) * (dim ? 0.45 : 1);
      const gl = ctx.createRadialGradient(X, Y, 0, X, Y, r * 4.5 + pul * 12);
      gl.addColorStop(0, `rgba(120,230,255,${(on || isCited ? 0.6 : 0.32) * tw})`); gl.addColorStop(1, 'rgba(120,230,255,0)');
      ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(X, Y, r * 4.5 + pul * 12, 0, 7); ctx.fill();
      ctx.fillStyle = dim ? 'rgba(200,235,255,.55)' : '#F2FCFF';
      ctx.beginPath(); ctx.arc(X, Y, r, 0, 7); ctx.fill();
      if (n.deg >= 8 && !dim) {
        const L = r * 4 * tw; ctx.fillStyle = 'rgba(170,240,255,.45)';
        ctx.fillRect(X - L, Y - 0.5, L * 2, 1); ctx.fillRect(X - 0.5, Y - L, 1, L * 2);
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    // 노드 이름: 큰 노드는 항상(코어 안은 앞쪽에 올 때만), 집중 중이면 집중 대상만
    ctx.font = `600 12px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const boxes = [], topNb = active ? active.nb.map((j) => nodes[j]).sort((a, b) => b.deg - a.deg).slice(0, 4) : [];
    const order = active ? [active, ...sorted.filter((n) => n !== active)] : sorted;
    for (const n of order) {
      const front = !n.core || n.depth > 0.5;
      const show = active ? n === active || topNb.includes(n) || (n.big && front && focus.has(n.i))
        : focus ? focus.has(n.i) && (n.big || focus.size <= 20 || view.k > fitView.k * 1.6)
          : (n.big && front) || view.k > fitView.k * 2;
      if (!show) continue;
      const X = sx(n.x), Y = sy(n.y) - (n.rad * zk + 14), w = ctx.measureText(n.id).width + 12;
      const box = [X - w / 2, Y - 9, w, 18];
      if (boxes.some((b) => b[0] < box[0] + box[2] && box[0] < b[0] + b[2] && b[1] < box[1] + box[3] && box[1] < b[1] + b[3])) continue;
      boxes.push(box);
      ctx.fillStyle = 'rgba(8,14,26,.62)'; ctx.beginPath(); ctx.roundRect(...box, 6); ctx.fill();
      ctx.fillStyle = n === active || (focus && focus.has(n.i)) ? '#FFFFFF' : '#CFEFFF'; ctx.fillText(n.id, X, Y + 0.5);
    }
    raf = requestAnimationFrame(draw);
  }

  /* ---------- 노드 정보 패널 (노드를 클릭했을 때만) ---------- */
  function renderInspector() {
    const n = selected;
    if (!n) { insp.classList.remove('show'); insp.innerHTML = ''; return; }
    const r = REGION[n.region], nbs = n.nb.map((j) => nodes[j]).sort((a, b) => b.deg - a.deg);
    insp.innerHTML = `<h6>노드 정보</h6><div class="name">${esc(n.id)}</div><div class="sub">${r.name} · ${r.desc} · 연결 ${n.deg}개</div><hr>
      <h6>부위</h6><div class="tags"><span>#${r.desc}</span>${n.big ? '<span>#허브</span>' : ''}</div><hr>
      <h6>연결된 노트</h6><ul>${nbs.slice(0, 7).map((t) => `<li data-i="${t.i}">${esc(t.id)}</li>`).join('')}</ul>
      ${nbs.length > 7 ? `<div class="foot" style="margin-top:6px">외 ${nbs.length - 7}개</div>` : ''}<hr>
      <div class="foot">연결 순위: 상위 ${Math.max(1, Math.round(sorted.indexOf(n) / nodes.length * 100))}%</div>`;
    insp.classList.add('show');
  }
  insp.addEventListener('click', (e) => { const li = e.target.closest('li[data-i]'); if (li) focusNode(nodes[+li.dataset.i]); });
  function focusNode(n) {
    if (!n) return;
    selected = n; cited = []; pulses = []; lastWave = 0; renderInspector();
    const k = Math.max(view.k, fitView.k * 1.4), panel = insp.classList.contains('show') ? 340 : 0;
    view.k = k; view.x = (W - panel) / 2 - n.x * k; view.y = H / 2 - n.y * k;
  }

  /* ---------- 마우스 ---------- */
  const local = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  function pick(mx, my) {
    if (!imgReady) return null;
    let best = null, bd = 14;   // 화면 기준 14px 안의 가장 가까운 노드 (뒤쪽 코어 노드보다 앞쪽을 먼저)
    for (const n of nodes) { const d = Math.hypot(view.x + n.x * view.k - mx, view.y + n.y * view.k - my) + (n.core ? (1 - n.depth) * 6 : 0); if (d < bd) { bd = d; best = n; } }
    return best;
  }
  let pan = null, moved = false;
  cv.addEventListener('mousemove', (e) => {
    if (pan) { if (Math.abs(e.clientX - pan.x) + Math.abs(e.clientY - pan.y) > 3) moved = true; view.x = pan.vx + e.clientX - pan.x; view.y = pan.vy + e.clientY - pan.y; return; }
    const n = pick(...local(e));
    cv.classList.toggle('pointing', !!n);
    if (n !== hover) { hover = n; if (!selected) { pulses = []; lastWave = 0; } }
  });
  cv.addEventListener('mousedown', (e) => { pan = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y }; moved = false; cv.classList.add('dragging'); });
  window.addEventListener('mouseup', (e) => {
    if (pan && !moved && e.target === cv) { selected = pick(...local(e)); cited = []; pulses = []; lastWave = 0; renderInspector(); }
    pan = null; cv.classList.remove('dragging');
  });
  cv.addEventListener('mouseleave', () => { hover = null; cv.classList.remove('pointing'); });
  function zoomAt(f, cx, cy) { const k = Math.min(fitView.k * 5, Math.max(fitView.k * 0.6, view.k * f)); view.x = cx - (cx - view.x) * k / view.k; view.y = cy - (cy - view.y) * k / view.k; view.k = k; }
  cv.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * 0.0015), ...local(e)); }, { passive: false });
  $('bv-search').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    searchHits = q ? new Set(nodes.filter((n) => n.id.toLowerCase().includes(q)).map((n) => n.i)) : null;
  });
  $('bv-search').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !searchHits || !searchHits.size) return;
    focusNode(sorted.find((n) => searchHits.has(n.i)));
  });
  document.addEventListener('keydown', (e) => {
    if (!opened) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('bv-search').focus(); return; }
    if (e.key === 'Escape') {
      if (asking) { cancelAsk(); return; }
      selected = null; cited = []; renderInspector();
    }
  });

  /* ---------- 질문 ---------- */
  let asking = false, lastQ = '';
  const sendBtn = $('bv-send');
  const SEND_ICON = sendBtn.innerHTML;
  const STOP_ICON = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>';
  function setAsking(v) {
    asking = v;
    sendBtn.innerHTML = v ? STOP_ICON : SEND_ICON;
    sendBtn.classList.toggle('stop', v);
    sendBtn.setAttribute('aria-label', v ? '멈추기' : '보내기');
    sendBtn.title = v ? '멈추기 (Esc)' : '보내기';
  }
  function md(text) {
    return esc(text.replace(/\n{2,}/g, '\n'))
      .replace(/\[\[([^\]|]+)(\|[^\]]*)?\]\]/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\n/g, '<br>');
  }
  function showAnswer(html) {
    answerEl.innerHTML = `<div class="q"><span>${esc(lastQ)}</span><button type="button" data-close aria-label="닫기" title="닫기">×</button></div>${html}`;
    answerEl.classList.add('show');
  }
  answerEl.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) { answerEl.classList.remove('show'); cited = []; return; }
    const b = e.target.closest('button[data-ref]');
    if (b) focusNode(byId.get(b.dataset.ref));
  });
  async function ask(q) {
    const a = api();
    if (!a || asking) return;
    lastQ = q; setAsking(true);
    selected = null; cited = []; renderInspector();
    showAnswer('<div class="wait"><i></i><span>브레인을 찾아보는 중… (보통 20초~1분, Esc로 멈춤)</span></div>');
    let r;
    try { r = await a.brain_ask(q); } catch (err) { r = { ok: false, error: String(err) }; }
    setAsking(false);
    if (lastQ !== q) return;
    if (!r || !r.ok) {
      if (r && r.cancelled) { answerEl.classList.remove('show'); return; }
      showAnswer(`<div class="err">${esc((r && r.error) || '답을 받지 못했습니다')}</div>`);
      return;
    }
    cited = r.refs.map((id) => byId.get(id)).filter(Boolean);
    pulses = []; lastWave = 0;
    const refs = r.refs.map((id) => (byId.has(id)
      ? `<button type="button" data-ref="${esc(id)}">${esc(id)}</button>`
      : `<button type="button" disabled title="그래프에 보이지 않는 노트">${esc(id)}</button>`)).join('');
    showAnswer(`<div class="a">${md(r.answer || '(빈 답)')}</div>${refs ? `<div class="refs">${refs}</div>` : ''}`);
  }
  function cancelAsk() { const a = api(); if (a && asking) a.brain_cancel(); }
  $('bv-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (asking) { cancelAsk(); return; }
    const inp = $('bv-q'), q = inp.value.trim();
    if (!q) return;
    inp.value = '';
    ask(q);
  });

  /* ---------- 열기·닫기, 바뀜 확인 ---------- */
  function showMsg(t) { msg.textContent = t; msg.hidden = !t; }
  async function loadGraph() {
    const a = api();
    if (!a || loading) return;
    loading = true;
    try {
      const g = await a.brain_graph();
      if (!g || !g.ok) { showMsg((g && g.error) || '브레인을 읽지 못했습니다.'); return; }
      graph = g; stamp = g.stamp;
      buildIfReady();
    } catch (err) {
      showMsg('브레인을 읽지 못했습니다: ' + err);
    } finally {
      loading = false;
    }
  }
  async function poll() {
    pollT = 0;
    if (!opened) return;
    const a = api();
    try { if (a && graph) { const s = await a.brain_stamp(); if (s && s !== stamp) await loadGraph(); } } catch (err) { /* 다음에 다시 */ }
    if (opened) pollT = setTimeout(poll, T.pollMs);
  }

  window.BrainView = {
    open() {
      if (opened) return;
      opened = true;
      if (!img.src) { showMsg('그림을 읽는 중…'); img.src = IMG_SRC; }
      resize();
      loadGraph();   // 열 때마다 새로 읽는다
      if (!raf) raf = requestAnimationFrame(draw);
      if (!pollT) pollT = setTimeout(poll, T.pollMs);
    },
    close() {
      opened = false;
      hover = null;
      if (raf) cancelAnimationFrame(raf); raf = 0;
      if (pollT) clearTimeout(pollT); pollT = 0;
    },
  };
})();
