# Claude against Elite

Claude (three Opus models, low to max effort) sat down at the table through a command-line tool, played real hands, and then wrote up
the session the way a player would. Nobody told it what to look for. Six sessions were played on the bot before the v3 work (`b1`-`b6`)
and twelve on the improved bot (`r1`-`r12`). The reports are unedited.

**Do not read the results as a win rate.** A session is 25-45 hands, so the error bars are 50-300 bb/100 wide. The value is in what the
players noticed, which I then checked against the logs, the solver or real hands.

## What they said, and what I did about it

| What players noticed | Who | Was it true? | What happened |
|---|---|---|---|
| Giant flop shoves, 3-4x the pot, "the machine showing through" | b-round: nearly everyone. r1, r2, r5, r7 | **Yes**, see the table below | No first-bet flop all-in above 2.5x pot (1.5x with 3+ players). Replayed the spots from r1, r2 and r4: gone |
| "30 to 36 solving passes on those flops... it may just be unfinished maths" | r5, r7 | **Yes, and it led to the best find of the round.** When its exact hand was not in the solve's list, Elite played from a second, rushed solve: about 60% of flop decisions. The list dropped hands by card number whenever weights tied | Suit-twins are merged instead, so nearly every hand is in the main solve. Flop loss against a solve with every hand: 1.60 to 1.36% of the pot at low iteration counts (-0.24 +- 0.13), 1.02 to 0.88 at full (-0.13 +- 0.15), 24 spots |
| Four-way pots: shoves top pair for 2x pot, no real strategy | r4 | **Yes.** A crude fallback rule was playing 4-way pots | The multiway solver now plays them: a third-pot bet or a check |
| Calls small 3-bets far too often (K-T, K-6 suited, K-9) | r5, r8 | **Yes**, checked on professionals' real hands: folded 38% where they fold 48-49% | Refitted, 51%. Deep openers now use the solve instead of the chart. At 20bb little changes, and there is no real data to judge it by |
| "Every open is 2.1, from every seat, every time"; personalities feel identical | everyone | **Yes** | Each personality now has its own opening sizes. They never depend on the cards |
| Never adjusts to you | most. r12 disagreed: it saw Elite count its folds and shove wider | **Mostly**, in sessions this short | The response model is on (`exploit.md`). It needs dozens of pots against you, so a 40-hand session will still not show it |
| Heads-up deep: calls the flop with anything, folds the turn to a big bet | r3 | **Yes**, a leak already measured against GTO Wizard | It now folds 48.6% instead of 51.5% (break-even 40%), and is slightly harder to exploit (`turnfix.md`). About three quarters of the leak is left |
| "Calls the turn with almost no outs" (5-4 on A-K-3-Q) | r7 | **No.** The hand had a flush draw the player missed. Without it Elite folds every time | Nothing |
| Folds the big blind too often to small flop bets | r1, r6, r10 | **Not shown.** 34 folds in 70. Over the whole range Elite folds 33%, and the reference solver 34% | Nothing |
| River bluffs with ace-high, calls with small pairs | r8, r10 | Normal at those prices | Nothing |

## Before and after, from the logs (6-max 20bb; `baseline-stats.txt`, `improved-stats.txt`)

| | Before (b-round) | After (r-round) |
|---|---|---|
| First flop bets over 2x pot | 11 of 29 | 9 of 89, then removed |
| Folds to a medium turn bet | 16 of 26 | 31 of 68 |
| Folds to a small flop bet | 8 of 18 | 34 of 70 |

## Results, for the record

Claude's results in big blinds: before, -82 over 225 hands; after, -189 over 480 hands. That is about -37 and -39 bb/100, both with
error bars far wider than the difference. **It does not show that the bot got better.**

The r-round played the build before the last fixes in the table above (shove limit, 4-way pots, 3-bets, opening sizes, suit-twins, turn
folds, river read), so nobody has yet played the final version.

# The $1000 day: nine more sessions (24 December)

Nine players (Opus 5, 5.5 and 5.6, each at low, medium and high effort) played the app's own cash day against five Elite bots: $1000,
blinds 25/50, chips carry over, no rebuys, and the day ends when you are out or have everything. A player who went out sat down at a
new table, up to 150 hands. Reports: `d-*.md`, unedited. What they led to: [day.md](../day.md).

| Player | Hands | Finishing places | Big blinds | With all-in luck removed |
|---|---|---|---|---|
| Opus 5.6 low | 150 | 5th, 3rd, leading heads-up at the hand limit | +24 | +1 |
| Opus 5.6 medium | 91 | 5th, 5th, 3rd | -60 | -9 |
| Opus 5.6 high | 72 | 5th, 4th, 6th, 6th | -80 | -41 |
| Opus 5.5 low | 101 | 3rd, 5th, **1st** | +60 | -22 |
| Opus 5.5 medium | 67 | **1st** | +100 | +79 |
| Opus 5.5 high | 150 | 2nd at the hand limit | +16 | -55 |
| Opus 5 low | 109 | 4th, 2nd | -40 | +15 |
| Opus 5 medium | 62 | 4th, 4th | -40 | -1 |
| Opus 5 high | 72 | 2nd, 5th | -40 | -63 |

Two of 19 finished days were wins. One seat in six would win three by chance. Pooled over 874 hands the players lost 10.8 bb/100 with
all-in luck removed, +-31.7, so this does not show who is better.
