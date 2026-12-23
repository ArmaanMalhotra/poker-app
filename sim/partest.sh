#!/bin/bash
# sim/partest.sh [test names]: the whole jsc test suite in parallel (each test takes a CPU slot), plus the non-Elite tier hash.
cd "$(dirname "$0")/.." || exit 2
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
export JSC; O=$(mktemp -d); export O
if [ $# -gt 0 ]; then T="$*"; else T=$(ls sim/test_*.js | sed -E 's#sim/test_(.*)\.js#\1#' | grep -v '^tablesize$'); T="p2:a p2:b coach tablesize:5 tablesize:3 pfx pop search tablesize:7 tablesize:9 tablesize:10 tablesize:8 tablesize:rest tablesize:6 tablesize:4 $(echo $T | tr ' ' '\n' | egrep -v '^(p2|coach|pfx|pop|search)$')"; fi
one() { s=$SECONDS; if n=${1%%:*}; a=${1#"$n"}; a=${a#:}; sim/slot.sh "$JSC" "sim/test_$n.js" -- $a >"$O/$1" 2>&1 && ! egrep -q "^(FAIL|BAD|SYNTAX)|[1-9][0-9]* FAILURES|Exception:" "$O/$1"; then echo "ok    $1 ($((SECONDS-s))s)"; else echo "FAIL  $1"; tail -15 "$O/$1"; touch "$O/.fail"; fi; }
export -f one
echo $T | tr ' ' '\n' | xargs -P 8 -I{} bash -c 'one {}'
wait; h=$("$JSC" sim/bench/diag/tier_hash.js -- root=. | tail -1); echo "$h"; case "$h" in *99d31d41*) ;; *) echo "FAIL  tier hash changed"; touch "$O/.fail";; esac
[ -e "$O/.fail" ] && r=1 || r=0; rm -rf "$O"; exit $r
