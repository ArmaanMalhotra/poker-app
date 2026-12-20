#!/usr/bin/env python3
"""H2 stage 2: elite-human deviations from near-equilibrium play (the Pluribus games), with cross-pool checks.

    H2_PARSED=<dir with h2_pluribus.pkl.gz, h2_handhq_high.json> python3 -I sim/priors/h2_deviations.py
Writes sim/priors/h2_deviations.json (aggregates only: no hands, no player ids) and prints the ranked tables used in
research/h2-human-deviations.md. About 2-4 min on one CPU (hand-level Poisson bootstrap, B = 200).

Groups: 'H' = the 13 human pros, 'P' = Pluribus. A bet event 'P>H' = Pluribus bet, humans responded.
Estimators (details and biases in the write-up):
  A  responder frequencies (fold/call/raise vs a bet) by spot class, humans vs Pluribus, raw and hand-strength
     adjusted (Pluribus's fold rate re-weighted to the humans' hand-strength mix, deciles of equity vs random).
  B  EV lost by call/fold decisions: per-decision counterfactual value of calling (evc, vs the actual cards), a
     cell model m(street, bettor group, HU/MW, size, strength decile) made monotone in strength (PAVA), and 2-fold
     cross-fitting (the rule is learned on one half of the hands and scored on the other) so noise cannot create
     loss. Loss = evc when the rule says call and the player folded, -evc when the rule says fold and they called.
  C  fold-equity margins of a zero-equity bluff: v = allfold * (1 + b) - b (pot units) per bet event.
  D  river bluff share (bettor behind an actual live hand) vs the indifference share b / (1 + 2b).
  E  bet frequency when no bet is faced, by line, humans vs Pluribus (raw and strength-adjusted).
  F  preflop frequencies (stats_lib definitions), humans vs Pluribus.
"""
import gzip
import json
import math
import os
import pickle
import random
import sys
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from h2_lib import size_bucket  # noqa: E402
from h2_extract import class_keys_face, class_keys_first, class_keys_event  # noqa: E402
from stats_lib import load, hand_events  # noqa: E402

PARSED = os.environ.get('H2_PARSED') or os.path.join(HERE, '..', 'data', 'parsed')
OUT = os.path.join(HERE, 'h2_deviations.json')
B = int(os.environ.get('H2_BOOT', '200'))
SEED = 20261127
NMIN = 30
NHANDS = 10000


# ---------------------------------------------------------------- small stats helpers
def wilson(k, n, z=1.96):
    if n == 0:
        return [None, None]
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [c - h, c + h]


def newcombe(k1, n1, k2, n2):
    """95% CI of p1 - p2 (Newcombe hybrid score)."""
    if not n1 or not n2:
        return [None, None]
    p1, p2 = k1 / n1, k2 / n2
    l1, u1 = wilson(k1, n1)
    l2, u2 = wilson(k2, n2)
    d = p1 - p2
    return [d - math.sqrt((p1 - l1) ** 2 + (u2 - p2) ** 2), d + math.sqrt((u1 - p1) ** 2 + (p2 - l2) ** 2)]


def poisson1(rng):
    L = math.exp(-1.0)
    k, p = 0, 1.0
    while True:
        p *= rng.random()
        if p < L:
            return k
        k += 1


def pct(xs, q):
    xs = sorted(x for x in xs if x is not None)
    if not xs:
        return None
    i = q * (len(xs) - 1)
    lo = int(math.floor(i))
    hi = min(lo + 1, len(xs) - 1)
    return xs[lo] + (xs[hi] - xs[lo]) * (i - lo)


def ci(xs):
    return [pct(xs, 0.025), pct(xs, 0.975)]


def ci_basic(pt, xs):
    """Basic (reverse-percentile) bootstrap interval; used for loss functionals, whose bootstrap distribution is
    shifted upward (a max-type statistic), so the percentile interval would not cover the point estimate."""
    lo, hi = pct(xs, 0.025), pct(xs, 0.975)
    if lo is None or pt is None:
        return [None, None]
    return [2 * pt - hi, 2 * pt - lo]


def r4(x):
    return None if x is None else round(x, 4)


def pava(vals, wts):
    """Weighted isotonic (non-decreasing) regression over bins; empty bins take the nearest fitted value."""
    pts = [(i, v, w) for i, (v, w) in enumerate(zip(vals, wts)) if w > 0]
    if not pts:
        return [None] * len(vals)
    blocks = []  # [value, weight, [indices]]
    for i, v, w in pts:
        blocks.append([v, w, [i]])
        while len(blocks) >= 2 and blocks[-2][0] > blocks[-1][0]:
            b2 = blocks.pop()
            b1 = blocks.pop()
            ww = b1[1] + b2[1]
            blocks.append([(b1[0] * b1[1] + b2[0] * b2[1]) / ww, ww, b1[2] + b2[2]])
    out = [None] * len(vals)
    for v, w, idx in blocks:
        for i in idx:
            out[i] = v
    last = next(x for x in out if x is not None)
    for i in range(len(out)):
        if out[i] is None:
            out[i] = last
        else:
            last = out[i]
    return out


# ---------------------------------------------------------------- load
def load_pluribus():
    with gzip.open(os.path.join(PARSED, 'h2_pluribus.pkl.gz'), 'rb') as f:
        return pickle.load(f)


def deciles(vals):
    xs = sorted(vals)
    return [xs[int(len(xs) * q / 10)] for q in range(1, 10)]


def binof(x, cuts):
    k = 0
    while k < len(cuts) and x >= cuts[k]:
        k += 1
    return k


def make_weights(nh, rng):
    W = []
    for _ in range(B):
        W.append([poisson1(rng) for _ in range(nh)])
    return W


