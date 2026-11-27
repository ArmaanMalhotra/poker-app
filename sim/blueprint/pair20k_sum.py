"""Summary of the on20 paired tests: the first 3,000 deals (seeds 501-503), the powered confirmation on new seeds (601..),
and both pooled. Only seeds with both arms finished count; deals are paired by index within a seed.
usage: python3 sim/blueprint/pair20k_sum.py [runs dir]"""
import glob, json, math, os, re, sys

R = sys.argv[1] if len(sys.argv) > 1 else 'sim/blueprint/runs'


def load(prefix):
    a, b, seeds = [], [], []
    for fa in sorted(glob.glob(prefix + '_bp_*.json'), key=lambda f: int(re.search(r'_(\d+)\.json$', f).group(1))):
        fb = fa.replace('_bp_', '_off_')
        if not os.path.exists(fb) or os.path.getsize(fb) == 0: continue
        x, y = json.load(open(fa))['perDealAivat'], json.load(open(fb))['perDealAivat']
        n = min(len(x), len(y)); a += x[:n]; b += y[:n]; seeds.append(re.search(r'_(\d+)\.json$', fa).group(1))
    return a, b, seeds


def ci(v):
    n = len(v); m = sum(v) / n; sd = math.sqrt(sum((q - m) ** 2 for q in v) / (n - 1))
    return 100 * m, 100 * 1.96 * sd / math.sqrt(n)  # perDealAivat: bb per deal (both seats); x100 = bb/100 as dup.js reports


sets = [('first 3,000 (seeds 501-503)', load(R + '/on20_pair')), ('new seeds (601..)', load(R + '/on20_p20k'))]
sets.append(('pooled', (sets[0][1][0] + sets[1][1][0], sets[0][1][1] + sets[1][1][1], sets[0][1][2] + sets[1][1][2])))
print('on20 paired test: A = blueprint leaves on flops (bpLeaf), B = shipped leaves; both vs elite-ref, 20bb HU, caps 0.35, AIVAT-lite')
for name, (a, b, seeds) in sets:
    if len(a) < 2: print('%s: no data' % name); continue
    d = [p - q for p, q in zip(a, b)]
    (ma, ha), (mb, hb), (md, hd) = ci(a), ci(b), ci(d)
    print('%-28s %6d deals/arm  A %+6.2f +- %5.2f   B %+6.2f +- %5.2f   A-B %+6.2f +- %5.2f bb/100  95%% CI %s 0' % (
        name, len(a), ma, ha, mb, hb, md, hd, 'excludes' if abs(md) > hd else 'includes'))
