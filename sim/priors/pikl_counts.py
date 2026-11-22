#!/usr/bin/env python3
"""Decision-point counts for a piKL-style human prior policy (Phase 2 prep).

    sim/bench/.venv/bin/python -I sim/priors/pikl_counts.py
Prints JSON with counts by street x spot x table size, split by whether the
actor's hole cards are known (HandHQ: only when shown down). No hand data out.
"""
import json
import os
import sys
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from stats_lib import load  # noqa: E402

PARSED = os.path.join(HERE, '..', 'data', 'parsed')
STREETS = ['pre', 'flop', 'turn', 'river']


def spot(a, street):
    p, s, k, to, add, pot, tocall, stack, allin, nr = a
    if street == 0:
        return {1: 'unopened', 2: 'vs_open', 3: 'vs_3bet'}.get(nr, 'vs_4bet+')
    return 'no_bet' if nr == 0 else 'vs_bet' if nr == 1 else 'vs_raise'


def main():
    out = {}
    for name in sys.argv[1:] or ['handhq-high', 'handhq-low', 'pluribus']:
        C = defaultdict(Counter)
        players = Counter()
        hands = 0
        eff = Counter()
        for r in load(os.path.join(PARSED, name + '.jsonl.gz')):
            hands += 1
            tsize = 'HU' if r['n'] == 2 else '3-6' if r['n'] <= 6 else '7+'
            for pid in r['pl']:
                players[(r['src'].split('-')[0], pid)] += 1
            e = min(sorted(r['st'])[-2], 400)
            eff['<=40bb' if e <= 40 else '40-80bb' if e <= 80 else '80-120bb' if e <= 120 else '>120bb'] += 1
            for a in r['acts']:
                s = a[1]
                key = f'{STREETS[s]}:{spot(a, s)}'
                known = 'known' if r['hole'][a[0]] else 'unknown'
                C[tsize][key + ':' + known] += 1
                C[tsize][STREETS[s] + ':all'] += 1
                C[tsize][STREETS[s] + ':' + known] += 1
        out[name] = {
            'hands': hands,
            'distinct_players': len(players),
            'players_ge_1000_hands': sum(1 for v in players.values() if v >= 1000),
            'effective_stack_bins_hands': dict(eff),
            'decisions': {t: dict(sorted(c.items())) for t, c in C.items()},
        }
    print(json.dumps(out, indent=1))


if __name__ == '__main__':
    main()
