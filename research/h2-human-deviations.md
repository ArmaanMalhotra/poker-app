# H2: where elite humans deviate from near-equilibrium play (2026-11-27)

Milestone H2 of `roadmap-humans.md`. The question: where do *world-class* human players systematically lose EV against near-equilibrium play, and which of those deviations can an opponent punish? The answer feeds H4 (the population bounded response) and H5/H6.

**Outputs.**
- Aggregates: `sim/priors/h2_deviations.json` (≈ 0.4 MB; fitted rates, CIs and EVs per spot class; no hands, no player ids). The curated list is under `exploits`, and the H4 priors are under `h4_inputs`.
- Code, all under `sim/priors/`:
  - `h2_lib.py` (spot classifier, counterfactual values);
  - `h2_extract.py` (per-decision extraction; the cache stays in the gitignored `sim/data/parsed/`);
  - `h2_deviations.py` (estimators and bootstrap);
  - `h2_report.py` (curated list, H4 inputs, tables).
- Re-run: about 5 min on one CPU.
  ```
  export H2_PARSED=sim/data/parsed
  python3 -I sim/priors/h2_extract.py pluribus
  python3 -I sim/priors/h2_extract.py handhq-high
  python3 -I sim/priors/h2_deviations.py
  python3 -I sim/priors/h2_report.py
  ```

**Notation.**
- **H** means the 13 human pros in the Pluribus games, and **P** means Pluribus.
- Every CI is a 95% interval.
- Frequencies use Wilson intervals, or Newcombe intervals for differences. EVs use a hand-level Poisson bootstrap (B = 200).
- Loss-type statistics use the basic (reverse-percentile) bootstrap, because their bootstrap distribution is shifted upward.
- "Pot" means the pot before the bet. b = bet ÷ pot.

---

## 0. Summary

1. **Against near-equilibrium play, the measurable EV cost of the pros' deviations is small. At n = 10k hands it is mostly inside the noise.**
   - This is what theory predicts. Against an equilibrium bettor, the marginal bluff-catcher is indifferent, so folding too much costs almost nothing directly.
   - The one clear signal: river bluff-catchers facing *Pluribus's* bets had a call value of **+0.18 pot [0.06, 0.30]** (n = 134), and the pros called only 50% of them.
   - Even so, the EV forfeited by those folds, +1.8 bb/100 [−4.2, 8.1], is not significant.
2. **The money is in exploitability.** The pros' deviations are large and consistent: in the top rows, every pro with enough data (6/6 to 11/11) sits on the same side of Pluribus. An opponent that *changes its own strategy* can collect them.
   - **The biggest is over-folding the river when the turn checked through.**
     - The pros fold **64%** to a delayed river c-bet and **64%** to a river probe. Pluribus folds 39% and 44%.
     - Against the same human bettors, a zero-equity river bluff earns **+0.47 pot [0.25, 0.73]** and **+0.34 pot [0.13, 0.55]** more when the pros are the ones responding than when Pluribus is.
   - Facing half-pot river bets (any line), the pros fold 61% against Pluribus's 39%, and the strength-adjusted gap is +13 pp [3, 24].
   - **The pros raise less** (see the table in §2):
     - facing a flop c-bet at SPR ≤ 5;
     - facing a river bet.
   - **Multiway**, each pro folds more often than Pluribus does (65% vs 53% on the flop; 9/9 pros above Pluribus). They also stab far more when the pre-flop raiser checks (50% vs 31%).
