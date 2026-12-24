#!/bin/bash
# sim/play/arena/match.sh <session> <model> <effort> <format> <hands> [play.py new options...]
# One Claude player against Elite through the play.py CLI. The player may run only play.py (nothing else is allowed),
# so it cannot read hidden cards. Format day6 = the app's $1000 cash day (brief DAY.md; at least <hands>, then to the end of the day, at most $CAP). Report -> sim/play/out/arena/<session>.md; hands -> sim/play/out/<session>.jsonl
cd "$(dirname "$0")/../../.." || exit 2
S=$1 M=$2 E=$3 F=$4 N=$5; shift 5
mkdir -p sim/play/out/arena
python3 sim/play/play.py --session "$S" new --format "$F" --root "$PWD" --force "$@" >/dev/null || exit 3
R=$PWD; PP="python3 $R/sim/play/play.py"; J=$(mktemp -d) # the player sits in an empty directory: every file of the repo is outside its reach
P=$(sed -e "s#PLAYPY#$PP#g" -e "s/SESSION/$S/g" -e "s/TARGET/$N/g" $([ "$F" = day6 ] && echo sim/play/arena/DAY.md || echo sim/play/arena/PLAYER.md))
(cd "$J" && PLAY_AUTONEXT=$N PLAY_HARDCAP=${CAP:-150} claude -p "$P" --model "$M" --effort "$E" --strict-mcp-config --tools Bash --allowedTools "Bash($PP --session $S *)" \
  --permission-mode manual --permission-prompts none --no-session-persistence >"$R/sim/play/out/arena/$S.md" 2>"$R/sim/play/out/arena/$S.err" </dev/null)
echo "exit $? $S $M $E"; python3 sim/play/play.py --session "$S" summary | sed -n 1,3p; python3 sim/play/play.py --session "$S" stop
