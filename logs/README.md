# Activity logs (training data)

Finished days on the hosted site are sent anonymously to the site's Netlify Function (`netlify/functions/log.mjs`) and stored in Netlify Blobs. Nothing is downloaded to players' computers, and they can opt out in Settings. Run `python3 sim/collect_logs.py` to pull new logs into this folder as `public-<date>_<id>.json` (`--delete` also removes them from Netlify).

Each file (format `practice-table-daylog-v1`, plus `receivedAt` and an anonymous `client.id`) contains:
- the day's settings and result
- every bot's archetype and its full sampled personality parameters
- psychological events (tilt, gear changes)
- the player's HUD stats
- one record per hand: every player's seat, position, stacks and **hole cards**, the board, every action, the result and side pots, plus the bots' decision metadata

There are no names or personal data: the human is "You".
