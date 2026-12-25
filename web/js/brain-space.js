/* 브레인 화면의 우주 배경 (파랑→보라 은하수, 별 가득).
 * - 하늘은 WebGL로 한 번만 그려 두고, 별 반짝임·별똥별·빛 번짐만 매 프레임 움직인다.
 * - WebGL을 못 쓰면 draw()가 false를 돌려주고, 브레인 화면은 예전 어두운 바탕으로 보인다.
 */
window.BrainSpace = (function () {
  'use strict';
  const FS = `precision highp float; uniform vec2 R;
  float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
  vec2 g2(vec2 p){float a=6.2831*h(p);return vec2(cos(a),sin(a));}
  float n(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*f*(f*(f*6.-15.)+10.);
    return mix(mix(dot(g2(i),f),dot(g2(i+vec2(1,0)),f-vec2(1,0)),u.x),mix(dot(g2(i+vec2(0,1)),f-vec2(0,1)),dot(g2(i+vec2(1,1)),f-vec2(1,1)),u.x),u.y);}
  float fbm(vec2 p){float s=0.,a=.5;mat2 m=mat2(1.6,1.2,-1.2,1.6);for(int i=0;i<8;i++){s+=a*n(p);p=m*p+7.3;a*=.52;}return s;}
  float ridge(vec2 p){float s=0.,a=.5;mat2 m=mat2(1.6,1.2,-1.2,1.6);for(int i=0;i<7;i++){s+=a*(1.-abs(n(p))*2.2);p=m*p+3.1;a*=.5;}return s;}
  float stars(vec2 px,float cell,float dens,float sz){vec2 c=floor(px/cell),f=px/cell-c;float r=h(c+cell);if(r>dens)return 0.;
    vec2 o=vec2(h(c+3.7),h(c+9.1))*.7+.15;float b=pow(h(c+5.5),5.);float d=length((f-o)*cell);return (0.16+1.1*b)*exp(-d*d/(sz*sz*(.6+b)));}
  vec3 tint(vec2 px,float cell){float t=h(floor(px/cell)+1.9);return mix(vec3(1.,.82,.66),vec3(.68,.82,1.),smoothstep(.15,.7,t));}
  void main(){
    vec2 px=gl_FragCoord.xy, p=(px-.5*R)/R.y; float S=R.y/900.;
    float y=.5-p.y+fbm(p*1.1+3.)*.16; vec2 w=vec2(fbm(p*1.7+11.),fbm(p*1.7+27.));
    // 색: 캐릭터 가까이는 파랑, 멀어질수록 보라
    float far=smoothstep(.10,.56,length((p-vec2(0.,-.06))*vec2(.95,1.))+w.y*.22);
    vec3 k0=vec3(.009,.009,.019), k1=mix(vec3(.019,.031,.070),vec3(.0215,.016,.042),far), k2=mix(vec3(.024,.041,.095),vec3(.036,.024,.066),far), k3=mix(vec3(.015,.025,.060),vec3(.0165,.0115,.0325),far);
    vec3 v0=mix(vec3(.0825,.1225,.255),vec3(.1275,.094,.215),far), v1=mix(vec3(.190,.2375,.4275),vec3(.3135,.2325,.4175),far);
    vec3 c=mix(k0,k1,smoothstep(.04,.40,y)); c=mix(c,k2,smoothstep(.34,.62,y)); c=mix(c,k3,smoothstep(.80,1.05,y));
    // 비스듬한 은하수
    float d=p.y+.10+p.x*.27+w.x*.17, band=exp(-d*d*9.);
    float big=mix(.60+.75*smoothstep(-.35,.45,fbm(p*vec2(1.5,2.2)+w+6.)),.78,.6);
    float cl=.5+.26*fbm(p*3.+w*2.)+.26*fbm(p*12.+w*3.)+.46*fbm(p*34.+w*4.);
    float dk=smoothstep(.06,.40,fbm(p*3.4+w*2.6+50.))*.62+smoothstep(.10,.42,fbm(p*9.+w*3.+70.))*.34;
    float m=clamp(band*big*(.62+cl*.75),0.,1.3)*(1.-dk*.60);
    vec3 mv=mix(v0,v1,smoothstep(.10,1.25,band*cl*1.6+fbm(p*1.6+90.)*.3));
    c=mix(c,mv,clamp(m,0.,1.)*.92); c*=1.+fbm(p*26.)*.30+fbm(p*90.)*.34*m;
    // 가운데 밝은 줄기, 어두운 먼지 길, 가라앉은 가장자리
    float core=exp(-d*d*46.)*(.55+.6*cl), ln=smoothstep(.60,.95,ridge(p*vec2(1.5,2.6)+w*1.3+4.))*exp(-pow(d+.01,2.)*34.);
    c+=v1*core*.21; c*=1.-ln*.25; m=mix(m,clamp(m*.75+core*.45-ln*.30,0.,1.2),.5); c*=mix(1.,.725,smoothstep(.45,1.0,length(p*vec2(.86,1.05))));
    // 별
    float den=.17+.70*m; vec3 st=vec3(0.);
    st+=tint(px,3.*S)*stars(px,3.*S,den*.95,.50*S)*.62; st+=tint(px+31.,4.6*S)*stars(px+31.,4.6*S,den*.85,.62*S)*.85;
    st+=tint(px+77.,8.*S)*stars(px+77.,8.*S,.20+.16*m,.78*S)*1.05; st+=tint(px+13.,21.*S)*stars(px+13.,21.*S,.26,1.0*S)*1.25; st+=mix(vec3(.72,.70,1.),vec3(1.,.8,.7),h(floor(px/(95.*S))))*stars(px,95.*S,.22,1.7*S)*1.5;
    st*=mix(1.,(.42+.75*m)*mix(.55,1.,smoothstep(.20,.52,length((p-vec2(0.,-.05))*vec2(1.,.8)))),.22);
    c+=st*vec3(.95,.97,1.06)*(.72+.28*smoothstep(0.,.3,y)); c+=(vec3(h(px+.5),h(px+1.7),h(px+2.9))-.5)*.022;
    gl_FragColor=vec4(c,1.);
  }`;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const OV = 1.06;                       // 마우스를 따라 살짝 움직일 여유
  let sky = null, skyKey = '', failed = false, wantKey = '', wantAt = 0;
  let px = 0, py = 0, tx = 0, ty = 0, shot = null, nextShot = 4000;

  function render(w, h) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const gl = c.getContext('webgl', { preserveDrawingBuffer: true, antialias: false });
    if (!gl) throw new Error('WebGL 없음');
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const P = gl.createProgram();
    gl.attachShader(P, sh(gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}')); gl.attachShader(P, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(P); gl.useProgram(P);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const l = gl.getAttribLocation(P, 'a'); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 0, 0);
    gl.viewport(0, 0, w, h); gl.uniform2f(gl.getUniformLocation(P, 'R'), w, h); gl.drawArrays(gl.TRIANGLES, 0, 3);
    const out = document.createElement('canvas'); out.width = w; out.height = h; out.getContext('2d').drawImage(c, 0, 0);
    const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext();
    return out;
  }
  // 창 크기를 끄는 동안에는 있던 하늘을 늘려 쓰고, 멈추면 새로 그린다
  function getSky(W, H, DPR, now) {
    const w = Math.min(2880, Math.round(W * OV * DPR)), h = Math.round(w * H / W), key = w + 'x' + h;
    if (failed || w < 2 || h < 2) return null;
    if (key !== wantKey) { wantKey = key; wantAt = now; }
    if (key !== skyKey && (!sky || now - wantAt > 250)) {
      try { sky = render(w, h); skyKey = key; } catch (err) { failed = true; sky = null; console.warn('우주 배경을 그리지 못했습니다:', err); }
    }
    return sky;
  }

  const twinkle = [];
  for (let i = 0; i < 70; i++) { const b = Math.pow(Math.random() * 0.76, 3); twinkle.push({ x: Math.random(), y: Math.random(), r: 0.45 + b * 1.1, b, v: 0.0006 + Math.random() * 0.0016, p: Math.random() * 6.28, z: 0.5 + Math.random(), c: Math.random() < 0.25 ? '255,220,190' : '205,225,255' }); }
  addEventListener('mousemove', (e) => { tx = e.clientX / innerWidth - 0.5; ty = e.clientY / innerHeight - 0.5; });

  // fig: 사람 가운데 x, y와 반지름
  function draw(ctx, W, H, DPR, now, fig) {
    const bg = getSky(W, H, DPR, now); if (!bg) return false;
    const t = still ? 0 : now;
    if (!still) { px += (tx - px) * 0.03; py += (ty - py) * 0.03; }
    const mx = W * (OV - 1) / 2, my = H * (OV - 1) / 2, dx = Math.sin(t * 0.00006) * mx * 0.5 - px * mx * 0.9, dy = Math.cos(t * 0.00005) * my * 0.4 - py * my * 0.9;
    ctx.drawImage(bg, -mx + dx, -my + dy, W * OV, H * OV);
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (const s of twinkle) {
      const a = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * s.v + s.p));
      ctx.fillStyle = `rgba(${s.c},${a * (0.35 + 0.65 * s.b)})`; ctx.beginPath(); ctx.arc(s.x * W + dx * s.z * 1.6, s.y * H + dy * s.z * 1.6, s.r, 0, 7); ctx.fill();
    }
    // 별똥별: 11~20초에 한 번
    if (!still && now > nextShot && !shot) { const l = Math.random() < 0.5; shot = { t: now, x: W * (l ? 0.04 + Math.random() * 0.16 : 0.74 + Math.random() * 0.14), y: H * (0.10 + Math.random() * 0.22), a: 0.45 + Math.random() * 0.25 }; }
    if (shot) {
      const u = (now - shot.t) / 900;
      if (u >= 1) { shot = null; nextShot = now + 11000 + Math.random() * 9000; }
      else if (u > 0) {
        const D = 260 * u, L = 110 * Math.sin(u * Math.PI), c = Math.cos(shot.a), s = Math.sin(shot.a), x = shot.x + c * D, y = shot.y + s * D, g = ctx.createLinearGradient(x, y, x - c * L, y - s * L);
        g.addColorStop(0, `rgba(235,245,255,${Math.sin(u * Math.PI) * 0.8})`); g.addColorStop(1, 'rgba(160,200,255,0)');
        ctx.strokeStyle = g; ctx.lineWidth = 1.4; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - c * L, y - s * L); ctx.stroke();
      }
    }
    // 캐릭터의 파란빛이 뒤쪽 우주에 번진다
    const gy = fig.y - fig.r * 0.35, glow = ctx.createRadialGradient(fig.x, gy, fig.r * 0.2, fig.x, gy, fig.r * 1.15), br = still ? 1 : 0.92 + 0.08 * Math.sin(t * 0.0012);
    glow.addColorStop(0, `rgba(50,120,235,${0.24 * br})`); glow.addColorStop(0.45, `rgba(60,95,215,${0.104 * br})`); glow.addColorStop(1, 'rgba(70,70,200,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H); ctx.restore();
    // 얼굴과 노드 이름이 읽히게 사람 뒤를 살짝 가라앉힌다
    ctx.save(); ctx.translate(fig.x, fig.y); ctx.scale(1, 1.55);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, fig.r);
    g.addColorStop(0, 'rgba(5,8,18,.30)'); g.addColorStop(0.5, 'rgba(5,8,18,.24)'); g.addColorStop(1, 'rgba(5,8,18,0)');
    ctx.fillStyle = g; ctx.fillRect(-fig.r, -fig.r, fig.r * 2, fig.r * 2); ctx.restore();
    return true;
  }
  return { draw };
})();
