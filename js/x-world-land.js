/* =====================================================================
   x-world-land.js — the ground of the world (#world): terrain height, the country
   road that winds down from the far hills to the boy's lookout, and where the
   trees and milestone signposts stand. Pure maths, no three.js, so it can be
   reasoned about (and ported to the design scripts) on its own.
   Units are metres. The boy lies at the origin, head uphill toward +z, gazing
   toward -z; the road arrives from the north-west and ends ~25 m behind him.
   ===================================================================== */

export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const nextTask = () => new Promise((r) => setTimeout(r, 0));

/* ---------- world layout ---------- */
export const SUN = [0.551, 0.702, 0.451];       // behind-right of the boy's view: clouds lit on their faces
export const WIND = [1, 0];                       // left → right in the boy's view
export const BOY = { yaw: -0.14, len: 1.41 };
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
export function vnoise2(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}
/** the natural ground (no road) */
export function height(x, z) {
  let h = 0;
  for (let i = 0; i < BUMPS.length; i++) {
    const b = BUMPS[i], dx = x - b[0], dz = z - b[1];
    h += b[3] * Math.exp(-(dx * dx + dz * dz) / (2 * b[2] * b[2]));
  }
  h += (vnoise2(x / 520 + 3.1, z / 520 - 1.7) - 0.5) * 22;
  h += (vnoise2(x / 190 - 5.3, z / 190 + 2.2) - 0.5) * 6;
  return h;
}
export function normalAt(x, z, e) {
  const hx = (height(x + e, z) - height(x - e, z)) / (2 * e);
  const hz = (height(x, z + e) - height(x, z - e)) / (2 * e);
  const l = Math.hypot(hx, 1, hz);
  return [-hx / l, 1 / l, -hz / l];
}

/* =====================================================================
   the road: a centripetal Catmull-Rom through hand-placed points, resampled
   every ~1 m. Graded flat across its width inside the fine terrain patch.
   ===================================================================== */
const ROAD_PTS = [[-560, 1180], [-420, 920], [-330, 720], [-270, 580], [-200, 470], [-130, 405], [-70, 355],
  [-38, 295], [-58, 228], [-96, 165], [-88, 100], [-52, 48], [-16, 20]];
export const ROAD_HW = 3.5;                         // half width of the asphalt
// the fine terrain patch (2.5 m grid, graded road) — everything the camera sees up close
export const PATCH = { x0: -300, x1: 40, z0: -20, z1: 560, step: 2.5 };

export const ROAD = (() => {
  const P = ROAD_PTS.slice();
  const n = P.length;
  P.unshift([2 * P[0][0] - P[1][0], 2 * P[0][1] - P[1][1]]);
  P.push([2 * P[n][0] - P[n - 1][0], 2 * P[n][1] - P[n - 1][1]]);
  const dense = [];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  for (let i = 1; i < P.length - 2; i++) {
    const p0 = P[i - 1], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2];
    const t0 = 0, t1 = t0 + Math.sqrt(dist(p0, p1)), t2 = t1 + Math.sqrt(dist(p1, p2)), t3 = t2 + Math.sqrt(dist(p2, p3));
    for (let k = 0; k < 240; k++) {
      const t = t1 + (t2 - t1) * k / 240;
      const pt = [0, 0];
      for (let c = 0; c < 2; c++) {
        const A1 = (t1 - t) / (t1 - t0) * p0[c] + (t - t0) / (t1 - t0) * p1[c];
        const A2 = (t2 - t) / (t2 - t1) * p1[c] + (t - t1) / (t2 - t1) * p2[c];
        const A3 = (t3 - t) / (t3 - t2) * p2[c] + (t - t2) / (t3 - t2) * p3[c];
        const B1 = (t2 - t) / (t2 - t0) * A1 + (t - t0) / (t2 - t0) * A2;
        const B2 = (t3 - t) / (t3 - t1) * A2 + (t - t1) / (t3 - t1) * A3;
        pt[c] = (t2 - t) / (t2 - t1) * B1 + (t - t1) / (t2 - t1) * B2;
      }
      dense.push(pt);
    }
  }
  dense.push(P[P.length - 2]);
  const cum = new Float64Array(dense.length);
  for (let i = 1; i < dense.length; i++) cum[i] = cum[i - 1] + dist(dense[i], dense[i - 1]);
  const L = cum[cum.length - 1];
  const M = Math.round(L);              // samples 0..M, du ≈ 1 m
  const du = L / M;
  const X = new Float64Array(M + 1), Z = new Float64Array(M + 1);
  let j = 0;
  for (let i = 0; i <= M; i++) {
    const s = i * du;
    while (j < cum.length - 2 && cum[j + 1] < s) j++;
    const f = clamp((s - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]), 0, 1);
    X[i] = lerp(dense[j][0], dense[j + 1][0], f);
    Z[i] = lerp(dense[j][1], dense[j + 1][1], f);
  }
  const TX = new Float64Array(M + 1), TZ = new Float64Array(M + 1);
  for (let i = 0; i <= M; i++) {
    const a = Math.max(0, i - 1), b = Math.min(M, i + 1);
    const tx = X[b] - X[a], tz = Z[b] - Z[a], l = Math.hypot(tx, tz) || 1;
    TX[i] = tx / l; TZ[i] = tz / l;
  }
  // centre-line height: the ground, smoothed, levelling off into the lookout at the end
  const raw = new Float64Array(M + 1);
  for (let i = 0; i <= M; i++) raw[i] = height(X[i], Z[i]);
  const H = new Float64Array(M + 1);
  const R = 9;
  for (let i = 0; i <= M; i++) {
    let s = 0, w = 0;
    for (let k = -R; k <= R; k++) { const q = clamp(i + k, 0, M), g = Math.exp(-(k * k) / (2 * 16)); s += raw[q] * g; w += g; }
    H[i] = s / w;
  }
  let endH = 0, en = 0;
  for (let i = M - 12; i <= M; i++) { endH += H[i]; en++; }
  endH /= en;
  for (let i = 0; i <= M; i++) H[i] = lerp(H[i], endH, smooth(L - 26, L - 8, i * du));
  return { X, Z, TX, TZ, H, L, M, du };
})();

