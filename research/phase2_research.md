# Phase 2 research: psychology and safe exploitation for the Elite tier

Compiled 2026-11-23. This is research only; no code was changed. It builds on `elite-diagnosis.md` (especially "Limped-pot leak" and P5), `elite_psychology.md`, `elite_ai_techniques.md` §6, `phase2_priors.md` and `phase1_notes_repos.md`. New sources are added to `sources.md` §8.

**Evidence tags.**
- **[paper]**: the number comes from the cited paper. I read the PDF text for Ganzfried & Sandholm 2011 and 2015, Johanson et al. 2008, Johanson & Bowling 2009, Bard et al. 2013, Southey et al. 2005, Li & Miikkulainen 2017, Jacob et al. 2022 and Eil & Lien.
- **[calc]**: I computed it here, with the app's own equity tables (`sim`-style jsc script, §5.1) or in closed form.
- **[pop]**: population data, either from `population_priors.json` or from vendor reports.
- **[est.]**: my engineering estimate.

---

## 0. Summary: why Elite barely exploits today, and the plan

### 0.1 Why the exploit layer is idle (from reading `elite.js` and `opponentModel.js`)

1. **The safe re-solve gadget undoes the model.**
   - With `SEARCH.safe = 'all'`, every opponent bet or raise is re-solved with the Resolve gadget over the opponent's *prior* range, using blueprint alt values.
   - The gadget lets the opponent's entering range be chosen adversarially. So a modelled under-bluffer and a modelled over-bluffer both get treated as "worst-case value-heavy".
   - This is the same mechanism the limped-pot investigation found: the gadget's fold rate is 0.58–0.65, against 0.38–0.50 if the opponent's real wide range is let in.
2. **Theory says that, at a bluff-catching node, robust-response methods change nothing until the lock is nearly total** ([calc], §2.3).
   - In a restricted-Nash response with p < 1, the free part of the opponent fills the bluff gap.
   - So the counter-strategy's calling frequency stays exactly at the equilibrium value.
   - Knife-edge (indifference) nodes need an ε-safe best response, i.e. a node-lock with a budget, not an RNR mix.
3. **River bluff composition is learned only from showdowns, with a flat prior strength K = 22.**
   - The `riverBluff` stat needs about 20+ shown river bets to move halfway. That is several hundred hands.
   - The frequency of river bets, which is observed every time, is never compared with Elite's own equilibrium frequency.
4. **`foldShift` is a single number.**
   - It pools fold-vs-bet across all streets and sizes, and measures it against a population constant (0.42) rather than against the equilibrium fold rate at that node.
   - Its confidence counts every bet faced.
   - `exploitAlpha` ramps on *hands* (n/(n+60)), not on opportunities at the node, and is capped at 0.40–0.45.
5. **The bench resets models every 25–100 hands** (diagnosis, "Bench caveats"), so none of this could show up anyway.

### 0.2 Top recommendations, in priority order

| # | What | Where | Expected gain | Evidence |
|---|---|---|---|---|
| 0 | A long-memory exploitation bench (500–2,000 hands per opponent, models kept), plus a "stabber" scripted bot and an adaptive counter-exploiter | `sim/bench` | enables everything else | diagnosis §4 |
| 1 | A per-opponent **public-node frequency model** (PRT-lite), with Dirichlet/Beta shrinkage toward **Elite's own equilibrium frequency at that node** (DBBR), backed off to archetype and population priors | `opponentModel.js` (new `NodeStats`) | prerequisite | DBBR [paper], ASHE [paper], Bayes' Bluff [paper] |
| 2 | **Belief tilt from frequencies:** turn node frequencies plus showdown composition into per-hand likelihoods (two-parameter odds tilt, value vs bluff region) | `elite.js` `postAct` / `handBeliefs` | +5–10 bb/100 vs the 85% stabber; +2–6 vs river over- and under-bluffers at 20bb, more at 100bb | diagnosis "Limped-pot leak" reference solves; §3.2 [calc] |
| 3 | A **confidence-weighted gadget (DBR at the gadget):** with weight p_I the entering range is the model posterior, with 1 − p_I it is the free worst case | `solver.js` gadget + `elite.js` `solveFor` | releases items 2 and 4 | Johanson & Bowling 2009 [paper]; limp diag |
| 4 | **Node locks with an exploitation budget** (RWYWE "gifts", ε-safe best response), not RNR mixing, at indifference nodes (bluff-catch, bluff frequency) | `solver.js` lock generalised; budget in `elite.js` store | caps the loss vs an adaptive human at about 0 while keeping most of the gain | Ganzfried & Sandholm 2015 [paper] |
| 5 | **20bb preflop exploits first:** call-off vs jammers (exists), steal/iso width and size vs over-folders and limpers, jam-over-limp | `exploitPreflop`, `chartCallOff`, `raiseSize` | up to +40 bb/100 vs a jam-any-two opponent, +20 vs a blind that calls 8% (HU push/fold) | §5.1 [calc] |
| 6 | **KL-regularised (piKL-style) exploitation** for smooth, human-plausible leaning instead of bang-bang switches | postflop and preflop final policy | feel and robustness; small EV cost | Jacob et al. 2022 [paper] |
| 7 | **Sizing-tell and timing models** learned per player as likelihood ratios with neutral priors; tilt only as a change-point accelerator | `opponentModel.js`, `afterHand` | large vs Beginner bots (which leak by design), small vs humans | §4; Eil & Lien [paper] |
| 8 | Optional: a **bandit over exploitation strengths** (Exp3/Exp4 over p_max ∈ {0, 0.35, 0.7}) with AIVAT rewards | `elite.js` store | +20–65% over a static counter-strategy in the limit-HE literature | Bard et al. 2013 [paper] |

---

## 1. Opponent modelling with 50–500 hands

### 1.1 What the literature says

**Bayes' Bluff (Southey et al. 2005) [paper]**
- Bayesian best response (BBR), MAP and Thompson's response, each against a posterior over opponent strategies.
- **Leduc** (independent Dirichlet(2,2,2) prior per infoset): against opponents drawn from the prior, "MAP and Thompson's converge within the first ten hands". The frequentist Vexbot "is clearly behind".
- **Texas hold'em**, 200-hand trials, with an expert 10-parameter "informed prior" (raise thresholds r0/r1, bluff fraction b, fold fraction f, trap t): Thompson ≈ Frequentist. Only "a small advantage to Thompson's late in the run".
- The authors' conclusion: "priors encoding strong correlations between many information sets are required to gain a substantial advantage over the Frequentist approach."
- **Lesson:** per-infoset independent priors don't learn fast enough in hold'em. The prior has to tie infosets together (archetypes or low-dimensional style parameters), and that is what wins at 200 hands.

**DBBR (Ganzfried & Sandholm 2011, AAMAS) [paper]**
- Count the opponent's actions at **public history sets**, which are fully observed even when hands are folded.
- Prior: a Dirichlet centred on the *precomputed equilibrium's* action probabilities with N_prior = 5 fictitious observations.
- Formula: `α_{n,a} = (p*_{n,a}·N_prior + c_{n,a}) / (N_prior + Σ_a' c_{n,a'})`.
- Then infer the opponent's per-bucket strategy by **shifting weight away from the equilibrium**:
  - L1 or L2 projection, or a greedy "weight-shifting" (WS) rule that adds or removes the action for buckets in the order of the equilibrium's propensity.
  - Then best-respond.
