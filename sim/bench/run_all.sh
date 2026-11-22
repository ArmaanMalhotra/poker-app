#!/bin/bash
# Phase 0 adversary benchmark: every matchup, 4 jsc processes in parallel, then the results table.
#   sim/bench/run_all.sh            full run (~60-75 min on 4 cores)
#   SCALE_BLOCKS=0.1 sim/bench/run_all.sh   quick smoke run (block counts scaled down, min 2)
#   PROCS=4 SEED=1 SCALE=0.35 are also overridable.
# Output: sim/bench/out/<job>.json (one JSON line each), out/results.jsonl, out/table.md, out/provenance.txt
cd "$(dirname "$0")/../.."
J=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
OUT=sim/bench/out; mkdir -p $OUT
PROCS=${PROCS:-4}; SEED=${SEED:-1}; SCALE=${SCALE:-0.35}; SB=${SCALE_BLOCKS:-1}
{ date; md5 js/ai/elite.js js/ai/solver.js js/game.js js/core/engine.js sim/bench/*.js; echo "SEED=$SEED SCALE=$SCALE SCALE_BLOCKS=$SB PROCS=$PROCS"; } > $OUT/provenance.txt
# name | args   (hands = deals per block per rotation; blocks = independent matches)
JOBS=$(cat <<'LIST'
hu20_lbr_fcpa|opp=lbr:fcpa n=2 depth=20 hands=100 blocks=16
hu20_lbr_fchpa|opp=lbr:fchpa n=2 depth=20 hands=100 blocks=8
hu100_lbr_fcpa|opp=lbr:fcpa n=2 depth=100 hands=100 blocks=8
hu20_lbr_fcpaj|opp=lbr:fcpa+j n=2 depth=20 hands=100 blocks=20
hu100_s_station|opp=s:station n=2 depth=100 hands=100 blocks=8
hu20_s_station|opp=s:station n=2 depth=20 hands=100 blocks=9
hu100_advanced|opp=advanced n=2 depth=100 hands=100 blocks=14
hu100_intermediate|opp=intermediate n=2 depth=100 hands=100 blocks=14
hu20_advanced|opp=advanced n=2 depth=20 hands=100 blocks=16
hu20_intermediate|opp=intermediate n=2 depth=20 hands=100 blocks=16
hu20_s_overfold|opp=s:overfold n=2 depth=20 hands=100 blocks=14
hu20_s_minraise|opp=s:minraise n=2 depth=20 hands=100 blocks=12
hu20_s_riverbluff|opp=s:riverbluff n=2 depth=20 hands=100 blocks=14
hu20_s_riverhonest|opp=s:riverhonest n=2 depth=20 hands=100 blocks=14
hu20_s_sizetell|opp=s:sizetell n=2 depth=20 hands=100 blocks=14
hu20_s_tilter|opp=s:tilter n=2 depth=20 hands=100 blocks=14
hu20_s_baseline|opp=s:baseline n=2 depth=20 hands=100 blocks=14
hu20_s_jammer|opp=s:jammer n=2 depth=20 hands=100 blocks=30
m6_20_advanced|opp=advanced n=6 depth=20 hands=50 blocks=14
m6_20_intermediate|opp=intermediate n=6 depth=20 hands=50 blocks=20
m6_20_s_station|opp=s:station n=6 depth=20 hands=50 blocks=18
m6_20_s_overfold|opp=s:overfold n=6 depth=20 hands=50 blocks=13
m6_20_s_minraise|opp=s:minraise n=6 depth=20 hands=50 blocks=11
m6_20_s_riverbluff|opp=s:riverbluff n=6 depth=20 hands=50 blocks=13
m6_20_s_riverhonest|opp=s:riverhonest n=6 depth=20 hands=50 blocks=13
m6_20_s_sizetell|opp=s:sizetell n=6 depth=20 hands=50 blocks=13
m6_20_s_tilter|opp=s:tilter n=6 depth=20 hands=50 blocks=13
m6_20_s_baseline|opp=s:baseline n=6 depth=20 hands=50 blocks=13
m6_20_s_jammer|opp=s:jammer n=6 depth=20 hands=50 blocks=30
m6_100_advanced|opp=advanced n=6 depth=100 hands=50 blocks=10
m6_100_intermediate|opp=intermediate n=6 depth=100 hands=50 blocks=12
LIST
)
run_job() {
  local line="$1" name="${1%%|*}" a="${1#*|}" b
  b=$(echo "$a" | sed -E 's/.*blocks=([0-9]+).*/\1/')
  b=$(python3 -c "import math;print(max(2,int(round($b*$SB))))")
  a=$(echo "$a" | sed -E "s/blocks=[0-9]+/blocks=$b/")
  $J sim/bench/dup.js -- $a seed=$SEED scale=$SCALE > $OUT/$name.json 2> $OUT/$name.err
  echo "done $name $(date +%H:%M:%S)"
}
export -f run_job; export J OUT SEED SCALE SB
echo "$JOBS" | tr '\n' '\0' | xargs -0 -P $PROCS -I{} bash -c 'run_job "$@"' _ {}
cat $OUT/*.json > $OUT/results.jsonl
python3 sim/bench/report.py $OUT/results.jsonl > $OUT/table.md
cat $OUT/table.md
