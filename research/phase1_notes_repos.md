# Phase 1 notes: open-source repos (noregrets, robopoker)

Read on 2026-11-22. I used read-only shallow clones in the session scratchpad. Nothing was built or executed. Nothing under `js/` was touched.

## 1. conorarmstrong/pluribus, now conorarmstrong/noregrets (Rust; legacy Python in `legacy/`)

- **Licence:** MIT. `LICENSE` reads "MIT License / Copyright (c) 2026 Conor Armstrong", followed by the standard MIT permission and warranty text.
- **Commit read:** `757f7692738069522195d2b486eec60a8b010c0c` (2026-09-08).
- **Caveat from the README:** the public repo lags a private one by about 12 months. Blueprints and other trained artifacts are commercial-only and are not in the repo. External PRs are not accepted.
- **Files read:**
  - `README.md` and `ROADMAP.md` (status and exploitation plan); `BASELINES.md` (grep only)
  - `src/portfolio.rs` (all of it)
  - `src/cfr.rs`: RnrCfg, Trainer fields, `qre_distribution`, LeafCfg/LEAF_BIASES, `leaf_value`, `leaf_rollout`, `apply_bias`, tests
  - `src/search.rs`: `RangeTracker`, `observe` with widening
  - `src/clone.rs` (header)
  - `src/abstraction.rs` (doc comments only)

### Design at a glance
- **Blueprint:**
  - Parallel external-sampling Linear MCCFR, 2–6 players, one blueprint for every seat count.
  - Pluribus negative-regret pruning, decided once per traversal and never on the river or on actions leading straight to a terminal.
  - Optional VR-MCCFR baselines and snapshot averaging.
- **Card abstraction:**
  - 169 preflop classes.
  - Flop and turn are bucketed by k-medians on equity-distribution quantiles (EMD-like). The default is only 12 buckets per street.
  - Optional OCHS, and "strategic fingerprint" co-training.
- **Action abstraction:** the default "pluribus" menu is 50%/100%/all-in first-in and pot/all-in for raises.
- **Search:**
  - Range tracker over all 1326 combos per seat, Bayes-updated with the blueprint's action probabilities and an `OBS_FLOOR` of 0.02, so no combo is ever zeroed. This directly fixes our P1 leak: pruned combos currently go to zero.
  - Multiway pots are rooted at the start of the betting round (the "spine").
  - Off-tree bets are nested-resolved at their real size.
  - Flop: depth-limited with k=4 leaf continuations.
  - Turn and river HU: exact vector CFR+ over the full ranges.
  - Optional safe-resolve gadget (Burch 2014), plus a ReBeL-style value net.
- **k=4 leaves (cfr.rs `leaf_value`, `apply_bias`):**
  - At a leaf, each live player has an extra 4-action infoset keyed by (bucket, history, TOKEN_LEAF), with the choices blueprint / fold-biased / call-biased / raise-biased.
  - A biased strategy multiplies the targeted actions by `BIAS_MULT = 5.0` and renormalises.
  - The leaf is valued by one blueprint rollout to showdown under the chosen biases. The traverser explores all 4 biases with regret matching; opponents sample one.
  - This is cheap and easy to port to JS.
- **Exploitation and opponent modelling:**
  - `portfolio.rs` is a **UCB1** bandit over a list of pre-trained policies, e.g. the Nash blueprint plus RNR exploiters at several p.
    - It plays every arm once, then picks the arm maximising `mean + scale*sqrt(2 ln T / n)`, choosing once per hand.
    - The reward is the raw per-hand result in mbb, with `scale` of about the per-hand std (4000 in the test).
    - That is the whole of it: about 60 lines plus one test, "bandit_converges_to_the_exploitative_arm" (vs a calling station).
    - No EXP3, Thompson sampling or per-seat arms exist. The ROADMAP says per-seat, model-informed selection is future work.
  - **RNR** (`RnrCfg{model,p}`): in blueprint training, with probability p a traversal makes opponents play a fixed model, either a baseline (random or caller) or a cloned blueprint. The result is an exploiter with a bounded-exploitability knob.
  - `clone.rs` builds a frequency-count blueprint of Slumbot from logged hands, to use as the RNR target.
  - **QRE knob in search** (`--qre-lambda`): at opponent nodes the solver uses softmax(lambda * regret / max|regret|) instead of regret matching, i.e. it assumes boundedly rational opponents. This is an approximation, not true logit QRE.
  - **Belief widening** (`search.rs` `observe`): if an action keeps less range mass than WIDEN_TARGET (0.02), the update is blended back toward the prior. The weight is `beta = min(0.75, target/likelihood)`, and the new range is `(1-beta)*posterior + beta*prior*likelihood`. It is a simple, measured fix for opponents who are off the model.
  - The ROADMAP plan is a frozen opponent-style identifier plus a capped portfolio. Each arm has a hard exploitability cap X, and the model only picks the arm; it never picks actions. It was not implemented at this commit.

