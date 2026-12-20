# ov-hu: heads-up deep-stack theory floor (GTO Wizard gap), overnight 2026-12-20/21

DRAFT (filled in as results arrive). Branch `ov-hu` from main @c85d91d. Running log with every command:
`research/overnight/hu-log.md`. Nothing merged, pushed or deployed; no GTO Wizard / Slumbot calls (offline log mining only).

## 1. Where the GTO Wizard gap is (offline mining of `bbfix.jsonl`, 11,984 hands, build 1ce8f7b)

The server's per-hand AIVAT does not correct for Elite's own hole cards (every preflop BB fold scores the same -0.18), so
per-line AIVAT sums are biased by hand strength and are not regrets. Two unbiased tools were used instead:
(a) frequencies vs GTO Wizard's own play in the mirrored role, and (b) the **call-down EV of Elite's folds against GTO
Wizard's actual hole cards** (logged after every hand, never visible to Elite): eq x (pot + call) - call, ignoring later betting.

| leak | evidence | size (rough) |
|---|---|---|
| **BB folds too much on the TURN** | folds vs a 0.33-pot turn bet had call-down EV **+1.56 +- 0.87 bb** each (n 89), vs 0.75 pot **+2.12 +- 1.27** (n 134); replicated on the older 12.7k-hand log (+2.12 +- 1.06, +1.27 +- 1.28). River folds are calibrated (-0.5). Range fold on 80 replayed turn spots 0.518 vs alpha 0.39. | ~290 turn folds / 12k hands: **2-4 bb/100** |
| SB 4-bets, then folds to a small 5-bet | 8 hands: 4-bet to 22bb, fold to 49.5bb (AKs, AQs x2, KQs, TT, 99 x2), ~-9 bb AIVAT each; the 200bb chart has no non-jam 5-bet node, so it was read as a 200bb jam | ~0.6 bb/100 |
| SB flop/turn sizing | IP SB c-bets 0.75 pot 42% / 0.33 17%; GTO Wizard 0.33 43% / 0.75 11%. Turn barrel after a called c-bet 66% (0.5/1.0) vs GTOW 52% (0.75 26%, overbets 16%) | unknown |
| HU200 AK push/fold cap bug | vs a 200bb open-jam or limp-jam AK folded 100% while TT/JJ called (humans only; GTO Wizard never jams 200bb) | humans |
| parked | BB vs 4-bet folds 64% (GTOW 28%, pfx read); BB vs open folds 29.5-36% (chart equilibrium vs a 52% opener; GTOW opens 82%); SB calls flop check-raises too often (small n) | ~0.5-0.8 bb/100 each |

## 2. What changed (all in `js/ai/elite.js`, one "ov-hu" CONFIG block; every switch scoped to heads-up hands deeper than deepBB = 25bb)

## 3. Results

## 4. Switches: on / off and why

## 5. Next steps
