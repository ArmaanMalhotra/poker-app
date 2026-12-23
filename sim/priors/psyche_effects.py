#!/usr/bin/env python3
"""Within-player effects of psychological states on play (research/v3/psyche.md). python sim/priors/psyche_effects.py <dir with *.npz>
Linear probability: outcome minus its cell mean (stake x table size x position x stack x facing size ...), player fixed effects,
player-clustered SE. Prints percentage points +- 95% CI. Events themselves are excluded."""
import glob, sys
import numpy as np
X = []; Z = []; off = 0; KIND = int(sys.argv[2]) if len(sys.argv) > 2 else -1  # one row kind per run keeps memory small
for f in sorted(glob.glob(sys.argv[1] + '/*.npz')):
    d = np.load(f); x = d['x']; hi = '600' in f or '1000' in f
    if KIND >= 0: x = x[x[:, 0] == KIND]
    x[:, 4] += off; x[:, 5] = np.where(x[:, 5] >= 0, x[:, 5] + off, -1); X.append(np.c_[x, np.full(len(x), hi, np.float32)])
    if len(d['size']): s = d['size'].astype(float); s[:, 0] += off; Z.append(s)
    off += int(d['npl'])
X = np.concatenate(X); Z = np.concatenate(Z)
K, CELL, Y, Y2, PL, OPP, SL, SW, TL, TW, VSW, SHB, SHV, CUM, HS, RA, RK, TP, FX, HI = range(20)
def dm(v, g, w=None):
    s = np.bincount(g, v); n = np.bincount(g); return v - (s / np.maximum(1, n))[g]
def fe(sel, ycol, D, two=False, lab=None):
    y = X[sel, ycol]; g = np.unique(X[sel, PL], return_inverse=True)[1]; c = np.unique(X[sel, CELL], return_inverse=True)[1]
    gs = [g, c] + ([np.unique(X[sel, OPP], return_inverse=True)[1]] if two else [])
    M = np.c_[y, D].astype(float)
    for it in range(8 if two else 5):
        for q in gs:
            for j in range(M.shape[1]): M[:, j] = dm(M[:, j], q)
    A = M[:, 1:]; yy = M[:, 0]; XtX = A.T @ A; b = np.linalg.solve(XtX, A.T @ yy); e = yy - A @ b
    S = np.zeros_like(XtX); U = np.stack([np.bincount(g, A[:, j] * e) for j in range(A.shape[1])], 1); S = U.T @ U; I = np.linalg.inv(XtX); V = I @ S @ I
    return b, V, [int(D[:, j].sum()) for j in range(D.shape[1])]
def show(name, sel, ycol, D, labs, two=False, contrast=None):
    if not len(D): return
    b, V, n = fe(sel, ycol, D, two); base = X[sel, ycol].mean()
    print(flush=True, end='') or print(f'{name:34s} base {100*base:5.1f}%  ' + '  '.join(f'{l} {100*b[i]:+5.2f}±{196*V[i,i]**.5:.2f} (n={n[i]})' for i, l in enumerate(labs)) + (f'  | {labs[contrast[0]]}-{labs[contrast[1]]} {100*(b[contrast[0]]-b[contrast[1]]):+.2f}±{196*(V[contrast[0],contrast[0]]+V[contrast[1],contrast[1]]-2*V[contrast[0],contrast[1]])**.5:.2f}' if contrast else ''))
ev = (X[:, TL] != 0) & (X[:, TW] != 0)
KN = {k: v for k, v in {0: [('vpip', Y), ('pfr', Y2)], 3: [('fold to open', Y), ('3-bet', Y2)], 1: [('fold vs bet', Y), ('raise vs bet', Y2)], 2: [('bet unopened', Y)]}.items() if KIND in (-1, k)}
def windows(x, w=10):
    return np.c_[(x[:, SL] <= w), (x[:, SW] <= w), (x[:, TL] > 0) & (x[:, TL] <= w), (x[:, TW] > 0) & (x[:, TW] <= w)].astype(float)
for g, gn in ((None, 'ALL'), (1, '600-1000NL'), (0, '25-50NL')):
    print(f'\n== {gn}: 10 hands after a big loss / big win, and before one (>= half a stack and 20bb)')
    for k in KN:
        s = ev & (X[:, K] == k) & ((X[:, HI] == g) if g is not None else True)
        for nm, yc in KN[k]: show(nm, s, yc, windows(X[s]), ['afterL', 'afterW', 'preL', 'preW'], contrast=(0, 1))
print('\n== decay of the after-loss effect: hands 1-3, 4-10, 11-20, 21-40')
for k in KN:
    s = ev & (X[:, K] == k)
    for nm, yc in KN[k]:
        x = X[s]; D = np.c_[[(x[:, SL] >= a) & (x[:, SL] <= b) for a, b in ((1, 3), (4, 10), (11, 20), (21, 40))]].T.astype(float); show(nm, s, yc, D, ['1-3', '4-10', '11-20', '21-40'])
