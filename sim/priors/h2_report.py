#!/usr/bin/env python3
"""H2 stage 3: curated exploit list, H4 inputs and the markdown tables of research/h2-human-deviations.md.

    H2_PARSED=<dir> python3 -I sim/priors/h2_report.py      # reads h2_deviations.json (+ the decision cache)
Adds 'exploits' and 'h4_inputs' to sim/priors/h2_deviations.json, prunes the bulky tables to the classes the write-up
and H4 use, and prints the tables. Seconds.
"""
import gzip
import json
import math
import os
import pickle
import random
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from h2_lib import size_bucket  # noqa: E402

PARSED = os.environ.get('H2_PARSED') or os.path.join(HERE, '..', 'data', 'parsed')
FN = os.path.join(HERE, 'h2_deviations.json')
NH = 10000
CONV = 0.10   # illustrative: share of the spot's opportunities an exploiter turns from check into an extra bluff

# 2026 GG NL10-50 regulars (GTOkiller population report; phase2_priors.md section 4), heads-up SRPs
GG = {'fold_flop_cbet': 0.419, 'fold_flop_cbet_third': 0.393, 'fold_flop_cbet_half': 0.46, 'fold_turn_barrel': 0.475,
      'fold_river_third_barrel': 0.565, 'fold_overbet_1.75': [0.683, 0.733], 'raise_flop_cbet': 0.08, 'flop_cbet': 0.582}


def f3(x):
    return '—' if x is None else f'{x:.3f}'


def pc(x):
    return '—' if x is None else f'{100 * x:.1f}'


def cis(c, pct=False):
    if not c or c[0] is None:
        return '—'
    return f'[{100 * c[0]:.1f}, {100 * c[1]:.1f}]' if pct else f'[{c[0]:.2f}, {c[1]:.2f}]'


def river_opps(C):
    return sum((C.get(f'river|HU|{ln}|any', {}).get('opps_per100_seat') or 0)
               for ln in ('barrel', 'delayed', 'probe', 'stab', 'donk'))


def bluffcatch_forfeit():
    """EV the humans forfeited by folding river HU bluff-catchers (equity vs random 0.5-0.9) to Pluribus bets:
    sum of the exact counterfactual call value over the folds, per 100 hands of the Pluribus seat, hand bootstrap."""
    with gzip.open(os.path.join(PARSED, 'h2_pluribus.pkl.gz'), 'rb') as f:
        D = pickle.load(f)['decisions']
    x = [d for d in D if d['street'] == 'river' and d['nway'] == 'HU' and d['kind'] == 'face' and d['nr'] == 1
         and d.get('bg') == 'P' and d['g'] == 'H' and d.get('evx') == 'exact' and d.get('evc') is not None
         and 0.5 <= d['hs'] < 0.9]
    fo = [d for d in x if d['act'] == 'f']
    pt = sum(d['evc'] for d in fo) / NH * 100
    rng = random.Random(5)
    hands = sorted(set(d['h'] for d in x))
    by = {}
    for d in fo:
        by.setdefault(d['h'], []).append(d['evc'])
    bs = []
    for _ in range(2000):
        s = 0.0
        for _h in range(len(hands)):
            h = hands[rng.randrange(len(hands))]
            s += sum(by.get(h, []))
        bs.append(s / NH * 100)
    bs.sort()
    return {'n_decisions': len(x), 'n_folds': len(fo), 'forfeit_bb100_pluribus_seat': round(pt, 3),
            'ci': [round(bs[50], 3), round(bs[1949], 3)],
            'mean_evc_of_folds_bb': round(sum(d['evc'] for d in fo) / len(fo), 3) if fo else None}


