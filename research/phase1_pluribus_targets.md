# Phase 1: Pluribus 6-max validation targets

**Data.** These are the 10,000 hands from Brown & Sandholm (2019, *Science*, supplementary), taken from the PHH dataset at `sim/data/phh/data/pluribus/` (gitignored). The table is always 5 human pros + Pluribus, 6-max NLHE at 50/100, with no ante.

**Stacks.** Every seat starts every hand with **10,000 chips = 100bb**. Stacks are reset each hand (all 10,000 hands checked), so these numbers are **100bb targets, not 20bb ones**. Use them for the app's 100bb 6-max mode and as a sanity check on the 6-max MCCFR tables. Expect the 20bb charts to differ, with more jams and fewer flat calls.

**Seats.**
- Pluribus is seated evenly: about 1,640–1,690 hands in each of UTG/HJ/CO/BTN/SB/BB.
- There are 13 human pseudonyms, each with 488–9,121 hands.
- Every hole card is recorded, including folded hands, so the bluff and strength stats below are **not** showdown-biased.

**Outputs.**
- Machine-readable: `sim/priors/pluribus_targets.json` (Wilson 95% CIs, n per cell).
- Code: `sim/priors/parse_phh.py`, `sim/priors/stats_lib.py`, `sim/priors/pluribus_targets.py`.
- Re-run: `sim/bench/.venv/bin/python -I sim/priors/parse_phh.py pluribus && sim/bench/.venv/bin/python -I sim/priors/pluribus_targets.py` (takes about 30 s).

**Raw result.** Pluribus is **−7.1 bb/100 raw**, but this is chance-dominated. The paper's AIVAT estimate for this format is +4.8 ± 2.5 bb/100. Nothing below depends on the result.

## Definitions (`stats_lib.py`)

- **Hands counted (VPIP/PFR):** hands where the player faced at least one preflop decision, so BB walks are excluded.
- **RFI%:** a raise at the first decision in an unopened pot, with no limpers. The denominator is every unopened-pot decision. **Limp%** is a call in the same spot.
- **Facing a single raise:** the player's first decision when facing exactly one raise (callers ahead allowed, so squeezes count as 3-bets). Its outcomes are **3-bet% / call-vs-open / fold-vs-open**.
- **Fold to 3-bet / 4-bet:** the opener's response to a 3-bet.
- **C-bet:** the preflop aggressor's first action on the street when it is checked to them. Turn and river c-bets require a c-bet on the previous street that wasn't raised.
- **Fold to c-bet:** the first response to that c-bet.
- **Check-raise:** having checked, the player raises a single bet on the same street.
- **WTSD:** went to showdown, given saw the flop and acted on it. **W$SD:** won chips, given showdown.
- **Bet size:** a first bet as a fraction of the pot before the bet. A **raise size** is the raise increment ÷ the pot after calling.
- **River bet "behind":** at the moment of a river bet or raise, the bettor's hand loses to at least one live opponent's actual hand. This uses all known cards and is a true bluff/value split.

## 1. Preflop by position (Pluribus seat; n in brackets)

| | UTG | HJ | CO | BTN | SB | BB | All |
|---|---|---|---|---|---|---|---|
| VPIP | 18.5% | 20.9% | 23.6% | 27.8% | 29.7% | 42.3% | **26.9%** (9,835) |
| PFR | 18.3% | 20.3% | 21.8% | 22.3% | 13.9% | 10.0% | **18.0%** |
| **RFI** | **18.3%** (1,663) | **24.0%** | **30.6%** | **42.4%** | **32.6%** | — | 26.9% (5,235) |
| **Limp (open-limp)** | 0.1% | 0 | 0 | 0 | **29.1%** | — | 2.4% |
| **3-bet vs open** | — | 5.4% (335) | 6.3% (585) | 6.8% (871) | 7.5% (1,102) | 8.3% (1,164) | **7.3%** (4,057) |
| Call vs open | — | 3.3% | 5.1% | 10.7% | 12.5% | **41.3%** | 18.6% |
| Fold vs open | — | 91.3% | 88.6% | 82.6% | 80.0% | 50.3% | 74.2% |
| **Fold to 3-bet** | 41% (51) | 49% (70) | 48% (79) | 51% (82) | 76% (17) | — | **49.7%** (304) |
| Call 3-bet | 39% | 37% | 37% | 40% | 18% | — | 37.2% |
| **4-bet** (opener vs 3-bet) | 20% | 14% | 15% | 9% | 6% | — | **13.2%** |

- **Limping.** Limp% is about 0 everywhere except the **SB, where Pluribus completes 29% of its unopened SBs**. That is a real, well-known Pluribus trait, not a parsing artefact. The app's Elite should **not** be forced to 0% limp in the SB at 100bb.
- **Open sizes.** Median 2.0bb UTG and 2.25bb HJ/CO/BTN (p10–p90 2.0–2.5), and 2.5bb from the SB.
- **Per-position CIs.** RFI cells have n≈1,650, so the CI is about ±2 pp. 3-bet and fold-to-3-bet cells are ±4–11 pp. Treat SB fold-to-3-bet (n=17) as unknown.

## 2. Postflop (Pluribus seat)

