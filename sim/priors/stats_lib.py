"""Shared stat extraction over parsed hands (see parse_phh.py record format).

hand_events(r) yields (player_index, stat, success, info) tuples. `success` is
0/1 for frequency stats, or a float sample for size stats. All stat
definitions live here so the Pluribus targets and the population priors use
identical rules.
"""
import gzip
import json
import random

RANKS = {r: i for i, r in enumerate('23456789TJQKA', 2)}


def cards(s):
    return [(RANKS[s[i]], s[i + 1]) for i in range(0, len(s), 2)]


def eval7(cs):
    """Comparable tuple for the best 5-card high hand among 5-7 cards."""
    rs = sorted((c[0] for c in cs), reverse=True)
    cnt = {}
    for r in rs:
        cnt[r] = cnt.get(r, 0) + 1
    suits = {}
    for r, s in cs:
        suits.setdefault(s, []).append(r)
    flush = None
    for s, l in suits.items():
        if len(l) >= 5:
            flush = sorted(l, reverse=True)

    def straight(ranks):
        u = sorted(set(ranks), reverse=True)
        if 14 in u:
            u.append(1)
        run = 1
        for i in range(1, len(u)):
            if u[i] == u[i - 1] - 1:
                run += 1
                if run >= 5:
                    return u[i] + 4
            else:
                run = 1
        return None

    if flush:
        sf = straight(flush)
        if sf:
            return (8, sf)
    groups = sorted(cnt.items(), key=lambda x: (x[1], x[0]), reverse=True)
    if groups[0][1] == 4:
        k = max(r for r in rs if r != groups[0][0])
        return (7, groups[0][0], k)
    if groups[0][1] == 3 and len(groups) > 1 and groups[1][1] >= 2:
        return (6, groups[0][0], groups[1][0])
    if flush:
        return (5,) + tuple(flush[:5])
    st = straight(rs)
    if st:
        return (4, st)
    if groups[0][1] == 3:
        k = [r for r in rs if r != groups[0][0]][:2]
        return (3, groups[0][0]) + tuple(k)
    if groups[0][1] == 2 and len(groups) > 1 and groups[1][1] == 2:
        k = max(r for r in rs if r not in (groups[0][0], groups[1][0]))
        return (2, groups[0][0], groups[1][0], k)
    if groups[0][1] == 2:
        k = [r for r in rs if r != groups[0][0]][:3]
        return (1, groups[0][0]) + tuple(k)
    return (0,) + tuple(rs[:5])


DECK = [(r, s) for r in range(2, 15) for s in 'cdhs']


def hand_strength(hole, board, nsamp=80, seed=0):
    """Fraction of random opponent hands beaten on this board (ties count 1/2).
    A made-hand percentile at the current street (no draws)."""
    h = cards(hole)
    b = cards(board)
    dead = set(h + b)
    live = [c for c in DECK if c not in dead]
    rng = random.Random(seed)
    me = eval7(h + b)
    win = 0.0
    for _ in range(nsamp):
        o = rng.sample(live, 2)
        v = eval7(o + b)
        win += 1.0 if me > v else 0.5 if me == v else 0.0
    return win / nsamp


def load(path):
    with gzip.open(path, 'rt') as f:
        for line in f:
            yield json.loads(line)


SIZE_BUCKETS = [(0, 0.29, '<0.29'), (0.29, 0.40, '0.29-0.40'), (0.40, 0.55, '0.40-0.55'),
                (0.55, 0.70, '0.55-0.70'), (0.70, 0.90, '0.70-0.90'), (0.90, 1.10, '0.90-1.10'),
                (1.10, 1.60, '1.10-1.60'), (1.60, 99, '>1.60')]


def bucket(x):
    for lo, hi, lab in SIZE_BUCKETS:
        if lo <= x < hi:
            return lab
    return '>1.60'


STREETS = ['pre', 'flop', 'turn', 'river']


