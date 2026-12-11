/* =====================================================================
   x-world-drive.js — what stands on and beside the road in the world (#world):
   the coral RX-7 (assets/cardrift GLB) that the journey timeline drives, its
   soft contact shadow and dust, the eight milestone signposts, and the trees
   (instanced, procedural) with their ground shadows. Built by x-world.js, which
   owns the renderer, the shared uniforms and the frame loop.
   ===================================================================== */
import { clamp, lerp, mulberry, DRIVE, roadAt, roadH, heightR, signposts } from './x-world-land.js';

const CAR_LEN = 4.2;                                     // metres, bumper to bumper
export const SHADOW_RECT = { x0: -360, z0: -80, x1: 100, z1: 620 };

/* ---------- ground shadows of trees and posts, painted once into a texture the terrain multiplies in ---------- */
export function makeGroundShadows(THREE, trees, signs, sunDir) {
  const R = SHADOW_RECT, W = 640, H = Math.round(W * (R.z1 - R.z0) / (R.x1 - R.x0));
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  const sx = W / (R.x1 - R.x0), sz = H / (R.z1 - R.z0);
  const kx = -sunDir.x / sunDir.y, kz = -sunDir.z / sunDir.y;           // ground offset per metre of height
  const az = Math.atan2(kz * sz, kx * sx);
  const blob = (x, z, r, a, stretch = 1.35) => {
    const px = (x - R.x0) * sx, py = (z - R.z0) * sz, rp = Math.max(1.5, r * sx);
    g.save();
    g.translate(px, py);
    g.rotate(az);
    g.scale(stretch, 1);
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, rp);
    gr.addColorStop(0, `rgba(255,255,255,${a})`);
    gr.addColorStop(0.55, `rgba(255,255,255,${a * 0.82})`);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.beginPath(); g.arc(0, 0, rp, 0, Math.PI * 2); g.fill();
    g.restore();
  };
  for (const t of trees) {
    const ch = t.h * (t.type ? 0.56 : 0.62);
    blob(t.x + kx * ch * 0.5, t.z + kz * ch * 0.5, t.r * 0.5, 0.5, 2.2);          // trunk + lower canopy
    blob(t.x + kx * ch, t.z + kz * ch, t.r * (t.type ? 1.05 : 1.08), 0.86, t.type ? 1.7 : 1.35);
  }
  for (const s of signs) blob(s.x + kx * 1.6, s.z + kz * 1.6, 1.3, 0.55, 1.8);
  const tex = new THREE.CanvasTexture(cv);
  tex.flipY = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return { tex, rect: new THREE.Vector4(R.x0, R.z0, 1 / (R.x1 - R.x0), 1 / (R.z1 - R.z0)) };
}

