#!/usr/bin/env python3
"""Phase 2a population priors from HandHQ 2009 hands (PHH dataset).

    sim/bench/.venv/bin/python -I sim/priors/population_priors.py

Per-player stat counts on short-handed tables (3-6 players dealt), players with
>= MIN_HANDS hands; Beta-binomial MLE per stat (so per-player sampling noise is
not mistaken for between-player spread); k-means archetypes with per-cluster
Beta fits. Writes sim/priors/population_priors.json (fitted parameters only:
no hand data, no player ids) and prints a summary for research/phase2_priors.md.
"""
import itertools
import json
import math
import os
import random
import sys
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from stats_lib import load, hand_events  # noqa: E402

PARSED = os.path.join(HERE, '..', 'data', 'parsed')
OUT = os.path.join(HERE, 'population_priors.json')
MIN_HANDS = 50          # Beta fits (beta-binomial handles per-player noise)
MIN_HANDS_CLUSTER = 150  # archetype clustering needs steadier per-player estimates
TABLE_N = (3, 6)

STATS = ['vpip', 'pfr', 'rfi', 'open_limp', 'threebet', 'call_open', 'fold_to_3bet', 'fourbet',
         'cbet_flop', 'cbet_turn', 'cbet_river',
         'fold_to_cbet_flop', 'fold_to_cbet_turn', 'fold_to_cbet_river', 'raise_cbet_flop',
         'xr_flop', 'xr_turn', 'river_bet', 'river_bet_sd_lost', 'calldown',
         'fold_to_overbet', 'fold_vs_bet_river', 'wtsd', 'wsd']
CLUSTER_FEATS = ['vpip', 'pfr', 'threebet', 'open_limp', 'fold_to_cbet_flop', 'wtsd',
                 'bet_first_in_flop']
PROTOTYPES = {  # rough archetype prototypes in raw-stat space (for naming clusters only)
    'nit':     {'vpip': .14, 'pfr': .10, 'threebet': .03, 'open_limp': .02, 'fold_to_cbet_flop': .58, 'wtsd': .23, 'bet_first_in_flop': .30},
    'TAG':     {'vpip': .20, 'pfr': .16, 'threebet': .05, 'open_limp': .01, 'fold_to_cbet_flop': .50, 'wtsd': .25, 'bet_first_in_flop': .40},
    'LAG':     {'vpip': .28, 'pfr': .22, 'threebet': .09, 'open_limp': .01, 'fold_to_cbet_flop': .45, 'wtsd': .26, 'bet_first_in_flop': .50},
    'station': {'vpip': .40, 'pfr': .08, 'threebet': .02, 'open_limp': .35, 'fold_to_cbet_flop': .40, 'wtsd': .32, 'bet_first_in_flop': .28},
    'maniac':  {'vpip': .45, 'pfr': .30, 'threebet': .12, 'open_limp': .05, 'fold_to_cbet_flop': .40, 'wtsd': .30, 'bet_first_in_flop': .60},
}


# ---------------------------------------------------------------- fitting
def lbeta(a, b):
    return math.lgamma(a) + math.lgamma(b) - math.lgamma(a + b)


def bb_negll(params, data):
    m = 1 / (1 + math.exp(-params[0]))
    kap = math.exp(params[1])
    a, b = m * kap, (1 - m) * kap
    s = 0.0
    base = lbeta(a, b)
    for k, n in data:
        s += lbeta(k + a, n - k + b) - base
    return -s


