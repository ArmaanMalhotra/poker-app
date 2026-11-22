"""Summarise a preflop solve: python3 sim/pf_report.py /tmp/pf20.json"""
import json, sys
d = json.load(open(sys.argv[1]))
DIG = '0123456789abcdefghijklmnopqrstuvwxyz'
R = '23456789TJQKA'
labels = []; combos = []
for a in range(13):
    for b in range(13):
        hi = 12 - min(a, b); lo = 12 - max(a, b)
        if a == b: labels.append(R[hi] * 2); combos.append(6)
        elif a < b: labels.append(R[hi] + R[lo] + 's'); combos.append(4)
        else: labels.append(R[hi] + R[lo] + 'o'); combos.append(12)
def strat(key):
    acts, s, reach = d['nodes'][key]
    acts = acts.split(' '); A = len(acts); out = []
    for c in range(169):
        q = [DIG.index(s[c * (A - 1) + k]) / 35 for k in range(A - 1)]
        q.append(max(0, 1 - sum(q))); out.append(q)
    return acts, out, reach
def summ(key, name):
    if key not in d['nodes']: print(name, 'missing'); return
    acts, st, reach = strat(key)
    tot = [0] * len(acts)
    for c in range(169):
        for k in range(len(acts)): tot[k] += combos[c] * st[c][k] / 1326
    print(f"{name:28s} reach {reach:.3f}  " + '  '.join(f"{a}:{100*t:4.1f}%" for a, t in zip(acts, tot)))
    return acts, st
print('stack', d['stack'], 'ante', d['ante'], 'open', d['open'], 'iters', d['iters'], 'secs', d['secs'], 'nodes', d['kept'], '/', d['total'])
summ('', 'UTG first in')
summ('f', 'CO first in')
summ('ff', 'BTN first in')
summ('fff', 'SB first in')
summ('fffc', 'BB vs SB limp')
summ('fffr', 'BB vs SB open')
summ('fffa', 'BB vs SB jam')
summ('ffr', 'SB vs BTN open')
summ('ffrf', 'BB vs BTN open')
summ('ffrff', 'BTN vs ... (should not exist)')
summ('r', 'CO vs UTG open')
summ('rff', 'SB vs UTG open')
summ('rfff', 'BB vs UTG open')
summ('ffa', 'SB vs BTN jam')
summ('ffaf', 'BB vs BTN jam')
summ('ffrfr', 'BTN vs BB 3bet')
summ('ffrfa', 'BTN vs BB 3bet-jam')
acts, st = summ('ff', 'BTN first in (detail)')
def rng(st, k, thr=0.5):
    return ' '.join(labels[c] for c in range(169) if st[c][k] >= thr)
print('BTN open-raise hands:', rng(st, 1))
print('BTN jam hands:', rng(st, 2))
acts, st = summ('ffrf', 'BB vs BTN (detail)')[0:2]
print('BB 3bet/jam vs BTN:', rng(st, 2, 0.4), '|', rng(st, len(acts)-1, 0.4))
acts, st = summ('fff', 'SB (detail)')[0:2]
print('SB limp:', rng(st, 1)); print('SB raise:', rng(st, 2)); print('SB jam:', rng(st, 3))
