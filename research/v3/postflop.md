# Heads-up postflop play at 6-max stack depths (branch v3-postflop)

## What was wrong
On the flop at 20bb, Elite valued every line that reaches the turn with chips behind as if the hand were then checked down.
Betting small therefore gained nothing later, and jamming 4x the pot looked best. In live matches 11 of 29 heads-up flop bets
were all-in.

I wrote a reference solver (`sim/bench/post/refsolve.c`: all 49 turns, sampled rivers, betting on every street) and a suite of
32 flops in 8 texture classes. Each spot starts from Elite's own ranges, so only the postflop play is judged. On all 32
(20bb, single-raised, BTN-BB / SB-BB / CO-BTN / UTG-BB):

- Checked to, the raiser jammed 31% of its range (reference: 0%) and bet small 3% (reference: 46%).
- Facing a small c-bet, the big blind jammed 17% (reference: 2%) and otherwise raised 1% (reference: 20%).
- AA on Ks9s3d jammed 99.9% of the time.

## What changed (all in one block of `js/ai/elite.js`, tables in `js/ai/solver.js`)

| Switch | Default | Meaning |
|---|---|---|
| `CONFIG.v3Post` | true | Master switch for everything below |
| `SEARCH.fitFlop` | true | Flop solves of two-player pots up to `fitMaxBB` = 45bb use the new leaf |
| `SEARCH.fitDepth` | 1 | Those solves also play the turn: 12 sampled cards, 0.75 pot or all-in, 2 raises. Needs the wasm engine; without it the leaf sits at the end of the flop |
| `SEARCH.fitTurn` | **false** | The same leaf for turn solves. No gain over k4 |
| `SEARCH.bpBigTable` | false | Bench only: blueprint leaves at bigger tables |

The new "fitted" leaf is check-down equity plus a correction for future betting. The correction depends on how strong the two
hands are, how much they still change, and the stack-to-pot ratio. It was learned from 262 solved flops and 1,572 solved turns.
It is small (3,072 integers), public-information only, and exactly zero-sum. Heads-up tables at 16-25bb keep their blueprint leaf.
Pots with 3+ players are untouched.

## Evidence against the reference
None of the suite flops was used to train the tables. In the main comparison the tables were fitted on a separate, smaller
training set; the smaller checks use the shipped tables.

EV lost at the decision, % of the pot, mean and 95% CI of the paired difference (32 flops, 20bb single-raised pots):

| | Before | k4 leaf | Blueprint leaf | **New** | New minus before |
|---|---|---|---|---|---|
| First to act | 1.65 | 1.30 | 0.98 | **0.40** | -1.24 +- 0.42 |
| Checked to | 3.70 | 1.76 | 0.75 | **0.49** | -3.22 +- 0.64 |
| Facing a small bet | 1.99 | 1.74 | 1.56 | **0.99** | -0.99 +- 0.37 |
| Facing a raise | 4.20 | 2.93 | 3.03 | **1.67** | -2.54 +- 0.62 |
| Whole range, out of position | 7.7 | 7.3 | 6.2 | **3.7** | -4.0 +- 0.9 |
| Whole range, in position | 8.0 | 5.8 | 4.7 | **2.8** | -5.2 +- 1.1 |

| Frequency | Reference | Before | k4 leaf | Blueprint leaf | **New** |
|---|---|---|---|---|---|
| Jam when checked to | 0.1% | 31.2% | 14.8% | 3.4% | **2.7%** |
| Small bet when checked to | 46.4% | 2.6% | 18.8% | 29.8% | **42.4%** |
| Fold to a small bet | 34.4% | 27.9% | 33.2% | 40.2% | **32.8%** |
| Jam over a small bet | 2.0% | 17.3% | 13.1% | 10.3% | **6.4%** |

"Whole range" is the guaranteed value a side loses if its entire flop strategy is replaced by Elite's.

Smaller checks with the shipped tables, old -> new, checked-to raiser (3-4 spots each, so indicative only):

