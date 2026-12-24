#!/usr/bin/env python3
"""Pool exploit_ev.js raw=1 outputs: python3 sim/bench/v3x_ev.py sim/bench/out/v3x/ev*.txt  -> gain / risk (% pot, 95% CI over spots)"""
import sys, json, math, collections
D = collections.defaultdict(list)
for f in sys.argv[1:]:
    for l in open(f):
        if l.startswith('RAW '):
            _, k, v = l.split(' ', 2); o, y, s = k.split('|'); D[o, y, s] += json.loads(v)
def ci(v, i):
    x = [a[i] for a in v]; m = sum(x) / len(x); sd = math.sqrt(sum((q - m) ** 2 for q in x) / max(1, len(x) - 1)); return '%6.1f +- %4.1f' % (m, 1.96 * sd / math.sqrt(len(x)))
for o in dict.fromkeys(k[0] for k in D):
    print(o)
    for y in dict.fromkeys(k[1] for k in D if k[0] == o):
        S = sorted(k[2] for k in D if k[:2] == (o, y)); P = [x for s in S for x in D[o, y, s]]
        print('  %-9s n %3d gain %s  risk %s  | %s' % (y, len(P), ci(P, 0), ci(P, 1), '  '.join('%s %s' % (s, ci(D[o, y, s], 0)) for s in S)))
