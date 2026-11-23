"""Equilibrium self-play preflop stats of a solve (sim/solve_preflop.js JSON), in the Pluribus target definitions
(research/phase1_pluribus_targets.md): RFI / open-limp by position, 3-bet / call / fold facing a single raise,
fold-to-3-bet / 4-bet for the opener. Every seat plays the chart; cards are dealt with exact card removal.
usage: python3 sim/pf_stats.py sim/pf_out/n6/pf_100_0.json [hands=200000] [targets=sim/priors/pluribus_targets.json]"""
import json, sys, random, math
DIG = '0123456789abcdefghijklmnopqrstuvwxyz'
args = dict(a.split('=') for a in sys.argv[2:])
d = json.load(open(sys.argv[1])); N = d.get('n', 5); S = d['stack']; HANDS = int(args.get('hands', 200000))
random.seed(int(args.get('seed', 1)))
NAMES = {5: ['UTG', 'CO', 'BTN', 'SB', 'BB'], 6: ['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB']}.get(N) or (['UTG'] + ['UTG+%d' % i for i in range(1, N - 5)] + ['HJ', 'CO', 'BTN', 'SB', 'BB'])
def cls(c1, c2):
    r1, r2 = c1 >> 2, c2 >> 2; hi, lo = max(r1, r2), min(r1, r2); a, b = 12 - hi, 12 - lo
    if hi == lo: return a * 13 + a
    return a * 13 + b if (c1 & 3) == (c2 & 3) else b * 13 + a
dec = {}
def strat(key):
    if key in dec: return dec[key]
    n = d['nodes'].get(key)
    if not n: dec[key] = None; return None
    acts = n[0].split(' '); A = len(acts); s = n[1]; pr = []
    for c in range(169):
        q = [DIG.index(s[c * (A - 1) + k]) / 35 for k in range(A - 1)]; q.append(max(0, 1 - sum(q))); pr.append(q)
    dec[key] = (acts, pr); return dec[key]
cnt = {}
def rec(stat, pos, hit):
    for k in (stat, stat + ':' + NAMES[pos]):
        x = cnt.setdefault(k, [0, 0]); x[0] += hit; x[1] += 1
SB, BB = N - 2, N - 1
missing = 0
for _ in range(HANDS):
    deck = random.sample(range(52), 2 * N); cl = [cls(deck[2 * i], deck[2 * i + 1]) for i in range(N)]
    c = [0.0] * N; c[SB] = 0.5; c[BB] = 1.0
    fold = [False] * N; allin = [False] * N; acted = [False] * N
    cur, level, p, hist = 1.0, 0, BB, ''
    opener = -1; first = [True] * N; limped = False; callers = 0
    while True:
        if sum(1 for q in range(N) if not fold[q]) == 1: break
        nxt = -1
        for k in range(1, N + 1):
            q = (p + k) % N
            if fold[q] or allin[q]: continue
            if not acted[q] or c[q] < cur: nxt = q; break
        if nxt < 0: break
        p = nxt; st = strat(hist)
        if st is None: missing += 1; break
        acts, pr = st; probs = pr[cl[p]]; u = random.random(); a = 0
        while a < len(acts) - 1 and u > probs[a]: u -= probs[a]; a += 1
        t = acts[a][0]; agg = t in 'ra'
        if first[p]:
            if level == 0 and not limped and p != BB:
                rec('rfi', p, agg); rec('open_limp', p, t == 'c')
            elif level == 1:
                rec('threebet', p, agg); rec('call_open', p, t == 'c'); rec('fold_open', p, t == 'f')
                if not callers: rec('call_open_nocaller', p, t == 'c'); rec('call_allowed', p, 'c' in [x[0] for x in acts])
        elif p == opener and level == 2:
            rec('fold_to_3bet', p, t == 'f'); rec('call_3bet', p, t == 'c'); rec('fourbet', p, agg)
        first[p] = False; hist += t
        if t == 'f': fold[p] = True; acted[p] = True
        elif t == 'c':
            to = 1.0 if level == 0 else cur
            c[p] = min(S, max(c[p], to)); acted[p] = True
            if level == 0 and p != BB: limped = True
            if level == 1: callers += 1
            if c[p] >= S: allin[p] = True
        else:
            to = S if t == 'a' else float(acts[a][1:])
            c[p] = to; cur = to; level += 1; acted = [False] * N; acted[p] = True
            if level == 1: opener = p
            if to >= S: allin[p] = True
def wilson(k, n):
    if not n: return (float('nan'),) * 2
    z = 1.96; ph = k / n; den = 1 + z * z / n; ce = (ph + z * z / (2 * n)) / den; w = z * math.sqrt(ph * (1 - ph) / n + z * z / (4 * n * n)) / den
    return ce - w, ce + w
T = json.load(open(args.get('targets', 'sim/priors/pluribus_targets.json')))['groups']['pluribus']['freq']
print(f"{N}-max {S}bb{' ante' if d['ante'] else ''}, {d['iters'] // 1000000}M iterations, {HANDS} self-play hands ({missing} hit a pruned node)")
print(f"{'stat':22s} {'chart':>7s} {'Pluribus':>9s} {'95% CI':>15s} {'n':>6s}  gap")
order = ['rfi', 'open_limp', 'threebet', 'call_open', 'call_open_nocaller', 'fold_open', 'fold_to_3bet', 'call_3bet', 'fourbet']
for st in order:
    for k in [st] + [st + ':' + nm for nm in NAMES]:
        if k not in cnt: continue
        h, n = cnt[k]; v = h / n; t = T.get(k)
        if t: lo, hi = t['ci95']; gap = 'in CI' if lo <= v <= hi else ('%+.1f pp' % (100 * (v - t['p'])))
        print(f"{k:22s} {100 * v:6.1f}% " + (f"{100 * t['p']:8.1f}% [{100 * t['ci95'][0]:4.1f},{100 * t['ci95'][1]:5.1f}] {t['n']:6d}  {gap}" if t else ''))
