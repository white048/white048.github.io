/* ══════════════════════════════════════════════
   scene.js — the Spiral Archive
   A library tower climbed by scrolling. Everything is
   generated here: flat-shaded low poly + a three-band
   toon ramp + one paper post pass. No model files.
   ══════════════════════════════════════════════ */
import * as THREE from 'three';
import { ASSETS } from 'floors';
import { placeholderCanvas, postersReady, PALETTE as P } from 'placeholders';

// ── Tower dimensions ──
const TURNS = 5, STEPS_PER_TURN = 30, RISE = 0.2;
const R_IN = 1.7, R_OUT = 4.4, R_BOOK = 4.75, R_WALL = 5.35;
const RISE_PER_TURN = STEPS_PER_TURN * RISE;
const H = TURNS * RISE_PER_TURN;
const STEP_ARC = (Math.PI * 2) / STEPS_PER_TURN;
const helixY = a => a / (Math.PI * 2) * RISE_PER_TURN;
const START_A = 0.6;
const climbAngle = u => START_A + u * (TURNS - 1.2) * Math.PI * 2;

// camera dwells around each floor's stop for this much climb (u) either side
const DWELL = 0.015;
const LEAD = innerWidth < innerHeight ? .8 : 1.28;
const CLIMB_FROM = 0.12;   // progress where the climb starts (after the opening look up)

// ── Light: the knobs for the look, in one place ──
const HEMI = 0.66, SUN = 3.0, RIM = 0.9;   // fill, the light from the oculus, the warm light from below
const SUN_DIR = { inward: 1, along: -0.5, up: 0.78 };   // towards the light, from the wall being looked at
const SUN_DIST = 30, SHADOW_BOX = 9, SHADOW_REACH = 7.6;   // shadow volume: half-width, and how far back casters count
const LOW_SHADE = '.85';                    // tone of everything well below the visitor
const WALL = '#4b4037';
const BOOK_DARK = 0.95, BOOK_RED = 0.03;   // spines: lightness kept; share of runs that are red
const FAR_GREY = '.5', FAR_DARK = '.15';   // books away from the visitor's height: colour and tone given up
const HUSH_GREY = '0.', HUSH_DARK = '0.';   // the stair's underside on the opening look up
const SHAFT = 0.06;                        // how strong the bands of light are (additive)
const DIM = 0.5;                           // pictures on floors the visitor is not on

