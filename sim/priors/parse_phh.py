#!/usr/bin/env python3
"""Parse PHH / PHHS hand histories (uoftcprg/phh-dataset) into compact records.

Run with the bench venv and -I (isolated mode) so nothing from the data
directory can be imported:

    sim/bench/.venv/bin/python -I sim/priors/parse_phh.py pluribus
    sim/bench/.venv/bin/python -I sim/priors/parse_phh.py handhq-low
    sim/bench/.venv/bin/python -I sim/priors/parse_phh.py handhq-high

Each hand is replayed through pokerkit (which validates legality), and every
voluntary action is recorded together with the public state just before it.
Output: sim/data/parsed/<set>.jsonl.gz (gitignored; raw hand data, never ship).

Record (one JSON object per hand):
  src    dataset tag (e.g. 'pluribus', 'PS-25NL')
  n      number of players dealt in
  bb     big blind in chips (all amounts below are in big blinds)
  pos    position label per player index ('SB','BB','UTG',...,'CO','BTN')
  pl     player ids (obfuscated in HandHQ; Pluribus uses bot/pro names)
  st     starting stacks (bb)
  hole   hole cards per player ('AsKd') or None when unknown
  board  board cards as one string per street dealt (flop, turn, river)
  acts   list of [player, street, kind, to, add, pot, tocall, stack, allin, nraise]
           street 0=preflop..3=river; kind f/x/c/b/r (fold/check/call/bet/raise)
           to     street commitment after action (bb)  add  chips put in now
           pot    total pot incl. outstanding bets before the action
           tocall amount needed to call before the action
           stack  actor stack before the action
           allin  1 if the action put the actor all-in
           nraise number of bets/raises already made this street
                  (preflop: the blinds count as 1, so open=2-bet)
  sd     indices of players who reached showdown (>=2 live players at end)
  net    net chips won per player (bb), or None if not derivable
"""
import glob
import gzip
import json
import os
import sys
import warnings
from collections import Counter

from pokerkit import HandHistory

warnings.filterwarnings('ignore')

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', 'data'))
PHH = os.path.join(ROOT, 'phh', 'data')
OUT = os.path.join(ROOT, 'parsed')

SETS = {
    'pluribus': [os.path.join(PHH, 'pluribus', '*', '*.phh')],
    'handhq-low': [os.path.join(PHH, 'handhq', d, '*', '*.phhs') for d in (
        'PS-2009-07-01_2009-07-23_25NLH_OBFU',
        'PTY-2009-07-01_2009-07-23_25NLH_OBFU',
        'PS-2009-07-01_2009-07-23_50NLH_OBFU',
        'FTP-2009-07-01_2009-07-23_50NLH_OBFU')],
    'handhq-high': [os.path.join(PHH, 'handhq', d, '*', '*.phhs') for d in (
        'PS-2009-07-01_2009-07-23_600NLH_OBFU',
        'FTP-2009-07-01_2009-07-23_600NLH_OBFU',
        'PS-2009-07-01_2009-07-23_1000NLH_OBFU',
        'FTP-2009-07-01_2009-07-23_1000NLH_OBFU',
        'IPN-2009-07-01_2009-07-23_1000NLH_OBFU')],
}


def position_labels(n, sb_idx, bb_idx):
    """Labels by player index. PHH orders players from the seat left of the
    button (p1=SB, p2=BB, ..., pn=BTN); heads-up p1=BB, p2=SB/BTN."""
    if n == 2:
        lab = ['', '']
        lab[bb_idx] = 'BB'
        lab[sb_idx] = 'BTN'  # HU button is the small blind
        return lab
    lab = ['SB', 'BB'] + [''] * (n - 2)
    rest = list(range(2, n))
    back = ['BTN', 'CO', 'HJ', 'LJ'][:3 if len(rest) <= 4 else 4]
    front = ['UTG', 'UTG1', 'UTG2', 'UTG3', 'UTG4']
    for k, i in enumerate(reversed(rest[-len(back):])):
        lab[i] = back[k]
    for k, i in enumerate(rest[:max(0, len(rest) - len(back))]):
        lab[i] = front[k]
    return lab


def src_tag(path):
    p = path.split(os.sep)
    if 'pluribus' in p:
        return 'pluribus'
    for part in p:
        if part.endswith('_OBFU'):
            site = part.split('-')[0]
            stake = part.split('_')[-2].replace('NLH', 'NL')
            return f'{site}-{stake}'
    return 'other'


def iter_histories(path):
    with open(path, 'rb') as fp:
        if path.endswith('.phhs'):
            yield from HandHistory.load_all(fp)
        else:
            yield HandHistory.load(fp)


