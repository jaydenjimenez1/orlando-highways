// The design toolbox: which treatments answer which problem, what each one
// changes in the screening numbers, and the geometry it draws in 3D.
const RAMP_CAP = 2000, FREE_CAP = 2300, MIN_GAP = 1600, FT = 3.28084, LANE = 3.6;
const SPEEDS = [[15,39],[20,81],[25,144],[30,231],[35,340],[40,485],[45,643],[50,833],[55,1060],[60,1330]];
const speedFor = r => SPEEDS.reduce((v, [s, m]) => r >= m ? s : v, 10);
const n = v => v.toLocaleString('en-US');

export const FLAGS = {
  weave:   { name: 'Short weave', fact: r => `The last on-ramp joins only ${n(r.gap)} ft before this exit. Design guidance calls for about 1,600 ft or more.${r.auxNow ? ' An extra lane already links the two.' : ''}`, ask: `How would you separate the traffic getting on from the traffic getting off?` },
  curve:   { name: 'Tight curve', fact: r => `The tightest curve on this ramp measures about ${n(r.radius)} ft in radius, which suits roughly ${r.speed} mph.`, ask: `How would you get drivers from highway speed through it safely?` },
  maincap: { name: 'Highway near capacity', fact: r => `In the peak hour the highway here runs at about ${pct(r.mvc)} of its estimated capacity.`, ask: `How would you relieve it?` },
  rampcap: { name: 'Ramp near capacity', fact: r => `This ramp runs at about ${pct(r.vc)} of its estimated peak capacity, so queues can reach back onto the highway.`, ask: `How would you add room?` },
  left:    { name: 'Left-hand exit', fact: () => 'This ramp leaves from the left, where drivers expect the fast lane.', ask: 'How would you correct that?' },
  short:   { name: 'Short ramp', fact: r => `The ramp is only ${n(r.len)} ft long, which leaves little room to slow down and queue.`, ask: `How would you add length?` },
};
FLAGS.street = { name: 'Signal at its limit', fact: r => `Everyone turning left onto SR 417 southbound shares one lane: about ${n(r.left_vph)} cars in the peak hour. The signal runs at about ${pct(r.sig)} of what it can handle.`, ask: 'How would you get more cars through this signal?' };
export const pct = v => Math.round(v * 100) + '%';

export const FIXES = {
  aux:    { name: 'Add an auxiliary lane', for: ['weave', 'maincap'], scale: 'Pavement', how: 'A continuous extra lane from the last on-ramp to this exit, so merging and exiting drivers share a lane of their own.' },
  braid:  { name: 'Braid the ramps', for: ['weave'], scale: 'New bridge', how: 'The exit leaves earlier and passes over the entering ramp. The two streams never cross.' },
  cd:     { name: 'Build a collector road', for: ['weave', 'maincap', 'short'], scale: 'New roadway', how: 'A separate parallel road takes the merging and exiting off the highway, at lower speed.' },
  meter:  { name: 'Meter the upstream on-ramp', for: ['weave', 'maincap'], scale: 'Signals only', how: 'A signal releases one or two cars at a time, which breaks up platoons before they reach the weave.' },
  ease:   { name: 'Realign to a wider curve', for: ['curve', 'short', 'left'], scale: 'New bridge', how: 'Replaces the ramp with a smoother, larger-radius path, elevated where it has to cross other roads.' },
  warn:   { name: 'Slow drivers before the curve', for: ['curve'], scale: 'Signs and surface', how: 'High-friction pavement, speed-activated warnings and curve markers. The curve itself stays.' },
  extend: { name: 'Lengthen the exit lane', for: ['curve', 'short', 'rampcap'], scale: 'Pavement', how: 'Starts the exit lane about 800 ft sooner, so slowing and queueing happen off the through lanes.' },
  widen:  { name: 'Widen the ramp by one lane', for: ['rampcap'], scale: 'Pavement', how: 'A second (or third) ramp lane, carried all the way to the end of the ramp.' },
  lane:   { name: 'Add a highway lane', for: ['maincap'], scale: 'Pavement and bridges', how: 'One more through lane in this direction, before and after the exit.' },
  dualleft: { name: 'Add a second left-turn lane', for: ['street'], scale: 'Pavement and signal changes', how: 'Two lanes turn left together. The ramp they enter already has two lanes, so only Landstar needs widening, by one lane under the bridge.' },
  loop:   { name: 'Build a loop ramp', for: ['street'], scale: 'New roadway', how: 'Drivers turn right onto a loop, so the left turn disappears. It works best, but the space beside the highway is only about 150 ft deep, so the exit ramp would have to move.' },
  keep:   { name: 'Leave it as it is', for: [], scale: 'None', how: 'The ramp works well enough. Spend the money elsewhere.' },
};
export const HIGHWAY_FIXES = {
  managed: ['Managed or express lanes', 'Priced lanes that stay moving at peak hours.'],
  widen:   ['Widen where demand is highest', 'Target the segments nearest capacity, not the full length.'],
  spacing: ['Consolidate closely spaced ramps', 'Fewer, better-spaced entries and exits, tied together by collector roads.'],
  ops:     ['Operate it better', 'Ramp meters, variable speed limits and faster incident clearance on the road that exists.'],
  transit: ['Move people another way', 'Express bus or rail in the corridor, to take trips off the highway.'],
  keep:    ['No corridor-wide change', 'Fix individual exits only.'],
};

