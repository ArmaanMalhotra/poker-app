# Elite v3: what changed and what is proven (23-24 December 2026)

**In short.** Elite's decisions are measurably closer to a solver's than before, mostly on the flop and turn at 20bb and before the flop
in pots with several players. It also wins clearly more from calling stations and from players who switch style. **It has not been
shown to win more overall.** Matches against the previous live version came out level within wide error bars, and the final build has
not played GTO Wizard, Slumbot or a long match. It is not at parity with a solver.

## The biggest changes

| Area | Before | Now | How it was measured | Details |
|---|---|---|---|---|
| Flop, 20bb, checked to | shoved 31% of hands | 2.7% (reference 0.1%) | own reference solver, 32 flops | [postflop](postflop.md) |
| Flop, 20bb, whole strategy | gave up 7.7 / 8.0% of the pot (out of / in position) | 3.7 / 2.8% | same | [postflop](postflop.md) |
| Turn | river guessed by a formula | river played out | loss fell on 23 of 23 test spots | [solver](solver.md) |
| Solver speed, two players | JavaScript | WebAssembly, 2.5 to 11 times faster | same answers, timed | [solver](solver.md) |
| Big blind behind a raise and a call | folded 81% | 54% | strong players' real hands: 53% (also used for fitting) | [preflop](preflop.md) |
| Raiser facing a 3-bet, 100bb, in position | the solve folded 38% | 51% | real hands not used for fitting: 48% | [preflop](preflop.md) |
| Heads-up charts | none below 100bb | 6 to 200bb | GTO Wizard's archived play | [preflop](preflop.md) |
| Tournaments | prize money mostly ignored | priced in before and after the flop | two independent solvers agree with it | [icm](icm.md) |
| Uneven stacks and crowded pots | about a dozen bugs, one of which folded aces | fixed | replayed spots | [bughunt](bughunt.md) |
| Suits dropped from the solve by accident, two-player pots | second, rushed solve on about 60% of flops | 1 of 13 decisions in a browser check | loss 1.60 to 1.36% at low iterations | [twin](twin.md) |
| Turn folds, heads-up 200bb | 51.5% | 48.6% (break-even 40%) | replayed spots from old GTO Wizard matches | [turnfix](turnfix.md) |
| Reading opponents | how often they fold | how they play each hand strength | paired matches, below | [exploit](exploit.md) |
| People bluff big river bets too rarely | ignored | used against the human only | 620,000 real hands; worth about 0.2 to 0.4 bb/100 | [psyche](psyche.md) |
| Thinking time | started when it was Elite's turn | starts while chips and cards are moving | think times not changed | [compute](compute.md) |

**Added the same evening**, from nine more Claude sessions at the $1000 day table ([day](day.md)): no all-in raises above 1.5 pots on the flop,
slower-moving preflop reads, wider assumed shoving ranges for short stacks, and no deep heads-up shoves over a raise. Each was checked
against a solver; none has a measured win rate.

Also on: raise sizes set by the pot ([sizing](sizing.md)), a limit on flop all-ins (2.5x pot, 1.5x with three or more players), a solver for
pots with four or more players, and opening sizes that differ by personality.

## Matches

bb/100, 95% CI, paired deals.

| Test | Result |
|---|---|
| New opponent model, on minus off: calling station | **+56 +- 25** |
| ... player who switches style | **+44 +- 18** |
| ... maniac | **+17 +- 16** |
| ... four bots built from real players' hands | -6 to +6, none significant |
| New Elite against the old live Elite, heads-up 20bb (500 deals) | +3 +- 18 |
| ... heads-up 100bb (200) | +63 +- 84 |
| ... 6-max 20bb (125) | +9 +- 12 |
| Exploiter bot (LBR), new minus old (150) | +7 +- 65 |

The last four are too short to show anything but a disaster. They were also played before the final fixes: 3-bets, opening
sizes, suit-twins, the river read and turn folds.

**Claude against Elite.** Eighteen sessions with human-style write-ups, and what each complaint led to: [matches](matches/README.md). Claude lost to
both the old and the improved bot at about the same rate, which says nothing about which is stronger.

## Tried and left off

- **Tilt read.** People do loosen up right after losing a big pot. Acting on it did not win money.
- **Timing tells.** Nothing here could test them.
- **More bet sizes.** They cost more solving time than they earned.
- **Raw iterations.** Past about 120 they add almost nothing. More hands in the solve do.

## Known weak spots

1. Heads-up 100bb+: the big blind still folds the turn too often. About three quarters of that leak is left.
2. Heads-up 100bb turn decisions take up to 2.5 seconds, which is all the time they are allowed. On a busy computer some are cut short.
3. Small 3-bets at 20bb: Elite still calls with hands like K-T offsuit, and there is no real data at that depth to judge it by.
4. Monotone flops and 20bb 3-bet pots: still too many shoves.
5. The prize-money code for tournaments is checked against theory, not by results: +67 +- 306 a tournament on a 1000 buy-in.
6. While prize money matters (three or more players left), tournaments still use the slower JavaScript engine, because the fast one cannot price it. In a browser check they got 36 to 60 passes per solve instead of several hundred, and the new flop leaf is not used there.
7. Phones and Safari were not tested.

## What to test first

1. Old against new Elite over several thousand deals, 6-max 20bb.
2. GTO Wizard and Slumbot, heads-up. Earlier results are in the main README.
3. Tournaments, preflop part alone (`icm.pf`), whose early estimate was slightly negative.
