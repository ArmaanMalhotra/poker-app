"""Overnight ov-multi: where does the target gain or lose relative to another policy in the SAME seat of the SAME deal?
usage: python3 sim/bench/diag/ov_seatdiff.py <elite_files_glob> <baseline_files_glob>
Both are sim/bench/diag/mwattr.js outputs with the same seeds / blocks / hands (rows res.attr align one to one: same block,
rotation and deal). Per seat-hand d = target AIVAT - baseline AIVAT (bb); grouped by the TARGET's hand category
(deepest postflop path class; flop players; position; preflop path) and by the baseline's flop participation.
Reports n, mean d, 95% CI and contribution in bb/100 of all seat-hands."""
import json, sys, glob, math

def rows(pat):
    out = []
    for f in sorted(glob.glob(pat)):
        ls = [l for l in open(f).read().splitlines() if l.startswith('{')]
        if ls: out.append((f, json.loads(ls[-1])['attr']))
    return out

E, B = rows(sys.argv[1]), rows(sys.argv[2])
assert len(E) == len(B), (len(E), len(B))
groups = {}; tot = 0
def add(k, d):
    g = groups.setdefault(k, []); g.append(d)
for (fe, re_), (fb, rb) in zip(E, B):
    assert len(re_) == len(rb), (fe, fb)
    for x, y in zip(re_, rb):
        assert x[3] == y[3]  # same position
        d = x[4] - y[4]; tot += 1
        add('all', d)
        add('cat:' + x[0], d)
        add('catB:' + y[0], d)
        add('flopE:' + (str(x[1]) if x[2] else 'out') + ' flopB:' + (str(y[1]) if y[2] else 'out'), d)
        add('pos:' + str(x[3]), d)
        add('preE:' + ':'.join(x[5].split(':')[:2]), d)
        add('preEfull:' + x[5], d)
        add('preEfull:' + x[5] + ' pos:' + str(x[3]), d)
for k in sorted(groups):
    g = groups[k]; n = len(g); m = sum(g) / n; v = sum((z - m) ** 2 for z in g) / max(1, n - 1)
    print('%-34s n=%5d freq=%5.1f%% mean=%+7.3fbb +-%6.3f contrib=%+7.2f bb/100' % (k, n, 100.0 * n / tot, m, 1.96 * math.sqrt(v / n), 100.0 * sum(g) / tot))
