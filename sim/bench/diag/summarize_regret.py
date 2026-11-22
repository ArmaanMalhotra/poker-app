"""Summarise regret.js output: python3 sim/bench/diag/summarize_regret.py label=file ..."""
import sys, json, collections, math
def q(a, p):
    b = sorted(a); return b[min(len(b) - 1, int(p * len(b)))] if b else float('nan')
def mci(a):
    n = len(a); m = sum(a) / n; sd = math.sqrt(sum((x - m) ** 2 for x in a) / max(1, n - 1)); return m, 1.96 * sd / math.sqrt(n)
ST = {1: 'flop', 2: 'turn', 3: 'river'}
print('| config | street | n | actual | noLock (same iters) | cap, converged | full-range ref (noise) | pruning cost (cap-conv minus ref) | time-cut cost | lock |')
print('|---|---|---|---|---|---|---|---|---|---|')
for arg in sys.argv[1:]:
    lab, fn = arg.split('=', 1)
    R = [json.loads(l[3:]) for l in open(fn) if l.startswith('RG ')]
    g = collections.defaultdict(list)
    for r in R: g[r['street']].append(r); g[0].append(r)
    for s in sorted(g):
        v = g[s]
        f = lambda k: '%.3f ± %.3f' % mci([r[k] for r in v])
        d = lambda a, b: '%.3f ± %.3f' % mci([r[a] - r[b] for r in v])
        print('| %s | %s | %d | %s | %s | %s | %s | %s | %s | %s |' % (lab, ST.get(s, 'all'), len(v), f('rActual'), f('rNoLock'), f('rCapConv'), f('rFull'), d('rCapConv', 'rFull'), d('rNoLock', 'rCapConv'), d('rActual', 'rNoLock')))
