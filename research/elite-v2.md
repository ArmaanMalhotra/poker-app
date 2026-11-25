# Elite v2: final write-up (DRAFT)

Final write-up, 2026-11-25, branch `phase4-wip`. Phase 0 to Phase 3 are complete and committed. Phase 4 (browser-level search and 100bb) is complete; see its section.

The detailed record is `research/elite-diagnosis.md`, read in order: Phase 0 diagnosis, Stage 1, Stage 2.1, Stage 2.2, the LBR investigation, the preflop jam hole, the limped-pot leak, Stage 2.3, then Phase 2 preflop, Phase 2 postflop and Phase 3. The phase reports are in `research/phase0/*.md`. The bench and gate tooling is described in `research/phase0/bench.md` under "Phase 2 bench", and the latest quick gate table is `sim/bench/out/gates/table.md`.

**Conventions.**
- All results are Elite's bb/100, so a positive number means Elite wins.
- Duplicate deals use AIVAT-lite (chance-only AIVAT), with a 95% CI over deals.
- "Deals" means distinct deal sequences. "Elite hands" means seat-hands: heads-up every deal is played twice, once from each seat, and 6-max six times.
- Unless stated otherwise, the bench is deterministic: `det=1`, iteration caps 0.35, 20bb.
- The bench Elite gets fewer iterations than the browser Elite does (Stage 2.3: the browser reaches 1.5 to 3× the caps=1 iterations, and caps=1 is about 3× caps 0.35). So bench numbers are probably conservative for Elite's strength. That has not been measured in bb/100.

---

## 1. Summary

**What changed.** Elite went from a 5-max preflop chart plus a heads-up-only depth-limited solver, with brain.js fallbacks, to the following:
- solved 6-max and 9-max preflop charts;
- safe re-solving after every opponent bet;
- k=4 continuation leaves on turns and deep flops;
- a 3-way postflop solver;
- solving in a Web Worker with a hard 2.5 s cap;
- per-bot, public-information-only opponent models;
- confidence-gated preflop exploitation;
- think time that carries no information.

Three classes of integrity bug were fixed:
- the bot's own hand leaked into other bots' models;
- all Elite bots shared one store;
- bots could see which opponents were Elite.

Three engine rule bugs were fixed, and so was the logger crash that dropped nearly every Elite hand.

**What the measurements support.**
- **Elite beats all three of the app's other tiers heads-up**, significantly. HU 20bb: vs Advanced +12.9 ± 6.1, vs Intermediate +20.4 ± 6.5, vs Beginner +35.6 ± 9.8 bb/100, on 2,000 to 3,000 deals.
- **At 6-max it beats Beginner and Intermediate clearly.** Its edge over Advanced is small: +3 to +7 bb/100, significant in some runs and not in others.
- **It crushes the calling-station bot**, by +70 to +76 bb/100.
- **It is no longer measurably exploited by the local-best-response (LBR) exploiter.** The pooled point estimates still lean slightly towards LBR, at −2 to −9 bb/100, and every CI includes 0.
  - In the first informed-LBR run (Stage 2.2) LBR was winning by 40 ± 24. Once the bench's LBR could read Elite's range properly, the Phase 0 Elite lost by a similar amount, about 37 ± 18. The Phase 0 figure of +16.5 came from a blinded LBR.
  - The fix was safe re-solving after every bet.
- Preflop chart frequencies at 6-max 100bb match Pluribus's within or near its 95% CIs for RFI, 3-bet and fold to 3-bet. After the Phase 2 re-solve, BB defence also lands at or just below the bottom of the Pluribus CI.

**What the measurements do not support.**
- **Exploitation earning money.** Turning exploitation on vs off shows one significant gain: HU preflop call-offs vs a jammer, +7.0 ± 7.0. There is also one significant loss: the old postflop layer vs the limp-and-stab bot in the quick gate, −34 ± 27. Everything else is noise.
  - The Phase 2 and Phase 3 postflop exploitation layers were built, measured, and **shipped off**.
- **The spec's sample sizes.** The spec asked for at least 20,000 duplicate hands per matchup. No matchup reached that.
  - The largest single run is 3,000 deals (6,000 Elite hands). Most are 400 to 2,000 deals.
  - The full gate suite (`sim/bench/gates.sh full`) is estimated at about 262 process-hours at caps 0.35 (about 44 h on 6 cores, more than 600 process-hours at caps 1). **It has not been run.**
