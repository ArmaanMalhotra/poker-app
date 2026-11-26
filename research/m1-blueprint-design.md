# M1: heads-up postflop blueprint and blueprint continuation leaves (design and prototype)

Written 2026-11-26 on branch `m1-blueprint` (from main @e8ba29d). It implements roadmap §3 M1 / gap G1 (`research/roadmap-world-class.md`) as machinery plus a short validation run. **No full training run has been launched**: §7 gives measured projections for the user to approve.

Ground rules kept:
- Shipped behaviour is unchanged. Everything is behind `P.Elite.CONFIG.search.bpLeaf` (false), and the blueprint modules are not in `index.html`.
- With the flag off, Elite is bit-identical to main (paired check in §6). The non-Elite `tier_hash.js` is still `99d31d41`.
- Nothing is copied from AGPL code (postflop-solver, wasm-postflop, TexasSolver) or from unlicensed repos. Everything here was written from the papers cited and from this repo's own solver.

Where this doc describes the papers, it does so from our reading of them. The PDFs could not be text-extracted on this machine during the session, so the exact constants quoted from them should be re-checked before anything is written up externally.

---

## 1. What is replaced, and why

The real-time solver (`js/ai/solver.js`) is depth-limited. At the end of the current street a leaf has to stand in for the rest of the hand. Today there are two leaf types:
- `eq`: check-down equity.
- `k4`: Pluribus/Modicum-style. Each player chooses among 4 continuation strategies (base, fold-, call- and raise-biased). But the "base" continuation is a hand-tuned heuristic (`CONT`): one bet/call round per run-out, driven by sigmoid thresholds on equity.

`k4` helped on turns and deep flops but lost on 20bb flops, which therefore fall back to `eq` (elite-v2 §2, Stage 2.2).

Brown, Sandholm & Amos (2018, Modicum) and Brown & Sandholm (2019, Pluribus) use a **precomputed blueprint** as the base continuation, with biased copies of it as the alternatives. M1 builds that blueprint offline and turns it into a leaf the JS solver can afford within its 2.5 s cap.

## 2. Card abstraction (`js/ai/bpabs.js`, `sim/blueprint/abs_build.js`)

The abstraction module is shared by the offline trainer and the runtime, so a hand is bucketed identically in both. HS means P(win) + ½P(tie) against a uniformly random opponent hand, with exact card removal.

| street | feature (exact enumeration) | bucketing | prototype | proposed full run |
|---|---|---|---|---|
| preflop | 169 hand classes | lossless | 169 | 169 |
| flop | distribution over the 47 turns of the turn EHS (mean river HS), as a 10-bin CDF | k-means++ / Lloyd, L2 on CDFs | 50 | 200 |
| turn | distribution over the 46 rivers of the river HS, as a 10-bin CDF | k-means, L2 on CDFs | 50 | 200 |
| river | HS | equal-mass HS quantiles | 50 | 200 |

**The family.** This is the potential-aware, distribution-based family: Johanson et al. 2013, "Evaluating state-space abstractions in extensive-form games" (EHS-histogram + EMD); Ganzfried & Sandholm 2014, "Potential-aware imperfect-recall abstraction with earth mover's distance". L2 between CDFs (the Cramér distance) is used as a cheap surrogate for 1-D EMD (which is L1 between CDFs). The flop feature is one-step potential-aware: it is a distribution of next-street EHS, not of final HS.

**Recall.** The abstraction has imperfect recall: an infoset is (betting history, current-street bucket), as in Libratus/Pluribus-style blueprints.

**Suit isomorphism.** A board's suits are ordered by (count, rank mask), and the hand is mapped with the same permutation. Canonical board counts are 1,755 flops, 16,432 turns and 134,459 rivers. Those match the known counts, which is a check of the canonicaliser.

**Tables** (for training; gitignored under `sim/blueprint/data/`):
- per-canonical-board bucket bytes: flop 2.3 MB, turn 21.8 MB, river 178 MB;
- turn EHS bytes, used to build the flop features.

The runtime recomputes buckets from the centroids: river 0.5 ms, turn 17 ms, flop 650 ms per board. Or it reads the 2.3 MB flop table. The two agree on 100% of 48,884 tested (board, hand) pairs.

