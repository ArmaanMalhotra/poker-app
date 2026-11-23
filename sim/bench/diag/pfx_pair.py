"""Paired A/B of two sim/bench/dup.js runs on the same seed (perdeal=1): Elite's AIVAT bb/100 in each, and the per-deal
difference A - B with a 95% CI (deals are the pairing unit; each deal is already the mean over its seat rotations).
usage: python3 sim/bench/diag/pfx_pair.py A.json B.json [label]   (the last JSON line of each file is used)"""
import json, sys, math

def last(f):
    return json.loads([l for l in open(f).read().splitlines() if l.startswith('{')][-1])

def ci(x):
    n = len(x); m = sum(x) / n; v = sum((y - m) ** 2 for y in x) / (n - 1)
    return 100 * m, 196 * math.sqrt(v / n)

a, b = last(sys.argv[1]), last(sys.argv[2])
pa, pb = a['perDealAivat'], b['perDealAivat']
n = min(len(pa), len(pb)); d = [pa[i] - pb[i] for i in range(n)]
ma, ha = ci(pa[:n]); mb, hb = ci(pb[:n]); md, hd = ci(d)
lab = sys.argv[3] if len(sys.argv) > 3 else a['opp']
print('%-28s deals %5d  A %+7.1f +- %5.1f   B %+7.1f +- %5.1f   A-B %+6.1f +- %5.1f bb/100' % (lab, n, ma, ha, mb, hb, md, hd))
