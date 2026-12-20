#!/usr/bin/env python3
"""Calibration table for sim/bench/humanbots.js: e-quantiles (0, .05, ..., 1) per spot from dup.js oppDiag 'cal.' histograms.
   python3 sim/bench/humanbots_cal.py out1.json [out2.json ...] > sim/bench/humanbots_cal.json
   Cells: street|bucket|hu|mw, plus street|*|hu|mw pooled over buckets (used where a cell has < MIN samples)."""
import json, sys, collections
MIN = 150
H = collections.defaultdict(lambda: [0] * 40)
for fn in sys.argv[1:]:
    for line in open(fn):
        if not line.startswith('{'): continue
        d = json.loads(line).get('oppDiag', {})
        for k, v in d.items():
            if '.cal.' not in k: continue
            cell, eb = k.split('.cal.')[1].rsplit('.e', 1)
            st, b, m = cell.split('|')
            H[cell][int(eb)] += v
            H[st + '|*|' + m][int(eb)] += v
def quantiles(h):
    n = sum(h); out = []
    for q in [i / 20 for i in range(21)]:
        t = q * n; c = 0
        for i, x in enumerate(h):
            if c + x >= t and x > 0:
                out.append(round((i + (t - c) / x) / 40, 4)); break
            c += x
        else: out.append(1.0)
    out[0] = min(out[0], out[1]); return out
cal = {k: quantiles(h) for k, h in H.items() if sum(h) >= MIN}
cal['_n'] = {k: sum(h) for k, h in H.items()}
print(json.dumps(cal, sort_keys=True))
