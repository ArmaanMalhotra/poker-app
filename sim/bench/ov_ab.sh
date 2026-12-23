#!/bin/bash
# Overnight ov-multi: paired A/B of a target CONFIG override at 6-max (or any n). A = tgtconf=$CONF, B = tgtconf=$CONFB.
# usage: sim/bench/ov_ab.sh <prefix> "<dup args without seed>" "<confA>" "<confB>" <seed_from> <seed_to> [parallel=3]
# each seed is one dup.js run (via diag/mwattr.js) into sim/bench/out/ov/<prefix>_{A,B}_s<seed>.txt; then ov_pair.py.
cd "$(dirname "$0")/../.." || exit 2
J=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
PRE=$1; ARGS=$2; CA=$3; CB=$4; S0=$5; S1=$6; PAR=${7:-3}
mkdir -p sim/bench/out/ov
for s in $(seq $S0 $S1); do
  for arm in A B; do
    c=$CA; [ $arm = B ] && c=$CB
    f=sim/bench/out/ov/${PRE}_${arm}_s$s.txt
    [ -s $f ] && grep -q '^{' $f && continue
    echo "sim/slot.sh nice -n 5 $J sim/bench/diag/mwattr.js -- $ARGS seed=$s perdeal=1 tgtconf=$c > $f 2>&1"
  done
done | tr "\n" "\0" | xargs -0 -n 1 -P $PAR bash -c
python3 sim/bench/diag/ov_pair.py sim/bench/out/ov $PRE
