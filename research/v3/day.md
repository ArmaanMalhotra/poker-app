# What nine Claude sessions of the $1000 day game taught us (24 December 2026)

Nine players (Opus 5, 5.5 and 5.6, each at low, medium and high effort) played the app's cash day against five Elite bots, under the
rules a person gets. Results and their unedited reports are in [matches](matches/README.md). They finished first in 2 of 19 completed
days, and lost 10.8 +- 31.7 bb/100 over 874 hands with all-in luck removed. That does not show who is better. The value was in
the complaints: each one below was checked against a solver or the logs before anything was changed.

## What was real, and what changed

| What the players said | True? | Change |
|---|---|---|
| "It suddenly shoves junk at me after a few hands" (3 players) | **Yes.** After 7-8 observations a read moved K-6 offsuit from 0 to 99% all-in for 39bb, and A-9 offsuit from 6 to 100% | A read moves an action by at most n / (n + 20) after n observations, and above 22bb it never adds shoves (`pfxStepN`, `pfxDeepJamBB`) |
| "It shoves over my small flop bets" (one lost 57bb to an 11x shove) | **Yes.** 5-8% of hands in the 24 test spots, where the reference solver does it 0-1% | No all-in raise on the flop above 1.5 pots (`jamRaise`) |
| "It folded sevens to a tiny squeeze" | **Yes.** It assumed a 7bb squeeze was the top 5% of hands. The solver makes it with 9% | The assumed range widens as the stack gets shorter (`jamWide`) |
| "Heads-up and deep, it shoves over a min-raise" | **Yes** | See "Deep heads-up shoves" below |
| "It folds too many flops to small bets" | **No.** Elite folds 37.7 / 54.8 / 48.5% on the real boards (button / cutoff / UTG opener), the reference 35.7 / 54.2 / 46.7% | Nothing |
| "It calls rivers too light" | **No.** Its calls of 45-80% pot bets won 55% of the time and needed 28% | Nothing |

## The measurements

**All-in raises over a small flop bet.** 24 real boards, 20bb, big blind against three openers, scored by the reference solver
(`sim/bench/post/refsolve.c`). Loss at that decision, as a share of the pot:

| Opener | Before | Limit 1.5 pots | Difference | The reference's own error |
|---|---|---|---|---|
| Button (12 boards) | 0.75% | 0.54% | -0.20 +- 0.21 | 0.31% |
| Cutoff (6) | 0.88% | 0.54% | -0.33 +- 0.31 | 0.23% |
| UTG (6) | 0.77% | 0.55% | -0.21 +- 0.15 | 0.27% |

A limit of 2.5 pots changed nothing. The other decisions in those hands moved by 0.05% or less.

**Assumed squeeze ranges.** Share of hands that shove over a raise and a call (UTG opens, cutoff calls, small blind shoves):

| Small blind's stack | Solver | Assumed before |
|---|---|---|
| 4bb | 31% | 5% |
| 6bb | 13.5% | 5% |
| 8bb | 7.8% | 5% |
| 22bb | 7.1% | 5% |

Sevens now call the 7.3bb squeeze for 5.2bb into 12.5bb.

**Preflop reads.** The nine sessions had 16 reads in 2,473 preflop decisions, two of them extreme. The answer to an opponent who shoves every
hand is almost unchanged: Elite's late calls widen from 27.8 to 42.5% (43.6% before the limit). The margin in `sim/test_pfx.js` was
lowered from 0.15 to 0.12 for that reason.

## Deep heads-up shoves

At 40-50bb heads-up, the big blind's chart shoved 7-13% of hands over a raise: small pairs, K-Q offsuit, A-J offsuit. A published
40bb solution shoves 6%. The chart prices a flop with a formula, so the formula was checked: 45 flops were solved at 45bb with every
hand's value recorded (27 after a raise and a call, 18 after a 3-bet and a call; `flopval.js`, `refsolve.c evh=1`, `jamev.js` in `sim/bench/post`).

- **The formula undervalues pairs badly.** Sixes were worth 1.10 pots after calling, against 0.55 in the formula. Fours call for 3.0bb, and shoving makes 1.3bb.
- **The chart's shoves lose 0.6-0.8bb each** against the best other action. Shoving is best for about 5% of hands, mostly A-K and A-Q.
- **After a limp** (16 flops) the shoves lose about 0.4bb each at 50bb. At 40bb they are about right, so those stay.

**Change** (`sim/solve_hu.js`, charts at 40 and 50bb). The big blind's answers to a raise, and to a limp at 50bb, now come from a tree without
shoves above 5 pots. The small blind's opens and its answers to a shove are unchanged, so shoving at Elite does not start to pay.

| Big blind against a raise | Fold / call / 3-bet / shove, before | After | Value on solved flops, before -> after (bb/100 of these spots) |
|---|---|---|---|
| 40bb, raise to 2 | 18 / 61 / 9 / 12 | 17 / 64 / 19 / 0 | 77 -> 84 |
| 40bb, raise to 2.5 | 34 / 46 / 7 / 13 | 29 / 54 / 17 / 0 | 70 -> 76 |
| 50bb, raise to 2 | 17 / 64 / 13 / 7 | 16 / 66 / 18 / 0 | 81 -> 86 |
| 50bb, raise to 2.5 | 33 / 49 / 9 / 10 | 29 / 55 / 16 / 0 | 72 -> 79 |

Limits of this:

- The values come from my own solver with simplified bet sizes, against the chart's small blind. No matches were played.
- A-K and A-Q now 3-bet where a shove was worth about 0.6bb more. That cost is included in the table.
- Between 30 and 40bb the charts blend, so some shoves remain. Below 40bb nothing was checked.
- The flops were solved for a raise to 2.5bb; the other sizes reuse those values.

**Tried and dropped.** Refitting the formula to the solved flops gave parameters that make no sense. Adding the solved values to the formula hand by
hand moved the 40bb chart away from the published one: folds went from 22 to 28% (published 20%), and shoves only from 14 to 11%.

## Not tested

- The final build has not played a match, and these changes have no measured win rate.
- GTO Wizard has not been played since v3: it rejects the saved key.
