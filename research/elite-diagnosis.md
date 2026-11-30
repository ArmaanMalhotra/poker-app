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

---

# Stage 2.1 preflop (2026-11-23)

Not committed.
- **Changed files:**
  - `sim/solve_preflop.js`: `n=`, plus the `br=` check.
  - `sim/build_elite_preflop.py`
  - `js/ai/elite_preflop.js`: the 5-max data is byte-identical; `P.ElitePreflopIndex` was added.
  - The preflop functions of `js/ai/elite.js`: chart lookup, loader, `pfSize`, `pfHistory`, `key`, `pfStrategyAt`, `preflopDecide`, `raiseSize`, plus the header comment and `CONFIG.pfN`.
  - `sim/test_tablesize.js`
  - `README.md`: the Elite and table-size sections.
- **New files:**
  - `js/ai/pf/` (46 chart files)
  - `sim/pf_out/n6/`, `sim/pf_out/n9/` and `sim/pf_out/conv/`
  - `sim/pf_stats.py` and `sim/pf_compare.py`
  - Raw outputs in `sim/bench/diag/out/stage21/` and `sim/bench/out/stage21/`
- Another agent was editing `solver.js` and the postflop parts of `elite.js` at the same time. **All measurements below therefore use a scratch tree:** git HEAD plus only this preflop patch, with HEAD's `solver.js`.

## 1. Solves

**The solver is now n-seat.**
- `solve_preflop.js n=K` builds the K-max tree. Seats 0..K−3 can open-raise or jam, K−2 is the SB, K−1 is the BB.
- Sizes, raise caps, the equity-realisation model and the ≤3-to-a-flop rules are unchanged. Postflop order is SB, BB, then UTG..BTN.
- With `n=5` the output is bit-identical to the old script (checked at 1M iterations).
  - The shipped 5-max `pf_20_0.json` is *not* reproduced by the current script at 100M iterations. It was generated by an earlier revision, so the 5-max tables were left exactly as they were.

**What was solved.** Iterations are 20M × seats, so each seat gets the same number of regret updates as in the 5-max solves.

| | 6-max | 9-max |
|---|---|---|
| Iterations | 120M | 180M |
| No-ante depths | 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 70, 100, 200bb | same |
| BB-ante depths | 6, 8, 10, 12, 15, 20, 30, 50, 100, 200bb | same |
| Tree size | 324–2,390 nodes | 2,178–19,471 nodes |
| Nodes kept (reach ≥ 0.0004) | 55–271 | 165–538 |
| Time per solve | 3–7 min | 9–17 min |

- The total was 46 solves, about 6.5 process-hours, on 3–4 processes over about 1h45.
- The app's 200bb option now has its own chart. The 5-max tables still clamp at 100bb.

**Table-size mapping (`pfSize`):**

| Seats dealt in | Chart |
|---|---|
| 3–5 | the embedded 5-max chart |
| 6 | 6-max |
| 7–9 | 9-max, with the missing early seats as folds in front |
| 10 | 9-max plus one spare seat (below) |

- Folds in front are exact except for the card removal of the "folded" hands: the decision nodes and the players left behind are identical.
- **10-max was not solved.** By the timings above, 200M iterations on a 35k-node tree is about 20–25 min per depth, or roughly 8 process-hours for 23 depths. That was more than this stage's budget. The solver supports it (`n=10`), and the loader already prefers a 10-max chart when one is indexed.

**Convergence.**
- **Sampled best response (`br=100000`): uninformative.** It is a per-seat best response computed by tree DP over sampled deals, in-sample and on held-out deals. In every solve, 5-max included, the in-sample gain is about the negative of the held-out gain. The table and its reading:

  | Solve | NashConv in-sample / held-out (bb) |
  |---|---|
  | 5-max 20bb, 100M | +0.19 / −0.18 |
  | 6-max 20bb | +0.29 / −0.28 |
  | 9-max 20bb, 45M | +0.55 / −0.49 |
  | 9-max 20bb, 180M | +0.66 / −0.67 |
  | 6-max 100bb | +1.34 / −1.71 |
  | 9-max 100bb | +2.71 / −3.87 |

  - **Reading:** this is pure sampling noise. The bracket contains 0, and the midpoint (+0.004, +0.008, +0.03, −0.003 bb at 20bb) is below the resolution.
  - The true exploitability can't be resolved this way at 1e5 deals.
  - The check is kept as an option, but it does not show convergence.
- **Strategy stability: the evidence I'd rely on** (`pf_compare.py`).

  | Comparison | Reach-weighted mean TV distance | Largest open-raise (RFI) change | Largest aggregate change at a node with reach ≥ 1% |
  |---|---|---|---|
  | 9-max 20bb, 45M vs 180M | 0.020 | 1.0 pp | 2.7 pp |
  | 9-max 20bb, seed 1 vs seed 2 (180M) | 0.015 | 0.6 pp | 4.5 pp (`ffffffrfa`, a jam spot) |
  | 6-max 100bb, seed 1 vs seed 2 (120M) | 0.025 | 0.9 pp | 1.9 pp |

  - **Reading:** quadrupling the iterations moves the strategy by about as much as changing the seed does. The solves are at their MCCFR sampling floor: aggregate frequencies are stable to about 1 pp, and individual mixed classes still move.
  - The seed-to-seed self-play stats for 6-max 100bb agree within 0.5 pp (RFI 25.1/25.2%, 3-bet 7.2/7.2%, fold to 3-bet 50.0/50.8%).

## 2. Packaging and loading

**File format.**
- There is one file per (table size, ante, depth): `js/ai/pf/pf<K><a|n><depth>.js`, for example `pf9n20.js`.
- Each is a JSONP-style script that registers itself in `P.ElitePreflopN`.
- Strategy strings are run-length coded: a class token followed by `.<count>`. That roughly halves the size.

**Sizes.**
- 46 files, 1.44 MB raw. They are 0.54 MB as a compressed tarball, and Netlify serves them gzipped.
- The largest file is 78 KB (9-max 100bb ante). 20bb files are 19 KB (6-max) and 36 KB (9-max).
- `deploy.sh` copies all of `js/`, so `dist` grows from about 1.1 MB to about 2.5 MB. **I did not run `deploy.sh`**, because the other agent's solver work is mid-edit.
- `js/ai/elite_preflop.js` gains only the index.

**Loading.**
- `chart()` asks for the two solved depths around the effective stack. `pfSize` prefetches the depths around every live player's stack at the first preflop lookup of a hand.
- **Browser:** a `<script>` tag whose path comes from `document.currentScript` of elite.js. This works on file:// and on Netlify.
- **jsc:** a synchronous `load()`, so sims and benches stay deterministic.
- **While a file loads:** a missing depth uses the nearest loaded depth of the same size. If no depth of that size is loaded yet, the hand uses the embedded 5-max chart with the spare-seat mapping.
- `CONFIG.pfN = false` turns the n-max charts off.
- **Checked in headless Chrome** at file://, `autotest=elite&players=9`: 21 chart files were fetched by script tags, with no `Uncaught` in stderr.

## 3. Keeping the chart after an early-seat entry

`pfHistory` now maps every seat onto the chart. Old behaviour: any limp or raise by an extra seat sent every Elite off the tree for the rest of the hand.
- **Spare seats.** With n dealt in and a K-max chart, there are n−K spare seats when n > K. The first n−K folds by non-blind seats are absorbed, as if those players had never been dealt in.
  - Open-limps are absorbed too. They become "ghost" dead-money tokens that count as limpers but take no chart seat.
- **Every other seat takes the next chart seat in order.** An early open maps onto the chart's UTG open, the next folder is absorbed, and everyone behind plays real chart nodes.
- **Same as before when the spare seats all fold first:** that is exactly the old "drop the extra seats' folds".
- **Off the tree:** only when more than K−2 non-blind seats enter before n−K folds.
- **First in from a spare seat:** a spare seat that is first in, with nobody entered yet, still uses the fallback. Only 10-handed tables, or the 5-max fallback, have spare seats.

## 4. 6-max 100bb against Pluribus

Method: `sim/pf_stats.py`, 200k equilibrium self-play hands from the 6-max 100bb chart with exact card removal, using the Pluribus definitions from `phase1_pluribus_targets.md`. 1.7% of hands reach a pruned node and stop.

| stat | chart | Pluribus [95% CI] |
|---|---|---|
| RFI UTG / HJ / CO / BTN / SB | 17.2 / 21.8 / 28.8 / 39.6 / 30.9% | 18.3 / 24.0 / 30.6 / 42.4 / 32.6% (all in CI except HJ −2.3 pp) |
| SB open-limp | 33.3% | 29.0% [24.9, 33.6] |
| 3-bet vs open (all; HJ / CO / BTN / SB / BB) | 7.2% (4.6 / 5.5 / 7.5 / 6.9 / 8.7) | 7.2% (5.4 / 6.3 / 6.8 / 7.5 / 8.3), all in CI |
| Fold to 3-bet | 50.0% | 49.7% [44.1, 55.3] |
| Call 3-bet | 40.7% | 37.2% [31.9, 42.7] |
| 4-bet | 9.3% | 13.2% [9.8, 17.4] (UTG 9.6 vs 19.6, n = 51) |
| **BB call vs open** | **26.2%** (32.3% with no caller) | **41.3%** [38.5, 44.2] |
| Call vs open, all seats | 13.4% | 18.6% |

**RFI, 3-bet, fold-to-3-bet and SB limp are in the same ballpark, mostly inside the CIs.**

**The one big gap is BB flatting** (BB folds 65% vs 50%). Three causes:
1. **Open size.** The tree opens to 2.5bb, while Pluribus opens 2.0–2.25bb. At 2.5bb the BB gets a worse price, roughly 23% vs 18–20% equity needed.
2. **No overcall.** The tree forbids a second flat in a single-raised pot (at most two players see a flop unless someone jams). So the BB can't overcall after a cold call. That alone is 26.2% vs 32.3%.
3. **Out-of-position penalty.** The equity-realisation model discounts OOP realisation by 12% at full SPR. That probably undervalues BB defence, which realises fairly well because it closes the action.

The 4-bet gap is the single 2.2× 4-bet size plus small Pluribus samples. These are abstraction choices shared with the 5-max tree (whose README number was a BB defence of about 52% vs BTN, including 3-bets). They aren't new bugs. Fixing them needs a 2.0–2.2bb open, an overcall node and a recalibrated OOP factor; that's a separate re-solve.

## 5. Coverage (Elite decisions on the chart, all-in call or solver)

Method: `coverage.js`, mixed tables as in Phase 0 (2 Elites at 5+ seats), 150 hands per (size × depth), depths 10/20/50/100/200bb, scale 0.35. Each row is about 1,800–2,100 Elite decisions.

| seats | HEAD | 5-max chart + mapping only (`pfN` off) | Stage 2.1 |
|---|---|---|---|
| 3 / 4 / 5 | 98.3 / 97.6 / 97.2% | – | 98.5 / 98.5 / 96.5% |
| 6 | 60.3% | 83.4% | **95.4%** |
| 7 | 40.9% | 77.0% | **94.1%** |
| 8 | 35.1% | 71.2% | **95.5%** |
| 9 | 22.3% | 72.3% | **94.1%** |
| 10 | 14.8% | 71.5% | **84.8%** |
| **6–10 pooled** | **35.4%** | 75.2% | **92.9%** |

- **"Extra seat entered":** 22–37% of decisions at HEAD, ≤0.4% with the mapping, 0 with the n-max charts.
- **What still falls back:**
  - at 10 seats, the spare UTG first in (8.3%);
  - `off-tree` lines (1–2%, odd sequences such as limp then raise);
  - multiway postflop pots (3.5–5%, Stage 2.2).
- **Side effect: faster bench.** Fewer brain.js fallbacks made the Elite bench 2.6–3.9× faster (6.0 vs 2.3 hands/s at 6-max, 9.8 vs 2.5 at 9-max). Brain's preflop EV sampling is costlier than a chart lookup.

## 6. A/B against Advanced (20bb, `dup.js` det=1 caps=0.35, seed 11)

Advanced is at trialScale 0.35. Both runs were capped at 45 minutes. New = HEAD plus this patch; old = HEAD (`oldjs=`).

| | new Elite vs Advanced | old Elite vs Advanced | new − old, paired on common deals |
|---|---|---|---|
| 6-max | +1.7 ± 3.1 (2,720 deals) | +1.4 ± 4.5 (1,040) | **−0.6 ± 5.6** (1,040) |
| 9-max | +1.9 ± 2.2 (2,960) | +1.1 ± 3.5 (760) | **+4.4 ± 4.7** (760) |

AIVAT-lite bb/100 with 95% CIs.

**Verdict: no significant change at either size.**
- 9-max leans positive but its CI includes 0.
- Neither Elite is distinguishable from +0 against Advanced at 6+ seats.
- Two reasons to expect a small effect:
  - Preflop coverage changes *which* engine decides, not necessarily the EV: Advanced's brain is a decent preflop player.
  - At 20bb most of the gap is postflop (multiway, depth limits).
- A powered test needs about 5–10× the deals. That's roughly 3–4 hours on 4 processes at these speeds, which are now 3–4× faster for the new Elite.

## 7. Checks

- All 13 `sim/test_*.js` pass on the working tree.
  - `test_tablesize.js` now checks the mapping both ways: with n-max charts, 8-handed uses the 9-max chart with one fold in front and no spare-seat fallbacks; with `pfN` off, spare seats first in fall back and entries are mapped.
