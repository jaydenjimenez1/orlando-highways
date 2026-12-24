"""Turns raw OpenStreetMap + FDOT downloads into data/network.json and data/exits.json.

Run scripts/fetch_data.sh first, then: python3 scripts/build_data.py
Standard library only. Every threshold used on the site is defined here.
"""
import collections, heapq, json, math, os, re, sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
RAW = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'raw')
LAT0, LON0 = 28.5405, -81.3850
KX, KY = 111320 * math.cos(math.radians(LAT0)), 110850
FT = 3.28084
LEVEL_M = 7.0       # assumed height of one bridge level
GRADE = 0.05        # assumed approach grade
RAMP_CAP = 2000     # pc/h/lane, planning-level ramp capacity
FREE_CAP = 2300     # pc/h/lane, basic freeway at 60 mph free-flow speed (HCM)
PHF = 0.95

load = lambda f: json.load(open(os.path.join(RAW, f)))
xy = lambda lon, lat: ((lon - LON0) * KX, (lat - LAT0) * KY)
dist = lambda a, b: math.hypot(a[0] - b[0], a[1] - b[1])

ROUTES = {
    'I-4':  ('Interstate 4', 'E', 'W', 'FDOT'),
    'TPK':  ("Florida's Turnpike", 'N', 'S', "Florida's Turnpike Enterprise"),
    '408':  ('SR 408 East-West Expressway', 'E', 'W', 'CFX'),
    '417':  ('SR 417 GreeneWay', 'N', 'S', "CFX / Florida's Turnpike Enterprise"),
    '429':  ('SR 429 Western Beltway', 'N', 'S', "CFX / FDOT / Florida's Turnpike Enterprise"),
    '528':  ('SR 528 Beachline', 'E', 'W', "CFX / Florida's Turnpike Enterprise"),
    '414':  ('SR 414 Maitland / Apopka', 'E', 'W', 'CFX / FDOT'),
    '451':  ('SR 451', 'N', 'S', 'CFX'),
    '453':  ('SR 453', 'N', 'S', 'CFX'),
    '516':  ('SR 516 Lake/Orange', 'E', 'W', 'CFX'),
}
def route_of(t):
    ref, name = t.get('ref', ''), t.get('name', '')
    if not t['highway'].startswith('motorway') or t['highway'].endswith('_link'): return None
    if 'Express' in ref and 'I 4' in ref: return 'I-4X'
    if ref.startswith('I 4'): return 'I-4'
    if name == "Florida's Turnpike": return 'TPK'
    if 'SR 429' in ref: return '429'
    for k in ('408', '417', '528', '414', '451', '453'):
        if 'SR ' + k in ref: return k
    if '516' in ref + name: return '516'
    return None

# ---------------------------------------------------------------- load ways
els = load('raw.json')['elements']
ways = [e for e in els if e['type'] == 'way']
juncs = [e for e in els if e['type'] == 'node' and e['tags'].get('ref')]
minor = [e for e in load('raw2.json')['elements'] if e['type'] == 'way']
P = {}
for w in ways + minor:
    for n, g in zip(w['nodes'], w['geometry']): P[n] = xy(g['lon'], g['lat'])
for j in juncs: P.setdefault(j['id'], xy(j['lon'], j['lat']))

def level(t):
    try: l = int(t.get('layer', 0))
    except ValueError: l = 0
    if 'bridge' in t and t['bridge'] != 'no': return max(l, 1)
    return 0
def lanes(t):
    try: return max(1, int(re.split('[;|]', t['lanes'])[0]))
    except (KeyError, ValueError):
        return 1 if t['highway'].endswith('_link') else 3 if t['highway'] == 'motorway' else 2

# Modelled elevation: bridge decks at LEVEL_M per level, approaches at GRADE.
adj, z = collections.defaultdict(list), collections.defaultdict(float)
for w in ways + minor:
    ns = w['nodes']
    for a, b in zip(ns, ns[1:]):
        d = dist(P[a], P[b]); adj[a].append((b, d)); adj[b].append((a, d))
    h = level(w['tags']) * LEVEL_M
    if h:
        for n in ns: z[n] = max(z[n], h)
heap = [(-h, n) for n, h in z.items()]; heapq.heapify(heap)
while heap:
    h, n = heapq.heappop(heap); h = -h
    if h < z[n] - 1e-9: continue
    for m, d in adj[n]:
        k = h - d * GRADE
        if k > z[m] + 0.05: z[m] = k; heapq.heappush(heap, (-k, m))

