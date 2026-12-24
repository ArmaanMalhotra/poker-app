# Poker psychology: what holds up, and what the bot does about it

Branch `v3-psyche`. This is about reading the human opponent, not about Elite's own table manners.

## Short version

- Two habits held up in real hands and were built: **players loosen up before the flop just after losing a big pot**, and **each player's big river bets have their own honesty level**.
- Much of the folklore did not hold up. After a big loss, players on average do **not** start calling everything after the flop, do **not** spew bluffs, and do **not** clearly go after the player who beat them.
- The most valuable finding is not emotional at all: people **under-bluff big river bets and nearly all river raises**.
- **On:** the river correction, for the human seat only. The gain is real but small: about 0.2 to 0.4 bb/100 against players who under-bluff.
- **Off:** the after-loss read. It spots the habit reliably, but acting on it did not win money. Timing tells are also off, because nothing here could test them.

## Where the evidence comes from

1. Published studies, listed at the end. I read abstracts and summaries, not the full papers.
2. About 620,000 real online cash hands from 2009 (HandHQ), in two groups: 25/50NL ("low") and 600/1000NL ("high"). Each player is compared with himself, so loose players do not pass for tilted ones. Ranges are 95% intervals. These are old online games against strangers; a friend playing this app may behave differently.
3. A prediction test: does knowing the habit improve the forecast of the same player's next action? A habit had to pass this to be built.

## What the evidence says, belief by belief

| Belief | Verdict | What real hands show (low / high stakes) |
|---|---|---|
| Losing a big pot makes people play looser | **True, before the flop, briefly** | Folds to an open fall 2.1±0.8 / 2.3±0.6 points over the next 10 hands. Strongest in the first 3 (3.6 / 2.8), mostly gone by 20. Re-raises rise about 1 point from a base of 3.8% / 6.7%. Agrees with Smith et al. and Eil & Lien |
| Winning makes people reckless ("house money") | **False; slightly the reverse** | After a big win they play 0.5±0.4 / 0.7±0.4 points fewer hands. Eil & Lien also found no house-money effect |
| Tilted players call down | **Not on average** | After a big loss they fold slightly *more* to bets after the flop: +2.0±1.2 / +1.3±1.1 points |
| Tilted players spew bluffs | **Not on average** | Betting when they could check: -0.8±0.8 / 0.0±0.7 points |
| Revenge on whoever beat you | **Not supported** | Extra effect against that player has opposite signs in the two groups |
| Show a bluff and they will pay you off next time | **Not supported** | People folded more to that bettor afterwards, not less. Part of this may be a counting artefact, so I claim only "no sign of extra calling" |
| A sudden burst of aggression gets looked up | **Barely** | The last 10 hands matter about 0.3 to 0.5 points per 10 points of aggression. Long-run reputation matters more: 2.5 / 3.6 points |
| People chase when stuck, or freeze when ahead, over a session | **Weak and inconsistent** | Did not help prediction |
| Long sessions make play worse | **Unclear** | Slightly looser with time (about 1 to 2 points by hand 150 to 300). That is not proof of fatigue, and I found no good study |
| Bet size gives away hand strength | **True, and it varies by player** | River trips-or-better share climbs from 25% on small bets to 64% / 56% on the biggest |
| Big river bets are often bluffs | **False** | See the next table |
| Fast or slow bets give hands away | **Plausible, unproven here** | Decision times leak private information in bargaining and cascade experiments (Konovalov & Krajbich; Frydman & Krajbich). I found no controlled study for online poker, and this data has no timings |
| Physical tells | Real, but not usable | Arm motions carry information live (Slepian et al.); the app cannot see them |
| Scared money, sunk cost | **No solid study found** | Not built |
| People think only a step or two ahead | Supported in lab games (Camerer et al.) | Too general to become a signal |

People also call too much in a simplified poker game and do not learn out of it (Seale & Phelan). The existing opponent model already measures each player's calling.

**River bluffs, share of called bets that were nothing**

| | small (<0.4 pot) | 0.4-0.7 | 0.7-1 | 1-1.6 | >1.6 pot |
|---|---|---|---|---|---|
| Balanced player | 16-17% | 26% | 31% | 34-35% | 44-45% |
| Low stakes, bets | 17% | 20% | 21% | 19% | 15% |
| High stakes, bets | 18% | 26% | 25% | 28% | 22% |
| Low / high stakes, raises | 6 / 9% | 10 / 15% | 8 / 8% | 10 / 9% | 4 / 13% |

"Nothing" is a strict count, so the true gap is somewhat smaller. It is still large for raises and very big bets.

## Prediction test

Gain in forecasting the next decision, in 1e-4 nats per decision (positive is better).

| Habit | low | high | |
|---|---|---|---|
| River honesty, learned from zero for each player | +37±9 | +50±16 | passes |
| ... plus that player's bet sizes | +62±17 | +63±21 | passes |
| River honesty, starting from the population table | +249±31 | +108±49 | passes, much stronger at low stakes |
| Folding to an open after a big loss, from zero | +20±8 | +18±7 | passes |
| First raise after a big loss, from zero | +11±5 | +4±5 | low stakes only |
| Re-raise after a big loss; tightening after a big win | not significant | not significant | |
| Folding or betting after the flop, after a loss or when ahead | negative | negative | dropped |