**Build time (measured, 1 process):** 4.2 min at 50/50/50. At 200 buckets the nearest-centroid assignment grows 4×, so the projection is about 10–12 min, most of it the turn table.

## 3. Game and action abstraction (`sim/blueprint/game.js`)

**The game.** Heads-up NLHE, the full game from the blinds (SB 25 / BB 50 chips; stacks 20bb first, then 100/200bb). The postflop ranges the blueprint plays are therefore its own equilibrium ranges, not assumed ones.

**Preflop actions:**
- SB: fold, limp, open to 2bb or 3bb, or all-in.
- Facing a limp or an open: raise to 3× the current bet, or all-in.
- Facing a 3-bet: 2.2×, or all-in.
- Level 3 and above: all-in only, at most 4 raises.

**Postflop sizes** (pot fractions):

| street | bets | raises |
|---|---|---|
| flop | 33, 75 | 3× |
| turn | 50, 100, 175 (overbet) | 3× |
| river | 33, 75, 150 (overbet) | 3× |

All-in is always available. The rules mirror `solver.js` so the blueprint and real-time trees agree:
- **SPR-sensible all-in:** any size of at least 0.67 × the remaining cap becomes all-in.
- Sizes are rounded to 5 chips.
- At most 3 bets and raises per street.

The task brief asked for "3–5 sizes per street": with all-in this is 3–4 bet options per street, plus 2 raise options.

**Tree sizes (measured):**

| depth | nodes | action nodes (pre/flop/turn/river) | regret entries @50 buckets | @200 buckets |
|---|---|---|---|---|
| 20bb | 6,094 | 2,274 (18 / 112 / 468 / 1,676) | 0.30 M | 1.2 M |
| 100bb | 36,382 | 13,058 (22 / 232 / 1,840 / 10,964) | 1.78 M | 7.1 M |
| 200bb | 62,962 | 22,318 (22 / 268 / 2,640 / 19,388) | 3.09 M | 12.4 M |

**Memory.** Regrets and strategy sums are Float32, 8 bytes per entry, so even 200bb at 200 buckets is about 100 MB of training state. This is far smaller than Pluribus because our action abstraction is coarse. The binding cost is samples per infoset (§7), not RAM.

## 4. Training algorithm (`sim/blueprint/mccfr.js`, `train.js`, `merge.js`)

**External-sampling MCCFR** (Lanctot et al. 2009). In each iteration, for each traverser:
- One deal is sampled: hole cards and the full board, giving buckets for both players on every street plus the showdown result.
- The traverser explores every action.
- The opponent samples one action from its regret-matching strategy.
- The average strategy uses simple averaging at the opponent's nodes.

**Pluribus-style refinements** (Brown & Sandholm 2019, supplement):
- **Linear-CFR discounting early.** Every `disc` iterations up to `linEnd`, regrets and strategy sums are multiplied by k/(k+1).
- **Negative-regret pruning.** After `prune` iterations, 95% of iterations skip traverser actions with regret below C (default −300 stacks of chips). Actions into terminal nodes and on the river are never pruned. A regret floor of 1.03·C lets pruned actions recover.
- **Precision guard.** Float32 storage, with a row's strategy sum halved when it passes 2^24 so increments stay meaningful.

**Parallelism.** jsc processes share no memory, so `merge.js` does round-based data-parallel training. Each worker starts from the same base checkpoint with its own seed and no discounting. The merge is base + Σ(worker − base), and the coordinator applies any discount.

Regret and strategy sums are additive over samples, so this equals one interleaved run whose updates are seen one round late. That is the staleness of lock-free multi-threaded MCCFR, made explicit. A 2-worker round was validated (§6).

**Checkpoints** are raw Float32 R/S plus JSON metadata: 2.4 MB at 20bb/50 buckets.

## 5. How the real-time solver uses it: leaf `bp`

The literature version (as we read Brown, Sandholm & Amos 2018): at a depth-limited leaf each player picks one of k=4 continuation strategies for the rest of the game:
- the blueprint;
- the blueprint with folding biased;
- with calling biased;
- with raising biased.

The bias multiplies those actions' probabilities (we use ×5, the same factor the CONT leaves already use) and renormalises. The leaf choice is part of the search (a simultaneous decision per hand), so the searcher's strategy must be robust to the opponent switching style after the leaf.

