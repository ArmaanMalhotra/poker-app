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
