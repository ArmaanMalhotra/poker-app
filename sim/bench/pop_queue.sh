#!/bin/bash
# ov-pop: run a job list with at most P parallel jsc processes.  sim/bench/pop_queue.sh <jobs.txt> [P]
# jobs.txt: one job per line (sim/bench/pop_job.sh arguments); lines starting with # are skipped
cd "$(dirname "$0")/../.."
grep -v '^#' "$1" | grep -v '^\s*$' | xargs -P "${2:-3}" -L 1 sim/bench/pop_job.sh
