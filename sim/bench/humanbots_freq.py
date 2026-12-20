#!/usr/bin/env python3
"""Achieved fold / raise rates of the human-model bots (dup.js oppDiag) vs the pool targets.
   python3 sim/bench/humanbots_freq.py run.json"""
import json, sys, collections
for fn in sys.argv[1:]:
    for line in open(fn):
        if not line.startswith('{'): continue
        r = json.loads(line); d = r.get('oppDiag', {})
        F = collections.Counter(); R = collections.Counter(); N = collections.Counter()
        for k, v in d.items():
            p = k.split('.')
            if len(p) < 3 or not p[0].startswith('h:'): continue
            if p[1] == 'face': N[p[2]] += v
            elif p[1] == 'fold': F[p[2]] += v
            elif p[1] == 'raise': R[p[2]] += v
        print(fn, r['opp'], 'target', r['target'], 'deals', r['deals'], 'bb/100 %.1f' % r['dupAivat']['mean'])
        agg = collections.defaultdict(lambda: [0, 0, 0])
        for c in sorted(N):
            st, b, m = c.split('|')
            for key in (st + '|' + m, ):
                a = agg[key]; a[0] += N[c]; a[1] += F[c]; a[2] += R[c]
            if N[c] >= 30: print('  %-8s n=%5d fold %.3f raise %.3f' % (c, N[c], F[c] / N[c], R[c] / N[c]))
        for k in sorted(agg):
            a = agg[k]; print('  %-8s n=%5d fold %.3f raise %.3f (all sizes)' % (k, a[0], a[1] / max(1, a[0]), a[2] / max(1, a[0])))
