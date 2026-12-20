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