- **Anything about strong humans.** The human-likeness test (gate 6) and the 2,000-hand user sample (gate 8) need the user and have **not been run**.
  - The only human data are 55 rebuilt hands from Phase 0: you won +19 bb/100 all-in adjusted, with a CI of [−64, +102].

---

## 2. What was built, by phase

### Phase 0: diagnosis (286dd19)
- **An adversary bench** (`sim/bench/`):
  - duplicate deals with AIVAT-lite, tested unbiased;
  - 11 scripted weak-human bots;
  - Local Best Response (LBR; Lisý & Bowling 2017);
  - a PokerKit rules oracle;
  - a hidden-information audit;
  - coverage, solver-quality and abstraction diagnostics;
  - a rebuild of your real sessions.
- **The ranked leaks it found:**
  - P1: range pruning made Elite fold to bets 50% of the time, against 38% for a full-range solve.
  - P2: a preflop size-mapping bug.
  - P3: coverage collapsed at 6+ seats. Only 35% of decisions used the chart or the solver, and the rest went to the brain.js fallback.
  - P4: the depth-limited leaves assumed check-down.
  - P5: no river exploitation.
- **Integrity issues:** an own-hand solve reaching other bots, one shared Elite store, and tier checks that revealed identity.
- **Engine bugs:** the BB ante was refunded at showdown, a raise was offered when nobody could call more, and the SB was asked to act when already covering.
- **Logging bug:** the logger dropped every hand that contained an Elite decision.

### Stage 1: fairness and correctness (f340228, 37da9c2)
- **Info leaks.** Bots now receive seat-view objects: no deck, no RNG seed, no other players' hole cards, no bot list and no human-seat index. The six Elite-vs-Elite tier branches were removed.
  - No solve that contains the bot's real hand ever feeds an observation update. When the real hand falls outside the public solve, a separate forced re-solve is used for the decision only.
  - `test_stage1.js` asserts that no hidden field can be reached.
  - Later, the LBR leak test (`sim/bench/diag/lbr_leak.js`) swapped Elite's hole cards in a separate process. Every likelihood, fold probability and EV that LBR read was **bit-identical**, so LBR learns about Elite's cards only through public actions.
- **Per-bot stores.** `game.botStats`, `game.botTrackers` and `game.eliteStores` are keyed by seat. The UI and learner mode keep a public copy, and old saves migrate.
- **Engine rule fixes.** The dead BB ante now goes to the main pot. No raise is offered when nobody can call more. The SB is skipped when it already covers. The betting logic otherwise matched PokerKit on 49,016 decision points.
- **Range pruning (P1).** Residual strength buckets now keep 100% of the belief mass, pruned combos get non-zero likelihoods, and the cap went from 230 to 300 hands.
  - The fold-to-bet rate, capped vs full range, went from 50.1% vs 37.6% to 41.1% vs 41.2%.
  - The pruning cost fell 5 to 50×, to about 0.01–0.03 bb per decision.
- **Preflop mapping fix (P2).** Implemented-vs-intended mismatches went from 262 to 0.
- **Logging.** The logger is null-safe. Each decision records a decision-path tag, the solver probabilities, and the human's think time and pre-action box. Each hand records its nets. Logged Elite hands went from 0 of 40 to 40 of 40.
- **Bench.** A deterministic, iteration-capped bench mode.

### Stage 2: the core
- **Stage 2.1: preflop MCCFR charts for 6-max and 9-max.**
  - 46 solves: 120M iterations for 6-max and 180M for 9-max, at 13 no-ante and 10 BB-ante depths from 6 to 200bb.
  - They are lazy-loaded chart files, and the seat mapping keeps Elite on the chart after early-seat entries.
  - Decisions on the chart, call-off logic or solver at 6–10 seats went from 35.4% to 92.9%.
  - **Against Pluribus** (10,000 hands from Brown & Sandholm 2019, 6-max 100bb; `research/phase1_pluribus_targets.md`):

    | stat | chart | Pluribus [95% CI] |
    |---|---|---|
    | RFI UTG / HJ / CO / BTN / SB | 17.8 / 21.9 / 28.3 / 38.8 / 32.5% | 18.3 / 24.0 / 30.6 / 42.4 / 32.6% |
    | 3-bet | 7.5% | 7.2% |
    | Fold to 3-bet | 47.2% | 49.7% |
    | BB call vs open | 38.4% (was 26.2% before the Phase 2 re-solve) | 41.3% [38.5, 44.2] |
    | BB fold vs open | 52.9% | 50.3% [47.5, 53.2] |
    | Call 3-bet | 43.9% | 37.2% [31.9, 42.7] |
    | 4-bet | 8.9% | 13.2% |

    - HJ, CO and BTN RFI sit about 2–4 pp below Pluribus; BTN is just outside its CI.
    - Calling 3-bets is above Pluribus's CI.
    - The 4-bet gap comes from having a single 2.2× size.
    - The 9-max and 5-max charts have no Pluribus reference, and 9-max was not re-solved with the overcall node.
    - Convergence: quadrupling the iterations moves the strategy about as much as a seed change does, roughly 1 pp in aggregate. The sampled best-response check could not resolve exploitability.
