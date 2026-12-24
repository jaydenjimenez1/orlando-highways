"""Planning-level signal check for SR 417 at Landstar Boulevard (exit 14).

A critical-lane check: add up the busiest lane of each signal phase and compare it
with what one lane can carry in the green time available. Writes data/reported.json.
Inputs are FDOT 2025 daily counts. Lane layout was read from an April 2024 aerial photo.
Not a substitute for a turning-movement count and a full signal analysis.
"""
import json, os
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
K, D, PHF, SAT, LOST, CYCLE = .09, .535, .92, 1900 * .95, 5, 120

SOUTH, NORTH = 34000, 27500                       # Landstar Blvd, either side of SR 417
ON_SB, ON_NB, OFF_NB, OFF_SB = 10000, 4600, 3700, 4400
ramps = ON_SB + ON_NB + OFF_NB + OFF_SB
# Turning shares are not counted, so they are inferred: the split that makes both sides balance.
share = .5 + (SOUTH - NORTH) / (2 * ramps)        # part of ramp traffic to or from the south
through = SOUTH - share * ramps

def north_signal(share, grow=1.0, left_lanes=1, loop=False):
    h = lambda v: v * K * grow
    left = 0 if loop else h(ON_SB) * share / left_lanes / .95 / (.97 if left_lanes == 2 else 1)
    south_through = (h(through) * D + h(ON_NB) * (1 - share)) / 2 / .95
    exit_left = h(OFF_SB) * share / .95
    phases = 2 if loop else 3
    return (left + south_through + exit_left) / PHF / (SAT * (CYCLE - LOST * phases) / CYCLE)

if __name__ == '__main__':
    print('share to/from south %.2f, through %d, left-turners per peak hour %d' % (share, through, ON_SB * K * share))
    for name, kw in (('today', {}), ('second left lane', {'left_lanes': 2}), ('loop ramp', {'loop': True})):
        print('%-18s' % name, ' '.join('%s %.2f' % (t, north_signal(s, g, **kw)) for t, s, g in
              (('now', share, 1), ('+20%', share, 1.2), ('split .55', .55, 1), ('split .85', .85, 1))))
    r = lambda **kw: round(north_signal(share, **kw), 2)
    # Local metres, same origin as the road data. Northbound Landstar between the two signals.
    nb = [[1789, -19160, 0], [1787, -19128, 0], [1782, -19095, 0], [1777, -19067, 0], [1763, -19015, 0], [1752, -18972, 0]]
    lane = [[x + 7.5, y + 2, z] for x, y, z in nb[1:]]
    turn = [[1748, -18985, 0], [1744, -18975, 0], [1736, -18968, 0], [1720, -18967, 0], [1690, -18972, 0], [1640, -18983, 0], [1560, -19001, 0]]
    out = [{'exit': '417-14', 'id': '417-14-r', 'ref': 'Landstar Blvd signal', 'dir': '', 'split': False, 'reported': True,
            'to': 'SR 417 southbound from Landstar Boulevard', 'len': 0, 'lanes': 2, 'flags': ['street'], 'path': nb,
            'left_vph': round(ON_SB * K * share), 'left_lanes': 1, 'ramp_day': ON_SB, 'street_day': SOUTH,
            'sig': r(), 'sigGrow': r(grow=1.2),
            'fixes': {'dualleft': {'sig': r(left_lanes=2), 'sigGrow': r(left_lanes=2, grow=1.2), 'left_lanes': 2,
                                   'ribbons': [{'pts': lane, 'width': 3.6}, {'pts': turn, 'width': 3.6}]},
                      'loop': {'sig': r(loop=True), 'sigGrow': r(loop=True, grow=1.2), 'left_lanes': 0, 'ribbons': []}}}]
    json.dump(out, open(os.path.join(ROOT, 'data', 'reported.json'), 'w'), indent=1)