def parse_hand(hh, src):
    n = len(hh.starting_stacks)
    blinds = list(hh.blinds_or_straddles)
    nz = [b for b in blinds if b]
    if len(nz) != 2 or any(hh.antes):  # skip straddles / antes / odd posts
        return None
    bbv = float(max(nz))
    if n == 2:
        bb_idx, sb_idx = 0, 1
    else:
        sb_idx, bb_idx = 0, 1
    pos = position_labels(n, sb_idx, bb_idx)

    hole = [None] * n
    for a in hh.actions:
        t = a.split()
        if len(t) >= 4 and t[0] == 'd' and t[1] == 'dh' and '?' not in t[3]:
            hole[int(t[2][1:]) - 1] = t[3]
        elif len(t) >= 3 and t[1] == 'sm' and '?' not in t[2]:
            hole[int(t[0][1:]) - 1] = t[2]

    acts = []
    prev = None
    contrib = None
    st = None
    for st, action in hh.state_actions:
        if action is not None and prev is not None:
            t = action.split()
            if t[0] != 'd' and t[1] in ('f', 'cc', 'cbr'):
                p = int(t[0][1:]) - 1
                street, pot, bets, stacks, nr = prev
                tocall = max(bets) - bets[p]
                if t[1] == 'f':
                    kind, to = 'f', bets[p]
                elif t[1] == 'cc':
                    kind = 'x' if tocall == 0 else 'c'
                    to = bets[p] + min(tocall, stacks[p])
                else:
                    to = float(hh.parse_value(t[2]))
                    kind = 'r' if (street == 0 or max(bets) > 0) else 'b'
                add = to - bets[p]
                allin = 1 if add >= stacks[p] and kind != 'f' and add > 0 else 0
                acts.append([p, street, kind, to / bbv, add / bbv, pot / bbv,
                             tocall / bbv, stacks[p] / bbv, allin, nr])
        if st.street_index is not None:
            si = st.street_index
            # count bets/raises this street
            if prev is None or prev[0] != si:
                nr = 1 if si == 0 else 0
            else:
                nr = prev[4]
            if action is not None and action.split()[1:2] == ['cbr']:
                nr += 1
            prev = (si, float(st.total_pot_amount), [float(b) for b in st.bets],
                    [float(x) for x in st.stacks], nr)
        if st.operations and type(st.operations[-1]).__name__ == 'BetCollection':
            # stacks after the last bet collection = starting stack - chips committed
            contrib = [float(s0) - float(s) for s0, s in zip(st.starting_stacks, st.stacks)]
    # board
    board = []
    for a in hh.actions:
        t = a.split()
        if t[0] == 'd' and t[1] == 'db':
            board.append(t[2])
    folded = set(x[0] for x in acts if x[2] == 'f')
    live = [i for i in range(n) if i not in folded]
    sd = live if len(live) >= 2 else []

    # Net result. pokerkit's payoffs are exact unless a showdown involves
    # unknown ('????') cards; then fall back to the logged winnings.
    net = None
    sd_known = all(hole[i] for i in sd)
    if getattr(hh, 'finishing_stacks', None):
        net = [(float(f) - float(s)) / bbv for f, s in zip(hh.finishing_stacks, hh.starting_stacks)]
    elif not sd or sd_known:
        net = [float(x) / bbv for x in st.payoffs]
    elif hh.winnings and sum(hh.winnings) > 0 and contrib is not None:
        net = [(float(w) - c) / bbv for w, c in zip(hh.winnings, contrib)]
    return {
        'src': src, 'n': n, 'bb': float(bbv), 'pos': pos,
        'pl': list(hh.players) if hh.players else None,
        'st': [float(s) / bbv for s in hh.starting_stacks],
        'hole': hole, 'board': board, 'acts': acts, 'sd': sd,
        'net': [round(float(x), 3) for x in net] if net else None,
    }


def iter_set(name, limit=None):
    files = sorted(f for pat in SETS[name] for f in glob.glob(pat))
    stats = Counter()
    k = 0
    for f in files:
        src = src_tag(f)
        try:
            hhs = iter_histories(f)
            for hh in hhs:
                try:
                    r = parse_hand(hh, src)
                except Exception:
                    stats['error'] += 1
                    continue
                if r is None:
                    stats['skipped'] += 1
                    continue
                stats['ok'] += 1
                yield r
                k += 1
                if limit and k >= limit:
                    return
        except Exception:
            stats['file_error'] += 1
    sys.stderr.write(f'{name}: {dict(stats)}\n')


def _json_default(o):
    return float(o)


def main():
    name = sys.argv[1]
    limit = int(sys.argv[2]) if len(sys.argv) > 2 else None
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, f'{name}.jsonl.gz')
    n = 0
    with gzip.open(path, 'wt') as fo:
        for r in iter_set(name, limit):
            fo.write(json.dumps(r, default=_json_default, separators=(',', ':')) + '\n')
            n += 1
    print(f'wrote {n} hands -> {path}')


if __name__ == '__main__':
    main()
