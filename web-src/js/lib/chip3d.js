// Hero chip (v8): a real three.js object. A rounded-square frosted glass block (MeshPhysicalMaterial: transmission, thickness,
// IOR 1.31, clearcoat) carrying the v5 faceted P on an ink die, 28 metal pins on four sides, ice-blue circuit traces that leave
// the pins across a porcelain disc, and pulses running outward. Everything animated is a pure function of the state object S,
// so scroll can scrub it both ways: S.reveal (frost grows from the edges to the centre), S.trace, S.die, S.glow (the P facet lights
// last), then the spend story: S.wave (one pulse out), S.crack/S.fade (the used key facet), S.next (the next key frosts in), S.cam.
// Render loop: 30 fps cap, paused off-screen and when the tab is hidden, pixel ratio <= 1.5. A still is rendered from the same scene.
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, InstancedMesh, Object3D, Color, Vector2, Shape, ExtrudeGeometry, CylinderGeometry,
  BoxGeometry, PlaneGeometry, BufferGeometry, BufferAttribute, Float32BufferAttribute, MeshStandardMaterial, MeshPhysicalMaterial,
  MeshBasicMaterial, ShaderMaterial, SpriteMaterial, Sprite, Points, DirectionalLight, CanvasTexture, SRGBColorSpace, PMREMGenerator,
  NeutralToneMapping, AdditiveBlending, DoubleSide,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const FPS_CAP = 30, MAX_DPR = 1.5;
const CHIP = { w: 2.9, h: 0.38, r: 0.22 }, HALF = CHIP.w / 2, DISC_R = 5.7;
const PINS = 7, PITCH = 0.36, PIN_LEN = 0.3, TRACE_Y = 0.012;
const ICE = 0x3d9be0, ICE_LIGHT = 0x7cc4f2, ICE_DEEP = 0x1f78d1, INK = 0x14181d;

