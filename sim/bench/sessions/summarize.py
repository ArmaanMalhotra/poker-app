"""Combine analyze.js outputs (+ raw-only sessions) into the numbers used in research/phase0/sessions.md.
usage: python3 -I sim/bench/sessions/summarize.py   (run from poker/)"""
import json, math, os, glob
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data')

def load(n): return json.load(open(os.path.join(D, n)))

sessions = []
for f in sorted(glob.glob(os.path.join(D, 'analysis_*.json'))):
    a = json.load(open(f)); a['file'] = os.path.basename(f); sessions.append(a)

def stats(xs):
    n = len(xs); m = sum(xs) / n
    sd = math.sqrt(sum((x - m) ** 2 for x in xs) / (n - 1)) if n > 1 else float('nan')
    se = sd / math.sqrt(n)
    return n, m * 100, sd, (m - 1.96 * se) * 100, (m + 1.96 * se) * 100

raw_bb, ev_bb, raw_chips, ev_chips = [], [], 0, 0
print('per session (hand-level data):')
for s in sessions:
    r = [h['net'] / h['bb'] for h in s['hands']]; e = [h['evNet'] / h['bb'] for h in s['hands']]
    rc = sum(h['net'] for h in s['hands']); ec = sum(h['evNet'] for h in s['hands'])
    raw_bb += r; ev_bb += e; raw_chips += rc; ev_chips += ec
    ai = [h for h in s['hands'] if h['allin']]
    print(f"  {s['file']}: hands {len(r)}, raw {rc:+.0f} chips ({sum(r):+.1f} bb), all-in adjusted {ec:+.0f} chips ({sum(e):+.1f} bb), human all-ins {len(ai)}")
    for h in ai: print(f"     hand {h['hand']}: bb {h['bb']}, raw {h['net']:+.0f}, EV {h['evNet']:+.1f} (street {h['allin']['street']}, seats {h['allin']['seats']})")
for lab, xs in (('raw', raw_bb), ('all-in adjusted', ev_bb)):
    n, m, sd, lo, hi = stats(xs)
    print(f'{lab}: n={n} hands, {m:+.1f} bb/100, sd {sd:.2f} bb/hand, 95% CI [{lo:+.1f}, {hi:+.1f}]')
print(f'totals: raw {raw_chips:+.0f} chips, all-in adjusted {ev_chips:+.1f} chips, all-in luck {raw_chips - ev_chips:+.1f} chips')

# ---------- decision costs ----------
def primary(d):
    v = d.get('value') or {}; p = d['path']; bb = d['bb']
    if 'error' in v: return None, 'error ' + v['error'], None
    if p == 'solver' and 'lossChosen' in v:
        hind = v['hindLoss'] / bb if v.get('hindLoss') is not None else None
        alts = [v[k]['lossChosen'] / bb for k in ('tracker', 'pfEq') if v.get(k)]
        if v.get('tracker'): return v['tracker']['lossChosen'] / bb, 'solver re-solve vs public-action tracker range', hind
        return v['lossChosen'] / bb, 'solver re-solve vs Elite belief range', hind
    if p == 'preflop-calloff' and v:
        l = v['lossEq'] if v['lossEq'] is not None else v['lossElite']
        return (l / bb if l is not None else None), 'call-off EV vs equilibrium jam range', (v['lossActual'] / bb)
    if p == 'preflop-chart':
        if 'jamEq' in v:
            ev = v['jamEq']['evJam']; hind = v['jamHindCall']
            return max(0.0, -ev), 'jam vs fold, equilibrium human response', None
        o = v.get('readsOpts')
        if o:
            k = d['actionKey']
            def match(x):
                if k == 'fold': return x['cls'] == 'fold'
                if k in ('check', 'call'): return x['cls'] in ('call', 'check')
                if k == 'allin': return x.get('jam')
                return x['cls'] == 'raise' and not x.get('jam')
            ch = [x['ev'] for x in o if match(x)]
            if ch: return max(x['ev'] for x in o) - max(ch), 'reads-engine option EVs (model-dependent)', None
    if p == 'fallback-reads':
        o = v.get('readsOpts')
        if o:
            k = d['actionKey']
            ch = [x['ev'] for x in o if (x['cls'] == 'fold') == (k == 'fold') and ((x['cls'] in ('call', 'check')) == (k in ('call', 'check')))]
            if ch: return max(x['ev'] for x in o) - max(ch), 'reads-engine own option EVs', None
    return None, 'not valued', None

