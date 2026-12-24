Forty hands done. Final: **+65.45 bb** (+163 bb/100, which is a meaningless number over 40 hands — the confidence interval is roughly ±530).

**How it felt and how much was luck**

Honestly, most of my profit is one hand. Hand 3 I open A7s on the button, it 3-bets to 9.25, flop comes 5c9hQh, it leads 33% and I raise to 17 with the nut flush draw. It jams 73.75 more. I tanked (mentally) and called getting 36.9% — I made it about 33–37% equity depending on how many heart semi-bluffs it has, so basically a coinflip-priced call. It had KdKh, which was the *best* case for me (I had ~42% because an ace also wins), and the river came Ad. That's +100 bb in one pot. Strip hand 3 out and I'm around -35 over the other 39 hands. So: I didn't beat this bot. I ran good in the one big pot and then ground out small edges in the other direction.

Subtract that and the honest picture is: it took money off me in single-raised pots where I defended the big blind with junk and in 3-bet pots where I called and then had to fold the turn three times.

**Hands that stuck with me**

Hand 1, first hand of the match, I open T6o and bet 1.5 into 5 on K73r and get check-raised to 6.3. Fine, I fold, it had 33. But that was the first of a pattern — I small-bet flops five or six times and got check-raised three times (hand 1, hand 11 to 3.1x, hand 17 to 4x). That's a very high check-raise rate against a 25–33% c-bet and it genuinely made my button uncomfortable.

Hand 6 was the one that cracked the code. I had Th8h on 4h Ad 6s, it range-bet 25%, checked the turn, I bet 4.2 into 8.3 on the river with ten-high and it folded. The review said it had **J2o** and had bet 100% on that flop. That told me its small c-bet is a literal range bet and the turn check-back is a surrender. After that I started attacking that node constantly.

Hand 17 hurt and taught me the most. A6o, I bet 1.6 on Ah7c2d, it check-raises to 6.5, I call with top pair, turn 4d it bets 18 into 18 — pot. I folded; it had A7 (two pair). Combined with hand 15 (77 set, pot-bet turn) and hand 33 (99, pot-bet turn), I settled on a rule: **pot-sized turn barrel = real hand, fold one pair**, and that rule saved me probably 40 bb over the session.

Hand 26 is the one that embarrassed me. T5o in the BB, it checks back AK4, I probe the turn 2.5 with a pair of tens on the third spade, it calls, river 9d and it bets **15 into 10**. I folded needing 37.5%. The review: Jd7s. Complete air, busted backdoor. Its strategy there was 64% on the big size. So the overbet is a bluff-heavy node, and I folded a legitimate bluff-catcher. If I'd had another hour I'd be calling that spot with any pair.

Hand 29 was just a cold one — JTs in a 3-bet pot, top pair on J64ss, it check-called, turn and river brought the fourth and fifth spades plus a T, and it showed AcQd for the straight. Nothing to do, I checked it down and lost 18.

**What it does well**

Its turn play. When it had it, it bet pot, and the pot-size bet was almost always correct — sets, two pair, overpairs, and it got maximum. It also check-raises flops with real semi-bluffs (hand 11: J9 with a gutshot and a backdoor flush, then barrelled a paired turn with three outs and made me fold eight outs). It folds cleanly: I never saw it call off a bad river. And its preflop is wide and well-structured — it 3-bet me on roughly 40% of my opens (KK, 99, 77, ATo, AQo all 3-bet), which made opening offsuit junk from the button genuinely expensive.

**What a good human starts doing after an hour**

1. **Stop small-betting flops as the button.** Either check back or bet 50%+. The 25–33% bet got raised ~half the time and it raises with equity, so I'm folding equity away or calling into a range that barrels pot on the turn.
2. **Probe every turn after it checks back the flop.** It checked back the flop in position in hands 8, 14, 26, 28, 34 — and folded to a 50%-pot turn probe in 14, 34, 39-equivalent spots. Three for three on folds, one call. That's free money.
3. **3-bet it relentlessly from the BB and c-bet the flop.** Hands 4 (KK on QT3dd) and 18 (ATs on 997) — it called my 3-bet and then folded to a single flop c-bet both times. Hands 32 (A7o) and 36 (A4s) it folded preflop to the 3-bet. Four for four.
4. **Call its river overbets wide.** See hand 26.

**Specific leaks**

- **Over-folds in 3-bet pots as the caller, in position, facing a flop c-bet.** HU 100bb, I 3-bet to 9.5, it calls, SPR ~4.8, I bet 30–50% on a dry-ish board (QdTh3d in hand 4, 9d7h9c in hand 18) and it folds immediately both times. Two hands is a small sample, but two for two on different board textures plus the preflop folds in 32/36 points the same way. Moderately confident.
- **Over-folds to turn probes after checking back the flop.** Hands 14 (AhKc2c, 7c turn, folded 2.5 into 5 to my ten-high), 34 (5dAdAh, 6d turn, folded 2.5 into 5), 39-flavour spots. I bluffed three of these with nothing and won all three. Fairly confident — the flop check-back range is pure give-up.
- **Over-bluffs the river overbet when its line is capped.** Hand 26: checked back AK4 flop, called a 2.5 turn probe with Jd7s (no pair, backdoor flush), then bet 15 into 10 on a brick-ish river. The solver output showed 64% weight on the overbet. If the hand that gets there is that weak that often, a pair is a call. One hand, so call it a hunch — but it's a hunch backed by its own printed strategy.
- **Passive with made hands after its flop check-back.** Hand 28 it checked AhJs down on 5c4hQs-Qc-9c and lost to my T4o's counterfeit-proof two pair; hand 31 it checked ATo down three streets on KQ2-9-K. It leaves value on the table in medium-strength spots. Confident, two clean examples.
- **Calls flop check-raises with underpairs and then plays dead.** Hand 12: I check-raised Q42r to 5.5 with J6o, it called with 77, then checked turn and river and won at showdown with the worst made hand possible. The call is fine; the two checks after mean a turn barrel almost certainly takes it. I only tested this once.

**What made it feel like a machine**

The reviews gave it away — almost every decision came back "strategy: 100%". No mixing at most nodes, so the same board and the same bet size gets the same answer every time, forever. A person has texture; this thing is a lookup. And its preflop is a hard chart: 2.5 open, 9.25 3-bet, every time, to the decimal. Postflop it only ever used a tight set of sizes — 25%, 33%, 75%, exactly pot on turns, 1.5x pot on rivers — and the sizes mapped almost one-to-one onto hand strength, which is the opposite of what a thinking human does. It also never adjusted to me. I probed the same turn node three times in a row with air and it folded all three times without a flicker.
