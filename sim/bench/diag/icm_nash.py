"""Independent push/fold Nash solver with ICM (numpy), to check js/ai/icmpf.js. python3 sim/bench/diag/icm_nash.py
Written separately from the JS: combo-level ranges (1326 hands, exact card removal between the two players in the pot and by
the folders' ranges ignored), fictitious play, one caller at most, Malmuth-Harville by full enumeration of finish orders."""
import re, itertools, sys, os, numpy as np
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../..')
src = open(os.path.join(D, 'js/ai/preflop_data.js')).read()
m = re.search(r'matrix["\']?\s*:\s*["\']([0-9a-z]+)["\']', src).group(1)
A = '0123456789abcdefghijklmnopqrstuvwxyz'
M = np.array([(A.index(m[2*i])*36 + A.index(m[2*i+1]))/1000 for i in range(169*169)]).reshape(169, 169)
# class index as js/core/cards.js: row a = 12 - hi for suited (a<b) / offsuit (a>b), see CLASS_LABEL
R = 'AKQJT98765432'
combos = [(a, b) for a in range(52) for b in range(a)]
def cls(a, b):
    ra, rb = 12 - a//4, 12 - b//4                      # 0 = ace
    lo, hi = min(ra, rb), max(ra, rb)
    if ra == rb: return ra*13 + ra
    return lo*13 + hi if a % 4 == b % 4 else hi*13 + lo
C = np.array([cls(a, b) for a, b in combos])
ca, cb = np.array([x[0] for x in combos]), np.array([x[1] for x in combos])
OK = ((ca[:, None] != ca) & (ca[:, None] != cb) & (cb[:, None] != ca) & (cb[:, None] != cb)).astype(float)
E = M[C][:, C] * OK
def icm(st, pz):
    n = len(st); eq = np.zeros(n); alive = [i for i in range(n) if st[i] > 0]; tot = sum(st)
    for perm in itertools.permutations(alive, min(len(pz), len(alive))):
        p, rest = 1.0, tot
        for i in perm: p *= st[i]/rest; rest -= st[i]
        for k, i in enumerate(perm): eq[i] += p*pz[k]
    return eq
def solve(start, bb, ante, pz, iters=600):
    n = len(start); post = np.zeros(n); post[n-2] = min(bb/2, start[n-2]); post[n-1] = min(bb, start[n-1]); an = np.zeros(n); an[n-1] = min(ante, start[n-1]-post[n-1])
    val = (lambda s: icm(s, pz)) if pz else (lambda s: np.array(s, float))
    s0 = np.array(start, float) - post - an; pot = post.sum() + an.sum()
    J = [np.full(1326, .5) for _ in range(n-1)]; K = {(i, j): np.full(1326, .3) for i in range(n-1) for j in range(i+1, n)}
    # outcome values
    walk = s0.copy(); walk[n-1] += pot; Vw = val(walk)
    Vs, Vwin, Vlose = [], {}, {}
    for i in range(n-1):
        x = s0.copy(); x[i] += pot; Vs.append(val(x))
        for j in range(i+1, n):
            ti, tj = start[i]-an[i], start[j]-an[j]; e = min(ti, tj)
            oth = sum(post[k] for k in range(n) if k not in (i, j)) + an.sum()
            base = np.array(start, float) - post - an
            w = base.copy(); w[i] = ti + e + oth; w[j] = tj - e; Vwin[i, j] = val(w)
            l = base.copy(); l[i] = ti - e; l[j] = tj + e + oth; Vlose[i, j] = val(l)
    U = 1/1225
    for t in range(1, iters+1):
        lr = 1/(t+1) if t > 20 else .3
        fJ = [x.mean() for x in J]; fK = {k: v.mean() for k, v in K.items()}
        # value of reaching each seat unopened, for every player (for the folder's comparison)
        Un = [None]*n; Un[n-1] = Vw
        newJ, newK = {}, {}
        for i in range(n-2, -1, -1):
            comp = OK @ J[i]; winj = E.T @ J[i] if False else None
            # callers' response
            evJ = np.zeros(1326); stay = 1.0; vAll = np.zeros(n)
            for j in range(i+1, n):
                eqc = (E @ J[i]) / np.maximum(comp, 1e-12)        # caller's equity vs the jam range
                call = eqc*Vlose[i, j][j] + (1-eqc)*Vwin[i, j][j]
                # fold: later players may still call; the folder gets the average over what follows
                fol = np.zeros(1); st2 = 1.0; vf = 0
                for k in range(j+1, n):
                    pw = (J[i] @ E @ K[i, k]) / max(J[i] @ OK @ K[i, k], 1e-12) if fK[i, k] > 0 else 0
                    vf += st2*fK[i, k]*(pw*Vwin[i, k][j] + (1-pw)*Vlose[i, k][j]); st2 *= 1-fK[i, k]
                vf += st2*Vs[i][j]
                newK[i, j] = (call > vf).astype(float)
                cm = (OK @ K[i, j])*U                                # prob j holds a calling hand given the jammer's cards
                we = (E @ K[i, j])*U
                evJ += stay*(we*Vwin[i, j][i] + (cm-we)*Vlose[i, j][i]); stay = stay*(1-cm)
                pw = (J[i] @ E @ K[i, j]) / max(J[i] @ OK @ K[i, j], 1e-12)
            evJ += stay*Vs[i][i]
            # value to everyone if i jams (averages)
            st2 = 1.0
            for j in range(i+1, n):
                pw = (J[i] @ E @ K[i, j]) / max(J[i] @ OK @ K[i, j], 1e-12)
                vAll += st2*fK[i, j]*(pw*Vwin[i, j] + (1-pw)*Vlose[i, j]); st2 *= 1-fK[i, j]
            vAll += st2*Vs[i]
            newJ[i] = (evJ > Un[i+1][i]).astype(float)
            Un[i] = fJ[i]*vAll + (1-fJ[i])*Un[i+1]
        for i in newJ: J[i] += lr*(newJ[i]-J[i])
        for k in newK: K[k] += lr*(newK[k]-K[k])
    return [100*x.mean() for x in J], {k: 100*v.mean() for k, v in K.items()}
CASES = [('HU 5bb', [500, 500], 100, 0, None), ('HU 10bb', [1000, 1000], 100, 0, None), ('HU 15bb', [1500, 1500], 100, 0, None), ('HU 20bb', [2000, 2000], 100, 0, None),
  ('4-max bubble 50/30/20, 10bb each', [1000]*4, 100, 0, [50, 30, 20]), ('3 left 80/20, 10bb each', [1000]*3, 100, 0, [80, 20]),
  ('3 left 80/20, 15/15/3 + ante', [2100, 2100, 800], 150, 150, [80, 20]), ('5 left 80/20 uneven, ante', [1700, 900, 600, 400, 1400], 100, 100, [80, 20])]
if __name__ == '__main__':
    for name, st, bb, an, pz in CASES:
        J, K = solve(st, bb, an, pz)
        print('%-36s jam %s | call %s' % (name, ' '.join('%.1f' % x for x in J), ' '.join('%d<%d %.1f' % (i, j, v) for (i, j), v in K.items())), flush=True)