3. **Cross-pool.**
   - **Universal** (Pluribus pros, HandHQ 2009 600/1000NL regulars and 2026 GG regs all agree):
     - over-folding to overbets (72–75%, against MDF ≈ 63%);
     - over-folding river probes after the turn checked through (HandHQ regs 67%);
     - over-folding flop third-pot c-bets (36–40% against Pluribus's 32%);
     - per-player multiway over-folding.
   - **Pool-specific:**
     - The under-raising at low SPR does *not* appear in HandHQ 2009, where regs raise c-bets 18–20%. The 2026 GG regs (8%) look like the pros.
     - Third-barrel over-folding is a 2026 GG trait (56.5%). Neither the pros (51%) nor HandHQ (45%) show it.
4. **20bb transfer is the weak point.** The river over-fold is concentrated at **SPR > 5**: the same-bettor margin gap is +0.26 [0.14, 0.41] there, against +0.05 [−0.19, 0.31] at SPR ≤ 5. HandHQ shows the same, with fold-to-river-bet 61% at SPR > 5 and 51% at SPR ≤ 5.
   - What looks most transferable to 6-max 20bb:
     - under-raising at low SPR;
     - size-insensitive flop defence;
     - multiway over-folding and over-stabbing;
     - the overbet (= jam) fold rate.
   - All of these must be re-validated on 20bb data. The app's human logs hold only **28 hands from one client**, which is unusable.
5. **Side finding (a bug in phase 2).**
   - What was wrong: the HandHQ "river bet lost at showdown" (59.7% high, 55% low in `phase2_priors.md` §3.1) is a **censoring artefact**. HandHQ's logged winnings are often all zero, so the net is missing whenever the beaten caller mucks. A net-based rate therefore keeps the bettor's losses and drops many of its wins.
   - The corrected figures: reading the winner from the shown cards, called HU river bets lost **39.2% [38.1, 40.2]** of the time (all players, n = 8,671) and **33.9%** for regs. That is in line with the pros' 37%.
   - `population_priors.json → river_bet_sd_lost` should not be used.

---

## 1. Data and method

### 1.1 Data
- **Pluribus games.** These are the core set: 10,000 hands, 6-max, 100bb reset every hand, 5 pros + Pluribus, and every hole card known (PHH; see the credit in `sources.md`).
  - Postflop call/fold/raise decisions: 6,878 by the pros and 1,317 by Pluribus.
  - First-in decisions: 21,461 in total.
  - 7,626 bet or raise events.
- **HandHQ July 2009, 600NL and 1000NL** (PS, FTP, IPN). This is the parsed phase-2 subset.
  - 259,137 hands at 3–6 handed.
  - A "reg" is a player with ≥ 500 hands in the subset: 600 players, covering 245,869 hands with at least 2 regs.
  - Cards are known only at showdown. So **only public-action frequencies** are used (fold/call/raise, bet frequency, all-fold rates), which need no cards and have no censoring.
  - No hand-conditioned policy was fitted on these hands.
- **2026 GG NL10–50 regs:** the GTOkiller report numbers already quoted in `phase2_priors.md` §4.
- **App logs.** After `sim/collect_logs.py` ran on 2026-11-27, there are 6 logs: 28 hands, one anonymous client, all Elite mode. Too few to use.

### 1.2 Spot classes (`h2_lib.py`)
- **Street.**
- **HU vs MW:** live players at the start of the street.
- **Position:** OOP, IP, or MID (multiway middle).
- **Pot type:** limped, SRP, 3-bet pot, or 4-bet pot+.
- **SPR at the start of the street:** ≤ 2, 2–5, 5–10 or > 10, reported as ≤ 5 vs > 5.
- **Flop texture:** paired, mono, two-tone or rainbow, plus A/K-high.
- **Pre-flop raiser (PFA) flag.**
- **Bet size:** < 0.4, 0.4–0.7, 0.7–1.1 or > 1.1 pot.
- **Line.**
  - **c-bet:** the PFA bets the flop.
  - **barrel:** the previous street's aggressor bets again.
  - **delayed:** the previous street checked through, and the last earlier aggressor bets.
  - **probe:** the previous street checked through, and someone else bets.
  - **donk:** a bet into the previous aggressor, who is yet to act.
  - **stab:** a bet after the previous aggressor checked.
  - **lead:** a bet in a limped pot.
  - **xr:** a check-raise; **raise:** any other raise.

### 1.3 Estimators, and the bias of each EV proxy

| | What it measures | How | Bias / limits |
|---|---|---|---|
| **A** Responder frequencies | Fold, call and raise vs a bet, pros vs Pluribus, **facing the same bettor pool** (human bettors) | Raw difference (Newcombe CI), plus a **strength-adjusted** difference: Pluribus's rate re-weighted to the pros' mix of equity-vs-random deciles, so "same hand, different action". Also counts how many pros (n ≥ 20) sit above Pluribus. | Pluribus is a near-equilibrium reference, not equilibrium itself; its 100bb abstraction and its own mistakes are included. Its cells are small (n = 15–300). |
| **C** Bluff margin | What a zero-equity bluff earns: v = allfold·(1 + b) − b pot units, per bet event | Three bettor→responder pairs: P→H (Pluribus bets into pros), H→H, and H→P. **dv = v(H→H) − v(H→P)** compares pros vs Pluribus as responders to the *same* bettor pool. | On the river, v is exact for a hand that never wins. On the flop and turn it ignores the bluff's equity (understating v) and the value of checking (overstating the gain); these partly cancel. The bettor's line and size are fixed by the data, not chosen. |
| **D** River bluff share | Share of river bets where the bettor is behind an actual live hand, vs the indifference share b/(1 + 2b) | All cards known | "Behind" includes failed thin value, so it overstates pure bluffs. It is applied equally to P and H. |
| **R** River EV (responder) | EV lost by river call/fold decisions, HU, vs a best response to the bettor's actual river range | Bettor ranges are pooled as equity-vs-random percentiles per (bettor group, size), leaving out the actual bettor's own hand. The value is calibrated to the **exact** counterfactual (actual cards) with a 2-fold cross-fitted monotone map, by 5 strength quintiles × 5 value bins. | Percentiles pooled across boards are an abstraction. The calibration check is in `R_river_smoothing_check` and is still optimistic in equity decile 8 (9.0 bb calibrated vs 4.0 exact). Absolute losses are therefore inflated; the **excess** (pros minus Pluribus, same model) is the robust number. |
| **R′** River EV (IP bettor) | IP after an OOP check, HU, where a check means showdown. EV of check vs four bet sizes, against the OOP group's measured response (fold rate and calling hands per size after checking) and its checking range. | Cross-fitted: the best action is picked on one half of the hands and scored on the other. Two cases: pros IP vs Pluribus OOP = loss vs near-equilibrium; Pluribus IP vs pros OOP = **exploit headroom** over Pluribus. | The response depends on size bucket only, not line. It is an unbounded best response that assumes the opponent does not adapt. |
| **B** Flop/turn EV (proxy) | EV lost by call/fold decisions | evc = equity share vs the actual live hands × pot after the call − call, with no future betting (exact when no more betting is possible). Cell model monotone in strength, cross-fitted. | **Biased.** Realised value of calls was **−0.8 bb [−2.1, 0.5]** (flop) and **−1.6 bb [−3.5, 0.2]** (turn) below the proxy (`R_proxy_realisation`). In the Pluribus placebo, Pluribus itself "loses" 0.72 bb per flop decision. Only pros-minus-Pluribus is reported, and it is still not reliable (§2.1). |
| **E** Bet frequency, no bet faced | c-bet, barrel, delayed, probe, donk and stab rates | As in A | As in A |

**Why not full re-solves with `js/ai/solver.js`?** Scoped out, for three reasons:
1. A re-solve needs every live player's range at every node of a 6-max 100bb hand. Those come from Pluribus's (unknown) blueprint and the pros' (unknown) strategies, and that modelling choice would dominate the answer.
2. The solver's multiway path (`Solver3`) is 3-way only, with one size per street, at 20bb-style trees.
3. The CPU budget (one process, shared with two benchmark agents) allowed about 10k re-solves at best, and those would still be range-model-bound.

The all-cards-known counterfactual (**R**) uses the *actual* opposing hands. On the river it is exact for each decision, so it is the better proxy there. It was used for the river, with the solver left for a later validation sample (§6).

---

## 2. Ranked results

### 2.1 EV lost against near-equilibrium play (Pluribus as the opponent)

| Spot | n (pros vs P / pros vs H / P vs H) | Pros' loss per decision, facing Pluribus (bb) | Pluribus facing the pros, same model (bb) | Pros − Pluribus per decision | Pros − Pluribus, bb/100 per pro seat |
|---|---|---|---|---|---|
| River call/fold, HU, all (R) | 222 (vs P) / 1,017 (vs H) / 227 | 1.09 [−1.12, 1.37] | 1.10 [−0.76, 1.43] | +0.03 [−0.79, 1.28] | +0.07 [−1.6, 2.6] |
| … vs half-pot bets | 95 / 296 / 63 | 0.15 | 0.52 | +0.66 [−0.69, 1.69] | +0.39 [−0.41, 1.00] |
| … SPR > 5 | 157 / 691 / 152 | 0.29 | 0.20 | +0.03 [−0.08, 0.45] | +0.04 [−0.11, 0.62] |
| River bluff-catchers (equity 0.5–0.9) vs **Pluribus** bets | 134 | calling was worth +0.18 pot [0.06, 0.30]; pros called 50% | — | forfeited by the folds: +1.75 bb/100 of the Pluribus seat [−4.2, 8.1] | — |
| River IP after a check, pros vs Pluribus (R′) | 270 | +0.77 [−1.4, 3.4] | — | — | +2.1 bb/100 table [−2.6, 8.1] |
| Flop call/fold (B, proxy) | 2,292 / 527 | 0.19 [0.00, 0.37] | 0.72 [0.33, 1.20] | −0.53 [−1.02, −0.06] | proxy-biased, not interpretable |
| Turn call/fold (B, proxy) | 1,540 / 381 | 0.35 | −0.32 | +0.67 [−0.14, 1.64] | +2.1 [−0.4, 5.0] |

**Reading.**
- Nothing in the "EV lost vs near-equilibrium" ranking clears its CI except the per-decision bluff-catcher value against Pluribus bets.
- That is consistent with theory: deviating from a mixed strategy at an indifference point costs ≈ 0 against the equilibrium.
- The flop proxy even ranks Pluribus *below* the pros, which is the proxy's realisation bias, not a finding.
- **So rank exploits by exploitability (§2.2), not by EV lost.**

### 2.2 Exploitable deviations: the top 10

Two tables share the same rows. This first one gives frequencies:
- The pros' columns face human bettors, and Pluribus's columns face the same bettor pool. Row X10 is the exception: it compares the pros facing Pluribus's bets with Pluribus facing the pros' bets.
- "adj" = strength-adjusted difference.
- "pros" = pros above Pluribus, out of those with n ≥ 20.
- The last two columns are the cross-pool check.

| # | Deviation | Pros | Pluribus | H − P, pp [CI] | adj, pp [CI] | pros | HandHQ regs | GG 2026 |
|---|---|---|---|---|---|---|---|---|
| X1 | **Fold to a river delayed c-bet** (turn checked through), HU | 64.3% (238) | 39.3% (56) | +25.0 [10.5, 38.1] | +19.8 [5.2, 35.8] | 6/6 | 55.3% | — |
| X2 | **Fold to a river probe** (turn checked through), HU | 64.1% (387) | 44.0% (84) | +20.0 [8.3, 31.2] | +9.0 [0.7, 17.9] | 7/7 | 67.5% | — |
| X3 | Fold to half-pot river bets (any line; overlaps X1/X2), HU | 60.9% (322) | 39.2% (74) | +21.7 [9.1, 33.2] | +13.2 [3.4, 23.8] | 6/6 | 55.8% | — |
| X4 | Fold to river overbets (> 1.1 pot), HU | 74.7% (166) | 65.2% (46) | +9.5 [−4.6, 25.1] | +3.2 [−9.1, 18.0] | 3/3 | 74.2% | 68–73% (1.75 pot) |
| X5 | Fold to small flop c-bets (< 0.4 pot), HU<br>(and *under*-fold to 0.7–1.1 pot c-bets: 50.3% vs 61.9%, adj −11.6 [−24.4, −0.6], 0/5) | 39.5% (678) | 31.6% (139) | +7.9 [−1.0, 15.9] | +2.8 [−5.0, 9.7] | 7/9 | 36.1% | 39.3% (⅓ pot) |
| X6 | **Raise vs flop c-bet at SPR ≤ 5** (under-raise) | 4.5% (245) | 17.0% (59) | −12.5 [−24.1, −4.3] | — | 0/6 | 18.6% (not seen) | 8% (all SPR) |
| X7 | Raise vs a river bet (under-raise), HU | 7.6% (1,196) | 11.9% (293) | −4.3 [−8.8, −0.7] | — | 0/11 | 8.7% | — |
| X8 | Fold per player facing a flop bet, multiway (all bettors; adj from human bettors only) | 64.8% (563) | 52.9% (102) | +11.9 [1.7, 22.2] | +3.7 [−5.6, 11.7] | 9/9 | 67.9% | — |
| X9 | **Multiway flop stab IP** after the PFA checks (over-bet) | 49.8% (203) | 30.6% (49) | +19.1 [3.6, 32.2] | +19.6 [4.5, 33.9] | 4/5 | 42.9% (all pos.) | — |
| X10 | Fold to river bets from a near-equilibrium bettor (pros vs Pluribus's bets / Pluribus vs the pros' bets) | 55.1% (285) | 50.2% (293) | +4.9 [−3.2, 13.0] | +3.2 [−4.6, 11.0] | 4/6 | 55.2% | 56.5% (3rd barrel) |

This second table gives EV, in pot units. It is for the rows where an exploiter adds bluffs; X6–X9 have no EV estimate (see below).
- "v P→H" = what Pluribus's own bets earned as pure bluffs against the pros.
- "dv" = the same-bettor gap (pros vs Pluribus responding).
- "Gain per extra bluff" = dv × the mean pot, in bb at 100bb.
- "bb/100 @10%" = the gain if an exploiter turns 10% of the spot's opportunities from a check into an extra bluff. It is illustrative and per 100 hands of the exploiter.

| # | v P→H [CI] (n) | v H→H | v H→P | dv [CI] | Gain per extra bluff (bb) [CI] | Opportunities per 100 seat-hands | bb/100 @10% [CI] |
|---|---|---|---|---|---|---|---|
| X1 | +0.29 [0.09, 0.47] (62) | +0.42 | −0.05 | **+0.47 [0.25, 0.73]** | 5.5 [2.9, 8.4] | 1.7 | 0.9 [0.5, 1.4] |
| X2 | +0.25 [0.07, 0.41] (93) | +0.40 | +0.06 | **+0.34 [0.13, 0.55]** | 3.4 [1.3, 5.4] | 2.4 | 0.8 [0.3, 1.3] |
| X3 | +0.18 [0.06, 0.32] (115) | +0.39 | +0.07 | +0.32 [0.15, 0.51] | 5.2 [2.4, 8.1] | 6.9 (all river) | 3.6 [1.7, 5.6] |
| X4 | +0.35 [0.02, 0.72] (49) | +0.33 | +0.04 | +0.29 [−0.13, 0.72] | 6.4 [−3.0, 16.2] | 6.9 (all river) | 4.5 [−2.1, 11.2] |
| X5 | +0.11 [−0.04, 0.27] (52) | +0.20 | +0.09 | +0.11 [0.00, 0.20] | 1.2 [0.0, 2.3] | 7.2 | 0.9 [0.0, 1.6] |
| X10 | +0.21 [0.10, 0.33] (250) | +0.31 | +0.11 | +0.20 [0.10, 0.34] | 3.7 [1.8, 6.4] | 6.9 | 2.6 [1.2, 4.4] |

**Rows without an EV estimate (X6–X9).** These have only frequency evidence; their EV must come from H4's solver work.
- **X6 and X7 (under-raising)** make a bettor's thin value and protection bets cheaper.
- **X8 (multiway).** Each player folds more, but the *joint* fold rate stays low: everyone folds to 34% of human multiway bets (n = 153) and to 54% of Pluribus's (n = 50, v = +0.24 [0.01, 0.49]).
- **X9 (multiway stab).** The stab range is wider than Pluribus's.

**Exploit headroom at one node (R′, Pluribus IP vs the pros after a river check, n = 263):**
- A cross-fitted best response to the pros' measured river response would have added **+11.4 bb/100 table [6.7, 29.8]** over Pluribus's actual play. It breaks down as:
  - missed bluffs: +3.7 [1.7, 8.6];
  - missed thin value: +4.0 [2.1, 11.7];
  - sizing: +3.7 [0.8, 10.7].
- This is an *unbounded*, non-adaptive best response, so treat it as an upper bound on what an ε-capped H4 could get there.

**How the ranking was made.**
- EV rows are ordered by the lower CI bound of dv and the pros' agreement count.
- X1–X3 and X10 overlap (all are river over-folds). X3 and X10 are umbrellas, not additions.
- Frequency-only rows are ordered by CI exclusion of 0 and relevance to 20bb.

### 2.3 Theory leaks that are not directly exploitable
These lose EV in theory but give an opponent no obvious counter. They shift the pros' ranges, which H4's node-locked priors should still carry.

| Spot | Pros | Pluribus | adj [CI] | pros | HandHQ regs |
|---|---|---|---|---|---|
| Flop c-bet in a 3-bet pot | 62.6% (615) | 74.4% (125) | −13.4 [−20.7, −4.3] | 1/9 | 65.3% |
| Turn delayed c-bet | 34.1% (1,072) | 45.1% (226) | −10.7 [−17.1, −3.6] | 1/11 | 33.8% |
| Turn donk | 3.1% (882) | 11.5% (157) | −7.5 [−11.7, −2.9] | 0/9 | 6.7% |
| Flop donk, multiway | 1.8% (601) | 6.9% (130) | −5.6 [−11.7, −1.1] | 0/8 | 10.5% |
| Limped-pot flop lead, OOP | 31.8% (315) | 49.4% (79) | −18.2 [−30.0, −5.9] | 1/5 | 31.2% |
| River third barrel (over-barrel) | 59.5% (845) | 49.3% (152) | +7.3 [−1.0, 15.1] | 10/11 | 54.0% |
| Turn barrel OOP (over-barrel) | 48.8% (500) | 36.4% (99) | +11.9 [1.0, 23.6] | 6/6 | 48.2% |

**What follows for H4 (hypotheses):**
- A pro's OOP check (turn, multiway flop) is *less capped* than Pluribus's, so pure probe-bluffs into it should be thinner.
- Their river third barrels are more frequent but not more bluff-heavy. Their river bluff share is 34.3% [31.8, 36.8] against Pluribus's 38.8%. At half pot it is only 28% vs 40% (diff CI [−21.8, −2.1]). So **fold more bluff-catchers to the pros' half-pot river bets.**

**Pre-flop (100bb; context only).** The pros:
- call more from the BB vs opens (48.0% vs 41.3%);
- fold more from the SB (82.8% vs 80.0%) and flat less there (7.3% vs 12.5%);
- 3-bet more from the SB (9.9% vs 7.5%).
At 20bb the pre-flop game is close to charts, so these are not H4 targets.

---

## 3. Cross-pool check

| Stat | Pluribus pros | Pluribus | HandHQ 600/1000NL regs (all) | GG NL10–50 regs 2026 | Verdict |
|---|---|---|---|---|---|
| Fold to river bets after a checked turn (probe) | 64.1% | 44.0% | 67.5% (65.2%) | — | **universal** |
| Fold to a river delayed c-bet | 64.3% | 39.3% | 55.3% (54.0%) | — | universal, weaker in 2009 |
| Fold to a river half-pot bet | 60.9% | 39.2% | 55.8% (53.7%) | — | universal |
| Fold to a river overbet | 74.7% | 65.2% | 74.2% (71.9%) | 68–73% | **universal** |
| Fold to a river third barrel | 51.5% | 54.5% | 45.0% (44.5%) | **56.5%** | pool-specific (GG) |
| Fold to a flop c-bet < 0.4 pot | 39.5% | 31.6% | 36.1% (33.7%) | 39.3% | **universal** (all above Pluribus) |
| Fold to a flop c-bet 0.4–0.7 pot | 43.4% | 50.0% | 45.6% | 46% | universal *under*-fold vs Pluribus |
| Raise vs a flop c-bet | 10.1% (all SPR) / 4.5% (SPR ≤ 5) | 9.9% / 17.0% | 16.3% / 18.6% | 8% | pool-specific (2009 raised more) |
| Fold per player, multiway flop | 64.8% | 52.9% | 67.9% (64.0%) | — | **universal** |
| Multiway flop stab (any position) | 47.8% | 32.7% | 42.9% | — | universal |
| Flop c-bet, 3-bet pot | 62.6% | 74.4% | 65.3% | — | universal under-c-bet |
| Called river bet, bettor lost (censoring-corrected) | 37.4%* | 50%* | 33.9% (39.2%) | — | consistent (§0.5) |

\* `phase1_pluribus_targets.md` (same definition).

**Caveat.** HandHQ frequencies pool all bettors, while the pros' row uses human bettors. A 2009 bettor population sizes up more (mean flop c-bet ≈ 0.67 pot), so compare within size buckets.

---

## 4. Translation to 6-max at 20bb

The SPR split (pros, human bettors; HandHQ regs in brackets):

| Spot | SPR ≤ 5 | SPR > 5 |
|---|---|---|
| River fold, HU, all bets | 61.4% (396) vs P 53.5% (101); diff CI [−2.7, 18.6]; dv +0.05 [−0.19, 0.31] [HQ 50.9%] | 60.5% (800) vs P 48.4% (192); diff CI [4.2, 19.8]; dv +0.26 [0.14, 0.41] [HQ 61.4%] |
| River delayed c-bet fold | 65.1% (43) vs 30.0% (10) | 64.1% (195) vs 41.3% (46) |
| River probe fold | 64.3% (42) vs 57.1% (14) | 64.1% (345) vs 41.4% (70) |
| Raise vs flop c-bet | **4.5% (245) vs 17.0% (59)** [HQ 18.6%] | 11.1% vs 8.6% [HQ 15.3%] |
| Raise vs any flop bet | 6.0% (317) vs 13.6% (81); diff CI [−17.0, −1.0] | — |
| Raise vs any turn bet | 4.8% (314) vs 10.1% (69); diff CI [−14.9, 0.6] | — |
| Fold to a flop c-bet | 41.2% vs 37.3% [HQ 46.6%] | 43.2% vs 46.5% [HQ 46.0%] |

**Plausibly survives at SPR ≤ ~5** (3-bet pots at 100bb ≈ 20bb SRPs):
1. **Under-raising at low SPR (X6; flop and turn).** At 20bb most raises are jams, and the pros jam far less than Pluribus does. Elite can c-bet wider and thinner, and face fewer raises.
2. **Size-insensitive flop defence (X5).** Every pool over-folds small c-bets and under-folds big ones relative to Pluribus.
3. **Multiway per-player over-folding (X8) and over-stabbing (X9).** These are central at 6-max. They need the n-way leaves (H3).
4. **Overbet (= jam) fold rates (X4).** At 20bb a river or turn "overbet" is usually all-in, so this becomes a jam-fold rate.

**Probably shrinks at 20bb:**
- the river over-fold after a checked turn (X1–X3, X10), which is a deep-SPR effect in every pool;
- the 3-bet-pot under-c-bet, since at 20bb 3-bets are mostly jams.

**Must be re-validated on 20bb data.**
- **Every row.** The PHH set has no 20bb human play. The app's logs today: 28 hands, one client.
- **Proposed check:** once the app has ≥ 3k human hands at 20bb, refit A, C and E with `h2_lib.walk` on the app log format. A converter from `practice-table-daylog-v1` to the parse_phh record is about 50 lines.
- **Then test the same rows:**
  - fold to river probes and delayed c-bets;
  - fold vs c-bet by size;
  - raise vs c-bet;
  - multiway fold per player;
  - multiway stab.
- **Use aggregates only, and pre-register:** n ≥ 200 per row for a ±7 pp CI.

---

## 5. Proposed use in Elite (H4 inputs) and the gates

**Mechanism.** Use a **node-locked population prior** in the realtime solver:
- In the subgame, lock the opponent's response at the matching public node toward the population rate: fold, raise or stab, by line, size and SPR.
- Shrink toward Pluribus's rate with ε, then solve Elite's best response inside the restricted-Nash-response (RNR) cap.
- Leaf calibration uses the same rates for k4/n-way continuation leaves. The fold-biased continuation weight is set from the measured over-fold.

The Beta priors are in `h2_deviations.json → h4_inputs`:
- `pluribus_pros_beta = [k+1, n−k+1]`;
- `pluribus_ref` = the ε anchor;
- `handhq_reg` = the second pool.

| # | Lock / calibration | Default strength | Gate that would prove it |
|---|---|---|---|
| X1, X2 | River fold rate vs delayed c-bets and probes after a checked turn (HU) | Pros 64%, ε-shrunk toward Pluribus 39–44% | Gain vs human-model bots **fitted on HandHQ regs** (test pool ≠ fit pool), paired, in the 6-max harness (H1). LBR and elite-ref within ε. |
| X3, X4, X10 | River fold by size (half pot, overbet / jam) | Pros 61% at half pot, 75% at > 1.1 pot | Same, plus GTO Wizard HU regression unchanged |
| X5 | Flop fold vs c-bet by size (small over-folded, large under-folded) | 39.5% at < 0.4 pot, 50% at 0.7–1.1 pot | Bots fitted on Pluribus pros vs bots fitted on HandHQ, cross-tested both ways |
| X6, X7 | Raise rate vs c-bets at SPR ≤ 5 and vs river bets | 4.5% and 7.6% | 20bb harness: c-bet frequency up, and no LBR loss at 20bb |
| X8, X9 | Multiway per-player fold and multiway stab rate | 65% and 50% | Needs H3 n-way leaves; 3+-way pots in the 6-max harness |

**Order of work:**
1. **X5 and X6** first: they transfer to 20bb and are simple flop locks.
2. Then **X8 and X9** with H3.
3. Then **X1–X4** behind an SPR > 5 guard (deep tables, tournaments early).

---

## 6. Caveats
- **Opponent pool.**
  - These are 13 pros in 2019, playing a bot they knew was a bot, at 100bb.
  - Pluribus is "near-equilibrium" only in an abstracted, 100bb sense, and it is not a best response to the pros.
  - Its cells are small: often n = 40–100 in the reference column.
- **EV estimates.**
  - The river EV (R) relies on pooling percentiles across boards. It is calibrated against the exact counterfactual, but the absolute losses remain optimistic.
  - Flop and turn EV (B) is proxy-biased; its sign even contradicts the frequencies.
  - The margins (C) assume a zero-equity bluff and that the bettor's line and size are given.
- **Multiple comparisons.** Several hundred classes were tabulated. The top rows were chosen with CI exclusion of 0 *and* agreement across pros and pools, but a few marginal rows may still be noise. These include X5's raw CI, X4, and the 4/5-pro rows. Treat the per-row CIs as unadjusted.
- **What would sharpen this.** A solver validation sample of about 300 river HU spots with jsc and modest iterations would check R's sign and magnitude. It needs range models, so it is not done here.
- **Licences and data handling.**
  - PHH data are CC BY 4.0 / MIT (credited in `sources.md`).
  - No hands or ids leave `sim/data/` (gitignored).
  - No AGPL or unlicensed code was used.

---

*Hand-history statistics derived from: J. Kim, A Dataset of Poker Hand Histories, Zenodo, 2025, doi:10.5281/zenodo.17136841 (CC BY 4.0). Pluribus hands originally from N. Brown and T. Sandholm, "Superhuman AI for multiplayer poker," Science 365(6456), 2019 (supplementary materials). HandHQ hands: anonymised July 2009 online logs.*
