#!/bin/bash
# M1 data-parallel blueprint training: N workers x R rounds, each worker I iterations per round, at most C processes at
# once (workers of a round beyond C run in later batches: same result as concurrent, since each is seeded and independent).
# usage: sim/blueprint/par.sh <out prefix> <N> <R> <I> [C=3] [extra train.js args...]
#   e.g. sim/blueprint/par.sh sim/blueprint/runs/par3 3 4 5000000 3 stack=20 disc=1000000 linEnd=20000000 prune=4000000
# Writes <out>_r<k> merged checkpoints (resumable: an existing <out>_r<k> is skipped) and <out>.log.
cd "$(dirname "$0")/../.."
J=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
OUT=$1; N=$2; R=$3; I=$4; C=${5:-3}; shift 5; EXTRA="$@"
base=""
for r in $(seq 1 $R); do
  if [ -f ${OUT}_r$r.json ]; then base=${OUT}_r$r; continue; fi
  ws=""; k=0
  for w in $(seq 1 $N); do
    $J sim/blueprint/train.js -- worker=1 stride=$N iters=$I seed=$((r * 1000 + w)) stats=100000 ${base:+in=$base} out=${OUT}_w$w $EXTRA >> $OUT.log 2>&1 &
    ws="$ws${ws:+,}${OUT}_w$w"; k=$((k + 1))
    if [ $k -ge $C ]; then wait; k=0; fi
  done
  wait
  $J sim/blueprint/merge.js -- ${base:+base=$base} w=$ws out=${OUT}_r$r >> $OUT.log 2>&1
  base=${OUT}_r$r
  echo "round $r merged $(date +%H:%M:%S)" >> $OUT.log
done
rm -f ${OUT}_w*.bin ${OUT}_w*.json
echo "done $base" >> $OUT.log
