"""Overnight ov-multi: pooled paired A/B over several seeds of sim/bench/dup.js (or diag/mwattr.js) runs with perdeal=1.
usage: python3 sim/bench/diag/ov_pair.py <dir> <prefix>   pairs <dir>/<prefix>_A_s<seed>.txt with <prefix>_B_s<seed>.txt
Prints Elite's AIVAT bb/100 in each arm and the per-deal difference A - B with a 95% CI (deal = pairing unit), plus the
share of deals where the two arms differ at all."""
import json, sys, math, os, re, glob

def last(f):
    ls = [l for l in open(f).read().splitlines() if l.startswith('{')]
    return json.loads(ls[-1]) if ls else None

def ci(x):
    n = len(x); m = sum(x) / n; v = sum((y - m) ** 2 for y in x) / max(1, n - 1)
    return 100 * m, 196 * math.sqrt(v / n)

d, pre = sys.argv[1], sys.argv[2]
A, B, D, seeds = [], [], [], []
for fa in sorted(glob.glob(os.path.join(d, pre + '_A_s*.txt'))):
    sd = re.search(r'_A_s(\d+)\.txt$', fa).group(1); fb = os.path.join(d, pre + '_B_s' + sd + '.txt')
    if not os.path.exists(fb): continue
    a, b = last(fa), last(fb)
    if not a or not b: continue
    pa, pb = a['perDealAivat'], b['perDealAivat']; n = min(len(pa), len(pb))
    A += pa[:n]; B += pb[:n]; D += [pa[i] - pb[i] for i in range(n)]; seeds.append(sd)
if not D: print(pre, 'no pairs'); sys.exit(0)
ma, ha = ci(A); mb, hb = ci(B); md, hd = ci(D)
nz = sum(1 for x in D if abs(x) > 1e-9)
print('%-24s seeds %3d deals %5d  A %+7.1f +- %5.1f   B %+7.1f +- %5.1f   A-B %+6.2f +- %5.2f bb/100  (deals differing %.1f%%)' % (pre, len(seeds), len(D), ma, ha, mb, hb, md, hd, 100.0 * nz / len(D)))
