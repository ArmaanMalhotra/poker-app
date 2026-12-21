#!/bin/bash
# one ov-pop queue job: [ENV=val ...] <name> <opp> <seed> <blocks> [dup.js args...]
cd "$(dirname "$0")/../.."
env_=(); while [[ "$1" == *=* ]]; do env_+=("$1"); shift; done
env "${env_[@]}" sim/bench/pop_run.sh "$@"; echo "done $1 $(date +%H:%M)"