def hand_events(r, strength=False):
    """Yield (p, stat, value, info). info carries pos and other context."""
    acts = r['acts']
    n = r['n']
    pos = r['pos']
    board = r['board']
    nboard = len(board)
    sdset = set(r['sd'])
    net = r['net']
    hole = r['hole']
    by_street = [[a for a in acts if a[1] == s] for s in range(4)]
    pre = by_street[0]

    # ---------------- preflop
    vol = set()   # players who voluntarily put chips in
    raised = set()
    limpers = 0
    opener = None
    three_bettor = None
    first_decision = {}
    seen_vs_open = set()
    seen_vs_3b = set()
    for a in pre:
        p, _, k, to, add, pot, tocall, stack, allin, nr = a
        if p not in first_decision:
            first_decision[p] = True
            if nr == 1 and limpers == 0:
                yield p, 'rfi', int(k == 'r'), {'pos': pos[p]}
                yield p, 'open_limp', int(k == 'c'), {'pos': pos[p]}
                if k == 'r':
                    yield p, 'open_size_bb', to, {'pos': pos[p]}
        if nr == 2 and p not in vol and p not in seen_vs_open:
            seen_vs_open.add(p)
            yield p, 'threebet', int(k == 'r'), {'pos': pos[p]}
            yield p, 'call_open', int(k == 'c'), {'pos': pos[p]}
            yield p, 'fold_open', int(k == 'f'), {'pos': pos[p]}
        if nr == 3 and p == opener and p not in seen_vs_3b:
            seen_vs_3b.add(p)
            yield p, 'fold_to_3bet', int(k == 'f'), {'pos': pos[p]}
            yield p, 'call_3bet', int(k == 'c'), {'pos': pos[p]}
            yield p, 'fourbet', int(k == 'r'), {'pos': pos[p]}
        if k == 'c' and nr == 1:
            limpers += 1
        if k in ('c', 'r'):
            vol.add(p)
        if k == 'r':
            raised.add(p)
            if nr == 1:
                opener = p
            elif nr == 2:
                three_bettor = p
    dealt = range(n)
    for p in dealt:
        # BB walk: no decision at all -> exclude from VPIP denominators
        if p not in first_decision:
            continue
        yield p, 'vpip', int(p in vol), {'pos': pos[p]}
        yield p, 'pfr', int(p in raised), {'pos': pos[p]}
    pf_aggr = None
    for a in pre:
        if a[2] == 'r':
            pf_aggr = a[0]
    pf_raises = sum(1 for a in pre if a[2] == 'r')
    pot_type = 'limped' if pf_raises == 0 else 'srp' if pf_raises == 1 else '3bp' if pf_raises == 2 else '4bp+'

    folded_pre = set(a[0] for a in pre if a[2] == 'f')
    saw_flop = [p for p in range(n) if p not in folded_pre] if nboard >= 1 else []
    # all-in preflop: no postflop decisions -> exclude from WTSD
    flop_actors = set(a[0] for a in by_street[1])
    nflop = len(saw_flop)
    for p in saw_flop:
        if p in flop_actors:
            yield p, 'wtsd', int(p in sdset), {'pos': pos[p], 'nway': nflop}
    for p in sdset:
        if net is not None:
            yield p, 'wsd', int(net[p] > 0), {'pos': pos[p]}

    # ---------------- postflop
    cbettor_prev = pf_aggr  # aggressor eligible to c-bet on the current street
    folded = set(folded_pre)
    full_board = ''.join(board)
    called_flop_bet = set()
    for s in (1, 2, 3):
        sa = by_street[s]
        if not sa:
            break
        acted = set()
        checked = set()
        cbet_made = False
        street_bettor = None
        seen_face_cbet = set()
        seen_xr = set()
        seen_face_bet = set()
        nlive = len(set(a[0] for a in sa))
        info0 = {'street': STREETS[s], 'nway': nlive, 'pot_type': pot_type}
        for a in sa:
            p, _, k, to, add, pot, tocall, stack, allin, nr = a
            info = dict(info0, pos=pos[p])
            if p not in acted and nr == 0:
                if p == cbettor_prev:
                    yield p, 'cbet_' + STREETS[s], int(k == 'b'), info
                    if k == 'b':
                        cbet_made = True
                if s == 3:
                    yield p, 'river_bet', int(k == 'b'), info
                yield p, 'bet_first_in_' + STREETS[s], int(k == 'b'), info
            # facing a bet
            if tocall > 0 and k in ('f', 'c', 'r'):
                prior = pot - tocall  # pot before the bet we face (approx; exact for single bet)
                ratio = tocall / prior if prior > 0 else 0
                if nr == 1 and cbet_made and street_bettor == cbettor_prev and p not in seen_face_cbet:
                    seen_face_cbet.add(p)
                    yield p, 'fold_to_cbet_' + STREETS[s], int(k == 'f'), info
                    yield p, 'raise_cbet_' + STREETS[s], int(k == 'r'), info
                if nr == 1 and p not in seen_face_bet:
                    seen_face_bet.add(p)
                    yield p, 'fold_vs_bet_' + STREETS[s], int(k == 'f'), dict(info, size=ratio)
                    if ratio > 1.0:
                        yield p, 'fold_to_overbet', int(k == 'f'), dict(info, size=ratio)
                if p in checked and nr == 1 and p not in seen_xr:
                    seen_xr.add(p)
                    yield p, 'xr_' + STREETS[s], int(k == 'r'), info
                if s == 1 and k == 'c':
                    called_flop_bet.add(p)
            # sizes
            if k == 'b':
                frac = add / pot if pot > 0 else 0
                yield p, 'bet_size_' + STREETS[s], frac, dict(info, allin=allin)
                if strength and hole[p]:
                    hs = hand_strength(hole[p], ''.join(board[:s]), seed=hash((p, s, len(acts))) & 0xffff)
                    yield p, 'bet_hs_' + STREETS[s], hs, dict(info, size=frac, sd=int(p in sdset))
            if k == 'r':
                pot_after_call = pot + tocall
                inc = (add - tocall) / pot_after_call if pot_after_call > 0 else 0
                yield p, 'raise_size_' + STREETS[s], inc, dict(info, allin=allin)
            if k in ('b', 'r'):
                street_bettor = p
                if s == 3 and p in sdset and net is not None and hole[p]:
                    hs = hand_strength(hole[p], ''.join(board[:3]), seed=len(acts)) if strength else None
                    yield p, 'river_bet_sd_lost', int(net[p] < 0), dict(info, hs=hs)
            if k in ('b', 'r') and s == 3 and hole[p] and len(full_board) == 10:
                opps = [q for q in range(n) if q != p and q not in folded]
                if opps and all(hole[q] for q in opps):
                    me = eval7(cards(hole[p] + full_board))
                    best = max(eval7(cards(hole[q] + full_board)) for q in opps)
                    yield p, 'river_bet_behind', int(me < best), dict(info, kind=k)
            if k == 'x':
                checked.add(p)
            if k == 'f':
                folded.add(p)
            acted.add(p)
        # next street c-bet eligibility: aggressor must have c-bet this street
        cbettor_prev = cbettor_prev if cbet_made and street_bettor == cbettor_prev else None
    for p in called_flop_bet:
        yield p, 'calldown', int(p in sdset), {'pos': pos[p]}
