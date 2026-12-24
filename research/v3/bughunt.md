# v3 bug hunt: correctness bugs that cost Elite money

Every bench resets all stacks to the same depth, so nothing that needs **uneven stacks** (the normal state of a day-mode or
tournament table) had ever been measured, and nobody had looked at pots with **more players than the solved tree allows**. Most of
the bugs below live there. Each has a `CONFIG.bh*` switch (one block in `js/ai/elite.js`, tagged v3-bughunt, all ON; false = old
behaviour). Regression test: `sim/test_bughunt.js`, which shows old and new behaviour side by side (exceptions noted).

## Bugs fixed

| Switch | Symptom | Cause | Fix |
|---|---|---|---|
| `bhExcess` | 14bb behind a covering 100bb river jam: TT called 15%, and QJ air also 15% | the chips the short stack cannot match were left in the solve's pot and bet | unmatched chips go back to the bettor before the solve (TT 100%, QJ 0%) |
| `bhJamDepth` | AJs called a 20bb jam 81% with a 100bb player behind, 97% with everyone at 20bb | the depth was that of the deepest live player | depth = min(bet, own stack), for our range and the jammer's |
| `bhEffRaise` | 100bb raising to 20bb into two 20bb blinds: KTo called 100% (true EV about -1bb) | read as an oversized open, blended with "facing a min-raise" | a raise that covers everyone else is an all-in on the chart (4%, as against the jam) |
| `bhLimpFold` | an open-limper later folding to a 3-bet sent Elite off the chart | the limper was folded twice in the chart key | the second fold is dropped |
| `bhJamCallers` | **AA folded 100%** to a jam and two callers | the tree stops at 3 players, so its node only has "fold" | exact equity against all ranges |
| `bhEarlySeat` | 10-handed, first in at 25bb: **AA folded 86%, QQ 95%** | the 9-max chart lacks the seat; the reads engine anchors "raise" on the open-jam's EV | the chart's first seat, capped by the opening share for the real seat |
| `bhCallers` | 76s re-raised a 3-bet and a cold call 100%; 55 squeezed an open and two callers 98%; 55 on the button folded 100% behind an open and a call | such lines are off the tree, or in it without an overcall; the reads engine prices a squeeze against the raiser alone | surplus callers are dead money for the raising range, everything else is priced (multiway equity, realisation, set / flush odds) |
| `bhMwEq` | too many folds in every multiway all-in (55 against three ranges: 15%, Monte Carlo 24%) | `Ranges.multiwayEq` is on average 3-8 points too low | refit on 1560 Monte Carlo spots, held-out error 1.3-1.5 points (old 4-8). Elite only: the shared function is unchanged |
| `bhTinyRaise` | QQ folded 71-82% to a 1.4bb jam with players behind | a raise behind was a lost call for every hand | hands with 55%+ against the top 12% keep their main-pot share |
| `bhBfRatio` | near the bubble 55 called where 88 folded | the bubble correction was a difference between two disagreeing probabilities | applied as a ratio. In the regression test's own spot the effect is small (4% / 0% to 0% / 0%); the fuzz spot is the evidence |
| `bhUneven3` (0.6) | 3-way, 12bb bet with a 5bb player in the pot: priced as a 5bb call | the 3-way solver gives everyone the shortest stack | n-way solver with real stacks and side pots when the shortest is below 0.6 x the second deepest (TT folds 2% to 22%) |
| `bhNoRaise` | the raise share vanished when Elite may not raise | defensive only: never seen in play, **no regression test** | it calls instead |

Also fixed without a switch: the jam-range cache key lacked the big blind and stack, so it could go stale between hands (no test).

