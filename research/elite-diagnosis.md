# Elite tier: Phase 0 diagnosis (2026-11-22)

Detailed reports are in `research/phase0/`:

| File | Covers |
|---|---|
| `rules.md` | Engine vs PokerKit |
| `audit.md` | Hidden-information and collusion audit |
| `coverage.md` | Which path makes each Elite decision |
| `solver.md` | Iterations, time and exploitability of solves |
| `abstraction.md` | Off-tree bet sizes and the cost of translating them |
| `bench.md` | Duplicate-deal and AIVAT-lite matchups, LBR, scripted bots |
| `sessions.md` | Your real hands against Elite |

All scripts are under `sim/bench/`. The whole bench re-runs with `sim/bench/run_all.sh`.

No Elite behaviour has changed yet. The only code edits are dev instrumentation behind `Poker.EliteDiag`, which is off by default; the action hash is identical with the flag on or off.

---

## 1. Headline numbers (before)

Elite's results in bb/100. Except where noted, the CIs are AIVAT-lite 95% intervals at trialScale 0.35.

| Matchup | Elite bb/100 | Verdict |
|---|---|---|
| HU 20bb vs Advanced | +11.8 ± 6.3 | significant win |
| HU 20bb vs Intermediate | +9.7 ± 8.6 | significant win (just) |
| HU 20bb vs calling station | +85 ± 23 | significant win |
| HU 20bb vs other scripted bots | +1.9 to +12.9, ± 10–12 | mostly not significant |
| HU 20bb vs river over-bluffer / under-bluffer | about +2 | **below the +6 earned against the no-leak control**: these leaks aren't exploited |
| HU 20bb vs LBR (fcpa / fchpa / fcpa+jam) | +16.5 / +14.4 / +0.3 | no LBR variant won (that proves nothing) |
| 6-max 20bb vs Advanced | **+0.7 ± 5.5** | not distinguishable from zero |
| 6-max 20bb vs Intermediate | +10.2 ± 5.3 | significant |
| 6-max 20bb vs station / jammer | +79.5 ± 13 / +13.2 ± 3.4 | significant |
| HU / 6-max 100bb vs Advanced | +8.6 ± 22 / +10.4 ± 24 | far too noisy |
| **You vs Elite** (55 rebuilt hands) | You: +19 bb/100 all-in adjusted, CI [−64, +102] | variance, plus one real hole (see P1) |

**Gate 1 currently fails in 6-handed play against Advanced.** On the evidence, Elite's 6-max edge over Advanced is roughly zero. That matches the coverage data: at 6+ seats, most decisions are made by the same heuristic brain that Advanced uses.

## 2. Where EV is lost, ranked

### P1. Range pruning: the largest measured leak, and the one you exploited
- **What happens:**
  - The solver keeps only the top 230 combos (196 on later streets).
  - That drops 28–57% of the above-floor flop belief.
  - `preAct` (elite.js:331) then gives every pruned combo a likelihood of 0, even though the comment says they keep their weight.
  - The result: in 43–60% of Elite decisions, the opponent's real hand isn't in the solved range at all.
- **Symptoms:**
  - Elite folds to bets 50% of the time where a full-range solve folds 38%, which is exactly the leak a bluffer exploits.
  - In your sessions, your hand was outside Elite's range in 24 of 32 solver spots. Limping the SB with 77/99/KQ earned you about 25 bb.
- **Cost:** 0.05–0.11 bb per decision against a full-range solve, roughly 1.5–4 bb/100 per Elite seat.
- **Fix:**
  - Pruned combos keep a neutral likelihood (renormalised floor), never zero.
  - Group the tail into a few strength-bucketed "residual" hands so its mass stays in the solve.
  - Raise the cap where the time budget allows.

### P2. Preflop size-mapping bug (one line)
- **What happens:** `pfStrategyAt` (elite.js:130) reads `tk.add`, but the tokens have no `add` field. So the raise size x is always computed from the wrong base.
- **Consequences:**
  - 24% of mapped raises are off-size, mostly the 3bb opens that Beginner and Intermediate make.
  - Elite treats those opens as about 60% of a jam instead of about 22%.
  - 2% get negative mixing weights.
- **Fix:** use `tk.cur`, then A/B it on the bench.

### P3. Coverage collapses at 6+ seats and in multiway pots
- **3–5 seats:** 97% of decisions come from the chart, the call-off logic or the solver.
- **6–10 seats:** 36%. At 8–10 seats, 63–81% use the brain.js fallback.
  - Half of that is the designed early-seat fallback.
  - The other half is a cliff: once any early seat outside the chart limps or raises, every Elite bot drops its chart for the rest of the hand.