# ---------------------------------------------------------------- A / E: frequency deviations
def freq_tables(recs, keyfn, succ, W, hsbin, adj_needed=True):
    """recs: decisions; keyfn(d) -> list of class keys; succ(d) -> 0/1. Returns {key: stats}."""
    cls = defaultdict(list)
    for d in recs:
        for k in keyfn(d):
            cls[k].append(d)
    out = {}
    for k, ds in cls.items():
        H = [d for d in ds if d['g'] == 'H']
        P = [d for d in ds if d['g'] == 'P']
        if len(H) < NMIN:
            continue
        kh = sum(succ(d) for d in H)
        kp = sum(succ(d) for d in P)
        st = {'nH': len(H), 'H': r4(kh / len(H)), 'H_ci': [r4(x) for x in wilson(kh, len(H))],
              'nP': len(P), 'P': r4(kp / len(P)) if P else None, 'P_ci': [r4(x) for x in wilson(kp, len(P))],
              'diff': r4(kh / len(H) - kp / len(P)) if P else None,
              'diff_ci': [r4(x) for x in newcombe(kh, len(H), kp, len(P))]}
        if adj_needed and len(P) >= 15:
            pt, boots = adj_diff(H, P, succ, W, hsbin)
            st['adj_diff'] = r4(pt)
            st['adj_diff_ci'] = [r4(x) for x in ci(boots)]
        # per-pro spread (how many of the pros sit on the same side of Pluribus's rate)
        if P:
            per = defaultdict(lambda: [0, 0])
            for d in H:
                per[d['who']][0] += 1
                per[d['who']][1] += succ(d)
            pr = [v[1] / v[0] for v in per.values() if v[0] >= 20]
            if pr:
                pp = kp / len(P)
                st['pros_n20'] = len(pr)
                st['pros_above_P'] = sum(1 for x in pr if x > pp)
                st['pros_range'] = [r4(min(pr)), r4(max(pr))]
        out[k] = st
    return out


def adj_diff(H, P, succ, W, hsbin):
    """Humans' rate minus Pluribus's rate re-weighted to the humans' strength-decile mix (bins where both act)."""
    def est(w):
        nh = defaultdict(float)
        kh = defaultdict(float)
        np_ = defaultdict(float)
        kp = defaultdict(float)
        for d in H:
            x = w[d['h']] if w else 1
            if x:
                b = hsbin(d)
                nh[b] += x
                kh[b] += x * succ(d)
        for d in P:
            x = w[d['h']] if w else 1
            if x:
                b = hsbin(d)
                np_[b] += x
                kp[b] += x * succ(d)
        tot = sum(nh[b] for b in nh if np_.get(b, 0) > 0)
        if tot <= 0:
            return None
        return sum(nh[b] / tot * (kh[b] / nh[b] - kp[b] / np_[b]) for b in nh if np_.get(b, 0) > 0)
    return est(None), [est(w) for w in W]


# ---------------------------------------------------------------- B: EV loss (cross-fitted)
def ev_loss(face, W, hsbin, rng):
    recs = [d for d in face if d.get('evc') is not None and d['act'] in ('f', 'c') and d.get('bg')]
    for d in recs:
        d['_cell'] = (d['street'], d['bg'], d['nway'], 'raise' if d['nr'] >= 2 else size_bucket(d['size']))
        d['_bin'] = hsbin(d)
    cells = sorted(set(d['_cell'] for d in recs))

    def fit(w, half, split):
        acc = {c: [[0.0, 0.0] for _ in range(10)] for c in cells}
        for d in recs:
            if split[d['h']] != half:
                continue
            x = w[d['h']] if w else 1
            if x:
                a = acc[d['_cell']][d['_bin']]
                a[0] += x
                a[1] += x * d['evc']
        m = {}
        for c, bins in acc.items():
            vals = [b[1] / b[0] if b[0] > 0 else 0.0 for b in bins]
            wts = [b[0] for b in bins]
            if sum(wts) <= 0:
                m[c] = None
            else:
                m[c] = pava(vals, wts)
        return m

    def losses(w, split):
        mA = fit(w, 0, split)
        mB = fit(w, 1, split)
        L = [0.0] * len(recs)
        for i, d in enumerate(recs):
            m = mB if split[d['h']] == 0 else mA
            mc = m.get(d['_cell'])
            if mc is None:
                continue
            best_call = mc[d['_bin']] > 0
            if best_call and d['act'] == 'f':
                L[i] = d['evc']
            elif not best_call and d['act'] == 'c':
                L[i] = -d['evc']
        return L

    # point estimate: mean over 20 random splits, unit weights
    S = 20
    Lpt = [0.0] * len(recs)
    for _ in range(S):
        split = [rng.randrange(2) for _ in range(NHANDS)]
        L = losses(None, split)
        for i in range(len(recs)):
            Lpt[i] += L[i] / S
    Lb = []
    for w in W:
        split = [rng.randrange(2) for _ in range(NHANDS)]
        Lb.append((w, losses(w, split)))
    return recs, Lpt, Lb


