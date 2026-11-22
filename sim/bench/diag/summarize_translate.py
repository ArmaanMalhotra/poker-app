"""Summarise translate.js output: python3 sim/bench/diag/summarize_translate.py label=file ..."""
import sys, json, collections
def q(a, p):
    b = sorted(a); return b[min(len(b) - 1, int(p * len(b)))] if b else float('nan')
print('| config | street | inserted opponent size | n spots | cost bb med / p95 / max | cost %pot med / p95 / max | opp. use of x in tree-B eq. (med) | solve gap %pot med |')
print('|---|---|---|---|---|---|---|---|')
allc = []
for arg in sys.argv[1:]:
    lab, fn = arg.split('=', 1)
    R = [json.loads(l[3:]) for l in open(fn) if l.startswith('TR ')]
    g = collections.defaultdict(list)
    for r in R: g[(r['street'], r['x'])].append(r); allc.append(r)
    for k in sorted(g):
        v = g[k]; c = [r['costBB'] for r in v]; cp = [100 * r['costPot'] for r in v]
        print('| %s | %s | %s | %d | %.3f / %.3f / %.3f | %.2f / %.2f / %.2f | %.1f%% | %.2f |' % (lab, {2: 'turn', 3: 'river'}[k[0]], k[1], len(v), q(c, .5), q(c, .95), max(c), q(cp, .5), q(cp, .95), max(cp),
              100 * q([r['useX'] for r in v], .5), 100 * q([max(r['gapA'], r['gapB']) for r in v], .5)))
c = [r['costPot'] for r in allc]
print('\nAll %d (spot, size) pairs: cost mean %.3f%% pot, median %.3f%%, p95 %.3f%%, max %.3f%%; mean %.4f bb' % (len(c), 100 * sum(c) / len(c), 100 * q(c, .5), 100 * q(c, .95), 100 * max(c), sum(r['costBB'] for r in allc) / len(allc)))