def nelder_mead(f, x0, step=0.5, iters=300):
    pts = [list(x0)] + [[x0[j] + (step if j == i else 0) for j in range(len(x0))] for i in range(len(x0))]
    vals = [f(p) for p in pts]
    for _ in range(iters):
        order = sorted(range(len(pts)), key=lambda i: vals[i])
        pts = [pts[i] for i in order]
        vals = [vals[i] for i in order]
        c = [sum(p[j] for p in pts[:-1]) / (len(pts) - 1) for j in range(len(x0))]
        xr = [c[j] + (c[j] - pts[-1][j]) for j in range(len(x0))]
        fr = f(xr)
        if fr < vals[0]:
            xe = [c[j] + 2 * (c[j] - pts[-1][j]) for j in range(len(x0))]
            fe = f(xe)
            pts[-1], vals[-1] = (xe, fe) if fe < fr else (xr, fr)
        elif fr < vals[-2]:
            pts[-1], vals[-1] = xr, fr
        else:
            xc = [c[j] + 0.5 * (pts[-1][j] - c[j]) for j in range(len(x0))]
            fc = f(xc)
            if fc < vals[-1]:
                pts[-1], vals[-1] = xc, fc
            else:
                for i in range(1, len(pts)):
                    pts[i] = [pts[0][j] + 0.5 * (pts[i][j] - pts[0][j]) for j in range(len(x0))]
                    vals[i] = f(pts[i])
        if abs(vals[-1] - vals[0]) < 1e-7:
            break
    return pts[0]


def fit_beta(data):
    """Beta-binomial MLE. data = [(k, n)] per player with n >= 1."""
    data = [(k, n) for k, n in data if n > 0]
    if len(data) < 5:
        return None
    K = sum(k for k, _ in data)
    N = sum(n for _, n in data)
    m0 = min(max(K / N, 1e-3), 1 - 1e-3)
    x = nelder_mead(lambda p: bb_negll(p, data), [math.log(m0 / (1 - m0)), math.log(20)])
    x[1] = min(x[1], math.log(5000))  # cap: kappa -> inf means no between-player spread
    m = 1 / (1 + math.exp(-x[0]))
    kap = math.exp(x[1])
    return {'a': round(m * kap, 3), 'b': round((1 - m) * kap, 3), 'mean': round(m, 4),
            'sd': round(math.sqrt(m * (1 - m) / (kap + 1)), 4), 'players': len(data),
            'pooled': round(K / N, 4), 'opps': N}


# ---------------------------------------------------------------- data
def collect(names):
    players = defaultdict(lambda: {'hands': 0, 'c': defaultdict(lambda: [0, 0]), 'hs': []})
    pooled = defaultdict(lambda: [0, 0])
    pooled_pairs = []
    sizes_facing = defaultdict(lambda: [0, 0])
    nh = 0
    for name in names:
        for r in load(os.path.join(PARSED, name + '.jsonl.gz')):
            if not (TABLE_N[0] <= r['n'] <= TABLE_N[1]):
                continue
            nh += 1
            site = r['src'].split('-')[0]
            keys = [(site, pid) for pid in r['pl']]
            for k in keys:
                players[k]['hands'] += 1
            for p, stat, v, info in hand_events(r, strength=True):
                if stat.startswith('bet_hs_'):
                    if info.get('sd'):
                        players[keys[p]]['hs'].append((info['size'], v))
                        pooled_pairs.append((info['size'], v, stat[7:]))
                    continue
                if stat.startswith(('bet_size', 'raise_size', 'open_size')):
                    continue
                if stat.startswith('fold_vs_bet_'):
                    sz = info.get('size', 0)
                    lab = '<0.4' if sz < 0.4 else '0.4-0.7' if sz < 0.7 else '0.7-1.0' if sz <= 1.0 else '>1.0'
                    sizes_facing[stat[12:] + ':' + lab][0] += v
                    sizes_facing[stat[12:] + ':' + lab][1] += 1
                c = players[keys[p]]['c'][stat]
                c[0] += v
                c[1] += 1
                pooled[stat][0] += v
                pooled[stat][1] += 1
    return players, pooled, pooled_pairs, sizes_facing, nh


