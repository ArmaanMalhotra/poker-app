# ov-hu overnight log (HU deep-stack theory floor, GTO Wizard gap)

Branch `ov-hu` from main @c85d91d. Append-only; newest at the bottom. Times are London.

## 22:57 start
- Applied `sim/archive/patches/sb-proto-elite.diff` (clean) and `turn-proto-elite.diff` (one CONFIG conflict, kept both) with `git apply -3`.
  All new switches default off (sbV5F 0, sbFlopSizes/sbTurnSizes/sbRivSizes null, bbGift 0), in one "ov-hu" CONFIG block.

## 23:00 GTO Wizard log mining (offline, bbfix.jsonl 11,984 hands @1ce8f7b; scratch scripts mine.py / nodes.py / fold.py / pre.py / bbrrr.py)
Server AIVAT reproduces: BB -24.3 +- 5.4, SB -2.5 +- 7.1 bb/100 of position hands.
Caveat: per-hand server AIVAT does not correct for Elite's own hole cards (a preflop BB fold is a constant -0.18 whatever the hand),
so per-line AIVAT sums are not regrets. Frequencies vs GTO Wizard in the mirrored role are the main guide.

Contribution to the overall bb/100 (all hands), by Elite position x pot type: BB SRP -8.2 +- 1.7, BB 3BP -1.8, SB 3BP -1.5,
SB 4BP -1.4, BB limp -1.3, BB 4BP -0.8, SB 5BP+ -0.7, SB SRP +1.0, SB limp +1.3.

Findings, ranked by my estimate of fixable EV:
1. BB turn over-fold (SRP, facing a turn bet): fold 59% vs 0.6-0.85 pot (n 226), 69% vs 1.2-2x (n 92), 94% vs >2x (n 17).
   Flop and river folds match GTO Wizard's own BB folds at the same sizes (flop 0.33: 31 vs 30%; river 0.75: 49 vs 52%,
   overbet 63 vs 63%). Only the turn is out of line -> the "turn fold pin". Target of the turn-proto (bbGift) patch.
2. SB preflop raise wars: Elite's SB 4-bets (7.3% of 3-bets faced, as GTOW) score -5.6 +- 4.0 bb/hand (n 39), about -1.8 bb/100
   overall. In 8 hands Elite 4-bet to 22bb and FOLDED to a 5-bet to 49.5bb (AKs -18.8, AQs x2, TT, 99 x2, KQs; aivat ~ -9 each).
   Cause: the HU 200bb chart has no node for a non-all-in 5-bet (pruned), pfStrategyAt maps it to the facing-JAM node
   (label "chart HU (200bb deep)"), which at 200bb folds all but AA/KK. Same with limp / raise / 3-bet / 4-bet to 41bb: AJs folded.
   Target of sbV5F.
3. SB SRP flop c-bet sizing: Elite 0.75 pot 42% + 0.33 17% (bet 59%); GTOW-as-SB 0.33 43% + 0.75 11% + over 3% (bet 57%).
   SB turn barrel after a called c-bet: Elite 66% (0.5: 26, 1.0: 40) vs GTOW 52% (0.33 9, 0.75 26, over 16).
   Target of sbFlopSizes / sbTurnSizes.
4. BB facing a 4-bet (after its 3-bet): Elite folds 64% (n 66) vs GTOW-as-BB 28%; the pfx "preflop read" moves AT/KQ/AJ from
   ~40-60% fold to 99% fold. Calls score -4.75 +- 4.8 (n 16).

## 23:05 bbGift (turn-proto, Reach gadget) replay - INERT
`sim/bench/diag/gtowspots.js in=bbfix.jsonl snap=bbfix.snap.json caps=1 pos=BB srp=1 st=2 every=3 off=2001 max=80` with and
without `econf=bbGift:1`: 80 logged BB turn facing-bet spots (single-raised pots), range-level fold of the decision solve:
base 0.518, bbGift 1 0.515, paired -0.4 +- 0.2 pp (36 of 80 spots change at all); mean toCall/pot 0.39.
GTO Wizard's earlier actions are almost always (near-)best in Elite's observation solve, so the gifts are tiny.
Decision: bbGift stays 0. The turn fold pin is not in the gifts; see later entries.

