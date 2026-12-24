#!/usr/bin/env python3
"""Does a psychology read predict what the player does NEXT? Prequential (one-step-ahead) log loss on HandHQ, per player, in time order
   (research/v3/psyche.md). Population means come from the OTHER stake group. python sim/priors/psyche_predict.py <psy dir>
   Every model has the player's own running base rate; it adds: pop = the state's population effect, fixed; own = the player's own effect,
   learned from zero; both = learned from the population effect. Gain in 1e-4 nats per in-state decision, +- 95% CI over players."""
import glob, math, sys
import numpy as np
def load(g):
    L = []; off = 0
    for f in sorted(glob.glob(sys.argv[1] + '/*.npz')):
        if ('600' in f or '1000' in f) != (g == 'hi'): continue
        d = np.load(f); x = d['x']; x = x[(x[:, 8] != 0)].astype(np.float64); x[:, 4] += off; z = d['size'].astype(np.float64)
        if len(z): z[:, 0] += off
        L.append((x, z)); off += int(d['npl'])
    return np.concatenate([a for a, _ in L]), np.concatenate([b for _, b in L if len(b)])
def lor(y, e, w):  # one-step log-odds effect in-state
    return (y[w] - e[w]).sum() / max(1e-9, (e[w] * (1 - e[w])).sum())
def ekf(pl, y, e, w, m0, s0, q=2e-5, sb=.5):
    out = np.zeros(len(y)); S = {}
    for i in range(len(y)):
        st = S.get(pl[i])
        if st is None: st = S[pl[i]] = [0., m0, sb * sb, 0., s0 * s0]
        b, d, A, B, C = st; x = w[i]; z = math.log(e[i] / (1 - e[i])) + b + x * d; p = min(.99, max(.01, 1 / (1 + math.exp(-z)))); out[i] = -math.log(p if y[i] else 1 - p)
        g1 = A + x * B; g2 = B + x * C; s = g1 + x * g2; I = p * (1 - p); k = 1 / (s + 1 / I); r = (y[i] - p) / I
        st[0] = b + k * g1 * r; st[1] = d + k * g2 * r; st[2] = min(sb * sb, A - k * g1 * g1 + q); st[3] = B - k * g1 * g2; st[4] = min(s0 * s0, C - k * g2 * g2 + (q if s0 else 0))
    return out
def rep(nm, pl, w, L0, L):
    m = w != 0; g = np.unique(pl[m], return_inverse=True)[1]; o = []
    for k, v in L.items():
        d = (L0 - v)[m]; s = np.bincount(g, d); n = np.bincount(g); mu = s.sum() / n.sum(); se = ((s - mu * n) ** 2).sum() ** .5 / n.sum(); o.append(f'{k} {1e4*mu:+6.1f}±{1.96e4*se:.1f}')
    print(f'{nm:44s} n={int(m.sum()):6d}  ' + '   '.join(o), flush=True)
D = {g: load(g) for g in ('lo', 'hi')}
def cellrate(c, y):
    c = np.unique(c, return_inverse=True)[1]; return np.clip(np.bincount(c, y)[c] / np.bincount(c)[c], .01, .99)
eff = {}
T = [('3-bet after a big loss (<=10)', 3, 3, lambda x: x[:, 6] <= 10), ('3-bet after a big loss (<=3)', 3, 3, lambda x: x[:, 6] <= 3), ('fold to open after a big loss', 3, 2, lambda x: x[:, 6] <= 10), ('open / raise first decision after a big loss', 0, 3, lambda x: x[:, 6] <= 10), ('fold vs postflop bet after a big loss', 1, 2, lambda x: x[:, 6] <= 10), ('bet when it could, after a big loss', 2, 2, lambda x: x[:, 6] <= 10),
     ('3-bet after a big win', 3, 3, lambda x: x[:, 7] <= 10), ('fold vs postflop bet, up > 100bb', 1, 2, lambda x: x[:, 13] > 100), ('3-bet, down > 100bb', 3, 3, lambda x: x[:, 13] < -100)]
for nm, k, yc, fw in ([] if 'river' in sys.argv else T):
    R = {}
    for g in D: x = D[g][0]; x = x[x[:, 0] == k]; y = x[:, yc]; e = cellrate(x[:, 1], y); w = fw(x).astype(float); R[g] = (x[:, 4].astype(int), y, e, w); eff[g] = lor(y, e, w > 0) - lor(y, e, w == 0)
    for g, o in (('lo', 'hi'), ('hi', 'lo')):
        pl, y, e, w = R[g]; keep = np.isin(pl, np.unique(pl[w > 0])); pl, y, e, w = pl[keep], y[keep], e[keep], w[keep]; m = eff[o]
        L0 = ekf(pl, y, e, w, 0., 0.); rep(f'{nm} [{g}] pop {m:+.2f}', pl, w, L0, {'pop': ekf(pl, y, e, w, m, 0.), 'own': ekf(pl, y, e, w, 0., .35), 'both': ekf(pl, y, e, w, m, .35)})
print('\nshown river bets: was it a bluff (nothing)? reference = indifference share b / (1 + 2b)')
def zz(z): b = np.maximum(.05, z[:, 2]); return np.clip(b / (1 + 2 * b), .05, .47)
def cell(z): return z[:, 7] * 5 + np.digitize(z[:, 2], (.4, .7, 1.0, 1.6))
for g, o in (('lo', 'hi'), ('hi', 'lo')):
    z = D[g][1]; q = D[o][1]; pl = z[:, 0].astype(int); y = z[:, 3]; e0 = zz(z); c = cell(z).astype(int); r = np.array([np.clip((q[cell(q) == j, 3].sum() + 5 * .2) / ((cell(q) == j).sum() + 5), .02, .5) for j in range(10)]); ep = r[c]; one = np.ones(len(y)); x = np.clip(np.log(np.maximum(.05, z[:, 2]) / .6) / .6, -1.5, 1.5)
    ll = lambda p: -np.where(y > 0, np.log(p), np.log(1 - p)); L0 = ll(e0)
    rep(f'[{g}] vs equilibrium share, own only', pl, one, L0, {'from neutral: base': ekf(pl, y, e0, one * 0, 0., 0., sb=.5), 'base + size': ekf(pl, y, e0, np.log(np.maximum(.05, z[:, 2]) / .6) / .6, 0., .4, sb=.5)})
    rep(f'[{g}] vs equilibrium share', pl, one, L0, {'pop table': ll(ep), 'pop + own base': ekf(pl, y, ep, one * 0, 0., 0., sb=.5), '+ own size slope': ekf(pl, y, ep, x, 0., .4, sb=.5)})