- **Stage 2.2: real-time postflop search.**
  - **k=4 continuation leaves** on turns and on flops with at least 35bb. They cut the exploitability of Elite's street strategy by 1.1–2.4% of the pot. On 20bb flops they were worse, so those keep the check-down leaf.
  - **Safe re-solving** with a Resolve gadget (Brown & Sandholm 2017). Off-tree sizes had been exploitable for 1.6–3.3% of the pot; with the gadget that falls to 0.02%.
    - After the LBR investigation it is applied after **every** opponent bet (`safe: 'all'`). Pooled over 5 paired runs that is worth **+15.9 ± 7.9 bb/100** against LBR.
  - **A 3-way solver** (vector DCFR with k=4 leaves). It solves 65% of 3-way decisions, but its paired effect vs the fallback is +1.1 ± 2.3, so no measurable gain.
  - **Elite's own probe and overbet sizes** were built and left off: they were worth −0.03% of the pot.
  - **Preflop call-off vs jams** now uses the chart's own vs-jam nodes. Before, Elite folded to jams about twice as often as its own chart. The jam best response went from +0.207 bb per hand to −0.144.
- **Stage 2.3: Web Worker and the 2.5 s cap** (959f9f3).
  - The solver runs in a Blob worker that works on file:// and http. If the worker fails, a time-sliced main-thread path takes over.
  - Results are bit-identical to synchronous solving.
  - The search time is the drawn think time, so the timing does not depend on difficulty, with a hard cap of 2.5 s.
  - Headless Chrome: decision p95 at most 2.31 s, max 2.32 s, and no long tasks of 50 ms or more.
  - The browser reaches 1.5–3× the old iterations.
  - WebAssembly was not done: no toolchain, and an estimated gain of only 1.2–1.5×.

### Phase 2 and Phase 3: exploitation and psychology
- **Preflop `pfx`** (bbd3734, shipped **on**).
  - Per-opponent role statistics are compared with the chart's own expected counts. A log-odds shift is applied only outside a 95% interval, using exact chart-tree EVs and piKL smoothing (Jacob et al. 2022), within a worst-case exposure budget.
  - It also covers call-off, steals, iso size and 3-bet width.
  - **Measured:** HU jammer, on − off **+7.0 ± 7.0** (1,500 deals), the one significant gain. Every other HU and 6-max difference is within noise, and every 6-max one is within ±2.
  - vs Beginner +1.0 ± 10.7 and vs Intermediate −2.2 ± 7.4 (3,000 deals each).
- **Postflop Phase 2 (`p2`)** (0a6a53f, shipped **off**).
  - Contents: a per-opponent node model (DBBR-style shrinkage), the model fed into ranges, a confidence-weighted gadget, budgeted spot locks (RWYWE / ε-safe) and piKL.
  - **Why off:** no significant gain anywhere, and a significant **loss vs the calling station (−43.3 ± 20.3)** and the counter-exploiter (−32.4 ± 23.3), 600–1,000 deals.
  - **Cause:** its reference point was circular. Deviations were measured against an equilibrium computed on beliefs that the station's calls had already narrowed.
  - Phase 2 was safer against LBR (+11.9 ± 15.9, n.s.).