The values of each continuation pair at the leaf are what the search needs. Computing them exactly in JS for every iteration is too expensive. Rolling the blueprint out over the remaining streets, per hand pair, per run-out, for 16 continuation pairs, is roughly 30–100× the current leaf cost, which is already 86% of solve time.

**Our leaf (implemented): exact equity + blueprint betting correction.** For a leaf at the end of street s (flop or turn), with pot T and effective stack E, for OOP hand h against IP hand o:

```
value_OOP(h, o; j, m) = T * share(h, o on the exact run-outs)    <- identical to the 'eq' leaf
                      + T * D_s,ctx[j][m][b_s(h)][b_s(o)]         <- blueprint correction, by street-s bucket pair
```

- D is E[chips won from the leaf under the blueprint continuation (variants j, m) − T × the check-down share | buckets, context], in pot units.
- It is estimated offline (`sim/blueprint/leafgen.js`) by Monte Carlo over uniform deals. Each sample's continuation value is computed **exactly over the abstract subtree for all 16 (j, m) pairs at once**.
- The check-down share is subtracted as a control variate, so card luck does not enter D.
- The game is zero-sum, so IP's table is −Dᵀ.

**Runtime cost.** The value is linear in the opponent's reach per bucket and continuation: Mo[m][b] = Σ_o rO(o)·so(o,m). The correction is therefore a B×B×16 contraction per leaf evaluation (40k multiply-adds at B=50), on top of the `eq` leaf's sweep.

Measured cost per iteration (`sim/blueprint/test_leaf.js`): about 1.2× the `eq` leaf and **about 0.6× the heuristic `k4` leaf**. Card removal is exact in the equity term and approximated in the correction term (scaled by compatible mass).

**Contexts.** The blueprint's street-end nodes are grouped into 8 log-SPR bins per leaf street, and the most-reached node of each bin (self-play visit counts) is used. The runtime interpolates in log SPR. This is action translation by SPR: the leaf's own line (who bet how much) is not matched, only its SPR.

**Interface.**
- `P.BPLeaf.register(table)` in `js/ai/bpleaf.js`.
- `spec.leaf = 'bp'`, plus `spec.bpStack` (the blueprint depth to use).
- In Elite: `CONFIG.search.bpLeaf` (false). Turning it on uses bp on flops: in place of `k4` and, with `bpFlop` (true), also in place of the check-down leaf on flops below `k4FlopMinBB`, so 20bb flops get continuation leaves again.
- `bpTurn` (false) extends bp to turns. It is off because leafref measured bp worse than `k4` on turns (§6.4).
- If no table is registered, `bp` silently degrades to the heuristic `k4`.

**Shipping.** Ship leaf tables, not the strategy. The flop/turn bucket centroids are under 20 kB, and the flop table is optional (2.3 MB raw; or 650 ms to compute in the worker).

At B=50, D is 16 × 50² × 16 contexts = 640k values: 2.56 MB as Float32, or about 0.64 MB as int8 with a per-context scale. That meets the ≤ 5 MB per-depth target.

At B=200, the full 4×4 table is 16× larger (41 MB Float32). The options are:
- store only the 7 (j, m) pairs that matter most;
- compress with a low-rank (SVD) factorisation per (j, m), since D is smooth in strength order;
- or use 100 leaf buckets on top of a 200-bucket blueprint (a coarser view only for the leaf).

Choosing between them is part of the full-run decision (§7).

**Not wired yet** (only needed once the flag ships):
- the Web Worker (`compute.js` builds the worker from `P.SRC` modules, and `bpabs`/`bpleaf` register themselves in `P.SRC`, but the table must be posted to the worker);
- lazy loading of `js/ai/bp/bp<depth>.js`, as for `js/ai/pf/`;
- 3-way solves (Solver3 keeps its heuristic leaves).

## 6. Validation (prototype, 20bb, 50/50/50 buckets)

All runs below were on this laptop, 1 process each unless stated otherwise, while other overnight jobs were running. Logs are in `sim/blueprint/runs/` (gitignored).

### 6.1 MCCFR engine vs exact best response (`val_sub.js`)

