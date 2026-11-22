# Phase 0: real-time solver quality

**Scripts:**
- `sim/bench/diag/solver_quality.js`: per-solve log, profile exploitability, Elite-side exploitability vs a reference, and convergence curves. Summarised by `summarize_solver.py`.
- `regret.js`: per-decision regret decomposition. Summarised by `summarize_regret.py`.
- `beliefs.js`: whether the opponent's real hand is in Elite's belief and solve.

Raw output is in `sim/bench/diag/out/`: `sq_*.txt`, `rg*.txt`, `bl_*.txt`. The summaries are `solver_summary_s1.md`, `solver_summary_s035.md` and `regret_summary.md`.

**Setup.**
- Mixed tables (2 Elites, plus Advanced, Intermediate and Beginner), stacks reset every hand.
- Configurations:
  - browser settings (trialScale 1: 260 iterations / 420 ms per decision, 150 / 220 ms per observation solve): 5-max 20bb, 5-max 100bb, 3-max 200bb;
  - sim settings (trialScale 0.35: 91 / 147 ms and 53 / 77 ms): 5-max 20bb and 100bb.
- About 1,260 solves in total, of which about 520 are Elite decision solves.

**Two solve kinds.**
- `decide`: Elite's own decision. It uses the exploit lock and always keeps Elite's own combo.
- `obs`: run in `preAct` to update the range of whoever is acting in a heads-up pot with an Elite. The exact size is inserted at the root. No lock, and the actor's real combo is not forced in.

