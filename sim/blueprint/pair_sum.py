"""Paired summary of dup.js arms on the same seeds (perdeal=1): python3 pair_sum.py A1.json A2.json ... -- B1.json B2.json ...
Files are paired in order (same seed), deals within a file by index. Prints each arm's dup+AIVAT bb/100 and the paired
difference A - B with a 95% CI over deals."""
import json, math, sys

a = sys.argv[1:sys.argv.index('--')]; b = sys.argv[sys.argv.index('--') + 1:]
da, db = [], []
for fa, fb in zip(a, b):
    x, y = json.load(open(fa)), json.load(open(fb))
    n = min(len(x['perDealAivat']), len(y['perDealAivat']))
    da += x['perDealAivat'][:n]; db += y['perDealAivat'][:n]


def ci(v):
    n = len(v); m = sum(v) / n; sd = math.sqrt(sum((q - m) ** 2 for q in v) / (n - 1))
    return 100 * m, 100 * 1.96 * sd / math.sqrt(n)  # perDealAivat is bb per deal (both seats); x100 = bb/100 as dup.js reports


for name, v in (('A', da), ('B', db), ('A - B (paired)', [p - q for p, q in zip(da, db)])):
    m, h = ci(v)
    print('%-16s %+7.2f +- %5.2f bb/100  (%d deals)' % (name, m, h, len(v)))