## 23:15 sbV5F replay (SB facing a re-raise after its own 4-bet / limp-raise), scratch prespots.js
All 9 logged "SB 4-bet, faces non-all-in 5-bet" spots + 14 limp-raise/4-bet spots replayed through the bridge (bbfix snapshot):
- off: AKs fold 77%, AQs/KQs/99 fold 100%, TT fold 83% facing a 5-bet to 49.5bb (pot 99bb, 150bb behind; MDF ~72%).
- sbV5F 0.03: AK, AQs x2, KQs, TT call 99-100%; 99 x2 still fold (eq 0.26 vs top 3%, EV -3.9bb). AA unchanged (call).
- sbV5F 0.06: 99 calls too. Chose 0.03 (conservative).
The limp-raise lines are already handled by the pfx read with the final snapshot (they folded in the log with earlier stats).

## 23:20 HU200 AKo push/fold cap bug - FOUND and fixed (deepCapOrder, default ON)
Probe (scratch ako.js, test_tinyallin's spot() helper, fresh HU cash game): facing a 200bb OPEN-JAM or LIMP-JAM, Elite folded
AKo/AKs 100% ("off-chart jam: push/fold cap 2%") with call-off EV +67bb, while JJ and TT called 100%. allInCall's cap keeps
the top share = 4.3bb/depth of hands ranked by equity vs RANDOM (R.huPercentile), where 99/88 rank above AK; at 200bb the share
is 2.15%, so AK was cut and TT kept. Fix: above deepBB, rank by equity vs the top `share` of hands (what a deep jam is).
After: 200bb AA-JJ call, AK 64%, TT/AQs 0; 100bb TT+ and AK call, AQs 36% (before: AK 81%, AQs 21%). <= 25bb unchanged by scope.
Commit 2e9fb51.

## 23:25 wave 1 launched (paired dup vs elite-ref; js snapshot in scratch dup/js_w1)
common: `dup.js target=elite:machine opp=ref:machine ref=elite-ref n=2 caps=0.35 det=1 rs=1 hands=25 blocks=400 perdeal=1 perseat=1 maxsecs=10800`
- 200bb seed 601: base (`tgtconf=deepCapOrder:false` = main) and ARM (`tgtconf=sbV5F:0.03,sbFlopSizes:0.33,bbGift:1`)
- 100bb seed 602: base. (ARM at 100bb + LBR next wave.)
ARM's SB-hand difference measures sbV5F + sbFlopSizes; BB-hand difference measures bbGift (expected ~0) + session memory.

## 23:20 extra switch + tests; wave 2 chained
- `sbFlopAll` (default off): sbFlopSizes also on limped / 3-bet (SB = caller) / 4-bet flops where the SB is checked to.
  Motive: Elite's IP SB uses 0.75 pot where GTO Wizard uses 0.33 in every pot type (3BP stab 27.7% at 0.75 vs GTOW 26.3% at 0.33;
  4BP c-bet 0.75 53% vs GTOW 0.5 50%; limped 0.75 40% vs GTOW 0.5 39%).
- `sim/test_ovhu.js` (in ci.sh): deepCapOrder, sbV5F, sbFlopSizes / sbFlopAll scope checks, 20bb identical.
- Wave 2 chained (scratch dup/wave2.sh, runs from a frozen copy dup/snap1 = commit 2e9fb51 code): 100bb ARM seed 602,
  LBR 100bb (`opp=lbr:fcpa+j seed=11`) base and ARM, maxsecs 9600.
- Other findings parked (cost estimates small or no principled fix tonight): BB vs 4-bet folds 64% (GTOW 28%) via pfx read
  (~0.5 bb/100); BB vs open folds 29.5% (2.25bb) / 36% (2.75bb) = the chart's equilibrium vs a 52% opener while GTOW opens 82%
  (pfx moves it only for marginal classes; ~0.8 bb/100); SB calls flop check-raises too often (fold 20% vs GTOW 35-63%, n small).