def ev_tables(recs, Lpt, Lb, keyfn):
    """Aggregate per class and decider/bettor pair. Units: bb per decision, and bb per 100 table hands."""
    cls = defaultdict(list)
    for i, d in enumerate(recs):
        for k in keyfn(d):
            cls[k].append(i)
    out = {}
    for k, idx in cls.items():
        st = {}
        for pair in ('H|P', 'H|H', 'P|H'):
            g, bg = pair.split('|')
            ii = [i for i in idx if recs[i]['g'] == g and recs[i]['bg'] == bg]
            if not ii:
                continue
            fo = [i for i in ii if recs[i]['act'] == 'f']
            tot = sum(Lpt[i] for i in ii)
            bt = []
            bf = []
            bpd = []
            for w, L in Lb:
                n = sum(w[recs[i]['h']] for i in ii)
                s = sum(w[recs[i]['h']] * L[i] for i in ii)
                sf = sum(w[recs[i]['h']] * L[i] for i in fo)
                bt.append(s / NHANDS * 100)
                bf.append(sf / NHANDS * 100)
                bpd.append(s / n if n else None)
            st[pair] = {'n': len(ii), 'fold': r4(len(fo) / len(ii)),
                        'loss_per_dec': r4(tot / len(ii)), 'loss_per_dec_ci': [r4(x) for x in ci_basic(tot / len(ii), bpd)],
                        'bb100_table': r4(tot / NHANDS * 100), 'bb100_table_ci': [r4(x) for x in ci_basic(tot / NHANDS * 100, bt)],
                        'overfold_bb100_table': r4(sum(Lpt[i] for i in fo) / NHANDS * 100),
                        'overfold_bb100_table_ci': [r4(x) for x in ci_basic(sum(Lpt[i] for i in fo) / NHANDS * 100, bf)]}
        # excess per decision: humans vs Pluribus facing the same (human) bettors
        hh = [i for i in idx if recs[i]['g'] == 'H' and recs[i]['bg'] == 'H']
        ph = [i for i in idx if recs[i]['g'] == 'P' and recs[i]['bg'] == 'H']
        if len(hh) >= NMIN and len(ph) >= 15:
            pt = sum(Lpt[i] for i in hh) / len(hh) - sum(Lpt[i] for i in ph) / len(ph)
            bx = []
            for w, L in Lb:
                n1 = sum(w[recs[i]['h']] for i in hh)
                n2 = sum(w[recs[i]['h']] for i in ph)
                if n1 and n2:
                    bx.append(sum(w[recs[i]['h']] * L[i] for i in hh) / n1 - sum(w[recs[i]['h']] * L[i] for i in ph) / n2)
            # decisions per 100 hands of one human seat (5 human seats x 10k hands)
            rate = len(hh) / (5 * NHANDS) * 100
            st['excess_per_dec'] = r4(pt)
            st['excess_per_dec_ci'] = [r4(x) for x in ci_basic(pt, bx)]
            st['human_decs_per100_seat'] = r4(rate)
            st['excess_bb100_seat'] = r4(pt * rate)
            st['excess_bb100_seat_ci'] = [r4(x * rate) for x in ci_basic(pt, bx)]
        if st:
            out[k] = st
    return out


# ---------------------------------------------------------------- C: fold-equity margins
def margins(events, W, first, keyfn):
    evs = [e for e in events if e['line'] not in ('xr', 'raise') and e['resp']]
    for e in evs:
        e['_v'] = e['allfold'] * (1 + e['size']) - e['size']
        e['_grp'] = e['g'] + '>' + ('H' if e['rg'] == 'H' else 'P' if e['rg'] == 'P' else 'HP')
    # opportunities (no bet faced) per 100 seat-hands for the class (street, nway, line)
    opp = defaultdict(int)
    for d in first:
        opp[(d['street'], d['nway'], d['line'])] += 1
    cls = defaultdict(list)
    for e in evs:
        for k in keyfn(e):
            cls[k].append(e)
    out = {}
    for k, es in cls.items():
        st = {}
        for grp in ('P>H', 'H>H', 'H>P'):
            g = [e for e in es if e['_grp'] == grp]
            if len(g) < 15:
                continue
            n = len(g)
            F = sum(e['allfold'] for e in g)
            bbar = sum(e['size'] for e in g) / n
            v = sum(e['_v'] for e in g) / n
            vbb = sum(e['_v'] * e['pot'] for e in g) / n
            bv = []
            bvb = []
            for w in W:
                ws = sum(w[e['h']] for e in g)
                if ws:
                    bv.append(sum(w[e['h']] * e['_v'] for e in g) / ws)
                    bvb.append(sum(w[e['h']] * e['_v'] * e['pot'] for e in g) / ws)
            st[grp] = {'n': n, 'allfold': r4(F / n), 'allfold_ci': [r4(x) for x in wilson(F, n)], 'mean_b': r4(bbar),
                       'mdf_fold': r4(bbar / (1 + bbar)), 'v_pot': r4(v), 'v_pot_ci': [r4(x) for x in ci(bv)],
                       'v_bb': r4(vbb), 'v_bb_ci': [r4(x) for x in ci(bvb)],
                       'mean_pot': r4(sum(e['pot'] for e in g) / n)}
        if 'P>H' in st and 'H>P' in st:
            a = [e for e in es if e['_grp'] == 'P>H']
            c = [e for e in es if e['_grp'] == 'H>P']
            bx = []
            for w in W:
                wa = sum(w[e['h']] for e in a)
                wc = sum(w[e['h']] for e in c)
                if wa and wc:
                    bx.append(sum(w[e['h']] * e['_v'] for e in a) / wa - sum(w[e['h']] * e['_v'] for e in c) / wc)
            st['dv_PH_minus_HP'] = r4(st['P>H']['v_pot'] - st['H>P']['v_pot'])
            st['dv_ci'] = [r4(x) for x in ci(bx)]
        if 'H>H' in st and 'H>P' in st:
            a = [e for e in es if e['_grp'] == 'H>H']
            c = [e for e in es if e['_grp'] == 'H>P']
            bx = []
            for w in W:
                wa = sum(w[e['h']] for e in a)
                wc = sum(w[e['h']] for e in c)
                if wa and wc:
                    bx.append(sum(w[e['h']] * e['_v'] for e in a) / wa - sum(w[e['h']] * e['_v'] for e in c) / wc)
            st['dv_HH_minus_HP'] = r4(st['H>H']['v_pot'] - st['H>P']['v_pot'])
            st['dv_HH_ci'] = [r4(x) for x in ci(bx)]
        s, w_, ln = k[0], k[1], k[2]
        if ln != 'any':
            st['opps_per100_seat'] = r4(opp[(s, w_, ln)] / (6 * NHANDS) * 100)
        if st:
            out[k] = st
    return out


