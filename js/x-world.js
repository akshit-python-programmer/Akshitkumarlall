/* =====================================================================
   x-world.js — WORLD group (#world): one windy noon world behind About → Reviews →
   Journey → Résumé → Contact. three.js (importmap, lazy) on the site's Lenis scroll.
   The camera flies out of a cloud over a valley (About), rises among the clouds
   (Reviews), dives to a coral RX-7 waiting on a country road and drives it past
   eight milestone signposts (Journey), parks at a lookout (Résumé), walks over to a
   boy cloud-gazing in the grass, drops into his point of view (Contact).
   Pieces: x-world-land.js (terrain + road maths), x-world-drive.js (car, trees,
   signposts). ElevenLabs assets: the boy (boy.webp), the cloud bank, the wind +
   birdsong loop and the engine cruise loop (both opt-in sound).
   Shaders work in display (sRGB) space: no tone mapping, no colour-space chunks,
   textures as NoColorSpace, colours as raw sRGB triplets. The GLB car and signposts
   use three's lit materials (linear → sRGB at output), which mix in fine.
   Static fallback (.w-static): reduced motion, no WebGL2, software GL, CDN failure.
   ?md-q=high|medium|low forces a tier (and allows software GL), ?md-q=static the still.
   ===================================================================== */
import {
  TAU, clamp, lerp, smooth, easeInOut, mulberry, nextTask, SUN, WIND, BOY, height, normalAt, vnoise2,
  ROAD, ROAD_HW, PATCH, DRIVE, roadQuery, roadH, roadAt, heightR, placeTrees,
} from './x-world-land.js';
import { makeGroundShadows, buildTrees, signSpots, buildSigns, addCarLighting, loadCar } from './x-world-drive.js';

const TIERS = {
  high:   { grass: 150000, flowers: 2600, pollen: 420, dpr: 1.75, msaa: true,  shadowEvery: 2, cloudOct: 2, road: [6.0, 1.6], trees: 150 },
  medium: { grass: 80000,  flowers: 1500, pollen: 260, dpr: 1.5,  msaa: true,  shadowEvery: 3, cloudOct: 2, road: [3.4, 1.0], trees: 110 },
  low:    { grass: 36000,  flowers: 700,  pollen: 150, dpr: 1.0,  msaa: false, shadowEvery: 4, cloudOct: 2, road: [2.4, 0.6], trees: 70 },
};
const DIVE_V = 0.9;              // screens of journey scroll spent diving down to the car before it rolls

/* ---------- boot: decide 3D vs still, measure the page, wire scroll + overlays ---------- */
function boot(world) {
  const stage = world.querySelector('.x-world-stage');
  const canvas = stage.querySelector('.x-md-gl');
  const bank = world.querySelector('.x-md-bank');
  const veil = stage.querySelector('.x-md-veil');
  const shade = stage.querySelector('.x-md-shade');
  const lines = Array.from(stage.querySelectorAll('.x-md-line'));
  const det = stage.querySelector('.x-md-det');
  const conf = stage.querySelector('.x-md-conf');
  const soundBtn = world.querySelector('.x-md-sound');
  const soundTxt = world.querySelector('.x-md-sound-t');
  const el = {
    about: document.getElementById('about'), rev: document.getElementById('testimonials'),
    journey: document.getElementById('journey'), res: document.getElementById('resume'),
    dream: world.querySelector('.x-world-dream'), contact: document.getElementById('contact'),
  };
  const wrap = el.journey.querySelector('.journey-wrap');
  const cards = Array.from(el.journey.querySelectorAll('.drift-event'));
  const dots = Array.from(el.journey.querySelectorAll('.drift-dot'));
  const barFill = el.journey.querySelector('.drift-bar-fill');
  const txt = (c, q) => { const e = c.querySelector(q); return e ? e.textContent.trim() : ''; };
  const milestones = cards.map((c) => ({ num: txt(c, '.drift-ev-num'), year: txt(c, '.drift-ev-year'), title: txt(c, 'h3') }));
  const X = () => window.X || {};

  const qs = new URLSearchParams(location.search);
  const forced = (qs.get('md-q') || '').toLowerCase();
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const snap = qs.has('md-snap');         // debug: no camera easing (screenshots)
  const capture = qs.has('md-capture');   // debug: frame-stepped rendering for video/stills (window.__worldStep)
  let capDt = 1 / 30;

  function refreshScroll() {
    requestAnimationFrame(() => { const ST = X().ScrollTrigger || window.ScrollTrigger; if (ST) ST.refresh(); });
  }
  let dead = false;
  function toStatic(why) {
    dead = true;
    world.classList.remove('is-3d', 'w-live', 'w-sound-ready');
    world.classList.add('w-static');
    el.journey.classList.remove('is-3d');
    el.journey.classList.add('journey-static');
    cards.forEach((c) => c.classList.add('active'));
    window.__world = window.__meadow = { mode: 'static', why: String(why) };
    refreshScroll();
  }

  if (forced === 'static' || (reduce && !TIERS[forced])) { toStatic(reduce ? 'reduced-motion' : 'forced'); return; }
  const probe = probeGL();
  if (!probe.ok) { toStatic('no-webgl2'); return; }
  if (probe.software && !TIERS[forced]) { toStatic('software-gl'); return; }
  const tierName = TIERS[forced] ? forced : pickTier(probe);
  world.classList.add('is-3d', 'w-tier-' + tierName);
  el.journey.classList.add('is-3d');
  window.__world = window.__meadow = { mode: '3d', tier: tierName, gpu: probe.renderer, ready: false };
  refreshScroll();

  /* page anchors, in px from the world's top (the camera is keyed to them) */
  const A = { top: 0, V: 800, about: 800, rev: 2400, wrap0: 4000, wrap1: 9600, res: 10400, dream0: 11400, dreamH: 2000, contact: 13400, end: 14400 };
  window.__world.A = A;
  let w3 = null;
  function measure() {
    const wr = world.getBoundingClientRect();
    const off = (e) => e.getBoundingClientRect().top - wr.top;
    A.V = stage.clientHeight || window.innerHeight;
    A.top = wr.top + window.scrollY;
    A.about = off(el.about); A.rev = off(el.rev);
    A.wrap0 = off(wrap); A.wrap1 = A.wrap0 + Math.max(A.V, wrap.offsetHeight - A.V);
    A.res = off(el.res); A.dream0 = off(el.dream); A.dreamH = el.dream.offsetHeight; A.contact = off(el.contact);
    A.end = Math.max(A.contact + 1, world.offsetHeight - A.V);
    // where the journey card sits on screen, so the drive camera can frame the car clear of it
    const evs = el.journey.querySelector('.drift-events'), stk = el.journey.querySelector('.journey-sticky');
    if (evs && stk && stk.clientWidth) {
      const er = evs.getBoundingClientRect(), sr = stk.getBoundingClientRect();
      const tall = cards.reduce((m, c) => Math.max(m, c.offsetHeight), 0);
      A.cardR = (er.right - sr.left) / stk.clientWidth;
      A.cardT = (er.bottom - sr.top - tall) / stk.clientHeight;
    }
    if (w3) w3.setAnchors(A);
  }
  measure();
  new ResizeObserver(() => measure()).observe(document.body);
  window.addEventListener('resize', measure, { passive: true });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);

  /* scroll + pointer state */
  let sT = 0, sS = 0, synced = false, stageOn = false, active = false, raf = 0, last = 0, confAt = 0, lost = false;
  const pointer = { tx: 0, ty: 0, cx: -1, cy: -1, lx: -1, ly: -1, speed: 0, px: null, py: null };
  const sound = makeSound(soundBtn, soundTxt);
  canvas.addEventListener('webglcontextlost', () => { lost = true; canvas.classList.remove('is-live'); world.classList.remove('w-live'); });
  canvas.addEventListener('webglcontextrestored', () => { lost = false; });
  window.addEventListener('pointermove', (e) => {
    pointer.tx = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.ty = (e.clientY / window.innerHeight) * 2 - 1;
    pointer.cx = e.clientX; pointer.cy = e.clientY;
    if (pointer.px !== null && e.pointerType === 'mouse') {
      pointer.speed = Math.min(1.2, pointer.speed + Math.hypot(e.clientX - pointer.px, e.clientY - pointer.py) / 1400);
    }
    pointer.px = e.clientX; pointer.py = e.clientY;
  }, { passive: true });

  const cache = new WeakMap();
  function setStyle(e, prop, val) {
    let c = cache.get(e);
    if (!c) { c = {}; cache.set(e, c); }
    if (c[prop] === val) return;
    c[prop] = val;
    e.style[prop] = val;
  }
  const knots = (s, ks) => {           // piecewise-smooth lookup over [s, value] pairs
    if (s <= ks[0][0]) return ks[0][1];
    for (let i = 0; i < ks.length - 1; i++) if (s < ks[i + 1][0]) return lerp(ks[i][1], ks[i + 1][1], smooth(ks[i][0], ks[i + 1][0], s));
    return ks[ks.length - 1][1];
  };
  let cardIdx = -2, hinted = false;
  function syncJourney(pd, onRoad) {
    const n = cards.length;
    const idx = onRoad ? Math.min(n - 1, Math.max(0, Math.floor(pd * n))) : -1;
    if (idx !== cardIdx) {
      cardIdx = idx;
      cards.forEach((c, i) => c.classList.toggle('active', i === idx));
      dots.forEach((d, i) => d.classList.toggle('active', i <= idx));
    }
    if (barFill) setStyle(barFill, 'transform', `scaleY(${Math.max(0.001, pd).toFixed(4)})`);
    el.journey.classList.toggle('jr-rolling', onRoad && pd > 0.03);
  }
  function overlays(s) {
    const V = A.V;
    // the cloud bank billows up over the end of the stack section, then dissolves into the veil
    const bankT = clamp(1 + sT / (V * 1.7), 0, 1);
    const k = smooth(0, 0.3 * V, s);
    const sc = (0.86 + 0.26 * bankT) * (1 + 0.7 * k);
    setStyle(bank, 'transform', `translate3d(0,${((1 - bankT) * 24).toFixed(2)}vh,0) scale(${sc.toFixed(4)})`);
    setStyle(bank, 'opacity', (1 - k).toFixed(3));
    setStyle(bank, 'visibility', k >= 0.999 ? 'hidden' : 'visible');
    setStyle(veil, 'opacity', (w3 ? 1 - smooth(0.02 * V, 0.42 * V, s) : 1 - smooth(0, 0.3 * V, s)).toFixed(3));
    const d = s - A.dream0;
    lines[0].classList.toggle('is-on', d > -0.12 * V && d < 0.66 * V);
    lines[1].classList.toggle('is-on', d > 0.9 * V && d < 1.34 * V);
    // a navy wash behind the copy, strongest where the text sits on the sky
    const wash = knots(s, [[-V, 0.3], [A.about - 0.6 * V, 0.35], [A.about, 0.62], [A.rev - 0.7 * V, 0.6], [A.rev, 0.55], [A.wrap0 - 0.3 * V, 0.55],
      [A.wrap0 + (DIVE_V + 0.1) * V, 0.45], [A.wrap0 + (DIVE_V + 0.5) * V, 0.2], [A.wrap1 - 0.2 * V, 0.2], [A.res, 0.6], [A.dream0 - 0.25 * V, 0.45],
      [A.dream0 + 0.1 * V, 0.16], [A.dream0 + 1.5 * V, 0.25], [A.contact - 0.2 * V, 0.85], [A.end, 0.85]]);
    setStyle(shade, 'opacity', wash.toFixed(3));
    if (capture) {
      const win = (a, b, f = 0.03 * V) => smooth(a - f, a + f, d) * (1 - smooth(b - f, b + f, d));
      setStyle(lines[0], 'opacity', win(-0.12 * V, 0.66 * V).toFixed(3));
      setStyle(lines[1], 'opacity', win(0.9 * V, 1.34 * V).toFixed(3));
      setStyle(det, 'opacity', win(0.88 * V, 1.36 * V, 0.01 * V).toFixed(3));
    }
    const ready = !!w3 && s > 0.2 * V && s < A.end + 0.6 * V;
    world.classList.toggle('w-sound-ready', ready);
    const clear = s < A.about - 0.6 * V;   // only sky behind the button: About's copy is still below
    if (ready && clear && !hinted) {        // the first time it shows up, the label slides out for a moment
      hinted = true;
      soundBtn.classList.add('is-hint');
      setTimeout(() => soundBtn.classList.remove('is-hint'), 3800);
    }
    if (hinted && !clear) soundBtn.classList.remove('is-hint');
  }

  function frame(now) {
    if (dead) { raf = 0; return; }
    raf = requestAnimationFrame(frame);
    const dt = capture ? capDt : Math.min(0.05, Math.max(0.001, last ? (now - last) / 1000 : 0.016));
    last = now;
    sT = window.scrollY - A.top;
    const vh = window.innerHeight;
    stageOn = sT > -vh && sT < A.end + A.V;
    if (!synced || snap || Math.abs(sT - sS) > A.V * 3) { sS = sT; synced = true; }
    sS += (sT - sS) * (1 - Math.exp(-dt * 6));
    if (Math.abs(sT - sS) < 0.05) sS = sT;
    const stageTop = sT < 0 ? -sT : (sT > A.end ? A.end - sT : 0);
    pointer.lx = pointer.cx < 0 ? -1 : pointer.cx;
    pointer.ly = pointer.cy < 0 ? -1 : pointer.cy - stageTop;
    overlays(sS);
    window.__world.s = sS;
    const d = sS - A.dream0;
    const on = !!w3 && stageOn && !lost && d > 0.88 * A.V && d < 1.36 * A.V;
    let eng = null;
    if (w3 && stageOn && !lost) {
      const info = w3.frame(sS, sT, dt, pointer);
      syncJourney(info.carP, sS > A.wrap0 + 0.6 * A.V);
      eng = info.engine;
      if (on) {
        const b = w3.boyRect();
        if (b) {
          setStyle(det, 'transform', `translate3d(${b.x.toFixed(1)}px,${b.y.toFixed(1)}px,0)`);
          setStyle(det, 'width', b.w.toFixed(1) + 'px');
          setStyle(det, 'height', b.h.toFixed(1) + 'px');
        }
        if (now - confAt > 420) { confAt = now; conf.textContent = (0.96 + Math.random() * 0.03).toFixed(2); }
      }
      if (!canvas.classList.contains('is-live')) { canvas.classList.add('is-live'); world.classList.add('w-live'); }
    } else if (!w3) {
      const pd = clamp((sT - A.wrap0 - DIVE_V * A.V) / Math.max(1, A.wrap1 - A.wrap0 - DIVE_V * A.V), 0, 1);
      syncJourney(pd, sT > A.wrap0 + 0.6 * A.V);
    }
    det.classList.toggle('is-on', on);
    sound.update(active && stageOn, w3 ? w3.windBoost() : 0, eng);
  }
  function start() { if (!raf && !dead && !capture) { last = 0; raf = requestAnimationFrame(frame); } }
  if (capture) {
    const st = document.createElement('style');
    st.textContent = '#world .x-md-line,#world .x-md-det,#world .x-md-shade,#world .x-md-gl,#journey .drift-event{transition:none!important}#world .x-md-line{transform:translate(-50%,0)!important}';
    document.head.appendChild(st);
    window.__worldStep = window.__meadowStep = (dt) => { capDt = dt || 1 / 30; last = 0; synced = false; frame(performance.now()); cancelAnimationFrame(raf); raf = 0; return w3 ? 1 : 0; };
  }
  function stop() { if (raf) { cancelAnimationFrame(raf); raf = 0; } sound.update(false, 0, null); world.classList.remove('w-sound-ready'); }

  new IntersectionObserver((es) => {
    active = es.some((e) => e.isIntersecting);
    if (active) start(); else stop();
  }, { rootMargin: '120% 0px 90% 0px' }).observe(world);

  const pre = new IntersectionObserver((es) => {
    if (!es.some((e) => e.isIntersecting)) return;
    pre.disconnect();
    import('three')
      .then((THREE) => createWorld(THREE, { canvas, stage, tier: TIERS[tierName], tierName, cloudTime: parseFloat(qs.get('md-ct')) || 0, milestones, snap }))
      .then((w) => { if (dead) return; w3 = w; w3.setAnchors(A); synced = false; window.__world.ready = true; window.__world.api = w; })
      .catch((err) => { console.warn('[world] static fallback:', err); toStatic(err && err.message ? err.message : err); });
  }, { rootMargin: '2200px 0px' });
  pre.observe(world);
}