### Reusable for our JS app
These are **ideas**, all small enough to re-implement from the description:
- **k=4 biased leaves:** ×5 multiplier, rollout valuation, a 4-action leaf infoset.
- **Combo-weight floor:** never zero a combo. This is our P1 fix.
- **Likelihood-calibrated widening.**
- **UCB1 portfolio:** Nash plus 1–2 exploit arms, possibly per opponent. Feed it AIVAT-corrected rewards, not raw chips.
- **RNR-style training:** a mixture of fixed-model and self-play traversals.
- **Round-start rooting** for multiway pots.

Code-level reuse is possible because the licence is MIT, but it would be a Rust-to-JS translation. A derived translation of substantial code should still carry the notice. Copying is permitted only if the MIT copyright line and permission notice are kept with the copied or translated portions, e.g. a `THIRD_PARTY_NOTICES` file in the repo and in `dist/`, or a header comment in the JS file. For portfolio.rs- or apply_bias-sized pieces, independent re-implementation is trivial and avoids the issue.

### Quality caveats
- 136 `#[test]`s, many of them TDD-style property tests.
- The author's own measurements are honest and poor:
  - HU 200bb loses to Slumbot by -714 ±331 mbb/hand, and **search made it worse** (-1771; -894 with widening).
  - The 6-max multiway LBR bound is +929 mbb/hand.
  - So treat its search heuristics as unproven at strength.
- The UCB1 bandit has two weaknesses:
  - Its reward is raw high-variance chips, so it converges slowly at our sample sizes. It was tested only against a calling station.
  - UCB1 assumes stationary opponents, and there is no exploitability cap at this commit.
- Distillation was measured as a negative result.
- The legacy Python had a game-engine bug that made training impossible. Ignore `legacy/`.

## 2. krukah/robopoker (Rust workspace, about 30 crates)

- **Licence:** MIT. `LICENSE` reads "MIT License / Copyright (c) 2024 Kelechi Ukah", followed by the standard MIT text.
- **Commit read:** `b6bf9e2788d43a129c0938f24b278ac2f910a5ed` (2026-10-24).
- **Files read:**
  - `README.md` and crate READMEs for `lloyd`, `mccfr` and `subgame`
  - `crates/pokerkit/src/consts.rs`
  - `crates/pokerkit/src/translate/{translation.rs,lattice.rs}` (signatures)
  - `crates/lloyd/src/cluster/layer.rs` (head) and `crates/lloyd/src/transport/emd.rs` (head)
  - `crates/mccfr/src/sample/schemes/pluribus.rs`
  - `crates/mccfr/src/regret/accumulators/{linear,discounted}.rs`
  - `crates/subgame/src/world/range/partition.rs`
  - `crates/subgame/src/depth/frontier/hyperparams.rs`
  - `crates/nlhe/src/cfr/nlhe_solver.rs` (head)

### Design at a glance
- **Card abstraction (`deuce`, `lloyd`, `monge`):**
  - Suit-isomorphism enumeration of all situations (3.1T raw situations).
  - **Hierarchical k-means, river to preflop.** The river uses equity histograms with 101 bins (0–100%). The turn uses 256 clusters of distributions over river equity. The flop uses 256 clusters of distributions over *turn clusters*.
  - Distances are EMD, with the ground metric being the EMD between next-street clusters. EMD is solved by Sinkhorn (entropic OT), with a greedy heuristic fallback. Seeding is k-means++ and clustering is Elkan-accelerated.
  - Results are persisted in Postgres.
