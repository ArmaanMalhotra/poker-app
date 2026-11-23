"""Convergence check for two preflop solves of the same tree (sim/solve_preflop.js output), e.g. 45M vs 180M
iterations or two seeds: python3 sim/pf_compare.py a.json b.json
Prints the reach-weighted mean total-variation distance between the two average strategies (per node: combo-weighted
over the 169 classes, then weighted by node reach), the largest aggregate frequency change at any node with
reach >= 1%, and the largest change of the aggregate open-raise (RFI) frequency."""
import json, sys
DIG = '0123456789abcdefghijklmnopqrstuvwxyz'
combos = []
for a in range(13):
    for b in range(13): combos.append(6 if a == b else 4 if a < b else 12)
def strat(node):
    acts, s = node[0].split(' '), node[1]; A = len(acts); out = []
    for c in range(169):
        q = [DIG.index(s[c * (A - 1) + k]) / 35 for k in range(A - 1)]; q.append(max(0, 1 - sum(q))); out.append(q)
    return acts, out
def agg(st):
    A = len(st[0]); return [sum(combos[c] * st[c][k] for c in range(169)) / 1326 for k in range(A)]
a, b = json.load(open(sys.argv[1])), json.load(open(sys.argv[2]))
common = [k for k in a['nodes'] if k in b['nodes']]
tw = tv = 0; worst = (0, ''); rfi = (0, '')
for k in common:
    ra = a['nodes'][k][2]; ac, sa = strat(a['nodes'][k]); bc, sb = strat(b['nodes'][k])
    if ac != bc: continue
    d = sum(combos[c] * 0.5 * sum(abs(x - y) for x, y in zip(sa[c], sb[c])) for c in range(169)) / 1326
    tw += ra; tv += ra * d
    ga, gb = agg(sa), agg(sb)
    m = max(abs(x - y) for x, y in zip(ga, gb))
    if ra >= 0.01 and m > worst[0]: worst = (m, k)
    if set(k) <= {'f'} and len(k) < a.get('n', 5) - 1:
        r = abs(sum(ga[1:]) - sum(gb[1:]) + (ga[1] - gb[1] if ac[1] == 'c' else 0) * 0)
        ia = [i for i, x in enumerate(ac) if x[0] in 'ra']
        r = abs(sum(ga[i] for i in ia) - sum(gb[i] for i in ia))
        if r > rfi[0]: rfi = (r, k)
print(f"common nodes {len(common)} (of {len(a['nodes'])}/{len(b['nodes'])}); reach-weighted mean TV distance {tv / max(tw, 1e-9):.4f}; "
      f"largest aggregate change at a node with reach>=1%: {100 * worst[0]:.2f} pp at '{worst[1]}'; largest RFI change {100 * rfi[0]:.2f} pp at '{rfi[1]}'")
