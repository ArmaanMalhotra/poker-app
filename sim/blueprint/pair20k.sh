#!/bin/bash
# Powered confirmation of the on20 paired test (research/m1-blueprint-design.md 6.8): arm "bp" (blueprint leaves on flops,
# cfg bpLeaf:true) vs arm "off" (shipped leaves), both vs elite-ref, 20bb HU, caps 0.35, det, AIVAT-lite, both seats, the same
# deals in both arms. NEW deal seeds 601.. (the first 3,000 deals used 501-503), 500 deals per seed (10 blocks x 50).
# 2 lanes x 2 processes (the two arms of a seed run side by side) = 4 processes. Target MIN deals per arm (default 20,000 =
# 40 seeds); beyond it, a lane starts another seed only if it should finish before DEADLINE (epoch seconds; default 07:00
# local the next morning), up to MAX deals per arm (default 40,000). Resumable: finished seeds are skipped.
#   caffeinate -is nohup sim/blueprint/pair20k.sh > sim/blueprint/runs/on20_pair20k.out 2>&1 &
# summary: python3 sim/blueprint/pair20k_sum.py (also run at the end)
cd "$(dirname "$0")/../.."
J=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
R=sim/blueprint/runs; P=$R/on20_p20k; ABS=sim/blueprint/data/a100
MIN=${MIN:-20000}; MAX=${MAX:-40000}; PER=500
DEADLINE=${DEADLINE:-$(date -j -v+1d -v7H -v0M -v0S +%s 2>/dev/null)}
[ $(date +%H) -lt 7 ] && DEADLINE=${DEADLINE_OVERRIDE:-$(date -j -v7H -v0M -v0S +%s)}
NMIN=$((MIN / PER)); NMAX=$((MAX / PER))
echo "start $(date) min $MIN max $MAX deals/arm, deadline $(date -r $DEADLINE)"
done_seeds() { local n=0 s; for s in $(seq 601 $((600 + NMAX))); do [ -s ${P}_bp_$s.json ] && [ -s ${P}_off_$s.json ] && n=$((n + 1)); done; echo $n; }
lane() {
  local L=$1 i s t0 dur last=0
  for i in $(seq $L 2 $((NMAX - 1))); do
    s=$((601 + i))
    [ -s ${P}_bp_$s.json ] && [ -s ${P}_off_$s.json ] && continue
    if [ $i -ge $NMIN ]; then
      [ $last -gt 0 ] || last=2400
      [ $(( $(date +%s) + last * 11 / 10 )) -lt $DEADLINE ] || { echo "lane $L stops before seed $s (deadline) $(date +%H:%M)"; return; }
    fi
    t0=$(date +%s)
    for arm in bp off; do
      f=${P}_${arm}_$s.json
      [ -s $f ] && continue
      if [ $arm = bp ]; then X="bp=$R/on20.leaf.json bpabs=$ABS cfg=bpLeaf:true"; else X=""; fi
      ( $J sim/bench/dup.js -- target=elite ref=elite-ref n=2 depth=20 hands=50 blocks=10 seed=$s caps=0.35 perdeal=1 $X > $f.tmp 2> ${P}_${arm}_$s.err && mv $f.tmp $f ) &
    done
    wait
    last=$(( $(date +%s) - t0 ))
    echo "seed $s done in ${last}s ($(done_seeds) seeds complete) $(date +%H:%M)"
  done
}
lane 0 & lane 1 &
wait
python3 sim/blueprint/pair20k_sum.py | tee $R/on20_pair20k_summary.txt
echo "done $(date)"
