# Practice Table

[![tests](https://github.com/ArmaanMalhotra/poker-app/actions/workflows/tests.yml/badge.svg)](https://github.com/ArmaanMalhotra/poker-app/actions/workflows/tests.yml)

Practise No-Limit Hold’em against opponents that solve hands as you play. Review a decision with the cards and information you actually had at the table.

**[Deal a practice hand](https://armaanmalhotra.github.io/poker-app/?demo=learn)** · [Full trainer](https://armaanmalhotra.github.io/poker-app/) · [Benchmark notes](research/elite-diagnosis.md)

The quick demo opens a three-player table with **Learn** on. Play a hand, then choose **Review last hand** to compare your line with the solver’s. The demo keeps its history in memory and leaves your regular table alone.

![A hand against the Elite bots with learner mode open](docs/table.png)

## How good is it?

I tested the strongest tier (Elite) against two outside bots, heads-up with 200 big blind stacks. Results are in big blinds per 100 hands with 95% confidence intervals.

| Opponent | Hands | Elite's result |
|---|---|---|
| [Slumbot](https://www.slumbot.com), 2018 computer poker champion | 20,000 | −11.5 ± 19.5 |
| GTO Wizard AI, the strongest published bot I could find | 11,978 | −13.4 ± 4.4 |

The Slumbot interval spans zero (−31 to +8 bb/100). The sample leaves the result uncertain. Against GTO Wizard the entire interval is negative. An early version lost to Slumbot by 116 ± 55 over 5,000 hands. Two fixes closed most of that gap: it stopped shoving 200 big blinds into a pot of 2, and it got proper charts for deep heads-up play.

It also beats the app's own tiers heads-up at 20 big blinds: Advanced by 12.9 ± 6.1, Intermediate by 20.4 ± 6.5 and Beginner by 35.6 ± 9.8.

**These numbers are from before the December 2026 rebuild of Elite** (faster solver, new flop and preflop play, tournament prize money, a new opponent model). The rebuilt bot has not played either benchmark yet, so I can't say how much stronger it is. What changed and what was measured is in [`research/v3/SUMMARY.md`](research/v3/SUMMARY.md).

These results cover heads-up play. There is no comparable benchmark against strong human players, and six-handed play has had less testing.

## How it works

- **Before the flop:** charts solved offline with Monte Carlo counterfactual regret minimisation, for 5, 6 and 9 players and stacks of up to 200 big blinds. Spots the charts don't cover (callers in front, odd raise sizes) are solved on the spot, and tournament hands count prize money.
- **After the flop:** a solver written from scratch in JavaScript and WebAssembly. It runs discounted CFR from the exact spot you're in, looks ahead a limited distance (the approach Pluribus used) and has at most 2.5 seconds to act.
- **No cheating:** each bot only sees what a player in its seat would. There's a test that tries to reach hidden cards and fails if it can.
- **Human-like opponents:** the lower tiers aren't just weaker solvers. There are 21 personalities that tilt, chase losses, limp too much or give away timing tells.
- **Learner mode:** live odds, equity, opponent ranges, a push/fold drill and a deck of your own past mistakes.

It's plain JavaScript with no libraries and no build step. The solver's inner loop is C compiled to WebAssembly, included ready to run; browsers that can't run it use the JavaScript version.

## What didn't work

My first two systems for exploiting weak players after the flop are in the code and switched off: the first one cost 43 ± 20 against the simple calling bot it was meant to beat, and the second showed no significant gain. The write-up is in [`research/elite-v2.md`](research/elite-v2.md).

A third one, which models how a player plays each hand strength instead of how often they fold, is on. It gained 56 ± 25 against a calling station and nothing measurable against bots built from real players' hands. See [`research/v3/exploit.md`](research/v3/exploit.md).

## Run it yourself

```bash
git clone https://github.com/ArmaanMalhotra/poker-app.git
cd poker-app
open index.html        # or double-click it
bash sim/ci.sh         # tests, needs Node (I use 22)
```

## Where things are

| Folder | What's in it |
|---|---|
| `js/core` | Cards, hand evaluator, equity and the betting engine |
| `js/ai` | The solver, the Elite bots, opponent modelling and the human-like personalities |
| `js/` | The table, learner mode and hand review |
| `sim` | Tests, simulations and the benchmark clients |
| `research` | Design notes, sources and every measured result, including the bad ones |

Every rule, setting and calibration run is in [`docs/DETAILS.md`](docs/DETAILS.md).