def main():
    J = json.load(open(FN))
    A, AA, C, Rz, E = (J['A_fold_vs_bet'], J['A_fold_vs_bet_allbettors'], J['C_bluff_margins'], J['A_raise_vs_bet'],
                       J['E_bet_first_in'])
    HQ = J['handhq_high']
    ropp = river_opps(C)

    def hq(sec, k, pool='reg', field='fold'):
        v = HQ[sec].get(k, {}).get(pool)
        return None if not v else v.get(field)

    def margin(k, opps):
        c = C.get(k, {})
        hh, hp, ph = c.get('H>H'), c.get('H>P'), c.get('P>H')
        out = {'v_PH': ph and ph['v_pot'], 'v_PH_ci': ph and ph['v_pot_ci'], 'n_PH': ph and ph['n'],
               'v_HH': hh and hh['v_pot'], 'v_HP': hp and hp['v_pot'], 'dv': c.get('dv_HH_minus_HP'), 'dv_ci': c.get('dv_HH_ci'),
               'pot_bb': hh and hh['mean_pot'], 'opps': opps}
        if out['dv'] is not None and hh:
            g = out['dv'] * hh['mean_pot']
            out['gain_bb_per_extra_bluff'] = round(g, 2)
            out['gain_ci'] = [round(x * hh['mean_pot'], 2) for x in out['dv_ci']]
            if opps:
                out['bb100_at_10pct'] = round(CONV * opps * g, 2)
                out['bb100_ci'] = [round(CONV * opps * x, 2) for x in out['gain_ci']]
        return out

    def freq(T, k):
        v = T.get(k)
        if not v:
            return None
        return {'H': v['H'], 'nH': v['nH'], 'P': v['P'], 'nP': v['nP'], 'diff': v['diff'], 'diff_ci': v['diff_ci'],
                'adj': v.get('adj_diff'), 'adj_ci': v.get('adj_diff_ci'), 'pros': f"{v.get('pros_above_P')}/{v.get('pros_n20')}",
                'kH': round(v['H'] * v['nH'])}

    X = []

    def add(id_, title, kind, fk, tbl, mk, opps, hqk, gg, lo, direction, use, gate, transfer):
        sec = 'first' if tbl is E else 'face'
        fld = 'bet' if tbl is E else 'raise' if tbl is Rz else 'fold'
        hqk = hqk or fk
        X.append({'id': id_, 'title': title, 'kind': kind, 'freq_key': fk, 'freq': freq(tbl, fk), 'margin_key': mk,
                  'stat': fld, 'margin': margin(mk, opps) if mk else None,
                  'handhq_reg': hq(sec, hqk, field=fld), 'handhq_all': hq(sec, hqk, pool='all', field=fld),
                  'gg2026': gg, 'low_spr': lo, 'direction': direction, 'use': use, 'gate': gate, 'transfer_20bb': transfer})

    add('X1', 'River delayed c-bet faced (PFA bets river after the turn checked through), HU: over-fold', 'over-fold',
        'river|HU|delayed|any', A, 'river|HU|delayed|any', C['river|HU|delayed|any'].get('opps_per100_seat'),
        'river|HU|delayed|any', None, None, 'bluff more / bet thinner-wider when the turn checks through',
        'node-lock: responder fold rate vs delayed river bets', 'held-out bots + LBR', 'weak: deep-SPR effect (see SPR split)')
    add('X2', 'River probe faced (non-PFA bets river after the turn checked through), HU: over-fold', 'over-fold',
        'river|HU|probe|any', A, 'river|HU|probe|any', C['river|HU|probe|any'].get('opps_per100_seat'),
        'river|HU|probe|any', None, None, 'probe-bluff the river more after a checked turn',
        'node-lock: responder fold rate vs river probes', 'held-out bots + LBR', 'weak: deep-SPR effect')
    add('X3', 'River half-pot bets faced (0.4-0.7 pot, any line), HU: over-fold', 'over-fold',
        'river|HU|any|0.4-0.7', A, 'river|HU|any|0.4-0.7', ropp, 'river|HU|any|0.4-0.7', None, None,
        'use half-pot river bluffs (overlaps X1/X2)', 'leaf/node calibration of river fold by size',
        'held-out bots + LBR', 'medium')
    add('X4', 'River overbets faced (> 1.1 pot), HU: over-fold (all pools)', 'over-fold',
        'river|HU|any|>1.1', A, 'river|HU|any|>1.1', ropp, 'river|HU|any|>1.1', GG['fold_overbet_1.75'], None,
        'polarised overbet bluffs on the river', 'node-lock: fold vs overbet', 'held-out bots + LBR',
        'stack-limited at 20bb: an overbet is usually all-in; test as jam-fold rate')
    add('X5', 'Flop c-bets: small (< 0.4 pot) over-folded, 0.7-1.1 pot under-folded (size-insensitive defence)',
        'size-insensitive', 'flop|HU|cbet|<0.4', A, 'flop|HU|any|<0.4', C['flop|HU|cbet|any'].get('opps_per100_seat'),
        'flop|HU|cbet|<0.4', GG['fold_flop_cbet_third'], None,
        'c-bet bluffs small, value bets bigger', 'node-lock: fold vs c-bet by size', 'held-out bots + LBR', 'good: flop c-bets exist at every depth')
    add('X6', 'Facing flop c-bets at SPR <= 5: humans raise 4.5% vs Pluribus 17% (under-raise)', 'under-raise',
        'flop|HU|cbet|spr<=5', Rz, None, None, None, GG['raise_flop_cbet'], None,
        'c-bet wider/thinner at low SPR (fewer raises to fear); respect their rare raises', 'node-lock: raise rate vs c-bet at low SPR',
        'held-out bots + LBR', 'direct (20bb SRPs have SPR ~3-5); NOT seen in HandHQ 2009 (raise 18%)')
    add('X7', 'River: humans raise a bet 7.6% vs Pluribus 12.0% (0/11 pros above)', 'under-raise',
        'river|HU|any|any', Rz, None, None, None, None, None,
        'value-bet thinner on the river (fewer raises); their raises are value-heavy (hypothesis)', 'node-lock: river raise rate',
        'held-out bots + LBR', 'medium')
    add('X8', 'Multiway pots, flop/turn: each human folds more often to a bet than Pluribus does', 'over-fold (per player)',
        'flop|MW|any|any', AA, 'flop|MW|any|any', None, 'flop|MW|any|any', None, None,
        'more multiway c-bets / stabs; but the joint fold rate (everyone folds) stays ~35-55%', 'MW leaf calibration (n-way leaves, H3)',
        'held-out bots, 3+ way', 'direct (target is ~6-max multiway)')
    add('X9', 'Multiway flop, PFA checked: humans stab IP 50% vs Pluribus 31% (over-stab)', 'over-bet',
        'flop|MW|stab|pos:IP', E, None, None, 'flop|MW|stab|any', None, None,
        'check-raise / float more vs multiway stabs (their stab range is wide)', 'node-lock: MW stab frequency',
        'held-out bots, 3+ way', 'plausible; re-validate at 20bb')
    add('X10', 'River bets faced from a near-equilibrium bettor: bluff-catchers under-called', 'EV-lost',
        'river|HU|any|any', J['A_fold_vs_pluribus_bets'], 'river|HU|any|any', ropp, 'river|HU|any|any', GG['fold_river_third_barrel'], None,
        'same direction as X1-X4: Elite\'s balanced river bets already profit; add bluffs only where X1-X4 say so',
        'leaf calibration of human river call-down', 'held-out bots + LBR', 'medium')

    # low-SPR versions of the key rows
    for x in X:
        fk = x['freq_key']
        tbl = {'over-fold': A, 'size-insensitive': A, 'under-raise': Rz, 'over-bet': E}.get(x['kind'], A)
        parts = fk.split('|')
        lo = '|'.join(parts[:3] + ['spr<=5'])
        hi = '|'.join(parts[:3] + ['spr>5'])
        x['low_spr'] = {'freq_spr<=5': freq(tbl, lo), 'freq_spr>5': freq(tbl, hi),
                        'margin_spr<=5': margin(lo, None) if C.get(lo) else None,
                        'margin_spr>5': margin(hi, None) if C.get(hi) else None,
                        'handhq_reg_spr<=5': hq('face', lo, field=x['stat']) if tbl is not E else None,
                        'handhq_reg_spr>5': hq('face', hi, field=x['stat']) if tbl is not E else None}
    bc = bluffcatch_forfeit()
    J['exploits'] = X
    J['bluffcatch_forfeit_vs_pluribus'] = bc

    # H4 inputs: population priors (Beta) for the locked frequencies, from the Pluribus pros and the HandHQ regs
    h4 = []
    for x in X:
        f = x['freq']
        if not f:
            continue
        k, n = f['kH'], f['nH']
        h4.append({'id': x['id'], 'spot': x['freq_key'], 'stat': x['stat'],
                   'pluribus_pros_beta': [k + 1, n - k + 1], 'pluribus_ref': f['P'], 'handhq_reg': x['handhq_reg'],
                   'reference_for_eps_cap': 'Pluribus rate in the same spot (adj for hand strength where available)'})
    J['h4_inputs'] = h4

    # prune bulky tables (keep classes the write-up and H4 use)
    def keep_key(k):
        p = k.split('|')
        return len(p) == 4 and (p[2] == 'any' or p[3] in ('any', 'spr<=5', 'spr>5') or not p[2].startswith(('pos:', 'pt:', 'spr:', 'tex:')))
    J['B_ev_loss'] = {k: v for k, v in J['B_ev_loss'].items() if k.startswith('ALL') or k.split('|')[1] == 'ALL'
                      or (k.split('|')[3] in ('any',) and not k.split('|')[2].startswith(('pos:', 'pt:', 'spr:', 'tex:')))}
    for sec in ('face', 'events', 'first'):
        HQ[sec] = {k: v for k, v in HQ[sec].items() if keep_key(k) and max(x['n'] for x in v.values()) >= 100}
    J.pop('A_fold_vs_bet_allbettors_full', None)
    J['A_fold_vs_pluribus_bets'] = {k: v for k, v in J['A_fold_vs_pluribus_bets'].items() if (v.get('nP') or 0) >= 15}
    for t in ('A_fold_vs_bet', 'A_fold_vs_bet_allbettors', 'A_raise_vs_bet', 'E_bet_first_in'):
        J[t] = {k: v for k, v in J[t].items() if (v.get('nP') or 0) >= 15}
    with open(FN, 'w') as f:
        json.dump(J, f, separators=(',', ':'))
    print('wrote', FN, os.path.getsize(FN), 'bytes')

    # ---------------- print markdown tables
    print('\n### Exploitable deviations')
    print('| # | Spot | Pros (H) | Pluribus (P) | H-P [95% CI] | strength-adj. | pros above P | HandHQ regs | GG 2026 |')
    print('|---|---|---|---|---|---|---|---|---|')
    for x in X:
        f = x['freq']
        if not f:
            continue
        print(f"| {x['id']} | {x['freq_key']} | {pc(f['H'])}% (n={f['nH']}) | {pc(f['P'])}% (n={f['nP']}) | "
              f"{pc(f['diff'])} {cis(f['diff_ci'], True)} | {pc(f['adj'])} {cis(f['adj_ci'], True)} | {f['pros']} | "
              f"{pc(x['handhq_reg'])} | {x['gg2026'] if x['gg2026'] is not None else '—'} |")
    print('\n### Bluff margins')
    print('| # | margin class | v Pluribus bets into pros [CI] (n) | v pros->pros | v pros->Pluribus | dv same bettors [CI] | pot bb | gain/extra bluff bb [CI] | opps/100 | bb/100 @10% [CI] |')
    print('|---|---|---|---|---|---|---|---|---|---|')
    for x in X:
        m = x['margin']
        if not m:
            continue
        print(f"| {x['id']} | {x['margin_key']} | {f3(m['v_PH'])} {cis(m['v_PH_ci'])} ({m['n_PH']}) | {f3(m['v_HH'])} | {f3(m['v_HP'])} | "
              f"{f3(m['dv'])} {cis(m['dv_ci'])} | {f3(m['pot_bb'])} | {m.get('gain_bb_per_extra_bluff')} {m.get('gain_ci')} | {m['opps']} | "
              f"{m.get('bb100_at_10pct')} {m.get('bb100_ci')} |")
    print('\n### SPR split')
    for x in X:
        lo = x['low_spr']
        a, b = lo['freq_spr<=5'], lo['freq_spr>5']
        ma, mb = lo['margin_spr<=5'], lo['margin_spr>5']
        print(x['id'], 'spr<=5', a and (pc(a['H']), a['nH'], pc(a['P']), a['nP'], cis(a['diff_ci'], True)),
              'spr>5', b and (pc(b['H']), b['nH'], pc(b['P']), b['nP'], cis(b['diff_ci'], True)),
              'dv<=5', ma and (ma['dv'], ma['dv_ci']), 'dv>5', mb and (mb['dv'], mb['dv_ci']),
              'HQ', pc(lo['handhq_reg_spr<=5']), pc(lo['handhq_reg_spr>5']))
    print('\nbluff-catch forfeit', bc)


if __name__ == '__main__':
    main()
