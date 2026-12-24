#!/usr/bin/env python3
"""Do some players react much more than others? Between-player sd of a state's effect (log-odds), DerSimonian-Laird over players with
   >= 12 decisions in the state (research/v3/psyche.md). Also the 'ahead' effect with finer stack cells. python sim/priors/psyche_spread.py <dir with *.npz>"""
import glob, sys
import numpy as np
D = {}
for f in sorted(glob.glob(sys.argv[1] + '/*.npz')):
    x = np.load(f)['x']; x = x[(x[:, 8] != 0) & (x[:, 9] != 0)]
    for k, yc, nm in ((0, 2, 'vpip'), (0, 3, 'pfr'), (3, 3, '3-bet'), (1, 2, 'fold vs bet'), (2, 2, 'bet unopened')):
        q = x[x[:, 0] == k]; c = np.unique(q[:, 1], return_inverse=True)[1]; e = (np.bincount(c, q[:, yc]) / np.bincount(c))[c]; e = np.clip(e, .01, .99); u = q[:, yc] - e; v = e * (1 - e); g = np.unique(q[:, 4], return_inverse=True)[1]; n = g.max() + 1
        for st, w in (('after big loss (<=10)', q[:, 6] <= 10), ('after big win (<=10)', q[:, 7] <= 10), ('session > +100bb', q[:, 13] > 100), ('session < -100bb', q[:, 13] < -100)):
            a = np.bincount(g[w], minlength=n); I1 = np.bincount(g[w], v[w], n); U1 = np.bincount(g[w], u[w], n); I0 = np.bincount(g[~w], v[~w], n); U0 = np.bincount(g[~w], u[~w], n)
            ok = (a >= 12) & (np.bincount(g[~w], minlength=n) >= 60) & (I1 > .5) & (I0 > 1)
            D.setdefault((nm, st), []).append(np.c_[(U1 / np.maximum(I1, 1e-9) - U0 / np.maximum(I0, 1e-9))[ok], (1 / np.maximum(I1, 1e-9) + 1 / np.maximum(I0, 1e-9))[ok]])
for key, L in D.items():
    z = np.concatenate(L); w = 1 / z[:, 1]; m = (w * z[:, 0]).sum() / w.sum(); Q = (w * (z[:, 0] - m) ** 2).sum(); k = len(z); t2 = max(0, (Q - (k - 1)) / (w.sum() - (w ** 2).sum() / w.sum())); w2 = 1 / (z[:, 1] + t2); m2 = (w2 * z[:, 0]).sum() / w2.sum()
    print(f'{key[0]:13s} {key[1]:22s} mean {m2:+.3f} +- {1.96 / w2.sum() ** .5:.3f}   between-player sd {t2 ** .5:.2f}   (Q/df {Q / max(1, k - 1):.2f}, {k} players)')
