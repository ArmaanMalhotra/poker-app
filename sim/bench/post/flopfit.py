"""Refit the realisation model of P.PreSolver to solved flops (flopval.js + refsolve.c evh=1): python3 sim/bench/post/flopfit.py <classes.json> <model.txt> <solved...>
The hand's share of the pot in the model is x / (x + y), x = e * pos * max(0.3, 1 + d (kappa (e - 0.5) + hv[class])); fitted: oop, ip, kappa, kip and
the class terms (playability() in js/ai/solver.js, plus pair terms). Leaves out one flop in five to check the fit."""
import json, sys, collections, re, numpy as np
from scipy.optimize import least_squares
J = json.load(open(sys.argv[1])); cls = np.array(J['cls']); name = J['name']; EQ = np.array(J['eq']); RK = '23456789TJQKA'
CO = np.array([(cls == c).sum() for c in range(169)])
combos = [(a, b) for a in range(52) for b in range(a)]  # any order works: only counts of shared cards by class are needed
def kc(a, b):
    ra, rb = a // 4, b // 4; hi, lo = max(ra, rb), min(ra, rb); return RK[hi] + RK[lo] + ('' if hi == lo else 's' if a % 4 == b % 4 else 'o')
idx = {n: i for i, n in enumerate(name)}; cc = [idx[kc(a, b)] for a, b in combos]; rep = {}
for i, c in enumerate(cc): rep.setdefault(c, combos[i])
CR = np.zeros((169, 169))
for c in range(169):
    s = set(rep[c])
    for i, (a, b) in enumerate(combos):
        if a not in s and b not in s: CR[c, cc[i]] += 1
CR /= CO[None, :]
SPR = {'rc': (45 - 2.5) / 5, 'rrc': (45 - 8) / 16, 'cc': 44 / 2}
model = {}
for l in open(sys.argv[2]):
    t = l.split(); model[(t[1], int(t[2]))] = np.array([float(x.split(':')[1]) for x in t[3:]])
raw = collections.defaultdict(dict)  # (line, p) -> flop -> class arrays
for f in sys.argv[3:]:
    for l in open(f):
        if not l.startswith('V '): continue
        t = l.split(); line = t[1].split('_')[0]; p = int(t[2]); a = np.zeros((169, 3))
        for x in t[3:]:
            k, v, e, w = x.split(':'); w = float(w); a[cls[int(k)]] += [w, w * float(v), w * float(e)]
        raw[(line, p)][t[1]] = a
hi = np.array([RK.index(n[0]) for n in name]); lo = np.array([RK.index(n[1]) for n in name]); pr = np.array([len(n) == 2 for n in name]); su = np.array([n[-1] == 's' for n in name])
gap = np.where(hi == 12, np.minimum(hi - lo, lo + 1), hi - lo)
def feats():
    o = ~pr; g = np.where(su, 0.7, 1.0)
    F = [('pr', pr * 1.0), ('prH', pr * np.maximum(0, hi - 5) / 7), ('s', o & su), ('g1', o * (gap <= 1) * g), ('g2', o * (gap == 2) * g), ('g3', o * (gap == 3) * g), ('g4', o * (gap == 4) * g), ('g6', o * (gap >= 6) * g), ('low', o * np.maximum(0, 8 - hi) / 6), ('bw', o * (lo >= 8)), ('ace', o * ((hi == 12) & (lo < 8)))]
    return [f[0] for f in F], np.array([np.asarray(f[1], float) for f in F]).T