- **Multiway postflop pots always use the fallback.** That is 21% of flop decisions overall, rising to 33% of postflop decisions at 10 seats.
- **Fix:**
  - 6-max and 9-max preflop MCCFR tables (Phase 1.1).
  - Keep the chart after an early-seat entry by mapping that seat onto the nearest chart seat.
  - A 3-way depth-limited solver (Phase 1.2).

This is the most likely reason the 6-max result against Advanced is about zero.

### P4. Depth limit and leaf values (not quantified yet; probably large)
- 62% of opponent bets, and every donk lead and probe, come at points no Elite solve modelled.
- Each flop and turn solve assumes later streets are checked down.
  - That systematically undervalues draws and implied odds.
  - It also undervalues the threat of later bets.
- Measuring it needs a two-street solve or continuation-strategy leaves, which is Phase 1.3.

### P5. No exploitation of river tendencies
- Elite earns less from the river over-bluffer and under-bluffer than from the no-leak control. The existing exploit layer doesn't act on these leaks, and the pruning in P1 makes it fold too often.
- This is Phase 2 work, but P1 must come first.

### Low priority (measured as small)
- **Missing bet sizes:** 45% of opponent bets are off-tree (64% on the turn, where 0.33 pot is the most common bet). Elite already re-solves at the real size, so inserting those sizes changed Elite's value by a mean of 0.008% of the pot (max 0.39%, 137 tests). Add overbets and small probes for Elite's *own* options in Phase 1.3, but this isn't where EV is lost.
- **Solver convergence:**
  - 50–83% of flop and turn solves stop on the time budget. River solves never do.
  - Median exploitability is 0.01–0.2% of the pot, with tails of 1–6% in deep spots; it falls roughly as 1/T.
  - Elite's own loss to a best response is 0.01–0.16 bb per subgame at the median.
  - A Web Worker or WASM is worth it for the UI and for deeper trees, but not for convergence alone.

## 3. Integrity issues (these must be fixed whatever the EV)

### Cheating and collusion (from the audit)
**Your hole cards, the deck and future board cards never reach any bot.** Equity sampling uses ranges and removes only the bot's own cards and the board.

1. **Definite: an Elite bot's real hand reaches other Elite bots' range models.**
   - Each Elite solve forces the bot's own real hand into its range.
   - That `lastSolve` is then reused in `preAct`/`postAct` to update the range tracker that every Elite bot reads.
   - With the 230-combo cap, the real hand survives while similar hands are pruned, so the range other Elite bots see is skewed toward the real hand.
   - Fix: never reuse an own-hand solve for observation updates.
2. **Definite (collusion rule): all Elite bots share one store.** That covers profiles, in-hand ranges and the last solve (game.js:61, elite.js:173). The HUD stats and the range tracker are also shared by every bot (game.js:51-53).
   - These hold public data only, but sharing one model between bots breaks rule 2.
   - Fix: one store per bot, keeping a separate copy for learner mode.
3. **Possible: hidden identity.**
   - Elite branches on whether an opponent is an Elite bot (elite.js:233, 363, 446, 507, 533, 678), which a human couldn't know.
   - Decision functions also receive the full game object, though nothing reads hidden cards from it.
   - Fix: pass each bot a seat-view object and drop the tier checks.

### Measurement bugs
4. **The hand logger drops almost every Elite hand.** game.js:210 calls `m.eq.toFixed` on Elite's `eq = null`. The error is swallowed, so the hand vanishes from the day log, archive, exports and Netlify logs. That is why your real-session sample is only 55 rebuilt hands. Fixing this blocks gate 8 and the Phase 2 data.
5. **The logs are missing things later phases need:**
   - the decision path tag and the solver's action probabilities;
   - your think time, and whether you used a pre-action box (neither is recorded today, so the Phase 2b timing signals need new capture code);
   - per-hand nets.

### Engine (affects every tier)
6. **The big-blind ante comes back to the BB at showdown** (1,717 of 10,000 hands; anyone short all-in is denied part of the ante). Every hand with an ante is affected: tournaments from level 4, and days with the ante option on.
7. **A raise is offered when no opponent can call more** (611 hands). It moves no chips, but it logs a fake raise, distorts the aggressor and inflates aggression stats.
8. **The small blind is asked to act when it already covers a short all-in BB** (31 hands).

The betting logic otherwise matches PokerKit on 49,016 decision points. Button and blind placement had no errors in 8,062 hands.

