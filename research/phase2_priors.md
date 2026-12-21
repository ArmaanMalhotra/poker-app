# Phase 2a: population priors from human hand histories

Built 2026-11-22.

**Outputs.**
- `sim/priors/population_priors.json` (16 KB). It holds fitted parameters only: no hand data and no player ids.
- Code: `sim/priors/population_priors.py`. The stat definitions in `sim/priors/stats_lib.py` are shared with the Pluribus targets, so the two are directly comparable.
- Re-run: `sim/bench/.venv/bin/python -I sim/priors/parse_phh.py handhq-low && … handhq-high && sim/bench/.venv/bin/python -I sim/priors/population_priors.py` (about 10 min of parsing plus 45 s of fitting, one CPU).

## 1. Data used

PHH dataset (uoftcprg/phh-dataset at commit `e47fbd5`). The GitHub repo is MIT, and the full Zenodo dataset is CC-BY-4.0; see `sources.md` for the required credit.

The PHH archive has **no 2020s recreational data**. Its only human cash-game data is the **HandHQ July 1–23 2009** set (21.6M hands, 25NL–1000NL, 6 sites, anonymised ids that are stable per site). I downloaded a contiguous subset (the first N files of each directory; 491 MB, gitignored under `sim/data/phh/`).

| Pool | Directories (files) | Hands parsed | Used for priors (3–6 dealt) |
|---|---|---|---|
| **low** (recreational-heavy) | PS-25NL (120), PTY-25NL (60), PS-50NL (60), FTP-50NL (40) | 265,919 | 137,294 hands, 11,077 players |
| **high** (2009 mid/high) | PS-600NL (60), FTP-600NL (60), PS-1000NL (120), FTP-1000NL (120), IPN-1000NL (60) | 415,064 | 259,137 hands, 5,436 players |

**Hands left out:**
- 8,081 low-pool and 3,145 high-pool hands were skipped because they had antes, straddles or odd posts.
- 4,775 low and 430 high hands were 10-handed tables, which hit a position-label bug that is now fixed. They were outside the 3–6 filter anyway.
- About 5% of showdowns with unknown cards and no logged winnings have no net, so they drop out of W$SD only.

**Tables.** Heads-up tables (n=2) and full ring (7+) are excluded from the priors; they're listed in §6. Effective stacks are mostly 80–120bb or deeper. Only 6% of low-pool hands have an effective stack of 40bb or less, so these are **100bb priors**. At the app's 20bb default, use them for postflop tendencies and the *shape* of preflop spread, not for preflop levels.

## 2. Method

**Players.** A player is a (site, obfuscated id) pair. Beta fits use players with **≥ 50 hands**: 3,156 low-pool players (median 104 hands) and 2,774 high-pool players.
- I chose a low N on purpose. A **beta-binomial MLE** fits each stat, so per-player binomial noise is modelled rather than read as between-player spread.
- With N=200 only 784 low-pool players qualify (median 375 hands), and they are mostly multi-tabling regulars. Their mean VPIP is 23%, against a hand-weighted pool VPIP of 28% and a mean of 32% at N=50. **A high N selects regs out of a rec pool**, which is the wrong prior for a practice app.

**Beta parameters.** `beta[stat] = {a, b, mean, sd}` describes the between-player distribution of each player's true rate. Use it as the Bayesian prior for an unknown opponent: posterior mean = (k+a)/(n+a+b). `pooled[stat]` is the hand-weighted population frequency, which is what an average hand looks like.

**Archetypes.**
- k-means (k=5, k-means++, best of 20 seeds) runs on players with **≥ 150 hands**: 1,097 low, 1,423 high.
- Features are the shrunk posterior means of VPIP, PFR, 3-bet, open-limp, fold to flop c-bet, WTSD and flop bet-first-in. They are standardised before clustering.
- Clusters are named by the best one-to-one match to five prototypes (nit, TAG, LAG, station, maniac). Each cluster carries its centroid, its weights by players and by hands, and per-stat Beta `[a, b]`.
- **Caveat:** at 2009 low stakes, three of the five clusters are variants of the regular (see §3.2), so the names are approximate. The station and maniac clusters are clean.

