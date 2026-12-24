# v3-icm: Elite in tournaments

Branch `v3-icm`. Scope: tournament mode (5-handed, 80/20 payout by default) and rising-blind days.

## What was wrong (audit)

| Spot | Old Elite | Problem |
|---|---|---|
| First in, vs a raise, 3-bet jams, blind vs blind | 5-max charts, equal stacks, chip EV | No prize money at all, and stack depth read against the *largest* live stack. A 6bb player behind, or a big stack that can bust you, was invisible |
| Call-offs | Bubble factor | **Bug:** the factor was charged on the call whether it won or lost. With 3 left (factor 1.25) an even-money call needed 62.5% equity instead of 55.6%, so Elite over-folded |
| Folding while two others clash | Worth 0 | It is worth real money with 3 left |
| Two left, below ~90bb | 5-max chart with three folds in front | Small blind priced as out of position after the flop; it is in position |
| Postflop (all solves and leaves) | Chips | A lost stack and a won stack counted the same |
| Big-blind ante | Separate ante charts | Fine |
| Rising-blind / cash days | Chip EV | Correct: you keep your chips, so chips are money |

## What changed

All in one block, `CONFIG.icm` in `js/ai/elite.js`. Nothing changes outside tournaments.

| Switch | Default | What it does |
|---|---|---|
| `pf` | on | Preflop comes from the equilibrium of the hand being played: real stacks, blinds, ante and exact Malmuth-Harville prize equity for every seat, folded ones included. New file `js/ai/icmpf.js` (169-class CFR, exact side pots). The existing opponent-reading layer runs on top, unchanged |
| `pfMaxBB` | 26 | Only for seats at most this deep. Deeper seats keep the charts |
| `post` | on | Heads-up and 3-way postflop solves use prize equity at every terminal and leaf (`spec.util` in `solver.js`). No effect with two left |
| `bfLost` | on | The bubble-factor bug fix, where the factor is still used |
| `days` | off | The same solver in chips on rising-blind days. Not measured |

**Pressure play** comes out of the solve: a covering stack jams wider exactly where others must fold. I added no extra push against humans. A web search found only anecdotes about bubble play, and they disagree on whether amateurs over-fold or over-call. The per-opponent reads already adapt either way.

**No future-game correction.** 800 all-Advanced tournaments were compared with ICM. Prizes won were within about 3% of ICM for most stacks. Very short stacks (under a quarter of average, 4-5 left) won only 43-56% of their ICM value, but on about 900 correlated hand starts, so I left it as a next step.

## Evidence

**The solver is right (strong).**
- Heads-up push/fold at 10bb: jam 58.1%, call 37.3% (published Nash 58.3 / 37.5).
- A separately written numpy ICM Nash solver agrees within about 0.3 points in 8 cases: heads-up, 4-left bubble, 3-left 80/20, a flat 15/15/3 payout, 5 uneven stacks with ante.
- At equal stacks in chips it reproduces our offline charts within 1-2 points of first-in fold rate (10/15/20bb, with and without ante). The raise/jam/limp split differs by a few points in places.
- `sim/test_icm.js`: 594 checks, including side pots against the real engine.

**What the old preflop was losing (model-based).** Priced at the new equilibrium's own values, old Elite's choices at 26bb or less cost **$9.97 +- 5.58 per seat per tournament** (12 tournaments, 614 decisions, buy-in 1000). Most of it was facing jams (4.08) and raises (3.63), and most of it with 3 left (6.18). The model is the one the new code optimises, so it is not independent evidence.

**New Elite against old Elite, 5-handed (not settled).** Prize money per seat per tournament, buy-in 1000:

| Test | Tournaments | New minus old |
|---|---|---|
| Whole tournaments, everything on (`tourney_pair`) | 45 paired (9 seeds x 5 seats) | +67 +- 306. Finishing place -0.02 +- 0.12 (lower is better) |
| Hand by hand, everything on (`icm_hands`) | 8 | +178 +- 164 (t interval) |
| Hand by hand, preflop part only | 5 (seed 11) | -97 +- 117 |
| Hand by hand, preflop part only | 5 (seed 12) | 0 +- 97 |

Read these with care:
- The +178 is **not a clean win**. The run was planned for 16 tournaments and I stopped it at 8 to free a CPU slot; the 8 values are lopsided (three near 400, two near 100, three near zero), and it is one of four comparisons.
- The preflop part alone has a negative point estimate (about -49 +- 78 pooled). Not significant, but it is the opposite sign to the $10 the model promises, which is far too small for these tests to see.
- Everything was run at reduced think time (caps 0.12-0.15).

So the defaults rest on the validated solver and on the bug fix, not on a proven match result. If the merged bot looks worse in tournaments, set `icm.pf` to false first.

**ICM against prizes actually won:** `sim/bench/diag/icm_calib.js`, 800 tournaments, no intervals because states within a tournament are correlated.

**Speed.** One solve takes about 0.5 s (5 players, 20bb) or 0.2 s (10bb). In the browser it runs in slices inside the normal think time. Three autotest tournaments in headless Chrome finished with no errors and no long tasks. An earlier build froze the page for 1.2 s once; that is fixed.

**Tests.** Every test in `sim/partest.sh` passes and the other tiers are unchanged (hash `99d31d41`). They were run one after another in two CPU slots, not through `partest.sh` itself. `test_tinyallin` failed at first: it checked which code path decided a hand, and it expected an old folding bug to come back with its switch off. Its original checks now run with `icm.pf` off, and the same tournament spots were added with it on. No decision in it was wrong.

## Not verified

- Elite against the other tiers in tournaments (one smoke tournament only), and 6-10 player tournaments in play.
- `days: true`, beyond a smoke run.
- The 4+ way postflop solver (`mwnOn`, off by default) and blueprint leaves still count chips.

## Next

1. A longer run of `icm_hands.js` for the preflop part alone, to see whether the negative estimate is noise. Start with 12-20bb, the cell that looked worst (-24 +- 18 per hand in seed 11, -11 +- 33 in seed 12; one of 7-8 cells looked at).
2. Replace the remaining bubble-factor spots (deeper than 26bb) with exact ICM.
3. Correct ICM for very short stacks with 4-5 left.
4. Measure `days: true`, and `pfMaxBB` above 26.

## Tools

`sim/bench/icm_hands.js` (low-variance A/B), and in `sim/bench/diag/`: `icm_loss.js`, `icm_calib.js`, `icm_nash.py`, `icm_nash.js`, `icm_chart.js`. Any new file list that loads `elite.js` must also load `js/ai/icmpf.js` after `elite_preflop.js`; without it Elite quietly plays the old way.