print('\n== loss pressure tp (Elite\'s own tL): 0.6-1.2 stacks, > 1.2 stacks')
for k in KN:
    s = ev & (X[:, K] == k)
    for nm, yc in KN[k]: x = X[s]; show(nm, s, yc, np.c_[(x[:, TP] > .6) & (x[:, TP] <= 1.2), x[:, TP] > 1.2].astype(float), ['.6-1.2', '>1.2'])
print('\n== session result so far: down > 100bb, up > 100bb (within player)')
for k in KN:
    s = ev & (X[:, K] == k)
    for nm, yc in KN[k]: x = X[s]; show(nm, s, yc, np.c_[x[:, CUM] < -100, x[:, CUM] > 100].astype(float), ['down', 'up'], contrast=(0, 1))
print('\n== hands into the session: 51-150, 151-300, > 300')
for k in KN:
    s = ev & (X[:, K] == k)
    for nm, yc in KN[k]: x = X[s]; show(nm, s, yc, np.c_[(x[:, HS] > 50) & (x[:, HS] <= 150), (x[:, HS] > 150) & (x[:, HS] <= 300), x[:, HS] > 300].astype(float), ['51-150', '151-300', '>300'])
print('\n== revenge: facing the player who won the big pot off you (<= 30 hands ago), vs facing anyone else in the same window; player + bettor effects')
for k in [k for k in (1, 3) if k in KN]:
    s = ev & (X[:, K] == k) & (X[:, OPP] >= 0)
    for nm, yc in KN[k]: x = X[s]; w = x[:, SL] <= 30; show(nm, s, yc, np.c_[w, w & (x[:, VSW] == 1)].astype(float), ['after loss', 'extra vs the winner'], two=True)
print('\n== after the bettor showed down a river bluff (<= 20 hands): witnesses, victims (faced that river bet); player + bettor effects; FTP / PTY only')
for k in [k for k in (1, 3) if k in KN]:
    s = (X[:, K] == k) & (X[:, OPP] >= 0)
    for nm, yc in KN[k]: x = X[s]; w = x[:, SHB] <= 20; show(nm, s, yc, np.c_[w & (x[:, SHV] == 0), w & (x[:, SHV] == 1)].astype(float), ['witness', 'victim'], two=True)
print('\n== aggression: per +10pp of the bettor\'s long-run aggression (player effects); per +10pp of its last-10-hands aggression (player + bettor effects)')
for k in [k for k in (1, 3) if k in KN]:
    for g, gn in ((None, 'ALL'), (1, 'high'), (0, 'low')):
        s = (X[:, K] == k) & (X[:, RA] >= 0) & (X[:, RK] >= 0) & ((X[:, HI] == g) if g is not None else True)
        for nm, yc in KN[k]:
            x = X[s]; show(nm + ' long-run ' + gn, s, yc, 10 * x[:, [RK]], ['/10pp']); show(nm + ' last 10 ' + gn, s, yc, 10 * x[:, [RA]], ['/10pp'], two=True)
if KIND not in (-1, 1): sys.exit()
print('\n== river bets shown down: share with nothing (hole cards add nothing) by size, bet or raise')
for g, gn in ((1, 'high'), (0, 'low')):
    for r in (0, 1):
        z = Z[(Z[:, 1] == g) & (Z[:, 7] == r)]
        print(gn, 'raise' if r else 'bet', '  '.join(f'{lo}-{hi}: {100*q[:,3].mean():.0f}% air, {100*(q[:,4]>=3).mean():.0f}% trips+ (n={len(q)})' for lo, hi in ((0, .4), (.4, .7), (.7, 1), (1, 1.6), (1.6, 99)) for q in [z[(z[:, 2] >= lo) & (z[:, 2] < hi)]] if len(q) > 9))
# per-player size-strength correlation (Fisher z), method of moments for the spread between players
zs = []
for p in np.unique(Z[:, 0]):
    q = Z[(Z[:, 0] == p) & (Z[:, 7] == 0)]
    if len(q) >= 8 and q[:, 2].std() > 0 and q[:, 4].std() > 0: zs.append((np.arctanh(np.clip(np.corrcoef(np.log(np.maximum(.05, q[:, 2])), q[:, 4])[0, 1], -.98, .98)), len(q)))
zs = np.array(zs)
if len(zs): w = zs[:, 1] - 3; m = (w * zs[:, 0]).sum() / w.sum(); q = (w * (zs[:, 0] - m) ** 2).sum(); t2 = max(0, (q - (len(zs) - 1)) / (w.sum() - (w ** 2).sum() / w.sum())); print(f'size-strength Fisher z per player: mean {m:.2f}, between-player sd {t2**.5:.2f} ({len(zs)} players with >= 8 shown river bets)')
