#!/usr/bin/env python3
"""Called river bets and raises in HandHQ 2009 : how often the bettor had nothing, by size, against
   the share that makes a bluff-catcher indifferent, b / (1 + 2b) (research/v3/psyche.md). python sim/priors/psyche_river.py <dir with FTP*/PTY* .pkl>"""
import glob, os, pickle, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from psyche_rows import weak, cat, cards
from psyche_extract import best
B = ((0, .4), (.4, .7), (.7, 1.0), (1.0, 1.6), (1.6, 99)); G = {}
for f in sorted(glob.glob(sys.argv[1] + '/*.pkl')):
    tag = os.path.basename(f)[:-4]
    grp = 'high' if '600' in tag or '1000' in tag else 'low'
    for v in pickle.load(open(f, 'rb')).values():
        for t, n, pl, st, net, hole, board, acts, sd in v:
            if len(sd) != 2 or len(board) != 10: continue
            r = [a for a in acts if a[1] == 3 and a[2] in 'br']
            if not r or r[-1][0] not in sd: continue
            p = r[-1][0]; q = sd[0] if sd[1] == p else sd[1]; z = r[-1][3]; k = (grp, 'raise' if len(r) > 1 else 'bet', next(i for i, b in enumerate(B) if z < b[1]))
            c = G.setdefault(k, [0, 0, 0, 0, 0, 0, 0.]); c[0] += 1; lead = min(st[p], st[q])
            if not hole[p]: continue
            c[1] += 1; c[2] += weak(hole[p], board);  c[4] += cat(cards(hole[p]) + cards(board)) <= 1; c[6] += z
            if hole[q]: x, y = best(hole[p], board), best(hole[q], board); c[5] += 1; c[3] += 1. if x > y else .5 if x == y else 0.
print('stake kind size        called  cards known  bettor had nothing  <= one pair  bettor wins   indifference bluff share')
for k in sorted(G):
    c = G[k]; m = max(1, c[1]); b = c[6] / m; se = (c[2] / m * (1 - c[2] / m) / m) ** .5
    print(f'{k[0]:5s} {k[1]:5s} {B[k[2]][0]:>3}-{B[k[2]][1]:<4} {c[0]:7d} {100*c[1]/c[0]:9.0f}% {100*c[2]/m:14.1f}±{196*se:.1f}% {100*c[4]/m:12.0f}% {100*c[3]/max(1,c[5]):11.0f}% (n={c[5]}) {100*b/(1+2*b) if b < 20 else 0:14.0f}%')