| Stat | Pluribus | 95% CI | n | Humans (same games) |
|---|---|---|---|---|
| Flop c-bet, all | **53.7%** | 50.3–57.0 | 835 | 51.9% |
| Flop c-bet, heads-up | 57.0% | 53.4–60.5 | 746 | 54.6% |
| Flop c-bet, multiway | 25.8% | 17.9–35.8 | 89 | 28.7% |
| Flop c-bet, SRP / 3-bet pot | 49.4% / **71.8%** | | 688 / 131 | 49.5% / 61.5% |
| Turn c-bet (after flop c-bet) | **44.1%** | 37.2–51.3 | 186 | 46.7% |
| River c-bet (third barrel) | 53% | 36–70 | 30 | 53.1% |
| **Fold to flop c-bet** | **45.0%** | 40.0–50.2 | 411 | 46.2% |
| Fold to turn c-bet | 49.3% | 38–60 | 75 | 51.2% |
| Fold to river c-bet | 53% (n=19) | | 19 | 49.5% |
| Raise vs flop c-bet | 10.5% | 7.9–13.8 | 411 | 9.6% |
| **Check-raise** flop / turn / river | **9.3%** / 5.6% / 13.6% | | 387 / 196 / 125 | 10.4 / 6.5 / 7.9% |
| River bet when checked to | 36.3% | 32.9–39.9 | 722 | 38.1% |
| Fold vs any flop / turn / river bet | 45.5 / 48.0 / **50.4%** | | 528 / 383 / 284 | 46.5 / 52.4 / **60.5%** |
| Fold to an overbet (> 1 pot, any street) | 60.8% | 51–70 | 102 | **69.3%** |
| **WTSD** | **30.2%** | 28.2–32.3 | 1,868 | 29.4% |
| **W$SD** | **47.6%** | 43.5–51.7 | 576 | 50.7% |
| Call-down (called a flop bet → showdown) | 44.7% | 38.8–50.7 | 264 | 42.8% |
| **River bet/raise while behind** (true bluff share) | **38.5%** | 33.2–44.2 | 301 | 33.0% |
| River bet/raise that lost at showdown | 50% | 41–59 | 114 | 37.4% |

- **Bluffing.** Pluribus bluffs about 38% of its river bets, close to the 33–40% a pot-sized or 0.75-pot GTO river implies. The human pros bluff less (33%) and **fold more to river bets (60% vs 50%) and to overbets (69% vs 61%)**. That is the classic human under-defence Pluribus exploited simply by being balanced.
- **Fold-to-c-bet benchmark.** Pluribus's 45% fold to flop c-bet is the 100bb 6-max benchmark. It sits close to the GTOkiller GG NL10–50 regular pool (41.9%; see `phase2_priors.md`).

## 3. Bet-size distribution (fraction of pot before the bet; Pluribus seat)

Pluribus's sizes cluster on its abstraction: about 0.25, 0.5, 0.75 (river), 1.0, and overbets of 1.25–2+.

| Street | n | median | <0.29 | 0.40–0.55 | 0.70–0.90 | 0.90–1.10 | 1.10–1.60 | >1.60 | all-in |
|---|---|---|---|---|---|---|---|---|---|
| Flop bets | 570 | 0.50 | 9% | **67%** | 0 | 19% | 0 | 5% | 0% |
| Turn bets | 365 | 0.50 | **32%** | 36% | 2% | 17% | 8% | 6% | 1% |
| River bets | 262 | 0.75 | 0 | **45%** | 18% | 16% | 10% | **8%** | 5% |
| Flop raises (increment ÷ pot after call) | 58 | 0.50 | 0 | 59% | 7% | 26% | 2% | 7% | 9% |

**Humans, for contrast.** On the flop the pros put 29% of their bets at 0.29–0.40 and 36% at 0.40–0.55. On the turn and river their modal bucket is 0.70–0.90 (33–34%). Pluribus uses **more overbets on every street** (5–8% of bets above 1.6 pot, against 0–7% for the humans) and **more quarter-pot turn bets** (32% against 3%).

**Size vs strength.** This uses the made-hand percentile against random hands at that street, from `pluribus_targets.json → size_vs_strength`.
- Pluribus's Spearman ρ between size and strength is about 0 on every street (flop −0.08, turn −0.08, river +0.08). Its sizes don't leak strength linearly.
- They are **polarised** instead: the share of weak hands (HS < 0.5) rises from 21–27% at small sizes to 48–55% for turn and flop overbets, and the river is similar (24% → 36%).
- The humans' river ρ is +0.06, with weak-hand share rising from 5% at tiny bets to 42% at overbets.
- Elite's own bets should show the same flat-ρ, polarised-overbet profile.

## 4. How to use these targets

1. **Elite 100bb 6-max self-play sanity band.** Each Elite stat should fall inside the Pluribus 95% CI, widened by ±3 pp because of the app's different abstraction. The priority stats are RFI by position, 3-bet, fold-to-3-bet, flop c-bet, fold to c-bet, WTSD/W$SD and river bluff share.
2. **Not targets for 20bb.** At 20bb, compare against `gto_reference_numbers.md` instead.
3. **SB.** SB complete is allowed at 100bb (up to about 30%).
