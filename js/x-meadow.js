/* =====================================================================
   x-meadow.js — MEADOW group (#meadow): the windy noon meadow you scroll down into.
   three.js (importmap, lazy) on top of the site's Lenis scroll. The camera flies out
   of a cloud, glides over rolling hills, finds a boy cloud-gazing in the grass, drops
   into his point of view and the second contact block fades in over the sky.
   Everything is procedural except two ElevenLabs assets: the boy (boy.webp, a
   transparent illustration lifted into a relief mesh) and the wind + birdsong loop
   (meadow-air.mp3, opt-in). Shaders work in display (sRGB) space: no tone mapping,
   no colour-space chunks, textures as NoColorSpace, colours as raw sRGB triplets.
   Static fallback (.md-static): reduced motion, no WebGL2, software GL, CDN failure.
   ?md-q=high|medium|low forces a tier (and allows software GL), ?md-q=static the still.
   The scene is a scroll-progress-driven module so it can later sit behind other sections.
   ===================================================================== */

/* ---------- tiny helpers ---------- */
const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const nextTask = () => new Promise((r) => setTimeout(r, 0));

const TIERS = {
  high:   { grass: 150000, flowers: 2600, pollen: 420, dpr: 1.75, msaa: true,  shadowEvery: 2, cloudOct: 2 },
  medium: { grass: 80000,  flowers: 1500, pollen: 260, dpr: 1.5,  msaa: true,  shadowEvery: 3, cloudOct: 2 },
  low:    { grass: 36000,  flowers: 700,  pollen: 150, dpr: 1.0,  msaa: false, shadowEvery: 4, cloudOct: 2 },
};

/* ---------- world layout (metres; boy at the origin, head uphill toward +z, gazing toward -z) ---------- */
const SUN = [0.551, 0.702, 0.451];       // behind-right of the final view: clouds lit on their faces
const WIND = [1, 0];                       // left → right in the final view
const BOY = { yaw: -0.14, len: 1.41 };
// gaussian hills [cx, cz, sigma, height]
const BUMPS = [
  [0, 58, 125, 30],          // the boy's hill
  [430, -900, 380, 95],      // far right
  [-720, -1500, 460, 118],   // far left
  [-260, -300, 120, 12],     // knoll in the valley
  [300, -420, 150, 20],
  [-480, 160, 170, 30],
  [210, 380, 130, 22],
  [1300, -2300, 650, 170],
  [-1700, -2600, 700, 190],
  [0, -3500, 900, 160],
  [-1500, 600, 500, 80],
  [1500, 400, 520, 90],
  [-300, 900, 380, 60],
];
function hash2(ix, iz) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vnoise2(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}
function height(x, z) {
  let h = 0;
  for (let i = 0; i < BUMPS.length; i++) {
    const b = BUMPS[i], dx = x - b[0], dz = z - b[1];
    h += b[3] * Math.exp(-(dx * dx + dz * dz) / (2 * b[2] * b[2]));
  }
  h += (vnoise2(x / 520 + 3.1, z / 520 - 1.7) - 0.5) * 22;
  h += (vnoise2(x / 190 - 5.3, z / 190 + 2.2) - 0.5) * 6;
  return h;
}
function normalAt(x, z, e) {
  const hx = (height(x + e, z) - height(x - e, z)) / (2 * e);
  const hz = (height(x, z + e) - height(x, z - e)) / (2 * e);
  const l = Math.hypot(hx, 1, hz);
  return [-hx / l, 1 / l, -hz / l];
}

