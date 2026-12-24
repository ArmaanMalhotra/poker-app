#!/usr/bin/env python3
"""Decision rows with psychological state, from psyche_extract.py output -> one .npz per site-stake (raw human data: keep out of the repo).
   python sim/priors/psyche_rows.py <dir with *.pkl>      (needs numpy)
A 'session' = one player's consecutive hands at one table (gap <= 30 min). State is what is known BEFORE the hand."""
import glob, os, pickle, sys
from collections import Counter
from multiprocessing import Pool
import numpy as np
RK = '23456789TJQKA'
def cat(cs):  # hand category 0..8 of a card list (no kickers)
    r = [RK.index(c[0]) for c in cs]; s = [c[1] for c in cs]; cr = Counter(r); m = sorted(cr.values(), reverse=True)
    def st(x):
        x = set(x) | ({-1} if 12 in x else set())
        return any(all(k + i in x for i in range(5)) for k in range(-1, 9))
    fs = [k for k, v in Counter(s).items() if v >= 5]
    if fs and st([a for a, b in zip(r, s) if b == fs[0]]): return 8
    if m[0] == 4: return 7
    if m[0] == 3 and len(m) > 1 and m[1] >= 2: return 6
    if fs: return 5
    if st(r): return 4
    if m[0] == 3: return 3
    if m[0] == 2 and len(m) > 1 and m[1] == 2: return 2
    return 1 if m[0] == 2 else 0
def cards(s): return [s[i:i + 2] for i in range(0, len(s), 2)]
def weak(hole, board):  # the hole cards add nothing to the board's own category (air, or playing the board)
    b = cards(board); return cat(cards(hole) + b) <= cat(b)