def rank(xs):
    o = sorted(range(len(xs)), key=lambda i: xs[i])
    r = [0.0] * len(xs)
    i = 0
    while i < len(o):
        j = i
        while j + 1 < len(o) and xs[o[j + 1]] == xs[o[i]]:
            j += 1
        for t in range(i, j + 1):
            r[o[t]] = (i + j) / 2
        i = j + 1
    return r


def spearman(pairs):
    a = rank([p[0] for p in pairs])
    b = rank([p[1] for p in pairs])
    n = len(a)
    ma, mb = sum(a) / n, sum(b) / n
    sa = math.sqrt(sum((x - ma) ** 2 for x in a))
    sb = math.sqrt(sum((x - mb) ** 2 for x in b))
    if sa == 0 or sb == 0:
        return 0.0
    return sum((x - ma) * (y - mb) for x, y in zip(a, b)) / (sa * sb)


def kmeans(X, k, seeds=20, iters=100):
    best = None
    for sd in range(seeds):
        rng = random.Random(sd)
        C = [X[rng.randrange(len(X))]]
        while len(C) < k:  # k-means++
            d = [min(sum((x - c) ** 2 for x, c in zip(p, cc)) for cc in C) for p in X]
            t = rng.random() * sum(d)
            acc = 0
            for i, di in enumerate(d):
                acc += di
                if acc >= t:
                    C.append(X[i])
                    break
        for _ in range(iters):
            lab = [min(range(k), key=lambda j: sum((x - c) ** 2 for x, c in zip(p, C[j]))) for p in X]
            newC = []
            for j in range(k):
                m = [X[i] for i in range(len(X)) if lab[i] == j]
                newC.append([sum(col) / len(m) for col in zip(*m)] if m else C[j])
            if newC == C:
                break
            C = newC
        sse = sum(sum((x - c) ** 2 for x, c in zip(X[i], C[lab[i]])) for i in range(len(X)))
        if best is None or sse < best[0]:
            best = (sse, C, lab)
    return best


