#!/usr/bin/env python3
"""Paired on - off table of the v3-exploit queue: python3 sim/bench/v3x_sum.py [arm=on] [base=off] ; pools seeds per (table, opponent)."""
import json, sys, glob, os, math, collections
O = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out/v3x'); arm = sys.argv[1] if len(sys.argv) > 1 else 'on'; base = sys.argv[2] if len(sys.argv) > 2 else 'off'
def last(f):
    r = None
    for l in open(f):
        if l.startswith('{'): r = json.loads(l)
    return r
P = collections.defaultdict(lambda: [[], [], []]); fc = collections.defaultdict(lambda: collections.defaultdict(lambda: [0, 0, 0]))
for f in sorted(glob.glob(O + '/*_%s.json' % arm)):
    g = f[:-len(arm) - 5] + base + '.json'
    if not os.path.exists(g): continue
    a, b = last(f), last(g)
    if not a or not b: continue
    k = '_'.join(os.path.basename(f).split('_')[:2]); x, y = a['perDealAivat'], b['perDealAivat']; n = min(len(x), len(y))
    P[k][0] += [x[i] - y[i] for i in range(n)]; P[k][1] += x[:n]; P[k][2] += y[:n]
    for t, r in ((arm, a), (base, b)):
        for c, v in r.get('foldCal', {}).items():
            q = fc[k + ' ' + t][c]; q[0] += v['n']; q[1] += v['n'] * v['pred']; q[2] += v['n'] * v['fold']
def ci(v): m = sum(v) / len(v); s = math.sqrt(sum((x - m) ** 2 for x in v) / max(1, len(v) - 1)); return '%+7.1f +- %5.1f' % (100 * m, 196 * s / math.sqrt(len(v)))
tot = []
for k in sorted(P): print('%-14s deals %5d  on %s  off %s  on-off %s' % (k, len(P[k][0]), ci(P[k][1]), ci(P[k][2]), ci(P[k][0])))
if '-f' in sys.argv:
    for k in sorted(fc): print(k, ' '.join('%s:%d %.2f/%.2f' % (c, v[0], v[1] / v[0], v[2] / v[0]) for c, v in sorted(fc[k].items()) if v[0] >= 8))