function probeGL() {
  try {
    const c = document.createElement('canvas');
    let gl = c.getContext('webgl2', { failIfMajorPerformanceCaveat: true });
    let software = false;
    if (!gl) {
      gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return { ok: false };
      software = true;
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = String((ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || '');
    if (/swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer)) software = true;
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return { ok: true, renderer, software };
  } catch (e) { return { ok: false }; }
}

function pickTier(probe) {
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 8;
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const minSide = Math.min(screen.width || 1280, screen.height || 800);
  if (coarse || minSide < 600) return (cores >= 8 && mem >= 6) ? 'medium' : 'low';
  const r = probe.renderer || '';
  if (/intel/i.test(r) && !/iris xe|arc/i.test(r)) return 'medium';
  return cores >= 6 ? 'high' : 'medium';
}

/* ---------- sound: opt-in wind + birdsong loop, and the engine while the car rolls ---------- */
function makeSound(btn, label) {
  let ctx = null, master = null, on = false, audible = false, loading = null, lastSet = 0;
  const T = {
    air: { url: 'assets/meadow/meadow-air.mp3', gain: null, src: null, lvl: -1 },
    engine: { url: 'assets/meadow/drive-cruise.mp3', gain: null, src: null, lvl: -1, rate: 1 },
  };
  async function load(t) {
    const ab = await fetch(t.url).then((r) => r.arrayBuffer());
    const buf = await new Promise((res, rej) => ctx.decodeAudioData(ab, res, rej));
    // trim the decoder's leading/trailing digital silence so the loop stays seamless
    const d = buf.getChannelData(0), n = d.length;
    let a = 0, b = n - 1;
    while (a < n && Math.abs(d[a]) < 1e-4) a++;
    while (b > a && Math.abs(d[b]) < 1e-4) b--;
    t.gain = ctx.createGain();
    t.gain.gain.value = 0;
    t.gain.connect(master);
    t.src = ctx.createBufferSource();
    t.src.buffer = buf;
    t.src.loop = true;
    t.src.loopStart = a / buf.sampleRate;
    t.src.loopEnd = (b + 1) / buf.sampleRate;
    t.src.connect(t.gain);
    t.src.start(0, t.src.loopStart);
  }
  async function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) throw new Error('no audio');
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') await ctx.resume();
    loading = loading || Promise.all([load(T.air), load(T.engine).catch(() => {})]);
    await loading;
  }
  function render() {
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    label.textContent = on ? 'Breeze on' : 'Hear the breeze';
  }
  btn.addEventListener('click', async () => {
    on = !on;
    render();
    if (on) {
      try { await ensure(); audible = false; } catch (e) { on = false; render(); }
    }
  });
  render();
  const set = (p, v, tc) => { p.cancelScheduledValues(ctx.currentTime); p.setTargetAtTime(v, ctx.currentTime, tc); };
  return {
    update(visible, boost, eng) {
      if (!ctx || !master) return;
      const want = on && visible && document.visibilityState === 'visible';
      if (want !== audible) { audible = want; set(master.gain, want ? 1 : 0, want ? 0.8 : 0.35); }
      if (!want || ctx.currentTime - lastSet < 0.12) return;
      lastSet = ctx.currentTime;
      const e = eng ? eng.level : 0;
      const air = 0.75 * (0.9 + 0.35 * boost) * (1 - 0.35 * e);
      if (T.air.gain && Math.abs(air - T.air.lvl) > 0.02) { T.air.lvl = air; set(T.air.gain.gain, air, 0.5); }
      if (T.engine.gain) {
        const g = e * 0.6;
        if (Math.abs(g - T.engine.lvl) > 0.01) { T.engine.lvl = g; set(T.engine.gain.gain, g, 0.35); }
        const r = eng ? eng.rate : 1;
        if (Math.abs(r - T.engine.rate) > 0.01) { T.engine.rate = r; set(T.engine.src.playbackRate, r, 0.4); }
      }
    },
  };
}

/* ---------- monotone cubic (Fritsch–Carlson): scroll → shot time, without overshoot ---------- */
function monotone(xs, ys, endSlope) {
  const n = xs.length, d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++) d[i] = (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]);
  m[0] = d[0];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  m[n - 1] = endSlope;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

/* =====================================================================
   GLSL
   ===================================================================== */
const GLSL_COMMON = /* glsl */`
uniform float uTime;
uniform vec3 uSunDir;
uniform vec2 uWind;
uniform float uWindBoost;
uniform sampler2D uShadowMap;
uniform vec4 uShadowRect;
uniform vec3 uSkyZenith;
uniform vec3 uSkyMid;
uniform vec3 uSkyHorizon;
uniform vec3 uPush;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i), b = hash12(i + vec2(1.0, 0.0)), c = hash12(i + vec2(0.0, 1.0)), d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm3(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.1, 9.4); a *= 0.5; }
  return s / 0.875;
}
// gusts: bands rolling downwind, broken up by drifting noise. 0..1
float gustField(vec2 p, float t) {
  float n = fbm3(p * 0.011 - uWind * t * 0.085);
  float band = 0.5 + 0.5 * sin(dot(p, uWind) * 0.05 - t * 1.15 + n * 5.0);
  float g = smoothstep(0.3, 1.0, band * 0.55 + n * 0.75 - 0.05);
  return clamp(g * (0.8 + 0.4 * uWindBoost) + uWindBoost * 0.3, 0.0, 1.0);
}
float cloudShadow(vec2 xz) {
  vec2 uv = (xz - uShadowRect.xy) * uShadowRect.zw;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 1.0;
  return texture2D(uShadowMap, uv).r;
}
vec3 skyColor(vec3 d) {
  float h = max(d.y, 0.0);
  vec3 c = mix(uSkyHorizon, uSkyMid, smoothstep(0.0, 0.3, h));
  c = mix(c, uSkyZenith, smoothstep(0.25, 0.98, h));
  float sd = max(dot(d, uSunDir), 0.0);
  c += vec3(1.0, 0.95, 0.82) * (pow(sd, 5.0) * 0.12 + pow(sd, 48.0) * 0.28);
  return c;
}
vec3 aerial(vec3 c, float dist) {
  float f = 1.0 - exp(-dist * 0.00038);
  f = mix(f, 1.0, smoothstep(4300.0, 6000.0, dist));
  return mix(c, uSkyHorizon, f);
}
vec3 shadowTint(float lit) { return mix(vec3(0.57, 0.64, 0.77), vec3(1.0), lit); }
`;

const GLSL_BLADE = /* glsl */`
// point at fraction s along a blade or stem rooted at base, bent by its own lean, the wind and the pointer
vec3 bladePoint(vec3 base, float yaw, float H, float seed, float lean, float s, out vec3 tangent, out float gust) {
  vec2 fdir = vec2(cos(yaw), sin(yaw));
  float g = gustField(base.xz, uTime);
  gust = g;
  float fl = sin(uTime * (2.6 + seed * 2.2) + seed * 37.0 + dot(base.xz, uWind) * 0.35);
  vec2 bend = fdir * lean + uWind * ((0.16 + g * 0.9) * (0.8 + 0.4 * seed) + fl * (0.04 + 0.1 * g));
  vec2 dp = base.xz - uPush.xy;
  float pd = length(dp);
  bend += dp / max(pd, 1e-3) * (1.0 - smoothstep(0.0, max(uPush.z, 1e-3), pd)) * step(0.01, uPush.z) * 1.1;
  float bl = length(bend);
  float th = min(bl, 1.4);
  vec2 bd = bend / max(bl, 1e-4);
  float ph = th * s;
  float al, up;
  if (th < 0.01) { al = 0.5 * th * s * s * H; up = s * H; }
  else { al = (1.0 - cos(ph)) / th * H; up = sin(ph) / th * H; }
  tangent = normalize(vec3(bd.x * sin(ph), cos(ph), bd.y * sin(ph)));
  return vec3(base.x + bd.x * al, base.y + up, base.z + bd.y * al);
}
`;

/* =====================================================================
   the world
   ===================================================================== */
