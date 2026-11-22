"""Summarise solver_quality.js output: python3 sim/bench/diag/summarize_solver.py label=file [label=file ...]"""
import sys, json, collections
def q(a, p):
    if not a: return float('nan')
    b = sorted(a); return b[min(len(b) - 1, int(p * len(b)))]
ST = {1: 'flop', 2: 'turn', 3: 'river'}
for arg in sys.argv[1:]:
    lab, fn = arg.split('=', 1)
    R = [json.loads(l[4:]) for l in open(fn) if l.startswith('REC ')]
    print('\n### %s (%d solves)\n' % (lab, len(R)))
    print('| kind | street | n | iters med (p5) / req | cut by time | run ms med/p95 | build ms med | nodes med/max | hands/side med | range mass pruned med (above-floor) | live combos med | expl %pot med/p95 | expl bb med/p95 |')
    print('|---|---|---|---|---|---|---|---|---|---|---|---|---|')
    g = collections.defaultdict(list)
    for r in R: g[(r['kind'], r['street'])].append(r)
    for k in sorted(g):
        v = g[k]
        it = [r['it'] for r in v]; cut = sum(1 for r in v if r['it'] < r['itReq'])
        pr = [max(r['prune0'], r['prune1']) for r in v]; prn = [max(r['pruneNF0'], r['pruneNF1']) for r in v]
        lc = [max(r['live0'], r['live1']) for r in v]
        ex = [100 * r['expl'] for r in v]; eb = [r['expl'] * r['potBB'] for r in v]
        print('| %s | %s | %d | %d (%d) / %d | %.0f%% | %d / %d | %d | %d / %d | %d | %.1f%% (%.1f%%) | %d | %.2f / %.2f | %.3f / %.3f |' % (
            k[0], ST[k[1]], len(v), q(it, .5), q(it, .05), v[0]['itReq'], 100.0 * cut / len(v), q([r['runMs'] for r in v], .5), q([r['runMs'] for r in v], .95),
            q([r['buildMs'] for r in v], .5), q([r['nodes'] for r in v], .5), max(r['nodes'] for r in v), q([min(r['h0'], r['h1']) for r in v], .5),
            100 * q(pr, .5), 100 * q(prn, .5), q(lc, .5), q(ex, .5), q(ex, .95), q(eb, .5), q(eb, .95)))
    # lock vs no lock (decision solves)
    d = [r for r in R if r['kind'] == 'decide']
    for lk, sub in (('lock shift != 0', [r for r in d if abs(r['shift']) > 1e-9]), ('lock shift == 0', [r for r in d if abs(r['shift']) <= 1e-9])):
        if sub: print('\n- decision solves with %s: n=%d, profile expl median %.2f%% pot, p95 %.2f%%' % (lk, len(sub), q([100 * r['expl'] for r in sub], .5), q([100 * r['expl'] for r in sub], .95)))
    rf = [r for r in d if 'ref' in r]
    if rf:
        print('\n**Elite-side exploitability vs a %d-iteration reference (n=%d)**\n' % (rf[0]['ref']['it'], len(rf)))
        print('| street | n | Elite loss %pot med / p95 / max | Elite loss bb med / p95 | ref gap %pot med |'); print('|---|---|---|---|---|')
        gg = collections.defaultdict(list)
        for r in rf: gg[r['street']].append(r)
        for s in sorted(gg):
            v = gg[s]; L = [100 * r['ref']['eliteLossPot'] for r in v]; B = [r['ref']['eliteLossBB'] for r in v]
            print('| %s | %d | %.2f / %.2f / %.2f | %.3f / %.3f | %.3f |' % (ST[s], len(v), q(L, .5), q(L, .95), max(L), q(B, .5), q(B, .95), q([100 * r['ref']['gapPot'] for r in v], .5)))
    cv = [r for r in d if 'conv' in r]
    if cv:
        print('\n**Convergence without lock or time budget (n=%d): median (p95) profile exploitability %% pot, and cumulative ms, by iterations**\n' % len(cv))
        its = [c[0] for c in cv[0]['conv']]
        print('| street | n | ' + ' | '.join(str(i) for i in its) + ' |'); print('|---|---|' + '---|' * len(its))
        gg = collections.defaultdict(list)
        for r in cv: gg[r['street']].append(r)
        for s in sorted(gg):
            v = gg[s]
            cells = []
            for j in range(len(its)):
                e = [100 * r['conv'][j][1] for r in v]; m = [r['conv'][j][2] for r in v]
                cells.append('%.2f (%.2f) %dms' % (q(e, .5), q(e, .95), q(m, .5)))
            print('| %s | %d | %s |' % (ST[s], len(v), ' | '.join(cells)))
