/* =====================================================================
   x-hero.js — HERO group (#home). Owner: hero.
   1. light-leak shader (from .design-lab/noir/shader.js, re-tinted by tokens)
   2. Sobel 3×3 edge pass on the portrait (from .design-lab/vision/vision.js 72-107)
   3. hover: face-mesh tracker + ASCII dissolve around the cursor (tap on touch shows the mesh)
   4. first-visit intro: scan line acquires the portrait, detections lock, name decodes
   5. "Now building —" role rotation (ScrambleText), 6. scroll-out parallax
   Depends on window.X (js/x-core.js). Content is fully visible without this file.
   ===================================================================== */
(function () {
  'use strict';
  var X = window.X;
  if (!X) return;
  var root = document.documentElement;
  var hero = document.getElementById('home');
  var fig = document.getElementById('heroPortrait');
  if (!hero || !fig) { X.introDone(); return; }
  var img = fig.querySelector('img');
  var edges = fig.querySelector('.x-hp-edges');
  var scan = fig.querySelector('.x-hp-scan');
  var fxCanvas = fig.querySelector('.x-hp-fx');
  var dets = X.$$('.x-hp-det', fig);
  var ocr = hero.querySelector('.x-hn-ocr');
  var gsap = X.gsap;
  var edgesReady = false;
  var fx = null;
  fig.addEventListener('dragstart', function (e) { e.preventDefault(); });
  /* must match the stacked-layout media query in css/x-hero.css */
  var STACKED = '(max-width: 760px), (orientation: portrait) and (max-width: 1100px)';
  var stacked = function () { return window.matchMedia(STACKED).matches; };

  /* ---------------------------------------------------------------- 1. shader */
  var VERT = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  var FRAG = [
    'precision mediump float;',
    'uniform vec2 uRes;uniform float uTime;uniform vec2 uMouse;uniform vec2 uFocus;',
    'uniform vec3 uBg;uniform vec3 uA;uniform vec3 uB;uniform vec3 uC;uniform float uStrength;uniform float uLight;uniform float uFade;',
    'float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}',
    'float noise(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.-2.*f);',
    ' return mix(mix(hash(i),hash(i+vec2(1.,0.)),u.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),u.x),u.y);}',
    'float fbm(vec2 p){float v=0.,a=.5;mat2 m=mat2(1.6,1.2,-1.2,1.6);for(int i=0;i<5;i++){v+=a*noise(p);p=m*p;a*=.5;}return v;}',
    'void main(){',
    ' vec2 uv=gl_FragCoord.xy/uRes;float asp=uRes.x/uRes.y;',
    ' vec2 p=uv-uFocus;p.x*=asp;',
    ' float t=uTime*.045;',
    ' vec2 q=vec2(fbm(p*1.3+vec2(0.,t)),fbm(p*1.3+vec2(5.2,-t)));',
    ' vec2 r=vec2(fbm(p*1.5+3.*q+vec2(1.7,9.2)+t*1.4),fbm(p*1.5+3.*q+vec2(8.3,2.8)-t));',
    ' float f=fbm(p*1.15+2.4*r);',
    ' vec2 m=(uMouse-.5)*vec2(.16,.1);',
    ' float d=length((p-m)*vec2(.78,1.08));',
    ' float glow=exp(-d*d*3.6);float core=exp(-d*d*11.);float smoke=smoothstep(.32,.86,f);',
    ' vec3 col=uBg;',
    ' col=mix(col,uC,smoke*.55*uStrength);',
    ' vec3 warm=mix(uA,uB,clamp(core*.75*smoke,0.,1.));',
    ' col=mix(col,warm,clamp(glow*(.18+.95*smoke)*uStrength,0.,1.));',
    ' vec2 lc=vec2(1.06+.06*sin(t*3.1),1.1+.05*cos(t*2.3));',
    ' float ld=length((uv-lc)*vec2(asp*.6,1.));',
    ' float leak=smoothstep(.85,.0,ld)*(.5+.5*fbm(uv*3.+t*2.));',
    ' col=mix(col,mix(uA,uB,.4),leak*.28*uStrength);',            /* .38 → .28: keeps the top-right labels ≥4.5:1 */
    ' float streak=exp(-abs(p.y-.05)*80.)*exp(-abs(p.x)*1.6)*(.6+.4*sin(t*9.+f*6.));',
    ' col+=mix(uA,uB,.55)*streak*.14*uStrength*(1.-uLight*.7);',
    ' float v=smoothstep(1.3,.2,length((uv-vec2(.5,.45))*vec2(asp*.8,1.)));',
    ' col*=mix(mix(.3,.88,uLight),1.,v);',
    ' col=mix(uBg,col,uFade);',
    ' col+=(hash(gl_FragCoord.xy+fract(uTime*7.))-.5)*(2.5/255.);',
    ' gl_FragColor=vec4(col,1.);',
    '}'
  ].join('\n');

  function hexToRgb(h) {
    h = (h || '').trim().replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    return isNaN(n) ? [0, 0, 0] : [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  function initGL(canvas, opts) {
    var gl = null;
    try { gl = canvas.getContext('webgl', { antialias: false, alpha: false, depth: false, stencil: false, premultipliedAlpha: false, powerPreference: 'low-power' }); } catch (e) {}
    if (!gl) return null;
    function sh(type, src) { var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null; }
    var vs = sh(gl.VERTEX_SHADER, VERT), fs = sh(gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return null;
    var prog = gl.createProgram();
    gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    var U = {};
    ['uRes', 'uTime', 'uMouse', 'uFocus', 'uBg', 'uA', 'uB', 'uC', 'uStrength', 'uLight', 'uFade'].forEach(function (k) { U[k] = gl.getUniformLocation(prog, k); });
    var S = { mouse: [0.5, 0.5], target: [0.5, 0.5], focus: [0.5, 0.42], fade: 1, running: false, raf: 0, t0: performance.now(), tFrozen: 18, scale: opts.scale, still: opts.still };
    function readTheme() {
      var cs = getComputedStyle(root);
      gl.uniform3fv(U.uBg, hexToRgb(cs.getPropertyValue('--x-gl-bg')));
      gl.uniform3fv(U.uA, hexToRgb(cs.getPropertyValue('--x-gl-a')));
      gl.uniform3fv(U.uB, hexToRgb(cs.getPropertyValue('--x-gl-b')));
      gl.uniform3fv(U.uC, hexToRgb(cs.getPropertyValue('--x-gl-c')));
      gl.uniform1f(U.uStrength, parseFloat(cs.getPropertyValue('--x-gl-strength')) || 1);
      gl.uniform1f(U.uLight, X.theme() === 'light' ? 1 : 0);
    }
    function resize() {
      var dpr = Math.min(window.devicePixelRatio || 1, 1.5), s = S.scale * dpr;
      var W = Math.max(2, Math.round(canvas.clientWidth * s)), H = Math.max(2, Math.round(canvas.clientHeight * s));
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      gl.viewport(0, 0, W, H); gl.uniform2f(U.uRes, W, H);
    }
    function draw(time) {
      S.mouse[0] += (S.target[0] - S.mouse[0]) * 0.04; S.mouse[1] += (S.target[1] - S.mouse[1]) * 0.04;
      gl.uniform1f(U.uTime, S.still ? S.tFrozen : time);
      gl.uniform2f(U.uMouse, S.mouse[0], S.mouse[1]); gl.uniform2f(U.uFocus, S.focus[0], S.focus[1]);
      gl.uniform1f(U.uFade, S.fade); gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    function loop() { if (!S.running) return; draw((performance.now() - S.t0) / 1000 + S.tFrozen); S.raf = requestAnimationFrame(loop); }
    readTheme(); resize(); draw(S.tFrozen);
    return {
      start: function () { if (S.still) { draw(S.tFrozen); return; } if (!S.running) { S.running = true; S.raf = requestAnimationFrame(loop); } },
      stop: function () { S.running = false; cancelAnimationFrame(S.raf); },
      resize: function () { resize(); if (!S.running) draw(S.tFrozen); },
      theme: function () { readTheme(); if (!S.running) draw(S.tFrozen); },
      mouse: function (x, y) { S.target[0] = x; S.target[1] = y; },
      focus: function (x, y) { S.focus[0] = x; S.focus[1] = y; },
      set fade(v) { S.fade = v; if (!S.running) draw(S.tFrozen); },
      get fade() { return S.fade; }
    };
  }

  /* WebGL only when it is cheap enough: never with Save-Data or low-power touch devices.
     Reduced motion → one still frame. No WebGL → the CSS .x-hero-fallback gradient stays. */
  var gl = null;
  if (!X.lowPower) gl = initGL(document.getElementById('heroGl'), { scale: stacked() ? 0.4 : 0.5, still: X.reduce });
  if (gl) {
    hero.classList.add('gl-on');
    var glCanvas = document.getElementById('heroGl');
    var placeFocus = function () {
      var hr = glCanvas.getBoundingClientRect(), pr = fig.getBoundingClientRect();
      gl.focus((pr.left + pr.width * 0.5 - hr.left) / hr.width, 1 - (pr.top + pr.height * 0.36 - hr.top) / hr.height);
    };
    placeFocus();
    var heroVisible = true;
    new IntersectionObserver(function (en) {
      heroVisible = en[0].isIntersecting;
      if (heroVisible && !document.hidden) gl.start(); else gl.stop();
    }).observe(hero);
    document.addEventListener('visibilitychange', function () { if (document.hidden) gl.stop(); else if (heroVisible) gl.start(); });
    if (X.fine && !X.reduce) hero.addEventListener('pointermove', function (e) { gl.mouse(e.clientX / window.innerWidth, 1 - e.clientY / window.innerHeight); });
    window.addEventListener('resize', function () { gl.resize(); placeFocus(); });
    document.addEventListener('x:theme', function () { gl.theme(); });
    gl.start();
  }

  /* ---------------------------------------------------------------- 2. Sobel 3×3 edge pass */
  function buildEdges() {
    if (!edges || !img.complete || !img.naturalWidth) return;
    try {
      var W = 640, H = Math.round(W * img.naturalHeight / img.naturalWidth);
      var off = document.createElement('canvas'); off.width = W; off.height = H;
      var c = off.getContext('2d', { willReadFrequently: true });
      c.drawImage(img, 0, 0, W, H);
      var src = c.getImageData(0, 0, W, H).data;                 /* throws on file:// (tainted) → caught */
      var g = new Float32Array(W * H);
      for (var i = 0, p = 0; i < g.length; i++, p += 4) g[i] = (src[p] * 0.299 + src[p + 1] * 0.587 + src[p + 2] * 0.114) * (src[p + 3] / 255);
      var out = c.createImageData(W, H), o = out.data;
      var rgb = hexToRgb(getComputedStyle(root).getPropertyValue('--x-edge')).map(function (v) { return Math.round(v * 255); });
      for (var y = 1; y < H - 1; y++) {
        for (var x = 1; x < W - 1; x++) {
          var k = y * W + x;
          var gx = -g[k - W - 1] - 2 * g[k - 1] - g[k + W - 1] + g[k - W + 1] + 2 * g[k + 1] + g[k + W + 1];
          var gy = -g[k - W - 1] - 2 * g[k - W] - g[k - W + 1] + g[k + W - 1] + 2 * g[k + W] + g[k + W + 1];
          var m = Math.sqrt(gx * gx + gy * gy) / 300;
          if (m < 0.13) continue;
          if (m > 1) m = 1;
          var q = k * 4; o[q] = rgb[0]; o[q + 1] = rgb[1]; o[q + 2] = rgb[2]; o[q + 3] = 60 + m * 195;
        }
      }
      edges.width = W; edges.height = H;
      edges.getContext('2d').putImageData(out, 0, 0);
      edgesReady = true;
    } catch (e) { edgesReady = false; }
  }

  /* ---------------------------------------------------------------- 3. hover: face-mesh tracker + ASCII dissolve
     Landmarks are hand-placed on portrait-1200.webp, in % of the image (= % of the figure).
     Near the cursor the photo breaks into characters picked from its own brightness;
     cells "cool down" after the cursor leaves, so the trail reforms into the photo. */
  var LM = [
    /* 0-12 jaw, temple to temple */
    [38.1,25],[38.3,32.7],[38.7,39.5],[40.1,45.9],[43.4,50.9],[48.2,54.8],[54.3,56.1],[60,54.1],[63.6,49.5],[65.6,43.6],[66.8,38.2],[67.5,31.8],[66.8,25],
    /* 13-16 left brow, 17-20 right brow */
    [42.1,27],[45.4,25],[49,24.8],[52.7,25.9],[57.9,25.7],[61.2,24.5],[64.4,25.5],[66.2,27],
    /* 21-24 left eye (outer, top, inner, bottom), 25-28 right eye (inner, top, outer, bottom) */
    [46.6,31.1],[49,30],[51.5,31.4],[49,32.3],[59.8,31.7],[62.8,30.2],[65.2,31.4],[62.8,32.7],
    /* 29-34 nose: bridge, mid, tip, left wing, base, right wing */
    [55.9,29.5],[56.1,34.1],[56.1,39.1],[53.1,40.5],[56.3,40.9],[59.1,40.2],
    /* 35-38 mouth: left, top, right, bottom */
    [51.4,46.4],[55.9,44.8],[60.6,46.4],[56.3,49.5],
    /* 39-40 pupils */
    [49,31],[63,31.4]
  ];
  var ED = [];
  function chain(a, b, loop) { for (var i = a; i < b; i++) ED.push([i, i + 1]); if (loop) ED.push([b, a]); }
  chain(0, 12); chain(13, 16); chain(17, 20); chain(21, 24, true); chain(25, 28, true); chain(29, 31); chain(32, 34); chain(35, 38, true);
  [[31,32],[31,34],[16,29],[17,29],[22,29],[25,29],[13,21],[16,23],[17,25],[20,27],[0,13],[12,20],[21,1],[27,11],[23,30],[25,30],
   [32,35],[34,37],[35,4],[35,5],[38,5],[38,6],[38,7],[37,7],[37,8],[24,2],[24,32],[28,34],[28,10],[3,35],[9,37],[30,32],[30,34]]
    .forEach(function (p) { ED.push(p); });
  var RAMP = ' .,:-=+*#%@';
  var NOISE = '01<>/\\{}[]#*+=';

  function wireFx() {
    if (!fxCanvas || X.reduce) return null;
    var ctx = fxCanvas.getContext('2d');
    var dpr = 1, W = 0, H = 0, CELL = 9, cols = 0, rows = 0;
    var lum = null, alp = null, heat = null, act = null, list = [];
    var col = { bg: '#0b0a09', ink: '#efe8dc', acc: '#ff4f1f' }, font = 'sans-serif';
    var st = { hover: false, mx: -1e4, my: -1e4, sx: -1e4, sy: -1e4, mesh: 0, meshTarget: 0, raf: 0, t: 0 };
    var faceTag = fig.querySelector('.x-hp-det .x-det-tag');
    var faceTxt = faceTag ? faceTag.textContent : '';

    function readColors() {
      var cs = getComputedStyle(root);
      col.bg = cs.getPropertyValue('--x-bg').trim() || col.bg;
      col.ink = cs.getPropertyValue('--x-ink').trim() || col.ink;
      col.acc = cs.getPropertyValue('--x-accent').trim() || col.acc;
      font = cs.getPropertyValue('--x-font-sans').trim() || font;
    }
    function sample() {
      var r = fig.getBoundingClientRect();
      if (!r.width) return false;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = r.width; H = r.height;
      fxCanvas.width = Math.round(W * dpr); fxCanvas.height = Math.round(H * dpr);
      CELL = W > 900 ? 10 : 8;
      cols = Math.ceil(W / CELL); rows = Math.ceil(H / CELL);
      lum = new Float32Array(cols * rows); alp = new Float32Array(cols * rows); heat = new Float32Array(cols * rows); act = new Uint8Array(cols * rows); list = [];
      try {
        var off = document.createElement('canvas'); off.width = cols; off.height = rows;
        var c = off.getContext('2d', { willReadFrequently: true });
        c.drawImage(img, 0, 0, cols, rows);
        var d = c.getImageData(0, 0, cols, rows).data;
        for (var i = 0, p = 0; i < lum.length; i++, p += 4) {
          lum[i] = (d[p] * 0.299 + d[p + 1] * 0.587 + d[p + 2] * 0.114) / 255;
          alp[i] = d[p + 3] / 255;
        }
      } catch (e) { return false; }      /* file:// taints the canvas: no effect, photo stays as is */
      return true;
    }
    var ready = false;
    function prepare() { readColors(); ready = sample(); }

    function frame(now) {
      st.raf = 0;
      var dt = Math.min(0.05, st.t ? (now - st.t) / 1000 : 0.016); st.t = now;
      /* smooth cursor + mesh in/out */
      if (st.sx < -1e3) { st.sx = st.mx; st.sy = st.my; }
      st.sx += (st.mx - st.sx) * Math.min(1, dt * 14); st.sy += (st.my - st.sy) * Math.min(1, dt * 14);
      st.mesh += (st.meshTarget - st.mesh) * Math.min(1, dt * (st.meshTarget ? 3.2 : 5));
      if (Math.abs(st.meshTarget - st.mesh) < 0.002) st.mesh = st.meshTarget;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      /* --- ASCII dissolve */
      var R = Math.max(90, Math.min(170, W * 0.15)), live = false;
      var decay = Math.pow(0.12, dt);              /* ~1 s to reform */
      var cx0 = Math.max(0, Math.floor((st.sx - R) / CELL)), cx1 = Math.min(cols - 1, Math.ceil((st.sx + R) / CELL));
      var cy0 = Math.max(0, Math.floor((st.sy - R) / CELL)), cy1 = Math.min(rows - 1, Math.ceil((st.sy + R) / CELL));
      ctx.font = '700 ' + (CELL + 1) + 'px ' + font;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      if (st.hover) {
        for (var yy = cy0; yy <= cy1; yy++) for (var xx = cx0; xx <= cx1; xx++) {
          var kk = yy * cols + xx;
          if (!act[kk]) { act[kk] = 1; list.push(kk); }
        }
      }
      var next = [];
      for (var li = 0; li < list.length; li++) {
        var k = list[li], x = k % cols, y = (k / cols) | 0;
        var h = heat[k] * decay;
        if (st.hover) {
          var dx = (x + 0.5) * CELL - st.sx, dy = (y + 0.5) * CELL - st.sy;
          var f = 1 - Math.sqrt(dx * dx + dy * dy) / R;
          if (f > 0) { f = f * f * (3 - 2 * f); if (f > h) h = f; }
        }
        if (h < 0.015) { heat[k] = 0; act[k] = 0; continue; }
        heat[k] = h; live = true; next.push(k);
        var a = alp[k];
        if (a < 0.35) continue;                  /* only on the person, never on the background */
        var px = x * CELL, py = y * CELL;
        ctx.globalAlpha = Math.min(1, h * 1.8) * a;
        ctx.fillStyle = col.bg; ctx.fillRect(px, py, CELL, CELL);
        var L = lum[k], ch;
        if (h < 0.5 && Math.random() < 0.35) ch = NOISE.charAt((Math.random() * NOISE.length) | 0);   /* dissolving edge */
        else ch = RAMP.charAt(Math.min(RAMP.length - 1, (L * RAMP.length) | 0));
        if (ch === ' ') continue;
        ctx.globalAlpha = Math.min(1, h * 2) * a * (0.45 + L * 0.55);
        ctx.fillStyle = h < 0.4 ? col.acc : col.ink;
        ctx.fillText(ch, px + CELL / 2, py + CELL / 2 + 0.5);
      }
      list = next;
      ctx.globalAlpha = 1;

      /* --- face mesh tracker */
      if (st.mesh > 0.002) {
        live = true;
        var m = st.mesh, tt = now / 1000;
        /* the "tracker" follows the head a little toward the cursor and never sits perfectly still */
        var ox = st.hover ? (st.sx / W - 0.5) * 6 : 0, oy = st.hover ? (st.sy / H - 0.5) * 4 : 0;
        var P = LM.map(function (q, i) {
          return [q[0] / 100 * W + ox + Math.sin(tt * 2.1 + i * 1.7) * 0.6, q[1] / 100 * H + oy + Math.cos(tt * 1.7 + i * 2.3) * 0.6];
        });
        ctx.lineWidth = 1;
        ctx.strokeStyle = col.acc;
        var n = ED.length;
        for (var e = 0; e < n; e++) {
          var prog = Math.max(0, Math.min(1, m * 1.6 - (e / n) * 0.6));     /* lines draw in one after another */
          if (prog <= 0) continue;
          var A = P[ED[e][0]], B = P[ED[e][1]];
          ctx.globalAlpha = 0.38 * prog;
          ctx.beginPath(); ctx.moveTo(A[0], A[1]);
          ctx.lineTo(A[0] + (B[0] - A[0]) * prog, A[1] + (B[1] - A[1]) * prog); ctx.stroke();
        }
        for (var i = 0; i < P.length; i++) {
          var pp = Math.max(0, Math.min(1, m * 1.4 - (i / P.length) * 0.4));
          if (pp <= 0) continue;
          var near = st.hover ? Math.max(0, 1 - Math.hypot(P[i][0] - st.sx, P[i][1] - st.sy) / (R * 1.1)) : 0;
          var rad = (i > 38 ? 2.6 : 1.6) + near * 2;
          ctx.globalAlpha = pp;
          ctx.fillStyle = col.bg; ctx.beginPath(); ctx.arc(P[i][0], P[i][1], rad + 1.2, 0, 6.2832); ctx.fill();
          ctx.fillStyle = i > 38 ? col.ink : col.acc; ctx.beginPath(); ctx.arc(P[i][0], P[i][1], rad, 0, 6.2832); ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
      if (live || st.hover) st.raf = requestAnimationFrame(frame);
      else { st.t = 0; ctx.clearRect(0, 0, W, H); }
    }
    function kick() { if (!st.raf) st.raf = requestAnimationFrame(frame); }

    function setTag(on) {
      if (!faceTag) return;
      var txt = on ? 'face mesh · ' + LM.length + ' pts' : faceTxt;
      if (window.ScrambleTextPlugin && gsap) gsap.to(faceTag, { duration: 0.5, scrambleText: { text: txt, chars: 'lowerCase', speed: 0.8 } });
      else faceTag.textContent = txt;
    }

    prepare();
    if (window.ResizeObserver) new ResizeObserver(function () { if (ready || lum) prepare(); }).observe(fig);
    document.addEventListener('x:theme', readColors);

    if (X.fine) {
      fig.addEventListener('pointerenter', function () {
        if (!ready || root.classList.contains('x-intro')) return;
        st.hover = true; st.meshTarget = 1; hero.classList.add('is-lensing'); setTag(true); kick();
      });
      fig.addEventListener('pointermove', function (e) {
        var r = fig.getBoundingClientRect();
        st.mx = e.clientX - r.left; st.my = e.clientY - r.top;
        if (!st.hover && ready && !root.classList.contains('x-intro')) { st.hover = true; st.meshTarget = 1; hero.classList.add('is-lensing'); setTag(true); }
        kick();
      });
      fig.addEventListener('pointerleave', function () {
        st.hover = false; st.meshTarget = 0; hero.classList.remove('is-lensing'); setTag(false); kick();
      });
    }
    return {
      /* touch: show the mesh for a moment after a tap */
      flash: function () {
        if (!ready) return;
        st.meshTarget = 1; hero.classList.add('is-lensing'); kick();
        clearTimeout(st.flashT);
        st.flashT = setTimeout(function () { st.meshTarget = 0; hero.classList.remove('is-lensing'); kick(); }, 2200);
      }
    };
  }

  /* touch: tapping the portrait replays a one-shot scan (the lens equivalent) */
  function scanOnce(duration) {
    if (!gsap || X.reduce || !edgesReady) return null;
    var p = { v: 0 };
    gsap.set(scan, { opacity: 1 }); gsap.set(edges, { opacity: 1 });
    return gsap.timeline()
      .to(p, { v: 1, duration: duration, ease: 'power2.inOut', onUpdate: function () {
        var v = p.v * 100;
        edges.style.clipPath = 'inset(' + Math.max(0, v - 16).toFixed(2) + '% 0 ' + (100 - v).toFixed(2) + '% 0)';
        scan.style.top = v.toFixed(2) + '%';
      } })
      .to(scan, { opacity: 0, duration: 0.3 })
      .to(edges, { opacity: 0, duration: 0.5, onComplete: function () { edges.style.clipPath = 'inset(50% 50% 50% 50%)'; } }, '<');
  }
  if (!X.fine) fig.addEventListener('click', function () { scanOnce(0.9); if (fx) fx.flash(); });

  /* ---------------------------------------------------------------- 4. first-visit intro (≤1.3 s, skippable) */
  function runIntro() {
    var first = root.classList.contains('x-intro');
    if (!X.motion || !first) { X.introDone(); return; }
    var kumar = hero.querySelector('.x-hn--front .x-hn-serif');   /* only the visible solid word decodes */
    var knock = hero.querySelector('.x-hn-knock');
    var p = { v: 0 };
    var tl = gsap.timeline({ defaults: { ease: 'expo.out' } });
    gsap.set(scan, { opacity: 1, top: '0%' });
    if (edgesReady) gsap.set(edges, { opacity: 1 });
    tl.to(p, { v: 1, duration: 1.0, ease: 'power2.inOut', onUpdate: function () {
        var v = p.v * 100;
        img.style.clipPath = 'inset(0 0 ' + (100 - v).toFixed(2) + '% 0)';
        if (edgesReady) edges.style.clipPath = 'inset(' + Math.max(0, v - 16).toFixed(2) + '% 0 ' + (100 - v).toFixed(2) + '% 0)';
        scan.style.top = v.toFixed(2) + '%';
      } }, 0)
      .fromTo(knock, { opacity: 0 }, { opacity: 1, duration: 0.4, ease: 'power2.out', clearProps: 'opacity' }, 0.85)
      .add(function () { img.style.clipPath = ''; X.introDone(); }, 1.0)            /* hero complete at ~1.0–1.3 s */
      .to(scan, { opacity: 0, duration: 0.3 }, 1.0)
      .to(edges, { opacity: 0, duration: 0.5, onComplete: function () { edges.style.clipPath = 'inset(50% 50% 50% 50%)'; edges.style.opacity = ''; } }, 1.0)
      .fromTo(dets, { opacity: 0, scale: 1.15 }, { opacity: 1, scale: 1, duration: 0.6, stagger: 0.12 }, 0.4)
      .to(dets, { opacity: 0, duration: 0.8, ease: 'power2.out', clearProps: 'opacity,transform' }, 2.4);
    if (window.ScrambleTextPlugin) {
      if (kumar) tl.to(kumar, { duration: 0.9, ease: 'none', scrambleText: { text: kumar.textContent, chars: 'kumarakshitl', revealDelay: 0.3, speed: 0.6 } }, 0.1);
      dets.forEach(function (d) {
        var tag = d.querySelector('.x-det-tag');
        if (tag) tl.to(tag, { duration: 0.5, scrambleText: { text: tag.textContent, chars: 'lowerCase', speed: 0.8 } }, 0.4);
      });
    }
    if (ocr) {
      tl.fromTo(ocr, { opacity: 1, clipPath: 'inset(-40px 100% -12px -12px)' }, { clipPath: 'inset(-40px -12px -12px -12px)', duration: 0.8, ease: 'expo.inOut' }, 0.2)
        .to(ocr, { opacity: 0, duration: 0.6, clearProps: 'clipPath' }, 2.2);
    }
    /* any interaction skips to the end state */
    var skip = function () { if (tl.progress() < 1) tl.progress(1); off(); };
    var evs = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
    var off = function () { evs.forEach(function (ev) { window.removeEventListener(ev, skip); }); };
    evs.forEach(function (ev) { window.addEventListener(ev, skip, { passive: true }); });
    tl.eventCallback('onComplete', off);
  }

  /* ---------------------------------------------------------------- 5. "Now building —" rotation */
  function startRoles() {
    var el = document.getElementById('typed');
    if (!el || !X.motion || !window.ScrambleTextPlugin) return;
    var roles = ['Akyu.', 'Computer Vision.'];
    var i = 0, inView = true;
    X.ScrollTrigger.create({ trigger: hero, start: 'top bottom', end: 'bottom top', onToggle: function (s) { inView = s.isActive; } });
    setInterval(function () {
      if (!inView || document.hidden) return;
      i = (i + 1) % roles.length;
      gsap.to(el, { duration: 0.9, ease: 'none', scrambleText: { text: roles[i], chars: 'upperCase', speed: 0.6, revealDelay: 0.2 } });
    }, 3800);
  }

  /* ---------------------------------------------------------------- 6. scroll-out */
  function scrollOut() {
    if (!X.motion) return;
    var tl = gsap.timeline({ scrollTrigger: { trigger: hero, start: 'top top', end: 'bottom top', scrub: true } });
    /* move the whole stage (portrait + all 3 name layers) together so the knockout mask stays aligned */
    tl.to('.x-hero-stage', { yPercent: 8, ease: 'none' }, 0)
      .to('.x-hn-l1', { xPercent: -10, ease: 'none' }, 0)
      .to('.x-hn-l2', { xPercent: 10, ease: 'none' }, 0)
      .to('.x-hero-top', { yPercent: -30, opacity: 0, ease: 'none' }, 0)
      .to('.x-hero-meta', { opacity: 0, ease: 'none' }, 0);
    if (gl) tl.to(gl, { fade: 0.25, ease: 'none' }, 0);
  }

  /* ---------------------------------------------------------------- boot */
  var imgReady = img.decode ? img.decode().catch(function () {}) : Promise.resolve();
  Promise.race([imgReady, new Promise(function (r) { setTimeout(r, 900); })]).then(function () {
    buildEdges();
    runIntro();
    fx = wireFx();
    X.intro.then(function () { startRoles(); if (!stacked()) scrollOut(); });
  });
  document.addEventListener('x:theme', buildEdges);
})();
