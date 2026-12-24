#!/bin/bash
# sim/chrome.sh <seconds, at most 120> <log file> <query string>: run the app in headless Chrome and keep its console lines.
# Takes one CPU slot (sim/slot.sh), so only one runs at a time per caller, and caps the app at 2 solver workers (pool=1)
# unless the query names another pool. On a busy machine count reused / finished solves, not milliseconds.
# e.g. sim/chrome.sh 120 /tmp/a.log 'autotest=elite&players=6&perf=1&speed=0.25&hthink=1000-3000&days=9'
cd "$(dirname "$0")/.." || exit 2
if [ -z "$IN_SLOT" ]; then IN_SLOT=1 exec sim/slot.sh sim/chrome.sh "$@"; fi
S=$1; [ "$S" -gt 120 ] && S=120; Q=$3; case "$Q" in *pool=*) ;; *) Q="$Q&pool=1";; esac
D=$(mktemp -d); C="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
"$C" --headless=new --disable-gpu --no-first-run --no-default-browser-check --user-data-dir="$D" --enable-logging=stderr --v=0 \
  --disable-background-timer-throttling --disable-renderer-backgrounding "file://$PWD/index.html?$Q" >"$D/raw" 2>&1 & p=$!
sleep "$S"; pkill -TERM -P $p; kill $p 2>/dev/null; sleep 1
grep CONSOLE "$D/raw" | sed -E 's/^[^"]*"//; s/", source: .*$//' >"$2"; rm -rf "$D"
echo "$(wc -l <"$2") lines; JS errors: $(egrep -c 'JSERROR|Uncaught' "$2")"
