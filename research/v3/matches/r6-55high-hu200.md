I finished down 89bb over 40 hands of 200bb-deep heads-up. Basically all of that is one hand: I lost a full 200bb stack on hand 2 and won back about 111bb over the other 39. Forty hands tells you almost nothing (the tool's 95% interval runs from −1274 to +829 bb/100), so read everything below as early impressions.

**How it felt.** Grinding and a bit lonely. The bot never tilts, never speeds up and never shows a pattern in its timing. Its review output says how it works: preflop comes from a fixed 200bb chart and every postflop decision is a small solver run. After hand 2 I was 199bb down before I'd really sat down, and I had to make myself keep playing normally instead of trying to win it back in one pot.

**The hands that stuck with me.**

- **Hand 2, the big one.** I had 99 in the big blind and 3-bet to 10. It 4-bet to 22 and I called. The flop was T-6-5 with two diamonds. It bet 33 (75% of the pot), I called. The turn was a 2 and it bet 55 (half pot), I called. The river was the 8d, which completed the flush, and it shoved its last 90. I talked myself into it: the pot laid me about 4.4 to 1 and its range seemed to have plenty of AK and AQ that might fire three times. It showed JJ. In the review every street was a 100% pure bet, so this was a straightforward value line. Calling the 4-bet out of position with 99 at 200bb deep is defensible. Calling it down with an underpair on a board with a ten on it is where I went wrong. Against a 4-bet range, a second barrel means it really does have it. That one's on me, not luck.
- **Hand 26, almost the same spot.** 99 again, 3-bet to 10, 4-bet to 22 again, and I called again. The flop was 7-5-2 with two hearts. It bet 75% again, I called, and then it checked behind on the 2 turn and the queen river. It had A3s, a 4-bet bluff. That won back 55bb and showed me its 4-bet range really does include light hands. The difference between the two hands was the turn: barrel with value, give up with air.
- **Hands 17 and 37.** In both I made a full house on the river, the bot led into me, and it folded to my raise. In hand 17 it had J7, third pair, and led a quarter of the pot. In hand 37 it had trips with 75 on a K-T-8-5-5 board where the flush had just come in. The review showed its solver wanted to call my raise 70% of the time there, and it happened to land on the 30% fold. My raises should have been smaller. In hand 17 I went about 4x its bet, and a raise to around 6–7bb probably gets paid by the J7.
- **Hand 32.** I flopped top two pair with Q2, check-raised, and bet the turn. Both got called. Then the jack river put three clubs and a lot of straights on the board, and I checked it down. It had Q7, so I missed a thin value bet. Probably a small leak in my own game: I got scared on bad-looking rivers when I was well ahead of the hands that actually called me.

**What it does well.** The sizing is consistent and hard to read. It uses a third of the pot as the button and 75% in 3-bet and 4-bet pots. It mixes properly: it'll check-raise as a bluff, probe the turn with 9-high (hand 13) and lead the river small. Its flop check-backs aren't capped either. In hand 12 it checked AQ on an A-8-7 board with three spades, then raised my turn stab.

**What a good human would start doing after an hour.** All of these are guesses from a handful of hands:

1. **It folds a lot to small flop c-bets when I'm the button.** I bet a third of the pot on the flop five times. It folded three times (hands 7, 11, 23), called once (hand 17) and check-raised once (hand 33). I'd keep betting my whole range small and see whether that holds up. Medium confidence.
2. **Its small check-raise looks bluff-heavy.** Against my 1.65bb c-bet it check-raised to 6.65 with T8 on Q-T-5 and then gave up (hand 25), and with 75 of diamonds on A-6-6, a pure bluff it played 100% of the time (hand 33). A human would start calling those more often in position, or re-raising them light on paired boards. Two hands, so a hunch.
3. **Small river leads from the big blind look thin.** The quarter-pot lead with J7 (hand 17) and the third-pot lead on the paired board in hand 9 look like weak value or blockers. Raising them should take the pot often. Two or three hands, low-to-medium confidence.
4. **Raising my small turn stabs to about 3.4x is a mix of value and semi-bluffs.** In hand 12 it had top pair (AQ). In hand 38 it had AJ with just a gutshot, and when I called and checked the river it gave up. A human would call those raises more and bluff-catch when the river check-through comes. Two hands, hunch.
5. **It doesn't seem to change its mind when it's losing.** It 4-bet my 3-bet both times it faced one, with JJ and A3s. Like any chart it won't notice what I'm doing, so if I 3-bet a lot it should keep folding at the same rate. I couldn't test that in 40 hands.

**What made it feel like a machine.**

- Identical sizes in identical spots, every time: 33 then 55 in both 4-bet pots, 8.5 as its turn raise in hands 12 and 38, 6.65 as its flop check-raise in hands 25 and 33.
- It rolls its mixed strategies like dice. In hand 37 it folded trips on the 30% branch, which no human with trips does just to stay balanced.
- It shows no awareness of the match: no reaction to having stacked me, no adjustment to my c-betting.
- It played shallow lines like checking back AQ on an A-high three-spade board and then raising a 2.5bb stab. A person would bet that flop to protect against more spades.

**My leaks.** I stacked off light in hand 2. I passed up thin river value in hand 32. My river value raises were too big in hands 17 and 37. I think I folded too much against its check-raises, given what it showed. Without hand 2 I'd have been a winner by about +111, but that mostly came from two river full houses and one big pot where its 4-bet bluff didn't get there, so I wouldn't read anything into that either.

Partway through, one command I ran was blocked: I tried to chain two `review` calls with a pipe, and that needed an approval nobody could give. I skipped those two reviews (hands 8 and 9) and ran one plain command at a time after that.
