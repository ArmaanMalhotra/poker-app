#!/bin/bash
# v3-exploit bench queue: sim/bench/v3x_run.sh <jobs file> ; each line: <name> <dup.js args...>. PAR (default 1) at once, through slot.sh.
# A line '<name> ev <args...>' runs sim/bench/diag/exploit_ev.js instead (output <name>.txt)
# Output: sim/bench/out/v3x/<name>.json (skipped when it already holds a result line)
cd "$(dirname "$0")/../.."; J=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc; O=sim/bench/out/v3x; mkdir -p $O
# the js as of now is what every job of this queue runs (edits while it waits do not leak in)
S=$O/snap-$(date +%H%M%S); mkdir -p $S; cp -R js $S/js; rm -rf $S/js/ai/pf $S/js/ai/bp
one() { n=$1; shift; if [ "$1" = ev ]; then shift; [ -s $O/$n.txt ] || sim/slot.sh $J sim/bench/diag/exploit_ev.js -- jsroot=$S/js "$@" > $O/$n.txt 2>&1; exit 0; fi; grep -q '^{' $O/$n.json 2>/dev/null && exit 0; sim/slot.sh $J sim/bench/dup.js -- det=1 rs=1 caps=0.35 perdeal=1 jsroot=$S/js "$@" > $O/$n.json 2>&1; }
export -f one; export J O S
grep -v '^#' "$1" | grep . | tr '\n' '\0' | xargs -0 -P ${PAR:-1} -I{} bash -c 'one {}'