**Bet size vs strength.**
- Strength is the made-hand percentile against random hands at the time of the bet; it ignores draws.
- It is only computable for hands shown down, which is a biased sample: it keeps called bluffs and drops uncalled ones.
- I report the pooled Spearman ρ per street, plus each player's Fisher-z ρ (players with at least 15 shown bets).

## 3. Results

### 3.1 Population (low pool: 25/50NL, 2009; 3–6 handed)

Each stat shows the pooled (hand-weighted) rate, then the between-player mean and sd from the Beta fit, then the parameters.

| Stat | Pooled | Player mean ± sd | Beta a / b | High pool: pooled (mean ± sd) | Pluribus humans* | GTOkiller GG NL10-50 regs, 2026 |
|---|---|---|---|---|---|---|
| VPIP | 27.9% | 31.6 ± 13.4 | 3.46 / 7.51 | 27.1 (33.0 ± 11.6) | 26.8 | — (pool filter VPIP ≤ 34) |
| PFR | 13.6% | 13.2 ± 6.7 | 3.21 / 21.1 | 17.5 (17.0 ± 6.4) | 17.9 | — |
| RFI (unopened, no limpers) | 19.2% | 18.6 ± 10.0 | 2.64 / 11.5 | 25.5 | 25.9 | — |
| **Open-limp** | **12.4%** | 15.9 ± 19.7 | 0.39 / 2.06 (U-shaped) | 5.2 (11.0 ± 15.6) | 2.2 | — |
| 3-bet vs open | 4.6% | 4.3 ± 2.2 | 3.64 / 80.0 | 7.0 | 8.0 | — |
| Call vs open | 17.7% | 20.7 ± 12.7 | 1.88 / 7.22 | 15.8 | 18.9 | — |
| Fold to 3-bet | 45.9% | 46.1 ± 18.6 | 2.85 / 3.34 | 53.3 | 46.0 | — |
| 4-bet vs 3-bet | 10.1% | 9.5 ± 4.6 | 3.68 / 35.2 | 11.4 | 13.1 | — |
| Flop c-bet (all) | 67.6% | 67.2 ± 13.2 | 7.82 / 3.82 | 64.4 | 51.9 | — |
| Flop c-bet, HU single-raised pot | 70.0% | | | 68.0 | 49.5 (SRP) | **58.2%** |
| Turn c-bet | 52.5% | 51.8 ± 13.9 | 6.15 / 5.72 | 47.7 | 46.7 | 49.1% |
| River c-bet (third barrel) | 60.3% | 58.8 ± 16.3 | 4.77 / 3.34 | 58.0 | 53.1 | 47.2% |
| **Fold to flop c-bet** (all) | 52.0% | 52.5 ± 8.0 | 19.7 / 17.8 | 49.2 | 46.2 | — |
| Fold to flop c-bet, HU SRP | **47.8%** | | | **45.3** | 47.6 (SRP) | **41.9%** |
| Fold to turn c-bet | **32.2%** | 33.3 ± 7.1 | 14.5 / 29.1 | 38.9 | 51.2 | 47.5% |
| Fold to river c-bet | 41.3% | 39.0 ± 19.6 | 2.03 / 3.18 | 42.7 | 49.5 | 56.5% |
| Raise vs flop c-bet | 12.5% | 12.6 ± 6.5 | 3.17 / 21.9 | 14.7 | 9.6 | 8% |
| Check-raise flop | 7.2% | 7.3 ± 4.5 | 2.37 / 30.2 | 11.4 | 10.4 | — |
| Check-raise turn | 7.4% | 7.3 ± 5.3 | 1.67 / 21.3 | 9.5 | 6.5 | — |
| River bet when checked to | 36.5% | 35.6 ± 12.6 | 4.79 / 8.69 | 37.7 | 38.1 | — |
| **River bet that lost at showdown** (bluff share at SD; **biased, see the H2 correction below**) | 55.0% | 52.7 ± 21.7 | 2.26 / 2.03 | 59.7 | 37.4 | — |
| Call-down (called flop bet → showdown) | 52.5% | 51.7 ± 5.2 | 47.2 / 44.0 | 51.8 | 42.8 | — |
| Fold to overbet (> 1 pot) | 74.4% | 76.5 ± 8.8 | 17.0 / 5.21 | 69.2 | 69.3 | 68.3–73.3% (vs 1.75 pot) |
| Fold vs any river bet | 55.1% | 55.8 ± 8.0 | 20.8 / 16.5 | 56.2 | 60.5 | — |
| WTSD | 28.5% | 28.0 ± 5.3 | 19.5 / 50.1 | 27.3 | 29.4 | — |
| W$SD | 51.1% | 53.3 ± 7.3 | 24.3 / 21.3 | 48.0 | 50.7 | — |

