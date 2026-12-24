#!/bin/bash
# sim/play/arena/resume.sh <session> <model> <effort> <hands>: carry on a day6 session whose player was cut off (usage limit, crash).
# Same table, same hand; the new player gets the history of what the first one saw (history.py). Run from the match worktree's root.
S=$1 M=$2 E=$3 N=$4; R=$PWD; A="$(cd "$(dirname "$0")" && pwd)"; PP="python3 $R/sim/play/play.py"; J=$(mktemp -d)
NOTE='Type every command exactly as shown, on its own: no cd, no loops, no pipes, nothing before or after it (anything else is refused).'
P="$(sed -e "s#PLAYPY#$PP#g" -e "s/SESSION/$S/g" -e "s/TARGET/$N/g" "$A/DAY.md")

You were interrupted earlier and are now picking the same session up again. The table, the stacks and the hand in progress are exactly as
you left them ('state' shows them). These are the hands you have already played, in your own shorthand (f fold, x check, c call, b bet,
r raise to; bb; T = ten). They count: your report covers all of them. $NOTE

$(python3 "$A/history.py" "$R/sim/play/out" "$S")"
(cd "$J" && PLAY_AUTONEXT=$N PLAY_HARDCAP=${CAP:-150} claude -p "$P" --model "$M" --effort "$E" --strict-mcp-config --tools Bash --allowedTools "Bash($PP --session $S *)" \
  --permission-mode manual --permission-prompts none --no-session-persistence >"$R/sim/play/out/arena/$S.md" 2>"$R/sim/play/out/arena/$S.err" </dev/null)
echo "exit $? $S $M $E"; python3 sim/play/play.py --session "$S" summary | sed -n '1,2p;/^day/p'; python3 sim/play/play.py --session "$S" stop
