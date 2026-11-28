#!/usr/bin/env python3
"""H2 stage 1: per-decision extraction (offline; outputs stay in the gitignored sim/data/parsed/).

    python3 -I sim/priors/h2_extract.py pluribus      # ~2 min, one CPU: all hole cards known -> hs, evc, beq
    python3 -I sim/priors/h2_extract.py handhq-high   # ~5 min, one CPU: public spot classes only (no cards)

pluribus    -> sim/data/parsed/h2_pluribus.pkl.gz   (decision dicts + bet events, tagged with seat group P/H and
               a pseudonym index; raw-hand-derived, never commit)
handhq-high -> sim/data/parsed/h2_handhq_high.json  (aggregated counters only; see h2_lib for the spot classes)
"""
import gzip
import json
import os
import pickle
import random
import sys
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from stats_lib import load, eval7, cards  # noqa: E402
from h2_lib import walk, size_bucket  # noqa: E402

PARSED = os.environ.get('H2_PARSED') or os.path.join(HERE, '..', 'data', 'parsed')  # worktrees: point at main's data
REG_MIN = 500  # HandHQ "regular": >= 500 hands in the parsed high-stakes subset


def extract_pluribus():
    rng = random.Random(20261127)
    names = {}
    D, E = [], []
    nh = 0
    for hi, r in enumerate(load(os.path.join(PARSED, 'pluribus.jsonl.gz'))):
        nh += 1
        decs, evs = walk(r, cards_known=True, rng=rng)
        g = ['P' if pl == 'Pluribus' else 'H' for pl in r['pl']]
        pid = [names.setdefault(pl, len(names)) for pl in r['pl']]
        for d in decs:
            d['h'] = hi
            d['g'] = g[d['p']]
            d['who'] = pid[d['p']]
            d['net'] = r['net'][d['p']] if r['net'] else None
            if d.get('bettor') is not None:
                d['bg'] = g[d['bettor']]
            D.append(d)
        for e in evs:
            e['h'] = hi
            e['g'] = g[e['bettor']]
            e['rg'] = ''.join(sorted(set(g[q] for q, _ in e['resp'])))
            e['resp'] = [(pid[q], g[q], k) for q, k in e['resp']]
            E.append(e)
        if hi % 1000 == 0:
            sys.stderr.write(f'{hi}\n')
    out = os.path.join(PARSED, 'h2_pluribus.pkl.gz')
    with gzip.open(out, 'wb') as f:
        pickle.dump({'hands': nh, 'decisions': D, 'events': E, 'n_players': len(names)}, f)
    print(f'{nh} hands, {len(D)} decisions, {len(E)} bet events -> {out}')