- **Postflop Phase 3 (`p3`)** (45643ab, shipped **off**).
  - Fold-frequency target locks measured as odds ratios at fixed reference points, which removes the circularity, plus pooled reads per street.
  - **Why off:** the best variant (locks only) showed no significant gain over the old layer against any opponent (station −3.9 ± 13.6, stabber +8.5 ± 13.3, Advanced −0.4 ± 6.6, 1,200–2,000 deals), and no significant loss.
  - The model-belief pieces (likelihood, model gadget, check lock) measured negative in every small run.
  - It is safe: LBR paired +5.3 ± 6.3, and vs a noExploit Elite +0.4 ± 7.0. Turning it on is a candidate once a powered run shows a gain.
  - **So the shipped postflop exploitation is still the pre-Phase-2 layer:** a HUD-tracker range blend plus a global fold shift.
- **Tilt read** (45643ab, shipped **on**, Elite only).
  - It is loss pressure × behavioural shift, and a loss alone reads at most 0.1.
  - Precision at threshold 0.15 went from 0.29 to **0.72** HU (1,200 deals) and from 0.28 to **0.56** at 6-max (300 deals). Recall is 0.67–0.68 (it was 0.73–0.75), and AUC went from 0.77 to 0.85.
  - **No significant EV effect:** −1.2 ± 11.4 HU and +8.4 ± 9.3 at 6-max.
  - Its constants were fitted on the bench's own tilter, so generalising to humans is unproven.
- **Flat timing** (bbd3734). Four timing leaks were removed:
  - the Showman's action-dependent multiplier;
  - street, facing-bet and pot effects on the median;
  - difficulty-driven timing on fallback decisions;
  - a realised delay that tracked compute time.
  - **Test:** 3,219 decisions, permutation-test p-values on the mutual information between think time and action, strength, street and path. For Elite they are 0.76, 0.78, 0.33 and 0.07 (none significant), and |r| ≤ 0.007.
  - The weaker tiers keep their tells deliberately (Beginner p = 0.005).

---

## 3. MEASUREMENT GATES

Status key:
- **PASS:** the criterion is met on the evidence available.
- **PARTIAL:** some parts are met, or it is met only at insufficient power.
- **FAIL:** the criterion is not met.
- **NOT RUN:** no measurement exists.

**Every bench gate below is short of the spec's 20,000 duplicate hands per matchup.** The sample-size column gives the actual size. A PASS is "passes at this sample size", not a powered pass.

