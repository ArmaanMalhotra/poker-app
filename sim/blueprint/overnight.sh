#!/bin/bash
# M1 overnight run: 20bb heads-up blueprint, 100/100/100 buckets, then 4x-sample leaf tables, then the powered paired test
# vs elite-ref. Resumable: re-running skips every finished step (abstraction, finished training segments, leaf table, finished
# dup arms), so after a crash, sleep or reboot just start it again with the same command.
#   caffeinate -is nohup sim/blueprint/overnight.sh > sim/blueprint/runs/on20.out 2>&1 &
#   progress:  sim/blueprint/progress.sh
# Training: SEEDS independent single-process MCCFR runs (no regret merging: research/m1-blueprint-design.md 6.7 - merging
# stale regrets across processes measured -4 to -20 bb/100; averaging independent runs is safe, ~= one run), each ITERS
# iterations in segments of SEG (a checkpoint per segment = the resume points); the seeds' strategy sums are averaged at the
# end (merge.js). This Mac (M4, 4 performance + 6 efficiency cores) peaks at ~300k it/s aggregate with 3 processes.
# Env overrides: SEEDS (3), ITERS (2000000000 per seed), SEG (200000000), PAIR (1), PAIRP (3 dup processes per arm),
#   PBLOCKS (20 blocks of 50 deals per dup process), NB (100 buckets), ABS (abstraction dir), TAG (on20: output prefix).
cd "$(dirname "$0")/../.."
J=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
SEEDS=${SEEDS:-3}; ITERS=${ITERS:-2000000000}; SEG=${SEG:-200000000}; PAIR=${PAIR:-1}; PAIRP=${PAIRP:-3}; PBLOCKS=${PBLOCKS:-20}
NB=${NB:-100}; ABS=${ABS:-sim/blueprint/data/a$NB}; R=sim/blueprint/runs; OUT=$R/${TAG:-on20}; NSEG=$((ITERS / SEG))
mkdir -p $ABS $R
echo "start $(date) SEEDS=$SEEDS ITERS=$ITERS/seed in $NSEG segments"
# 1. abstraction, 100/100/100 buckets (about 7 min, 1 process)
if [ ! -f $ABS/meta.json ]; then
  echo "abstraction $(date +%H:%M)"
  $J sim/blueprint/abs_build.js -- nf=$NB nt=$NB nr=$NB seed=1 out=$ABS > $ABS/build.log 2>&1 || { echo "abstraction FAILED"; exit 1; }
fi
# 2. training: linear-CFR weights over the first third (as the measured 60M runs: disc = ITERS/60, linEnd = ITERS/3 per seed;
#    the 40-min prototype used the same 1/3), pruning after ITERS/15
echo "training $(date +%H:%M)"
seedrun() {
  local s=$1 prev="" k
  for k in $(seq 1 $NSEG); do
    local cur=${OUT}_s${s}_g$k
    if [ -f $cur.json ]; then prev=$cur; continue; fi
    $J sim/blueprint/train.js -- stack=20 abs=$ABS iters=$SEG linW=1 seed=$((s * 100 + k)) stats=600 \
      disc=$((ITERS / 60)) linEnd=$((ITERS / 3)) prune=$((ITERS / 15)) ${prev:+in=$prev} out=$cur.tmp >> ${OUT}_s$s.log 2>&1 || return 1
    for x in R.bin S.bin json; do mv $cur.tmp.$x $cur.$x; done
    echo "seed $s segment $k/$NSEG $(date +%H:%M:%S)" >> ${OUT}_s$s.log
    [ -n "$prev" ] && [ $((k % 4)) -ne 1 ] && rm -f $prev.R.bin $prev.S.bin   # keep every 4th segment's state (+ all metas)
    prev=$cur
  done
}
for s in $(seq 1 $SEEDS); do seedrun $s & done
wait
LASTS=""; for s in $(seq 1 $SEEDS); do f=${OUT}_s${s}_g$NSEG; [ -f $f.json ] || { echo "training incomplete: $f"; exit 1; }; LASTS="$LASTS${LASTS:+,}$f"; done
[ -f $OUT.json ] || $J sim/blueprint/merge.js -- indep=1 w=$LASTS out=$OUT || { echo "merge FAILED"; exit 1; }
# 3. leaf tables, 4x the prototype's samples (2.4M per context on average; about 15 min, 1 process)
if [ ! -f $OUT.leaf.json ]; then
  echo "leafgen $(date +%H:%M)"
  $J sim/blueprint/leafgen.js -- ck=$OUT abs=$ABS stack=20 samples=2400000 play=400000 smooth=1 out=$OUT.leaf > $OUT.leafgen.log 2>&1 || { echo "leafgen FAILED"; exit 1; }
fi
# 4. powered paired test vs elite-ref, 20bb HU, same deals in both arms: "bp" = blueprint leaves on flops (cfg bpLeaf:true,
#    bpTurn off), "off" = shipped leaves. PAIRP seeds x 20 blocks x 50 deals = 3,000 deals per arm at PAIRP=3 (caps 0.35,
#    det, AIVAT-lite, both seats). Summary with a paired CI: sim/blueprint/pair_sum.py (printed at the end)
if [ "$PAIR" = 1 ]; then
  echo "paired test $(date +%H:%M)"
  for s in $(seq 1 $PAIRP); do
    for arm in bp off; do
      f=$R/${TAG:-on20}_pair_${arm}_$s.json
      [ -s $f ] && continue
      if [ $arm = bp ]; then X="bp=$OUT.leaf.json bpabs=$ABS cfg=bpLeaf:true"; else X=""; fi
      ( $J sim/bench/dup.js -- target=elite ref=elite-ref n=2 depth=20 hands=50 blocks=$PBLOCKS seed=$((500 + s)) caps=0.35 perdeal=1 $X > $f.tmp 2> $R/${TAG:-on20}_pair_${arm}_$s.err && mv $f.tmp $f ) &
    done
  done
  wait
  P0=$R/${TAG:-on20}_pair
  python3 sim/blueprint/pair_sum.py $(for s in $(seq 1 $PAIRP); do echo ${P0}_bp_$s.json; done) -- $(for s in $(seq 1 $PAIRP); do echo ${P0}_off_$s.json; done) | tee ${P0}_summary.txt
fi
echo "done $(date)"