// the v5 logo, 32-unit grid: [points, colour, relief height]. Facet 4 is the ice facet (the lit "next key" node).
const P_FACETS = [
  [[9, 6], [11.6, 7.9], [11.6, 26], [9, 26], 0xffffff, 0.05],
  [[11.6, 7.9], [14, 9.6], [14, 26], [11.6, 26], 0xd3dce5, 0.034],
  [[9, 6], [21, 6], [17.6, 9.6], [14, 9.6], [11.6, 7.9], 0xffffff, 0.05],
  [[21, 6], [26, 11.6], [19.2, 11.6], [17.6, 9.6], 0xd3dce5, 0.034],
  [[26, 11.6], [21, 18.6], [17.6, 14.4], [19.2, 11.6], ICE_LIGHT, 0.042],
  [[21, 18.6], [14, 18.6], [14, 14.4], [17.6, 14.4], 0xa7b6c4, 0.03],
];
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const ease = (t) => 1 - (1 - t) ** 3;
const mulberry = (a) => () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// ------------------------------------------------------------------ traces: from every pin tip outward, a straight run, a 45 degree fan, a straight finish
function buildTraces() {
  const rnd = mulberry(8), out = [];
  for (const [dx, dz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
    const run1 = 0.32 + rnd() * 0.2;
    for (let i = 0; i < PINS; i++) {
      const u = (i - (PINS - 1) / 2) * PITCH, lx = dz ? 1 : 0, lz = dx ? 1 : 0;
      const reach = HALF + PIN_LEN, shift = u * 0.9, end = 3.75 + rnd() * 1.0;
      const run2 = Math.max(0.3, end - reach - run1 - Math.abs(shift));
      const at = (ax, lat) => [dx * ax + lx * lat, dz * ax + lz * lat];
      const pts = [at(reach, u), at(reach + run1, u), at(reach + run1 + Math.abs(shift), u + shift), at(reach + run1 + Math.abs(shift) + run2, u + shift)];
      if (Math.abs(shift) < 0.05) pts.splice(1, 2);
      let d = 0;
      out.push(pts.map((p, k) => { if (k) d += Math.hypot(p[0] - pts[k - 1][0], p[1] - pts[k - 1][1]); return { x: p[0], z: p[1], d }; }));
    }
  }
  return out;
}
const traceLen = (t) => t[t.length - 1].d;
const traceAt = (t, d) => {
  for (let k = 1; k < t.length; k++) if (d <= t[k].d) { const f = (d - t[k - 1].d) / (t[k].d - t[k - 1].d || 1); return [t[k - 1].x + (t[k].x - t[k - 1].x) * f, t[k - 1].z + (t[k].z - t[k - 1].z) * f]; }
  return [t.at(-1).x, t.at(-1).z];
};

function ribbonGeometry(traces) {
  const pos = [], dist = [], idx = [], W = 0.017;
  const quad = (ax, az, bx, bz, da, db, ext) => {
    let dx = bx - ax, dz = bz - az; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const ex = dx * ext, ez = dz * ext, nx = -dz * W, nz = dx * W, o = pos.length / 3;
    const v = [[ax - ex + nx, az - ez + nz, da], [ax - ex - nx, az - ez - nz, da], [bx + ex - nx, bz + ez - nz, db], [bx + ex + nx, bz + ez + nz, db]];
    for (const [x, z, d] of v) { pos.push(x, TRACE_Y, z); dist.push(d); }
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  };
  const dot = (x, z, d, r) => {
    const o = pos.length / 3; pos.push(x, TRACE_Y, z); dist.push(d);
    for (let k = 0; k < 14; k++) { const a = (k / 14) * Math.PI * 2; pos.push(x + Math.cos(a) * r, TRACE_Y, z + Math.sin(a) * r); dist.push(d); }
    for (let k = 0; k < 14; k++) idx.push(o, o + 1 + k, o + 1 + ((k + 1) % 14));
  };
  for (const t of traces) {
    for (let k = 1; k < t.length; k++) quad(t[k - 1].x, t[k - 1].z, t[k].x, t[k].z, t[k - 1].d, t[k].d, W * 0.5);
    dot(t[0].x, t[0].z, 0, 0.045);
    dot(t.at(-1).x, t.at(-1).z, traceLen(t), 0.062);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("aD", new Float32BufferAttribute(dist, 1));
  g.setIndex(idx);
  return g;
}

// ------------------------------------------------------------------ small textures
function discTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 1024;
  const x = c.getContext("2d"), g = x.createRadialGradient(512, 470, 40, 512, 512, 512);
  g.addColorStop(0, "#f3f6f9"); g.addColorStop(0.7, "#e6ebf0"); g.addColorStop(1, "#d5dce4");
  x.fillStyle = g; x.fillRect(0, 0, 1024, 1024);
  x.strokeStyle = "rgba(61,155,224,.10)"; x.lineWidth = 2;
  for (const r of [0.34, 0.5, 0.67, 0.84]) { x.beginPath(); x.arc(512, 512, r * 512, 0, 6.2832); x.stroke(); }
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; t.anisotropy = 4; return t;
}
function substrateTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 512;
  const x = c.getContext("2d"); x.fillStyle = "#dfe8f1"; x.fillRect(0, 0, 512, 512);
  const r = mulberry(5); x.lineWidth = 3; x.lineCap = "round";
  for (let k = 0; k < 46; k++) {
    const hor = r() > 0.5, a = 30 + r() * 450, b = 30 + r() * 300, len = 40 + r() * 190;
    x.strokeStyle = r() > 0.7 ? "#3d9be0" : "#9fb8d0"; x.beginPath();
    if (hor) { x.moveTo(a, b); x.lineTo(a + len, b); x.lineTo(a + len + 30, b + 30); } else { x.moveTo(b, a); x.lineTo(b, a + len); x.lineTo(b + 30, a + len + 30); }
    x.stroke(); x.fillStyle = "#3d9be0"; x.beginPath(); x.arc(hor ? a : b, hor ? b : a, 5, 0, 6.2832); x.fill();
  }
  x.strokeStyle = "#7fa6c9"; x.lineWidth = 6; x.strokeRect(34, 34, 444, 444);
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; t.anisotropy = 4; return t;
}
function blobTexture(rgb, a) {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const x = c.getContext("2d"), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, `rgba(${rgb},${a})`); g.addColorStop(0.55, `rgba(${rgb},${a * 0.4})`); g.addColorStop(1, `rgba(${rgb},0)`);
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; return t;
}

