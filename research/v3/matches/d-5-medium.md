I'm done — busted both days, 4th of 6 each time, -40bb over 62 hands. Here's how it actually went.

---

Honestly, this was a frustrating day. I came in planning to play solid 20bb poker — open 2.2, three-bet with real hands, don't spew — and what I ran into was five bots that shove ten to eighteen times the pot with garbage. Day 1 I played scared. I folded to every single all-in, and the thing I didn't realize until I read the logs afterward is that **they were counting**. One of their decision printouts literally says `preflop read (n=7): f 100->1%, a 0->99%` — because I'd folded to seven straight jams, Kofi bumped his all-in frequency to 99% and shoved his entire 39.5bb stack over my cutoff open with **K6 offsuit**. I folded A4s to it. He was printing money off me and I was congratulating myself on discipline.

Day 1 ended with me grinding down to 11bb and calling off A8o against Keiko's 35bb shove. She had AK. Fine, that one was just being short.

Day 2 I finally adjusted, and for a while it felt great. Hand 34, I open AQs from UTG with 18bb, Keiko jams 27.4 — a hand earlier in the day I'd have folded. I called, she turned over **KJs**, and I doubled to 38bb and was basically the chip leader. That was the read paying off exactly as designed.

Then hand 46 broke my heart. I raise to 3 from the small blind with TT, Marco three-bet-jams his whole 30bb stack. By then I was certain their jam ranges were junk, so I called. He had **Q8 suited** — their own solver log shows `allin 94%` with it. I was a 70/30 favorite for the biggest pot of the day and the board ran Jh 4s 6d **Kd Jd**. Runner-runner flush. 6.7bb left. That was the day, right there; I had the read, made the correct call, and lost.

I clawed back to 24bb off a couple of good spots, then hand 59 I called a 21bb squeeze with A7o — Marco had 22, flopped a set anyway. That one I'd call thinner about; A7o was about 48% against what he actually had, but it was a marginal call, not a clear one. Busted on hand 62 calling 4.7bb of my last 5.7 with T4o against a 44bb shove into my big blind. Breakeven at best. No complaints.

My own mistakes, no excuses: hand 15 I bet 3bb on a JJ99 turn holding K6 — a double-paired board where my bluff folds out literally nothing and Keiko's ace-high calls instantly. That's just donating. Hand 32 I probed 2.5bb into two checkers on A-K-5 with 77 and had no answer when Keiko check-jammed; she had A3, so the fold was right, but the bet was pointless. And hand 54 I folded 33 to Keiko's limp-jam — I reviewed it, she had AQo, I was 53% and needed 43%. I'd already written the note saying "call these" and then didn't. That's the one that actually annoys me.

(One housekeeping note: my attempt to batch all four reviews into one shell loop got blocked by the sandbox, so I ran them one at a time instead. Nothing was lost — I got every hand I wanted.)

## How each day went

**Day 1 (hands 1–19, busted, 4th of 6, -$1000).** Played too tight and too scared. I folded to all seven all-ins I faced, which their engine measured and exploited — Kofi's 39.5bb K6o shove over my open is the proof. Never got above 20bb. Busted calling AK with A8 when short. Maybe 30% luck (the AK call was a legitimate short-stack call that lost), 70% my own passivity feeding a machine that was explicitly modelling my fold frequency.

**Day 2 (hands 20–62, busted, 4th of 6, -$1000).** Much better poker. I adjusted to calling their jams and it worked immediately (+19.4bb on hand 34 vs KJs). Got to 38bb and the chip lead. Then lost 30bb as a 70% favorite (TT vs Q8s, runner-runner flush) and that was essentially the whole day. Mostly luck — I'd say 70% variance. The AQs double-up and the TT cooler were the same read; one won, one lost, and the losing one was four times bigger.

## When I beat them

