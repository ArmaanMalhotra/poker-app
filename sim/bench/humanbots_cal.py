#!/usr/bin/env python3
"""Calibration table for sim/bench/humanbots.js from dup.js oppDiag e-histograms ('h:<pool>.cal.<cell>.e<bin>').
   python3 sim/bench/humanbots_cal.py run1.json [run2.json ...] > sim/bench/humanbots_cal.json
   Output: {pool: {cell: [e at quantiles 0, .05, ..., 1]}} for cells with >= MIN samples of that pool, plus '_all'
   (every run pooled) per cell and per street ('street|*|hu'). humanbots.js looks up pool cell -> pool street ->
   _all cell -> _all street. The histograms come from the bots' own play (their own earlier-street decisions shape
   which hands reach a spot), so the table is iterated: run, rebuild, re-run."""
import json, sys, collections
MIN, MIN_ALL = 120, 150
H = collections.defaultdict(lambda: collections.defaultdict(lambda: [0] * 40))
for fn in sys.argv[1:]:
    for line in open(fn):
        if not line.startswith('{'): continue
        d = json.loads(line).get('oppDiag', {})
        for k, v in d.items():
            if '.cal.' not in k: continue
            pool = k.split('.')[0][2:]
            cell, eb = k.split('.cal.')[1].rsplit('.e', 1)
            st, b, m = cell.split('|')
            for p in (pool, '_all'):
                H[p][cell][int(eb)] += v
                H[p][st + '|*|' + m][int(eb)] += v
def quantiles(h):
    n = sum(h); out = []
    for q in [i / 20 for i in range(21)]:
        t = q * n; c = 0
        for i, x in enumerate(h):
            if c + x >= t and x > 0:
                out.append(round((i + (t - c) / x) / 40, 4)); break
            c += x
        else: out.append(1.0)
    return out
cal = {}
for p, cells in H.items():
    lim = MIN_ALL if p == '_all' else MIN
    cal[p] = {c: quantiles(h) for c, h in cells.items() if sum(h) >= lim}
cal['_n'] = {p: {c: sum(h) for c, h in cells.items()} for p, cells in H.items()}
cal['_src'] = sys.argv[1:]
print(json.dumps(cal, sort_keys=True))
