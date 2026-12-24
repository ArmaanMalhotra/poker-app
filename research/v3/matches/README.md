# Claude against Elite

Claude (three Opus models, low to max effort) sat down at the table through a command-line tool, played real hands, and then wrote up
the session the way a player would. Nobody told it what to look for. Six sessions were played on the bot before the v3 work (`b1`-`b6`)
and twelve on the improved bot (`r1`-`r12`). The reports are unedited.

**Do not read the results as a win rate.** A session is 25-45 hands, so the error bars are 50-300 bb/100 wide. The value is in what the
players noticed, which I then checked against the logs, the solver or real hands.

## What they said, and what I did about it

| What players noticed | Who | Was it true? | What happened |
|---|---|---|---|
| Giant flop shoves, 3-4x the pot, "the machine showing through" | b-round: nearly everyone. r1, r2, r5, r7 | **Yes.** 11 of 29 first flop bets before v3. 7 of 60 after the new flop solver | No first-bet flop all-in above 2.5x pot (1.5x with 3+ players). The two spots from r1 and r4 replayed: gone |
| Four-way pots: shoves top pair for 2x pot, no real strategy | r4 | **Yes.** A crude fallback rule was playing 4-way pots | The multiway solver now plays them: a third-pot bet or a check |
| Calls small 3-bets far too often (K-T, K-6 suited, K-9) | r5, r8 | **Yes**, checked on professionals' real hands: folded 38% where they fold 48-49% | Refitted, 51%. Deep openers now use the solve instead of the chart. At 20bb little changes, and there is no real data to judge it by |
| "Every open is 2.1, from every seat, every time"; personalities feel identical | everyone | **Yes** | Each personality now has its own opening sizes. They never depend on the cards |
| Never adjusts to you | everyone | **Yes** at the time of the b-round | The response model is on (`exploit.md`). It needs dozens of pots against you, so a 40-hand session will still not show it |
| Heads-up deep: calls the flop with anything, folds the turn to a big bet | r3 | Matches a leak already measured against GTO Wizard | See `turnfix.md` |
| "Calls the turn with almost no outs" (5-4 on A-K-3-Q) | r7 | **No.** The hand had a flush draw the player missed. Without it Elite folds every time | Nothing |
| Folds the big blind too often to small flop bets | r1, r6, r10 | **Not shown.** 24 folds in 45. Over the whole range Elite folds 33%, and the reference solver 34% | Nothing |
| River bluffs with ace-high, calls with small pairs | r8, r10 | Normal at those prices | Nothing |

## Before and after, from the logs (`sim/play/arena/stats.py`, 6-max 20bb)

| | Before (b-round) | After (r1, r2, r4, r5, r7, r8, part of r10) |
|---|---|---|
| First flop bets over 2x pot | 11 of 29 | 7 of 60, then removed |
| Folds to a medium turn bet | 16 of 26 | 16 of 38 |
| Folds to a small flop bet | 8 of 18 | 24 of 45 |

The r-round played the build before the last four fixes in the table above, so nobody has yet played against the final version.