## 4. Bench caveats that affect the gates
- **Reproducibility:** Elite's solves stop on a wall-clock budget, so results depend on CPU load and aren't bit-reproducible. Phase 1 should add an iteration-capped bench mode.
- **Bench Elite is weaker than shipped:** at trialScale 0.35 the bench Elite is probably weaker than the browser one. trialScale 1 is about 4× slower.
- **Short adaptation window:** each seat rotation starts a fresh game, so the opponent model gets only 50–100 hands to adapt. That understates Phase 2 work, and gates 2 and 3 need longer sessions.
- **AIVAT-lite:** it corrects for chance only and is unbiased (tested). It narrows the CI to 0.38–0.68 of the raw width at 20bb; duplicate deals alone give only a 10–25% gain.
- **Tilter base rate:** at 20bb, a 20bb loss is a whole stack, so the tilter is tilted about 41% of the time. The tilt gate needs a lower base rate, either a 100bb bench or a smaller trigger.
- **Compute for the gates:** at 20k hands per matchup, the gate suite is roughly 30–60 process-hours at bench scale. That's about 6–10 hours on 6 cores, more at browser scale. LBR is the slowest (2–3 hands/s). **I'll ask before starting it.**

## 5. Proposed order

**Stage 1: fixes (small and fast, about a session).** Each step gets its own commit and a bench A/B.
1. Integrity: per-bot stores, no own-hand solve reuse, seat-view objects, drop the tier checks (audit items 1–3).
2. P1 range pruning: neutral likelihood, residual buckets.
3. P2 preflop `tk.cur` fix.
4. The logging crash, plus path, probability and think-time capture.
5. Engine ante, phantom-raise and SB-covers fixes. These change all tiers' payouts slightly; see the question below.
6. An iteration-capped deterministic bench mode.
7. Re-run the Phase 0 bench, then publish the before/after table.

**Stage 2: Phase 1 core**, in this order:
1. 6-max and 9-max preflop MCCFR tables, plus keeping the chart after an early-seat entry (P3).
2. Depth-limited search with k=4 continuation leaves, for heads-up first, then 3-way (P4, P3).
3. Safe re-solving and Elite's own overbet and probe sizes.
4. A Web Worker for solving, and WASM only if profiling justifies it.

**Stage 3: Phase 2 psychology and safe exploitation**, as specified. The bench already supplies the scripted bots, the tilter's true state and LBR.

## Decisions needed from you
1. **Go-ahead for Stage 1.**
2. **Engine fixes:** the ante refund is a real rules bug that touches every tier, including tournaments. Rule 3 says the other tiers don't change. I read that as their *strategy* staying the same, not as keeping a payout bug. OK to fix it?
3. **Compute:** OK to schedule the full 20k-hand gate runs (about 6–10 hours of wall time) after Stage 2, rather than after each stage? Between stages I'd run smaller samples with honest CIs.

---

# Stage 1 changes (2026-11-23)

Not committed. The changed files are `js/ai/elite.js`, `js/ai/solver.js`, `js/ai/opponentModel.js`, `js/game.js`, `js/ui.js`, `sim/bench/{lib,dup,lbr}.js` and `sim/bench/diag/{common,beliefs,regret}.js`. The new files are `sim/test_stage1.js`, `sim/bench/diag/{iters.js,tier_hash.js,sumbl.py,sumrg.py}`, plus raw outputs in `sim/bench/out/stage1/` and `sim/bench/diag/out/stage1/`. `engine.js` was not touched.

**Other tiers are unchanged.** `sim/bench/diag/tier_hash.js` plays 11 seeded Beginner/Intermediate/Advanced tables (3–10 seats, tourneys, rising blinds with ante, a save/restore mid-day; 21k actions). It gives the same hash on git HEAD and on the working tree:
- `32083157` with the pre-f340228 engine;
- `aba820ae` with the committed engine.

All `sim/test_*.js` pass, including the new `test_stage1.js`.

## 1. Integrity (audit items 1–3)

**Per-bot models.** Every bot now has its own `Stats`, `RangeTracker` and (Elite) store: `game.botStats`, `game.botTrackers` and `game.eliteStores`, keyed by seat.
- `game.stats` and `game.tracker` remain as a public copy for the UI and learner mode. `learn.js` reads only those.
- Trackers are synced lazily, so a folded bot stops syncing. They also reuse their arrays across hands.
- Cost on a 10-seat Advanced table (300 hands): 557 ms before, 496 ms after (noise). Save size: 48 KB before, 82 KB after.
- **Old saves migrate.** A save without `botStats` gives each bot a copy of the shared stats. The old shared `eliteProf` becomes one copy per Elite bot.