## 23:35 scope check by det hashes (scratch ehash.js: per-table Elite action hash, det caps 40/50/60, 30 hands each)
| build / switches | HU20 e/e | HU20 e/adv | 6max20 | HU100 e/adv | HU200 e/e | 6max200 |
|---|---|---|---|---|---|---|
| main c85d91d | 51f790ab | b33aa9e8 | 208c057 | 29d5b493 | 7474d2f2 | ec863598 |
| ov-hu, deepCapOrder off (= all new switches off) | same | same | same | same | same | same |
| ov-hu, everything on (sbV5F, sbFlopSizes 0.33, sbFlopAll, sbTurnSizes 0.75/1.5, bbGift 1) | same | same | same | 7606bf3f | 47f33b15 | same |
20bb (HU and 6-max) and 6-max 200bb are bit-identical with every switch on; only heads-up deep play changes, as intended.
## 23:35 wave 3 chained (scratch dup/wave3.sh, frozen copy dup/snap2 = sbFlopAll commit): ARM2 = ARM + sbFlopAll + sbTurnSizes [0.75,1.5]
on the SAME seeds (200bb 601, 100bb 602, LBR seed 11), so it pairs with the wave 1/2 base runs and with ARM; ends by 07:00.
sbTurnSizes [0.75,1.5] = GTO Wizard's main SB turn sizes (0.75 26%, overbets 16%) in place of the tree's 0.5/1.0, same cost.

## 23:45 KEY EVIDENCE: the BB turn folds are -EV against GTO Wizard's real hands (scratch foldev.py + ev7.py)
For every logged BB decision facing a first bet in a single-raised pot, Elite's equity vs GTO Wizard's ACTUAL hole cards
(logged after each hand, never seen by Elite) and the call-down EV of calling (eq x (pot + call) - call; ignores later betting):
| street, bet size | Elite folds: n, eq, pot odds, call-down EV per fold | Elite calls: n, call-down EV |
|---|---|---|
| turn 0.33 pot | 89, 0.326, 0.199, **+1.56 +- 0.87 bb** | 76, +5.41 |
| turn 0.6-0.85 pot | 134, 0.385, 0.300, **+2.12 +- 1.27 bb** | 82, +3.76 |
| turn 1.2-2x | 63, 0.412, 0.369, +0.46 +- 3.09 | 25, +5.78 |
| river 0.6-0.85 | 98, 0.240, 0.286, -0.54 +- 2.95 | 83, +3.76 |
| river pot | 59, 0.254, 0.333, -0.50 +- 5.12 | 30, +9.43 |
River folds are calibrated (~0); turn folds give up ~+1.5-2 bb each (an upper bound: river betting is ignored, but the
river folds show Elite does not lose that back later). ~290 turn folds per 12k hands -> on the order of 2-4 bb/100 overall.
This is the largest single fixable leak found tonight, and bbGift does not touch it.

## 23:50 bbTurnPg / bbTurnTau (default off), commit after this entry
Turn-only version of bb-belief's bbGadPg: the turn safe gadget's entering decision is the Bayesian model (observation
likelihood ^ bbTurnTau) with weight bbTurnPg; the beliefs themselves are not tempered (bb-belief's arm T, which tempered all
beliefs, failed its gates). Replays of the 80 turn spots (pg 1 tau 1; pg 1 tau 0.5; pg 0.5 tau 0.5) and a river control are
queued at the start of wave 2 (wave2.sh rewritten; LBR ARM gets the remaining time of that slot).

## 23:40 bbTurnPg smoke (6 turn spots, pg 1 tau 0.5 vs base, same spots): range fold 0.512 -> 0.414 (per spot: .625->.723,
.567->.426, .654->.518, .361->.205, .408->.353, .457->.258). The switch works; full 80-spot replays queued in wave 2.

## 23:45 same call-down test, replication and the SB side
- Older build (main.jsonl, 12.7k hands), BB turn folds: vs 0.33 pot +2.12 +- 1.06 bb (n 80), vs 0.75 pot +1.27 +- 1.28 (n 113),
  vs 1.2-2x +1.28 +- 3.06 (n 77). Replicates.
- Elite SB facing BB turn bets (bbfix): folds vs 0.33 +2.04 +- 1.85 (n 42), vs 0.75 +0.98 +- 1.69 (n 57): same sign, n.s.
- SB river folds: -1.7 to -4.4 bb (correct folds). The turn is where both seats over-fold.

