Played all 45. Final: **-36.8 bb** over 45 hands at 20bb-deep 6-max. Here's how it went.

**The short version**

This was a miserable table to sit at and almost all of my loss came from two flips I was a clear favorite in. Hand 29 I open JJ from the HJ, Yara jams 20bb from the SB, I call — she has KJs and rivers an ace-high flush. -20. Hand 39 I'm in the BB with AKo, CO opens, Dana jams the button, I snap — QJs, flop comes Jh9h5s. -20. That's -40 bb of my -36.8. Both calls I'd make again tomorrow. The rest of my session was mildly positive. So: ran bad, played okay, probably a bit too tight.

The structure matters here. Everyone is 20bb every hand, stacks reset, so this is basically a push/fold preflop game bolted onto a real postflop solver. The bots play a preflop chart and then genuinely solve the flop/turn/river (I could see it in the reviews — "solved 100 it, 300v300 hands"). That combination is nasty: the preflop is unexploitable-ish and the postflop is actually good.

**What it felt like**

Claustrophobic. At 20bb with five of these things behind me, every open is a raise/fold, and they jam over opens constantly. I opened five times from HJ/BTN/CO and got shoved on three times (hands 1, 25, 29, 35). Mei had AJo over my button min-raise in hand 1, Malik had 88 in hand 25, Yara had QQ in 35 and KJs in 29. None of those are bad shoves — but the cumulative effect is that stealing is expensive and I ended up folding a lot of marginal opens I'd normally take (J5o BTN hand 31, T8o HJ hand 41, 54s HJ hand 11). That might itself be my biggest leak this session: I let their aggression make me too passive, and I only won 2.5bb worth of uncontested steals all match.

**Hands that stuck**

Hand 36 was my best one and the one that taught me the most. A5s from the CO, Malik calls on the button. Board Kc9h3c — I bet 2.8 with the nut flush draw, he calls. Turn 4h gives me the wheel gutshot too. I thought hard about jamming 15.1 into 11.3 and talked myself out of it: I figured he wasn't folding Kx often enough to make a 42% breakeven fold rate, so I bet 4 instead. He calls. River 2s, I make the wheel, jam 11.1 into 19.3, **he calls with 66**. Pocket sixes. An underpair to the board king, after three barrels from the preflop raiser. That is a genuinely terrible call and it's the clearest exploitable thing I saw all session — I'd start value-betting much thinner against Malik and bluffing him basically never.

Hand 21 was my dumbest play. Marco limps the SB, I raise to 3.5 with K6o to punish the limp, he jams 20 instantly. I fold and lose 3.5. The review showed KQo — and the chart says he limps KQo 74% of the time and then jams 100% against any raise. So the SB limp here is a trap-heavy range, not the weak-passive range a limp usually means. I noted it and stopped isolating limps with junk.

Hand 42 I got run over. AJo in the CO, three-way, board K84, everyone checks, turn 3s and it checks to me again, so I stab 3 into 6.8 with ace-high. Yara check-raises all-in for 17.9 into 9.8 — a 1.8x pot overbet jam — with KJo. Top pair, weak kicker. I fold, obviously. I don't hate my stab and I don't think I can call, but the sizing is the interesting part.

Hand 9 I probably misplayed slightly. 75s in the BB, I turn two pair (sixes and fives) on 6Q6-5, Mei checks back the turn, I check the river too. I talked myself into "she bets her air if I check" — but her turn check made her range mostly showdown-value, and my two pair is only good against very little. She had 88. Checking lost me nothing, but the logic was lazy.

**What the bots do well**

Their preflop is clean and relentless. They jam the right hands over opens and they size it to put maximum pressure on a 20bb raise/fold range. Postflop they build pots properly and their check-backs are honest-looking traps — Marco checked flop and turn with KK on A42 in hand 15 and then made a small river value bet that I correctly folded J-high to, but it's a well-constructed line. They also clearly track you: one review showed Dana's model noting "jam freq 9% -> 10%, shift +0%" — it's adjusting to observed frequencies.

**What I'd start doing after an hour**

1. Stop opening marginal offsuit hands from HJ/CO. The resteal pressure is so high that raise/fold is a real cost; I'd shift to a tighter, more jam-heavy strategy from those seats — open the stuff that can call, and open-jam some of the rest rather than raise 2.1 and fold.
2. Flat the button and CO much more and stab when they check twice. My small stabs worked: hand 13 (K2s, 1.8 into 5.2, fold), hand 23 (33 on KK2, 1.5 into 4.7, fold), hand 43 (KJ high on 864, 1.8 into 5.7, fold). Three for three. They overfold to small bets in single-raised pots.
3. Against Malik specifically, value bet everything and never bluff.

**Specific leaks**

- **Malik calls off with no equity.** Hand 36, BTN, 20bb, K9c3c-4h-2s, I bet 2.8 / 4 / all-in 11.1 as the CO preflop raiser and he called all three with 66. Hand 38 also had him stacking off on a flop with bottom pair + straight draw. I'm fairly confident this is real — it's a clean three-street call-down with a hand that beats zero value hands — but it's one hand of direct evidence, so call it a strong hunch.
- **Yara's turn check-raise sizing is absurd.** Hand 42, BB, three-way, K84-3s, she jammed 17.9 into a 9.8 pot with KJo top-pair-weak-kicker. That's an overbet shove with a hand that's only called by better. It worked (I had ace-high), but against someone who defends, this line is bleeding money — you're folding out everything you beat and getting called by Kx-better, sets and two pair. Moderately confident; one hand, but the sizing was a 100%-frequency solver output, so it'll repeat.
- **They overfold single-raised pots to small flop bets out of position.** Hands 13, 23, 43, all 25-35% pot bets, all immediate folds. Low confidence that it's a true leak (three hands, and some of those were genuine air) but it's the first thing I'd pressure.
- **SB limps are strong, not weak** (hand 21). That's not a leak against me so much as a trap I walked into, but it does mean their SB limp range is capped in a predictable way postflop when it *doesn't* jam.

**What felt like a machine**

The jam sizing, mostly. Every shove is exactly the full stack, instantly, with no texture to it — AJo, 88, QQ, KJs, KQo all arrive identically. A human varies. The other tell was the overbet shoves on the turn with medium-strength hands (hand 42) and those enormous polarized river bets — Dana jamming 15.6 into an 8.8 pot with 82o on QQ9-3-J in hand 5, and Yara calling that with second pair. Those are solver outputs, not reads; no person bluffs their whole stack with eight-high there and no person calls it with 96. And the preflop never deviated — same 2.1x open, same 3x from the SB, every single time, regardless of who'd been running over the table. A human who'd watched me fold 60% of my opens to jams would have started jamming on me with 72o. These never changed the sizing once.
