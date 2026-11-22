#!/bin/bash
# Calibration runner: plays bot-only days for several tier line-ups in parallel and prints tier-vs-tier results.
# usage: sim/run.sh [days] [extra args e.g. skill=1.2,1.3,1 cash=1 hands=400]
cd "$(dirname "$0")/.."
J=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
D=${1:-200}; shift
OUT=${TMPDIR:-/tmp}/pokersim; mkdir -p "$OUT"
$J sim/simulate.js -- days=$D tiers=B,B,B,B,I seed=1 "$@" > "$OUT/bi.txt" &
$J sim/simulate.js -- days=$D tiers=I,I,I,I,A seed=2 "$@" > "$OUT/ia.txt" &
$J sim/simulate.js -- days=$D tiers=B,B,I,I,A seed=3 "$@" > "$OUT/mix.txt" &
wait
cat "$OUT/bi.txt" "$OUT/ia.txt" "$OUT/mix.txt"
