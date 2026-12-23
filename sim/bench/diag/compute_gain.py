"""Summarise compute_gain.js: python3 sim/bench/diag/compute_gain.py out/*.txt -> mean root loss (bb) by solver time, per kind and street."""
import sys, json, collections, statistics as S
rows = [json.loads(l[3:]) for f in sys.argv[1:] for l in open(f) if l.startswith('CG ')]
by = collections.defaultdict(lambda: collections.defaultdict(list))
for r in rows: by[(r['k'], r['st'], r['name'])][r['sp']].append(r)
T = [100, 200, 400, 800, 1600, 3200, 6400]
def at(c, t, f):
    c = sorted(c, key=lambda r: r['ms']); b = [r for r in c if r['ms'] <= t]
    return (b[-1] if b else c[0])[f]
for f in ('loss', 'dbr', 'l1'):
    print('==', f, 'at solver ms:', T)
    for k in sorted(by):
        if k[2].startswith('ens') or (f == 'dbr' and k[0] == 'decide3'): continue
        cs = by[k]; ms = S.median(max(c, key=lambda r: r['it'])['ms'] / max(r['it'] for r in c) for c in cs.values())
        print('%-8s st%d %-6s n%-3d %6.2f ms/it ' % (k[0], k[1], k[2], len(cs), ms), ' '.join('%.4f' % S.mean(at(c, t, f) for c in cs.values()) for t in T))
print('== ensembles of 3 (own seeds) vs one solve at the same iterations (loss, l1)')
for k in sorted(by):
    if not k[2].startswith('ens'): continue
    for it in sorted({r['it'] for c in by[k].values() for r in c}):
        e = [(r, next((b for b in by[(k[0], k[1], 'base')][sp] if b['it'] == it), None)) for sp, c in by[k].items() for r in c if r['it'] == it]
        e = [x for x in e if x[1]]
        if e: print('%-8s st%d it%-4d n%d  one %.4f %.3f  ens %.4f %.3f' % (k[0], k[1], it, len(e), S.mean(b['loss'] for _, b in e), S.mean(b['l1'] for _, b in e), S.mean(a['loss'] for a, _ in e), S.mean(a['l1'] for a, _ in e)))
