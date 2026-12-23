#!/usr/bin/env python3
"""Per-player hand sequences from HandHQ 2009 (phh-dataset), for the psychology study (research/v3/psyche.md).
   python3 -I sim/priors/psyche_extract.py <handhq dir> <out dir>
Pure Python, one process per site-stake directory. The output is raw human data: keep it out of the repo (aggregates only).
Row per hand (pickle, one list per table, in time order): (t, n, players, start stacks bb, net bb, shown hole cards or None, board, acts, sd)
acts: (player, street, kind f/x/c/b/r, add/pot-before fraction faced or made, facing-bettor index or -1, nr on street)"""
import ast, glob, os, pickle, re, sys
from multiprocessing import Pool

def parse(path, tag):
    out = {}
    cur = {}
    def flush():
        if not cur.get('players') or not cur.get('table') or cur.get('variant') != "'NT'": return
        try: r = hand(cur)
        except Exception: return
        if r: out.setdefault((tag, cur['table']), []).append(r)
    with open(path, encoding='utf8', errors='replace') as f:
        for ln in f:
            if ln[0] == '[':
                flush(); cur = {}
            elif ' = ' in ln:
                k, v = ln.rstrip('\n').split(' = ', 1); cur[k] = v
    flush()
    return out

def hand(c):
    ante = ast.literal_eval(c['antes']); bl = ast.literal_eval(c['blinds_or_straddles'])
    if any(ante) or len([b for b in bl if b]) != 2: return None
    st = ast.literal_eval(c['starting_stacks']); pl = ast.literal_eval(c['players']); n = len(st); bb = max(bl)
    left = list(st); bet = [0.0] * n; put = [0.0] * n
    for i, b in enumerate(bl): x = min(b, left[i]); left[i] -= x; bet[i] = x; put[i] = x
    street = 0; nr = 1; last = -1; fold = [False] * n; hole = [None] * n; board = ''; acts = []; lastraise = -1
    for a in ast.literal_eval(c['actions']):
        t = a.split()
        if t[0] == 'd':
            if t[1] == 'dh':
                if '?' not in t[3]: hole[int(t[2][1:]) - 1] = t[3]
            else:
                street = {0: 1, 6: 2, 8: 3}[len(board)]; board += t[2]; bet = [0.0] * n; nr = 0; last = -1
            continue
        p = int(t[0][1:]) - 1
        if t[1] == 'sm':
            if len(t) > 2 and '?' not in t[2]: hole[p] = t[2]
            continue
        pot = sum(put); tc = max(bet) - bet[p]
        fx = tc / (pot - tc) if tc > 0 and pot > tc else 0.0  # size of the bet faced, per pot before it
        if t[1] == 'f': fold[p] = True; acts.append((p, street, 'f', round(fx, 3), last, nr)); continue
        if t[1] == 'cc':
            x = min(tc, left[p]); acts.append((p, street, 'x' if tc <= 0 else 'c', round(fx, 3), last, nr))
        elif t[1] == 'cbr':
            to = float(t[2]); x = min(to - bet[p], left[p]); k = 'b' if max(bet) == 0 else 'r'
            acts.append((p, street, k, round((x - tc) / (pot + tc), 3), last, nr)); nr += 1; last = p
        else: continue
        left[p] -= x; bet[p] += x; put[p] += x
    # return the uncalled part of the last bet
    s = sorted(put); top = s[-1]; sec = s[-2]
    if top > sec: i = put.index(top); put[i] = sec
    live = [i for i in range(n) if not fold[i]]; pot = sum(put); w = ast.literal_eval(c['winnings'])
    if len(live) == 1: net = [-x for x in put]; net[live[0]] += pot
    elif sum(w) > 0: net = [w[i] - put[i] for i in range(n)]
    else: net = None
    if net and abs(sum(net)) > 0.12 * pot + 0.1: net = None
    h, m, s = c['time'].split(':')
    t = ((int(c['day']) * 24 + int(h)) * 60 + int(m)) * 60 + int(s)
    return (t, n, pl, [x / bb for x in st], [round(x / bb, 2) for x in net] if net else None, hole, board, acts, live if len(live) > 1 else [])

def job(a):
    d, o = a; tag = os.path.basename(d).split('_')[0].split('-')[0] + d.split('_')[-2]; T = {}
    for f in sorted(glob.glob(d + '/*/*.phhs')):
        for k, v in parse(f, tag).items(): T.setdefault(k, []).extend(v)
    for v in T.values(): v.sort(key=lambda r: r[0])
    pickle.dump(T, open(o + '/' + tag + '.pkl', 'wb'), 4)
    return tag, len(T), sum(map(len, T.values())), sum(1 for v in T.values() for r in v if r[4] is None)
if __name__ == '__main__':
    with Pool(3) as p:
        for r in p.imap_unordered(job, [(d, sys.argv[2]) for d in sorted(glob.glob(sys.argv[1] + '/*NLH_OBFU'))]): print(r, flush=True)