## What the bot now does

The reader is `P.PsyRead` in `js/ai/psyche.js`; the switches are `CONFIG.psy` in `js/ai/elite.js`. It uses public information only and applies only to the seat marked human.

- **`river: 'pop'` (on).** When the human bets or raises the river, Elite works out how many bluffs it expects there and lowers that to what people really do at that size (the table above; 16% for raises, a looser count that includes weak pairs). It starts from people in general rather than from neutral, because that predicted far better. It never adds bluffs without evidence from this player, and it is capped.
- **Working with the response model (`CONFIG.rm`).** That model learns from the same showdowns. So while it is on, this read uses only the population part and fades out as the model gets to know the player. Nothing is counted twice.
- **`tilt` (off).** For 10 hands after the human loses half a stack or more, it would treat their ranges as looser by the amount this player has shown, up to 0.6 log-odds.
- **`timing` (off).** Think times are recorded but not used.

## Test results

**River read** (`sim/bench/psyriver.js`). Heads-up, 20bb. Each river bet Elite faces is replayed with the read on and off, and Elite's whole range is valued against the hand the opponent really holds. Two strengths were fixed in advance and tried on fresh deals; the stronger one ships.

| Opponent | River bets | Bluffs / balanced | Weaker (0.42), bb/100 | **Shipped (0.84), bb/100** |
|---|---|---|---|---|
| Never bluffs the river (matching bot) | 45 | 2% / 26% | +0.11 ± 0.20 | **+0.37 ± 0.20** |
| `pros` human-model bot | 37 | 11% / 27% | +0.03 ± 0.16 | **+0.22 ± 0.15** |
| Balanced (Elite itself) | 26 | 31% / 28% | +0.05 ± 0.15 | +0.13 ± 0.65 |
| Over-bluffs the river (worst case) | 39 | 56% / 28% | -0.56 ± 0.56 | -0.11 ± 0.72 |

**After-loss read.**

- Detection, six-handed: found in 79% of sessions by hand 150 and 100% by hand 300. False alarms about 7%.
- Value (`sim/bench/psyvalue.js`, first preflop decision, 20bb): **-0.13 ± 0.13 bb/100** against a permanently tilted bot (34,165 deals) and **-0.21 ± 0.07** when the read is wrong (99,999 deals). I did not find out why. The likely suspect is how the shift is turned into re-raises and all-ins, which rose the most.

**What this does not show**

- The river samples are small (26 to 45 bets per opponent; the balanced one is the thinnest and could hide a loss of about 0.5 bb/100), at one stack depth, heads-up only. The intervals are rough at that size.
- The `pros` bot folds like real professionals, but its river *betting* is scripted. The evidence that people under-bluff comes from the 2009 hands, not from that bot.
- A raise by Elite is valued as a call, so any effect on its raising is not measured.
- With the response model off, the river read can also learn one player's own honesty, but slowly: about 8 shown river bets in 600 six-handed hands. That mode was not tested for money.
- No full match was completed. The one attempt gave +3 ± 71 bb/100 over 60 deals, which says nothing.

## Next ideas

1. Fix how the after-loss read is used, for example by changing only calls and value raises, then retest with `psyvalue.js`.
2. Replay the real river bets from the 2009 hands through Elite, to value the correction against actual people.
3. Elite's older tilt rule assumes a tilted player folds less after the flop. The human average points slightly the other way, so it deserves its own test.

## Sources

Checked with the library's citation service:

- Smith, Levere & Kurtzman (2009), "Poker Player Behavior After Big Wins and Big Losses", Management Science 55(9), doi 10.1287/mnsc.1090.1044
- Eil & Lien (2014), "Staying ahead and getting even", Games and Economic Behavior 87, doi 10.1016/j.geb.2014.04.008
- Seale & Phelan (2010), "Bluffing and betting behavior in a simplified poker game", J. Behavioral Decision Making 23(4), doi 10.1002/bdm.658
- Konovalov & Krajbich (2023), "Decision Times Reveal Private Information in Strategic Settings", The Economic Journal 133, doi 10.1093/ej/uead055
- Frydman & Krajbich (2022), "Using Response Times to Infer Others' Private Information", Management Science 68(4), doi 10.1287/mnsc.2021.3994
- Camerer, Ho & Chong (2004), "A Cognitive Hierarchy Model of Games", Quarterly Journal of Economics 119(3), doi 10.1162/0033553041502225
- Slepian et al. (2013), "Quality of Professional Players' Poker Hands Is Perceived Accurately From Arm Motions", Psychological Science 24(11), doi 10.1177/0956797613487384

Earlier tilt reading (Palomaki, Laakasuo and others) is in `research/elite_psychology.md`.

Scripts: `sim/priors/psyche_*.py` (human data; the raw hands are not in the repo), `sim/bench/psybots.js` (one-habit bots), `sim/bench/psydetect.js` (detection).