# ---------------------------------------------------------------- D: river bluff share
def bluff_share(first, W):
    out = {}
    bets = [d for d in first if d['street'] == 'river' and d['act'] == 'b' and d.get('behind') is not None]
    keys = defaultdict(list)
    for d in bets:
        for k in [(d['nway'], 'any'), (d['nway'], size_bucket(d['size'])), ('all', 'any'), ('all', size_bucket(d['size']))]:
            keys[k].append(d)
    for k, ds in keys.items():
        st = {}
        for g in ('H', 'P'):
            x = [d for d in ds if d['g'] == g]
            if len(x) < 15:
                continue
            kb = sum(d['behind'] for d in x)
            bbar = sum(d['size'] for d in x) / len(x)
            beta = kb / len(x)
            star = bbar / (1 + 2 * bbar)
            st[g] = {'n': len(x), 'bluff_share': r4(beta), 'ci': [r4(y) for y in wilson(kb, len(x))],
                     'mean_b': r4(bbar), 'indiff_share': r4(star),
                     'callgain_pot': r4(beta * (1 + 2 * bbar) - bbar)}
        if 'H' in st and 'P' in st:
            st['diff_ci'] = [r4(y) for y in newcombe(int(round(st['H']['bluff_share'] * st['H']['n'])), st['H']['n'],
                                                      int(round(st['P']['bluff_share'] * st['P']['n'])), st['P']['n'])]
        out[k] = st
    # flop/turn 'air' share (HU, bettor equity < 25% vs the actual hand)
    for s in ('flop', 'turn'):
        for g in ('H', 'P'):
            x = [d for d in first if d['street'] == s and d['act'] == 'b' and d['nway'] == 'HU' and d.get('beq') is not None]
            x = [d for d in x if d['g'] == g]
            if x:
                ka = sum(1 for d in x if d['beq'] < 0.25)
                out[('air_' + s, g)] = {'n': len(x), 'air_share': r4(ka / len(x)), 'ci': [r4(y) for y in wilson(ka, len(x))]}
    return out


def bluffcatch_ev(recs, Lpt):
    """Mean counterfactual value of calling (bb and pot units) for river HU bluff-catchers (equity vs random 0.5-0.9),
    facing human vs Pluribus bets, by size."""
    out = {}
    for bg in ('H', 'P'):
        for sz in ('any', '<0.4', '0.4-0.7', '0.7-1.1', '>1.1'):
            x = [d for d in recs if d['street'] == 'river' and d['nway'] == 'HU' and d['bg'] == bg and d['nr'] == 1
                 and d['evx'] == 'exact' and 0.5 <= d['hs'] < 0.9 and (sz == 'any' or size_bucket(d['size']) == sz)]
            if len(x) < 15:
                continue
            v = [d['evc'] / d['pot'] for d in x]  # pot incl. the bet
            m = sum(v) / len(v)
            sd = math.sqrt(sum((y - m) ** 2 for y in v) / max(1, len(v) - 1))
            out[(bg, sz)] = {'n': len(x), 'evc_pot': r4(m), 'ci': [r4(m - 1.96 * sd / math.sqrt(len(v))),
                                                                   r4(m + 1.96 * sd / math.sqrt(len(v)))],
                             'call_rate': r4(sum(1 for d in x if d['act'] == 'c') / len(x))}
    return out


# ---------------------------------------------------------------- R: river EV (range-smoothed, exact showdown)
class Pool:
    """Weighted empirical distribution of equity-vs-random values (bootstrap weights by hand)."""
    def __init__(self, items, w=None, skip=None):
        xs = []
        for h, x in items:
            c = (w[h] if w else 1)
            if skip is not None and (h, x) == skip:
                c -= 1
            if c > 0:
                xs.append((x, c))
        xs.sort()
        self.v = [x for x, _ in xs]
        self.cw = []
        t = 0.0
        for _, c in xs:
            t += c
            self.cw.append(t)
        self.tot = t

    def beat(self, x):
        """P(pool value < x) + 1/2 P(equal)."""
        import bisect
        if self.tot <= 0:
            return None
        lo = bisect.bisect_left(self.v, x)
        hi = bisect.bisect_right(self.v, x)
        below = self.cw[lo - 1] if lo > 0 else 0.0
        eq = (self.cw[hi - 1] if hi > 0 else 0.0) - below
        return (below + 0.5 * eq) / self.tot


def river_models(D):
    """Indices for the river analyses: HU river first-in bets by group/size, face decisions, check-to-IP decisions."""
    byhand = defaultdict(list)
    for d in D:
        if d['street'] == 'river' and d['nway'] == 'HU':
            byhand[d['h']].append(d)
    bets = defaultdict(list)       # (g, size bucket) -> [(h, hs)] river HU first-in bets
    for d in D:
        if d['street'] == 'river' and d['nway'] == 'HU' and d['kind'] == 'first' and d['act'] == 'b':
            bets[(d['g'], size_bucket(d['size']))].append((d['h'], d['hs']))
    face = []
    for d in D:
        if (d['street'] == 'river' and d['nway'] == 'HU' and d['kind'] == 'face' and d['nr'] == 1
                and d['act'] in ('f', 'c') and d.get('bg') and d['line'] not in ('xr', 'raise')):
            # the bettor's own record (for leave-one-out)
            bd = [x for x in byhand[d['h']] if x['p'] == d['bettor'] and x['kind'] == 'first' and x['act'] == 'b']
            d['_bhs'] = bd[0]['hs'] if bd else None
            face.append(d)
    return bets, face, byhand


