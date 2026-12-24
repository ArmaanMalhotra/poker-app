#!/bin/bash
# Runs the quicker test scripts in Node (about four minutes). The longer ones (test_coach, test_pfx, test_search,
# test_tablesize) and the benchmarks in sim/bench are run by hand.
cd "$(dirname "$0")/.." || exit 2
fail=0
for t in engine button eval ranges solver stage1 elite m0fix benchfix tinyallin tourney rising misc learn features tracker ovhu nway pop sizing icm postfit bughunt bbbelief v3preflop rm openstyle twin compute wasm psyread day; do
  start=$SECONDS
  if out=$(node sim/node.js "sim/test_$t.js" 2>&1); then echo "ok    test_$t ($((SECONDS-start))s)"
  else echo "FAIL  test_$t"; echo "$out" | tail -20; fail=1; fi
done
exit $fail