**Exploitability.**
- Measured in the solver's own abstraction: the depth-limited street tree, the capped hand lists and the sampled flop run-outs.
- **Profile exploitability** is (BR0 + BR1 − pot) / 2, computed with the exploit lock removed. It is exact on the river.
- **Elite-side loss** is BR_opp(Elite's actual average strategy) minus the subgame value. The value comes from a 1500-iteration no-lock reference solve on the same run-outs, whose own gap is reported.

## 1. Iterations, time and tree size (browser settings, trialScale 1)

| config | kind | street | n | iters med (p5) / requested | cut by the time budget | run ms med | nodes med / max | hands per side | profile expl % pot med / p95 |
|---|---|---|---|---|---|---|---|---|---|
| 5-max 20bb | decide | flop | 83 | 208 (82) / 260 | 58% | 421 | 10 / 24 | 230 | 0.03 / 0.88 |
| 5-max 20bb | decide | turn | 29 | 241 (83) / 260 | 55% | 421 | 8 / 24 | 230 | 0.01 / 0.59 |
| 5-max 20bb | decide | river | 19 | 260 / 260 | 0% | 79 | 12 / 32 | 230 | 0.04 / 6.10* |
| 5-max 20bb | obs | flop | 56 | 112 (41) / 150 | 62% | 221 | 12 / 24 | 196 | 0.09 / 0.94 |
| 5-max 100bb | decide | flop | 82 | 149 (56) / 260 | 61% | 421 | 14 / 28 | 230 | 0.76 / 7.60* |
| 5-max 100bb | decide | turn | 54 | 166 (66) / 260 | 63% | 421 | 12 / 28 | 230 | 0.38 / 4.67* |
| 5-max 100bb | decide | river | 32 | 260 / 260 | 0% | 104 | 16 / 36 | 230 | 0.22 / 2.46* |
| 5-max 100bb | obs | flop | 72 | 66 (32) / 150 | 72% | 222 | 20 / 34 | 196 | 0.72 / 5.63 |
| 5-max 100bb | obs | turn | 47 | 90 (33) / 150 | 72% | 222 | 12 / 34 | 196 | 0.15 / 2.98 |
| 3-max 200bb | decide | flop | 32 | 260 (44) / 260 | 50% | 422 | 6 / 28 | 230 | 0.22 / 5.96* |
| 3-max 200bb | decide | turn | 19 | 144 (55) / 260 | 63% | 422 | 14 / 28 | 230 | 0.13 / 5.57* |
| 3-max 200bb | obs | flop | 28 | 55 (28) / 150 | 64% | 222 | 20 / 34 | 196 | 1.63 / 6.10 |
| 3-max 200bb | obs | turn | 16 | 55 (34) / 150 | 75% | 222 | 20 / 34 | 196 | 1.43 / 4.78 |

\*Decision solves almost always carry a non-zero exploit lock (161 of 168 at 5-max 100bb). The profile metric removes the lock *after* solving, so these tails include Elite's deliberate deviation as well as non-convergence. Section 3 separates the two.

Sim settings (trialScale 0.35, the setting used by every bb/100 calibration run in the README):

| config | kind | street | n | iters med (p5) / req | cut | profile expl % pot med / p95 | expl bb med / p95 |
|---|---|---|---|---|---|---|---|
| 5-max 20bb | decide | flop | 101 | 77 (27) / 91 | 51% | 0.19 / 3.86 | 0.012 / 0.098 |
| 5-max 20bb | decide | turn | 43 | 91 (36) / 91 | 37% | 0.02 / 1.76 | 0.002 / 0.055 |
| 5-max 20bb | decide | river | 18 | 91 / 91 | 0% | 0.04 / 12.11 | 0.007 / 0.303 |
| 5-max 20bb | obs | flop | 69 | 33 (14) / 53 | 74% | 0.47 / 7.67 | 0.035 / 0.251 |
| 5-max 100bb | decide | flop | 95 | 81 (20) / 91 | 54% | 0.74 / 14.28 | 0.063 / 0.596 |
| 5-max 100bb | decide | turn | 58 | 91 (23) / 91 | 45% | 0.15 / 11.42 | 0.033 / 0.592 |
| 5-max 100bb | decide | river | 30 | 91 / 91 | 0% | 0.28 / 17.89 | 0.063 / 1.699 |
| 5-max 100bb | obs | flop | 75 | **18** (10) / 53 | 75% | **5.10** / 17.63 | 0.435 / 1.145 |
| 5-max 100bb | obs | turn | 47 | **19** (12) / 53 | 83% | **3.37** / 15.53 | 0.574 / 0.932 |

**Do time budgets cut solves short? Yes, on every flop and turn.**
- 50–83% of flop and turn solves stop on the clock. Rivers never do: they finish in 15–100 ms.
- Flop decision solves at browser settings reach a median of 149–208 of 260 iterations, with p5 at 44–82.
- At sim settings, deep-stack observation solves reach a median of only 18–19 iterations. Those strategies are what update the opponent's range after every action, and they are 3–5% of the pot exploitable at the median.
- Tree build costs 4–5 ms (run-out evaluation). The trees are tiny, 4–40 nodes, so per-iteration cost is dominated by the showdown sweeps over 49 flop run-outs or 44–46 turn rivers.
- The budget is wall-clock, so iteration counts also fall when the machine is loaded. In our runs other agents shared the cores.

## 2. Convergence: exploitability vs iterations (no lock, no time budget)

Median (p95) profile exploitability in % of pot. Cumulative ms is in brackets; it includes the exploitability evaluations, so it slightly overstates the solve cost.

| config | street | n | 10 | 25 | 50 | 100 | 200 | 400 | 800 |
|---|---|---|---|---|---|---|---|---|---|
| 5-max 20bb | flop | 10 | 3.34 (8.99) [30] | 0.77 (1.86) [80] | 0.21 (0.73) [148] | 0.06 (0.22) [278] | 0.02 (0.07) [489] | 0.00 (0.03) | 0.00 (0.03) [1649] |
| 5-max 20bb | turn | 5 | 5.19 (8.54) | 1.26 (2.06) | 0.39 (0.59) | 0.13 (0.22) [336] | 0.04 (0.08) | 0.01 (0.05) | 0.00 (0.02) |
| 5-max 20bb | river | 4 | 4.24 (11.9) | 0.57 (4.06) | 0.21 (0.90) | 0.11 (0.40) [34] | 0.04 (0.15) | 0.01 (0.06) | 0.00 (0.02) [272] |
| 5-max 100bb | flop | 11 | 3.24 (34.6) | 0.97 (9.31) | 0.41 (3.87) | 0.10 (1.49) [272] | 0.02 (0.60) [513] | 0.00 (0.27) | 0.00 (0.14) [1872] |
| 5-max 100bb | turn | 11 | 3.45 (27.8) | 0.64 (6.53) | 0.20 (2.45) | 0.13 (1.04) [124] | 0.03 (0.50) | 0.01 (0.23) | 0.00 (0.11) |
| 3-max 200bb | flop | 3 | 56.7 (58.8) | 12.1 (14.6) | 6.30 (6.33) | 2.84 (2.92) [756] | 1.02 (1.22) [1486] | 0.46 (0.55) | 0.11 (0.25) [5580] |
| 3-max 200bb | turn | 3 | 2.87 (23.9) | 0.78 (6.31) | 0.20 (2.93) | 0.03 (0.91) | 0.01 (0.37) | 0.00 (0.16) | 0.00 (0.06) |

**How exploitability falls with iterations.**
- DCFR behaves as expected: exploitability falls roughly as 1/T, about 3–4× per doubling between 25 and 200 iterations.
- With the median iteration counts actually reached (about 150–200 at browser settings), the typical subgame is within 0.05–0.2% of the pot. The README's "< 0.15% in 100–300 iterations" holds at the median.
- **The tails don't meet that.** At 100bb, the flop p95 is still 1.5% at 100 iterations and 0.6% at 200.
- Deep 3-max 200bb flops need about 400 iterations for 0.5%, and a decision solve gets 44–260.
- At sim settings, typical flop and turn solves reach 77–91 iterations (decisions) and 18–41 (observations), which sits in the 0.2–5% band of this table.

## 3. Elite-side exploitability (Elite's real strategy vs a best-responding opponent, lock included)

| config | street | n | Elite loss % pot med / p95 / max | bb med / p95 | reference gap % pot |
|---|---|---|---|---|---|
| 5-max 20bb s1 | flop | 9 | 0.02 / 0.50 / 0.50 | 0.001 / 0.024 | 0.013 |
| 5-max 20bb s1 | turn | 5 | 0.00 / 0.57 | 0.000 / 0.011 | 0.003 |
| 5-max 20bb s1 | river | 2 | 0.15 | 0.007 | 0.014 |
| 5-max 100bb s1 | flop | 14 | 0.54 / 5.53 | 0.032 / 0.387 | 0.022 |
| 5-max 100bb s1 | turn | 5 | 1.08 / 6.22 | 0.135 / 0.560 | 0.004 |
| 3-max 200bb s1 | flop | 4 | 3.12 / 5.48 | 0.110 / 0.187 | 0.014 |
| 3-max 200bb s1 | turn | 4 | 1.83 / 2.96 | 0.159 / 0.258 | 0.038 |
| 5-max 20bb s0.35 | flop | 4 | 0.57 / 16.0 | 0.032 / 0.400 | 0.33 |
| 5-max 100bb s0.35 | river | 3 | 0.11 / 66.6 (one spot: 10.6bb) | 0.033 / 10.6 | 0.000 |

Samples are small (n = 2–14 per cell, about 45 in total), so read the medians as order-of-magnitude.

**Within its own abstraction, Elite's strategy is close to unexploitable.**
- The loss is about 0.01–0.16 bb per subgame at the median.
- The lock adds a deliberate deviation: shift ≠ 0 in 96%+ of decision solves.
- That deviation costs up to about 5% of the pot against a perfect opponent in deep spots.
- One sim-scale river spot lost 67% of the pot (10.6bb) to a best response. The cause is a 91-iteration solve with a strong lock.

## 4. What the subgame exploitability does *not* see: the range the solver is given

**The maxHands cap (230 per side in decisions, 196 in observations) drops a large share of each belief.**

| config | kind | street | range mass dropped, median (only weight above 3% of max) | combos above 3% of max, median |
|---|---|---|---|---|
| 5-max 20bb s1 | decide | flop | 33.8% (28.3%) | 427 |
| 5-max 100bb s1 | decide | flop | 35.4% (32.5%) | 469 |
| 3-max 200bb s1 | decide | flop | 50.0% (48.4%) | 504 |
| 5-max 20bb s1 | obs | flop | 45.3% (42.3%) | 553 |
| 3-max 200bb s1 | obs | flop | 58.7% (57.4%) | 522 |
| turn / river (all) | decide | | 15–29% (mostly floor-only combos) | 130–480 |

**Ground truth (`beliefs.js`, 5-max 20bb and 50bb, sim settings, 1,046 solves): does Elite's belief contain the opponent's real hand?**

| config | solve | street | real hand dropped from the solve | real hand at floor level (<3% of max) in the belief | calibration percentile, median (0.5 = calibrated) |
|---|---|---|---|---|---|
| 5-max 20bb | decide | flop / turn / river | 56% / 59% / 60% | 28% / 30% / 38% | 0.13–0.18 |
| 5-max 50bb | decide | flop / turn / river | 48% / 52% / 43% | 25% / 36% / 38% | 0.14–0.20 |
| 5-max 20bb | obs (actor's own range) | flop / turn / river | 65% / 65% / 75% | 29–36% | 0.10–0.13 |
| 5-max 50bb | obs | flop / turn / river | 67% / 73% / 66% | 35–45% | 0.11–0.16 |

**Finding: in about half of Elite's postflop decisions, the opponent's actual hand is not in the range the solver plays against.** The beliefs are badly miscalibrated: real hands sit in the low-weight tail, around the 15th percentile of belief mass instead of the 50th. This compounds:

1. **Observation solves zero out pruned combos.** `preAct` sets `lik = 0` for every combo not in the 196-hand observation solve. Its comment says pruned combos "keep their (tiny) weight unchanged-ish", but the `pend.pruned` flag is never read.
   - `postAct` then multiplies the range by `(1−α)·0 + α·trackerLik`. With α ≈ 0 early in a session, about 40–57% of the above-floor flop mass is wiped out at every observed action. Only the 0.75% re-floor survives.
   - The actor's real hand is outside the observation solve 65–75% of the time, so after an action it usually drops to the floor. On the next street it is then pruned from Elite's decision solve as well.
2. **Preflop range seeds are off.** `pfRangeOf` assumes non-Elite opponents play the 5-max equilibrium:
   - the HUD blend (α ≤ 0.45, scaled by sample size) moves it only slowly;
   - at 6+ seats the seed is the tracker;
   - preflop size translation is broken (abstraction.md §1).
3. **Floor-only combos are pruned.** The uniform floor (1.5%) was meant as protection against range collapse. But the cap removes floor-only combos from every flop solve, so the protection never reaches the solver.

## 5. Per-decision regret: what each simplification costs

`regret.js`, per decision:
- Elite's real combo and its root action values v(a) come from a **full-range** (no cap), no-lock, 400-iteration reference solve of the same spot. The opponent plays the reference strategy; Elite best-responds below the root.
- regret(X) = max v − Σ p_X·v, in bb, for four strategies X:
  - the actual solve;
  - the same solve with no lock and the same iteration count;
  - the capped solve, converged without lock;
  - the full reference itself, as the noise floor.
- This measures error against Elite's *own* belief, not against the truth, so the belief miscalibration in §4 comes on top.

Mean regret ± 95% CI (bb per Elite heads-up postflop decision), all streets. Per-street rows are in `out/regret_summary.md`.

| config | n | actual | no lock, same iterations | capped, converged | full reference (noise) | **pruning cost** | time-cut cost | lock |
|---|---|---|---|---|---|---|---|---|
| 5-max 20bb, scale 1 | 29 | 0.076 ± 0.082 | 0.076 | 0.075 | 0.001 | **0.075 ± 0.082** | 0.001 ± 0.001 | 0.000 |
| 5-max 100bb, scale 1 | 28 | 0.107 ± 0.114 | 0.109 | 0.099 | 0.001 | **0.098 ± 0.114** | 0.010 ± 0.018 | −0.002 |
| 5-max 20bb, scale 0.35 | 68 | 0.056 ± 0.046 | 0.056 | 0.057 | 0.000 | **0.056 ± 0.046** | 0.000 ± 0.006 | 0.000 |
| 5-max 50bb, scale 0.35 | 64 | 0.052 ± 0.035 | 0.052 | 0.057 | 0.001 | **0.057 ± 0.043** | −0.005 ± 0.016 | 0.000 |
| 5-max 100bb, scale 0.35 | 109 | 0.138 ± 0.094 | 0.132 | 0.109 | 0.003 | **0.106 ± 0.095** | 0.024 ± 0.013 | 0.006 ± 0.010 |
| 5-max 100bb, scale 0.35 (2nd seed) | 17 | 0.95 ± 1.74 | 0.93 | 0.90 | 0.003 | 0.89 ± 1.75 (one 15bb spot) | 0.037 ± 0.033 | 0.018 |

**Pruning is the dominant measured component**, at about 0.05–0.11 bb per decision. The time cut is about 0.00–0.03 bb, and the lock about 0 (it is small against an equilibrium opponent).
- It is heavy-tailed: 21 of 241 decisions (9%) cost more than 0.2 bb, and they carry 91% of the total. One spot cost 15 bb: a 114bb-pot call-off folded.
- **Direction: over-folding.**
  - Facing a bet (98 spots), the capped solve folds 50.1% of the time on average, against 37.6% with the full belief. The mean pruning cost there is 0.154 bb.
  - In 12 of the 21 big errors, the capped solve folds with more than 50% probability where the full-range solve continues.
  - The pruned low-weight combos are mostly the opponent's bluffs and floor. Removing them makes every bet look like value.
- Not facing a bet (143 spots), the cost is 0.027 bb.
- In bb/100: Elite makes 0.28 (20bb) to 0.41 (50–100bb) solver decisions per hand per seat at 5-max. That puts the pruning cost at roughly **1.5–4 bb/100 per Elite seat**, measured against Elite's own belief.
  - This is a sizeable fraction of the +6 to +8.5 bb/100 calibration edge in the README.
  - It is also exactly the over-folding a scripted bluffer would exploit.

## Summary

- **Convergence and the time budget are not the main problem.** Within its abstraction the solver is near equilibrium at the median: 0.01–0.2% of the pot at browser settings.
  - The time budget cuts 50–80% of flop and turn solves, which leaves fat tails: 1–6% of the pot at p95 in deep spots.
  - Sim-scale observation solves are badly under-iterated: 18–19 iterations, about 3–5% of the pot exploitable.
  - Raising `obsIters` and `obsMsBudget`, or reusing Elite's own decision solve for the opponent's next action, is cheap.
- **The range given to the solver is the bigger problem.**
  - The 230/196 hand cap drops a third to a half of the flop belief.
  - Observation updates then zero out whatever was dropped.
  - As a result, in about half of decisions the opponent's real hand isn't in the solved range.
  - Of the measured components, pruning is the largest per-decision cost (§5): about 0.05–0.11 bb per decision, roughly 1.5–4 bb/100 per Elite seat. It is heavy-tailed: occasional 1–15 bb over-folds facing bets.
- Tree sizes are tiny (≤ 40 nodes), so the cap could be raised a lot. Alternatives are bucketing the low-weight tail instead of truncating it, or keeping pruned combos' weights in `preAct`.
