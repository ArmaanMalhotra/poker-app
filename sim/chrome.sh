#!/bin/bash
# sim/chrome.sh <seconds> <log file> <query string>: run the app in headless Chrome for a while and keep its console lines.
# e.g. sim/chrome.sh 300 /tmp/a.log 'autotest=elite&players=6&perf=1&speed=1&hthink=2000-6000&days=9'
cd "$(dirname "$0")/.." || exit 2
D=$(mktemp -d); C="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
caffeinate -i "$C" --headless=new --disable-gpu --no-first-run --no-default-browser-check --user-data-dir="$D" --enable-logging=stderr --v=0 \
  --disable-background-timer-throttling --disable-renderer-backgrounding "file://$PWD/index.html?$3" >"$D/raw" 2>&1 & p=$!
sleep "$1"; pkill -TERM -P $p; kill $p 2>/dev/null; sleep 1
grep CONSOLE "$D/raw" | sed -E 's/^[^"]*"//; s/", source: .*$//' >"$2"; rm -rf "$D"
echo "$(wc -l <"$2") lines; JS errors: $(egrep -c 'JSERROR|Uncaught' "$2")"
