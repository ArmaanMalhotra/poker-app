I finished all 40 hands down **50.3bb**. That's −126bb/100, but the 95% interval runs from −319 to +67, so 40 hands says almost nothing about my true win rate. Honestly, most of the loss was my own decisions. It was 6-max with 20bb stacks that reset every hand, so every hand had all-in pressure.

**How it felt.** Mostly frustrating. At 20bb against these bots you open, someone shoves, and you fold or flip. I folded a lot. Three or four spots decided the whole session, and I misplayed at least two of them.

**How much was luck.** Some, but less than I'd like to claim. Hand 7 was the one real bad beat: I opened KTs on the button, Luna shoved from the small blind, I called, and Luna had AKo. I had about 30%, which cost me roughly 12bb against expectation. Hand 33 got me 20bb back: KK in the big blind, Keiko called my small 3-bet with K9o, and Keiko shoved top pair into my flopped full house on K33. Nearly everything else came down to my own choices.

**The hands that stuck with me:**

- **Hand 3 was my worst decision.** I defended 9♣5♣ in the big blind and flopped trips on 5-K-5, and Keiko checked back. I bet 3 on the turn and got called. The river 8♥ put three hearts out. I bet 6 and Keiko shoved over it. It looked exactly like a flush or a better 5, so I folded. The review showed A♠9♥: pure air, and the solver shoved it 100%. I folded the best hand with 28% pot odds. That's about a 30bb swing.
- **Hand 21 was me trying to win it back.** I had Q8 of hearts, turned an open-ended straight draw and led out. The river was an ace, and I bluffed 5.5 hoping the ace scared Keiko. Keiko called with 55. The review said the solver calls 55 there 88% of the time, and shoves it as a bluff-raise 12%. So in two hands the bot both bluff-raised a river and called one down light.
- **Hand 31: I paid off trips.** I flatted J8s on the button. It went three-way, the flop was J-5-6 and I c-bet. The turn paired sixes, I bet 5, and Freya check-raised all-in. I was getting about 22% and talked myself into the call because of hand 3. Freya had 86 for trips. The solver only check-raises that hand 10% of the time, so I happened to hit the rare value branch. But a check-raise all-in on a paired turn after check-calling three-way should be weighted much more toward value. That one's on me.
- **Hand 29: I folded the better hand.** I opened KJs from the hijack and Luna shoved from the cutoff, the same spot as hand 5, where I folded A8o into KJs. This time I folded and Luna had KTs. Their 3-bet shoving ranges are wider than the "tight 20bb shove range" I had in my head.

**What the bot does well.** Preflop it plays from a fixed chart, and the chart looks solid. It puts constant 3-bet shove pressure on hijack and cutoff opens, which bleeds you if you open hands that can't call. After the flop it's balanced enough that I couldn't spot a size meaning one thing.

**Leaks I think I found, and how sure I am:**

1. **It bluff-raises rivers with air or hands that would win at showdown.** Hand 3 was an all-in raise with A-high, and hand 21's review showed a 12% all-in raise with 55. That's two data points, so medium-low confidence. The adjustment is to call river shoves with strong bluff-catchers like trips, and stop folding just because the board looks scary.
2. **It calls rivers light.** In hand 21 it called a scare-card bet with an underpair. A good human would stop bluffing it after an hour and bet thinner for value. Moderate confidence.
3. **Its 3-bet shoves over hijack and cutoff opens are wide.** I saw KJs (hand 5) and KTs (hand 29) from the cutoff, and KTs from the small blind against an under-the-gun open (hand 16). That might even be correct at 20bb, so I'm not sure it's a leak. The adjustment is the same either way: call shoves with KJs, AT+ and 77+, and stop opening junk like A3s from early position.
4. **It flats small 3-bets wide in position.** It called 6.5 with K9o (hand 33), then shoved top pair at low stack-to-pot ratio. That's a hunch from one hand, but small value 3-bets seem to get paid.
5. **It sometimes takes very low-frequency lines.** In hand 21 it called the turn with 55 when the solver said fold 75%. In hand 31 it took the 10% check-raise with trips. It's playing mixed strategies off small, quick solves, so you can't read a single line as "it always does X."

**What made it feel like a machine:**

- Everyone opens to exactly 2.1 every time.
- The flop c-bet was 1.6 into 4.7 almost every time, and turn barrels were 4 into 7.9, for several different bots (hands 12, 15, 36).
- The labels (predator, ghost, machine, pressurer) didn't change anything I could see. They all seem to play the same chart.
- The shoves came instantly, and some bot actions were rare solver options that a person wouldn't pick.

**What I'd do next session:** fewer river bluffs, call down more against river raises, and only open hands from the hijack and cutoff that I'm happy to call a shove with.