/* ---- spatial grid over the samples for nearest-point queries ---- */
const CELL = 12;
const GX0 = Math.min(...ROAD.X) - 60, GZ0 = Math.min(...ROAD.Z) - 60;
const GW = Math.ceil((Math.max(...ROAD.X) + 60 - GX0) / CELL), GH = Math.ceil((Math.max(...ROAD.Z) + 60 - GZ0) / CELL);
const cells = new Array(GW * GH);
for (let i = 0; i <= ROAD.M; i++) {
  const cx = Math.floor((ROAD.X[i] - GX0) / CELL), cz = Math.floor((ROAD.Z[i] - GZ0) / CELL);
  const k = cz * GW + cx;
  (cells[k] || (cells[k] = [])).push(i);
}

const QR = { u: 0, d: 0, dist: 0 };
/** nearest point on the road within maxD: {u, d (signed, + = right of travel), dist} or null. Reuses one object. */
export function roadQuery(x, z, maxD = 24) {
  const { X, Z, M, du } = ROAD;
  const cx = Math.floor((x - GX0) / CELL), cz = Math.floor((z - GZ0) / CELL);
  const r = Math.ceil(maxD / CELL);
  let best = -1, bd = maxD * maxD;
  for (let j = cz - r; j <= cz + r; j++) {
    if (j < 0 || j >= GH) continue;
    for (let i = cx - r; i <= cx + r; i++) {
      if (i < 0 || i >= GW) continue;
      const list = cells[j * GW + i];
      if (!list) continue;
      for (let q = 0; q < list.length; q++) {
        const k = list[q], dx = x - X[k], dz = z - Z[k], d2 = dx * dx + dz * dz;
        if (d2 < bd) { bd = d2; best = k; }
      }
    }
  }
  if (best < 0) return null;
  let u = best * du, px = X[best], pz = Z[best], dm = Math.sqrt(bd);
  for (let a = best - 1; a <= best; a++) {
    const b = a + 1;
    if (a < 0 || b > M) continue;
    const ex = X[b] - X[a], ez = Z[b] - Z[a], l2 = ex * ex + ez * ez;
    const t = clamp(((x - X[a]) * ex + (z - Z[a]) * ez) / l2, 0, 1);
    const qx = X[a] + ex * t, qz = Z[a] + ez * t, dd = Math.hypot(x - qx, z - qz);
    if (dd < dm) { dm = dd; u = (a + t) * du; px = qx; pz = qz; }
  }
  const f = Math.min(M, Math.round(u / du));
  QR.u = u;
  QR.d = (x - px) * -ROAD.TZ[f] + (z - pz) * ROAD.TX[f];
  QR.dist = dm;
  return QR;
}
/** centre-line height at u */
export function roadH(u) {
  const f = clamp(u / ROAD.du, 0, ROAD.M), i = Math.min(ROAD.M - 1, Math.floor(f));
  return lerp(ROAD.H[i], ROAD.H[i + 1], f - i);
}
/** point + heading on the centre line: out = {x, z, tx, tz} */
export function roadAt(u, out = {}) {
  const f = clamp(u / ROAD.du, 0, ROAD.M), i = Math.min(ROAD.M - 1, Math.floor(f)), t = f - i;
  out.x = lerp(ROAD.X[i], ROAD.X[i + 1], t);
  out.z = lerp(ROAD.Z[i], ROAD.Z[i + 1], t);
  const tx = lerp(ROAD.TX[i], ROAD.TX[i + 1], t), tz = lerp(ROAD.TZ[i], ROAD.TZ[i + 1], t), l = Math.hypot(tx, tz) || 1;
  out.tx = tx / l; out.tz = tz / l;
  return out;
}
const patchFade = (x, z) => smooth(0, 34, Math.min(x - PATCH.x0, PATCH.x1 - x, z - PATCH.z0, PATCH.z1 - z));
/** how much of the road's cut + fill applies at a distance from the centre line (0..1) */
export const gradeWeight = (dist) => 1 - smooth(ROAD_HW + 0.8, ROAD_HW + 7.5, dist);
/** the ground as built: the natural terrain with the road graded flat across its width */
export function heightR(x, z) {
  const h = height(x, z);
  const q = roadQuery(x, z, 12);
  if (!q) return h;
  const w = gradeWeight(q.dist) * patchFade(x, z);
  return w > 0 ? h + (roadH(q.u) - h) * w : h;
}
export function normalR(x, z, e) {
  const hx = (heightR(x + e, z) - heightR(x - e, z)) / (2 * e);
  const hz = (heightR(x, z + e) - heightR(x, z - e)) / (2 * e);
  const l = Math.hypot(hx, 1, hz);
  return [-hx / l, 1 / l, -hz / l];
}