export function optionsFor(r) {
  if (r.reported) return ['dualleft', 'loop', 'keep'];
  const hit = Object.keys(FIXES).filter(k => k !== 'keep' && FIXES[k].for.some(f => r.flags.includes(f)) && usable(k, r));
  const list = hit.length ? hit : ['extend', 'widen', 'ease'].filter(k => usable(k, r));
  list.sort((a, b) => score(b, r) - score(a, r));
  return [...list, 'keep'];
}
const usable = (k, r) => !(k === 'aux' && r.auxNow) && (['aux', 'braid', 'cd', 'lane', 'extend'].includes(k) ? !!r.up && r.up.length > 1 : true);
const score = (k, r) => FIXES[k].for.filter(f => r.flags.includes(f)).length;

// ---------- geometry helpers (metres, [x, y, z])
const D = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export function lengthOf(p) { let s = 0; for (let i = 1; i < p.length; i++) s += D(p[i - 1], p[i]); return s; }
export function resample(p, step) {
  const out = [p[0].slice()]; let need = step;
  for (let i = 1; i < p.length; i++) {
    let a = p[i - 1]; const b = p[i]; let L = D(a, b);
    while (L >= need && L > 0) { const t = need / L; a = a.map((v, k) => v + (b[k] - v) * t); out.push(a); L = D(a, b); need = step; }
    need -= L;
  }
  if (D(out[out.length - 1], p[p.length - 1]) > step * .3) out.push(p[p.length - 1].slice());
  return out;
}
const cut = (p, m) => { const q = resample(p, 10); return q.slice(0, Math.max(2, Math.round(m / 10) + 1)); };
export function offset(p, d) { // + is to the right of travel
  return p.map((q, i) => {
    const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)], L = D(a, b) || 1;
    return [q[0] + (b[1] - a[1]) / L * d, q[1] - (b[0] - a[0]) / L * d, q[2]];
  });
}
const taper = (p, off, ramp = 6) => offset(p, 1).map((q, i) => {
  const o = typeof off === 'function' ? off(i) : off * Math.min(1, i / ramp); return [p[i][0] + (q[0] - p[i][0]) * o, p[i][1] + (q[1] - p[i][1]) * o, p[i][2]];
});
export function minRadius(p) {
  const q = resample(p, 10); let best = 1e6;
  for (let i = 3; i < q.length - 3; i++) {
    const [a, b, c] = [q[i - 3], q[i], q[i + 3]];
    const s = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
    if (s > 1e-6) best = Math.min(best, D(a, b) * D(b, c) * D(a, c) / (4 * s));
  }
  return best;
}
function hermite(path) {
  const q = resample(path, 10), a = q[0], b = q[q.length - 1], m = Math.min(6, q.length - 1);
  const ua = [q[m][0] - a[0], q[m][1] - a[1]], ub = [b[0] - q[q.length - 1 - m][0], b[1] - q[q.length - 1 - m][1]];
  const la = Math.hypot(...ua) || 1, lb = Math.hypot(...ub) || 1; let best = null;
  for (let ka = .6; ka <= 3; ka += .3) for (let kb = .6; kb <= 3; kb += .3) {
    const A = D(a, b) * ka, B = D(a, b) * kb, pts = [];
    for (let i = 0; i <= 60; i++) {
      const t = i / 60, t2 = t * t, t3 = t2 * t, h = [2 * t3 - 3 * t2 + 1, t3 - 2 * t2 + t, -2 * t3 + 3 * t2, t3 - t2];
      pts.push([0, 1].map(k => h[0] * a[k] + h[1] * A * ua[k] / la + h[2] * b[k] + h[3] * B * ub[k] / lb).concat(a[2] + (b[2] - a[2]) * t));
    }
    const r = minRadius(pts); if (!best || r > best.r) best = { r, pts };
  }
  const L = lengthOf(best.pts); let s = 0;
  best.pts.forEach((p, i) => { if (i) s += D(best.pts[i - 1], p); p[2] = Math.max(p[2], Math.min(14, s * .05, (L - s) * .05)); });
  return best;
}
const cache = new Map();
const eased = r => cache.get(r.id) || (cache.set(r.id, hermite(r.path)), cache.get(r.id));