def river_responder(D, W):
    bets, face, _ = river_models(D)

    def deltas():
        """Point estimate with a leave-one-out pool (the actual bettor's own hand is excluded)."""
        pools = {}
        out = []
        for d in face:
            key = (d['bg'], size_bucket(d['size']))
            items = bets.get(key, [])
            if d['_bhs'] is not None:
                pl = Pool(items, None, (d['h'], d['_bhs']))
            else:
                pl = pools.setdefault(key, Pool(items))
            q = pl.beat(d['hs'])
            out.append(None if q is None else q * (d['pot'] + d['tc']) - d['tc'])
        return out

    # leave-one-out pools are per decision; to keep it cheap the bootstrap reuses one pool per key (no LOO)
    def deltas_fast(w):
        pools = {k: Pool(v, w) for k, v in bets.items()}
        out = []
        for d in face:
            pl = pools.get((d['bg'], size_bucket(d['size'])))
            q = pl.beat(d['hs']) if pl else None
            out.append(None if q is None else q * (d['pot'] + d['tc']) - d['tc'])
        return out

    raw_pt = deltas()
    raw_bs = [deltas_fast(w) for w in W]

    def calibrate(raw, w, split):
        """Map the smoothed value to E[exact evc | smoothed, strength] in pot units: 5 strength quintiles x 5 quantile
        bins of the smoothed value, monotone (PAVA) in the smoothed value within each quintile; fitted on the other
        half of the hands (cross-fitting), so the exact evc of a decision never calibrates itself."""
        z = [None if r is None else r / (d['pot'] + d['tc']) for r, d in zip(raw, face)]
        hq = sorted(d['hs'] for d in face)
        hcuts = [hq[int(len(hq) * q / 5)] for q in range(1, 5)]
        zcuts = {}
        for k in range(5):
            zs = sorted(x for x, d in zip(z, face) if x is not None and binof(d['hs'], hcuts) == k)
            zcuts[k] = [zs[int(len(zs) * q / 5)] for q in range(1, 5)] if zs else []
        fits = {}
        for half in (0, 1):
            acc = defaultdict(lambda: [[0.0, 0.0] for _ in range(5)])
            for x, d in zip(z, face):
                if x is None or d.get('evc') is None or split[d['h']] != half:
                    continue
                c = w[d['h']] if w else 1
                if c:
                    k = binof(d['hs'], hcuts)
                    b = binof(x, zcuts[k])
                    acc[k][b][0] += c
                    acc[k][b][1] += c * d['evc'] / (d['pot'] + d['tc'])
            fits[half] = {k: pava([a[1] / a[0] if a[0] else 0.0 for a in v], [a[0] for a in v]) for k, v in acc.items()}
        out = []
        for x, d in zip(z, face):
            if x is None:
                out.append(None)
                continue
            k = binof(d['hs'], hcuts)
            f = fits[1 - split[d['h']]].get(k)
            if not f or f[0] is None:
                out.append(None)
                continue
            out.append(f[binof(x, zcuts[k])] * (d['pot'] + d['tc']))
        return out

    crng = random.Random(SEED + 7)
    pt = [0.0] * len(face)
    S = 10
    for _ in range(S):
        split = [crng.randrange(2) for _ in range(NHANDS)]
        c = calibrate(raw_pt, None, split)
        pt = [a + (b if b is not None else 0.0) / S for a, b in zip(pt, c)]
    pt = [None if r is None else v for r, v in zip(raw_pt, pt)]
    bs = []
    for w, rb in zip(W, raw_bs):
        split = [crng.randrange(2) for _ in range(NHANDS)]
        bs.append(calibrate(rb, w, split))

    def loss(dl, d):
        if dl is None:
            return 0.0, 0.0
        if dl > 0 and d['act'] == 'f':
            return dl, 0.0
        if dl < 0 and d['act'] == 'c':
            return 0.0, -dl
        return 0.0, 0.0

    # validation: smoothed vs exact counterfactual, by strength decile
    val = defaultdict(lambda: [0, 0.0, 0.0])
    for d, dl, rw in zip(face, pt, raw_pt):
        if dl is None or d.get('evc') is None:
            continue
        b = min(9, int(d['hs'] * 10))
        v = val[b]
        v[0] += 1
        v[1] += rw
        v[2] += d['evc']
        v.append(dl)
    validation = {str(b): {'n': v[0], 'smoothed_raw_mean_bb': r4(v[1] / v[0]), 'calibrated_mean_bb': r4(sum(v[3:]) / v[0]),
                           'exact_mean_bb': r4(v[2] / v[0])} for b, v in sorted(val.items())}

    def keys(d):
        sz = size_bucket(d['size'])
        return [('any', 'any'), ('size', sz), ('line', d['line']), ('pos', d['pos']), ('line_size', d['line'] + ':' + sz),
                ('spr', 'spr<=5' if d['spr'] in ('<=2', '2-5') else 'spr>5')]

    cls = defaultdict(list)
    for i, d in enumerate(face):
        for k in keys(d):
            cls[k].append(i)
    out = {}
    for k, idx in cls.items():
        st = {}
        for pair in ('H|P', 'H|H', 'P|H'):
            g, bg = pair.split('|')
            ii = [i for i in idx if face[i]['g'] == g and face[i]['bg'] == bg]
            if len(ii) < 15:
                continue
            of = sum(loss(pt[i], face[i])[0] for i in ii)
            oc = sum(loss(pt[i], face[i])[1] for i in ii)
            b_of, b_oc, b_pd = [], [], []
            for w, dl in zip(W, bs):
                n = sum(w[face[i]['h']] for i in ii)
                lo = [loss(dl[i], face[i]) for i in ii]
                a = sum(w[face[i]['h']] * x[0] for i, x in zip(ii, lo))
                c = sum(w[face[i]['h']] * x[1] for i, x in zip(ii, lo))
                b_of.append(a / NHANDS * 100)
                b_oc.append(c / NHANDS * 100)
                b_pd.append((a + c) / n if n else None)
            st[pair] = {'n': len(ii), 'fold': r4(sum(1 for i in ii if face[i]['act'] == 'f') / len(ii)),
                        'loss_per_dec': r4((of + oc) / len(ii)), 'loss_per_dec_ci': [r4(x) for x in ci_basic((of + oc) / len(ii), b_pd)],
                        'overfold_bb100_table': r4(of / NHANDS * 100), 'overfold_ci': [r4(x) for x in ci_basic(of / NHANDS * 100, b_of)],
                        'overcall_bb100_table': r4(oc / NHANDS * 100), 'overcall_ci': [r4(x) for x in ci_basic(oc / NHANDS * 100, b_oc)]}
        if 'H|H' in st and 'P|H' in st:
            hh = [i for i in idx if face[i]['g'] == 'H' and face[i]['bg'] == 'H']
            ph = [i for i in idx if face[i]['g'] == 'P' and face[i]['bg'] == 'H']
            bx = []
            for w, dl in zip(W, bs):
                n1 = sum(w[face[i]['h']] for i in hh)
                n2 = sum(w[face[i]['h']] for i in ph)
                if n1 and n2:
                    a = sum(w[face[i]['h']] * sum(loss(dl[i], face[i])) for i in hh) / n1
                    c = sum(w[face[i]['h']] * sum(loss(dl[i], face[i])) for i in ph) / n2
                    bx.append(a - c)
            ex = st['H|H']['loss_per_dec'] - st['P|H']['loss_per_dec']
            rate = len(hh) / (5 * NHANDS) * 100
            st['excess_per_dec'] = r4(ex)
            st['excess_per_dec_ci'] = [r4(x) for x in ci_basic(ex, bx)]
            st['excess_bb100_seat'] = r4(ex * rate)
            st['excess_bb100_seat_ci'] = [r4(x * rate) for x in ci_basic(ex, bx)]
        if st:
            out[k] = st
    return out, validation