FN, FM = feats()
BASE = dict(pr=0.044, prH=0, s=0.4352, g1=0.316, g2=0.2465, g3=0.0859, g4=-0.0766, g6=-0.1563, low=0.2352, bw=-0.06, ace=0)
P0 = np.array([0.0716, 0.25, 1.4853, 1.0207] + [BASE[k] for k in FN])
def share(par, line, p):
    oop, ip, kap, kip = par[:4]; hv = FM @ par[4:]; d = min(1, SPR[line] / 3.8219); w = model[(line, 1 - p)]
    mine, his = ((1 - oop * d, kap), (1 + ip * d, kip)) if p == 0 else ((1 + ip * d, kip), (1 - oop * d, kap))
    x = EQ * mine[0] * np.maximum(0.3, 1 + d * (mine[1] * (EQ - 0.5) + hv[:, None])); y = (1 - EQ) * his[0] * np.maximum(0.3, 1 + d * (his[1] * (0.5 - EQ) + hv[None, :]))
    m = CR * (x / (x + y + 1e-12)) * w[None, :] * CO[None, :] / CO[None, :]; return m @ np.ones(169) / (CR @ w)
def target(flops_ok):
    T = {}
    for line in SPR:
        if (line, 0) not in raw: continue
        r = []
        for p in (0, 1):
            w = model[(line, 1 - p)]; E = (CR * EQ) @ w / (CR @ w); v = np.full(169, np.nan); n = np.zeros(169)
            A = [a for k, a in raw[(line, p)].items() if flops_ok(k)]
            S = np.array([np.where(a[:, 0] > 0, a[:, 1] / np.maximum(a[:, 0], 1e-12), np.nan) for a in A]); Q = np.array([np.where(a[:, 0] > 0, a[:, 2] / np.maximum(a[:, 0], 1e-12), np.nan) for a in A])
            for c in range(169):
                ok = ~np.isnan(S[:, c]); n[c] = ok.sum()
                if n[c] < 3: continue
                dq = Q[ok, c] - Q[ok, c].mean(); b = ((dq * S[ok, c]).sum() + 0.02 * 1.4) / ((dq * dq).sum() + 0.02); v[c] = S[ok, c].mean() - b * (Q[ok, c].mean() - E[c])
            r.append([v, n, model[(line, p)] * CO])
        tot = sum(np.nansum(x[0] * x[2]) / (x[2] * ~np.isnan(x[0])).sum() for x in r)
        for p in (0, 1): T[(line, p)] = (r[p][0] / tot, r[p][1], r[p][2])
    return T
def resid(par, T, reg=True):
    o = []
    for (line, p), (v, n, w) in T.items():
        ok = ~np.isnan(v); ww = w / w.sum() * 169 + 0.05 * CO / CO.mean()  # hands outside the range count a little: their value is inflated, nobody expects them
        o.append((np.sqrt(ww) * (share(par, line, p) - np.nan_to_num(v)))[ok])
    if reg: o.append(0.35 * (par - P0))
    return np.concatenate(o)
def rms(par, T): r = resid(par, T, False); return float(np.sqrt((r * r).mean()))
keys = sorted({k for q in raw.values() for k in q}); fold = {k: i % 5 for i, k in enumerate(keys)}; print(len(keys), 'flops', {l: len(raw[(l, 0)]) for l in SPR if (l, 0) in raw})
full = target(lambda k: True); fit = least_squares(resid, P0, args=(full,)).x
oo = [], []
for q in range(5):
    tr, te = target(lambda k: fold[k] != q), target(lambda k: fold[k] == q or fold[k] == (q + 1) % 5); f = least_squares(resid, P0, args=(tr,)).x; oo[0].append(rms(P0, te)); oo[1].append(rms(f, te))
print('rms error, all flops: before %.3f after %.3f | held-out flops: before %.3f after %.3f' % (rms(P0, full), rms(fit, full), np.mean(oo[0]), np.mean(oo[1])))
print(json.dumps({'oop': round(fit[0], 4), 'ip': round(fit[1], 4), 'kappa': round(fit[2], 4), 'kip': round(fit[3], 4), 'q': {k: round(x, 4) for k, x in zip(FN, fit[4:])}}))
for (line, p), (v, n, w) in full.items():
    m, a = share(P0, line, p), share(fit, line, p); print(line, 'BB' if p == 0 else 'SB', '  '.join('%s %.2f>%.2f|%.2f' % (k, m[idx[k]], a[idx[k]], v[idx[k]]) for k in 'AJo KQo A8o A5o 33 66 99 KQs 98s J7o 64s'.split()), '(old>new|solved)')