**Setup.** An exact river subgame: board Ks 9h 5d 2c Jd, pot 8bb, 18bb behind, 120 hands per side, the real-time tree (bet 33/75/150% + all-in, raise 3x), lossless buckets.

**Scoring.** The MCCFR average strategy is written into the solver's nodes, and the solver's exact best response gives exploitability (% of the pot):

| iterations | 1k | 9k | 82k | 737k | 2.2M | 6.7M | 20M |
|---|---|---|---|---|---|---|---|
| exploitability | 45.1 | 13.9 | 2.38 | 0.82 | 0.42 | 0.25 | **0.13** |

- That is the expected O(1/sqrt(T)) rate: each 3x in iterations gives about x0.6.
- Speed was about 0.5M iterations/s on this small tree. The reference DCFR on the same tree reaches 0.024% in 1,000 iterations (0.36 s).
- So the external-sampling engine, the regret updates, linear discounting and average-strategy bookkeeping are correct.
- What this does not exercise is the full game's multi-street handling. That is covered by 6.2 only indirectly.

### 6.2 20bb full-game blueprint, 50/50/50 buckets (`train.js`, 40 min, 1 process)

**Run settings.** Linear discounting every 1M iterations up to 20M; pruning from 4M iterations.

**Volume.** 221M iterations in 2,400 s:
- 40k it/s early, rising to 110-190k it/s once pruning bites;
- nodes per iteration fell from 210 to 78.
- 113,978 of 115,842 infoset rows were visited.

**Convergence by head-to-head in the abstract game** (`h2h.js`: exact expectation over both strategies per deal, duplicate seats, 100k deals; bb/100 for the later checkpoint):

| match | bb/100 |
|---|---|
| 5 min vs uniform random | +68.8 +- 2.4 |
| 10 min vs 5 min | +0.79 +- 0.41 |
| 20 min vs 10 min | +0.56 +- 0.36 |
| 40 min vs 20 min | +0.51 +- 0.32 |

- **Still improving by about 0.5 bb/100 per doubling at 40 min**, so not converged.
- Strategy drift (mean L1 change per row over 2 min) went 0.90 -> 0.06 (10 min) -> 0.012 (40 min).
- There is no exact exploitability for the bucketed game: imperfect-recall abstract best response is not computed here. The exact check is 6.1.

**Parallel merge (`merge.js`): plumbing works, but it is NOT efficient yet.**
- Two workers ran 2 rounds of 5 min each (57M iterations, 20 process-minutes, workers without discounting).
- That merged checkpoint lost to the single-process 10-min checkpoint (22M iterations, with discounting): **-0.73 +- 0.49 bb/100**.
- It also lost to the 40-min run by -1.78 +- 0.52.
- After 1 round, 2 x 5 min was -0.40 +- 0.45 vs the single 5 min.
- Likely cause: the workers skip the early linear discounting, which the single run had, so both workers' uniform early strategy weighs heavily in the merged average.
- This must be fixed and re-measured before any multi-process run: apply k/(k+1) at each merge, and use shorter rounds.

### 6.3 Leaf tables (`leafgen.js`, from the 40-min checkpoint)

- 16 contexts: 8 log-SPR bins x {flop end, turn end}, SPR 0.17-9.5.
- Variance-allocated samples: 9.6M in total, 149 s, 1 process.
- 3x3 count-weighted smoothing.
- Per-sample sd of D: 0.21 pot (SPR 0.2) to 1.42 pot (SPR 9.5).
- Split-half cell standard error: **0.04-0.09 pot per cell.** That is still noisy; the full run should use about 4x more samples per context.
- Size: 2.56 MB as Float32 at B=50.
- OOP's mean correction under the blueprint pair is -3% to -7% of the pot, which is the positional disadvantage, as expected.

### 6.4 Leaves plug into the real-time solver (`test_leaf.js`, `leafref.js`)

**Plumbing.** `test_leaf.js` passes on 3 flop and 2 turn spots, with leaves from the 1-min, 5-min and 40-min checkpoints. Per-iteration cost is about 1.2x `eq` and about 0.6x `k4`.