## 23:46 PLAN B (the turn evidence outranks the SB sizing arm)
Killed the 200bb ARM run (33 min in) and the chained wave scripts. New single arm ALL, so one run measures both seats:
`ALL = sbV5F:0.03, sbFlopSizes:0.33, sbFlopAll:true, sbTurnSizes:0.75;1.5, bbTurnPg:1, bbTurnTau:0.5` (+ deepCapOrder, default on).
Its BB-hand difference vs base is the turn fix (the only BB-side change); its SB-hand difference is the SB set.
Scratch dup/plan.sh (frozen code copy dup/snap4 = bbTurnPg commit):
- now: 200bb ALL seed 601 (pairs with the running w1_200_base), maxsecs 10800; then LBR 100bb ALL until 06:45.
- when w1_200_base ends: turn replays (pg1 tau1, pg1 tau0.5, pg0.5 tau1; river control), then LBR 100bb base until 06:45.
- when w1_100_base ends: 100bb ALL seed 602, maxsecs 10800.
pg 1 / tau 0.5 chosen from the 6-spot smoke (-10 pp), aiming at the turn fold reaching about alpha + 3 pp.

## 00:00 calibration of the call-down test: GTO Wizard's OWN BB folds (scratch foldev_g.py)
The call-down EV overstates folds when streets remain (no realisation discount): Elite's BB flop folds show +0.93 +- 0.22 (0.33 c-bet)
and +0.75 +- 0.58 (0.75). The fair yardstick is a near-equilibrium folder in the same seat: GTO Wizard as the BB facing Elite's turn bets:
- bbfix: vs 0.5 pot -0.00 +- 0.89 bb (n 108), vs pot -0.24 +- 1.62 (n 94); older log: +0.80 +- 1.23, -0.12 +- 1.72.
- GTOW river folds: -1.5 to -6 (correct).
So a near-GTO BB's turn folds sit at ~0, Elite's at +1.6 / +2.1 bb: the BB turn over-fold is real, not an artefact of the metric.

## 01:52 resumed after the usage-limit pause
Checked: w1_200_base, w1_100_base (since 23:12) and b_200_all (since 23:46) still running; plan.sh chain alive and waiting.
Also added (00:00, committed): `turnPgSB` (default off, the turn gadget for the SB seat) and bbTurnPg scope tests in test_ovhu.js.

## 02:13 base runs done
- w1_200_base (200bb seed 601, = main): 2,200 deals, Elite vs elite-ref +39.7 +- 33.7 bb/100 (dup+AIVAT), 285 ms/decision.
- w1_100_base (100bb seed 602): 2,175 deals, +26.0 +- 25.0.
plan.sh moved on: turn replays then LBR base (slot 2); 100bb ALL (slot 3).

## 02:30 turn-gadget replays (80 BB turn facing-bet spots, same spots/seeds as the bbGift replay; scratch spotev.py for real hands)
| variant | range fold (base 0.518, alpha 0.391) | paired diff | Elite's real hand: folds (base 45) | call-down value vs GTOW's real hand, per spot |
|---|---|---|---|---|
| bbGift 1 | 0.515 | -0.4 +- 0.2 pp | 45 | -0.19 +- 0.46 bb (2 changed) |
| bbTurnPg 1, tau 1 (pure Bayes entering) | 0.525 | +0.7 +- 1.3 pp | 46 | -0.39 +- 0.64 (9 changed) |
| **bbTurnPg 1, tau 0.5** (in ALL) | **0.413** | **-10.6 +- 2.1 pp** | 39 | +0.29 +- 0.86 (8 changed) |
The tempering is what moves the turn fold (to alpha + 2 pp); dropping the gadget alone does not.

## 02:50 pg 0.5 / tau 1 replay: fold 0.519 (+0.0 pp, 12 spots change) - no effect. River control (30 BB river spots, ALL's
bbTurnPg 1 / tau 0.5): 0 of 30 spots change, fold 0.578 both: the switch is turn-only, as designed.

## 02:50 RESULT 200bb ALL vs base (seed 601, paired per deal, dup + AIVAT-lite, bb/100, 95% CI)
| | deals | ALL - base | identical deals |
|---|---|---|---|
| all | 2,200 | -2.2 +- 19.9 | 1,824 |
| BB hands (turn fix only) | 2,200 | +1.9 +- 19.2 | 2,104 |
| SB hands (sbV5F, sizes) | 2,200 | -6.3 +- 35.0 | 1,900 |
Base +39.7 +- 33.7, ALL +37.5 +- 34.4. No detectable change. elite-ref reaches the BB turn-facing-bet node in only ~96 of 2,200
deals (it barrels the turn rarely), so this gate can only say "no large regression" for the turn fix.

