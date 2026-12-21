#!/usr/bin/env python3
"""Fold-prediction calibration (dup.js fcal=1) for off/on runs side by side.
   python3 sim/bench/pop_fcal.py off.json on.json
   Per street|bucket: n, Elite's predicted fold, the opponent's actual fold; then the n-weighted mean |pred - actual|."""
import json, sys
def last(fn):
    r = None
    for line in open(fn):
        if line.startswith('{'): r = json.loads(line)
    return r
runs = [last(f) for f in sys.argv[1:]]
keys = sorted(set(k for r in runs for k in r.get('foldCal', {})))
print('%-6s ' % 'cell' + ' | '.join('%-24s' % (f.split('/')[-1][:24]) for f in sys.argv[1:]))
err = [[0, 0] for _ in runs]
for k in keys:
    row = []
    for i, r in enumerate(runs):
        c = r.get('foldCal', {}).get(k)
        if c: row.append('n %4d pred %.2f act %.2f' % (c['n'], c['pred'], c['fold'])); err[i][0] += c['n'] * abs(c['pred'] - c['fold']); err[i][1] += c['n']
        else: row.append(' ' * 24)
    print('%-6s ' % k + ' | '.join(row))
print('mean |pred-act|: ' + '  '.join('%.3f (n %d)' % (e[0] / max(1, e[1]), e[1]) for e in err))