/* ---- the drive: the last stretch of road, scrolled through by the journey timeline ---- */
export const DRIVE = { uPark: ROAD.L - 7.5, length: 330, lane: -1.75 };   // keep left
DRIVE.uStart = DRIVE.uPark - DRIVE.length;
/** milestone signposts: one per card, passed as that card's stretch ends; the last stands at the lookout */
export function signposts(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const last = i === n - 1;
    const u = last ? DRIVE.uPark + 2.5 : DRIVE.uStart + DRIVE.length * ((i + 0.78) / n);
    out.push({ i, u, v: last ? 5.9 : 5.7 });
  }
  return out;
}

/* ---- trees: clusters in the valley, poplars along the road, a few loners; never in the boy's view ---- */
export function placeTrees(count) {
  const rnd = mulberry(77);
  const P = DRIVE.uPark, park = roadAt(P);
  const out = [];
  const ok = (x, z, minRoad) => {
    if (Math.hypot(x, z) < 44) return false;                                 // keep his clearing open
    if (Math.hypot(x - park.x, z - park.z) < 30) return false;               // and the lookout
    if (z < 40) { const a = Math.abs(Math.atan2(x, -z)); if (a < 1.15) return false; }  // nothing in his sky view
    const q = roadQuery(x, z, minRoad + 2);
    if (q && q.dist < minRoad) return false;
    return out.every((t) => Math.hypot(t.x - x, t.z - z) > (t.r + 2.2) * 1.6);
  };
  const add = (x, z, type, s) => {
    const r = type ? 1.7 + rnd() * 0.5 : 3.2 + rnd() * 1.4;
    const h = type ? 9.5 + rnd() * 4 : 6.5 + rnd() * 3.5;
    out.push({ x, z, y: heightR(x, z), type, r: r * s, h: h * s, rot: rnd() * TAU, seed: rnd() });
  };
  // poplars in loose rows along the road
  for (let u = ROAD.L - 640; u < ROAD.L - 40 && out.length < count * 0.35; u += 26 + rnd() * 30) {
    if (rnd() < 0.3) continue;
    const a = roadAt(u), side = rnd() < 0.5 ? -1 : 1, off = side * (15 + rnd() * 5);
    const x = a.x - a.tz * off, z = a.z + a.tx * off;
    if (ok(x, z, 14)) add(x, z, 1, 0.9 + rnd() * 0.25);
  }
  // clusters
  const CL = [[-150, 300, 40], [-10, 235, 34], [-150, 185, 30], [35, 120, 26], [-185, 430, 42], [-55, 455, 36], [-262, 360, 44],
    [30, 330, 34], [-130, 80, 26], [-215, 230, 36], [62, 205, 26], [-290, 505, 40], [-5, 405, 30], [-240, 120, 40], [-90, 520, 44]];
  for (const [cx, cz, cr] of CL) {
    const n = 3 + Math.floor(rnd() * 6);
    for (let k = 0, g = 0; k < n && g < 40 && out.length < count; g++) {
      const a = rnd() * TAU, rr = cr * Math.sqrt(rnd());
      const x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr;
      if (!ok(x, z, 15)) continue;
      add(x, z, rnd() < 0.18 ? 1 : 0, 0.85 + rnd() * 0.4); k++;
    }
  }
  // loners scattered over the patch and a little beyond
  for (let g = 0; g < 600 && out.length < count; g++) {
    const x = PATCH.x0 - 120 + rnd() * (PATCH.x1 - PATCH.x0 + 220), z = PATCH.z0 + 30 + rnd() * (PATCH.z1 - PATCH.z0 + 260);
    if (vnoise2(x * 0.012 + 3, z * 0.012 - 8) < 0.5) continue;              // woods come and go in drifts
    if (!ok(x, z, 16)) continue;
    add(x, z, rnd() < 0.22 ? 1 : 0, 0.8 + rnd() * 0.5);
  }
  return out;
}
