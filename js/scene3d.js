// 3D view of one interchange, built from the same road data as the 2D map.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { geometry, resample } from './fixes.js';
const R = 1500, LANE = 3.6;
const C = { land: 0xd3ded6, water: 0xa9c8d4, street: 0xb4bab6, road: 0x59615d, ramp: 0x767e7a, side: 0xb9bdb8, bank: 0xc3d0bd, sel: 0x00795c, now: 0xe8590c, sky: 0xe9eeec };
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

export class Scene3D {
  constructor(canvas, net) {
    this.c = canvas; this.net = net; this.on = false;
    this.r = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true }); this.r.setPixelRatio(Math.min(2, devicePixelRatio || 1));
    this.s = new THREE.Scene(); this.s.background = new THREE.Color(C.sky); this.s.fog = new THREE.Fog(C.sky, 1500, 3400);
    this.cam = new THREE.PerspectiveCamera(42, 1, 5, 6000);
    this.ctl = new OrbitControls(this.cam, canvas); Object.assign(this.ctl, { maxPolarAngle: 1.5, minDistance: 60, maxDistance: 2200, enableDamping: !still });
    this.s.add(new THREE.HemisphereLight(0xffffff, 0xa8b5a6, 2.1)); const sun = new THREE.DirectionalLight(0xfff4e0, 2); sun.position.set(-600, 900, 500); this.s.add(sun);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(5000, 48), new THREE.MeshLambertMaterial({ color: C.land })); ground.rotation.x = -Math.PI / 2; ground.position.y = -.6; this.s.add(ground);
    this.base = new THREE.Group(); this.over = new THREE.Group(); this.s.add(this.base, this.over);
    new ResizeObserver(() => this.size()).observe(canvas); this.r.setAnimationLoop(() => this.tick());
  }
  size() { const b = this.c.getBoundingClientRect(); if (!b.width) return; this.r.setSize(b.width, b.height, false); this.cam.aspect = b.width / b.height; this.cam.updateProjectionMatrix(); }
  clear(g) { for (const o of [...g.children]) { g.remove(o); o.geometry?.dispose(); o.material?.dispose(); if (o.isInstancedMesh) o.dispose(); } }
  // world metres -> local scene position
  loc(p, up = 0) { return [p[0] - this.o[0], (p[2] || 0) + up, -(p[1] - this.o[1])]; }

  ribbon(buf, pts, width, up, skirt) {
    let prev = null;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = (b[1] - a[1]) / L * width / 2, ny = -(b[0] - a[0]) / L * width / 2, p = pts[i];
      const l = this.loc([p[0] - nx, p[1] - ny, p[2]], up), r = this.loc([p[0] + nx, p[1] + ny, p[2]], up), z = p[2];
      if (prev) {
        const q = (arr, A, B, D, E) => arr.push(...A, ...B, ...D, ...B, ...E, ...D);
        q(buf.top, prev.l, prev.r, l, r);
        if (skirt && (z > .5 || prev.z > .5)) {
          const arr = skirt === 'deck' ? buf.side : buf.bank, dn = v => skirt === 'deck' ? [v[0], v[1] - 1.5, v[2]] : [v[0], -.6, v[2]];
          q(arr, dn(prev.l), prev.l, dn(l), l); q(arr, prev.r, dn(prev.r), r, dn(r)); if (skirt === 'deck') q(arr, dn(prev.r), dn(prev.l), dn(r), dn(l));
        }
      }
      prev = { l, r, z };
    }
  }
  mesh(arr, color, group, extra = {}) {
    if (!arr.length) return; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); g.computeVertexNormals();
    group.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide, ...extra })));
  }
  show(exit) {
    this.o = exit.c; this.clear(this.base); this.clear(this.over); this.exit = exit;
    const near = q => { for (let i = 0; i < q.length; i += 3) if (Math.hypot(q[i] - this.o[0], q[i + 1] - this.o[1]) < R) return true; return false; };
    const B = () => ({ top: [], side: [], bank: [] }), road = B(), ramp = B(), street = B(), marks = [], posts = []; this.tracks = [];
    for (const [cls, , lanes, one, lvl, a, b, , q] of this.net.roads) {
      if (!near(q)) continue; const pts = []; for (let i = 0; i < q.length; i += 3) pts.push([q[i], q[i + 1], q[i + 2]]);
      const buf = cls === 0 ? road : cls === 1 ? ramp : street, up = cls === 0 ? .35 : cls === 1 ? .2 : 0, w = lanes * LANE + (cls === 0 ? 4 : cls === 1 ? 2.5 : 1);
      this.ribbon(buf, pts, w, up, lvl > 0 ? 'deck' : 'bank');
      if (cls < 2) this.stripes(marks, pts, lanes, up + .25);
      if (lvl > 0) resample(pts, 32).slice(1).forEach(p => p[2] > 5 && posts.push([p, w]));
      if (one && cls < 4) this.tracks.push({ pts, lanes, a, b, v: cls === 0 ? 27 : 16, L: pts.reduce((s, p, i) => i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0, 0) });
    }
    for (const [b, col] of [[street, C.street], [ramp, C.ramp], [road, C.road]]) { this.mesh(b.top, col, this.base); this.mesh(b.side, C.side, this.base); this.mesh(b.bank, C.bank, this.base); }
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(marks, 3)); this.base.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .75 })));
    const col = new THREE.InstancedMesh(new THREE.BoxGeometry(1.6, 1, 1.6), new THREE.MeshLambertMaterial({ color: C.side }), Math.max(1, posts.length)), m = new THREE.Matrix4();
    col.count = posts.length; posts.forEach(([p], i) => { const [x, y, z] = this.loc(p); m.makeScale(1, y - 1, 1).setPosition(x, (y - 1) / 2 - .5, z); col.setMatrixAt(i, m); }); this.base.add(col);
    for (const w of this.net.water) {
      if (Math.hypot(w[0] - this.o[0], w[1] - this.o[1]) > 3500) continue;
      const s = new THREE.Shape(); for (let i = 0; i < w.length; i += 2) s[i ? 'lineTo' : 'moveTo'](w[i] - this.o[0], w[i + 1] - this.o[1]);
      const g = new THREE.Mesh(new THREE.ShapeGeometry(s), new THREE.MeshLambertMaterial({ color: C.water })); g.rotation.x = -Math.PI / 2; g.position.y = -.35; this.base.add(g);
    }
    this.cars(); this.view('tilt');
  }
  stripes(out, pts, lanes, up) {
    const q = resample(pts, 9), seg = (a, b) => out.push(...this.loc(a, up), ...this.loc(b, up));
    for (let k = 0; k <= lanes; k++) {
      const d = (k - lanes / 2) * LANE, edge = k === 0 || k === lanes; let last = null;
      q.forEach((p, i) => { const a = q[Math.max(0, i - 1)], b = q[Math.min(q.length - 1, i + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; const c = [p[0] + (b[1] - a[1]) / L * d, p[1] - (b[0] - a[0]) / L * d, p[2]]; if (last && (edge || i % 2)) seg(last, c); last = c; });
    }
  }
  cars() {
    this.next = new Map(); this.tracks.forEach((t, i) => { this.next.has(t.a) || this.next.set(t.a, []); this.next.get(t.a).push(i); });
    const N = this.tracks.length ? 420 : 0, W = []; let s = 0; for (const t of this.tracks) W.push(s += t.L * t.lanes); this.W = W;
    this.fleet = Array.from({ length: N }, () => this.spawn());
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(2.4, 2, 6), new THREE.MeshLambertMaterial(), Math.max(1, N)); im.count = N; im.frustumCulled = false;
    const tint = [0xffffff, 0x2d3a4a, 0xb8c0c4, 0x8c2f2b, 0x35608c].map(c => new THREE.Color(c)); for (let i = 0; i < N; i++) im.setColorAt(i, tint[i % 5]); this.im = im; this.base.add(im); this.move(0);
  }
  spawn() { const x = Math.random() * this.W[this.W.length - 1], t = Math.max(0, this.W.findIndex(w => w >= x)); return { t, s: Math.random() * this.tracks[t].L, k: Math.random(), f: .85 + Math.random() * .3 }; }
  move(dt) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), pos = new THREE.Vector3();
    this.fleet?.forEach((c, i) => {
      let t = this.tracks[c.t]; c.s += t.v * c.f * dt;
      while (c.s > t.L) { const n = this.next.get(t.b); if (!n) { Object.assign(c, this.spawn()); t = this.tracks[c.t]; break; } c.s -= t.L; c.t = n[Math.floor(Math.random() * n.length)]; t = this.tracks[c.t]; if (t.L < 1) { c.s = 0; break; } }
      let s = c.s, j = 1; for (; j < t.pts.length - 1; j++) { const L = Math.hypot(t.pts[j][0] - t.pts[j - 1][0], t.pts[j][1] - t.pts[j - 1][1]); if (s <= L) break; s -= L; }
      const a = t.pts[j - 1], b = t.pts[j], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, f = Math.min(1, s / L), d = (Math.floor(c.k * t.lanes) + .5 - t.lanes / 2) * LANE;
      const p = this.loc([a[0] + (b[0] - a[0]) * f + (b[1] - a[1]) / L * d, a[1] + (b[1] - a[1]) * f - (b[0] - a[0]) / L * d, a[2] + (b[2] - a[2]) * f], 1.5);
      q.setFromAxisAngle(Y, Math.atan2(b[0] - a[0], -(b[1] - a[1]))); this.im.setMatrixAt(i, m.compose(pos.set(...p), q, one));
    });
    if (this.im) this.im.instanceMatrix.needsUpdate = true;
  }
  propose(ramp, fix) {
    this.clear(this.over); this.focus = null; if (!ramp || !this.o) return;
    const g = geometry(ramp, fix), sel = { top: [], side: [], bank: [] }, neu = { top: [], side: [], bank: [] };
    this.ribbon(sel, ramp.path, ramp.lanes * LANE + 3, .75); this.mesh(sel.top, C.sel, this.over, g.replaces ? { transparent: true, opacity: .35 } : {});
    for (const r of g.ribbons) { this.ribbon(neu, r.pts, r.width, .95, 'deck'); }
    this.mesh(neu.top, C.now, this.over, { emissive: C.now, emissiveIntensity: .25 }); this.mesh(neu.side, 0xb3450a, this.over);
    for (const r of g.ribbons) resample(r.pts, 35).forEach(p => { if (p[2] > 4) this.post(p, p[2], .9); });
    const seen = [...g.ribbons.flatMap(r => r.pts), ...g.posts];
    if (seen.length) { const lim = k => [Math.min(...seen.map(p => p[k])), Math.max(...seen.map(p => p[k]))], [x, y] = [lim(0), lim(1)]; this.focus = { c: [(x[0] + x[1]) / 2, (y[0] + y[1]) / 2, 0], d: Math.max(ramp.reported ? 150 : 300, Math.min(1300, Math.hypot(x[1] - x[0], y[1] - y[0]) * 1.5)) }; }
    g.posts.forEach(p => this.post([p[0], p[1], p[2] + 9], 9, .7, p[2]));
  }
  post(p, h, w) { const [x, y, z] = this.loc(p), m = new THREE.Mesh(new THREE.BoxGeometry(w * 1.6, h, w * 1.6), new THREE.MeshLambertMaterial({ color: C.now })); m.position.set(x, y - h / 2 - .4, z); this.over.add(m); }
  view(k, ramp) {
    const t = this.ctl.target; t.set(0, 0, 0); let d = Math.min(1500, Math.max(520, ...this.exit.ramps.map(r => Math.hypot(r.path[0][0] - this.o[0], r.path[0][1] - this.o[1]) * 1.9)));
    if (this.cam.aspect < 1) d *= 1.25;
    if (ramp) { const m = ramp.path[Math.floor(ramp.path.length / 3)]; t.set(...this.loc(m)); d = 520; if (this.focus) { t.set(...this.loc(this.focus.c)); d = this.focus.d; } }
    if (k === 'top') this.cam.position.set(t.x, d * 1.35, t.z + 1); else this.cam.position.set(t.x - d * .35, d * .55, t.z + d * .8);
    this.ctl.update();
  }
  zoom(f) { this.cam.position.sub(this.ctl.target).multiplyScalar(1 / f).clampLength(60, 2200).add(this.ctl.target); }
  tick() { const now = performance.now(), dt = Math.min(.05, (now - (this.last || now)) / 1000); this.last = now; if (!this.on) return; if (!still) this.move(dt * 1.4); this.ctl.update(); this.r.render(this.s, this.cam); }
}
