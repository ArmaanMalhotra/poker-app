"""H2 elite-human deviation study: shared spot classifier and card helpers.

decisions(r, cards=False) walks one parsed hand (parse_phh.py record) and yields one dict per
postflop decision with the public spot descriptors used in research/h2-human-deviations.md:

  street  'flop'|'turn'|'river'        nway   'HU'|'MW' (live players at the street start)
  pos     'OOP'|'MID'|'IP'             ptype  'limped'|'srp'|'3bp'|'4bp+'
  spr     effective stack / pot at the street start, bucketed ('<=2','2-5','5-10','>10')
  tex     flop texture ('paired'|'mono'|'twotone'|'rainbow') ; hi: A/K-high flop
  pfa     the actor was the last preflop raiser
  kind    'first' (no bet faced: x or b) | 'face' (facing a bet or raise: f, c or r)
  line    for 'first': the line the actor would start by betting (cbet, barrel, delayed, probe, donk, stab, lead)
          for 'face' : the line of the bet faced (same labels) or 'xr' (facing a check-raise) / 'raise'
  size    for a bet: bet / pot before it; for 'face': the size of the bet faced (raises: increment / pot after call)
  act     'x','b','f','c','r'

With cards=True (all hole cards known, i.e. the Pluribus games) a 'face' decision also gets
  hs      the actor's equity against one random hand (exact on the river, Monte Carlo before)
  evc     the value of calling minus folding, in bb, against the opponents' ACTUAL cards and their actual later
          actions on this street (None when a later raise makes the counterfactual ambiguous)
  evx     'exact' (river, or no betting can follow) | 'proxy' (flop/turn: pot share at equity, no future betting)
and a bet ('first' + 'b') gets 'beq' = the bettor's equity share against the actual live hands (river: 0/1/split).

Bet events (one per bet or raise) are yielded separately by bet_events(): who bet, the line, size, pot, responders
and whether everyone folded ('allfold'), so fold-equity margins can be computed without cards.
"""
import random
from itertools import combinations

from stats_lib import eval7, cards, DECK

STREETS = ['pre', 'flop', 'turn', 'river']
ORDER = {'SB': 0, 'BB': 1, 'UTG': 2, 'UTG1': 3, 'UTG2': 4, 'UTG3': 5, 'UTG4': 6, 'LJ': 7, 'HJ': 8, 'CO': 9, 'BTN': 10}


def size_bucket(b):
    return '<0.4' if b < 0.4 else '0.4-0.7' if b < 0.7 else '0.7-1.1' if b < 1.1 else '>1.1'


def spr_bucket(x):
    return '<=2' if x <= 2 else '2-5' if x <= 5 else '5-10' if x <= 10 else '>10'


def texture(flop):
    cs = cards(flop)
    rs = [c[0] for c in cs]
    ss = [c[1] for c in cs]
    if len(set(rs)) < 3:
        t = 'paired'
    else:
        ns = len(set(ss))
        t = 'mono' if ns == 1 else 'twotone' if ns == 2 else 'rainbow'
    return t, int(max(rs) >= 13)


# ---------------------------------------------------------------- card helpers
CARD_IDX = {}
for _r in range(2, 15):
    for _s in 'cdhs':
        CARD_IDX[(_r, _s)] = len(CARD_IDX)


def payouts(contrib, live, ranks):
    """Side-pot payout. contrib: total chips per player (all players, folded ones too); live: players in the
    showdown; ranks: {p: comparable rank}. Returns {p: chips won}."""
    levels = sorted(set(contrib[p] for p in live))
    win = {p: 0.0 for p in live}
    prev = 0.0
    for lv in levels:
        layer = sum(max(0.0, min(c, lv) - prev) for c in contrib)
        if layer <= 0:
            prev = lv
            continue
        elig = [p for p in live if contrib[p] >= lv]
        best = max(ranks[p] for p in elig)
        ws = [p for p in elig if ranks[p] == best]
        for p in ws:
            win[p] += layer / len(ws)
        prev = lv
    # chips above the largest live contribution (a folded player's overbet) are returned in reality; ignore
    return win


def showdown_value(hero, contrib, live, holes, board, dead, rng=None, nsamp=0):
    """Expected chips won by `hero` at showdown among `live`, averaged over the run-outs of the remaining
    board (all of them, or nsamp sampled ones)."""
    hc = {p: cards(holes[p]) for p in live}
    b = cards(board)
    need = 5 - len(b)
    if need == 0:
        ranks = {p: eval7(hc[p] + b) for p in live}
        return payouts(contrib, live, ranks)[hero]
    dead = set(dead) | set(b)
    deck = [c for c in DECK if c not in dead]
    if nsamp and rng is not None:
        runs = [rng.sample(deck, need) for _ in range(nsamp)]
    else:
        runs = list(combinations(deck, need))
    tot = 0.0
    for ro in runs:
        bb = b + list(ro)
        ranks = {p: eval7(hc[p] + bb) for p in live}
        tot += payouts(contrib, live, ranks)[hero]
    return tot / len(runs)


