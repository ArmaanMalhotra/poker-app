# Poker psychology: what holds up, and what the bot does about it

Branch `v3-psyche`. This is about reading the human opponent, not about Elite's own table manners.

## Short version

- Two habits held up in real hands and are built: **players loosen up before the flop just after losing a big pot**, and **each player's big river bets have their own honesty level**.
- Much of the folklore did not hold up. After a big loss, players on average do **not** start calling everything after the flop, do **not** spew bluffs, and do **not** clearly go after the player who beat them.
- The most valuable finding is not emotional at all: people **under-bluff big river bets and nearly all river raises**.
- Defaults and test results are in the last two sections.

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

The reader is `P.PsyRead` in `js/ai/psyche.js`; the switches are `CONFIG.psy` in `js/ai/elite.js`. It uses public information only, applies only to the seat marked human, starts at zero for every opponent, fades with time, and stays silent until the evidence exceeds its own uncertainty.

- **`tilt`**: for 10 hands after the human loses half a stack or more, it treats their opening, calling and raising ranges as looser, by the amount *this* player has shown. Capped at 0.6 log-odds. It also learns the smaller opposite effect after a big win.
- **`river`**: from river bets that were shown down, it learns whether this player bluffs less or more than a balanced player, separately for raises and by size, and weighs their river bluffs accordingly. Capped at 1.2 log-odds.
- **`timing`**: think times are recorded but not used.

@@RESULTS@@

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