def river_ip_bettor(D, W, rng):
    """IP river decision after the OOP opponent checked (HU; check = showdown). Value of check vs bet sizes against
    the OOP player's empirical response (fold rate and calling hands by size bucket, after having checked) and its
    checking range. Cross-fitted: the best action is chosen with a model fitted on the other half of the hands.
    'H vs P' = human IP vs Pluribus OOP (EV lost vs near-equilibrium play); 'P vs H' = Pluribus IP vs humans (the
    exploit headroom a best response to the humans would add over Pluribus)."""
    _, _, byhand = river_models(D)
    SZ = ['<0.4', '0.4-0.7', '0.7-1.1', '>1.1']
    BREP = {'<0.4': 0.3, '0.4-0.7': 0.5, '0.7-1.1': 0.85, '>1.1': 1.75}
    dec = []      # IP decisions after a check
    resp = []     # OOP face decisions after checking (the response model): (g, h, size bucket, act, hs)
    chk = []      # OOP checks (the checking range): (g, h, hs)
    for h, ds in byhand.items():
        for d in ds:
            if d['kind'] == 'first' and d['pos'] == 'OOP' and d['act'] == 'x':
                chk.append((d['g'], h, d['hs']))
                # the IP decision right after
                ip = [x for x in ds if x['kind'] == 'first' and x['pos'] == 'IP']
                if ip:
                    dec.append((ip[0], d['g']))
            if d['kind'] == 'face' and d['pos'] == 'OOP' and d.get('xd') and d['nr'] == 1 and d['line'] not in ('xr', 'raise'):
                resp.append((d['g'], h, size_bucket(d['size']), d['act'], d['hs']))

    def model(g, w, half, split):
        """Response model of OOP group g: per size bucket fold rate and calling pool; checking pool."""
        def ok(h):
            return (split is None or split[h] == half) and (w is None or w[h] > 0)
        def wt(h):
            return w[h] if w else 1
        M = {}
        for sz in SZ:
            rs = [(h, a, x) for gg, h, s_, a, x in resp if gg == g and s_ == sz and ok(h)]
            n = sum(wt(h) for h, _, _ in rs)
            if n < 15:  # too few (weighted) responses in this half to model this size
                M[sz] = None
                continue
            nf = sum(wt(h) for h, a, _ in rs if a == 'f')
            M[sz] = (nf / n, Pool([(h, x) for h, a, x in rs if a != 'f'], w))
        X = Pool([(h, x) for gg, h, x in chk if gg == g and ok(h)], w)
        return M, X

    def evs(d, M, X):
        pot = d['pot']
        qx = X.beat(d['hs'])
        e = {'x': qx * pot if qx is not None else None}
        for sz in SZ:
            m = M.get(sz)
            if not m or m[1].tot <= 0:
                continue
            f, C = m
            Bv = BREP[sz] * pot
            e[sz] = f * pot + (1 - f) * (C.beat(d['hs']) * (pot + 2 * Bv) - Bv)
        return e

    def chosen(d):
        return 'x' if d['act'] == 'x' else size_bucket(d.get('size', 0.5))

    def run(w, split_seed):
        rr = random.Random(split_seed)
        split = [rr.randrange(2) for _ in range(NHANDS)]
        models = {(g, half): model(g, w, half, split) for g in ('H', 'P') for half in (0, 1)}
        res = []
        for d, og in dec:
            if d['g'] == og:
                res.append(None)
                continue
            fitM, fitX = models[(og, 1 - split[d['h']])]
            evM, evX = models[(og, split[d['h']])]
            e_fit = evs(d, fitM, fitX)
            e_ev = evs(d, evM, evX)
            cands = [a for a in e_fit if e_fit[a] is not None and e_ev.get(a) is not None]
            c = chosen(d)
            if not cands or c not in cands:
                res.append(None)
                continue
            best = max(cands, key=lambda a: e_fit[a])
            res.append((e_ev[best] - e_ev[c], best, c))
        return res

    pts = [run(None, SEED + k) for k in range(10)]
    bs = [run(w, SEED + 1000 + k) for k, w in enumerate(W)]
    labels = []
    for d, og in dec:
        labels.append(None if d['g'] == og else (d['g'] + ' vs ' + og))

    def cat(d, r):
        if r is None:
            return None
        loss, best, c = r
        if c == 'x' and best != 'x':
            return 'missed_bluff' if d['hs'] < 0.5 else 'missed_value'
        if c != 'x' and best == 'x':
            return 'bad_bet_weak' if d['hs'] < 0.5 else 'bad_bet_strong'
        if c != best:
            return 'wrong_size'
        return 'ok'

    out = {}
    for lab in ('H vs P', 'P vs H'):
        idx = [i for i, l in enumerate(labels) if l == lab]
        if not idx:
            continue
        st = {'n': len(idx), 'bet_rate': r4(sum(1 for i in idx if dec[i][0]['act'] == 'b') / len(idx))}
        tot = defaultdict(float)
        for res in pts:
            for i in idx:
                r = res[i]
                if r is None:
                    continue
                tot['all'] += r[0] / len(pts)
                tot[cat(dec[i][0], r)] += r[0] / len(pts)
        bt = defaultdict(list)
        for w, res in zip(W, bs):
            acc = defaultdict(float)
            n = 0
            for i in idx:
                r = res[i]
                if r is None:
                    continue
                x = w[dec[i][0]['h']]
                n += x
                acc['all'] += x * r[0]
                acc[cat(dec[i][0], r)] += x * r[0]
            for kk in ('all', 'missed_bluff', 'missed_value', 'bad_bet_weak', 'bad_bet_strong', 'wrong_size'):
                bt[kk].append(acc[kk] / NHANDS * 100)
            bt['per_dec'].append(acc['all'] / n if n else None)
        for kk in ('all', 'missed_bluff', 'missed_value', 'bad_bet_weak', 'bad_bet_strong', 'wrong_size'):
            st[kk + '_bb100_table'] = r4(tot[kk] / NHANDS * 100)
            st[kk + '_ci'] = [r4(x) for x in ci_basic(tot[kk] / NHANDS * 100, bt[kk])]
        st['loss_per_dec'] = r4(tot['all'] / len(idx))
        st['loss_per_dec_ci'] = [r4(x) for x in ci_basic(tot['all'] / len(idx), bt['per_dec'])]
        out[lab] = st
    # the response models themselves (fold rate after checking, by size; full data)
    for g in ('H', 'P'):
        M, X = model(g, None, 0, None)
        out['resp_' + g] = {sz: (None if M[sz] is None else {'fold': r4(M[sz][0]),
                                                             'n': sum(1 for gg, h, s_, a, x in resp if gg == g and s_ == sz)})
                            for sz in SZ}
    return out