**Leaf quality** (`sim/bench/diag/leafref.js`, the Stage 2.2 metric):
- Real Elite HU decision spots at 20bb (2 seeds x 6 spots per street).
- The hero's street strategy comes from each candidate at the same iteration cap (`iterCap`, caps 0.35).
- It is scored in a **reference game one street deeper**:
  - G loss = how much more the hero can be exploited than with the free reference (% of the root pot);
  - EV loss = the loss vs the reference equilibrium.
- Means with 95% CIs over spots:

| street | eq (check-down) | k4 (CONT heuristic) | **bp (blueprint, 40 min)** | bp - k4 (paired) | bp - eq (paired) |
|---|---|---|---|---|---|
| flop, G loss | 9.95 +- 3.05 | 6.93 +- 2.17 | **5.36 +- 1.88** | -1.57 +- 2.05 (n.s.) | **-4.59 +- 3.29** |
| flop, EV loss | 3.50 +- 1.39 | 1.96 +- 0.72 | **1.11 +- 0.31** | | |
| turn, G loss | 2.59 +- 1.69 | **1.03 +- 0.68** | 1.63 +- 0.77 | **+0.60 +- 0.29** (bp worse) | -0.96 +- 1.14 |
| turn, EV loss | 0.80 +- 0.73 | **0.24 +- 0.22** | 0.45 +- 0.27 | | |

**On 20bb flops**, where Elite ships the check-down leaf:
- bp is the best of the three on both metrics.
- It beats the shipped `eq` significantly on these 12 spots.
- vs `k4` the edge is not significant.
- Leaves from the **5-min** blueprint are indistinguishable from the 40-min ones on the seed-1 spots (flop -0.39 +- 1.01, turn +0.20 +- 1.83). At this sample size, leaf quality is limited by the 50-bucket correction and the table noise, not by blueprint training time.

**On turns**, the heuristic `k4` is better. It plays an exact per-river policy, while bp uses a turn-bucket-pair correction that does not see the river card.

So `bpTurn` defaults to false: with the flag on, bp is used on flops only.

Caveats: in this diagnostic `k4` on 20bb flops also beat `eq`, unlike the Stage 2.2 measurement that sent 20bb flops to `eq`. This is a different sample (12 spots); a powered rerun should settle which of the two is the right control.

### 6.5 Plumbing test vs elite-ref (dup.js, 20bb HU) - underpowered, plumbing only

**Setup.** Elite vs elite-ref, 20bb HU, duplicate (both seats), AIVAT-lite, caps 0.35, seed 31. The two arms are the same deals:
- **Arm A:** `bp=r20.leaf.json cfg=bpLeaf:true`, i.e. bp leaves on flops, including the 20bb flops that ship with check-down.
- **Arm B:** the flag off.

**Run.** A 1,200-deal version per arm was started but stopped after 55 min: machine load averaged 10-12 from other sessions' jobs, and finishing would have broken the 2 h compute budget. What remains is **100 deals per arm (2 blocks x 50)**:

| arm | Elite vs elite-ref, bb/100 (dup + AIVAT) |
|---|---|
| bp leaves on (flops) | -2.2 +- 27.2 |
| flag off | -3.8 +- 11.4 |
| **paired, bp - off** | **+1.6 +- 26.7** (23 of 100 deals differ) |

**This verifies plumbing only:**
- the leaves load through `dup.js bp=`;
- they are used: 23 deals diverge, and 360 vs 367 Elite decisions;
- nothing crashes over 100 deals.

It says nothing about strength. A powered test needs about 3k+ deals per arm (§7).

### 6.6 Invariance

- `tier_hash.js`: `99d31d41` (9,164 actions), checked before and after the Elite change.
- Elite with the flag off vs main: Elite vs Advanced, 20bb HU, 80 deals, seed 7, caps 0.35. `perDealAivat` and every non-timing field are identical.
- With the bp modules and a table loaded but the flag off: Elite vs elite-ref, 100 deals, seed 31, with the modules and a table loaded vs without. `perDealAivat` and all non-timing fields are identical.

## 7. Projections for full runs

**Basis (all measured on this laptop).**
- The 40-min 20bb/50-bucket prototype did 221M iterations, about 1,900 iterations per infoset row, at an average 92k it/s with pruning.
- The deeper trees run 19-24k it/s in the first 90 s, before pruning. Pruning raised the 20bb rate 2-4x, so we assume about 45k it/s average there.

