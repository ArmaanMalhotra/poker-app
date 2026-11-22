"""Summarise sizes.js output: python3 sim/bench/diag/summarize_sizes.py sim/bench/diag/out/sz_*.txt"""
import sys, json, collections
R = [json.loads(l[3:]) for fn in sys.argv[1:] for l in open(fn) if l.startswith('SZ ')]
post = [r for r in R if not r.get('pre')]; pre = [r for r in R if r.get('pre')]
ST = {1: 'flop', 2: 'turn', 3: 'river'}
def q(a, p):
    b = sorted(a); return b[min(len(b) - 1, int(p * len(b)))] if b else float('nan')
def off(r, tol=0.05): return r['offPot'] is not None and r['offPot'] > tol
print('postflop opponent bets/raises vs an Elite, heads-up: n=%d' % len(post))
print('\n| group | n | off-tree (>5%% pot from nearest tree size) | off >10%% pot | off >25%% pot | median distance (%% pot) | beyond depth limit (node not in Elite\'s last solve) |')
print('|---|---|---|---|---|---|---|')
def row(name, v):
    if not v: return
    n = len(v); o5 = sum(1 for r in v if off(r)); o10 = sum(1 for r in v if off(r, .10)); o25 = sum(1 for r in v if off(r, .25))
    print('| %s | %d | %.0f%% | %.0f%% | %.0f%% | %.1f | %.0f%% |' % (name, n, 100.0 * o5 / n, 100.0 * o10 / n, 100.0 * o25 / n, 100 * q([r['offPot'] or 0 for r in v], .5), 100.0 * sum(1 for r in v if not r['inTree']) / n))
row('all', post)
for t in ('beginner', 'intermediate', 'advanced'): row('tier ' + t, [r for r in post if r['tier'] == t])
for s in (1, 2, 3):
    row(ST[s] + ' bets', [r for r in post if r['street'] == s and r['bet']]); row(ST[s] + ' raises', [r for r in post if r['street'] == s and not r['bet']])
row('donk leads', [r for r in post if r['donk']]); row('probes (OOP lead after a checked-through street)', [r for r in post if r['probe']])
row('all-ins', [r for r in post if r['jam']]); row('non-all-in', [r for r in post if not r['jam']])
for d in sorted(set(r['depth'] for r in post)): row('depth %dbb' % d, [r for r in post if r['depth'] == d])
print('\n**Size histogram of non-all-in opponent bets (pot fraction) and raises (raise increment / pot after call), by street**\n')
bins = [0, .2, .3, .4, .45, .55, .65, .7, .8, .9, 1.1, 1.3, 1.6, 2.1, 3, 99]
lab = lambda i: '%.2f-%.2f' % (bins[i], bins[i + 1]) if bins[i + 1] < 99 else '>%.1f' % bins[i]
for kind in ('bet', 'raise'):
    for s in (1, 2, 3):
        v = [r['frac'] for r in post if r['street'] == s and (r['bet'] if kind == 'bet' else not r['bet']) and not r['jam']]
        if not v: continue
        c = collections.Counter()
        for x in v:
            for i in range(len(bins) - 1):
                if bins[i] <= x < bins[i + 1]: c[i] += 1; break
        tf = collections.Counter(tuple(r['treeFracs']) for r in post if r['street'] == s and (r['bet'] if kind == 'bet' else not r['bet']))
        print('- %s %s (n=%d): ' % (ST[s], kind, len(v)) + ', '.join('%s: %d' % (lab(i), c[i]) for i in sorted(c)) + '; typical tree sizes at that node: ' + str(tf.most_common(1)[0][0]))
print('\n**Preflop raises by non-Elite players at tables with an Elite (n=%d)**\n' % len(pre))
for lvl in (0, 1, 2):
    v = [r for r in pre if min(r['lvl'] + 1, 2) == lvl and not r['jam']]
    if not v: continue
    xs = [r['toBB'] / max(r['curBB'], 1) for r in v]
    print('- level %d (%s): n=%d non-jam, size (to / current bet) median %.2f, p10 %.2f, p90 %.2f; jams at this level: %d' % (lvl, ['open/iso', '3-bet', '4-bet+'][lvl], len(v), q(xs, .5), q(xs, .1), q(xs, .9), sum(1 for r in pre if min(r['lvl'] + 1, 2) == lvl and r['jam'])))
    byT = collections.defaultdict(list)
    for r in v: byT[r['tier']].append(r['toBB'] / max(r['curBB'], 1))
    print('  - by tier: ' + ', '.join('%s med %.2f (n=%d)' % (t, q(a, .5), len(a)) for t, a in byT.items()))