- Results in limit hold'em (small bets per hand), against the equilibrium GS5 under the same conditions:

  | Opponent | GS5 | DBBR-WS |
  |---|---|---|
  | AlwaysCall | 0.582 | 0.930 |
  | AlwaysRaise | 0.791 | 1.391 |
  | GUS2 | 0.636 | 0.807 |
  | Dr. Sahbak | 0.665 | 1.156 |

- DBBR ran equilibrium for 1,000 hands, then re-modelled every 50.
- **Caveat seen in the paper:** against AlwaysRaise and GUS2 the win rate *dropped for several hundred hands* after switching on. The equilibrium had rarely visited some sequences, so the model was wrong there (the "unexplored region" pitfall).
- No safety guarantee.

**ASHE (Li & Miikkulainen 2017 workshop; GECCO 2018) [paper]**
- **Pattern Recognition Trees (PRT):** one tree per position, with nodes keyed by the betting sequence. Opponent bets are bucketed by pot fraction (0–.125, –.375, –.75, –1.25, –2, –4, > 4), and nodes ignore board cards.
- Each node stores **visit frequency f, average showdown strength s̄, showdown count c_sd and fold count c_of** along the path.
- These features feed LSTM estimators of showdown win rate and opponent fold rate.
- Evolved agents "tied statistically with Slumbot" while exploiting weak opponents "far more effectively".
- On a strategy-switching opponent, ASHE converged to a near-static counter after "a few hundreds of hands".
- **Lesson:** cheap per-sequence node stats (frequency, fold count, showdown strength by size bucket) are the right data structure. The neural part isn't needed if the solver consumes the stats.

**Bayesian opponent exploitation (Ganzfried & Sun 2018) [paper]**
- With imperfect information (folded hands unseen), the posterior over the opponent's per-type strategy is **not Dirichlet any more**; it is a mixture.
- So naive "HUD counts per hand class" are biased.
- **Lesson:** count *public* action frequencies, which are fully observed, and infer the hand composition through the equilibrium's ranking (DBBR). Use showdowns only as a second, biased signal.

**Frequentist vs Bayesian, in practice**
- A frequentist estimate k/n has no answer at n = 0 and is wild at n < 10.
- DBBR's N_prior = 5 and our Beta fits are both "Bayesian shrinkage". They differ only in *where* the prior is centred: on the equilibrium (DBBR) or on the population (HUD).
- **Recommendation: centre on the population/archetype posterior for preflop and HUD-level stats, and on Elite's equilibrium frequency for fine postflop nodes.**
  - Elite's equilibrium is a better guess than the population for an unseen node in a specific line.
  - It also makes the "deviation" exactly what the solver needs.

### 1.2 Prior strengths: use the fitted ones, not K = 22 everywhere

`population_priors.json` (low pool) gives each stat's between-player Beta. The prior strength a+b is the number of opportunities after which the data and the prior carry equal weight [pop]:

| Stat | a+b | Population mean | Between-player sd | Posterior sd at n = 10 / 30 / 100 opps |
|---|---|---|---|---|
| VPIP | 11.0 | .316 | .134 | .099 / .072 / .044 |
| PFR | 24.3 | .132 | .067 | .057 / .046 / .030 |
| Open-limp | **2.4** (U-shaped) | .159 | .197 | .100 / .063 / .036 |
| Call vs open | 9.1 | .207 | .127 | .090 / .064 / .039 |
| Fold to 3-bet | 6.2 | .461 | .186 | .120 / .082 / .048 |
| Flop c-bet | 11.6 | .672 | .132 | .099 / .072 / .044 |
| Fold to flop c-bet | **37.6** | .525 | .080 | .072 / .060 / .042 |
| Fold to turn c-bet | 43.7 | .333 | .070 | .064 / .055 / .039 |
| Fold to river c-bet | 5.2 | .390 | .196 | .121 / .081 / .047 |
| River bet when checked to | 13.5 | .356 | .126 | .097 / .072 / .045 |
| River bet lost at SD (bluff share) | **4.3** | .527 | .217 | .128 / .084 / .049 |
| Fold vs river bet (any) | 37.3 | .558 | .080 | .071 / .060 / .042 |
| WTSD | 69.6 | .280 | .053 | .050 / .045 / .034 |

**Reading the table.**
- Between-player spread is *large* for preflop style (VPIP, limp, fold to 3-bet) and for river bluffing.
- It is *small* for fold-to-c-bet and WTSD.
- So preflop stats and showdown composition move off the prior within about 5–15 opportunities.
- Fold-to-flop/turn-c-bet needs about 40 before the data dominates. Below that, the population mean is the best guess anyway: an opponent 10 pp off the mean is 1.25 sd out.

**Recommendation.**
- Replace the single `K = 22` with per-stat (a, b) from the priors file.
- For the **app's bots** rather than humans, refit the same Beta/cluster pipeline on bench logs of the Beginner/Intermediate archetypes. 2009 humans aren't the app's bots: the app's Beginner open-limp, sizeTell 0.4–0.85 and so on are far outside the 2009 pool.
- Keep two prior sets, `human` (2009/2026 blend per `phase2_priors.md` §4.4) and `bots` (refit), and mix them 50/50 for an unknown seat.
  - Elite may not know an opponent's tier (integrity rule 3), so the mixture weight must be *learned from behaviour*, through the archetype posterior below.

### 1.3 Archetype mixture as the correlated prior (Southey's lesson)

```
clusters k = 1..K (≈5 human + ≈8 bot archetypes, refit from bench logs), weight w_k, per-stat Beta(a_ks, b_ks)
robust stats S = {VPIP, PFR, limp, call-open, fold-to-3bet, flop bet-first-in, fold-to-flop-cbet, WTSD}
log P(k | data) = log w_k + Σ_{s∈S} log BetaBinom(x_s; n_s, a_ks, b_ks) + const        (exact, cheap)
predictive prior for ANY stat t (including rare river stats):
   m_t = Σ_k P(k|data) · a_kt/(a_kt+b_kt),   strength A_t = Σ_k P(k|data) · (a_kt+b_kt)   (moment-matched Beta)
```

- **Effect:** a player who limps 40% after 25 hands is almost surely in the station/fish cluster.
  - Their *river* priors (bluff share, fold vs river bet) jump to that cluster's values before a single river observation.
  - This is the cross-infoset correlation Southey et al. say is needed.
- **Speed:** with the 2009 clusters, VPIP−PFR and limp separate clusters within about 30–50 hands (`phase2_priors.md` §3.2).
- Add a **temperature** τ = 1.5 on the log-likelihoods (divide by τ). Cluster models are misspecified and over-confident; a flatter posterior hedges that. [est.]
- **Shrinkage formula used everywhere:** posterior mean = (x + A_t·m_t)/(n + A_t).

### 1.4 PRT-lite: per-opponent public node statistics

Key each node by public information only:

```
key = street | role (PFA, caller, limper, none) | IP/OOP | facing (none, bet bucket) | nBetsThisStreet | potType (SRP, limped, 3bp)
bet buckets (pot fraction): <0.4, 0.4–0.7, 0.7–1.0, 1.0–1.6, >1.6/all-in   (match fold_vs_bet_by_size)
counts: c[a] for a ∈ {fold, check/call, bet/raise per size bucket}; plus per node:
        showdown count, mean shown strength percentile, # shown bluffs (made < 0.45) — ASHE node stats
```