rows = []
for s in sessions:
    for d in s['decisions']:
        loss, how, hind = primary(d)
        rows.append(dict(session=s['file'], d=d, loss=loss, how=how, hind=hind))
from collections import Counter
print('\nElite decisions with the human still in the hand:', len(rows), dict(Counter(r['d']['path'] for r in rows)))
valued = [r for r in rows if r['loss'] is not None]
print('valued:', len(valued), 'total primary-estimate loss %.2f bb' % sum(r['loss'] for r in valued))
for p in ('preflop-chart', 'preflop-calloff', 'solver', 'fallback-reads'):
    sub = [r for r in valued if r['d']['path'] == p]
    if sub: print(f'  {p}: n={len(sub)}, sum loss {sum(r["loss"] for r in sub):.2f} bb, solver hindsight sum {sum(r["hind"] or 0 for r in sub):.2f} bb')
def hard(r): return 0 if 'reads-engine' in r['how'] else 1
valued.sort(key=lambda r: (-r['loss']))
print('\nTop 15 by primary estimate (bb):')
for r in valued[:15]:
    d = r['d']
    print(f"  {r['loss']:6.2f} bb | hind {('%.2f' % r['hind']) if r['hind'] is not None else '  - '} | {r['session'][9:-5]} h{d['hand']} {d['name']}({d['arch']}) {''.join(d['hole'])} vs H {''.join(d['humanHole'])} st{d['street']} board {''.join(d['board'])} pot {d['pot']} toCall {d['toCall']} -> {d['actionKey']} {d['action'].get('to','')} | {d['path']} | {r['how']}")
    print(f"        line: {d['history']}")
    print(f"        notes: {d['notes']}  probs: {json.dumps(d['recordedProbs'])[:200]}")
    v = d['value'] or {}
    if 'acts' in v:
        f = lambda xs: [round(x / d['bb'], 2) for x in xs] if xs else None
        print('        solver acts', v['acts'], 'chosen', v['chosen'], 'humanInRange', v.get('humanInRange'))
        print('          EV(bb) Elite beliefs', f(v['vals']), '| tracker', f((v.get('tracker') or {}).get('vals')), '| pf-equilibrium', f((v.get('pfEq') or {}).get('vals')), '| hindsight', f(v.get('hind')))
    if 'callAmt' in v: print('        calloff', {k: v[k] for k in ('callAmt', 'winPot', 'eqEquilibrium', 'eqElite', 'eqActual')})
    if 'jamEq' in v: print('        jam', v['jamEq'], v['jamHindCall'])
    if 'readsOpts' in v and 'acts' not in v: print('        reads', v['readsOpts'])
# hindsight ranking for solver decisions
hs = sorted([r for r in rows if r['hind'] is not None], key=lambda r: -r['hind'])
for k in ('tracker', 'pfEq'):
    xs = [r['d']['value'][k]['lossChosen'] / r['d']['bb'] for r in rows if r['d']['path'] == 'solver' and (r['d'].get('value') or {}).get(k)]
    print(f'solver decisions, loss vs {k} range: n={len(xs)}, sum {sum(xs):.2f} bb')
xs = [r['d']['value']['lossChosen'] / r['d']['bb'] for r in rows if r['d']['path'] == 'solver' and 'lossChosen' in (r['d'].get('value') or {})]
print(f'solver decisions, loss vs Elite belief range: n={len(xs)}, sum {sum(xs):.2f} bb')
print('\nTop 8 by hindsight (human actual cards) loss:')
for r in hs[:8]:
    d = r['d']; print(f"  {r['hind']:6.2f} bb | primary {r['loss']:.2f} | h{d['hand']} {d['name']} {''.join(d['hole'])} vs {''.join(d['humanHole'])} st{d['street']} {''.join(d['board'])} -> {d['actionKey']} {d['action'].get('to','')} | {d['path']}")
