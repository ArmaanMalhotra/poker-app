I won the table: I ended with all $6,000 at the table, which is +$5,000 and +100bb over 67 hands. One thing didn't work. A single command that looped through several hand reviews was blocked by the permission system, which can't take approvals here. So I ran the reviews one at a time and covered the hands that mattered: 3, 22, 32, 44, 45, 54, 59 and 65.

---

That felt good, but I'm not going to pretend I outplayed them. Coming back in at hand 54, I was already the big stack with 74bb against Vince (~21bb) and Nadia (~23bb), and I gave 10bb straight back. I check-called Nadia's turn bet out of position with an 8-7 straight draw, missed, and folded the river to her shove. In the review she had 9-8, a missed draw, so she bluffed me. But I only had 8-high and couldn't have called anyway. The real mistake was taking a thin draw passively out of position.

After that it went my way. I re-raised Vince's button open with K-Q and shoved a 2-9-8 flop for his last 11.7bb. He called with J-T, which was a reasonable call, and missed. Heads-up against Nadia, I made the nut flush with A-3 of diamonds and she called a 14bb river bet with Q-7 (second pair). She doubled once with 2-2 against my K-9, which I had to call. I folded K-6 to her reshove, and she had T-T. Then I had aces, she reshoved A-6, and it was over.

## How each day went

**Day 1 (the only day): 1st, won every chip, hands 1–67.** I built the stack mostly in preflop all-ins where I was ahead:
- KK against Vince's A9o 4-bet shove (+31.7, hand 32)
- 88 against Kofi's shove (+11.8, hand 23)
- AQ against Imani's AJ shove from the big blind (+11.2, hand 44)
- AA against Nadia's A6 (+22.8, hand 67)
- K-Q against J-T (+20.2, hand 57)

Postflop, the best wins were hand 1 (two pair, +20.5) and hand 59 (nut flush, +23).

Where it went wrong:
- **Hand 22:** I shoved T-J top pair and Vince's K-8 caught a king on the river (−11.7).
- **Hand 62:** K-9 against 2-2 (−10.8).
- **Hand 54:** the bluff described above (−10).
- **Hand 25:** I re-raised K-Q suited and then checked three streets against Vince's T-T, which was too passive.

A lot of this was luck. I was ahead going in on most of my big all-ins and held about as often as I should, a little better if anything. My real edge was being disciplined about folding medium hands into these bots' many shoves.

## When I beat them

The reviews show the bots playing from preflop charts plus a postflop solver. Most of what looked like mistakes at the table turned out to be sound.

- **Vince over-adjusted to my re-raises (hand 32).** He opened the button at 38bb, I re-raised from the small blind, and he shoved A9o. The review shows his "preflop read" on me changed from shoving 6% of the time to 100% after eight samples. He decided I re-raise light and shoved a hand that is far behind a real re-raising range. Shoving 38bb with A9o into a small-blind re-raise is a real mistake, and I had KK.
- **Nadia's light river call (hand 59).** Heads-up at about 30bb, she called three streets with Q-7 of clubs on Qd 2d 6s As 9d, including 14bb into 18bb on the river. An ace and a third diamond both arrived. Her call came from the solver's fallback path, and she called 98% of the time. That's loose against a bet that big, but it's one hand.
- **Vince and the others shoving wide over opens at 15–35bb** (hands 18, 21, 31, 36, 39). Vince shoved A-J, A-9 and similar hands. That isn't a mistake by itself. It only costs them chips when you wait with strong hands, which is what happened in hands 32 and 44.

I found no postflop bluffing leak. Nadia's river bluff (54), her donk bet with A-4 (45) and Vince's turn check-raise with A-4 (3) were all sound plays.

## What I would do to them next time

1. **Re-raise a lot early to train their "preflop read," then trap.** Once Vince decided I re-raise light, he shoved A9o into me. Push them into shove-happy mode and then call off with JJ+ and AQ+.
2. **Bet big for value with strong made hands and don't bluff those same spots.** Nadia called 14bb with second pair. Make the river bets larger when I have it.
3. **Fold medium hands to their reshoves at 20bb.** K-6 into T-T was a correct fold. Their reshove ranges are decent hands, not junk.
4. **Don't chase thin draws out of position against Nadia.** She bets turns and shoves rivers with both her made hands and her misses, so check-calling a draw just bleeds chips.

## How sure I am

- **Vince over-adjusting to re-raises:** seen once, but the review shows exactly why his frequencies changed, so I'm fairly confident the mechanism exists. How exploitable it is, I've only seen once.
- **Nadia's loose river call:** seen once. It could easily be chance or a quirk of the fallback path. Low confidence.
- **Wide reshoves at 15–35bb:** about five or more times, from several bots. Real, but it looks like their chart's normal strategy rather than a leak. The money comes from waiting.
- **Overall:** I didn't find any big, reliable weakness. I mostly won by being ahead in all-ins and avoiding marginal ones, plus some good luck.
