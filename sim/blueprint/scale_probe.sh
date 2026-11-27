#!/bin/bash
# Throughput scaling probe: P concurrent single-process trainers for S seconds each (fresh 20bb runs, same settings),
# per-process and aggregate iterations/s. usage: sim/blueprint/scale_probe.sh "3 6 8" 45 [abs dir]
cd "$(dirname "$0")/../.."
J=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
PS=${1:-"3 6 8"}; S=${2:-45}; ABS=${3:-sim/blueprint/data/a50}; T=sim/blueprint/tmp/scale; mkdir -p $T
for P in $PS; do
  for k in $(seq 1 $P); do
    $J sim/blueprint/train.js -- stack=20 abs=$ABS secs=$S stats=100000 linW=1 disc=1000000 linEnd=20000000 prune=4000000 seed=$k out=$T/p${P}_$k > $T/p${P}_$k.log 2>&1 &
  done
  wait
  python3 - "$T" "$P" <<'PY'
import json, sys, glob
T, P = sys.argv[1], int(sys.argv[2])
r = [json.loads(l[3:]) for f in glob.glob('%s/p%d_*.log' % (T, P)) for l in open(f) if l.startswith('TR ')]
its = [x['t'] / x['secs'] for x in r]
print('P=%d  per-process %.0fk it/s (min %.0fk)  aggregate %.0fk it/s' % (P, sum(its) / len(its) / 1e3, min(its) / 1e3, sum(its) / 1e3))
PY
done
