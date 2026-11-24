#!/bin/bash
# Phase 2 preflop exploitation bench (research/elite-diagnosis.md "Phase 2 preflop exploitation"): paired runs of
# sim/bench/dup.js with exploitation on vs CONFIG.noExploit on the same deals (perdeal=1), det=1 caps=0.35, long
# sessions (hands per block = the memory of every model). Results in sim/bench/diag/out/p2/, pair with pfx_pair.py.
# usage: P=<parallel> sim/bench/diag/pfx_bench.sh hu|m6|lbr|h2h|all
cd "$(dirname "$0")/../../.."
J=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
O=sim/bench/diag/out/p2; mkdir -p $O
HB=${HB:-5}
OPPS=${OPPS:-"s:jammer s:minraise s:station s:overfold beginner intermediate"}
jobs() {
  case $1 in
    hu)  for o in $OPPS; do f=${o/:/_}; for m in on off; do x=""; [ $m = off ] && x="econf=noExploit:true"
           echo "$O/hu20_${f}_$m.json opp=$o n=2 depth=20 blocks=$HB hands=300 seed=61 caps=0.35 perdeal=1 $x"; done; done ;;
    m6)  for o in $OPPS; do f=${o/:/_}; for m in on off; do x=""; [ $m = off ] && x="econf=noExploit:true"
           echo "$O/m6_20_${f}_$m.json opp=$o n=6 depth=20 blocks=5 hands=200 seed=62 caps=0.35 perdeal=1 $x"; done; done ;;
    lbr) for s in 31 41 51; do echo "$O/lbr_j$s.json opp=lbr:fcpa+j n=2 depth=20 blocks=28 hands=25 seed=$s caps=0.35 perdeal=1 maxsecs=1500"; done
         echo "$O/lbr_j61_long.json opp=lbr:fcpa+j n=2 depth=20 blocks=2 hands=200 seed=61 caps=0.35 perdeal=1" ;;
    h2h) echo "$O/h2h_hu20.json opp=old oldjs=$O/noexploit_js n=2 depth=20 blocks=3 hands=200 seed=63 caps=0.35 perdeal=1" ;;
  esac
}
run() { out=$1; shift; [ -s "$out" ] && exit 0; $J sim/bench/dup.js -- "$@" > $out.tmp 2> ${out%.json}.err && mv $out.tmp $out; }
export -f run; export J
if [ "$1" = h2h ] || [ "$1" = all ]; then # the opponent: this tree's Elite with CONFIG.noExploit = true
  mkdir -p $O/noexploit_js; cp js/ai/solver.js $O/noexploit_js/; sed 's/pfJamChart: true, pfJamDecay: 0.97/pfJamChart: true, pfJamDecay: 0.97, noExploit: true/' js/ai/elite.js > $O/noexploit_js/elite.js
  grep -q 'noExploit: true' $O/noexploit_js/elite.js || { echo 'noExploit patch failed'; exit 1; }
fi
( if [ "$1" = all ]; then for k in hu m6 lbr h2h; do jobs $k; done; else jobs $1; fi ) | sed 's/ *$//' | xargs -P ${P:-2} -L 1 bash -c 'run "$@"' _