**Seat views.** Brain gets `game.seatView(seat)` and Elite gets `game.eliteView(seat)`.
- Removed from both: deck, `dp`, `rng`, `seed`, and other players' hole cards (shown hands are included after showdown).
- The Elite view has no bot list and no `humanSeat`.
- Elite RNGs use a private per-bot seed instead of `st.seed`.
- All six tier branches are gone. An opponent's own range is blended with what Elite has observed of it, by sample size. Each bot's image tracking covers itself only.

**No own-hand solve feeds an observation update.**
- Elite's decision solve no longer forces its real combo in. That solve depends only on public information, and it doubles as the bot's update of its own range.
- If the real combo falls outside the solved list, a separate re-solve forces it in. That re-solve gets 0.6× the budget and is used only for the decision (`post:solver:forced`; 13–30% of solver decisions).
- Each other Elite bot runs its own observation solve. The cost of 10 Elites on a 10-seat table rose from 8.4 s to about 20 s per 80 hands. HEAD was cheaper only because it reused the leaking solve.
- `test_stage1.js` asserts that no hidden field is reachable from the views.

## 2. Range pruning (P1)

**Residual buckets (`solver.js` `buildHands`).** Above the cap, the heaviest (maxHands − resid) combos are kept as themselves. The tail is cut into `resid` equal-mass buckets by board strength, and each bucket is played by its heaviest combo carrying the whole bucket's weight. The solved range keeps 100% of the belief mass, and `H.map` gives every combo a solved hand.

**`preAct` likelihoods.** A combo takes its own strategy or its bucket's. Failing that it takes the nearest-strength kept combo, and failing that the action's aggregate frequency. It is never 0.

**Cap.** `maxHands` went from 230 to 300, with resid 30; observation solves use 0.85× that.

Measured with `beliefs.js` and `regret.js` (wall clock, scale 0.35, as in Phase 0, unless marked s1 = browser setting). Summarised by `sumbl.py` and `sumrg.py`.

**Opponent's real hand vs the solve and the belief:**

| | before | after (300/30) |
|---|---|---|
| Real hand not in the solved range, 5-max 20bb, decisions, flop/turn/river | 56/59/60% | 0% (not literally a hand in the list: 50/54/54%; the rest are played by their bucket) |
| Same, 50bb | 48/52/43% | 0% (literal 43/36/34%) |
| Same, observation solves, 20bb / 50bb | 65–75% / 66–73% | 0% |
| Real hand at floor level (<3% of max), 20bb decisions | 28/30/38% | 30/30/30% |
| Calibration percentile, median, 20bb / 50bb decisions | 0.20–0.24 / 0.19–0.32 | 0.19–0.22 / 0.30–0.32 |

The belief is still miscalibrated (it should be about 0.5). That comes from the opponent model (equilibrium preflop seeds, the HUD blend), not from pruning, and is left for Stage 2.

**Fold-to-bet rate and per-decision cost** (bb per decision; mean ± 95% CI):

| config | n | fold facing a bet: capped vs full-range | pruning cost | actual regret | >0.2bb errors |
|---|---|---|---|---|---|
| before, 20/50/100bb pooled | 98 facing-bet spots | **50.1% vs 37.6%** | 0.056 / 0.057 / 0.106 | 0.056 / 0.052 / 0.138 | 21 of 241 |
| before, 20bb s1 | 29 | – | 0.075 ± 0.082 | 0.076 | – |
| after 230/24, 20bb | 72 | 31.2% vs 34.4% | 0.024 ± 0.020 | 0.028 ± 0.021 | 3 |
| after 230/24, 100bb | 53 | 20.3% vs 23.2% | 0.001 ± 0.001 | 0.046 ± 0.031 (time cut 0.038) | 0 |
| after 320/32, 20bb | 78 | 41.7% vs 41.7% | 0.013 ± 0.011 | 0.022 ± 0.013 | 3 |
| after 320/32, 100bb | 46 | 21.4% vs 21.4% | 0.002 ± 0.003 | 0.069 ± 0.047 (time cut 0.042) | 0 |
| after 230/24, 20bb s1 | 51 | 55.5% vs 57.1% | 0.010 ± 0.013 | 0.011 ± 0.013 | 1 |
| after 300/30, 20bb s1 | 46 | 41.1% vs 41.2% | 0.026 ± 0.040 | 0.028 ± 0.040 | 2 |

**Reading.**
- The over-folding is gone.
- The pruning cost falls about 5–50×, to roughly 0.01–0.03 bb per decision at 20bb and about 0.002 at 100bb.
- The choice between 230 and 300+ hands is within noise: more hands helped at 20bb s0.35, and the s1 runs disagree. I kept 300 because it also lowers the forced re-solve rate.
- At 100bb s0.35 the dominant cost is now the time cut (0.04 bb). That matters for scale-0.35 benches, much less in the browser.