**Prior per node (hierarchical backoff, DBBR-style):**
```
p_eq[a]   = Elite's equilibrium frequency of a at this node (range-weighted, from the observation solve it already runs
            for preAct; store an EWMA of it per key so nodes the bot hasn't solved this hand still have one)
p_par[a]  = posterior mean at the parent key (drop potType, then nBets, then IP/OOP) or the archetype stat m_t
centre    = 0.5·p_eq + 0.5·p_par      (equilibrium + population, the two DBBR/HUD anchors)
α[a]      = (N0·centre[a] + c[a]) / (N0 + n),   N0 = 6 for leaf keys, A_t for the parent stat
```

- N0 = 6 matches DBBR's 5 and our fold-to-3-bet and river strengths.
- About 30–40 keys cover 90% of heads-up postflop decisions at 20bb [est.]. Storage is trivial.
- **Decay:** multiply counts by 0.995 per hand, a memory of about 200 hands, for stationarity. Use faster decay after a change-point (§4.3).
- **Integrity:** these are per-bot stores, as in Stage 1, and use public actions only.

### 1.5 Which stats matter most for profit, and how fast they converge

Profit per 100 hands ≈ Σ over spots of (opportunities per 100) × (EV per opportunity per unit deviation) × (typical deviation). Heads-up 20bb against one novice, ranked by this product:

| Rank | Stat → exploit | Opportunities per 100 hands (HU 20bb) [est.] | EV per opportunity at a typical deviation | Opportunities to act on it (posterior moves ≥ 1 sd) |
|---|---|---|---|---|
| 1 | **Jam/call-off frequencies preflop** (jam width, call-vs-jam) | 15–40 | up to 0.4–0.8 bb per hand (§5.1) | 10–20 |
| 2 | **VPIP−PFR / limp** → iso width and size, BB vs limp | 50 | 0.1–0.3 bb | 10–15 |
| 3 | **Flop stab and c-bet frequency** (limped pots, BB checks) → defend wider / float | 20–30 | 0.1–0.3 bb (the `Oc Ek` −19 bb/100) | 15–25 (frequency is observed every time) |
| 4 | **Fold to flop/turn bet by size** → bluff frequency and size | 15–25 | 0.05–0.2 pot per bet | 30–40 (weak prior separation) |
| 5 | **River bet frequency + bluff share** → bluff-catch or fold | 5–10 | 0.08–0.6 pot per instance (§3.2) | frequency 15; composition 4–6 showdowns |
| 6 | **Size→strength correlation** | 3–8 shown bets | very large vs Beginner bots (sizeTell 0.4–0.85) | 3–5 shown pairs (prior z ~ N(0.15, 0.29²)) |
| 7 | Timing | every action | weak for humans; strong vs the app's Beginners (timingTell 0.65) | 20+ actions for a baseline |

So at 20bb, rank 1–3 are where the money is. River-composition exploits are rare per hand but large per instance, and they matter more at 100bb (§5).

---

## 2. Safe exploitation: which method, where

### 2.1 Evidence

**RNR (Johanson, Zinkevich & Bowling 2008) [paper]**
- The exploitation-vs-exploitability curves are "highly concave": dramatic reductions in exploitability for a small loss of exploitation.
- With p chosen so that the response is exploitable by at most about 100 mb/h, the RNR strategies won almost everywhere in the cross-table.
  - Example: RNR-A80 beats A80 by 293 mb/h; the equilibrium CFR5 beats it by 41.
  - Each lost only 11–45 mb/h against the equilibrium CFR5.
- **Failure mode:** with little data, RNR "did not exploit the opponent but in fact performed worse than a Nash equilibrium".

**DBR (Johanson & Bowling 2009) [paper]**
- Per-infoset confidence P_conf(I) replaces the global p.
- The tested confidence functions:
  - 1-Step (P_max if n_I ≥ 1), which overfits;
  - 10-Step;
  - **0–10 Linear: P_max·min(1, n_I/10)**;
  - **s-Curve: P_max·n_I/(s + n_I)** with s = 1.
- With 0–10 Linear, DBR "do[es] not overfit the opponent model, even at the last datapoint where Pmax is set to 1".
- It "perform[s] well regardless of the quantity of observations" (100 to 1M games).
- **Unobserved infosets default to a worst-case opponent, not to a default policy.** That is exactly a gadget-like "free" part.

**Online implicit modelling (Bard et al. 2013) [paper]**
- A portfolio of DBR responses, each exploitable for about 100 mbb/h, chosen online with Exp4 (η = 0.025, 2% minimum probability) on importance-sampled, variance-reduced utility estimates. Matches were 3,000 hands.
- Against the mimics: small portfolio 732.5 mbb/h, equilibrium 368.7, best single response 606.3.
- Against the whole 2010 field: about 65% above the equilibrium (292.9 vs 174.3).
- **The small portfolio (4) beat the big one (13).** There is a learning cost to extra arms.
- UCB on one arm at a time can't do off-policy estimation and was noisier.

