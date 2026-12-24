All 40 hands are played and I finished **+2.7bb**. That's basically even, and over 40 hands the 95% confidence range runs from about -84 to +98bb/100, so it tells you nothing about skill. One housekeeping thing: my first try at `state` was blocked by permissions because I'd chained a `cd` onto it. I re-ran it as the plain command, and every command after that went through normally.

---

This was 6-max with 20bb stacks that reset every hand, against five bots with different labels (Omar "pressurer," Callum "predator," Leon "showman," Beatriz "ghost," Mei "machine"). At first it felt like the most disciplined short-stack game I've ever sat in. Almost every open was a min-raise to 2.1, and 3-bets were mostly all-in. It was quiet, a lot of folding, and every so often a 20bb shove would come in.

**How the result happened.** I got to +16 by hand 22 and gave most of it back by hand 37, so the result is mostly variance, and in places me misplaying against one bot. The climb was small stuff: c-bets that got folds (hands 1, 19, 22), a 3-bet shove with ATs in the SB over a hijack open (hand 32), and one good pot in hand 6. There I opened K4s in the cutoff, c-bet K95, checked when the ace hit the turn, called Beatriz's half-pot stab and checked the river. She had 66, a float plus a turn stab with an underpair. The fall was mostly one hand against Omar.

**Hands that stuck with me**

- **Hand 15.** Omar limped the SB and I checked my option with 78o. It went check-check through a Q-J-T-Q board. He checked the river again, so I stabbed 1.5bb into a 2bb pot. He check-raised all-in for 19bb and I folded. He had KQs: he limped a strong hand and checked trips three times in a tiny pot. My stab was lazy and cost me little, but it was the first sign of what Omar does.
- **Hand 33, my worst hand.** Omar limped again and I raised QTo to 3.5. On K-J-T I had top-and-bottom... no, a pair of tens plus an open-ender. I bet 3 and he called. I checked the turn, he bet 4.3 into 13 on the river, and I called. He had KJo, two pair. I already had a note from hand 15 that his limp range hides strong hands and plays passively. I also had a note from hand 28 that he jams light, and I leaned on the wrong one. A small river bet after he'd been passive the whole hand was value. -10.8bb.
- **Hand 28** (I wasn't in it). Omar check-raised a K-Q-6 flop with 96 and jammed the turn into Mei's two pair. So Omar really does overplay weak hands sometimes. That's what made hand 33 so confusing: his big bets are sometimes bluffs, but his small river bet after a passive line never was.
- **Hand 37.** I had K8o on the button. On J-T-6, J, 5 Callum checked every street and so did I, and his A3 high won. With the K♣ blocking the nut flush, a river bluff probably wins that pot. I didn't fire because hand 25 had me labeling Callum a station. That was likely overfitting to one hand.
- **Hand 39.** I defended T3s in the BB, made trips on the river and got no value: Beatriz had floated my turn bet with KQ high and folded the river. That float is the same pattern as her 66 in hand 6.

**What the bots do well.** The preflop play is clearly chart-driven. The review shows `pre:chart` with mixed frequencies, for example Callum folding QJo in the hijack 43% of the time. Their shove and call-off ranges at 20bb looked solid: Omar's 33 resteal in hand 3, Leon correctly folding AJ to a check-shove on 722 in hand 7. Postflop they solve each spot live (200–300 hands per side, a few hundred milliseconds) and they size small. Most c-bets were 1.5–2bb into about 5bb, and turn bets about half pot. You can't push them around preflop.

**What a good human would start doing after an hour**

- **Stop stabbing limped pots against Omar, and respect his small river bets.** Twice his SB limp hid a big hand that he checked or called through early streets and then either check-raised all-in (hand 15) or value-bet small (hand 33). I'm fairly confident about the "limp range isn't weak" part. Whether his small river bets are always value is a hunch from one hand.
- **C-bet small against Callum when he flats preflop.** He folded to small flop bets in hands 10 and 35 and to a turn bet in hand 29. On the other hand he called down 2nd pair (Q9) for stacks from the BB in hand 25. It may be a split: he folds when he flats in position and is sticky in the BB. I'm moderately sure of that, on about four hands.
- **Value-bet turns and rivers thinner against Beatriz, and double-barrel her less.** She floats with underpairs and high cards (66 in hand 6, KQ in hand 39), stabs when checked to, and gives up on the river. Moderate confidence.
- **Raise Mei's SB limps.** She limp-folded to a BB raise in hands 5 and 17. That's two hands, so only a hunch.

**Specific leaks and how sure I am**

1. **Flop overshoves are value-heavy.** Leon bet 17.9bb into 4.7bb with AK on A54 in hand 21, and Callum check-raised all-in with 55 on 722 in hand 7. The review shows the solver wanted Callum to raise to 6.3bb 78% of the time, and the bot drew the all-in branch. On 20bb stacks a near-polar jam from a value hand gives everything away: you fold your bluff-catchers and lose nothing. I'd fold everything but the very top of my range to these. Medium confidence on two examples, and both were value.
2. **Bets get sampled straight from mixed strategies, hand by hand.** That's correct game theory, but it means each bot's lines don't carry a consistent story, so my reads kept contradicting each other. The only real leak I found was the sizing tell above.
3. **Huge overbet check-raises on the river in small pots** (Omar in hand 15, 19bb over 1.5bb). Against a human that's either the nuts or insane. Here it was the nuts. If the bot always uses max size there, it never bluffs it. One hand, so only a hunch.

**Why it felt like a machine.** Almost every open was exactly 2.1bb, and 3-bets were almost always all-in, with nothing in between. A person who checked trips three times in a 2bb pot (hand 15) wouldn't then jam 10x pot. They'd bet something that might get called. Nobody ever took time, nobody tilted after the coolers in hands 23 and 25, and the bot names didn't seem to change how they played much. They felt like one engine with slightly different noise.

My honest assessment: I played tight and mostly fine, misread one spot badly (hand 33), and passed up one cheap bluff (hand 37). The +2.7bb is mostly noise.