# ------------------------------------------------------ directed ramp graph
out_, in_ = collections.defaultdict(list), collections.defaultdict(list)
for i, w in enumerate(ways):
    w['route'] = route_of(w['tags']); w['link'] = w['tags']['highway'].endswith('_link')
    one = w['tags'].get('oneway', 'yes' if w['tags']['highway'].startswith('motorway') else 'no')
    if one == '-1': w['nodes'].reverse(); w['geometry'].reverse()
    for a, b in zip(w['nodes'], w['nodes'][1:]):
        out_[a].append((b, i)); in_[b].append((a, i))
        if one == 'no': out_[b].append((a, i)); in_[a].append((b, i))

def follow(n, route, table, limit):
    """Walk along one route's mainline; yields (node, metres, way)."""
    d, seen = 0, {n}
    while d < limit:
        nxt = [(m, i) for m, i in table[n] if ways[i]['route'] == route and m not in seen]
        if not nxt: return
        m, i = nxt[0]; d += dist(P[n], P[m]); n = m; seen.add(n); yield n, d, i

def real_onramp(m, route):
    """False if every link merging at m is a bypass (such as old toll-plaza lanes) that left this same highway."""
    for a, i in in_[m]:
        if not ways[i]['link']: continue
        seen, d, prev = {m}, dist(P[m], P[a]), a
        while d < 3000:
            if a in STREET: return True
            if any(ways[k]['route'] == route for _, k in in_[a]): break
            nx = [x for x, _ in in_[a] if x not in seen]
            if not nx: return True
            seen.add(a); d += dist(P[a], P[nx[0]]); a = nx[0]
        else: return True
    return False

def heading(a, b): return math.atan2(b[1] - a[1], b[0] - a[0])
def turn(h1, h2): return (h2 - h1 + math.pi) % (2 * math.pi) - math.pi
def ahead(n, first, reach=60):
    """Point about `reach` metres down the way starting with edge `first`."""
    m, i = first; d = dist(P[n], P[m]); last = n
    while d < reach:
        nx = [(k, j) for k, j in out_[m] if j == i and k != last]
        if not nx: break
        last = m; k = nx[0][0]; d += dist(P[m], P[k]); m = k
    return P[m]

# Ordinary streets: a ramp ends where it meets one, even if a link carries on past the signal.
STREET = {n for w in minor if not w['tags']['highway'].endswith('_link') for n in w['nodes']}
STREET |= {n for w in ways if w['tags']['highway'] == 'trunk' for n in w['nodes']}
UTURN_M = 30        # a near-reversal tighter than this is a street-level turn, not a ramp curve

def turned(q, i, k):
    """Total change of heading (radians) within k steps either side of point i."""
    a = q[max(0, i - k):i + k + 1]; h = [heading(u, v) for u, v in zip(a, a[1:])]
    return sum(turn(u, v) for u, v in zip(h, h[1:]))
def cut_at_terminal(path):
    """Drop everything after a U-turn or sharp corner at the street end of a ramp."""
    d = 0
    for i in range(1, len(path)):
        d += dist(P[path[i-1]], P[path[i]])
        if d < 80 or i + 1 >= len(path): continue
        j, back = i, 0
        while j > 0 and back < UTURN_M: back += dist(P[path[j-1]], P[path[j]]); j -= 1
        k, fwd = i, 0
        while k < len(path) - 1 and fwd < UTURN_M: fwd += dist(P[path[k]], P[path[k+1]]); k += 1
        if abs(turn(heading(P[path[j]], P[path[i]]), heading(P[path[i]], P[path[k]]))) > math.radians(75): return path[:i+1]
    return path

def ramp_path(n, first):
    path, (m, i) = [n], first; path.append(m); d = dist(P[n], P[m]); seen = {n, m}; used = [i]
    while d < 1800:
        if m in STREET: break
        nx = [(k, j) for k, j in out_[m] if k not in seen]
        links = [e for e in nx if ways[e[1]]['link']]
        if not links or len(nx) > len(links): break       # reached a street or merged
        if any(not ways[j]['link'] for _, j in in_[m]): break
        h = heading(P[path[-2]], P[m])
        same = [e for e in links if e[1] == used[-1]]
        k, j = (same or sorted(links, key=lambda e: abs(turn(h, heading(P[m], P[e[0]])))))[0]
        d += dist(P[m], P[k]); path.append(k); seen.add(k); m = k; used.append(j)
    path = cut_at_terminal(path)
    return path, used, sum(dist(P[a], P[b]) for a, b in zip(path, path[1:]))

