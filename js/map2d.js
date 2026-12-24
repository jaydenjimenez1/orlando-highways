// Flat plan view of the whole network, drawn on a canvas.
const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const BINS = [50000, 100000, 150000, Infinity];
export const binOf = v => BINS.findIndex(b => v < b);
const LABEL = { 'I-4': 'I-4', TPK: 'Turnpike' };
export const routeLabel = id => LABEL[id] || 'SR ' + id;

export class Map2D {
  constructor(canvas, net, exits, { onPick, onHover }) {
    Object.assign(this, { c: canvas, g: canvas.getContext('2d'), net, exits, onPick, onHover, mode: 'exits', route: null, sel: null, status: () => 'clear', dirty: true });
    this.v = { x: 0, y: 0, s: .01 }; this.paths = this.build(); this.home = this.bounds(net.roads.filter(r => r[0] === 0 && r[1]));
    new ResizeObserver(() => this.resize()).observe(canvas); this.events(); this.resize(); this.fit(this.home);
    const loop = () => { if (this.dirty && !this.c.hidden) { this.dirty = false; this.draw(); } requestAnimationFrame(loop); }; loop();
  }
  build() {
    const mk = () => new Path2D(), p = { water: mk(), minor: mk(), art: mk(), link: mk(), other: mk(), route: {}, vol: BINS.map(mk), novol: mk() };
    for (const w of this.net.water) { p.water.moveTo(w[0], w[1]); for (let i = 2; i < w.length; i += 2) p.water.lineTo(w[i], w[i + 1]); p.water.closePath(); }
    this.anchor = {};
    for (const [cls, route, , , , , , vol, q] of this.net.roads) {
      const r = route === 'I-4X' ? '' : route;
      const t = [cls === 0 ? (r ? (p.route[r] ||= mk()) : p.other) : cls === 1 ? p.link : cls < 4 ? p.art : p.minor];
      if (cls === 0 && r) { t.push(vol ? p.vol[binOf(vol)] : p.novol); (this.anchor[r] ||= []).push([q[0], q[1]]); }
      for (const path of t) { path.moveTo(q[0], q[1]); for (let i = 3; i < q.length; i += 3) path.lineTo(q[i], q[i + 1]); }
    }
    return p;
  }
  bounds(roads) {
    let b = [1e9, 1e9, -1e9, -1e9];
    for (const r of roads) for (let i = 0, q = r[8]; i < q.length; i += 3) b = [Math.min(b[0], q[i]), Math.min(b[1], q[i + 1]), Math.max(b[2], q[i]), Math.max(b[3], q[i + 1])];
    return b;
  }
  resize() {
    const r = this.c.getBoundingClientRect(), d = devicePixelRatio || 1; if (!r.width) return;
    const first = !this.w; this.w = r.width; this.h = r.height; this.d = d; this.c.width = r.width * d; this.c.height = r.height * d; this.dirty = true;
    if (first || this.atHome) this.fit(this.home);
  }
  fit(b, pad = 40) {
    if (!this.w) return; this.atHome = b === this.home;
    this.v = { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, s: Math.min((this.w - 2 * pad) / (b[2] - b[0]), (this.h - 2 * pad) / (b[3] - b[1])) }; this.dirty = true;
  }
  goTo(x, y, s) { this.v = { x, y, s: s || this.v.s }; this.atHome = false; this.dirty = true; }
  px(x, y) { return [(x - this.v.x) * this.v.s + this.w / 2, this.h / 2 - (y - this.v.y) * this.v.s]; }
  zoom(f, ax = this.w / 2, ay = this.h / 2) {
    const v = this.v, s = Math.max(.006, Math.min(2, v.s * f)), wx = v.x + (ax - this.w / 2) / v.s, wy = v.y - (ay - this.h / 2) / v.s;
    this.v = { s, x: wx - (ax - this.w / 2) / s, y: wy + (ay - this.h / 2) / s }; this.atHome = false; this.dirty = true;
  }
  hit(x, y) {
    let best = null, bd = 18;
    for (const e of this.exits) { if (this.route && e.route !== this.route) continue; const [a, b] = this.px(...e.c), d = Math.hypot(a - x, b - y); if (d < bd) { bd = d; best = e; } }
    return best;
  }
  events() {
    const c = this.c, pts = new Map(); let moved = 0, pinch = 0;
    const at = e => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    c.addEventListener('wheel', e => { e.preventDefault(); this.zoom(Math.exp(-e.deltaY * .0016), ...at(e)); }, { passive: false });
    c.addEventListener('pointerdown', e => { c.setPointerCapture(e.pointerId); pts.set(e.pointerId, at(e)); if (pts.size === 1) moved = 0; pinch = 0; });
    c.addEventListener('pointermove', e => {
      const p = at(e), o = pts.get(e.pointerId);
      if (!o) { const h = this.hit(...p); c.style.cursor = h ? 'pointer' : 'grab'; return this.onHover(h, p); }
      pts.set(e.pointerId, p); this.onHover(null);
      if (pts.size === 1) { const dx = p[0] - o[0], dy = p[1] - o[1]; moved += Math.abs(dx) + Math.abs(dy); if (moved > 5) { this.v.x -= dx / this.v.s; this.v.y += dy / this.v.s; this.atHome = false; this.dirty = true; } }
      else { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) this.zoom(d / pinch, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); pinch = d; moved = 99; }
    });
    const up = e => { const was = pts.delete(e.pointerId); if (was && e.type === 'pointerup' && moved <= 5) { const h = this.hit(...at(e)); if (h) this.onPick(h); } };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up); c.addEventListener('pointerleave', () => this.onHover(null));
  }
  draw() {
    const { g, v, d, w, h, paths: p } = this, s = v.s, k = s * d, line = px => px / s;
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = css('--land'); g.fillRect(0, 0, this.c.width, this.c.height);
    g.setTransform(k, 0, 0, -k, (w / 2 - v.x * s) * d, (h / 2 + v.y * s) * d); g.lineJoin = g.lineCap = 'round';
    const st = (path, col, px) => { g.strokeStyle = col; g.lineWidth = line(px); g.stroke(path); };
    g.fillStyle = css('--water'); g.fill(p.water, 'evenodd');
    const z = Math.max(1, Math.min(9, Math.sqrt(s / .012)));
    if (s > .03) st(p.minor, css('--street'), .5 * z);
    st(p.art, css('--street'), .75 * z); st(p.other, css('--road-soft'), 1 * z);
    const hw = 1.9 * z;
    if (s > .02) st(p.link, css('--road-soft'), .75 * z);
    if (this.mode === 'traffic') { st(p.novol, css('--road-soft'), hw); p.vol.forEach((q, i) => st(q, css('--v' + i), hw * (.8 + i * .45))); }
    else for (const r in p.route) st(p.route[r], this.route && r !== this.route ? css('--road-soft') : r === this.route ? css('--sign') : css('--road'), r === this.route ? hw * 1.5 : hw);
    g.setTransform(d, 0, 0, d, 0, 0); this.markers(z); this.shields();
  }
  markers() {
    const g = this.g, big = this.v.s > .035;
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 11px Overpass, sans-serif';
    const vis = this.exits.filter(e => !this.route || e.route === this.route).sort((a, b) => (a === this.sel) - (b === this.sel));
    for (const e of vis) {
      const [x, y] = this.px(...e.c); if (x < -30 || y < -30 || x > this.w + 30 || y > this.h + 30) continue;
      const st = this.status(e), sel = e === this.sel, r = (st === 'flag' ? 6 : 4.5) * (big ? 1.25 : 1) * (sel ? 1.5 : 1);
      if (this.mode === 'traffic' && !sel) { if (!big) continue; }
      g.beginPath();
      if (st === 'flag') { g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath(); g.fillStyle = css('--warn'); }
      else { g.arc(x, y, r, 0, 7); g.fillStyle = st === 'done' ? css('--sign') : css('--panel'); }
      g.lineWidth = sel ? 3 : 1.5; g.strokeStyle = css('--ink'); g.fill(); g.stroke();
      if (big || sel) { const t = String(e.num), tw = g.measureText(t).width + 10; g.fillStyle = css('--sign'); g.beginPath(); g.roundRect(x - tw / 2, y - r - 21, tw, 16, 3); g.fill(); g.fillStyle = '#fff'; g.fillText(t, x, y - r - 12.5); }
    }
  }
  shields() {
    const g = this.g, used = []; g.font = '800 12px Overpass, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const r of Object.keys(this.anchor)) {
      if (this.route && r !== this.route) continue;
      const t = routeLabel(r), tw = g.measureText(t).width + 14, a = this.anchor[r];
      for (let i = 0; i < 24; i++) {
        const [x, y] = this.px(...a[Math.floor(a.length * ((i * .381 + .5) % 1))]);
        if (x < tw || y < 60 || x > this.w - tw || y > this.h - 60 || used.some(u => Math.abs(u[0] - x) < (u[2] + tw) / 2 + 8 && Math.abs(u[1] - y) < 28)) continue;
        used.push([x, y, tw]); g.beginPath(); g.roundRect(x - tw / 2, y - 10, tw, 20, 4); g.fillStyle = css('--panel'); g.strokeStyle = css('--ink'); g.lineWidth = 1.5; g.fill(); g.stroke();
        g.fillStyle = css('--ink'); g.fillText(t, x, y + 1); break;
      }
    }
  }
}
