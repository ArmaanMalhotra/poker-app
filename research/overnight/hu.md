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

| switch | what it does | default |
|---|---|---|
| `deepCapOrder` | **bug fix (HU200 AKo push/fold cap)**. Facing an off-chart jam (open-jam, jam over a limp) deeper than 25bb, `allInCall`'s push/fold cap kept the top 4.3bb/depth of hands ranked by equity vs *random*, where 99/88 outrank AK; at 200bb (2.15%) AK folded 100% with +67bb call-off EV while TT/JJ called. Now ranked by equity vs the top-`share` range: at 200bb AA-JJ call, AK 64%, TT/AQs fold; at 100bb TT+ and AK call (AK was 81%). | **on** |
| `sbV5F` (from sb-proto) | SB facing a non-all-in re-raise after its own 4-bet / limp-raise: call at least as often as equity vs the top `sbV5F` of hands pays (logistic). Fixes the folds of AK/AQs/KQs/TT to a 49.5bb 5-bet. 0.03 chosen by replaying the 23 logged spots (0.06 also calls 99). | see section 4 |
| `sbFlopSizes`, `sbTurnSizes`, `sbRivSizes` (from sb-proto) | SB = preflop raiser, SRP, checked to: root bet sizes. Tested `sbFlopSizes [0.33]`, `sbTurnSizes [0.75, 1.5]`. | off |
| `sbFlopAll` (new) | `sbFlopSizes` on every flop the SB is checked to (limped, 3-bet as caller, 4-bet). | off |
| `bbGift`, `bbGiftCap`, `bbGiftSt` (from turn-proto) | Reach gadget: lower the safe gadget's alt by the opponent's earlier "gifts". Inert: -0.4 pp turn fold on 80 GTO Wizard spots. | off |
| `bbTurnPg`, `bbTurnTau` (new) | the BB's TURN safe gadget facing the IP bet: entering decision = observation likelihood ^ tau with weight pg (beliefs untouched; flop, river, SB unchanged). pg 1 / tau 0.5: turn range fold 0.518 -> 0.413 (alpha 0.391) on 80 replayed GTO Wizard spots. | see section 4 |
| `turnPgSB` (new) | the same turn gadget for Elite as the SB. Untested. | off |

Tests: `sim/test_ovhu.js` (added to `sim/ci.sh`). Scope: per-table det hashes (log, 23:35) show HU 20bb, 6-max 20bb and 6-max 200bb
bit-identical with every switch on; with them off the branch equals main on every table.

## 3. Results

**Paired duplicate vs elite-ref** (`dup.js target=elite:machine opp=ref:machine ref=elite-ref n=2 caps=0.35 det=1 rs=1 hands=25
perdeal=1 perseat=1 maxsecs=10800`; base = `tgtconf=deepCapOrder:false` = main; ALL = `sbV5F:0.03, sbFlopSizes:0.33,
sbFlopAll:true, sbTurnSizes:0.75;1.5, bbTurnPg:1, bbTurnTau:0.5` + deepCapOrder). Per-deal paired differences, dup + AIVAT-lite,
bb/100 +- 95% CI. The BB-hand difference is the turn fix alone (the only BB-side change); the SB-hand difference is the SB set.

| test | deals | ALL - base: all | BB hands | SB hands | identical deals (all / BB / SB) |
|---|---|---|---|---|---|
| 200bb, seed 601 | 2,200 | -2.2 +- 19.9 | +1.9 +- 19.2 | -6.3 +- 35.0 | 1,824 / 2,104 / 1,900 |
| 100bb, seed 602 | 1,950 | +18.1 +- 26.6 | +18.0 +- 30.4 | +18.2 +- 40.2 | 1,554 / 1,868 / 1,607 |
| LBR 100bb (fcpa+j, seed 11) | LBR_ROW |
| 20bb (HU and 6-max) | det hashes bit-identical with every switch on (no bench needed) | | | | |

Base levels: 200bb +39.7 +- 33.7, 100bb +26.0 +- 25.0 vs elite-ref.

**Turn fix, offline on GTO Wizard's own spots** (`sim/bench/diag/gtowspots.js`, bbfix snapshot, caps 1, 395 BB turn facing-bet spots
in single-raised pots from three disjoint hand samples; scratch `spotev.py` scores Elite's actual decision against GTO Wizard's
actual hand):

| variant | turn range fold (alpha 0.402) | paired change | real-hand folds | call-down value of changed decisions |
|---|---|---|---|---|
| base | 0.528 | | 236 | |
| bbGift 1 (turn-proto) | | -0.4 +- 0.2 pp (80 spots) | | -0.19 +- 0.46 bb/spot |
| bbTurnPg 1, tau 1 | | +0.7 +- 1.3 pp (80) | | -0.39 +- 0.64 |
| bbTurnPg 0.5, tau 1 | | +0.0 pp (80) | | |
| **bbTurnPg 1, tau 0.5** | **0.416** | **-11.2 +- 1.0 pp** | **182** | **+0.74 +- 0.52 bb/spot** |
River control: 0 of 30 BB river spots change.

## 4. Switches: on / off and why

## 5. Next steps
