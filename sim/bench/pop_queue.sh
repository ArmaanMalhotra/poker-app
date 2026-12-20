#!/bin/bash
# ov-pop: run a job list with at most P parallel jsc processes.  sim/bench/pop_queue.sh <jobs.txt> [P]
# jobs.txt: one job per line: "<ENV=..> <name> <opp> <seed> <blocks> [dup.js args...]" (lines starting with # skipped)
cd "$(dirname "$0")/../.."
P=${2:-3}
grep -v '^#' "$1" | grep -v '^\s*$' | xargs -P "$P" -I{} bash -c 'set -- {}; env_=(); while [[ "$1" == *=* && "$1" != tgtconf=* && "$1" != ref=* ]]; do env_+=("$1"); shift; done; env "${env_[@]}" sim/bench/pop_run.sh "$@"; echo "done $1 $(date +%H:%M)"'