def extract_handhq(name='handhq-high'):
    path = os.path.join(PARSED, name + '.jsonl.gz')
    cnt = Counter()
    for r in load(path):
        if 3 <= r['n'] <= 6:
            for pl in r['pl']:
                cnt[(r['src'].split('-')[0], pl)] += 1
    regs = set(k for k, v in cnt.items() if v >= REG_MIN)
    # counters: face[(pool, key)] = [n, fold, call, raise]; first[(pool,key)] = [n, bet]; ev[(pool,key)] = [n, allfold, sum b]
    face = defaultdict(lambda: [0, 0, 0, 0])
    first = defaultdict(lambda: [0, 0])
    ev = defaultdict(lambda: [0, 0, 0.0, 0.0])
    sdl = defaultdict(lambda: [0, 0])  # river bet called -> bettor lost at showdown
    nh = 0
    nh_reg = 0
    for r in load(path):
        if not (3 <= r['n'] <= 6):
            continue
        nh += 1
        site = r['src'].split('-')[0]
        isreg = [(site, pl) in regs for pl in r['pl']]
        if sum(isreg) >= 2:
            nh_reg += 1
        decs, evs = walk(r, cards_known=False)
        for d in decs:
            pools = ['all'] + (['reg'] if isreg[d['p']] else [])
            if d['kind'] == 'face':
                sz = 'raise' if d['nr'] >= 2 else size_bucket(d['size'])
                keys = class_keys_face(d, sz)
                j = {'f': 1, 'c': 2, 'r': 3}[d['act']]
                for pool in pools:
                    for k in keys:
                        c = face[(pool,) + k]
                        c[0] += 1
                        c[j] += 1
            else:
                keys = class_keys_first(d)
                for pool in pools:
                    for k in keys:
                        c = first[(pool,) + k]
                        c[0] += 1
                        c[1] += int(d['act'] == 'b')
        for e in evs:
            if e['line'] in ('xr', 'raise') or not e['resp']:
                continue
            resp_reg = all(isreg[q] for q, _ in e['resp'])
            pools = ['all'] + (['reg'] if resp_reg else [])
            keys = class_keys_event(e)
            v = e['allfold'] * (1 + e['size']) - e['size']
            for pool in pools:
                for k in keys:
                    c = ev[(pool,) + k]
                    c[0] += 1
                    c[1] += e['allfold']
                    c[2] += e['size']
                    c[3] += v
        # River bet called, heads-up showdown: did the bettor lose? Censoring-aware: the logged net is missing
        # whenever the beaten caller mucks (HandHQ 'winnings' are often all zero), so a net-based rate keeps the
        # bettor's losses and drops many of its wins. Here the winner is read from the shown cards: both shown ->
        # compare; only the bettor shown -> the caller mucked, the bettor won. (The last aggressor always shows.)
        if len(r['board']) == 3 and len(r['sd']) == 2:
            riv = [a for a in r['acts'] if a[1] == 3]
            bets = [a for a in riv if a[2] in ('b', 'r')]
            if bets and riv[-1][2] == 'c':
                b = bets[-1]
                p = b[0]
                q = riv[-1][0]
                hp, hq_ = r['hole'][p], r['hole'][q]
                res = None
                if hp and hq_:
                    bd = cards(''.join(r['board']))
                    x, y = eval7(cards(hp) + bd), eval7(cards(hq_) + bd)
                    res = 1 if x < y else 0 if x > y else None  # ties dropped
                elif hp:
                    res = 0
                if res is not None:
                    frac = b[4] / b[5] if b[5] > 0 else 0
                    for pool in ['all'] + (['reg'] if isreg[p] else []):
                        for k in [('river', 'HU', 'any'), ('river', 'HU', size_bucket(frac))]:
                            c = sdl[(pool,) + k]
                            c[0] += 1
                            c[1] += res
    out = {'hands_3to6': nh, 'hands_with_2plus_regs': nh_reg, 'reg_min_hands': REG_MIN, 'n_regs': len(regs),
           'face': {'|'.join(k): v for k, v in face.items()},
           'first': {'|'.join(k): v for k, v in first.items()},
           'events': {'|'.join(k): v for k, v in ev.items()},
           'river_called_lost': {'|'.join(k): v for k, v in sdl.items()}}
    fn = os.path.join(PARSED, 'h2_' + name.replace('-', '_') + '.json')
    with open(fn, 'w') as f:
        json.dump(out, f)
    print(f'{nh} hands (3-6 handed), {len(regs)} regs -> {fn}')


# the class keys shared with h2_deviations.py (keep in sync)
def class_keys_face(d, sz):
    s, w, ln = d['street'], d['nway'], d['line']
    lo = 'spr<=5' if d['spr'] in ('<=2', '2-5') else 'spr>5'
    return [(s, w, 'any', 'any'), (s, w, ln, 'any'), (s, w, 'any', sz), (s, w, ln, sz),
            (s, w, 'pos:' + d['pos'], 'any'), (s, w, 'pt:' + d['ptype'], 'any'), (s, w, 'spr:' + d['spr'], 'any'),
            (s, w, ln, lo), (s, w, 'any', lo), (s, w, 'tex:' + d['tex'], 'any'), (s, w, 'pos:' + d['pos'], sz)]


def class_keys_first(d):
    s, w, ln = d['street'], d['nway'], d['line']
    return [(s, w, ln, 'any'), (s, w, ln, 'pos:' + d['pos']), (s, w, ln, 'pt:' + d['ptype'])]


def class_keys_event(e):
    s, w, ln = e['street'], e['nway'], e['line']
    sz = size_bucket(e['size'])
    lo = 'spr<=5' if e['spr'] in ('<=2', '2-5') else 'spr>5'
    return [(s, w, 'any', 'any'), (s, w, ln, 'any'), (s, w, 'any', sz), (s, w, ln, sz), (s, w, ln, lo),
            (s, w, 'any', lo)]


if __name__ == '__main__':
    which = sys.argv[1]
    if which == 'pluribus':
        extract_pluribus()
    else:
        extract_handhq(which)
