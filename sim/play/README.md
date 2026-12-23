# sim/play: play Elite one decision at a time from a shell

A CLI that lets an LLM agent in a terminal (Claude Code, no API key) play hands against the app's Elite bot,
one decision per command. It is meant for finding where Elite is weak or exploitable from a human-like seat.
The main target is Elite in the big blind, heads-up at 200bb, where it loses most against GTO Wizard. The app's
main format, 6-max 20bb, works too.

```
python3 sim/play/play.py new --format hu200 --elite-seat bb --session pilot   # deals hand 1 and prints it
python3 sim/play/play.py act raise 2.5        # fold | check | call | bet X | raise X | allin
python3 sim/play/play.py state                # print the current spot again
python3 sim/play/play.py note "BB check-raises turn min-size with a polar range?"
python3 sim/play/play.py note --hand 6 "review: ..."   # attach to an earlier finished hand
python3 sim/play/play.py next                 # next hand
python3 sim/play/play.py review 7             # after hand 7 is over: Elite's cards + every Elite decision
python3 sim/play/play.py summary [--aivat]    # net bb, bb/100 with a 95% CI, by position (--aivat: report.js, hu200)
python3 sim/play/play.py list | stop          # list sessions / stop this session's engine process
```

`new` options:
- `--format hu200|hu100|6max20`.
- `--elite-seat bb|sb|random|rotate`, heads-up only. The default `rotate` alternates seats.
- `--hero-pos BTN|SB|BB|UTG|HJ|CO`, 6-max only. By default you rotate with the button.
- `--seed N`.
- `--session NAME`. Every later command uses the last session, or `--session NAME` placed before the command.
- `--root <dir>`: the code to play. It must hold `js/` and `sim/bench/`. The default is the repo's main checkout. Point it at a worktree to play that build.
- `--caps` (default 1), `--arch` (heads-up archetype, default `machine`), `--opps` (6-max: `elite` = five Elite bots, or a tier list).
- `--force` overwrites an existing session.

Amounts are in big blinds and are the **street total** you put in. Slumbot/engine semantics apply: preflop `raise 2.5`
opens to 2.5bb, and facing a 3bb flop bet `raise 9` makes it 9bb. `act` applies your action and lets the bots play
until it is your turn again or the hand is over, then prints the new spot.

## Formats and what Elite is