- **Action abstraction:**
  - Preflop opens of 2/3/4/5 bb.
  - A raise pool of pot fractions {1/4,1/3,1/2,2/3,3/4,1,5/4,3/2,2,3}, from which per-(street, depth) index subsets are drawn.
  - `PLURIBUS_INDICES`, e.g. flop first-in {1/4,1/2,1,2}, a single raise size {1/2,1}, then pot only.
  - `MAX_RAISE_REPEATS = 3`. Stacks are 200 chips at 1/2 blinds (100bb).
  - The 6-max build is a compile-time feature (`N=6`).
- **Action translation (`pokerkit::translate`):**
  - Nearest snap.
  - Randomised **pseudo-harmonic** mapping (Ganzfried-Sandholm 2013), plus a deterministic argmax variant.
  - A Modicum-style "Exact/Free" mode that snaps only within 5% relative tolerance, otherwise the bet is nested.
- **Solver (`mccfr`, `nlhe`):**
  - Generic `Tabular<Encoder, Regret, Weight, Sampling, Batch>`.
  - The "Flagship" configuration is LinearRegret (`acc*t/(t+1) + r`), linear averaging and PluribusSampling, with 128 trees per batch.
  - PluribusSampling is external sampling for opponents. For the walker, after warm-up and with probability `1 - explore`, it prunes edges whose cumulative regret is at or below a threshold, except edges leading to terminals.
  - DCFR(1.5, 0.5) and CFR+ are pluggable alternatives.
  - Training is in-memory or uses a worker per core over Postgres.
  - Deep CFR is an alternative, and a browser (WASM) demo exists for Kuhn and RPS.
- **Subgame (`subgame`):** three orthogonal pieces combined into one CFR solve.
  - (a) **Safe "worlds":** the opponent's posterior is split into `N_WORLDS = 4` equal-mass quantile worlds, sorted by reach probability rather than hand strength. Each iteration samples a world and resamples the cards into it.
  - (b) **Depth-limited frontier:** `FRONTIER_LEAVES = 4` biased continuations with bias ×5.0 (the same constant as noregrets), valued by blueprint rollouts.
  - (c) **Nesting:** the off-tree bet is spliced into the root menu and the subgame is re-solved.
- **No exploitation or opponent-modelling code was found.** Grepping for ucb, bandit, exp3, thompson and exploit gave only exploitability metrics.

### Reusable for our JS app
These are mainly **ideas**:
- **Hierarchical EMD clustering** for an offline-built bucket table (computed offline in jsc, shipped as JSON/Uint8Array). For 20bb, 1-D equity-histogram k-means with closed-form 1-D EMD (L1 between CDFs) is enough. Sinkhorn is only needed for the cluster-to-cluster ground metric.
- **Pseudo-harmonic translation.** The formula is p(lower) = ((B-x)(1+A)) / ((B-A)(1+x)); write it ourselves from the paper.
- **Pluribus pruning rule**, for our planned preflop MCCFR tables.
- **Explicit `PLURIBUS_INDICES` menu** as a tested reference sizing grid.
- **4-world safe partition** as a cheap safety device.

The code is highly generic Rust (traits, const generics, Postgres), so a literal port is impractical. Copying is again allowed under MIT with the copyright and permission notice retained in copied portions; ship the notice in the repo and `dist/` if any translated code lands.

### Quality caveats
- Robopoker is mature: about 775 `#[test]`s, CI running fmt, clippy -D warnings, nextest and docs, and published crates.
- Its own eval is -13.1 ±14 bb/100 vs Slumbot (86k hands). The README says sampling temperature ("dirac" argmax) mattered more than search.
- The litmus suite has 34/40 passing. The 6 failures come from flop k-means merging AQo–A5o into one bucket, which is a warning that pure-equity clustering loses kicker information.
- 6-max is a compile-time feature with less evidence behind it than HU.
- The README says the analysis dashboard is closed-source.

## 3. b-inary/postflop-solver
AGPL-3.0: ideas only, never copy, translate or adapt its code into this project or `dist/`.

## Licence conclusion
Both repos are MIT (Conor Armstrong 2026; Kelechi Ukah 2024), so copying or translating code is allowed if the copyright line and permission notice go with it. The recommendation is to re-implement from the ideas and papers instead, which needs no notice. If any translated code is used, add a third-party notices file to the repo and to the Netlify `dist/` build. Things I could not verify: noregrets' private current version, and any trained blueprints (not public); whether either repo's search actually adds strength, since both authors report search as neutral or negative vs Slumbot.