def realization(face):
    """Flop/turn proxy bias: for decisions where the player actually called, realised value of the call
    (net result + chips already committed) minus the equity proxy evc. Positive = the proxy understates calls."""
    out = {}
    for s in ('flop', 'turn', 'river'):
        for pos in ('OOP', 'IP', 'MID', 'any'):
            x = [d for d in face if d['street'] == s and d['act'] == 'c' and d.get('evc') is not None and d.get('net') is not None
                 and (pos == 'any' or d['pos'] == pos)]
            if len(x) < 30:
                continue
            diff = [d['net'] + d['cb'] - d['evc'] for d in x]
            m = sum(diff) / len(diff)
            sd = math.sqrt(sum((y - m) ** 2 for y in diff) / (len(diff) - 1))
            pr = sum(d['evc'] for d in x) / len(x)
            out[(s, pos)] = {'n': len(x), 'realised_minus_proxy_bb': r4(m), 'ci': [r4(m - 1.96 * sd / math.sqrt(len(x))),
                                                                              r4(m + 1.96 * sd / math.sqrt(len(x)))],
                             'mean_proxy_bb': r4(pr)}
    return out


# ---------------------------------------------------------------- F: preflop
def preflop():
    names = ['rfi', 'open_limp', 'threebet', 'call_open', 'fold_open', 'fold_to_3bet', 'call_3bet', 'fourbet']
    c = defaultdict(lambda: [0, 0])
    for r in load(os.path.join(PARSED, 'pluribus.jsonl.gz')):
        pi = r['pl'].index('Pluribus')
        for p, stat, v, info in hand_events(r):
            if stat in names:
                g = 'P' if p == pi else 'H'
                for k in [(stat, 'all'), (stat, info['pos'])]:
                    c[(g,) + k][0] += 1
                    c[(g,) + k][1] += v
    out = {}
    for (g, stat, pos), (n, k) in c.items():
        if g != 'H':
            continue
        n2, k2 = c.get(('P', stat, pos), [0, 0])
        out[(stat, pos)] = {'nH': n, 'H': r4(k / n), 'nP': n2, 'P': r4(k2 / n2) if n2 else None,
                            'diff_ci': [r4(x) for x in newcombe(k, n, k2, n2)]}
    return out


