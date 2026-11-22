# Phase 0: Elite decision-path coverage

Scripts: `sim/bench/diag/coverage.js` (driver) and `summarize_coverage.py` (tables). Raw output is in `sim/bench/diag/out/cov_*.txt`, and the full tables are in `out/coverage_summary.md`.
Instrumentation: `P.EliteDiag` (default undefined) in `js/ai/elite.js` and `js/ai/solver.js`. With the flag off, and with it on, the action hash is identical to the original files (`sim/bench/diag/neutrality.js`: 541 actions, hash `406e0bbc` in all three cases, with iteration-bound solves).

**Setup.**
- Mixed tables: 1 Elite at 3–4 seats and 2 Elites at 5+. The other seats cycle Advanced / Intermediate / Beginner.
- Every stack is reset to the depth at the start of each hand. No ante. Blinds 25/50.
- 400 hands per (table size × depth) cell, over 8 sizes (3–10) × 5 depths (10/20/50/100/200bb).
- That is 16,000 hands and **36,216 Elite decisions**, at trialScale 0.35 (the sim setting). The path taken doesn't depend on the scale.

## Path taxonomy (tags written by `elite.js`)

| tag | meaning |
|---|---|
| `pre:chart` | solved 5-max chart (log-depth interpolated, pseudo-harmonic size blend; see the bug note below) |
| `pre:chart:limpers` | chart with open-limpers treated as dead money (never over-limps) |
| `pre:chart:bb-vs-limp` | BB option after limps, read from the `fffc` node |
| `pre:allin-call` | facing a shove: exact equity vs the jammer's estimated range |
| `pre:fallback:early-seat` | 6+ handed: the Elite sits in one of the extra early seats outside the 5-max tree, so brain.js decides |
| `pre:fallback:extra-seat-entered` | 6+ handed: an extra early seat voluntarily entered, so the whole hand is off the tree for every Elite (BTN and blinds included) |
| `pre:fallback:off-tree` | the history isn't in the chart (odd lines, e.g. limp then raise) |
| `post:solver` | heads-up real-time DCFR re-solve |
| `post:fallback:multiway` | 3+ players: brain.js run as `advanced` with leaks removed |
| `post:fallback:no-beliefs`, `:combo-pruned` | never observed (0 of 7,490 postflop decisions) |

## Overall

| path | n | share (95% CI) |
|---|---|---|
| pre:chart (all three chart tags) | 12,373 | 34.2% |
| pre:allin-call | 1,394 | 3.9% (3.7–4.1) |
| pre:fallback:extra-seat-entered | 7,479 | 20.7% (20.2–21.1) |
| pre:fallback:early-seat | 7,388 | 20.4% (20.0–20.8) |
| pre:fallback:off-tree | 92 | 0.25% (0.21–0.31) |
| post:solver | 6,357 | 17.6% (17.2–18.0) |
| post:fallback:multiway | 1,133 | 3.1% (3.0–3.3) |

- **At 3–5 seats, 97.2% of Elite decisions are on an equilibrium path** (chart, all-in call or solver).
- **At 6–10 seats it is 36.0%.** The other 64% goes to the brain.js fallback.
- Across all sizes it is 55.6%.

## By table size (share of all Elite decisions)

| seats | decisions | chart | allin-call | pre-fallback | solver | post-fallback (multiway) |
|---|---|---|---|---|---|---|
| 3 | 3108 | 56.9% | 4.5% | 0.1% | 36.7% | 1.7% |
| 4 | 2929 | 62.6% | 7.7% | 0.3% | 27.4% | 1.9% |
| 5 | 5551 | 66.0% | 7.1% | 0.6% | 23.3% | 3.1% |
| 6 | 5163 | 40.4% | 5.4% | 34.4% | 16.9% | 3.0% |
| 7 | 5040 | 25.4% | 3.1% | 54.0% | 13.9% | 3.6% |
| 8 | 4967 | 18.1% | 2.1% | 63.0% | 13.4% | 3.4% |
| 9 | 4793 | 11.3% | 1.1% | 73.4% | 10.6% | 3.5% |
| 10 | 4665 | 6.5% | 0.8% | 80.8% | 8.0% | 3.9% |

Preflop split at 6+ seats (share of preflop decisions):

| seats | early-seat | extra-seat-entered | chart (all) + allin |
|---|---|---|---|
| 6 | 17.1% | 25.3% | 57.0% |
| 7 | 29.2% | 36.1% | 34.5% |
| 8 | 38.0% | 37.6% | 24.4% |
| 9 | 44.7% | 40.6% | 14.5% |
| 10 | 50.1% | 41.5% | 8.2% |