- **Other tiers are unchanged:** `tier_hash.js` gives `99d31d41` (9,164 actions) on both git HEAD and the working tree.
- **Headless Chrome** (`autotest=elite&players=9`, file://): no `Uncaught`.

---

# Stage 2.2 postflop search (2026-11-23)

Not committed. Changed: `js/ai/solver.js` (rewritten, old paths numerically identical), `js/ai/elite.js` (postflop code only: `CONFIG.search`, `solveFor`, `preAct`/`postAct`, `budget`, `postflopDecide`, new `safeInfo`, `decide3`, `streetSnap`, `leafFor`; header paragraph), `sim/bench/dup.js` (`cfg=` switch). New: `sim/test_search.js`, `sim/bench/stage2.sh`, `sim/bench/diag/{leafref,safe,ownsizes,three,decms}.js`, raw outputs in `sim/bench/diag/out/stage2/` and `sim/bench/out/stage2/`. No AGPL code was read or used; the k=4 leaf and safe-resolve designs are re-implemented from the papers (Brown, Sandholm & Amos 2018; Brown & Sandholm 2017, 2019) and the MIT repo notes, no code was copied.

All switches live in `P.Elite.CONFIG.search` (elite.js, top of the postflop section).

## What was built

| piece | where | shipped setting |
|---|---|---|
| k=4 continuation leaves (blueprint / fold / call / raise-biased, x5 bias; blueprint = one bet-call-fold round per run-out, driven by the hand's equity on that run-out vs the other range; a jam class when stack <= 2x pot) | `solver.js` `leafVals`, `CONT` | on for **turn** solves at every depth and **flop** solves with >= 35bb effective (`k4FlopMinBB`); check-down leaf on shallow flops |
| exact multi-street search: chance nodes (all cards, or a stratified sample = coarse card abstraction), `depth` extra streets | `buildTree` / `chance` | used by the reference games; online iterative deepening (`deepen`) built but **off** |
| anytime / cancellable API: `Solver.run(iters, ms, cancel)` resumes; `P.Solver.search(spec, stages)` = iterative deepening with `step(ms)`, `best()`, `cancel()` | `solver.js` | Worker-ready; Elite calls it synchronously |
| safe re-solving: Resolve gadget over the bettor's **prior** range, opt-out = its best in-tree alternative from the observation solve | `Solver` `gadget`, elite `safeInfo` | `safe: 'offtree'` (only when the size is > 5% pot from every tree size) |
| Elite's own extra root sizes (0.25p probes/donks, 1.25p/2p overbets, 2.5x/4x raises) | `rootSizes` | **off** (`ownSizes: null`) - no measurable gain |
| 3-way solver: vector CFR for 3 players (DCFR updates), rooted at the start of the street with the street's actions replayed, factorised showdown (independent opponents), k=4 leaves (heads-up kernel when one has folded, 13-path one-bet-round model when all three are live) | `Solver3` | on for 3-way pots (stacks equalised to the shortest; any live player all-in -> fallback); 4+ way stays on the fallback |
| deterministic caps | `SEARCH.iterCap` | decide / obs unchanged (180/220/260, 110/140/150), new `decide3` 30/60/260 |

`sim/test_search.js` checks the leaf kernel against brute force for both bet classes (max error 1e-13), exact zero-sum on the turn (sampled flop run-outs and sampled chance cards reweight hand pairs by ~1%, as the old equity leaf did), convergence of every tree type, the gadget, the anytime API, and the 3-way solver.

## 1. Leaf values vs a deeper reference (`leafref.js`)

Real Elite decision spots (5-max mixed tables, Elite's beliefs at the time, 120 hands per side for all candidates). Each candidate's whole current-street strategy for the player to act is locked into a **reference game one street deeper than any candidate** (turn spots: turn + river betting over all 44-46 rivers; flop spots: flop + turn + river betting on 5 x 5 sampled cards; later streets bet 0.5p / 1p / all-in, raise 3x). **G loss** = guaranteed value (pot minus the opponent's best response, after the reference re-solves everything except the locked street) given up vs the free reference; **EV loss** = the same against the reference's own equilibrium opponent. % of the root pot, mean ± 95% CI; candidates at the bench caps (180 flop / 220 turn iterations).

| spots | n | check-down leaf (Stage 1): G / EV loss | k4: G / EV loss | k4 minus check-down, paired G | k4 at equal wall time: G | depth+1 at k4's wall time: G / EV |
|---|---|---|---|---|---|---|
| 20bb flop | 7 | 4.73 ± 2.98 / 1.86 ± 0.81 | 6.88 ± 3.56 / 2.22 ± 0.66 | **+2.15 ± 1.48 worse** | 7.36 | 3.15 ± 3.37 / 1.07 ± 0.60 (+1.58 ± 1.50 better) |
| 20bb turn | 3 | 2.90 ± 0.69 / 0.60 | 1.79 ± 1.03 / 0.26 | **-1.11 ± 0.70 better** | 1.64 | 1.47 / 0.85 |
| 50bb flop | 6 | 6.95 ± 1.70 / 1.63 | 5.16 ± 0.81 / 1.47 | **-1.78 ± 1.29 better** | 5.31 | 7.72 / 3.27 (9 iterations) |
| 50bb turn | 6 | 2.94 ± 1.88 / 0.99 | 1.43 ± 0.94 / 0.12 | **-1.51 ± 1.03 better** | 1.50 | 2.00 / 0.86 |
| 100bb flop | 4 | 9.77 ± 3.77 / 1.94 | 7.40 ± 2.80 / 0.77 | **-2.37 ± 1.36 better** | 7.29 | 8.85 / 5.84 (9 iterations) |

(100bb turn spots did not finish in the time available. 50/100bb rows were run before the jam class was added; it only changes leaves with stack <= 2x pot.)

Reading:
- k4 leaves cut the exploitability cost of Elite's street strategy by 1.1-2.4% of the pot on every turn and on 50-100bb flops; EV against the reference equilibrium improves 0.2-1.2% of the pot.
- On 20bb flops they are worse at every SPR tried (0.65-9.5). A first version without the jam class was worse by the same margin (2.3 ± 0.4, n=3). The single bet round collapses turn+river betting badly when the turn usually gets the money in; check-down is the better leaf there. Hence the street/depth gate.
- At equal wall time k4 (≈ 75-115 iterations) is as good as at equal iterations: the strategy converges faster than the leaf is wrong. So the budget multiplier `msMul` 1.9 is affordable, not required.
- Iterative deepening (one more street, sampled cards) is the best leaf on 20bb flops (1.58 ± 1.50 better than check-down, n=7, borderline) even with ~12 iterations, but with 120 hands; at 300 hands it would get ~5 iterations in the budget. At 50-100bb it does not converge (9 iterations) and loses. Built and wired (`deepen`), **left off** until it is benched at full hand counts.
- The reference itself is not converged everywhere (median gap 0.03-2.4% of the pot), so single-spot numbers are noisy; the paired differences are what to read.
- Cost: k4 leaves are 2.1x per iteration (`work.js`: flop 15 -> 37 ms, turn 10 -> 22 ms per iteration at 300 hands; river unchanged).

## 2. Safe re-solving (`safe.js`)

Real spots where an opponent of Elite chooses a bet size; for each, sizes just off the tree (each tree size x0.85 / x1.2 and midpoints). Elite's pipeline is replayed exactly (observation solve with x inserted -> Bayes posterior -> response solve at Elite's node). **gain** = what the bettor wins by adding x to its strategy with the best set of hands, against Elite's fixed response (0 = cannot be exploited); **evPost** = Elite's value if the posterior is right.

| | sizes / spots | unsafe (Stage 1): gain | safe gadget: gain | cost of safety vs a correct posterior | Elite fold vs x: unsafe / safe |
|---|---|---|---|---|---|
| 20bb | 22 / 6 | 1.57 ± 0.62% pot (0.20 bb), max 4.8% | 0.02 ± 0.02% | 1.17 ± 0.59% | 0.37 / 0.44 |
| 50bb | 33 / 6 | **3.25 ± 1.03% pot (0.82 bb), max 11.1%** | 0.02 ± 0.01% | 2.09 ± 0.60% | 0.32 / 0.49 |

The unsafe re-solve is exploitable by sizes just off the tree, and in the direction one would not guess: after a size the equilibrium almost never uses (median 8-13% of the range), the posterior is noise and Elite **pays off too much**, so value-betting the odd size wins. The gadget removes it (gain ≈ 0 everywhere, max 0.18%). The price is 1-2% of the pot when the posterior happens to be right, so safety is on only for off-tree sizes (`safe: 'offtree'`; `'all'` and `'off'` available). In play, 9-12% of HU solver decisions are gadget solves (`post:solver:safe`).

## 3. Elite's own bet sizes (`ownsizes.js`)

Probes/donks 0.25p, overbets 1.25p and 2p, raises 2.5x / 4x added to Elite's root only (2-3 extra root actions); root strategy locked into a reference containing every size, everything below the root re-solved. 50bb, 7 spots (3 flop, 4 turn; the river spots hit a script bug, the reference replaced the 1.5p river size):

| | n | value of the extra sizes, % pot (mean, range) | share of the range Elite puts on them | cost |
|---|---|---|---|---|
| same iterations | 7 | -0.03 (-0.26 .. +0.12) | 0-53%, median 7% | +40-170% wall time |
| same wall time | 7 | -0.05 (-0.28 .. +0.04) | | |

Elite does use the new sizes, but they buy nothing measurable: within ±0.3% of the pot, below the reference noise.

Consistent with Phase 0 (missing sizes cost 0.008% of the pot): **left off** (`ownSizes: null`). The code path (`spec.rootSizes`) is there.

## 4. 3-way pots (`three.js`, `Solver3`)

Coverage, 6-max 20bb mixed tables (2 Elites), 3 runs, 466 Elite postflop decisions: 3-way pots 48 (10.3%), 4+ way 1 (0.2%). Of the 3-way decisions, 31 (65%) are now solved (`post:solver3`), 11 fall back because a live player is all-in (side pots are not modelled), 6 because the solve did not reach 12 iterations. Phase 0 had 3-way at 14% and 4+ way at 1.1% of postflop decisions across 3-10 seats.

Solve quality, browser settings, 800 ms budget, 100 hands per player, 10 flop run-outs / 12 rivers: flop 27-29 iterations, local best-response gain (sum over the three players of what a best response gains against the solved profile, inside the 3-way abstraction) median 1.8-3.5% of the pot, p90 5.6-6.7%. With k4 leaves on the 20bb flop it was 16 iterations and 13% median, so 3-way flops follow the same depth gate as heads-up. In `test_search.js` (random ranges) the gain falls from 3-14% at 20 iterations to 0.02-0.9% at 300.

EV vs the fallback (3-handed 20bb, Elite vs 2 Advanced, the same deals with `three:false`, AIVAT-lite, caps 0.35, 40 min each): with the 3-way solver +3.97 ± 6.22 bb/100 (1,640 deals), without +3.26 ± 6.13 (1,660); **paired difference +1.10 ± 2.27 bb/100** - no detectable change (3-way spots are ~10% of postflop decisions). Kept on: it is not worse, it is the equilibrium path the 3-way abstraction measures as 1.8-3.5% of the pot exploitable, and it removes the brain.js dependence; but the bench does not show a gain.

## 5. Budget

| | jsc | Chrome (headless, same machine and load) |
|---|---|---|
| HU flop / turn / river, ms per iteration, check-down leaf | 15.2-16.8 / 10.1 / 1.6 | 18.6 / 13.8 / 2.1 |
| same, k4 | 37-38 / 22-23 / 1.6 | 40.9 / 25.5 / 2.0 |
| 3-way flop k4 (150 hands) | 174-178 | 157 |

Chrome is ~1.1x jsc for the heads-up solver (0.9x for the 3-way). Decision times at browser settings (`decms.js`, trialScale 1, jsc, 10-core laptop with 4 other bench processes running):

| table | postflop decisions | p50 | **p95** | max | 3-way decisions p95 | observation cost per action, p95 / max |
|---|---|---|---|---|---|---|
| 6-max 20bb (2 Elites) | 74 | 475 ms | **854 ms** | 857 ms | 853 ms (n=8) | 242 / 476 ms |
| HU 100bb | 29 | 824 ms | **1357 ms** | 1836 ms | - | 477 / 513 ms |

With the Chrome factor the p95 is ~0.95 s (20bb) and ~1.5 s (100bb), under the 2.5 s limit; the worst case seen is ~2.0 s (a decision plus a forced re-solve at 100bb). Preflop is unchanged (p95 < 5 ms). Bench mode (`det=1`) has no clock: `dupAivat` runs report decision maxima of 4-6 s under a 4-process load at caps 0.35, which are iteration-capped solves of large 100bb trees, not browser behaviour.

Budgets: HU decision 420 ms (x1.9 with k4 leaves), forced re-solve 0.6x of that, observation 220 ms (x1.9 with k4), 3-way 800 ms. Worst case per decision ~1.3 s HU (decision + forced re-solve), 0.85 s 3-way; preflop unchanged.

## 6. Bench

Deterministic mode (`det=1 caps=0.35`, the Stage 1 convention), 4 processes, AIVAT-lite bb/100 for the new Elite, 95% CI. Phase A and B 45 + 40 min, plus a 35 min LBR follow-up (about 2 h of wall time in total, over the 90 min asked for, because LBR failed and I had to see why).

| matchup | deals | result | reading |
|---|---|---|---|
| HU 20bb new vs old (git HEAD Elite, `oldjs`) | 700 | +0.8 ± 14.3 | not informative |
| HU 100bb new vs old | 450 | -17.8 ± 59.4 | not informative (100bb HU at 0.3 hands/s) |
| 6-max 20bb new vs Advanced | 2,360 | **+3.4 ± 3.3** (dup +6.0 ± 6.3) | small significant win |
| 6-max 20bb, same deals, Stage 2.2 search off (`cfg=leaf:eq,obsLeaf:eq,safe:off,three:false,msMul:1`) | 3,240 | +4.0 ± 2.8 | |
| 6-max paired difference (on vs off, 2,360 common deals) | 2,360 | **+0.1 ± 2.4** | no detectable change |
| 3-handed 20bb, 3-way solver on minus off (paired) | 1,640 | +1.1 ± 2.3 | no detectable change |
| **LBR (fcpa) vs new Elite, HU 20bb** | 425 | **Elite -40.2 ± 24.4** | **LBR wins: gate fails** |
| LBR vs new Elite, seed 41, 20 min | 175 | Elite -65 ± 42 | |
| same deals, Stage 2.2 search off | 225 | Elite -44 ± 34 | paired on vs off: -10 ± 40 |
| same deals, safe re-solving off / k4 leaves off | 175 / 225 | -50 ± 44 / -34 ± 37 | paired vs default: -16 ± 41 / -18 ± 39 |

**LBR is positive, and that must be fixed before Stage 3, but it is not caused by Stage 2.2 as far as this bench can tell.** With every Stage 2.2 switch off, LBR beats Elite by the same amount: the paired difference is -10 ± 40, and each component alone is within noise. Phase 0 measured Elite at **+16.5 ± 15.7** against the same LBR under different conditions: wall-clock budgets at scale 0.35, and the Phase 0 code without the Stage 1/2.1 changes. Candidates, not yet separated:
- deterministic caps at 0.35 are fewer iterations than the Phase 0 clock gave on small 20bb trees;
- the Stage 1 range changes (residual buckets, no own-hand reuse) change what LBR reads back from `lastSolve`;
- the Stage 2.1 preflop changes in the working tree.

LBR cannot be run against the `oldjs` HEAD Elite: `lbr.js` calls `P.Elite` directly, so that matchup would model the wrong policy. The next step is to make `lbr.js` impl-aware, then run LBR against HEAD at det caps 0.35, and against new Elite at det=0.

## Integrity / tests

- All 14 `sim/test_*.js` pass, including the new `test_search.js` (plus `test_stage1.js` with the deterministic-hash check, and `test_tablesize.js` from Stage 2.1).
- **Other tiers are unchanged:** `tier_hash.js` gives `99d31d41` (9,164 actions) on git HEAD and on the working tree.
- **Headless Chrome** (`index.html?autotest=elite`): no `Uncaught`; the day finished.
- Integrity: the 3-way solve forces only the deciding bot's own hand in and is used for that decision only. Gadget data come from the observing bot's own observation solve: public information and its own beliefs.

## Not done / next
- **LBR > 0 at det caps 0.35 (above)**: make `lbr.js` impl-aware and locate the cause.
- 100bb turn reference spots (budget ran out) and a powered A/B (these CIs are wide; see the Stage 1 caveat on bench size).
- Iterative deepening on shallow flops: promising in the reference test, needs a bench at full hand counts before it goes on.
- 3-way pots with an all-in player (side pots), and 4+ way pots, stay on the fallback.
- The continuation blueprint is a heuristic one-round model; a trained leaf (value net or solved-turn lookup) is the obvious upgrade for shallow flops.

---

# LBR regression investigation (2026-11-23)

Question: Stage 2 measured LBR (fcpa, HU 20bb) beating Elite by 40 ± 24 bb/100, where Phase 0 had Elite winning by 16.5 ± 15.7. What changed?

**Answer: mostly the measurement, not Elite.** When the Stage 1 port moved LBR to the per-bot API, it also gave LBR much better information about Elite's range. Phase 0's LBR had to blind itself: it gave every combo outside the top maxHands−1 of the range the range-average strategy, because the old decision solve contained Elite's real hand. Since Stage 1 the public solve never contains the real hand, so LBR reads every tail combo's residual-bucket strategy honestly. With that information LBR beats the Phase 0 Elite too. The engine fixes, deterministic caps, the forced re-solve and the Stage 2.2 search are not the cause. LBR is not leaking Elite's cards.

The weakness it exposes is real: Elite's unsafe Bayesian re-solve after an opponent's bet. LBR value-bets on-tree sizes (pot, all-in) with a range Elite's posterior thinks is bluffier, and Elite pays off. The fix below (safe re-solving after every bet) removes most of it.

## Method

- Worktrees of 286dd19 (Phase 0), f340228 (engine), 37da9c2 (Stage 1) and 5a39f4c (Stage 2 HEAD), each running its own code and bench.
- All runs: HU 20bb, `lbr:fcpa`, `hands=25`, seed 31 unless stated. Deals depend only on (seed, block, hand), so they are the same deal by deal in every version. AIVAT-lite bb/100 for Elite, 95% CI. "Paired" = difference of per-deal AIVAT values on the common deals.
- Old code got `perdeal=1` and an `oldcaps=` switch in its worktree's bench: deterministic iteration caps (`OLD_CAPS` × 0.35) for the Phase 0 Elite, with no wall clock.
- 8 processes at a time. "cap" = deterministic caps 0.35; "clk" = wall clock at scale 0.35.

## 1. Bisect

| run | code | deals | Elite bb/100 |
|---|---|---|---|
| w0_clk | 286dd19 (Phase 0 Elite + Phase 0 LBR), clock | 3,225 | **+16.0 ± 11.2** (reproduces Phase 0) |
| w0_cap | 286dd19, det caps | 1,425 | +15.5 ± 16.6 (paired vs clk +5.6 ± 16.7) |
| wf_cap | f340228 (engine fixes), det caps | 1,425 | +15.5 ± 16.6: **bit-identical to w0_cap**, so the engine fixes do nothing here |
| w37_cap | 37da9c2 (Stage 1 Elite + ported LBR) | 850 | **−44.6 ± 18.8** (paired vs w0_cap −57.3 ± 26.6) |
| w37_clk | 37da9c2, clock | 2,050 | −24.0 ± 11.1 (paired vs cap +5 ± 20, n.s.) |
| h_cap | 5a39f4c (Stage 2), det caps | 725 | −45.3 ± 19.5 (paired vs w37_cap −5.8 ± 20.2: Stage 2 changes nothing) |
| h_clk | 5a39f4c, clock | 1,825 | −9.2 ± 12.4 |

The whole drop happens in 37da9c2. Suspects (2) caps, (5) engine and (6) Stage 2 are ruled out. Suspect (4), the preflop size fix, cannot matter for fcpa: LBR never raises preflop, and Elite's own raises are tree sizes.

## 2. Inside 37da9c2: LBR's information vs Elite's play

All on HEAD Elite, det caps, same deals as h_cap, varying one thing:

| run | change | Elite bb/100 | paired vs h_cap |
|---|---|---|---|
| h_pos | **LBR only**: Phase 0 style belief (combos without their own solved entry, i.e. bucket members, get the average) | −13.1 ± 19.2 | **+44.0 ± 22.0** |
| h_near | LBR only: bucket members take the nearest-strength literal combo's strategy (a proxy for buckets) | −29.9 ± 20.3 | +15.6 ± 20.0 |
| h_ff | Elite: forced re-solve at full budget (`forcedFrac` 1) | −51.0 ± 19.8 | −3.1 ± 13.1 |
| h_af | Elite: always decide from a full-budget forced solve (Phase 0 decision semantics) | −47.1 ± 21.6 | +1.9 ± 14.7 |
| h_r0 | Elite: no residual buckets, 230 hands (Phase 0 pruning; LBR then also loses the bucket information) | −13.2 ± 17.1 | +27.7 ± 27.3 |
| h_r0af | h_r0 + always forced | −7.3 ± 19.6 | +29.2 ± 28.2 |
| h_c47 | caps 0.47 (= Phase 0 OLD_CAPS × 0.35 for the decision solve) | −31.9 ± 22.7 | +16.0 ± 23.3 |

Then the decisive run in the other direction: **the Phase 0 Elite against an informed LBR.** In the 286dd19 worktree, LBR kept Phase 0's honesty mask, but masked combos took the nearest-strength honest combo's strategy instead of the average (`lbrtab=near`):

| run | deals | Elite bb/100 | paired vs w0_cap (Phase 0 LBR) |
|---|---|---|---|
| w0_near | 1,150 | **−36.6 ± 17.8** | **−53.4 ± 19.5** |

So the Phase 0 Elite loses to an informed LBR by as much as the current Elite does. On HEAD the same proxy recovers only about two thirds of the bucket LBR's edge (h_near vs h_cap), so the Phase 0 Elite is if anything more exploitable. The +16.5 of Phase 0 was a weak exploiter, not a strong Elite. Suspect (3) (Stage 1 Elite play: forced re-solve, buckets) is ruled out by h_ff/h_af. h_r0 moves both sides at once and is consistent with the LBR-information explanation.

## 3. Suspect (1): no leak

`sim/bench/diag/lbr_leak.js` plays a reference run (`mode=ref`). It then replays it in a **separate process** (`mode=swap`, so no module cache is shared). In the replay, Elite's hole cards are replaced by a random combo X, disjoint from LBR's cards and the board, from the deal until just before the hand's last action. Elite decides with X, so its stores, solves, forced re-solves and RNG all see X, but the reference action is applied. The real cards go back before the last action, so the showdown and every later public history are identical.

Result (`mode=cmp`): every LBR likelihood vector, fold-probability vector and action EV was **bit-identical**:
- seed 5: 60 hands, 403 entries;
- seed 6: 60 hands, 469 entries.

Negative control (`ctrl=1`: LBR reads the forced `decSol` instead of `sol`): 92 of 183 entries differ, and LBR's own actions diverge. LBR reaches Elite's real cards only through the public actions.

## 4. Where LBR wins, and the fix

`dup.js tags=1` splits AIVAT money by the street the hand ended, showdown or not, and the last aggressor. h_ff (HEAD):
- **showdowns after LBR was the last aggressor: −47.7 bb/100**;
- flop/turn folds to LBR bets: −30 / −21;
- Elite's own bets: +51.

With the Phase 0-style LBR (h_r0) the same showdown bucket was **+35**. The informed LBR bets a value-heavy range at pot and all-in, and Elite calls. Those sizes are on Elite's tree, so Stage 2.2's `safe: 'offtree'` used the plain Bayesian re-solve there. That re-solve trusts a posterior built from the observation solve's equilibrium betting range, and an exploiter chooses its range against exactly that.

**Fix: `CONFIG.search.safe = 'all'`** (js/ai/elite.js). The Resolve gadget, over the bettor's prior range with its best in-tree alternative as the opt-out, is now used after every opponent bet or raise, not only after off-tree sizes. The gadget data come from the observing bot's own observation solve, so the integrity rules hold: no solve containing a real hand ever feeds an observation update.

| run (safe 'all') | deals | Elite bb/100 | paired vs same deals with 'offtree' |
|---|---|---|---|
| fcpa seed 31 | 475 | −19.5 ± 23.3 | +27.9 ± 24.1 |
| fcpa seed 41 | 400 | −11.1 ± 25.4 | +18.5 ± 28.2 |
| fcpa+j seed 31 | 850 | −11.6 ± 15.2 | +10.0 ± 13.1 |
| fcpa+j seed 41 | 825 | −16.0 ± 16.9 | **+15.6 ± 12.8** |

With safe 'all' the showdown-after-LBR-bet bucket shrinks from −47.7 to −12.3 (seed 31) and −6.3 (seed 41).

**The second component is exploitation.** Elite blends LBR's HUD-model range into its beliefs (`exploitAlpha`) and locks a fold shift into its solve (`foldShift`), and LBR, which reads Elite's policy exactly, punishes those deviations. A knob `CONFIG.noExploit` (default false) turns both off:
- fcpa seed 31, noExploit alone: −14.9 ± 24.0 (paired vs h_cap +32.5 ± 23.6);
- **safe 'all' + noExploit: +3.5 ± 22.8** (paired vs h_cap +50.9 ± 26.4; vs safe alone +22.9 ± 23.5).

I did **not** make noExploit the default. Exploiting weak humans is the point of the Elite tier, and LBR is the worst case for any exploitative deviation. That is your call. A middle ground would be a smaller cap on alpha/shift, or keeping exploitation off until a larger sample.

## 5. Confirmation with the fix as the default (safe 'all'), det caps 0.35

| | seed 31 | seed 41 | seed 51 | seed 61 | pooled |
|---|---|---|---|---|---|
| fcpa, safe 'all' | −19.5 ± 23.3 | −11.1 ± 25.4 | +6.7 ± 31.8 | −3.0 ± 27.9 | **−8.9 ± 13.3** |
| fcpa, 'offtree' (Stage 2.2 default) | −45.3 ± 19.5 | −31.7 ± 25.6 | −20.7 ± 30.7 | | −36.3 ± 13.8 |
| fcpa+j, safe 'all' | −11.6 ± 15.2 | −16.0 ± 16.9 | −11.3 ± 18.3 | | **−12.9 ± 9.6** |
| fcpa+j, 'offtree' | −22.6 ± 15.1 | −32.8 ± 18.0 | | | −26.8 ± 11.6 |
| fcpa, safe 'all' + noExploit | +3.5 ± 22.8 | −13.0 ± 31.3 | +1.6 ± 29.7 | | −1.2 ± 15.7 |
| fcpa+j, safe 'all' + noExploit | −7.0 ± 20.4 | −15.9 ± 20.4 | | | −11.5 ± 14.4 |

Paired effect of safe 'all' vs 'offtree', pooled over the 5 paired runs: **+15.9 ± 7.9 bb/100**. That is significant.

**Status: improved, not fully resolved.**
- Every single run's CI includes 0, and fcpa pooled over four seeds is ≤ 0 within its CI.
- **fcpa+j pooled over three seeds is still below 0, at −12.9 ± 9.6.** With exploitation also off it is −11.5 ± 14.4.
- The remaining fcpa+j loss is probably preflop. LBR's +j jam meets Elite's call-off code at 20bb, and the gadget does not cover that.
- It is not established that Elite is unexploitable. These runs are 300–850 deals each.

Checks:
- All 13 `sim/test_*.js` pass with safe 'all'.
- `tier_hash.js` still gives `99d31d41` (9,164 actions).
- The Stage 2.2 costs of the gadget still apply: 1–2% of the pot when the posterior is right, and extra solves. 6-max vs Advanced with safe 'all' has **not** been re-benched.

## Files

- `js/ai/elite.js`:
  - `SEARCH.safe` default is now `'all'`.
  - Bench-only knobs, all default off: `CONFIG.alwaysForce` (decide from a forced solve every time) and `CONFIG.noExploit` (exploitAlpha = 0, foldShift = 0).
- `sim/bench/dup.js`:
  - `econf=` sets `P.Elite.CONFIG` keys.
  - `tags=1` gives per seat-hand (end street, showdown, last aggressor, AIVAT value).
  - `paths` gives Elite decision-path counts.
- `sim/bench/lbr.js`:
  - `lbrtab=pos|near` gives investigation belief variants.
  - `LBR_TRACE` is the hook for the leak test.
  - `LBR_LEAK_CTRL` is the negative-control leak.
- `sim/bench/diag/lbr_leak.js` is the leak test.
- `sim/bench/out/lbrinv/`: raw JSONs (`perDealAivat`, `tagRows`), leak-test outputs, `sum.py` (summary plus paired differences: `python3 sum.py <dir> a-b ...`) and `tags.py`.
- The old-code runs used worktree-only bench patches, not committed: `perdeal` and `oldcaps` in 286dd19/f340228 `dup.js` and `lib.js`, and `lbrtab=near` in 286dd19 `lbr.js`.

## Next

- Phase 0's LBR numbers (fcpa +16.5, fchpa +14.4, fcpa+j +0.3) came from a blinded LBR. Treat them as void. The informed LBR is the gate.
- Close the fcpa+j gap. Candidates:
  - preflop: Elite's call-off range vs a jam-capable opponent, plus its preflop exploit blend against LBR's fold/call-only stats;
  - a partial exploitation cap.
- Re-bench 6-max vs Advanced with safe 'all' to price the gadget.

---

# Preflop jam hole (2026-11-23)

Not committed. Question: LBR with a preflop jam (fcpa+j, HU 20bb) beat Elite by 12.9 ± 9.6 bb/100 even with safe 'all' and noExploit. Is it the preflop jam / call-off code?

**Answer: yes. Elite folded to jams about twice as often as its own chart.** Facing an all-in, `preflopDecide` never used the chart's vs-jam nodes (`fffa`, `fffca`, `fffra`, `fffcra` all exist at 20bb). It went to `allInCall`, which best-responds to a jam range built in two steps:
- `pfRangeOf` treats every class whose jam probability is < 0.002 as jamming with half its raise probability, even at nodes where the tree does jam. That adds half of the (strong) raise range to the jam range.
- `jamRange` then blends in a "top f% by HU equity" range with alpha ≥ 0.25 even with zero sample, where f comes from pooled per-raise-level counts. The chart's jam ranges are polarised (weak suited aces and kings jam as bluffs), and that model removes them.

`CONFIG.noExploit` did not touch any of this, nor `exploitPreflop`.

## 1. Decomposition (baseline, seeds 31/41/51, 2,025 deals, -14.2 ± 10.3)

From `dup.js tags=1`, which now also records the preflop line, the position and the call probability. Script: `sim/bench/out/pfjam/lines.py`.

| line (Elite position) | hands | Elite calls | contribution bb/100 |
|---|---|---|---|
| LBR jams first in, Elite BB folds | 486 | 13% of jams | -13.7 |
| Elite limps SB, LBR jams, Elite folds | 711 | 12% | -13.2 |
| LBR limps, Elite isos, LBR jams, Elite folds | 107 | 33% | -10.1 |
| Elite opens SB, LBR jams, Elite folds | 142 | 27% | -9.8 |
| the same four lines, Elite calls | 274 | | +36.3 |
| LBR limps, Elite checks BB (postflop) | 948 | | -11.0 (also -23.7 in fcpa: a limped-pot postflop leak, not preflop) |

LBR jammed over 805 of Elite's roughly 1,000 SB limps.

## 2. Elite vs the chart vs Nash (`sim/bench/diag/pfjam.js`)

Share of the caller's range that calls at each 20bb node. "Before" is the old code with an empty profile.

| node | chart | Elite before | Elite now | caller's best response to the chart's jam range |
|---|---|---|---|---|
| fffa (BB vs SB jam) | 18.9% | 9.5% | 18.9% | 23.2% |
| fffca (SB limp, BB jams) | 16.0% | 8.1% | 16.0% | 20.5% |
| fffra (SB open, BB jams) | 34.6% | 18.9% | 34.6% | 35.5% |
| fffcra (iso, then jam) | 45.0% | 22.3% | 45.0% | 47.0% |

- **Exact HU push/fold Nash** (fictitious play on 169 classes, `nash=1`): at 20bb the SB jams 40.1% and the BB calls 21.7%.
- **SB jam/fold best response** (bb per hand):
  - vs the Nash BB: -0.183;
  - vs the chart BB: -0.144;
  - vs the old Elite BB: **+0.207**. Any two cards jammed profitably.
- **10bb:** fffa calls were 28.1% before against 35.3% for the chart, and fffcra 26.4% against 53.8%.
- **50bb:** fffa and fffca are pruned from the chart. With them missing, the size mapping answered a 50bb shove with the BB's **vs-3bb-open** node.

**Empirical check** (`pfjam_emp.js`). For each line I took LBR's actually dealt jam classes and compared Elite's calls against an in-sample best-response caller. The gap in bb per jam:

| line | before | after |
|---|---|---|
| over limp | 1.30 | 0.19 |
| over open | 3.48 | 0.61 |
| over iso | 4.31 | no jams any more |
| first in | 0.02 | 0.12 |

The first-in gap before was small because the old frequency adaptation had caught up there.

## 3. Fix (js/ai/elite.js, preflop/all-in code only)

- **`chartCallOff`.** When the vs-jam node itself is on the chart, call with the chart's own call probability. Mass on r/a counts as a call.
- **Exploitation, gated** (`jamNode`, per-node counts `prof.jn[key@depthBucket]` updated in `afterHand`, decay 0.97):
  - Deviation happens only when the equilibrium jam frequency f0 at that node is outside the 95% Wilson interval of the observed frequency. The nearest end of that interval is used.
  - **Wider:** the extra jams are the strongest hands the jammer did not jam. That is the worst case for a caller.
  - **Tighter:** the weakest jams go first.
  - The chart probability is shifted by the change in the soft best response (model vs equilibrium range), multiplied by min(1, 2 × exploitWeight). With no evidence the shift is exactly 0.
  - `noExploit` turns it off, and now also turns off `exploitPreflop`.
  - Bubble factors enter as an always-on shift.
- **Jam fudge.** The "jam ≈ half the raise" rule applies only when the node as a whole has no jam.
- **Off-chart jams** (pruned nodes) still use `allInCall`, now with an extra cap: on an unraised single-opponent jam, call no wider than the HU push/fold Nash caller at that depth. That caller calls about 4.3/depth of hands, top by HU equity. At 50bb the share falls from 16.7% to 9.6%.
- **`CONFIG.pfJamChart = false`** restores the pre-fix behaviour exactly.

## 4. Verification (det=1, caps 0.35)

| run | deals | Elite bb/100 (AIVAT) |
|---|---|---|
| fcpa+j 20bb, seeds 31 / 41 / 51 | 700 / 725 / 750 | -12.7 ± 16.7 / -3.9 ± 16.8 / -10.5 ± 18.2 |
| **fcpa+j pooled** | 2,175 | **-9.0 ± 10.0** (baseline on the same seeds -14.2 ± 10.3; paired +5.4 ± 11.6) |
| fcpa 20bb seed 31 | 250 | bit-identical deal by deal to the pre-fix run (no preflop all-in is ever faced), so it cannot regress |
| fcpa+j 10bb seed 31 | 475 | +2.3 ± 10.1 |
| fcpa+j 50bb seed 31 | 100 | -39.5 ± 111.5 (0.09 hands/s, uninformative) |
| 6-max 20bb vs Advanced, new - old paired (seed 23) | 1,760 | -1.0 ± 1.2 (new +6.6 ± 3.4) |
| HU 20bb vs Advanced, new - old paired (seed 21) | 225 | -0.7 ± 6.1 (new +12.5 ± 19.3) |

- The 6-max "old" run had the push/fold cap; it matters only on off-chart jams.
- All 13 `sim/test_*.js` pass.
- `tier_hash.js` gives `99d31d41`.

**Reading:**
- The pooled CI now includes 0, but only just. The paired gain is not significant.
- LBR now jams about a third as often over opens and isos, and the remaining preflop best-response gap is small.
- What is left of fcpa+j's loss is mostly the BB's limped pots (`Oc Ek`, -12 bb/100). That loss also appears in fcpa, so it is postflop or limp-strategy, not call-off.
- The chart's calls are 2–4 pp tighter than the best response to its own jam ranges (table in section 2). This is probably MCCFR noise at low-reach jam nodes. A targeted re-solve of the vs-jam nodes, or calling with the best response to the chart's own jam range, is the next preflop step.

Files:
- `sim/bench/diag/pfjam.js` (node comparison, Nash solver, `jn=` profiles)
- `sim/bench/diag/pfjam_emp.js`
- `sim/bench/dup.js` (tags extended)
- `sim/bench/out/pfjam/` (raw JSONs, `lines.py`, `tests.txt`)

---

# Limped-pot leak (2026-11-23)

Not committed. **No Elite code was changed: nothing I tried showed a measurable gain, so nothing was shipped.** What changed is bench and diagnostic code only (below). Question: LBR (HU 20bb) still beats Elite, and the biggest loss is the line where LBR limps the SB and Elite checks the BB (`Oc Ek`). Is it (a) ranges, (b) tree/leaf, (c) folding, or (d) exploitation?

**Answer:**
- The flop play is already a converged equilibrium for the ranges Elite believes. Iterations, the hand cap, residual buckets and the leaf are not the cause.
- The loss is structural. Elite holds a capped BB check range out of position against an opponent whose limp range is uncapped and also contains all the trash. Elite's beliefs, read off the chart, contain neither.
- LBR stabs 80–90% of the time after Elite checks, on both flop and turn.
  - Elite folds 59% to a pot bet on the flop and 64% on the turn. Breaking even on a pot bet needs 50% folds.
  - These are the equilibrium answers for Elite's beliefs, and the safe gadget pushes them up further.
- Every fix I tried was within noise, paired on the same deals.

All runs: det=1, caps 0.35, hands=25 per block, AIVAT bb/100 for Elite, 95% CI. "Paired" = per-deal difference on identical deals.

## 1. Decomposition (`dup.js tags=1`, which now also records the postflop line; `sim/bench/out/limp/post.py`)

**Baseline fcpa**: seed 31 (250 deals, `pfjam/fix_f31`), seed 41 (400) and seed 51 (400). Pooled **−5.7 ± 16.3** (1,050 deals). HEAD reproduces the stored runs bit-for-bit.

By preflop line (seeds 41+51, 1,600 seat-hands):
- `Oc Ek` **−19.0 ± 12.6**;
- `Ec Ok` +1.4 ± 10.2;
- the raised lines are all ≥ 0.

Inside `Oc Ek`, by the street the hand ended, the last action and what Elite did (seed 41, typical):
- Elite folds to a turn bet after checking (`Ek Ob Ef`): −15.8;
- Elite folds to a flop bet after checking: −11.0;
- Elite bets and folds to a raise: −5;
- Elite calls a river jam: −6;
- check-downs and Elite's own bets: positive.

So the money goes on flop and turn, through Elite checking and then folding to LBR's stabs (c). fcpa+j (`pfjam/fix_j*`) has the same shape.

**Decision level** (`sim/bench/diag/limp.js`, seed 31, 150 hands). Elite's whole-range frequencies come from its public solve; LBR's options come from its own EVs (`fav` = Elite's average fold probability under LBR's exact posterior).

| spot (`Oc Ek`) | Elite (range) | LBR |
|---|---|---|
| flop, Elite first | checks 88% | bets 85% after the check, gain over checking +0.18 bb |
| flop, facing a pot bet | folds 59%, calls 32%, raises 9% | `fav` 0.59 |
| turn, Elite first | checks 72% | bets 86%, gain +1.29 bb |
| turn, facing a pot bet | folds 64% | `fav` 0.63 |

In `Ec Ok` (Elite in position) Elite bets 64% when checked to and folds 39% to a bet; LBR gains little there.

## 2. Reference solves (`limpref.js`, `obsref.js`, `altchk.js`; spots dumped by `limp.js dump=1`)

- **Same spec, convergence.** The bench iterations (63), 600 iterations and full range (`maxHands` 0) give the same fold frequency within 1–2 pp (0.58 / 0.575 / 0.57). k4 against the check-down leaf on the flop: within 2 pp. **(b) is ruled out**, and so are the 0.5-pot floor on the 0.33 size and the k4 gate.
- **The bettor's node rebuilt without a gadget** (the observation solve, plain equilibrium). Elite's equilibrium fold frequencies on the flop:

  | | vs ½ pot | vs pot | vs all-in |
  |---|---|---|---|
  | bench iterations | 0.42 | 0.59 | 0.92 |
  | 600 iterations, full range | 0.44 | 0.60 | 0.91 |

  So folding above the minimum defence is what this abstraction's equilibrium does. The ranges explain why: Elite's range is capped, and in Elite's model LBR's limp range is the chart's 47.5%, with no trash and no premiums.
- **True LBR range (uniform: fcpa limps 100%)** in the same rebuilt game: pot-bet fold 0.54 on the flop and 0.50–0.55 on the turn. That is about 5 pp less than with the chart range. **(a) is real but small.**
- **Gadget.** If every hand in LBR's prior range bets (`enter`, alt = −∞), Elite's best response folds 0.38–0.50 on the flop. The Resolve gadget gives 0.58–0.65.
  - The alt values are not inflated by under-convergence. A 4× observation iteration count leaves the fold rate at 0.588 (in-game, 50 hands).
  - The alt values are the honest blueprint values, about 57% of the pot for LBR's average hand.
  - So the gadget answers a worst-case (value-heavy) entering range. LBR instead enters with almost everything, and nothing in a 25-hand model can learn that.
- **Range-only cheat test** (diagnostic knob, not shipped): the opponent's preflop range set to uniform in Elite's beliefs.
  - Flop pot-bet fold 0.589 → 0.547. Elite bets more (flop 17%, turn 43%).
  - The turn fold did not change (0.64–0.67).

## 3. Exploitation (d)

`noExploit` on seeds 41/51, paired against the baseline: −9.5 ± 19.5 (table in section 4), so it is not the cause. Note that in `dup.js` every replay starts from a fresh Game, so a model never sees more than 25 hands. Exploit alpha is ≤ 0.12 and the fold-shift confidence is low, so the exploitation layer is mostly idle in this bench.

## 4. Candidates tried (fcpa, seeds 41+51, 800 deals each, paired against the baseline on the same deals)

| candidate | Elite | paired vs baseline |
|---|---|---|
| baseline (HEAD) | +0.5 ± 18.7 | – |
| **pfFreq + pfPassMix** (below) | −5.8 ± 18.4 | **−6.4 ± 20.4** |
| `deepen` (flop+turn iterative deepening on shallow flops, built in Stage 2.2) | +4.3 ± 19.4 | +3.7 ± 22.8 |
| `noExploit` | −9.0 ± 18.6 | −9.5 ± 19.5 (`Oc Ek` −26.8: no better) |

**pfFreq + pfPassMix**, the range fix for (a). Patch kept in `sim/bench/out/limp/pfpassmix_rejected.patch`, not applied. It had two parts:
1. Per-opponent, per-chart-node action counts (decay 0.99). At a node where the observed frequency is outside the 95% Wilson interval of the chart's, the under-used actions' ranges move into the over-used ones in proportion.
2. A prior that an opponent's unraised limp or check keeps 50% of the chart's raise/jam range and 50% of its fold range.

It used only public actions and per-bot stores. On these deals the `Oc Ek` line got slightly worse (−23 vs −19), and part 1 never fired inside 25-hand models.

No candidate reaches significance. With CIs of ±20 bb/100 per 800 paired deals, a real effect below about 15 bb/100 is invisible at this budget. Elite vs Advanced and the 100bb LBR run were **not** re-benched, because no Elite code changed.

## 5. Reading and next steps

- Pooled fcpa on the current code is −5.7 ± 16.3 (3 seeds, 1,050 deals). That is consistent with 0, and better than the −8.9 ± 13.3 quoted before on different seeds. The `Oc Ek` loss of about −19 is stable across seeds.
- **What would work, in order:**
  1. A preflop answer for the BB facing a limp. The chart's check range assumes a capped limp range. Against an uncapped 100% limper, the BB should raise more for value and check less. This needs the frequency model above to move the BB's decision, not just the beliefs: exploitation, gated by evidence, which this bench cannot show within 25 hands.
  2. A longer-memory bench for exploitation questions: models kept across replays, or hands=100+.
  3. A less conservative safe re-solve. Brown & Sandholm's reach / maxmargin gadget, instead of Resolve, would keep safety while not conceding the full worst case to an opponent that enters wide.
- The flop/turn solver itself is not the problem.

## 6. BB defence vs open, 100bb 6-max (Stage 2.1 item)

Not fixed, documented. All three causes need a preflop re-solve.
- **Open size.** The 100bb tree opens to 2.5bb, against 2.0–2.25 for Pluribus.
- **No overcall node.** Single-raised pots are limited to two players.
- **OOP realisation.** The factor of 0.88 at full SPR is hard-coded in `sim/solve_preflop.js` `util()`; there is no switch.

None of them is a sound one-line change. The open size moves every 6-max node, and the realisation factor is a calibration guess without a postflop reference. **Estimate:**
- one 6-max depth at 120M iterations takes 3–7 min (9–17 min at 100bb);
- re-solving all 6-max depths (no ante and ante) after a model change is about 3–5 process-hours, about 1.5 h on 4 processes;
- an overcall node also needs tree-building changes and, at 9-max, about +40% nodes, which is more again.

That is over the 2 h limit together with validation (`pf_stats.py` vs Pluribus, plus an A/B), so none of it was run.

## Files

- `sim/bench/dup.js`: `tags=1` rows get a 10th field, the postflop line (`|` per street, E/O + b/k/c/f/r/a).
- `sim/bench/lbr.js`: `LBR_DEBUG` entries also carry `fav`, EVs in bb, pot and to-call. These are evaluator-side diagnostics only; LBR's play is unchanged.
- New diagnostics in `sim/bench/diag/`:
  - `limp.js`: decision-level dump of limped pots;
  - `limpref.js`: reference re-solves of dumped spots (`cap` / `capHi` / `full` / `k4` / `enter` / `altlo`);
  - `obsref.js`: the bettor's node rebuilt without a gadget, `uni=1` for a uniform bettor range;
  - `altchk.js`: gadget alt vs check-down equity.
- `sim/bench/out/limp/`: raw JSONs (`base_f*`, `pm1_f*`, `deep_f*`, `nx_f*`), the `limp31_*.txt` dumps, `post.py`, `pair.py`, `an.py`, and the rejected patch.

---

# Stage 2.3 compute (2026-11-23)

Not committed. New: `js/ai/compute.js` (browser only, loaded after `elite.js` in `index.html`). Changed:
- `js/ai/solver.js`: the `P.Solver.provider` hook in `solve`/`solve3`, and `regMatch` exported;
- `js/core/{rng,cards,evaluator,equity}.js` and `solver.js`: each module function is named and registers itself in `P.SRC`, which is where the worker source comes from. The `(typeof globalThis ...)` wrapper that `lib.js loadOld` relies on is unchanged;
- `js/ai/elite.js`: timing plumbing only. `thinkPlan` and `thinkFinal` are new, and `decide` uses them when `P.EliteRT` is set. `thinkTime` itself is untouched;
- `js/ui.js`: the bot and human turns go through `P.Compute`. There are also dev-only `?thinkscale=` and `?days=` params.

`deploy.sh` needs no change, because it already copies all of `js/`.

## What was built

- **Worker.** Solves run in a Web Worker built from a Blob. The Blob's source is the solver's own module functions (`P.SRC`, via `Function.toString`). This works on **file://** as well as http. A worker loaded by URL is refused on file:// ("cannot be accessed from origin 'null'"), but a Blob worker is not. There is one code path for both protocols, and no extra file to keep in sync.
- **Fallback.** If the worker can't be built, errors, fails its ping, or misses a watchdog (hard cap + 0.9 s), every solve runs on the main thread instead. It runs in slices of at most 24 ms, or one iteration if that is longer, with a MessageChannel yield between slices. `?compute=slice` forces this path and `?compute=off` gives the old synchronous path.
- **No changes to elite.js's synchronous logic.** `P.Solver.provider` intercepts `solve` and `solve3`. A decision, or the observation hooks of an action (`Game._elitePre`), is run as a dry run:
  - the first solve that has no result yet throws;
  - that solve is computed asynchronously, its result is cached, and the call is replayed.
  This works because nothing before a solve call has side effects: beliefs are built idempotently and `aiRng` is only drawn after the solves. The completed replay is therefore the synchronous call with the results filled in. Worker results come back as a `Remote` object that has the methods elite.js uses (`rootProbs`, `rootRangeStrategy`, `rootActionEVs`, `curProbs`, `tree`, `H`, `t`, `ms`).
- **Exactness check** (headless Chrome, 23 captured real specs: 16 heads-up, including root EVs, and 7 three-way). Worker results and main-thread slice results are **bit-identical** to the synchronous `Solver` at equal iterations.
- **Search time = think time.**
  - When an Elite postflop turn starts, `P.Elite.thinkPlan` draws the think time first. It uses the same lognormal, public information only and the `aiRng`. The showman style's action-dependent factor is applied after the decision, so `plan.min` is a lower bound of the final think time.
  - The decision solve then runs until `t0 + clamp(min(2300, think × speed − 120) − reserve, 800, 2300)`. `reserve` is 450 ms when another Elite will run an observation solve of this action.
  - The solve is anytime: when the clock stops it, the average strategy so far is used. The iteration cap is 4000.
  - A public solve that lacks the bot's own hand keeps 0.6/1.6 of the time for the forced re-solve.
  - While the bot waits out the rest of its think time, the observation solves its action triggers are computed. Applying the action then hits the cache.
  - Human actions: the observation solve (≤ 0.45 s) runs in the worker before the action is applied.
- **Hard cap and fallback.**
  - No solve in a turn runs past `t0 + 2500 ms`, apart from at most one iteration of overshoot. A forecast of half an iteration stops it early.
  - If no solve completed (worker death), elite.js gets an empty result: no combo is solved, so it takes its brain.js fallback. That empty result is never reused as an observation.
- **Think time stays flat.** The search budget comes from the think time, never the reverse. In every run below, no decision took longer than its think time (0 cases), so the solve's difficulty never shows in the timing.
  - In browser mode, brain fallback decisions now use Elite's flat plan too. Before, they used `timing.js` (difficulty-driven), which was a mild tell.
  - The showman style is still action-dependent by design: genuine early, reversed later. That is unchanged and is a strategy decision for you.
- **Sims and jsc are unchanged.** `compute.js` is not loaded there and the provider is never set.
  - Elite det-mode hash (my script: 4 tables, det caps 0.3, 967 actions, 162 solver decisions): **1f8a65e5 before and after**.
  - `tier_hash.js`: **99d31d41**.
  - All 13 `sim/test_*.js` pass.

## Measurements (headless Chrome)

- **Setup:** `?autotest=elite&perf=1&thinkscale=1` (realistic think time, so realistic search time), on a 10-core Apple-silicon laptop with two Chrome instances running at once. That is a lighter load than the 4–6 jsc processes behind the earlier numbers.
- **What the columns mean.** "Compute" is turn start to decision ready. "Turn" is the same plus the observation prefetch. Both are wall clock.
- **Sleep.** A first batch was ruined by the laptop sleeping mid-run (pmset: clamshell sleep 08:22–09:53), which gave readings of 36 s to 35 min. Everything below was re-run under `caffeinate`.

| table (worker, file://) | Elite postflop decisions | compute p50 / p95 / max (ms) | turn p95 / max | think p50 | longtasks ≥ 50 ms (during thinking / other) |
|---|---|---|---|---|---|
| 5 seats 20bb | 38 | 1832 / 2301 / 2301 | 2277 / 2288 | 2291 | 0 / 0 |
| 5 seats 100bb | 34 | 1846 / 2305 / 2309 | 2284 / 2284 | 2737 | 0 / 0 |
| 6 seats 20bb | 20 | 1754 / 2299 / 2299 | 2272 / 2272 | 2404 | 0 / 0 |
| 6 seats 100bb | 29 | 1730 / 1887 / 2126 | 2272 / 2274 | 2676 | 0 / 0 |
| 9 seats 20bb | 23 | 1848 / 2231 / 2294 | 2287 / 2287 | 2351 | 0 / 0 |
| 9 seats 100bb | 25 | 2136 / 2301 / 2316 | 2286 / 2286 | 2583 | 0 / 0 |
| 6 seats 100bb, http, worker | 26 | 1849 / 2258 / 2301 | 2276 / 2280 | 2763 | 0 / 0 |
| 6 seats 100bb, http, slice | 23 | 1848 / 2302 / 2303 | 2272 / 2272 | 2816 | 0 / 0 |
| 6 seats 100bb, file://, slice | 28 | 1845 / 2297 / 2303 | 2270 / 2275 | 2426 | 0 / 0 |
| 5 seats 20bb, file://, slice | 12 | 1424 / 2243 / 2243 | 2070 / 2070 | 1993 | 0 / 0 |

- **Within target.** The p95 is ≤ 2.31 s and the max is 2.32 s (target: p95 < 2.5 s, max < 3.5 s). Observation prefetch: p95 0.42–0.49 s. No solve failed (0 empty results).
- **Worker vs fallback.** The worker is used on both file:// and http. The fallback is used only when forced, and it also produced no long task: heads-up iterations are 1–55 ms and builds 1–25 ms (jsc profile).
- **Caveat on the fallback.** The fallback was not exercised on a 3-way pot. A 3-way iteration at 100bb can exceed 100 ms, so that would be a long task. It only happens if the worker is unavailable.

## Iterations reached in the browser vs the bench (strength check)

Heads-up decision solves, unforced, worker, pooled over the runs above. Values are p50 with the p10–p90 range in brackets.

| | flop | turn | river |
|---|---|---|---|
| 20bb (5/6/9 seats) | 365–545 (98–4000) | 200–400 (94–4000) | 2400–4000 |
| 100bb | 111–420 (60–937) | 152–562 (25–1828) | ~4000 |
| det caps: `iterCap` (caps=1, "browser equivalent") / bench caps 0.35 | 180 / 63 | 220 / 77 | 260 / 91 |

- **Overall:** the browser now gets 1.5–3× the iterations of the old fixed budget (0.8 s → ≈1.85–2.3 s). That is at or above the caps=1 bench almost everywhere, and well above the caps-0.35 runs that the A/B numbers come from.
- **Low tail at 100bb:**
  - flop p10 is about 60, comparable to caps 0.35;
  - forced re-solves get 10–190 iterations.
- **3-way solves:**
  - 20bb: flop 30–160, turn about 300;
  - 100bb flop: 22–54. Some 100bb 3-way flops still miss the 12-iteration minimum (`post:fallback:3way-budget`, seen once in the slept batch).

## Profile and WebAssembly

The jsc profile covered 12 real 100bb decision spots on the flop and turn, 60 iterations each, with inclusive times:
- `leafVals` (the k=4 leaf sweep over 49 run-outs) takes **86%** of the time;
- `share` (showdown sweep) takes 9%;
- regret updates, strategies and `compat` take under 2% together.

Construction takes 1–25 ms. **WebAssembly was not done**, for three reasons:
- There is no toolchain here: there is no `wat2wasm`, and Apple clang has no wasm32 target. The binary would have to be hand-encoded.
- The hot loop is already a typed-array sorted sweep, and its scatter-adds into per-card sums don't vectorise. The realistic gain over V8/JSC is about 1.2–1.5×.
- Keeping the det hashes would need the exact same floating-point operation order in a second implementation that also has to be maintained.

Moving the solve off the main thread and using the think time bought 1.5–3× the iterations with no change to the strategy code. Inner-loop JS changes were not made for the same reason: any reordering changes the det hashes.

## Checks

- All 13 `sim/test_*.js` pass.
- `tier_hash.js` gives `99d31d41`.
- The Elite det hash is unchanged at `1f8a65e5`.
- Headless Chrome autotests `elite`, `elite&players=9` and `mixed&tourney=1` (turbo, file://, worker): no `Uncaught` and no `JSERROR`, and the days finished.

## Notes / not done

- Bench vs browser strength is compared by iterations only. A browser-vs-det A/B in bb/100 needs a clocked bench, which isn't possible in jsc with a worker.
- After a human action against an Elite in a heads-up postflop pot, the action now appears after its observation solve (p50 0.22–0.42 s). The page stays responsive, but before, the page froze for that same time.
- `SEARCH.deepen` (off) would still run `P.Solver.search` synchronously in the browser. The hook covers `solve` and `solve3` only.
- Dev logging: `?perf=1` prints `PERF` / `PERFOBS` / `LONGTASK` lines. Logs and the parser are in the session scratchpad (`perf.py`, `crun.sh`), not in the repo.

---

# Phase 2 preflop exploitation (2026-11-23)

Not committed. Changed: the preflop parts of `js/ai/elite.js` (new `pfx` block, `chartCallOff`, `raiseSize`, `preflopDecide`, `afterHand` recording, chart `oop` field) and its timing functions; `js/ai/compute.js` and `js/ui.js` (flat realised delay, `?timinglog=1`); `js/ai/archetypes.js` (Showman blurb); `sim/solve_preflop.js` (`oc=`, `open=`, `oop=`); `sim/build_elite_preflop.py` (passes `oop`/`oc` through); the 6-max charts `js/ai/pf/pf6*.js` (re-solved); `README.md`. New: `sim/test_pfx.js`, `sim/bench/diag/pfx.js`, `pfx_bench.sh`, `pfx_pair.py`, `timing_mi.js`, `sim/pf_out/p2/`. Another agent was editing the postflop / opponent-model code at the same time; `js/ai/oppmodel.js` did not exist yet, so per-opponent preflop stats go through one accessor, `pfxStat(W, seat, roleKey)`, which already defers to `P.OppModel.preflopRole` if that is ever exposed.

## 1. Preflop exploitation (`pfx`, preflop code of `elite.js`)

**What is observed.** In `afterHand`, every time a seat acts at a chart node it counts as one decayed opportunity (decay 0.985 per opportunity, a memory of about 67) of its *role* at a depth bucket:
- `fi` first in, `sf` SB first in, `bl` BB vs a limp, `li` limper facing the iso, `vo` / `bo` facing an open (BB separately), `v3` facing a 3-bet, `v4` facing a 4-bet or more, `vj` facing an all-in;
- `ol`: how a dead-money (non-blind) open-limper answers a raise.

Each opportunity stores the observed action *and* the chart's own probability of every action at that exact node for that seat's equilibrium range. So a role pools nodes with different equilibrium frequencies: observed counts O are compared with expected counts E (Poisson-binomial variance V).

**Gate.** An action's log-odds shift is non-zero only when O lies outside E ± 1.96·√V, and the shift used is the one to the *nearest edge* of that interval. It is exactly zero for an equilibrium player and grows with evidence. While a role has fewer than 8 opportunities, other roles of the same family lend their fold evidence at half weight. Confidence c = n/(n + adaptHands/5).

**Model.** At any chart node an opponent plays the chart tilted per class (iterative proportional fitting, 2% uniform floor) so that its frequencies become sigmoid(logit f_eq + d). The ranges that entered the decision are rebuilt under the model too: a min-raise spammer's open range is wide.

**Exact EVs.** `pfxQ` walks the chart's own tree from the decision node. It uses `solve_preflop.js`'s transitions and terminal values: all-in showdowns on the class equity matrix, flops through the same realisation model with the chart's `oop`. It plays Elite's real class against opponents' class vectors (card removal by Elite's hand, real bets and dead money), with Elite best-responding at its later nodes. Q_eq has everyone on the chart; Q_model has the opponents on the model. Δ = Q_model − Q_eq, so the evaluator's own biases cancel. A walk is about 1 ms (6-max first in under 5 ms).

**piKL.** π(a) ∝ τ(a)·exp(Δ'(a)/λ) with λ = 0.1 bb / (exploitWeight·c).
- τ is the chart. An action the chart (nearly) never takes gets a 3% anchor only if its model gain is > 0.1 bb and it is within 0.15 bb of the model-best action.
- Δ' never tilts towards an action worse than the model-best by more than 0.15 bb.

**Budget.** Exposure e = Σ(σ − π)·Q_eq is what the deviation loses if the opponent really plays the equilibrium. A decision may spend at most 25% of B = loan + max(0, k):
- loan = clamp(0.35·exploitWeight, 0.05, 0.25) × stack, decaying 1% per hand;
- k += ½ × (model-expected gain) − e.

So cumulative exposure ≤ loan + ½ Σ expected gains. An over-budget deviation is shrunk by bisection on 1/λ.

**Call-off** keeps the Stage 2 chart call (`chartCallOff`) and its worst-case range extension (the extra jams are the strongest hands not jammed). It now widens on the *pooled role* jam rate as well as the per-node Wilson interval, whichever is further out, and it is charged to the same budget.

**Iso size** over limpers is multiplied by 1 + 0.25·clamp(−d_fold, −1, 2) (scaled by exploitWeight). The fold shift comes from `li` (on-chart SB limpers) or from `ol` (dead-money limpers, a Wilson interval around 50%). Stations pay up to 1.5×; over-folders get a cheaper iso.

**What each listed exploit uses.**
- Call-off vs jammers: role `sf/fi/bl/vo` jam shift → chartCallOff.
- Steals vs over-folding blinds: `bo/vo` fold shift → Q of r/a at first-in nodes.
- Iso width / size: `li` + `ol`.
- BB raising vs habitual limpers: `sf` limp shift (wider limp range) and `li` (limper's answer to the iso).
- 3-bet/jam width vs openers over-folding: `v3`.
- Value-only jams vs stations: `vj` call shift.
- Limp/min-raise spammers: the `fi/sf` open/limp shifts widen the modelled entering range.

`CONFIG.noExploit` turns all of it off. `econf=pfx:{"on":false}` restores the Stage 2 `exploitPreflop`.

**Unit checks** (`sim/test_pfx.js`, HU 20bb, predator, 120–160 hands):
- the gate stays shut for an equilibrium player;
- against a jam-any-two bot the late-session call-off rises from the chart's 30.5% to 55.3%;
- against a BB that folds 92% to raises, SB raise+jam rises from 24% to 36%. This is limited by evidence: the BB is seen only when Elite raises;
- exposure stays within the budget;
- `noExploit` changes nothing.

`sim/bench/diag/pfx.js` (decision level, `x:jamany`, 200 hands): call-off total variation 31%, mean model gain +0.72 bb per jam faced, mean exposure 0.40; first-in TV 14%, gain +0.44.

## 2. BB defence at 100bb (6-max)

`sim/solve_preflop.js` gained three switches, each off by default (so old outputs reproduce):
- `oc=1`: the BB may overcall a single raise after one cold call (3-way flop);
- `open=<bb>`: the open size above 45bb;
- `oop=<x>`: the OOP realisation penalty at full SPR (default 0.12).

**Decomposition** (6-max 100bb no ante, 40M iterations each, `pf_stats.py` 100k hands; Pluribus BB call vs open 41.3% [38.5, 44.2]; raw files in `sim/pf_out/p2/exp/`):

| tree | BB call vs open | BB fold vs open | RFI BTN | call 3-bet |
|---|---|---|---|---|
| Stage 2.1 tree (2.5bb open, no overcall, oop 0.12) | 26.1% | 65.3% | 39.6% | 40.9% |
| + BB overcall | 28.6% (+2.5) | 63.1% | 39.3% | 40.5% |
| + 2.2bb open | 37.5% (+8.9) | 54.1% | 39.7% | 43.0% |
| + oop 0.10 | 38.4% (+0.9) | 53.2% | 39.1% | 42.9% |
| + oop 0.08 (seeds 1 / 2) | 40.1 / 39.3% (+2.6) | 51.4 / 52.2% | 37.7 / 38.2% | 43.0 / 43.5% |
| 2.0bb open instead (oop 0.12) | 46.6% | 45.0% | 39.5% | 43.6% |

**Reading.**
- The open size is by far the biggest cause: 2.5bb vs 2.2bb is +9 pp of BB calls.
- The missing overcall is +2.5 pp.
- The realisation penalty is a smaller lever (about +1.3 pp per 0.01). Pushing it to 0.08 starts costing BTN RFI, which falls out of its CI, so 0.10 was kept.
- A 2.0bb open overshoots the target by +5 pp.

**Shipped:** `oc=1 open=2.2 oop=0.10`, all 23 6-max depths re-solved at 120M iterations (13 no-ante, 10 ante; about 3.5 min each, about 1.4 process-hours, `sim/pf_out/p2/run6.sh`), installed in `sim/pf_out/n6/`, rebuilt into `js/ai/pf/pf6*.js`.
- The 5-max and 9-max charts are unchanged. `elite_preflop.js` is byte-identical.
- The Stage 2.1 6-max JSONs were overwritten (`sim/pf_out` is git-ignored), but the old packed charts are in git (`js/ai/pf/pf6*.js` at HEAD).
- **9-max was not re-solved.** At 9–17 min per depth, plus the larger overcall tree, all 23 depths would be about 5–7 process-hours, which is well over budget.

**Shipped chart against Pluribus** (100bb no ante, 120M iterations, 200k self-play hands, `sim/pf_out/p2/n6_100_0.stats`):

| stat | before (Stage 2.1) | now | Pluribus [95% CI] |
|---|---|---|---|
| **BB call vs open** | 26.2% | **38.4%** | 41.3% [38.5, 44.2] |
| BB fold vs open | 65% | 52.9% (in CI) | 50.3% [47.5, 53.2] |
| BB call, no cold caller | 32.3% | 44.8% | – |
| call vs open, all seats | 13.4% | 17.3% | 18.6% [17.4, 19.8] |
| RFI UTG / HJ / CO / BTN / SB | 17.2 / 21.8 / 28.8 / 39.6 / 30.9 | 17.8 / 21.9 / 28.3 / 38.8 / 32.5 | 18.3 / 24.0 / 30.6 / 42.4 / 32.6 |
| 3-bet (all) | 7.2% | 7.5% | 7.2% |
| fold to 3-bet | 50.0% | 47.2% | 49.7% |
| call 3-bet | 40.7% | 43.9% | 37.2% [31.9, 42.7] |
| 4-bet | 9.3% | 8.9% | 13.2% |

**Remaining gaps.**
- BB calling is 0.1 pp below the CI, and BB folding is now inside it.
- BTN RFI is 0.1 pp below its CI.
- Calling 3-bets rose above its CI (smaller opens get a better price against the 3-bet).
- The 4-bet gap is unchanged (one 2.2× size).

## 3. Flat timing

**Leaks found.**
1. The Showman's `thinkTime` / `thinkFinal` multiplied postflop think time by 0.75 or 1.5 depending on whether its action was a big raise. This is an action tell (reversed after hand 40, but still a tell).
2. Every style's median moved with street, facing a bet and pot size. These are public, but they correlate with what the bot holds and does, so think time and action were marginally dependent.
3. Elite's **fallback** decisions (multiway, off-tree) kept the reads engine's `Timing.think`, whose median depends on the EV gap (decision difficulty) and on folding.
4. In the browser, the realised delay was max(think time, compute time), plus the observation prefetch. At fast table speeds, or when a solve ran past the think time, the delay tracked the solve. The prefetch only runs after non-fold actions, so the delay also tracked the action.

**Fixes.**
- `thinkDraw` depends only on the archetype's style, the decision RNG and a private RNG seeded from the bot's own seed and public counters (hand number, number of actions), plus a slow per-bot tempo drift over hand numbers. It uses one lognormal draw from `aiRng` as before, so the RNG stream is unchanged.
- Styles differ only in their random texture:

  | style | median | log-sd | snap | tank | double-check tail |
  |---|---|---|---|---|---|
  | flat | 2.1 s | 0.30 | 4% | – | 5% |
  | fast | 1.5 s | 0.28 | 6% | – | 4% |
  | ghost | 2.0 s | 0.12 | – | – | – |
  | showman | 2.3 s | 0.42 | 10% | 10% (3.8–8 s) | 4% |

- Fallback decisions use the same draw.
- `compute.js` fixes `minWait` = span + reserve + 250 ms when the turn starts, and cuts every solve of the turn, including the observation prefetch, off by then. `ui.js` acts at max(think, minWait), so the realised delay is a function of the plan alone. In the non-worker path it also subtracts the decision's own compute time.
- `?timinglog=1` logs one TIMING line per bot decision.
- The Showman's blurb no longer promises planted tells.

**Test.** `sim/bench/diag/timing_mi.js` (6-max 20bb, mixed table, 400 hands, 3,219 decisions). It reports Pearson r of log think time with strength and with aggression, and the permutation p-value (200 shuffles) of the MI between think-time deciles and action / strength quintile / street / path:

| group | n | r(strength) | r(aggressive) | p action | p strength | p street | p path |
|---|---|---|---|---|---|---|---|
| Elite (all) | 1,580 | +0.007 | +0.004 | 0.76 | 0.78 | 0.33 | 0.07 |
| flat | 726 | +0.063 | +0.037 | 0.91 | 0.50 | 0.36 | 0.11 |
| showman | 321 | −0.047 | −0.056 | 0.45 | 0.12 | 0.25 | 0.82 |
| fast | 346 | −0.054 | −0.031 | 0.72 | 0.61 | 0.39 | 0.78 |
| ghost | 187 | +0.046 | +0.066 | 0.72 | 0.54 | 0.91 | 0.83 |
| Beginner | 626 | **+0.272** | +0.025 | **0.005** | **0.005** | 0.53 | – |
| Intermediate | 521 | **+0.144** | +0.045 | **0.005** | **0.01** | 0.005 | – |
| Advanced | 492 | **+0.157** | +0.10 | **0.02** | 0.39 | 0.02 | – |

- Elite's correlation with solver iterations is +0.03 and with forced re-solves +0.004.
- Elite is independent on every test, and the weaker tiers keep their tells.
- `sim/test_pfx.js` repeats a small version on every run (Elite p = 0.73 / 0.94; Beginner/Intermediate p = 0.007 / 0.026). It also checks that `thinkPlan` gives the same time for the same RNG state with different hole cards.

## 4. Measurement (det=1, caps 0.35, AIVAT bb/100, 95% CI)

**Setup.**
- `sim/bench/diag/pfx_bench.sh` / `out/p2/sched.sh`. Results and the `pairs.txt` summary are in `sim/bench/diag/out/p2/`.
- Each block is one long session with models kept: 300 hands HU, 200 hands 6-max. Elite archetypes cycle by block.
- "on" = this code; "off" = `econf=noExploit:true`, on the same deals (seed 61 HU, 62 6-max). A − B is paired per deal.
- The laptop was suspended mid-run, with a load of 11–80 from the other agents. Runs were cut to 2 HU blocks (600 deals) and 3 6-max blocks (600 deals) where they had to be restarted.

| opponent | HU 20bb on | HU on − off | 6-max 20bb on | 6-max on − off |
|---|---|---|---|---|
| s:jammer | +16.9 ± 7.9 | **+7.0 ± 7.0** (1,500 deals) | +9.9 ± 4.0 | −0.5 ± 1.4 (1,000) |
| s:minraise | +7.6 ± 17.7 | −1.6 ± 16.9 | +6.2 ± 5.6 | −1.5 ± 4.9 (1,000) |
| s:station | +24.1 ± 25.6 | −2.4 ± 24.4 | +55.9 ± 10.7 | +0.7 ± 7.4 (1,000) |
| s:overfold | +4.6 ± 16.3 | +7.7 ± 15.4 | +5.8 ± 7.4 | −1.9 ± 5.8 |
| Beginner | +23.9 ± 17.7 | +15.4 ± 22.1 | +43.9 ± 12.8 | −0.1 ± 13.5 |
| Intermediate | +19.5 ± 15.1 | −1.8 ± 17.5 | +16.2 ± 7.5 | +0.7 ± 7.7 |

**Safety.**
- **LBR fcpa+j, HU 20bb** (seeds 31/41/51, 14 blocks × 25 hands each, 1,050 deals): +1.1 ± 23.4 / +8.1 ± 26.4 / −16.1 ± 27.3, pooled **−2.3 ± 14.9**. The bar was not worse than −9.0 ± 10.0, and the point estimate is better; fewer deals, because of the load.
- **Exploit on vs `noExploit`, head to head** (HU 20bb, opponent = this tree's Elite with `CONFIG.noExploit` loaded as `old`, 2 × 200-hand sessions, 400 deals): **−3.6 ± 14.3**. Not significantly negative.

**Reading.**
- **HU jammer** is the one significant gain (+7.0 ± 7.0), and it comes from the call-off widening on the pooled jam rate. Its jam range is top-30%-by-strength, so the worst-case extension is the right model.
- **HU over-folder and Beginner** lean positive (+7.7, +15.4) inside their CIs.
- **Everything at 6-max is within ±2 bb/100 of zero.** Three reasons:
  - The scripted bots' preflop leaks are moderate. The gate only fires once the observed count is outside a 95% interval, and with 5 copies of the opponent the evidence is spread over 5 profiles.
  - A 6-max jammer's jams are mostly off the chart (pruned UTG/HJ first-in jams, multi-jam pots: `pre:allin-call` 2,941 vs `pre:allin-chart` 462 decisions). Those still go through the Stage 2 `allInCall`, which `pfx` does not touch.
  - The station and minraise leaks are mostly postflop.
- The research's +20 to +39 bb/100 figures are for *pure* push/fold leaks (jam any two, call 8%). Against the synthetic `x:jamany` (diag) Elite won +64 bb/100 over 200 hands. The scripted bots are far less extreme.
- Power: at 600 deals a HU paired CI is ±15–25 bb/100. Calibration targets of +3 to +15 need about 5–20k deals per matchup, which is the gate suite's job.

## 5. Checks

- All 15 `sim/test_*.js` pass, including the new `test_pfx.js`.
- `tier_hash.js` gives `99d31d41` (9,164 actions).
- Headless Chrome (file://):
  - `?autotest=elite`, `&players=9`, `?autotest=mixed&tourney=1` and `?autotest=elite&compute=slice` each finished a day with no `Uncaught` / `JSERROR`.
  - Under `--virtual-time-budget` the worker trips its watchdog and drops to slice mode. That is an artefact of virtual time, and it also exercised the fallback.
- **Not done:**
  - A real-time `?timinglog=1` browser run (the MI test was done in jsc on the same timing code, plus the compute.js bound by construction).
  - `deploy.sh` (the branch is WIP).
  - The 9-max re-solve.
  - Off-chart (`allInCall`) jams and dead-money limpers' iso *width* are still Stage 2 logic. Only the iso size is exploited.

---

# Phase 2 postflop exploitation (2026-11-23)

Committed only as part of the WIP branch `phase2-wip`. Follows `research/phase2_research.md` recommendations 2, 3, 4 and 6 (with 1 and 7 as their prerequisites).

**Verdict: built, measured, and shipped OFF (`CONFIG.p2.on = false`).** Paired long-memory runs showed no significant gain against any opponent, and a significant loss against the calling station (−43 ± 20 bb/100) compared with the pre-Phase-2 exploitation. With Phase 2 off, Elite decides exactly as before (checked bit-for-bit). The opponent model is still maintained (`CONFIG.p2.model`), so the leak sheet and the `P.EliteDiag` log work in the shipped build.

**Files.**
- `js/ai/opponentModel.js`: new Elite-only section `P.OppModel` (appended; the HUD `Stats` / `RangeTracker` above it are untouched, so no load list changes).
- `js/ai/elite.js` (postflop and opponent-model code only): `CONFIG.p2`, `p2Pre` / `p2Post` (observation hooks), `exploitPlan` / `exploitDecide` / `p2Commit` / `xsolOf` (decision), the Phase 2 block of `afterHand`; small hooks in `solveFor`, `preAct`, `postAct`, `postflopDecide`.
- `js/ai/solver.js`: per-node fold locks (`spec.lock.sh`), the confidence-weighted gadget (`spec.gadget.pg`, `.e`), `brValue(i)`; nodes carry `st` / `nb` / `fx`.
- `js/ai/compute.js`: the worker returns `brValue` and root EVs when a spec asks (`wantBR`, `wantEV`), `Remote.brValue`, the plain solve leaves part of the turn to the exploit solve (`spec.share`), new spec fields are in the replay fingerprint.
- `js/game.js`: public elapsed time per action, `hand.el[action index] = ms` (the human's think time, 0 for a pre-action box, which box is never stored; a bot's drawn think time; none for bench-driven seats).
- New: `sim/test_p2.js`, `sim/bench/diag/p2log.js` (one long session with the leak sheet and exploit decisions printed), `sim/bench/diag/dupx.js` (dup.js with `p2=` switches, `nxopp=1` head-to-head against a noExploit Elite, and an LBR that reads Elite's real exploit-adjusted policy).

## What was built

| piece | what it does | with no data |
|---|---|---|
| node model (`P.OppModel`) | per opponent, in each Elite's own profile of it: decayed (0.995/hand, 0.95 while the tilt score > 0.5) action counts at public spots, key street \| role (preflop aggressor / caller / limped) \| IP-OOP \| facing-size bucket \| bets this street \| pot type, categories fold / check-call / bet-raise by 5 size buckets; back-off k3 → k2 → k1 | empty |
| shrinkage | DBBR: each level's prior centre = ½ Elite's equilibrium frequency at that spot (EWMA of the observation solves' range-weighted root strategy) + ½ the parent posterior; k1's parent = the population fold-vs-bet-by-size table scaled by the archetype mixture (5 low-pool clusters, Beta-binomial posterior from the HUD counts, temperature 1.5); N0 = 6 (k2, k3), 12 (k1) | posterior = equilibrium |
| showdowns | per spot and category, shown bluffs (river made < 0.45, flop/turn strength < 0.45 at half weight) against the equilibrium's own bluff share of that action (EWMA), prior strength 5 | none |
| sizing tell | Fisher-z of corr(log size, shown strength), prior N(0.2, 0.3²), confidence (n−3)/(n+7) | 0 |
| timing | per action class a log-time baseline of the player's own (20+ actions); instant (< 0.4 s) / fast / normal / slow; likelihood ratios strong-vs-weak per bucket from showdowns plus fold-after-instant-check, neutral priors, clamped [0.67, 1.5] until 15 informative events, then [0.4, 2.5] | LR = 1 |
| tilt score | BOCPD-lite: P(change) from the last 10 hands' VPIP / PFR / aggression under a short vs a long window, hazard 1/250, 1/20 for 15 hands after a big loss or bad beat; only used to forget faster | 0 |
| leak sheet | `OppModel.leaks(om)`: every spot frequency, shown-bluff share and the sizing tell that deviates from equilibrium, with size, posterior, n and confidence | empty |
| model → ranges | after an opponent's action its range is multiplied by (1−α)σ_eq + α·l, l = the two-parameter value/bluff odds tilt (λ_V, λ_Bl by bisection) that gives the action the model's frequency (odds ratio vs equilibrium at that spot) and the model's bluff share (else the sizing-tell offset), times the timing LR; α = P_max·n/(n+s). Replaces the old HUD-tracker blend (`exploitAlpha`) in `postAct` | α = 0: σ_eq, as before |
| confidence-weighted gadget | P(enter \| h) = pg·e_model(h) + (1−pg)·regret matching, e_model = posterior/prior normalised to max 1, pg = P_max·n/(n+s) at the bet's spot | pg = 0: the Resolve gadget, bit-identical |
| budgeted spot locks | fold frequency of the opponent facing Elite's bets inside the solve, per street / bets / size bucket: shift = confidence × (posterior − equilibrium), only if P(deviation has that sign) ≥ the archetype gate, hysteresis 1 sd; never at unexplored spots. Replaces the single global `foldShift` | no lock |
| budget | RWYWE with an SPS loan: gifts per observed action = least regret per instance of the hands that must take it at the model's frequency (cheapest hands first; minus the same at equilibrium frequency, which removes the observation solve's own convergence noise), corrected with the real hand at showdown; loan k0·stack·0.99^hands. Each exploit decision prices its locks with one BR pass: ε = opponent BR value vs the exploit solve − vs the plain solve; the exploit policy is mixed in with t = min(1, allow/ε), allow = min(0.25·budget, 0.05·pot) (exploitability is convex in the mix, so t·ε bounds it) | no exploit solve |
| piKL | π ∝ τ·exp((Q − max Q)/λ), τ = the plain solve's strategy for the hand with a κ·c share (κ = 0.5) of the exploit solve's, λ = λ_arch·pot/max(0.05, c), Q = the exploit solve's root EVs; `CONFIG.p2.maxSpeed` plays the exploit solve directly (P_max 1, s/3, gate 0.5, no budget) | — |
| dev log | `P.EliteDiag.p2[]` per exploit decision: top-3 leaks, plan (gadget weight, locks), confidence, tilt score, t, ε, allowance, EV gain vs the plain solve, budget / gifts / spent; also a decision note and `meta.solver.p2` | — |

Per archetype (research §2.4 table): Machine P_max 0.35 / s 20 / gate 0.95 / k0 0.05 / λ 0.25; Ghost 0.5/15/0.9/0.10/0.15; Pressure 0.6/12/0.9/0.15/0.10; Showman 0.7/10/0.85/0.15/0.10; Predator 0.9/6/0.8/0.25/0.05.

Switches (all under `CONFIG.p2`):
- `on`: false (shipped) = the pre-Phase-2 exploitation, bit-identical.
- `model`: true (shipped) = keep the model and leak sheet even when `on` is false.
- `tilt`, `gadget`, `locks`, `budget`, `pikl`, `timing`: the individual pieces.
- `offEq`: the off-equilibrium share in the range model (below).
- `hud`: keep the old HUD-tracker blend alongside the model.
- `legacy`: keep the old global fold shift.
- `maxSpeed`: dev, maximum-speed exploitation.

`CONFIG.noExploit` still turns everything off, and then no model is built.

**Added during measurement: the off-equilibrium share.** The odds tilt can never give weight to a hand whose equilibrium probability of the action is 0, for example a station's junk calls. A learned share z is therefore added: z = the fraction of shown hands at that spot and action whose equilibrium probability was below 2% (prior 0.04, strength 4). The likelihood becomes (1−z)·tilt + z·F. This did not fix the station result in 400 hands (table below).

**Integrity.** Each Elite keeps its own `om` per opponent (inside `store.prof[seat]`, saved with `eliteProfs`; old saves start empty). Only public data: actions, sizes, shown hands, elapsed time. The exploit solve forces the bot's own hand in and is used for that decision only; observation updates still use the public solve (`lastSolve.sol`). All new RNG use is seeded (none was added), so det-mode runs are reproducible.

**Decision flow.** `exploitPlan` (no side effects) → plain solve as today (+ one BR pass when there is a plan) → if a plan: the exploit solve (0.6× budget, own hand forced, gadget weight and locks, one BR pass, root EVs) → piKL → budget mix → `p2Commit` (spend, lock hysteresis, log). Cost: about 1.15–1.2× bench wall time per hand at caps 0.35.

## Measurements

**Setup.**
- `sim/bench/diag/dupx.js` (dup.js plus `p2=` switches), det=1, caps=0.35, HU 20bb, target `elite:predator` (the most exploitative archetype), seed 7.
- One block of 1,000 hands per seat rotation (500 for Beginner and Intermediate). The model lives for the whole session.
- AIVAT bb/100 with 95% CIs. "Diff" is paired deal by deal against "off" (the pre-Phase-2 exploitation, `p2.on:false`), on the same deals.
- Shorter variants (400 hands) are paired on the first 400 deals of the same sessions. Those are identical deal sequences, because each session is deterministic.
- Every run in a table used the same code snapshot. The only differences between snapshots were my own files.
- Wall time was about 25 min per 1,000-hand session.

**Phase 2 on (all pieces) vs off:**

| opponent | deals | on | off | diff (on − off) |
|---|---|---|---|---|
| river over-bluffer | 1,000 | +4.1 ± 12.8 | +10.7 ± 12.4 | −6.6 ± 13.4 |
| river under-bluffer | 1,000 | +9.2 ± 12.0 | +8.1 ± 11.2 | +1.1 ± 12.7 |
| calling station | 1,000 | +25.6 ± 16.1 | +68.9 ± 21.1 | **−43.3 ± 20.3** |
| over-folder | 1,000 | +9.0 ± 12.4 | +7.5 ± 11.3 | +1.5 ± 12.4 |
| size-teller | 1,000 | +12.2 ± 11.8 | +4.2 ± 11.8 | +8.0 ± 12.4 |
| stabber (limps, stabs 85%) | 1,000 | +16.1 ± 15.1 | +14.8 ± 15.1 | +1.3 ± 15.4 |
| Beginner | 500 | +22.9 ± 20.5 | +16.3 ± 23.2 | +6.5 ± 26.7 |
| Intermediate | 500 | +24.0 ± 17.3 | +15.2 ± 16.8 | +8.9 ± 19.7 |
| counter-exploiter (station for 300 hands, then attacks the moved stat) | 600 | +12.4 ± 17.0 | +44.8 ± 21.1 | **−32.4 ± 23.3** |

**Reading.**
- Pooled without the station, the mean gain is about +2.6 bb/100, which is noise at these CIs.
- Pairing removes little variance here. Once the two arms' behaviour diverges, the deals stop being correlated, so each paired CI is ±12–27 even at 1,000 deals.
- Detecting the +3 to +8 bb/100 the research expected would need roughly 10–20k deals per opponent.

**Station ablations** (400 deals, diff vs off):

| variant | diff vs off |
|---|---|
| all on | −54.5 ± 34.0 |
| `maxSpeed` (no budget, no piKL, P_max 1) | −48.9 ± 36.0 |
| `pikl:false` | −45.3 ± 34.7 |
| `locks:false, gadget:false` (range tilt only) | −44.6 ± 34.6 |
| `offEq` (off-equilibrium share) | −51.8 ± 36.2 |
| `tilt:false` | −30.6 ± 32.2 |
| `offEq + hud` (old HUD blend restored) | −37.4 ± 33.7 |
| hybrid: `legacy + hud`, tilt and locks off (old exploitation, plus the gadget weight, budget and piKL) | **+0.0 ± 0.7** |

**Why the station result goes wrong.** The old layer wins against the station through two crude but robust pieces:
- the HUD-tracker likelihood, which keeps the junk the station calls with in its range;
- one global fold shift measured against a population constant (0.42).

The new model measures every deviation against Elite's own equilibrium frequency at that spot, computed on Elite's beliefs. Those beliefs are circular against a station:
- Each call multiplies the range by σ_eq(call | h), so the junk is dropped and the believed range gets stronger.
- Against a stronger believed range, the equilibrium fold frequency is low, so "folds much less than equilibrium" never shows up.
- The per-spot fold locks therefore stay small.

That is why even max-speed exploitation does not recover it. The off-equilibrium share is the principled fix, but it learns only from showdowns and had too few of them in 400 hands. The hybrid, which keeps the old pieces and adds only the gadget weight, ties the old layer exactly against the station: the station rarely bets, so the gadget almost never fires.

**Other hybrid checks** (400 deals, diff vs off):
- over-bluffer −12.1 ± 16.5;
- stabber −2.0 ± 22.0;
- size-teller +0.7 ± 15.0;
- Intermediate +2.7 ± 19.0.

The hybrid shows no gain either.

**Safety.**

| check | result |
|---|---|
| LBR fcpa, seeds 41+51, hands=25 (800 deals): Phase 2 on | **+11.8 ± 18.3** (bar: −5.7) |
| same deals, off (current code) | −0.1 ± 18.4; paired on − off **+11.9 ± 15.9** |
| seed 41 alone: hybrid / on / off | −7.3 / +7.5 / −8.5 (hybrid − off +1.2 ± 8.9) |
| LBR fcpa+j seed 31 (700 deals): on / off | **−7.8 ± 16.3** (bar: −9.0) / −9.9 ± 17.0; paired +2.1 ± 13.8 |
| seed 51 alone: hybrid − off | −2.6 ± 12.4 |
| Elite (Phase 2 on) vs Elite (noExploit), HU 20bb, 500 deals, both predator (`nxopp=1`) | −2.6 ± 12.5: not significantly negative |

In these runs LBR uses Elite's real exploit-adjusted policy (`lastSolve.xsol`, see below). Phase 2 on is, if anything, *safer* against LBR than the old layer. With models of at most 25 hands, the old HUD blend and fold shift are deviations LBR can punish, which is the same effect `noExploit` showed in the LBR investigation (+22). Phase 2's confidence gates keep it near equilibrium at that sample size.

**So it is a trade-off, and the measurements don't settle it in Phase 2's favour.**
- Phase 2 is safer against a best responder: +11.9 ± 15.9, not significant.
- It loses the old layer's large, significant edge against the calling station: −43 ± 20. The same holds against the counter-exploiter, whose first 300 hands are station play: −32 ± 23.
- It shows no detectable gain anywhere else.

Per the brief ("if an idea doesn't pay off, leave it off behind a flag"), it ships off.

## Integrity and checks

- **Tests.** All `sim/test_*.js` pass, including the new `sim/test_p2.js`, which covers:
  - spot keys, shrinkage and the tilt hitting its targets;
  - zero gadget weight and zero locks being bit-identical to the plain solve;
  - `brValue`;
  - elapsed time visible to the seat views while the pre-action box is not;
  - separate per-bot models;
  - the save round trip and old saves without models;
  - determinism with Phase 2 on and off;
  - no model under noExploit.
- **Other tiers.** `tier_hash.js` gives **99d31d41**.
- **`p2.on:false` vs `p2.on:false, model:false`.** Identical per-deal results (40-hand dup check), so keeping the model changes no decision.
- **Headless Chrome** (file://), with Phase 2 *on* so that the worker serialisation of `wantBR`, `wantEV`, the gadget weights and the per-node locks is exercised: `?autotest=elite` (5 exploit decisions solved in the worker), `&players=9`, `?autotest=mixed&tourney=1`, `&compute=slice`. No `Uncaught` and no `JSERROR`; every day finished.
- **Pre-existing, not from this work.** Two games restored from the same save *within one jsc process* can diverge. git HEAD (959f9f3) does this too. `test_p2` therefore checks determinism without a mid-run restore.
- **LBR and exploitation.** Since LBR reads Elite's policy from `lastSolve.sol`, an exploiting Elite would be modelled wrongly: the plain solve, not the exploit mix it plays. `lastSolve.xsol` now holds the exploit-adjusted root policy of every hand, and `sim/bench/diag/dupx.js` evaluates a copy of `lbr.js` that prefers it. `sim/bench/lbr.js` itself is unchanged. **The bench owner should switch `lbr.js` to `last.xsol || last.sol` at its three read sites.**
- **Not done.**
  - The 100bb runs were not done.
  - A bot-pool refit of the archetype priors was not done: the clusters are the 2009 human ones.
  - The optional Exp3 bandit over strengths was not done.

## Next

1. Fix the circular equilibrium reference. Compute locks and frequency deviations against an equilibrium of the *untilted*, wider prior range, or against the population prior, the way the old shift does. Learn the off-equilibrium share from frequency excess as well as from showdowns.
2. Bench at powered sizes: 10k+ deals per opponent, with the bench's `gates.sh`.
3. Candidate shipping config once that is fixed: the hybrid (old layer plus the gadget weight) for its safety properties. It has to be benched against LBR and fcpa+j first.

# Phase 3 preflop regression check and tilt

## Was there a regression vs the Beginner / Intermediate tiers?

The quick gate run had Elite HU 20bb vs Beginner at about −6 bb/100 (800 Elite hands), against +36 before Phase 2. That was
noise. These are paired duplicate runs: `sim/bench/dup.js`, det=1 caps=0.35, depth 20, seed 301, 6 long sessions × 500 deals
= **3000 deals** (6000 Elite seat-hands) per run. The code was frozen copies loaded with `jsroot=` (git HEAD 0a6a53f and git
959f9f3). The CI is 95% on the per-deal AIVAT difference (`sim/bench/diag/pfx_pair.py`).

| HU 20bb vs | HEAD (pfx on) | 959f9f3 | HEAD − 959f9f3 | HEAD pfx on − off |
|---|---|---|---|---|
| Beginner | +35.6 ± 9.8 | +34.6 ± 9.4 | **+1.0 ± 10.7** | +1.0 ± 10.7 |
| Intermediate | +20.4 ± 6.5 | +22.5 ± 6.4 | **−2.2 ± 7.4** | −2.2 ± 7.4 |

- **No drop.** The 400-deal quick gates, paired on their shared seed 101, gave −22.7 ± 27.9 (Beginner) and +2.5 ± 18.7
  (Intermediate). Both are well inside their noise.
- **HEAD with `pfx:{"on":false}` gives the same result as 959f9f3, per deal, in both matchups.** So in HU everything else
  in bbd3734/0a6a53f leaves decisions unchanged:
  - the postflop model, which still runs with p2.on=false;
  - the solver lock/gadget hooks;
  - timing;
  - the 6-max-only BB chart.
- The paired CI is barely narrower than the unpaired one. Long sessions diverge after the first different decision, because
  the AI RNG is not reseeded per hand. So pairing gives little variance reduction here.
- pfx is worth about 0 against both tiers (+1.0 ± 10.7, −2.2 ± 7.4). It is not costing money, so the preflop code was not
  changed. `sim/bench/diag/pfx_spots.js` (pfx deviations per hand, aligned with dup.js tagRows) is added for future
  spot-level attribution. It was not needed here.

## Tilt read (prof.tilt) precision

The gate's default tilt source is `om.cp.score` (the P.OppModel change point, not touched here). `prof.tilt` is Elite-only:
it lives in Elite's per-bot store, is set in elite.js afterHand, and is read in its call-shift and range-alpha code. It used
to fire on any single loss ≥ 0.45 stack (or a bad beat) within the last 20 hands, plus a VPIP/aggression EWMA shift. The new
read is loss pressure × behaviour:
- `tL` = losses in starting stacks, decayed 0.85 per played pot (or per loss) and paid back by wins.
- An episode opens at `tL` ≥ 1.2 stacks and lasts 8 hands.
- The score is `clamp((peak − 1.2)/0.6) × (0.1 + 0.9 × behavioural shift)`. A loss alone reads at most 0.1, which is below
  every gate threshold.
- `lastBig`, which P.OppModel reads, is unchanged.

The constants were fitted offline:
- Data: `sim/bench/diag/tilt_rows.js` (scripted tilters vs baseline: public per-hand features plus the true tilt state).
- Evaluation: `sim/bench/diag/tilt_eval.py`.
- Fit on HU seed 1 and 6-max seed 2.
- Held out: HU seed 3, HU 50bb seed 5, 6-max seed 4. At t=0.15, precision went 0.13–0.34 → 0.55–0.73 and AUC
  0.79–0.89 → 0.86–0.91.

Validation with Elite, real `dup.js` vs s:tilter, frozen copies new vs old tilt code, `bySource["prof.tilt"]`:

| | AUC | t0.15 P / R | t0.25 P / R | t0.40 P / R | Elite bb/100 new − old |
|---|---|---|---|---|---|
| HU 20bb, 1200 deals, old | 0.765 | 0.29 / 0.73 | 0.34 / 0.71 | 0.40 / 0.65 | |
| HU 20bb, 1200 deals, new | 0.847 | **0.72 / 0.68** | 0.76 / 0.64 | 0.78 / 0.56 | −1.2 ± 11.4 |
| 6-max 20bb, 300 deals, old | 0.787 | 0.28 / 0.75 | 0.32 / 0.68 | 0.38 / 0.57 | |
| 6-max 20bb, 300 deals, new | 0.852 | **0.56 / 0.67** | 0.57 / 0.61 | 0.61 / 0.57 | +8.4 ± 9.3 |

- **Precision roughly doubles, and recall drops by about 0.05–0.08.**
- The EV effect is not significant either way.
- **Caveat:** the bench tilter is triggered by losses over its recent pots, and the read is built from public loss
  pressure. It fits this bot by construction. Its behavioural factor is generic, but the loss-pressure constants are tuned
  to this bench.
- Other tiers are unchanged: `tier_hash` gives 99d31d41. All `sim/test_*.js` pass, and the 4 headless Chrome autotests are clean.

# Phase 3 postflop exploitation (2026-11-24)

On branch `phase3-wip`. Goal: fix Phase 2's circular comparison point and get postflop exploitation that earns against weak opponents while staying safe.

**Verdict: built, measured, shipped OFF (`CONFIG.p3.on = false`).**
- No opponent showed a significant paired gain over the pre-Phase-2 layer ("off").
- No opponent showed a significant loss with the best variant either.
- The pieces that change Elite's beliefs or its response to bets (model likelihood, model gadget, check-frequency lock) each measured negative in small runs.
- The shipped defaults are the best variant (fold-frequency locks only), so `p3.on: true` turns on a neutral, safe layer.
- With `p3.on` false, decisions are bit-identical to before. This was checked per deal against a frozen copy of the code from before the change (40 stabber deals), and the non-Elite hash is still 99d31d41.

## Design

All of Phase 3 runs in the normal decision solve: there is no second exploit solve, no budget and no piKL. The pre-Phase-2 layer is kept as the base: the HUD-tracker blend, and the global fold shift on any node without a Phase 3 target. The Phase 2 node model (`P.OppModel`) supplies the data.

- **Fold-frequency target locks** (`solver.js` `fqLocked`, `spec.lock.fq`).
  - Covers the opponent's nodes facing Elite's bets on the current street, by bets so far (1, 2+) and size bucket (5).
  - The lock moves the node's own reach-weighted fold frequency f to logistic(logit f + lor), using one weak-weighted shift in [−1, 1] found by bisection.
  - lor is measured where the deviation was observed: it is the opponent's decayed fold count against the equilibrium fold frequency recorded at the same instances.
  - Because the offset is an odds ratio applied to the node's own frequency, the deviation carries over consistently even if the beliefs at that node are narrower or wider than when it was observed. This is the fix for Phase 2's circular reference: Phase 2 compared against a reference that moved with the narrowed beliefs.
- **lor** (`foldLor`) = P_max × [w·lor_spot + (1 − w)·c_pool·lor_pool].
  - w = n / (n + s).
  - lor_spot comes from `p3Post`: a plain back-off k3 → k2 → k1, each level shrunk to its parent with N0 = 4 pseudo-counts and the top level to the recorded equilibrium. Phase 2's `OppModel.post` re-centres every level on equilibrium and needed about 4× the data to move: after 100 hands it read a stabber's 85% stab as 49%.
  - lor_pool comes from a pooled read over all facing-bet spots on the same street (`foldPool`). A station is bet into only 2–3 times per spot per 100 hands, so spot reads alone almost never fire.
  - Each part counts only if |p − eq| / sd ≥ 1.
- **Tried and switched off** (all still in the code as flags):
  - `lik`: the model likelihood for range updates. Excess takers are spread over the hands equilibrium does not take the action with, l = σ + (1−σ)(F − p)/(1 − p), so a station's junk calls stay in its range. A deficit uses the Phase 2 value / bluff tilt.
  - `gadget`: the model-weighted safe re-solve, with the weight taken from `p3Post`.
  - `chk`: a check-frequency target at the opponent's nodes that are not facing a bet, aimed at stabbers.
  - `dDef`: a value lean for deficit tilts.
  - `spread`.
  - The un-pooled v1.

## Results

Setup: HU 20bb, det caps 0.35, `elite:predator`, seed 7, long-memory sessions of 1,000 hands per seat rotation (6-max: 1,000 deals × 6 seats). Diff = paired per deal (AIVAT, bb/100, 95% CI) against off, on the same deals. Off was run on a frozen copy of the pre-change code (`jsroot`).

**Shipped-default variant (locks only, pooled per street, N0 4) vs off:**

| opponent | deals | on | off | diff (on − off) |
|---|---|---|---|---|
| calling station | 2,000 | +67.2 ± 14.4 | +71.2 ± 14.9 | −3.9 ± 13.6 |
| over-folder | 2,000 | +8.9 ± 8.4 | +6.1 ± 7.9 | +2.7 ± 7.9 |
| stabber (2 × 600-deal sessions) | 1,200 | +19.0 ± 13.0 | +10.6 ± 13.3 | +8.5 ± 13.3 |
| counter-exploiter (all) | 2,000 | +30.7 ± 10.8 | +25.5 ± 10.5 | +5.2 ± 10.3 |
| counter, after its switch (hands ≥ 300) | 1,400 | +4.1 ± 9.9 | +1.0 ± 9.4 | +3.1 ± 10.5 |
| Beginner | 2,000 | +42.7 ± 10.2 | +38.7 ± 10.5 | +4.0 ± 12.5 |
| Intermediate | 2,000 | +18.6 ± 7.8 | +19.2 ± 7.6 | −0.6 ± 9.0 |
| Advanced | 2,000 | +12.5 ± 6.1 | +12.9 ± 6.1 | −0.4 ± 6.6 |
| 6-max station | 1,000 | +74.2 ± 11.4 | +75.8 ± 11.6 | −1.6 ± 5.5 |
| 6-max Beginner | 1,000 | +43.5 ± 10.3 | +43.5 ± 10.3 | 0.0 (identical) |
| 6-max Intermediate | 1,000 | +12.6 ± 5.6 | +9.7 ± 5.3 | +2.9 ± 3.2 |

In 6-max, Phase 3 only acts in heads-up postflop pots. Against the 6-max Beginner it never changed a decision.

**Variants vs off** (paired, first deals of the same sessions):

| variant | station | stabber | over-folder |
|---|---|---|---|
| v1: spot locks (Phase 2 posterior) + lik + gadget, 400 deals | −21.8 ± 33.3 | −14.1 ± 23.5 | +0.2 ± 16.7 |
| v2: + pooled reads (all streets) + chk, 400 | +9.4 ± 30.6 | −18.0 ± 23.9 | −13.0 ± 20.0 |
| v3a: v2 + p3Post (N0 4), 400 | +5.3 ± 29.0 | −10.6 ± 23.7 | −16.1 ± 17.9 |
| v3b: v3a + gadget weight 0.95, 400 | — | −23.0 ± 24.3 | — |
| v4 (per-street pool, over-folder ablations, 400): all / chk off / lik off / locks off | — | — | −11.8 / −9.7 / −2.8 / −6.6 (each ± ~18) |
| v5 locks only + chk, 1,000 | −12.3 ± 17.7 | +5.7 ± 15.2 | −5.3 ± 11.5 |
| v5 locks only (shipped default), 1,000 | +1.3 ± 19.7 | +7.8 ± 15.7 | +0.6 ± 11.4 |

**Safety, with the shipped-default variant on:**

| check | result |
|---|---|
| LBR fcpa+j, 40 × 25-hand sessions (1,000 deals), Elite's result: on / off | −1.7 ± 14.4 / −7.0 ± 14.7; paired on − off **+5.3 ± 6.3**. LBR is not positive-significant and on is not worse than off. |
| counter-exploiter after its switch (Elite's result) | +4.1 ± 9.9: the counter does not win |
| Elite (on) vs noExploit Elite, both predator, `nxopp=1`, 1,000 deals | +0.4 ± 7.0: not negative |

LBR here reads `lastSolve.sol`. With Phase 3 that is the decision solve itself, locks included, so LBR sees the real policy (no `xsol` needed).

## Reading

- The fixed comparison point works mechanically. Reads now move fast: a stabber's check frequency reaches lor −1.9 by hand 30 (Phase 2: −0.4). A station's flop fold lock is −1 to −2 once the pool has data.
- It still does not show up as money. Three reasons:
  1. **Few exploitable postflop spots at 20bb HU.** Many pots end preflop or with an early all-in. The over-folder is c-bet into only a few times per 100 hands, and off already wins only +6 against it.
  2. **Shallow solves.** At caps 0.35 a solve runs 38–90 iterations. A lock changes the opponent's response inside the tree, but the averaged root strategy moves little.
  3. **The model-belief pieces lose.**
     - Calling the stabber's stabs much more often (gadget at 0.95) measured −23 ± 24. Its stab range wins the later streets it keeps stabbing, so "calls down wider" is not free.
     - The likelihood and the check lock hurt the station and the over-folder in every small run.
     - These are all within noise individually, but every sign points the same way, so they stay off.
- Detecting the 3–8 bb/100 effects that remain plausible needs about 10k deals per opponent. That is beyond this session's compute: a 1,000-deal stabber session takes 30–75 minutes.

## Files

- `js/ai/elite.js` (postflop only): `CONFIG.p3`, `p3Post`, `foldPool`, `foldLor`, `p3Plan`; the Phase 3 likelihood in `p2Post`; hooks in `postAct`, `solveFor` and `postflopDecide`. `p2model()` is also true when `p3.on`. The path tag gets `:p3`, and `P.EliteDiag.p3` / `.p3obs` are dev logs.
- `js/ai/solver.js`: `locked(node, st, rO)` gets the reach. New `fqLocked`. `spec.lock.fq`, with key street×10 for check targets.
- `js/ai/compute.js`: `lock.fq` is in the replay fingerprint. The spec is plain data, so the worker needs nothing else. Headless Chrome was run with `p3.on` true from a scratch copy: `autotest=elite` in worker and slice mode, no errors. It was not verified that a lock fired during those runs.
- `sim/test_p2.js`: Phase 3 tests.
  - The fq lock hits logistic(logit f + lor), and a lock with no entries equals the plain solve.
  - Phase 3 on is deterministic and makes plans.
  - Phase 3 off: keeping the model changes no decision.
- `sim/bench/diag/dupx.js`: new `p3=` switch. `sim/bench/diag/p2log.js`: new `dump=1` option.

## Left

1. Powered runs (10k+ deals) of the locks-only variant. It is safe to ship on if a gain appears.
2. Exploit at real browser iteration counts (caps 1). The locks may matter more when solves converge.
3. 100bb, where there are more postflop spots.
4. A station-specific value-sizing test: overbets into a fold lock of −2.
5. Why the model gadget against the stabber loses. A trace of the turn and river after flop calls would show it.


## Phase 4 confirmation at browser search and 100bb

The full tables and the decision are in `research/elite-v2.md`, section "Phase 4". Summary:
- p3 on − off at caps 1, HU, predator: station 20bb **+19.4 ± 16.3** (1,500 deals); station 100bb **−128 ± 101** (1,000 deals); stabber, Beginner and Intermediate not significant.
- p3 stays off.
- Raw outputs, plus `pair.py` and `one.py`, were in the session scratchpad `p4/`. They are not kept in the repo.


## M0: deep-stack LBR and elite-ref

Roadmap `research/roadmap-world-class.md` §3 M0, part 2. No file under `js/` changed; `sim/bench/diag/tier_hash.js -- root=.` still gives `99d31d41` (9,164 actions).

### elite-ref: a frozen Elite for paired runs

- **Snapshot:** `sim/bench/ref/elite-ref/js/ai/` holds byte-identical copies of `opponentModel.js`, `solver.js`, `elite_preflop.js`, `elite.js` and all 46 `pf/*.js` charts, as they were in `js/` at commit `309417d`. `MANIFEST.md5` lists their md5s. Git stores identical blobs once, so the copy adds no repository size.
- **Loader:** `BENCH.loadRef(name)` in `sim/bench/lib.js` evaluates the snapshot into a namespace of its own, `Object.create(Poker)`.
  - Cards, engine, equity, ranges, Brain (Elite's fallback), Psyche and the Game itself come from the live tree. They are not frozen.
  - The snapshot's `elite.js` is patched at load time so it never fetches a chart from the live `js/ai/pf/`. The ref's charts are all preloaded from the snapshot.
  - The loader checks that Elite, Solver, ElitePreflop(N/Index), OppModel and Model are the ref's own objects, not the live ones.
- **Why not the old `oldjs=`/`impl` path:** it speaks the old shared-store API. It passes a Game proxy, which shows the full state, instead of the per-seat `eliteView` that the current Elite expects.
- **How a ref seat is driven:** the bench wraps `P.Elite.decide/preAct/postAct/afterHand/thinkPlan` with a dispatcher. Any seat whose bot carries `eliteRef` is routed to the frozen module with exactly the same views as the live Elite.
  - The shipped game never sets `eliteRef`, so this is bench-only.
  - The ref has its own CONFIG, including its own frozen det-mode iteration caps (`SEARCH.iterCap`, scaled by `caps=`). `cfg=` and `econf=` touch only the live Elite. `oppconf=` and `tgtconf=` on a ref seat apply to the ref's CONFIG.
- **Usage:** `jsc sim/bench/dup.js -- ref=elite-ref [opp=ref|ref:<arch>] ...`. With `ref=` and no `opp=`, the opponent defaults to `ref`, and `target=ref` also works. The output JSON carries `ref` and `refEliteDecisions`.
- **Smoke test `sim/bench/test_ref.sh`** (HU 20bb, 2×12 deals, seed 5, caps 0.35, about 1 minute). All checks PASS:
  1. Elite vs elite-ref with the same archetype pairs to exactly 0 on every deal (24 deals, 76 ref decisions, max |deal| = 0.0000 bb).
     - With the default archetype cycling, the two seats play different archetypes and the result is not 0 (+5.2 ± 10.2). Check 1b instead confirms that Elite vs elite-ref then equals Elite vs Elite deal for deal.
  2. elite-ref as the target vs Advanced reproduces the live Elite deal for deal (+15.15 both).
  3. `econf=noExploit:true`, a live-only switch, leaves elite-ref's results bit-identical, so the namespaces are isolated.
  4. The snapshot md5s match `MANIFEST.md5`.

  Checks 1, 1b and 2 hold only while `js/` equals the snapshot. After the first Elite change they become the measurement: a paired head-to-head vs elite-ref.

### LBR at 100bb and 200bb heads-up

`lbr.js` needed no change for depth: pot, legal sizes and stacks come from the engine, and the preflop jam of `+j` is `maxTo`.

**Configuration:** `dup.js opp=lbr:<set> n=2 depth=100|200 hands=25 caps=0.35 perdeal=1 tags=1`, with the defaults det=1 and rs=1, and the shipped CONFIG. The 25-deal blocks and caps 0.35 are the same as the 20bb gate-4b runs (`pfx_bench.sh lbr`, seeds 31/41/51).
- Seeds: 7 (the calibration run, 4 processes, maxsecs 240) plus 11 and 12 (8 processes, maxsecs 1150).
- The fcpa and fcpa+j runs share their seeds, so they play the same deals.
- Total compute: 3.2 process-hours.

**Throughput is the headline problem.**
- The informed LBR at depth runs at 0.24–0.32 hands/s per process with 4 processes running, and 0.13–0.15 with 8.
  - Each LBR raise costs a cloned-game Elite solve, and every preflop Elite action costs a 169-class probe.
  - Phase 0's 1.8 hands/s was with the blinded LBR.
- So the roadmap's "16k deals ≈ 3 process-hours" is off by about 10×.
- The per-deal AIVAT SD is 9.2 bb at 100bb and 15.5 bb at 200bb (20bb: about 3.5–5).
- Cost of a tighter CI at the 8-process rate:

| Depth | Target CI | Deals needed | Process-hours |
|---|---|---|---|
| 100bb | ±20 bb/100 | about 8k | about 32 |
| 200bb | ±20 bb/100 | about 23k | about 90 |
| either | ±5 bb/100 | 16× more | 16× more |

**Results** (Elite's bb/100, dup + AIVAT-lite, 95% CI, 200 deals = 400 Elite hands per arm):

| depth | LBR fcpa | LBR fcpa+j |
|---|---|---|
| 20bb (elite-v2.md gate 4b, shipped config) | −5.7 ± 16.3 (1,050 deals) | −9.0 ± 10.0 (2,175) / −2.3 ± 14.9 (1,050) |
| **100bb** | **−11.6 ± 133.2** | **−11.3 ± 121.5** |
| **200bb** | **−1.4 ± 215.5** | **−1.9 ± 215.5** |

- **At this sample size these numbers say nothing about the total.** They are compatible with anything from LBR winning about 2 bb/hand to Elite winning that much.
- The point estimates sit close to 0, like at 20bb, but the CIs are 8–13× wider.
- At 200bb, fcpa and fcpa+j are nearly identical: LBR essentially never jams 200bb preflop. At 100bb it does.

**Leak spots (the useful output).** Tags are per Elite seat-hand. Lines are written in action order:
- `O` is LBR and `E` is Elite. `c`/`k`/`b`/`r`/`a`/`f` stand for call, check, bet, raise, all-in and fold, and `|` marks a new street.
- In HU, the SB acts first preflop and the BB acts first postflop. LBR's preflop options are only {fold, call}, plus all-in with `+j`. So when Elite is the BB, every pot is a limped pot that Elite either checks (`Oc Ek`) or iso-raises (`Oc Er Oc`).

Fold frequencies below are over both variants unless noted. The two variants share deals, so the counts are correlated.

1. **Elite overfolds as the BB to a pot-sized flop bet after checking.** Facing a pot bet, the minimum defence frequency is 50%. Elite folds 63–71% at both depths and in both pot types.

   | Spot | 100bb fold rate | 200bb fold rate | Cost of the folds |
   |---|---|---|---|
   | Iso-raised pot `Oc Er Oc \| Ek Ob` | 70% (45/64) | 70% (61/87) | −16 ± 5 (100bb), −22 ± 6 (200bb) |
   | Limped pot `Oc Ek \| Ek Ob` | 69% (59/86) | 63% (52/82) | −8 ± 2 (100bb), −6 ± 2 (200bb) |
   | Turn, same lines | 64–79% | 64–79% | — |

   - Costs are the bb/100 contribution of those fold lines.
   - This is the deep-stack version of the 20bb `Oc Ek` leak above (−19.0 ± 12.6 at 20bb). It now also appears in Elite's own raised pots.
   - LBR bets only when its own EV is positive, so the cost lines are not a counterfactual. The fold frequency is the cleaner signal: Elite folds 69–70% where the defence frequency is 50%.
2. **Elite folds as the BB after c-betting the iso-raised pot and facing LBR's pot raise** (`Oc Er Oc | Eb Or Ef`). It folds 52% (35/67) at 100bb and 38% (27/71) at 200bb. Cost −44 ± 19 (100bb, fcpa only) and −23 ± 13 (200bb).
   - That is about −8 bb per fold: Elite's c-bets are big, and the stack-to-pot ratio is deep.
   - The fold rate itself is not far from the defence frequency against a pot raise. The likely problem is c-bet range construction, too many c-bets that cannot continue, rather than the fold decision. This needs a solver-side look.
3. **Preflop, 100bb, fcpa+j: after Elite iso-raises LBR's limp, Elite folds 26 of 27 times to LBR's 100bb jam** (`Oc Er Oa Ef`). Cost −24 ± 9 bb/100; the single call won +39 bb.
   - Against a jam that risks about 96bb to win about 4bb, LBR's bluffs need more than 96% folds to profit on their own. Elite is at 96%, with its whole iso range folding except the top 1 combo in 27.
   - The likely cause is the 100bb HU chart's iso-vs-jam node, or the call-off threshold.
   - This only exists with `+j`. At 200bb LBR doesn't jam.
4. **Offsetting gains:** Elite as the SB raising and getting called (`Er Oc`) is +38 ± 40 (100bb) and +82 ± 77 (200bb). Elite's bets that win without showdown are +8 to +21 bb per hand.

**Most promising fixes for M1/M3:**
- First, the BB's flop defence after checking, in both limped and iso-raised pots. Check whether the flop solve's check range at depth is too weak or whether the leaf values at 100bb+ undervalue calling.
- Then the 100bb iso-vs-jam preflop node.

Raw outputs, plus `agg.py` and `freq.py`, are in the session scratchpad (`m0/`). They are not kept in the repo.


## M0 fixes

Branch `m0-fixes` (from main @e8ba29d), not merged or deployed. The four Elite issues the deep-stack LBR runs and the Slumbot baseline found, plus the path-tag mislabel. `sim/bench/diag/tier_hash.js -- root=.` still gives `99d31d41` (9,164 actions). All 16 `sim/test_*.js` (including the new `sim/test_m0fix.js`, 19 checks), `sim/bench/test_aivat.js`, `test_pairing.js` and `ext/test_proto.js` pass. `test_ref.sh`: see "Checks" below.

All bench runs: `dup.js` det=1 caps=0.35 rs=1, HU, AIVAT-lite, 95% CIs. "Paired" = per-deal difference of the live Elite and the frozen `elite-ref` on identical deals (`sim/bench/m0fix_bench.sh`, pairing script in the session scratchpad).

### 1. Postflop all-in (js/ai/solver.js)

**Bug.** `buildTree` pushed `capTo` (all-in) into every bet/raise list. At 200bb Elite shoved 199bb into a 2bb pot. In the Slumbot baseline it did this 26 times in the first 900 hands (net −312 bb, mostly +1bb wins and two −200bb losses).

**Fix.** All-in is a bet/raise option only when the chips it adds beyond a call are at most `JAM_MAX` (12) × the pot after that call (a bet: × the pot), or when a listed size already rounds up to it (≥ 0.67 of the stack, unchanged). Calling an all-in is always possible; an opponent's real off-tree shove still enters the root via `extraTo` and the safe gadget. The 3-way tree (`Solver3`) uses the same rule. `spec.jamMax = Infinity` restores the old tree.

**Threshold, by solver quality** (`sim/bench/diag/allin_spr.js`). Real HU 200bb Elite decision spots (Elite vs Advanced, no bet facing), stacks rescaled to SPR 3/6/12/40. Each candidate tree is solved at Elite's det cap (caps 0.35), then scored in the full tree (all-in everywhere): each player's nodes are locked to the candidate's strategy where the action exists, the rest is re-solved (800 iterations), and `gLoss` = guaranteed value of a free full-tree solve minus the candidate's, % of the root pot, averaged over both players. Spots per cell in brackets.

| street | SPR | old (always all-in) | jm2 | jm3 | jm4 | jm6 | **jm8** |
|---|---|---|---|---|---|---|---|
| flop | 3 | 0.18 (6) | 0.30 (2) | 0.19 (2) | 0.18 | 0.17 (4) | 0.17 |
| flop | 6 | 0.22 | 0.93 | 1.15 | 0.27 | 0.22 | 0.22 |
| flop | 12 | 0.40 | 1.44 (1) | 1.44 (1) | 0.89 | 0.61 | 0.35 |
| flop | 40 | 1.14 | 1.07 | 1.46 | 0.93 | 0.71 | 0.97 |
| turn | 3 | 0.09 (7) | 0.13 (3) | 0.13 | 0.09 | 0.06 (4) | 0.06 |
| turn | 6 | 0.20 | 0.67 | 0.15 | 0.17 | 0.22 | 0.22 |
| turn | 12 | 0.35 | 0.25 | 0.13 | 0.26 | 0.34 | 0.34 |
| turn | 40 | 1.07 | 0.21 | 0.21 | 0.34 | 0.51 | 0.51 |
| river | 3 | 0.27 (10) | 0.34 (4) | 0.33 | 0.27 | 0.22 (6) | 0.22 |
| river | 6 | 0.47 | 1.61 | 1.73 | 0.21 | 0.36 | 0.36 |
| river | 12 | 1.07 | 1.69 | 1.76 | 1.13 | 0.85 | 0.40 |
| river | 40 | 2.73 | 1.11 | 1.40 | 1.11 | 1.02 | 1.05 |

- The "≤ 2–3× pot" rule suggested in the brief is too tight: jm2/jm3 lose 1–1.7% of the pot at SPR 6–12 on the flop and river (the threat of a jam over a bet matters even when it is rarely used).
- jm8 is never worse than the old tree beyond noise and is 0.6–1.7% pot better at SPR 40, where the always-all-in tree is badly under-converged at the det cap (its own exploitability 1.3–3.5% pot vs 0.4–1.0%).
- **First shipped as `JAM_MAX = 8`, then raised to 12.** With 8, the 20bb limped-pot bet-jam (19bb into 2bb = 9.5×) disappeared, and the 20bb gate vs `s:station` came out **−18.8 ± 17.6** bb/100 paired (table in "Measurements"): a station pays off those value shoves. 12 is the same tree as the old one at every SPR ≤ 12 (where 8 already matched the old tree in quality) and still removes the 50–100× shoves. Every heads-up 20bb tree is then identical to before (SPR ≤ 9.5), so at 20bb HU the live Elite equals `elite-ref` deal for deal (`test_ref.sh` checks 1/1b/2 pass again). At 200bb into a 2bb pot the largest all-in left in the tree is 9.5× the pot after a call (`test_m0fix.js`).
- Check of the shipped value (river, 6 new spots, seed 2, SPR 12/20/40): jm12 0.47 (SPR 12, identical to old) and 0.66 ± 0.30 at SPR 20–40, against old 1.10 ± 0.34 and jm8 1.12 ± 0.49. Its own exploitability at the cap: 0.54% vs 1.42% pot for the old tree.
- Single-spot values are noisy (±0.3–1% pot); the table is for ranking only.

### 2. Heads-up preflop charts (sim/solve_preflop.js n=2, js/ai/pf/pf2n*.js)

**Problem.** HU used the 5-max no-ante chart with three folds in front, solved 6–100bb, so 200bb HU played the 100bb chart (notes said "chart 200bb"). Worse, the 5-max model makes the SB act **first** postflop (`POST` order), so the HU SB was modelled out of position.

**Solves.** `n=2` now puts the SB (button) last postflop; `sbopen=`/`iso=` override sizes. n=5 and n=6 output are byte-identical to before (checked at 300k iterations), and rebuilding all charts from the main checkout's `sim/pf_out` reproduces every shipped file byte for byte. 100/150/200bb, 400M iterations each (~6 min per depth, 2 processes, ≈15 process-minutes in total), SB open 2.5bb (best SB EV of 2.0/2.5/3.0 in the model at both 100 and 200bb, by 0.003–0.005 bb/hand, i.e. within noise), iso 3.5bb, 3-bet 3.7×, 4-bet 2.2×. Convergence (4M-deal sampled best response): NashConv in-sample 0.0044 / 0.0043 / 0.0051 bb/hand, held-out ≤ 0. 12 nodes kept per depth (reach ≥ 0.0004); the SB first-in jam and over-limp/over-open jams are pruned (they use `allInCall` with the push/fold cap, as before).

| HU, SB first in | fold | limp | raise |
|---|---|---|---|
| 5-max chart at 100bb (old HU) | 37.2% | 32.7% | 30.2% |
| HU chart 100bb | 14.0% | 32.2% | 53.8% |
| HU chart 200bb | 13.3% | 34.4% | 52.2% |

BB vs a limp: iso 43.2% (100bb) / 41.9% (200bb), was 43.9%.

**SB limping is not an artefact of the mapping.** The properly in-position HU solve limps the same ~32–34% as the 5-max mapping did. What the mapping got wrong was the folds (37% vs 14%): the out-of-position SB played far too tight. Limping stays a model output of this abstraction (equity-realisation leaves, one iso size), not a bug.

**Wiring.** `CONFIG.pfHU` (default on): a heads-up hand whose effective starting stack is ≥ 0.9 × the shallowest HU depth (≥ 90bb) uses K = 2 (`pfHistory` keys without the "fff" prefix, interpolated 100/150/200bb in log depth, clamped above 200bb). Below that, with antes, or while the file is loading in the browser, HU keeps the 5-max chart, so **20bb play is unchanged by this part**. The pfx exploitation layer's postflop order is fixed for K = 2. The files load lazily like the n-max charts (10 KB total). The notes now name the chart used: "chart HU 200bb", "chart 100bb (200bb deep)" for the 5-max fallback.

### 3. 100bb iso-then-jam (`Oc Er Oa Ef`): not a call-off leak

`sim/bench/diag/isojam.js` takes Elite's chart iso range and vs-jam call probabilities, builds LBR's jam set by LBR's own rule (limps 100%; facing the iso, jam iff exact all-in EV beats both fold and check-down call), and compares Elite's call-off with the best response to that jam set.

| chart | Elite calls (share of iso range) | LBR jams (share of its limps) | best response to LBR's jams calls | best response to the chart's own jam range |
|---|---|---|---|---|
| 5-max, 100bb (old) | 10.7% | 3.5% | 3.1% | 5.1% |
| HU, 100bb (new) | 12.6% | 6.0% | 6.3% | – (eq. jam range ≈ 0) |
| HU, 200bb (new) | 6.6% | 1.7% | 2.2% | – |

- Against what LBR actually jams (its traps: the top few percent it limped), Elite already calls **more** than the best response. Folding 26 of 27 was right; calling wider would lose more. The −24 ± 9 bb/100 in M0 is the iso raise lost to a limp-trap jam, which the fold line records but is not a counterfactual loss of the call-off decision.
- LBR's gain from jamming over its best other option is small: 0.10 (old) / 0.13 (HU 100bb) / 0.07 (HU 200bb) bb per limped hand that faces an iso.
- **No change made.** Exploiting a 100% limper (iso less, or wider calls once the opponent shows it jams weak) is exploitation, gated by evidence (M5), not a chart fix.

### 4. BB over-folding facing a pot-sized bet after checking

Decision-level, new code, 100bb, Elite vs LBR fcpa (`limp.js` with the new `pl=` option, seed 11, 150 hands, `dump=1`; `limpref.js` re-solves of the 8 facing-pot-bet spots):

| | Elite's range-level fold vs a pot bet |
|---|---|
| in the game (shipped gadget, det cap) | 0.562 (flop 0.60 / 26 spots `Oc Ek`; iso pots 0.52–0.59) |
| same spec re-solved at the cap | 0.554 |
| 600 iterations, k4 leaf | 0.557 |
| no gadget worst case (`enter`: every prior hand bets) | 0.473 |
| gadget alt values − 25% pot | 0.485 |

- **Iterations and leaves are ruled out** at 100bb too (±1 pp). The leaf's single 0.66-pot continuation bet, if anything, under-states later pressure, i.e. it favours calling.
- **The Resolve gadget is worth 8–9 pp of folding.** Without it Elite defends at about MDF (47% folds vs 50%). The gadget answers a worst-case, value-heavy entering range. LBR instead bets almost everything after a check (50 of its 64 decisions after Elite's check in this run, 78%), which the gadget cannot know.
- **Beliefs.** The HU chart changes the modelled SB limp range (32% limps of a 14%-fold, 54%-raise first-in strategy; before 33% of a 37%-fold strategy). LBR limps 100%, so its true range is still wider and weaker than either chart's.
- The M0 counts (63–79% folds of actual decisions) are higher than the range frequencies (≈ 56–60%) because LBR bets more often into weak Elite holdings: the observed decisions are a biased sample of the range.
- **Not fixed here.** Without M1, the remaining levers are (a) a less conservative safe re-solve (Reach/Maxmargin gadgets, Brown & Sandholm 2017), which keeps safety but needs the gifts from earlier decisions and so a blueprint to compute them; (b) frequency-gated exploitation of an opponent that bets far more often than equilibrium after a check, which is the Phase 2/3 machinery (shipped off; no gain inside 25-hand models). Both are listed for M1/M5.
- **c-bet then fold to a raise (`Eb Or Ef`).** In these spots Elite's response to LBR's pot raise now often includes a jam (28–30% of its range; e.g. a 96bb shove over a 17.6bb raise into 35bb, 2.2× the pot after the call), which was there before too. The c-bet range construction itself (sizes, which hands c-bet) is a blueprint question: M1/M3.

### 5. Path tag

Without `P.EliteDiag`, a chart decision was never tagged, so the logged path was `pre:fallback:other`. It is now `pre:chart` (`pre:chart:limpers`); the diag path is unchanged.

### Measurements

**20bb gate set, paired new − elite-ref** (`target=elite` and `target=ref` on the same deals, hands=50 per block, maxsecs 1500 each). Run with the intermediate `JAM_MAX = 8` (commit b0a3d33):

| opponent | deals | new | elite-ref | **paired new − ref** | identical deals |
|---|---|---|---|---|---|
| Advanced | 2,000 | +13.09 ± 5.66 | +12.15 ± 5.57 | **+0.93 ± 3.35** | 1,809 |
| Intermediate | 2,000 | +12.83 ± 8.24 | +14.13 ± 8.17 | **−1.30 ± 4.73** | 1,745 |
| Beginner | 1,050 | +49.29 ± 16.24 | +42.97 ± 16.20 | **+6.32 ± 12.99** | 775 |
| s:station | 700 | +42.34 ± 23.80 | +61.18 ± 22.61 | **−18.84 ± 17.55** | 461 |
| pooled | 5,750 | | | −1.27 ± 3.78 | 4,790 |

The station result is a significant regression (the CI just excludes 0), so `JAM_MAX` went to 12. With 12 every 20bb heads-up tree is the old one and the HU charts are not used below 90bb, so **at 20bb HU the shipped branch is the old Elite, deal for deal**: `test_ref.sh` (run with its six jobs sequential) passes all four checks again: 1 (24 deals, 76 ref decisions, max |deal| 0.0000 bb), 1b (+5.18 vs +5.18), 2 (+15.15 both), 3, and 4 (md5). The 20bb gates therefore cannot regress, and the 20bb head-to-head vs elite-ref is exactly 0 by construction (the planned 20bb h2h run was dropped).

**LBR at 100/200bb on the M0 deals** (same seeds 11/12, 3 × 25 deals each, `tags=1`, JAM_MAX 12; paired per deal against the M0 runs kept in the session scratchpad `m0/run/`). Elite bb/100, dup + AIVAT-lite:

| run | new | M0 (main) | paired new − M0 |
|---|---|---|---|
| 100bb fcpa+j s11 | −174.8 ± 197.9 | −125.0 ± 239.3 | −49.8 ± 211.5 |
| 100bb fcpa+j s12 | +176.8 ± 264.6 | +20.3 ± 136.1 | +156.5 ± 268.5 |
| 100bb fcpa s11 | −92.6 ± 234.3 | −102.5 ± 235.5 | +10.0 ± 279.4 |
| 100bb fcpa s12 | +160.8 ± 266.4 | −22.3 ± 153.3 | +183.1 ± 280.8 |
| 200bb fcpa s11 | −86.2 ± 174.5 | +27.5 ± 283.7 | −113.7 ± 287.6 |
| 200bb fcpa s12 | +3.1 ± 187.4 | +74.6 ± 350.3 | −71.5 ± 271.0 |

As in M0, 75-deal runs say nothing about the totals (±200–280). The spot counts are the signal (Elite's actual response to LBR's bet/raise; counts over both variants at 100bb, which share deals):

| spot | 100bb new | 100bb M0 | 200bb new | 200bb M0 |
|---|---|---|---|---|
| limped, flop, `Ek Ob` fold | 61% (57/94) | 69% (43/62) | 63% (31/49) | 69% (20/29) |
| iso pot, flop, `Ek Ob` fold | 56% (10/18) | 73% (36/49) | 58% (7/12) | 73% (24/33) |
| limped, turn, `Ek Ob` fold | 52% (13/25) | 68% (17/25) | 64% (7/11) | 78% (7/9) |
| iso pot, flop, `Eb Or` fold | 50% (14/28) | 48% (22/46) | 64% (7/11) | 39% (11/28) |
| limped, flop, `Eb Or` fold | 64% (21/33) | 36% (8/22) | 61% (11/18) | 25% (2/8) |
| iso then jam, `Oc Er Oa` fold (fcpa+j) | 1/1 | 20/21 | – | – |

- Folding to a pot bet after checking drops 8–17 pp in every spot, to near the range-level 0.56 of section 4. Part of it is the HU chart: Elite's BB ranges and its beliefs about the SB are different.
- LBR's jam over Elite's iso almost disappears (1 instead of 21 on the same deals): against the HU chart's iso range, LBR's own EV no longer favours it.
- **New weakness:** after betting a limped (and at 200bb also an iso) pot, Elite now folds to LBR's raise 61–64%, up from 25–36%. Small samples (p ≈ 0.03 at 100bb), but consistent across depths. Likely the new BB bet range (HU chart ranges, no oversized jams in the tree) is more bluff-heavy; for M1/M3.

**Head-to-head vs elite-ref** (HU duplicate, both seats on the `machine` archetype, hands=25 per block, maxsecs-bounded; 0.31–0.38 hands/s per process). The 20bb head-to-head is exactly 0 by construction (above).

| depth | JAM_MAX | seed | deals | live Elite vs elite-ref, bb/100 (AIVAT) |
|---|---|---|---|---|
| 200bb | 12 | 213 | 1,050 | −4.4 ± 52.6 |
| 200bb | 12 | 214 | 675 | +27.9 ± 42.9 |
| 200bb | 8 | 203 | 950 | −12.9 ± 54.2 |
| **200bb pooled (12)** | | | 1,725 | **+8.2 ± 36.1** |
| 200bb pooled (8 and 12) | | | 2,675 | +0.7 ± 30.2 |
| 100bb | 12 | 212 | 850 | −43.5 ± 44.1 |
| 100bb | 8 | 202 | 975 | +2.8 ± 37.3 |
| 100bb | 12 | 215 | 1,225 | −7.2 ± 28.4 |
| 100bb | 12 | 216 | 1,225 | −2.0 ± 32.0 |
| **100bb pooled (12)** | | | 3,300 | **−14.6 ± 19.5** |
| 100bb pooled (8 and 12) | | | 4,275 | −10.6 ± 17.3 |

- Neither depth is significant. Against an opponent this close, ±30 bb/100 is what about 2k deals buy at 100–200bb (per-deal AIVAT SD ≈ 6–8 bb); a ±10 answer needs ~20k deals ≈ 15 process-hours.
- The 100bb point estimate is negative but not significant (two more seeds pulled it from −43.5 to −14.6). The only 100bb changes are the HU chart and the jam rule (identical up to SPR 12, so it rarely matters at 100bb). Combined with the new `Eb Or` fold rates above, the HU 100bb chart is the thing to re-check first if more 100bb data confirms it; `CONFIG.pfHUMin` can move the HU-chart switch to >100bb (e.g. 1.2 → only ≥ 120bb) without other changes.

**Slumbot** (200bb HU, `sim/bench/ext/slumbot.py`, `machine` archetype, caps 1, one client at a time; started after the baseline finished). The fixes run used commit b0a3d33 (`JAM_MAX = 8`; 12 only differs at SPR 8–12 nodes) with the HU 200bb chart (2,841 preflop decisions labelled "chart HU 200bb"). Logs: baseline in the main checkout `sim/bench/ext/out/slumbot/baseline.jsonl`, fixes in this worktree's `sim/bench/ext/out/slumbot/fixes.jsonl`.

| Elite bb/100 vs Slumbot | baseline (main, 5,000 hands) | **fixes (3,000 hands)** | difference (unpaired) |
|---|---|---|---|
| raw chips | −143.8 ± 81.8 | **−14.0 ± 60.3** | +129.8 ± 101.6 |
| all-in adjusted | −126.4 ± 64.0 | −6.8 ± 53.8 | +119.6 ± 83.6 |
| AIVAT-lite (chance only) | −115.6 ± 55.4 | **−6.2 ± 47.8** | +109.4 ± 73.2 |
| Slumbot server baseline-adj | −0.2 ± 49.8 | −11.4 ± 66.0 | −11.1 ± 82.7 |
| Elite in BB / SB (raw) | −258.5 / −29.1 | −24.5 / −3.5 | |
| postflop all-ins to ≥ 190bb | 96 hands | 7 hands | |

- The improvement is significant on raw, all-in-adjusted and AIVAT-lite (all CIs of the difference exclude 0); the BB, which made most of the 199bb-into-2bb shoves, went from −258 to −25.
- Slumbot's server-side baseline-adjusted number does not move (−0.2 vs −11.4, both ≈ 0). Its definition is Slumbot's own, and it disagrees with the AIVAT-lite estimate on the baseline by 115 bb/100, so it is reported for reference only.
- Elite is now indistinguishable from break-even against Slumbot (−6 ± 48 AIVAT-lite); T1 (significant win over ≥ 20k hands) is not shown.

### What remains for M1

- BB defence after checking: the Resolve gadget costs 8–9 pp of folding; a less conservative safe re-solve needs blueprint values (gifts) — M1.
- The new `Eb Or` fold rates (61–64% after betting a limped pot) and the 100bb head-to-head lean (−14.6 ± 19.5): the bet range / c-bet construction at depth needs blueprint continuation leaves and real sizing (M1/M3).
- Exploiting a 100% limper (iso less, call wider once it shows weak jams): evidence-gated exploitation, M5.
- The HU charts' postflop model is still the equity-realisation factor; with an M1 postflop blueprint the HU (and n-max) charts should be re-solved against blueprint leaf values.
- 20bb HU still uses the 5-max chart (SB modelled out of position). A HU 6–70bb ladder is cheap to solve (~6 min per depth) but must pass the 20bb gates first.

# M2 speed and pondering (2026-11-26)

Branch `m2-speed`, not merged or deployed. Roadmap §3 M2 (G2). Pure JS, no WebAssembly.

## 1. Solver speed

### Where the time goes
- jsc profile of 48 captured real heads-up specs (20bb and 100bb, flop/turn/river, decision / forced / observation, with and without the gadget and locks), 40 iterations each: `leafVals` (k4 leaves) **65%**, `share` (showdowns and the 20bb check-down leaf) **25%**, everything else (compat, regret updates, strategies, locks) under 10%. V8 (headless Chrome) gives the same split: leafVals 54%, share 25%.
- The showdown was already an O(n) sorted-strength sweep (check from the roadmap: done since Stage 1). There is no algorithmic slack left in the sweep itself.

### The big one in JSC: object-shape instability
- Running specs **in sequence in one process** (as the long-lived worker, and the jsc bench, do) was up to **12× slower per spec** than running the same spec alone (spec "hu20 decide b3 eq": 172 ms alone, 2069 ms after five other specs).
- Cause (`--printEachOSRExit`): thousands of `BadCache` speculation failures in `share`, `cfr`, `terminal`, `compat`. Tree nodes, Solver instances and run-out objects had different hidden classes depending on the spec (lock or gadget present, `node.ro` added only on some boards, `pol` added lazily, `ms`/`cancelled` added in `run`, ...). After enough re-optimisations JSC gives up and leaves the functions in the baseline tier for the rest of the process.
- Fix: one node constructor `TN` for every node kind of both trees (all fields present), all Solver / Solver3 instance fields created in a fixed order in the constructor, run-out objects with all fields up front.

### Hot-loop changes
- `planOf`: per run-out and traverser a cached sweep plan (cards in sorted order, tie-group bounds, same-combo positions), used by `share` and `leafVals` instead of re-deriving groups and double indirection on every call.
- `leafVals`: opponent channels and win masses interleaved by sorted-list position, per-card sums interleaved (`Sc[3·card + c]`), K = 4 loops unrolled (left-to-right sums kept), traverser branch hoisted, k4 policy tables also stored in each player's sorted-list order (sequential reads).
- `cfr`: per-node scratch arrays (reach per action, value, current strategy) instead of fresh typed arrays on every visit.
- Float32 vs Float64: accumulators stay Float64 (changing them would change results); the policy tables stay Float32 (Float64 copies were measured: no gain).

### Exactness
- Every change performs the same floating-point operations in the same order. Check: the **full** regret and strategy-sum state of every node after a fixed iteration count is **bit-identical** to the old solver on all 52 captured specs (48 HU + 4 three-way), in jsc and in Chrome.
- Elite det-mode hash (`elite_hash.js`, 4 tables, iteration caps 0.3, 956 actions, 159 solver decisions): **538698ab** on main and on this branch. Non-Elite tier hash: **99d31d41**. Since det mode stops on iteration counts, the det hash does not change.

### Measured speed (iterations per second, same 52 specs, 40 iterations each, all in one process)
| spec group (n specs) | V8 / Chrome: before → after | JSC / jsc: before → after |
|---|---|---|
| 20bb flop, check-down leaf (10) | 232 → 274–277 it/s (×1.19) | 30 → 282 (×9.4, shape fix) |
| 20bb turn, k4 (7) | 95 → 119–120 (×1.26) | 49 → 120 (×2.4) |
| 20bb river (7) | 1440–1467 → 1859–1939 (×1.29) | 817 → 2214 (×2.7) |
| 100bb flop, k4 (10) | 61–64 → 76 (×1.21) | 63 → 82 (×1.30) |
| 100bb turn, k4 (8) | 71–72 → 92–96 (×1.31) | 76 → 102 (×1.34) |
| 100bb river (6) | 1248–1289 → 1540–1722 (×1.27) | 1809 → 1658 (×0.92, noise on 133 ms) |
| 3-way, k4 (4) | 19 → 18–19 (×1.0, not optimised) | 19 → 19 |
| **all 52** | **110–111 → 134–136 it/s (×1.22; heads-up only ×1.25)** | **61 → 142 it/s (×2.3)** |

V8: two sequential page runs per version (`cb.sh`, `--dump-dom`), Chrome headless, 10-core Apple-silicon laptop with 2 other jsc jobs running. jsc: both versions run at the same time (`cmp.sh`). Per-spec times are best-of within the run; the shared load moves absolute numbers by ±10%, the ratios are stable across repeats.

- In the browser (V8) the gain is **about 1.2×** overall, 1.25–1.3× on the k4-leaf spots that dominate 100bb. The roadmap's ≥2× gate is **not met by the solver core alone**. In JSC (the jsc bench, Safari) the gain is ~2× on mixed workloads, almost all of it from the shape fix.
- Why not more: the remaining loop is a data-dependent sweep with scatter-adds into per-card sums; without SIMD/threads the scalar JS is close to what the engines produce. WebAssembly was again not attempted (no toolchain; the earlier 1.2–1.5× estimate stands).

## 2. Pondering (js/ai/compute.js, `CFG.ponder`, default on; `?ponder=0` turns it off)
### What it does
- **When:** a seat starts thinking (the human's turn, or a bot's turn in `ui.js`) and an Elite bot is its only opponent in a postflop pot. Multi-way pots are not pondered (the 3-way solver is a different code path, and in 3-way pots the "next decision" depends on a third player).
- **What:** the Elite bot's next decision after each of the opponent's likely actions that keep the betting round going, in this order: check (only when the opponent is first to act), bets/raises at the table's own preset buttons (0.75, 0.5, 1 pot, snapped to the ½-bb grid exactly as `ui.js` does), min-raise and all-in. Calls and checks that close the round are skipped: the next card is not known, and the engine would deal it from the real deck.
- **How (warm start keyed by the public state fingerprint):** each branch is a dry run, on the main thread, of that bot's own `preAct` → engine action → tracker sync → `postAct` → `decide`, against copies of its own view (seat view, store, tracker, RNG). The solves it needs are sent to a second Web Worker:
  - the observation solve of the opponent's action gets exactly the budget a live one gets (`spec.iters` / `spec.msBudget`) and is then **frozen**;
  - the decision solve keeps iterating (up to the 4000 cap) whenever no real solve is running.
  - When the real action comes, the real requests are matched on `fp` plus a hash of the whole spec (all range and gadget weights, tree fields) and the owner seat. The frozen observation is handed over unchanged, so the bot's beliefs and therefore its decision spec are bit-for-bit the pondered ones; the decision solve then continues from its pondered state for the normal think-time window.
- **Rules kept:**
  - Only public information and the bot's own cards: the dry run sees only `game.seatView(E)` and E's own store/tracker copies. No branch deals a card. Each entry carries its owner seat (`spec.owner`, new in elite.js) and is only ever handed to that bot; specs are also seeded per bot.
  - Think time unchanged: the search window is still fixed by `thinkPlan` when the turn starts. Pondering only changes how many iterations are already done when that window opens.
  - Pondering **pauses whenever any real solve is running** (`hold` messages), so it never takes CPU from a live decision. The first version did not, and the live-window iterations of misses at 100bb dropped (flop median 84 vs 152 without pondering). With the hold, pondering in practice runs during the human's think time and during bots' idle waits.
  - No main-thread jank: 0 long tasks ≥ 50 ms in the four 20-minute pondering runs (one 69 ms task at page load in an early run, before any hand).
- **Side benefit:** a human action that was pondered applies at once (its observation solve is already frozen). 20bb observation prefetch median 224 → 130 ms.

### Measured (headless Chrome, `?autotest=elite&perf=1&thinkscale=1&hthink=3000-10000`, 5 seats, human think time drawn from 3–10 s, 20 minutes per run, the human plays the autotest's preset+nudge sizing)

| | 20bb, ponder off | 20bb, ponder on | 100bb, ponder off | 100bb, ponder on |
|---|---|---|---|---|
| heads-up Elite decisions | 87 | 74 | 84 | 100 |
| pondered (warm) hits | — | 17 (23%) | — | 17 (17%) |
| iterations on the hits: pondered + live | — | 1226 + 668 = 1894 (**×2.8**) | — | 1104 + 343 = 1447 (**×4.2**) |
| iterations, all HU decisions: mean / median | 842 / 276 | 1190 / 558 | 691 / 245 | 910 / 266 |
| sum of iterations / sum of live-window iterations | 1 | **×1.31** | 1 | **×1.26** |
| long tasks ≥ 50 ms | 0 | 0 | 0 | 0 |

- **Effective-iteration gain: ×2.8–4.2 on the decisions it hits, ×1.26–1.31 over all heads-up decisions.** The between-run on/off comparison (mean +41% at 20bb, +32% at 100bb) agrees but is noisier (different hands).
- **Why only 17–23% hits:** most heads-up decisions follow a card (Elite out of position at the start of a street) or a bet size that is not a preset (the autotest human nudges half its raises and types custom amounts 30% of the time), and in `autotest=elite` every other bot is an Elite whose own search time is held. A human who uses the preset buttons would see more hits. Rivers often hit the 4000-iteration cap already.
- **Not done:** next-street pondering (would need to solve the 45–47 possible cards, or approximate warm starts on a different tree), pondering 3-way pots.

## 3. Strength
- **Method: iteration-cap scaling, not wall clock.** The bench runs in jsc, where the speedup (×2.3) is not the browser's (×1.22), and det mode is what makes paired runs meaningful. Since the new solver is bit-identical at equal iterations, "faster at equal wall time" is exactly "more iterations at the same caps". The target Elite gets `tgtconf=capMul:…` (new det-mode knobs in elite.js, only the target seat), elite-ref keeps its caps.
- `dup.js ref=elite-ref n=2 caps=0.35 seed=11 hands=25 perdeal=1`, HU, archetypes cycling. At capMul 1 the live Elite plays **identically** to elite-ref (checked: every deal pairs to exactly 0), so each arm's result vs elite-ref **is** the effect of the extra iterations. Deals where nothing differs pair to 0 (only 13% of deals differ).
- Arms: **speed** = capMul 1.2 (the measured V8 gain, all solves); **speed + pondering** = capMul 1.2 × capMulDec 1.3 on decision solves (≈ the measured ×1.26–1.31 effective-iteration gain of pondering, spread evenly; in the browser it is concentrated on ~20% of decisions at ×2.8–4.2, which this does not model).

| arm | 20bb HU (seed 11) | 100bb HU, seed 11 | 100bb HU, seed 12 | 100bb pooled |
|---|---|---|---|---|
| speed (capMul 1.2) vs elite-ref | −1.3 ± 2.7 bb/100 (5,575 deals) | +17.5 ± 11.7 (3,225) | −16.2 ± 16.9 (1,775) | **+5.5 ± 9.6** (5,000) |
| speed + pondering (×1.2, decisions ×1.56) vs elite-ref | +0.8 ± 2.3 (8,725) | +14.4 ± 16.3 (2,100) | +1.8 ± 16.3 (1,600) | **+8.9 ± 11.6** (3,700) |
| pondering on top of speed (paired, same deals) | +0.9 ± 2.7 (5,575) | −1.7 ± 17.8 (2,100) | +18.2 ± 17.9 (1,600) | **+6.9 ± 12.7** (3,700) |

(dup + AIVAT, 95% CIs; caps 0.35; one process per arm, ≤ 3 at a time.)
- **No arm is significant.** All point estimates at 100bb are positive when pooled, 20bb sits at 0. The seed-11 100bb result alone (+17.5, CI excluding 0) did not replicate on seed 12 (−16.2), so it should not be quoted on its own.
- Expected: 20% more iterations is a small change; at 20bb most of the game is preflop/jam and the postflop solves are cheap. Resolving a few bb/100 at 100bb needs ~5× more deals than one night allows with ≤ 3 processes.
- Gate (roadmap M2: paired vs elite-ref ≥ 0): consistent with it (no negative estimate outside noise; pooled 100bb +5.5 ± 9.6), not demonstrated significantly. Gate (≥ 2× iterations at equal wall time): met in JSC (×2.3), not by the solver alone in V8 (×1.22); with pondering ×1.22 × 1.26–1.31 ≈ ×1.55–1.6 effective over heads-up browser decisions.

## 4. Tests
- All 15 `sim/test_*.js` pass (button, elite, engine, eval, learn, misc, p2, pfx, ranges, rising, search, solver, stage1, tablesize, tourney), re-run after the last solver change.
- Hashes: tier hash **99d31d41**, Elite det hash **538698ab** (= main).
- Headless Chrome autotests of this worktree (pondering on by default, `perf=1`), uncaught = 0 and JSERROR = 0 in all four:

| query | days | uncaught | compute | ponder hits | long tasks ≥ 50 ms |
|---|---|---|---|---|---|
| `?autotest=elite` | 1 | 0 | worker | 6 | 0 |
| `?autotest=elite&players=9` | 1 | 0 | worker | 1 | 0 |
| `?autotest=mixed&tourney=1` | 1 | 0 | worker | 0 | 0 |
| `?autotest=elite&compute=slice` | 1 | 0 | slice (pondering off) | — | 1 (53 ms, during a bot's think: the main-thread fallback, one iteration longer than a slice; pre-existing, not pondering) |

- The four 20-minute pondering A/B runs above: uncaught 0, JSERROR 0, no `ponder off` fallbacks.
- Scripts (session scratchpad `m2/`, not in the repo): `capture.js` (spec capture), `cbench.js` + `jb.js` / `cb.sh` (jsc / Chrome speed and state-hash bench), `cmp.sh`, `crun.sh` (autotests of this worktree), `plog.py` (PERF log summary), `str.sh` + `sres.py` (strength runs).

# M1 blueprint leaves shipped (2026-11-27)

Branch `m1-blueprint` (with main @5111225 merged in), merged into main and deployed. Design, training and the powered test are in `research/m1-blueprint-design.md` §5-6.8. The powered test: blueprint leaves on flops vs the shipped leaves, against elite-ref at 20bb heads-up, caps 0.35, **+5.08 ± 1.84 bb/100 over 29,500 paired deals**.

## What ships
- **Where (explicit guard, `elite.js bpGate`, `CONFIG.search.bpLeaf` now true):** Elite's heads-up solves on **flops only**, and only when the table is heads-up (exactly 2 players dealt in; heads-up pots of bigger tables are excluded), there are no antes, and the hand's effective starting stack is in **[16, 25] bb** (`bpMinBB` / `bpMaxBB`). The table was trained and benched at exactly 20bb, so the band is a judgement call around the tested depth, not a tested range. Turns keep k4 (`bpTurn` false). Everywhere else, and in the browser until the file has loaded, every solve is exactly as before.
- **In the UI this is a narrow case:** the default day table is 5 players at 20bb, so the leaves apply once it is down to two players with stacks still in the band; tournaments have antes from level 4, so their heads-up stage is excluded.
- **Data file `js/ai/bp/bp20.js`** (`sim/blueprint/ship.py` from the gitignored `sim/blueprint/runs/on20.leaf.json` and `sim/blueprint/data/a100`). It holds:
  - the 8 flop-end contexts only (the turn contexts are dropped);
  - D as int16 with one scale per (context, continuation pair) slice, so the maximum absolute error is 7.1e-5 of the pot;
  - the a100 centroids;
  - the offline flop bucket table, the same bytes the bench lookup reads, so the browser never computes flop features.
- **Size:** 6.56 MB on disk (base64 inside JS), 3.3 MB gzipped (2.55 MB of that is D, which is essentially incompressible noise). The full Float32 table would be 10.0 MB on disk.
- **Lazy loading.** `elite.js` starts loading the file at the first preflop decision of a hand that passes the guard: a script tag in the browser, a synchronous `load()` under jsc. Other modes never fetch it; the four standard autotests below load no `bp20.js`. `bpabs.js` and `bpleaf.js` (code only, about 15 kB) are in `index.html` so `P.SRC` has them. `compute.js` adds them to the worker source and posts every registered table, decoded, to both workers (decision and ponder) before any solve that uses it. Messages arrive in order, and elite.js only picks leaf `bp` once the table is registered on the main thread.

## Equivalence
1. **Plumbing (exact table).** The shipped code path (lazy load, guard, shipped flop table, worker-free jsc) with a Float32 build of the same contexts reproduces the bench arm A **bit for bit**: 50/50 deals identical, seed 601. The bench's own loader (`bp=on20.leaf.json`) on the merged code is also 50/50 identical.
2. **Quantisation, per solve** (`sim/blueprint/ship_check.js`). At every flop solve that used `bp` in real Elite vs elite-ref play, the spot is re-solved at the same iterations and run-out seed with each table (256 spots from 115 deals: 15 of seed 601, 100 of seed 602). The distance is the range-weighted total variation of the root player's strategy, vs the exact table:

   | table vs exact Float32 | spots | mean TV | worst spot (mean TV) |
   |---|---|---|---|
   | int16 (shipped) | 256 | 0.00049 | 0.029 |
   | int8 (not shipped) | 256 | 0.0106 | 0.086 |
   | exact table, another run-out seed (the solver's own sampling noise) | 256 | 0.138 | 0.40 |

   The int16 error is about 280× smaller than the solver's own run-out noise.
3. **Sanity dup** (shipped int16 build, the same command as the powered test, seeds 601-602, 1,000 deals). 930 of 1,000 deals are identical to arm A: a solve that differs in the last bits sometimes flips a sampled action, and the opponent models carry that into later deals. Results:

   | | bb/100 (dup + AIVAT) |
   |---|---|
   | shipped build | +7.03 ± 9.55 |
   | arm A (bench) | +7.51 ± 9.35 |
   | arm B (old leaves) | −2.78 ± 4.28 |
   | **shipped − arm A (paired)** | **−0.48 ± 5.08** |
   | shipped − arm B (paired) | +9.81 ± 10.72 |

   At 1,000 deals this only rules out gross differences. The +5 claim rests on the powered test.

## Browser cost (headless Chrome, V8; 2-4 other heavy jsc jobs running on the machine)
- **Table load** (script parse + decode + register, main thread): 53 ms, once per page. Posting it to the two workers takes 5 ms. In the HU runs below it caused no long task of 50 ms or more.
- **Flop bucketing:** a shipped-table lookup takes under 0.5 ms per new flop (median about 0 ms over 30 boards). Computing the buckets from the centroids would cost 503-680 ms; the two agree on 2,352/2,352 combos.
- **Solve cost in the worker** (6 synthetic 20bb flop spots, 300 hands per side):

  | | eq (old 20bb flop leaf) | bp |
  |---|---|---|
  | ms per iteration (mean) | 8.07 | 11.26 (×1.40) |
  | first iteration on a new board, extra | — | +3-25 ms (bucketing + table interpolation) |
  | iterations in a 2.3 s window | 224-567 | 153-366 |

  - The bench compared the arms at **equal iterations** (caps 0.35: 63 decision iterations on the flop). In the browser, bp gets about 30% fewer iterations than eq would in the same window. That is still 2-6× the benched count. The +5 was not measured at equal wall time.
- **Live heads-up autotests** (`?autotest=elite&players=2&perf=1`; `players=2` is a new test-only option):
  - With pondering (`thinkscale=1&hthink=2000-6000`, 3 days + 1 day): 16 bp flop decision solves, median 143-647 iterations, all decisions ended by 2,304 ms (cap 2,300 ms + guard; hard cap 2.5 s), 6 of them warm pondered hits. No long tasks, no `ponder off`, uncaught 0, JSERROR 0.
  - `compute=slice` (main-thread fallback): bp used, decisions ended by 803 ms, uncaught 0.
  - Some heads-up flop solves in these runs still used eq (11 of 27 in the worker runs). They are expected for hands outside the stack band (stacks drift during a day) and before the file arrives; they were not checked one by one.

## LBR safety check (20bb HU, fcpa+j, `dup.js opp=lbr:fcpa+j n=2 depth=20 hands=25 blocks=40 seed=31 caps=0.35 tags=1`)

| arm | Elite bb/100 vs LBR (dup + AIVAT, 1,000 deals) |
|---|---|
| bp leaves (shipped) | −2.29 ± 14.13 |
| old leaves (`cfg=bpLeaf:false`) | −3.17 ± 14.10 |
| paired, bp − old | **+0.88 ± 14.70** (497 of 1,000 deals identical) |

- **No new leak shows in the total.** The old 20bb gate-4b numbers are in the same range (−5.7 ± 16.3, −9.0 ± 10.0).
- **One tendency to watch (not significant):** after checking a limped pot as the BB, Elite faces LBR flop bets more often and folds more:
  - folds 226/348 = 65% with bp vs 180/306 = 59% without (about 1.6 SE);
  - its flop bets are raised more often and it folds to those raises 69% (33/48) vs 60% (15/25).
  - This is the known `Oc Ek | Ek Ob` over-fold (M0) slightly larger, not a new spot. A larger LBR run, or a leaf with blueprint-based gadget values, should settle it.

## Invariance and tests
- Tier hash: `actions 9164 hash 99d31d41` (unchanged).
- Elite det hash per table (scratchpad `elite_hash_cfg.js`, the M2 `elite_hash.js` split per table):
  - with `bpLeaf` off, all four tables are identical to main @5111225 (total `6c2a3633`);
  - with it on, only the heads-up 20bb table changes (`b62dca65` → `da3b46b2`). The 5-max 20bb, 3-way 100bb and 6-max 20bb tables are identical.
- All 16 `sim/test_*.js` pass.
- `sim/blueprint/test_leaf.js` passes.
- Headless Chrome autotests: no `bp20.js` loaded in any of them, and no long task attributable to M1:

  | query | days | uncaught | JSERROR | compute | long tasks ≥ 50 ms |
  |---|---|---|---|---|---|
  | `?autotest=elite` | 1 | 0 | 0 | worker | 0 |
  | `?autotest=elite&players=9` | 1 | 0 | 0 | worker | 0 |
  | `?autotest=mixed&tourney=1` | 1 | 0 | 0 | worker | 1 (52 ms at page load, before any hand) |
  | `?autotest=elite&compute=slice` | 1 | 0 | 0 | slice | 1 (51 ms in a bot's think: the slice fallback, pre-existing) |

## Caveats
- One opponent (elite-ref), one depth (20bb), bench iteration caps.
- The browser runs fewer iterations per second with bp (×1.4 cost) than the bench's equal-iteration comparison assumed.
- LBR has only 1,000 deals.
- The table is specific to `on20`; a retrained blueprint needs its own paired test before it replaces `bp20.js`.

# Bench fixes: findings from GTO Wizard and Slumbot at 200bb (2026-11-27)

Branch `bench-fixes` (from main @4ef8833), not merged or deployed. Three fixes and one diagnosis, all from the 200bb heads-up logs of Elite against GTO Wizard AI (`measure` worktree, `sim/bench/ext/out/gtow/main.jsonl`, 7,437 hands at the time) and Slumbot (`m200.jsonl`, 9,525 hands; `baseline.jsonl` in the main checkout). Every fix has a CONFIG switch, so one tree can play the old and the new behaviour side by side (`dup.js tgtconf=`); with all switches off the branch is main deal for deal (det hashes below).

How the spots were reproduced: `bridge.js` in library mode, restored from the live run's own snapshot of Elite's opponent model (`main.snap.json`, 7,400 hands; `m200.snap.json` for Slumbot), replays a logged action string up to an Elite decision and asks Elite to decide with `P.EliteDiag` on. Scripts are in the session scratchpad `bf/` (`spot.js`, `leadx.js`, `jamtab.py`, `bbf.py`, `leadsum.py`, `treesum.py`, `bplead.js`, `gate.sh`, `pair.py`); they are not in the repo.

## Fix 1: preflop exploitation (pfx) inventing deep jams

**Symptom (logs).** vs GTO Wizard, Elite as the BB facing a 4-bet jammed 60.5% of the time (26/43; GTO Wizard 2.6%), always with a "preflop read" note, e.g. `f 29->0%, c 71->0%, a 0->100%` (AQo), `f 100->4%, a 0->96%` (Q5o over a 3-bet to 17.5bb). Those jams scored -5.24 ± 1.56 bb/hand AIVAT against -0.25 for the chart's folds.

**Mechanism (reproduced with `P.EliteDiag` on the logged spots, GTO Wizard snapshot).**
1. *The read is real but irrelevant to the jam.* GTO Wizard's role stats show it opening 78% of the time where the chart opens 52% (`sf`: 52.3 raises of 66.7 decayed opportunities vs 34.8 expected) and folding less as the BB (`bo`). That gates the model on (n = 67). Its facing-a-jam stat `vj` has 29.7 opportunities of its own, so the PFX_FAM back-off is not used, and its call/fold counts are inside the z-interval: no shift at the jam node itself.
2. *The jam's value is read off a node fitted to the nuts.* Elite never jams these hands in the chart, so the responder's chart strategy at the facing-jam node (`rra`, `rrra`) is the equilibrium answer to a nut-only jam range: fold all but AA/KK. Valued against that strategy, a 200bb jam with any hand wins the pot most of the time. Even Q_eq (no read at all) rates it above the chart's own action: Q5o vs the 3-bet, jam -1.66bb vs fold -2.50bb; AJo vs the 4-bet, jam -4.69 vs fold -10.2 vs call -11.96.
3. *The 3% anchor turns 0% into 100%.* `tau = s0 + tauFloor` for an action the chart never takes whose model gain exceeds `tauGain`, and with exploitWeight x confidence / lamK about 5 per bb the exponential tilt sends it to 96-100%.
4. *The budget does not catch it.* Exposure is priced with Q_eq, which (point 2) already says the jam beats the chart's action, so e = 0 and nothing is spent.
5. Two smaller modelling faults feed the same numbers (not changed here): the read's 2% uniform floor in `pfxTilt` puts trash (T4o, 95o, J2o, ~1% each) into the modelled 4-bet range, and the jam over an open (`ra`) is pruned from the 200bb chart, so `pfxWalk` treats the responder as folding (K3o: Q_eq(jam over a 2.25bb open) = +2.25bb, the whole pot).

Point 2 is the root cause and is structural: an action the equilibrium never takes cannot be valued against the equilibrium's responses to it. At 20bb the jam nodes are on the equilibrium path with wide ranges, which is where pfx was validated; at 100-200bb they are reached only by the nuts.

**Change (`elite.js` pfxExploit, `CONFIG.pfxDeepJamBB = 40`, 0 = old).** Above 40bb effective: (a) a raise or jam gets no tau anchor; (b) a jam's model value does not set the model-best (so the `tol` rule does not push calls and folds towards it) and its tilt is clipped at 0; (c) the final all-in probability is capped at the chart's, the other actions keeping their ratios. Folds, calls and re-weighting of raises the chart already makes are unchanged. At or below 40bb nothing changes (20bb det hashes identical, below).

**Frequency check (replay of every logged Elite preflop decision through the snapshot, 7,853 GTO Wizard and 10,467 Slumbot decisions; "old" = the same replay with the fixes off).**

| spot | logged | old replay | new replay |
|---|---|---|---|
| GTOW, BB facing a 4-bet (43) | 60.5% jams | 58.1% | **4.7%** (the chart's own AA/KK jams) |
| GTOW, SB facing a 3-bet (351) | 2.8% | 8.5% | **0.0%** |
| Slumbot, BB facing a 4-bet (73) | 43.8% | 41.1% | **12.3%** |
| Slumbot, SB facing a 3-bet (586) | 6.7% | 8.7% | **0.0%** |
| all preflop jams (GTOW / Slumbot) | 39 / 72 | 58 / 81 | **2 / 9** |

`sim/test_benchfix.js` part 1 rebuilds two logged spots from GTO Wizard's role stats (embedded in the test): with `pfxDeepJamBB = 0` Q5o and AJo jam (the bug), with the fix they fold / call; KK keeps the chart's jam; 20bb decisions are the same with and without the cap.

## Fix 3: BB over-folding vs opens (open-size blindness)

**Symptom.** Elite's BB folded 35-37% whatever the open size (Slumbot 2.0bb: 35.1% of 4,305; GTO Wizard 2.25bb / 2.75bb: 35.8% / 37.0%). Folded hands had 38-39% raw equity against the opener's actual hand (`bbdef.py`: 93% of Slumbot folds and 74% of GTOW folds had more than the pot odds in raw equity).

**Cause.** The HU charts (`pf2n{100,150,200}.js`, M0) were solved with one SB open size, 2.5bb. `pfStrategyAt` maps any open below the tree's 2.5bb onto the 2.5bb node (the pseudo-harmonic weight is 1 below the smaller size), so a 2.0bb open was answered with the 2.5bb defence. 20bb heads-up does not use these charts: it plays the 5-max chart (three folds in front), whose SB open is 3.0bb, so a 2.0bb open at 20bb is answered with the 3.0bb defence. Not changed here (the 20bb gates require identical play); listed under "Next".

**Re-solve.** `sim/solve_preflop.js n=2 stack={100,150,200} sbopen={2.0,2.25,3.0} iters=400M seed=1 br=4M` (9 solves, 3-4 min each with 2 processes; `sim/pf_out/n2o/run.sh`). NashConv (4M-deal sampled best response) in-sample 0.0038-0.0062 bb/hand, held-out <= 0.0005, the same as the 2.5bb solves (0.0043-0.0051). 12-13 nodes kept per solve. `sim/build_elite_preflop.py` packs them as `js/ai/pf/pf2n<depth>o<100 x open>.js` (3.5 KB each, 9 files) and lists the sizes in `ElitePreflopIndex[2].on`; rebuilding from the M0 and main `pf_out` reproduces every other shipped chart file byte for byte.

| 200bb, model equilibrium | SB fold / limp / open | BB vs the open: fold / call / 3-bet |
|---|---|---|
| open 2.0bb | 13.2 / 31.1 / 55.7 | **21.1** / 59.0 / 19.9 |
| open 2.25bb | | **29.2** |
| open 2.5bb (shipped) | 13.3 / 34.4 / 52.2 | 35.6 / 46.0 / 18.4 |
| open 3.0bb | | **43.6** |

(100bb: 2.0bb -> 21.1% fold, 2.5bb -> 35.4%.) The SB's first-in strategy barely moves with the open size, so the model's SB still limps about a third of its hands at every size; only the BB's answer changes.

**Change (`elite.js` chart / pfHistory, `CONFIG.pfOpenFam`, default on).** Heads-up with the HU charts in use, once the SB has open-raised (not jammed) to x bb, every chart lookup of that hand (the BB's decision, both players' later nodes, the ranges `pfRangeOf` builds for postflop beliefs, pfx's model and its role records) interpolates in log open size between the two nearest solved sizes of {2.0, 2.25, 2.5, 3.0} (clamped outside). An open of exactly 2.5bb, a limp, a jam, Elite's own first-in decision, any non-HU table and anything below 90bb use the old chart exactly. The files load lazily like the other HU charts; while one is missing the old chart is used. Bench-only `CONFIG.benchSbOpen` makes an Elite open (and play the first-in node of) another family, as a test opponent; the game never sets it.

**Frequency check (same replays as fix 1).**

| BB facing an open | logged fold | old replay | new replay |
|---|---|---|---|
| Slumbot 2.0bb (4,305) | 35.1% | 35.2% | **20.2%** |
| GTO Wizard 2.25bb (1,966) | 35.8% | 35.7% | **29.5%** |
| GTO Wizard 2.75bb (1,064) | 37.0% | 36.9% | **40.1%** |

The BB now folds more to the bigger 2.75bb open, as pot odds say it should. Its 3-bet share is unchanged (19-20%).

## Fix 2: deep postflop jams

**Symptom.** `JAM_MAX = 12` (M0) offers an all-in whenever it adds at most 12x the pot after the call, so at 200bb Elite shoved 4.4-12x the pot: single-raised and 3-bet-pot flops (11.5x and 9.3x are the most common ratios) and re-jams over check-raises. In the GTO Wizard log (definition: Elite's postflop all-in adding more than 4x the pot after the call) there are 43 such hands: 20 flop (-6.52 ± 2.36 bb/hand AIVAT), 3 turn, 20 river (-4.09 ± 2.24); all 43: -5.51 ± 1.58 (the brief's 24 hands at -6.96 ± 2.09 is a subset). Per the brief, GTO Wizard folded AA/JJ/AK to them 13 of 15 times.

**Change (`elite.js deepTree`, called from `setLeaf`, so decision and observation solves of a hand use the same tree).** When the hand's effective starting stack between the two players is above `CONFIG.deepBB = 25`bb: `spec.jamMax = CONFIG.deepJamMax = 4` on every street (flop, turn, river; the 3-way solver is unchanged). At or below 25bb the spec is untouched, so every 20bb tree is the old one. `CONFIG.deepOver` (default 0, off) adds a bet of that many pots on the flop and turn for deep stacks; it was tried and not shipped (below). An opponent's real off-tree shove still enters via `extraTo`/the gadget, and calling an all-in is always possible.

**Candidates** (60 logged GTO Wizard flop/turn decisions at 200bb, half in 3-bet+ pots; snapshot replay at caps 1, the other fixes off; root strategy of the decision solve, range-weighted):

| tree | ms / iteration (jsc) | nodes | range bets | range jams | overbet (> 1.1 pot) | largest root all-in (x pot after call) |
|---|---|---|---|---|---|---|
| shipped (JAM_MAX 12) | 7.9 | 43 | 27.0% | 1.25% | 0.5% | 11.5 |
| **jm4** | 8.1 | 35 | 27.2% | 0.73% | 0.6% | 3.6 |
| jm3 | 7.7 | 33 | 27.4% | 0.85% | 0.6% | 2.4 |
| jm4 + 1.25-pot overbet | 10.8 (x1.34) | 49 | 28.4% | 0.66% | 10.2% | 3.6 |
| jm3 + 1.5-pot overbet | 10.2 (x1.29) | 46 | 30.4% | 0.82% | 9.2% | 2.4 |

- The jam cap costs nothing in solve time (fewer nodes). The overbet is used (9-10% of the range) but costs about 30% more time per iteration, i.e. about 25% fewer iterations inside the browser's fixed think window; det-mode bench runs (fixed iterations) would not see that cost. With no evidence that it gains, it stays off.
- jm4 rather than jm3: the M0 abstraction test (`allin_spr.js`) found jm2/jm3 losing 1-1.7% of the pot at SPR 6-12 on the flop and river against the full tree, jm4 less; and the brief's evidence is about jams above 4x.

**Frequency check.** `test_benchfix.js` part 2: at 200bb the largest all-in option in a single-raised-pot flop tree is 2.26x the pot after the call (old tree 6.77x); at 20bb the spec is untouched. In the 60-spot replay the largest root all-in is 3.6x (was 11.5x). By construction no all-in option above 4x the pot exists anywhere in a deep tree, so "no jams over 4x at 200bb" holds for every solver decision. (A jam can still happen by calling an all-in, or by a bet/raise that rounds up to the stack: a listed size of >= 67% of the stack becomes all-in, as before.)

## Experiment 4: BB flop donk-leads (diagnosis, no fix)

**Symptom.** Elite as the BB leads the flop of single-raised pots 18.3 ± 2.1% (GTO Wizard 1.6%, Slumbot 10.2%), mostly at 0.33 pot; limped pots 24.7% (GTO Wizard 1.7%). EV not significant (leads -0.59 ± 0.31 vs checks -0.28 ± 0.10 bb/hand AIVAT).

**Design.** 100 logged spots where Elite is the BB first to act on the flop vs GTO Wizard (80 single-raised, 20 limped; random, hands 2,001+), rebuilt through the snapshot and re-solved with Elite's own decision code; the measure is the **range-level** lead frequency of the decision solve's root (each hand's bet probability weighted by Elite's belief weight), which removes the sampling noise of one action per spot, plus the actual hand's bet probability. All runs on the same spots, the three fixes off, paired per spot. 50 single-raised spots unless noted.

| variant | range-level lead | paired vs caps 1 |
|---|---|---|
| caps 1 (180 iterations, as played; the logged sample leads 11/50) | 16.5% (80 spots: 16.0 ± 2.0%) | |
| **caps 10 (1,800 iterations)** | **14.4%** | **-2.1 ± 0.6 pp** |
| forced re-solve vs the public solve, the 25 forced spots, caps 1 | 22.8% vs 18.5% | **+4.3 ± 1.0 pp** |
| the same at caps 10 | 16.4% vs 16.3% | +0.1 ± 0.4 pp |
| maxHands 700 (no forced re-solves, no residual buckets) | 18.4% | +1.9 ± 0.9 pp |
| no uniform floor in the beliefs | 16.2% | -0.3 ± 0.8 pp |
| check-down leaf instead of k4 at the flop's end | 21.2% | +4.7 ± 1.6 pp |
| flop + turn solve (k4 leaf after the turn, 6 sampled turns), 8 spots | 10.3% (vs 17.9%) | -7.6 ± 6.2 pp |
| SB range = the chart's open range, without HUD/tracker adjustment | 17.9% | +1.4 ± 1.2 pp |
| SB range = the chart's open + limp range (an 87% opener) | 29.6% | +13.1 ± 2.6 pp |
| all three fixes on (BB range from the 2.25bb family) | 18.0% | +1.5 ± 1.7 pp |
| limped pots, caps 1 (20 spots) | 21.1% | |

Reference: the 20bb heads-up blueprint (`on20`, full-game MCCFR, average strategy, 20,000 sampled deals, reach-weighted) leads 0.47% after a 2bb open is called and 1.6% in limped pots.

**Reading.**
- **Not convergence.** Ten times the iterations removes 2 of the 16 points. The lead is what Elite's subgame model actually prefers.
- **The forced path adds a little.** A forced re-solve (54% of these decisions: the hand fell outside the 300 solved hands) runs 108 iterations and leads 4.3 points more than the public solve of the same spot; at 10x iterations the difference is gone. That is about 2 points of the 16 overall at caps 1. Small, a convergence artefact of the 108-iteration budget.
- **It is the depth-limited model.** The full-game blueprint (20bb) essentially never leads; Elite's one-street solve does. Replacing the k4 continuation leaf by check-down *raises* leads (+4.7), and adding the turn to the tree lowers them (-7.6 ± 6.2 on 8 spots, 3 minutes per spot so not run further). Leading looks better the less of the in-position player's future betting and position the solve sees. The SB-range variants show it is not a too-narrow belief about the opener: a wider SB range makes the BB lead *more* (a weaker opener range is easier to bet into).
- **Interaction with `leak-fold`.** Its `pfBeliefRange` widens the believed range of an opener that opens far more than the chart (GTO Wizard's 78%). By the last two rows above that can only raise the lead frequency; worth checking on a merge.

**No fix.** The evidence on the cause is clear (model horizon/leaf, not convergence), but the remedy is the M1 work at depth (blueprint continuation leaves or a deeper search at 100-200bb), not a rule. Forbidding leads is a crude cut whose EV vs GTO Wizard is not significant; the paired test of that cut vs elite-ref is in the gate table (`nolead`).

## Gates

**Paired runs.** `dup.js target=elite:machine opp=ref:machine ref=elite-ref n=2 caps=0.35 det=1 rs=1 hands=25 perdeal=1`, HU, live Elite with `tgtconf=` switches vs the frozen elite-ref. Every arm of a depth uses the same seed (200bb: 301, 100bb: 302), so the deals are identical; "B - A" is the per-deal paired difference against the **base** arm (all three switches off = main, checked by hash below). Wall-clock bounded (`maxsecs` 7200 for base/all and 5400 for single fixes; one arm lost about 50 minutes to pauses for the experiment-4 runs), so deal counts differ; pairing uses the common deals. bb/100, dup + AIVAT-lite, 95% CI.

| depth | arm (switches on) | deals paired | identical deals | arm | base | **arm - base (paired)** |
|---|---|---|---|---|---|---|
| 200bb | fix 1 (pfx deep-jam cap) | 1,975 | 1,974 | +20.8 ± 33.2 | +21.1 ± 33.2 | **-0.3 ± 0.6** |
| 200bb | fix 2 (jamMax 4) | 1,600 | 1,129 | +22.1 ± 41.0 | +10.3 ± 35.4 | **+11.8 ± 45.1** |
| 200bb | fix 3 (open-size charts; elite-ref opens 3.0bb) | 1,975 | 1,741 | +8.5 ± 32.6 | +21.1 ± 33.2 | **-12.6 ± 25.2** |
| 200bb | all three | 1,450 | 1,008 | +24.6 ± 41.8 | +11.1 ± 37.9 | **+13.5 ± 46.7** |
| 100bb | fix 1 | 2,575 | 2,575 | +13.6 ± 24.0 | +13.6 ± 24.0 | **0.0 ± 0.0** |
| 100bb | fix 2 | 2,150 | 1,586 | +22.0 ± 25.9 | +12.6 ± 25.5 | **+9.4 ± 23.8** |
| 100bb | fix 3 | 2,125 | 1,869 | +13.1 ± 25.3 | +13.1 ± 25.7 | **0.0 ± 16.6** |
| 100bb | all three | 2,675 | 1,874 | +23.5 ± 24.4 | +13.5 ± 23.4 | **+10.0 ± 22.9** |
| 200bb | exp. 4: no BB leads into the raiser (fixes off) | 1,975 | 1,812 | +20.3 ± 34.1 | +21.1 ± 33.2 | **-0.8 ± 12.5** |

Fix 3 against the situation it targets: the opponent is a live Elite that opens 2.0bb as the SB and plays the 2.0bb family's first-in node (`opp=elite:machine oppconf=benchSbOpen:2`, seed 303, maxsecs 5400), target base vs base + fix 3:

| build | deals | identical | **fix 3 - base (paired)** |
|---|---|---|---|
| bench-fixes | 2,025 | 1,471 | **-7.7 ± 26.0** |
| scratch merge bench-fixes + leak-fold (6dad26c) | 2,050 | 1,489 | **-8.1 ± 26.1** |
| (merge base vs bench-fixes base, same deals) | 2,150 | 2,119 | +3.9 ± 6.9 |

**Reading.**
- **No gate shows a significant regression; none shows a significant gain either.** Against elite-ref the CIs are ±20-47 bb/100, which can only exclude losses larger than about 25-35 bb/100 at 200bb and about 13-25 at 100bb. Claims beyond "no large regression" are not supported.
- Fix 1 is essentially inert against elite-ref (1 differing deal of 1,975 at 200bb, none at 100bb): elite-ref does not trigger deep pfx jams. Its evidence is the replay frequency check and the GTO Wizard jam AIVAT (-5.24 ± 1.56 vs -0.25), not this gate.
- Fix 2 has the largest point estimates (+11.8 at 200bb, +9.4 at 100bb), not significant.
- **Fix 3 has negative point estimates at 200bb (-12.6 ± 25.2 vs elite-ref's 3.0bb opens, -7.7 ± 26.0 vs a 2.0bb opener) and 0.0 at 100bb.** Not significant, but it is the fix with the weakest support from these runs. Its case rests on the chart arithmetic (a 2.0bb open should be defended about 21%, not 36%) and the bots' wide opens. The live GTO Wizard / Slumbot runs are the real test (command below). If they do not confirm it, `pfOpenFam: false` reverts it alone.
- **leak-fold interaction.** On the scratch merge the fix-3 effect vs the 2.0bb opener is the same (-8.1 vs -7.7, CIs ±26), and merging leak-fold changes the base by +3.9 ± 6.9 on these deals (only 31 of 2,150 differ: the opener here is an equilibrium Elite, so leak-fold's pfx-based beliefs rarely move). This opponent cannot show the interaction that matters (wider BB defence leading to more BB single-raised pots against a wide, aggressive opener); that needs GTO Wizard. No conflict in code: the merge is clean, and `test_benchfix.js` passes on it.
- Experiment 4: forbidding the lead is -0.8 ± 12.5 (91.7% of deals identical): no evidence either way.

**Det hashes** (session `elite_hash_cfg.js` per table plus two deep HU tables, `bf/ehash.js`):

| table | main | branch, switches off | **branch, default** |
|---|---|---|---|
| HU 20bb | da3b46b2 | da3b46b2 | **da3b46b2** |
| 5-max 20bb | 72e03b88 | 72e03b88 | **72e03b88** |
| 6-max 20bb | becd3183 | becd3183 | **becd3183** |
| 3-way 100bb | 5840196e | 5840196e | 13e18101 (fix 2 applies to its heads-up pots, as intended) |
| HU 200bb / HU 100bb | 4d5cc32f / 3a4105f9 | same | e6e7f1c4 / 5e1a3883 (changed, as intended) |

The 20bb HU, 5-max and 6-max tables are identical, so 20bb play is unchanged and no 20bb no-loss test is needed. Tier hash: `actions 9164 hash 99d31d41`.

**Tests.** All 18 `sim/test_*.js` pass (new: `test_benchfix.js`), and so do `sim/bench/test_aivat.js`, `test_pairing.js` and `ext/test_proto.js` (131 passed). Headless Chrome autotests of the branch: `autotest=elite`, `autotest=elite&players=9`, `autotest=mixed&tourney=1` (worker) and `autotest=elite&compute=slice` (slice) each finished a day with uncaught 0 and JSERROR 0.

## GTO Wizard confirmation (not run: the live clients hold the locks)

From the `bench-fixes` worktree, a fresh run with the same client settings as `main`. The lock file and the hand caps are counted **per worktree** (`sim/bench/ext/out/gtow/` of the worktree it runs in), so make sure the `measure` client is stopped and lower `--cap-day` / `--cap-week` by what `measure` already played:

```
cd /Users/armaanmalhotra/astro205_claude/poker/.claude/worktrees/bench-fixes
python3 sim/bench/ext/gtow.py --run benchfix --hands 5000 --caps 1 --arch machine --cap-day <9000 - today's measure hands> --cap-week <24000 - this week's>
python3 sim/bench/ext/gtow.py --summary --run benchfix
```

Compare with the first 5,000 hands of `measure/.../gtow/main.jsonl` (also a fresh opponent model). Expected if the fixes work: BB jams facing a 4-bet near the chart's ~5%, no postflop all-in above 4x the pot, BB fold vs 2.25bb opens near 29%. The server's per-hand AIVAT SD in `main.jsonl` is 4.2 bb/hand, so 5,000 hands give about ±11.6 bb/100 (unpaired: ±16 for the difference with main's first 5,000). That cannot resolve the fix-1 effect (about +2.6 bb/100) or the others in total; the frequency checks are what 5,000 hands will settle, and a bb/100 claim needs about 20k+ hands.

## Next
- The 20bb heads-up chart is the 5-max chart with a 3.0bb SB open, so 2.0-2.5bb opens at 20bb get a 3.0bb defence. A HU 20bb ladder with open families would fix it, but it must pass the 20bb gates.
- Experiment 4's cause (one-street solves with k4 leaves favour OOP leads) and the deep BB over-fold after checks (leak-fold) both point to blueprint continuation leaves at 100-200bb (M1 at depth).
- pfx at depth: the 2% floor puts trash into modelled raise ranges, and pruned nodes are valued as folds. Both are inert now for jams; worth fixing before pfx is trusted deep for calls and raises.

# Over-folding: gadget, leaves and beliefs (2026-11-27)

Branch `leak-fold` (from main @4ef8833), not merged or deployed. Question: Elite folds more than the minimum-defence frequency after checking (and after betting, to raises). Is the cause the safe gadget, the leaves, the iteration caps, the raise-size abstraction, or the beliefs, and can a solver-based change fix it?

**Answer, in short:**
- The gadget, the leaves and the caps are **not** the main cause. At every spot type measured, Elite's in-game fold frequency equals, within 1–3 pp, the **equilibrium answer of its own observation solve** (same believed ranges, more iterations, no gadget), and a deeper reference solve (the next street solved explicitly) agrees or folds even more. Folding above α = bet/(pot+bet) is what Elite's abstract game says is balanced for the ranges Elite believes.
- The lever that moves the fold rate is the **opponent range Elite believes**. Making the bettor's range uniform (a 100% limper / opener) lowers the fold by 4 pp (20bb flop) to 10 pp (200bb flop). Measured against GTO Wizard's real cards, Elite's beliefs are badly over-confident (below).
- Shipped here: one belief change, the pfx role model in Elite's postflop beliefs (below). It fixes the worst calibration hole (an opener who raises 81% where the chart raises 52%), but it moves the fold rate only 1–2 pp, and in 25-hand bench sessions it almost never fires. **The over-fold leak is not fixed by this branch**; what remains is listed at the end.

## 1. Baseline fold frequencies (range-level = Elite's whole range at the spot, from its public solve)

| spot | depth, opponent | spots | Elite folds | α | source |
|---|---|---|---|---|---|
| limped pot, BB checks, flop pot bet (`Oc Ek \| Ek Ob`) | 20bb HU, LBR fcpa+j | 51 | 0.647 | 0.500 | `limp.js dump=1`, seed 31 |
| same, turn | 20bb HU, LBR | 8 | 0.529 | 0.500 | |
| limped pot, Elite bets flop, LBR raises (`Eb Or`) | 20bb HU, LBR | 7 | 0.655 | 0.500 | |
| limped pot, flop pot bet | 100bb HU, LBR | 21 | 0.606 | 0.500 | seed 11 |
| iso pot, flop pot bet / `Eb Or` | 100bb HU, LBR | 8 / 6 | 0.524 / 0.557 | 0.500 | |
| BB single-raised pot, flop bet after check | 200bb HU, GTO Wizard | 150 | 0.394 | 0.303 | `gtowspots.js` replay, 300 spots |
| same, turn | 200bb HU, GTO Wizard | 64 | 0.544 | 0.405 | |
| same, river | 200bb HU, GTO Wizard | 50 | 0.573 | 0.441 | |
| same, river, facing a raise | 200bb HU, GTO Wizard | 22 | 0.569 | 0.456 | |

Decision-level counts agree. From the GTO Wizard log (7.1k hands, Elite = `positions[0]`, BB single-raised pots, actual folds): flop vs 1/3 pot 33% (α 25%), turn vs pot 58% (α 50%), turn vs overbets (1.67 pot) 82% (α 63%), river vs 2/3 pot 54% (α 40%), river vs pot 62% (α 50%). In the LBR 20bb gate below, Elite folds 66% (250/376) to flop bets after checking a limped pot and 70% (37/53) to raises of its flop bets. GTO Wizard bets without seeing Elite's cards, so these counts are an unbiased sample of Elite's range.

6-max was not measured: LBR and the spot tools are heads-up only.

## 2. Decomposition (`sim/bench/diag/foldgad.js`, spots dumped by `limp.js` / `gtowspots.js`)

For each spot the dumped decision spec is re-solved, and the bettor's node (the observation solve) is rebuilt and solved at more iterations, with other leaves, with a deeper tree and with other ranges. Mean range-level fold frequency:

| variant | 20bb `Ek Ob` flop (12) | 20bb `Ek Ob` turn (8) | 20bb `Eb Or` flop (9) | 200bb flop (8) | 200bb turn (8) | 200bb river (12) |
|---|---|---|---|---|---|---|
| in game | 0.648 | 0.527 | 0.635 | 0.311 | 0.555 | 0.557 |
| re-solved, same caps (`cap`) | 0.647 | 0.526 | 0.636 | 0.293 | 0.554 | 0.557 |
| no gadget, Bayesian posterior (`post`) | 0.614 | 0.540 | 0.614 | 0.293 | 0.531 | 0.568 |
| no gadget, every prior hand enters (`enter`) | 0.576 | 0.187 | 0.180 | 0.235 | 0.403 | 0.369 |
| observation-solve equilibrium, game caps (`eqObs`) | 0.649 | 0.518 | 0.633 | 0.320 | 0.559 | 0.559 |
| the same at 300–600 iterations, full ranges (`eqHi`) | 0.635 | 0.521 | 0.631 | 0.321 | 0.562 | 0.564 |
| gadget with alt from `eqHi` (`gHi`) | 0.652 | 0.525 | 0.640 | 0.310 | 0.560 | 0.562 |
| gadget, alt = check value only (`gChk`) | 0.650 | 0.535 | 0.645 | 0.308 | 0.560 | 0.561 |
| `eqHi` with the old check-down leaf (`eqEq`) | 0.601 | 0.550 | 0.565 | 0.279 | 0.524 | – |
| next street solved explicitly (`eqDeep`, 10 cards, k4 leaves behind) | 0.646 | 0.522 | 0.587 | 0.403 | 0.526 | – |
| `eqHi` with the bettor's range uniform (`eqUni`) | 0.597 | 0.510 | 0.636 | 0.215 | 0.475 | 0.501 |
| mean α | 0.500 | 0.500 | 0.500 | 0.249 | 0.44 | 0.42 |

What this says, one candidate at a time:
- **Iteration caps:** `cap` ≈ `eqObs` ≈ `eqHi` within 1.5 pp everywhere. Ruled out.
- **Gadget (safe re-solve):** compared with the fair no-gadget reference (`post`), the gadget adds +3.3 pp (20bb flop), +2.1 (20bb `Eb Or`), +2.4 (200bb turn) and −1.1 (200bb river). The gadget's answer equals the observation solve's own equilibrium (`eqObs`), as a correct Resolve gadget should. The "8–9 pp" of the M0 notes compared the gadget with `enter`, which assumes every prior hand bets. That is an exploitative assumption, not a balanced one. Recomputing alt from a converged solve (`gHi`), or removing the other bet sizes from alt (`gChk`), changes nothing. The exception is big off-tree overbets. In one 200bb turn spot (2.8× pot) the gadget folds 0.81 and `post` 0.57; the gadget still equals `eqObs`/`eqHi` (0.81), against α = 0.74.
- **Leaves:** at 20bb after a check, the blueprint leaf agrees with the deeper reference (0.635 vs 0.646); the old check-down leaf was the optimistic one (0.601). Facing a raise of Elite's flop bet (`Eb Or`), the blueprint leaf folds +4.4 pp more than the deeper reference (0.631 vs 0.587): there it is somewhat pessimistic. At 200bb, k4 on the turn is +3.6 pp over the deeper reference, but on the flop it is −8 pp under it. Leaf pessimism exists in places (≤ 4–5 pp) but is not one-directional.
- **Why above α is "balanced" here:** the gadget pins the fold rate where the bettor's weakest betting hands get exactly their best alternative (alt). After a check, that alternative (checking back in position, with later streets) is worth 25–45% of the pot for the bottom third of the believed range (`altT` in the per-spot output). With alt = c·pot, a pot-sized bluff is indifferent at f = (1 + c)/2, i.e. 0.6–0.7 for c = 0.2–0.4. MDF assumes c = 0.
- **Raise-size abstraction:** off-tree bets enter the root exactly (extraTo) and get the same gadget. Turn overbets (off Elite's 0.5/1.0 tree) show the largest excess vs GTO Wizard (+19 pp, n = 264), and the one large gadget-vs-posterior gap above is an off-tree overbet. This is the place to look next, but on this sample it is not separable from the beliefs.
- **Beliefs:** the only variant that moves the fold rate a lot is the bettor's range (`eqUni`: −4 pp at 20bb, −10 pp on 200bb flops, −6 to −8 pp on 200bb turns and rivers).

## 3. Belief calibration against GTO Wizard's real cards

The GTO Wizard log has the bot's hole cards for every hand (`api_bot_cards`, after the hand; never visible to Elite). `foldgad.js calib=<log>` scores Elite's belief at each of the 300 replayed spots:

| | baseline | + pfx belief (shipped) | + pfx belief + likelihood tremble 0.2 (not shipped) |
|---|---|---|---|
| combos weighted < 3% of the max: belief mass / how often the real hand is one | 2.2% / **25.4%** ± 4.9 | 0.7% / 1.7% ± 1.5 | 0.5% / 1.7% |
| combos < 10% of max: mass / real | 4.1% / 31.4% | 5.0% / 18.1% | 4.5% / 16.1% |
| combos < 30% of max: mass / real | 13.4% / 48.5% | 14.8% / 38.8% | 14.0% / 36.8% |
| flop only, < 3%: mass / real | 1.2% / **25.5%** | 0.0% / 0.0% | 0.0% / 0.0% |
| real hand's probability of the observed bet in the observation solve < 0.02 | 30% of spots | 30% | 30% |
| PIT of the real hand's strength under the posterior (0.5 = calibrated) | 0.455 ± 0.034 | 0.463 ± 0.033 | 0.460 ± 0.034 |

- **Preflop belief: a quarter of GTO Wizard's real flop hands sat in Elite's 1.5% floor.** Elite believed the SB's 2.25–2.75bb open to be the HU chart's raise range (52% raise, 34% limp). GTO Wizard opens 81.5% and limps 4%, so most of the chart's limp hands are in its raise range. The geometric HUD blend (alpha ≤ 0.45) did not recover them.
- **Postflop observation likelihoods are over-confident.** The log score of the real hand under the posterior improves monotonically with a hand-independent tremble ε: −8.03 (ε 0) → −7.39 (0.1) → −7.26 (0.2) → −7.11 (0.5), on every street.
- Strength calibration of the posterior is only mildly off (PIT 0.455 ± 0.034, flop 0.436: real hands a little weaker than believed).
- **But better-calibrated beliefs barely move the fold rate.** Paired on the same 300 spots, the pfx belief changes Elite's fold by −1.6 ± 0.6 pp (flop), +0.5 ± 0.9 (turn) and −1.5 ± 1.5 (river). The tremble adds nothing measurable (0.0 / −0.3 / −0.4 pp). The gadget and the equilibrium are driven by the bulk of the believed range, not by its tail; only a much wider bulk (`eqUni`) moves them. So the tremble is left at 0 (`CONFIG.likTremble`, a bench knob).

## 4. The change (js/ai/elite.js)

`pfBeliefRange`, used by `handBeliefs` for opponents only. An opponent's preflop range for postflop beliefs is the chart range, with each of its chart actions taken under its **pfx role model**. That is the chart tilted by iterative proportional fitting to the gated, observed action frequencies of that role, the model pfx already uses for the ranges entering its own preflop decisions (`pfxModel`). With no gated evidence (an equilibrium opponent, or too few hands) the range is the chart's, bit for bit; the pfx gate is a 1.96-sd interval around the expected count. Limps by non-blind seats and jams keep the old path. Elite's own range is unchanged. `CONFIG.pfx.belief` (default true) turns it off.

It is a solver-input change (what the opponent holds), not a "call more" rule: every decision is still the same gadget re-solve.

## 5. Gates (paired vs the shipped build, `jsroot=` a `git archive 4ef8833 js` copy, same seeds and caps, det=1, caps 0.35, AIVAT, 95% CI)

Elite bb/100. "new − shipped" is the per-deal paired difference; "identical" counts deals where both builds played exactly the same.

| gate | run | deals | new | shipped | **new − shipped** | identical |
|---|---|---|---|---|---|---|
| (a) LBR 20bb HU | `opp=lbr:fcpa+j depth=20 hands=25 blocks=40 seed=31 tags=1` | 1,000 | −5.2 ± 13.8 | −2.3 ± 14.1 | **−2.9 ± 5.7** | 914 |
| (a) LBR 100bb HU | `opp=lbr:fcpa+j depth=100 hands=25 blocks=20 seed=11 tags=1` | 500 | +32.2 ± 75.0 | −1.8 ± 75.6 | **+34.0 ± 53.6** | 353 |
| (b) vs elite-ref 20bb HU | `ref=elite-ref depth=20 hands=50 blocks=20 seed=11` | 1,000 | +4.6 ± 8.7 | +4.9 ± 8.7 | **−0.3 ± 1.2** | 992 |
| (b) vs elite-ref 100bb HU | `ref=elite-ref depth=100 hands=25 blocks=20 seed=12` | 500 | +13.6 ± 52.0 | +8.8 ± 52.0 | **+4.8 ± 5.5** | 492 |
| (c) station 20bb HU | `opp=s:station depth=20 hands=50 blocks=20 seed=11` | 1,000 | +61.3 ± 19.6 | +61.6 ± 19.3 | **−0.3 ± 7.9** | 860 |
| (c) station 100bb HU | `opp=s:station depth=100 hands=50 blocks=8 seed=11` | 400 | +92.2 ± 137.3 | +62.4 ± 136.3 | **+29.8 ± 51.5** | 370 |
| (c) maniac 20bb HU | `opp=s:maniac depth=20 hands=50 blocks=20 seed=11` | 1,000 | +39.2 ± 16.9 | +30.8 ± 16.9 | **+8.4 ± 6.8** (significant gain) | 949 |

The shipped arm reproduces the M1 LBR check exactly (−2.29 ± 14.13 on the same seed), so the frozen copy is the shipped build.

- No gate shows a significant loss. The only significant result is a gain vs the maniac (+8.4 ± 6.8): it opens 2.2× wider than the chart, so the gate fires within the session.
- **The targeted fold frequencies did not move.** LBR fold counts by spot, shipped → new, on the same deals:
  - 20bb, flop bet after a limped-pot check: 250/376 = 0.66 → 245/377 = 0.65.
  - 20bb, raise of Elite's limped-pot flop bet: 0.70 → 0.73 (37/53, 35/48).
  - 20bb, turn bet after a check: 0.58 → 0.58.
  - 100bb, flop bet after a limped-pot check: 0.71 → 0.71 (118/167, 120/169).
  - 100bb, turn bet after a limped-pot check: 0.71 → 0.84 (39/55, 41/49), and iso-pot turn 0.57 → 0.68 (8/14, 13/19). Both are small counts on deals that diverged and not significant, but they point the wrong way.
- Gate (a) asks for the fold frequencies to move toward balanced. **It is not met.** The 100bb exploitability point estimate is better, not worse, but its CI is wide.
- 6-max was not gated: the change applies wherever pfx has a chart, but none of these tools run 6-max.

- **Tier hash** `actions 9164 hash 99d31d41` (unchanged). **All 16 `sim/test_*.js` pass.**
- **Autotests** (headless Chrome, this worktree): `autotest=elite`, `autotest=elite&players=9`, `autotest=mixed&tourney=1` and `autotest=elite&compute=slice` each ran 1 day, uncaught 0, JSERROR 0, compute worker / worker / worker / slice. The autotest human busted early in all four (net −1000); the shipped main does the same on `compute=slice` (checked).

## 6. What is left (not fixed here)

1. **The over-fold vs α is mostly the abstraction's equilibrium for the believed ranges**, through the alt value of checking back. The fixes with leverage:
   - (a) Beliefs that start wide for population-typical opponents, with no evidence needed. For example, the postflop prior of an opener's range taken from a population model, not from Elite's own chart: the chart's 34% limp is what Elite would do, not what opponents do. This needs a population model and its own gates.
   - (b) A calibrated observation model (the tremble above improves the log score by about 0.9 nats per spot), which on its own does not move folds.
2. **Leaf pessimism in `Eb Or`** (blueprint leaf +4.4 pp vs a deeper reference at 20bb) and **turn k4 at 200bb** (+3.6 pp): candidates for the depth-limited search to go one street deeper at those nodes (`deepen`), at a compute cost.
3. **Off-tree overbets** (turn 1.67–2.8× pot vs GTO Wizard: +19 pp over α). Adding an overbet to Elite's own turn tree would let the observation solve price them as a strategy, not only as an extraTo.
4. In 25–50-hand bench sessions the pfx gate almost never fires (vs LBR: decayed n ≈ 8.5 SB opportunities, limp excess 2.67 vs the 2.74 needed), so the bench cannot show the change's effect against long-session opponents. Against GTO Wizard (7k hands) it fires on every hand.

## Files
- `js/ai/elite.js`: `pfBeliefRange`, `CONFIG.pfx.belief`, `CONFIG.likTremble` (0, bench knob), `lik.agg`.
- `sim/bench/diag/foldgad.js`: the decomposition and `calib=` mode.
- `sim/bench/diag/gtowspots.js`: replays Elite's facing-bet spots from an external-benchmark log through the bridge, in-process, with the bridge's opponent-model snapshot (read-only on the log).
- `sim/bench/diag/limp.js`: `opp=`, `pl=*`, `face=1`.

# BB out-of-position aggression (bb-aggr, 2026-11-29)

Branch `bb-aggr` (from `bb-base` @ce7a541). It is not merged or deployed. It acts on the single-raised-pot (SRP) findings of the BB study (session scratchpad `bbstudy/srp`, `river`, `pre`, `gtow`). Leads cost −3.5 bb/100 and check-raises −2.1. Three switches were added in `js/ai/elite.js` (`bbAggr`, gate `bbDeep`); a fourth candidate was verified and needed no code.

**The gate (`bbDeep`).** All of these must hold:
- the solving Elite is the hand's big blind (`h.bbSeat === game.seat`);
- exactly 2 players were dealt in (heads-up pots of bigger tables are excluded, which is stricter than `deepTree`);
- the hand's effective starting stack is above `CONFIG.deepBB` (25bb). Antes are not excluded, as in `deepTree`.

The switches change only the **root** options of a solve rooted at Elite's own node, in decision and observation solves alike (`solveFor`, `solveForExtra`). The modelled opponent tree and everything below the root are unchanged.

| switch | node | change | default |
|---|---|---|---|
| `bbNoLead` | flop, first to act, the opponent made the last preflop raise | root `noRaise`: check only | false |
| `bb3bpSizes` | flop, first to act, Elite made the last of exactly 2 preflop raises (Elite 3-bet, called) | root bet sizes (e.g. `[0.33]`; `null` = tree 0.33/0.75) | null |
| `bbTurnSizes` (+`bbTurnAll`) | turn, SRP, first to act, after flop check-check (`bbTurnAll`: after any flop line) | root bet sizes (e.g. `[0.33, 1.0]`; `null` = tree 0.5/1.0) | null |

Bench only: `dup.js perseat=1` (the target's per-deal AIVAT in its BB and SB hands), and `parseKV` number lists (`k:a;b`).

## Pre-registered frequency targets (GTO Wizard log, `main.jsonl`, 12,718 hands; scratch `bbaggr/refs.py`, `xr.py`)

| node | Elite (log) | GTO Wizard as BB | target |
|---|---|---|---|
| SRP flop, BB first | lead 19.0% (0.33: 11.6, 0.75: 7.4) | 1.4% | ≤ 2% |
| 3-bet pot, BB 3-bettor, flop | check 46.8 / 0.33 28.8 / 0.75 20.1 / over 4.3 | 41.3 / 44.4 / 4.8 / 9.0 | 0.75 ≤ 5%, 0.33 toward 44, overbet toward 9 |
| SRP turn after flop check-check | probe 32.8 (0.5: 17.0, 1.0: 15.8) | 38.7 (0.33: 18.6, 0.75: 16.3, over 3.9) | probe toward 38.7 with a 0.33 size in use |
| SRP turn after a called flop check-raise | barrel 63.4 (0.5: 43.9, 1.0: 19.5) | 60.0 (0.33: 25.5, 0.75: 18.2, over 16.4) | barrel stays 55–65% |

## (a) Replays of logged GTO Wizard spots

**Method.**
- Scratch `bbaggr/spotfreq.js`: the bridge is restored from `main.snap.json` and replays to Elite's logged decision, at caps 1 (det).
- The measure is the range-level root strategy of the decision solve (each hand's probabilities weighted by belief), paired per spot.
- 80 random spots per node from hands 2,001+ (`mkspots.py`), and all 82 check-raise-called turn spots.

| node / variant | check | 0.33 | 0.5 | 0.75 | 1.0 | 1.25 | ms/iteration vs base |
|---|---|---|---|---|---|---|---|
| SRP flop lead, base | 84.4 | 10.8 | – | 4.7 | – | – | |
| … `bbNoLead` | **100** | 0 | – | 0 | – | – | 0.67 |
| 3-bet pot flop, base | 46.3 | 32.9 | – | 20.8 | – | 0 | |
| … `bb3bpSizes [0.33, 1.25]` (the brief's) | 45.8 | 29.3 | – | 0 | – | **24.9** | 0.96 |
| … `[0.33, 0.75, 1.25]` | 45.7 | 28.7 | – | 2.2 | – | 23.5 | **1.47** |
| … **`[0.33]`** | 44.2 | **55.8** | – | 0 | – | – | 0.99 |
| SRP turn after check-check, base | 65.8 | 0 | 17.7 | – | 16.4 | – | |
| … add 0.33 (`[0.33, 0.5, 1.0]`) | 57.6 | 20.3 | 6.3 | – | 15.8 | – | **1.64** (1.33x nodes) |
| … **`bbTurnSizes [0.33, 1.0]`** | **57.5** | **24.6** | 0 | – | 17.9 | – | 0.81 |
| turn after called check-raise, base | 39.9 | 0 | 37.2 | – | 22.9 | – | |
| … add 0.33 (`bbTurnAll`) | 32.7 | 24.9 | 18.5 | – | 23.9 | – | 1.18 |

Paired differences (95% CI over spots): `bbNoLead` check +15.6 ± 2.0 pp (80 spots), by construction; `[0.33]` 3-bet pot 0.33 +22.9 ± 2.7, 0.75 −20.8 ± 2.7, total bet +2.2 ± 0.6; `[0.33, 1.25]` overbet +24.9 ± 2.7 (80 spots); turn `[0.33, 1.0]` probe +8.4 ± 1.1, 0.33 +24.6 ± 2.3; turn after a called check-raise (`bbTurnAll`) barrel +7.2 ± 1.9.

**Reading.**
- `bbNoLead` meets its target by construction, and the decision solve is a third cheaper.
- **The brief's `[0.33, 1.25]` misses its target.** Elite moves its whole 0.75-pot share into the 1.25 overbet (25% vs GTO Wizard's 9%), and the 0.33 share falls. Its total distance to GTO Wizard's mix (sum of |Δ| over check/0.33/0.75/overbet) is 40 pp, against 42 for the base. `[0.33]` alone moves 0.75 to 0 and 0.33 to 56% (GTO Wizard 44%), distance 28 pp, at the same cost. **`[0.33]` was the arm benched.** A 3-size menu costs 1.47x per iteration for no better mix.
- Turn: adding 0.33 to [0.5, 1.0] does what GTO Wizard does (probe 42%, 0.33 share 20%), but costs 1.64x per iteration, above the 1.5x budget. **Replacing 0.5 by 0.33** (`[0.33, 1.0]`) gives the same frequencies (probe 42.5 vs GTO Wizard 38.7, 0.33 share 24.6 vs 18.6) and is 0.81x per iteration. That variant was benched.
- `bbTurnAll` (the F2 follow-through) **fails its target**: after a called check-raise, a 0.33 option raises Elite's barrel from 60% to 67% (GTO Wizard 60%). The F2 loss is in the turn barrels, so `bbTurnAll` stays off and was not benched. **F2 is not addressed by a size change.** Elite's barrel frequency there already matches GTO Wizard's; what is left is composition, i.e. the leaf/horizon issue.

## F1 cause: deeper search is not affordable

**Probe.** Scratch `bbaggr/deepcost.js`, 6 logged lead spots, caps 1. It runs the cheapest deeper solve: a flop+turn solve at Elite's flop decision node, depth 1, k4 leaves after the turn, 3 sampled turn cards, 100 hands per side, turn sizes 0.5/1.0.

**Result.**
- It costs **271–301 ms per iteration**, against 24–28 for the shipped one-street solve: **about 11–12x**.
- After 20 iterations it leads **more**, not less (range lead 0.33–0.52, against 0.04–0.31), because it is far from converged.
- Inside a 1.5x time budget it would get about 5–10 iterations. bench-fixes found the converged depth-1 solve cuts leads by 7.6 ± 6.2 pp, but that took about 3 minutes per spot.

**Conclusion.** A cheap deeper search is not viable in the browser. A k4 leaf correction for in-position realisation needs its own research. So the fallback was implemented: `bbNoLead`, BB-gated suppression of the lead. Leads gone also means no turn barrel after a called lead, the CONFIRMED −100 ± 79 per barrel.

## Candidate 5: river jams over 2x pot (verified, no code)

**Log.** In the GTO Wizard log (live build, `JAM_MAX` 12), Elite as the BB in SRP made 17 river all-ins adding more than 2x the pot after the call:
- 12 of them were above 4x (4.5–10.9x). `bb-base`'s `deepJamMax: 4` removes these by construction: the solver offers no all-in above 4x, and listed sizes only round up to all-in below about 2.2x pot.
- 5 were between 2.0x and 3.6x and remain possible (adv −999, −736, −429, −309, +63; mean −482).

**Decision.** A tighter BB river cap (2.5x) would touch 3 of those 5. n = 5 cannot support a change, so none was made.

## (b) Paired duplicate vs elite-ref, 200bb

**Setup.**
- `dup.js target=elite:machine opp=ref:machine ref=elite-ref n=2 caps=0.35 det=1 rs=1 hands=25 perdeal=1 perseat=1 depth=200`, live Elite with `tgtconf=` vs the frozen elite-ref. All arms of a seed play identical deals.
- Pre-registered: 80 blocks (2,000 deals) per arm, wall-clock bound at `maxsecs` 10,800 (seed 401) or 9,000 (seed 402).
- The machine was shared with another agent's runs, so arms reached 1,375–1,450 deals. Pairing uses the common deals.
- bb/100, dup + AIVAT-lite, 95% CI over deals:
  - "all" = per-deal mean over both seats;
  - "BB hands" = the target's AIVAT in the replay where it was the BB (bb/100 of BB hands), likewise "SB hands".

| arm (seed) | deals | identical deals | arm − base, all | BB hands | SB hands |
|---|---|---|---|---|---|
| `bbNoLead` (401) | 1,425 | 1,328 | +7.1 ± 28.0 | +24.6 ± 50.1 | −10.4 ± 24.9 |
| `bbNoLead` (402) | 2,000 | 1,862 | −13.3 ± 20.0 | −11.4 ± 25.6 | −15.3 ± 30.7 |
| **`bbNoLead`, pooled** | **3,425** | | **−4.8 ± 16.5** | **+3.6 ± 25.7** | −13.3 ± 20.7 |
| `bb3bpSizes [0.33]` (401) | 1,425 | 1,413 | −1.3 ± 7.9 | −8.8 ± 10.4 | +6.3 ± 11.8 |
| `bbTurnSizes [0.33, 1.0]` (401) | 1,375 | 1,359 | −0.7 ± 13.7 | −12.7 ± 14.7 | +11.3 ± 23.1 |

Arm levels vs elite-ref are noisy: base −60.7 ± 50.5 (seed 401), +12.6 ± 38.0 (seed 402).

**Reading.**
- No arm is significantly different from the base, either way.
- **elite-ref rarely reaches the nodes `bb3bpSizes` and `bbTurnSizes` act on:** 12 and 16 of about 1,400 deals differ. Those two gates can only say "no large regression"; they say nothing about EV.
- `bbNoLead` changes about 7% of deals. Its point estimates are positive on BB hands, but the CIs are ±35–50 bb/100.
- The SB-hand differences come only from the opponent model downstream of the BB hands. Elite's SB decisions are bit-identical (hash below).

## (c) LBR 100bb

`dup.js opp=lbr:fcpa+j n=2 depth=100 hands=25 blocks=20 seed=11 caps=0.35 perdeal=1 perseat=1`, `bbNoLead` vs base. 500 deals, **all 500 identical**: +73.2 ± 85.1 for both, difference 0.00.

LBR's action set never makes a preflop raise that the BB calls into a flop where it is first to act, so no switch can act on it. The check is uninformative, not passed on evidence. `bb3bpSizes` and `bbTurnSizes` need single-raised or 3-bet pots and were not run for the same reason.

## Timing (browser budget)

- **Decision time at caps 1 is wall-clock bound in the browser** (msBudget × msMul), so a costlier tree means fewer iterations, not more time. ms per iteration on the affected nodes, from the replays:
  - `bbNoLead` 0.67x (the root has one action);
  - `bb3bpSizes [0.33]` 0.99x;
  - `bbTurnSizes [0.33, 1.0]` 0.81x.

  All are within the 1.5x limit. The rejected 3-size menus were 1.47x and 1.64x.
- Det-mode decision solves at caps 1 (jsc, 4–8 other jobs running): flop lead node 3.9 s → 2.6 s; 3-bet-pot flop 3.5 → 3.3; turn after check-check 5.2 → 4.1. For comparison, adding 0.33 to the menu takes it to 7.0.
- dup `eliteMsAvg` per decision: base 445, nolead 428, tbp 451, turn 460 ms.

## Invariance and tests

**Tier hash.** `jsc sim/bench/diag/tier_hash.js -- root=.` prints `actions 9164 hash 99d31d41`.

**Elite det hash.** Scratch `bbaggr/ehash2.js`: det mode, capScale 0.3, 40 hands per table. The "SB-only" lines use a fresh Game per hand and hash only Elite's decisions when it is the small blind (60 hands each). All switches were on (`bbNoLead`, `bb3bpSizes [0.33]`, `bbTurnSizes [0.33, 1.0]`, `bbTurnAll`) and compared with all off:

| table | off | on |
|---|---|---|
| HU 20bb elite/advanced | 59d5285b | 59d5285b |
| HU 20bb elite/elite | f87f61b2 | f87f61b2 |
| 5-max 20bb | ea11353d | ea11353d |
| 3-way 100bb | 3fbfce63 | 3fbfce63 |
| 6-max 20bb | c7c2b63e | c7c2b63e |
| 6-max 200bb | 24a58969 | 24a58969 |
| SB-only HU 200bb vs advanced | 2a808b1 | 2a808b1 |
| SB-only HU 100bb vs advanced | 759fe0c4 | 759fe0c4 |
| SB-only HU 200bb vs intermediate | 1318be82 | 1318be82 |
| (control) HU 200bb elite/advanced, full session | ec2c526c | a278d6d3 (changes, as intended: BB play) |

**Tests.**
- All 19 `sim/test_*.js` pass, including the new `sim/test_bbaggr.js`. That test plays hands to Elite's decision and reads the decision solves' root spec. It covers each switch on and off; 20bb, Elite as the SB, and a 3-handed table (BB first to act) are identical with everything on.
- `sim/bench/test_aivat.js`, `test_pairing.js` and `ext/test_proto.js` (131 passed) also pass.

## Recommendation

**All three switches ship off on this branch**, so the branch plays exactly like `bb-base`. That is a choice, not a measured result: none of the paired gates can resolve the effects that matter here (a few bb/100).

- **`bbNoLead`: ship candidate.**
  - **For:** the frequency target is met (lead 16% → 0, GTO Wizard 1.4%); the decision is cheaper; leads drop with depth (bench-fixes' depth-1 solve), so the lead looks like an artefact of the one-street horizon; and it removes the turn barrel after a called lead, which the SRP study CONFIRMED at −100 ± 79 per barrel. The 200bb elite-ref gate shows no regression it can detect: pooled −4.8 ± 16.5 overall, +3.6 ± 25.7 on BB hands, n.s.
  - **Next step:** a live GTO Wizard run with `bbNoLead: true` (the bench-fixes `gtow.py` recipe). There the expected gain, up to the −3.5 bb/100 of BB hands the lead line costs, and the line itself can be measured.
  - **Not evidence:** the LBR check. It cannot reach the node.
- **`bb3bpSizes`: use `[0.33]`, not the brief's `[0.33, 1.25]`.**
  - `[0.33, 1.25]` turns the 0.75 bets into 25% overbets (GTO Wizard 9%) and fails its pre-registered target.
  - `[0.33]` meets the 0.75 target and moves the mix closest to GTO Wizard, at no cost in time.
  - Against elite-ref it is inert (12 of 1,425 deals differ; −1.3 ± 7.9).
  - The EV evidence for the fix is weak: 0.75-pot c-bets cost −2.0 ± 1.9 per hand, not significant.
  - Recommendation: optional. Turn it on only together with a GTO Wizard confirmation run.
- **`bbTurnSizes [0.33, 1.0]` (after flop check-check only; `bbTurnAll` off): don't ship yet.**
  - It meets its frequency target (probe 34 → 42.5%, 0.33 share 25%, GTO Wizard 38.7% / 18.6%) and is 0.81x per iteration.
  - The evidence for this fix is small: F3, about −1.0 ± 1.0.
  - The elite-ref gate barely touches it (16 deals), and its BB-hand point estimate is −12.7 ± 14.7.
  - The 3-size menu (`[0.33, 0.5, 1.0]`) exceeds the time budget (1.64x).
- **F2 (check-raise follow-through): no change.** Elite's barrel frequency after a called check-raise already matches GTO Wizard's (63 vs 60%). The only cheap lever, a 0.33 option, raises it to 67%. What remains is composition, which needs the deeper or better-leafed search.
- **Candidate 5 (river jams > 2x): no change.** `deepJamMax: 4` already removes 12 of the 17 logged cases; the remaining 5 are too few to act on.
- **Candidate 6 (pocket pairs): not looked at.**

## Files
- **Code:** `js/ai/elite.js` (`bbDeep`, `bbAggr`, CONFIG `bbNoLead` / `bb3bpSizes` / `bbTurnSizes` / `bbTurnAll`), `sim/test_bbaggr.js`, `sim/bench/dup.js` (`perseat`), `sim/bench/lib.js` (`parseKV` number lists).
- **Scratch `bbaggr/`** (not in the repo):
  - `spotfreq.js`, `mkspots.py`, `spots_*.json`, `f_*.jsonl`, `fsum.py` (replays);
  - `refs.py`, `xr.py`, `jams.py`, `logp.py` (log references);
  - `deepcost.js` (deep-search cost probe);
  - `ehash2.js` (hashes);
  - `gate.sh`, `lbr.sh`, `pairs.py`, `g/` (paired runs).
# BB beliefs: tempered opponent beliefs as the heads-up big blind (branch `bb-belief`, 2026-11-29)

Branch `bb-belief` (from `bb-base`), not merged or deployed. Target: the engine study's fault 1. When GTO Wizard bets into Elite's BB, its real hand sits at strength PIT 0.38 of Elite's belief, and 28% of real hands are in the belief's lightest 10%. **Result: the beliefs can be calibrated and the facing-bet folds move to about α + 5 pp, but the paired gates against elite-ref and LBR come out negative. Every switch ships off.**

## Switches (js/ai/elite.js CONFIG, all default off)
All are gated by `bbDeep(game, actor)`: the viewing Elite is `h.bbSeat` of a hand dealt to exactly 2 players, the actor is the other player, and the effective starting stack is above `deepBB` (25bb). Antes are not excluded, as in `deepTree`.
- `bbLikTemper` τ (1 = off): the opponent's bet or raise updates the belief with `lik^τ`. `bbLikTremble` is the same tremble as `likTremble`, mixed in before τ.
- `bbLikPassive` τ (1 = off): the same for that opponent's checks and calls.
- `bbPfTemper` τ (1 = off): the opponent's preflop belief range is raised to the power τ when postflop beliefs start.
- `bbGadPg` (0 = off): facing that bet, the safe gadget's entering decision is the (tempered) likelihood with weight pg. This is the solver's existing Phase 2 pg/e mixing, and 1 − pg stays the free Resolve choice.
- Bench: with `perdeal=1`, `dup.js` also writes `perDealBB` / `perDealSB`, the target's per-deal AIVAT by seat role in heads-up.

## (a) Calibration and fold replay (`bbstudy/engine/erep.js`, same 150 BB postflop decisions of 45 hands as the engine study, `every=13 off=14`, main.snap.json, caps=1)
The base run reproduces the engine study's numbers exactly. Calibrated values: PIT 0.5, tail 0.10, heavier-mass rank 0.5. PIT of the real hands under a *uniform* belief is 0.488, so GTO Wizard's betting ranges are close to uniform in strength.

| variant | PIT | real hand in lightest 10% | log gain (bits) | air believed / real | range fold − α at facing-bet spots, flop / turn / river / all (n 21/10/12/43) |
|---|---|---|---|---|---|
| base | 0.384 | 0.28 | −0.04 | .36 / .55 | +6.0 / +11.9 / +11.0 / **+8.8** ± 2.1 pp |
| bbLikTemper 0.5 (the proposed lever) | 0.388 | 0.28 | −0.02 | .36 / .55 | +6.0 / +11.9 / +10.0 / +8.5 |
| bbLikTemper 0.3 | 0.394 | 0.27 | −0.01 | .37 / .55 | +6.0 / +11.9 / +9.5 / +8.3 |
| bbPfTemper 0.5 | 0.402 | 0.24 | +0.22 | .38 / .55 | +5.0 / +11.3 / +10.0 / +7.9 |
| all three 0.5 | 0.408 | 0.23 | +0.19 | .39 / .55 | +5.0 / +11.6 / +8.2 / +7.4 |
| bbPfTemper 0.25 | 0.422 | 0.15 | +0.17 | .41 / .55 | +2.2 / +10.2 / +6.9 / +5.4 |
| **all three 0.25 (arm T)** | **0.440** | **0.13** | **+0.27** | .43 / .55 | +2.2 / +10.1 / +5.7 / **+5.0** ± 1.9 |
| all three 0 (uniform) | 0.476 | 0.02 | +0.02 | .49 / .55 | −4.0 / +9.0 / +4.9 / +1.5 |
| T + bbGadPg 0.5 (arm TG) | 0.440 | 0.13 | +0.26 | .43 / .55 | +0.4 / +8.0 / +2.2 / **+2.7** ± 2.6 |
| bbLikTemper 0.5 + bbGadPg 1 | 0.389 | 0.27 | −0.01 | .36 / .55 | +1.5 / −0.2 / −8.8 / −1.8 ± 5.0 |

- **Tempering only the bet/raise likelihood does almost nothing.** At τ = 0.3, PIT moves 0.384 → 0.394, and the folds do not move. Most of the over-confidence is already in the range *before* the bet: the preflop belief, plus the opponent's checks and calls. A facing-bet decision is also a gadget re-solve over the pre-bet range (`hb.safe.prior`), so the bet's own likelihood never reaches that decision. It only reaches later streets.
- Arm T (all three at τ 0.25) gives the best log score (+0.27 bits per spot vs −0.04). The tail goes 28% → 13% and the heavier-mass rank 0.62 → 0.50.
  - PIT 0.44 is still under 0.5. GTO Wizard's bets are air-heavy and polarised (55–62% air vs 50% for a uniform hand), and flattening alone cannot produce that shape.
  - Lines that were already calibrated stay so: turn after a checked flop goes PIT 0.43 → 0.48 (tail .12 → .06). Facing turn overbets of 1.1 pot or more (separate 25-spot replay, `st=2 face=1 minfr=1.1`) goes 0.44 → 0.51.
  - Paired fold change vs base: flop −3.8 ± 1.6 pp, turn −1.8 ± 3.1, river −5.3 ± 4.4, all −3.8 ± 1.6 pp. TG: −6.1 ± 2.2 pp.
- The gadget's alt is the remaining fold pin, as the engine report suspected. The turn stays about 10 pp over α under every belief variant (+9 even with a uniform belief). Only `bbGadPg` moves it. At pg 1 it overshoots on the river (−8.8 ± 14.7 pp) and gives up the gadget's worst-case guarantee.

## (b) Paired dup vs elite-ref, 200bb
Pre-registered: `dup.js target=elite:machine opp=ref:machine ref=elite-ref n=2 caps=0.35 det=1 rs=1 hands=25 perdeal=1 depth=200 seed=301 blocks=80 maxsecs=14400`, one process per arm, scored on the target's BB hands (`perDealBB`).
- The machine was loaded by other agents, so the 4-hour wall-clock bound stopped every arm at 70–71 blocks (stopping does not depend on outcomes). Pairing uses the common deals.
- Figures are bb/100 with 95% CIs.

| arm | deals | BB hands: arm − base | SB hands: arm − base | all (dup + AIVAT): arm − base | identical deals |
|---|---|---|---|---|---|
| T (τ 0.25 ×3) | 1,775 | **−46.8 ± 48.0** | −6.7 ± 22.4 | **−26.8 ± 26.7** | 1,503 |
| TG (T + bbGadPg 0.5) | 1,750 | −23.6 ± 62.0 | −10.6 ± 31.5 | −17.1 ± 35.9 | 1,487 |

The base arm makes +15.1 ± 36.6 overall: BB −58.6 ± 55.7, SB +88.8 ± 65.0. SB hands differ only through session memory, such as HUD stats after diverged BB hands.

## (c) LBR 100bb (`opp=lbr:fcpa+j n=2 depth=100 hands=25 blocks=20 seed=11 caps=0.35 perdeal=1`, 500 deals)
| arm | all | BB hands | identical |
|---|---|---|---|
| base | +73.2 ± 85.1 | +55.2 ± 129.6 | |
| T | +14.1 ± 71.5 | −66.9 ± 97.5 | |
| **T − base (paired)** | **−59.1 ± 68.5** | **−122.1 ± 118.7** | 323 / 346 |

A replication on seed 12 was started after seeing this and then stopped unfinished. It is not reported.

## Reading
- **Arm T fails gate (b).** The overall paired difference is −26.8 ± 26.7, at the edge of significance, and the BB-side point estimate is −47. Against LBR its BB hands lose −122 ± 119, also at the edge. That is the predicted risk of flatter beliefs: an opponent who bets value-heavy collects the extra calls. TG is not significant either way (−17 ± 36), and it has no LBR run.
- This is not proof that the tempering is wrong against GTO Wizard. elite-ref bets exactly the way Elite's own observation solve predicts, so it is the one opponent for which untempered beliefs are correct. LBR bets value-heavy by construction. Neither looks like the population the calibration came from. Still, the gates are the gates. A fixed, opponent-independent flattening is not safe to ship.
- **Recommendation: ship none of the switches (all default off; the code is inert).** The direction worth pursuing: make τ opponent-adaptive. Start at 1 and lower it only when showdown evidence shows the opponent's betting range is wider than the posterior, for example the PIT of shown hands against the belief at the time, which is public information. Gate it with the same runs. The turn pin needs work on the gadget's alt (IP check-back value from the k4 leaf), not on beliefs.

## Invariance, tests, timings
- Tier hash: `actions 9164 hash 99d31d41`.
- `bf/ehash.js` (HU 20bb, 5-max 20bb, 3-way 100bb, 6-max 20bb), with every switch on (`bbPfTemper/bbLikTemper/bbLikPassive 0.25, bbLikTremble 0.1, bbGadPg 0.5`), matches switches off and matches `bb-base`: total `5bf3edd4`; ab7ca62e / 72e03b88 / d0dfa2c2 / becd3183.
- SB-only deep hash (`bbb/sbhash.js role=sb`): 80 fresh HU hands with Elite as the SB, 40 at 200bb and 40 at 100bb, opponent Advanced, 328 actions and 66 solves. `b7dbab63` for on, off and `bb-base`.
- The same hash with Elite as the BB changes, as intended: f65974d → 9b83d31f.
- All 18 `sim/test_*.js` pass. New: `sim/test_bbbelief.js` (each switch changes and flattens the BB's belief at 200bb; the SB's belief and all 20bb beliefs and decisions are bit-identical; bbGadPg changes the facing-bet solve).
- Time at caps=1, 6 HU 200bb spots, loaded machine, off → on:
  - observation update: 5,067 → 5,002 ms;
  - BB facing the flop bet: 1,080 → 990 ms;
  - BB first on the turn: 5,194 → 5,419 ms (1.04×).
  - The work added is one `pow` per combo per update; iterations are unchanged. dup `eliteMsAvg` is 492 (base) vs 491 (T).
- Scripts and outputs are in the session scratchpad `bbb/`: `erep.js` (adds `pitU`), `sum.py`, `pair.py`, `pair_bb.py`, `sbhash.js`, `timing.js`, `cal_*.out`, `dup_*.json`, `lbr_*.json`.