## 05:15 RESULT 100bb ALL vs base (seed 602, paired on the 1,950 common deals)
| | ALL - base | identical deals |
|---|---|---|
| all | +18.1 +- 26.6 | 1,554 / 1,950 |
| BB hands (turn fix) | +18.0 +- 30.4 | 1,868 |
| SB hands (sbV5F, sizes) | +18.2 +- 40.2 | 1,607 |
Positive point estimates on both seats, not significant. Queued rep2.sh (more turn replays, 2 x 160 new spots) now runs in this slot.

## 05:50 turn replay batch 2 (160 new spots, off=2002): range fold 0.535 -> 0.422 (-11.3 +- 1.6 pp, alpha 0.406);
Elite's real hand folds 94 -> 72; call-down value vs GTOW's real hand +0.71 +- 0.73 bb per spot (26 spots change).

## 06:22 turn replay batch 3 (155 spots, off=2000): fold 0.527 -> 0.413 (-11.4 +- 1.5 pp); real-hand folds 97 -> 71;
call-down value +1.01 +- 0.99 bb/spot.
POOLED, 395 GTO Wizard BB turn facing-bet spots (3 disjoint batches): range fold 0.528 -> 0.416 (-11.2 +- 1.0 pp; alpha 0.402);
Elite's real-hand folds 236 -> 182; call-down value of the changed decisions vs GTO Wizard's actual hands
**+0.74 +- 0.52 bb per spot** (62 spots change). An upper bound (river betting ignored), but GTO Wizard's own turn folds score ~0
on the same metric. Scaled to ~550 such spots per 12k hands: up to ~+3 bb/100 vs GTO Wizard.

## 06:30 defaults set, tests, hashes
- `sbV5F` default 0 -> 0.03 (bug fix; part of ALL, no measurable loss). `deepCapOrder` stays on. Everything else off.
- All 17 ci.sh tests + test_bbaggr + test_bbbelief pass under jsc (incl. new test_ovhu).
- Det hashes with the shipped defaults equal main on all 6 tables (HU20 x2, 6max20, HU100, HU200, 6max200): within 30 hands
  no 5-bet / off-chart deep jam occurs, so shipped play only differs in those rare spots.

## 06:50 RESULT LBR 100bb (opp=lbr:fcpa+j seed 11, ~4 h each), ALL vs base, 2,025 common deals
| | ALL - base | identical deals |
|---|---|---|
| all | **-40.4 +- 38.4** | 1,124 |
| BB hands | **-108.4 +- 52.6** (significant loss) | 1,698 |
| SB hands | +27.5 +- 56.1 | 1,349 |
Base +46.1 +- 38.1, ALL +2.5 +- 40.5. The BB loss is what bb-belief's tempered arm T showed (-122 +- 119): flatter turn beliefs
call LBR's value-heavy turn bets. => bbTurnPg FAILS the LBR gate: stays OFF.
Because deepCapOrder can also act on BB hands vs LBR (LBR open-jams), two 21-minute LBR runs on the same seed were started at
06:49 to attribute it: shipped defaults (deepCapOrder + sbV5F) and turn-only (bbTurnPg 1 / tau 0.5 alone).

## 07:12 LBR attribution (21-minute runs, same seed 11, paired with b_lbr_base on the first 400 deals)
| arm | all | BB hands | SB hands | identical deals |
|---|---|---|---|---|
| shipped defaults (deepCapOrder + sbV5F 0.03) | -4.1 +- 6.0 | -9.1 +- 11.7 | +0.9 +- 2.8 | 393 / 400 |
| turn fix only (bbTurnPg 1, tau 0.5) | -56.6 +- 82.5 | -109.1 +- 131.3 | -4.0 +- 99.9 | 338 / 400 |
| ALL (from the 4 h run, same 400 deals) | -58.4 +- 101.3 | -134.7 +- 133.2 | +17.9 +- 149.4 | |
The LBR BB loss is the turn fix; the shipped bug fixes change 7 of 400 LBR deals, no measurable loss.
07:13: no new experiments after this point. Final report: research/overnight/hu.md.
