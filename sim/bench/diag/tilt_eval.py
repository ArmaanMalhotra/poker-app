"""Offline tilt-detector evaluation on sim/bench/diag/tilt_rows.js dumps: replays candidate per-seat scores hand by hand
(the score for hand t uses only hands < t, as Elite reads prof.tilt before the hand) and prints AUC and precision/recall
at the gate thresholds (0.15, 0.25, 0.4).  usage: python3 sim/bench/diag/tilt_eval.py rows.json [rows2.json ...]"""
import json, sys, math

def clamp(x, a, b): return a if x < a else b if x > b else x

def cur_rule(seq, p):
    """the shipped prof.tilt (elite.js afterHand), without the bad-beat trigger (needs all-in equities)"""
    st = dict(n=0, vS=0.25, vL=0.25, aS=0.3, aL=0.3, last=-999, tilt=0.0); out = []
    for r in seq:
        out.append(st['tilt'])
        k, vol, agg, acts, net = r[0], r[3], r[6], r[7], r[8]
        aggr = agg / acts if acts else st['aS']
        st['n'] += 1
        st['vS'] += (vol - st['vS']) * 0.16; st['vL'] += (vol - st['vL']) / min(st['n'] + 4, 200)
        st['aS'] += (aggr - st['aS']) * 0.16; st['aL'] += (aggr - st['aL']) / min(st['n'] + 4, 200)
        if net <= -0.45: st['last'] = k
        score = clamp((st['vS'] - st['vL']) / 0.15, 0, 1) + 0.8 * clamp((st['aS'] - st['aL']) / 0.2, 0, 1)
        recent = k - st['last'] <= 20
        st['tilt'] = clamp(score / 2.2, 0, 1) if recent and score >= 1.0 else st['tilt'] * 0.85
        if st['tilt'] < 0.05: st['tilt'] = 0
    return out

def new_rule(seq, p):
    """candidate: loss pressure (decayed sum of recent pot losses, in starting stacks) x behavioural shift"""
    st = dict(n=0, vS=0.25, vL=0.25, aS=0.3, aL=0.3, L=0.0, tilt=0.0, hs=0); out = []
    for r in seq:
        out.append(st['tilt'])
        k, vol, agg, acts, net, played = r[0], r[3], r[6], r[7], r[8], r[9]
        aggr = agg / acts if acts else st['aS']
        st['n'] += 1
        st['vS'] += (vol - st['vS']) * p['ks']; st['vL'] += (vol - st['vL']) / min(st['n'] + 4, 200)
        st['aS'] += (aggr - st['aS']) * p['ks']; st['aL'] += (aggr - st['aL']) / min(st['n'] + 4, 200)
        # loss pressure: losses add, wins pay it back, decays per hand
        st['L'] = max(0.0, st['L'] * p['ld'] - net)
        lp = clamp((st['L'] - p['l0']) / p['l1'], 0, 1)
        beh = clamp((st['vS'] - st['vL']) / p['vs'], 0, 1) + p['aw'] * clamp((st['aS'] - st['aL']) / 0.2, 0, 1)
        sc = lp * (p['b0'] + (1 - p['b0']) * clamp(beh / p['bn'], 0, 1))
        st['tilt'] = sc
    return out

def evaluate(pairs):
    pos = sum(t for t, s in pairs); res = []
    for thr in (0.15, 0.25, 0.4):
        tp = sum(1 for t, s in pairs if s >= thr and t); fp = sum(1 for t, s in pairs if s >= thr and not t)
        fn = pos - tp
        res.append((thr, tp / max(1, tp + fp), tp / max(1, pos)))
    xs = sorted(pairs, key=lambda x: x[1]); n1 = pos; n0 = len(pairs) - pos
    # AUC with ties
    rank = 0; i = 0; sr = 0.0
    while i < len(xs):
        j = i
        while j < len(xs) and xs[j][1] == xs[i][1]: j += 1
        avg = (i + j + 1) / 2.0
        sr += avg * sum(t for t, s in xs[i:j]); i = j
    auc = (sr - n1 * (n1 + 1) / 2.0) / max(1, n1 * n0)
    return auc, res

def run(files, rule, p):
    pairs = []
    for f in files:
        d = json.load(open(f)); by = {}
        for r in d['rows']: by.setdefault(r[1], []).append(r)
        for s, seq in by.items():
            sc = rule(seq, p)
            pairs += [(r[2], x) for r, x in zip(seq, sc)]
    return evaluate(pairs), sum(t for t, s in pairs) / len(pairs)

def show(lab, r):
    (auc, res), base = r
    print('%-40s base %.3f auc %.3f  ' % (lab, base, auc) + '  '.join('t%.2f P %.3f R %.3f' % x for x in res))

if __name__ == '__main__':
    files = sys.argv[1:]
    show('current', run(files, cur_rule, {}))
    P0 = dict(ks=0.16, ld=0.85, l0=0.6, l1=0.9, vs=0.15, aw=0.8, b0=0.3, bn=1.0)
    show('new default', run(files, new_rule, P0))
