import { Map2D, routeLabel } from './map2d.js';
import { FLAGS, FIXES, HIGHWAY_FIXES, optionsFor, apply, outcome, pct } from './fixes.js';

const $ = s => document.querySelector(s), n = v => v.toLocaleString('en-US');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const get = f => fetch('data/' + f, { cache: 'no-cache' }).then(r => { if (!r.ok) throw Error(f); return r.json(); });
const KEY = 'orlando-decisions-v1';
// Decisions are edited on your own machine, or anywhere with ?edit=1. Visitors can only preview.
const EDIT = new URLSearchParams(location.search).has('edit') || ['localhost', '127.0.0.1'].includes(location.hostname) && !new URLSearchParams(location.search).has('visitor');

let top10, reported, net, exits, routes, projects, dec, map, scene, sel = null, ramp = null, route = null, view = '2d', preview = {};
const ramps = () => exits.flatMap(e => e.ramps.map(r => [e, r]));
const chosen = r => preview[r.id] ?? dec.ramps[r.id]?.fix;
const done = r => !!dec.ramps[r.id]?.fix;
const status = e => { const f = e.ramps.filter(r => r.flags.length); return f.length ? (f.every(done) ? 'done' : 'flag') : e.ramps.some(done) ? 'done' : 'clear'; };
const word = { flag: 'Problem found', done: 'Fix proposed', clear: 'No problem found' };

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(dec)); $('#saved').textContent = 'Saved in this browser. Download to publish.'; }
  catch { $('#saved').textContent = 'This browser blocked saving. Download your decisions before closing.'; }
  progress(); map.dirty = true;
}
function progress() {
  const f = ramps().filter(([, r]) => r.flags.length), d = f.filter(([, r]) => done(r)).length;
  $('#count').textContent = `${d} of ${f.length} problem ramps decided`; $('#bar').value = f.length ? d / f.length : 0; $('#nextq').disabled = d === f.length;
}

// ---------------------------------------------------------------- left rail
function rail() {
  $('#all').hidden = !route;
  $('#list').innerHTML = routes.map(r => {
    const ex = exits.filter(e => e.route === r.id), open = route === r.id;
    return `<li><button data-route="${r.id}" aria-expanded="${open}" aria-current="${open && !sel}">${esc(routeLabel(r.id))}<span class="n">${r.flagged} of ${r.exits} flagged</span></button>` +
      (open ? `<ul>${ex.map(e => `<li><button data-exit="${e.id}" aria-current="${e === sel}" title="${esc(e.name)}"><i class="dot ${status(e)}" role="img" aria-label="${word[status(e)]}"></i><b>${e.num}</b><span>${esc(e.name)}</span></button></li>`).join('')}</ul>` : '') + '</li>';
  }).join('');
}