def analyse(names, label, k=5):
    players, pooled, pooled_pairs, sizes_facing, nh = collect(names)
    sel = {key: v for key, v in players.items() if v['hands'] >= MIN_HANDS}
    res = {'pool': label, 'sets': names, 'hands_used': nh, 'min_hands': MIN_HANDS,
           'players_total': len(players), 'players_fitted': len(sel),
           'hands_by_fitted_players_median': sorted(v['hands'] for v in sel.values())[len(sel) // 2],
           'pooled': {s: round(pooled[s][0] / pooled[s][1], 4) for s in STATS if pooled[s][1]},
           'beta': {}}
    for s in STATS:
        f = fit_beta([tuple(v['c'][s]) for v in sel.values() if s in v['c']])
        if f:
            res['beta'][s] = {x: f[x] for x in ('a', 'b', 'mean', 'sd', 'players')}
    res['fold_vs_bet_by_size'] = {key: {'p': round(a / b, 4), 'n': b} for key, (a, b) in sorted(sizes_facing.items()) if b >= 50}
    # bet size vs strength (shown-down hands only)
    pr = {}
    for st in ('flop', 'turn', 'river'):
        pp = [(a, b) for a, b, s in pooled_pairs if s == st]
        if len(pp) > 30:
            pr[st] = {'n': len(pp), 'spearman_rho': round(spearman(pp), 3)}
    zs = []
    for v in sel.values():
        if len(v['hs']) >= 15:
            rho = max(min(spearman(v['hs']), 0.999), -0.999)
            zs.append(math.atanh(rho))
    if zs:
        mz = sum(zs) / len(zs)
        sz = math.sqrt(sum((z - mz) ** 2 for z in zs) / max(1, len(zs) - 1))
        pr['per_player'] = {'players': len(zs), 'min_pairs': 15, 'fisher_z_mean': round(mz, 3),
                            'fisher_z_sd': round(sz, 3), 'rho_at_mean': round(math.tanh(mz), 3),
                            'note': 'sd includes sampling noise (~1/sqrt(n-3) per player)'}
    res['size_vs_strength'] = pr

    # ------------------------------------------------ archetypes
    keys = [kk for kk in sel if sel[kk]['hands'] >= MIN_HANDS_CLUSTER]
    post = {}
    for s in CLUSTER_FEATS:
        f = res['beta'].get(s) or fit_beta([tuple(v['c'][s]) for v in sel.values() if s in v['c']])
        post[s] = f
    X = []
    for key in keys:
        row = []
        for s in CLUSTER_FEATS:
            kk, nn = sel[key]['c'].get(s, [0, 0])
            a, b = post[s]['a'], post[s]['b']
            row.append((kk + a) / (nn + a + b))  # posterior mean (shrunk)
        X.append(row)
    mu = [sum(c) / len(c) for c in zip(*X)]
    sd = [math.sqrt(sum((x - m) ** 2 for x in c) / len(c)) or 1 for c, m in zip(zip(*X), mu)]
    Z = [[(x - m) / s for x, m, s in zip(r, mu, sd)] for r in X]
    _, C, lab = kmeans(Z, k)
    cent = [[c * s + m for c, s, m in zip(cc, sd, mu)] for cc in C]
    # name clusters by best assignment to prototypes
    pnames = list(PROTOTYPES)
    fi = {s: CLUSTER_FEATS.index(s) for s in PROTOTYPES['nit']}

    def dist(ci, pn):
        return sum(((cent[ci][fi[s]] - PROTOTYPES[pn][s]) / sd[fi[s]]) ** 2 for s in fi)
    bestp = min(itertools.permutations(pnames, k), key=lambda pm: sum(dist(i, pm[i]) for i in range(k)))
    clusters = []
    tot_h = sum(sel[key]['hands'] for key in keys)
    res['cluster_min_hands'] = MIN_HANDS_CLUSTER
    res['cluster_players'] = len(keys)
    for j in range(k):
        mem = [keys[i] for i in range(len(keys)) if lab[i] == j]
        cl = {'name': bestp[j], 'players': len(mem),
              'weight_players': round(len(mem) / len(keys), 4),
              'weight_hands': round(sum(sel[m]['hands'] for m in mem) / tot_h, 4),
              'centroid': {s: round(cent[j][t], 3) for t, s in enumerate(CLUSTER_FEATS)},
              'beta': {}}
        for s in STATS:
            f = fit_beta([tuple(sel[m]['c'][s]) for m in mem if s in sel[m]['c']])
            if f:
                cl['beta'][s] = [round(f['a'], 2), round(f['b'], 2)]
        clusters.append(cl)
    clusters.sort(key=lambda c: c['centroid']['vpip'])
    res['clusters'] = clusters
    res['cluster_features'] = CLUSTER_FEATS
    res['cluster_scaling'] = {'mean': [round(x, 4) for x in mu], 'sd': [round(x, 4) for x in sd]}
    return res


def main():
    out = {
        'about': 'Population priors (Phase 2a). Fitted parameters only. Source: PHH dataset '
                 '(Kim, Zenodo doi:10.5281/zenodo.10796885, CC-BY-4.0), HandHQ July 2009 '
                 'online cash games; short-handed tables (3-6 dealt), ~100bb max buy-in. '
                 'Beta(a,b) = between-player distribution of each stat (beta-binomial MLE). '
                 'See research/phase2_priors.md for definitions and caveats.',
        'stat_definitions': 'sim/priors/stats_lib.py',
        'cluster_beta_format': '[a, b] per stat',
        'low': analyse(['handhq-low'], 'PS/PTY 25NL + PS/FTP 50NL, July 2009'),
        'high': analyse(['handhq-high'], 'PS/FTP 600NL + PS/FTP/iPoker 1000NL, July 2009'),
    }
    with open(OUT, 'w') as f:
        json.dump(out, f, separators=(',', ':'))
    print('wrote', OUT, os.path.getsize(OUT), 'bytes')


if __name__ == '__main__':
    main()