**Scaling assumption.** Iterations are proportional to infoset rows (action nodes x buckets) x K, where K = training per row relative to the prototype. The prototype was still gaining about 0.5 bb/100 per doubling, so K = 4 (two more doublings) is a minimum and K = 16 is comfortable.

This is a rough model. Deep river rows are reached rarely, which cuts both ways: they need fewer samples to matter, but more to converge. Treat the numbers as +-2x.

**Process-hours (1 process = 1 core):**

| depth | buckets f/t/r | infoset rows | K=4 | K=16 | RAM per process | Float32 checkpoint |
|---|---|---|---|---|---|---|
| 20bb | 50 | 0.12 M | 2.7 h | 10.7 h | ~0.3 GB (tables 0.22 GB) | 2.4 MB |
| 20bb | 100 | 0.23 M | 5.3 h | 21 h | ~0.3 GB | 4.8 MB |
| 20bb | 200 | 0.45 M | 10.5 h | 42 h | ~0.3 GB | 9.6 MB |
| 100bb | 100 | 1.31 M | 62 h | 246 h | ~0.3 GB | 28 MB |
| 100bb | 200 | 2.61 M | 123 h | 492 h | ~0.35 GB | 57 MB |
| 200bb | 100 | 2.23 M | 105 h | 421 h | ~0.35 GB | 49 MB |
| 200bb | 200 | 4.46 M | 210 h | 841 h | ~0.4 GB | 99 MB |

For scale, Modicum's 200bb blueprint was about 700 core-hours, by the roadmap's figure; our 200bb/200-bucket, K=16 estimate is the same order.

**Wall clock on 6-8 processes.**
- **Until the parallel merge is fixed (6.2)**, use one process per configuration, run side by side:
  - 20bb/100 at K=4: about 5 h, 1 night.
  - 20bb/200 at K=4: about 10.5 h, 1 night.
  - 100bb/100 at K=4: about 62 h, about 6 nights on one process.
  - 200bb/100 at K=4: about 105 h, about 10 nights.
- **With a working merge and ~80% efficiency on 8 processes:**
  - 100bb/100, K=4: about 10 h (1 night);
  - 100bb/200, K=4: about 19 h (2 nights);
  - 200bb/200, K=4: about 33 h (3-4 nights);
  - K=16: 4x those.
- **Abstraction:** about 12 min for a 200-bucket build (measured 4.2 min at 50; the turn assignment grows 4x).
- **Leaf tables:** about 10 min at 20bb/B=100 (4x the samples for the same noise); about 1 h per deep depth (the continuation subtrees are about 6x larger).

**Shipped size per depth (leaf tables, not strategies):**

| leaf buckets B | Float32 | int8 + scale |
|---|---|---|
| 50 | 2.56 MB | 0.64 MB |
| 100 | 10.2 MB | 2.6 MB |
| 200 | 41 MB | 10 MB |

The B=200 row needs (j, m) pair pruning or SVD to fit <= 5 MB.

Shared extras: centroids under 20 kB, plus either the optional flop table (2.3 MB raw) or 650 ms of compute per new flop in the worker.

**Recommendation.** The leaf bucket count can be smaller than the blueprint's. A 200-bucket blueprint with 100 leaf buckets (int8, 2.6 MB per depth) fits the target.

**What to approve first (smallest steps that answer the open questions):**
1. Fix and re-measure the parallel merge: about 1 h, 3 processes.
2. Train 20bb at 100 buckets for one night (1-2 processes), with 4x leafgen samples.
3. A powered paired test vs elite-ref: 20bb HU, >= 3k deals per arm, about 2 x 1 h on 2 processes.

Only then commit nights to 100/200bb.

## 8. Risks

- **No bb/100 evidence yet.** The leaf helps flops but not turns, the flop gain over `k4` is not significant, and the paired dup test (6.5) is underpowered. The case for the full run rests on:
  - the 20bb-flop improvement over the shipped check-down leaf (-4.6 +- 3.3% of the pot G loss, 12 spots);
  - the literature (Modicum, Pluribus).
