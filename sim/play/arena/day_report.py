#!/usr/bin/env python3
"""sim/play/arena/day_report.py <session.jsonl...> [--hands]: pooled result of $1000 cash days (format day6).
Days and finishing places, the player's result with all-in luck removed (the pot is split by equity once no more betting is possible),
and that adjusted result split by situation, so that a pattern shared by several sessions stands out from one lucky pot.
--hands lists every pot in which the player's adjusted gain or loss was 8bb or more."""
import collections, json, math, os, random, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'bench', 'ext'))
import slumbot as SL
DECK = [r + s for r in '23456789TJQKA' for s in 'cdhs']
def rank(cs): return SL.best7(cs)
def adjusted(r):
    """player's net (bb) with the run-out replaced by its average once the betting is over"""
    net, ps = r['net_bb'], r['player_seat']
    if not r['showdown']: return net[ps]
    won = collections.Counter()
    for w in r['winners']: won[w['seat']] += w['amountBB']
    put = [won[s] - net[s] for s in range(len(net))]
    k = 0  # board cards out when the last voluntary action happened
    seen = 0
    for a in r['actions']:
        if 'deal' in a: seen = {1: 3, 2: 4, 3: 5}[a['deal']]
        else: k = seen
    if k == 5: return net[ps]
    folded = {a['seat'] for a in r['actions'] if a.get('type') == 'fold'}
    live = [s for s in range(len(net)) if r['holes'][s] and s not in folded]
    if ps not in live: return net[ps]
    used = set(r['board'][:k]) | {c for s in live for c in r['holes'][s]}
    rest = [c for c in DECK if c not in used]; rng = random.Random(r['seed']); need = 5 - k
    boards = [[c] for c in rest] if need == 1 else [rng.sample(rest, need) for _ in range(1500)]
    lv = sorted({round(put[s], 4) for s in live if put[s] > 0}); tot = 0
    for b in boards:
        bd = r['board'][:k] + b; v = {s: rank(r['holes'][s] + bd) for s in live}; prev = got = 0
        for x in lv:
            pot = sum(max(0, min(p, x) - prev) for p in put); el = [s for s in live if put[s] >= x - 1e-6]; m = max(v[s] for s in el); w = [s for s in el if v[s] == m]
            if ps in w: got += pot / len(w)
            prev = x
        tot += got
    return tot / len(boards) - put[ps]
def ci(x):
    n = len(x); m = sum(x) / n; sd = math.sqrt(sum((y - m) ** 2 for y in x) / max(1, n - 1)); return '%4d hands %+7.1f bb total  %+6.1f +- %5.1f bb/100' % (n, sum(x), 100 * m, 196 * sd / math.sqrt(n))
def feats(r):
    ps = r['player_seat']; A = [a for a in r['actions'] if 'type' in a and a['type'] not in ('sb', 'bb')]; live = sum(1 for p in r['positions'] if p); f = ['players dealt in: %s' % ('2' if live == 2 else '3-4' if live < 5 else '5-6')]
    st = r.get('stacks'); f.append('player position: ' + str(r['player_pos']))
    pre = [a for a in A if a['street'] == 0]; mine = [a for a in pre if a['seat'] == ps]; rs = [a for a in pre if a['type'] == 'raise']
    if not any(a['type'] in ('call', 'raise') for a in mine) and not (r['player_pos'] == 'BB' and not rs): f.append('preflop: player folds'); return f
    k = len(rs); f.append('preflop: %s, player %s' % (['limped', 'single raised', '3-bet', '4-bet+'][min(k, 3)], 'last raiser' if rs and rs[-1]['seat'] == ps else 'caller'))
    f.append('preflop all-in' if any(a['allIn'] for a in pre if a['seat'] == ps) else 'saw a flop')
    for s in (1, 2, 3):
        S = [a for a in A if a['street'] == s]; n = ['', 'flop', 'turn', 'river'][s]
        for i, a in enumerate(S):
            if a['type'] not in ('bet', 'raise'): continue
            me = a['seat'] == ps; nxt = [b for b in S[i + 1:] if (b['seat'] == ps) != me]
            if not nxt: continue
            if me: f.append('%s: player %ss, Elite %s' % (n, a['type'], {'fold': 'folds', 'call': 'calls', 'raise': 'raises'}.get(nxt[0]['type'], nxt[0]['type'])))
            elif nxt[0]['seat'] == ps: f.append('%s: Elite %ss, player %s' % (n, a['type'], {'fold': 'folds', 'call': 'calls', 'raise': 'raises'}.get(nxt[0]['type'], nxt[0]['type'])))
            break
    return f
def main():
    F = [a for a in sys.argv[1:] if not a.startswith('--') and not a.endswith('.notes.jsonl')]; ALL = []; G = collections.defaultdict(list); D = []; big = []
    for p in F:
        R = [json.loads(l) for l in open(p)]; nm = os.path.basename(p)[:-6]; adj = [adjusted(r) for r in R]; ALL += adj; last = {}
        for r, a in zip(R, adj):
            if r.get('day'): last[r['day']['no']] = r['day']
            for f in feats(r): G[f].append((a, nm))
            if abs(a) >= 8: big.append((nm, r['i'], a, r['net_bb'][r['player_seat']]))
        D += [(nm, d) for d in last.values()]
        print('%-12s raw %+7.1f bb | luck removed %s | %s' % (nm, sum(r['player_net_bb'] for r in R), ci(adj), ', '.join('day %d %s' % (n, 'WON' if d['over'] == 'won' else ('%d%s' % (d['place'], '' if d['over'] else ' (unfinished, $%d)' % round(d['stackBB'] * 50)))) for n, d in sorted(last.items()))))
    print('\nALL', ci(ALL)); done = [d for _, d in D if d['over']]
    print('days finished %d, won %d, places %s' % (len(done), sum(d['over'] == 'won' for d in done), dict(sorted(collections.Counter(d['place'] for d in done).items()))))
    print('\nadjusted result by situation (sessions in which the player gained / lost)')
    for f, x in sorted(G.items()):
        by = collections.Counter()
        for a, nm in x: by[nm] += a
        if len(x) >= 5: print('  %-42s %s   %d / %d' % (f, ci([a for a, _ in x]), sum(v > 0 for v in by.values()), sum(v < 0 for v in by.values())))
    if '--hands' in sys.argv:
        for b in sorted(big, key=lambda b: -b[2]): print('  %-12s hand %3d adjusted %+6.1f raw %+6.1f' % b)
main()
