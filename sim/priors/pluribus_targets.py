#!/usr/bin/env python3
"""Pluribus 6-max validation targets from the 10,000 Brown & Sandholm (2019)
hands (parsed by parse_phh.py). Splits Pluribus's seat from the humans'.

    sim/bench/.venv/bin/python -I sim/priors/pluribus_targets.py
Writes sim/priors/pluribus_targets.json.
"""
import json
import math
import os
import sys
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from stats_lib import load, hand_events, bucket, SIZE_BUCKETS  # noqa: E402

SRC = os.path.join(HERE, '..', 'data', 'parsed', 'pluribus.jsonl.gz')
OUT = os.path.join(HERE, 'pluribus_targets.json')
POS = ['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB']

FREQ_PRE = ['vpip', 'pfr', 'rfi', 'open_limp', 'threebet', 'call_open', 'fold_open',
            'fold_to_3bet', 'call_3bet', 'fourbet']
FREQ_POST = ['cbet_flop', 'cbet_turn', 'cbet_river', 'fold_to_cbet_flop', 'fold_to_cbet_turn',
             'fold_to_cbet_river', 'raise_cbet_flop', 'xr_flop', 'xr_turn', 'xr_river',
             'river_bet', 'bet_first_in_flop', 'bet_first_in_turn', 'bet_first_in_river',
             'fold_vs_bet_flop', 'fold_vs_bet_turn', 'fold_vs_bet_river', 'fold_to_overbet',
             'wtsd', 'wsd', 'calldown', 'river_bet_behind', 'river_bet_sd_lost']


def wilson(k, n, z=1.96):
    if n == 0:
        return None
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [round(c - h, 4), round(c + h, 4)]


def main():
    freq = {g: defaultdict(lambda: [0, 0]) for g in ('pluribus', 'humans')}
    sizes = {g: defaultdict(list) for g in ('pluribus', 'humans')}
    hs = {g: defaultdict(list) for g in ('pluribus', 'humans')}
    nh = 0
    pl_net = 0.0
    for r in load(SRC):
        nh += 1
        pi = r['pl'].index('Pluribus')
        pl_net += r['net'][pi]
        for p, stat, v, info in hand_events(r, strength=True):
            g = 'pluribus' if p == pi else 'humans'
            if stat.startswith(('bet_size', 'raise_size', 'open_size')):
                key = stat if not stat.startswith('open') else stat + ':' + info['pos']
                sizes[g][key].append((v, info.get('allin', 0)))
                continue
            if stat.startswith('bet_hs_'):
                hs[g][stat].append((info['size'], v))
                continue
            keys = [stat, stat + ':' + info['pos']] if stat in FREQ_PRE else [stat]
            if stat.startswith(('cbet_flop', 'fold_to_cbet_flop')):
                keys.append(stat + ':' + ('HU' if info['nway'] == 2 else 'MW'))
                keys.append(stat + ':' + info['pot_type'])
            for k in keys:
                freq[g][k][0] += v
                freq[g][k][1] += 1

    out = {
        'source': 'PHH dataset (uoftcprg/phh-dataset, data/pluribus), 10,000 hands from '
                  'Brown & Sandholm, Science 2019 supplementary (5 humans + 1 Pluribus)',
        'format': '6-max NLHE 50/100, 100bb starting stacks reset every hand, no ante',
        'hands': nh,
        'pluribus_net_bb_per_100_raw': round(pl_net / nh * 100, 2),
        'note': 'Frequencies are k/n with Wilson 95% CI. Sizes are fractions of the pot '
                'before the bet (bets) or of the pot after calling (raise increments). '
                'All hole cards are known in this dataset, so bluff stats are not '
                'showdown-biased.',
        'groups': {},
    }
    for g in ('pluribus', 'humans'):
        G = {'freq': {}, 'sizes': {}, 'size_vs_strength': {}}
        for k in sorted(freq[g]):
            hit, n = freq[g][k]
            G['freq'][k] = {'p': round(hit / n, 4) if n else None, 'n': n, 'ci95': wilson(hit, n)}
        for k in sorted(sizes[g]):
            xs = sorted(v for v, _ in sizes[g][k])
            n = len(xs)
            d = {'n': n, 'median': round(xs[n // 2], 3), 'mean': round(sum(xs) / n, 3),
                 'allin_share': round(sum(a for _, a in sizes[g][k]) / n, 4)}
            if not k.startswith('open'):
                hist = defaultdict(int)
                for v in xs:
                    hist[bucket(v)] += 1
                d['hist'] = {lab: round(hist[lab] / n, 4) for _, _, lab in SIZE_BUCKETS}
            else:
                d['p10'] = round(xs[n // 10], 2)
                d['p90'] = round(xs[(9 * n) // 10], 2)
            G['sizes'][k] = d
        for k, pairs in hs[g].items():
            G['size_vs_strength'][k] = spearman_summary(pairs)
        out['groups'][g] = G
    with open(OUT, 'w') as f:
        json.dump(out, f, indent=1)
    print('wrote', OUT)


def rankdata(xs):
    order = sorted(range(len(xs)), key=lambda i: xs[i])
    r = [0.0] * len(xs)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and xs[order[j + 1]] == xs[order[i]]:
            j += 1
        for k in range(i, j + 1):
            r[order[k]] = (i + j) / 2
        i = j + 1
    return r


def pearson(a, b):
    n = len(a)
    ma, mb = sum(a) / n, sum(b) / n
    sa = math.sqrt(sum((x - ma) ** 2 for x in a))
    sb = math.sqrt(sum((x - mb) ** 2 for x in b))
    if sa == 0 or sb == 0:
        return 0.0
    return sum((x - ma) * (y - mb) for x, y in zip(a, b)) / (sa * sb)


def spearman_summary(pairs):
    """Spearman rho between bet size and made-hand strength, plus strength
    profile by size bucket (mean HS and share with HS<0.5 = 'air-ish')."""
    if len(pairs) < 10:
        return {'n': len(pairs)}
    s = [p[0] for p in pairs]
    h = [p[1] for p in pairs]
    rho = pearson(rankdata(s), rankdata(h))
    by = defaultdict(list)
    for x, y in pairs:
        by[bucket(x)].append(y)
    prof = {lab: {'n': len(by[lab]), 'mean_hs': round(sum(by[lab]) / len(by[lab]), 3),
                  'share_hs_lt_0.5': round(sum(1 for y in by[lab] if y < 0.5) / len(by[lab]), 3)}
            for _, _, lab in SIZE_BUCKETS if by[lab]}
    return {'n': len(pairs), 'spearman_rho': round(rho, 3), 'by_size': prof}


if __name__ == '__main__':
    main()
