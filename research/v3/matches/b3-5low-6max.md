Forty hands done. Here's how it went.

I lost 53.3bb over 40 hands, which is a horrific-looking -133bb/100, but the confidence interval runs from -315 to +48, so honestly that number means almost nothing. Three hands account for 60bb of it and all three were me getting my 20bb stack in. Strip those and I was grinding along roughly flat. So: mostly variance, with two real errors in there that I'll own.

The thing that defined the session is that these are not people. They're a preflop chart bolted to a live solver that gets about 180–220 iterations per flop node. You can see it in the output — "allin 99%", "fold 100%", "raise 100%". There's no texture, no tilt, no leveling. They never slowed down, never sped up, never did anything different against me after I'd shown them a bluff or a value bet. It plays like a wall.

**The hands that stuck.**

Hand 22 was the first gut punch. I opened AK from UTG, Marco cold-called from CO, flop came Ah 7d Td with two diamonds. I bet 4 into 5.7 with top pair top kicker and he jammed 17.9. I called getting 2:1 — needing 33.5% with TPTK against a range that on that texture should be loaded with flush draws and combo draws. He had ATo for two pair. I'd make that call every single time. Pure cooler.

Hand 30 was *not* a cooler, it was me being bad. I opened A5o from the cutoff, Yara jammed 20bb from the big blind, and I called off needing 44%. My reasoning was "their blind strategy is pure-jam, so it has to be wide to be balanced." That's half-right and the half I got wrong is the expensive half — a pure-jam strategy is still weighted toward the top of the range, and A5o is dominated by exactly the aces that jam. He had AK. I need about A9o/77 to be calling there, not A5o. That's a straight 20bb donation and I knew it as soon as I saw the cards.

Hand 33 is the one I still think I played right and still lost. KJo in the big blind, flop Ks 9s 3d, I check, and Yara shoves 17.9 into a 4.7bb pot — nearly a 4x pot overbet. I'd already noted Otto doing the identical thing on hand 26 (shoving 17.9 into 4.7 on Q63r). My read was that these overbet nodes are the undertrained solver collapsing its whole range onto one giant size. I called with top pair. He had aces. The review confirmed the solver was jamming at 99% frequency, which — if the whole range does that — means top pair is a fine call. Right process, worst possible card.

Hand 9 was the one that actually felt good. 95s in the BB, flopped flush draw plus gutshot on 748, turned top pair, bet 3 and then bet 3.5 on the river. Marco called both streets with AJ-high. No pair, no draw, paying off two bets. That's the clearest exploit I found all session.

**What they do well.** Preflop is genuinely tight and correct — a lot of 100% folds, clean position-aware ranges, and the 20bb blind strategy of pure-jamming with no small 3-bet is theoretically sound and really annoying to face. It means every time I open from late position I'm risking 2.1bb into a coin-flip-or-fold decision with no cheap way out. Postflop their range protection is good: hand 12, Lars checked back AQ-high 100% on 867 because the board smashed his calling range, and I read that as weakness and probed the ace turn straight into his newly-made top pair. He raised to 9 and I folded 5.1bb. Their flop check-backs are not weakness. That cost me and it was a real lesson.

**What I'd do after an hour.**

Value-bet them thinner than feels right. The AJ-high call-down in hand 9 wasn't a one-off; their river calling ranges are wide against small sizings. Three streets of 30% pot with any pair looks like free money.

Correspondingly, stop bluffing small. If they call turn and river with ace-high, my small-sizing bluffs are lighting money on fire.

Stop probing turns after they check back the flop. That's the exploit running the other direction — the check-back is range-driven, not hand-driven.

And tighten up massively against the 20bb blind jams. Their jam frequency looks loose because it's pure, but the top of it is real.

**The leaks I'd bet on.**

The big one, and I'm about 70% confident: the postflop solver collapses onto a single absurd size at low-SPR nodes. Hands 26, 33, 39 and 40 all had a bot shoving 17.9 into a pot of 4.7 on the flop — a 3.8x pot overbet. On hand 33 the review literally printed "allin 17.9bb 99%, bet 1.6bb 1%" with AA. That's a solver that's been handed two bet sizes and about 180 iterations and has not converged; it's picking the maximum-pressure button for nearly everything. The exploit is that you must call these much wider than instinct says — you only need 44% and their range includes everything. I got punished for acting on it twice, but I'd keep doing it with a hundred hands of sample. This is the one I'd most want to confirm.

Second, more of a hunch from one hand: hand 12, Lars's turn raise to 9 showed "raise 68%, call 17%, allin 15%." That's a real mixed strategy, which is fine, but it was flagged "safe" mode — a different code path than the other nodes. Different nodes getting different solver treatment means their strategy isn't internally consistent across streets. I only saw it once, so, maybe 40% that it's exploitable.

Third, low confidence but worth watching: hand 9's Marco calling two barrels with ace-high and hand 32's Otto checking back AT on a Q-8-8-5 river he almost certainly wins. There's a passivity on low-SPR showdown streets that doesn't match the maniac overbetting on flops. I'd want to see thirty more river spots before I'd name it.

**What made them feel like machines.** The overbets, mostly. No human shoves four times the pot on an unpaired flop over and over, with aces and with air, with the same size every time. And the total absence of memory — I bluffed, I value-bet, I folded for an orbit straight, and nothing on the other side moved a millimeter. A person would have started fighting back.
