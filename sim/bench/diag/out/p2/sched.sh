#!/bin/bash
# slot scheduler: keeps at most 4 of this task's dup.js runs (seed=6x / lbr seeds) going
cd "$(dirname "$0")/../../../../.."
J=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
mine() { ps aux | grep "[d]up.js" | grep -E "seed=6[123]|seed=(31|41|51) caps=0.35 perdeal=1 lbr=1" | wc -l; }
while read -r out args; do
  [ -s "$out" ] && continue
  while [ $(mine) -ge 4 ]; do sleep 20; done
  ( $J sim/bench/dup.js -- $args > $out.tmp 2> ${out%.json}.err && mv $out.tmp $out ) &
  sleep 5
done < sim/bench/diag/out/p2/rest.jobs
wait
