#!/bin/bash
# Parallel leak/edge runs: sim/elite_par.sh <tiers> <who> <scale> <daysPerProc> <procs>
cd "$(dirname "$0")/.."
J=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
T=${1:-A,A,E,E,A}; W=${2:-elite}; S=${3:-0.5}; D=${4:-10}; N=${5:-8}; X=${6:-}
OUT=${TMPDIR:-/tmp}/epar_$$; mkdir -p $OUT
for i in $(seq 1 $N); do $J sim/elite_leaks.js -- tiers=$T who=$W scale=$S days=$D seed=$((1000*i)) $X > $OUT/$i.txt & done; wait
python3 - "$OUT" <<'PY'
import sys,glob,re,collections
agg=collections.defaultdict(lambda:[0,0.0])
for f in glob.glob(sys.argv[1]+'/*.txt'):
    for line in open(f):
        m=re.match(r'\s+(.+?)\s+n=\s*(\d+)\s+net\s+(-?\d+)bb',line)
        if m: a=agg[m.group(1).strip()]; a[0]+=int(m.group(2)); a[1]+=float(m.group(3))
for k in sorted(agg): n,net=agg[k]; print(f"  {k:18s} n={n:6d} net {net:8.0f}bb  per hand {net/n:6.2f}")
pos=[agg[k] for k in ['BB','BTN','CO','SB','UTG']]
N=sum(p[0] for p in pos); T=sum(p[1] for p in pos)
print(f"OVERALL {100*T/N:.1f} bb/100 over {N} seat-hands")
PY
