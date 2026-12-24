My fold with Js2c in the small blind is still going through. The game engine restarted and is replaying 154 logged requests to rebuild the bots' state, and that took longer than the command's 120-second limit, so it's now running in the background. I'll wait for it to finish before sending anything else, because a second command now could clash with the replay.

The match isn't over. I've played 63 hands and am down 30bb over the session. On day 6 I have 29.5bb at a five-handed table, and I'll keep playing as soon as the fold goes through.

The match is over. I won the table on the third day after busting the first two.

That was a rollercoaster. My first two days were short: two bustouts in 34 hands, both times shoving or 3-bet shoving into a better hand. The third day (the tool's "day 6") ran 67 hands. I was stuck around 20bb and sliding, then a couple of big pots flipped my way and I closed it out. I finished the session at −1.4bb over 101 hands and +$3000 net ($5000 for the win minus $1000 for each bust). I won't pretend it was skill. The two pots that turned the day were a rivered set and a rivered flush.

## How each day went

**Day 1 (hands 1–7): busted, 3rd of 6.** In seven hands I lost my whole stack. On hand 7 I shoved A4 on the button and Lucia called with 22. A king paired on the flop, which counterfeited their pair, and then I made two pair with an ace on the turn. The river was a club, which matched what the table showed: Lucia won, so the club gave them a flush. The shove itself was fine. Losing it was mostly bad luck, plus a bit of impatience at 20bb.

**Day 2 (hands 8–34): busted, 5th of 6.** I bled small pots. Hand 23 was a check-raise I couldn't continue against. Then on hand 34 I 3-bet shoved Q7s from the small blind over Kofi's open, and Kofi had AT. That shove was too loose. The rest was folding while Saoirse and Wren shoved over my opens again and again (hands 19, 25).

**Day 3 (hands 35–101): won, 1st.** Before the restart I was grinding down. AA held on hand 45, and I lost a set-mining spot with 55 on hand 51. After the restart I had 29bb. Then these hands decided it:
- **Hand 72:** I had KT with an open-ended straight draw and top pair on the turn, and shoved. Felix called off with A8 holding the nut flush draw, and the river ace made my straight. I was ahead when the money went in.
- **Hand 74:** I squeezed 44 over Diego's open, Anouk 4-bet shoved JJ, and I called getting about 3:1. I rivered a set. That was pure luck, though calling was correct at that price.
- **Hand 86:** I shoved J4 from the small blind into Anouk's 8bb and ran into AA. **Hand 97:** I shoved A7s over Anouk's open, they called with 99, and they turned a full house. I gave back about 26bb in those two hands.
- **Hand 101:** Three-handed, I 3-bet A5o to 25bb over Marco's button open. Anouk cold-called with AQ and Marco called with AT, leaving himself 1.7bb. On a 4d-Td-3d flop I shoved my nut flush draw and the river king of diamonds made the flush. That ended the day.

Overall, luck decided it. Over the day I was roughly even on all-ins against hands that were ahead of me, but I won the two that mattered most.

## When I beat them

I found almost nothing where the bots really misplayed against me. Here are the honest candidates:

- **Hand 101, Marco (BTN, 25bb, AT offsuit).** He opened, I 3-bet to 25bb, and he called 22.9bb, leaving himself 1.7bb behind. If he wanted to play, he should have shoved, because calling just commits him without any fold equity. His solver also gave calling 100%. AT against a small-blind 3-bet plus a cold-caller three-handed is borderline, so this is less of a leak than it looks.
- **Hand 101, Anouk (BB, AQ, about 35bb).** They flat-called a 25bb 3-bet, which left them 10.7bb on a 70bb+ pot, instead of shoving. That's another passive commitment. They still called the flop with ace-high and no draw. It's minor.
- That's all I can show. Felix's call with A8 and the nut flush draw (hand 72) and Anouk's JJ shove (hand 74) were both reasonable.

## What I would do to them next time

1. **Check-raise Anouk's turn stab.** On hands 59 and 69 Anouk called my flop c-bet, I checked the turn, and they bet 4.2bb into about 8.4. Both times I folded. The review of hand 69 shows they had 76 (a gutshot) while I folded the best hand with ace-high. Their turn-betting range is wide (the solver bet 59% at that size). The plan: check-raise or check-call that turn with any showdown value.
2. **Don't open marginal hands in front of the shove-happy players.** At 15–25bb, Anouk, Saoirse, Wren, Callum and Diego re-shoved over my opens very often (hands 19, 25, 38, 42, 55, 60, 99). Against those players I'd either open-shove the hands I want to play or fold them, and stop min-raising trash.
3. **Once I'm the big stack, open-shove into the short stacks.** On hands 82–84 they folded every time. They do call with real hands (AA on hand 86), so keep the range sensible.
4. **Call river bets more often when it's been checked down.** On hand 91 Diego bluffed the river with Q-high after two checked streets.

## How sure I am

- **Anouk's turn stab after a flop check-call:** seen twice, once confirmed as a bluff by the review. That's suggestive but could easily be chance.
- **Frequent re-shoves over opens at 20bb:** seen about 8 times across three tables. Fairly confident, but at 20bb that may just be correct solver play rather than a leak. It means I should fold my marginal opens, not that I can exploit them.
- **Passive calls that commit them instead of shoving (hand 101):** seen once. That isn't a pattern.
- **River bluffs after checked streets:** seen once (hand 91). That's anecdote.

Honestly, I found no reliable exploitable leak. These bots play close to a chart and solver at short stacks, and my results were mostly variance.