\*Pluribus humans are the 5 elite pros in the Pluribus games (100bb; `phase1_pluribus_targets.md`).

**Fold vs bet, by bet size** (low pool, pooled; `fold_vs_bet_by_size`):

| Bet size (fraction of pot) | Flop | Turn | River |
|---|---|---|---|
| < 0.4 | 46% | 32% | 39% |
| 0.4–0.7 | 56% | 51% | 56% |
| 0.7–1.0 | 62% | 60% | 67% |
| > 1.0 | 75% | 70% | 77% |

The pool folds far more to big bets than MDF allows. That is the biggest single exploitable tendency: bluffs should be large, and value bets thin and small.

**Bet size vs strength (shown-down hands).**
- Low pool: Spearman ρ is **+0.09 on the flop, +0.13 on the turn and +0.21 on the river**. The per-player mean ρ is 0.15, with Fisher-z sd 0.29 (sampling noise included).
- High pool: +0.02, +0.10 and +0.14, with a per-player mean of 0.05.
- Pluribus's ρ is about 0 on every street.
- So **2009 recreational players size up with strength, especially on the river**, while regs and Pluribus don't. The per-player prior is z ~ N(0.15, 0.29²). A bot can learn quickly from a player's sized-up river bets.
- **H2 correction (2026-11-27).** The 55% / 59.7% "lost at showdown" figures are mainly a censoring artefact, not just the mild bias described in the next bullet. HandHQ's logged winnings are often all zero, so the net is missing whenever the beaten caller mucks, and those hands (the bettor's wins) drop out. Reading the winner from the shown cards instead (the last aggressor always shows), called heads-up river bets lost **39.2%** of the time in the high pool (n = 8,671) and 33.9% for regs, in line with the Pluribus pros' 37%. Don't use `river_bet_sd_lost` from `population_priors.json`; see `h2-human-deviations.md` §0.
- Bluff share at showdown (55%) is biased upward: shown bets are disproportionately *called* bets, and these were called. Use it only as a relative measure, against Pluribus's 50% under the same definition. The unbiased Pluribus figure (all cards known) is 38.5% river bets made while behind.

### 3.2 Archetype clusters (low pool, 1,097 players with 150+ hands)

| Name | Weight (players / hands) | VPIP | PFR | 3-bet | Limp | Fold to flop c-bet | WTSD | Flop bet first-in | Reading |
|---|---|---|---|---|---|---|---|---|---|
| nit | 25.8% / 29.0% | 20.2 | 10.3 | 3.4 | 6.9 | **54.9** | 26.8 | 30.4 | passive-tight: folds a lot, rarely bets |
| TAG | 26.7% / 29.7% | 20.7 | 15.2 | 4.8 | 1.8 | 53.5 | 25.1 | **44.3** | standard 2009 reg |
| LAG (≈ sticky reg) | 25.3% / 24.3% | 22.4 | 14.4 | 4.5 | 3.6 | 50.2 | **29.9** | 35.6 | looser postflop than its name implies |
| maniac | 9.0% / 9.6% | 36.3 | 23.3 | 7.0 | 7.5 | 52.4 | 26.7 | 46.2 | loose-aggressive preflop |
| **station** | 13.1% / 7.4% | **42.0** | 9.7 | 3.7 | **35.8** | 52.2 | 29.7 | 32.4 | limp-caller fish |

**High pool (1,423 players).**
- LAG (25% of players, 36% of hands): VPIP 25, PFR 20, 3-bet 8.6, bet first-in 51%.
- nit/reg: 24/32%. TAG/passive: 24/16%. Maniac: 15/11% (VPIP 36, PFR 23).
- Station: 12/4%, with VPIP 47 and 37% limp.

