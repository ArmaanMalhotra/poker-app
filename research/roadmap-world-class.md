# Roadmap: making Elite one of the strongest poker bots in the world at playing humans

Written 2026-11-25, from main @521f525. It is based on three literature and benchmark surveys done this session, with every source recorded in `research/sources.md` under "Roadmap research (2026-11-25)". It is a plan only, and no code has changed.

The hard rules from the Elite v2 spec still apply:
- **No cheating:** bots act only on public information.
- **No collusion.**
- **Other tiers unchanged:** the non-Elite hash stays `99d31d41`.
- **Solving, not imitation:** human data is used offline only.
- **Licences checked:** nothing copied from AGPL code (postflop-solver, wasm-postflop, TexasSolver), nor from repos with no licence (phulin/poker2, huskyholdem-bench).
- **Ask before any offline job over ~2 h.**
- **Claims never exceed the measurements.**

---

## 1. What "one of the strongest in the world" means, and how we would know

No independent bot leaderboard exists. Published results come from the authors themselves, but almost all of them use **Slumbot** (2018 ACPC champion; HU, 200bb, free public API) as the common opponent.

| System | vs Slumbot, mbb/hand (10 mbb/hand = 1 bb/100) | Notes |
|---|---|---|
| GTO Wizard AI (2023–26) | **+194** (150k hands, AIVAT) | best published |
| Supremus (2020) | +176 ± 44 | DeepStack++ on GPU |
| AlphaHoldem (2022) | +112 ± 16 | end-to-end RL, no search |
| ReBeL (2020) | +45 ± 5 | |
| Modicum (2018) | +11 ± 9 | **trained in 700 core-hours, played on a 4-core CPU** |
| Student of Games (2023) | +7 ± 3 | |
| Every open-source bot found | none has a verified win | noregrets: −714 |
| Frontier LLMs (GTO Wizard Benchmark) | −160 to −600 | best: GPT-5.3 −160, Claude Opus 4.6 −204 |

Against humans, the published landmarks are:
- Libratus: +147 mbb/hand over 120k hands vs four top HU pros.
- DeepStack: +486 over 45k hands vs non-elite pros.
- Pluribus: +48 ± 25 over 10k hands at 6-max vs elite pros.

None of them exploited humans; all three played (approximate) equilibrium. **No published experiment shows an exploitative bot out-earning an equilibrium bot against real humans.** That is an open research question, and it is the one place where this project could do something new.

**Our definition of success**, in tiers we can actually measure:

| Tier | Evidence required |
|---|---|
| **T1: research-grade** | Significant win vs Slumbot (95% CI > 0) over ≥ 20k hands, and LBR unable to exploit at 100/200bb. That puts Elite in the published superhuman-bot class (Modicum level), above every open-source bot found. |
| **T2: top-tier** | ≥ +50 mbb/hand vs Slumbot (ReBeL level), and a GTO Wizard Benchmark AIVAT score ≥ 0. |
| **T3: best vs humans** | Elite out-earns equilibrium-only Elite against real humans, paired and significant, while T1 still holds. Plus a clear win over strong human players across ≥ 2k hands each. |

T3 at a publishable power needs 10⁴–10⁵ hands of human play. That is far beyond what one user can supply. Without recruited players, the honest ceiling is "T1/T2 against bots, strong evidence against the user and a few friends".

---

## 2. Where Elite stands

Elite already has the Pluribus/Modicum skeleton:
- MCCFR preflop blueprint;
- depth-limited real-time search with k=4 continuation leaves;
- safe re-solving after every bet (measured +15.9 ± 7.9 vs LBR);
- DCFR;
- a 3-way solver;
- public-information-only opponent models.

The surveys rank its gaps by how much each ingredient explains strength in published ablations:

