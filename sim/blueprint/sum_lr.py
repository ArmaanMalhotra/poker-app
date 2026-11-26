"""Summarise sim/bench/diag/leafref.js "LR" lines: mean G loss / EV loss (% of the root pot) per street and candidate,
and paired differences against a baseline candidate. usage: python3 sim/blueprint/sum_lr.py base=k4_cap file1.log [file2.log ...]
Files whose candidates differ are merged per (seed file order, street, spot) only for the candidates they contain."""
import json, sys, math

args = [a for a in sys.argv[1:] if '=' not in a]
opt = dict(a.split('=', 1) for a in sys.argv[1:] if '=' in a)
base = opt.get('base', 'k4_cap')
rows = []
for f in args:
    for line in open(f):
        if line.startswith('LR '):
            r = json.loads(line[3:]); r['_f'] = f; rows.append(r)
cands = sorted({k for r in rows for k in r if isinstance(r.get(k), dict) and 'gLossPct' in r[k]})


def ms(xs):
    n = len(xs)
    if n == 0: return (float('nan'), float('nan'), 0)
    m = sum(xs) / n
    sd = math.sqrt(sum((x - m) ** 2 for x in xs) / (n - 1)) if n > 1 else float('nan')
    return (m, 1.96 * sd / math.sqrt(n) if n > 1 else float('nan'), n)


for st in (1, 2):
    R = [r for r in rows if r['street'] == st]
    if not R: continue
    print('street %d (%d spot-rows)' % (st, len(R)))
    for c in cands:
        g = ms([r[c]['gLossPct'] for r in R if c in r]); e = ms([r[c]['evLossPct'] for r in R if c in r])
        line = '  %-8s G loss %6.2f%% +- %5.2f  EV loss %6.2f%% +- %5.2f  (n=%d)' % (c, g[0], g[1], e[0], e[1], g[2])
        if c != base:
            d = ms([r[c]['gLossPct'] - r[base]['gLossPct'] for r in R if c in r and base in r])
            line += '   G(%s) - G(%s) = %+.2f +- %.2f (n=%d)' % (c, base, d[0], d[1], d[2])
        print(line)