def sz(x): return 0 if x < .4 else 1 if x < .7 else 2 if x < 1.0 else 3 if x < 1.6 else 4
COL = ['kind', 'cell', 'y', 'y2', 'pl', 'opp', 'sl', 'sw', 'tl', 'tw', 'vsW', 'shB', 'shBv', 'cum', 'hs', 'ra', 'rk', 'tp', 'fx']
# kind 0 preflop first decision (y vpip, y2 raise), 1 facing a postflop bet (y fold, y2 raise), 2 not facing a bet postflop (y bet), 3 preflop facing exactly one raise (y fold, y2 re-raise)
# sl / sw: own hands since the last big loss / win (999 none); tl / tw: own hands until the next one; vsW: 1 if the bettor won that big loss
# shB: hands since the bettor showed a bluff at this table (999), shBv: 1 if this player was beaten or folded in that hand's river
# cum: session net (bb) so far, hs: hands into the session, ra: bettor's aggressive share of actions in the last 10 hands it played, rk: its long-run share, tp: lossPressure
def job(fn):
    T = pickle.load(open(fn, 'rb')); tag = os.path.basename(fn)[:-4]; hi = 1 if '600' in tag or '1000' in tag else 0
    rows = []; ids = {}; size = []
    def pid(p): return ids.setdefault(p, len(ids))
    longrun = {}
    for v in T.values():
        for r in v:
            for a in r[7]:
                L = longrun.setdefault(pid(r[2][a[0]]), [0, 0]); L[1] += 1; L[0] += a[2] in 'br'
    for v in T.values():
        S = {}; pend = {}; bluff = {}; rec = {}
        for hi_, (t, n, pl, st, net, hole, board, acts, sd) in enumerate(v):
            P = [pid(p) for p in pl]; first = {}; nr0 = 1; cnt = {}
            for q in P:
                s = S.get(q)
                if s is None or t - s['t'] > 1800: S[q] = s = dict(t=t, sl=999, sw=999, lw=-1, cum=0., hs=0, tl=0., rows=[]); 
                s['t'] = t
            live = n; folded = set(); aggr = -1; bets = {}
            hr = []
            for (p, street, k, fx, last, nr) in acts:
                q = P[p]; s = S[q]; e = P[last] if last >= 0 else -1; sb = min(3, int((st[p] >= 25)) + (st[p] >= 60) + (st[p] >= 130))
                bl = bluff.get(e); shb = hi_ - bl[0] if bl else 999; shv = 1 if bl and q in bl[1] else 0
                R = rec.get(e, []); ra = (sum(x[0] for x in R) / max(1, sum(x[1] for x in R))) if len(R) >= 5 else -1; LR = longrun.get(e, [0, 0]); rk = LR[0] / LR[1] if LR[1] >= 100 else -1
                com = [q, e, s['sl'], s['sw'], -1, -1, 1 if e >= 0 and e == s['lw'] else 0, shb, shv, s['cum'], s['hs'], ra, rk, s['tl'], fx]
                b = None
                if street == 0:
                    if p not in first:
                        first[p] = 1; b = [0, ((((hi * 10 + min(n, 9)) * 10 + p) * 3 + min(nr - 1, 2)) * 4 + sb), int(k in 'crb'), int(k in 'rb')]
                        hr.append((q, b + com))
                    if nr == 2 and k != 'x': hr.append((q, [3, ((hi * 10 + min(n, 9)) * 10 + p) * 25 + sb * 5 + sz(fx / 2), int(k == 'f'), int(k == 'r')] + com))
                elif k == 'x' or k == 'b': hr.append((q, [2, ((((hi * 4 + street) * 4 + min(live, 4) - 1) * 3 + (0 if aggr < 0 else 1 if aggr == p else 2)) * 4 + sb) * 2 + int(any(a2[1] == street and a2[2] == 'x' for a2 in acts[:acts.index((p, street, k, fx, last, nr))] )), int(k == 'b'), 0] + com))
                else: hr.append((q, [1, (((hi * 4 + street) * 4 + min(live, 4) - 1) * 5 + sz(fx)) * 8 + sb * 2 + int(nr > 1), int(k == 'f'), int(k == 'r')] + com))
                c = cnt.setdefault(q, [0, 0]); c[1] += 1; c[0] += k in 'br'
                if k in 'br': aggr = p
                if k == 'f': live -= 1
            for q, r in hr: S[q]['rows'].append((S[q]['hs'], r))
            for q, c in cnt.items(): R = rec.setdefault(q, []); R.append(c); del R[:-10]
            # river bets shown down
            ra_ = [a for a in acts if a[1] == 3 and a[2] in 'br']
            if ra_ and sd and ra_[-1][0] in sd and len(board) == 10:
                p = ra_[-1][0]
                if hole[p]:
                    w = weak(hole[p], board); size.append((P[p], hi, ra_[-1][3], int(w), cat(cards(hole[p]) + cards(board)), len(sd), net[p] if net else 0, int(ra_[-1][2] == 'r')))
                    if w: bluff[P[p]] = (hi_, set(P[a[0]] for a in acts if a[1] == 3 and a[0] != p))
            for i, q in enumerate(P):
                s = S[q]; s['hs'] += 1; s['sl'] += s['sl'] < 999; s['sw'] += s['sw'] < 999
                if not net: continue
                x = net[i]; s['cum'] += x
                if abs(x) > 1.5 or x < 0: s['tl'] = max(0, s['tl'] * .85 - x / max(20, min(100, st[i])))
                if x <= -20 and x <= -.5 * min(100, st[i]):
                    s['sl'] = 1; s['lw'] = P[max(range(n), key=lambda j: net[j])]
                    for h0, r in s['rows'][::-1]:
                        if r[8] >= 0: break
                        r[8] = s['hs'] - h0 - 1
                elif x >= 20 and x >= .5 * min(100, st[i]):
                    s['sw'] = 1
                    for h0, r in s['rows'][::-1]:
                        if r[9] >= 0: break
                        r[9] = s['hs'] - h0 - 1
                if len(s['rows']) > 400: rows.extend(r for _, r in s['rows'][:-200]); s['rows'] = s['rows'][-200:]
            for q in P: pass
        for s in S.values(): rows.extend(r for _, r in s['rows'])
    np.savez_compressed(fn[:-4] + '.npz', x=np.array(rows, dtype=np.float32), size=np.array(size, dtype=np.float32), npl=len(ids))
    return tag, len(rows), len(size), len(ids)
if __name__ == '__main__':
    fs = [f for f in glob.glob(sys.argv[1] + '/*.pkl') if os.path.getsize(f) > 100]
    with Pool(2) as p:
        for r in p.imap_unordered(job, fs): print(r, flush=True)
