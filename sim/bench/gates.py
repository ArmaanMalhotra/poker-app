#!/usr/bin/env python3
"""Phase 2 gate table from a sim/bench/gates.sh run directory: python3 sim/bench/gates.py <dir> > table.md

Reads every <job>.json (one dup.js JSON line). Jobs are paired by name: X and X_off are the same deals (same seed,
blocks, session length) with exploitation on/off, so their per-deal AIVAT values (perDealAivat) are differenced deal by
deal. All CIs are 95%, mean +- 1.96 sd/sqrt(n) over deals (each deal = mean over its seat rotations)."""
import json, sys, os, glob, math, random

D = sys.argv[1]
R = {}
for f in sorted(glob.glob(os.path.join(D, '*.json'))):
    try:
        R[os.path.basename(f)[:-5]] = json.loads(open(f).read().strip().splitlines()[-1])
    except Exception:
        pass


def ci(xs):
    n = len(xs)
    if n < 2:
        return None
    m = sum(xs) / n
    sd = math.sqrt(sum((x - m) ** 2 for x in xs) / (n - 1))
    return {'mean': 100 * m, 'half': 196 * sd / math.sqrt(n), 'n': n}


def fmt(c):
    return '—' if not c else f"{c['mean']:+.1f} ± {c['half']:.1f}"


def jfmt(d):  # dup.js CI dict
    return '—' if not d else f"{d['mean']:+.1f} ± {d['half']:.1f}"


def sig(c, d=None):
    c = c or d
    if not c:
        return '—'
    lo, hi = c['mean'] - c['half'], c['mean'] + c['half']
    return 'win' if lo > 0 else 'LOSS' if hi < 0 else 'n.s.'


def paired(a, b, lo=0, hi=None):
    """per-deal on-off over deals k in [lo, hi) of each session (k = index within the session)"""
    x, y = R[a].get('perDealAivat'), R[b].get('perDealAivat')
    if not x or not y:
        return None
    H = R[a]['handsPerBlock']
    if H != R[b]['handsPerBlock']:
        return None
    n = min(len(x), len(y))
    return ci([x[i] - y[i] for i in range(n) if lo <= i % H < (hi or H)])


def seg(a, lo=0, hi=None):
    x = R[a].get('perDealAivat')
    if not x:
        return None
    H = R[a]['handsPerBlock']
    return ci([v for i, v in enumerate(x) if lo <= i % H < (hi or H)])


def bucket_curve(xs, H, B):
    out = []
    for j in range(0, H, B):
        v = [xs[i] for i in range(len(xs)) if j <= i % H < j + B]
        out.append(100 * sum(v) / len(v) if v else float('nan'))
    return out