async function createWorld(THREE, { canvas, stage, tier, tierName, cloudTime: cloudTime0 = 0, milestones = [], snap = false }) {
  const v3 = (hex) => { const n = parseInt(hex.slice(1), 16); return new THREE.Vector3(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); };

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: tier.msaa, alpha: false, stencil: false, depth: true, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setClearColor(0xcfe5f5, 1);
  const dprCap = Math.min(window.devicePixelRatio || 1, tier.dpr);
  let dpr = dprCap;
  renderer.setPixelRatio(dpr);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 14000);
  let time = 0, frameNo = 0, boost = 0;
  const sunDir = new THREE.Vector3(SUN[0], SUN[1], SUN[2]).normalize();
  const windDir = new THREE.Vector2(WIND[0], WIND[1]).normalize();

  const U = {
    uTime: { value: 0 },
    uSunDir: { value: sunDir },
    uWind: { value: windDir },
    uWindBoost: { value: 0 },
    uShadowMap: { value: null },
    uShadowRect: { value: new THREE.Vector4(-4000, -4500, 1 / 8000, 1 / 8000) },
    uSkyZenith: { value: v3('#1f5ccc') },
    uSkyMid: { value: v3('#4a8fe6') },
    uSkyHorizon: { value: v3('#cfe5f5') },
    uPush: { value: new THREE.Vector3(0, 0, 0) },
  };
  const mat = (o) => new THREE.ShaderMaterial(Object.assign({}, o, { uniforms: Object.assign({}, U, o.uniforms || {}) }));
  const ctx = { scene, renderer, U, mat, v3, GLSL_COMMON, tier, tierName };

  /* ---- boy placement on the slope ---- */
  const B = new THREE.Vector3(0, height(0, 0), 0);
  const bn = normalAt(0, 0, 0.6);
  const boyGroup = new THREE.Group();
  boyGroup.position.copy(B);
  const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), BOY.yaw);
  const qSlope = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(bn[0], bn[1], bn[2]));
  boyGroup.quaternion.copy(qSlope).multiply(qYaw);
  boyGroup.updateMatrixWorld(true);
  const boyCos = Math.cos(BOY.yaw), boySin = Math.sin(BOY.yaw);
  const toBoyLocal = (x, z) => [x * boyCos - z * boySin, x * boySin + z * boyCos]; // inverse of the yaw (three's Y rotation)

  /* ---- trees + signposts are placed first: their shadows are painted into the ground ---- */
  const trees = placeTrees(tier.trees);
  const spots = signSpots(Math.max(1, milestones.length || 8));
  const ground = makeGroundShadows(THREE, trees, spots, sunDir);

  /* ---- the road, rasterised for the terrain shader: signed lateral distance, dash phase, distance ---- */
  const RF = { x0: -620, z0: -40, x1: 60, z1: 1240, step: 2 };
  const fw = Math.round((RF.x1 - RF.x0) / RF.step) + 1, fh = Math.round((RF.z1 - RF.z0) / RF.step) + 1;
  const fdata = new Uint16Array(fw * fh * 4);
  {
    const H = THREE.DataUtils.toHalfFloat;
    const far = H(60), zero = H(0), one = H(1);
    for (let j = 0; j < fh; j++) {
      for (let i = 0; i < fw; i++) {
        const k = (j * fw + i) * 4;
        const q = roadQuery(RF.x0 + i * RF.step, RF.z0 + j * RF.step, 16);
        if (q) {
          const ph = (q.u / 12) * TAU;
          fdata[k] = H(q.d); fdata[k + 1] = H(Math.sin(ph)); fdata[k + 2] = H(Math.cos(ph)); fdata[k + 3] = H(q.dist);
        } else { fdata[k] = far; fdata[k + 1] = zero; fdata[k + 2] = one; fdata[k + 3] = far; }
      }
      if (j % 80 === 79) await nextTask();
    }
  }
  const roadTex = new THREE.DataTexture(fdata, fw, fh, THREE.RGBAFormat, THREE.HalfFloatType);
  roadTex.minFilter = THREE.LinearFilter;
  roadTex.magFilter = THREE.LinearFilter;
  roadTex.generateMipmaps = false;
  roadTex.needsUpdate = true;
  const roadRect = new THREE.Vector4(RF.x0 - RF.step / 2, RF.z0 - RF.step / 2, 1 / (fw * RF.step), 1 / (fh * RF.step));

  /* ---- sky (fullscreen triangle, view ray from the inverse projection) ---- */
  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const skyMat = mat({
    uniforms: { uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() } },
    vertexShader: /* glsl */`
      uniform mat4 uInvProj; uniform mat4 uCamWorld;
      varying vec3 vDir;
      void main() {
        vec4 v = uInvProj * vec4(position.xy, 1.0, 1.0);
        vDir = mat3(uCamWorld) * (v.xyz / v.w);
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`,
    fragmentShader: GLSL_COMMON + /* glsl */`
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 c = skyColor(d);
        float hy = d.y + 0.08;
        if (hy > 0.1) {   // faint high cirrus, combed along the wind
          vec2 sp = d.xz / hy;
          sp = vec2(dot(sp, uWind), dot(sp, vec2(-uWind.y, uWind.x)));
          float w = fbm3(sp * vec2(0.5, 2.4) + vec2(uTime * 0.004, 3.0));
          c = mix(c, vec3(0.97, 0.985, 1.0), smoothstep(0.6, 0.93, w) * 0.22 * smoothstep(0.1, 0.45, hy));
        }
        c += (hash12(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) / 160.0;
        gl_FragColor = vec4(c, 1.0);
      }`,
    depthTest: false,
    depthWrite: false,
  });
  const sky = new THREE.Mesh(tri, skyMat);
  sky.frustumCulled = false;
  sky.renderOrder = -100;
  scene.add(sky);

  /* ---- cloud-shadow map: the clouds projected along the sun, rendered to a small target ---- */
  const MAXC = 48;
  const shadowRT = new THREE.WebGLRenderTarget(256, 256, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
  U.uShadowMap.value = shadowRT.texture;
  const shadowMat = mat({
    uniforms: { uClouds: { value: Array.from({ length: MAXC }, () => new THREE.Vector4()) }, uCloudCount: { value: 0 }, uShadowMap: { value: null } },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: GLSL_COMMON + /* glsl */`
      uniform vec4 uClouds[${MAXC}];
      uniform int uCloudCount;
      varying vec2 vUv;
      void main() {
        vec2 xz = uShadowRect.xy + vUv / uShadowRect.zw;
        float lit = 1.0;
        for (int i = 0; i < ${MAXC}; i++) {
          if (i >= uCloudCount) break;
          vec4 c = uClouds[i];
          float d = length(xz - c.xy) / c.z;
          if (d > 1.7) continue;
          float n = fbm3((xz - c.xy) * (2.2 / c.z) + float(i) * 13.7);
          float s = 1.0 - smoothstep(0.42, 1.08, d + (n - 0.5) * 0.75);
          lit *= 1.0 - s * c.w;
        }
        gl_FragColor = vec4(lit, lit, lit, 1.0);
      }`,
    depthTest: false,
    depthWrite: false,
  });
  const shadowScene = new THREE.Scene();
  const shadowQuad = new THREE.Mesh(tri, shadowMat);
  shadowQuad.frustumCulled = false;
  shadowScene.add(shadowQuad);
  const shadowCam = new THREE.Camera();

  /* ---- terrain: a radial grid (fine at the boy, 6 km out to the haze) + a fine graded patch along the road ---- */
  const terrainU = {
    uG1: { value: v3('#4f982b') }, uG2: { value: v3('#86bd36') }, uG3: { value: v3('#3c7a26') },
    uDry: { value: v3('#b9b45a') }, uSheen: { value: v3('#cfe08a') }, uBoy: { value: B },
    uRoadMap: { value: roadTex }, uRoadRect: { value: roadRect },
    uTreeSh: { value: ground.tex }, uTreeRect: { value: ground.rect },
  };
  const terrainVS = /* glsl */`
    varying vec3 vW; varying vec3 vN;
    void main() { vW = position; vN = normal; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`;
  const terrainFS = GLSL_COMMON + /* glsl */`
    uniform vec3 uG1, uG2, uG3, uDry, uSheen, uBoy;
    uniform sampler2D uRoadMap; uniform vec4 uRoadRect;
    uniform sampler2D uTreeSh; uniform vec4 uTreeRect;
    varying vec3 vW; varying vec3 vN;
    void main() {
      vec3 n = normalize(vN);
      vec2 xz = vW.xz;
      float dist = distance(cameraPosition, vW);
      float big = fbm3(xz * 0.0024 + 7.0);
      float mid = fbm3(xz * 0.017 - 3.0);
      vec3 c = mix(uG1, uG2, smoothstep(0.25, 0.82, big));
      c = mix(c, uG3, smoothstep(0.55, 0.9, mid) * 0.24);
      c = mix(c, uDry, smoothstep(0.7, 0.95, fbm3(xz * 0.008 + 21.0)) * 0.22);
      // detail at every distance: each octave fades out before it could alias (fwidth = metres per pixel)
      vec2 wa = vec2(dot(xz, uWind), dot(xz, vec2(-uWind.y, uWind.x)));
      float fw = length(fwidth(xz));
      float det = 0.0, amp = 0.5, fq = 0.35;
      for (int i = 0; i < 5; i++) {
        float vis = 1.0 - smoothstep(0.25, 0.65, fw * fq);
        vec2 st = wa * vec2(fq, fq * (1.0 + float(i) * 0.25));     // a little combed downwind
        det += (vnoise(st + float(i) * 13.1) - 0.5) * amp * vis;
        fq *= 2.3; amp *= 0.8;
      }
      c *= 1.0 + det * 0.3 * (1.0 - smoothstep(25.0, 90.0, dist));
      vec2 bd = xz - uBoy.xz;
      float br = length(bd);
      float near = 1.0 - smoothstep(4.0, 50.0, br);
      c *= 1.0 - near * 0.1;                // the ground under the near grass sits in the blades' shade
      float nest = 1.0 - smoothstep(0.9, 2.1, br);
      if (nest > 0.0) {                     // the grass he's lying on, pressed flat and outward
        float ang = atan(bd.y, bd.x);
        float st = vnoise(vec2(ang * 26.0, br * 2.2)) * 0.6 + vnoise(vec2(ang * 61.0, br * 4.0 + 7.0)) * 0.4;
        c *= 1.0 + (st - 0.5) * 0.5 * nest;
        c = mix(c, c * vec3(1.05, 1.04, 0.86), nest * 0.35);
      }
      // the country road: asphalt with sun-faded paint, a gravel shoulder, a trodden verge
      float paved = 0.0;
      vec2 ruv = (xz - uRoadRect.xy) * uRoadRect.zw;
      if (ruv.x > 0.0 && ruv.y > 0.0 && ruv.x < 1.0 && ruv.y < 1.0) {
        vec4 rf = texture2D(uRoadMap, ruv);
        float sd = rf.r, rd = rf.a;
        float aa = clamp(fw * 1.2, 0.03, 6.0);
        float verge = 1.0 - smoothstep(3.9, 8.0, rd);
        c *= 1.0 - verge * 0.06;
        c = mix(c, c * vec3(1.08, 1.03, 0.84), verge * 0.4);
        float sh = 1.0 - smoothstep(4.3 - aa, 4.3 + aa, rd);
        float gr = vnoise(xz * 2.7) * 0.6 + vnoise(xz * 7.9) * 0.4;
        vec3 gravel = vec3(0.74, 0.69, 0.58) * (0.86 + 0.28 * gr);
        c = mix(c, gravel, sh * 0.9);
        float asph = 1.0 - smoothstep(${ROAD_HW.toFixed(2)} - aa, ${ROAD_HW.toFixed(2)} + aa, rd);
        if (asph > 0.0) {
          float pn = fbm3(xz * 0.31);
          vec3 a = vec3(0.5, 0.494, 0.482) * (0.9 + 0.18 * pn) * (0.95 + 0.1 * vnoise(xz * 9.0) * (1.0 - smoothstep(0.04, 0.25, fw)));
          float lane = abs(abs(sd) - 1.75);
          a *= 1.0 - 0.07 * (1.0 - smoothstep(0.2, 0.6, abs(lane - 0.78)));     // worn tyre paths
          float cap = 1.0 - smoothstep(0.25, 0.5, rd - abs(sd));                  // paint stops at the round end
          float paint = 1.0 - smoothstep(0.35, 1.4, fw);
          float edgeL = (1.0 - smoothstep(0.1 - aa * 0.5, 0.1 + aa * 0.5, abs(abs(sd) - 3.12))) * cap;
          float ph = atan(rf.g, rf.b) / 6.2831853 + 0.5;
          float dash = step(ph, 0.36) * (1.0 - smoothstep(0.075 - aa * 0.5, 0.075 + aa * 0.5, abs(sd))) * cap;
          a = mix(a, vec3(0.9, 0.89, 0.86), edgeL * 0.85 * paint);
          a = mix(a, vec3(0.94, 0.87, 0.6), dash * 0.92 * paint);
          c = mix(c, a, asph);
        }
        paved = sh;
      }
      float ndl = dot(n, uSunDir);
      float lam = clamp((ndl - 0.42) * 2.0 + 0.5, 0.0, 1.0);        // model the hills: lit crests, cool hollows
      c *= mix(vec3(0.6, 0.68, 0.78), vec3(1.08, 1.06, 0.97), lam);
      float g = gustField(xz, uTime);
      c = mix(c, uSheen, g * 0.3 * smoothstep(-0.2, 0.6, ndl) * (1.0 - paved));
      vec2 tuv = (xz - uTreeRect.xy) * uTreeRect.zw;
      if (tuv.x > 0.0 && tuv.y > 0.0 && tuv.x < 1.0 && tuv.y < 1.0) c *= mix(vec3(1.0), vec3(0.5, 0.58, 0.72), texture2D(uTreeSh, tuv).r * 0.9);
      c *= shadowTint(cloudShadow(xz));
      c = aerial(c, dist);
      gl_FragColor = vec4(c, 1.0);
    }`;
  const terrainMat = mat({ uniforms: terrainU, vertexShader: terrainVS, fragmentShader: terrainFS });
  const patchMat = mat({ uniforms: terrainU, vertexShader: terrainVS, fragmentShader: terrainFS, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });

  const RINGS = 168, SEG = 256, R0 = 0.35, R1 = 6200;
  const growth = Math.pow(R1 / R0, 1 / (RINGS - 1));
  const nV = RINGS * SEG + 1;
  const tPos = new Float32Array(nV * 3), tNor = new Float32Array(nV * 3);
  {
    const put = (k, x, z, e) => {
      const y = height(x, z), n = normalAt(x, z, e);
      tPos[k * 3] = x; tPos[k * 3 + 1] = y; tPos[k * 3 + 2] = z;
      tNor[k * 3] = n[0]; tNor[k * 3 + 1] = n[1]; tNor[k * 3 + 2] = n[2];
    };
    put(0, 0, 0, 0.3);
    let k = 1;
    for (let r = 0; r < RINGS; r++) {
      const rad = R0 * Math.pow(growth, r), e = Math.max(0.3, rad * 0.03);
      for (let s = 0; s < SEG; s++) { const a = (s / SEG) * TAU; put(k++, Math.cos(a) * rad, Math.sin(a) * rad, e); }
      if (r % 24 === 23) await nextTask();
    }
  }
  const inPatch = (k) => {
    const x = tPos[k * 3], z = tPos[k * 3 + 2];
    return x > PATCH.x0 + 0.5 && x < PATCH.x1 - 0.5 && z > PATCH.z0 + 0.5 && z < PATCH.z1 - 0.5;
  };
  const tIdxA = [];
  {
    const tri3 = (a, b, c) => { if (!(inPatch(a) && inPatch(b) && inPatch(c))) tIdxA.push(a, b, c); };
    for (let s = 0; s < SEG; s++) tri3(0, 1 + ((s + 1) % SEG), 1 + s);
    for (let r = 0; r < RINGS - 1; r++) {
      for (let s = 0; s < SEG; s++) {
        const a = 1 + r * SEG + s, b = 1 + r * SEG + ((s + 1) % SEG), c = 1 + (r + 1) * SEG + s, d = 1 + (r + 1) * SEG + ((s + 1) % SEG);
        tri3(a, b, c);
        tri3(b, d, c);
      }
    }
  }
  const terrainGeo = new THREE.BufferGeometry();
  terrainGeo.setAttribute('position', new THREE.BufferAttribute(tPos, 3));
  terrainGeo.setAttribute('normal', new THREE.BufferAttribute(tNor, 3));
  terrainGeo.setIndex(new THREE.BufferAttribute(new Uint32Array(tIdxA), 1));
  const terrain = new THREE.Mesh(terrainGeo, terrainMat);
  terrain.frustumCulled = false;
  scene.add(terrain);
  await nextTask();
  {
    const st = PATCH.step;
    const nx = Math.round((PATCH.x1 - PATCH.x0) / st) + 1, nz = Math.round((PATCH.z1 - PATCH.z0) / st) + 1;
    const hgt = new Float32Array(nx * nz);
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) hgt[j * nx + i] = heightR(PATCH.x0 + i * st, PATCH.z0 + j * st);
      if (j % 60 === 59) await nextTask();
    }
    const H = (i, j) => hgt[clamp(j, 0, nz - 1) * nx + clamp(i, 0, nx - 1)];
    const ring = 2 * (nx + nz) - 4;
    const pos = new Float32Array((nx * nz + ring) * 3), nor = new Float32Array((nx * nz + ring) * 3);
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        const gx = (H(i + 1, j) - H(i - 1, j)) / (2 * st), gz = (H(i, j + 1) - H(i, j - 1)) / (2 * st), l = Math.hypot(gx, 1, gz);
        pos[k * 3] = PATCH.x0 + i * st; pos[k * 3 + 1] = hgt[k]; pos[k * 3 + 2] = PATCH.z0 + j * st;
        nor[k * 3] = -gx / l; nor[k * 3 + 1] = 1 / l; nor[k * 3 + 2] = -gz / l;
      }
    }
    const idx = [];
    for (let j = 0; j < nz - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    // a skirt hangs from the border so no crack ever shows against the radial grid
    const border = [];
    for (let i = 0; i < nx; i++) border.push(i);
    for (let j = 1; j < nz; j++) border.push(j * nx + nx - 1);
    for (let i = nx - 2; i >= 0; i--) border.push((nz - 1) * nx + i);
    for (let j = nz - 2; j > 0; j--) border.push(j * nx);
    border.forEach((k, q) => {
      const s = nx * nz + q;
      pos[s * 3] = pos[k * 3]; pos[s * 3 + 1] = pos[k * 3 + 1] - 4; pos[s * 3 + 2] = pos[k * 3 + 2];
      nor[s * 3] = nor[k * 3]; nor[s * 3 + 1] = nor[k * 3 + 1]; nor[s * 3 + 2] = nor[k * 3 + 2];
    });
    for (let q = 0; q < border.length; q++) {
      const a = border[q], b = border[(q + 1) % border.length], a2 = nx * nz + q, b2 = nx * nz + ((q + 1) % border.length);
      idx.push(a, b, a2, b, b2, a2);
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    pg.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    pg.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
    const patch = new THREE.Mesh(pg, patchMat);
    patch.frustumCulled = false;
    scene.add(patch);
  }
  await nextTask();

  /* ---- grass blades (instanced ribbons, bent along an arc by wind + pointer) ---- */
  const bladeGeo = new THREE.InstancedBufferGeometry();
  {
    const rows = [0, 0.3, 0.55, 0.75, 0.9];
    const p = [];
    rows.forEach((s) => { p.push(-1, s, 0, 1, s, 0); });
    p.push(0, 1, 0);
    const idx = [];
    for (let i = 0; i < rows.length - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 3, a, a + 3, a + 2); }
    idx.push(8, 9, 10);
    bladeGeo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    bladeGeo.setIndex(idx);
  }
  const GN = tier.grass;
  const gBase = new Float32Array(GN * 3), gPrm = new Float32Array(GN * 4), gLean = new Float32Array(GN);
  let gCount = 0;
  {
    const rnd = mulberry(7);
    const innerN = Math.round(GN * 0.34), midN = innerN + Math.round(GN * 0.26), lnMid = Math.log(44 / 3.5);
    let guard = 0;
    while (gCount < GN && guard++ < GN * 3) {
      let x, z, rr;
      if (gCount < innerN) {            // a dense lawn around him (the top-down shot), soft-edged
        rr = 6.5 * Math.sqrt(rnd()) * (1 + 0.45 * rnd() * rnd());
        const a = rnd() * TAU; x = Math.cos(a) * rr; z = Math.sin(a) * rr;
      } else if (gCount < midN) {       // thinning out
        rr = 3.5 * Math.exp(rnd() * lnMid);
        const a = rnd() * TAU; x = Math.cos(a) * rr; z = Math.sin(a) * rr;
      } else {                          // the sector in front of his eyes (the point-of-view shot)
        rr = 5 + rnd() * 82;
        const a = -Math.PI / 2 + (rnd() - 0.5) * 2.25; x = Math.cos(a) * rr; z = Math.sin(a) * rr;
      }
      const [lx, lz] = toBoyLocal(x, z);
      const ex = lx / 0.37, ez = lz / 0.8, e2 = ex * ex + ez * ez;
      if (e2 < 1) continue;                  // he's lying here
      const rq = rr > 15 ? roadQuery(x, z, 8) : null;
      if (rq && rq.dist < ROAD_HW + 0.9) continue;       // nothing grows on the road
      let H = (0.26 + rnd() * 0.36) * (1 + rr / 70);
      if (rq && rq.dist < 7.5) H *= 0.55 + 0.45 * smooth(ROAD_HW + 0.8, 7.5, rq.dist);   // a mown verge
      const W = (0.014 + rnd() * 0.014) * (1 + rr / 14);
      let yaw = rnd() * TAU, lean = 0.1 + rnd() * 0.32;
      if (e2 < 2.6) {                        // pressed down and outward around his body
        const k = smooth(1, 2.6, e2);
        H *= 0.55 + 0.45 * k;
        yaw = Math.atan2(z, x) + (rnd() - 0.5) * 0.5;
        lean = 0.45 + 0.95 * (1 - k);
      }
      const k = gCount++;
      gBase[k * 3] = x; gBase[k * 3 + 1] = (rr > 15 ? heightR(x, z) : height(x, z)) - 0.03; gBase[k * 3 + 2] = z;
      gPrm[k * 4] = yaw; gPrm[k * 4 + 1] = H; gPrm[k * 4 + 2] = W; gPrm[k * 4 + 3] = rnd();
      gLean[k] = lean;
      if ((gCount & 16383) === 0) await nextTask();
    }
  }
  bladeGeo.setAttribute('aBase', new THREE.InstancedBufferAttribute(gBase, 3));
  bladeGeo.setAttribute('aParams', new THREE.InstancedBufferAttribute(gPrm, 4));
  bladeGeo.setAttribute('aLean', new THREE.InstancedBufferAttribute(gLean, 1));
  bladeGeo.instanceCount = gCount;
  const grassMat = mat({
    uniforms: {
      uBladeBase: { value: v3('#4a8028') }, uTipA: { value: v3('#86c240') }, uTipB: { value: v3('#b6cf5c') },
      uDry: { value: v3('#cfc372') }, uSheen: { value: v3('#d8e89a') },
      uG1: terrainU.uG1, uG2: terrainU.uG2,
    },
    vertexShader: GLSL_COMMON + GLSL_BLADE + /* glsl */`
      attribute vec3 aBase; attribute vec4 aParams; attribute float aLean;
      uniform vec3 uBladeBase, uTipA, uTipB, uDry;
      varying vec3 vCol; varying vec3 vN; varying vec3 vW; varying float vS; varying float vG; varying float vSh;
      void main() {
        float s = position.y, side = position.x;
        float fade = 1.0 - smoothstep(38.0, 80.0, distance(cameraPosition, aBase));
        float yaw = aParams.x, H = aParams.y * fade, W = aParams.z * fade, seed = aParams.w;
        vec3 t; float g;
        vec3 p = bladePoint(aBase, yaw, H, seed, aLean, s, t, g);
        vec3 wax = vec3(-sin(yaw), 0.0, cos(yaw));
        p += wax * side * W * 0.5 * (1.0 - s * s * 0.85);
        vec3 n = normalize(cross(wax, t));
        vN = normalize(n + wax * side * 0.35);
        vec3 tip = mix(uTipA, uTipB, fract(seed * 13.7));
        tip = mix(tip, uDry, step(0.95, fract(seed * 91.3)));
        vCol = mix(uBladeBase, tip, pow(s, 0.85));
        vS = s; vG = g; vSh = cloudShadow(aBase.xz); vW = p;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: GLSL_COMMON + /* glsl */`
      uniform vec3 uSheen, uG1, uG2;
      varying vec3 vCol; varying vec3 vN; varying vec3 vW; varying float vS; varying float vG; varying float vSh;
      void main() {
        vec3 n = normalize(vN);
        if (!gl_FrontFacing) n = -n;
        float dist = distance(cameraPosition, vW);
        vec3 V = normalize(cameraPosition - vW);
        float ndl = dot(n, uSunDir);
        float ao = mix(0.6, 1.0, smoothstep(0.0, 0.6, vS));
        vec3 c = vCol * (0.62 + 0.55 * max(ndl, 0.0) + 0.2 * max(-ndl, 0.0) + 0.14 * max(n.y, 0.0)) * ao;
        float tr = pow(max(dot(-V, uSunDir), 0.0), 4.0) * 0.55 * vS;   // sun through the blade
        c += vCol * tr * vec3(0.9, 1.0, 0.45);
        c = mix(c, uSheen, vG * 0.24 * vS);
        // further out the blades melt into the hill's own colour, so the lawn never reads as a patch
        vec3 ground = mix(uG1, uG2, 0.55) * vec3(1.06, 1.05, 0.97) * (0.9 + 0.18 * vS);
        c = mix(c, mix(ground, uSheen, vG * 0.2), smoothstep(8.0, 34.0, dist) * 0.8);
        c *= shadowTint(vSh);
        c = aerial(c, dist);
        gl_FragColor = vec4(c, 1.0);
      }`,
    side: THREE.DoubleSide,
  });
  const grass = new THREE.Mesh(bladeGeo, grassMat);
  grass.frustumCulled = false;
  scene.add(grass);
  await nextTask();

  /* ---- wildflowers: heads on invisible stems that sway with the grass ---- */
  const flowerQuad = new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3);
  const flowerIdx = new THREE.Uint16BufferAttribute([0, 1, 2, 0, 2, 3], 1);
  const flowerGeo = new THREE.InstancedBufferGeometry();
  flowerGeo.setAttribute('position', flowerQuad);
  flowerGeo.setIndex(flowerIdx);
  const FN = tier.flowers;
  const fBase = new Float32Array(FN * 3), fPrm = new Float32Array(FN * 4);
  let fCount = 0;
  {
    const rnd = mulberry(23);
    let guard = 0;
    while (fCount < FN && guard++ < FN * 4) {
      const front = rnd() < 0.45;
      const rr = front ? 6 + rnd() * 34 : 0.6 + Math.pow(rnd(), 1.6) * 22;
      const a = front ? -Math.PI / 2 + (rnd() - 0.5) * 2.0 : rnd() * TAU;
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      const [lx, lz] = toBoyLocal(x, z);
      if ((lx / 0.46) ** 2 + (lz / 0.9) ** 2 < 1.15) continue;
      // flowers grow in loose drifts
      if (vnoise2(x * 0.18 + 40, z * 0.18 - 12) < 0.42) continue;
      const k = fCount++;
      fBase[k * 3] = x; fBase[k * 3 + 1] = height(x, z) - 0.02; fBase[k * 3 + 2] = z;
      fPrm[k * 4] = rnd() * TAU;
      fPrm[k * 4 + 1] = (0.17 + rnd() * 0.24) * (1 + rr / 60);
      fPrm[k * 4 + 2] = (0.014 + rnd() * 0.012) * (1 + rr / 25);
      fPrm[k * 4 + 3] = rnd();
    }
  }
  flowerGeo.setAttribute('aBase', new THREE.InstancedBufferAttribute(fBase, 3));
  flowerGeo.setAttribute('aParams', new THREE.InstancedBufferAttribute(fPrm, 4));
  flowerGeo.instanceCount = fCount;
  const flowerMat = mat({
    vertexShader: GLSL_COMMON + GLSL_BLADE + /* glsl */`
      attribute vec3 aBase; attribute vec4 aParams;
      varying vec2 vUv; varying float vSeed; varying vec3 vW; varying vec3 vN; varying float vSh;
      void main() {
        vec3 t; float g;
        float cd = distance(cameraPosition, aBase);
        float fade = (1.0 - smoothstep(30.0, 60.0, cd)) * smoothstep(0.9, 2.0, cd);
        vec3 tip = bladePoint(aBase, aParams.x, aParams.y * fade, aParams.w, 0.12, 1.0, t, g);
        vec3 n = normalize(mix(t, vec3(0.0, 1.0, 0.0), 0.4));
        vec3 ax = normalize(cross(n, abs(n.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)));
        vec3 ay = cross(n, ax);
        vec3 p = tip + (ax * position.x + ay * position.y) * aParams.z * fade;
        vUv = position.xy; vSeed = aParams.w; vW = p; vN = n; vSh = cloudShadow(aBase.xz);
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: GLSL_COMMON + /* glsl */`
      varying vec2 vUv; varying float vSeed; varying vec3 vW; varying vec3 vN; varying float vSh;
      void main() {
        float r = length(vUv);
        float a = atan(vUv.y, vUv.x);
        bool daisy = fract(vSeed * 7.13) < 0.62;
        float edge = daisy ? 0.42 + 0.58 * pow(abs(cos(a * 4.5 + vSeed * 6.0)), 0.45)
                           : 0.6 + 0.4 * pow(abs(cos(a * 2.5 + vSeed * 3.0)), 0.7);
        if (r > edge) discard;
        float core = daisy ? 0.27 : 0.3;
        vec3 c = daisy ? (r < core ? vec3(1.0, 0.8, 0.16) : vec3(1.0, 0.99, 0.95))
                       : (r < core ? vec3(0.93, 0.7, 0.08) : vec3(1.0, 0.86, 0.14));
        c *= 0.72 + 0.38 * max(dot(normalize(vN), uSunDir), 0.0);
        c *= shadowTint(vSh);
        c = aerial(c, distance(cameraPosition, vW));
        gl_FragColor = vec4(c, 1.0);
      }`,
    side: THREE.DoubleSide,
  });
  const flowers = new THREE.Mesh(flowerGeo, flowerMat);
  flowers.frustumCulled = false;
  scene.add(flowers);

  /* ---- the roadside: grass and flowers along the driven stretch, in chunks culled by distance ---- */
  const roadside = [];
  {
    const [dNear, dFar] = tier.road;
    const rnd = mulberry(91);
    const U0 = DRIVE.uStart - 80, U1 = ROAD.L + 8, CH = 24;
    const fr = {};
    for (let u0 = U0; u0 < U1; u0 += CH) {
      const base = [], prm = [], ln = [], fb = [], fp = [];
      const nNear = Math.round(2 * 8.7 * CH * dNear), nFar = Math.round(2 * 12 * CH * dFar);
      for (let k = 0; k < nNear + nFar; k++) {
        const isFar = k >= nNear;
        const u = u0 + rnd() * CH;
        const v = (rnd() < 0.5 ? -1 : 1) * (isFar ? 13 + rnd() * 12 : 4.35 + rnd() * 8.65);
        roadAt(u, fr);
        const x = fr.x - fr.tz * v, z = fr.z + fr.tx * v;
        if (Math.hypot(x, z) < 9) continue;                      // his own lawn takes over near the boy
        const q = roadQuery(x, z, 8);
        if (q && q.dist < ROAD_HW + 0.85) continue;
        const dv = Math.abs(v), qd = q ? q.dist : 99;
        const H = (0.22 + rnd() * 0.32) * (1 + dv / 40) * (0.55 + 0.45 * smooth(ROAD_HW + 0.8, 7.5, qd));
        const W = (0.024 + rnd() * 0.018) * (1 + dv / 9);
        const y = heightR(x, z);
        base.push(x, y - 0.03, z);
        prm.push(rnd() * TAU, H, W, rnd());
        ln.push(0.12 + rnd() * 0.34);
        if (!isFar && qd > 5.2 && rnd() < 0.05 && vnoise2(x * 0.16 + 40, z * 0.16 - 12) > 0.45) {
          fb.push(x, y - 0.02, z);
          fp.push(rnd() * TAU, (0.2 + rnd() * 0.26) * (1 + dv / 50), (0.016 + rnd() * 0.012) * (1 + dv / 22), rnd());
        }
      }
      const mid = roadAt(u0 + CH / 2, {});
      const c = new THREE.Vector3(mid.x, roadH(u0 + CH / 2), mid.z);
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', bladeGeo.attributes.position);
      g.setIndex(bladeGeo.index);
      g.setAttribute('aBase', new THREE.InstancedBufferAttribute(new Float32Array(base), 3));
      g.setAttribute('aParams', new THREE.InstancedBufferAttribute(new Float32Array(prm), 4));
      g.setAttribute('aLean', new THREE.InstancedBufferAttribute(new Float32Array(ln), 1));
      g.instanceCount = base.length / 3;
      const m = new THREE.Mesh(g, grassMat);
      m.frustumCulled = false;
      m.userData.c = c;
      scene.add(m);
      roadside.push(m);
      if (fb.length) {
        const f = new THREE.InstancedBufferGeometry();
        f.setAttribute('position', flowerQuad);
        f.setIndex(flowerIdx);
        f.setAttribute('aBase', new THREE.InstancedBufferAttribute(new Float32Array(fb), 3));
        f.setAttribute('aParams', new THREE.InstancedBufferAttribute(new Float32Array(fp), 4));
        f.instanceCount = fb.length / 3;
        const fm = new THREE.Mesh(f, flowerMat);
        fm.frustumCulled = false;
        fm.userData.c = c;
        scene.add(fm);
        roadside.push(fm);
      }
      if (roadside.length % 4 === 0) await nextTask();
    }
  }

  /* ---- the boy: ElevenLabs cut-out lifted into a soft relief, lying on the slope ---- */
  const boyTex = await new Promise((res, rej) => new THREE.TextureLoader().load('assets/meadow/boy.webp', res, undefined, () => rej(new Error('boy texture'))));
  boyTex.colorSpace = THREE.NoColorSpace;
  boyTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const img = boyTex.image;
  const L = BOY.len, Wd = L * img.width / img.height;
  const boyU = { uMap: { value: boyTex }, uBreath: { value: 0 } };
  {
    const GX = 64, GY = Math.round(64 * img.height / img.width), cw = GX + 1, ch = GY + 1;
    const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(img, 0, 0, cw, ch);
    const px = cx.getImageData(0, 0, cw, ch).data;
    const D = new Float32Array(cw * ch);
    for (let i = 0; i < D.length; i++) D[i] = px[i * 4 + 3] > 127 ? 1e6 : 0;
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {          // chamfer distance, forward
      const i = y * cw + x; if (!D[i]) continue;
      let d = D[i];
      if (x === 0 || y === 0) d = Math.min(d, 1);
      if (x > 0) d = Math.min(d, D[i - 1] + 1);
      if (y > 0) d = Math.min(d, D[i - cw] + 1);
      if (x > 0 && y > 0) d = Math.min(d, D[i - cw - 1] + 1.414);
      if (x < cw - 1 && y > 0) d = Math.min(d, D[i - cw + 1] + 1.414);
      D[i] = d;
    }
    for (let y = ch - 1; y >= 0; y--) for (let x = cw - 1; x >= 0; x--) { // and backward
      const i = y * cw + x; if (!D[i]) continue;
      let d = D[i];
      if (x === cw - 1 || y === ch - 1) d = Math.min(d, 1);
      if (x < cw - 1) d = Math.min(d, D[i + 1] + 1);
      if (y < ch - 1) d = Math.min(d, D[i + cw] + 1);
      if (x < cw - 1 && y < ch - 1) d = Math.min(d, D[i + cw + 1] + 1.414);
      if (x > 0 && y < ch - 1) d = Math.min(d, D[i + cw - 1] + 1.414);
      D[i] = d;
    }
    const cell = Wd / GX;
    let Hs = new Float32Array(cw * ch);
    for (let i = 0; i < Hs.length; i++) Hs[i] = D[i] ? Math.min(0.15, 0.62 * Math.sqrt(2 * 0.11 * D[i] * cell)) : 0;
    for (let pass = 0; pass < 2; pass++) {                              // soften the chamfer facets
      const o = new Float32Array(Hs.length);
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const i = y * cw + x;
        if (!D[i]) continue;
        let s = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= cw || yy >= ch) continue;
          s += Hs[yy * cw + xx]; n++;
        }
        o[i] = s / n;
      }
      Hs = o;
    }
    const geo = new THREE.PlaneGeometry(Wd, L, GX, GY);
    const pa = geo.attributes.position;
    for (let i = 0; i < pa.count; i++) pa.setZ(i, Hs[i]);
    geo.rotateX(-Math.PI / 2);   // relief → up, head → -z
    geo.rotateY(Math.PI);        // head → +z (uphill)
    geo.computeVertexNormals();
    const boyMat = mat({
      uniforms: boyU,
      vertexShader: GLSL_COMMON + /* glsl */`
        uniform float uBreath;
        varying vec2 vUv; varying vec3 vN; varying vec3 vW;
        void main() {
          vec3 p = position;
          vec2 cd = (uv - vec2(0.5, 0.7)) / vec2(0.2, 0.09);
          p.y += exp(-dot(cd, cd)) * uBreath * 0.01;
          vec4 w = modelMatrix * vec4(p, 1.0);
          vW = w.xyz; vUv = uv; vN = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: GLSL_COMMON + /* glsl */`
        uniform sampler2D uMap;
        varying vec2 vUv; varying vec3 vN; varying vec3 vW;
        void main() {
          vec4 t = texture2D(uMap, vUv);
          if (t.a < 0.4) discard;
          float ndl = dot(normalize(vN), uSunDir);
          vec3 c = t.rgb * (0.84 + 0.26 * max(ndl, 0.0));
          c *= shadowTint(cloudShadow(vW.xz));
          c = aerial(c, distance(cameraPosition, vW));
          gl_FragColor = vec4(c, t.a);
        }`,
      alphaToCoverage: tier.msaa,
    });
    const boyMesh = new THREE.Mesh(geo, boyMat);
    boyMesh.position.y = 0.02;
    boyGroup.add(boyMesh);

    // soft contact shadow from a blurred copy of the silhouette
    const sw = 56, sh = 112, pad = 10;
    const sc = document.createElement('canvas'); sc.width = sw; sc.height = sh;
    const sx = sc.getContext('2d', { willReadFrequently: true });
    sx.drawImage(img, pad, pad, sw - pad * 2, sh - pad * 2);
    const sd = sx.getImageData(0, 0, sw, sh);
    let a = new Float32Array(sw * sh);
    for (let i = 0; i < a.length; i++) a[i] = sd.data[i * 4 + 3] / 255;
    for (let pass = 0; pass < 3; pass++) {
      const o = new Float32Array(a.length), R = 3;
      for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
        let s = 0, n = 0;
        for (let k = -R; k <= R; k++) { const xx = x + k; if (xx >= 0 && xx < sw) { s += a[y * sw + xx]; n++; } }
        o[y * sw + x] = s / n;
      }
      const o2 = new Float32Array(a.length);
      for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
        let s = 0, n = 0;
        for (let k = -R; k <= R; k++) { const yy = y + k; if (yy >= 0 && yy < sh) { s += o[yy * sw + x]; n++; } }
        o2[y * sw + x] = s / n;
      }
      a = o2;
    }
    for (let i = 0; i < a.length; i++) { sd.data[i * 4] = sd.data[i * 4 + 1] = sd.data[i * 4 + 2] = 0; sd.data[i * 4 + 3] = Math.round(Math.min(1, a[i] * 1.25) * 255); }
    sx.putImageData(sd, 0, 0);
    const shTex = new THREE.CanvasTexture(sc);
    shTex.colorSpace = THREE.NoColorSpace;
    const shGeo = new THREE.PlaneGeometry(Wd * sw / (sw - pad * 2), L * sh / (sh - pad * 2));
    shGeo.rotateX(-Math.PI / 2);
    shGeo.rotateY(Math.PI);
    const shMesh = new THREE.Mesh(shGeo, new THREE.MeshBasicMaterial({ map: shTex, color: 0x000000, transparent: true, opacity: 0.42, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    shMesh.position.set(-0.05, 0.012, -0.04);
    shMesh.renderOrder = 1;
    boyGroup.add(shMesh);
  }
  scene.add(boyGroup);
  const boyBox = [];
  for (const x of [-Wd / 2, Wd / 2]) for (const y of [0, 0.16]) for (const z of [-L / 2, L / 2]) boyBox.push(new THREE.Vector3(x, y, z));
  const eye = boyGroup.localToWorld(new THREE.Vector3(0, 0.3, L * 0.44));

  /* ---- clouds: cumulus built from lit, noise-eroded billboard puffs ---- */
  const clouds = [];
  {
    const add = (x, y, z, size, speed = 5.5, puffScale = 1, hide = 0) => clouds.push({ x, y, z, size, speed, puffScale, hide });
    // composed for the boy's point of view (eye ≈ origin, looking toward -z, +x right; the title sits
    // top-left). They drift +x, and reach their spots as the camera drops into his view.
    add(245, 300, -760, 250);
    add(900, 300, -1390, 230);
    add(240, 300, -418, 160, 5.5, 0.92);
    add(700, 300, -3250, 300);
    add(-1400, 290, -3570, 280);
    add(1900, 290, -2900, 300);
    // the cloud the camera flies out of over the far hills, and company in the high valley air
    add(-372, 214, 905, 128, 0.35);
    add(-640, 312, 240, 210, 2.5);
    add(330, 330, 330, 190, 2.5);
    add(-520, 330, 120, 220, 3.5);
    add(520, 305, -180, 170, 3.5);
    const rnd = mulberry(11);
    let guard = 0;
    while (clouds.length < 46 && guard++ < 900) {
      const x = (rnd() * 2 - 1) * 3800, z = 1200 - rnd() * 5200, y = 280 + rnd() * 120, size = 140 + rnd() * 190;
      const dx = x - 0, dz = z - 0, hd = Math.hypot(dx, dz);
      if (hd < 380) continue;
      if (clouds.some((c) => Math.hypot(c.x - x, c.z - z) < (c.size + size) * 0.9)) continue;
      const az = Math.atan2(dx, -dz) * 180 / Math.PI, el = Math.atan2(y + size * 0.4 - B.y, hd) * 180 / Math.PI;
      // behind the title in the boy's view (or upwind of it) → melts away before the camera looks up
      const hide = dz < 0 && az > -95 && az < 12 && el > 6 ? 1 : 0;
      add(x, y, z, size, 4 + rnd() * 3, 1, hide);
    }
  }
  const puffs = [];
  clouds.forEach((c, ci) => {
    const rnd = mulberry(101 + ci * 7);
    const S = c.size, Hc = S * (0.62 + rnd() * 0.3), ez = 0.6 + rnd() * 0.28;
    const rot = rnd() * TAU, cr = Math.cos(rot), sr = Math.sin(rot);
    c.top = c.y + Hc;
    const push = (lx, ly, lz, rad) => {
      puffs.push({ c: ci, x: c.x + lx * cr - lz * sr, y: c.y + ly, z: c.z + lx * sr + lz * cr, r: rad * c.puffScale, seed: rnd() });
    };
    const nBase = Math.round(6 + S / 60);
    for (let i = 0; i < nBase; i++) {
      const a = (i / nBase) * TAU + rnd() * 0.5, rr = 0.45 + rnd() * 0.38;
      push(Math.cos(a) * S * rr, S * 0.12 + rnd() * S * 0.08, Math.sin(a) * S * rr * ez, S * (0.3 + rnd() * 0.14));
    }
    push(0, S * 0.2, 0, S * 0.46);
    const nMid = Math.round(4 + S / 80);
    for (let i = 0; i < nMid; i++) {
      const a = rnd() * TAU, rr = rnd() * 0.45;
      push(Math.cos(a) * S * rr, Hc * (0.38 + rnd() * 0.18), Math.sin(a) * S * rr * ez, S * (0.27 + rnd() * 0.1));
    }
    const nTop = Math.round(2 + S / 110);
    for (let i = 0; i < nTop; i++) {
      const a = rnd() * TAU, rr = rnd() * 0.3;
      push(Math.cos(a) * S * rr, Hc * (0.62 + rnd() * 0.16), Math.sin(a) * S * rr * ez, S * (0.2 + rnd() * 0.08));
    }
    const nCrown = 1 + Math.round(rnd() * 2);
    for (let i = 0; i < nCrown; i++) {
      const a = rnd() * TAU, rr = rnd() * 0.22;
      push(Math.cos(a) * S * rr, Hc * (0.82 + rnd() * 0.12), Math.sin(a) * S * rr * ez, S * (0.13 + rnd() * 0.06));
    }
  });
  const PN = puffs.length;
  const puffGeo = new THREE.InstancedBufferGeometry();
  puffGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  puffGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const pCenter = new THREE.InstancedBufferAttribute(new Float32Array(PN * 4), 4);
  const pData = new THREE.InstancedBufferAttribute(new Float32Array(PN * 4), 4);
  pCenter.setUsage(THREE.DynamicDrawUsage);
  pData.setUsage(THREE.DynamicDrawUsage);
  puffGeo.setAttribute('aCenter', pCenter);
  puffGeo.setAttribute('aData', pData);
  puffGeo.instanceCount = PN;
  const camRight = new THREE.Vector3(), camUp = new THREE.Vector3(), camFwd = new THREE.Vector3();
  const cloudMat = mat({
    uniforms: {
      uCamRight: { value: camRight }, uCamUp: { value: camUp },
      uLit: { value: v3('#ffffff') }, uMidC: { value: v3('#e6ecf4') }, uShade: { value: v3('#9fb1c9') }, uPovHide: { value: 0 },
    },
    vertexShader: /* glsl */`
      uniform vec3 uCamRight, uCamUp;
      attribute vec4 aCenter; attribute vec4 aData;
      varying vec2 vUv; varying vec3 vW; varying vec4 vC; varying vec4 vD;
      void main() {
        vec3 w = aCenter.xyz + (uCamRight * position.x + uCamUp * position.y) * aCenter.w;
        vUv = position.xy; vW = w; vC = aCenter; vD = aData;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: GLSL_COMMON + /* glsl */`
      #define OCT ${tier.cloudOct}
      uniform vec3 uCamRight, uCamUp, uLit, uMidC, uShade;
      uniform float uPovHide;
      varying vec2 vUv; varying vec3 vW; varying vec4 vC; varying vec4 vD;
      float hash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
      float vnoise3(vec3 p) {
        vec3 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), u.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), u.x), u.y),
                   mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), u.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), u.x), u.y), u.z);
      }
      void main() {
        float d2 = dot(vUv, vUv);
        if (d2 > 1.0) discard;
        float R = vC.w;
        vec3 toCam = normalize(cameraPosition - vC.xyz);
        vec3 n = normalize(uCamRight * vUv.x + uCamUp * vUv.y + toCam * sqrt(1.0 - d2));
        vec3 q = (vC.xyz + n * R) * (2.3 / R) + vD.x * 31.0 + vec3(0.0, 0.0, uTime * 0.025);
        float nz = vnoise3(q);
        #if OCT > 1
          nz = nz * 0.65 + vnoise3(q * 2.17 + 5.3) * 0.35;
        #endif
        float e = sqrt(d2);
        float fe = e + (nz - 0.5) * 0.78;
        float w = max(fwidth(fe) * 1.5, 0.04);
        float a = (1.0 - smoothstep(0.72 - w, 0.72 + w, fe)) * (1.0 - smoothstep(0.86, 1.0, e));
        a *= 1.0 - vD.w * uPovHide;
        a *= smoothstep(vD.y - R * 0.04, vD.y + R * 0.16, vW.y);          // flat cumulus base
        float hgt = clamp((vW.y - vD.y) / max(vD.z - vD.y, 1.0), 0.0, 1.0);
        float lit = clamp(dot(n, uSunDir) * 0.5 + 0.5 + (nz - 0.5) * 0.32, 0.0, 1.0) * mix(0.6, 1.0, smoothstep(0.0, 0.7, hgt));
        vec3 c = mix(uShade, uMidC, smoothstep(0.05, 0.55, lit));
        c = mix(c, uLit, smoothstep(0.5, 0.95, lit));
        c *= 0.95 + 0.1 * nz;
        float fwd = pow(max(dot(-toCam, uSunDir), 0.0), 6.0);
        c += vec3(1.0, 0.98, 0.9) * fwd * pow(1.0 - sqrt(1.0 - d2), 2.0) * 0.35;  // silver lining when backlit
        float dist = distance(cameraPosition, vW);
        float f = 1.0 - exp(-dist * 0.00028);
        c = mix(c, uSkyHorizon, f * 0.72);
        a *= 1.0 - f * 0.3;
        a *= smoothstep(R * 0.35, R * 1.25, distance(cameraPosition, vC.xyz));  // dissolve as we fly through
        gl_FragColor = vec4(c * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const cloudMesh = new THREE.Mesh(puffGeo, cloudMat);
  cloudMesh.frustumCulled = false;
  cloudMesh.renderOrder = 5;
  scene.add(cloudMesh);
  const order = new Uint16Array(PN), depth = new Float32Array(PN), px = new Float32Array(PN), pz = new Float32Array(PN);
  for (let i = 0; i < PN; i++) order[i] = i;
  let cloudTime = cloudTime0;
  const SPAN = 8400, HALF = 4200;
  const offs = new Float32Array(clouds.length);
  function updateClouds() {
    for (let i = 0; i < clouds.length; i++) {
      const c = clouds[i], x = c.x + c.speed * cloudTime;
      c.cx = ((x + HALF) % SPAN + SPAN) % SPAN - HALF;
      offs[i] = c.cx - c.x;
    }
    const cp = camera.position;
    for (let i = 0; i < PN; i++) {
      const p = puffs[i];
      px[i] = p.x + offs[p.c]; pz[i] = p.z;
      depth[i] = (px[i] - cp.x) * camFwd.x + (p.y - cp.y) * camFwd.y + (pz[i] - cp.z) * camFwd.z;
    }
    order.sort((a, b) => depth[b] - depth[a]);
    const C = pCenter.array, Dd = pData.array;
    for (let j = 0; j < PN; j++) {
      const i = order[j], p = puffs[i], c = clouds[p.c];
      C[j * 4] = px[i]; C[j * 4 + 1] = p.y; C[j * 4 + 2] = pz[i]; C[j * 4 + 3] = p.r * (1 + 0.025 * Math.sin(cloudTime * 0.21 + p.seed * 40));
      Dd[j * 4] = p.seed; Dd[j * 4 + 1] = c.y; Dd[j * 4 + 2] = c.top; Dd[j * 4 + 3] = c.hide;
    }
    pCenter.needsUpdate = true;
    pData.needsUpdate = true;
    // shadows: each cloud projected onto the ground along the sun
    const arr = shadowMat.uniforms.uClouds.value;
    const n = Math.min(MAXC, clouds.length);
    for (let i = 0; i < n; i++) {
      const c = clouds[i], lift = c.y + (c.top - c.y) * 0.3 - 25;
      arr[i].set(c.cx - sunDir.x / sunDir.y * lift, c.z - sunDir.z / sunDir.y * lift, c.size * 0.9, 0.62);
    }
    shadowMat.uniforms.uCloudCount.value = n;
  }
  function cloudLitAt(x, z) {        // the shadow map's maths on the CPU, without the noise (for the car's sunlight)
    const arr = shadowMat.uniforms.uClouds.value, n = shadowMat.uniforms.uCloudCount.value;
    let lit = 1;
    for (let i = 0; i < n; i++) {
      const c = arr[i], d = Math.hypot(x - c.x, z - c.y) / c.z;
      if (d < 1.2) lit *= 1 - (1 - smooth(0.42, 1.08, d)) * c.w;
    }
    return lit;
  }

  /* ---- pollen & dandelion fluff drifting through the low air around him ---- */
  const PO = tier.pollen;
  const poGeo = new THREE.BufferGeometry();
  {
    const rnd = mulberry(5);
    const p = new Float32Array(PO * 3), s = new Float32Array(PO * 4);
    for (let i = 0; i < PO; i++) { p[i * 3] = rnd(); p[i * 3 + 1] = Math.pow(rnd(), 1.5); p[i * 3 + 2] = rnd(); for (let k = 0; k < 4; k++) s[i * 4 + k] = rnd(); }
    poGeo.setAttribute('position', new THREE.BufferAttribute(p, 3));
    poGeo.setAttribute('aSeed', new THREE.BufferAttribute(s, 4));
  }
  const gx = (height(0.5, 0) - height(-0.5, 0)), gz = (height(0, 0.5) - height(0, -0.5));
  const poU = {
    uBoxMin: { value: new THREE.Vector3(B.x - 30, 0, B.z - 58) },
    uBoxSize: { value: new THREE.Vector3(60, 7, 72) },
    uGround: { value: new THREE.Vector4(B.y, gx, gz, 0) },
    uBoyXZ: { value: new THREE.Vector2(B.x, B.z) },
    uPxScale: { value: 800 },
  };
  const pollenMat = mat({
    uniforms: poU,
    vertexShader: GLSL_COMMON + /* glsl */`
      attribute vec4 aSeed;
      uniform vec3 uBoxMin, uBoxSize; uniform vec4 uGround; uniform vec2 uBoyXZ; uniform float uPxScale;
      varying float vA; varying float vSoft;
      void main() {
        vec3 q = position;
        q.x += uTime * (0.012 + 0.014 * aSeed.x) * (1.0 + uWindBoost * 1.5);
        q.z += uTime * 0.002 * (aSeed.y - 0.5);
        q.y += sin(uTime * (0.4 + aSeed.z * 0.5) + aSeed.w * 6.28) * 0.02;
        q = fract(q);
        vec3 w = uBoxMin + q * uBoxSize;
        w.y = uGround.x + uGround.y * (w.x - uBoyXZ.x) + uGround.z * (w.z - uBoyXZ.y) + 0.12 + q.y * uBoxSize.y;
        vec4 mv = viewMatrix * vec4(w, 1.0);
        float dep = -mv.z;
        float size = 0.009 + 0.018 * aSeed.z;
        float pxs = size * uPxScale / max(dep, 0.05);
        vSoft = smoothstep(5.0, 34.0, pxs);
        float edge = smoothstep(0.0, 0.06, q.x) * smoothstep(1.0, 0.94, q.x) * smoothstep(0.0, 0.06, q.z) * smoothstep(1.0, 0.94, q.z);
        vA = edge * (0.5 + 0.5 * aSeed.w) * smoothstep(0.15, 0.8, dep) * (1.0 - smoothstep(12.0, 34.0, dep)) * smoothstep(1.2, 3.2, pxs);
        gl_PointSize = clamp(pxs, 1.5, 64.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      varying float vA; varying float vSoft;
      void main() {
        vec2 c = gl_PointCoord * 2.0 - 1.0;
        float d = dot(c, c);
        if (d > 1.0) discard;
        float a = mix(1.0 - smoothstep(0.2, 1.0, d), (1.0 - d) * 0.4, vSoft) * vA;
        gl_FragColor = vec4(vec3(1.0, 0.99, 0.93) * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const pollen = new THREE.Points(poGeo, pollenMat);
  pollen.frustumCulled = false;
  pollen.renderOrder = 6;
  scene.add(pollen);

  /* ---- trees, lights for the lit materials, signposts and the car (the GLB streams in) ---- */
  buildTrees(THREE, ctx, trees).forEach((m) => scene.add(m));
  const lights = addCarLighting(THREE, scene, renderer, sunDir);
  buildSigns(THREE, ctx, spots, milestones).then((list) => list.forEach((s) => scene.add(s))).catch((e) => console.warn('[world] signs:', e));
  let car = null;
  loadCar(THREE, ctx).then((c) => { car = c; c.place(carU, 0, time); }).catch((e) => console.warn('[world] car:', e));

  /* =================================================================
     camera direction: one continuous shot through the world, keyed to the page.
     s = px scrolled past the world's top. Flight (world-space keys) → drive
     (car-relative framings) → park → the boy (world-space keys) → his view.
     ================================================================= */
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const UPW = V(0, 1, 0);
  let A = { V: 800, about: 800, rev: 2400, wrap0: 4000, wrap1: 9600, res: 10400, dream0: 11400, dreamH: 2000, contact: 13400, end: 14400 };
  const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpU = new THREE.Vector3(), tmpC = new THREE.Vector3();
  const m4 = new THREE.Matrix4();
  const qTop = new THREE.Quaternion(), qPov = new THREE.Quaternion(), qTmp = new THREE.Quaternion();
  const par = { x: 0, y: 0 };
  function orient(pos, look, up, out) { m4.lookAt(pos, look, up); return out.setFromRotationMatrix(m4); }

  // car frames (flat: right, up, forward) along the drive
  function carFrame(u, out) {
    const a = roadAt(u);
    out = out || { p: V(0, 0, 0), f: V(0, 0, -1), r: V(1, 0, 0) };
    out.p.set(a.x - a.tz * DRIVE.lane, roadH(u), a.z + a.tx * DRIVE.lane);
    out.f.set(a.tx, 0, a.tz);
    out.r.set(-a.tz, 0, a.tx);
    return out;
  }
  const fromCar = (fr, o, out) => out.copy(fr.p).addScaledVector(fr.r, o[0]).addScaledVector(fr.f, -o[2]).add(tmpC.set(0, o[1], 0));
  const lookCar = (fr, l, out) => out.copy(fr.p).addScaledVector(fr.r, l[0]).addScaledVector(fr.f, l[2]).add(tmpC.set(0, l[1], 0));
  // framings per milestone: o = [right, up, back] from the car, l = [right, up, ahead] for the look point
  const CAMS = [
    { o: [1.3, 3.1, 9.4], l: [0, 1.0, 9], fov: 52 },         // 01 classic chase (the dive lands here)
    { o: [-7.6, 1.5, 3.2], l: [0.3, 0.9, 0.4], fov: 48 },    // 02 low, tracking alongside from the verge
    { o: [0.0, 15, 17], l: [0, 0, 13], fov: 54 },            // 03 drone, high behind
    { o: [-5.2, 1.5, -9.6], l: [0, 0.75, -1], fov: 48 },     // 04 low, front three-quarter, looking back at it
    { o: [-1.7, 2.1, 8.2], l: [0.5, 1.1, 10], fov: 54 },     // 05 low chase, left
    { o: [-7.5, 6.0, 5.0], l: [-0.4, 0.4, 0.6], fov: 48 },   // 06 crane, high over the verge
    { o: [2.6, 7.6, 13.5], l: [0, 0.8, 9], fov: 52 },        // 07 high chase
    { o: [1.1, 3.0, 9.6], l: [0, 1.0, 11], fov: 50 },        // 08 into the lookout
  ];
  const PARK = { o: [-5.0, 2.3, 10.5], l: [1.2, 2.2, 14], fov: 48 }, PARK_DRIFT = [-1.0, 1.4, 2.4];
  const N_CARDS = CAMS.length;
  const fr0 = carFrame(DRIVE.uStart), frP = carFrame(DRIVE.uPark), frC = carFrame(DRIVE.uStart);

  function makePath(keys) {
    const pos = new THREE.CatmullRomCurve3(keys.map((k) => k.p), false, 'centripetal');
    const dir = new THREE.CatmullRomCurve3(keys.map((k) => k.l.clone().sub(k.p).normalize()), false, 'catmullrom', 0.5);
    const n = keys.length;
    return (tau, outP, outD, outU) => {
      const t = clamp(tau / (n - 1), 0, 1);
      pos.getPoint(t, outP);
      dir.getPoint(t, outD).normalize();
      const f = clamp(tau, 0, n - 1), i = Math.min(n - 2, Math.floor(f)), w = f - i;
      outU.copy(keys[i].up || UPW).lerp(keys[i + 1].up || UPW, w).normalize();
      return lerp(keys[i].fov, keys[i + 1].fov, smooth(0, 1, w));
    };
  }
  // the flight: out of a cloud over the far hills, a long glide over the valley, up among the clouds, down to the car
  const flight = makePath([
    { p: V(-372, 252, 905), l: V(-150, 150, 600), fov: 56 },
    { p: V(-318, 212, 812), l: V(-90, 40, 320), fov: 52 },
    { p: V(-236, 176, 680), l: V(-34, 34, 140), fov: 50 },
    { p: V(-196, 362, 600), l: V(40, 330, -420), fov: 52 },
    { p: V(-110, 392, 500), l: V(170, 322, -640), fov: 52 },
    { p: fr0.p.clone().addScaledVector(fr0.f, -46).add(V(6, 118, 0)), l: fr0.p.clone(), fov: 48 },
    { p: fromCar(fr0, CAMS[0].o, V(0, 0, 0)), l: lookCar(fr0, CAMS[0].l, V(0, 0, 0)), fov: CAMS[0].fov },
  ]);
  // over to the boy: from the parked car, up and across, down into the top-down
  const parkEndO = PARK.o.map((v, i) => v + PARK_DRIFT[i]);
  const dream = makePath([
    { p: fromCar(frP, parkEndO, V(0, 0, 0)), l: lookCar(frP, PARK.l, V(0, 0, 0)), fov: PARK.fov },
    { p: frP.p.clone().lerp(B, 0.5).add(V(0, 8, 0)), l: B.clone().add(V(0, 3.2, 0)), fov: 46 },
    { p: B.clone().add(V(-3, 12.5, 5.5)), l: B.clone().add(V(0, 0.15, -0.3)), fov: 46 },
    { p: V(B.x, B.y + 4.4, B.z + 0.25), l: V(B.x, B.y, B.z - 0.06), up: V(-0.42, 0, -1).normalize(), fov: 46 },
  ]);
  const TOP_UP = V(-0.42, 0, -1).normalize();
  let tauFlight = () => 0, tauDream = () => 0;
  function setAnchors(a) {
    A = Object.assign({}, a);
    const v = A.V, inc = (arr) => { for (let i = 1; i < arr.length; i++) arr[i] = Math.max(arr[i], arr[i - 1] + 1); return arr; };
    const fs = inc([-0.5 * v, A.about - 0.1 * v, A.rev - 0.8 * v, A.rev + 0.15 * v, A.wrap0 - 0.3 * v, A.wrap0 + 0.38 * v, A.wrap0 + DIVE_V * v]);
    tauFlight = monotone(fs, [0, 1, 2, 3, 4, 5, 6], 0);
    const ds = inc([A.dream0 - 0.35 * v, A.dream0 + 0.1 * v, A.dream0 + 0.48 * v, A.dream0 + 0.85 * v]);
    tauDream = monotone(ds, [0, 1, 2, 3], 0);
  }
  function hold(s) {   // top-down over the boy: a slow push-in with a little turn
    const k = smooth(A.dream0 + 0.85 * A.V, A.dream0 + 1.35 * A.V, s);
    tmpA.set(B.x, B.y + lerp(4.4, 3.5, k), B.z + 0.25);
    tmpU.copy(TOP_UP).applyAxisAngle(UPW, 0.16 * k);
    return { pos: tmpA, look: tmpB.set(B.x, B.y, B.z - 0.06), up: tmpU };
  }
  function povDir(aspect, k, out) {
    const portrait = aspect < 0.9;
    const pitch = (portrait ? 24 : 19) * Math.PI / 180 + k * 0.07;
    const yaw = (portrait ? 0.1 : 0.02) + Math.sin(time * 0.05) * 0.02;
    return out.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
  }
  // the car follows the journey's scroll with a critically damped spring (it glides in and out of stops)
  let carU = DRIVE.uStart, carVel = 0;
  function smoothDamp(cur, target, smoothTime, dt) {
    const omega = 2 / smoothTime, x = omega * dt, exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const change = cur - target, temp = (carVel + omega * change) * dt;
    carVel = (carVel - omega * temp) * exp;
    return target + (change + temp) * exp;
  }
  const Pp = new THREE.Vector3(), Pd = new THREE.Vector3(), Pu = new THREE.Vector3(), oTmp = [0, 0, 0], lTmp = [0, 0, 0];
  const pose = { mode: 'flight', povHide: 0, near: false };
  function placeCamera(s, dt, ptr) {
    par.x += (ptr.tx - par.x) * (1 - Math.exp(-dt * 2.2));
    par.y += (ptr.ty - par.y) * (1 - Math.exp(-dt * 2.2));
    const v = A.V, dEnd = A.wrap0 + DIVE_V * v;
    let fov = 50, parAmp = 0.025, clampGround = false;
    pose.povHide = smooth(A.dream0 + 0.9 * v, A.dream0 + 1.4 * v, s);
    if (s < dEnd) {
      pose.mode = 'flight';
      fov = flight(tauFlight(s), Pp, Pd, Pu);
      camera.position.copy(Pp);
      camera.quaternion.copy(orient(Pp, tmpB.copy(Pp).add(Pd), Pu, qTmp));
    } else if (s < A.dream0 - 0.35 * v) {
      // drive + park: framings blended by how far the car has come
      pose.mode = 'drive';
      const pd = clamp((carU - DRIVE.uStart) / DRIVE.length, 0, 1);
      carFrame(carU, frC);
      const c = pd * N_CARDS - 0.5;
      const i = clamp(Math.floor(c), 0, N_CARDS - 1), w = c < 0 ? 0 : smooth(0.18, 0.82, c - i);
      const a = CAMS[i], b = i + 1 < N_CARDS ? CAMS[i + 1] : PARK;
      const wp = i + 1 < N_CARDS ? w : smooth(0, 1, (pd - (N_CARDS - 0.5) / N_CARDS) / (0.5 / N_CARDS));
      const kp = smooth(A.wrap1, A.dream0 - 0.35 * v, s);       // the résumé: a slow drift around the parked car
      for (let q = 0; q < 3; q++) {
        oTmp[q] = lerp(a.o[q], b.o[q], wp) + PARK_DRIFT[q] * kp;
        lTmp[q] = lerp(a.l[q], b.l[q], wp);
      }
      fov = lerp(a.fov, b.fov, wp);
      fromCar(frC, oTmp, Pp);
      lookCar(frC, lTmp, tmpB);
      camera.position.copy(Pp);
      camera.quaternion.copy(orient(Pp, tmpB, UPW, qTmp));
      clampGround = true;
    } else if (s < A.dream0 + 0.85 * v) {
      pose.mode = 'approach';
      fov = dream(tauDream(s), Pp, Pd, Pu);
      camera.position.copy(Pp);
      camera.quaternion.copy(orient(Pp, tmpB.copy(Pp).add(Pd), Pu, qTmp));
      clampGround = tauDream(s) < 1.6;
    } else if (s < A.dream0 + 1.35 * v) {
      pose.mode = 'hold';
      const h = hold(s);
      camera.position.copy(h.pos);
      camera.quaternion.copy(orient(h.pos, h.look, h.up, qTmp));
      fov = 46;
    } else {
      const h = hold(A.dream0 + 1.35 * v);
      Pp.copy(h.pos);
      orient(Pp, h.look, h.up, qTop);
      const k = smooth(A.contact - 0.6 * v, A.end, s);
      orient(eye, tmpB.copy(eye).add(povDir(camera.aspect, k, tmpU)), UPW, qPov);
      const sw = (s - (A.dream0 + 1.35 * v)) / (0.5 * v);
      if (sw < 1) {
        pose.mode = 'swoop';
        const e = easeInOut(clamp(sw, 0, 1));
        camera.position.lerpVectors(Pp, eye, e);
        camera.position.y += Math.sin(e * Math.PI) * 0.35;
        camera.quaternion.slerpQuaternions(qTop, qPov, e);
        fov = lerp(46, 55, e);
        parAmp = lerp(0.025, 0.05, e);
      } else {
        pose.mode = 'pov';
        camera.position.copy(eye);
        camera.position.y += Math.sin(time * 1.25) * 0.004;
        camera.quaternion.copy(qPov);
        fov = 55;
        parAmp = 0.05;
      }
    }
    if (clampGround) {
      const g = heightR(camera.position.x, camera.position.z) + 1.1;
      if (camera.position.y < g) camera.position.y = g;
    }
    // hand-held life: pointer parallax and a slow idle sway
    camera.rotateY(-par.x * parAmp);
    camera.rotateX(-par.y * parAmp * 0.6);
    const top = pose.mode === 'hold' || pose.mode === 'swoop' || pose.mode === 'pov';
    camera.rotateZ(Math.sin(time * 0.21) * 0.004 * (top ? 0 : 1));
    // portrait screens keep some width
    const asp = camera.aspect;
    if (asp < 1.25) fov = Math.min(76, 2 * Math.atan(Math.tan(fov * Math.PI / 360) * Math.pow(1.25 / asp, 0.55)) * 180 / Math.PI);
    camera.fov = fov;
    const above = camera.position.y - heightR(camera.position.x, camera.position.z);
    camera.near = clamp(above * 0.08, 0.04, 2);
    camera.updateProjectionMatrix();
    // lens shift on the drive: the car rides clear of the journey card. A shift, not a turn,
    // so the horizon stays level. Card on the left: shift right; card across the bottom: shift up.
    const kLens = smooth(A.wrap0 + 0.45 * v, dEnd, s) * (1 - smooth(A.wrap1 - 0.2 * v, A.wrap1 + 0.4 * v, s));
    if (kLens > 0 && A.cardR) {
      const side = A.cardR < 0.8;
      const lx = side ? clamp(A.cardR - 0.24, 0, 0.2) : 0;
      const ly = side ? 0.03 : clamp(0.62 - 0.7 * A.cardT, 0, 0.26);
      const e = camera.projectionMatrix.elements;
      e[8] -= 2 * lx * kLens;   // NDC x of everything moves right by 2·lx
      e[9] -= 2 * ly * kLens;   // NDC y moves up by 2·ly
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    }
    camera.updateMatrixWorld();
  }

  /* pointer → grass push (only meaningful low over the grass near him) */
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const plane = new THREE.Plane(new THREE.Vector3(bn[0], bn[1], bn[2]), 0);
  plane.constant = -plane.normal.dot(B);
  const hit = new THREE.Vector3();
  let pushR = 0;
  function updatePush(ptr, dt) {
    const above = camera.position.y - B.y;
    let want = 0;
    if (above < 14 && ptr.lx >= 0 && camera.position.distanceTo(B) < 20) {
      ndc.set((ptr.lx / viewW) * 2 - 1, -(ptr.ly / viewH) * 2 + 1);
      if (Math.abs(ndc.x) <= 1 && Math.abs(ndc.y) <= 1) {
        ray.setFromCamera(ndc, camera);
        if (ray.ray.intersectPlane(plane, hit)) { U.uPush.value.x = hit.x; U.uPush.value.y = hit.z; want = 0.6; }
      }
    }
    pushR += (want - pushR) * (1 - Math.exp(-dt * 6));
    U.uPush.value.z = pushR < 0.02 ? 0 : pushR;
  }

  /* ---- sizing + adaptive resolution ---- */
  let viewW = 1, viewH = 1;   // cached so the frame loop never forces a layout
  function resize() {
    renderer.setPixelRatio(dpr);
    renderer.setSize(viewW, viewH, false);
    camera.aspect = viewW / viewH;
    camera.updateProjectionMatrix();
  }
  function applySize() {
    viewW = Math.max(1, stage.clientWidth);
    viewH = Math.max(1, stage.clientHeight);
    resize();
  }
  applySize();
  new ResizeObserver(applySize).observe(stage);
  let acc = 0, cnt = 0, cool = 2;
  function adapt(dt) {
    acc += dt; cnt++;
    if (acc < 1) return;
    const avg = acc / cnt; acc = 0; cnt = 0;
    if (cool > 0) { cool--; return; }
    if (avg > 1 / 40 && dpr > dprCap * 0.55) { dpr = Math.max(dprCap * 0.55, dpr * 0.85); resize(); cool = 2; }
    else if (avg < 1 / 57 && dpr < dprCap) { dpr = Math.min(dprCap, dpr * 1.08); resize(); cool = 3; }
  }

  /* ---- warm-up: compile every program before the first visible frame ---- */
  setAnchors(A);
  placeCamera(0, 0.016, { tx: 0, ty: 0 });
  camera.getWorldDirection(camFwd);
  updateClouds();
  if (renderer.compileAsync && renderer.extensions.has('KHR_parallel_shader_compile')) await renderer.compileAsync(scene, camera);
  else renderer.compile(scene, camera);
  renderer.setRenderTarget(shadowRT);
  renderer.render(shadowScene, shadowCam);
  renderer.setRenderTarget(null);

  const v = new THREE.Vector3();
  let preDrift = 0, postDrift = 0;
  const info = { carP: 0, engine: { level: 0, rate: 1 } };
  return {
    setAnchors,
    frame(s, sTarget, dt, ptr) {
      time += dt;
      U.uTime.value = time;
      ptr.speed *= Math.exp(-dt * 1.1);
      boost += (Math.min(1, ptr.speed) - boost) * (1 - Math.exp(-dt * 2.5));
      U.uWindBoost.value = boost;
      // the car: its target comes straight from the scroll, the spring does the easing
      const v_ = A.V, D0 = A.wrap0 + DIVE_V * v_;
      const pdT = clamp((sTarget - D0) / Math.max(1, A.wrap1 - D0), 0, 1);
      const uT = DRIVE.uStart + DRIVE.length * pdT;
      const before = carU;
      carU = snap || Math.abs(uT - carU) > 160 ? uT : smoothDamp(carU, uT, 0.38, dt);
      if (Math.abs(uT - carU) < 1e-3 && Math.abs(carVel) < 1e-3) { carU = uT; carVel = 0; }
      const spd = dt > 0 ? (carU - before) / dt : 0;
      if (car) car.place(carU, dt, time);
      // the sky drifts with the story: clouds arrive at their spots as the camera drops into his view
      const kSky = smooth(-v_, A.dream0 + 1.85 * v_, s);
      const inPov = s > A.dream0 + 1.35 * v_;
      if (inPov) postDrift += dt * (1 + boost * 0.8); else preDrift = Math.min(8, preDrift + dt * 0.25);
      cloudTime = cloudTime0 + 20 * kSky + preDrift + postDrift;
      placeCamera(s, dt, ptr);
      cloudMat.uniforms.uPovHide.value = pose.povHide;
      camera.matrixWorld.extractBasis(camRight, camUp, camFwd);
      camFwd.negate();
      updateClouds();
      if (frameNo++ % tier.shadowEvery === 0) {
        renderer.setRenderTarget(shadowRT);
        renderer.render(shadowScene, shadowCam);
        renderer.setRenderTarget(null);
      }
      // what is near enough to draw
      const cp = camera.position;
      const nearBoy = cp.distanceTo(B) < 170;
      grass.visible = flowers.visible = pollen.visible = nearBoy;
      for (let i = 0; i < roadside.length; i++) roadside[i].visible = cp.distanceTo(roadside[i].userData.c) < 118;
      if (car) {
        const lit = cloudLitAt(car.st.pos.x - sunDir.x / sunDir.y * 1, car.st.pos.z - sunDir.z / sunDir.y * 1);
        lights.sun.intensity = 2.7 * (0.32 + 0.68 * lit);
        const pxs = (viewH * dpr) / (2 * Math.tan(camera.fov * Math.PI / 360));
        car.tick(dt, windDir, pxs);
      }
      updatePush(ptr, dt);
      boyU.uBreath.value = Math.sin(time * 1.25);
      skyMat.uniforms.uInvProj.value.copy(camera.projectionMatrixInverse);
      skyMat.uniforms.uCamWorld.value.copy(camera.matrixWorld);
      poU.uPxScale.value = (viewH * dpr) / (2 * Math.tan(camera.fov * Math.PI / 360));
      renderer.render(scene, camera);
      adapt(dt);
      info.carP = clamp((carU - DRIVE.uStart) / DRIVE.length, 0, 1);
      const moving = pose.mode === 'drive' ? smooth(0.6, 9, Math.abs(spd)) : 0;
      info.engine.level += (moving - info.engine.level) * (1 - Math.exp(-dt * 3));
      info.engine.rate = 0.82 + 0.45 * smooth(0, 32, Math.abs(spd));
      return info;
    },
    boyRect() {
      const w = viewW, h = viewH;
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const c of boyBox) {
        v.copy(c).applyMatrix4(boyGroup.matrixWorld).project(camera);
        if (v.z > 1) return null;
        const sx = (v.x * 0.5 + 0.5) * w, sy = (-v.y * 0.5 + 0.5) * h;
        x0 = Math.min(x0, sx); y0 = Math.min(y0, sy); x1 = Math.max(x1, sx); y1 = Math.max(y1, sy);
      }
      const padX = (x1 - x0) * 0.06, padY = (y1 - y0) * 0.06;
      return { x: x0 - padX, y: y0 - padY, w: x1 - x0 + padX * 2, h: y1 - y0 + padY * 2 };
    },
    windBoost: () => boost,
    debug: () => ({ carU, mode: pose.mode, cam: camera.position.toArray().map((n) => +n.toFixed(1)), car: !!car }),
    renderer, camera, scene,
  };
}

/* ---------- go (last: everything above is initialised by now) ---------- */
const worldEl = document.getElementById('world');
if (worldEl) boot(worldEl);
