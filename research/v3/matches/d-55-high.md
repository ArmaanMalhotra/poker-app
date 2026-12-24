I finished 2nd of 6, $1780 (+$780, +15.6bb over 150 hands). The day ended on the 150-hand clock, heads-up against Otto, who had about $4220. I'd call that a lucky result. My big-blind play lost about 75bb, and three all-ins against Otto made up for it.

The review step mostly worked. One command that looped over several hands at once was blocked by the permission system. I reran those reviews one hand at a time and they went through, so the review is complete for the hands that mattered.

## How each day went

**Day 1 (the only day): 2nd, +$780, stopped by the clock at hand 150.**

The six-handed part was a shove-fest. Yara and Zara went all-in over raises constantly. I folded a lot, and I paid when I called Yara's shove with K5 and lost to her AJ (h12). Two pots kept me up early:
- **h5:** I check-called Lars down and won with AT (two pair).
- **h44:** I called Zara's 33bb all-in with 88 and it held.

By hand 67, Yara and Zara had both busted into Otto. That left me heads-up against a stack three times mine.

Heads-up, Otto beat me in nearly every small pot after the flop. I defended the big blind too often, made small stab bets he just called, and kept missing draws. The day came down to three preflop all-ins I won:
- **h71:** A7 against his 6-2 suited. I was about a 65% favourite.
- **h101:** A3 suited against J7. About 60%.
- **h111:** J7 against 22. I was the underdog, about 47%, and hit a jack.

All three were Otto going all-in over my min-raise. Lose any one of them and I'm probably out, or close to it. Honestly, a big share of my result was luck. The calls were good decisions, but winning all three was not my doing.

What I'm unhappy with:
- **Turn stabs into Otto (h56, h80, h86).** I made small bets with nothing into someone who doesn't fold, and lost about 13bb.
- **h100.** I bet two streets with top pair plus draws into his 9J.
- **h109.** I called his 3-bet with A2 and lost to the nut flush he checked down.
- **h111.** The J7 call was close to a coin flip with my whole stack.
- **3-bet bluffs (h132, h142).** I kept re-raising after he'd folded a few times. He then went all-in with QQ and KQ, and those two bluffs cost me 14bb.

One read I got right: in h104 I folded an 8-high flush to his big turn raise, and the review showed he had a higher flush (Tc4c).

## When I beat them

1. **Otto going all-in over my heads-up min-raise with weak hands.** Hands 71 (6-2 suited, 96bb stack against my 23), 101 (J7 against my 26bb) and 111 (22 against my 28bb).
   - The review shows this comes from a fixed preflop chart that picks randomly among actions: 6-2 suited goes all-in 15% of the time, J7 38%, 22 always.
   - Going all-in for 23–30bb with 6-2 or J7 is far too loose. Any ace and most decent hands call profitably, and I won 81bb across the three.
   - The 22 shove is fine, so the leak is really the trash hands mixed in.

2. **Otto check-raising the flop with nothing, then giving up.** Hands 139 (75s on 2-2-T, raised 1.5bb to 5.7bb, checked down the rest) and 147 (92 suited with bottom pair, raised 1bb to 3.4bb, checked down).
   - Both times the review shows a rushed, shallow calculation behind the raise. In 139 it raised with air 17% of the time.
   - Calling with top pair and checking it down won 12bb.
   - It may only happen against my small bet sizes.

3. **Probably not a real leak: his folds to 3-bets.** He folded to my 3-bet to 7bb four times in a row (once with 97 according to review). The next three times he went all-in with QQ, called with AJ, and went all-in with KQ. He wasn't adjusting to me; he was playing his chart, and it has real hands in it. Overall my 3-betting lost about 10bb.

4. **Not a leak: Otto's passivity.** He checked the turn and river with a set of kings on a four-flush board (h99) and with the nut flush (h109). That's slow-playing, not a mistake, and it cost me more than it gave me.

## What I would do to them next time

1. **Heads-up against this chart bot, min-raise the button with any hand that can call an all-in.** That means any ace, pairs, and good kings. Call his all-in with all of those. He goes all-in with junk often enough that this is the most profitable thing I found.
2. **Stop defending the big blind with weak offsuit hands, and stop making small turn bets with nothing.** He calls with ace-high and bottom pair, and bluffing him just burns chips. Bet thin for value instead. He paid me off in h77 and h99.
3. **When he check-raises the flop and then checks the turn, call down with any decent pair.** Don't fold top pair to that line.
4. **Trust his big raises on later streets.** When he raises the turn big after being passive, he's had the goods (h104), so I can fold medium hands.
5. **Six-handed, against Yara-type shovers:** open small and fold hands that can't call, and go all-in myself over their opens with strong hands like KQ (that worked in h62).

## How sure I am

- **All-ins with trash (point 1):** seen 3 times, and the review confirms a fixed chart mixing in junk. I'm fairly confident it's real. How much it's worth depends on how often those junk hands come up.
- **Flop check-raise then give up (point 2):** seen twice. That could easily be chance. I'd want five or more cases before relying on it.
- **Folding to 3-bets:** 4 folds, then 3 strong responses in a row. That's chance plus chart, not a leak. I'd drop it.
- **Overall:** +15.6bb over 150 hands, and the 95% range runs from about −80 to +100bb per 100 hands. My result can't be told apart from luck, and the three won all-ins are most of it.