**Safe opponent exploitation (Ganzfried & Sandholm 2015) [paper]**
- Exploitation is possible without losing worst-case value only through **gifts** (opponent strategies that aren't a best response to some equilibrium).
- **RWYW** (risk the realised winnings) is *not* safe, because it confuses luck with gifts.
- **RWYWE** is safe: k_{t+1} = k_t + u(π_t, a_{−i}^t) − v*, with expectation over *our* randomisation, and play the most exploitative strategy in SAFE(k_t).
- **Imperfect information (Algorithm 6):** compute k with τ = the opponent's best response to π_t *constrained to the observed actions* and the observed private cards. This means assuming a nemesis wherever we didn't see.
- Kuhn poker, 40,000 opponents × 1,000 hands, $/hand (game value −0.0556):

  | Opponent | RWYWE | BEFFE | Best equilibrium | Full best response |
  |---|---|---|---|---|
  | Random | 0.364 | 0.200 | 0.145 | 0.470 |
  | Near-equilibrium ±0.2 | −0.0110 | −0.0131 | −0.0148 | +0.0548 |
  | Dynamic (best responds after 100 hands) | **−0.0204** | −0.0397 | −0.0352 | **−0.1209** |

- So the aggressive safe method keeps 77% of best response's gain against static weak opponents, and it never drops below the game value against an adaptive nemesis. Best response collapses there.
- Safe Policy Selection (McCracken & Bowling 2004) adds a decaying "loan" f(t) = β^t. That is safe only in the limit, but it makes early exploitation possible.

**Node-locking practice (GTO Wizard blog) [web]**
- **Adjustments show up elsewhere in the tree.** Locking UTG's flop c-bet from 74% to 31% made the BB *lead* 14%. Locking a second leak then pushed the lead to 100%.
- The solver "will usually bring their opponent into the part of the game tree where they make the biggest mistake".
- **Later streets must be locked too, or the solver assumes perfect play there.** GTO Wizard's profiles explicitly punish only current-street mistakes and call that "more robust" ("The Limits of Nodelocking"; "Profiles Explained").
- **Exploits are discontinuous at indifference.** "BTN river bluffing raised from about 27% to about 31% … alone makes BB's optimal response shift to never folding" ("Calling Down Over-Bluffed Lines").

### 2.2 The EV-vs-exploitability curve, measured on our game ([calc], HU 20bb push/fold, §5.1)

A "50% mix" is half equilibrium and half best response. Numbers are bb per hand in that seat:

| Opponent leak | Nash response | 50% mix | Best response | Exploitability: mix / BR |
|---|---|---|---|---|
| SB jams 100% (BB's EV) | +0.373 | +0.759 | +1.144 | 0.236 / 0.484 |
| SB jams 70% | +0.268 | +0.361 | +0.455 | 0.081 / 0.172 |
| BB calls 8% (SB's EV) | −0.123 | +0.076 | +0.274 | 0.345 / 0.947 |
| BB calls 50% | +0.042 | +0.099 | +0.155 | 0.016 / 0.034 |

- Mixing is *linear* in EV, because EV is linear in the strategy, but exploitability falls faster than linearly. That is the concavity RNR exploits.
- At 20bb preflop the gains are large compared with any postflop exploit, and a 50% mix costs 0.1–0.35 bb per hand of worst-case exposure.

### 2.3 Why RNR/DBR mixing fails at bluff-catching nodes, and what to do instead [calc]

Take a polarised river:
- pot P = 1, bet B;
- the bettor has value hands and air, and an equilibrium bluff share s_eq = B/(1+2B);
- the caller's equilibrium call probability for bluff-catchers is c_eq = 1/(1+B), the MDF.

Now the opponent is a 20% under-bluffer and we use RNR with weight p:
- Bettor = p·(fixed model) + (1−p)·(free best responder).
- The free part's air is plentiful. Whenever we call less than c_eq, its bluffs become profitable, so it adds bluffs until the *total* bluff share is back to s_eq.
- That is feasible for every p < 1. The restricted game's equilibrium then has us calling **exactly c_eq**, independent of p.
- The over-bluffer is asymmetric. The free part can drop bluffs only to zero, so the model's excess is compensable only while p·(model bluff share) ≤ s_eq. With a model bluff share of about 0.6 at a pot bet, the response starts calling more only once p ≳ 0.5.

So mixing gives **zero** change at an indifference node unless p ≈ 1 (or p ≳ 0.5 for over-bluffers). Elite's Resolve gadget is that free part. This explains the P5 bench result: the over-bluffer, the under-bluffer and the control all earn about +2 to +6 bb/100.

**Use instead:**
- At indifference nodes (facing a river or turn bet with a bluff-catcher; choosing whether to bluff), apply a **full node-lock** of the modelled opponent: p_I = 1 at that infoset, gated by confidence.
- Bound it with a budget. This is exactly the ε-safe best response in `SAFE(k)`.
- The lock's cost is computable: one best-response pass of the subgame against our locked strategy gives ε, the extra the opponent could win by switching to their best response.
- Keep RNR/DBR mixing for **range-composition** nodes such as stab frequency and c-bet ranges, where the free part cannot fully undo the evidence. It only controls which hands enter, and the frequency is observed.

### 2.4 Recommended design for a browser CFR bot with ranges and a gadget

**(a) The belief model is the main lever.** Feed the solver the model's ranges, built by the two-parameter tilt below. This is a lock "p = 1 on beliefs", which the solver then best-responds to.

**(b) A DBR gadget, replacing Resolve's all-or-nothing gadget.**
```
gadget player g, prior range r(h), blueprint alt(h); model posterior range m(h) (from (c)), confidence p_g
enter strategy used in CFR:  e_used(h) = p_g · 1[m(h)/r(h) high → enter] … implemented as
   e_used(h) = p_g · e_model(h) + (1 − p_g) · e_cfr(h),   e_model(h) = clamp(m(h)/(r(h)·max(m/r)), 0, 1)
regrets update only through the (1−p_g) part (as solver.locked() does for folds)
p_g = P_max · n_node/(n_node + 10)       (s-Curve, s=10 opportunities at this node key; DBR used s=1 with far more data)
```
- With p_g = 0 this is today's safe re-solve. With p_g → 1 it is the plain Bayesian re-solve on model beliefs.
- From the limp diagnosis, the flop fold rate vs a pot bet would move from 0.58–0.65 towards 0.38–0.50 as p_g rises.

**(c) Two-parameter odds tilt from frequencies plus showdowns** (DBBR weight-shifting in closed form):
```
σ_eq(a|h): equilibrium prob. that hand h takes the observed action a (observation solve, already computed in preAct)
split hands by strength into value region V (made ≥ threshold) and bluff region Bl (the rest)
tilt:  l(h) = λ_r·σ_eq(a|h) / (λ_r·σ_eq(a|h) + 1 − σ_eq(a|h)),  r = V or Bl
choose (λ_V, λ_Bl) so that
   Σ_h r(h) l(h) / Σ_h r(h)            = f_post   (posterior action frequency at this node key, §1.4)
   Σ_{h∈Bl} r l / Σ_h r l              = b_post   (posterior bluff share in that line: shown-bluff Beta, prior from archetype,
                                                     prior strength ≈ 4–6; count each showdown as 1 for the composition stat)
solve by 2-D bisection (monotone in each λ); if no showdown data, set λ_V = λ_Bl (one-parameter tilt = DBBR-WS spirit)
range update: w(h) ← w(h) · [(1−α)·σ_eq(a|h) + α·l(h)], α = DBR confidence for the key (replaces exploitAlpha by hands)
```
- **Against the 85% stabber:** f_post ≈ 0.8 vs f_eq ≈ 0.45, so λ ≫ 1 and weak hands enter, giving the wide range the reference solve needed.
- **Against an over-bluffer:** λ_Bl ≫ λ_V. **Against an under-bluffer:** λ_Bl ≪ 1.
- Keep the 1.5% uniform floor.

**(d) An exploitation budget (RWYWE with an SPS loan), per opponent seat.**
```
k_0 = 0.15·startStack (3bb at 20bb, 15bb at 100bb)       // SPS "loan" f(t); decays: loan_t = k_0·0.99^t (hands)
after each opponent action (observation solve gives per-hand action values Q(a',h) for the actor's range):
   gift_t = min_{h: w(h) ≥ 1% of max} [ max_a' Q(a',h) − Q(a_obs,h) ]      // pessimistic (Alg. 6): hand unknown
at showdown, recompute that hand's gifts with the real h (replace the pessimistic values)
after each of OUR decisions with a lock active:
   k ← k − ε_t,  ε_t = BR value of the opponent vs our locked strategy − BR value vs the unlocked strategy (one BR pass)
budget available for the next decision:  B = loan_t + max(0, k)
rule: if ε_t > min(0.25·B, 0.05·pot) halve every p_I (or the lock strength) and re-solve once; if still over, play unlocked
```
- This is the honest form of the "risk only what you've won" rule in `elite_psychology.md` §5(c). It uses expected gifts, measured against the equilibrium, not realised chips.
- Against a novice, gifts accrue fast. In Kuhn, RWYWE mostly played a full best response against random opponents. Against a solid human the budget stays near the loan.
- **Preflop gifts:** at push/fold nodes the equilibrium EV of each action is exact (§5.1 tables). Count the opponent's EV loss from jamming or calling outside the equilibrium range as gifts, which are revealed at showdown or by pessimistic bound.

**(e) Bandit over strengths (optional, P8).**
- Use Exp3 over arms P_max ∈ {0, 0.35, 0.7}, with AIVAT-lite per-hand rewards, η = 0.025 and γ = 0.02 (Bard's settings), choosing per hand.
- It needs about 1,000+ hands to separate arms at 20bb noise, so it is a slow safety net against a human who has learned to counter Elite, not a primary mechanism.
- Bard found a small portfolio beats a big one, so keep 3 arms.

**Per-archetype parameters** (replacing `exploitWeight` / `adaptHands`):

| Archetype | P_max (beliefs/gadget) | s (opps to half confidence) | Indifference-node lock gate | k_0 (× stack) | piKL λ (pot units, §6) |
|---|---|---|---|---|---|
| Machine | 0.35 | 20 | P(deviation beyond break-even) ≥ 0.95 | 0.05 | 0.25 |
| Ghost | 0.5 | 15 | ≥ 0.9 | 0.10 | 0.15 |
| Pressure | 0.6 | 12 | ≥ 0.9 | 0.15 | 0.10 |
| Showman | 0.7 | 10 | ≥ 0.85 | 0.15 | 0.10 |
| Predator | 0.9 | 6 | ≥ 0.8 | 0.25 | 0.05 |

The gate is computed from the Beta posterior. For example, call bluff-catchers less only if P(b < s*) ≥ gate, where s* = B/(1+2B).

---

## 3. How strong players exploit common recreational leaks

### 3.1 Recipes and their solver logic

| Leak | Strong-player exploit | Mechanism in Elite | Sources |
|---|---|---|---|
| **Calling station** (low fold vs bet, high WTSD) | Bet more often for thin value, at medium sizes (40–100% pot rather than 25%/150% polar), with no overbets; pure bluffs only with the very worst hands, and cut large bluffs with medium hands. Flop c-bet 83% vs 71% GTO at ¼ pot (QJ5r). Against a fully calling opponent, "TT [becomes] a value bet … 99 still … check". | Fold-shift lock < 0 per size bucket; bluff region of Elite's own range shrinks automatically through the solve | GTO Wizard *Exploiting Profiles I*; *Exploitative Dynamics*; `elite_psychology.md` §2.4 |
| **Over-folder** | Barrel and bluff more, and **size bluffs up**: break-even fold rate f* = B/(1+B) | per-size fold lock; bluff-size choice comes from the per-size fold curve (§3.2) | GTOkiller; priors file |
| **Passive player who suddenly bets or raises big** | Fold more bluff-catchers: "fold when the opponent under-bluffs, even slightly" | node-lock at the indifference node with budget (§2.3) | GTO Wizard *Calling Down…*; *How to Adjust When Villain Has No Bluffs* |
| **Maniac / over-bluffer** | Trap and bluff-catch: check strong hands more, call down lighter, don't bluff into them. Pre: play tighter opens (min-open about 10% vs about 42% GTO when both blinds are maniacs at 20bb), more jams | lock (over-bluffing → call), raise frequency up → Elite checks more (solver steers them into their mistake) | GTO Wizard *Open Shove vs Profiles*; *Exploiting Profiles III* |
| **Limper** | Iso wider; size 4–5bb + 1bb per limper deep; at ≤ 20bb use jam / 6bb / 3bb, with the size chosen by what the limp range lacks: a limp range missing 50–60% hands favours small isos, one missing 60%+ hands favours large or jam isos | `raiseSize` iso size from the limp-call vs limp-fold stat; `exploitPreflop` widens | GTO Wizard *Isolating Limpers in Short Stack HU*; general sources (§sources) |
| **Min-raiser** | Defend and 3-bet-jam wider (the price is better; min-raises are frequent and merged) | preflop: harmonic mapping already gives the price; add a min-raise-frequency stat that widens the raiser's range | priors, `leaks.js` minRaise 0.1–0.5 |
| **"Bets big only when strong"** | Fold medium hands to big bets, call or raise small bets lighter, bluff-raise small bets | size-bucket composition (§4.1) → per-bucket λ in the tilt | `phase2_priors.md` ρ +0.21 river; `leaks.js` sizeTell |
| **Tilt (spew)** | Stop bluffing, value-bet thinner, call down lighter, widen calls vs jams | change-point accelerator (§4.3); `foldShift` tilt term retained but evidence-driven | Smith et al. 2009; Eil & Lien 2014 |

**A low-stakes over-bluffing caveat.** GTO Wizard argues that the common "pool under-bluffs, so fold" advice is right for some lines (river raises, big jams) but wrong for others, such as turn probes after a check-check: about 56% of probing ranges are unmade hands in its low-stakes sample. That is the case for per-node rather than global stats.

### 3.2 Node-lock deltas, quantified [calc]

**River bluff-catching.** EV of calling with a pure bluff-catcher, in pot units, is s·(1+B) − (1−s)·B. Break-even s* = B/(1+2B).

| Bet B | GTO bluff share s* | "20% under-bluffer" (bluffs × 0.8) | EV per call | "20 pp under" (absolute) | EV per call | Over-bluffer (s = 0.5) |
|---|---|---|---|---|---|---|
| 0.5 pot | 25.0% | 21.1% | −0.079 pot | 5% | −0.43 | +0.50 |
| 1.0 pot | 33.3% | 28.6% | −0.143 pot | 13.3% | −0.60 | +0.50 |
| 1.5 pot | 37.5% | 32.4% | −0.15 pot | 17.5% | −0.69 | +0.63 |

**Node-lock answer to "how much to change".**
- The best response is bang-bang: fold **all** pure bluff-catchers against any under-bluffer, and call all of them against any over-bluffer.
- The frequency change is the bluff-catcher share q of the calling range. Elite's call rate falls from c_eq = 1/(1+B) to c_eq·(1−q).
- With q ≈ 0.5 and B = pot, Elite's fold rate goes from 50% to about 75%, gaining about 0.5·0.5·0.143 ≈ **0.036 pot per river bet faced** against the relative 20% under-bluffer, and 0.15 pot against the absolute one.
- That is why only the size of the deviation, not its direction, needs high confidence: a gate of P(s < s*) ≥ 0.8–0.95.
- Since the bang-bang response is maximally exploitable (a counter-exploiter then bluffs all air for +c·B per bet), the budget in §2.4(d) is what keeps it safe. For partial confidence use the piKL form (§6), which gives a smooth fold probability for the bluff-catcher bucket: `P(fold) = σ_eq(fold)·exp(−EV_call/λ)/Z`.

**Elite's own river bluff vs the pool's fold curve.** Bluff EV = f·1 − (1−f)·B:

| Size | 2009 low-stakes f (river) | Bluff EV | 2026 GG NL100–200 regs f (third barrel) | Bluff EV |
|---|---|---|---|---|
| 0.33 | .388 | +0.186 | — | — |
| 0.5–0.55 | .562 | +0.321 | .547 (50%) | +0.32 |
| 0.85–1.0 | .668 | +0.386 | .578 (100%) | +0.156 |
| 1.5–1.75 | .772 | +0.430 | .706 (175%) | +0.191 |

- These are pooled fold rates against *all* bets, not just bluffs. They are the over-folding signal, not the exact best response.
- 2009 recreational players fold most to big bets, which favours big bluffs. Modern regs fold most per unit risk to half-pot bets, which matches GTOkiller's "+32bb" for 50%.
- Elite should learn **the per-opponent curve f(B)**: three size buckets, each with a Beta prior from the table. Bluff sizes then come from max_B [f(B) − (1−f(B))·B] inside the solver, through per-bucket fold locks.

### 3.3 The limped-pot over-fold (the 85% stabber)

- **Diagnosis:** Elite checks the BB 88% and folds 59% to a flop pot bet and 64% to a turn bet, where LBR bets 85–86% of the time. The `Oc Ek` line costs −19 bb/100. With the full entering range the best response folds 0.38–0.50.
- **Fix with the machinery above:**
  1. Node key `flop|limper|IP|none|0|limped`. The stab frequency is observed every time the BB checks. After 10 observations at 85%, the posterior with N0 = 6 centred near 0.45 (Elite's equilibrium stab frequency there is a guess [est.]; read the real value from the observation solve) is (6·0.45 + 8.5)/16 = 0.70.
  2. The tilt (§2.4c) widens the betting range.
  3. The DBR gadget with p_g = 0.9·10/20 = 0.45 (Predator) lets half the gadget's worst case go.
  4. Preflop, the frequency model should also make the **BB raise more vs a 100% limper** (diagnosis next step 1). Use `exploitPreflop` with the limp stat: an uncapped limp range has more trash, so raise for value with the top 25–35% and iso-jam at ≤ 15bb.
- **Expected effect:** recover half to two-thirds of the −19, i.e. **+8 to +12 bb/100** against LBR-style stabbers [est.]. The Beginner fish and station open-limp at 0.7–0.75 and donk at 0.25–0.35, so the same machinery pays against them.

---

## 4. Behavioural signals

### 4.1 Sizing tells (strong, learnable, fair)

- **Population:** recreational 2009 players size up with strength. Spearman ρ = +0.09 / +0.13 / +0.21 on flop / turn / river; the per-player Fisher-z prior is N(0.15, 0.29²). Regs and Pluribus are about 0 (`phase2_priors.md`).
- **App bots:** Beginner `sizeTell` 0.4–0.85 (big = strong; `reverseTell` flips it); Intermediate 0.15–0.3 on postflop raises. This is the most exploitable signal in the app.
- **Model:** for each (street, size bucket), use the ASHE node stat "mean shown strength percentile", plus a per-player correlation z.
  - Update z by Bayesian linear regression of shown strength on log(size/pot).
  - Prior N(0.15, 0.29²) for humans, N(0.3, 0.3²) for the bot pool; refit from the bench.
  - In the tilt (§2.4c), λ_V/λ_Bl become functions of the bucket: `log(λ_V/λ_Bl)(bucket) = κ·ẑ·(log size − mean log size)`, with κ fitted on the bench and ẑ the posterior mean shrunk by its variance.
  - **Caveat:** showdowns are biased toward called bets, so hands are over-represented when they were called. Use the composition only relatively, as `phase2_priors.md` warns.

### 4.2 Timing tells (weak for humans, strong for the app's bots)

- **Evidence.** I found no peer-reviewed study that measures online timing tells' reliability.
  - Practitioner sources agree on three points: timing reflects **decision difficulty, not strength**; it must be read **against the player's own baseline**; and multi-tabling and auto-action boxes confound it.
  - One widely circulated fold-rate statistic was retracted by its own publisher (Poker Academy) because its sample couldn't be traced.
  - Live-poker science says experts leak through *motor* cues, not faces (Slepian et al. 2013). The closest online analogue is decision time, but it hasn't been validated.
  - The Pluribus pros were told not to read its 1–33 s search times.
- **App facts:**
  - The human's `thinkMs` and pre-action box are logged (`ui.js` → `game.apply(…, {thinkMs, pre})`), but they are **UI-only**: no bot model sees them.
  - Bots' think times are drawn in `timing.js`, and Beginners leak deliberately: fast check/folds with eq < 0.3 "pre-clicked" at 700–1,400 ms with p = 0.35·tell, Hollywood tanks, snap-calls with draws.
- **Integrity rule:** observers may use the *elapsed time* of an action, which any online opponent sees. They may **not** use which pre-action box was ticked; an instant check is visible, the box is not.
- **Model:** per player, z = (log t − μ_{street,action}) / σ_{street,action}, from that player's own EWMA baseline (20+ actions).
  - Bucket z into {instant (< 0.4 s or z < −1.5), fast, normal, slow (z > 1)}.
  - Learn likelihood ratios with neutral priors:
    - LR(fold-to-next-bet | instant check), as a Beta over "faced a bet after an instant check → folded", prior Beta(3, 3) centred on that player's ordinary fold rate;
    - LR(strong | slow big bet) from showdowns, prior strength 10 at LR = 1.
  - Use them as an extra multiplicative likelihood in the range update, **clamped to [0.67, 1.5] until 15 informative events, then [0.4, 2.5]**.
  - That gives "tie-breaker only" weighting for humans by default and lets real tells (the bots' 0.65 timingTell) be learned.
- **Elite's own timing** already carries no information: public-information-only lognormals.

### 4.3 Tilt detection: what the evidence supports

- **Smith, Levere & Kurtzman (2009), Full Tilt $25/$50.** Players "play less cautiously" after big losses, and the shift is larger after losses than after wins.
- **Eil & Lien (2014) [paper].** A clear break-even effect, but it is *small and fast-decaying* for experienced players:
  - after a recent $400 loss, +0.54 pp VPIP; after a recent $400 win, −0.66 pp;
  - only +0.03 / −0.10 pp if the swing happened earlier in the session;
  - only 14–28 of 100 players had significant individual coefficients.
- **Palomäki et al. (2013, 2014).**
  - Tilt is driven by perceived injustice (bad beats).
  - Experience is associated with lower loss sensitivity.
  - Anger priming lowers decision accuracy (Laakasuo et al. 2015).
  - Novices tilt more and harder.
- **Princeton senior thesis** (F. Umar 2025, ORFE, "Know When to Fold'Em").
  - Builds a **Composite Tilt Indicator** from behavioural features in public hand histories, uses it to label sequences and trains a supervised classifier with reported "strong precision and recall".
  - The abstract doesn't give the features or numbers, and I couldn't retrieve the PDF (it isn't publicly downloadable). Treat it as evidence that a behaviour-only tilt label is feasible, not as a calibrated detector.
- **Recommendation: tilt is a *non-stationarity* signal, not a strategy switch.**
  ```
  trigger (public): lost ≥ 0.5 stack in a hand, or lost an all-in as ≥ 72% favourite (bad beat) — already in afterHand
  hazard of a style change-point: h = 1/250 per hand baseline; h = 1/20 for 15 hands after a trigger
  implementation (Adams & MacKay 2007 BOCPD, truncated to 2 run-lengths for speed): keep the long-memory node stats AND a
     short window (decay 0.85/hand) for VPIP, PFR, aggression, mean log think time;
     P(changed) = posterior from Beta-binomial predictive likelihoods of the last 10 hands under short vs long
  use: blend stats  s = P(changed)·s_short + (1−P(changed))·s_long   (so exploitation follows real behaviour, faster)
  keep the existing tilt term in foldShift only when P(changed) > 0.5 AND short-window aggression > long + 0.1
  weights: fast think times count as weak evidence only (LR clamp [0.8, 1.25]) — not validated online
  ```
- Against the bench `tilter`, which is tilted 41% of the time at 20bb, this should beat a fixed tilt score, because it follows observed behaviour rather than assuming it.
- Against experienced humans it rarely fires, which is correct given Eil & Lien's effect sizes.

---

## 5. Stack depth: 20bb (default) vs 100bb

### 5.1 20bb: preflop dominates [calc]

- Method: HU push/fold at 20bb and 10bb, blinds 0.5/1, no ante, 169-class equities from `Ranges.eqVsClassWeights`, fictitious play for the equilibrium. The script is in the session scratchpad, reproducible in a minute.
- The equilibrium at 20bb: SB jams 40.3%, BB calls 21.2%. At 10bb: 58.3% / 37.3%.
- Real 20bb play also has min-raises and limps (the 5-max chart). Push/fold bounds the magnitudes.

**BB exploiting the SB's jam width (bb per BB hand):**

| SB jams | BB Nash-call EV | BB best response (call %) | Gain | bb/100 HU (×50) |
|---|---|---|---|---|
| 15% (nit) | +0.259 | +0.326 (8%) | +0.067 | +3.4 |
| 30% | +0.214 | +0.234 (14%) | +0.020 | +1.0 |
| 50% | +0.226 | +0.254 (28%) | +0.028 | +1.4 |
| 70% | +0.268 | +0.455 (38%) | +0.187 | +9.4 |
| 100% (jam-any-two) | +0.373 | +1.144 (57%) | **+0.771** | **+38.6** |

**SB exploiting the BB's call width (bb per SB hand):**

| BB calls | SB Nash-jam EV | SB best response (jam %) | Gain | bb/100 HU |
|---|---|---|---|---|
| 8% (over-folder) | −0.123 | +0.274 (100%) | **+0.397** | **+19.9** |
| 15% | −0.184 | −0.111 (90%) | +0.073 | +3.7 |
| 50% (station) | +0.042 | +0.155 (31%) | +0.113 | +5.7 |
| 80% | +0.613 | +0.775 (43%) | +0.162 | +8.1 |

**Lessons.**
1. Exploits against **too-wide jammers** and **over-folders to jams** are worth far more than any postflop river exploit.
2. Against moderate deviations, ±10 pp around the equilibrium, the gain is ≤ 2 bb/100. Elite's existing Wilson-interval gate (`chartCallOff`) is the right shape: don't act on small deviations.
3. Best responses here are extremely exploitable (0.5–0.95 bb per hand). Budgeted or partial (50%) exploitation keeps about half the gain at about a third of the exposure.

**20bb priorities:**
- (i) jam/call-off vs jammers and over-folders: exists, so extend it with gifts accounting;
- (ii) steal/open width vs blinds' fold-to-steal;
- (iii) iso vs limpers (BB vs limp, button iso), sized by what the limp range lacks;
- (iv) flop stab/c-bet frequency at SPR 3–4;
- (v) turn/river bluff-catch, which is rarer because stacks are often in by the turn.

GTO Wizard's 20bb BTN-open study shows the scale of preflop range shifts against profiles: BTN opens about 76% against never-bluffing blinds vs 42.5% GTO, and min-opens drop to about 10% against two maniacs.

### 5.2 100bb: postflop and river exploits matter

- River decisions with stacks behind are common, and modern pools over-fold rivers: 56.5% vs third barrels (GG NL10–50 regs), 59.4% at NL100–200, 70.6% vs 175% overbets.
- Recreational players are sticky on turns (2009 low-stakes fold to turn c-bet 32%) but fold 74–77% to overbets.
- At 100bb, the §3.2 river machinery (per-size fold curve, bluff-catch locks) carries most of the exploitation value. Multi-street locks are needed: GTO Wizard's "one lock is not enough".

---

## 6. Making exploitation feel human

**piKL (Jacob et al. 2022) [paper].**
- Maximise u(π) − λ·KL(π‖τ) against an anchor τ.
- In Diplomacy, λ = 10⁻¹ matched the imitation-learning policy's human-prediction accuracy and scored 1.4× higher. λ = 10⁻³ beat unregularised search on both score (about +5%) and human prediction (about +6%).
- "Mild regularization improves average score, rather than harming it."
- The KL-regularised optimum has the closed form π(a) ∝ τ(a)·exp(Q(a)/λ).

**Applied to Elite, with the anchor = its own equilibrium strategy for the hand.**
```
Δ(a|h)  = Q_model(a|h) − Q_model(a_eq-best|h)     (pot units; Q from the solve against model beliefs/locks)
π(a|h) ∝ σ_eq(a|h) · exp(Δ(a|h) / λ_eff),   λ_eff = λ_arch / max(0.05, c),   c = confidence ∈ [0,1]
```
- `exploitPreflop` already does exactly this with γ = 1/λ (the `exp(gamma·delta)` tilt). Extend the same form to postflop root decisions, and to the bluff-catcher fold decision of §3.2.
- **Properties:**
  - It never puts mass on actions the equilibrium gives zero weight. (`exploitPreflop`'s "little probability for an action the chart never takes" is an intentional exception, capped at 0.5.)
  - It degrades smoothly as confidence drops.
  - Its KL from the equilibrium is bounded by max|Δ|/λ_eff, which bounds exploitability via Pinsker for bounded payoffs.
  - It produces mixed, "leaning" play rather than robotic always-fold switches.
- **Optional anchor blend:** for Showman and Predator, add a human prior π_H (the card-marginal HandHQ high-stakes action prior, `phase2_priors.md` §6) to the anchor, τ = σ_eq^0.9·π_H^0.1, so deviations look like what good humans do.

**Human-plausible adaptation speed.**
- The Bayesian posterior already sets it. With N0 = 6 and an archetype prior, a blatant leak (85% stabs, 70% limps) is acted on within about 8–15 opportunities. That's 10–30 hands, which is how fast a good human reacts to an obvious pattern.
- Subtle leaks (±5 pp fold-to-c-bet) are never acted on within a session. That is correct, both statistically and for realism.
- **Don't add artificial delays.** Instead, add hysteresis: once a lock is on, require the posterior to cross back by 1 sd to switch off. That prevents flip-flopping, which looks robotic.
- **Revert on counter-adaptation** (`elite_psychology.md` §5d): run a BOCPD on the exploited node's stat. When P(changed) > 0.6 in the punishing direction, cut that node's confidence to n/3 and let the budget absorb it. This is Libratus-style self-patching, per node.

**Visibility and teaching value** (from commercial trainers, §7):
- Surface reads after the hand or session, never during it: "The Predator noticed you fold 72% to river bets, n = 18."
- Use the existing chat lines ("you always have it there, huh") only after a lock fires.

---

## 7. Commercial trainers: what makes a bot feel elite and exploitative

- **GTO Wizard.**
  - The **Trainer** plays GTO opponents and grades your moves.
  - **Profiles** (Fish, Calling Station, Glass Cannon, and custom) model leaks with *virtual incentives in % of pot* on Check, Bet/Raise, Fold and Call. Example: Fish = +4% pot to Call, −6% to Check. They are excluded from EV.
  - The counter-strategy punishes current-street mistakes only, which they call "more robust".
  - Profiles are per seat and whole-hand, with street and node control planned. PLO got profiles on every street plus node-locking in 2026.
  - This is architecturally the same as the app's `leaks.js` bias system, which is useful: bench bots can be made to match GTO Wizard profiles for calibration.
- **PokerSnowie.** A self-play neural AI coach. Reviews describe it as near-GTO and *not* opponent-exploitative ("about your actions only"). Its training opponents use varied styles; there is no documented adaptive exploitation.
- **GTOkiller.** Markets an "AI exploitative solver" built on population node-locks from mass data analysis. This is the population-lock approach of §3.2, applied offline.
- **Poker Scientist.** Offers an "Exploitative Bot" practice mode with two fixed human-like game plans, tight or aggressive. Again a fixed exploit, not an adaptive one.
- **What players perceive as "elite and exploitative"**, read off these products and the design report:
  1. It **punishes your specific repeated mistake**, visibly, within a session: folding too much to river bets, over-limping.
  2. It **doesn't crumble when you adapt**: the budget and revert logic.
  3. It has **no tells of its own**: sizing consistent by spot, flat timing.
  4. It **explains** afterwards.
- No commercial product I found does *online adaptive exploitation of the user with a safety bound*. The app would be ahead of the market there. Treat that as a product claim to check, not as evidence.

---

## 8. Implementation plan

Ordered, with gates. Each step gets a bench A/B on long-memory matches.

| Step | Work | Files | Gate (bench) | Expected |
|---|---|---|---|---|
| 8.0 | Long-memory bench (`dup.js mem=1`: models persist across replays; 500-hand blocks × 4 seats), scripted `stabber` (limps 100%, stabs 85%), `adapt` (counter-exploits after 100 hands: once Elite folds > 60% to river bets, bluffs 100% of air), plus metrics "exploit gain = Elite vs leak − Elite vs baseline" | `sim/bench/*` | CI ±5 bb/100 per matchup (≈ 3–5k hands with AIVAT) | — |
| 8.1 | Per-stat Beta priors (population + bot refit); archetype mixture posterior | `opponentModel.js`, `sim/priors` refit script | log-likelihood on held-out bench hands beats K = 22 | — |
| 8.2 | PRT-lite node stats with equilibrium-centred Dirichlet (store p_eq per key from observation solves) | `opponentModel.js`, `elite.js` `preAct` | — | — |
| 8.3 | Two-parameter tilt in `postAct`; α from node confidence instead of `exploitAlpha` | `elite.js` | stabber +5; riverbluff/riverhonest each ≥ control + 2 | +5–12 vs stabber |
| 8.4 | DBR gadget (p_g) | `solver.js` gadget, `elite.js` `solveFor` | LBR fcpa not worse (paired); stabber gain holds | releases 8.3 |
| 8.5 | Per-size fold locks (replacing `foldShift`) + budget (gifts from observation solves; ε from one BR pass) | `solver.js` `locked` (per bucket, per node), `elite.js` store | `adapt` bot: Elite ≥ Elite-noExploit − 1 bb/100 | safety |
| 8.6 | Preflop: gifts at push/fold nodes; steal/iso exploits (limp-fold-to-iso stat, iso size per §3.1); BB raise vs uncapped limper | `elite.js` `exploitPreflop`, `raiseSize` | jammer, overfold, station, Beginner fish/station: each ≥ +3 vs current | +3–20 vs Beginner types |
| 8.7 | piKL postflop final policy, hysteresis, revert | `elite.js` `postflopDecide` | no loss vs Advanced (6-max) | feel |
| 8.8 | Size-tell regression; timing channel (elapsed ms only) in the per-bot observation stream; BOCPD tilt | `game.js` (deliver elapsed time to observers), `opponentModel.js` | vs Beginner bots +5 bb/100 | +3–8 vs Beginners |
| 8.9 | (Optional) Exp3 over P_max | `elite.js` | — | robustness |

**Calibration targets**, replacing `elite_psychology.md` §6 where they conflict:
- Against each single-leak scripted bot, exploit gain over the control at 500+ hands per opponent:
  - ≥ +3 bb/100 for riverbluff/riverhonest at 20bb (≥ +6 at 100bb);
  - ≥ +8 for stabber;
  - ≥ +15 for jammer/overfold.
- Against `adapt`, no worse than −1 bb/100 vs `noExploit`.
- Against a no-leak baseline, within ±1 of `noExploit`. The model mustn't hallucinate leaks.

---

## 9. Pitfalls

1. **Unexplored regions** (DBBR's AlwaysRaise dip).
   - Nodes the equilibrium rarely reaches have no data. Their prior must be the parent/archetype posterior, and their lock confidence must be about 0.
   - DBR's rule that unobserved infosets default to the worst case is the safe default. The DBR gadget does exactly that at p_g → 0.
2. **Showdown selection bias.** Shown hands are called hands. Composition stats overstate value against stations and bluffs against folders. Use them only relative to the equilibrium's own shown composition in the same line (estimate it from Elite's solves), not in absolute terms.
3. **Leakage through shared stores** (Stage 1 integrity). Every new stat and node table is per-bot. Learner mode keeps its own copy. Never key anything on tier.
4. **Observation-solve cost.** The two-parameter tilt needs σ_eq(a|h), which `preAct` already computes. The BR pass for ε costs about one CFR iteration per locked decision. Budget it as 5% of the decision.
5. **Locks without later-street locks.**
   - The depth-limited solve's k4 leaves and later streets assume equilibrium play, so a flop lock alone under-exploits a player whose leak is on the turn and river, and it can mislead (GTO Wizard).
   - Apply node stats at *every* opponent node inside the solved tree. The leaves stay equilibrium, which is the conservative choice.
6. **Bang-bang responses at indifference nodes** are both the most profitable and the most exploitable response. Always route them through the budget, the gate and piKL smoothing.
7. **Advanced bots adapt** (statsWeight 0.9). They are an in-app counter-exploiter, which is good for testing. Expect any Elite exploit against them to be partly met.
8. **Non-stationarity.** The Beginner reveler, the Chameleon and the tilter switch styles. Decay 0.995 per hand plus BOCPD; never let counts grow without decay.
9. **Bench power.** At ±20 bb/100 per 800 paired deals, real effects below about 15 bb/100 are invisible. Gates need 3–5k hands per matchup with AIVAT, and models must persist across replays.
10. **Prior mismatch.** The 2009 priors are 100bb humans. For 20bb jam/call nodes, use the equilibrium-centred Dirichlet, not 2009 frequencies.
11. **Timing integrity.** Never use the pre-action box identity, only elapsed time. Human think time also includes UI latency and pausing; `ui.js` already subtracts paused time.

---

## Sources

The primary papers are listed in `sources.md` §4–5 and the new §8. Web sources used here:
- GTO Wizard blog:
  - The Limits of Nodelocking: https://blog.gtowizard.com/the-limits-of-nodelocking/
  - How To Adjust When Villain Has No Bluffs: https://blog.gtowizard.com/how-to-adjust-when-villain-has-no-bluffs/
  - Calling Down Over-Bluffed Lines in Lower Limits (2024-06-10): https://blog.gtowizard.com/calling-down-the-over-bluffed-lines-in-lower-limits/
  - Exploiting Profiles I, The Calling Station: https://blog.gtowizard.com/exploiting-profiles-episode-i-the-calling-station/
  - Exploiting Profiles III, The Maniac: https://blog.gtowizard.com/exploiting-profiles-episode-iii-the-maniac/
  - Exploitative Dynamics: https://blog.gtowizard.com/exploitative-dynamics/
  - Profiles Explained: https://blog.gtowizard.com/profiles_explained_modeling_exploitable_opponents/
  - Isolating Limpers in Short Stack HU: https://blog.gtowizard.com/isolating_limpers_in_short_stack_hu/
  - When to Open Shove vs Different Player Profiles: https://blog.gtowizard.com/when-to-open-shove-vs-different-player-profiles/
- GTOkiller:
  - They Fold 59% on the River (GG NL100–200, 18,639 opportunities): https://gtokiller.com/blog/river-triple-barrel-overfold/
  - Population Report 2026 GG NL10–50: https://gtokiller.com/population-report/gg-nl10-50/
- Poker Academy, timing tells: https://poker.academy/blog/post/the-hidden-power-of-timing-tells
- Iso sizing (practitioner consensus 4–5bb + 1 per limper):
  - https://www.grindlab.gg/en/blog/iso-raise-vs-limper-poker
  - https://smartpokerstudy.com/how-to-target-limpers-for-fun-and-profits/
- PokerSnowie:
  - Training manual: https://www.pokersnowie.com/online-manual/training
  - Review (HisHands): https://handhistorypoker.com/blog/software-en/pokersnowie-artificial-intelligence/
- Poker Scientist practice mode: https://www.poker-scientist.com/features/practice
- Princeton thesis record: https://theses-dissertations.princeton.edu/handle/88435/dsp013r074z41t
