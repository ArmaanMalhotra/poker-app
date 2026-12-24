# Suit-twin hand lists (`CONFIG.twin`, on in two-player pots)

**What was wrong.** A postflop solve keeps about 300 hands a side. Many hands have the same weight, and ties were cut by card number, so
which suits survived was an accident of the deck's numbering. When Elite's own hand was cut, it was played from a second, much
shorter solve with that hand forced in. In the Claude matches that happened on about 60% of flop decisions.

**What changed.** Hands that differ only in suits that do not matter on this board are merged before anything is cut, and the kept hand
carries the weight of its twins. If Elite's hand still is not in the list, it plays the strategy of its twin from the finished solve.
A second solve happens only when there is no twin.

**What it is worth.** The whole flop strategy, scored in a solve that holds every hand. 24 spots, % of the pot, 95% CI:

| Iterations | Loss before | Loss now | Paired change |
|---|---|---|---|
| low | 1.60 | 1.36 | -0.24 +- 0.13 |
| full | 1.02 | 0.88 | -0.13 +- 0.15 (not significant) |

Scoring only the hand actually held was too noisy to say anything (+0.35 +- 1.44). No match has been played with and without it.

**Two-player pots only.** With three or more players Elite's own hand is always in the solve, so the main benefit is not there. On 48 real
three-way spots (`sim/bench/diag/twin3.js`, scored in a solve with every hand) the merged lists changed the loss by -0.02 +- 0.36% of the
pot: better in the first 28 spots, worse in the 20 fresh ones. So `CONFIG.twinMw` is off.

**The coach got more accurate too.** Two of its test spots had limits tuned to the old error. A shove with the nuts costs 0.39bb when every
hand is solved: 0.40 with the new lists, 0.2 with the old. A 20x-pot flop shove costs 1.29bb: 0.94 new, 1.71 old.

Test: `sim/test_twin.js`. Code: `twinPos` and the list builder in `js/ai/solver.js`.