def eq_vs_random(hole, board, rng, nsamp=300):
    """Equity of `hole` against one random hand (ties = 1/2): exact on the river, sampled before."""
    h = cards(hole)
    b = cards(board)
    dead = set(h + b)
    live = [c for c in DECK if c not in dead]
    if len(b) == 5:
        me = eval7(h + b)
        w = 0.0
        n = 0
        for o in combinations(live, 2):
            v = eval7(list(o) + b)
            w += 1.0 if me > v else 0.5 if me == v else 0.0
            n += 1
        return w / n
    need = 5 - len(b)
    w = 0.0
    for _ in range(nsamp):
        s = rng.sample(live, 2 + need)
        bb = b + s[2:]
        me = eval7(h + bb)
        v = eval7(s[:2] + bb)
        w += 1.0 if me > v else 0.5 if me == v else 0.0
    return w / nsamp


# ---------------------------------------------------------------- the walk
def walk(r, cards_known=False, rng=None, want_ev=True):
    """Returns (decisions, bet_events) for one hand. See the module docstring."""
    n = r['n']
    pos = r['pos']
    acts = r['acts']
    board = r['board']
    hole = r['hole']
    st0 = r['st']
    decs = []
    events = []
    pre = [a for a in acts if a[1] == 0]
    pfa = None
    nraise_pre = 0
    for a in pre:
        if a[2] == 'r':
            pfa = a[0]
            nraise_pre += 1
    ptype = 'limped' if nraise_pre == 0 else 'srp' if nraise_pre == 1 else '3bp' if nraise_pre == 2 else '4bp+'
    if not board:
        return decs, events
    tex, hi = texture(board[0])
    contrib = [0.0] * n
    for a in pre:
        contrib[a[0]] += a[4]
    # blinds posted (not in acts): reconstruct from the first preflop commitment levels
    # 'to' is the street commitment after the action, so blind = to - add for each player's first preflop action
    seen = set()
    for a in pre:
        if a[0] not in seen:
            seen.add(a[0])
            contrib[a[0]] += a[3] - a[4] if a[2] != 'f' else a[3]
    # players who never acted preflop (BB walk impossible here since a flop was dealt) keep their posted blind;
    # a blind who folds keeps 'to' = posted amount, handled above.
    folded = set(a[0] for a in pre if a[2] == 'f')
    last_agg_any = pfa
    prev_agg = pfa
    dead_all = None
    if cards_known and all(hole):
        dead_all = set()
        for h in hole:
            dead_all.update(cards(h))
    for s in (1, 2, 3):
        sa = [(i, a) for i, a in enumerate(acts) if a[1] == s]
        if not sa or len(board) < s:
            break
        bstr = ''.join(board[:s])
        live0 = [p for p in range(n) if p not in folded]
        nway = 'HU' if len(live0) == 2 else 'MW'
        order = sorted(live0, key=lambda p: ORDER.get(pos[p], 5) if n > 2 else (0 if pos[p] == 'BB' else 1))
        pot0 = sum(contrib)
        stacks = [st0[p] - contrib[p] for p in range(n)]
        acted = set()
        checked = set()
        street_agg = None
        cur = None  # current bet event
        nlive_now = set(live0)
        for j, (i, a) in enumerate(sa):
            p, _, k, to, add, pot, tocall, stack, allin, nr = a
            others = [q for q in nlive_now if q != p]
            eff = min(stack, max((stacks[q] for q in others), default=0.0))
            spr = eff / pot0 if pot0 > 0 else 99
            posc = 'OOP' if p == order[0] else 'IP' if p == order[-1] else 'MID'
            d = {'p': p, 'street': STREETS[s], 'nway': nway, 'nlive': len(nlive_now), 'pos': posc, 'ptype': ptype,
                 'spr': spr_bucket(spr), 'sprv': round(spr, 2), 'tex': tex, 'hi': hi, 'pfa': int(p == pfa),
                 'act': k, 'pot': round(pot, 3), 'cb': round(contrib[p], 3), 'tc': round(tocall, 3)}
            if cards_known and hole[p]:
                d['hs'] = round(eq_vs_random(hole[p], bstr, rng, nsamp=200), 3)
            if tocall <= 1e-9:
                # first-in style decision (no bet this street)
                if s == 1:
                    if pfa is None:
                        line = 'lead'
                    elif p == pfa:
                        line = 'cbet'
                    elif pfa in nlive_now and pfa not in acted:
                        line = 'donk'
                    else:
                        line = 'stab'
                else:
                    if prev_agg is not None:
                        if p == prev_agg:
                            line = 'barrel'
                        elif prev_agg in nlive_now and prev_agg not in acted:
                            line = 'donk'
                        else:
                            line = 'stab'
                    else:
                        line = 'delayed' if p == last_agg_any else 'probe'
                d.update(kind='first', line=line)
                if k == 'b':
                    b = add / pot if pot > 0 else 0
                    d['size'] = round(b, 3)
                    if cards_known and dead_all is not None:
                        opp = [q for q in nlive_now if q != p]
                        # equity share vs actual hands, equal contributions (pot-share of the pot after the bet)
                        cc = [0.0] * n
                        for q in opp + [p]:
                            cc[q] = 1.0
                        if s == 3:
                            d['beq'] = showdown_value(p, cc, opp + [p], hole, bstr, dead_all) / len(opp + [p])
                            bb5 = cards(bstr)
                            me = eval7(cards(hole[p]) + bb5)
                            d['behind'] = int(any(eval7(cards(hole[q]) + bb5) > me for q in opp))
                        else:
                            d['beq'] = showdown_value(p, cc, opp + [p], hole, bstr, dead_all, rng,
                                                      nsamp=120) / len(opp + [p])
                    cur = {'bettor': p, 'street': STREETS[s], 'nway': nway, 'pos': posc, 'ptype': ptype,
                           'spr': d['spr'], 'line': line, 'size': round(b, 3), 'pot': round(pot, 3),
                           'resp': [], 'need': len([q for q in others if stacks[q] > 1e-9]), 'raised': 0,
                           'tex': tex, 'hi': hi, 'pfa': int(p == pfa), 'beq': d.get('beq'),
                           'behind': d.get('behind'), 'hs': d.get('hs')}
                    events.append(cur)
            else:
                # facing a bet or a raise
                if cur is not None:
                    fl = cur['line'] if nr == 1 else ('xr' if cur['bettor'] in checked else 'raise')
                    fsize = cur['size']
                    fb = cur['bettor']
                else:
                    fl, fsize, fb = '?', 0.0, None
                d.update(kind='face', line=fl, size=fsize, bettor=fb, nr=nr, xd=int(p in checked))
                if cur is not None:
                    cur['resp'].append((p, k))
                if cards_known and dead_all is not None and want_ev:
                    d.update(face_ev(r, sa, j, contrib, nlive_now, s, bstr, dead_all, stacks, rng))
                if k == 'r':
                    if cur is not None:
                        cur['raised'] = 1
                    prior = pot + tocall
                    inc = (add - tocall) / prior if prior > 0 else 0
                    rsize = round(inc, 3)
                    cur = {'bettor': p, 'street': STREETS[s], 'nway': nway, 'pos': posc, 'ptype': ptype,
                           'spr': d['spr'], 'line': 'xr' if p in checked else 'raise', 'size': rsize,
                           'pot': round(pot + tocall, 3), 'resp': [],
                           'need': len([q for q in others if stacks[q] - 0 > 1e-9]), 'raised': 0,
                           'tex': tex, 'hi': hi, 'pfa': int(p == pfa), 'beq': None}
                    events.append(cur)
            decs.append(d)
            # state update
            if k in ('b', 'r'):
                street_agg = p
                last_agg_any = p
            if k == 'x':
                checked.add(p)
            if k == 'f':
                folded.add(p)
                nlive_now.discard(p)
            contrib[p] += add
            stacks[p] -= add
            acted.add(p)
        prev_agg = street_agg
    for e in events:
        e['allfold'] = int(len(e['resp']) > 0 and all(k == 'f' for _, k in e['resp']) and len(e['resp']) >= e['need'])
    return decs, events