- **Preflop over-shoving, enormously wide, verified from their own strategy output.** Keiko jams 27.4bb (her whole stack, ~1.4x mine) over my 18bb UTG open with **KJs**, `allin 100%` — hand 34, +19.4bb. Marco jams 30bb over my 3bb SB raise with **Q8s**, `allin 94%` — hand 46. Kofi jams his full 39.5bb (18x my open) over my 2.2bb CO open with **K6o**, `allin 99%` — hand 13. Keiko limp-jams 45bb with **AQo** into a 3.5bb raise — hand 54. These are wrong because a 10–18x overshove risks the whole stack to win 2–3bb, and any sane calling range crushes KJs/Q8s/K6o. Calling with any pair or decent broadway is straightforwardly profitable against it; they just happened to win the two biggest flips.
- **They widen their jams specifically because I fold.** Hand 13 log: `preflop read (n=7): f 100->1%, c 0->0%, a 0->99%`. Hand 18 log: `preflop read (n=9): f 3->1%, c 77->37%, a 20->63%`. So the over-jamming isn't fixed — it's a response to a measured fold frequency. The exploit is the loop itself: fold a few, let them crank to 99% all-in, then start calling. That's a leak in the adaptation, not just the range.
- **Marco ("showman") gives up completely when he checks a turn, and folds ace-high to any river bet.** Hand 30: he opens UTG 2.3 with A9o, c-bets 1.7 on 3h6dJh, checks the 4d turn, and folds `100%` to my 2.5bb river lead on 3c — I had K7 high, +4.5bb. Hand 24: same pattern, small c-bet with A6s, then checked both turn and river. Wrong because his small-c-bet-then-check line is perfectly transparent; a river stab prints against it with any two cards.
- **Short blinds fold to a plain min-ish raise far too often.** My 2.2–3bb opens took the blinds uncontested on hands 2, 6, 31, 39, 51 (and a 2.5bb SB raise with A5o on 51 won outright against a 58bb big blind). At 20bb they appear to have no blind-defence frequency worth the name.

## What I would do to them next time

1. **Call their jams. That is the whole game.** Against 15–30bb shoves from these charts, call with any pocket pair, any ace, any two broadways, and suited connectors down to about 76s. Specifically: do not fold 33 to a limp-jam (hand 54), and do not fold a 15bb stack with KQ/AJ to a 27bb shove. Their shove range is at best the top 50% and at worst any two.
2. **Deliberately farm the adaptation.** Fold to the first five or six all-ins on purpose — cheaply, from the blinds — so their read on me reaches `f 100%`. Then open a hand I'm happy to get in with and let them jam 99% of the time with K6o. That's a near-free double-up and it's exactly what happened to me in reverse.
3. **Open small and often from late position at 20bb.** 2.1–2.2x gets through constantly. Button and cutoff were my only winning seats (+11.4 and roughly break-even); the blinds bled -74bb between them.
4. **Stab every river they check twice.** Especially against the showman type. Small — 30–40% pot is plenty; he folded ace-high at 100%.
5. **Stop bluffing into calling stations on static boards.** No more K-high barrels on JJ99. These bots call down with any pair and some ace-highs; against them I want value bets and preflop call-offs, not creativity.
6. **Don't probe-bet into a field that checked to me when I hold a medium pair with no plan.** Check back 77 on A-K-5 and take the free showdown.

## How sure I am

- **Over-wide preflop jamming:** very sure. I faced it 11+ times across both days and verified four of them against the engine's own printed strategy with exact hole cards and percentages (`allin 94%` with Q8s, `allin 99%` with K6o, `allin 100%` with KJs, limp-jam with AQo). This is not chance — I read their decision weights, not just outcomes.
- **Adaptation to my fold frequency:** sure about the mechanism, thin on sample. Two direct log quotes (hands 13 and 18) showing explicit `preflop read (n=7)` / `(n=9)` adjustments toward all-in. The mechanism is confirmed in black and white; how hard it can be farmed, I only got to test once.
- **Marco's turn give-up / river fold:** likely but not proven. Two clean instances (24, 30), one of them a verified `fold 100%` with A9-high. Two hands is two hands — I'd want five before I bet big on it, but the pattern matches a standard solver-bot leak.
- **Blinds folding to small opens:** five or six instances, small sample, and some of it is just card distribution. Real but modest.
- **Postflop:** I found **no** exploitable postflop leak in Keiko or Sasha. Keiko's scary check-raise all-in on A-K-5 (hand 32) was A3 — top pair, a value raise. Her 11.6bb flop overbet on 2-K-Q (hand 18) was the nut flush draw, which is a defensible polarised jam. Their postflop is genuinely solver-driven and I'd be inventing a leak if I claimed otherwise. The money is preflop.

The -40bb line over 62 hands has a 95% confidence interval of roughly [-212, +83] bb/100, which is a polite way of saying 62 hands tells you almost nothing about how well I played. What I'm confident about is the read; what beat me was a runner-runner flush in the one pot where the read mattered most.
