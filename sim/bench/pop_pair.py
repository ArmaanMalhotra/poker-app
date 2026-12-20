#!/usr/bin/env python3
"""Paired A - B from two dup.js runs on the same seed (perdeal=1): bb/100 with a 95% CI over deals.
   python3 sim/bench/pop_pair.py A.json B.json [A2.json B2.json ...]   (several pairs are pooled deal-wise)"""
import json, sys, math
def last(fn):
    r = None
    for line in open(fn):
        if line.startswith('{'): r = json.loads(line)
    return r
xs = []; rows = []
args = sys.argv[1:]
for i in range(0, len(args), 2):
    a, b = last(args[i]), last(args[i + 1])
    pa, pb = a['perDealAivat'], b['perDealAivat']
    n = min(len(pa), len(pb))
    d = [pa[k] - pb[k] for k in range(n)]
    xs += d
    rows.append((args[i], n, a['dupAivat']['mean'], b['dupAivat']['mean']))
n = len(xs); m = sum(xs) / n; sd = math.sqrt(sum((x - m) ** 2 for x in xs) / (n - 1)) if n > 1 else 0
half = 1.96 * sd / math.sqrt(n)
for r in rows: print('  %s deals %d  A %+.2f  B %+.2f' % r)
nz = sum(1 for x in xs if abs(x) > 1e-9)
print('paired A-B: %+.2f +- %.2f bb/100 (deals %d, changed %d)' % (100 * m, 100 * half, n, nz))
