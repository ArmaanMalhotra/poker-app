#!/bin/bash
# ov-pop bench runner: sim/bench/pop_run.sh <name> <opp> <seed> <blocks> [extra dup.js args...]
# 6-max 20bb duplicate, det=1 caps=0.35 rs=1 perdeal=1 hum=1 (every opponent seat flagged as the human), hands=20.
cd "$(dirname "$0")/../.."
J=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
O=sim/bench/out/pop; mkdir -p $O
name=$1; opp=$2; seed=$3; blocks=$4; shift 4
N=${N:-6}
nice -n 10 $J sim/bench/dup.js -- n=$N depth=${DEPTH:-20} opp=$opp hum=1 hands=${HANDS:-20} blocks=$blocks seed=$seed caps=0.35 perdeal=1 "$@" > $O/$name.json 2> $O/$name.err