# ---------------------------------------------------------------- HandHQ cross-check
def handhq(face_pl, margin_pl):
    fn = os.path.join(PARSED, 'h2_handhq_high.json')
    if not os.path.exists(fn):
        return None
    hq = json.load(open(fn))
    out = {'hands_3to6': hq['hands_3to6'], 'n_regs': hq['n_regs'], 'reg_min_hands': hq['reg_min_hands'], 'face': {}, 'events': {},
           'first': {}, 'river_called_lost': {}}
    for pool in ('all', 'reg'):
        for key, (n, f, c, r) in hq['face'].items():
            p, *k = key.split('|')
            if p != pool or n < NMIN:
                continue
            out['face'].setdefault('|'.join(k), {})[pool] = {'n': n, 'fold': r4(f / n), 'ci': [r4(x) for x in wilson(f, n)],
                                                            'raise': r4(r / n)}
        for key, (n, F, sb, sv) in hq['events'].items():
            p, *k = key.split('|')
            if p != pool or n < NMIN:
                continue
            out['events'].setdefault('|'.join(k), {})[pool] = {'n': n, 'allfold': r4(F / n), 'ci': [r4(x) for x in wilson(F, n)],
                                                              'mean_b': r4(sb / n), 'v_pot': r4(sv / n)}
        for key, (n, b) in hq['first'].items():
            p, *k = key.split('|')
            if p != pool or n < NMIN:
                continue
            out['first'].setdefault('|'.join(k), {})[pool] = {'n': n, 'bet': r4(b / n), 'ci': [r4(x) for x in wilson(b, n)]}
        for key, (n, l) in hq['river_called_lost'].items():
            p, *k = key.split('|')
            if p != pool or n < NMIN:
                continue
            out['river_called_lost'].setdefault('|'.join(k), {})[pool] = {'n': n, 'lost': r4(l / n), 'ci': [r4(x) for x in wilson(l, n)]}
    return out


# ---------------------------------------------------------------- main
def jkey(d):
    return {'|'.join(k) if isinstance(k, tuple) else k: v for k, v in d.items()}


def main():
    rng = random.Random(SEED)
    data = load_pluribus()
    D = data['decisions']
    E = data['events']
    face = [d for d in D if d['kind'] == 'face' and d['act'] in ('f', 'c', 'r')]
    first = [d for d in D if d['kind'] == 'first']
    cuts = {s: deciles([d['hs'] for d in D if d['street'] == s and 'hs' in d]) for s in ('flop', 'turn', 'river')}

    def hsbin(d):
        return binof(d['hs'], cuts[d['street']])

    sys.stderr.write('weights\n')
    W = make_weights(NHANDS, rng)

    def fk(d):
        sz = 'raise' if d['nr'] >= 2 else size_bucket(d['size'])
        return class_keys_face(d, sz)

    sys.stderr.write('A\n')
    faceH = [d for d in face if d.get('bg') == 'H']  # same bettor population (human bettors) for both groups
    A_fold = freq_tables(faceH, fk, lambda d: int(d['act'] == 'f'), W, hsbin)
    A_fold_all = freq_tables(face, fk, lambda d: int(d['act'] == 'f'), W, hsbin, adj_needed=False)
    A_raise = freq_tables(faceH, fk, lambda d: int(d['act'] == 'r'), W, hsbin, adj_needed=False)
    # humans facing Pluribus bets only (bettor is near-equilibrium)
    faceP = [d for d in face if d.get('bg') == 'P' or d['g'] == 'P']
    A_fold_vsP = freq_tables([d for d in faceP if d.get('bg') == 'P'] + [d for d in face if d['g'] == 'P'], fk,
                             lambda d: int(d['act'] == 'f'), W, hsbin)
    sys.stderr.write('E\n')
    E_bet = freq_tables(first, class_keys_first, lambda d: int(d['act'] == 'b'), W, hsbin)
    sys.stderr.write('B\n')
    recs, Lpt, Lb = ev_loss(face, W, hsbin, rng)
    B_loss = ev_tables(recs, Lpt, Lb, lambda d: fk(d) + [('ALL', 'ALL', 'any', 'any'), (d['street'], 'ALL', 'any', 'any')])
    sys.stderr.write('C\n')
    C_marg = margins(E, W, first, class_keys_event)
    sys.stderr.write('D\n')
    D_bluff = bluff_share(first, W)
    D_catch = bluffcatch_ev(recs, Lpt)
    sys.stderr.write('R\n')
    R_resp, R_val = river_responder(D, W)
    R_ip = river_ip_bettor(D, W, rng)
    R_real = realization(face)
    sys.stderr.write('F\n')
    F_pre = preflop()
    HQ = handhq(A_fold, C_marg)
    # proxy diagnostics: how many evc are exact vs proxy, by street
    diag = defaultdict(lambda: [0, 0])
    for d in recs:
        diag[d['street']][0 if d['evx'] == 'exact' else 1] += 1
    nface = defaultdict(int)
    for d in face:
        nface[(d['street'], d['g'])] += 1
    out = {
        'meta': {'source': 'Pluribus games (Brown & Sandholm 2019) via PHH (Kim 2025, CC BY 4.0); HandHQ 2009 600/1000NL',
                 'hands': data['hands'], 'boot': B, 'seed': SEED, 'nmin': NMIN,
                 'evc_exact_vs_proxy_by_street': dict(diag), 'face_decisions': jkey(dict(nface)),
                 'hs_decile_cuts': cuts,
                 'units': 'v_pot / evc_pot: pot units; *_bb: big blinds; bb100_table: bb per 100 hands of the table '
                          '(= of the Pluribus seat); bb100_seat: per 100 hands of one human seat'},
        'R_river_responder': jkey(R_resp), 'R_river_smoothing_check': R_val, 'R_river_ip_bettor': R_ip,
        'R_proxy_realisation': jkey(R_real), 'A_fold_vs_bet_allbettors': jkey(A_fold_all),
        'A_fold_vs_bet': jkey(A_fold), 'A_raise_vs_bet': jkey(A_raise), 'A_fold_vs_pluribus_bets': jkey(A_fold_vsP),
        'B_ev_loss': jkey(B_loss), 'C_bluff_margins': jkey(C_marg), 'D_river_bluff_share': jkey(D_bluff),
        'D_bluffcatch_evc': jkey(D_catch), 'E_bet_first_in': jkey(E_bet), 'F_preflop': jkey(F_pre), 'handhq_high': HQ,
    }
    with open(OUT, 'w') as f:
        json.dump(out, f, separators=(',', ':'))
    print('wrote', OUT, os.path.getsize(OUT), 'bytes')


if __name__ == '__main__':
    main()
