#!/usr/bin/env python3
"""sim/play/arena/stats.py <session.jsonl...>: behaviour of the Elite bots in arena matches (6-max logs), from their logged
decisions. Counts what the baseline round flagged: oversized first bets, folds to small bets, decision paths, very unlikely actions."""
import collections, json, sys
P = collections.Counter(); B = collections.Counter(); F = collections.Counter(); low = n = 0; ST = ['pre', 'flop', 'turn', 'river']
for f in sys.argv[1:]:
    for l in open(f):
        for d in json.loads(l).get('decs', []):
            P[d.get('path')] += 1
            if not d.get('street') or 'potBB' not in d: continue
            n += 1; s = ST[d['street']]; c, pot, pr = d['toCallBB'], d['potBB'], d.get('probs') or {}
            if c == 0:
                B[s, 'checked to / first in'] += 1
                if d['type'] == 'raise':
                    r = d['to'] / 50 / max(pot, .1); B[s, 'bet'] += 1; B[s, 'bet > 2x pot'] += r > 2
            else:
                k = 'small (<=40%)' if c / (pot - c) <= .4 else 'medium' if c / (pot - c) <= 1.1 else 'over'
                F[s, k, 'faced'] += 1; F[s, k, 'fold'] += d['type'] == 'fold'
            if d['type'] in pr and pr[d['type']] < .02: low += 1
            elif d['type'] == 'raise':
                q = [v for a, v in pr.items() if a.split()[-1] == str(d['to'])]
                low += bool(q) and q[0] < .02
print('paths', P.most_common(20)); print('postflop decisions', n, '| actions the strategy gave < 2%:', low)
for s in ST[1:]: print(s, {k[1]: v for k, v in B.items() if k[0] == s})
for k in sorted({k[:2] for k in F}): print('facing', *k, '%d folds of %d' % (F[k + ('fold',)], F[k + ('faced',)]))