// ------------------------------------------------------------------ the glass: MeshPhysicalMaterial plus a frost-front dissolve and a light sweep
const NOISE = `float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}`;
function glassMaterial(U) {
  const m = new MeshPhysicalMaterial({
    color: 0xf4faff, metalness: 0, roughness: 0.18, transmission: 1, thickness: 1.1, ior: 1.31, clearcoat: 1, clearcoatRoughness: 0.08,
    attenuationColor: new Color(0xcfe5f7), attenuationDistance: 2.2, specularIntensity: 1, envMapIntensity: 1.5,
  });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uReveal: U.reveal, uSweep: U.sweep });
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vOP;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvOP = position;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vOP; uniform float uReveal; uniform float uSweep;\n${NOISE}`)
      .replace("#include <clipping_planes_fragment>", `#include <clipping_planes_fragment>
        float fm = max(abs(vOP.x), abs(vOP.z)) / ${HALF.toFixed(3)};
        float fk = 1.0 - fm;
        float fn = vn(vOP.xz * 7.0 + vOP.y * 3.0) * 0.55 + vn(vOP.xz * 19.0) * 0.3;
        float ff = uReveal * 1.32 - 0.14;
        if (uReveal < 0.999 && fk + fn * 0.22 > ff) discard;
        float fband = (1.0 - smoothstep(0.0, 0.16, ff - (fk + fn * 0.22))) * step(uReveal, 0.999) * smoothstep(0.0, 0.1, uReveal);`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        float topM = smoothstep(0.08, 0.17, vOP.y);
        float sw = exp(-pow((vOP.x * 0.8 + vOP.z * 0.6 - uSweep) * 1.9, 2.0));
        totalEmissiveRadiance += vec3(0.62, 0.80, 1.0) * (fband * 0.9 + sw * topM * 0.30 + smoothstep(0.84, 1.0, fm) * 0.07);`);
  };
  return m;
}