// -------------------------------------------------------------- right panel
function home() {
  const all = ramps().filter(([, r]) => !r.reported), bad = all.filter(([, r]) => r.flags.length), by = k => all.filter(([, r]) => r.flags.includes(k)).length;
  const props = ramps().filter(([, r]) => done(r));
  $('#panel').innerHTML = `<p class="lead">Where do Orlando's highways break down, and what would fix them?</p>
    <p>This study maps ${exits.length} exits across eight highways, checks every off-ramp against public traffic and road data, and proposes fixes for the worst of them.</p>
    <div class="stats"><div><b>${all.length}</b><span>off-ramps checked</span></div><div><b>${bad.length}</b><span>with a problem</span></div><div><b>${props.length}</b><span>decided so far</span></div></div>
    <h3>The ten worst</h3><p class="small">Ranked by how far each misses its check and how many vehicles pass each day.</p>
    <ol class="top10">${top10.slice(0, 10).map(t => { const [e, r] = all.find(([, x]) => x.id === t.ramp); return `<li><button data-top="${r.id}"><i class="dot ${done(r) ? 'done' : 'flag'}"></i><span><b>${esc(routeLabel(e.route))} exit ${esc(rampName(r))}</b>${esc(t.why)}</span></button></li>`; }).join('')}</ol>
    <h3>Ten more</h3><p class="small">The next in line, skipping places where construction or outdated map data makes the numbers unreliable.</p>
    <ol class="top10" start="11" style="counter-reset:t 10">${top10.slice(10).map(t => { const [e, r] = all.find(([, x]) => x.id === t.ramp); return `<li><button data-top="${r.id}"><i class="dot ${done(r) ? 'done' : 'flag'}"></i><span><b>${esc(routeLabel(e.route))} exit ${esc(rampName(r))}</b>${esc(t.why)}</span></button></li>`; }).join('')}</ol>
    ${reported.length ? `<h3>Found by driving it</h3><ol class="top10 plain">${reported.map(r => `<li><button data-top="${r.id}"><i class="dot ${done(r) ? 'done' : 'flag'}"></i><span><b>${esc(routeLabel(r.exit.replace(/-\d+$/, '')))} exit ${r.exit.split('-').pop()}, ${esc(r.ref)}</b>The signal onto SR 417 southbound runs at about ${pct(r.sig)} of its limit at peak.</span></button></li>`).join('')}</ol>` : ''}
    ${routes.some(r => dec.highways[r.id]?.fix) ? `<h3>A plan for each highway</h3><ol class="top10 plain">${routes.filter(r => dec.highways[r.id]?.fix).map(r => `<li><button data-route="${r.id}"><span><b>${esc(routeLabel(r.id))}</b>${HIGHWAY_FIXES[dec.highways[r.id].fix][0]}</span></button></li>`).join('')}</ol>` : ''}
    <h3>What the checks found</h3><table><tbody>${Object.entries(FLAGS).filter(([k]) => by(k)).map(([k, f]) => `<tr><td>${f.name}</td><td>${by(k)} ${by(k) === 1 ? 'ramp' : 'ramps'}</td></tr>`).join('')}</tbody></table>
`;
}
function highway(id) {
  const r = routes.find(x => x.id === id), d = dec.highways[id] || {}, ex = exits.filter(e => e.route === id);
  $('#panel').innerHTML = `<div class="sign"><h2>${esc(r.name)}</h2><p>${esc(r.owner)}</p></div>
    <div class="stats"><div><b>${r.miles}</b><span>miles mapped</span></div><div><b>${r.maxAadt ? n(r.maxAadt) : '–'}</b><span>vehicles a day at the busiest point</span></div><div><b>${r.flagged}</b><span>of ${r.exits} exits flagged</span></div></div>` +
    (EDIT || d.fix ? `<h3>The highway as a whole</h3>` : '') +
    (EDIT ? `<p class="q">Before the individual exits: what is the one change that would help ${esc(routeLabel(id))} most?</p>
      <fieldset class="opts">${Object.entries(HIGHWAY_FIXES).map(([k, [t, h]]) => `<label class="opt"><input type="radio" name="hw" value="${k}" ${d.fix === k ? 'checked' : ''}><b>${t}</b><p>${h}</p></label>`).join('')}</fieldset>
      <label class="why" for="why">Why this one?</label><textarea id="why" data-hw="${id}" placeholder="What have you seen driving it?">${esc(d.why || '')}</textarea>`
      : d.fix ? `<p class="q">${HIGHWAY_FIXES[d.fix][0]}</p>${d.why ? `<p class="quote">${esc(d.why)}</p>` : ''}` : '') +
    `<div class="pn"><button class="primary" data-exit="${(ex.find(e => status(e) === 'flag') || ex[0]).id}">Go to the ${ex.some(e => status(e) === 'flag') ? 'first problem exit' : 'first exit'}</button></div>`;
}
const rampName = r => r.reported ? r.ref : `${r.ref}${r.dir ? ' ' + { N: 'northbound', S: 'southbound', E: 'eastbound', W: 'westbound' }[r.dir] : r.split ? ' split' : ''}`;
function facts(r, k) {
  const a = apply(r, k), rows = [], add = (t, x, y, f) => x != null && rows.push([t, f(x), y == null ? 'removed' : f(y), x !== y]);
  if (r.reported) {
    add('Signal use at peak', r.sig, a.sig, pct); add('Signal use with 20% more traffic', r.sigGrow, a.sigGrow, pct); add('Left-turn lanes onto 417', r.left_lanes, a.left_lanes, v => v ? String(v) : 'none needed');
    add('Left turns in the peak hour', r.left_vph, r.left_vph, v => 'about ' + n(v)); add('Vehicles a day on that ramp', r.ramp_day, r.ramp_day, n); add('Vehicles a day on Landstar', r.street_day, r.street_day, n);
  } else {
  add('Distance from last on-ramp', r.gap, a.gap, v => n(v) + ' ft');
  add('Tightest curve radius', r.radius, a.radius, v => v > 5000 ? 'nearly straight' : n(v) + ' ft');
  if (r.radius <= 1330 || a.speed !== r.speed) add('Speed that curve suits', r.speed, a.speed, v => v >= 60 ? '60+ mph' : v + ' mph');
  add('Ramp length', r.len, a.len, v => v >= 5800 ? 'over 1 mile' : n(v) + ' ft');
  add('Vehicles a day on the ramp', r.aadt, r.aadt, n); add('Ramp use at peak', r.vc, a.vc, pct);
  add('Vehicles a day on the highway', r.maadt, r.maadt, n); add('Highway lanes this way', r.mlanes, a.mlanes, String); add('Highway use at peak', r.mvc, a.mvc, pct); }
  const c = k && k !== 'keep';
  return `<table class="facts"><thead><tr><th>Measured</th><th>Today</th>${c ? '<th>With fix</th>' : ''}</tr></thead><tbody>${rows.map(([t, x, y, ch]) => `<tr><td>${t}</td><td>${x}</td>${c ? `<td class="${ch ? 'chg' : ''}">${ch ? y : 'same'}</td>` : ''}</tr>`).join('')}</tbody></table>` +
    (Math.max(r.mvc || 0, r.vc || 0) > 1 ? '<p class="small">Over 100% often means the traffic count and lane count cover different lanes here. Check this one by eye.</p>' : '') + (r.reported ? '<p class="small">Estimated from FDOT daily counts and an April 2024 aerial photo. Turning shares are inferred, so a turning count is needed to confirm this.</p>' : '') + (a.note ? `<p class="small">${a.note}</p>` : '');
}
function verdict(r, k) {
  if (!k || !r.flags.length) return '';
  const o = outcome(r, k), t = { fixed: ['done', 'solved'], managed: ['clear', 'eased, not solved'], open: ['flag', 'still open'] };
  return `<ul class="verdict">${r.flags.map(f => `<li><i class="dot ${t[o[f]][0]}" style="display:inline-block;margin-right:8px"></i>${FLAGS[f].name}: <b>${t[o[f]][1]}</b></li>`).join('')}</ul>`;
}
function panel() {
  if (!sel) return route ? highway(route) : home();
  const e = sel, r = ramp, k = chosen(r), d = dec.ramps[r.id] || {}, p = projects.filter(x => x.route === e.route && x.exits.includes(e.num));
  const same = exits.filter(x => x.route === e.route), i = same.indexOf(e);
  const fact = r.flags.map(f => `<p style="margin-top:6px">${FLAGS[f].fact(r)}</p>`).join('');
  const q = r.flags.length === 1 ? FLAGS[r.flags[0]].ask : r.flags.length ? `This ramp has ${r.flags.length} problems. Which fix would you make first?` : EDIT ? 'The checks found no problem on this ramp. Have you seen one the data misses?' : 'The checks found no problem on this ramp.';
  const showOpts = EDIT || r.flags.length;
  $('#panel').innerHTML = `<div class="sign"><span class="tab">EXIT ${e.num}</span><h2>${esc(e.name)}</h2><p>from ${esc(routes.find(x => x.id === e.route).name)}</p></div>
    ${p.map(x => `<div class="project"><b>Already happening.</b> ${esc(x.text)} <a href="${x.url}">${esc(x.src)}</a></div>`).join('')}
    <div class="ramps" role="group" aria-label="Off-ramps at this exit">${e.ramps.map(x => `<button data-ramp="${x.id}" aria-pressed="${x === r}"><i class="dot ${done(x) ? 'done' : x.flags.length ? 'flag' : ''}"></i>${esc(rampName(x))}</button>`).join('')}</div>
    <p class="small" style="margin-top:12px">${r.reported ? 'Added from local driving experience. The ramp checks alone missed it.' : 'Ramp to ' + esc(r.to)}</p>
    <h3 style="margin-top:12px">${r.flags.length ? r.flags.map(f => FLAGS[f].name).join(', ') : 'No problem found'}</h3>${fact}<p class="q" style="margin-top:12px">${q}</p>
    ${!EDIT && d.fix ? `<p class="quote"><b>Proposed: ${FIXES[d.fix].name}.</b>${d.why ? '\n' + esc(d.why) : ''}</p>` : ''}
    ${showOpts ? `${EDIT ? '' : '<h3>Compare the options</h3>'}<fieldset class="opts" aria-label="Fixes">${optionsFor(r).map(o => `<label class="opt"><input type="radio" name="fix" value="${o}" ${k === o ? 'checked' : ''}><b>${FIXES[o].name}</b><p>${FIXES[o].how}</p><em>Scale: ${FIXES[o].scale.toLowerCase()}</em></label>`).join('')}</fieldset>` : ''}
    <div id="verdict">${verdict(r, k)}</div>
    ${EDIT ? `<label class="why" for="why">Why this fix?</label><textarea id="why" placeholder="Explain it the way you would to a reviewer. This appears on the public site.">${esc(d.why || '')}</textarea><button class="link" id="undo" ${d.fix ? '' : 'hidden'}>Clear this decision</button>` : ''}
    <h3>Measurements</h3><div id="facts">${facts(r, k)}</div>
    <div class="pn"><button data-exit="${same[(i + same.length - 1) % same.length].id}">Previous exit</button><button data-exit="${same[(i + 1) % same.length].id}">Next exit</button></div>`;
}

