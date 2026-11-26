#!/bin/bash
# M0 fixes measurement (research/elite-diagnosis.md "M0 fixes"). Paired, AIVAT-lite, det=1 caps=0.35, rs=1.
#   sim/bench/m0fix_bench.sh h2h <depth> <seed> <blocks> [hands] [maxsecs]
#       live Elite vs the frozen elite-ref, heads-up duplicate, both seats on the 'machine' archetype
#   sim/bench/m0fix_bench.sh gate <opp> <seed> <blocks> [hands] [maxsecs] [depth]
#       live Elite vs <opp> and elite-ref (as the target) vs <opp> on the same deals (pair them deal by deal with
#       perDealAivat: new - old)
# Output: sim/bench/out/m0fix/<job>.json (.err)
cd "$(dirname "$0")/../.."
J=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
O=${OUT:-sim/bench/out/m0fix}; mkdir -p $O
C="n=2 caps=0.35 perdeal=1"
case "$1" in
  h2h) d=$2; s=$3; b=$4; h=${5:-25}; ms=${6:-0}
       $J sim/bench/dup.js -- target=elite:machine opp=ref:machine ref=elite-ref depth=$d seed=$s blocks=$b hands=$h maxsecs=$ms $C > $O/h2h_${d}_s$s.json 2> $O/h2h_${d}_s$s.err ;;
  gate) o=$2; s=$3; b=$4; h=${5:-50}; ms=${6:-0}; d=${7:-20}; k=$(echo $o | tr ':' '_')
       $J sim/bench/dup.js -- target=elite opp=$o depth=$d seed=$s blocks=$b hands=$h maxsecs=$ms $C > $O/gate_${k}_${d}_s${s}_new.json 2> $O/gate_${k}_${d}_s${s}_new.err &
       $J sim/bench/dup.js -- target=ref ref=elite-ref opp=$o depth=$d seed=$s blocks=$b hands=$h maxsecs=$ms $C > $O/gate_${k}_${d}_s${s}_old.json 2> $O/gate_${k}_${d}_s${s}_old.err &
       wait ;;
  *) echo "usage: $0 h2h|gate ..."; exit 1 ;;
esac