/* ---------- trees: instanced puffy canopies on short trunks, swaying with the gusts ---------- */
export function buildTrees(THREE, ctx, trees) {
  const { mat, v3, GLSL_COMMON, tierName } = ctx;
  const ws = tierName === 'low' ? 9 : 12, hs = tierName === 'low' ? 6 : 8;
  function treeGeo(trunk, blobs, center) {
    const pos = [], nor = [], part = [], idx = [];
    const add = (geo, partV) => {
      const p = geo.attributes.position, n = geo.attributes.normal, base = pos.length / 3;
      for (let i = 0; i < p.count; i++) {
        pos.push(p.getX(i), p.getY(i), p.getZ(i));
        nor.push(n.getX(i), n.getY(i), n.getZ(i));
        part.push(partV);
      }
      const ix = geo.index.array;
      for (let i = 0; i < ix.length; i++) idx.push(base + ix[i]);
    };
    const tg = new THREE.CylinderGeometry(trunk[0], trunk[1], trunk[2], 7, 1, true);
    tg.translate(0, trunk[2] / 2, 0);
    add(tg, 0);
    for (const [x, y, z, r, sy = 1] of blobs) {
      const sg = new THREE.SphereGeometry(r, ws, hs);
      sg.scale(1, sy, 1);
      sg.translate(x, y, z);
      sg.computeVertexNormals();
      add(sg, 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
    geo.setIndex(idx);
    geo.userData.center = center;
    return geo;
  }
  // unit trees, 1 tall: a round broadleaf and a poplar
  const round = treeGeo([0.035, 0.05, 0.56], [
    [0, 0.64, 0, 0.3], [0.2, 0.58, 0.06, 0.22], [-0.19, 0.6, -0.08, 0.23], [0.04, 0.8, -0.03, 0.2],
    [-0.05, 0.55, 0.19, 0.2], [0.11, 0.53, -0.17, 0.19], [-0.15, 0.73, 0.12, 0.17], [0.16, 0.72, 0.1, 0.15],
  ], 0.64);
  const poplar = treeGeo([0.02, 0.03, 0.34], [
    [0, 0.38, 0, 0.12, 1.7], [0.012, 0.56, -0.01, 0.125, 1.75], [-0.01, 0.73, 0.01, 0.1, 1.8], [0.006, 0.87, 0, 0.06, 1.7],
  ], 0.56);
  const material = mat({
    uniforms: {
      uLeafA: { value: v3('#4f8f2c') }, uLeafB: { value: v3('#77a83a') }, uLeafC: { value: v3('#3f7a34') },
      uBark: { value: v3('#5e4632') },
    },
    vertexShader: GLSL_COMMON + /* glsl */`
      attribute float aPart; attribute vec4 aTree;   // seed, type, canopy centre (unit), unused
      varying vec3 vW; varying vec3 vN; varying vec3 vNc; varying float vPart; varying float vH; varying float vSeed; varying float vSh;
      void main() {
        vec3 base = instanceMatrix[3].xyz;
        float H = length(instanceMatrix[1].xyz);
        vec4 w = instanceMatrix * vec4(position, 1.0);
        float g = gustField(base.xz, uTime);
        float k = aPart * smoothstep(0.25, 1.0, position.y);
        float sway = (0.006 + 0.014 * g) * H * k + sin(uTime * (1.3 + aTree.x) + aTree.x * 40.0) * 0.004 * H * k;
        w.xz += uWind * sway;
        vW = w.xyz;
        mat3 m = mat3(instanceMatrix);
        vN = normalize(m * normal);
        vNc = normalize(m * (position - vec3(0.0, aTree.z, 0.0)) * vec3(1.0, 0.7, 1.0));
        vPart = aPart; vH = position.y; vSeed = aTree.x;
        vSh = cloudShadow(base.xz);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: GLSL_COMMON + /* glsl */`
      uniform vec3 uLeafA, uLeafB, uLeafC, uBark;
      varying vec3 vW; varying vec3 vN; varying vec3 vNc; varying float vPart; varying float vH; varying float vSeed; varying float vSh;
      float hash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
      float vnoise3(vec3 p) {
        vec3 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), u.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), u.x), u.y),
                   mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), u.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), u.x), u.y), u.z);
      }
      void main() {
        float dist = distance(cameraPosition, vW);
        vec3 c;
        if (vPart < 0.5) {
          float ndl = dot(normalize(vN), uSunDir);
          c = uBark * (0.55 + 0.5 * max(ndl, 0.0)) * (0.9 + 0.2 * vnoise3(vW * vec3(6.0, 1.5, 6.0)));
        } else {
          vec3 n = normalize(mix(normalize(vN), normalize(vNc), 0.6));
          float fw = length(fwidth(vW));
          float nz = vnoise3(vW * 0.85 + vSeed * 17.0) * 0.62 + vnoise3(vW * 2.1 - vSeed * 5.0) * 0.38 * (1.0 - smoothstep(0.08, 0.4, fw));
          vec3 leaf = mix(uLeafA, uLeafB, fract(vSeed * 7.31));
          leaf = mix(leaf, uLeafC, step(0.7, fract(vSeed * 3.17)) * 0.6);
          float ndl = dot(n, uSunDir);
          float wrap = clamp(ndl * 0.55 + 0.5 + (nz - 0.5) * 0.55, 0.0, 1.0);
          c = leaf * mix(vec3(0.42, 0.5, 0.58), vec3(1.14, 1.1, 0.92), smoothstep(0.12, 0.92, wrap));
          c *= mix(0.68, 1.0, smoothstep(0.3, 0.75, vH));                 // shade under the crown
          vec3 V = normalize(cameraPosition - vW);
          float rim = pow(1.0 - max(dot(n, V), 0.0), 3.0);
          c += leaf * rim * (0.12 + 0.4 * pow(max(dot(-V, uSunDir), 0.0), 2.0));   // sun through the edge leaves
          c *= 0.9 + 0.2 * nz;
          float g = gustField(vW.xz, uTime);
          c = mix(c, c * vec3(1.08, 1.1, 0.95), g * 0.25);
        }
        c *= shadowTint(vSh);
        c = aerial(c, dist);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const groups = [];
  for (const type of [0, 1]) {
    const list = trees.filter((t) => t.type === type);
    if (!list.length) continue;
    const geo = type ? poplar : round;
    const mesh = new THREE.InstancedMesh(geo, material, list.length);
    const aT = new Float32Array(list.length * 4);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
    list.forEach((t, i) => {
      const half = type ? 0.135 : 0.42;
      const f = clamp(t.r / (half * t.h), 0.75, 1.3);
      q.setFromAxisAngle(Y, t.rot);
      sc.set(t.h * f, t.h * (0.94 + 0.12 * t.seed), t.h * f);
      p.set(t.x, t.y - 0.25, t.z);
      m4.compose(p, q, sc);
      mesh.setMatrixAt(i, m4);
      aT[i * 4] = t.seed; aT[i * 4 + 1] = type; aT[i * 4 + 2] = geo.userData.center; aT[i * 4 + 3] = 0;
    });
    geo.setAttribute('aTree', new THREE.InstancedBufferAttribute(aT, 4));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    groups.push(mesh);
  }
  return groups;
}

