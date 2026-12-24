"""Summarise compute_gain.js: python3 sim/bench/diag/compute_gain.py out/*.txt
Mean root loss (bb per decision) by solver WORK, per kind and street. Work is in iterations of the standard 300-hand solve of the
same spot (a setting whose iteration costs 4x gets a quarter of them), so the table does not depend on machine load."""
import sys, json, collections, statistics as S
rows = [json.loads(l[3:]) for f in sys.argv[1:] for l in open(f) if l.startswith('CG ')]
by = collections.defaultdict(lambda: collections.defaultdict(list))
for r in rows: by[(r['k'], r['st'], r['name'])][r['sp']].append(r)
W = [60, 120, 240, 480, 960, 1920] if any(r['it'] > 480 and r['name'] == 'base' for r in rows) else [60, 120, 240, 480]
def msit(c): r = max(c, key=lambda r: r['it']); return max(r['ms'], 1) / r['it']
def at(c, w, rel, f):
    b = [r for r in c if r['it'] * rel <= w * 1.05]
    return (max(b, key=lambda r: r['it']) if b else min(c, key=lambda r: r['it']))[f]
def ci(x): return 1.96 * S.stdev(x) / len(x) ** .5 if len(x) > 1 else 0
for f in ('loss', 'dbr', 'l1'):
    print('==', f, 'at work =', W)
    for k in sorted(by):
        if k[2].startswith('ens') or (f == 'dbr' and k[0] == 'decide3'): continue
        base = by[(k[0], k[1], 'base')]; cs = [(c, msit(c) / msit(base[sp])) for sp, c in by[k].items() if sp in base]
        if not cs: continue
        print('%-8s st%d %-6s n%-3d cost x%.1f ' % (k[0], k[1], k[2], len(cs), S.median(r for _, r in cs)), ' '.join('%.4f' % S.mean(at(c, w, r, f) for c, r in cs) for w in W), end='')
        if k[2] != 'base':
            d = [at(base[sp], W[-1], 1, f) - at(c, W[-1], msit(c) / msit(base[sp]), f) for sp, c in by[k].items() if sp in base]
            print('   gain at %d: %.4f +- %.4f' % (W[-1], S.mean(d), ci(d)))
        else: print()