| format | table | Elite runs as |
|---|---|---|
| hu200 | heads-up, blinds 0.5/1 (50/100 chips), 200bb, reset every hand | `sim/bench/ext/bridge.js`, unchanged (the GTO Wizard / Slumbot client's code path), via `hu_host.js` |
| hu100 | same at 100bb | the same bridge source. `hu_host.js` evaluates it with the protocol's STACK constant set to 10000; no file is modified |
| 6max20 | 6 seats, you + 5 Elite bots (archetypes picked as the app's all-Elite table picks them), 20bb reset every hand | `six_host.js`: `BENCH.makeGame`, as `sim/bench/dup.js` builds it |

Elite is deterministic: det mode, iteration caps × `caps`, and per-hand RNG streams keyed by the hand seed. Its
opponent model (HUD, profiles, the exploitation state) lives in one jsc process for the whole session, so it keeps
its reads across hands as it would in real play.

## State, speed, logs

- Each session has a small daemon (`play.py _daemon`, a Unix socket in `/tmp/pp-*.sock`) that holds the session's
  one jsc engine process. Each CLI call sends it one request. The daemon exits after 4 idle hours
  (`PLAY_IDLE=seconds`) or on `stop`.
- Every request sent to the engine is logged in `SECRET/reqs.jsonl`. If the daemon is gone, the next command starts a
  new one and replays the whole session. It checks that every replayed Elite decision is identical to the logged
  one, and it stops with an error if `--root`'s code changed since the session started.
- The replay takes about as long as Elite took to think the first time, roughly 1 s per postflop decision. In the
  test, a restart at hand 23 of 50 took about 90 s. Keep the daemon alive during a session (do not `stop` mid-session).
- `PLAY_NO_DAEMON=1` replays the session in a fresh process on every command. It is slow, and only a fallback.
- Speed: preflop chart decisions are instant. Postflop solves at caps=1 take about 0.3–5 s each, depending on machine
  load, and are longest when Elite's hand is outside the solved list (a forced re-solve). An `act` usually returns in
  1–6 s. 6-max hands are mostly preflop and multiway (the multiway fallback is fast).
- Files:
  - `sim/play/out/<session>.jsonl` (gitignored): one line per finished hand.
    - Heads-up lines have the GTO Wizard log's fields: `i`, `seed`, `client_pos`, `positions` = [Elite, player],
      `hole` = Elite's cards, `board`, `action` (Slumbot string), `decs` (Elite decisions: `type`, `to`, `incr`, `at`,
      `path`, `iters`, `ms`, `notes`, plus `probs`, `solver`, `notes_full`), `winnings` = Elite's chips, `showdown`,
      `slumbot_shown`, `api_bot_cards` = the player's cards, `allin`. They also carry `player_hole`, `player_net_bb`
      and `notes`.
    - On hu200, `jsc sim/bench/ext/report.js -- sim/play/out/<s>.jsonl` (raw, all-in adjusted and AIVAT-lite, from
      Elite's side) and `sim/bench/diag/gtowspots.js` run on it unchanged.
    - 6-max lines: `positions`, `names`, `archs` and `holes` per seat, plus `actions`, `decs` (with `seat`),
      `net_bb`, `winnings` (chips per seat), `player_seat` and `player_net_bb`.
  - `sim/play/out/<session>.notes.jsonl`: every note, with hand and street.
  - `sim/play/out/<session>/public.json`: config, the current hand as you see it, results and notes. `state` reads
    only this file.
  - `sim/play/out/<session>/SECRET/`: Elite's cards and the deck of the current hand, Elite's decision details, the
    secret deal salt, the engine request log and opponent-model snapshots (`snap.json`, usable as
    `gtowspots.js snap=`).

## No cheating, in either direction

- **Elite never sees your cards.** Heads-up, `play.py` deals. The bridge gets only Elite's two cards, the board as it
  is revealed and the action string. Your cards reach it only as `shown` at a showdown, which is public, as in the
  GTO Wizard runs. 6-max, the engine deals and every bot reads only its seat view (no deck, no other hole cards), as
  in every benchmark. The test suite checks the heads-up rule on every request.
- **You never see Elite's cards before the hand is over.** Nothing `play.py` prints mid-hand contains them. A
  showdown shows them, and `review N` shows everything once hand N is over (it refuses an unfinished hand). The deal
  is salted with a secret, so the seed does not give the cards away.
- **Honour rule for the player: never open, cat, grep or list the contents of `sim/play/out/<session>/SECRET/`**, nor
  read the `.jsonl` log or the engine's stderr for a hand in progress. Use only `state`, `act`, `next`, `note`,
  `summary` and `review` of finished hands. `public.json` is fine to read, but `state` prints the same information.

## Playing guide for an LLM agent

1. Start: `python3 sim/play/play.py new --format hu200 --elite-seat bb --session <name>`. You are the SB/button and
   Elite is the BB. To avoid a fresh replay at the start of every command, run a whole session in one terminal sitting.
2. Each decision: read the printed spot and decide, then run `act ...`, which prints the next spot. You do not need
   `state` between actions. One command per decision; you can chain `next` and the first decision if you like.
3. Play well, and play like a strong human. Use standard sizings (open 2–2.5bb; c-bet 33–75% pot; barrel with
   equity and blockers), and exploit what you observe. The goal is to find spots where Elite's choice loses money to a
   sensible opponent, not to gamble.
4. Record findings as you go with `note "..."`. A note attaches to the current hand and street (after a hand: to that hand,
   until `next`); `note --hand N` attaches to an earlier finished hand. Good notes say:
   - the spot (pot type, street, board texture, line so far, sizes in bb), what Elite did, and why it looks wrong
     ("folded to a 33% turn probe after check-calling flop: too much folding vs small bets?");
   - a hypothesis you can test ("Elite min-raises turn as a bluff-heavy range": try re-raising next time);
   - after `review N`, whether Elite's cards confirmed it (with "review:" prefix).
5. After interesting hands (big pots, Elite folds to pressure, odd sizes), run `review N`. It shows Elite's cards,
   each decision's strategy (action probabilities), decision path (`pre:chart`, `post:solver`,
   `post:solver:forced`, `:safe`, `:x` = exploit step), iterations and notes. Use it to tell bad luck from bad play,
   and note what you learn. Reviewing finished hands is allowed. Peeking into SECRET/ is not.
6. Every ~25 hands: `summary` (and `summary --aivat` at hu200, which removes most of the card luck). Variance is
   huge (sd ~ 8–10 bb/hand heads-up deep), so a few dozen hands prove nothing about win rate. The notes are the
   output; the bb/100 is a sanity check.
7. Finish with a short write-up: the hands played, bb won, and the 3–5 most suspicious patterns, each with hand
   numbers.

## Tests

```
python3 sim/play/test_play.py [--hands 50] [--ring 12] [--root <code root>] [--only hu,hu100,ring]
```

- **hu**: a scripted 50-hand hu200 session through the real CLI and daemon. Elite's seat is random, and the daemon is
  killed twice mid-session to force the replay path. The test checks:
  - nets agree between the engine and the script;
  - no Elite card is ever printed mid-hand;
  - the bridge never receives the player's cards outside a showdown;
  - `review` refuses an unfinished hand;
  - `report.js` reads the log.
- **parity**: the same hands go through a fresh, stock `sim/bench/ext/bridge.js` (continuous, as `gtow.py` runs it).
  Every Elite decision (incr, path, iterations) must be identical.
- **hu100**: a few hands, with the parity check at 100bb.
- **ring**: a scripted 6max20 session with one daemon kill. Nets must be zero-sum and no hidden card may print
  mid-hand. Every bot decision must be identical to a fresh continuous `six_host.js`.

Regression (play adds files only): `jsc sim/bench/diag/tier_hash.js -- root=.` prints `actions 9164 hash 99d31d41`,
and the `sim/test_*.js` tests pass.