// --------------------------------------------------------------- navigation
function pick(e, r) {
  sel = e; route = e.route; ramp = r || e.ramps.find(x => x.flags.length && !done(x)) || e.ramps.find(x => x.flags.length) || e.ramps[0]; preview = {};
  map.sel = e; map.route = route; map.goTo(...e.c, Math.max(map.v.s, .11)); rail(); panel(); $('#panel').scrollTop = 0;
  if (view === '3d') { scene.show(e); scene.propose(ramp, chosen(ramp)); }
  history.replaceState(null, '', location.search + '#' + ramp.id); const li = $('#list [aria-current=true]'), rl = $('.rail');
  if (matchMedia('(max-width:820px)').matches) scrollTo({ top: 0 });
  else if (li) { const a = li.getBoundingClientRect(), b = rl.getBoundingClientRect(), foot = $('#work').offsetHeight; if (a.top < b.top || a.bottom > b.bottom - foot) rl.scrollTop += a.top - b.top - b.height / 3; }
}
function pickRoute(id) {
  sel = ramp = map.sel = null; route = map.route = id; preview = {}; rail(); panel(); $('#panel').scrollTop = 0; setView('2d');
  map.fit(id ? map.bounds(net.roads.filter(r => r[1] === id)) : map.home); history.replaceState(null, '', location.pathname + location.search);
}
async function setView(v) {
  if (v === '3d') {
    if (!scene) {
      try { const { Scene3D } = await import('./scene3d.js'); scene = new Scene3D($('#three'), net); }
      catch (err) { console.error(err); $('#legend').textContent = '3D needs WebGL, which this browser has turned off. The 2D plan still works.'; return; }
    }
    if (!sel) { view = '3d'; pick(exits.find(e => route ? e.route === route && status(e) === 'flag' : e.id === '408-10') || exits.find(e => e.route === route)); }
    else if (scene.exit !== sel) { scene.show(sel); }
    scene.propose(ramp, chosen(ramp));
  }
  view = v; const t = v === '3d'; $('#three').hidden = !t; $('#map').hidden = t; $('#cams').hidden = !t; $('#modes').hidden = t; if (scene) { scene.on = t; if (t) scene.size(); }
  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', b.dataset.view === v)); map.dirty = true; legend();
}
function legend() {
  const line = (c, t) => `<div><i style="background:${c}"></i>${t}</div>`, dot = (c, t) => `<div><span class="dot ${c}"></span>${t}</div>`;
  $('#legend').innerHTML = view === '3d' ? line('#00795c', 'Selected ramp today') + line('#e8590c', 'Proposed') + '<div class="small">Heights modeled. Cars are illustrative.</div>'
    : map.mode === 'traffic' ? '<b>Vehicles a day, both directions</b>' + ['Under 50,000', '50,000 to 100,000', '100,000 to 150,000', 'Over 150,000'].map((t, i) => line(`var(--v${i})`, t)).join('') + line('var(--road-soft)', 'No count')
    : dot('flag', word.flag) + dot('done', word.done) + dot('', word.clear);
}
function setFix(k) {
  if (EDIT) { dec.ramps[ramp.id] = { ...dec.ramps[ramp.id], fix: k }; save(); rail(); } else preview[ramp.id] = k;
  $('#facts').innerHTML = facts(ramp, k); $('#verdict').innerHTML = verdict(ramp, k);
  const b = $(`[data-ramp="${ramp.id}"] .dot`); if (EDIT) { b.className = 'dot done'; $('#undo').hidden = false; }
  if (view === '3d') { scene.propose(ramp, k); scene.view('tilt', ramp); } else setView('3d').then(() => scene?.view('tilt', ramp));
}

