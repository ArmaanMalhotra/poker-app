# v3-turnfix: why the big blind over-folds the turn (heads-up, 100-200bb)

Branch `v3-turnfix`, continuing `research/overnight/hu.md`. Offline only: replays of `bbfix.jsonl` (12k logged hands against GTO Wizard, with its real cards), no network play.

**In short.** Elite, as the big blind, still folded too much to turn bets after the new turn solver: 51.8% of its range against a break-even point of 40.2%. The new solver was not reaching the number that decides the fold. Elite first solves the bettor's side (the "observation" solve), and that solve was too big for its limit, so it kept the old k4 leaf. **`v3TurnObs` (new, ON for hands deeper than 25bb) gives it a thinner tree that plays every river card.** The fold falls to 48.6% (-2.9 +- 0.8 pp), Elite gets slightly harder to exploit, and it takes no longer. About three quarters of the excess is still there. It comes mostly from how Elite reads the size of a bet; the fixes for that stay off.

## 0. What is on: `v3TurnObs`

Turn sizes 0.75 pot plus the bet actually made, two raises on the turn, one river bet (0.75 pot or all-in) and no river raise; at most 2,500 nodes and 80 iterations. It is used only when the full tree is over the old limit. If a machine gets through fewer than 30 iterations, its limit falls by itself.

Same code (v3-next 40c81fe), same 120 logged GTO Wizard spots, 200bb. Times are real solve times on this Mac while other jobs were running:

| observation solve | range fold (break-even 0.402) | change | observation + decision, median / p95 |
|---|---|---|---|
| k4 leaf (before) | 0.515 | | 1.23 / 1.98 s |
| 3 turn raises | 0.486 | -3.0 +- 0.8 pp | 1.44 / 2.53 s |
| **2 turn raises (shipped)** | **0.486** | **-2.9 +- 0.8 pp** | **1.04 / 1.88 s** |
| 2 raises, 0.5 and 1.0 pot (103 spots) | 0.491 | -2.0 +- 0.6 pp | 1.68 / 2.70 s |