## 3. Preflop mapping (P2)

`pfStrategyAt` now uses `tk.cur`, and the weight is clamped to [0, 1]. Results from `pfmap.js` (5/6/8 seats, 20/50/100bb):

| | before (pf_a / pf_b) | after |
|---|---|---|
| Mappings / off-size share (>10% from the tree size) | 749 + 347 / 23–26% | 353 / 28% |
| Median weight on the standard branch for bigger-than-tree raises | 0.40 / 0.42 (intended 0.77–0.78) | **0.773 = intended** |
| Negative weights | 20 (2%) | 0 |
| Implemented ≠ intended | 262 | 0 |

## 4. Logging

**The crash is fixed.** `handRecord` is null-safe, and a failure now warns and increments `logErrors` instead of silently dropping the hand. Elite tables: HEAD logged 0 of 40 hands, the working tree logs 40 of 40.

**New fields:**
- Every bot decision carries `bot.path`, using the EliteDiag tags (`pre:chart`, `post:solver`, `post:solver:forced`, `post:fallback:multiway`, …; non-Elite decisions get `brain:<tier>`).
- Solver decisions carry `bot.solver` = {raw root probabilities before the archetype lean, iterations, ms, list sizes, forced}.
- Human actions carry `human: {thinkMs, pre}`. `thinkMs` runs from the moment the buttons go live to the action, minus paused time; pre-action boxes give 0 with `pre: 'checkFold' | 'callAny'`. This is passed as `game.apply(action, info)` and kept only in `_decisions`, so no bot view can reach it.
- Each hand has `nets`, and the export has `handNets` plus `logErrors`.

**Sizes.** About 4.8 KB per hand on Elite tables and 5.9 KB on non-Elite tables (5.6 before). A long day could exceed the 1.5 MB Netlify limit (non-Elite tables already could), so the upload now goes through `Game.compactDayRecord(rec, 1.4 MB)`. It drops Brain option lists, then notes, then the oldest hands; `handNets` is always complete. Downloads and the archive are untouched.

## 5. Deterministic bench mode

`new Game({eliteBench: {iterCap: true, capScale}})` or `Poker.EliteBench` makes every Elite solve stop at `CONFIG.iterCap` iterations per kind and street, with no wall clock.

| | decide (flop / turn / river) | observe (flop / turn / river) |
|---|---|---|
| New Elite (`CONFIG.iterCap`) | 180 / 220 / 260 | 110 / 140 / 150 |
| HEAD Elite (`lib.js OLD_CAPS`) | 240 / 240 / 260 | 130 / 150 / 150 |

Both sets are the medians reached at browser settings (trialScale 1) in `iters.js`, measured under the same 6-process load. The new Elite gets fewer iterations because it solves with 300 hands instead of 230.

`dup.js` defaults to `det=1`.
- `caps=` scales the caps.
- `oldjs=<dir>` loads another solver.js and elite.js into their own namespace and plays them as `target=old` or `opp=old` (Game `bot.impl` hook).
- `perdeal=1` prints per-deal values for pairing runs.

`test_stage1.js` checks that two runs give the same hash.

**Caveat: at caps=1 the bench is slow.** It ran at 0.8–1.1 hands/s for 6-max and 0.1 hands/s for HU with two Elites, under a 6-process load, because the solves no longer stop early. Use `caps=0.35` for bulk runs.

## 6. A/B

20bb, AIVAT-lite bb/100 for the first-named side, 95% CI. Elite at caps=1 (browser-equivalent), Advanced at trialScale 0.35. 6 processes for about 40 minutes, two seeds per matchup.

| matchup | deals | result |
|---|---|---|
| HU: new Elite vs HEAD Elite | 250 | +2.5 ± 29.0 (not informative) |
| 6-max: new Elite vs Advanced | 650 | +4.1 ± 5.9 |
| 6-max: HEAD Elite vs Advanced, same deals | 875 | +5.1 ± 4.3 |
| 6-max: new minus HEAD, paired on 650 common deals | 650 | **+0.0 ± 5.5** |

**Verdict.** Stage 1 is a correctness and integrity change. The A/B shows no detectable change in win rate. It is far too small to resolve the 1.5–4 bb/100 that the regret numbers suggest.
- 6-max is still dominated by the fallback (P3), so Stage 1 is not expected to move it much.
- A powered A/B needs about 10× the hands, at caps=0.35 or overnight.

**Not done.** `sim/bench/sessions/*` replays Phase 0 sessions against the HEAD code's internals (`eliteStore`), so run it against a HEAD copy.
