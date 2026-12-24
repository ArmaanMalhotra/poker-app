"""Summarise refsolve.c output: python3 sumref.py out... [base=<cand>] [by=scen|cls|dep]
EV loss per node type (% of the street-start pot), exploitability cost (G loss) per side, paired differences
against the base candidate, and reference / candidate action frequencies."""
import sys, json, math, collections as c

fs = [a for a in sys.argv[1:] if '=' not in a]
kw = dict(a.split('=') for a in sys.argv[1:] if '=' in a)
base = kw.get('base', 'base')
by = kw.get('by')
N, G = [], {}
for f in fs:
    for l in open(f):
        if l[:3] == 'N {':
            N.append(json.loads(l[2:]))
        elif l[:3] == 'G {':
            r = json.loads(l[2:])
            G[(r['id'], r['cand'], r['p'])] = r['gLoss']


def ci(x):
    n = len(x)
    m = sum(x) / n
    return m, (1.96 * math.sqrt(sum((v - m) ** 2 for v in x) / (n - 1) / n) if n > 1 else float('nan'))


def key(i):
    p = i.split('_')
    return {'scen': p[0], 'dep': p[1], 'cls': p[2], 'line': p[4], None: ''}[by]


cands = []
for r in N:
    if r['cand'] not in cands:
        cands.append(r['cand'])
D = c.defaultdict(dict)
for r in N:
    D[((key(r['id']), r['node']), r['cand'])][r['id']] = (r['evLoss'], r['refLoss'], r['reach'])
nodes = sorted(set((key(r['id']), r['node']) for r in N))
print('EV loss at the node, % of the street-start pot (mean +- 95% CI over spots; ref = residual of the reference itself)')
for k in nodes:
    for cn in cands:
        d, b = D.get((k, cn)), D.get((k, base))
        if not d:
            continue
        m, h = ci([v[0] for v in d.values()])
        s = '%-22s %-8s n=%3d  %6.2f +- %5.2f  (ref %.2f)' % (' '.join(k), cn, len(d), m, h, sum(v[1] for v in d.values()) / len(d))
        if cn != base and b:
            q = [d[i][0] - b[i][0] for i in d if i in b]
            if q:
                m, h = ci(q)
                s += '   vs %s %+6.2f +- %5.2f' % (base, m, h)
        print(s)
print('\nG loss: guaranteed value lost by locking that side to the candidate, % of pot (net of the REF re-solve)')
for p in (0, 1):
    for cn in cands:
        ids = [i for (i, x, q) in G if x == cn and q == p and (i, 'REF', p) in G]
        for g in sorted(set(key(i) for i in ids)):
            S = [i for i in ids if key(i) == g]
            m, h = ci([G[(i, cn, p)] - G[(i, 'REF', p)] for i in S])
            s = '%-10s %s %-8s n=%3d %6.2f +- %5.2f' % (g, 'OOP' if p == 0 else 'IP ', cn, len(S), m, h)
            q = [G[(i, cn, p)] - G[(i, base, p)] for i in S if (i, base, p) in G]
            if cn != base and q:
                m, h = ci(q)
                s += '   vs %s %+6.2f +- %5.2f' % (base, m, h)
            print(s)


def cat(r, z):  # check/fold, call, small bet, larger bet or raise, overbet jam
    a, st, o, mx = r['acts'], r['potBB'], [0] * 5, max(r['acts'])
    face = '-b' in r['node'] or r['node'][0] == 'b'
    for j, x in enumerate(z):
        if j == 0:
            o[0] += x
        elif face and j == 1:
            o[1] += x
        elif a[j] == mx and a[j] > 1.6 * st:
            o[4] += x
        elif not face and a[j] < 0.5 * st:
            o[2] += x
        else:
            o[3] += x
    return o


print('\nfrequencies %: check/fold, call, small bet (<0.5 pot), larger bet or raise, jam over 1.6 pot')
F = c.defaultdict(lambda: [[0] * 5, 0])
for r in N:
    k = (key(r['id']), r['node'])
    pairs = [(r['cand'], r['cnd'])]
    if r['cand'] == cands[0]:
        pairs.append(('REF', r['ref']))
    for nm, z in pairs:
        e = F[(k, nm)]
        e[1] += 1
        e[0] = [x + y for x, y in zip(e[0], cat(r, z))]
for k in nodes:
    for nm in ['REF'] + cands:
        if (k, nm) in F:
            e = F[(k, nm)]
            print('%-22s %-8s n=%3d  ' % (' '.join(k), nm, e[1]) + '  '.join('%5.1f' % (100 * x / e[1]) for x in e[0]))