- By size: 0.33 pot -4.8 +- 1.7 pp, 0.75 pot -2.3 +- 0.9, overbets -0.9 +- 0.8.
- **Fresh spots:** 60 spots not used to choose the setting: 0.496 -> 0.467, **-2.9 +- 0.9 pp**. During this batch the machine was about 3x slower for the same work (observation median 1.30 s instead of 0.43 s), and the pair took 3.0 s median, 4.6 s p95. So the 1.88 s p95 above holds for a moderately busy Mac, not a saturated one. In the app the turn's hard 2.5 s stop still applies, so a slow machine gets fewer iterations, not a longer wait.
- **100bb, quieter machine (final build, 2 x 60 hands, four other jobs running):** observation + decision median 1.9-2.1 s, slowest 5% 2.4-2.5 s; with the switch off 1.2-1.4 s and 1.7-2.1 s. So it costs about 0.7 s and just fits the 2.5 s limit. The busy-machine run below did not.
- **100bb, saturated machine:** over the limit. In self-play on a saturated machine (load 16-19) the pair took 2.9 s median, 4.9 s p95 (18 turn answers, all on the thin tree). That is over the 2.5 s target, but no run without the switch finished under the same load, so how much is the switch and how much the machine is unknown. Run `sim/bench/diag/turntime.js` on an idle machine, with and without `econf=v3TurnObs:null`.
- **Exploitability** (`turnexp.js`, now through Elite's real decision code, 24 spots): a player who knows Elite's strategy gains 11.15% of the pot with the best size, against 11.86% before (**-0.70 +- 0.48**). By size: 0.33 pot -0.37 +- 0.29, 0.75 pot -0.21 +- 0.23, 1.5 pot +0.03 +- 0.37, all-in -0.81 +- 0.66.
- **Not shown to win money.** On these spots Elite's real hands change the decision too rarely: call-down value +0.10 +- 0.43 bb per spot. No match or LBR run was made.
- At 20bb nothing changes. Some 20bb turn trees are over the limit too, so it may help there, but that was not measured.

**Size smoothing** (`sizeSmooth`, off): share 30% of the size choice between hands when reading a bet of up to 1x pot. It does not fit GTO Wizard's real hands significantly better: +0.09 +- 0.10 log units per hand (39 spots). It cannot move the turn fold directly either, because the safe gadget does not use the belief update.

## 1. Diagnosis: what v3Turn alone did (before `v3TurnObs`)

`sim/bench/diag/gtowspots.js`, big blind facing a turn bet in single-raised pots, same spots and seeds, caps 1. "Call-down value" scores Elite's real decision against GTO Wizard's real hand, ignoring river betting.

| setting | spots | range fold | change vs v3Turn off | call-down value of the changed decisions |
|---|---|---|---|---|
| `v3Turn` off | 120 | 0.523 (break-even 0.402) | | |
| **`v3Turn` on, as shipped** | 120 | 0.518 | **-0.5 +- 0.3 pp** | -0.08 +- 0.51 bb/spot (n.s.) |
| `v3Turn` on, observation solve also plays the river out | 80 of the 120 | 0.495 (off: 0.526; break-even 0.409) | **-3.2 +- 0.6 pp** | +0.17 +- 0.87 (n.s.) |

Why the shipped version does so little: at 18 checked spots, 0 observation solves played the river out. Their trees average about 3,900 nodes; the limit is 1,000 (`v3TurnNodes[1]`). The safe gadget then holds the fold at that solve's answer, whatever the better decision solve says.

The third row is a **test setting, not something to ship as is**: node limits 6,000 for both solves, `v3TurnSPR` 60, about 98 iterations, and the work cap for deterministic runs lifted in a scratch copy. Its time in a browser was not measured. It is a better equilibrium solve rather than a guess about the opponent, so it should not open a new hole for LBR, but that was not tested either.

The size-capped flat reading (section 3) on top of shipped `v3Turn`: 0.518 -> 0.469 (-4.9 +- 1.5 pp, 120 spots), call-down value +0.10 +- 0.68 bb/spot. So it still lowers the fold, but the gain in value ov-hu saw (+0.74 +- 0.52 on 395 spots) is not confirmed here.

## 2. The cause: how Elite reads the bet

97 logged turn spots, old engine (`turnref.js`). For each, where does GTO Wizard's real hand sit in what Elite believed?

| question | result |
|---|---|
| Is its range before the bet modelled well? | On average, yes: mean percentile 0.508 +- 0.069 |
| How often does Elite's model bet that exact size with the real hand? | 0.21 +- 0.06 |
| ...bet any size with it? | 0.69 +- 0.08 |
| Does a flatter reading (likelihood ^ 0.5) explain the real hands better? | Yes: +0.98 +- 0.27 log units per hand |
| ...by bet size | 0.33 pot +1.29 +- 0.50 (n 36), 0.75 pot +0.84 +- 0.34 (n 43), 0.9-2x +0.67 +- 0.72 (n 14) |
| Same test on 40 flop bets | +1.16 +- 0.41 |

So Elite takes the choice of size too literally. In its model a hand picks one size almost for certain; GTO Wizard bets trips, top pair and small pairs for 0.33 pot, which the model says "never" happens. A model that ignores the bet altogether does about as well (+1.26 +- 0.53).

What it is **not**, on the old engine: too few hands or iterations (every combo, 200 iterations: fold -0.3 +- 1.0 pp, 6 spots). Elite's fold equals the fold in its own observation solve (0.522 vs 0.527), because the safe gadget pins it there.

## 3. The fix that exists, and why it stays off

`bbTurnPg 1, bbTurnTau 0.5` (from ov-hu) uses the flatter reading. New here:

- **Where it is exploitable.** `turnexp.js`, 12 spots, an opponent that knows Elite's strategy and picks its best bet with every hand. Gain in % of the pot:

| | 0.33 pot | 0.75 pot | 1.5 pot | all-in | best of all sizes |
|---|---|---|---|---|---|
| safe gadget (shipped) | 7.9 | 9.9 | 11.5 | 5.5 | 13.5 |
| flat reading, every size | 6.9 | 9.8 | 10.9 | **51.5** | **59.3** |
| flat reading, bets up to 1x pot only | | | | | 14.9 |

  The damage is calling all-ins too lightly. A size cap removes nearly all of it (`turnPgFull`, `turnPgMax`).
- **LBR is still not cleared.** I replayed the 49 big-blind deals with the largest swings in ov-hu's LBR run (old engine): flat reading -10.0 +- 11.5 bb per deal, with the size cap -6.4 +- 8.8. Neither is significant. These deals were picked for being extreme, so the numbers say nothing about the overall rate, and the cap does not clearly rescue it.
- **Adaptive version** (`turnAdapt`): the weight rises only when hands this opponent has *shown* fit the flat reading better. In the log GTO Wizard's shown turn bets give +1.11 +- 0.58 log units each (n 24), so it would switch on within a few showdowns. Coded and unit-tested; never played in a match.

| switch | default | |
|---|---|---|
| `bbTurnPg`, `bbTurnTau`, `turnPgSB` | 0, 1, false (off) | unchanged from ov-hu |
| `turnPgFull`, `turnPgMax` | Infinity (off) | size cap; 1.05 and 1.6 are the values tested |
| **`v3TurnObs`** | **on** | section 0; null = off |
| `sizeSmooth`, `sizeSmoothMax` | 0 (off), 1.05 | section 0 |
| `turnAdapt` | null (off) | e.g. `{L0:-1, decay:0.98, clip:1.5, cap:4}`; these values are a guess |

## 4. Next leaks, from 24.7k logged hands (two older builds)

Value of calling down with the hands Elite folded, against GTO Wizard's real cards, summed over all hands. These are **upper bounds**: later betting is ignored, and GTO Wizard's own folds in the same seat are the fair comparison. They were measured before the v3 charts and solver.

| spot | Elite's folds, bb per fold | GTO Wizard's own | Elite's total, bb/100 |
|---|---|---|---|
| BB, turn bet, single-raised | +1.58 +- 0.78 (n 594) | +1.03 +- 1.07 | 3.8 |
| BB, turn bet, 3-bet pot | +9.3 +- 7.4 (n 80) | +8.1 +- 19.5 | 3.0 |
| BB, flop bet, single-raised | +0.79 +- 0.19 (n 909) | +0.02 +- 0.21 | 2.9 |
| SB, turn bet, single-raised | +0.69 +- 1.31 (n 272) | +0.07 +- 0.72 | 0.8 (n.s.) |

- **The flop is the clearest new one.** Elite folds about as often as GTO Wizard there (31% vs 30% to 0.33 pot, 48% vs 45% to 0.75), but its folds are worth more. Either it folds the wrong hands, or GTO Wizard's wide 82% opening range is simply weaker than Elite's. Not separated.
- River folds look right in both seats (-1.1 +- 3.3 and -2.4 +- 3.5 bb).
- The SB barrels more than GTO Wizard (66% vs 52% after a 0.75 c-bet, 57% vs 46% after 0.33). GTO Wizard folds about break-even to those bets (34% to half pot, 49% to pot), so this should cost little against it. Not measured.
- SB calling flop check-raises: folds 36% (68 of 189) vs 39% (119 of 303). No visible leak in the larger sample.

## 5. What is left

1. **Measure `v3TurnObs` at 20bb**, the main format, and switch it on there if it helps.
2. **LBR and a paired match** with it on. The solver-level checks are good, but no money result exists.
3. The response model (`rm`, now on) takes the same slot in the gadget, so `bbTurnPg` and `turnAdapt` only act when it is off. If they are ever wanted, they need a long LBR session (its memory is per opponent, and bench sessions are 25 hands) and a match against a bluff-heavy bot before it can be switched on.

**Not done:** no bb/100 match and no new GTO Wizard result; no LBR run with the v3 solver; sections 2 to 4 were measured before the v3 merge. The sizes tried for the flat reading were two variants (every size, capped); no fresh-seed confirmation, since neither is switched on.

Tools: `sim/bench/diag/turnref.js` (belief calibration), `turnexp.js` (exploitability by bet size), `gtowspots.js` (now prints the depth of both solves; list values in `econf` use `;`), `dup.js only=<file>` (replay chosen big-blind deals).