document.addEventListener('click', ev => {
  const b = ev.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.route) pickRoute(route === d.route && !sel ? null : d.route);
  else if (d.top) pick(...ramps().find(([, r]) => r.id === d.top));
  else if (d.exit) pick(exits.find(e => e.id === d.exit));
  else if (d.ramp) { ramp = sel.ramps.find(r => r.id === d.ramp); panel(); if (view === '3d') { scene.propose(ramp, chosen(ramp)); scene.view('tilt', ramp); } history.replaceState(null, '', location.search + '#' + ramp.id); }
  else if (d.view) setView(d.view);
  else if (d.mode) { map.mode = d.mode; map.dirty = true; document.querySelectorAll('[data-mode]').forEach(x => x.setAttribute('aria-pressed', x === b)); legend(); }
  else if (d.cam) scene.view(d.cam === 'top' ? 'top' : 'tilt', d.cam === 'ramp' ? ramp : null);
  else if (b.id === 'all') pickRoute(null);
  else if (b.id === 'zin' || b.id === 'zout') { const f = b.id === 'zin' ? 1.5 : 1 / 1.5; view === '3d' ? scene.zoom(f) : map.zoom(f); }
  else if (b.id === 'fit') pickRoute(null);
  else if (b.id === 'undo') { delete dec.ramps[ramp.id]; save(); rail(); panel(); if (view === '3d') scene.propose(ramp); }
  else if (b.id === 'nextq') { // same highway first, then the rest
    const open = ramps().filter(([, r]) => r.flags.length && !done(r) && r !== ramp), hit = open.find(([e]) => e.route === route) || open[0]; if (hit) pick(...hit);
  }
  else if (b.id === 'export') {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(dec, null, 1)], { type: 'application/json' })); a.download = 'decisions.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    $('#saved').textContent = 'Put this file in the data folder to publish it.';
  }
});
document.addEventListener('change', ev => {
  if (ev.target.name === 'fix') setFix(ev.target.value);
  if (ev.target.name === 'hw') { dec.highways[route] = { ...dec.highways[route], fix: ev.target.value }; save(); }
});
document.addEventListener('input', ev => {
  if (ev.target.id !== 'why') return; const h = ev.target.dataset.hw, box = h ? dec.highways : dec.ramps, id = h || ramp.id;
  box[id] = { ...box[id], why: ev.target.value }; save();
});