| # | Gate | Status | Evidence (Elite bb/100 ± 95% CI) | Sample (spec: ≥ 20k Elite hands) |
|---|---|---|---|---|
| 1a | Elite beats the app's tiers, **HU** | **PASS** (undersampled) | Advanced +12.9 ± 6.1 (Phase 3 "off" arm = shipped layer); Intermediate +20.4 ± 6.5; Beginner +35.6 ± 9.8. Quick gate: +24.1 ± 12.9 / +27.0 ± 18.6 / +13.2 ± 22.9 (Beginner n.s. at 400 deals) | 2,000 / 3,000 / 3,000 deals (4–6k Elite hands); quick 400 deals |
| 1b | Elite beats the app's tiers, **6-max** | **PARTIAL** | Beginner +43.5 ± 10.3; Intermediate +9.7 ± 5.3 (quick +14.1 ± 10.9). **Advanced:** +6.6 ± 3.4 (1,760 deals, pfjam stage), +3.4 ± 3.3 (2,360, Stage 2.2), +1.7 ± 3.1 (2,720, Stage 2.1), quick **+5.0 ± 8.0 (n.s.)** | 300–2,720 deals (1.8k–16k Elite hands) |
| 1c | Elite beats every scripted weak-human bot | **FAIL** | Significant: station (HU +71.2 ± 14.9, 6-max +75.8 ± 11.6), jammer (HU +16.9 ± 7.9, 6-max +9.9 ± 4.0), counter (HU +25.5 ± 10.5), nit (6-max +13.4 ± 9.7), stabber (6-max +16.3 ± 15.8). **Not significant:** over-folder HU +6.1 ± 7.9; river over-bluffer +10.7 ± 12.4; river under-bluffer +8.1 ± 11.2; size-teller +4.2 ± 11.8; tilter HU +2.2 ± 19.7 and 6-max +8.1 ± 11.1; maniac 6-max +8.7 ± 13.3; baseline 6-max +4.5 ± 11.1. **HU stabber:** −21.6 ± 23.7 in the quick gate (n.s.), +10.6 ± 13.3 in Phase 3 (n.s.). Quick gate verdict: FAIL, 7 of 14 significant | 300–2,000 deals per bot |
| 2 | Exploitation value (on − off, paired) | **FAIL** | Only significant gain: preflop pfx vs HU jammer **+7.0 ± 7.0** (1,500 deals). **Significant loss:** shipped layer vs HU stabber **−34.0 ± 26.9** (quick, 400 deals). Others n.s.: HU counter +17.2 ± 23.7; 6-max stabber −5.3 ± 12.5; 6-max tilter −2.1 ± 11.0; pfx vs Beginner +1.0 ± 10.7 and Intermediate −2.2 ± 7.4; all 6-max pfx within ±2. Phase 2 postflop: station −43.3 ± 20.3 (shipped off). Phase 3: all n.s. (shipped off). The research targets (≥ +3 river bots, ≥ +8 stabber, ≥ +15 jammer/over-folder) are not met | 400–3,000 deals |
| 3 | Exploitation speed (learning curve) | **FAIL** (nothing to time) | No paired gain curve is significantly > 0 in any session, so "hands to 80% of the long-run gain" is undefined. Mechanically the reads are fast: the Phase 3 pooled read reaches a stabber's check-frequency lor −1.9 by hand 30 and a station's fold lock −1 to −2, but that is in the shipped-off layer and does not show up as money | quick-gate sessions of 300–500 hands, 1 session each, so no p10–p90 |
| 4a | Safety: counter-exploiter does not beat Elite | **PASS** (undersampled) | After the counter's switch (hand ≥ 300): +0.9 ± 18.3 (quick), +1.0 ± 9.4 (Phase 3 off arm, 1,400 deals). Whole session +25.5 ± 10.5. On − off after the switch −16.4 ± 25.2 (n.s.) | 500–2,000 deals |
| 4b | Safety: LBR does not beat Elite | **PARTIAL** | Shipped config: fcpa −5.7 ± 16.3 (1,050 deals); fcpa+j −9.0 ± 10.0 (2,175), −2.3 ± 14.9 (1,050, pfx on), −7.0 ± 14.7 (1,000, Phase 3 off arm); quick +6.3 ± 32.7 (200). No CI excludes 0, but **most point estimates favour LBR**. HU 20bb only: LBR is a heads-up method, so 6-max is untested; deeper stacks are untested at power (Phase 0 100bb ±88 with the blinded LBR; 50bb −39.5 ± 111.5) | 200–2,175 deals; LBR needs ~16k deals for ±5 |
| 4c | Safety: exploiting Elite not worse than equilibrium-only Elite, head to head | **PASS** (undersampled) | −3.6 ± 14.3 (pfx on, 400 deals), −4.1 ± 21.4 (quick, 200 deals, flagged WARN for its negative point estimate). With p3 on: +0.4 ± 7.0 (1,000) | 200–1,000 deals |
| 5 | Tilt detection precision / recall | **PARTIAL** | `prof.tilt` (Elite's read) at threshold 0.15: HU precision **0.72**, recall 0.68, AUC 0.847 (old: 0.29 / 0.73 / 0.765). 6-max: 0.56 / 0.67 / 0.852. The gate's default source `om.cp.score` stays at precision 0.19–0.30. **Fitted on the same scripted tilter it is tested on.** No validation on humans. No significant EV from acting on it (−1.2 ± 11.4 HU, +8.4 ± 9.3 6-max) | 1,200 HU / 300 6-max deals |
| 6 | Blind human-likeness test | **NOT RUN** | Needs the user (or other humans) to judge hands blind. The only supporting evidence is indirect: the timing independence test (Elite p ≥ 0.07 on every channel) and the preflop match with Pluribus | — |
| 7 | Before/after table | **PARTIAL** | Table in §4. It exists, but before and after were mostly **not** run under identical conditions (wall clock vs deterministic caps, 25–100-hand vs long-memory sessions, a changed tilter trigger, Elite archetype), and nothing is at 20k | see §4 |
| 8 | User plays ≥ 2,000 hands vs Elite | **NOT RUN** | Phase 0 had 55 rebuilt hands: you won +19.4 bb/100 all-in adjusted, CI [−64, +102]. The logger bug that blocked this gate is fixed (Stage 1) | 55 hands of 2,000 |
| — | Full 20k-hand gate suite | **NOT RUN** | `gates.sh full`: 59 jobs, 1.21M hands, ≈ 262 process-hours at caps 0.35 (≈ 44 h on 6 cores); about 600+ process-hours at caps 1. Only `gates.sh quick` (21 jobs, 27.4k hands, 1.6 process-hours) has been run, on 0a6a53f | — |

**Notes on the gate evidence.**
- Phase 2 and Phase 3 tables used the `elite:predator` archetype, the most exploitative one. The quick gate cycles archetypes.
- The quick gate (`sim/bench/out/gates/quick-20261124-0101/`) ran on 0a6a53f. That is the same shipped decision logic as HEAD (45643ab), except the tilt read, which Phase 3 measured at −1.2 ± 11.4 HU.
- Pairing on vs off narrows the CIs less than hoped. Sessions diverge after the first different decision, because the AI RNG is not reseeded per hand.

---

## 4. Before / after (gate 7)

"Before" is Phase 0 (286dd19, wall clock at trialScale 0.35, fresh 50–100-hand sessions). "After" is the best available run of the shipped configuration. **The two sides are not paired, and conditions differ**, so read the bb/100 rows as indicative only. The structural rows are like-for-like.

| measure | before (Phase 0) | after | after: source and sample |
|---|---|---|---|
| HU 20bb vs Advanced | +11.8 ± 6.3 (1,600 deals) | +12.9 ± 6.1 | Phase 3 off arm, 2,000 deals |
| HU 20bb vs Intermediate | +9.7 ± 8.6 (1,600) | +20.4 ± 6.5 | Phase 3 regression check, 3,000 |
| HU 20bb vs Beginner | not run | +35.6 ± 9.8 | same, 3,000 |
| HU 20bb vs station | +85.3 ± 23.1 (900) | +71.2 ± 14.9 | Phase 3 off arm, 2,000 |
| HU 20bb vs jammer | +12.3 ± 5.2 (3,000) | +16.9 ± 7.9 | Phase 2 pfx on, 1,500 |
| HU 20bb vs over-folder | +5.9 ± 10.4 (1,400) | +6.1 ± 7.9 | Phase 3 off arm, 2,000 |
| HU 20bb vs river over-bluffer / under-bluffer | +2.2 ± 11.5 / +1.9 ± 10.3 (1,400 each) | +10.7 ± 12.4 / +8.1 ± 11.2 | Phase 2 off arm, 1,000 each |
| 6-max 20bb vs Advanced | +0.7 ± 5.5 (700) | +6.6 ± 3.4; quick +5.0 ± 8.0 | pfjam stage 1,760; quick 300 |
| 6-max 20bb vs Intermediate | +10.2 ± 5.3 (1,000) | +9.7 ± 5.3; quick +14.1 ± 10.9 | Phase 3 off arm 1,000; quick 300 |
| 6-max 20bb vs station | +79.5 ± 13.1 (900) | +75.8 ± 11.6 | Phase 3 off arm, 1,000 |
| LBR fcpa, HU 20bb | +16.5 ± 15.7 (**void**: the LBR was blinded). Informed LBR vs the Phase 0 Elite: **−36.6 ± 17.8** (1,150) | −5.7 ± 16.3 | 1,050 |
| LBR fcpa+j, HU 20bb | +0.3 ± 12.4 (void, blinded) | −9.0 ± 10.0 / −2.3 ± 14.9 | 2,175 / 1,050 |
| Fold to a bet, capped vs full-range solve | 50.1% vs 37.6% | 41.1% vs 41.2% | browser setting, 46 spots |
| Exploitable gain from off-tree sizes, 50bb | 3.25% of the pot | 0.02% | 33 sizes / 6 spots |
| Decisions on the chart, call-off logic or solver, 6–10 seats | 35.4% | 92.9% | coverage.js, about 1,800–2,100 Elite decisions per seat count |
| Preflop size mapping, implemented ≠ intended | 262 | 0 | pfmap.js |
| BB call vs open, 6-max 100bb (Pluribus 41.3%) | 26.2% (Stage 2.1) | 38.4% | 200k self-play hands |
| Elite hands logged | 0 of 40 | 40 of 40 | |
| Decision time p95 / max, browser | about 0.1–0.42 s (README; main thread, blocking) | ≤ 2.31 / 2.32 s (worker, = think time, non-blocking) | headless Chrome |
| Think-time tells (MI permutation p, action / strength) | the Showman had action-dependent timing | 0.76 / 0.78 | 1,580 Elite decisions |
| Integrity: own hand reaches other bots / shared store / tier checks | yes / yes / 6 branches | no / no / 0 | `test_stage1.js`, leak test |

---

## Phase 4: browser-level search (caps 1) and 100bb

**What was run**
- Paired on − off tests of the Phase 3 fold-target locks (`CONFIG.p3.on`), all with the same settings:
  - **Table:** HU, `target=elite:predator`, the most exploitative archetype.
  - **Search:** det mode, `caps=1` (browser-equivalent iteration caps; earlier benches used 0.35).
  - **Sessions:** 500-hand long-memory sessions, one seed per session, paired per deal on AIVAT.
- **Not run:** Advanced, 6-max and LBR at 100bb. The Mac slept for about 6 h of the planned window, and real throughput at 9–10 processes was about 2–2.5× below the short calibration run.
- **No code changed in this phase.**

**Results** (bb/100 ± 95% CI)

| Depth | Opponent | Deals | Elite with p3 on | Elite with p3 off (shipped) | On − off |
|---|---|---|---|---|---|
| 20bb | station | 1,500 | +92.4 ± 16.5 | +73.1 ± 17.3 | **+19.4 ± 16.3** (significant gain) |
| 20bb | stabber | 4,000 | −1.0 ± 7.4 | +2.6 ± 7.6 | −3.7 ± 7.6 |
| 20bb | Beginner | 2,000 | +32.6 ± 11.8 | +43.4 ± 11.9 | −10.7 ± 14.1 (n.s., leaning negative) |
| 20bb | Intermediate | 1,500 | +22.7 ± 9.7 | +18.3 ± 9.3 | +4.4 ± 7.6 |
| 100bb | station | 1,000 | +401 ± 95 | +530 ± 105 | **−128 ± 101** (significant loss) |
| 100bb | Beginner | 500 | +55 ± 113 | +84 ± 89 | −28 ± 134 |
| 100bb | Intermediate | 500 | +61 ± 66 | +33 ± 64 | +28 ± 74 |

**Decision: p3 stays off.**
- It gains significantly in one spot (station at 20bb) and loses significantly in another (station at 100bb), so it fails the rule "gain somewhere, lose nowhere".
- Gating it on stack depth after seeing these results would be choosing a test after the fact on one marginal significant result out of seven tests. I did not ship that.
- Safety runs with p3 on (LBR, counter-exploiter, head-to-head vs equilibrium) were still running when this was written. They do not affect the decision, because p3 ships off.

**Effect on the gate table**
- **Gate 1a:** at browser search, the shipped Elite beats the station (+73 ± 17), Beginner (+43 ± 12) and Intermediate (+18 ± 9) heads-up at 20bb.
- **Stabber:** about break-even at caps 1 (+2.6 ± 7.6, 4,000 deals), so gate 1c stays FAIL.
- **Gate 2** (exploitation value) stays FAIL for postflop.
- **Bench vs browser:** the caps 0.35 bench numbers are roughly representative of the browser for Beginner and Intermediate.

---

## 5. Known limitations and next steps

**Measurement.**
1. **Nothing is at the spec's power.** The full 20k suite (≈ 262 process-hours at caps 0.35) is the next step if a gate verdict is wanted.
   - The cheaper route: `TARGET=10000`, and drop the HU "off" arms whose quick paired gain is clearly 0. That saves about 40%.
   - At 400–3,000 deals, effects below about 10–15 bb/100 HU and 5 bb/100 at 6-max cannot be seen.
2. **The bench Elite is not the browser Elite.** Benches run at caps 0.35, and the browser gets 1.5–3× caps 1. No clocked browser-vs-bench bb/100 comparison exists (jsc has no workers). Phase 4 is meant to address this.
3. **100bb is essentially unmeasured.** Phase 0's 100bb CIs were ±22–29 against the tiers and ±88 for LBR. Stage 2.2's HU 100bb new-vs-old run was ±59, and the one deeper LBR run since (50bb) was ±111.
4. **Human gates 6 and 8 are not run.** All opponents so far are scripted bots, the other tiers, LBR and Elite itself.
5. **Bench-fitted reads.** The tilt read's constants and the scripted bots' thresholds are hand-tuned on the bench and not fitted to human data. The archetype priors are 2009 HandHQ clusters.

**Strategy.**
1. **No 10-max chart.** 10-handed tables use 9-max plus a spare seat, and a spare seat first in falls back (8.3% of 10-seat decisions).
2. **4+ way pots, and 3-way pots with an all-in player** (side pots), still use the brain.js fallback. 3-way solves at 100bb sometimes miss their 12-iteration minimum.
3. **The BB checking a limped pot heads-up (`Oc Ek`)** loses about −19 bb/100 against an aggressive limp-stabber (LBR, the stabber bot). The flop solver is converged for Elite's beliefs, so the problem is structural:
   - the BB's capped check range;
   - the Resolve gadget conceding the worst case to a wide entering range.
   - **Candidates:** a less conservative gadget (reach / max-margin), and BB raising more against uncapped limpers (needs evidence-gated exploitation that pays).
4. **Shallow-flop leaves.** k=4 leaves lose on 20bb flops, so check-down is used there. Iterative deepening was promising in reference tests but is off (`SEARCH.deepen`). A trained leaf (value net or a solved-turn lookup) is the real upgrade.
5. **Preflop abstraction.**
   - 9-max is not re-solved with the overcall node or the 2.2bb open.
   - There is a single 4-bet size, so 4-bets come out at 8.9% vs Pluribus's 13.2%.
   - Vs-jam nodes call 2–4 pp tighter than the best response to the chart's own jam range, which is MCCFR noise at low-reach nodes.
6. **Postflop exploitation does not pay yet.** Phase 3 locks are safe and built.
   - Next steps: powered runs, runs at real browser iteration counts and 100bb (where postflop spots are more frequent), and a station overbet-sizing test.
   - Until a gain is shown they stay off.
7. **No WebAssembly.** The hot loop (`leafVals`, 86%) is a typed-array sweep, and any reordering changes the det hashes.

**Documentation.** The README's Elite section and the mode card were updated on 2026-11-25 to claim only what was measured.

---

## 6. Credits and sources

The full bibliography and licence table are in `research/sources.md`.

**Data.**
> Hand-history statistics derived from: J. Kim, *A Dataset of Poker Hand Histories*, Zenodo, 2025, doi:10.5281/zenodo.17136841 (CC BY 4.0). Pluribus hands originally from N. Brown and T. Sandholm, "Superhuman AI for multiplayer poker," *Science* 365(6456), 2019 (supplementary materials). HandHQ hands: anonymised July 2009 online logs.

- The PHH format paper: Kim, J. (2024), Recording and Describing Poker Hands, *IEEE CoG 2024*, doi:10.1109/CoG60054.2024.10645611.
- PokerKit, the offline rules oracle and PHH parser: Kim, J. (2025), *IEEE Transactions on Games* 17(1), 32–39, doi:10.1109/TG.2023.3325637 (MIT licence).
- The condensed GitHub copy of the PHH dataset is MIT-licensed.
- Raw hands are gitignored and never shipped. Only fitted aggregates are derived works.

**Methods** (re-implemented from the papers; no code was copied):
- Pluribus: Brown & Sandholm 2019. Libratus: Brown & Sandholm 2018. DeepStack: Moravčík et al. 2017.
- Depth-limited solving and k=4 leaves: Brown, Sandholm & Amos 2018.
- Safe and nested subgame solving: Brown & Sandholm 2017.
- Discounted CFR: Brown & Sandholm 2019.
- The pseudo-harmonic action mapping: Ganzfried & Sandholm 2013.
- LBR: Lisý & Bowling 2017. AIVAT: Burch et al. 2018.
- Opponent modelling and safe exploitation:
  - RNR: Johanson, Zinkevich & Bowling 2008;
  - DBR: Johanson & Bowling 2009;
  - DBBR: Ganzfried & Sandholm 2011;
  - safe exploitation / RWYWE: Ganzfried & Sandholm 2015;
  - safe policy selection: McCracken & Bowling 2004;
  - piKL: Jacob et al. 2022;
  - Bayes' Bluff: Southey et al. 2005;
  - PRT and ASHE: Li & Miikkulainen 2017, 2018;
  - BOCPD: Adams & MacKay 2007.
- Tilt and behaviour: Smith, Levere & Kurtzman 2009; Eil & Lien 2014; Palomäki et al. 2013, 2014.

**Repos read for ideas only:**
- conorarmstrong/pluribus (MIT) and krukah/robopoker (MIT): ideas only, nothing copied.
- b-inary/postflop-solver (**AGPL-3.0**): read for ideas only. No code was copied or translated.
