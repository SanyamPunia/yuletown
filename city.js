import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// A snowy town built from primitives. Static parts are merged into a few meshes by material,
// so the whole town costs a handful of draw calls. Cars, smoke, lights and footprints animate.

const V3 = THREE.Vector3;
const TAU = Math.PI * 2;
const SNOW = '#f3f6fb', SNOW_SH = '#e2e8f2';

// Walkable layout, in world units. Santa's plaza is the middle.
export const LAYOUT = {
  plaza: { x: 5.5, z0: -3, z1: 4.5 },
  road: { x0: 5.5, x1: 8, zb0: -5.5, zb1: -3, zf0: 4.5, zf1: 7 },
  walk: { x: 9.2, z0: -6.7, z1: 9.4 },
};

function rng(seed) {
  return () => { seed |= 0; seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

export function buildCity(scene, renderer) {
  const R = rng(1225);
  const rr = (a, b) => a + (b - a) * R();
  const pick = a => a[Math.floor(R() * a.length)];
  const buckets = {};
  const stack = [new THREE.Matrix4()];
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new V3(), _c = new THREE.Color();
  const mat = (x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, sx = 1, sy = 1, sz = 1) =>
    new THREE.Matrix4().compose(new V3(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ')), _s.set(sx, sy, sz));
  const push = m => stack.push(stack[stack.length - 1].clone().multiply(m));
  const pop = () => stack.pop();
  // FLAT routes base geometry to a mesh that receives but does not cast shadows, for rows whose shadows never reach
  // the screen. DETAIL marks parts that far rows skip. Both only change where geometry goes, never which random numbers are drawn, so the layout is identical.
  let FLAT = false, DETAIL = false, LOD = false;
  const detail = fn => { const o = DETAIL; DETAIL = true; fn(); DETAIL = o; };
  function put(bucket, geo, color, m) {
    if (LOD && DETAIL) { geo.dispose(); return; }
    if (bucket === 'base' && FLAT) bucket = 'flat';
    let g = geo.index ? geo.toNonIndexed() : geo;
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    if (m) g.applyMatrix4(m);
    g.applyMatrix4(stack[stack.length - 1]);
    const n = g.attributes.position.count, a = new Float32Array(n * 3);
    _c.set(color);
    for (let i = 0; i < n; i++) { a[i * 3] = _c.r; a[i * 3 + 1] = _c.g; a[i * 3 + 2] = _c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    (buckets[bucket] ||= []).push(g);
  }
  const box = (b, w, h, d, c, x, y, z, ry = 0, rx = 0, rz = 0) => put(b, new THREE.BoxGeometry(w, h, d), c, mat(x, y, z, ry, rx, rz));
  const ball = (b, r, c, x, y, z, sx = 1, sy = 1, sz = 1, seg = 10) => put(b, new THREE.SphereGeometry(r, seg, Math.max(4, seg * .6 | 0)), c, mat(x, y, z, 0, 0, 0, sx, sy, sz));
  const cyl = (b, rt, rb, h, c, x, y, z, seg = 10, rx = 0, rz = 0, ry = 0) => put(b, new THREE.CylinderGeometry(rt, rb, h, seg), c, mat(x, y, z, ry, rx, rz));
  const cone = (b, r, h, c, x, y, z, seg = 10) => put(b, new THREE.ConeGeometry(r, h, seg), c, mat(x, y, z));
  const rbox = (b, w, h, d, r, c, x, y, z, ry = 0) => put(b, new RoundedBoxGeometry(w, h, d, 2, r), c, mat(x, y, z, ry));
  const prism = (b, w, h, d, c, x, y, z) => {
    const s = new THREE.Shape(); s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(0, h); s.closePath();
    put(b, new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false }), c, mat(x, y, z - d / 2));
  };

  const colliders = [], circles = [], smokeAt = [];
  const BULB = ['#ffd27a', '#ff6b5e', '#7fd68f', '#7fb4ff', '#ffd27a'];
  let bulbN = 0;
  const bulb = (x, y, z, r = .045) => { const i = bulbN++; ball('light' + (i % 3), r, BULB[i % BULB.length], x, y, z, 1, 1, 1, 6); };
  // A drooping string of bulbs between two points.
  function garland(a, b, sag, gap = .32) {
    const n = Math.max(2, Math.round(a.distanceTo(b) / gap));
    for (let i = 0; i <= n; i++) {
      const t = i / n, p = a.clone().lerp(b, t); p.y -= Math.sin(t * Math.PI) * sag;
      bulb(p.x, p.y, p.z);
      if (i < n) {
        const q = a.clone().lerp(b, (i + 1) / n); q.y -= Math.sin((i + 1) / n * Math.PI) * sag;
        const mid = p.clone().add(q).multiplyScalar(.5), len = p.distanceTo(q);
        const g = new THREE.CylinderGeometry(.008, .008, len, 3);
        const m = new THREE.Matrix4().lookAt(p, q, new V3(0, 1, 0)).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
        m.setPosition(mid);
        put('base', g, '#2f3a33', m);
      }
    }
  }

  // ---------- houses ----------
  const WALLS = ['#f2e3c9', '#e9c9b5', '#c9d8c5', '#c4d3e6', '#efd2d6', '#f4ead8', '#d8c7e0', '#e6b9a1', '#cfe0dc', '#f0dca8'];
  const ROOFS = ['#5b4a52', '#7b4a40', '#4a5568', '#6a5a4f', '#3f4d5c'];
  const TRIM = ['#fbfaf7', '#f6f1e7', '#ffffff'];
  const DOORS = ['#7b3b35', '#2f5d50', '#2f4a73', '#6b4a2e', '#8a3f5a'];
  const AWN = ['#d9534a', '#3e8e6e', '#3f6fb5', '#c9873a'];
  const SHUT = ['#3e6b57', '#4a6488', '#8a4b45', '#6b5a7b'];

  function windowAt(x, y, z, lit, trim, shut, w = .62, h = .95) {
    box('base', w + .12, h + .12, .06, trim, x, y, z + .03);
    box(lit ? 'glow' : 'base', w, h, .03, lit ? pick(['#ffd892', '#ffcc7a', '#ffe0a8']) : '#6c7f9e', x, y, z + .06);
    detail(() => {
      box('base', .04, h, .02, trim, x, y, z + .085);
      box('base', w, .04, .02, trim, x, y + h * .12, z + .085);
      box('base', w + .24, .07, .17, trim, x, y - h / 2 - .06, z + .09);
      box('base', w + .18, .07, .15, SNOW, x, y - h / 2 - .005, z + .09);
      if (shut) for (const s of [-1, 1]) box('base', w * .48, h + .04, .04, shut, x + s * (w / 2 + w * .27), y, z + .04);
    });
  }

  function house(o) {
    const { w, d, floors, wall, roof, style } = o, fh = 2.2, H = floors * fh + .35;
    const trim = pick(TRIM), shut = R() < .45 ? pick(SHUT) : null, zf = d / 2;
    box('base', w, H, d, wall, 0, H / 2, 0);
    box('base', w + .06, .38, d + .06, '#a9a6a9', 0, .19, 0);
    box('base', w + .16, .14, d + .16, trim, 0, H, 0);
    box('base', w + .16, .1, d + .16, SNOW, 0, H + .1, 0);
    // Facade
    const cols = Math.max(1, Math.floor((w - .3) / 1.15)), sp = w / cols;
    for (let f = o.shop ? 1 : 0; f < floors; f++)
      for (let i = 0; i < cols; i++) {
        const x = -w / 2 + sp * (i + .5);
        if (f === 0 && !o.shop && Math.abs(x) < sp * .51 && cols % 2) continue;
        windowAt(x, .38 + f * fh + fh * .52, zf, R() < .55, trim, shut);
      }
    if (o.shop) {
      const sw = w * .62, sx = -w * .12;
      box('base', sw + .16, 1.62, .08, trim, sx, 1.3, zf + .04);
      box('glow', sw, 1.45, .04, '#ffd48a', sx, 1.3, zf + .08);
      for (let i = 1; i < 3; i++) box('base', .05, 1.45, .03, trim, sx - sw / 2 + sw * i / 3, 1.3, zf + .1);
      // Goods in the window
      for (let i = 0; i < 5; i++) { const gw = rr(.16, .26), gh = rr(.16, .3), gc = pick(['#e85a4f', '#4fae73', '#f5c85f', '#78adec', '#f39db1']); detail(() => rbox('base', gw, gh, .1, .03, gc, sx - sw / 2 + .25 + i * (sw - .5) / 4, .72, zf + .14)); }
      const ac = pick(AWN), aw = sw + .5, n = 8;
      for (let i = 0; i < n; i++) box('base', aw / n, .05, .9, i % 2 ? '#ffffff' : ac, sx - aw / 2 + aw / n * (i + .5), 2.35, zf + .42, 0, .42);
      box('base', aw, .07, .8, SNOW, sx, 2.42, zf + .36, 0, .42);
      for (let i = 0; i < n; i++) detail(() => put('base', new THREE.CylinderGeometry(aw / n / 2, aw / n / 2, .03, 8, 1, false, 0, Math.PI), i % 2 ? '#ffffff' : ac, mat(sx - aw / 2 + aw / n * (i + .5), 2.17, zf + .82, 0, Math.PI / 2, 0)));
      box('base', w * .5, .4, .08, trim, sx, 2.85, zf + .05);
      box('base', w * .44, .28, .04, ac, sx, 2.85, zf + .1);
      doorAt(w / 2 - .5, zf, trim, true);
    } else doorAt(cols % 2 ? 0 : -sp / 2, zf, trim, false);

    // Roof
    let top = H + .15;
    if (style === 'gable') {
      const a = .7, rh = Math.tan(a) * w / 2, sl = (w / 2 + .3) / Math.cos(a);
      prism('base', w, rh, d, wall, 0, H + .15, 0);
      for (const s of [-1, 1]) {
        const nx = -s * Math.sin(a), ny = Math.cos(a);
        box('base', sl, .14, d + .4, roof, s * (w / 4 + .02) + nx * .07, H + .15 + rh / 2 + ny * .07, 0, 0, 0, -s * a);
        box('base', sl - .1, .14, d + .3, SNOW, s * (w / 4 + .02) + nx * .19, H + .15 + rh / 2 + ny * .19, 0, 0, 0, -s * a);
        cyl('base', .1, .1, d + .3, SNOW, s * (w / 2 + .26), H + .06, 0, 8, Math.PI / 2);
        for (let k = 0; k < Math.floor(d / .5); k++) if (R() < .6) { const ih = rr(.15, .4); detail(() => cone('base', .04, ih, '#dfeaf7', s * (w / 2 + .3), H - .1, -d / 2 + .25 + k * .5, 5)); }
      }
      // Gable edge lights
      if (o.lights) {
        const L = new V3(-w / 2 - .1, H + .2, zf + .25), T = new V3(0, H + .15 + rh + .15, zf + .25), Rt = new V3(w / 2 + .1, H + .2, zf + .25);
        garland(L, T, .03, .28); garland(T, Rt, .03, .28);
      }
      // Round attic window
      const attic = R() < .5 ? 'glow' : 'base';
      put(attic, new THREE.CylinderGeometry(.22, .22, .04, 16), '#ffd892', mat(0, H + .15 + rh * .42, zf + .02, 0, Math.PI / 2));
      detail(() => put('base', new THREE.TorusGeometry(.24, .04, 6, 16), trim, mat(0, H + .15 + rh * .42, zf + .04)));
      top = H + .15 + rh;
    } else if (style === 'step') {
      const n = 3, sw = w / (n * 2 + 1);
      for (let i = 0; i < n; i++) {
        const ww = w - sw * 2 * i, y = H + .15 + i * .55;
        box('base', ww, .55, .3, wall, 0, y + .27, zf - .15);
        box('base', ww + .08, .08, .38, trim, 0, y + .58, zf - .15);
        box('base', ww - .02, .08, .34, SNOW, 0, y + .66, zf - .15);
      }
      box('base', w - .2, .7, d - .3, roof, 0, H + .5, -.15);
      box('base', w - .1, .1, d - .2, SNOW, 0, H + .9, -.15);
      top = H + 1.8;
    } else {
      box('base', w + .1, .5, .16, wall, 0, H + .4, zf - .08);
      box('base', w + .2, .1, .26, trim, 0, H + .68, zf - .08);
      box('base', w, .14, d - .1, SNOW, 0, H + .22, 0);
      for (let i = 0; i < 3; i++) ball('base', rr(.25, .45), SNOW, rr(-w / 3, w / 3), H + .25, rr(-d / 3, d / 3), 1, .35, 1, 8);
      if (o.lights) garland(new V3(-w / 2, H + .62, zf + .06), new V3(w / 2, H + .62, zf + .06), .12, .3);
      top = H + .7;
    }
    // Chimney
    if (R() < .8) {
      const cx = rr(-w / 4, w / 4), cz = rr(-d / 3, 0), ch = style === 'gable' ? top - H + .5 : 1.1;
      box('base', .44, ch, .44, '#b56a55', cx, H + ch / 2, cz);
      box('base', .54, .12, .54, '#8d4f40', cx, H + ch, cz);
      ball('base', .26, SNOW, cx, H + ch + .1, cz, 1, .45, 1, 8);
      smokeAt.push(new V3(cx, H + ch + .15, cz).applyMatrix4(stack[stack.length - 1]));
    }
  }

  function doorAt(x, zf, trim, shop) {
    const dc = pick(DOORS);
    doorParts(x, zf, trim, shop, dc);
  }
  function doorParts(x, zf, trim, shop, dc) {
    box('base', 1.08, 1.98, .08, trim, x, 1.02, zf + .04);
    box('base', .86, 1.82, .06, dc, x, .96, zf + .07);
    put('base', new THREE.CylinderGeometry(.43, .43, .06, 16, 1, false, -Math.PI / 2, Math.PI), dc, mat(x, 1.87, zf + .07, 0, Math.PI / 2));
    box('glow', .5, .2, .03, '#ffd892', x, 2.06, zf + .1);
    box('base', 1.3, .14, .5, '#b7b4b8', x, .07, zf + .25);
    DETAIL = true;
    ball('base', .035, '#f5c85f', x + .3, .95, zf + .12, 1, 1, 1, 6);
    box('base', 1.22, .06, .44, SNOW, x, .17, zf + .25);
    if (!shop) {
      put('base', new THREE.TorusGeometry(.2, .07, 8, 18), '#3f8a52', mat(x, 1.45, zf + .14));
      for (let i = 0; i < 8; i++) ball('base', .03, i % 2 ? '#e2483c' : '#f5c85f', x + Math.cos(i * TAU / 8) * .2, 1.45 + Math.sin(i * TAU / 8) * .2, zf + .2, 1, 1, 1, 5);
      ball('base', .07, '#d9443a', x, 1.24, zf + .2, 1.3, .8, .6, 6);
    }
    // Wall lantern
    box('base', .12, .2, .12, '#2f3a33', x + .75, 1.75, zf + .12);
    box('glow', .08, .14, .08, '#ffe1a0', x + .75, 1.75, zf + .19);
    DETAIL = false;
  }

  // A row of houses along a street. Local +z faces the street.
  function row(x0, x1, depth, frame, opts = {}) {
    let x = x0;
    while (x < x1 - 1.5) {
      const w = Math.min(rr(2.6, 3.8), x1 - x);
      const style = opts.style || pick(['gable', 'gable', 'gable', 'step', 'flat']);
      push(frame); push(mat(x + w / 2, 0, -depth / 2));
      FLAT = !!opts.flat; LOD = !!opts.lod;
      house({ w: w - .06, d: depth, floors: opts.floors || pick([2, 2, 3, 3, 4]), wall: pick(WALLS), roof: pick(ROOFS), style, shop: opts.shops && R() < .55, lights: opts.lights !== false && R() < .75 });
      FLAT = LOD = false;
      pop(); pop();
      x += w;
    }
  }

  const fBack = mat(0, 0, LAYOUT.walk.z0);
  row(-30, 30, 4.6, fBack, { shops: true });
  const fLeft = mat(-LAYOUT.walk.x, 0, 0, Math.PI / 2);
  row(-24, LAYOUT.walk.z0 + .1, 4.6, fLeft, { shops: true });
  const fRight = mat(LAYOUT.walk.x, 0, 0, -Math.PI / 2);
  row(-LAYOUT.walk.z0 - .1, 24, 4.6, fRight, { shops: true });
  // Second ring, taller and plainer, seen on wide screens.
  // The second ring shows above the first one, so it casts. Of the far rows in fog, only the left ones throw shadows
  // into view, because the sun is low on the left. The far back and right rows skip the shadow pass.
  row(-34, -3.6, 4.4, mat(0, 0, -12.7), { floors: 4, lights: false });
  row(3.6, 34, 4.4, mat(0, 0, -12.7), { floors: 4, lights: false });
  row(-26, -6, 4.4, mat(-15.4, 0, 0, Math.PI / 2), { floors: 3, lights: false });
  row(6, 26, 4.4, mat(15.4, 0, 0, -Math.PI / 2), { floors: 3, lights: false });
  // The far rows sit in fog and tilt-shift blur, so they also drop small facade details.
  for (const rz of [-19, -25.5, -32]) row(-40, 40, 4.4, mat(0, 0, rz), { floors: 3, lights: false, style: 'gable', flat: true, lod: true });
  for (const s of [-1, 1]) for (const rx of [21.6, 28]) row(-30, 26, 4.4, mat(s * rx, 0, 0, s * Math.PI / 2), { floors: 3, lights: false, style: 'gable', flat: s > 0, lod: true });
  colliders.push({ x0: -60, x1: 60, z0: -60, z1: LAYOUT.walk.z0 }, { x0: -60, x1: -LAYOUT.walk.x, z0: -60, z1: 60 }, { x0: LAYOUT.walk.x, x1: 60, z0: -60, z1: 60 });

  // Church at the end of the street behind the plaza.
  push(mat(0, 0, -15.2));
  box('base', 6, 7, 9, '#efe6d6', 0, 3.5, -1);
  prism('base', 6, 3.4, 9, '#efe6d6', 0, 7, -1);
  for (const s of [-1, 1]) {
    box('base', 4.6, .16, 9.6, '#4a5568', s * 1.6, 8.75, -1, 0, 0, -s * .86);
    box('base', 4.4, .14, 9.4, SNOW, s * 1.68, 8.88, -1, 0, 0, -s * .86);
  }
  box('base', 2.6, 13, 2.6, '#f4ece0', 0, 6.5, 3.6);
  box('base', 2.8, .2, 2.8, '#ffffff', 0, 13, 3.6);
  cone('base', 1.6, 5, '#4a5568', 0, 15.6, 3.6, 4);
  cone('base', .5, 1.6, SNOW, 0, 17.3, 3.6, 4);
  put('base', new THREE.CylinderGeometry(.75, .75, .08, 24), '#ffffff', mat(0, 10.6, 4.92, 0, Math.PI / 2));
  put('glow', new THREE.CylinderGeometry(.62, .62, .08, 24), '#fff1cf', mat(0, 10.6, 4.96, 0, Math.PI / 2));
  box('base', .06, .5, .04, '#2f3a33', 0, 10.8, 5.02); box('base', .4, .06, .04, '#2f3a33', .18, 10.6, 5.02);
  for (const y of [3.4, 7.2]) { box('glow', .7, 1.5, .05, '#ffd48a', 0, y, 4.92); put('glow', new THREE.CylinderGeometry(.35, .35, .05, 16, 1, false, -Math.PI / 2, Math.PI), '#ffd48a', mat(0, y + .75, 4.92, 0, Math.PI / 2)); }
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) box('glow', .6, 2, .05, '#ffd48a', s * 3.03, 3.6, -3.5 + i * 2.4, Math.PI / 2);
  pop();

  // ---------- street furniture ----------
  const P = LAYOUT.plaza, RD = LAYOUT.road, WK = LAYOUT.walk;
  // Curbs with a snowbank along each road edge.
  function curb(x0, z0, x1, z1) {
    const len = Math.hypot(x1 - x0, z1 - z0), ry = Math.atan2(x1 - x0, z1 - z0), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    put('base', new THREE.BoxGeometry(.18, .16, len), '#c9ced6', mat(cx, .08, cz, ry));
    put('base', new THREE.BoxGeometry(.16, .05, len), SNOW, mat(cx, .18, cz, ry));
    const n = Math.floor(len / .7);
    for (let i = 0; i < n; i++) if (R() < .7) {
      const t = (i + .5) / n;
      ball('base', rr(.2, .38), SNOW, x0 + (x1 - x0) * t, .05, z0 + (z1 - z0) * t, rr(1.2, 2), rr(.35, .6), rr(1, 1.5), 8);
    }
  }
  curb(-P.x, P.z0, P.x, P.z0); curb(-P.x, P.z0, -P.x, P.z1); curb(P.x, P.z0, P.x, P.z1); curb(-P.x, P.z1, P.x, P.z1);
  curb(-RD.x1, RD.zb0, RD.x1, RD.zb0); curb(-RD.x1, RD.zb0, -RD.x1, RD.zf1); curb(RD.x1, RD.zb0, RD.x1, RD.zf1); curb(-RD.x1, RD.zf1, RD.x1, RD.zf1);

  function lamp(x, z, garlandTo) {
    cyl('base', .1, .14, .35, '#24302b', x, .17, z, 10);
    cyl('base', .045, .06, 3, '#2a3631', x, 1.8, z, 8);
    put('base', new THREE.TorusGeometry(.12, .025, 6, 12), '#2a3631', mat(x, 1.2, z, 0, Math.PI / 2));
    box('base', .3, .06, .3, '#2a3631', x, 3.3, z);
    box('glow', .2, .34, .2, '#fff0c8', x, 3.5, z);
    cone('base', .26, .22, '#2a3631', x, 3.78, z, 4);
    ball('base', .14, SNOW, x, 3.86, z, 1.4, .5, 1.4, 8);
    // Wreath on the post
    put('base', new THREE.TorusGeometry(.17, .06, 6, 14), '#3f8a52', mat(x, 2.6, z + .07));
    ball('base', .055, '#d9443a', x, 2.45, z + .14, 1.3, .8, .6, 6);
    circles.push({ x, z, r: .22 });
    if (garlandTo) garland(new V3(x, 3.2, z), garlandTo, .45);
  }
  const backX = [-P.x + .35, -P.x / 3, P.x / 3, P.x - .35];
  backX.forEach((x, i) => lamp(x, P.z0 + .35, i < 3 ? new V3(backX[i + 1], 3.2, P.z0 + .35) : null));
  for (const z of [P.z0 + 2.6, P.z1 - .4]) { lamp(-P.x + .35, z, new V3(-WK.x + .05, 3.6, z)); lamp(P.x - .35, z, new V3(WK.x - .05, 3.6, z)); }
  for (const x of [-7, 7]) lamp(x * 1.17, WK.z0 + .5);

  // Christmas tree, the plaza's landmark.
  const tree = { x: -3.3, z: -1.2 };
  push(mat(tree.x, 0, tree.z));
  cyl('base', .2, .26, .9, '#7a5235', 0, .45, 0);
  cyl('base', .9, 1, .32, '#b33b35', 0, .16, 0, 16);
  box('base', 1.86, .08, .4, '#f5c85f', 0, .33, 0); box('base', .4, .08, 1.86, '#f5c85f', 0, .33, 0);
  const tiers = [[1.45, 1.6, .9], [1.2, 1.4, 1.9], [.95, 1.25, 2.8], [.7, 1.05, 3.6], [.45, .85, 4.3]];
  for (const [r, h, y] of tiers) {
    cone('base', r, h, '#2f7a4f', 0, y + h / 2, 0, 14);
    for (let i = 0; i < 9; i++) { const a = i / 9 * TAU + y; ball('base', r * .2, SNOW, Math.cos(a) * r * .82, y + .12, Math.sin(a) * r * .82, 1.4, .4, 1.4, 6); }
    const n = Math.round(r * 12);
    for (let i = 0; i < n; i++) {
      const a = i / n * TAU + y * 2, k = rr(.2, .95), rad = r * (1 - k) * .98 + .04, yy = y + h * k * .95;
      if (i % 2) bulb(Math.cos(a) * rad, yy, Math.sin(a) * rad, .05);
      else ball('base', .08, pick(['#e2483c', '#f5c85f', '#78adec', '#f39db1', '#ffffff']), Math.cos(a) * rad, yy - .05, Math.sin(a) * rad, 1, 1, 1, 8);
    }
  }
  const star = new THREE.Shape();
  for (let i = 0; i < 10; i++) { const a = i / 10 * TAU + Math.PI / 2, r = i % 2 ? .14 : .32; star[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
  put('glow', new THREE.ExtrudeGeometry(star, { depth: .08, bevelEnabled: true, bevelSize: .02, bevelThickness: .02, bevelSegments: 1 }), '#ffd65c', mat(0, 5.4, -.04));
  for (let i = 0; i < 6; i++) { const a = i / 6 * TAU + .4; rbox('base', rr(.3, .5), rr(.25, .45), rr(.3, .5), .04, pick(['#78adec', '#f39db1', '#5cad74', '#f5c85f', '#e85a4f']), Math.cos(a) * 1.35, .2, Math.sin(a) * 1.35, a); }
  pop();
  circles.push({ x: tree.x, z: tree.z, r: 1.55 });

  // Christmas market huts.
  function hut(x, z, ac) {
    push(mat(x, 0, z));
    box('base', 1.7, 1.9, 1.3, '#b98656', 0, .95, 0);
    for (let i = 0; i < 6; i++) box('base', 1.72, .03, 1.32, '#a37244', 0, .3 * i + .2, 0);
    box('glow', 1.4, .7, .05, '#ffcf87', 0, 1.25, .64);
    box('base', 1.8, .1, .45, '#8d6340', 0, .85, .82);
    for (let i = 0; i < 6; i++) rbox('base', .18, rr(.12, .26), .18, .03, pick(['#e85a4f', '#f5c85f', '#78adec', '#5cad74', '#f39db1']), -.65 + i * .26, .97, .82);
    for (const s of [-1, 1]) {
      box('base', 1.25, .1, 1.8, ac, s * .55, 2.2, 0, 0, 0, -s * .62);
      box('base', 1.15, .1, 1.7, SNOW, s * .6, 2.29, 0, 0, 0, -s * .62);
      cyl('base', .08, .08, 1.7, SNOW, s * 1.05, 1.88, 0, 8, Math.PI / 2);
    }
    prism('base', 1.7, .6, 1.3, '#b98656', 0, 1.9, 0);
    garland(new V3(-.95, 1.85, .95), new V3(.95, 1.85, .95), .12, .22);
    box('base', 1, .26, .04, '#fbfaf7', 0, 2.05, .67); box('base', .9, .18, .02, ac, 0, 2.05, .7);
    pop();
    colliders.push({ x0: x - .95, x1: x + .95, z0: z - .7, z1: z + 1.05 });
  }
  hut(2.4, -2.05, '#b33b35'); hut(4.35, -2.05, '#2f7a4f');

  function bench(x, z, ry) {
    push(mat(x, 0, z, ry));
    for (let i = 0; i < 3; i++) box('base', 1.5, .06, .12, '#8d6340', 0, .45, -.14 + i * .14);
    for (let i = 0; i < 2; i++) box('base', 1.5, .1, .05, '#8d6340', 0, .65 + i * .16, -.24);
    for (const s of [-1, 1]) { box('base', .06, .45, .4, '#24302b', s * .65, .22, 0); box('base', .06, .5, .05, '#24302b', s * .65, .7, -.24); }
    box('base', 1.4, .06, .34, SNOW, 0, .51, 0);
    pop();
    colliders.push({ x0: x - .8, x1: x + .8, z0: z - .35, z1: z + .35 });
  }
  bench(-1.6, 3.9, Math.PI); bench(1.8, 3.9, Math.PI);

  function snowman(x, z, ry) {
    push(mat(x, 0, z, ry));
    ball('base', .45, SNOW, 0, .4, 0, 1, .92, 1, 14); ball('base', .33, SNOW, 0, 1.05, 0, 1, 1, 1, 14); ball('base', .24, SNOW, 0, 1.52, 0, 1, 1, 1, 14);
    put('base', new THREE.ConeGeometry(.05, .3, 8), '#f08a3a', mat(0, 1.53, .36, 0, Math.PI / 2));
    for (const s of [-1, 1]) ball('base', .03, '#2b2b30', s * .08, 1.6, .21, 1, 1, 1, 6);
    for (let i = 0; i < 3; i++) ball('base', .04, '#2b2b30', 0, .9 + i * .14, .31 - Math.abs(i - 1) * .02, 1, 1, 1, 6);
    put('base', new THREE.TorusGeometry(.24, .07, 8, 16), '#d9443a', mat(0, 1.3, 0, 0, Math.PI / 2));
    box('base', .1, .4, .04, '#d9443a', .14, 1.15, .22, 0, .2, .2);
    cyl('base', .3, .3, .04, '#2b2b30', 0, 1.72, 0, 16); cyl('base', .19, .19, .32, '#2b2b30', 0, 1.9, 0, 16);
    box('base', .4, .06, .01, '#d9443a', 0, 1.79, .18);
    for (const s of [-1, 1]) put('base', new THREE.CylinderGeometry(.02, .025, .6, 5), '#6b4a2e', mat(s * .45, 1.15, 0, 0, 0, s * 1.1));
    pop();
    circles.push({ x, z, r: .55 });
  }
  snowman(4.4, 2.8, -.5);

  function pine(x, z, s = 1) {
    cyl('base', .1 * s, .14 * s, .6 * s, '#6b4a2e', x, .3 * s, z, 6);
    for (let i = 0; i < 3; i++) {
      const r = (.95 - i * .25) * s, h = (1.2 - i * .15) * s, y = (.45 + i * .7) * s;
      cone('base', r, h, '#2f6e4c', x, y + h / 2, z, 9);
      cone('base', r * .55, h * .4, SNOW, x, y + h * .78, z, 9);
    }
  }
  // Trees and a low fence in the snowy park in front of the plaza.
  for (let i = 0; i < 14; i++) pine(-13 + i * 2 + rr(-.4, .4), rr(10.6, 12.5), rr(.8, 1.3));
  for (let x = -9; x <= 9; x += .8) { box('base', .08, .55, .08, '#8d6340', x, .27, 9.75); }
  for (const y of [.25, .45]) box('base', 18.2, .05, .05, '#8d6340', 0, y, 9.75);
  box('base', 18.2, .05, .1, SNOW, 0, .58, 9.75);

  // Mailbox and hydrant on the sidewalks.
  push(mat(-WK.x + .45, 0, -1.5));
  cyl('base', .05, .05, .9, '#24302b', 0, .45, 0); rbox('base', .4, .5, .3, .06, '#d9443a', 0, 1.1, 0); box('base', .42, .06, .32, SNOW, 0, 1.38, 0);
  pop();
  push(mat(WK.x - .45, 0, 2.2));
  cyl('base', .12, .14, .55, '#d9443a', 0, .28, 0); ball('base', .13, '#d9443a', 0, .56, 0, 1, .7, 1, 8); ball('base', .12, SNOW, 0, .64, 0, 1, .5, 1, 8);
  cyl('base', .05, .05, .36, '#d9443a', 0, .35, 0, 6, 0, Math.PI / 2);
  pop();
  circles.push({ x: -WK.x + .45, z: -1.5, r: .3 }, { x: WK.x - .45, z: 2.2, r: .3 });

  // ---------- meshes ----------
  const base = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .82, metalness: 0 });
  const glow = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  const lightMats = [0, 1, 2].map(() => new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
  const group = new THREE.Group();
  for (const [k, list] of Object.entries(buckets)) {
    const m = new THREE.Mesh(mergeGeometries(list), k === 'base' || k === 'flat' ? base : k === 'glow' ? glow : lightMats[+k.slice(5)]);
    for (const g of list) g.dispose();
    m.castShadow = k === 'base'; m.receiveShadow = k === 'base' || k === 'flat';
    m.matrixAutoUpdate = false;
    group.add(m);
  }
  scene.add(group);

  // ---------- ground ----------
  const G = { x0: -40, z0: -44, size: 80, px: 4096 };
  const gc = document.createElement('canvas'); gc.width = gc.height = G.px;
  const g = gc.getContext('2d'), U = G.px / G.size;
  const cx = x => (x - G.x0) * U, cz = z => (z - G.z0) * U;
  const rect = (x0, z0, x1, z1, c) => { g.fillStyle = c; g.fillRect(cx(x0), cz(z0), (x1 - x0) * U, (z1 - z0) * U); };
  g.fillStyle = '#eef2f8'; g.fillRect(0, 0, G.px, G.px);
  // Soft drifts everywhere
  for (let i = 0; i < 900; i++) {
    const x = R() * G.px, y = R() * G.px, r = rr(10, 70);
    const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, R() < .5 ? 'rgba(255,255,255,.7)' : 'rgba(205,216,232,.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Sidewalk slabs
  rect(-WK.x, WK.z0, WK.x, RD.zb0, '#dde3ec'); rect(-WK.x, RD.zf1, WK.x, WK.z1, '#dde3ec');
  rect(-WK.x, WK.z0, -RD.x1, WK.z1, '#dde3ec'); rect(RD.x1, WK.z0, WK.x, WK.z1, '#dde3ec');
  g.strokeStyle = 'rgba(160,172,192,.45)'; g.lineWidth = 2;
  for (let x = -WK.x; x <= WK.x; x += .9) { g.beginPath(); g.moveTo(cx(x), cz(WK.z0)); g.lineTo(cx(x), cz(WK.z1)); g.stroke(); }
  for (let z = WK.z0; z <= WK.z1; z += .9) { g.beginPath(); g.moveTo(cx(-WK.x), cz(z)); g.lineTo(cx(WK.x), cz(z)); g.stroke(); }
  // Roads: slush with tire tracks
  const road = (x0, z0, x1, z1, vertical) => {
    rect(x0, z0, x1, z1, '#c3cbd7');
    for (let i = 0; i < 160; i++) {
      const x = rr(x0, x1), z = rr(z0, z1), r = rr(.1, .5) * U;
      g.fillStyle = R() < .5 ? 'rgba(170,180,196,.5)' : 'rgba(240,244,250,.6)';
      g.beginPath(); g.ellipse(cx(x), cz(z), vertical ? r * .5 : r * 2, vertical ? r * 2 : r * .5, 0, 0, TAU); g.fill();
    }
    g.strokeStyle = 'rgba(150,160,178,.7)'; g.lineWidth = .32 * U; g.lineCap = 'round';
    const mid = vertical ? (x0 + x1) / 2 : (z0 + z1) / 2;
    for (const o of [-.95, -.35, .35, .95]) {
      g.beginPath();
      if (vertical) { g.moveTo(cx(mid + o), cz(z0)); g.lineTo(cx(mid + o + rr(-.05, .05)), cz(z1)); }
      else { g.moveTo(cx(x0), cz(mid + o)); g.lineTo(cx(x1), cz(mid + o + rr(-.05, .05))); }
      g.stroke();
    }
    g.strokeStyle = 'rgba(232,196,96,.55)'; g.lineWidth = .1 * U; g.setLineDash([.8 * U, .7 * U]);
    g.beginPath(); if (vertical) { g.moveTo(cx(mid), cz(z0)); g.lineTo(cx(mid), cz(z1)); } else { g.moveTo(cx(x0), cz(mid)); g.lineTo(cx(x1), cz(mid)); } g.stroke(); g.setLineDash([]);
  };
  road(-RD.x1, RD.zb0, RD.x1, RD.zb1, false); road(-RD.x1, RD.zf0, RD.x1, RD.zf1, false);
  road(-RD.x1, RD.zb0, -RD.x0, RD.zf1, true); road(RD.x0, RD.zb0, RD.x1, RD.zf1, true);
  // Plaza cobbles in rings around the centre
  rect(-P.x, P.z0, P.x, P.z1, '#b9b2ad');
  g.save(); g.beginPath(); g.rect(cx(-P.x), cz(P.z0), P.x * 2 * U, (P.z1 - P.z0) * U); g.clip();
  const pc = { x: 0, z: .75 };
  for (let r = .3; r < 9; r += .36) {
    const n = Math.max(6, Math.floor(TAU * r / .38));
    for (let i = 0; i < n; i++) {
      const a = (i + (r * 7 % 1)) / n * TAU, x = pc.x + Math.cos(a) * r, z = pc.z + Math.sin(a) * r;
      g.save(); g.translate(cx(x), cz(z)); g.rotate(a);
      g.fillStyle = pick(['#d4cec8', '#cbc4be', '#dcd6d0', '#c4bdb7', r > 2.2 && r < 2.6 ? '#a89a90' : '#d0c9c3']);
      const s = .33 * U, t = .3 * U; g.beginPath(); g.roundRect(-t / 2, -s / 2, t, s, .07 * U); g.fill();
      g.restore();
    }
  }
  // Snow lies thicker toward the plaza edges and in drifts.
  const gr = g.createRadialGradient(cx(pc.x), cz(pc.z), 1.5 * U, cx(pc.x), cz(pc.z), 7.5 * U);
  gr.addColorStop(0, 'rgba(244,247,252,0)'); gr.addColorStop(1, 'rgba(244,247,252,.85)');
  g.fillStyle = gr; g.fillRect(cx(-P.x), cz(P.z0), P.x * 2 * U, (P.z1 - P.z0) * U);
  for (let i = 0; i < 120; i++) {
    const x = rr(-P.x, P.x), z = rr(P.z0, P.z1), r = rr(.2, .8) * U;
    const gg = g.createRadialGradient(cx(x), cz(z), 0, cx(x), cz(z), r); gg.addColorStop(0, 'rgba(248,250,254,.8)'); gg.addColorStop(1, 'rgba(248,250,254,0)');
    g.fillStyle = gg; g.fillRect(cx(x) - r, cz(z) - r, r * 2, r * 2);
  }
  g.restore();
  // Contact darkening along building fronts
  const edge = (x0, z0, x1, z1, dx, dz) => {
    const lg = g.createLinearGradient(cx(x0), cz(z0), cx(x0 + dx * .6), cz(z0 + dz * .6));
    lg.addColorStop(0, 'rgba(120,135,165,.35)'); lg.addColorStop(1, 'rgba(120,135,165,0)');
    g.fillStyle = lg; g.fillRect(cx(Math.min(x0, x1 + dx * .6)), cz(Math.min(z0, z1 + dz * .6)), Math.abs(x1 - x0 + dx * .6) * U || .6 * U, Math.abs(z1 - z0 + dz * .6) * U || .6 * U);
  };
  edge(-WK.x, WK.z0, WK.x, WK.z0, 0, 1); edge(-WK.x, WK.z0, -WK.x, WK.z1, 1, 0); edge(WK.x, WK.z0, WK.x, WK.z1, -1, 0);
  const gtex = new THREE.CanvasTexture(gc);
  gtex.colorSpace = THREE.SRGBColorSpace; gtex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const groundM = new THREE.Mesh(new THREE.PlaneGeometry(G.size, G.size), new THREE.MeshStandardMaterial({ map: gtex, roughness: .95 }));
  groundM.rotation.x = -Math.PI / 2; groundM.position.set(G.x0 + G.size / 2, 0, G.z0 + G.size / 2); groundM.receiveShadow = true;
  scene.add(groundM);
  const far = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: '#eef2f8', roughness: 1 }));
  far.rotation.x = -Math.PI / 2; far.position.y = -.01; far.receiveShadow = true; scene.add(far);

  // ---------- chimney smoke ----------
  const PER = 7, sp = new Float32Array(smokeAt.length * PER * 3), ph = new Float32Array(smokeAt.length * PER);
  smokeAt.forEach((v, i) => { for (let k = 0; k < PER; k++) { const j = i * PER + k; sp.set([v.x, v.y, v.z], j * 3); ph[j] = (k + R() * .5) / PER; } });
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3)); sg.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
  const smokeMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uScale: { value: 400 } }, transparent: true, depthWrite: false,
    vertexShader: `attribute float aPhase; uniform float uTime, uScale; varying float vA;
      void main() { float l = fract(uTime * .09 + aPhase);
        vec3 p = position + vec3(l * 1.6 + sin(aPhase * 40. + l * 4.) * .25 * l, l * 3.4, cos(aPhase * 30.) * .2 * l);
        vec4 mv = modelViewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * mv;
        vA = smoothstep(0., .12, l) * (1. - l); gl_PointSize = (.35 + 1.1 * l) * uScale / -mv.z; }`,
    fragmentShader: `varying float vA; void main() { float d = length(gl_PointCoord - .5); float a = smoothstep(.5, .1, d) * vA * .55; if (a < .01) discard; gl_FragColor = vec4(vec3(.95, .96, .98), a); }`,
  });
  const smoke = new THREE.Points(sg, smokeMat); smoke.frustumCulled = false; scene.add(smoke);

  // ---------- baking ----------
  // Moving models are merged into one mesh per rigid part. Roughness and metalness ride along as vertex
  // attributes, so a merged part shades exactly like its separate materials did.
  const baked = new THREE.MeshStandardMaterial({ vertexColors: true });
  baked.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aRM; varying vec2 vRM;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRM = aRM;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vRM;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRM.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vRM.y;');
  };
  baked.customProgramCacheKey = () => 'baked-rm';
  const bakedGlow = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  // Merges the meshes that are direct children of part, in part-local space.
  function bake(part) {
    const std = [], glw = [];
    for (const o of part.children) {
      if (!o.isMesh) continue;
      o.updateMatrix();
      const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone());
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
      g.applyMatrix4(o.matrix);
      const n = g.attributes.position.count, col = new Float32Array(n * 3), rm = new Float32Array(n * 2), m = o.material;
      for (let i = 0; i < n; i++) { col[i * 3] = m.color.r; col[i * 3 + 1] = m.color.g; col[i * 3 + 2] = m.color.b; rm[i * 2] = m.roughness ?? 1; rm[i * 2 + 1] = m.metalness ?? 0; }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      (m.isMeshBasicMaterial ? glw : std).push(g);
      if (!m.isMeshBasicMaterial) g.setAttribute('aRM', new THREE.BufferAttribute(rm, 2));
    }
    const out = { std: std.length ? mergeGeometries(std) : null, glow: glw.length ? mergeGeometries(glw) : null };
    for (const g of std.concat(glw)) g.dispose();
    return out;
  }
  // Removes the source meshes once a part is baked, keeping the empty groups as joints.
  function strip(root) {
    const ms = []; root.traverse(o => { if (o.isMesh) ms.push(o); });
    for (const o of ms) { o.parent.remove(o); o.geometry.dispose(); }
  }

  // ---------- cars ----------
  // They loop the ring road and stop for Santa.
  const loop = (() => {
    const xL = -(RD.x0 + RD.x1) / 2 - .55, xR = (RD.x0 + RD.x1) / 2 + .55, zB = (RD.zb0 + RD.zb1) / 2 - .55, zF = (RD.zf0 + RD.zf1) / 2 + .55, c = 1.1;
    const pts = [];
    const arc = (ox, oz, a0) => { for (let i = 0; i <= 8; i++) { const a = a0 + i / 8 * Math.PI / 2; pts.push(new V3(ox + Math.cos(a) * c, 0, oz + Math.sin(a) * c)); } };
    arc(xR - c, zF - c, 0); arc(xL + c, zF - c, Math.PI / 2); arc(xL + c, zB + c, Math.PI); arc(xR - c, zB + c, Math.PI * 1.5);
    return new THREE.CatmullRomCurve3(pts, true, 'catmullrom', .1);
  })();
  const LEN = loop.getLength();
  const CARS = ['#d9534a', '#3e8e8a', '#f0dca8', '#4a6488'];
  const carM = new THREE.MeshStandardMaterial({ roughness: .45, metalness: .1 });
  const cars = CARS.map((c, i) => {
    const gp = new THREE.Group(), m = carM.clone(); m.color.set(c);
    const add = (geo, mm, x, y, z) => { const o = new THREE.Mesh(geo, mm); o.position.set(x, y, z); o.castShadow = true; gp.add(o); return o; };
    add(new RoundedBoxGeometry(.95, .42, 1.9, 3, .14), m, 0, .42, 0);
    add(new RoundedBoxGeometry(.82, .36, 1.05, 3, .14), m, 0, .76, -.1);
    const glass = new THREE.MeshStandardMaterial({ color: '#6c7f9e', roughness: .15 });
    add(new THREE.BoxGeometry(.84, .26, .9), glass, 0, .78, -.1);
    add(new RoundedBoxGeometry(.78, .12, .95, 2, .05), new THREE.MeshStandardMaterial({ color: SNOW, roughness: .9 }), 0, .98, -.1);
    const tire = new THREE.MeshStandardMaterial({ color: '#2b2b30', roughness: .8 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(new THREE.CylinderGeometry(.19, .19, .16, 14), tire, sx * .44, .2, sz * .6).rotation.z = Math.PI / 2;
    const hl = new THREE.MeshBasicMaterial({ color: '#fff4d0', toneMapped: false }), tl = new THREE.MeshBasicMaterial({ color: '#ff5a4a', toneMapped: false });
    for (const sx of [-1, 1]) { add(new THREE.SphereGeometry(.07, 8, 6), hl, sx * .3, .45, .95); add(new THREE.BoxGeometry(.14, .07, .03), tl, sx * .32, .48, -.96); }
    // A little tree strapped to the roof of one car
    if (i === 1) { const t = new THREE.Mesh(new THREE.ConeGeometry(.22, 1.1, 8), new THREE.MeshStandardMaterial({ color: '#2f7a4f' })); t.rotation.x = Math.PI / 2; t.position.set(0, 1.12, -.1); t.castShadow = true; gp.add(t); }
    const bk = bake(gp); strip(gp);
    const body = new THREE.Mesh(bk.std, baked); body.castShadow = true; gp.add(body);
    gp.add(new THREE.Mesh(bk.glow, bakedGlow));
    scene.add(gp);
    return { g: gp, s: i / CARS.length * LEN, v: 2.2, max: rr(2, 2.6) };
  });
  const _p = new V3(), _t = new V3();
  // Each car blocks Santa with two circles along its length, refreshed every frame.
  const carCircles = cars.flatMap(() => [{ x: 0, z: 0, r: .55 }, { x: 0, z: 0, r: .55 }]);

  // ---------- elves ----------
  // Townsfolk walk the outer sidewalk. When Santa comes close they stop, turn to him, hop and wave.
  const walkLoop = new THREE.CatmullRomCurve3([
    new V3(8.6, 0, 8.2), new V3(-8.6, 0, 8.2), new V3(-8.6, 0, -6.1), new V3(8.6, 0, -6.1),
  ].flatMap((p, i, a) => { const q = a[(i + 1) % 4]; return [p, p.clone().lerp(q, .5)]; }), true, 'catmullrom', 0);
  const WLEN = walkLoop.getLength();
  const std = c => new THREE.MeshStandardMaterial({ color: c, roughness: .7 });
  const skin = std('#fcd5bd'), dark = std('#2b2b30'), white = std(SNOW), gold = std('#f5c85f');
  const elves = [0, 1, 2, 3, 4, 5].map(i => {
    const tunic = std(i % 2 ? '#3f9a5e' : '#d9534a'), hatM = std(i % 2 ? '#d9534a' : '#3f9a5e');
    const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
    const mk = (geo, m, x, y, z, parent = body) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; parent.add(o); return o; };
    const legs = [-1, 1].map(sd => { const g = new THREE.Group(); g.position.set(sd * .08, .36, 0); body.add(g); mk(new THREE.CapsuleGeometry(.05, .2, 4, 8), std('#e9e2d0'), 0, -.16, 0, g); mk(new THREE.SphereGeometry(.075, 10, 8), dark, 0, -.31, .04, g).scale.set(1, .7, 1.5); return g; });
    mk(new THREE.CylinderGeometry(.15, .24, .44, 14), tunic, 0, .58, 0);
    mk(new THREE.CylinderGeometry(.2, .2, .05, 14), dark, 0, .5, 0); mk(new THREE.BoxGeometry(.07, .06, .02), gold, 0, .5, .2);
    mk(new THREE.TorusGeometry(.13, .04, 6, 14), white, 0, .8, 0).rotation.x = Math.PI / 2;
    const arms = [-1, 1].map(sd => { const g = new THREE.Group(); g.position.set(sd * .17, .76, 0); body.add(g); mk(new THREE.CapsuleGeometry(.04, .2, 4, 8), tunic, 0, -.13, 0, g); mk(new THREE.SphereGeometry(.05, 8, 6), skin, 0, -.27, 0, g); return g; });
    const head = new THREE.Group(); head.position.y = .98; body.add(head);
    mk(new THREE.SphereGeometry(.17, 16, 12), skin, 0, 0, 0, head);
    for (const sd of [-1, 1]) {
      mk(new THREE.ConeGeometry(.045, .16, 8), skin, sd * .18, .02, 0, head).rotation.z = -sd * 1.2;
      mk(new THREE.SphereGeometry(.022, 8, 6), dark, sd * .06, .03, .15, head);
      mk(new THREE.SphereGeometry(.03, 8, 6), std('#f7a597'), sd * .1, -.04, .13, head).scale.set(1, .7, .4);
    }
    const hat = new THREE.Group(); hat.position.y = .1; head.add(hat);
    mk(new THREE.TorusGeometry(.16, .035, 6, 16), white, 0, 0, 0, hat).rotation.x = Math.PI / 2;
    const tip = new THREE.Group(); tip.position.y = .02; hat.add(tip);
    mk(new THREE.ConeGeometry(.16, .42, 14), hatM, 0, .21, 0, tip);
    mk(new THREE.SphereGeometry(.05, 8, 6), white, 0, .43, 0, tip);
    root.scale.setScalar(1.15);
    return { root, body, legs, arms, head, tip, parts: [body, legs[0], legs[1], arms[0], arms[1], head, hat, tip], s: i / 6 * WLEN + rr(0, 2), dir: i % 3 ? 1 : -1, v: 0, max: rr(.7, 1), ph: R() * TAU, greet: 0, yaw: 0 };
  });

  // Each rigid part becomes one instanced mesh per colorway, so all six elves cost 16 draw calls.
  const elfInst = [0, 1].map(c => elves[c].parts.map(part => {
    const im = new THREE.InstancedMesh(bake(part).std, baked, 3);
    im.castShadow = true; im.frustumCulled = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(im); return im;
  }));
  for (const e of elves) strip(e.root);

  // ---------- footprints ----------
  const fpc = document.createElement('canvas'); fpc.width = 64; fpc.height = 128;
  const fx = fpc.getContext('2d');
  fx.fillStyle = 'rgba(110,128,160,1)';
  fx.beginPath(); fx.ellipse(32, 44, 22, 36, 0, 0, TAU); fx.fill(); fx.beginPath(); fx.ellipse(32, 104, 17, 20, 0, 0, TAU); fx.fill();
  const fpTex = new THREE.CanvasTexture(fpc);
  const fpGeo = new THREE.PlaneGeometry(.2, .36).rotateX(-Math.PI / 2);
  // One instanced mesh. Each print's fade is a per-instance alpha, and dead prints collapse to zero size.
  const NP = 48, fpAlpha = new THREE.InstancedBufferAttribute(new Float32Array(NP), 1);
  fpAlpha.setUsage(THREE.DynamicDrawUsage); fpGeo.setAttribute('aAlpha', fpAlpha);
  const fpMat = new THREE.MeshBasicMaterial({ map: fpTex, transparent: true, depthWrite: false });
  fpMat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aAlpha; varying float vAlpha;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAlpha = aAlpha;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vAlpha;').replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\ndiffuseColor.a *= vAlpha;');
  };
  const fpMesh = new THREE.InstancedMesh(fpGeo, fpMat, NP);
  fpMesh.frustumCulled = false; fpMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0), _fm = new THREE.Matrix4();
  for (let i = 0; i < NP; i++) fpMesh.setMatrixAt(i, ZERO);
  scene.add(fpMesh);
  const prints = Array.from({ length: NP }, () => ({ born: -1e9, live: false }));
  let pi = 0;

  // ---------- collision ----------
  const PAD = .45;
  // g is the goal. When it lies behind an obstacle, a sideways push steers around it instead of stalling at the front.
  function steer(v, nx, nz, p, g) {
    if (!v || !g) return;
    const gx = g.x - p.x, gz = g.z - p.z;
    if (gx * nx + gz * nz >= 0) return;
    const tx = -nz, tz = nx, sg = Math.sign(gx * tx + gz * tz) || 1, vt = (v.x * tx + v.z * tz) * sg;
    if (vt < 2.4) { v.x += tx * sg * (2.4 - vt) * .08; v.z += tz * sg * (2.4 - vt) * .08; }
  }
  function resolve(p, v, goal) {
    for (const c of colliders) {
      const x0 = c.x0 - PAD, x1 = c.x1 + PAD, z0 = c.z0 - PAD, z1 = c.z1 + PAD;
      if (p.x > x0 && p.x < x1 && p.z > z0 && p.z < z1) {
        const dl = p.x - x0, dr = x1 - p.x, db = p.z - z0, df = z1 - p.z, m = Math.min(dl, dr, db, df);
        if (m === dl) { p.x = x0; if (v && v.x > 0) v.x = 0; steer(v, -1, 0, p, goal); } else if (m === dr) { p.x = x1; if (v && v.x < 0) v.x = 0; steer(v, 1, 0, p, goal); }
        else if (m === db) { p.z = z0; if (v && v.z > 0) v.z = 0; steer(v, 0, -1, p, goal); } else { p.z = z1; if (v && v.z < 0) v.z = 0; steer(v, 0, 1, p, goal); }
      }
    }
    for (const c of circles.concat(carCircles)) {
      const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz), r = c.r + PAD;
      if (d < r && d > 1e-4) {
        p.x = c.x + dx / d * r; p.z = c.z + dz / d * r;
        if (v) { const vn = (v.x * dx + v.z * dz) / d; if (vn < 0) { v.x -= vn * dx / d; v.z -= vn * dz / d; } steer(v, dx / d, dz / d, p, goal); }
      }
    }
    if (p.z > WK.z1) { p.z = WK.z1; if (v && v.z > 0) v.z = 0; }
  }

  return {
    smokeAt,
    clampTarget(t) { resolve(t, null); },
    pushOut(s, gx, gz) {
      const p = { x: s.x.x, z: s.z.x }, v = { x: s.x.v, z: s.z.v };
      resolve(p, v, { x: gx, z: gz }); s.x.x = p.x; s.z.x = p.z; s.x.v = v.x; s.z.v = v.z;
    },
    footprint(x, z, yaw, side, now) {
      const i = pi++ % NP, f = prints[i];
      _fm.makeRotationY(yaw).setPosition(x + Math.cos(yaw) * side * .17, .004, z - Math.sin(yaw) * side * .17);
      fpMesh.setMatrixAt(i, _fm); fpMesh.instanceMatrix.needsUpdate = true;
      f.born = now; f.live = true;
    },
    setScale(px) { smokeMat.uniforms.uScale.value = px; },
    update(t, dt, now, santaX, santaZ) {
      smokeMat.uniforms.uTime.value = t;
      lightMats.forEach((m, i) => m.color.setScalar(.55 + .45 * Math.max(0, Math.sin(t * (1.3 + i * .37) + i * 2.1))));
      let fpDirty = false;
      prints.forEach((f, i) => {
        if (!f.live) return;
        const age = (now - f.born) / 1000;
        fpAlpha.array[i] = .32 * Math.min(1, age * 8) * (1 - Math.min(1, Math.max(0, age - 7) / 3)); fpDirty = true;
        if (age > 10) { f.live = false; fpAlpha.array[i] = 0; fpMesh.setMatrixAt(i, ZERO); fpMesh.instanceMatrix.needsUpdate = true; }
      });
      if (fpDirty) fpAlpha.needsUpdate = true;
      for (const e of elves) {
        walkLoop.getPointAt(e.s / WLEN, _p);
        const dS = Math.hypot(_p.x - santaX, _p.z - santaZ), near = dS < 2.6;
        e.greet += ((near ? 1 : 0) - e.greet) * (1 - Math.exp(-dt * 6));
        e.v += ((near ? 0 : e.max) - e.v) * (1 - Math.exp(-dt * 4));
        e.s = ((e.s + e.dir * e.v * dt) % WLEN + WLEN) % WLEN;
        walkLoop.getPointAt(e.s / WLEN, _p); walkLoop.getTangentAt(e.s / WLEN, _t);
        e.ph += e.v * dt * 9;
        const walkYaw = Math.atan2(_t.x * e.dir, _t.z * e.dir), lookYaw = Math.atan2(santaX - _p.x, santaZ - _p.z);
        const want = near ? lookYaw : walkYaw;
        e.yaw += Math.atan2(Math.sin(want - e.yaw), Math.cos(want - e.yaw)) * (1 - Math.exp(-dt * 8));
        e.root.position.set(_p.x, 0, _p.z); e.root.rotation.y = e.yaw;
        const sw = Math.sin(e.ph) * Math.min(1, e.v * 1.4), g = e.greet, hop = Math.max(0, Math.sin(t * 9 + e.ph)) * .12 * g;
        e.legs[0].rotation.x = sw * .7; e.legs[1].rotation.x = -sw * .7;
        e.arms[0].rotation.x = -sw * .6; e.arms[1].rotation.x = sw * .6 * (1 - g);
        e.arms[1].rotation.z = g * (2.5 + Math.sin(t * 14) * .35);
        e.body.position.y = Math.abs(Math.cos(e.ph)) * .04 * Math.min(1, e.v) + hop;
        e.body.rotation.z = Math.sin(e.ph) * .05;
        e.head.rotation.x = -.15 * g; e.tip.rotation.x = -sw * .15 - e.v * .15; e.tip.rotation.z = Math.sin(e.ph * .5) * .1;
      }
      elves.forEach((e, i) => {
        e.root.updateMatrixWorld(true);
        const set = elfInst[i % 2], k = i >> 1;
        e.parts.forEach((part, j) => set[j].setMatrixAt(k, part.matrixWorld));
      });
      for (const set of elfInst) for (const im of set) im.instanceMatrix.needsUpdate = true;
      cars.sort((a, b) => a.s - b.s);
      cars.forEach((c, i) => {
        const next = cars[(i + 1) % cars.length];
        let gap = (next.s - c.s + LEN) % LEN; if (cars.length === 1) gap = 1e9;
        loop.getPointAt(((c.s + 1.6) % LEN) / LEN, _p);
        const blocked = Math.hypot(_p.x - santaX, _p.z - santaZ) < 1.5;
        const want = blocked || gap < 2.6 ? 0 : c.max;
        c.v += (want - c.v) * (1 - Math.exp(-dt * (want < c.v ? 5 : 1.2)));
        c.s = (c.s + c.v * dt) % LEN;
        const u = c.s / LEN;
        loop.getPointAt(u, _p); loop.getTangentAt(u, _t);
        c.g.position.set(_p.x, 0, _p.z);
        c.g.rotation.y = Math.atan2(_t.x, _t.z);
        const ca = carCircles[i * 2], cb = carCircles[i * 2 + 1];
        ca.x = _p.x + _t.x * .45; ca.z = _p.z + _t.z * .45; cb.x = _p.x - _t.x * .45; cb.z = _p.z - _t.z * .45;
        const bob = Math.sin(t * 9 + i) * .006 * c.v; c.g.children[0].position.y = bob; c.g.children[1].position.y = bob;
      });
    },
  };
}