| # | Gap | Why it matters (evidence) | Elite today |
|---|---|---|---|
| G1 | **No postflop blueprint.** The k=4 leaves are hand-tuned heuristics (`CONT` in solver.js), not blueprint continuation strategies. | Modicum: proper multi-continuation leaves took it from −57 to +6 vs BT8 and are the reason a 4-core bot beat Slumbot. Pluribus uses the same method. | k=4 leaves lose on 20bb flops, so those use a check-down leaf (diagnosis §5.4). |
| G2 | **Search compute.** JS, about 260 iterations, a 2.5 s cap, ranges capped at 300 hands. | Supremus: a faster solver plus better leaves took a DeepStack reimplementation from −63 to +176. | No WASM toolchain installed. The hot loop (`leafVals`) is 86% of the time. |
| G3 | **Deep stacks barely measured.** 100bb CIs are about ±60–100, and 200bb has never been tested. Slumbot and GTO Wizard play 200bb only. | Every external benchmark is 200bb. | pf charts exist up to 200bb; postflop is untuned there. |
| G4 | **Coarse bet abstraction.** Few sizes, a single 4-bet size, no overbets. | Libratus/GTO Wizard: sizing granularity matters. Human population data shows **73% folds to 175% river overbets** and 68% on the turn, yet regulars overbet only 2–3% (vendor data). | Elite's overbets were built and left off at −0.03% of the pot vs equilibrium; they were never tested vs human-like folders. |
| G5 | **Exploitation does not pay.** pfx is +7 vs the jammer only; the postflop layers ship off. | Best evidence (Bard et al. 2013): an **offline portfolio of pre-solved responses, selected online by a bandit**, doubled a Nash bot's winnings in HU limit. | Spot-by-spot online locks gave nothing significant (Phase 3/4). |
| G6 | **4+ way pots fall back to brain.js.** | Matters at 6–9-max tables, which is how humans play in the app. | About 7% of decisions at 6+ seats. |
| G7 | **No human-data population prior.** Archetype priors are 2009 HandHQ clusters, and tilt constants were fitted to the bench. | Human pools have stable, large leaks (c-bet over-folding on A-high and monotone boards; overbet folds; rare leads mean strength). | Only summary stats are used. |
| G8 | **No external benchmark has ever been run.** | Without it we can't place Elite against anyone. | Only in-house bots, LBR and the other tiers. |

---

## 3. The path: seven milestones

Order: measure first, then the leaf and blueprint (G1) and compute (G2), which the literature says dominate, then exploitation (G5/G7), which is our differentiator vs humans. Each milestone ends with a measured go/no-go. Nothing ships unless it is ≥ 0 at significance on the gate set and not significantly negative anywhere.

### M0: External yardstick (about 1–2 days of work, 1–2 nights of play)
- **Slumbot connector** (`sim/bench/ext/slumbot.py` + a jsc bridge).
  - Python handles HTTPS. A long-running jsc process holds Elite, reads one JSON decision request per line from stdin and answers on stdout. This needs no network inside the bot.
  - Only game actions are sent. Use one session at a time with ≥ 500 ms between requests; Slumbot's author OK'd 20–30k hands on those terms. Credit "Slumbot / Eric Jackson".
  - Elite sees only what Slumbot's API reveals. Results are raw chips because Slumbot provides no AIVAT, so we compute our own chance-only AIVAT from Elite's side.
  - **Baseline: 5k hands first, then 20k.** Before any improvement, this tells us where Elite sits: likely negative, since it has never played 200bb postflop.
- **GTO Wizard Benchmark.** The free researcher API key needs you to fill in their form, and it is AIVAT-scored. Their client repo has no licence, so we write our own client from their docs. Play only; no solver queries. Requires your sign-up and approval.
- **LBR at 100/200bb** at 16k deals, to get a real exploitability floor (about 3 process-hours; ask).
- **Freeze `elite-ref`**, a frozen copy of the shipped Elite, as the fixed opponent for every later paired test.
- **Optional, for fun:** Claude-vs-Elite via the API. The published benchmark already shows frontier LLMs losing by 16–20 bb/100, so this is a demo, not a yardstick. Haiku 5.5 costs about $5 per 1k HU hands. It needs your approval and a spend cap.