def face_ev(r, sa, j, contrib, nlive_now, s, bstr, dead_all, stacks, rng):
    """Counterfactual value of calling minus folding at decision sa[j] (bb), against the actual hands, holding the
    other players' later actions on this street fixed. None if a later raise on the street makes it ambiguous."""
    i, a = sa[j]
    p, _, k, to, add, pot, tocall, stack, allin, nr = a
    hole = r['hole']
    n = r['n']
    if k == 'r':
        return {'evc': None, 'evx': None}
    later = sa[j + 1:]
    if any(x[1][2] == 'r' for x in later):
        return {'evc': None, 'evx': None}
    call = min(tocall, stack)
    c = list(contrib)
    c[p] += call
    live = set(nlive_now)
    for _, x in later:
        q = x[0]
        if q == p:
            continue
        if x[2] == 'f':
            live.discard(q)
        else:
            c[q] += x[4]
    live.add(p)
    live = sorted(live)
    if len(live) < 2:
        # everyone else folded later: calling wins the pot outright
        return {'evc': round(sum(c) - call, 4), 'evx': 'exact'}
    # chips behind after the street for live players
    behind = [st for st in (r['st'][q] - c[q] for q in live)]
    more_betting = s < 3 and sum(1 for x in behind if x > 1e-6) >= 2
    sv = showdown_value(p, c, live, hole, bstr, dead_all)
    return {'evc': round(sv - call, 4), 'evx': 'proxy' if more_betting else 'exact'}