**Notes on the clusters.**
- Fold-to-c-bet hardly separates the clusters (50–55%). The between-player sd is only 7–8 pp, so after about 30 opportunities the evidence should dominate the prior.
- The real separating axes are **VPIP−PFR (limping/calling)** and **postflop aggression**.
- For the app, the five clusters work as a Bayesian mixture prior: P(cluster | stats) ∝ weight × Π Beta-binomial likelihoods. This gives a fast archetype read after about 30–50 hands.

## 4. Cross-check against recent pools (2026)

GTOkiller's *Population Report 2026: GG Poker NL10–50 Regulars* (published 2026-09-16; https://gtokiller.com/population-report/gg-nl10-50/) covers regulars only, at 100–150bb, in heads-up single-raised pots, over 6.9M flops.

| Spot | 2009 low (HU SRP) | 2009 high | 2026 GG NL10-50 regs |
|---|---|---|---|
| Flop c-bet | 70% | 68% | 58.2% |
| Fold to flop c-bet | 47.8% | 45.3% | **41.9%** (39.3% vs 1/3 pot, 46% vs 1/2) |
| Raise vs flop c-bet | 13.3% | 15.8% | 8% |
| Fold to turn barrel | 31% | 38% | 47.5% |
| Fold to river third barrel | 42% | 43% | 56.5% |
| Fold to overbet | 74–77% (> 1 pot) | 69–72% | 68–73% (1.75 pot) |

**Interpretation.**
1. **2009 games were looser preflop.** About 12% open-limps, 3-bet only 4.6%, and a VPIP mean of 32% per player.
2. **2009 c-bets were bigger and more frequent.** The mean flop c-bet was **0.67 pot** in HU SRPs, against today's mostly 1/3-pot sizing, so the 2009 fold rates aren't comparable size-for-size. At under 0.4 pot, the 2009 flop fold rate was 46%, close to the modern 39–46%.
3. **2009 players were much stickier on the turn and river** (31–42% folds against 47–57% today). Modern pools over-fold the river; 2009 pools did so only against overbets.
4. **For the app's recreational practice opponents, take the 2009 Beta shapes, shifted toward the 2026 means for postflop folds.** When an exploiter is calibrated against a "typical human", prefer the 2026 fold-to-c-bet (about 42%) and fold-to-river-barrel (about 56%), and treat the 2009 numbers as the looser, stickier end of the prior.
5. I couldn't find a free 2020s report with VPIP/PFR/3-bet by pool. Pokalab and pokermda are paywalled.

## 5. How Phase 2 code should use `population_priors.json`

- **Unknown opponent.** Start each stat at `low.beta[stat]` (or `high` for an "expert" pool), then update with observed counts (k, n). The posterior mean is (k+a)/(n+a+b).
- **Archetype read.** Use the mixture over `low.clusters`: prior = `weight_players`, likelihood = Beta-binomial per stat from `beta: [a, b]`.
- **Size-dependent fold model.** Use `fold_vs_bet_by_size`.
- **Size-tell learning.** Start from `size_vs_strength.per_player` (z mean 0.15, sd 0.29).
- **Caveats to keep in mind:** 100bb and 2009, with sites mixed (PS/PTY/FTP), and a contiguous file subset of about 1–2 days per site rather than the whole 3 weeks.

## 6. piKL target (preparation only): is there enough high-stakes human data for a human-play prior?

**What exists in PHH.**
1. **Pluribus games**: 13 elite pros (the Brown & Sandholm 2019 professionals, under pseudonyms), 100bb 6-max, **every hole card known**. These are the only elite-human hands with full cards, so they are the best piKL anchor.
2. **HandHQ 2009 600NL/1000NL** ($3/$6, $5/$10): strong mid/high-stakes regs. Cards are known **only at showdown**. I downloaded 415k hands; the full directories hold about 4,000 files, roughly 4M hands.
3. **Televised and historical hands**: the WSOP 2023 $50k PPC has 83 hands but only 11 NLHE; there are also 4 historical hands (Dwan–Ivey and others). These are useless for training and only fit for qualitative checks.

There are **no true high-stakes (≥ $25/$50) online hands** in PHH. Smith, Levere & Kurtzman (2009) used FTP $25/$50 data, but that data isn't public.