/* ---------- boot: decide 3D vs still, wire scroll + overlays ---------- */
function boot(section) {
  const track = section.querySelector('.x-md-track');
  const stage = section.querySelector('.x-md-stage');
  const canvas = section.querySelector('.x-md-gl');
  const bank = section.querySelector('.x-md-bank');
  const veil = section.querySelector('.x-md-veil');
  const lines = Array.from(section.querySelectorAll('.x-md-line'));
  const det = section.querySelector('.x-md-det');
  const conf = section.querySelector('.x-md-conf');
  const content = section.querySelector('.x-md-content');
  const soundBtn = section.querySelector('.x-md-sound');
  const soundTxt = section.querySelector('.x-md-sound-t');
  const X = () => window.X || {};

  const qs = new URLSearchParams(location.search);
  const forced = (qs.get('md-q') || '').toLowerCase();
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const snap = qs.has('md-snap');   // debug: no camera easing (screenshots)
  const capture = qs.has('md-capture');   // debug: frame-stepped rendering for video/stills (window.__meadowStep)

  function refreshScroll() {
    requestAnimationFrame(() => { const ST = X().ScrollTrigger || window.ScrollTrigger; if (ST) ST.refresh(); });
  }
  let dead = false;
  function toStatic(why) {
    dead = true;
    section.classList.remove('is-3d', 'md-live', 'md-content-in', 'md-sound-ready');
    section.classList.add('md-static');
    window.__meadow = { mode: 'static', why: String(why) };
    refreshScroll();
  }

  if (forced === 'static' || (reduce && !TIERS[forced])) { toStatic(reduce ? 'reduced-motion' : 'forced'); return; }
  const probe = probeGL();
  if (!probe.ok) { toStatic('no-webgl2'); return; }
  if (probe.software && !TIERS[forced]) { toStatic('software-gl'); return; }
  const tierName = TIERS[forced] ? forced : pickTier(probe);
  section.classList.add('is-3d');
  window.__meadow = { mode: '3d', tier: tierName, gpu: probe.renderer, ready: false };
  refreshScroll();

  /* scroll + pointer state */
  let pT = 0, pS = 0, bankT = 0, stageOn = false, active = false, world = null, raf = 0, last = 0;
  let synced = false, forceContent = false, confAt = 0, lost = false;
  const pointer = { tx: 0, ty: 0, cx: -1, cy: -1, lx: -1, ly: -1, speed: 0, px: null, py: null };
  /* ambience: opt-in Web Audio loop, faded with visibility */
  const sound = makeSound(soundBtn, soundTxt);
  /* a lost GPU context (tab backgrounded on mobile, driver reset) shows the still until three restores it */
  canvas.addEventListener('webglcontextlost', () => { lost = true; canvas.classList.remove('is-live'); section.classList.remove('md-live'); });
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

  function measure() {
    const r = track.getBoundingClientRect();
    const vh = stage.clientHeight || window.innerHeight;
    pT = clamp(-r.top / Math.max(1, r.height - vh), 0, 1);
    bankT = clamp(1 - r.top / (vh * 1.7), 0, 1);
    stageOn = r.top < window.innerHeight && r.bottom > 0;
    const sTop = Math.min(Math.max(r.top, 0), r.bottom - vh);
    pointer.lx = pointer.cx < 0 ? -1 : pointer.cx - r.left;
    pointer.ly = pointer.cy < 0 ? -1 : pointer.cy - sTop;
  }

  const cache = new WeakMap();
  function setStyle(el, prop, val) {
    let c = cache.get(el);
    if (!c) { c = {}; cache.set(el, c); }
    if (c[prop] === val) return;
    c[prop] = val;
    el.style[prop] = val;
  }
  function overlays(p) {
    // the cloud bank billows up over the end of the contact section, then dissolves into the veil
    const k = smooth(0.0, 0.07, p);
    const sc = (0.86 + 0.26 * bankT) * (1 + 0.7 * k);
    setStyle(bank, 'transform', `translate3d(0,${((1 - bankT) * 24).toFixed(2)}vh,0) scale(${sc.toFixed(4)})`);
    setStyle(bank, 'opacity', (1 - k).toFixed(3));
    setStyle(bank, 'visibility', k >= 0.999 ? 'hidden' : 'visible');
    // white "inside the cloud" veil the camera flies out of
    setStyle(veil, 'opacity', (world ? 1 - smooth(0.03, 0.15, p) : (p > 0.02 ? 0.6 : 1)).toFixed(3));
    lines[0].classList.toggle('is-on', p > 0.13 && p < 0.33);
    lines[1].classList.toggle('is-on', p > 0.38 && p < 0.56);
    if (capture) {   // transitions can't follow frame-stepping, so ramp the overlays from p directly
      const win = (a, b, f = 0.02) => smooth(a - f, a + f, p) * (1 - smooth(b - f, b + f, p));
      setStyle(lines[0], 'opacity', win(0.13, 0.33).toFixed(3));
      setStyle(lines[1], 'opacity', win(0.38, 0.56).toFixed(3));
      setStyle(content, 'opacity', smooth(0.865, 0.915, p).toFixed(3));
      setStyle(det, 'opacity', win(0.632, 0.786, 0.008).toFixed(3));
    }
    section.classList.toggle('md-content-in', p > 0.87 || forceContent || (!world && p > 0.3));
    section.classList.toggle('md-sound-ready', !!world && p > 0.1);
  }

  function frame(now) {
    if (dead) { raf = 0; return; }
    raf = requestAnimationFrame(frame);
    const dt = capture ? 1 / 30 : Math.min(0.05, Math.max(0.001, last ? (now - last) / 1000 : 0.016));
    last = now;
    measure();
    if (!synced || snap) { pS = pT; synced = true; }
    pS += (pT - pS) * (1 - Math.exp(-dt * 5.0));
    if (Math.abs(pT - pS) < 1e-5) pS = pT;
    overlays(pS);
    window.__meadow.p = pS;
    const on = !!world && stageOn && !lost && pS > 0.632 && pS < 0.786;
    if (world && stageOn && !lost) {
      world.frame(pS, dt, pointer);
      if (on) {
        const b = world.boyRect();
        if (b) {
          setStyle(det, 'transform', `translate3d(${b.x.toFixed(1)}px,${b.y.toFixed(1)}px,0)`);
          setStyle(det, 'width', b.w.toFixed(1) + 'px');
          setStyle(det, 'height', b.h.toFixed(1) + 'px');
        }
        if (now - confAt > 420) { confAt = now; conf.textContent = (0.96 + Math.random() * 0.03).toFixed(2); }
      }
      if (!canvas.classList.contains('is-live')) { canvas.classList.add('is-live'); section.classList.add('md-live'); }
    }
    det.classList.toggle('is-on', on);
    sound.update(active && stageOn, world ? world.windBoost() : 0);
  }
  function start() { if (!raf && !dead && !capture) { last = 0; raf = requestAnimationFrame(frame); } }
  if (capture) {
    const st = document.createElement('style');
    st.textContent = '#meadow .x-md-line,#meadow .x-md-content,#meadow .x-md-det,#meadow .x-md-shade,#meadow .x-md-gl{transition:none!important}#meadow .x-md-line{transform:translate(-50%,0)!important}';
    document.head.appendChild(st);
    window.__meadowStep = (dt) => { last = 0; synced = false; frame(performance.now()); cancelAnimationFrame(raf); raf = 0; return world ? 1 : 0; };
  }
  function stop() { if (raf) { cancelAnimationFrame(raf); raf = 0; } sound.update(false, 0); }

  new IntersectionObserver((es) => {
    active = es.some((e) => e.isIntersecting);
    if (active) start(); else stop();
  }, { rootMargin: '120% 0px 90% 0px' }).observe(section);

  const pre = new IntersectionObserver((es) => {
    if (!es.some((e) => e.isIntersecting)) return;
    pre.disconnect();
    import('three')
      .then((THREE) => createWorld(THREE, { canvas, stage, tier: TIERS[tierName], cloudTime: parseFloat(qs.get('md-ct')) || 0 }))
      .then((w) => { if (dead) return; world = w; synced = false; window.__meadow.ready = true; })
      .catch((err) => { console.warn('[meadow] static fallback:', err); toStatic(err && err.message ? err.message : err); });
  }, { rootMargin: '1800px 0px' });
  pre.observe(section);

  /* keyboard users: focusing a link in the hidden contact block jumps to the end of the flight */
  content.addEventListener('focusin', () => {
    if (section.classList.contains('md-content-in')) return;
    forceContent = true;
    const y = window.scrollY + track.getBoundingClientRect().bottom - (stage.clientHeight || window.innerHeight);
    const L = X().lenis;
    if (L) L.scrollTo(y, { duration: 1.2 }); else window.scrollTo({ top: y, behavior: 'smooth' });
    setTimeout(() => { forceContent = false; }, 2400);
  });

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
    let renderer = '';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    renderer = String((ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || '');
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

/* ---------- sound ---------- */
function makeSound(btn, label) {
  const URL_ = 'assets/meadow/meadow-air.mp3';
  let ctx = null, gain = null, src = null, buf = null, on = false, loading = null, audible = false, levelAt = 0, level = 0;
  const target = () => 0.75;
  async function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) throw new Error('no audio');
      ctx = new AC();
      gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') await ctx.resume();
    if (!buf) {
      loading = loading || fetch(URL_).then((r) => r.arrayBuffer()).then((ab) => new Promise((res, rej) => ctx.decodeAudioData(ab, res, rej)));
      buf = await loading;
    }
    if (!src) {
      // trim the decoder's leading/trailing digital silence so the seamless loop stays seamless
      const d = buf.getChannelData(0), n = d.length;
      let a = 0, b = n - 1;
      while (a < n && Math.abs(d[a]) < 1e-4) a++;
      while (b > a && Math.abs(d[b]) < 1e-4) b--;
      src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.loopStart = a / buf.sampleRate;
      src.loopEnd = (b + 1) / buf.sampleRate;
      src.connect(gain);
      src.start(0, src.loopStart);
    }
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
  return {
    update(visible, boost) {
      if (!ctx || !gain) return;
      const want = on && visible && document.visibilityState === 'visible';
      if (want !== audible) {
        audible = want;
        gain.gain.cancelScheduledValues(ctx.currentTime);
        gain.gain.setTargetAtTime(want ? target() : 0, ctx.currentTime, want ? 0.8 : 0.35);
      } else if (want && ctx.currentTime - levelAt > 0.25) {
        const l = target() * (0.9 + 0.35 * boost);
        if (Math.abs(l - level) > 0.02) { level = l; levelAt = ctx.currentTime; gain.gain.setTargetAtTime(l, ctx.currentTime, 0.5); }
      }
    },
  };
}

/* ---------- monotone cubic (Fritsch–Carlson) for the camera's time → distance map ---------- */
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
async function createWorld(THREE, { canvas, stage, tier, cloudTime: cloudTime0 = 0 }) {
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

  /* ---- terrain: radial grid, fine at the boy, 6 km out to the haze ---- */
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
  const tIdx = new Uint32Array(SEG * 3 + (RINGS - 1) * SEG * 6);
  {
    let q = 0;
    for (let s = 0; s < SEG; s++) { tIdx[q++] = 0; tIdx[q++] = 1 + ((s + 1) % SEG); tIdx[q++] = 1 + s; }
    for (let r = 0; r < RINGS - 1; r++) {
      for (let s = 0; s < SEG; s++) {
        const a = 1 + r * SEG + s, b = 1 + r * SEG + ((s + 1) % SEG), c = 1 + (r + 1) * SEG + s, d = 1 + (r + 1) * SEG + ((s + 1) % SEG);
        tIdx[q++] = a; tIdx[q++] = b; tIdx[q++] = c;
        tIdx[q++] = b; tIdx[q++] = d; tIdx[q++] = c;
      }
    }
  }
  const terrainGeo = new THREE.BufferGeometry();
  terrainGeo.setAttribute('position', new THREE.BufferAttribute(tPos, 3));
  terrainGeo.setAttribute('normal', new THREE.BufferAttribute(tNor, 3));
  terrainGeo.setIndex(new THREE.BufferAttribute(tIdx, 1));
  terrainGeo.computeBoundingSphere();
  const terrainMat = mat({
    uniforms: {
      uG1: { value: v3('#4f982b') }, uG2: { value: v3('#86bd36') }, uG3: { value: v3('#3c7a26') },
      uDry: { value: v3('#b9b45a') }, uSheen: { value: v3('#cfe08a') }, uBoy: { value: B },
    },
    vertexShader: /* glsl */`
      varying vec3 vW; varying vec3 vN;
      void main() { vW = position; vN = normal; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
    fragmentShader: GLSL_COMMON + /* glsl */`
      uniform vec3 uG1, uG2, uG3, uDry, uSheen, uBoy;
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
        float ndl = dot(n, uSunDir);
        float lam = clamp((ndl - 0.42) * 2.0 + 0.5, 0.0, 1.0);        // model the hills: lit crests, cool hollows
        c *= mix(vec3(0.6, 0.68, 0.78), vec3(1.08, 1.06, 0.97), lam);
        float g = gustField(xz, uTime);
        c = mix(c, uSheen, g * 0.3 * smoothstep(-0.2, 0.6, ndl));
        c *= shadowTint(cloudShadow(xz));
        c = aerial(c, dist);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const terrain = new THREE.Mesh(terrainGeo, terrainMat);
  terrain.frustumCulled = false;
  scene.add(terrain);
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
      let H = (0.26 + rnd() * 0.36) * (1 + rr / 70);
      const W = (0.014 + rnd() * 0.014) * (1 + rr / 14);
      let yaw = rnd() * TAU, lean = 0.1 + rnd() * 0.32;
      if (e2 < 2.6) {                        // pressed down and outward around his body
        const k = smooth(1, 2.6, e2);
        H *= 0.55 + 0.45 * k;
        yaw = Math.atan2(z, x) + (rnd() - 0.5) * 0.5;
        lean = 0.45 + 0.95 * (1 - k);
      }
      const k = gCount++;
      gBase[k * 3] = x; gBase[k * 3 + 1] = height(x, z) - 0.03; gBase[k * 3 + 2] = z;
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
      uG1: terrainMat.uniforms.uG1, uG2: terrainMat.uniforms.uG2,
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
  const flowerGeo = new THREE.InstancedBufferGeometry();
  flowerGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  flowerGeo.setIndex([0, 1, 2, 0, 2, 3]);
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
    // composed for the final point of view (eye ≈ origin, looking toward -z, +x right; the title sits
    // top-left). They drift +x, so they start ~110 m upwind of where they look best (~20 s of flight).
    add(245, 300, -760, 250);
    add(900, 300, -1390, 230);
    add(240, 300, -418, 160, 5.5, 0.92);
    add(700, 300, -3250, 300);
    add(-1400, 290, -3570, 280);
    add(1900, 290, -2900, 300);
    // the cloud the camera flies out of, and company at eye level on the way down
    add(-150, 300, 470, 170, 0.8);
    add(-640, 312, 240, 210, 2.5);
    add(330, 330, 330, 190, 2.5);
    add(-520, 330, 120, 220, 3.5);
    add(520, 305, -180, 170, 3.5);
    const rnd = mulberry(11);
    let guard = 0;
    while (clouds.length < 44 && guard++ < 900) {
      const x = (rnd() * 2 - 1) * 3800, z = 1200 - rnd() * 5200, y = 280 + rnd() * 120, size = 140 + rnd() * 190;
      const dx = x - 0, dz = z - 0, hd = Math.hypot(dx, dz);
      if (hd < 380) continue;
      if (clouds.some((c) => Math.hypot(c.x - x, c.z - z) < (c.size + size) * 0.9)) continue;
      const az = Math.atan2(dx, -dz) * 180 / Math.PI, el = Math.atan2(y + size * 0.4 - B.y, hd) * 180 / Math.PI;
      // behind the title in the final view (or upwind of it) → melts away before the camera looks up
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

  /* =================================================================
     camera choreography (p = pinned scroll progress 0..1)
     ================================================================= */
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const KT = [0, 0.27, 0.5, 0.61, 0.69];
  const T_HOLD = 0.79, T_POV = 0.885;
  const keyPos = [V(-140, 330, 520), V(-90, 175, 330), V(-18, B.y + 35, 95), V(-2, B.y + 13, 6), V(B.x, B.y + 4.4, B.z + 0.25)];
  const keyLook = [V(40, 120, -500), V(10, 30, -260), V(B.x, B.y + 0.5, B.z - 2), V(B.x, B.y + 0.15, B.z - 0.3), V(B.x, B.y, B.z - 0.06)];
  const keyUp = [V(0, 1, 0), V(0, 1, 0), V(0, 1, 0), V(0, 1, 0), V(-0.42, 0, -1).normalize()];
  const posCurve = new THREE.CatmullRomCurve3(keyPos, false, 'centripetal');
  const lookCurve = new THREE.CatmullRomCurve3(keyLook, false, 'centripetal');
  posCurve.arcLengthDivisions = 2000;
  const lens = posCurve.getLengths(2000), total = lens[lens.length - 1];
  const keyArc = keyPos.map((_, i) => lens[Math.round((i / (keyPos.length - 1)) * 2000)] / total);
  const arcAt = monotone(KT, keyArc, 0);

  const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpU = new THREE.Vector3();
  const m4 = new THREE.Matrix4();
  const qTop = new THREE.Quaternion(), qPov = new THREE.Quaternion(), qTmp = new THREE.Quaternion();
  const topEnd = new THREE.Vector3();
  const par = { x: 0, y: 0 };
  function orient(pos, look, up, out) { m4.lookAt(pos, look, up); return out.setFromRotationMatrix(m4); }
  function hold(p) {   // top-down over the boy: a slow push-in with a little turn
    const s = smooth(KT[4], T_HOLD, p);
    tmpA.set(B.x, B.y + lerp(4.4, 3.5, s), B.z + 0.25);
    tmpU.copy(keyUp[4]).applyAxisAngle(V(0, 1, 0), 0.16 * s);
    return { pos: tmpA, look: keyLook[4], up: tmpU };
  }
  function povDir(aspect, s, out) {
    const portrait = aspect < 0.9;
    const pitch = (portrait ? 24 : 19) * Math.PI / 180 + s * 0.05;
    const yaw = (portrait ? 0.1 : 0.02) + Math.sin(time * 0.05) * 0.02;
    return out.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
  }
  const UPW = V(0, 1, 0);
  function placeCamera(p, dt, ptr) {
    par.x += (ptr.tx - par.x) * (1 - Math.exp(-dt * 2.2));
    par.y += (ptr.ty - par.y) * (1 - Math.exp(-dt * 2.2));
    let fov = 50, parAmp = 0.03;
    if (p < KT[4]) {
      const t = posCurve.getUtoTmapping(arcAt(p));
      posCurve.getPoint(t, tmpA);
      lookCurve.getPoint(t, tmpB);
      const f = t * (keyUp.length - 1), i = Math.min(keyUp.length - 2, Math.floor(f));
      tmpU.copy(keyUp[i]).lerp(keyUp[i + 1], f - i).normalize();
      camera.position.copy(tmpA);
      camera.quaternion.copy(orient(tmpA, tmpB, tmpU, qTmp));
      fov = lerp(54, 46, smooth(0.25, 0.69, p));
    } else if (p < T_HOLD) {
      const h = hold(p);
      camera.position.copy(h.pos);
      camera.quaternion.copy(orient(h.pos, h.look, h.up, qTmp));
      fov = 46;
    } else {
      const h = hold(T_HOLD);
      topEnd.copy(h.pos);
      orient(topEnd, h.look, h.up, qTop);
      orient(eye, tmpB.copy(eye).add(povDir(camera.aspect, smooth(T_POV, 1, p), tmpU)), UPW, qPov);
      if (p < T_POV) {
        const s = easeInOut((p - T_HOLD) / (T_POV - T_HOLD));
        camera.position.lerpVectors(topEnd, eye, s);
        camera.position.y += Math.sin(s * Math.PI) * 0.35;
        camera.quaternion.slerpQuaternions(qTop, qPov, s);
        fov = lerp(46, 55, s);
      } else {
        camera.position.copy(eye);
        camera.position.y += Math.sin(time * 1.25) * 0.004;
        camera.quaternion.copy(qPov);
        fov = 55;
        parAmp = 0.05;
      }
    }
    // hand-held life: pointer parallax and a slow idle sway
    camera.rotateY(-par.x * parAmp);
    camera.rotateX(-par.y * parAmp * 0.6);
    camera.rotateZ(Math.sin(time * 0.21) * 0.004 * (1 - smooth(0.6, 0.7, p)));
    // portrait screens keep some width
    const asp = camera.aspect;
    if (asp < 1.25) fov = Math.min(76, 2 * Math.atan(Math.tan(fov * Math.PI / 360) * Math.pow(1.25 / asp, 0.55)) * 180 / Math.PI);
    camera.fov = fov;
    const above = camera.position.y - height(camera.position.x, camera.position.z);
    camera.near = clamp(above * 0.08, 0.04, 2);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  /* pointer → grass push (only meaningful low over the grass) */
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const plane = new THREE.Plane(new THREE.Vector3(bn[0], bn[1], bn[2]), 0);
  plane.constant = -plane.normal.dot(B);
  const hit = new THREE.Vector3();
  let pushR = 0;
  function updatePush(ptr, dt) {
    const above = camera.position.y - B.y;
    let want = 0;
    if (above < 14 && ptr.lx >= 0) {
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
  placeCamera(0, 0.016, { tx: 0, ty: 0 });
  camera.getWorldDirection(camFwd);
  updateClouds();
  if (renderer.compileAsync && renderer.extensions.has('KHR_parallel_shader_compile')) await renderer.compileAsync(scene, camera);
  else renderer.compile(scene, camera);
  renderer.setRenderTarget(shadowRT);
  renderer.render(shadowScene, shadowCam);
  renderer.setRenderTarget(null);

  const v = new THREE.Vector3();
  return {
    frame(p, dt, ptr) {
      time += dt;
      U.uTime.value = time;
      ptr.speed *= Math.exp(-dt * 1.1);
      boost += (Math.min(1, ptr.speed) - boost) * (1 - Math.exp(-dt * 2.5));
      U.uWindBoost.value = boost;
      cloudTime += dt * (1 + boost * 0.8);
      placeCamera(p, dt, ptr);
      cloudMat.uniforms.uPovHide.value = smooth(0.7, 0.78, p);
      camera.matrixWorld.extractBasis(camRight, camUp, camFwd);
      camFwd.negate();
      updateClouds();
      if (frameNo++ % tier.shadowEvery === 0) {
        renderer.setRenderTarget(shadowRT);
        renderer.render(shadowScene, shadowCam);
        renderer.setRenderTarget(null);
      }
      updatePush(ptr, dt);
      boyU.uBreath.value = Math.sin(time * 1.25);
      skyMat.uniforms.uInvProj.value.copy(camera.projectionMatrixInverse);
      skyMat.uniforms.uCamWorld.value.copy(camera.matrixWorld);
      poU.uPxScale.value = (viewH * dpr) / (2 * Math.tan(camera.fov * Math.PI / 360));
      renderer.render(scene, camera);
      adapt(dt);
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
    renderer, camera, scene,
  };
}

/* ---------- go (last: everything above is initialised by now) ---------- */
const meadowSection = document.getElementById('meadow');
if (meadowSection) boot(meadowSection);
