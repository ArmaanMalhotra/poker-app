# Roadmap v2: a bot that beats the best human players (2026-11-27)

This replaces the ordering of `roadmap-world-class.md` (M0–M7). Those milestones still exist, but they are re-ranked around the user's thesis:

> Play very strong theory (GTO-Wizard-like) as the floor. On top of that, model each human's deviations from equilibrium and exploit them, and exploit the dynamics that even the best humans misread. Lean *slightly* toward psychology, never so far that the bot itself becomes exploitable.

**Target format:** about 6 players at 20bb. The neighbourhood must also work: 4–7 players, 15–40bb effective, cash tables and tournaments with antes and ICM. Heads-up deep play against GTO bots remains a **regression check** on the theory floor, not the goal.

---

## 1. Where we actually stand for this goal (honest)

| Pillar | Status | Evidence |
|---|---|---|
| Theory, HU 200bb | About Slumbot level, 15 bb/100 behind the best | GTO Wizard AI −15.0 ± 7.8 bb/100 (6.8k hands, server AIVAT). About 4.5 bb/100 of known bugs are being fixed (pfx deep jams, deep postflop jams). |
| Theory, HU 20bb | Solid, improving | Blueprint leaves +5.1 ± 1.8 vs elite-ref (shipped). |
| **Theory, 6-max 20bb** | **Unmeasured against anything strong; weakest link** | vs Advanced tier only +5.0 ± 8.0 (n.s.). 4+-way pots fall back to the heuristic brain (≈7% of decisions at 6+ seats). No 10-max chart. Blueprint leaves are HU only. |
| Per-player deviation model | Preflop on (but buggy at deep stacks); postflop built and shipped **off** | p2 lost −43 vs station (baseline-shift bug). The p3 locks were safe, but no significant gain was shown. |
| Population model of humans | Priors fitted (HandHQ 2009 + 2026 cross-check), not yet used to solve | `research/phase2_priors.md` |
| Psychology signals | Tilt read (precision 0.72); timing-leak-free bet timing | `research/elite_psychology.md` |
| **Evidence vs humans** | **None** | No human sessions yet. The app logs anonymous hands (Netlify Blobs, `sim/collect_logs.py`). |

**Takeaway:** we have been optimising the format we can benchmark (HU), not the format we care about. The two biggest gaps for the thesis are (a) multiway theory at 20bb and (b) *any* measurement against humans or human-like opponents.

A reality check on 20bb:
- Strong humans play 20bb preflop close to solver charts (push/fold and 3-bet/jam tables are well studied). Their edge-giving mistakes are **postflop, multiway and psychological**, which is where we should spend effort.
- Edges at 20bb are small in bb/100 and variance is high, so proof needs thousands of hands plus variance reduction (§5).

---

## 2. The three pillars, mapped to the thesis

### Pillar A: Theory floor ("play like GTO Wizard"), in the target format
1. **Finish the current fixes** (in progress): bench-fixes (deep jams, BB open-size blindness, donk-lead diagnosis) and leak-fold (BB over-folding). Fix 3 and leak-fold also apply at 20bb.
2. **Multiway 20bb blueprint (the old M6, now the top compute item).**
   - Train a 3-way postflop blueprint at 20bb, small at low SPR, with blueprint leaves for 3-way solves.
   - Replace the brain.js fallback in 4+-way pots with a depth-limited n-way solve using population-calibrated leaves.
   - **Use the compute freed by pausing the 200bb HU blueprint.** Scoping run first: tree size, RAM and nights.
3. **Tournament/ICM layer.** Swap chip-EV for ICM-EV at terminal and leaf values in tournament mode. Humans misjudge ICM pressure, which is both a theory gain and an exploit surface (B2).

### Pillar B: Psychology, two layers
**B1. Per-player deviation map: "where does this human deviate from equilibrium?"**
- For each opponent, keep a Bayesian estimate of their frequencies in abstract spots: fold to c-bet by size, turn and river barrel folds, raise and lead rates, value/bluff composition at showdown, sizing-vs-strength.
- The prior comes from the population (B2), updated per hand. Shrinkage means we only move when the evidence is real.
- Response: solve a **bounded best response**, a restricted-Nash-response / data-biased response (Johanson 2008/09), with the weight capped by a pre-registered ε of extra exploitability. This is the user's "slightly weighted towards psychology", made precise: the bot can only drift ε from equilibrium, and only toward provable deviations.
- Fixes p2's failure: recompute the baseline against the current belief, so the comparison does not shift under it. Also add safe-exploitation loss control: only risk banked winnings (Ganzfried–Sandholm 2015).
- Fast adaptation: a portfolio of pre-solved responses to player clusters (nit/TAG/LAG/station/maniac/over-folder) with a Bayesian bandit selector (old M5), so it adapts within hundreds of hands.