(async () => {
  try {
    let site, ex; [net, ex, projects, dec, site, top10, reported] = await Promise.all(['network.json', 'exits.json', 'projects.json', 'decisions.json', 'site.json', 'top10.json', 'reported.json'].map(get));
    exits = ex.exits; routes = ex.routes;
    for (const r of reported) exits.find(e => e.id === r.exit).ramps.push(r);
    for (const r of routes) r.flagged = exits.filter(e => e.route === r.id && e.ramps.some(x => x.flags.length)).length;
    if (EDIT) { try { const l = JSON.parse(localStorage.getItem(KEY)); if (l) dec = { highways: { ...dec.highways, ...l.highways }, ramps: { ...dec.ramps, ...l.ramps } }; } catch { /* start from the published file */ } }
    if (site.author) $('#byline').innerHTML = 'by ' + (/^https:\/\//.test(site.linkedin) ? `<a href="${esc(site.linkedin)}">${esc(site.author)}</a>` : esc(site.author));
    await Promise.all(['700 12px Overpass', '800 12px Overpass'].map(f => document.fonts.load(f)));
    map = new Map2D($('#map'), net, exits, { onPick: e => pick(e), onHover: (e, p) => { const t = $('#tip'); t.hidden = !e; if (e) { t.innerHTML = `<b>${esc(routeLabel(e.route))} exit ${e.num}</b><br>${esc(e.name)}<br>${word[status(e)]}`; t.style.left = Math.min(p[0] + 14, map.w - 200) + 'px'; t.style.top = Math.min(p[1] + 14, map.h - 80) + 'px'; } } });
    map.status = status; $('#work').hidden = !EDIT; progress(); rail(); panel(); legend();
    const id = location.hash.slice(1), hit = ramps().find(([, r]) => r.id === id); if (hit) pick(...hit);
  } catch (err) { console.error(err); $('#panel').innerHTML = '<p class="lead">The road data did not load.</p><p>Reload the page. If you opened the file directly, it has to be served from a web address instead.</p>'; }
})();