**Decision-point counts.** From `sim/priors/pikl_counts.py`. "Known" means the actor's hole cards are recorded.

| Set | Hands | Preflop decisions (known) | Flop (known) | Turn (known) | River (known) |
|---|---|---|---|---|---|
| Pluribus games, all seats  | 10,000 | 61,700 (all) | 14,077 (all) | 9,194 (all) | 6,385 (all) |
| … of which humans | — | 51,401 | 11,760 | 7,681 | 5,345 |
| HandHQ high, 3–6 handed | ≈ 259k | 1.40M (76k) | 293k (61k) | 148k (48k) | 86k (35k) |
| HandHQ high, HU | ≈ 104k | 208k (19k) | 93k (19k) | 52k (16k) | 34k (14k) |
| HandHQ low, 3–6 handed | ≈ 137k | 752k (46k) | 216k (45k) | 116k (38k) | 73k (32k) |

**Per-spot counts with known cards** (HandHQ high, 3–6 handed):

| Street | No bet faced | Facing a bet | Facing a raise | Other |
|---|---|---|---|---|
| Preflop | 34.6k unopened | 28.3k vs open | 9.6k vs 3-bet | 3.6k vs 4-bet+ |
| Flop | 41.0k | 14.4k | 5.4k | |
| Turn | 36.7k | 9.1k | 2.1k | |
| River | 30.0k | 4.7k | 0.5k | |

In the Pluribus games: preflop 32.4k unopened, 24.4k vs open, 4.4k vs 3-bet; flop 10.3k no bet / 3.4k vs bet; river 4.5k / 1.8k.

**Assessment.**
- **Enough for:**
  - A **card-marginal action prior** π_H(a | public state) from HandHQ high: about 1.9M decisions, all usable because no cards are needed.
  - A **preflop hand-conditioned prior** from the Pluribus humans: about 51k decisions over 169 classes × 6 positions × 3 spots, roughly 15 per cell. That's adequate with smoothing toward a GTO chart.
- **Thin for:** a postflop **hand-conditioned** policy. The Pluribus humans give only about 12k flop and 5k river decisions; a tabular or GBDT model over about 50–200 feature buckets is the most this supports.
- **Do not use HandHQ showdown-known decisions alone to train a hand-conditioned policy.** Folded hands are never shown, so π(fold | hand) would be badly biased toward 0. Use them only for P(hand | line reaches showdown), which is the river value/bluff composition, or under a censoring-aware model.
- **Stack depth:** all of this is 100bb. The app's 20bb default has no human data in PHH. Only about 59k high-pool hands have an effective stack of 40bb or less, and those are mostly short-stackers playing against deep players.

**Recommended feature set** for π_H, which piKL then mixes in through a KL term (λ) on top of Elite's search policy:
- **Public state:**
  - street; number of active players; position (IP/OOP, plus seat for preflop)
  - effective stack in bb and SPR; pot type (SRP, 3-bet pot, 4-bet pot+)
  - number of bets/raises this street; facing-bet size as a fraction of the pot (bucketed: < 0.4, 0.4–0.7, 0.7–1.0, > 1)
  - who was the previous street's aggressor (hero, villain, none)
  - line so far as a compact code (c-bet/check/call per street)
- **Board texture:** paired, monotone or two-tone, connectedness, high-card rank, and whether the turn/river card changed the nuts (flush or straight completing).
- **Private (only with known cards):**
  - preflop: 169-class hand
  - postflop: made-hand strength percentile (as in `stats_lib.hand_strength`) plus draw flags (flush draw, OESD or gutshot, overcards)
  - blocker flags for the nut flush and straight
- **Output:** fold / check-call / bet-raise at size buckets that match the Elite action menu (0.33, 0.5, 0.75, 1.0, 1.5 pot, all-in).

**Alternatives if more is needed:**
- Download the rest of the HandHQ 600/1000NL directories (about 4M hands, ~3.5 GB; same pipeline, only for the card-marginal prior).
- Use the 20bb-relevant **low-stakes HU and short-stack** subsets.
- Use the app's own logged human hands once the Phase 0 logger crash is fixed. That is the right long-term source for "this user's" prior.
- Use Pluribus/HandHQ humans only as a regulariser (piKL with small λ), not as a behavioural clone.
