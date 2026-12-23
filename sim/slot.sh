#!/bin/bash
# sim/slot.sh <command...>: run a command in one of SLOTS (default 8) machine-wide CPU slots, waiting for a free one.
# Every long jsc job of a parallel work session goes through this, so many agents can share one laptop.
D=/tmp/poker-slots; N=${SLOTS:-8}; mkdir -p "$D"
while :; do
  for i in $(seq 1 "$N"); do
    L="$D/$i"
    if mkdir "$L" 2>/dev/null; then echo $$ > "$L/pid"; trap 'rm -rf "$L"' EXIT; trap 'exit 130' INT TERM; "$@"; exit $?; fi
    p=$(cat "$L/pid" 2>/dev/null)
    if [ -n "$p" ] && ! kill -0 "$p" 2>/dev/null; then rm -rf "$L"; fi
  done
  sleep 1
done