### M1: Postflop blueprint and real continuation leaves (G1, the biggest expected gain)
- Train a **HU postflop MCCFR blueprint** offline:
  - card abstraction: EMD/OCHS-style buckets per street;
  - 3–5 sizes per street, including overbets;
  - depths 20bb, 100bb and 200bb.
- Modicum's blueprint was 700 core-hours. At 20bb the game is far smaller, so about 50–150 core-hours (≈ 0.5–1.5 nights on 9 processes). A 200bb blueprint is closer to Modicum's 700 (≈ 3–4 nights). **Ask before each job.**
- Replace the heuristic `CONT` leaves with Modicum's four: the blueprint, plus fold-, call- and raise-biased versions (×5–10 on that action). Then re-test k=4 leaves on 20bb flops, which currently fall back to check-down.
- Ship the blueprint compressed and lazy-loaded like `js/ai/pf/`. Size target ≤ 5 MB per depth. If that is too large, ship leaf value tables keyed by bucket instead of full strategies.
- **Gate:** paired vs `elite-ref` ≥ 0 and significant at 20bb and 100bb HU; LBR not worse; Slumbot rerun 20k.

### M2: Search speed and pondering (G2)
- **Pondering.** Start solving while opponents think: the likely responses to Elite's own action, and the next street's probable boards. Humans think while others act too, so this breaks no rule, and it doesn't change timing because the think time stays flat.
  - In the app, a human typically spends 3–10 s per decision, so this could multiply search time 2–5×. That needs measuring in headless Chrome.