// ------------------------------------------------------------------ public API
export function createChip(canvas, { still = false } = {}) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance", preserveDrawingBuffer: still });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  if ("transmissionResolutionScale" in renderer) renderer.transmissionResolutionScale = 0.6;
  const scene = new Scene();
  const pm = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  scene.environment = pm.fromScene(room, 0.04).texture;
  scene.environmentIntensity = 0.95;
  room.dispose(); pm.dispose();

  const camera = new PerspectiveCamera(27, 1.6, 0.1, 60);
  const key = new DirectionalLight(0xe4f0ff, 2.1); key.position.set(-4, 7, 5); scene.add(key);
  const rim = new DirectionalLight(0x9fd2ff, 1.2); rim.position.set(5, 3, -5); scene.add(rim);

  // shared state, uniforms and the S object the page animates
  const U = { reveal: { value: 0 }, sweep: { value: -3 } };
  const S = { reveal: 0, pins: 0, trace: 0, die: 0, glow: 0, wave: -9, crack: 0, fade: 0, next: 0, cam: 0, tiltX: 0, tiltY: 0, time: 0, sweepAt: 0, boost: 0 };

  const rig = new Group(); scene.add(rig);

  // disc and contact shadow
  const discTex = discTexture();
  const disc = new Mesh(new CylinderGeometry(DISC_R, DISC_R, 0.12, 128), [
    new MeshStandardMaterial({ color: 0xdfe4ea, roughness: 0.6 }),
    new MeshStandardMaterial({ map: discTex, roughness: 0.5, metalness: 0 }),
    new MeshStandardMaterial({ color: 0xd9e0e7 }),
  ]);
  disc.position.y = -0.06; rig.add(disc);
  const shadow = new Mesh(new PlaneGeometry(5.6, 5.6), new MeshBasicMaterial({ map: blobTexture("20,34,52", 0.34), transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.set(0.28, 0.004, 0.2); rig.add(shadow);

  // traces
  const traces = buildTraces(), maxLen = Math.max(...traces.map(traceLen));
  const ribbon = new ShaderMaterial({
    transparent: true, depthWrite: false, side: DoubleSide,
    uniforms: { uGrow: { value: 0 }, uWave: { value: -9 }, uLen: { value: maxLen }, uBase: { value: 0.5 }, uIce: { value: new Color(ICE) }, uDeep: { value: new Color(ICE_DEEP) } },
    vertexShader: "attribute float aD; varying float vD; void main(){ vD = aD; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `varying float vD; uniform float uGrow, uWave, uLen, uBase; uniform vec3 uIce, uDeep;
      void main(){
        float g = uGrow * (uLen + 0.8);
        float vis = 1.0 - smoothstep(g - 0.45, g, vD);
        float wave = exp(-pow((vD - uWave) * 1.25, 2.0));
        float head = exp(-pow((vD - g) * 2.6, 2.0)) * step(uGrow, 0.999);
        vec3 col = mix(uIce, uDeep, clamp(wave + head, 0.0, 1.0));
        gl_FragColor = vec4(col, (uBase + wave * 0.5 + head * 0.35) * vis);
        #include <colorspace_fragment>
      }`,
  });
  const ribbonMesh = new Mesh(ribbonGeometry(traces), ribbon); ribbonMesh.renderOrder = 1; rig.add(ribbonMesh);

  // idle pulses: a bright head with a short tail on every trace
  const TAIL = 5, nP = traces.length * TAIL, pPos = new Float32Array(nP * 3), pA = new Float32Array(nP), pS = new Float32Array(nP);
  const pulses = traces.map((t, i) => { const r = mulberry(40 + i); return { t, d: r() * traceLen(t), v: 0.9 + r() * 0.9, wait: r() * 2 }; });
  const pg = new BufferGeometry();
  pg.setAttribute("position", new BufferAttribute(pPos, 3)); pg.setAttribute("aA", new BufferAttribute(pA, 1)); pg.setAttribute("aS", new BufferAttribute(pS, 1));
  const pointsMat = new ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uPR: { value: 1 }, uCol: { value: new Color(ICE_DEEP) } },
    vertexShader: "attribute float aA; attribute float aS; varying float vA; uniform float uPR; void main(){ vA = aA; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = aS * uPR * (24.0 / -mv.z) * 7.0; }",
    fragmentShader: "varying float vA; uniform vec3 uCol; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = (1.0 - smoothstep(0.0, 1.0, d)); gl_FragColor = vec4(uCol, a * a * vA);\n#include <colorspace_fragment>\n}",
  });
  const points = new Points(pg, pointsMat); points.frustumCulled = false; points.renderOrder = 2; rig.add(points);

  // the chip: under-plate, glass block, pins, die with the P
  const chip = new Group(); rig.add(chip);
  const plate = new Mesh(new RoundedBoxGeometry(CHIP.w + 0.55, 0.06, CHIP.w + 0.55, 3, 0.26), new MeshStandardMaterial({ color: 0xf1f4f7, roughness: 0.5 }));
  plate.position.y = 0.03; rig.add(plate);
  const glass = new Mesh(new RoundedBoxGeometry(CHIP.w, CHIP.h, CHIP.w, 6, CHIP.r), glassMaterial(U));
  glass.position.y = 0.06 + CHIP.h / 2; chip.add(glass);
  // silicon layer seen through the frosted glass
  const inner = new Mesh(new PlaneGeometry(CHIP.w - 0.3, CHIP.w - 0.3), new MeshBasicMaterial({ map: substrateTexture() }));
  inner.rotation.x = -Math.PI / 2; inner.position.y = 0.06 + 0.07; chip.add(inner);
  const pinMat = new MeshStandardMaterial({ color: 0xe3e9ef, metalness: 1, roughness: 0.22 });
  const pins = new InstancedMesh(new BoxGeometry(PIN_LEN + 0.14, 0.04, 0.075), pinMat, PINS * 4);
  { const o = new Object3D(); let n = 0;
    for (const [dx, dz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) for (let i = 0; i < PINS; i++) {
      const u = (i - (PINS - 1) / 2) * PITCH, ax = HALF - 0.14 + (PIN_LEN + 0.14) / 2;
      o.position.set(dx * ax + (dz ? u : 0), 0.085, dz * ax + (dx ? u : 0));
      o.rotation.set(0, dx ? 0 : Math.PI / 2, 0); o.updateMatrix(); pins.setMatrixAt(n++, o.matrix);
    } }
  chip.add(pins);

  const DIE = 1.72, S32 = DIE / 32, topY = 0.06 + CHIP.h;
  const die = new Group(); die.position.y = topY; chip.add(die);
  const dieMat = new MeshPhysicalMaterial({ color: INK, roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.4, envMapIntensity: 0.35, transparent: true, opacity: 0 });
  const tile = new Mesh(new RoundedBoxGeometry(DIE, 0.09, DIE, 3, 0.16), dieMat); tile.position.y = 0.03; die.add(tile);
  const facetMats = [], iceMeshes = [];
  const toShape = (pts, ox = 0, oy = 0) => { const s = new Shape(); pts.forEach(([x, y], i) => (i ? s.lineTo((x - 16) * S32 - ox, -(y - 16) * S32 - oy) : s.moveTo((x - 16) * S32 - ox, -(y - 16) * S32 - oy))); return s; };
  P_FACETS.forEach((f, i) => {
    const pts = f.slice(0, -2), col = f.at(-2), hgt = f.at(-1), ice = i === 4;
    const mat = new MeshStandardMaterial({ color: col, roughness: ice ? 0.25 : 0.42, metalness: 0, transparent: true, opacity: 0, emissive: ice ? ICE_LIGHT : 0x000000, emissiveIntensity: 0 });
    facetMats.push(mat);
    if (ice) return;
    const m = new Mesh(new ExtrudeGeometry(toShape(pts), { depth: hgt, bevelEnabled: false }), mat);
    m.rotation.x = -Math.PI / 2; m.position.y = 0.075; die.add(m);
  });
  // ice facet: four shards (the used key cracks apart) and one fresh facet (the next key frosts in)
  const icePts = P_FACETS[4].slice(0, -2), cen = icePts.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4], [0, 0]);
  const shardMat = facetMats[4];
  const shards = icePts.map((p, i) => {
    const q = icePts[(i + 1) % 4], tri = [p, q, cen];
    const c3 = tri.reduce((a, t) => [a[0] + t[0] / 3, a[1] + t[1] / 3], [0, 0]);
    const g = new ExtrudeGeometry(toShape(tri, (c3[0] - 16) * S32, -(c3[1] - 16) * S32), { depth: 0.042, bevelEnabled: false });
    const m = new Mesh(g, shardMat); m.rotation.x = -Math.PI / 2;
    const base = [(c3[0] - 16) * S32, 0.075, (c3[1] - 16) * S32]; m.position.set(...base);
    const out = [(c3[0] - cen[0]) * S32, (c3[1] - cen[1]) * S32]; const ol = Math.hypot(...out) || 1;
    die.add(m); return { m, base, dir: [out[0] / ol, out[1] / ol], spin: (i % 2 ? 1 : -1) * (0.5 + i * 0.22) };
  });
  const nextMat = new MeshStandardMaterial({ color: 0xbfe4fb, roughness: 0.2, emissive: ICE_LIGHT, emissiveIntensity: 0, transparent: true, opacity: 0 });
  const nextMesh = new Mesh(new ExtrudeGeometry(toShape(icePts, (cen[0] - 16) * S32, -(cen[1] - 16) * S32), { depth: 0.042, bevelEnabled: false }), nextMat);
  nextMesh.rotation.x = -Math.PI / 2; nextMesh.position.set((cen[0] - 16) * S32, 0.075, (cen[1] - 16) * S32); nextMesh.visible = false; die.add(nextMesh);
  const iceCenter = [(cen[0] - 16) * S32, 0.1, (cen[1] - 16) * S32];
  const glowTex = blobTexture("124,196,242", 0.9);
  const halo = new Sprite(new SpriteMaterial({ map: glowTex, blending: AdditiveBlending, transparent: true, depthWrite: false, opacity: 0 }));
  halo.position.set(...iceCenter); halo.scale.setScalar(0.6); die.add(halo);

  // ------------------------------------------------------------------ frame
  let w = 1, h = 1, dprCap = MAX_DPR, lastShift = -1;
  const SHIFT0 = 0.25, SHIFT1 = 0.03;
  const camBase = { pos: [0, 4.5, 10.4], look: [0, 0.05, 0.6] }, camNear = { pos: [0, 3.6, 6.4], look: [0, 0.3, 0.3] };
  const lerpV = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
  function apply() {
    U.reveal.value = S.reveal;
    ribbon.uniforms.uGrow.value = S.trace; ribbon.uniforms.uWave.value = S.wave;
    pins.scale.setScalar(1);
    pins.visible = S.pins > 0.01; pins.position.y = (1 - ease(S.pins)) * 0.12;
    dieMat.opacity = S.die; die.position.y = topY + (1 - ease(S.die)) * 0.12; die.visible = S.die > 0.01;
    // shards: ice facet lit (S.glow) until the spend cracks and fades it
    const crack = ease(S.crack), fade = ease(S.fade), glowK = S.glow * (1 + S.boost);
    const spent = S.crack > 0.001;
    shardMat.opacity = S.die * (1 - fade); shardMat.emissiveIntensity = glowK * (1 - fade * 0.9) * (1 + Math.sin(S.crack * 40) * 0.15 * (1 - S.fade));
    for (const s of shards) {
      const k = crack * 0.11, up = crack * 0.05 + fade * 0.05;
      s.m.position.set(s.base[0] + s.dir[0] * k, s.base[1] + up, s.base[2] + s.dir[1] * k);
      s.m.rotation.set(-Math.PI / 2 + crack * 0.35 * s.spin, 0, crack * 0.6 * s.spin * -1);
      s.m.scale.setScalar(1 - fade * 0.4); s.m.visible = shardMat.opacity > 0.01;
    }
    facetMats.forEach((m, i) => { if (i !== 4) m.opacity = S.die; });
    const nx = ease(S.next); nextMesh.visible = nx > 0.001 || S.next > 0;
    nextMat.opacity = clamp01(nx * 1.4); nextMat.emissiveIntensity = (0.5 + (1 - Math.abs(nx * 2 - 1)) * 1.2 + nx * 0.9) * glowK; nextMesh.scale.setScalar(0.3 + 0.7 * nx);
    nextMesh.position.y = 0.075 + (1 - nx) * 0.06;
    halo.material.opacity = (spent && S.next < 0.01 ? (1 - fade) : Math.max(1 - (spent ? 1 : 0), nx)) * glowK * 0.55 * S.die + (S.crack > 0 && S.crack < 1 ? (1 - S.crack) * 0.0 : 0);
    // chip tilts with the pointer; the whole rig carries traces and disc so pins stay joined
    rig.rotation.set(S.tiltX, S.tiltY, 0);
    chip.position.y = Math.sin(S.time * 0.9) * 0.03 * S.reveal;
    const c = ease(S.cam), pos = lerpV(camBase.pos, camNear.pos, c), look = lerpV(camBase.look, camNear.look, c);
    camera.position.set(...pos); camera.lookAt(...look);
    U.sweep.value = S.sweepAt;
    const shift = Math.round(h * (SHIFT0 - (SHIFT0 - SHIFT1) * c));
    if (shift !== lastShift) { lastShift = shift; camera.setViewOffset(w, h, 0, -shift, w, h); }
  }
  function stepPulses(dt) {
    const gain = smooth(0.15, 0.9, S.trace);
    let n = 0;
    for (const p of pulses) {
      if (p.wait > 0) p.wait -= dt; else p.d += p.v * dt;
      const L = traceLen(p.t);
      if (p.d > L) { p.d = 0; p.wait = 0.4 + ((p.v * 7.31) % 1) * 2.4; }
      const on = p.wait > 0 ? 0 : 1;
      for (let k = 0; k < TAIL; k++, n++) {
        const [x, z] = traceAt(p.t, Math.max(0, p.d - k * 0.16));
        const reach = p.d - k * 0.16 <= S.trace * (L + 0.8);
        pPos[n * 3] = x; pPos[n * 3 + 1] = TRACE_Y + 0.01; pPos[n * 3 + 2] = z;
        pA[n] = on * gain * (reach ? 1 : 0) * (1 - k / TAIL) * 0.95; pS[n] = (1 - k / TAIL * 0.6) * 0.9;
      }
    }
    pg.attributes.position.needsUpdate = pg.attributes.aA.needsUpdate = pg.attributes.aS.needsUpdate = true;
  }
  function resize() {
    const r = canvas.getBoundingClientRect(); w = Math.max(2, Math.round(r.width)); h = Math.max(2, Math.round(r.height));
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, dprCap)); renderer.setSize(w, h, false);
    pointsMat.uniforms.uPR.value = renderer.getPixelRatio() * (h / 900);
    camera.aspect = w / h; lastShift = -1;
    camera.fov = (2 * Math.atan(Math.tan((27 * Math.PI) / 360) * Math.min(1, 1.6 / (w / h))) * 180) / Math.PI;
    camera.updateProjectionMatrix();
  }
  function render() { apply(); renderer.render(scene, camera); }

  // loop: 30 fps cap, off-screen and hidden-tab pause
  let raf = 0, last = 0, visible = true, running = false;
  const tick = (t) => {
    raf = 0;
    if (!running) return;
    raf = requestAnimationFrame(tick);
    if (t - last < 1000 / FPS_CAP - 1) return;
    const dt = last ? Math.min(0.08, (t - last) / 1000) : 0.033; last = t;
    S.time += dt;
    S.sweepAt = ((S.time % 7) / 7) * 9 - 4.5 + (S.reveal < 1 ? 99 : 0);
    // pointer tilt, damped
    S.tiltX += (S.targetX - S.tiltX) * 0.07; S.tiltY += (S.targetY - S.tiltY) * 0.07;
    stepPulses(dt); render();
  };
  S.targetX = 0; S.targetY = 0;
  const wake = () => { const go = visible && !document.hidden; if (go && !running) { running = true; last = 0; raf = requestAnimationFrame(tick); } else if (!go) running = false; };
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; wake(); }, { threshold: 0.01 });
  io.observe(canvas);
  document.addEventListener("visibilitychange", wake);
  const ro = new ResizeObserver(() => { resize(); if (!running) render(); });
  ro.observe(canvas);
  resize();

  return {
    S, renderer, scene, camera,
    /** shaders compiled before the first visible frame */
    async warm() { try { await renderer.compileAsync(scene, camera); } catch { /* compile on first draw */ } render(); },
    start() { wake(); },
    /** pointer in -1..1 on both axes: tilt the rig by at most 8 degrees */
    point(nx, ny) { const MAX = 0.1396; S.targetY = nx * MAX; S.targetX = ny * MAX * 0.75; },
    setFinal() { Object.assign(S, { reveal: 1, pins: 1, trace: 1, die: 1, glow: 1 }); },
    /** deterministic frame for the pre-rendered still */
    stillFrame() { Object.assign(S, { reveal: 1, pins: 1, trace: 1, die: 1, glow: 1, wave: -9, cam: 0, time: 1.2, sweepAt: 0.9, tiltX: 0, tiltY: 0 }); stepPulses(0); render(); },
    dispose() { running = false; io.disconnect(); ro.disconnect(); document.removeEventListener("visibilitychange", wake); renderer.dispose(); },
    maxLen,
  };
}