## Evidence
Fuzz (`sim/bench/diag/bh_fuzz.js`: 2-10 players, 1-300bb, antes, tournaments): 17,034 Elite decisions over 24 seeds, run just before
the `bhTinyRaise` fix. No exception, illegal action, free fold, NaN or zero belief. It flagged 20 spots: 10 premium folds (the 6 I
read were all small all-ins, which led to `bhTinyRaise`), 8 order violations (the 7 I read look like chart noise, mostly in hands that
would not have reached the node) and 2 draws folded at about 35:1 by the reads engine. It was not rerun after that last fix.

Paired benches (all switches on minus off, 6-handed, `dup.js` with the new `uneven=lo-hi` option, bb per deal, 95% CI). Round 1 predates
`bhBfRatio` and `bhTinyRaise`:

| Opponent | Stacks | Round 1 (deals) | Round 2 (deals) |
|---|---|---|---|
| `h:low` | 5-150bb | +0.023 +- 0.055 (180) | -0.016 +- 0.028 (600) |
| advanced | 5-150bb | -0.044 +- 0.077 (180) | +0.016 +- 0.040 (600) |
| `s:station` | 5-150bb | +0.164 +- 0.430 (180) | |
| beginner | 5-150bb | +0.092 +- 0.247 (180) | |
| `elite-ref` | 5-150bb | -0.027 +- 0.072 (120) | -0.006 +- 0.032 (200) |
| `h:low` | 40bb equal | +0.003 +- 0.014 (180) | |

How to read this: no result is significant, so these benches do **not** show a gain. The switches are on because each is a plain
error on a direct measure. All switches were tested together, never one by one; the two bench rounds are the only variants tried.

Test suite: the full run passed except two tests, and the tier hash is unchanged (99d31d41). I edited both tests, then reran only those
two and they pass. `test_tablesize` asserted the old early-seat fallback; it now expects the chart. `test_pfx` checks that the weaker
tiers' think times leak information; their code is unchanged, but different hands were dealt and its 70-hand sample was too small
(p = 0.19 / 0.21), so it now plays 210 (p = 0.007 / 0.007).

## Shown-down hands the belief had ruled out
78 archived heads-up 200bb showdowns against GTO Wizard, replayed (`sim/bench/diag/bh_mine.js`). At Elite's last decision the real
hand sat in the bottom 2% of belief mass in 9 of 78 (12%) and the bottom 5% in 17 (22%); calibrated beliefs would give 2% and 5%.
In 8 of those 9 the last action was a **check**, often with a pair on the flop (Q3 on Q86, A9 on JQJ9). I read this as a modelling gap, not a
bug: the observation solve is too sure what a check means. The weight never reached zero (the floor works). Not changed.

## Overlap with v3-preflop
Its on-the-fly solve (`pfRS`) runs first and takes most spots `bhCallers` was written for, and off-chart all-ins with players
behind. Prefer its answer; keep `bhCallers` as the fallback when it returns nothing. `bhJamCallers`, `bhMwEq`, `bhEarlySeat`,
`bhTinyRaise` and the depth fixes should still matter (tournaments, on-chart jams, 10-handed). A dry merge conflicts in
`pfHistory` (keep my `reach` / `limpedS` / `stack: inPlay` and its `ai`), the helper block (keep both), the `jamNode` cache key
(needs both `v3For` and `bb` / `stack`) and the export line. After merging, check that its solver uses matched chips and depths with uneven
stacks: run `sim/test_bughunt.js` with `pfRS` on; path names in the test may change.

## Left over
- Advanced has the same early-raise defect (6-max HJ at 25bb: AA folds 17%, QQ 41%). Not touched: the other tiers are frozen.
- 4+ way pots and 3-way pots with an all-in still use the reads engine postflop (about 9% of fuzz decisions); it sometimes folds
  draws at 30:1.
- The BB over limps at very short stacks (1% of fuzz decisions) still uses the reads engine and raises too much.
- A 3-way solve can be unreliable where Elite's own earlier action was one the solve never takes (1 of 32 such solves in the fuzz).
- `coachPre` does not mirror the new preflop paths, so coach advice can differ from Elite's play there.
