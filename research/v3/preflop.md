# Preflop (branch v3-preflop)

## What was wrong
1. **Behind a raise and a cold call Elite could not call.** The 5-max and 7+ charts have no call there at all, the 6-max chart
   only a rarely visited one for the big blind. The BB folded 69-90% of all hands. Strong players fold 53%.
2. **Every open size was read as the chart's size.** The size mapping needs the all-in branch, which is pruned from most nodes,
   so the BB at 20bb folded 33% against 2x, 3x, 4x and 5x alike.
3. **Lines on no chart went to the reads fallback**, which squeezed or re-raised 53-100% of hands: 53% over an open and two
   callers, every hand including 72o over a limp-re-raise.
4. **A rare chart node was noise:** HJ facing a small-blind jam over its own open and a call called with T9s 86%, QTo 94%.
5. Heads-up at 200bb the charts fold too much: BB against 2.5bb 37% (GTO Wizard's archived decisions: 26%), SB against a
   3-bet 61% (49%), BB against a 4-bet 41% (23%, only 77 decisions).

## What changed
`P.PreSolver` (end of `js/ai/solver.js`) solves the rest of the preflop betting on the fly for all 169 hand classes, from the
real bets, stacks and dead money, with the ranges the actions so far imply. `rsWhy` in `js/ai/elite.js` decides when: any cold
caller in front, a limper then a raise, a raise more than 1.18x / less than 0.8x the chart's size, a short raiser, a pruned or
missing node, and (cash only) an all-in with players still to act that the chart does not have or that follows a cold call.
Beliefs after the flop use the same solutions. Paths are tagged `pre:solve:<why>`.

| Switch | Default | |
|---|---|---|
| `pfRS` | on | the on-the-fly solve. `false` = the old behaviour everywhere |
| `pfV3` | on | loader for re-solved charts in `js/ai/pf/v3/` (see "Heads-up charts") |
| `pfRSLimp` | 0 | 1 = also solve unraised pots with limpers |
| `pfRSBB` | off | also solve the BB against a single raise; good at 100bb, unproven elsewhere, skips the per-player exploit step |
| `pfRSOpt` | | trigger thresholds; `model` overrides the realisation model |

**How much of its equity a hand realises** is the one thing a preflop solve has to assume. It is now fitted to data:
- Heads-up part: half of GTO Wizard's ~12k archived 200bb decisions; better than the old charts on the other half at all four
  nodes (mean log-likelihood -0.34 / -0.68 / -0.54 / -1.14 against -1.56 / -1.25 / -1.10 / -1.77).
- The multiway equity formula was far too steep (three-way 72o 12% for a true 19%, AA 87% for 74%). Corrected against Monte Carlo.
- 6-max part (a cold caller realises less; everyone realises less in a multiway pot): four numbers set by hand on the
  published Pluribus match, Pluribus and the professionals together, 100bb.

## Evidence
**Against the real decisions in the Pluribus match** (fold/call/raise %; ll = mean log-likelihood, higher is better).
The rows with callers, and SB / BTN against an open, were used for fitting, so they show fit, not proof. The BB rows without callers were not used
by the 6-max fit: they are a real test of the heads-up part.

| Spot | n | Real | Charts | Now | ll charts | ll now |
|---|---|---|---|---|---|---|
| BB, open + 1 caller | 1044 | 53/41/7 | 81/13/6 | 54/39/7 | -1.40 | -0.65 |
| BB, open + 2 callers | 84 | 55/40/5 | 42/9/48 | 43/52/5 | -1.85 | -0.51 |
| SB, open + 1 caller | 684 | 83/10/7 | 93/0/7 | 88/5/7 | -0.56 | -0.39 |
| BTN, open + 1 caller | 253 | 87/6/6 | 95/0/5 | 86/5/9 | -0.39 | -0.21 |
| BB v UTG (not fitted; only with pfRSBB) | 1082 | 57/40/3 | 64/31/6 | 56/39/4 | -0.84 | -0.59 |
| BB v HJ (same) | 1060 | 49/46/5 | 54/41/5 | 48/47/4 | -0.84 | -0.63 |
| BB v CO (same) | 1294 | 45/48/7 | 46/47/7 | 45/49/6 | -0.86 | -0.67 |
| BB v BTN (same) | 1521 | 38/50/12 | 36/52/12 | 45/45/10 | -0.76 | -0.68 |
| BB v SB (same) | 830 | 28/58/14 | 38/48/14 | 28/60/13 | -0.97 | -0.75 |

**Share of all hands folded behind an open and one caller, before -> after**

| Spot | no ante | 1bb ante |
|---|---|---|
| 6-max 20bb BB, UTG 2.1x + HJ call | 84 -> 40 | 69 -> 11 |
| 6-max 20bb BB, UTG 2.1x + SB call | 83 -> 53 | 64 -> 31 |
| 6-max 20bb BB, HJ + CO | 82 -> 37 | 60 -> 8 |
| 6-max 20bb BB, HJ + BTN | 78 -> 33 | 56 -> 6 |
| 6-max 20bb BB, CO + BTN | 75 -> 31 | 51 -> 3 |
| 6-max 20bb BB, BTN + SB | 69 -> 40 | 55 -> 25 |
| 6-max 20bb SB, HJ + BTN / CO + BTN | 91 -> 85 / 89 -> 84 | 87 -> 77 / 84 -> 76 |
| 5-max 20bb BB, UTG + CO / CO + BTN / BTN + SB | 90 -> 32 / 88 -> 29 / 81 -> 40 | 87 -> 5 / 82 -> 1 / 75 -> 23 |
| 6-max 40bb BB, HJ + CO / BTN + SB | 84 -> 48 / 71 -> 56 | 69 -> 34 / 60 -> 39 |
| 6-max 100bb BB, UTG + HJ / HJ + CO | 87 -> 63 / 84 -> 55 | 75 -> 42 / 68 -> 38 |
| 6-max 100bb BB, CO + BTN / BTN + SB | 76 -> 46 / 69 -> 62 | 61 -> 35 / 55 -> 44 |
| 6-max 100bb BTN, HJ + CO | 93 -> 86 | 89 -> 80 |

The multiway fit is at 100bb without antes. At 20bb and with antes it is an extrapolation: cheap calls make very wide defence
right in principle, but 1-11% folds with an ante may be somewhat too loose.

**Other spots, 6-max 20bb** (fold/call/raise/jam)

| Spot | Before | After |
|---|---|---|
| BB v BTN 3x / 4x / 5x | 33/52/0/15 for all three | 61/23/0/16, 71/15/0/15, 80/7/0/13 |
| BB, open + 2 callers | 38/9/53/0 | 14/79/0/7 |
| HJ (opener) facing that squeeze to 8bb | fallback | 91/7/0/2 |
| CO (caller) facing squeeze + jam | fallback | 96/4/0/0 |
| HJ facing an SB jam after its open and a call | 58/42 | 96/4 |
| BTN facing a limp-re-raise to 9bb | 0/0/100/0 | 0/93/0/7 |

**Speed and accuracy of the solve:** 5-20 ms with two players, 1-2 s with six or seven players still in (laptop under heavy
load, not measured idle). Five times the iterations changes the answer by at most 0.01bb of EV in the spots tried.

**Play tests.** One paired on/off test was run, with the *first* version of `pfRS` (6-max 20bb, 240 deals each, bb/100): beginner
-12.3 +- 18.2, h:low +3.7 +- 9.2, h:hhq +1.9 +- 8.6, h:pros +2.6 +- 9.5, advanced -1.2 +- 4.5. Nothing significant either way.
The final version has not been played: the CPU queue was full. The beginner number should be repeated first.

## Heads-up charts
Heads-up had no charts below 100bb (it used 5-max ones, with the small blind out of position after the flop) and noisy ones above.
`sim/solve_hu.js` now solves 6-200bb without an ante and with a 1bb ante, for opens of 2, 2.25, 2.5 and 3bb, in about a minute;
`sim/build_pf_v3.py` packs them (108 files, 274 KB, two or three loaded at a time). From 60bb without an ante the small blind raises or
folds, as GTO Wizard does almost always. It opens 2bb up to 30bb deep, 2.25bb up to 75bb, 2.5bb deeper.

| Heads-up, fold/call/raise/jam | Before | Now | Reference |
|---|---|---|---|
| 200bb SB first in | 13/34/52/0 | 17/0/83/0 | GTO Wizard's play: opens 82, limps 4 |
| 200bb BB v 2.5bb | 36/46/18/0 | 27/55/18/0 | GTO Wizard 26/56/18 |
| 200bb SB v 3-bet to 11bb | 58/32/9/1 | 56/35/8/0 | GTO Wizard folds 49 to 8.35bb |
| 200bb BB v 4-bet to 25bb | 72/23/5/0 | 39/50/11/0 | GTO Wizard folds 23 to 22bb (n 77) |
| 40bb SB first in | 34/33/33/0 | 8/40/52/0 | published, 0.25bb ante: 3/44/53/0 |
| 20bb SB first in | 28/48/14/10 | 7/66/26/1 | same: 1/73/25/1 |
| 10bb SB first in | 30/26/0/44 | 17/53/0/30 | same: 10/61/0/29 |

**After the merge (v3-integ).** Hands that never take the line to a node had an even split there (72o facing a 5-bet: 34/34/31). Elite can get
there through its exploit step, so `sim/solve_hu.js` now fills those hands from their regrets and the charts were rebuilt: only hands with under 2% reach
changed. In the browser the on-the-fly solve runs in slices (`rsJob`, longest 32 ms in Chrome, up to 1.2 s in total for one decision).
How loose is the wide defence? 200bb BB v 2bb folds 12.8%; there is no reference at that size, but at 2.5bb the same chart folds 27.3% against GTO Wizard's
26.1% (6342 hands). 20bb BB with an ante behind an open and a call folds 11.3% (UTG + HJ) and 1.2% (CO + BTN); lowering the multiway realisation from 0.86
to 0.75 / 0.65 gives 23 / 29% and 9 / 21%, for calls worth at most about 0.2bb either way.

Known weak spots: at 20bb the BB jams too much against a small raise (26-29% against about 19% published), and at 10bb the SB
still folds a little too much. The published table has a small ante, so part of the gap in the short-stack rows is expected.

**Tests.** The first full `sim/partest.sh` run passed except `benchfix`, `ovhu`, `bbbelief` and `m0fix`. Their failing checks pin
decisions of the old charts (e.g. "heads-up 20bb keeps the 5-max chart"). The first three now run with `pfV3` off (`benchfix` and
`ovhu` also with `pfRS` off), so they still test their own mechanisms but not the new defaults; `m0fix` checks both. Two pinned
decisions really changed at 200bb heads-up: KK facing a 4-bet no longer always jams, and the small blind that 4-bet calls a 5-bet to
49.5bb with 99 (before: the `sbV5F` rule folded it). No reference was available for either. Tier hash `99d31d41`, unchanged.

## If v3-bughunt's pricing (`bhCallers`, `noOvercall`, `extraCallers`) is merged too
`pfRS` should win where both apply: it prices fold equity, re-raises and players behind, and matches the real decisions above;
`extraCallers` prices a call only. The hooks already sit in that order (`rsDecide` runs before the chart lookup and returns), so
keep the `rsWhy` / `rsDecide` lines above the `extraCallers` line. `extraCallers` stays useful as the fallback when `rsDecide`
returns null or `pfRS` is off, and `mwEq` for the all-in calls `allInCall` still makes (all tournament all-ins, and cash all-ins
with nobody behind). In the all-in block the order should be: tiny all-ins, `pfRS` (cash, players behind), chart, `allInCall`.

## Left to do
- Repeat the paired tests with the final code, beginner first; LBR against the wider BB defence.
- `rsDecide` ignores what is known about the individual opponents; the charts' exploit step should be added to it.
- Re-solve the 5-, 6- and 9-max charts with this model. `sim/solve_preflop.js fit=1` still lacks the cold-caller and multiway
  terms and would call far too much; port them first.
- Limped pots still use the chart with limpers as dead money. The human limp and continuing ranges in `rsRange` are guesses.

Reproduce: `pfspots.js` (spot tables), `pfmw_fit.js` (Pluribus comparison), `pfhu_hv.js` and `pfhu_shallow.js` (heads-up),
`pfmw_eq.js` (multiway equity), `pfrs_time.js`, `pfcover.js`, all in `sim/bench/diag/`; regression test `sim/test_v3preflop.js`.

## Openers facing a 3-bet (added after the Claude matches)
Three match reports said Elite calls small 3-bets too often. The fit above never included that decision, so it was checked on the
Pluribus match (6-max, 100bb, everyone else folded; Pluribus and the professionals together; `sim/bench/diag/pfop3.js`).

| Opener | n | Real f/c/r | Charts | Solve before | Solve now | ll charts | ll before | ll now |
|---|---|---|---|---|---|---|---|---|
| in position, not UTG, held-out half | 418 | 48/40/12 | 40/45/15 | 38/52/10 | 51/39/10 | -0.90 | -0.98 | **-0.80** |
| out of position, not UTG, held-out half | 246 | 41/43/15 | 33/45/22 | 50/36/14 | 46/41/14 | -1.21 | -0.92 | **-0.85** |
| UTG, in position | 84 | 42/48/11 | 35/45/20 | 43/47/10 | 56/33/10 | **-1.10** | -1.39 | -1.40 |
| UTG, out of position | 221 | 36/49/15 | 28/50/22 | 51/34/14 | 49/37/14 | **-1.11** | -1.22 | -1.19 |

- `pfRSOpt.model3 {kip: 1.4, ip: 0.15}`: the in-position player realises less in a re-raised pot. Fitted on the other half (408 + 248
  decisions). Used in every solve with two players left after a re-raise, at tables of 3 or more.
- `pfRSOpt.deep3: 60`: from 60bb, an opener that was not first to act uses the solve instead of the chart. UTG keeps the chart, because
  the solve reads UTG's range as too tight. That exception was chosen after seeing the table.
- At 20bb the change is small: K-T offsuit still calls a small 3-bet, on price. There is no real data at that depth to say whether that is right.
- No chip result: this is closeness to strong players, not a match.