/* ---------- milestone signposts: cream boards on timber posts, facing the oncoming car ---------- */
function signTexture(THREE, m, aniso) {
  const W = 512, H = 288;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  g.fillStyle = '#f4ecdc';
  g.fillRect(0, 0, W, H);
  const rnd = mulberry(31 + m.i * 7);
  for (let i = 0; i < 1400; i++) { g.fillStyle = `rgba(80,60,30,${0.02 + rnd() * 0.04})`; g.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 2, 1); }
  g.strokeStyle = '#1b1814';
  g.lineWidth = 5;
  g.strokeRect(16, 16, W - 32, H - 32);
  g.fillStyle = '#c2410c';
  g.font = 'italic 48px "Instrument Serif X", Georgia, serif';
  g.textBaseline = 'alphabetic';
  g.fillText(m.num, 40, 76);
  g.fillStyle = '#5b544b';
  g.font = '600 19px "Archivo X", Arial, sans-serif';
  if ('letterSpacing' in g) g.letterSpacing = '3px';
  const tag = 'MILESTONE';
  g.fillText(tag, W - 40 - g.measureText(tag).width, 70);
  if ('letterSpacing' in g) g.letterSpacing = '-4px';
  g.fillStyle = '#12100e';
  let fs = 148;
  g.font = `800 ${fs}px "Archivo X", Arial, sans-serif`;
  while (g.measureText(m.year).width > W - 80 && fs > 60) { fs -= 6; g.font = `800 ${fs}px "Archivo X", Arial, sans-serif`; }
  g.fillText(m.year, 34, 196);
  if ('letterSpacing' in g) g.letterSpacing = '1.5px';
  g.fillStyle = '#2b2722';
  let ts = 27;
  const title = m.title.toUpperCase();
  g.font = `650 ${ts}px "Archivo X", Arial, sans-serif`;
  while (g.measureText(title).width > W - 80 && ts > 15) { ts -= 1; g.font = `650 ${ts}px "Archivo X", Arial, sans-serif`; }
  g.fillText(title, 40, 246);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = aniso;
  return tex;
}
export function signSpots(n) {
  return signposts(n).map((s) => {
    const a = roadAt(s.u);
    const rx = -a.tz, rz = a.tx;
    const x = a.x + rx * s.v, z = a.z + rz * s.v;
    const nx = -a.tx - rx * 0.42, nz = -a.tz - rz * 0.42;
    return { i: s.i, u: s.u, x, z, y: heightR(x, z), yaw: Math.atan2(nx, nz) };
  });
}
export async function buildSigns(THREE, ctx, spots, milestones) {
  try { if (document.fonts && document.fonts.ready) await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 2500))]); } catch (e) { /* fonts are optional */ }
  const aniso = Math.min(8, ctx.renderer.capabilities.getMaxAnisotropy());
  const wood = new THREE.MeshStandardMaterial({ color: 0x8a6748, roughness: 0.92, metalness: 0 });
  const edge = new THREE.MeshStandardMaterial({ color: 0xe9dfcb, roughness: 0.85, metalness: 0 });
  const postG = new THREE.BoxGeometry(0.13, 2.62, 0.13);
  postG.translate(0, 1.31, 0);
  const boardG = new THREE.BoxGeometry(2.3, 1.29, 0.07);
  const out = [];
  for (const s of spots) {
    const m = milestones[s.i] || { num: String(s.i + 1).padStart(2, '0'), year: '', title: '' };
    const face = new THREE.MeshStandardMaterial({ map: signTexture(THREE, Object.assign({ i: s.i }, m), aniso), roughness: 0.82, metalness: 0 });
    const grp = new THREE.Group();
    for (const px of [-0.86, 0.86]) { const p = new THREE.Mesh(postG, wood); p.position.x = px; grp.add(p); }
    const b = new THREE.Mesh(boardG, [edge, edge, edge, edge, face, wood]);
    b.position.y = 1.92;
    grp.add(b);
    grp.position.set(s.x, s.y - 0.15, s.z);
    grp.rotation.y = s.yaw;
    out.push(grp);
  }
  return out;
}