- **Card-agnostic correction.** D depends only on the two street buckets and the SPR, averaged over all boards. It cannot see board texture beyond what the buckets encode, nor the leaf's exact line. That is the likely reason turns lose to the exact-river heuristic.
  - Options: more buckets for the leaf street;
  - texture-conditioned contexts (paired / monotone / connected);
  - or, for turn leaves, a river-exact version (deal each river, river buckets, B x B per river: 48x the correction cost).
- **Table noise.** The cell standard error is 0.04-0.09 pot. It needs about 4x the samples, or a smoother model such as low rank.
- **Parallel training is not efficient yet** (6.2). The projections give both the single-process and the fixed-merge numbers.
- **Convergence is unproven at scale.** The only exact exploitability is on a lossless river subgame. For the bucketed full game we have head-to-head and drift only. LBR against Elite with bp leaves (about 3 process-hours per depth at 16k deals) should gate shipping.
- **Abstraction mismatch.** The blueprint's preflop tree (opens 2/3bb, 3x raises) differs from Elite's preflop charts. The leaf contexts are matched by SPR only (action translation by SPR, not by line).
- **Precision.** Float32 regrets and strategy sums; sums are halved when large (a mild discount). Fine at these sizes; check if runs go 100x longer.
- **Browser.** The flop bucketing costs 650 ms per new flop board without the shipped flop table. The worker wiring, lazy loading and int8 packing are not done; that is required before the flag can ship.
- **Licences.** All code is new, written from the papers cited. No AGPL or unlicensed code was read or used.

## Files

- `js/ai/bpabs.js`: abstraction features, canonical boards, bucket assignment (shared).
- `js/ai/bpleaf.js`: leaf-table registry, SPR interpolation, bucket cache.
- `js/ai/solver.js`: `bpLeafVals`, `bpInit` (only reached with `spec.leaf === 'bp'`).
- `js/ai/elite.js`: `CONFIG.search.bpLeaf` / `bpFlop` (off).
- `sim/blueprint/abs_build.js`: centroids and bucket tables.
- `sim/blueprint/game.js`: abstract HU tree (full game; or a solver.js subtree for validation).
- `sim/blueprint/mccfr.js`, `train.js`, `merge.js`: trainer, single process and data-parallel.
- `sim/blueprint/leafgen.js`: continuation-correction tables from a checkpoint.
- `sim/blueprint/val_sub.js`: MCCFR vs exact best response on a river subgame.
- `sim/blueprint/h2h.js`: checkpoint vs checkpoint in the abstract game.
- `sim/blueprint/test_leaf.js`: solver smoke test with `bp` leaves.
- Bench hooks:
  - `dup.js bp=<leaf json> cfg=bpLeaf:true`
  - `sim/bench/diag/leafref.js bp=<leaf json> cand=...,bp_cap`

## References

- Brown, N., Sandholm, T., & Amos, B. (2018). Depth-Limited Solving for Imperfect-Information Games. NeurIPS 2018. arXiv:1805.08195.
- Brown, N., & Sandholm, T. (2019). Superhuman AI for multiplayer poker. Science 365(6456), 885–890, and supplementary materials.
- Brown, N., & Sandholm, T. (2018). Superhuman AI for heads-up no-limit poker: Libratus beats top professionals. Science 359(6374), 418–424.
- Brown, N., & Sandholm, T. (2019). Solving Imperfect-Information Games via Discounted Regret Minimization. AAAI 2019 (linear CFR / DCFR).
- Lanctot, M., Waugh, K., Zinkevich, M., & Bowling, M. (2009). Monte Carlo Sampling for Regret Minimization in Extensive Games. NIPS 2009.
- Johanson, M., Burch, N., Valenzano, R., & Bowling, M. (2013). Evaluating State-Space Abstractions in Extensive-Form Games. AAMAS 2013.
- Ganzfried, S., & Sandholm, T. (2014). Potential-Aware Imperfect-Recall Abstraction with Earth Mover's Distance in Imperfect-Information Games. AAAI 2014.
- Moravčík, M., et al. (2017). DeepStack. Science 356(6337), 508–513 (bucketed counterfactual values at depth-limited leaves; our D tables are a lookup-table, fixed-continuation analogue).
- Zinkevich, M., Johanson, M., Bowling, M., & Piccione, C. (2007). Regret Minimization in Games with Incomplete Information. NIPS 2007.