// ---------- effect on the screening numbers
export function apply(r, k) {
  const o = { ...r, managed: [], fixed: [], note: '' };
  if (!k || k === 'keep') return o;
  if (r.reported) return Object.assign(o, r.fixes[k]);
  if (k === 'aux')   { o.mlanes = r.mlanes + 1; o.managed.push('weave'); }
  if (k === 'lane')  { o.mlanes = r.mlanes + 1; }
  if (k === 'braid') { o.gap = null; }
  if (k === 'cd')    { o.gap = null; o.fixed.push('short'); o.managed.push('maincap'); }
  if (k === 'meter') { o.managed.push('weave', 'maincap'); }
  if (k === 'warn')  { o.managed.push('curve'); }
  if (k === 'widen') { o.lanes = r.lanes + 1; }
  if (k === 'extend'){ o.len = r.len + 800; o.managed.push('curve', 'rampcap'); }
  if (k === 'ease')  {
    const e = eased(r), ft = Math.round(e.r * FT);
    if (!r.radius || ft > r.radius) { o.radius = Math.min(ft, 9999); o.speed = speedFor(ft); }
    else o.note = 'A smooth curve between the same two ends is no wider than the ramp there now. This one needs a new end point.';
    o.fixed.push('left');
  }
  if (r.mvc && o.mlanes !== r.mlanes) o.mvc = +(r.mvc * r.mlanes / o.mlanes).toFixed(2);
  if (r.vc && o.lanes !== r.lanes) o.vc = +(r.vc * r.lanes / o.lanes).toFixed(2);
  return o;
}
export function outcome(r, k) { // flag -> open | managed | fixed
  const a = apply(r, k), still = {
    weave: a.gap != null && a.gap < MIN_GAP, curve: a.speed <= 30, maincap: a.mvc >= .9, rampcap: a.vc >= .85,
    left: a.left, short: a.len < 800, street: a.sig >= .85,
  };
  return Object.fromEntries(r.flags.map(f => [f, a.fixed.includes(f) || !still[f] ? 'fixed' : a.managed.includes(f) ? 'managed' : 'open']));
}

// ---------- what to draw: [{ pts, width }], plus whether the old ramp is replaced
export function geometry(r, k) {
  const out = { ribbons: [], posts: [], replaces: false };
  if (!k || k === 'keep') return out;
  if (r.reported) { out.ribbons = r.fixes[k].ribbons; return out; }
  const rw = r.lanes * LANE + 2, side = r.left ? -1 : 1, half = (r.mlanes || 3) * LANE / 2 + 2;
  const up = r.up ? r.up.slice().reverse() : null; // now in the direction of travel
  const upM = m => { const L = lengthOf(up), q = resample(up, 10); return q.slice(Math.max(0, q.length - 1 - Math.round(Math.min(m, L) / 10))); };
  if (k === 'aux') out.ribbons.push({ pts: taper(upM(r.gap ? r.gap / FT : 500), side * (half + LANE / 2)), width: LANE });
  if (k === 'extend') out.ribbons.push({ pts: taper(upM(245), side * (half + LANE / 2)), width: LANE });
  if (k === 'lane') { const p = upM(500).concat((r.down || []).slice(1)); out.ribbons.push({ pts: taper(resample(p, 10), -side * (half + LANE / 2)), width: LANE }); }
  if (k === 'widen') out.ribbons.push({ pts: offset(resample(r.path, 10), side * (rw / 2 + LANE / 2)), width: LANE });
  if (k === 'cd') {
    const p = upM(Math.max(450, (r.gap || 0) / FT + 120)), join = cut(r.path, 160), all = p.concat(join.slice(1)), N = p.length;
    out.ribbons.push({ pts: taper(all, i => side * (half + 9) * Math.min(1, i / 14) * (i < N ? 1 : Math.max(0, 1 - (i - N) / 14))), width: 2 * LANE + 2 });
  }
  if (k === 'braid') {
    const p = upM(Math.max(420, (r.gap || 0) / FT + 260)), join = cut(r.path, 200), all = p.concat(join.slice(1)), N = p.length;
    const q = taper(all, i => side * (half + 16) * Math.min(1, i / 14) * (i < N ? 1 : Math.max(0, 1 - (i - N) / 18)));
    const T = q.length - 1; q.forEach((v, i) => { v[2] += Math.min(8, i * .5, (T - i) * .5); });
    out.ribbons.push({ pts: q, width: rw });
  }
  if (k === 'ease') { out.ribbons.push({ pts: eased(r).pts, width: rw }); out.replaces = true; }
  if (k === 'warn') out.posts = resample(r.path, 40).slice(1, -1);
  if (k === 'meter' && r.up) out.posts = [offset(r.up.slice(-2), -half - 5)[1]];
  return out;
}