def resample(pts, step):
    o, need = [pts[0]], step
    for a, b in zip(pts, pts[1:]):
        L = dist(a, b)
        while L >= need and L:
            t = need / L; a = tuple(u + (v - u) * t for u, v in zip(a, b)); o.append(a); L = dist(a, b); need = step
        need -= L
    return o
def min_radius(pts):
    """Tightest sustained radius (m) over ~60 m chords; ignores the last 60 m at the terminal."""
    q = resample(pts, 10)[:-6]
    if len(q) < 9: return None
    q = [q[0]] + [tuple(sum(c) / 3 for c in zip(*q[i-1:i+2])) for i in range(1, len(q)-1)] + [q[-1]]
    rs = []
    for i in range(3, len(q) - 3):
        a, b, c = q[i-3], q[i], q[i+3]
        s = abs((b[0]-a[0])*(c[1]-a[1]) - (c[0]-a[0])*(b[1]-a[1])) / 2
        if abs(turned(q, i, 6)) < math.radians(25): s = 0        # a kink in the tracing, not a curve
        rs.append(dist(a, b) * dist(b, c) * dist(a, c) / (4 * s) if s > 1e-6 else 1e6)
    if len(rs) < 3: return None
    return min(sorted(rs[i:i+3])[1] for i in range(len(rs) - 2))

# AASHTO Green Book minimum radii, emax = 6 % (mph, ft)
SPEED = [(15, 39), (20, 81), (25, 144), (30, 231), (35, 340), (40, 485), (45, 643), (50, 833), (55, 1060), (60, 1330)]
def speed_for(r_ft):
    v = 10
    for s, r in SPEED:
        if r_ft >= r: v = s
    return v

