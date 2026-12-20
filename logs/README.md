# Logs (local only)

Hand histories for analysis. Everything here except this file is gitignored, because the repository is public.

- `poker-history-*.json`: a player's own download ("Download all history" on the day-over screen).
- `public-*.json`: old anonymous day logs from the former Netlify endpoint (format `practice-table-daylog-v1`).
- `tracker-hands.jsonl`: hands from the Google Sheet hand tracker (see `tracker/README.md`), made by
  `python3 sim/tracker_raw.py Raw.csv`. One line per hand: player id, session, table, grades and the full hand record
  (every player's seat, position, stacks and hole cards, the board, every action, the result and side pots, plus the
  bots' decision metadata).

There are no names or personal data: the human is "You", plus an optional name the player chose to add.