| Pots | EV lost | Jams | Whole range OOP / IP |
|---|---|---|---|
| 3-bet, 20bb | 2.29 -> 1.02 | (stack is under 1.6 pot) | 0.9 / 2.3 -> 0.7 / 0.8 |
| 3-bet, 33bb | 2.66 -> 0.55 | 19% -> 3% | 3.1 / 3.8 -> 1.6 / 1.7 |
| single-raised and limped, 30bb | 0.71 -> 0.45 | 0% -> 0% | 15.2 / 11.1 -> 7.3 / 6.4 |
| limped, 20bb | 1.26 -> 1.25 | 0% -> 0% | 14.3 / 10.1 -> 7.5 / 8.6 |
| single-raised and limped, 12bb | 1.86 -> 0.82 | 26% -> 7% | 4.7 / 5.5 -> 4.9 / 5.6 (no gain) |

One cell went the wrong way: facing a small c-bet in a 20bb 3-bet pot, 1.13 -> 2.34 (+1.2 +- 1.8, 4 spots, and the reference
itself is only accurate to 1.0 there). In those pots the raiser also still bets big or jams 28% when checked to (59% before,
reference 2%).

**Turn** (20-42 decisions per node). The fitted leaf is no better than k4, and slightly worse for the player in position (+0.55 +- 0.54), so it is off.
v3-solver's `CONFIG.v3Turn` (play the river out), currently off, is clearly better: whole-range loss 1.13 -> 0.27 out of
position and 1.79 -> 0.53 in position; facing a bet 0.94 -> 0.17.

**River.** Six times the iterations changes nothing. What loss remains is not a convergence problem.

## Evidence at the table
Paired deals, 6-max 20bb, `v3Post` on minus off, bb/100 with 95% CI. **None is significant, and 500 deals cannot show an effect
of the size expected.** The switch is on because of the direct measurements above, not because of these.

| Opponent | Deals | On minus off |
|---|---|---|
| Elite before v3 (`elite-ref`) | 100 | -2.9 +- 12.9 (run with `fitTurn` still on) |
| Advanced | 200 | -2.2 +- 9.4 |
| Human style `h:low` | 100 | +1.1 +- 11.9 |
| Beginner | 100 | +5.9 +- 13.8 |

Not finished: the best-response check (LBR, heads-up 30bb) and new Elite against itself. How Elite defends flops has changed,
so LBR should be run before release: `dup.js opp=lbr:fcpa n=2 depth=30`, `tgtconf=v3Post:true` against `v3Post:false`.

Cost: Elite's average time per decision rose from about 40-50 ms to 75-95 ms on the loaded test machine at half the usual iteration caps
(slowest decision about 2 s, against about 1.2-1.7 s).

Tests: `sim/partest.sh` passes, tier hash `99d31d41`, except `coach` (`river-air-call-pot`: cost 2.36bb, the test wants at least 3).
That failure is identical with `v3Post` off and is already present in v3-solver's commit dc2b2f4; it came in with that merge.

## Against published numbers
Published 20bb BTN vs BB charts (Poker Academy) c-bet about 90%, nearly always small. The reference c-bets about 62% from
Elite's ranges and new Elite about 55%. The sizing now agrees; the frequency does not. The likely cause is
the ranges that reach the flop, but I did not test that. The reference also leads from the big blind more than published
charts do (36% at the root, against about 2% published at 40bb), so root frequencies should not be read as targets.

## What is left
1. Turn on `v3Turn` if the browser can afford the time.
2. Monotone flops (raiser still jams 12%, reference 0%) and 20bb 3-bet pots (above).
3. Elite still checks back a bit too often (45% against 38%), most on paired and low connected flops.
4. Compare the ranges that reach the flop with published ones. That is the largest unexplained gap with theory.
5. Measure think time in a real browser. It has only been measured in jsc on a loaded machine.
6. A larger paired match and the LBR check above.