- **Faster solver core:**
  - Float32 typed arrays; precomputed showdown orderings, i.e. O(n) river evaluation via a sorted-strength sweep (check that this isn't already done).
  - Fewer allocations.
  - WASM later, only if a toolchain is approved (Homebrew LLVM is about a 1 GB install). The earlier estimate was 1.2–1.5×, so it's low priority.
- **Gate:** iterations at equal wall time ≥ 2×; paired bb/100 vs `elite-ref` ≥ 0.

### M3: Bet sizing and deep-stack play (G3, G4)
- **More sizes in the blueprint and real-time trees:**
  - flop 33/75%;
  - turn 50/100/175%;
  - river 33/75/150/250%;
  - 4-bet options;
  - and the 9-max preflop re-solve with the overcall node.
- Tune 100/200bb specifically: SPR-dependent leaves and range caps.
- **Gate:** Slumbot 20k hands. **This is the milestone where T1 (a significant Slumbot win) is a realistic target.**

### M4: Human-population prior (G7), solving, not imitation
- Offline, from **PHH/HandHQ** (21.6M real-money NLHE hands, CC BY 4.0, credited) plus your own logged sessions:
  - Fit **population frequencies per abstract spot**: fold to c-bet by board texture, fold vs size, raise and lead frequencies, river bluff ratios inferred from showdowns, with a correction for showdown selection bias.
  - Only fitted aggregates are kept; raw hands stay gitignored.
  - Caveat: 2009 data is old, so we re-weight with your sessions as they accumulate.
- **Solve a population best response with a restricted-Nash-response bound** (RNR/DBR, Johanson 2008/2009): the strategy that maximises EV against the population model while staying within ε of equilibrium exploitability.
  - It becomes Elite's **default vs an unknown human**, replacing pure equilibrium.
  - This is still solving: we lock the population's frequencies and solve, never copy human actions.
- **Gate:**
  - LBR exploitability ≤ `elite-ref` + ε (pre-registered ε);
  - paired gain vs population-modelled bench bots;
  - **and the real test: your play** (below).

### M5: Portfolio exploitation selected online (G5)
- Offline, cluster player types from PHH: nit, TAG, LAG, station, maniac, over-folder and so on, using spot-frequency vectors.
- Pre-solve a **restricted-Nash response per cluster**, as M4 does for the population.
- Online, per opponent, pick among {equilibrium, population, cluster responses} with a **bandit / Bayesian selector** (Bard et al. 2013). It is fed by AIVAT-style value estimates plus model likelihood, with **safe-exploitation loss control**: only risk banked winnings (Ganzfried & Sandholm 2015).
- Each bot keeps its own model, so there is no collusion.
- This replaces Phase 3's spot-by-spot locks, which were safe but never paid. The heavy computation is offline, so it adapts within hundreds of hands, not thousands.
- **Gates:**
  - exploitation value: on − off paired, significant on ≥ 3 bench archetypes;
  - speed: 80% of the gain by hand 300;
  - safety: counter-exploiter, LBR and head-to-head vs equilibrium-only, as in the v2 gates.

### M6: Multiway (G6)
- A 6-max postflop blueprint for 3+ way pots, or extend Solver3 to n-way with blueprint leaves. Pluribus is the template: blueprint plus search, k=4 leaves.
- This is the most compute-hungry item. Pluribus's blueprint was 12,400 core-hours, which is weeks on this laptop. 20bb shrinks it a lot, but it still needs a scoping run first. **Ask.**
- **Gate:** 6-max vs Advanced ≥ +5 bb/100 significant, and vs `elite-ref` ≥ 0.

### M7: Human evaluation, the T3 claim
- **You:** ≥ 2,000 hands (gate 8), logged, with AIVAT from Elite's side.
- **Blind A/B:** sessions where Elite runs `elite-ref` vs the M4/M5 exploiting version, without you knowing which. That gives a paired human test of whether exploitation actually beats equilibrium against a person.
- **Friends / strong players:** the deployed site already logs hands. Even 5 players × 2k hands is 10k hands, Pluribus's sample size.
- Run the blind human-likeness test (gate 6) here.
- Then the full 20k bench suite **once**, to certify the final version.

---

## 4. Compute budget and calendar (estimates; each job is approved separately)

| Milestone | Offline compute (M4, ~9 processes) | Dev effort (agent sessions) |
|---|---|---|
| M0 | Slumbot 25k hands is time-bound by the 500 ms gap plus Elite's think time: roughly 1–2 nights. LBR 3 process-hours | 1–2 |
| M1 | 20bb blueprint 0.5–1.5 nights; 100/200bb 2–4 nights | 3–4 |
| M2 | Negligible | 1–2 |
| M3 | Blueprint re-train with sizes: 2–4 nights. Slumbot rerun: 1–2 nights | 2 |
| M4 | Population fit: about 1 h. RNR solve per depth: 0.5–1 night | 2–3 |
| M5 | Cluster responses: about 8 × M4's solve, 3–6 nights | 2–3 |
| M6 | Scoping run first; possibly 1–3 weeks of nights | 3–5 |
| M7 | Your hands plus friends'; the final 20k suite about 2 nights | — |

Realistic total: **6–10 weeks of nights** and about 15–20 agent sessions. M0 + M1 + M3 is the shortest path to a T1 verdict, about 2–3 weeks.

## 5. Risks and honest expectations

- **Slumbot baseline may be badly negative.** Elite was built for 20bb in a browser; Slumbot is 200bb. That is expected and is why M0 comes first; it gives a real number to improve against.
- **The JS cap is a real ceiling.** Top bots use 1–30 s per decision on many cores, or a GPU. Pondering and blueprint leaves are how Modicum got superhuman results on 4 cores, so the ceiling is high but not unlimited. T2 (≥ +50 vs Slumbot) is uncertain on browser compute.
- **Population data is old.** HandHQ is 2009; today's pool is tougher. The fitted prior must be validated on your hands before trusting it.
- **Exploitation vs humans is unproven science.** M4/M5 could measure zero gain over equilibrium against real players. If so, we report that and ship equilibrium.
- **Showdown selection bias** in human data skews range estimates. It is corrected statistically and flagged.
- **Spot-level exploits can lose over the whole line** (GTO Wizard's warning). M4/M5 therefore solve whole-game responses rather than patching single spots.
- **Bot-likeness.** Human-likeness work stays aimed at making the practice opponent feel natural. Nothing here is for evading detection on real-money sites.