export function createScene({
  canvas, floors, mobile = false,
  onProgress = () => {},   // every frame, with the smoothed scroll progress
  onPick = () => {},       // a poster was clicked: ({ floor, index })
  onSlow = () => {},       // still struggling at the lowest quality
  onLost = () => {},       // WebGL context lost
  toys = {}, runSheet = '', onEgg = () => {},        // the standing piece at the top was clicked
}) {
  // seeded random so the layout is stable between visits
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = arr => arr[Math.floor(rand() * arr.length)];

  // ── Renderer ──
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  // reading back each shader's log makes its first use wait for the GPU to finish linking it
  renderer.debug.checkShaderErrors = location.search.includes('debug');
  const dpr = Math.min(devicePixelRatio, mobile ? 1.5 : 1.75);
  renderer.setPixelRatio(dpr);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#e6dcc8');
  const TURN = ['#cf3a26', '#28c2a0', '#ef6f5b', '#2f3f63', '#2b2420'].map(c => new THREE.Color(c));   // one turn, one work
  scene.fog = new THREE.Fog('#e6dcc8', 14, 46);
  const camera = new THREE.PerspectiveCamera(82, 1, 0.05, 120);

  // three-band toon ramp → every surface reads as flat cut-paper facets
  const ramp = new THREE.DataTexture(new Uint8Array([70, 70, 70, 255, 165, 165, 165, 255, 255, 255, 255, 255]), 3, 1);
  ramp.minFilter = ramp.magFilter = THREE.NearestFilter;
  ramp.needsUpdate = true;
  // Every toon surface also takes a flat tone from its height: bright towards the oculus, darker
  // below the visitor. Instanced pieces (books, steps) use their own origin, so each one stays a
  // single flat sheet of colour instead of carrying a gradient.
  // Two surfaces also give up some colour, through per-material weights: the books away from
  // the visitor's own height (far), so colour gathers where the pictures are, and the striped
  // underside of the stair on the opening look up (hush), so the stair and the title lead there.
  const shade = { uCamY: { value: 0 }, uHero: { value: 1 } };
  const shadePatch = function (sh) {
    sh.uniforms.uCamY = shade.uCamY;
    sh.uniforms.uHero = shade.uHero;
    sh.uniforms.uFar = { value: this.userData.far || 0 };
    sh.uniforms.uHush = { value: this.userData.hush || 0 };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uCamY, uHero, uFar, uHush; varying float vShade, vSat;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        #ifdef USE_INSTANCING
          float shY = (modelMatrix * instanceMatrix[3]).y;
        #else
          float shY = (modelMatrix * vec4(transformed, 1.)).y;
        #endif
        vShade = mix(${LOW_SHADE}, 1., smoothstep(-6.5, .4, shY - uCamY)) * mix(.9, 1.08, clamp(shY / ${H.toFixed(1)}, 0., 1.));
        float away = smoothstep(2.2, 6.5, abs(shY - uCamY - 1.6));
        vSat = (1. - ${FAR_GREY} * uFar * away) * (1. - ${HUSH_GREY} * uHush * uHero);
        vShade *= (1. - ${FAR_DARK} * uFar * away) * (1. - ${HUSH_DARK} * uHush * uHero);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vShade, vSat;')
      .replace('#include <opaque_fragment>',
        'outgoingLight = mix(vec3(dot(outgoingLight, vec3(.299, .587, .114))), outgoingLight, vSat) * vShade;\n#include <opaque_fragment>');
  };
  const toon = (color, extra = {}, weights = {}) => {
    const m = new THREE.MeshToonMaterial({ color, gradientMap: ramp, ...extra });
    Object.assign(m.userData, weights);
    m.onBeforeCompile = shadePatch;
    return m;
  };
  // cast: throws a shadow, recv: takes one
  const lit = (o, cast = true, recv = true) => { o.castShadow = cast; o.receiveShadow = recv; return o; };
  const facet = g => { const n = g.index ? g.toNonIndexed() : g; n.computeVertexNormals(); return n; };

  // A low fill, so the light from the oculus and the shadows it throws carry the picture.
  scene.add(new THREE.HemisphereLight(P.cream, P.dark, HEMI));
  // Light falling from the oculus. It swings round with the climb so it always comes down the
  // stairwell onto the wall being looked at (see aimSun), and its shadows are hard-edged: with
  // the toon ramp they read as one more layer of cut paper.
  const sun = new THREE.DirectionalLight(P.cream, SUN);
  sun.position.set(1.5, 10, 2.5);
  scene.add(sun, sun.target);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;   // unfiltered, the edge breaks into texel steps where the light grazes the wall
  renderer.shadowMap.autoUpdate = false;   // redrawn only when the light moves
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(mobile ? 1024 : 2048);
  sun.shadow.bias = -0.0012;
  sun.shadow.normalBias = 0.04;
  {
    const c = sun.shadow.camera;
    c.left = c.bottom = -SHADOW_BOX; c.right = c.top = SHADOW_BOX;
    // the near plane sits just past the far side of the stairwell: flights further off than
    // that are left out, so the light reaches the wall as if it came straight down the well
    c.near = SUN_DIST - SHADOW_REACH; c.far = SUN_DIST + 12;
    c.updateProjectionMatrix();
  }
  const rim = new THREE.DirectionalLight('#d4917f', RIM);
  rim.position.set(-4, -2, -3);
  scene.add(rim);

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s1 = new THREE.Vector3(1, 1, 1);
  const Y = new THREE.Vector3(0, 1, 0);

  // ── Spiral steps (one instanced draw call) ──
  const stepCount = TURNS * STEPS_PER_TURN;
  const stepGeo = new THREE.BoxGeometry(R_OUT - R_IN, 0.14, 2 * Math.PI * ((R_IN + R_OUT) / 2) / STEPS_PER_TURN * 1.04);
  const steps = new THREE.InstancedMesh(stepGeo, toon('#ffffff'), stepCount);
  const stepColors = ['#f3ead8', '#e4d7bd'];
  for (let i = 0; i < stepCount; i++) {
    const a = i * STEP_ARC, rMid = (R_IN + R_OUT) / 2;
    v.set(Math.cos(a) * rMid, helixY(a), Math.sin(a) * rMid);
    q.setFromAxisAngle(Y, -a);
    steps.setMatrixAt(i, m4.compose(v, q, s1));
    steps.setColorAt(i, new THREE.Color(stepColors[i % stepColors.length]));
  }
  scene.add(lit(steps));

  let soffit;
  // ── Soffit: the striped helicoid underside you see looking up ──
  {
    const seg = stepCount * 2, pos = [], col = [];
    const colors = [P.dark, P.teal, P.dark, P.red, P.dark, '#5b4a3f'];
    const p = (r, a) => [Math.cos(a) * r, helixY(a) - 0.32, Math.sin(a) * r];
    for (let i = 0; i < seg; i++) {
      const a0 = i / seg * TURNS * Math.PI * 2, a1 = (i + 1) / seg * TURNS * Math.PI * 2;
      pos.push(...p(R_IN, a0), ...p(R_OUT, a0), ...p(R_OUT, a1), ...p(R_IN, a0), ...p(R_OUT, a1), ...p(R_IN, a1));
      const c = TURN[Math.floor(i / 2 / STEPS_PER_TURN)].clone();
      for (let k = 0; k < 6; k++) col.push(c.r, c.g, c.b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    soffit = lit(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, vertexColors: true })), false, false); soffit.frustumCulled = false; scene.add(soffit);
  }

  // ── Red stringer + handrail, dark outer stringer ──
  class Helix extends THREE.Curve {
    constructor(r, dy) { super(); this.r = r; this.dy = dy; }
    getPoint(t, out = new THREE.Vector3()) {
      const a = t * TURNS * Math.PI * 2;
      return out.set(Math.cos(a) * this.r, helixY(a) + this.dy, Math.sin(a) * this.r);
    }
  }
  const tube = (r, dy, thick, color) =>
    scene.add(lit(new THREE.Mesh(facet(new THREE.TubeGeometry(new Helix(r, dy), TURNS * 60, thick, 5, false)), toon(color))));
  tube(R_IN - 0.05, -0.18, 0.13, '#2b2420');
  tube(R_IN - 0.05, 1.05, 0.05, '#2b2420');
  tube(R_OUT + 0.02, -0.2, 0.1, P.ink);

  const bal = new THREE.InstancedMesh(new THREE.BoxGeometry(0.035, 1.2, 0.035), toon(P.ink), stepCount);
  for (let i = 0; i < stepCount; i++) {
    const a = i * STEP_ARC;
    v.set(Math.cos(a) * (R_IN - 0.05), helixY(a) + 0.5, Math.sin(a) * (R_IN - 0.05));
    bal.setMatrixAt(i, m4.compose(v, q.identity(), s1));
  }
  scene.add(lit(bal));

  const wallMat = new THREE.MeshBasicMaterial({ color: '#e6dcc8', side: THREE.BackSide, fog: false });
  // ── Outer wall (faceted, low segment count on purpose) ──
  // the wall is the back of the shelves: kept dark, so the books and the pictures stand off it
  scene.add(lit(new THREE.Mesh(facet(new THREE.CylinderGeometry(R_WALL, R_WALL, H + 14, 22, 1, true)),
    wallMat), false));

  // ── Camera poses ──
  const mouse = new THREE.Vector2(), mouseS = new THREE.Vector2();
  // the view leans a little with the pointer: a mouse only (a finger is busy scrolling), and
  // not at all for visitors who asked for less motion
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const onPointer = e => { if (e.pointerType === 'mouse' && !calm) mouse.set(e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1); };
  addEventListener('pointermove', onPointer);
  function heroPose(spin, pos, tgt, up) {
    pos.set(1.5, 0.25, 0.3);
    tgt.set(mouseS.x * 1.6, H * 0.8, mouseS.y * 1.6);
    up.set(Math.sin(spin), 0, -Math.cos(spin));   // "up" = forward when tilting the head back
  }
  function climbPose(u, pos, tgt, up) {
    const a = climbAngle(u), r = 3.05;
    pos.set(Math.cos(a) * r, helixY(a) + 1.55, Math.sin(a) * r);
    const b = a + 0.95, rt = 3.6;
    tgt.set(Math.cos(b) * rt, helixY(a) + 3.3, Math.sin(b) * rt);
    up.set(0, 1, 0);
  }
  // where the camera's view ray at climb position u meets the wall
  function wallHit(u) {
    const pos = new THREE.Vector3(), tgt = new THREE.Vector3();
    climbPose(u, pos, tgt, new THREE.Vector3());
    const C = new THREE.Vector2(pos.x, pos.z), D = new THREE.Vector2(tgt.x - pos.x, tgt.z - pos.z);
    const run = D.length(); D.normalize();
    const R = R_BOOK - 0.15, cd = C.dot(D);
    const t = -cd + Math.sqrt(cd * cd - (C.lengthSq() - R * R));
    const hit = C.clone().addScaledVector(D, t);
    return { a: Math.atan2(hit.y, hit.x) + 0.1, y: pos.y + t * (tgt.y - pos.y) / run };
  }

  // the light comes down the stairwell onto the stretch of wall the visitor faces at climb
  // position u: from across the well, a little behind them, and from above
  const sunDir = (a, out) => out.set(
    -Math.cos(a) * SUN_DIR.inward - Math.sin(a) * SUN_DIR.along, SUN_DIR.up,
    -Math.sin(a) * SUN_DIR.inward + Math.cos(a) * SUN_DIR.along).normalize();
  const sunTo = new THREE.Vector3();
  let sunU = -1, shadowDirty = true, shadowTick = false;
  function aimSun(u) {
    if (Math.abs(u - sunU) < 2e-5) return;
    sunU = u;
    const hit = wallHit(u), r = R_BOOK - 0.15;
    sun.target.position.set(Math.cos(hit.a) * r, hit.y, Math.sin(hit.a) * r);
    sun.position.copy(sun.target.position).addScaledVector(sunDir(hit.a, sunTo), SUN_DIST);
    shadowDirty = true;
  }

  // scroll progress → climb position, slowing to a dwell at each floor
  const pts = [[CLIMB_FROM, 0]];
  floors.filter(f => f.stop != null).forEach(f => {
    pts.push([f.range[0], f.stop - DWELL], [Math.min(f.range[1], 1), Math.min(1, f.stop + DWELL)]);
  });
  if (pts[pts.length - 1][0] < 1) pts.push([1, pts[pts.length - 1][1]]);
  function progToClimb(p) {
    if (p <= pts[0][0]) return 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [p0, u0] = pts[i], [p1, u1] = pts[i + 1];
      if (p <= p1) {
        let t = (p - p0) / (p1 - p0);
        if (i % 2 === 0) t = t * t * (3 - 2 * t);   // travel segments ease, dwell segments are linear
        return u0 + (u1 - u0) * t;
      }
    }
    return pts[pts.length - 1][1];
  }

  // ── Posters / frames on the wall ──
  const posterRects = [];   // keeps books out of the way
  // Pictures are decoded off the main thread and shrunk to what the wall can show: a poster
  // is a few hundred pixels wide on screen, and full-size textures cost a phone a lot of GPU
  // memory. They are uploaded unflipped (ImageBitmaps ignore flipY); the poster planes flip
  // their UVs instead.
  // From a Blob both steps run on a worker (from an <img> Chrome resizes on the main thread),
  // and an unpremultiplied bitmap uploads without a conversion pass: ~4x less main-thread time.
  const TEX_MAX = mobile ? 768 : 1280;
  async function loadBitmap(src) {
    const blob = await fetch(src).then(r => r.blob());
    const full = await createImageBitmap(blob, { premultiplyAlpha: 'none' });
    if (full.width <= TEX_MAX) return full;
    full.close();
    return createImageBitmap(blob, { resizeWidth: TEX_MAX, resizeQuality: 'high', premultiplyAlpha: 'none' });
  }
  async function loadPicture(src) {
    try { return await loadBitmap(src); }
    catch (e) {   // no createImageBitmap, or a browser that rejects its options: a plain <img>
      const img = new Image();
      await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = src; });
      return img;   // (not img.decode(): it waits for rendering, so it stalls in a background tab)
    }
  }
  const frameMat = toon(P.ink);
  const blankMat = new THREE.MeshBasicMaterial({ color: P.sand });
  const loaders = {};       // floor id → () => void, loads that floor's textures once
  // One material for every picture: the art as it is, or (duo) printed in two inks. It is
  // unlit apart from two things: `lit`, which dims the pictures of floors the visitor is not
  // on, and a band of shadow under the top and one side of the frame, which sets the print back.
  const pictureMat = (map, lit, w, h, duo) => new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      map: { value: map }, ink: { value: new THREE.Color(P.ink) }, paper: { value: new THREE.Color(P.cream) },
      uDuo: { value: duo ? 1 : 0 }, uLit: lit, uInset: { value: new THREE.Vector2(0.07 / w, 0.09 / h) },
    },
    fog: true,
    vertexShader: `#include <common>
      #include <fog_pars_vertex>
      varying vec2 vUv;
      void main(){ vUv = uv; vec4 mvPosition = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `#include <common>
      #include <fog_pars_fragment>
      uniform sampler2D map; uniform vec3 ink, paper; uniform float uDuo, uLit; uniform vec2 uInset; varying vec2 vUv;
      void main(){
        vec3 c = texture2D(map, vUv).rgb;
        float l = dot(c, vec3(.299, .587, .114));
        c = mix(c, mix(ink, paper, smoothstep(.0, .55, pow(l, .7))), uDuo);
        float under = max(step(vUv.y, uInset.y), step(vUv.x, uInset.x));   // v runs down the picture
        gl_FragColor = vec4(c * uLit * (1. - .42 * under), 1.);
        #include <fog_fragment>
      }`,
  });
  function addPoster(a, y, w, h) {
    const g = new THREE.Group();
    const frame = lit(new THREE.Mesh(new THREE.BoxGeometry(w + 0.16, h + 0.16, 0.08), frameMat));
    const geo = new THREE.PlaneGeometry(w, h), uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));   // textures arrive unflipped
    const pic = new THREE.Mesh(geo, blankMat);
    pic.position.z = 0.05;
    g.add(frame, pic);
    const r = R_BOOK - 0.15;
    g.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
    g.lookAt(0, y, 0);
    scene.add(g);
    posterRects.push({ a, y, half: Math.asin(Math.min(1, (w / 2 + 0.25) / r)), hh: h / 2 + 0.3 });
    return pic;
  }
  // round floor-number sign, drawn once the display font is ready
  function plateTexture(no, label) {
    const c = document.createElement('canvas'); c.width = c.height = 512;
    const x = c.getContext('2d');
    x.fillStyle = P.cream; x.beginPath(); x.arc(256, 256, 250, 0, Math.PI * 2); x.fill();
    x.fillStyle = P.red; x.beginPath(); x.arc(256, 256, 222, 0, Math.PI * 2); x.fill();
    x.fillStyle = P.ink; x.fillRect(40, 330, 432, 70);
    x.fillStyle = P.cream; x.textAlign = 'center'; x.textBaseline = 'alphabetic';
    x.font = '250px "Bebas Neue", "Arial Narrow", sans-serif';
    x.fillText(no, 256, 318);
    x.font = '48px "Special Elite", "Courier New", monospace';
    x.fillText(label, 256, 380);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
  // A portrait screen sees a far narrower slice of the wall, so there each floor's pictures
  // gather towards the view line (closer together and smaller), unless one names its own
  // `portrait` spot in floors.js. Decided once, when the tower is built.
  const portrait = innerWidth < innerHeight;
  const SQUEEZE = portrait ? 0.65 : 1;
  const spot = (p, w, h) => {
    const o = (portrait && p.portrait) || {};
    return { off: o.off ?? (p.off || 0) * SQUEEZE, dy: o.dy ?? (p.dy || 0) * SQUEEZE, w: o.w ?? w * SQUEEZE, h: o.h ?? h * SQUEEZE };
  };
  const pickables = [], glows = [];
  for (const f of floors) {
    if (!f.posters) continue;
    const base = wallHit(f.stop);
    const pics = f.posters.map((p, index) => {
      const s = spot(p, p.w, p.h);
      const mesh = addPoster(base.a + s.off, base.y + s.dy, s.w, s.h);
      mesh.userData = { floor: f.id, index };
      if (index === 0) { const cp0 = new THREE.Vector3(), g0 = mesh.parent; climbPose(f.stop, cp0, new THREE.Vector3(), new THREE.Vector3()); const a0 = base.a + s.off; g0.position.set(Math.cos(a0) * 4.05, base.y + s.dy, Math.sin(a0) * 4.05); g0.lookAt(cp0.multiplyScalar(.6).setY(g0.position.y - .5)); }
      pickables.push(mesh);
      return { p, mesh };
    });
    let plate = null;
    if (f.plate) {
      const s = spot(f.plate, 1.15, 1.15);
      const a = base.a + s.off, y = base.y + s.dy, r = R_BOOK - 0.12;
      plate = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.h), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0 }));
      plate.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
      plate.lookAt(0, y, 0);
      scene.add(plate);
      posterRects.push({ a, y, half: Math.asin((s.w / 2 + 0.28) / r), hh: s.h / 2 + 0.28 });
    }
    // how brightly this floor's pictures are shown: full while the visitor is on it
    const glow = { value: DIM };
    glows.push({ f, glow });
    let loaded = false;
    loaders[f.id] = () => {
      if (loaded) return;
      loaded = true;
      if (plate) {
        document.fonts.load('250px "Bebas Neue"').catch(() => {}).finally(() => {
          const map = plateTexture(f.plate.no, f.plate.label);
          renderer.initTexture(map);
          plate.material = new THREE.MeshBasicMaterial({ map, transparent: true, alphaTest: 0.5 });
        });
      }
      for (const { p, mesh } of pics) {
        const asset = p.asset ? ASSETS[p.asset] : null;
        const src = asset ? asset.src : p.src;
        const apply = tex => {
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = 4;
          tex.flipY = false;
          tex.needsUpdate = true;
          renderer.initTexture(tex);   // upload now, not on the frame it first comes into view
          const { width, height } = mesh.geometry.parameters;
          mesh.material = pictureMat(tex, glow, width, height, p.duotone);
        };
        if (toys[f.id] && mesh.userData.index === 0) toys[f.id].ready.then(() => { const t0 = toys[f.id]; t0.tick(0); const c0 = new THREE.CanvasTexture(t0.canvas); c0.generateMipmaps = false; c0.minFilter = THREE.LinearFilter; apply(c0); t0.tex = c0; });
        else if (src) loadPicture(src).then(img => apply(new THREE.Texture(img)), () => {});
        else postersReady().then(() => apply(new THREE.CanvasTexture(placeholderCanvas(p.asset, asset))));
      }
    };
  }

  // ── Books (one instanced draw call) ──
  seed = 42;
  // The shelves are the backdrop, not the subject, but they keep the page's four colours: each
  // spine is a palette colour made darker (a little less saturated, the hue left alone), so the
  // wall is quiet in tone and still red, black, cream and teal. Red comes in short runs.
  const hsl = { h: 0, s: 0, l: 0 };
  const quiet = (hex, l = BOOK_DARK, sat = 0.92) => {
    const c = new THREE.Color(hex); c.getHSL(hsl);
    return '#' + c.setHSL(hsl.h, hsl.s * sat, hsl.l * l).getHexString();
  };
  const bookPalette = [quiet(P.ink, 1), quiet(P.dark, 1.25), quiet(P.teal), quiet(P.teal), quiet(P.teal, 0.7),
    quiet(P.cream, 0.78, 0.8), quiet(P.sand, 0.66, 0.8), quiet(P.tan, 0.72), quiet(P.tan, 0.5), quiet(P.grey, 0.85)];
  const bookAccent = [quiet(P.red, 0.95, 1), quiet(P.red, 0.7, 1)];
  const bookData = [];
  const ROW = 0.62;
  const shelfRows = Math.ceil((H + 6) / ROW);
  for (let row = 0; row < shelfRows; row++) {
    const y0 = row * ROW - 2;
    let a = 0, runLeft = 0, runCol = P.ink;
    while (a < Math.PI * 2) {
      if (runLeft-- <= 0) {
        const accent = rand() < BOOK_RED;
        runLeft = accent ? 2 + Math.floor(rand() * 4) : 4 + Math.floor(rand() * 14);
        runCol = accent ? pick(bookAccent) : pick(bookPalette);
      }
      const w = 0.09 + rand() * 0.14, h = 0.3 + rand() * 0.22, d = 0.38 + rand() * 0.12;
      const da = w / R_WALL, ac = a + da / 2, yc = y0 + h / 2;
      const blocked = posterRects.some(p => {
        const diff = Math.abs(((ac - p.a) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
        return diff < p.half && Math.abs(yc - p.y) < p.hh;
      });
      if (false) {
        bookData.push({ a: ac, y: yc, w, h, d, col: rand() < 0.85 ? runCol : pick(bookPalette), lean: rand() < 0.05 ? (rand() - 0.5) * 0.5 : 0 });
      }
      a += da + 0.003;
    }
  }
  const books = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), toon('#ffffff', {}, { far: 1 }), Math.max(1, bookData.length));
  books.visible = false;
  bookData.forEach((b, i) => {
    const r = R_WALL - b.d / 2 - 0.02;
    v.set(Math.cos(b.a) * r, b.y, Math.sin(b.a) * r);
    q.setFromEuler(new THREE.Euler(0, -b.a, b.lean, 'YXZ'));
    books.setMatrixAt(i, m4.compose(v, q, new THREE.Vector3(b.d, b.h, b.w)));
    books.setColorAt(i, new THREE.Color(b.col));
  });
  scene.add(lit(books));

  // shelf boards (square-section rings), instanced
  const shelves = new THREE.InstancedMesh(facet(new THREE.TorusGeometry(R_WALL - 0.24, 0.035, 4, 44)), toon(P.dark), shelfRows);
  for (let row = 0; row < shelfRows; row++) {
    q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    shelves.setMatrixAt(row, m4.compose(v.set(0, row * ROW - 2, 0), q, s1));
  }
  

  // ── Oculus: the light you climb towards ──
  const oculus = new THREE.Mesh(new THREE.CircleGeometry(R_WALL, 22), new THREE.MeshBasicMaterial({ color: P.cream, fog: false }));
  oculus.rotation.x = Math.PI / 2; oculus.position.y = H + 6;
  scene.add(oculus);
  const halo = new THREE.Mesh(new THREE.RingGeometry(1.4, 2.0, 22), new THREE.MeshBasicMaterial({ color: P.red, fog: false, side: THREE.DoubleSide }));
  halo.rotation.x = Math.PI / 2; halo.position.y = H + 5.9;
  

  // ── Chessboard floor ──
  {
    const c = document.createElement('canvas'); c.width = c.height = 2;
    const x = c.getContext('2d');
    x.fillStyle = P.cream; x.fillRect(0, 0, 2, 2); x.fillStyle = P.dark; x.fillRect(0, 0, 1, 1); x.fillRect(1, 1, 1, 1);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(7, 7);
    t.magFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace;
    // darker towards the foot of the wall (the fan's first vertex is the centre)
    const fg = new THREE.CircleGeometry(R_WALL, 22), fc = [];
    for (let i = 0; i < fg.attributes.position.count; i++) { const k = i ? 0.5 : 1.1; fc.push(k, k, k); }
    fg.setAttribute('color', new THREE.Float32BufferAttribute(fc, 3));
    const floor = lit(new THREE.Mesh(fg, toon('#ffffff', { map: t, vertexColors: true })), false);
    floor.rotation.x = -Math.PI / 2; floor.position.y = -0.02;
    scene.add(floor);
  }

  // ── Wooden chess-head piece, after the A01 turnaround ──
  function woodTexture() {
    const c = document.createElement('canvas'); c.width = 256; c.height = 512;
    const x = c.getContext('2d');
    seed = 5;
    x.fillStyle = '#c9a074'; x.fillRect(0, 0, 256, 512);
    for (let i = 0; i < 7; i++) { x.fillStyle = pick(['#b98d62', '#d4b088', '#a87c55']); x.fillRect(rand() * 256, 0, 14 + rand() * 40, 512); }
    x.strokeStyle = '#7d5a3e'; x.lineWidth = 2;
    for (let i = 0; i < 26; i++) {
      const x0 = rand() * 256, amp = 3 + rand() * 9, ph = rand() * 6, f = 0.01 + rand() * 0.02;
      x.globalAlpha = 0.3 + rand() * 0.4;
      x.beginPath();
      for (let yy = 0; yy <= 512; yy += 8) x.lineTo(x0 + Math.sin(yy * f + ph) * amp, yy);
      x.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping;
    return t;
  }
  const wood = woodTexture();
  const PIECE_TONE = new THREE.Color().setScalar(1.4);
  // the piece is the one thing on the top floor that is not a picture: its wood is lifted a
  // little above the rest of the tower so it holds its own against them
  const woodMat = toon(PIECE_TONE, { map: wood });
  // turned like the A01 turnaround (a two-step base, a concave body, a collar), then pulled out
  // of proportion: a neck too long and too thin for a head too big
  const PIECE_S = 1.15, NECK_TOP = 2.45, HEAD_Y = 2.62, HEAD_S = 1.5;
  const profile = [[0, 0], [0.62, 0], [0.635, 0.03], [0.635, 0.24], [0.6, 0.29], [0.555, 0.3], [0.555, 0.4], [0.535, 0.46], [0.48, 0.5],
    [0.43, 0.53], [0.37, 0.63], [0.325, 0.77], [0.295, 0.93], [0.275, 1.09], [0.265, 1.2],
    [0.33, 1.22], [0.365, 1.25], [0.365, 1.32], [0.33, 1.36], [0.235, 1.37], [0.2, 1.42], [0.145, NECK_TOP], [0, NECK_TOP]]
    .map(([r, y]) => new THREE.Vector2(r, y));
  const bodyGeo = facet(new THREE.LatheGeometry(profile, 18));

  // carved head (front = +z, about 1 unit chin to crown): a union of ellipsoids cut by flat
  // planes, then a nose, brow, sockets, lips, chin and ears, and combed-back hair with a crest
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const tri = v => Math.max(0, 1 - Math.abs(v));
  const VOLUMES = [   // [centre, radii]
    [[0, 0.1, -0.05], [0.36, 0.4, 0.44]],    // skull
    [[0, -0.08, 0.07], [0.29, 0.4, 0.33]],   // face
    [[0, -0.27, 0.06], [0.24, 0.2, 0.28]],   // jaw
  ];
  function reach(d, [c, R]) {   // far hit of the ray t·d with an ellipsoid
    const dx = d.x / R[0], dy = d.y / R[1], dz = d.z / R[2];
    const ox = -c[0] / R[0], oy = -c[1] / R[1], oz = -c[2] / R[2];
    const A = dx * dx + dy * dy + dz * dz, B = 2 * (ox * dx + oy * dy + oz * dz), C = ox * ox + oy * oy + oz * oz - 1;
    const disc = B * B - 4 * A * C;
    return disc < 0 ? 0 : (-B + Math.sqrt(disc)) / (2 * A);
  }
  function hairline(ax, z) {   // the hair starts above this height: receding at the temples, a V at the nape
    const front = 0.22 + 0.25 * ax * ax;
    if (z > 0.2) return front;
    if (z > -0.08) return 0.1 + (front - 0.1) * (z + 0.08) / 0.28;
    return -0.14 + 0.5 * ax + (0.24 - 0.5 * ax) * smooth(-0.3, -0.08, z);
  }
  function sculptHead() {
    const g = new THREE.IcosahedronGeometry(1, 11);
    const pos = g.attributes.position, d = new THREE.Vector3();
    const hair = new Float32Array(pos.count), side = new Float32Array(pos.count), eye = new Float32Array(pos.count), lip = new Float32Array(pos.count), slit = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      d.fromBufferAttribute(pos, i).normalize();
      const t = Math.max(...VOLUMES.map(vol => reach(d, vol)));
      let x = d.x * t, y = d.y * t, z = d.z * t;
      const sx = Math.sign(x) || 1;
      // carving planes: a flat face front, flat temples, a jaw that narrows to the chin
      if (z > 0 && y < 0.24) z = Math.min(z, 0.385 - 0.45 * Math.max(0, Math.abs(x) - 0.07));
      x = sx * Math.min(Math.abs(x), 0.345);
      if (y < -0.05) x = sx * Math.min(Math.abs(x), 0.3 - 0.26 * (-0.05 - y));
      const ax = Math.abs(x);
      // hair: a shell over the skull, ridged into combed-back locks, a crest down the back
      const hl = hairline(ax, z);
      const ear = Math.hypot(y / 0.11, (z + 0.03) / 0.065);
      const hm = ax > 0.2 && ear < 1.25 ? 0 : smooth(hl, hl + 0.08, y);
      hair[i] = hm;
      if (hm > 0) {
        const lock = 0.025 * tri(((x * 5 + 100.5) % 1) * 2 - 1) * smooth(0.2, 0.0, z);
        const crest = 0.08 * tri(ax / 0.2) * smooth(-0.05, -0.4, z);
        const quiff = 0.07 * smooth(-0.05, 0.25, z) * smooth(0.26, 0.42, y);
        const h = (0.045 + lock + crest + quiff) * hm;
        x += d.x * h; y += d.y * h; z += d.z * h;
      }
      if (z > 0.05) {
        // nose: a ridge from the brow to the tip, then the wings
        // The face is put together from views that do not agree, the cubist way: a nose in
        // profile on a face seen from the front, two eyes of different kinds at different
        // heights, a mouth that slants.
        if (y > -0.16 && y < 0.13) {
          // the nose swings to one side as it comes down, and stands well out
          const u = Math.min(1, (0.13 - y) / 0.25), w = 0.045 + 0.04 * u;
          const tip = y < -0.12 ? 1 - (-0.12 - y) / 0.04 : 1;
          const dn = Math.abs(x + 0.085 * u);
          if (dn < w) z += (0.02 + 0.15 * u ** 1.3) * (1 - dn / w) * tip;
        }
        z += 0.035 * smooth(0.105, 0.145, y) * (1 - smooth(0.17, 0.21, y)) * (1 - smooth(0.24, 0.31, ax));   // brow
        if (x < 0) {   // this eye: a small sunk slit
          const de = Math.hypot(ax - 0.13, (y - 0.05) / 0.55);
          if (de < 0.075) z -= 0.055 * (1 - de / 0.075);
          if (de < 0.06) slit[i] = 1;
        } else {       // that eye: a wide disc, set higher, staring
          const de = Math.hypot(ax - 0.15, y - 0.135);
          if (de < 0.115) { z += 0.035 * (1 - de / 0.115); eye[i] = de < 0.05 ? 1 : 0.5; }
        }
        const dc = Math.hypot(ax - 0.21, y + 0.02);
        if (dc < 0.08) { z += 0.016 * (1 - dc / 0.08); x += sx * 0.012 * (1 - dc / 0.08); }   // cheekbone
        const mx = Math.abs(x - 0.045), my = y + 0.3 * (x - 0.045);   // the mouth: off centre, on a slant
        if (my < -0.178 && my > -0.214) { z += 0.024 * tri(mx / 0.11); if (mx < 0.1) lip[i] = 1; }    // upper lip
        if (my < -0.212 && my > -0.224 && mx < 0.09) z -= 0.022;                                         // mouth
        if (my < -0.224 && my > -0.262) { z += 0.02 * tri(mx / 0.09); if (mx < 0.08) lip[i] = 1; }    // lower lip
        if (y < -0.3 && y > -0.44) z += 0.03 * Math.sqrt(tri(ax / 0.12)) * tri((y + 0.37) / 0.07);   // chin
      }
      if (ax > 0.2 && ear < 1) x += sx * (sx > 0 ? 0.17 : 0.06) * Math.sqrt(1 - ear);   // ears: one of them far too big
      // the head is cut in two along a slant and the halves no longer line up
      if (x > 0.03 + 0.28 * y) { side[i] = 1; y += 0.075; z -= 0.04; x += 0.025; }
      // and the whole of it leans: the crown one way, the jaw the other
      if (y > 0.08) x += 0.16 * (y - 0.08);
      if (y < -0.18) x -= 0.16 * (-0.18 - y);
      pos.setXYZ(i, x * HEAD_S, y * HEAD_S, z * HEAD_S);
    }
    g.setAttribute('hair', new THREE.Float32BufferAttribute(hair, 1));
    g.setAttribute('side', new THREE.Float32BufferAttribute(side, 1));
    g.setAttribute('eye', new THREE.Float32BufferAttribute(eye, 1));
    g.setAttribute('lip', new THREE.Float32BufferAttribute(lip, 1));
    g.setAttribute('slit', new THREE.Float32BufferAttribute(slit, 1));
    return g;
  }
  const headFacets = facet(sculptHead());
  {
    // Painted in flat planes, in the page's four colours: one half of the face left as pale
    // wood, the other half teal, the hair ink, the mouth red, and eyes of cream with ink pupils.
    const A = headFacets.attributes, n = A.normal, cols = [];
    const avg = (a, i) => (a.getX(i) + a.getX(i + 1) + a.getX(i + 2)) / 3;
    const pale = new THREE.Color('#ecd2a8'), mid = new THREE.Color('#c49a6c'), c = new THREE.Color();
    const teal = new THREE.Color(P.teal), tealDeep = new THREE.Color('#34504f'), ink = new THREE.Color(P.dark);
    const red = new THREE.Color(P.red), white = new THREE.Color(P.cream);
    for (let i = 0; i < n.count; i += 3) {
      const z = avg(n, i), front = smooth(0.1, 0.7, z), e = avg(A.eye, i);
      if (avg(A.side, i) > 0.5) c.lerpColors(tealDeep, teal, front); else c.lerpColors(mid, pale, front);
      if (avg(A.hair, i) > 0.5) c.copy(ink);
      if (avg(A.lip, i) > 0.5) c.copy(red);
      if (e > 0.25) c.copy(e > 0.7 ? ink : white);
      if (avg(A.slit, i) > 0.3) c.copy(ink);
      for (let k = 0; k < 3; k++) cols.push(c.r, c.g, c.b);
    }
    headFacets.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    for (const name of ['hair', 'side', 'eye', 'lip', 'slit']) headFacets.deleteAttribute(name);
  }
  const headMat = toon(PIECE_TONE, { vertexColors: true });
  function makePiece(headRot) {
    const head = new THREE.Mesh(headFacets, headMat);
    head.position.y = HEAD_Y;
    head.rotation.copy(headRot);
    const g = new THREE.Group();
    g.add(lit(new THREE.Mesh(bodyGeo, woodMat)), lit(head));
    g.scale.setScalar(PIECE_S);
    return g;
  }

  // the one piece in the tower stands at the top, by the contact floor (clicking it is the easter egg)
  const topPiece = makePiece(new THREE.Euler(0.62, -0.12, -0.16));   // chin down towards the visitor below, head cocked
  scene.add(topPiece);
  const topHalo = new THREE.Group();
  topHalo.add(new THREE.Mesh(new THREE.CircleGeometry(1.0, 22), new THREE.MeshBasicMaterial({ color: P.cream, fog: false })),
    new THREE.Group());
  scene.add(topHalo);
  {
    const end = new THREE.Vector3(), endT = new THREE.Vector3();
    climbPose(1, end, endT, new THREE.Vector3());
    const i = Math.round((climbAngle(1) + 0.8) / STEP_ARC), a = i * STEP_ARC;
    topPiece.position.set(Math.cos(a) * 3.0, helixY(a) + 0.07, Math.sin(a) * 3.0);
    topPiece.lookAt(end.x, topPiece.position.y, end.z);
    const head = topPiece.position.clone().setY(topPiece.position.y + HEAD_Y * PIECE_S);
    topHalo.position.copy(head).addScaledVector(head.clone().sub(end).normalize(), 1.6);
    topHalo.lookAt(end);
  }
  // clicked, it hops and turns once on the spot
  const topBaseY = topPiece.position.y, topBaseQ = topPiece.quaternion.clone();
  const qSpin = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0);
  let hopT0 = null;
  function hopPiece(t) {
    if (hopT0 !== null) return;
    hopT0 = t;
    onEgg();
  }
  function animateHop(t) {
    if (hopT0 === null) return;
    const u = Math.min(1, (t - hopT0) / 1.1);
    topPiece.position.y = topBaseY + Math.sin(Math.PI * u) * 0.8;
    topPiece.quaternion.copy(topBaseQ).multiply(qSpin.setFromAxisAngle(UP, Math.PI * 2 * THREE.MathUtils.smootherstep(u, 0, 1)));
    if (u >= 1) hopT0 = null;
  }
  const isPiecePart = o => { for (; o; o = o.parent) if (o === topPiece) return true; return false; };

  // ── Floating paper sheets in the stairwell (the CV pages) ──
  const papers = [];
  // typewritten sheet: header bar, a few lines of "text", a red stamp
  const paperTex = (() => {
    const c = document.createElement('canvas'); c.width = 128; c.height = 176;
    const x = c.getContext('2d');
    seed = 314;
    x.fillStyle = P.cream; x.fillRect(0, 0, 128, 176);
    x.fillStyle = P.ink; x.fillRect(12, 14, 70, 10);
    x.fillStyle = P.red; x.fillRect(96, 12, 20, 20);
    x.fillStyle = P.grey;
    for (let i = 0; i < 9; i++) x.fillRect(12, 42 + i * 13, 50 + rand() * 54, 4);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const paperMat = toon('#ffffff', { side: THREE.DoubleSide, map: paperTex });
  const paperGeo = new THREE.PlaneGeometry(0.26, 0.36);
  seed = 99;
  for (let i = 0; i < 0; i++) {
    const m = lit(new THREE.Mesh(paperGeo, paperMat), false);
    const r = 0.55 + rand() * (R_IN - 0.95), a = rand() * Math.PI * 2;
    m.position.set(Math.cos(a) * r, 10 + rand() * (H - 8), Math.sin(a) * r);
    m.rotation.set(rand() * 6, rand() * 6, rand() * 6);
    m.userData = { sp: 0.15 + rand() * 0.35, rs: (rand() - 0.5) * 0.8 };
    scene.add(m); papers.push(m);
  }

  // ── Shafts of light and dust ──
  // A few pale, hard-edged bands of light slant down the stairwell onto each floor's wall, along
  // that floor's light. They are parallel strips seen from the side, never a fan: on the opening
  // look up the well they would line up into rays, so there they are faded out altogether.
  const shaftMat = new THREE.MeshBasicMaterial({
    color: P.cream, vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
    depthWrite: false, side: THREE.DoubleSide, fog: false,
  });
  const shafts = [];
  const shaftGroup = new THREE.Group();
  seed = 271;
  for (const gl of glows) {
    const f = gl.f;
    const hit = wallHit(f.stop), dir = sunDir(hit.a, new THREE.Vector3());
    gl.shaft = shaftMat.clone();   // each floor's bands show only while the visitor is on it
    for (const [off, dy, w] of [[-0.6, 0.9, 0.46], [0.44, 1.5, 0.85]]) {
      const a = hit.a + off + (rand() - 0.5) * 0.12, r = R_WALL - 0.5;
      const foot = new THREE.Vector3(Math.cos(a) * r, hit.y + dy, Math.sin(a) * r);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(18, 3));
      // three pairs of corners (foot, part-way, top): brightest part-way up, gone at both ends
      geo.setAttribute('color', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0], 3));
      geo.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4]);
      const mesh = new THREE.Mesh(geo, gl.shaft);
      mesh.frustumCulled = false;
      shaftGroup.add(mesh);
      shafts.push({ pos: geo.attributes.position, pts: [foot, foot.clone().addScaledVector(dir, 2.2), foot.clone().addScaledVector(dir, 6)], w: w / 2 });
    }
  }
  shaftGroup.visible = false; scene.add(shaftGroup);
  // each strip turns about its own length to face the visitor
  const shSide = new THREE.Vector3(), shAxis = new THREE.Vector3();
  function faceShafts() {
    for (const s of shafts) {
      shAxis.subVectors(s.pts[2], s.pts[0]);
      shSide.subVectors(camera.position, s.pts[1]).cross(shAxis).normalize().multiplyScalar(s.w);
      for (let i = 0; i < 3; i++) {
        const p = s.pts[i];
        s.pos.setXYZ(i * 2, p.x - shSide.x, p.y - shSide.y, p.z - shSide.z);
        s.pos.setXYZ(i * 2 + 1, p.x + shSide.x, p.y + shSide.y, p.z + shSide.z);
      }
      s.pos.needsUpdate = true;
    }
  }

  // dust: small square motes drifting up around the visitor, wrapped to a band about their height
  const DUST = mobile ? 70 : 150;
  const dustMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uCamY: shade.uCamY, uPx: { value: 400 }, uColor: { value: new THREE.Color(P.cream) } },
    vertexShader: `uniform float uTime, uCamY, uPx; attribute float aS; varying float vA;
      void main(){
        vec3 p = position;
        float band = mod(p.y + uTime * (.04 + .09 * aS) - uCamY, 14.);
        p.y = uCamY + band - 6.;
        p.x += sin(uTime * .21 + aS * 40.) * .22; p.z += cos(uTime * .17 + aS * 23.) * .22;
        vec4 mv = viewMatrix * vec4(p, 1.);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = min(5., uPx * projectionMatrix[1][1] * (.016 + .028 * aS) / -mv.z);
        vA = smoothstep(0., 1.5, band) * smoothstep(14., 12.5, band) * smoothstep(.7, 2.2, -mv.z) * (.2 + .4 * fract(aS * 7.));
      }`,
    fragmentShader: 'uniform vec3 uColor; varying float vA; void main(){ gl_FragColor = vec4(uColor, vA); }',
    transparent: true, depthWrite: false,
  });
  const dust = (() => {
    const pos = [], sz = [];
    seed = 1618;
    for (let i = 0; i < DUST; i++) {
      const r = Math.sqrt(rand()) * (R_OUT - 0.2), a = rand() * Math.PI * 2;
      pos.push(Math.cos(a) * r, rand() * 14, Math.sin(a) * r);
      sz.push(rand());
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aS', new THREE.Float32BufferAttribute(sz, 1));
    const pts = new THREE.Points(g, dustMat);
    pts.frustumCulled = false;
    pts.visible = false; scene.add(pts);
    return pts;
  })();

  // ── Post: linear → sRGB, gouache mottling, paper fibre, cut-paper edges, grain ──
  // half float keeps the darks of the linear scene from banding, but not every GPU can render
  // into it, and an unrenderable target is a black screen rather than an error
  const floatTarget = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
  const target = new THREE.WebGLRenderTarget(1, 1, { samples: 4, type: floatTarget ? THREE.HalfFloatType : THREE.UnsignedByteType });
  const quadVert = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';
  const HASH = 'float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }';
  // the paper itself never moves, so its noise is baked once per resize, not per frame:
  // rg = hand-cut wobble, b = gouache mottling, a = paper fibres
  const paperTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const paperBake = new THREE.ShaderMaterial({
    uniforms: { uRes: { value: new THREE.Vector2() } },
    vertexShader: quadVert,
    fragmentShader: `
      uniform vec2 uRes; varying vec2 vUv;
      ${HASH}
      float noise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y); }
      float fbm(vec2 p){ float v = 0., a = .5; for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.03; a *= .5; } return v; }
      void main(){
        vec2 px = vUv * uRes;
        gl_FragColor = vec4(fbm(px / 38.), fbm(px / 38. + 7.3), fbm(px / 210.), fbm(px * vec2(.9, .14) / 5.));
      }`,
    depthTest: false, depthWrite: false,
  });
  let paperDirty = true;
  const post = new THREE.ShaderMaterial({
    uniforms: { tDiffuse: { value: target.texture }, tPaper: { value: paperTarget.texture }, uTime: { value: 0 }, uQuiet: { value: 0 }, uRes: { value: new THREE.Vector2() } },
    vertexShader: quadVert,
    fragmentShader: `
      uniform sampler2D tDiffuse, tPaper; uniform float uTime, uQuiet; uniform vec2 uRes; varying vec2 vUv;
      vec3 toSRGB(vec3 c){ c = clamp(c, 0., 1.); return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c)); }
      vec3 tex(vec2 uv){ return toSRGB(texture2D(tDiffuse, uv).rgb); }
      ${HASH}
      float lum(vec3 c){ return dot(c, vec3(.299, .587, .114)); }
      void main(){
        vec2 px = vUv * uRes;
        vec4 n = texture2D(tPaper, vUv);
        vec2 wob = (n.rg - .5) * 2.4 / uRes;                                        // hand-cut wobble
        vec3 c = tex(vUv + wob);
        vec2 o = 1.2 / uRes;
        float gx = lum(tex(vUv + vec2(o.x, 0.))) - lum(tex(vUv - vec2(o.x, 0.)));
        float gy = lum(tex(vUv + vec2(0., o.y))) - lum(tex(vUv - vec2(0., o.y)));
        c *= 1. - smoothstep(.06, .35, length(vec2(gx, gy))) * .32;               // cut-paper edges
        c *= .96 + .07 * n.b;                                                       // gouache mottling
        c *= .95 + .07 * n.a;                                                       // paper fibres
        vec3 ink = vec3(.06, .05, .045), paper = vec3(.985, .965, .93);
        c = ink + clamp(c, 0., 1.) * (paper - ink) * 1.06;                          // print tone
        c += (hash(px + fract(uTime) * 91.) - .5) * .035;                           // grain
        c *= mix(.93, 1., smoothstep(1.05, .3, length((vUv - .5) * vec2(1.1, 1.))));
        c = mix(c, vec3(lum(c)) * vec3(1.03, 1., .96), .8 * uQuiet); c = mix(c, vec3(.085, .075, .068), .72 * uQuiet);
        gl_FragColor = vec4(c, 1.);
      }`,
    depthTest: false, depthWrite: false,
  });
  const postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), post);
  const postScene = new THREE.Scene();
  postScene.add(postQuad);
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  // Sized from the canvas box (100vw × 100vh), not the window: a phone's address bar showing
  // or hiding changes innerHeight mid-scroll, and reallocating every target then stutters
  // (and stretched the picture, since the canvas itself stays 100vh tall).
  let sized = '';
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;   // hidden (plain page) or collapsed: a zero-size target is an incomplete framebuffer
    const pr = renderer.getPixelRatio();   // follows the adaptive quality level
    if (`${w}x${h}@${pr}` === sized) return;
    sized = `${w}x${h}@${pr}`;
    renderer.setSize(w, h, false);
    const pw = Math.max(1, Math.floor(w * pr)), ph = Math.max(1, Math.floor(h * pr));
    target.setSize(pw, ph);
    paperTarget.setSize(pw, ph);
    camera.aspect = w / h;
    camera.fov = w < h ? 95 : 82;
    camera.updateProjectionMatrix();
    post.uniforms.uRes.value.set(w * pr, h * pr);
    paperBake.uniforms.uRes.value.set(w * pr, h * pr);
    dustMat.uniforms.uPx.value = h * pr / 2;
    paperDirty = true;
  }
  addEventListener('resize', resize);
  resize();

  // ── Warm-up: compile every shader before the first frame, including the variants for the
  //    pictures that arrive later, so the climb never stalls on a poster coming into view.
  //    Where the browser compiles in parallel this stays off the main thread. ──
  const ready = (() => {
    const dummy = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    dummy.colorSpace = THREE.SRGBColorSpace;
    const later = new THREE.Group();   // never added to the scene
    const quad = new THREE.PlaneGeometry(1, 1);
    for (const m of [pictureMat(dummy, { value: 1 }, 1, 1, false),
      new THREE.MeshBasicMaterial({ map: dummy, transparent: true, alphaTest: 0.5 })]) later.add(new THREE.Mesh(quad, m));
    // programs depend on the target they draw into, so compile each pass against its own
    renderer.setRenderTarget(target);
    // lit surfaces have two programs each, with and without the shadow: the lowest quality level
    // turns the shadow off, and must not stop to compile at the moment the page is struggling
    sun.castShadow = false;
    const jobs = [renderer.compileAsync(scene, camera)];
    sun.castShadow = true;
    jobs.push(renderer.compileAsync(scene, camera), renderer.compileAsync(later, camera, scene));
    renderer.setRenderTarget(paperTarget);
    postQuad.material = paperBake;
    jobs.push(renderer.compileAsync(postScene, postCam));
    renderer.setRenderTarget(null);
    postQuad.material = post;
    jobs.push(renderer.compileAsync(postScene, postCam));
    return Promise.race([Promise.all(jobs), new Promise(r => setTimeout(r, 4000))]);
  })();

  // ── Picking: posters (and the piece at the top) are clickable once the climb has started ──
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2(), pointerPx = new THREE.Vector2();
  let hovered = null, mouseSeen = false, climbing = false, pickTick = 0;
  function pickAt(clientX, clientY) {
    if (!climbing) return null;
    ndc.set(clientX / canvas.clientWidth * 2 - 1, -(clientY / canvas.clientHeight) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.intersectObjects(prog > 0.9 ? [...pickables, topPiece] : pickables, true)[0];
    return hit && hit.distance < 16 ? hit.object : null;
  }
  const onCanvasMove = e => { if (e.pointerType === 'mouse') { pointerPx.set(e.clientX, e.clientY); mouseSeen = true; } };
  const onCanvasLeave = () => { mouseSeen = false; };
  const onCanvasClick = e => {
    if (skipClick) { skipClick = false; return; }
    const hit = pickAt(e.clientX, e.clientY);
    if (!hit) return;
    if (isPiecePart(hit)) hopPiece(time);
    else onPick({ ...hit.userData });
  };
  canvas.addEventListener('pointermove', onCanvasMove);
  canvas.addEventListener('pointerleave', onCanvasLeave);
  canvas.addEventListener('click', onCanvasClick);
  function updateHover(ease) {
    // the camera keeps moving under a still mouse, so re-pick every few frames
    let next = null;
    if (climbing && mouseSeen && (pickTick++ % 3 === 0)) next = pickAt(pointerPx.x, pointerPx.y);
    else if (climbing && mouseSeen) next = hovered;
    if (next !== hovered) { hovered = next; if (!gripped) canvas.style.cursor = next ? (next.userData.index === 0 && toys[next.userData.floor] ? 'grab' : 'pointer') : ''; }
    for (const m of pickables) {
      const g = m.parent, s = m === hovered ? 1.04 : 1;
      if (Math.abs(g.scale.x - s) > 0.001) g.scale.setScalar(g.scale.x + (s - g.scale.x) * ease(0.2));
    }
  }

  // 只有鼠标附近几级轻轻往下沉，弹簧从当前速度接着走，全停了就不再算
  const sx = new Float32Array(stepCount), sv = new Float32Array(stepCount), st = new Float32Array(stepCount), shown = new Float32Array(stepCount);
  const softPos = soffit.geometry.attributes.position, softCol = soffit.geometry.attributes.color, baseY = softPos.array.slice(), baseC = softCol.array.slice();
  const stepBase = Array.from({ length: stepCount }, (_, i) => { const c = new THREE.Color(); steps.getColorAt(i, c); return c; });
  const tc = new THREE.Color(), tm = new THREE.Matrix4();
  let alive = false, tick = 0, px = -1, py = -1, near = -1;
  const aim = i => { if (i === near) return; near = i; st.fill(0); if (i >= 0) for (let k = -4; k <= 4; k++) if (i + k >= 0 && i + k < stepCount) st[i + k] = Math.exp(-k * k / 3); alive = true; };
  const onMove = e => { if (e.pointerType === 'mouse') { px = e.clientX; py = e.clientY; } };
  canvas.addEventListener('pointermove', onMove); canvas.addEventListener('pointerleave', () => { px = -1; aim(-1); });
  function stepAt(x, y) {
    ndc.set(x / canvas.clientWidth * 2 - 1, -(y / canvas.clientHeight) * 2 + 1); raycaster.setFromCamera(ndc, camera);
    const h = raycaster.intersectObjects([soffit, steps], false)[0];
    return !h ? -1 : h.object === steps ? h.instanceId : Math.floor(h.faceIndex / 4);
  }
  function wave(n) {
    if (px >= 0 && tick++ % 4 === 0) { aim(toyAt(px, py) ? -1 : stepAt(px, py)); px = -1; }
    if (!alive) return;
    const dt = Math.min(n / 60, .05); let any = false;
    for (let i = 0; i < stepCount; i++) {
      sv[i] += ((st[i] - sx[i]) * 34 - sv[i] * 9.5) * dt; sx[i] += sv[i] * dt;
      if (Math.abs(sv[i]) < .002 && Math.abs(st[i] - sx[i]) < .002) { sx[i] = st[i]; sv[i] = 0; } else any = true;
      const e = sx[i]; if (Math.abs(e - shown[i]) < .002 && e !== 0) continue; if (e === shown[i]) continue; shown[i] = e;
      const dy = -.13 * e, light = Math.max(0, e) * .24;
      steps.getMatrixAt(i, tm); tm.elements[13] = helixY(i * STEP_ARC) + dy; steps.setMatrixAt(i, tm); steps.setColorAt(i, tc.copy(stepBase[i]).lerp(TURN[Math.floor(i / STEPS_PER_TURN)], Math.max(0, e) * .45));
      for (let k = i * 12; k < i * 12 + 12; k++) { softPos.array[k * 3 + 1] = baseY[k * 3 + 1] + dy; for (let q2 = 0; q2 < 3; q2++) { const b0 = baseC[k * 3 + q2]; softCol.array[k * 3 + q2] = b0 + (1 - b0) * light; } }
    }
    steps.instanceMatrix.needsUpdate = steps.instanceColor.needsUpdate = softPos.needsUpdate = softCol.needsUpdate = true; alive = any;
  }
  // ── 手伸进画里：每层中间那张画 ──
  let gripped = null, toyBusy = false, skipClick = false;
  const plane = new THREE.Plane(), pn = new THREE.Vector3(), pw = new THREE.Vector3();
  const mainPic = id => pickables.find(m => m.userData.floor === id && m.userData.index === 0);
  function toyAt(x, y) { const o = pickAt(x, y); return o && o.userData.index === 0 && toys[o.userData.floor] && toys[o.userData.floor].tex ? o : null; }
  function uvOn(o, x, y) {
    ndc.set(x / canvas.clientWidth * 2 - 1, -(y / canvas.clientHeight) * 2 + 1); raycaster.setFromCamera(ndc, camera);
    o.updateWorldMatrix(true, false); plane.setFromNormalAndCoplanarPoint(pn.set(0, 0, 1).transformDirection(o.matrixWorld), o.getWorldPosition(pw));
    if (!raycaster.ray.intersectPlane(plane, pw)) return null; o.worldToLocal(pw); const g = o.geometry.parameters; return [pw.x / g.width + .5, .5 - pw.y / g.height];
  }
  canvas.addEventListener('pointerdown', e => { skipClick = false; const o = toyAt(e.clientX, e.clientY); if (!o) return; const uv = uvOn(o, e.clientX, e.clientY); if (!uv) return; skipClick = true; gripped = o; toys[o.userData.floor].down(...uv); try { canvas.setPointerCapture(e.pointerId); } catch (err) {} canvas.style.cursor = 'grabbing'; });
  canvas.addEventListener('pointermove', e => { if (!gripped) return; const uv = uvOn(gripped, e.clientX, e.clientY); if (uv) toys[gripped.userData.floor].move(...uv); });
  const letGo = () => { if (!gripped) return; toys[gripped.userData.floor].up(); gripped = null; canvas.style.cursor = ''; };
  canvas.addEventListener('pointerup', letGo); canvas.addEventListener('pointercancel', letGo);
  canvas.addEventListener('touchstart', e => { const t0 = e.touches[0]; if (e.touches.length === 1 && toyAt(t0.clientX, t0.clientY)) e.preventDefault(); }, { passive: false });
  function playToys(n) { toyBusy = false; for (const f of floors) { const t0 = toys[f.id]; if (!t0 || !t0.tex) continue; if (gripped && gripped.userData.floor !== f.id) continue; if (!gripped && (prog < f.range[0] - .04 || prog > f.range[1] + .04)) continue; if (t0.tick(Math.min(n / 60, .05))) { t0.tex.needsUpdate = true; toyBusy = true; } } }
  // ── 爬楼小人：滚动一格他跑一步；到 Well Down! 那层才露出本来的颜色 ──
  const runner = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, alphaTest: .4, fog: false })), blob = new THREE.Mesh(new THREE.CircleGeometry(.24, 18), new THREE.MeshBasicMaterial({ color: '#2b2420', transparent: true, opacity: .35, depthWrite: false }));
  runner.visible = blob.visible = false; blob.rotation.x = -Math.PI / 2; scene.add(runner, blob); runner.center.set(.5, .03);
  if (runSheet) new THREE.TextureLoader().load(runSheet, t0 => { t0.colorSpace = THREE.SRGBColorSpace; t0.repeat.set(1 / 16, 1); runner.material.map = t0; runner.material.needsUpdate = true; runner.scale.set(.75 * .8, .8, 1); runner.userData.ok = true; });
  const BLACK = new THREE.Color('#2b2420'), PLAIN = new THREE.Color('#ffffff'); let runA = 0, runV = 0;
  function run(u, blend, n) {
    const want = climbAngle(u) + LEAD, was = runA; if (!runA) runA = want;
    runV += ((want - runA) * 60 - runV * 13) * Math.min(n / 60, .05); runA += runV * Math.min(n / 60, .05);
    const show = runner.userData.ok && blend > .9 && prog < .9; runner.visible = blob.visible = show; if (!show) return;
    const k = runA / STEP_ARC, i = Math.floor(k), f = k - i, y = helixY((i + THREE.MathUtils.smoothstep(f, .45, 1)) * STEP_ARC) + .07, rr = 2.75;
    runner.position.set(Math.cos(runA) * rr, y + Math.sin(f * Math.PI) * .07, Math.sin(runA) * rr); blob.position.set(Math.cos(runA) * rr, y + .012, Math.sin(runA) * rr);
    const moving = Math.abs(runV) > .02; runner.material.map.offset.x = (moving ? ((Math.floor(runA * 21) % 16) + 16) % 16 : 14) / 16; 
    const wd = floors.find(f0 => f0.id === 'wd').range, on = THREE.MathUtils.smoothstep(prog, wd[0] - .05, wd[0] - .01) * (1 - THREE.MathUtils.smoothstep(prog, wd[1] + .01, wd[1] + .05)); runner.material.color.copy(BLACK).lerp(PLAIN, on);
  }
  // ── Context loss: hand over to the plain page ──
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); running = false; cancelAnimationFrame(raf); onLost(); });

  // ── Adaptive quality: drop resolution, then MSAA, before giving up ──
  //    The light follows the same ladder: a smaller shadow map at the middle level, and at the
  //    lowest no shadow, shafts or dust at all.
  const QUALITY = [dpr, Math.min(dpr, 1), 0.75];
  let level = 0, samples = [], slowReported = false, held = false;
  function applyLight() {
    const fx = level < QUALITY.length - 1;
    sun.castShadow = fx;
    shaftGroup.visible = dust.visible = false;
    const size = level === 0 && !mobile ? 2048 : 1024;
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.setScalar(size);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    }
    shadowDirty = true;
  }
  function measure(dtMs) {
    if (held || dtMs > 250) return;   // tab switch or a hitch, not a real frame
    samples.push(dtMs);
    if (samples.length < 90) return;
    const sorted = samples.slice(20).sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    samples = [];
    const budget = [24, 30, 34][level];
    if (median <= budget) return;
    if (level < QUALITY.length - 1) {
      level++;
      renderer.setPixelRatio(QUALITY[level]);
      if (target.samples) { target.samples = 0; target.dispose(); }
      applyLight();
      resize();
    } else if (!slowReported) {
      slowReported = true;
      onSlow();
    }
  }

  // ── Frame loop ──
  const hp = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const cp = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const tmpP = new THREE.Vector3(), tmpT = new THREE.Vector3(), tmpU = new THREE.Vector3();
  const camRight = new THREE.Vector3(), camUp = new THREE.Vector3();
  let hush = 0, hushGoal = 0, goal = 0, prog = 0, running = false, raf = 0, first = true, time = 0, last = 0, drawn = 0, skipped = false;

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dtMs = now - last;
    last = now;
    time += Math.min(dtMs / 1000, 0.1);
    // while only the floating paper and the grain move, every other frame is enough
    const settled = !first && Math.abs(goal - prog) < 1e-4 && mouseS.distanceToSquared(mouse) < 1e-6 && hopT0 === null && !alive && px < 0 && !toyBusy && !gripped && Math.abs(runV) < .01;
    if (settled && !skipped) { skipped = true; return; }
    skipped = false;
    const t = time;
    if (!first) measure(dtMs);
    // the easing rates below are per 60 Hz frame: scale them by the time since the last drawn
    // frame, so 120 Hz screens and skipped frames move at the same speed
    const n = first ? 1 : Math.min(now - drawn, 100) / (1000 / 60);
    drawn = now;
    hush += (hushGoal - hush) * (1 - Math.pow(.9, n)); post.uniforms.uQuiet.value = hush; time -= Math.min(dtMs / 1000, .1) * hush;
    const ease = rate => 1 - Math.pow(1 - rate, n);
    prog = first ? goal : prog + (goal - prog) * ease(0.08);
    first = false;

    const turn = THREE.MathUtils.smoothstep(prog, 0, 0.075);   // the view rolls a little before the climb
    const blend = THREE.MathUtils.smoothstep(prog, 0.07, 0.15);
    mouseS.lerp(mouse, ease(0.05));
    animateHop(t);
    heroPose(turn * 0.5, ...hp);
    const u = progToClimb(prog);
    climbPose(u, ...cp);
    tmpP.lerpVectors(hp[0], cp[0], blend);
    tmpT.lerpVectors(hp[1], cp[1], blend);
    tmpU.lerpVectors(hp[2], cp[2], blend).normalize();
    camera.position.copy(tmpP);
    camera.up.copy(tmpU);
    camera.lookAt(tmpT);
    if (blend > 0) {
      // on the climb the pointer slides the eye sideways and turns the head a little the same
      // way, so the handrail moves against the wall behind it
      const mx = mouseS.x * blend, my = -mouseS.y * blend;
      camRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
      camUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
      camera.position.addScaledVector(camRight, mx * 0.16).addScaledVector(camUp, my * 0.09);
      camera.lookAt(tmpT.addScaledVector(camRight, mx * 0.34).addScaledVector(camUp, my * 0.2));
    }
    climbing = blend > 0.95;
    updateHover(ease); wave(n); playToys(n); run(u, blend, n);
    { const keys = [[0, '#e6dcc8'], [.12, '#e2d3b4'], [.27, '#e2d3b4'], [.35, '#bdeadd'], [.47, '#bdeadd'], [.55, '#f7c2ae'], [.67, '#f7c2ae'], [.74, '#ccd4e6'], [.84, '#ccd4e6'], [.93, '#f4f4f2'], [2, '#f4f4f2']];
      let j = 0; while (prog > keys[j + 1][0]) j++; tc.set(keys[j][1]).lerp(new THREE.Color(keys[j + 1][1]), (prog - keys[j][0]) / (keys[j + 1][0] - keys[j][0]));
      wallMat.color.copy(tc); scene.background.copy(tc); scene.fog.color.copy(tc); }

    // light: aimed at the wall ahead, pictures of the current floor brought up, the rest held back
    shade.uCamY.value = camera.position.y;
    shade.uHero.value = 1 - blend;
    aimSun(u);
    for (const g of glows) {
      const r = g.f.range;
      const on = THREE.MathUtils.smoothstep(prog, r[0] - 0.07, r[0] - 0.01) * (1 - THREE.MathUtils.smoothstep(prog, r[1] + 0.01, r[1] + 0.07));
      g.glow.value = DIM + (1 - DIM) * on;
      g.shaft.opacity = SHAFT * on * blend;
    }
    if (shaftGroup.visible) {
      faceShafts();
      dustMat.uniforms.uTime.value = t;
    }
    // the shadow is redrawn only while the light is moving (or the piece is hopping), and then on
    // alternate frames: it turns slowly enough that a frame's lag cannot be seen
    if (sun.castShadow && (shadowDirty || hopT0 !== null) && (shadowTick = !shadowTick)) { renderer.shadowMap.needsUpdate = true; shadowDirty = false; }

    for (const p of papers) {
      if (hush > .95) break;
      p.position.y += p.userData.sp * 0.006 * n;
      if (p.position.y > H + 2) p.position.y = 10;
      p.rotation.y += p.userData.rs * 0.01 * n;
      p.rotation.x += p.userData.rs * 0.006 * n;
    }
    // load a floor's pictures a little before its caption comes up
    for (const f of floors) if (loaders[f.id] && prog > f.range[0] - 0.14) loaders[f.id]();

    if (paperDirty) {
      postQuad.material = paperBake;
      renderer.setRenderTarget(paperTarget);
      renderer.render(postScene, postCam);
      postQuad.material = post;
      paperDirty = false;
    }
    post.uniforms.uTime.value = t;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(postScene, postCam);
    onProgress(prog);
  }

  // load everything else in the background once the first frames are out
  setTimeout(() => {
    const queue = floors.filter(f => loaders[f.id]);
    const next = () => { const f = queue.shift(); if (!f) return; loaders[f.id](); setTimeout(next, 400); };
    next();
  }, 1200);

  return {
    ready,   // resolves once the shaders are compiled
    setQuiet(q) { hushGoal = q; },
    snapQuiet(q) { hush = hushGoal = q; },
    setGoal(p) { goal = Math.max(0, Math.min(1, p)); },
    snap(p) { goal = prog = Math.max(0, Math.min(1, p)); },
    get progress() { return prog; },
    start() {
      if (running) return;
      running = true;
      resize();   // the window may have changed while the plain page hid the canvas
      last = drawn = performance.now();
      samples = [];
      raf = requestAnimationFrame(frame);
    },
    stop() { running = false; cancelAnimationFrame(raf); },
    get quality() { return level; },
    // ?debug only: hold one quality level, to look at it or time it
    ...(location.search.includes('debug') ? { setQuality(n) {
      held = true;
      level = Math.max(0, Math.min(QUALITY.length - 1, n));
      renderer.setPixelRatio(QUALITY[level]);
      const s = level ? 0 : 4;
      if (target.samples !== s) { target.samples = s; target.dispose(); }
      applyLight(); resize();
    } } : {}),
    dispose() {
      this.stop();
      removeEventListener('resize', resize);
      removeEventListener('pointermove', onPointer);
      canvas.removeEventListener('pointermove', onCanvasMove);
      canvas.removeEventListener('pointerleave', onCanvasLeave);
      canvas.removeEventListener('click', onCanvasClick);
      renderer.dispose();
    },
  };
}
