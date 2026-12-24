"""Real value of every hand on the flop (refsolve.c evh=1 on flopval.js spots) against the chart model's estimate (flopval.js model=1).
    python3 sim/bench/post/flopval.py <classes.json> <model.txt> <solved.txt ...>
classes.json: {"cls": [class of each of the 1326 combos], "name": [169 names], "eq": [[169 x 169]]} . Shares of the pot; flop luck is reduced by
correcting each hand's share for how well its equity did on the sampled flops."""
import json, sys, collections
J = json.load(open(sys.argv[1])); cls, name = J['cls'], J['name']; model = {}
for l in open(sys.argv[2]):
    t = l.split(); model[(t[1], int(t[2]))] = [tuple(map(float, x.split(':'))) for x in t[3:]]
val = collections.defaultdict(list); flops = collections.Counter()
for f in sys.argv[3:]:
    for l in open(f):
        if not l.startswith('V '): continue
        t = l.split(); line = t[1].split('_')[0]; p = int(t[2]); flops[line] += p == 0; per = collections.defaultdict(lambda: [0, 0, 0])
        for x in t[3:]:
            k, v, e, w = x.split(':'); q = per[cls[int(k)]]; w = float(w); q[0] += w; q[1] += w * float(v); q[2] += w * float(e)
        for c, q in per.items():
            if q[0] > 0: val[(line, p, c)].append((q[1] / q[0], q[2] / q[0]))
eqr = J['eq']
for (line, p) in sorted(model):
    M = model[(line, p)]; O = model[(line, 1 - p)]; n = flops[line]
    if not n: continue
    combos = [cls.count(c) for c in range(169)]; rows = []
    for c in range(169):
        v = val.get((line, p, c), [])
        if len(v) < 3: continue
        tw = sum(O[d][1] * combos[d] for d in range(169)); E = sum(O[d][1] * combos[d] * eqr[c][d] for d in range(169)) / tw
        ms, me = sum(x[0] for x in v) / len(v), sum(x[1] for x in v) / len(v); adj = ms - 1.3 * (me - E)
        sd = (sum((x[0] - ms - 1.3 * (x[1] - me)) ** 2 for x in v) / (len(v) - 1) / len(v)) ** .5; rows.append((c, M[c][1] * combos[c], M[c][0], adj, sd, E))
    print('\n%s, %s, %d flops: share of the pot, model against solved' % (line, ['out of position (BB)', 'in position (SB)'][p], n))
    def grp(nm, f):
        r = [x for x in rows if f(name[x[0]])]; w = sum(x[1] for x in r) or 1e-9
        if r and w > 1e-6: print('  %-26s %5.1f%% of hands   model %.3f   solved %.3f   difference %+.3f' % (nm, 100 * w / sum(x[1] for x in rows), sum(x[1] * x[2] for x in r) / w, sum(x[1] * x[3] for x in r) / w, sum(x[1] * (x[3] - x[2]) for x in r) / w))
    big = 'TJQKA'
    grp('all', lambda s: 1); grp('pairs 22-77', lambda s: s[0] == s[1] and s[0] in '234567'); grp('pairs 88+', lambda s: s[0] == s[1] and s[0] in '89TJQKA')
    grp('offsuit, both T+', lambda s: s[-1] == 'o' and s[0] in big and s[1] in big); grp('suited, both T+', lambda s: s[-1] == 's' and s[0] in big and s[1] in big)
    grp('offsuit aces A2-A9', lambda s: s[-1] == 'o' and s[0] == 'A' and s[1] in '23456789'); grp('suited aces A2-A9', lambda s: s[-1] == 's' and s[0] == 'A' and s[1] in '23456789')
    grp('other suited', lambda s: s[-1] == 's' and not (s[0] in big and s[1] in big) and s[0] != 'A'); grp('other offsuit', lambda s: s[-1] == 'o' and not (s[0] in big and s[1] in big) and s[0] != 'A')
    want = 'KQo AJo AQo ATo A8o 33 66 88 KQs QJs J7o 98s'.split(); print('   ' + '  '.join('%s %.2f/%.2f' % (name[x[0]], x[2], x[3]) for x in rows if name[x[0]] in want))