**B2. What the *best* humans systematically misread.** Build it from data, then test it; don't assert it.
- **Elite-human deviation study (new, cheap, high value).** The PHH **Pluribus games** are 10k hands of 13 elite pros, 6-max, every hole card known.
  - Re-solve each human decision with Elite's solver and measure the EV lost per spot class.
  - That ranks where *world-class* players leak against near-equilibrium play: by street, line, size, multiway vs HU, and board texture.
  - Repeat on HandHQ 2009 600/1000NL regulars (showdown-known only, censoring-aware) and the 2026 GG regs report.
  - **Output: a ranked list of population exploits with EV estimates.** That list is the target for B1's population prior and A's leaf calibration.
  - Caveat: 100bb and 2019. We re-validate at 20bb on app players.
- Known hypotheses to test there (from `phase2_priors.md` §4 and the literature), not yet confirmed at 20bb:
  - modern pools over-fold to river barrels (56.5% vs a third barrel) and to overbets (68–73%);
  - c-bet less, and under-raise c-bets (8%);
  - under-bluff in multiway pots;
  - mis-weight ICM.
- **Game-dynamics signals** (public information only; all within the no-cheating rule): timing tells, tilt after big losses (have), sizing tells (size-vs-strength per player), image after a shown bluff, session length and fatigue, and behaviour changes when short or deep.
  - Each signal ships only if it raises the B1 model's predictive likelihood on held-out human hands **and** passes the exploitation gates.

### Pillar C: Measurement that ties back to humans (this decides everything)
1. **Target-format harness.** Duplicate 6-max 20bb with seat rotation and AIVAT-lite from Elite's side (chance correction, plus action correction for Elite's own known strategy) to cut variance.
2. **Human-model opponents (offline only; ship aggregates, never raw hands).**
   - Bots whose spot frequencies and sizing/strength mappings are fitted to the Pluribus pros, HandHQ high regs and app players.
   - **Train-on-one, test-on-another:** fit exploits against pool A, evaluate against bots fitted to pool B, so we don't exploit our own model.
   - These are a dev proxy, weaker than real humans.
3. **Theory regression checks:** GTO Wizard HU (weekly budget ≈ 25k hands), LBR and elite-ref. Exploitation may not degrade them beyond ε.
4. **Humans: the only real test.**
   - **Blind A/B:** the user, and later invited players, play Elite tables where Elite is secretly either pure-theory or theory+psychology. The thesis is confirmed only if theory+psychology wins significantly more against humans.
   - **Proof package before sharing widely:**
     - (i) GTO Wizard dashboard result (independent, theory floor);
     - (ii) the human A/B result;
     - (iii) aggregate win rate vs all app humans with CIs.

---

## 3. Re-ordered milestones

| # | Milestone | Why now | Rough cost | Gate |
|---|---|---|---|---|
| H0 | Finish bench-fixes + leak-fold (running) | Known bugs, cheap, partly 20bb-relevant | Hours | Paired vs elite-ref ≥ 0 at 20/100/200bb; LBR not worse; GTO Wizard block shows the gain |
| H1 | 6-max 20bb measurement harness + human-model bots | Without it we can't steer toward the goal | 1–2 days | Variance per 1k deals known; bots reproduce their pool's stats on held-out hands |
| H2 | Elite-human deviation study (Pluribus + HandHQ high) | Cheapest way to learn what the best humans get wrong | 1–2 days, light CPU | Ranked exploit list with EV ± CI |
| H3 | Multiway 20bb blueprint + n-way leaves; ICM layer | Weakest theory link in the target format | Scoping run, then nights (**ask**) | 6-max vs Advanced and vs human-model bots ≥ +5 significant; HU unchanged |
| H4 | Population-prior bounded response (RNR, ε-capped) as default vs unknown humans | First "psychology-weighted" default | 2–3 days + offline solves | Gain vs held-out human-model bots; LBR ≤ elite-ref + ε |
| H5 | Per-player adaptation: fixed p2 + cluster portfolio + safe loss control | Exploit each individual | 3–5 days | On−off gain on ≥ 3 archetypes; 80% of the gain by hand 300; safety gates |
| H6 | Psychology signals (timing, tilt, sizing tells, image, fatigue) | The thesis's distinctive layer | Per signal | Held-out likelihood gain + exploitation gain, no safety loss |
| H7 | Human trials: blind A/B with the user → invited strong players → proof package | The only real test of the thesis | Weeks of play | Theory+psych beats theory-only vs humans, significant |

**Deprioritised:**
- the 200bb HU blueprint (paused; resume only if HU deep play becomes a goal again);
- further leaf-tweak work;
- Slumbot beyond the current run.

GTO Wizard stays as a periodic theory check.

---

## 4. Risks
- **Human data at 20bb is scarce** (PHH is 100bb). Use stack-depth-normalised features, and the app's own human hands as they accumulate.
- **Model-of-human bots are not humans.** We may tune toward artefacts. The defences are pool cross-validation and the human A/B.
- **Exploitation opens holes.** Every exploit is ε-capped and must pass LBR, counter-exploiter and GTO Wizard regression checks.
- **Small edges and big variance.** Pre-register sample sizes, and use duplicate + AIVAT-lite.
- **"Best players in the world" needs access to them.** A realistic sequence: beat the user, then strong app players and invited regs, then seek stronger opposition with the proof package.