def hands_to_80(xs, H, B):
    """first bucket end where the 3-bucket moving average reaches 80% of the long-run rate (mean of the session's
    second half). None if the long-run rate is not significantly > 0."""
    late = [xs[i] for i in range(len(xs)) if i % H >= H // 2]
    L = ci(late)
    if not L or L['mean'] - L['half'] <= 0:
        return None, L
    cv = bucket_curve(xs, H, B)
    for j in range(len(cv)):
        w = [c for c in cv[max(0, j - 1):j + 2] if c == c]
        if w and sum(w) / len(w) >= 0.8 * L['mean']:
            return (j + 1) * B, L
    return H, L


def boot_h80(xs, H, B, nb=300):
    """block bootstrap (sessions resampled) of hands_to_80 -> (p10, p90) or None"""
    S = len(xs) // H
    if S < 3:
        return None
    rng = random.Random(1)
    blocks = [xs[s * H:(s + 1) * H] for s in range(S)]
    hs = []
    for _ in range(nb):
        ys = []
        for _ in range(S):
            ys += blocks[rng.randrange(S)]
        h, _L = hands_to_80(ys, H, B)
        hs.append(h if h is not None else H * 2)
    hs.sort()
    return hs[int(0.1 * nb)], hs[int(0.9 * nb)]


def tname(n):
    return 'HU' if n.startswith('hu_') else '6-max'


def oppname(n):
    s = n.split('_', 1)[1]
    s = s[:-4] if s.endswith('_off') else s
    return s.replace('s_', 's:', 1) if s.startswith('s_') else s


print(f"# Phase 2 gates: {os.path.basename(os.path.normpath(D))}\n")
pv = os.path.join(D, 'provenance.txt')
if os.path.exists(pv):
    print('Provenance: `' + ' | '.join(l.strip() for l in open(pv) if l.strip() and not l.startswith('MD5') and '=' in l)[:400] + '`\n')
print('Elite bb/100 (positive = Elite wins), dup + AIVAT-lite, 95% CI over deals. "deals" = distinct deal sequences x sessions; '
      'Elite hands = table hands (every deal is replayed in every seat). n.s. = CI includes 0.\n')

# ---------------------------------------------------------------- gate 1
print('## Gate 1: Elite beats every weak-human bot and tier (HU and 6-max)\n')
print('| table | opponent | session hands | sessions | Elite hands | dup + AIVAT | raw dup | result | hands/s |')
print('|---|---|---|---|---|---|---|---|---|')
g1 = [n for n in R if not n.endswith('_off') and ('_s_' in n or n.split('_', 1)[1] in ('advanced', 'intermediate', 'beginner')) and 'counter' not in n]
fails = []
for n in sorted(g1, key=lambda n: (tname(n) != 'HU', n.split('_', 1)[1].startswith('s_'), n)):
    r = R[n]
    res = sig(r['dupAivat'])
    if res != 'win':
        fails.append(f"{tname(n)} {oppname(n)} ({res})")
    print(f"| {tname(n)} | {oppname(n)} | {r['handsPerBlock']} | {r['blocks']} | {r['tableHands']} | **{jfmt(r['dupAivat'])}** | {jfmt(r['dup'])} | {res} | {r['handsPerSec']:.1f} |")
print(f"\nGate 1: {'PASS' if g1 and not fails else 'FAIL'} ({len(g1) - len(fails)}/{len(g1)} significant wins)" + (f"; not significant/losing: {', '.join(fails)}" if fails else '') + '\n')

# ---------------------------------------------------------------- gate 2
print('## Gate 2: exploitation value (on − off, paired on the same deals)\n')
print('| table | opponent | on | off (noExploit) | on − off (paired) | result | gain over control (on − off, minus the same for s:baseline) |')
print('|---|---|---|---|---|---|---|')
ctrl = {}
for t in ('hu', 'm6'):
    if f'{t}_s_baseline' in R and f'{t}_s_baseline_off' in R:
        ctrl[t] = paired(f'{t}_s_baseline', f'{t}_s_baseline_off')
for n in sorted(R):
    if not n.endswith('_off') or n.startswith('hu_lbr') or n[:-4] not in R:
        continue
    on = n[:-4]
    p = paired(on, n)
    c = ctrl.get(n[:2])
    g = None
    if p and c and not on.endswith('baseline'):
        g = {'mean': p['mean'] - c['mean'], 'half': math.sqrt(p['half'] ** 2 + c['half'] ** 2)}
    print(f"| {tname(n)} | {oppname(n)} | {jfmt(R[on]['dupAivat'])} | {jfmt(R[n]['dupAivat'])} | **{fmt(p)}** | {sig(p)} | {fmt(g)} |")
print()

# ---------------------------------------------------------------- gate 3
print('## Gate 3: exploitation speed (learning curve within a session)\n')
print('bb/100 per hand-index bucket (dup + AIVAT, mean over sessions); "gain" rows are on − off per deal. '
      'Hands to 80% = first bucket where the 3-bucket moving average reaches 80% of the long-run (second-half) rate; '
      '— = long-run rate not significantly > 0. p10–p90 by session bootstrap when there are ≥ 3 sessions.\n')
rows = []
for n in sorted(R):
    r = R[n]
    if n.endswith('_off') or not r.get('curve') or not r.get('perDealAivat') or n.startswith('hu_lbr'):
        continue
    H, B = r['handsPerBlock'], r['curve'][0]['to'] - r['curve'][0]['from']
    xs = r['perDealAivat']
    kinds = [('on', xs)]
    if n + '_off' in R and R[n + '_off'].get('perDealAivat'):
        y = R[n + '_off']['perDealAivat']
        m = min(len(xs), len(y))
        kinds.append(('gain', [xs[i] - y[i] for i in range(m)]))
    for lab, v in kinds:
        h80, L = hands_to_80(v, H, B)
        bt = boot_h80(v, H, B) if h80 is not None else None
        cv = bucket_curve(v, H, B)
        rows.append((tname(n), oppname(n), lab, h80, L, bt, cv, B))
print('| table | opponent | curve | long-run bb/100 | hands to 80% | p10–p90 | buckets (bb/100, bucket = B hands) |')
print('|---|---|---|---|---|---|---|')
for t, o, lab, h80, L, bt, cv, B in rows:
    print(f"| {t} | {o} | {lab} | {fmt(L)} | {h80 if h80 is not None else '—'} | {f'{bt[0]}–{bt[1]}' if bt else '—'} | B={B}: {' '.join(f'{c:+.0f}' for c in cv)} |")
print()

# ---------------------------------------------------------------- gate 4
print('## Gate 4: safety\n')
print('| check | Elite bb/100 | result |')
print('|---|---|---|')
for n in ('hu_s_counter',):
    if n in R:
        sw = (R[n].get('sopt') or {}).get('switch', 300)
        print(f"| (a) counter-exploiter, whole session | {jfmt(R[n]['dupAivat'])} | {'FAIL (counter wins)' if sig(R[n]['dupAivat']) == 'LOSS' else 'PASS' if R[n]['dupAivat']['mean'] >= 0 else 'WARN (n.s. negative)'} |")
        s2 = seg(n, sw)
        print(f"| (a) counter-exploiter, hands ≥ {sw} (after its switch) | {fmt(s2)} | {'FAIL (counter wins)' if sig(s2) == 'LOSS' else 'PASS' if s2 and s2['mean'] >= 0 else 'WARN (n.s. negative)'} |")
        if n + '_off' in R:
            print(f"| (a) counter, exploitation on − off (paired), whole / after switch | {fmt(paired(n, n + '_off'))} / {fmt(paired(n, n + '_off', sw))} | {sig(paired(n, n + '_off', sw))} |")
        cd = R[n].get('oppDiag', {})
        modes = {k.split('.')[-1]: v for k, v in cd.items() if k.startswith('counter.hands.')}
        if modes:
            print(f"| (a) counter's modes (hands acted in) | {', '.join(f'{k} {v}' for k, v in sorted(modes.items()))} | |")
for n in sorted(R):
    if n.startswith('hu_lbr'):
        d = R[n]['dupAivat']
        print(f"| (b) LBR {R[n]['opp'][4:]} vs Elite, exploitation {'off' if n.endswith('_off') else 'on'} | {jfmt(d)} | {'FAIL (LBR wins)' if sig(d) == 'LOSS' else 'PASS' if d['mean'] >= 0 else 'WARN (n.s. negative)'} |")
if 'hu_eq' in R:
    d = R['hu_eq']['dupAivat']
    print(f"| (c) Elite vs equilibrium-only Elite (noExploit opponent) | {jfmt(d)} | {'FAIL (significantly negative)' if sig(d) == 'LOSS' else 'PASS' if d['mean'] >= 0 else 'WARN (n.s. negative)'} |")
print()

# ---------------------------------------------------------------- gate 5
print('## Gate 5: tilt detection (Elite\'s per-opponent tilt estimate before each hand vs the tilter\'s true state)\n')
print('| table | exploit | tilted share | source | AUC | precision / recall @ thresholds | Elite bb/100 in tilt hands | not tilted |')
print('|---|---|---|---|---|---|---|---|')
for n in sorted(R):
    t = R[n].get('tilt')
    if not t:
        continue
    pr = '; '.join(f"{x['thr']}: {x['precision']} / {x['recall']}" for x in t['thresholds'])
    print(f"| {tname(n)} | {'off' if n.endswith('_off') else 'on'} | {100 * t['tiltedRate']:.1f}% ({t['pairs']} opp-hands) | {t.get('source')} | {t.get('auc')} | {pr} | {jfmt(t.get('eliteInTilt'))} | {jfmt(t.get('eliteNotTilt'))} |")
    for src, o in sorted((t.get('bySource') or {}).items()):
        if src == t.get('source'):
            continue
        pr2 = '; '.join(f"{x['thr']}: {x['precision']} / {x['recall']}" for x in o['thresholds'])
        print(f"| | | | {src} | {o.get('auc')} | {pr2} | | |")
print('\n(In-tilt earnings are per Elite seat-hand with AIVAT, not duplicate-paired: the tilt state differs between replays.)\n')

# ---------------------------------------------------------------- diagnostics
ed = {}
for n, r in R.items():
    for k, v in ((r.get('eliteDiag') or {}).get('fields') or {}).items():
        ed.setdefault(k, []).append((n, v))
if ed:
    print('## Elite diagnostics logged (P.EliteDiag / decision meta, target decisions)\n')
    for k in sorted(ed):
        tot = sum(v['n'] for _, v in ed[k])
        ex = ed[k][0][1]
        desc = f"mean {ex['mean']}" if 'mean' in ex else ', '.join(f'{a} {b}' for a, b in sorted((ex.get('vals') or {}).items(), key=lambda z: -z[1])[:5])
        print(f"- `{k}`: {tot} values over {len(ed[k])} jobs; e.g. {ed[k][0][0]}: {desc}")
    print()

tot_h = sum(r['tableHands'] for r in R.values())
tot_s = sum(r['secs'] for r in R.values())
print(f"Total: {len(R)} jobs, {tot_h} table hands, {tot_s / 3600:.1f} process-hours ({tot_h / max(1, tot_s):.2f} hands/s per process; wall-clock, so it includes any machine sleep).")