/* ---------- lights + a sky-gradient environment for the car's paint and glass ---------- */
export function addCarLighting(THREE, scene, renderer, sunDir) {
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.7);
  sun.position.copy(sunDir).multiplyScalar(100);
  scene.add(sun);
  const hemi = new THREE.HemisphereLight(0xd8e9ff, 0x748c48, 0.95);
  scene.add(hemi);
  const env = new THREE.Scene();
  const sph = new THREE.SphereGeometry(50, 48, 24);
  const col = new Float32Array(sph.attributes.position.count * 3);
  const c = new THREE.Color(), t1 = new THREE.Color(), t2 = new THREE.Color();
  for (let i = 0; i < sph.attributes.position.count; i++) {
    const y = sph.attributes.position.getY(i) / 50;
    if (y >= 0) {
      c.setHex(0xd4e8f7).lerp(t1.setHex(0x5b9be8), clamp(y / 0.35, 0, 1)).lerp(t2.setHex(0x2a63c9), clamp((y - 0.3) / 0.7, 0, 1));
    } else {
      c.setHex(0x9fbd6a).lerp(t1.setHex(0x4d7a2e), clamp(-y / 0.25, 0, 1));
    }
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  sph.setAttribute('color', new THREE.BufferAttribute(col, 3));
  env.add(new THREE.Mesh(sph, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const sunBall = new THREE.Mesh(new THREE.SphereGeometry(2.6, 16, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(14, 13, 11) }));
  sunBall.position.copy(sunDir).multiplyScalar(44);
  env.add(sunBall);
  const rnd = mulberry(9);
  for (let i = 0; i < 9; i++) {           // a few bright cloud shapes for the paint to catch
    const a = rnd() * Math.PI * 2, el = 0.12 + rnd() * 0.35;
    const cl = new THREE.Mesh(new THREE.SphereGeometry(5 + rnd() * 5, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.35, 1.38, 1.42) }));
    cl.position.set(Math.cos(a) * 42 * Math.cos(el), 42 * Math.sin(el), Math.sin(a) * 42 * Math.cos(el));
    cl.scale.set(1.8, 0.7, 1.8);
    env.add(cl);
  }
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(env, 0.02);
  pm.dispose();
  scene.environment = rt.texture;
  return { sun, hemi };
}