**Reading.**
- "Early seat" is the README's stated design.
- "Extra seat entered" is the larger and less obvious leak. When any of the n−5 early seats limps or raises, `pfHistory` returns null and every later Elite (CO, BTN, SB, BB) drops to the fallback for the rest of preflop.
- In that case `pfRangeOf` also returns null, so every **postflop** range in that hand is seeded from the HUD tracker instead of the equilibrium chart.
- In the mixed lineups, early seats enter often (the Beginner and Intermediate tiers are loose), so this happens in 25–42% of preflop decisions at 6–10 seats.

## Postflop: by players in pot, street and table size

| players in pot | decisions | solver | multiway fallback |
|---|---|---|---|
| 2 | 6357 | 100% | 0% |
| 3 | 1052 | 0% | 100% |
| 4 | 78 | 0% | 100% |
| 5+ | 3 | 0% | 100% |

| street | decisions | solver | multiway fallback |
|---|---|---|---|
| flop | 4415 | 78.9% | 21.1% |
| turn | 2021 | 91.9% | 8.1% |
| river | 1054 | 96.4% | 3.6% |

Postflop solver share by table size: 3 seats 95.5%, 4 seats 93.4%, 5 seats 88.4%, 6 seats 85.1%, 7 seats 79.5%, 8 seats 79.8%, 9 seats 75.0%, 10 seats 67.4%. The full table-size × depth grid is in `out/coverage_summary.md`: it ranges from 44% at 10 seats/20bb up to 99% at 3 seats/10bb.

## By stack depth (all table sizes)

| depth | decisions | chart | allin-call | pre-fallback | solver | post-fallback |
|---|---|---|---|---|---|---|
| 10 | 6186 | 32.7% | 8.6% | 48.7% | 8.3% | 1.7% |
| 20 | 7087 | 36.0% | 3.8% | 41.0% | 16.4% | 2.7% |
| 50 | 7685 | 33.7% | 2.4% | 39.1% | 21.1% | 3.7% |
| 100 | 7410 | 35.8% | 3.1% | 39.3% | 18.9% | 2.9% |
| 200 | 7848 | 32.5% | 2.3% | 39.7% | 21.2% | 4.3% |

Depth mostly moves decisions between the all-in call path (8.6% at 10bb) and the solver. The fallback share is driven by table size, not depth.
Charts exist for 6–100bb with no ante (6–50bb with ante). Above 100bb the 100bb chart is used unchanged (clamped), so a 200bb game plays 100bb preflop strategy.
Off-tree chart lines (`pre:fallback:off-tree`) rise with depth: 0.0% at 10bb, 0.8% at 200bb.

## Throughput (jsc, Apple 10-core; other agents were sharing the machine)

The solver is **wall-clock budgeted**, so throughput is set by the budgets, not by CPU speed:
- decision solves: `msBudget` 420 ms × trialScale;
- observation solves: `obsMsBudget` 220 ms × trialScale.

| setting | table | hands/s | Elite decisions/s | all decisions/s |
|---|---|---|---|---|
| scale 0.35 (sim default) | 5-max 10bb | 32.9 | 74 | 199 |
| scale 0.35 | 5-max 20bb | 15.0 | 39 | 99 |
| scale 0.35 | 5-max 50/100/200bb | 9.3–9.5 | 28–29 | 73–79 |
| scale 0.35 | 3-max 20–200bb | 9–12.8 | 15–22 | 46–63 |
| scale 0.35 | 6–8-max 20–200bb | 13–35 | 37–84 | 122–376 |
| scale 0.35 | 9–10-max 20–200bb | 13–138 | 34–297 | 169–1808 |
| scale 1 (browser) | 5-max 20bb | 3.3 | 10.4 | 27 |
| scale 1 | 5-max 100bb | 3.2 | 9.5 | 24 |
| scale 1 | 8-max 20bb / 100bb | 8.4 / 4.8 | 19.8 / 12.3 | 84 / 57 |

For the Phase 0 bench:
- a 5-max, 2-Elite table runs at about **15 hands/s at 20bb and about 9.5 hands/s at 50–200bb per process** (scale 0.35). With 3 processes, 100k hands take about 35 min at 20bb and about 60 min at 100bb.
- At scale 1 it is about 3.3 hands/s per process.
- Results at other scales are not equivalent: the scale changes iteration counts (see solver.md).
- Wall-clock budgets also make results depend on machine load. The bench should pin solves by iteration (set `msBudget` and `obsMsBudget` very high, and choose `iters`) if it needs reproducibility.

## Implications

1. **6+ handed Elite is mostly not Elite.** At 8–10 seats, 63–81% of decisions are the brain.js fallback.
   - The "extra seat entered" rule throws away the chart for the whole hand, even for the blinds.
   - It also pushes postflop beliefs onto the tracker.
   - Cheap improvements: treat a limping early seat like the existing limper logic (dead money), or map an early-seat open onto the UTG node of the tree.
2. **Multiway pots are 21% of flop decisions** (up to 33% of postflop at 10 seats), and all of them use the fallback.
3. At 3–5 seats coverage is essentially complete. Any EV loss there is in quality, not coverage (see solver.md and abstraction.md).
