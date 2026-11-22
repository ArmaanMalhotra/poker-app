"""Summarise coverage.js output: python3 sim/bench/diag/summarize_coverage.py sim/bench/diag/out/cov_*.txt"""
import sys, json, math, collections
rows = collections.defaultdict(collections.Counter); thr = {}; pfmap = []
for fn in sys.argv[1:]:
    for line in open(fn):
        if line.startswith('JSON '):
            o = json.loads(line[5:])
            for k, v in o['rows'].items(): rows[k].update(v)
            thr.update(o['thr']); pfmap += o['pfmap']
def grp(path):
    if path.startswith('pre:chart'): return 'chart'
    if path == 'pre:allin-call': return 'allin-call'
    if path.startswith('pre:fallback'): return 'pre-fallback'
    if path == 'post:solver': return 'solver'
    return 'post-fallback'
G = ['chart', 'allin-call', 'pre-fallback', 'solver', 'post-fallback']
def wil(k, n):
    if not n: return (float('nan'),) * 2
    z = 1.96; p = k / n; d = 1 + z*z/n; c = (p + z*z/(2*n)) / d; w = z*math.sqrt(p*(1-p)/n + z*z/(4*n*n)) / d
    return max(0, c-w), min(1, c+w)
def table(title, keyfn, cats, groupfn, order=None, note=''):
    agg = collections.defaultdict(collections.Counter)
    for k, c in rows.items():
        n, d, st, ip = map(int, k.split('|'))
        kk = keyfn(n, d, st, ip)
        if kk is None: continue
        for p, v in c.items(): agg[kk][groupfn(p)] += v
    keys = order or sorted(agg)
    print('\n**' + title + '**' + (' ' + note if note else '') + '\n')
    print('| ' + ' | '.join(['key', 'decisions'] + cats) + ' |'); print('|' + '---|' * (len(cats) + 2))
    for kk in keys:
        if kk not in agg: continue
        tot = sum(agg[kk].values())
        print('| ' + ' | '.join([str(kk), str(tot)] + ['%.1f%%' % (100.0 * agg[kk][c] / tot) for c in cats]) + ' |')
    return agg
allp = collections.Counter()
for c in rows.values(): allp.update(c)
tot = sum(allp.values())
print('**All Elite decisions by path** (n=%d)\n' % tot)
print('| path | n | share | 95% CI |'); print('|---|---|---|---|')
for p, v in sorted(allp.items(), key=lambda x: -x[1]):
    lo, hi = wil(v, tot); print('| %s | %d | %.2f%% | %.2f-%.2f%% |' % (p, v, 100.0*v/tot, 100*lo, 100*hi))
table('By table size (all streets)', lambda n, d, st, ip: n, G, grp)
table('By stack depth (bb, all table sizes)', lambda n, d, st, ip: d, G, grp)
table('By street (0 = preflop)', lambda n, d, st, ip: st, G, grp)
sub = lambda p: p.split(':', 1)[1] if ':' in p else p
PRE = ['chart', 'chart:limpers', 'chart:bb-vs-limp', 'allin-call', 'fallback:early-seat', 'fallback:extra-seat-entered', 'fallback:off-tree', 'fallback:allin-noranges', 'fallback:no-legal-mass', 'fallback:other']
table('Preflop sub-paths by table size', lambda n, d, st, ip: n if st == 0 else None, PRE, sub)
table('Preflop sub-paths by depth', lambda n, d, st, ip: d if st == 0 else None, PRE, sub)
POST = ['solver', 'fallback:multiway', 'fallback:no-beliefs', 'fallback:combo-pruned', 'fallback:other']
table('Postflop sub-paths by table size', lambda n, d, st, ip: n if st > 0 else None, POST, sub)
table('Postflop sub-paths by depth', lambda n, d, st, ip: d if st > 0 else None, POST, sub)
table('Postflop by players in pot (5 = 5+)', lambda n, d, st, ip: ip if st > 0 else None, POST, sub)
table('Postflop by street', lambda n, d, st, ip: st if st > 0 else None, POST, sub)
table('Postflop solver share, table size x depth', lambda n, d, st, ip: (n, d) if st > 0 else None, ['solver', 'fallback:multiway'], sub)
table('Preflop chart share (chart+allin-call), table size x depth', lambda n, d, st, ip: (n, d) if st == 0 else None, G[:3], grp)
print('\n**Throughput (scale 0.35, jsc)**\n')
print('| n | depth | hands | hands/s | Elite dec/s | all dec/s |'); print('|---|---|---|---|---|---|')
for k in sorted(thr, key=lambda s: tuple(map(int, s.split('|')))):
    t = thr[k]; s = t['ms'] / 1000.0
    print('| %s | %s | %d | %.1f | %.1f | %.1f |' % (tuple(k.split('|')) + (t['hands'], t['hands']/s, t['eliteDec']/s, t['dec']/s)))
# preflop pseudo-harmonic mapping: x vs tree raise A and jam B (pot fractions), wR = weight on the tree raise
print('\n**Preflop raise-size translation (pfStrategyAt, one entry per (decision, raise))**: n=%d' % len(pfmap))
on = sum(1 for m in pfmap if m[1] and abs(m[0]-m[1]) <= 0.1*max(m[1], 0.01) )
jam = sum(1 for m in pfmap if m[4] == 'a')
mid = [m for m in pfmap if m[4] == 'r' and m[1] and abs(m[0]-m[1]) > 0.1*m[1]]
print('- within 10%% of the tree raise size: %d (%.1f%%); tagged all-in: %d; off-size non-jam raises: %d (%.1f%%)' % (on, 100.0*on/max(1, len(pfmap)), jam, len(mid), 100.0*len(mid)/max(1, len(pfmap))))
if mid:
    xs = sorted(m[0]/m[1] for m in mid); ws = sorted(m[3] for m in mid)
    print('- off-size raises: x/A median %.2f (p10 %.2f, p90 %.2f); weight kept on the raise branch wR median %.2f (p10 %.2f)' % (xs[len(xs)//2], xs[len(xs)//10], xs[9*len(xs)//10], ws[len(ws)//2], ws[len(ws)//10]))
    big = sum(1 for m in mid if m[0] > m[1]); print('- larger than the tree size: %d, smaller: %d' % (big, len(mid)-big))
