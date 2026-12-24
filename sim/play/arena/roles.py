#!/usr/bin/env python3
"""sim/play/arena/roles.py <session.jsonl...>: the player and the Elite bots in the same roles, all-in luck removed (day6 logs).
Also how often Elite folds: blinds against an open, to a first flop bet, to later bets; by size and by whether the player or another bot bet."""
import collections, json, math, os, sys
sys.argv, av = [sys.argv[0]], sys.argv[1:]
import importlib.util
sp = importlib.util.spec_from_file_location('dr', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'day_report.py')); src = open(sp.origin).read().rsplit('main()', 1)[0]; dr = {'__file__': sp.origin, '__name__': 'dr'}; exec(src, dr)
V = collections.defaultdict(list); C = collections.defaultdict(lambda: [0, 0])
for p in av:
    if p.endswith('.notes.jsonl'): continue
    for l in open(p):
        r = json.loads(l); ps = r['player_seat']; A = [a for a in r['actions'] if a.get('type') and a['type'] not in ('sb', 'bb')]; pre = [a for a in A if a['street'] == 0]
        adj = {}
        def ad(s):
            if s not in adj: q = dict(r); q['player_seat'] = s; adj[s] = dr['adjusted'](q)
            return adj[s]
        who = lambda s: 'player' if s == ps else 'elite '
        rs = [a for a in pre if a['type'] == 'raise']; vol = [a for a in pre if a['type'] in ('call', 'raise')]; n = sum(1 for x in r['positions'] if x); nt = '5-6' if n > 4 else '3-4' if n > 2 else '2'
        if rs and vol[0] is rs[0]:
            o = rs[0]; V['opened (first in)', nt, who(o['seat'])].append(ad(o['seat'])); V['opened (first in)', 'all', who(o['seat'])].append(ad(o['seat']))
            after = pre[pre.index(o) + 1:]
            for a in after:
                pos = r['positions'][a['seat']]
                if a['type'] == 'raise' and pos: V['3-bet', 'all', who(a['seat'])].append(ad(a['seat'])); 
                if pos == 'BB' and a['seat'] != ps:
                    k = ('BB folds to an open', 'x%.1f' % min(3, round(o['toBB'] * 2) / 2) if not o['allIn'] else 'all-in', who(o['seat'])); C[k][1] += 1; C[k][0] += a['type'] == 'fold'
                if a['type'] == 'raise': 
                    b = [z for z in pre[pre.index(a) + 1:] if z['seat'] == o['seat']]
                    if b: k = ('opener folds to a 3-bet', 'all-in' if a['allIn'] else 'small', who(o['seat'])); C[k][1] += 1; C[k][0] += b[0]['type'] == 'fold'
                    break
                if a['type'] == 'call' and a['seat'] != o['seat']: V['called an open', 'all', who(a['seat'])].append(ad(a['seat']))
        pot = 0; bets = collections.Counter(); st = 0
        for a in r['actions']:
            if 'deal' in a: bets.clear(); lb = None; st = a['deal']; continue
            if st and a['type'] in ('fold', 'call', 'raise') and lb and a['seat'] != ps and lb['seat'] != a['seat']:
                f = lb['frac']; k = ('Elite folds to a %s bet' % ['', 'flop', 'turn', 'river'][st], '<=40%' if f <= .4 else '41-80%' if f <= .8 else '>80%', 'by ' + who(lb['seat'])); C[k][1] += 1; C[k][0] += a['type'] == 'fold'
            if st and a['type'] in ('bet', 'raise'): lb = {'seat': a['seat'], 'frac': a['addBB'] / max(pot, .5)}
            pot += a['addBB']
def ci(x): m = sum(x) / len(x); sd = (sum((y - m) ** 2 for y in x) / max(1, len(x) - 1)) ** .5; return '%4d x  %+6.2f +- %.2f bb each' % (len(x), m, 1.96 * sd / len(x) ** .5)
for k in sorted(V): print('%-20s %-4s %s %s' % (k + (ci(V[k]),)))
for k in sorted(C): print('%-28s %-7s %-10s %3d of %3d  %3.0f%%' % (k + (C[k][0], C[k][1], 100 * C[k][0] / C[k][1])))