# ------------------------------------------------------------- FDOT counts
aadt, grid = [], collections.defaultdict(set)
for f in sorted(os.listdir(RAW)):
    if not re.match(r'(aadt|Annual).*json$', f): continue
    for ft in load(f).get('features', []):
        g = ft['geometry']
        if not g: continue
        for line in ([g['coordinates']] if g['type'] == 'LineString' else g['coordinates']):
            pts = [xy(*c[:2]) for c in line]; k = len(aadt); aadt.append((ft['properties'], pts))
            for p in resample(pts, 40) + [pts[-1]]: grid[int(p[0] // 100), int(p[1] // 100)].add(k)
def seg_d(p, a, b):
    dx, dy = b[0]-a[0], b[1]-a[1]; L = dx*dx + dy*dy
    t = max(0, min(1, ((p[0]-a[0])*dx + (p[1]-a[1])*dy) / L)) if L else 0
    return math.hypot(p[0]-a[0]-t*dx, p[1]-a[1]-t*dy)
def near(p, r, ok=lambda pr: True):
    c = set()
    for i in (-1, 0, 1):
        for j in (-1, 0, 1): c |= grid[int(p[0]//100)+i, int(p[1]//100)+j]
    best = None
    for k in c:
        pr, pts = aadt[k]
        if not ok(pr): continue
        d = min((seg_d(p, a, b) for a, b in zip(pts, pts[1:])), default=1e9)
        if d <= r and (not best or d < best[0]): best = (d, pr)
    return best and best[1]
MAIN = {'I-4': ('75280000', '92130000', '77160000'), 'TPK': ('75470000', '92470000', '11470000', '92471000'),
        '408': ('75008000', '75008160', '75008170'), '528': ('75471000', '75002000', '75005000')}
votes = collections.defaultdict(collections.Counter)
for w in ways:
    if w['route'] in ROUTES and w['route'] not in MAIN:
        a = near(P[w['nodes'][len(w['nodes'])//2]], 35)
        if a: votes[w['route']][a['ROADWAY']] += 1
for r, c in votes.items(): MAIN[r] = tuple(k for k, v in c.items() if v >= 4 and k[-3:] in ('000', '160', '170'))
ALLMAIN = {k for v in MAIN.values() for k in v}
print('mainline roadway ids', MAIN)

def peak(pr, ln, cap, both):
    v = pr['AADT'] * pr['KFCTR'] / 100 * (pr['DFCTR'] / 100 if both else 1)
    pc = v / PHF * (1 + min(pr['TFCTR'], 50) / 200 * 1)   # ET = 2, design-hour trucks taken as half of daily T
    return round(v), round(pc / ln / cap, 2)

# -------------------------------------------------------------------- exits
byroute = collections.defaultdict(list)
for w in ways:
    if w['route'] in ROUTES:
        for n in w['nodes']: byroute[w['route']].append(n)
base = lambda ref: int(re.match(r'\d+', ref).group()) if re.match(r'\d+', ref) else None
known = collections.defaultdict(set); J = []
for j in juncs:
    rs = {ways[i]['route'] for _, i in out_[j['id']] + in_[j['id']]} & set(ROUTES)
    b = base(j['tags']['ref'])
    if b is None: continue
    r = None
    if rs: r = '429' if '429' in rs and b >= 11 else sorted(rs)[0]
    if r == '414' and b >= 20: r = '429'
    if r: known[r].add(b)
    J.append([j, b, r])
for x in J:
    if x[2]: continue
    j, b, _ = x; p = P[j['id']]
    c = [(min(dist(p, P[J2[0]['id']]) for J2 in J if J2[2] == r and J2[1] == b), r) for r in known if b in known[r]]
    if c and min(c)[0] < 2500: x[2] = min(c)[1]
JN = {j['id']: (r, b) for j, b, r in J}

def direction(n, r, b):
    up, dn = ROUTES[r][1], ROUTES[r][2]
    for table, s in ((out_, 1), (in_, -1)):
        for m, d, i in follow(n, r, table, 14000):
            k = JN.get(m)
            if k and k[0] == r and k[1] != b: return up if (k[1] - b) * s > 0 else dn
    return ''

clean = lambda s: s.replace('\u200b', '').replace(';', ', ').replace('I 4', 'I-4') if s else ''
exits = {}
for j, b, r in J:
    n = j['id']
    if not r: continue
    main_in = [i for _, i in in_[n] if ways[i]['route'] == r]
    main_out = [(m, i) for m, i in out_[n] if ways[i]['route'] == r]
    links = [(m, i) for m, i in out_[n] if ways[i]['link']]
    if not links: continue
    split = not main_in
    if split and len(links) > 1 and not re.search('[/;-]', j['tags']['ref']):
        # a named split inside an interchange: keep the branch that turns away
        h = heading(P[in_[n][0][0]], P[n]) if in_[n] else 0
        links = [max(links, key=lambda e: abs(turn(h, heading(P[n], ahead(n, e)))))]
    for first in links[:2]:
        path, used, L = ramp_path(n, first); t = ways[first[1]]['tags']
        pts = [P[k] for k in path]
        if L < 60: continue
        dest = clean(t.get('destination') or ''); dref = clean(t.get('destination:ref') or ''); street = clean(t.get('destination:street') or '')
        e = {'ref': j['tags']['ref'].replace(';', '/'), 'dir': '' if split else direction(n, r, b), 'split': split,
             'to': ' / '.join(x for x in (dref, street, dest) if x) or 'Unsigned in source data', 'len': round(L * FT),
             'lanes': lanes(t), 'path': [[round(P[k][0], 1), round(P[k][1], 1), round(z[k], 1)] for k in path], 'flags': []}
        rad = min_radius(pts)
        if rad: e['radius'] = min(round(rad * FT), 9999); e['speed'] = speed_for(rad * FT)
        if t.get('maxspeed:advisory'): e['posted'] = t['maxspeed:advisory']
        if main_out and not split:
            h1 = heading(P[n], ahead(n, main_out[0])); h2 = heading(P[n], ahead(n, first)); e['left'] = turn(h1, h2) > 0.01
        # ramp count: an FDOT ramp roadway running under this ramp 60-200 m past the gore
        q = resample(pts, 20); hits = collections.Counter(); prs = {}
        for p in q[4:12]:
            a = near(p, 9, lambda pr: pr['ROADWAY'] not in ALLMAIN and pr['DFCTR'] > 95)
            if a: hits[a['COSITE']] += 1; prs[a['COSITE']] = a
        if hits and hits.most_common(1)[0][1] >= 3:
            a = prs[hits.most_common(1)[0][0]]; e['aadt'] = a['AADT']; e['vph'], e['vc'] = peak(a, e['lanes'], RAMP_CAP, False)
        if not split:
            ln = max(lanes(ways[i]['tags']) for i in main_in); a = near(P[n], 60, lambda pr: pr['ROADWAY'] in MAIN[r])
            e['mlanes'] = ln
            if main_out: e['mlanesAfter'] = lanes(ways[main_out[0][1]]['tags'])
            if a: e['maadt'] = a['AADT']; e['mvph'], e['mvc'] = peak(a, ln, FREE_CAP, True); e['k'] = a['KFCTR']; e['d'] = a['DFCTR']
            up, gap = [n], None
            for m, d, i in follow(n, r, in_, 1500):
                up.append(m)
                if gap is None and any(ways[i2]['link'] for _, i2 in in_[m]) and real_onramp(m, r):
                    gap = d
                    # does the highway already gain a lane where that on-ramp joins (an auxiliary lane)?
                    before = [lanes(ways[i2]['tags']) for _, i2 in in_[m] if not ways[i2]['link'] and ways[i2]['route'] == r]
                    if before and lanes(ways[i]['tags']) > max(before): e['auxNow'] = True
            if gap: e['gap'] = round(gap * FT)
            dn = [m for m, d, i in follow(n, r, out_, 500)]
            f3 = lambda k: [round(P[k][0], 1), round(P[k][1], 1), round(z[k], 1)]
            e['up'] = [f3(k) for k in up]; e['down'] = [f3(n)] + [f3(k) for k in dn]
        # ---- screening flags
        F = e['flags']
        if e.get('vc', 0) >= 0.85: F.append('rampcap')
        if e.get('mvc', 0) >= 0.9: F.append('maincap')
        if e.get('gap', 1e9) < 1600: F.append('weave')
        if e.get('speed', 99) <= 30: F.append('curve')
        if e.get('left'): F.append('left')
        if L * FT < 800: F.append('short')
        exits.setdefault((r, b), []).append(e)

out = []
order = list(ROUTES)
for (r, b), ramps in sorted(exits.items(), key=lambda kv: (order.index(kv[0][0]), kv[0][1])):
    uniq = []
    for e in ramps:                      # drop duplicate nodes of one gore
        if not any(dist(e['path'][0], u['path'][0]) < 25 and e['to'] == u['to'] for u in uniq): uniq.append(e)
    uniq.sort(key=lambda e: (e['split'], e['dir'], e['ref']))
    for i, e in enumerate(uniq): e['id'] = '%s-%d-%s' % (r, b, chr(97 + i))
    pts = [e['path'][0] for e in uniq] + [e['path'][-1] for e in uniq]
    c = [round(sum(p[k] for p in pts) / len(pts), 1) for k in (0, 1)]
    names = collections.Counter(e['to'].split(' / ')[0] for e in uniq if not e['to'].startswith('Unsigned'))
    # locals know streets by name, so prefer "Kirkman Road (SR 435)" over a bare state or county number
    top = names.most_common(1)[0][0] if names else ''
    if re.match(r'(SR|CR|OC) [\dA-Z]+( \w+)?$', top) and 'Toll' not in top:
        st = collections.Counter(q for e in uniq for q in re.split(r' / |, ', e['to']) if re.search(r'(Road|Street|Boulevard|Avenue|Trail|Parkway|Drive)$', q))
        if st: names = collections.Counter({'%s (%s)' % (st.most_common(1)[0][0], ' '.join(top.split()[:2])): 1})
    out.append({'id': '%s-%d' % (r, b), 'route': r, 'num': b, 'name': names.most_common(1)[0][0] if names else 'Unnamed ramp', 'c': c, 'ramps': uniq})

# ------------------------------------------------------------------ network
def simplify(pts, tol):
    if len(pts) < 3: return pts
    a, b = pts[0], pts[-1]
    zdev = lambda i: abs(pts[i][2] - (a[2] + (b[2]-a[2]) * i / (len(pts)-1))) * 1.5
    k, d = max(((i, max(seg_d(pts[i], a, b), zdev(i))) for i in range(1, len(pts)-1)), key=lambda x: x[1])
    return [a, b] if d < tol else simplify(pts[:k+1], tol)[:-1] + simplify(pts[k:], tol)
cg = {(int(e['c'][0] // 800), int(e['c'][1] // 800)) for e in out}
def close(w):
    for n in w['nodes'][::4] + [w['nodes'][-1]]:
        a, b = int(P[n][0] // 800), int(P[n][1] // 800)
        if any((a+i, b+j) in cg for i in (-1, 0, 1) for j in (-1, 0, 1)): return True
    return False
CLS = {'motorway': 0, 'motorway_link': 1, 'trunk': 2, 'trunk_link': 3, 'primary': 2, 'primary_link': 3, 'secondary': 4, 'secondary_link': 4, 'tertiary': 5, 'tertiary_link': 5}
net = []
nid = {}
for w in ways + minor:
    c = CLS[w['tags']['highway']]; nr = close(w)
    if c in (3, 5) and not nr: continue
    if c == 4 and not nr and w['tags']['highway'].endswith('_link'): continue
    pts = simplify([(P[n][0], P[n][1], z[n]) for n in w['nodes']], 0.8 if c < 2 else 1.5 if nr else 10)
    ends = [nid.setdefault(w['nodes'][k], len(nid)) for k in (0, -1)]
    r = w.get('route') or ''
    ln = lanes(w['tags']); one = c < 2 or w['tags'].get('oneway') == 'yes'
    v = None
    if r in ROUTES:
        a = near(P[w['nodes'][len(w['nodes'])//2]], 60, lambda pr: pr['ROADWAY'] in MAIN[r]); v = a['AADT'] if a else None
    net.append([c, r, ln, int(one), level(w['tags']), ends[0], ends[1], v, [round(q, 1) for p in pts for q in p]])
water = []
def ring(g, tol=12):
    pts = simplify([xy(q['lon'], q['lat']) + (0,) for q in g if q], tol) if len(g) > 3 else []
    return pts
def area(p): return abs(sum(a[0]*b[1] - b[0]*a[1] for a, b in zip(p, p[1:] + p[:1]))) / 2
def add(g):
    k = len(g) // 2
    if len(g) < 6: return
    p = ring(g[:k+1])[:-1] + ring(g[k:])
    A = area(p)
    lim = 25000 if any((int(p[0][0]//800)+i, int(p[0][1]//800)+j) in cg for i in (-1,0,1) for j in (-1,0,1)) else 150000
    if A > lim: water.append([round(c) for q in p for c in q[:2]])
for e in load('raw3.json')['elements']:
    if e['type'] == 'way' and 'geometry' in e: add(e['geometry'])
    elif e['type'] == 'relation':
        segs = [[q for q in m['geometry'] if q] for m in e.get('members', []) if m.get('role') == 'outer' and m.get('geometry')]
        while segs:                       # stitch outer members into rings
            s = segs.pop(0); go = True
            while go and s[0] != s[-1]:
                go = False
                for i, t in enumerate(segs):
                    if t[0] == s[-1]: s += t[1:]
                    elif t[-1] == s[-1]: s += t[::-1][1:]
                    elif t[-1] == s[0]: s = t[:-1] + s
                    elif t[0] == s[0]: s = t[::-1][:-1] + s
                    else: continue
                    segs.pop(i); go = True; break
            if s[0] == s[-1]: add(s)

routes = []
for r, (name, up, dn, owner) in ROUTES.items():
    ex = [e for e in out if e['route'] == r]
    if not ex: continue
    ml = sum(dist(P[a], P[b]) for w in ways if w['route'] == r for a, b in zip(w['nodes'], w['nodes'][1:]))
    vs = [n[7] for n in net if n[1] == r and n[7]]
    routes.append({'id': r, 'name': name, 'owner': owner, 'miles': round(ml / 2 / 1609.34, 1), 'exits': len(ex), 'ramps': sum(len(e['ramps']) for e in ex),
                   'maxAadt': max(vs) if vs else None, 'flagged': sum(any(q['flags'] for q in e['ramps']) for e in ex)})
dump = lambda f, o: json.dump(o, open(os.path.join(ROOT, 'data', f), 'w'), separators=(',', ':'))
dump('network.json', {'origin': [LAT0, LON0], 'osm': load('raw.json')['osm3s']['timestamp_osm_base'], 'roads': net, 'water': water})
dump('exits.json', {'routes': routes, 'exits': out})
R = [q for e in out for q in e['ramps']]
print(len(net), 'roads', len(water), 'lakes', len(out), 'exits', len(R), 'ramps')
print(collections.Counter(f for q in R for f in q['flags']), 'ramp counts', sum('aadt' in q for q in R), 'mainline counts', sum('maadt' in q for q in R), 'nodir', sum(not q['dir'] and not q['split'] for q in R))
for r in routes: print(r)
