#!/bin/bash
# sim/slot.sh <command...>: run a command in one of SLOTS (default 5, at most 7: 16 GB of memory) machine-wide CPU slots, waiting for a free one.
# Every long jsc job of a parallel work session goes through this, so many agents can share one laptop.
# Waiting costs almost nothing (bash builtins only, one check every 2-4 s) and is roughly first come, first served.
D=/tmp/poker-slots; N=${SLOTS:-5}; [ "$N" -gt 7 ] && N=7; Q=/tmp/poker-queue; mkdir -p "$D" "$Q"
T="$Q/$(date +%s)-$$"; : > "$T"
trap 'rm -f "$T"' EXIT; trap 'exit 130' INT TERM
first() { # is this ticket among the 3 oldest live ones? (extra slots, SLOTS > 5, skip the queue)
  [ "$N" -gt 5 ] && return 0
  local f p k=0
  for f in "$Q"/*; do
    [ "$f" = "$T" ] && return 0
    p=${f##*-}; if kill -0 "$p" 2>/dev/null; then k=$((k+1)); [ $k -ge 3 ] && return 1; else rm -f "$f"; fi
  done
  return 0
}
while :; do
  if first; then
    for ((i=N; i>=1; i--)); do
      L="$D/$i"
      if [ ! -e "$L" ] && mkdir "$L" 2>/dev/null; then
        echo $$ > "$L/pid"; rm -f "$T"; trap 'rm -rf "$L"' EXIT; "$@"; exit $?
      fi
      p=; [ -r "$L/pid" ] && read -r p < "$L/pid" 2>/dev/null
      if [ -n "$p" ] && ! kill -0 "$p" 2>/dev/null; then rm -rf "$L"; fi
    done
  fi
  sleep $((2 + RANDOM % 3))
done