/* ---------- the car ---------- */
export async function loadCar(THREE, ctx) {
  const { scene, mat, GLSL_COMMON } = ctx;
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const gltf = await new GLTFLoader().loadAsync('assets/cardrift/mazda_rx7_stylised.glb');
  const root = gltf.scene;
  const drop = [];
  root.traverse((o) => { if (o.isMesh && (/floor/i.test(o.name) || /floor/i.test((o.material && o.material.name) || ''))) drop.push(o); });
  drop.forEach((o) => o.parent && o.parent.remove(o));
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
  const s = CAR_LEN / size.z;
  const body = new THREE.Group();
  body.add(root);
  body.scale.setScalar(s);
  body.position.set(-ctr.x * s, -box.min.y * s + 0.02, -ctr.z * s);
  const car = new THREE.Group();          // origin on the road between the wheels, nose toward -z
  car.add(body);
  car.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = false;
    const ms = Array.isArray(o.material) ? o.material : [o.material];
    ms.forEach((m) => { if (m && 'envMapIntensity' in m) m.envMapIntensity = 0.8; });
  });
  // wheels: regroup each wheel's meshes under a pivot on its axle so they can roll
  const groups = {};
  root.traverse((o) => {
    if (!o.isMesh) return;
    const m = /^(Cylinder_(?:7|6|5|1_2))_/.exec(o.name);
    if (m) (groups[m[1]] || (groups[m[1]] = [])).push(o);
  });
  const wheels = [];
  for (const k of Object.keys(groups)) {
    const meshes = groups[k];
    const tyre = meshes.filter((m) => /5/.test((m.material && m.material.name) || ''));
    const bb = new THREE.Box3();
    (tyre.length ? tyre : meshes).forEach((m) => bb.expandByObject(m));
    const c = bb.getCenter(new THREE.Vector3());
    const pivot = new THREE.Group();
    pivot.position.copy(c);
    car.add(pivot);
    pivot.updateMatrixWorld(true);
    meshes.forEach((m) => pivot.attach(m));
    wheels.push({ pivot, r: Math.max(0.12, (bb.max.y - bb.min.y) / 2) });
  }
  // soft contact shadow (blurred rounded rectangle), laid on the road
  const sc = document.createElement('canvas');
  sc.width = 128; sc.height = 256;
  const sg = sc.getContext('2d');
  sg.shadowColor = 'rgba(255,255,255,1)';
  sg.shadowBlur = 22;
  sg.shadowOffsetX = 1000;
  sg.fillStyle = '#fff';
  const rr = (x, y, w, h, r) => { sg.beginPath(); sg.moveTo(x + r, y); sg.arcTo(x + w, y, x + w, y + h, r); sg.arcTo(x + w, y + h, x, y + h, r); sg.arcTo(x, y + h, x, y, r); sg.arcTo(x, y, x + w, y, r); sg.closePath(); sg.fill(); };
  rr(-1000 + 30, 34, 68, 188, 26);
  const shTex = new THREE.CanvasTexture(sc);
  shTex.colorSpace = THREE.NoColorSpace;
  const shGeo = new THREE.PlaneGeometry(2.9, 5.6);
  shGeo.rotateX(-Math.PI / 2);
  const shadow = new THREE.Mesh(shGeo, new THREE.MeshBasicMaterial({ map: shTex, color: 0x000000, transparent: true, opacity: 0.62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
  shadow.renderOrder = 2;
  scene.add(car, shadow);

  // dust kicked up from the rear wheels when the car moves fast
  const DN = 90;
  const dGeo = new THREE.BufferGeometry();
  const dPos = new Float32Array(DN * 3), dDat = new Float32Array(DN * 2);
  dGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3).setUsage(THREE.DynamicDrawUsage));
  dGeo.setAttribute('aDat', new THREE.BufferAttribute(dDat, 2).setUsage(THREE.DynamicDrawUsage));
  const dustU = { uPxScale: { value: 800 } };
  const dust = new THREE.Points(dGeo, mat({
    uniforms: dustU,
    vertexShader: GLSL_COMMON + /* glsl */`
      attribute vec2 aDat;  // age 0..1 (>=1 dead), size
      uniform float uPxScale;
      varying float vA;
      void main() {
        vec4 mv = viewMatrix * vec4(position, 1.0);
        float dep = max(-mv.z, 0.1);
        float alive = step(aDat.x, 0.999);
        vA = alive * smoothstep(0.0, 0.12, aDat.x) * (1.0 - smoothstep(0.35, 1.0, aDat.x)) * 0.17 * smoothstep(1.0, 4.0, dep);
        gl_PointSize = alive * clamp(aDat.y * uPxScale / dep, 1.0, 220.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      varying float vA;
      void main() {
        vec2 c = gl_PointCoord * 2.0 - 1.0;
        float d = dot(c, c);
        if (d > 1.0) discard;
        float a = (1.0 - d) * (1.0 - d) * vA;
        gl_FragColor = vec4(vec3(0.9, 0.84, 0.72) * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  }));
  dust.frustumCulled = false;
  dust.renderOrder = 4;
  scene.add(dust);
  const parts = Array.from({ length: DN }, () => ({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, age: 1, life: 1, size: 1 }));
  for (let i = 0; i < DN; i++) dDat[i * 2] = 1;
  let emitAcc = 0;
  const rnd = mulberry(4);

  const st = { u: DRIVE.uStart, speed: 0, roll: 0, pos: new THREE.Vector3(), fwd: new THREE.Vector3(0, 0, -1), right: new THREE.Vector3(1, 0, 0), flatFwd: new THREE.Vector3(0, 0, -1) };
  const A = {}, Bq = {}, up = new THREE.Vector3(), back = new THREE.Vector3(), m4 = new THREE.Matrix4(), tmp = new THREE.Vector3();
  let first = true;
  function place(u, dt, time) {
    const du = first ? 0 : u - st.u;
    first = false;
    st.u = u;
    roadAt(u, A);
    const rx = -A.tz, rz = A.tx;
    const x = A.x + rx * DRIVE.lane, z = A.z + rz * DRIVE.lane;
    const hf = roadH(u + 1.3), hb = roadH(u - 1.3);
    const v = dt > 0 ? du / dt : 0;
    st.speed += (v - st.speed) * (1 - Math.exp(-dt * 5));
    roadAt(u + 5, Bq);
    const curv = (A.tz * Bq.tx - A.tx * Bq.tz) / 5;
    st.roll += (clamp(-curv * st.speed * st.speed * 0.02, -0.05, 0.05) - st.roll) * (1 - Math.exp(-dt * 3));
    st.fwd.set(A.tx, (hf - hb) / 2.6, A.tz).normalize();
    st.flatFwd.set(A.tx, 0, A.tz);
    up.set(0, 1, 0);
    st.right.crossVectors(st.fwd, up).normalize();
    up.crossVectors(st.right, st.fwd).normalize();
    back.copy(st.fwd).negate();
    m4.makeBasis(st.right, up, back);
    car.quaternion.setFromRotationMatrix(m4);
    car.rotateZ(st.roll);
    const sp = Math.min(1, Math.abs(st.speed) / 12);
    const bob = Math.sin(time * 7.3) * 0.008 * sp + Math.sin(time * 33) * 0.0025;
    st.pos.set(x, (hf + hb) / 2, z);
    car.position.set(x, st.pos.y + bob, z);
    for (const w of wheels) w.pivot.rotation.x -= du / w.r;
    shadow.position.set(x + 0.22, st.pos.y + 0.03, z + 0.18);
    shadow.quaternion.copy(car.quaternion);
    // dust
    emitAcc += dt * Math.min(24, Math.max(0, Math.abs(st.speed) - 6)) * 1.1;
    while (emitAcc > 1) {
      emitAcc -= 1;
      const p = parts.find((q) => q.age >= 1);
      if (!p) break;
      const side = rnd() < 0.5 ? -1 : 1;
      tmp.copy(st.right).multiplyScalar(side * 0.85).addScaledVector(back, 1.5);
      p.x = x + tmp.x; p.z = z + tmp.z; p.y = st.pos.y + 0.25;
      p.vx = back.x * 1.2 + st.right.x * side * (0.3 + rnd() * 0.6) + (rnd() - 0.5) * 0.4;
      p.vz = back.z * 1.2 + st.right.z * side * (0.3 + rnd() * 0.6) + (rnd() - 0.5) * 0.4;
      p.vy = 0.35 + rnd() * 0.5;
      p.age = 0; p.life = 1.6 + rnd() * 1.4; p.size = 0.7 + rnd() * 0.7;
    }
  }
  function tick(dt, wind, pxScale) {
    dustU.uPxScale.value = pxScale;
    for (let i = 0; i < DN; i++) {
      const p = parts[i];
      if (p.age < 1) {
        p.age += dt / p.life;
        p.x += (p.vx + wind.x * 1.4) * dt; p.z += (p.vz + wind.y * 1.4) * dt; p.y += p.vy * dt;
        p.vx *= Math.exp(-dt * 1.5); p.vz *= Math.exp(-dt * 1.5); p.vy *= Math.exp(-dt * 0.8);
      }
      dPos[i * 3] = p.x; dPos[i * 3 + 1] = p.y; dPos[i * 3 + 2] = p.z;
      dDat[i * 2] = Math.min(1, p.age); dDat[i * 2 + 1] = p.size * (1 + Math.min(1, p.age) * 2.2);
    }
    dGeo.attributes.position.needsUpdate = true;
    dGeo.attributes.aDat.needsUpdate = true;
  }
  return { car, shadow, dust, wheels, st, place, tick, length: CAR_LEN };
}
