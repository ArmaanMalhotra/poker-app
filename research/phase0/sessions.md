# Phase 0: the user's real sessions against Elite

Date: 2026-11-22. Scripts: `sim/bench/sessions/` (see "Reproducing" at the end). No `js/` file was changed.

## TL;DR

- **There is far too little data for a statistical verdict.** I found 5 Elite sessions and 76 Elite hands in total. Only 55 hands could be rebuilt down to the hand level. That is well under the ~200-hand minimum, and the 95% CI is about ±80 to 135 bb/100 wide.
- **Raw result:** 4 busts and 1 table win, so **0 chips net** over all 5 sessions (−40 bb over 76 hands). Over the 55 rebuilt hands: raw **−0.8 bb/100**, 95% CI [−136, +134]. All-in adjusted: **+19.4 bb/100**, 95% CI [−64, +102]. All-in luck cost the human 444 chips over those hands.
- **The winning session** (42 hands, 2026-11-22): **+31.8 bb raw**, **+24.7 bb all-in adjusted** (+76 / +59 bb/100, CIs [−69, +220] and [−41, +158]).
- **Verdict: mostly variance plus one structural Elite weakness, with one clear Elite mistake.** About 25 bb of the human's non-all-in profit came from five pots where the human limped the small blind. In 24 of the 32 solver decisions the human's actual hand was **not in Elite's belief range at all**. The human limps strong hands (77, 99, KQ) from the SB, which the equilibrium chart doesn't expect, and the solver's top-230-combo truncation then throws away the 1.5% "uniform floor" that was meant to stop this. Only one Elite decision is clearly a large mistake under every independent range model: Nico calling a 15.5 bb river shove with bottom pair (hand 16, about 8 bb by the tracker range, 9.25 bb in hindsight). The rest are range-neutral or cost under 1 bb, but hindsight shows the human's hand was the one Elite had ruled out.
- **The logs lose almost all Elite hands.** `handRecord` in `js/game.js` line 210 calls `m.eq.toFixed(3)`, but Elite decisions set `meta.eq = null`. The TypeError is swallowed by the `try/catch` in `endHand`, so **every hand with an Elite decision is silently dropped** from the day log, the archive, the JSON download and the Netlify upload. Everything here had to be recovered from localStorage game saves.

## 1. Data sources

| Source | What I found | Usable Elite data |
|---|---|---|
| (a) Netlify (`sim/collect_logs.py`, no `--delete`) | Worked: 2 logs on Netlify, 1 new one saved (`logs/public-2026-11-22_1795377896772-vipyqg42.json`) | Elite, 42 hands played, but **only 8 hand records**: the hands where no bot made a decision (the human folded the SB). The other 34 were dropped by the bug above. |
| (b) `logs/` | One test log plus the file above | as above |
| (c) `~/Downloads/poker-log-*.json` (28 files; none in `~/Desktop`, no `poker-history-*.json`) | 3 Elite exports: `-2026-11-21-09412` (12 hands), `-13264` (18 hands), `-14829` (3 hands) | **0 hand records in all three** (same bug). Only the final results (−1000 each) and the seeds survive. No Mixed export had an Elite seat. |
| (d) Chrome localStorage (LevelDB copied to a scratch folder and read with a pure-Python reader; the original was never touched) | `pokerPractice.*` keys in Profile 33 and Profile 36, for `file://` and `armaan-poker-app.netlify.app` | 3 saved Elite games (`current.game`) holding the seed, the bots, the full final hand, and **`game.history`: the per-hand net-chip vector for every seat**. These are the 12-hand file:// session (= export 09412), the 42-hand Netlify session (= the Netlify log) and a 1-hand Netlify session. |

### Rebuilding the hands

The save has no actions, but the game is deterministic.
1. **Cards** (`reconstruct.js`): the engine's deal RNG is seeded from the game seed and only `startHand` consumes it. So the button, the blinds, every hole card and every runout (burns included) follow from the seed plus who was still live. Checked: the last hand's cards match the save in all 3 sessions, and the final stacks match.
2. **Actions** (`replay.js`): replay each hand with the real bot code, which is seeded and never forced. A depth-first search over the human's options (fold/check/call, preset and deduced raise sizes) runs until **every seat's net for the hand matches `game.history` exactly**. Checks:
   - all 55 hands were found;
   - in all 3 sessions the final hand's full action list is identical to the one in the save;
   - the 8 hands in the Netlify log match card for card and action for action.

   Caveats:
   - When several human raise sizes give identical nets (e.g. a raise that everyone folds to), the first one found is used.
   - In jsc about 30% of solves stopped on the 420 ms time cap, so bot probabilities may differ slightly from the browser's. Every sampled action still reproduced every net vector.
   - A page reload mid-session would reset Elite's in-hand beliefs. That can't be seen in the data, but the replays reproduce everything, so it probably didn't matter.

Elite hands: **76 played** (12 + 18 + 3 + 42 + 1). **55 rebuilt** to the hand level; the 18-hand and 3-hand sessions have results only.

## 2. Human result vs Elite

All-in adjustment: at every all-in where the board wasn't complete, I replaced the outcome with exact equity (full enumeration of the remaining board, side pots handled per pot) × pot, minus what the human put in.

| Session | Hands | Raw | All-in adjusted | Human all-ins (raw → EV, chips) |
|---|---|---|---|---|
| 2026-11-21 file:// (Pressurer, Ghost, Predator, Showman) | 12 | −1000 (−12.2 bb) | −351 (−5.8 bb) | h12 KQo vs 99, −675 → −26 |
| 2026-11-21 Netlify (Ghost, Predator, Machine, Showman) | 1 | −1000 (−20 bb) | −414 (−8.3 bb) | h1 A2o 20 bb open-jam, QQ calls: −1000 → −414 |
| 2026-11-22 Netlify (Ghost, Pressurer, Predator, Showman) | 42 | **+4000 (+31.8 bb)** | **+3209 (+24.7 bb)** | h6 ATs calls KTs jam +1080→+501; h10 JJ −175→+83; h32 A8o vs AKs −1940→−980; h40 J9 vs T8 turn +1940→+1499; h42 A6o vs 53s +1270→+280 |
| 2026-11-21 exports -13264 / -14829 | 18 / 3 | −1000 / −1000 | n/a (no hands) | n/a |
| **Hand-level total** | **55** | **−0.8 bb/100** [−136, +134] | **+19.4 bb/100** [−64, +102] | luck −444 chips |
| All Elite play | 76 | 0 chips, −40 bb (−53 bb/100) | n/a | n/a |

bb/100 uses each hand's own big blind (the blinds rise). The CI is mean ± 1.96·SD/√n over per-hand bb results. Per-hand SD: 5.1 bb raw, 3.1 bb adjusted.

## 3. Verdict: variance, or real Elite mistakes?

I can't settle this statistically: a 95% CI of ±80 bb/100 covers both "Elite crushes the human" and "the human crushes Elite". What the 42-hand win was made of:

- **All-in pots, after adjustment: about +14 bb.** Hand 6 (+10 bb EV): the human called a 24 bb squeeze-jam with AhTh. Against the equilibrium response Elite's jam with KTs is +3.2 bb (the human should fold about 96% of hands there), so the human called looser than equilibrium and caught Elite's actual hand. Hand 40 (+7.5 bb EV): Showman's turn semi-bluff jam with T8 into J9 had about 11% equity, but it is 0-cost under all three range models. Hand 32 went the other way (−4.9 bb EV).
- **Non-all-in pots: about +25 bb, almost all from 5 small-blind limps heads-up against the BB:**
  - h16 77: +10.25 bb
  - h31 A3o: +7.65 bb
  - h33 99: +5.6 bb
  - h25 KQo: +4 bb
  - h35 J7o: +1 bb
  - Of these, only h16 is a clear Elite mistake (see #1 below). In h31 and h33 Elite's choices were at or near equilibrium against the range Elite believed in, but that range excluded the human's real hand.

**Structural weakness (the most useful finding).** In 24 of 32 postflop solver spots (75%), the human's actual combo was absent from the 230 combos the solver kept for the human. The causes:
- `pfRangeOf` gives off-chart SB limps (77, 99, KQ, A3) near-zero weight.
- `exploitAlpha` mixes in at most 0.45 of the tracker range.
- `buildHands` in `js/ai/solver.js` keeps only the top `maxHands = 230` combos by weight, which **removes the `uniformFloor` 1.5% safety mass entirely**.

So Elite treats a limp-check-check-shove as capped, bluff-heavy air and calls with bottom pair, and it bluffs into "air" that is really A-high or a set. A few hands can't show whether this costs a lot. But it is a real, systematic hole rather than noise, and a human who limp-traps will keep finding it.

**Answer:** the human's wins are **mostly variance** (all-in luck, a looser-than-equilibrium call that ran into a dominated hand, and showdown luck in limped pots), **plus one clear Elite mistake (about 8 bb) and a range-model blind spot** that made several more small decisions much worse than Elite thought. With only 55 hands, none of this is statistically significant.

## 4. The costliest Elite decisions

I valued 121 Elite decisions taken while the human was still in the hand:
- 76 preflop chart
- 12 preflop call-off
- 32 real-time solver
- 1 fallback reads engine

The path comes from the decision notes (see section 5).

Estimators:
- **Solver spots:** re-solve the identical spot with 1500 iterations and no time cap, then read `rootActionValues` for Elite's combo. I did this against three human ranges:
  - **(T) tracker:** the public-action RangeTracker range, independent of Elite's beliefs. This is the primary estimate.
  - **(Q) pfEq:** the equilibrium preflop range for the human's preflop line, with no postflop narrowing. This is the most generous to bluff-catching.
  - **(B) Elite's own belief range:** a self-consistency check. It is almost always about 0, so it isn't informative.
  - **Hindsight (H):** the cost against the human's actual hand where that can be computed. It is biased, because it ignores the rest of the human's range.
- **Call-offs:** EV(call) = equity × pot − cost, against the equilibrium jam range, Elite's own blended estimate and the actual hand.
- **Chart jams:** EV(jam) − EV(fold) against the solved chart's response for the human.
- **Other chart decisions:** only the reads engine's option EVs (`Brain.optionEVs`) are available. That model calls raising nearly any hand +EV, so it is low-confidence. Those decisions sum to about 8 bb, spread thinly (max 0.6 bb), and I've left them out of the ranking.

Totals over 121 decisions: tracker 11.2 bb (8.1 of it from #1), pfEq 0.9 bb, Elite-belief 0.1 bb. Hindsight cost of the solver spots: at least 24 bb, plus the terminal calls and bluffs worked out below.

| # | Hand | Elite seat (arch) | Street, spot | Elite action | Cost (bb) T / Q / B / H | Why it was costly | Path |
|---|---|---|---|---|---|---|---|
| 1 | 11-22 h16 | Nico (Ghost) Jd2c vs human 7c7d | River AdQd2s9dTs. Human limped SB, checked flop and turn, then shoved 1555 into 200 | **call 925** (prob 1.00) | **8.1 / 0.3 / −2.4 / 9.25** | Bottom pair calling a 7.8× pot overbet. It is −EV even against the human's whole preflop limp range with no postflop narrowing (Q). Elite's belief had removed pairs like 77 (not in its range), so it saw the shove as pure air. | solver (260 it in 4 ms) |
| 2 | 11-22 h40 | Bodhi (Showman) 8hTs vs Jh9d | Flop 7d8sQs, facing a 300 bet into 400, 10 bb deep | call 300 (prob 1.00) | 0.69 / 0 / 0 / (led to the −19.4 bb turn all-in) | Middle pair plus a gutshot against a donk bet, played as a pure call. On the turn Elite raise-jammed with about 11% equity. The turn jam itself costs 0 in all three models. | solver |
| 3 | 11-22 h33 | Bodhi (Showman) 6c2d vs 9d9c | River 7h6d2hQs7c, facing a 720 bet into 800 after the human limp-called and check-called | call 720 (prob 1.00) | 0.55 / 0 / 0 / 3.6 | Two pair on a paired board against a check-back-then-bet line. 99 wasn't in Elite's range for a limp-call. | solver |
| 4 | 11-22 h5 | Bodhi (Showman) KsTc vs 7c4c | Flop 2s6d8s in a limped pot of 100 | **jam 925 (9.3× pot)**, a branch sampled at 8% | 0.49 / 0.03 / 0.03 / 0 (the human folded) | A 9× pot overbet with K-high, taken from a low-probability branch of an unconverged solve (96 iterations, hit the 421 ms cap). It risks 18 bb to win 1. | solver |
| 5 | 11-22 h31 | Bodhi (Showman) Kc6h vs Ah3s | Turn 9c9h4h8d, checked to Elite | bet 200 (prob 0.28) | 0.44 / 0.02 / 0 / n/a | Starts a K-high bluff line against a limp-check range that really holds A-high. Continued in #9. | solver |
| 6 | 11-22 h26 | Bodhi (Showman) Qh8s vs 4d2c | Flop QcTdKh, 300 pot | jam 1980 (6.6× pot, prob 1.00) | 0.30 / 0 / 0 / 0 (the human folded) | A pure overbet jam with second pair. It only gets called by better hands. | solver |
| 7 | 11-22 h25 | Bodhi (Showman) 7h3c vs KdQh | River 7dJdJs6sKh, 900 pot | check, then call 150 | 0.29 / 0 / 0 / 1.0 | Two pair (Js and 7s) check-calls against a limped KQ that made top two pair. KQ wasn't in Elite's range. | solver |
| 8 | 11-22 h24 | Bodhi (Showman) Qd8h vs Qh7d | Turn KsTh2hJh, 600 pot | bet 600 (prob 0.10) | 0.15 / 0.25 / 0.04 / n/a | A pot-sized bet with a gutshot on a four-to-a-flush board. It loses about 0.15 to 0.25 bb against the independent ranges. | solver |
| 9 | 11-22 h31 | Bodhi (Showman) Kc6h vs Ah3s | River 9c9h4h8d8s, 800 pot | **jam 1130** (prob 1.00) | 0.09 / 0.09 / 0 / **5.65** | A K-high bluff-jam, called by A-high. It is range-neutral in all three models, so this is not a model mistake but the most expensive outcome: the human's hero call (A3o) was outside Elite's range. | solver |
| 10 | 11-21 file h2 | Zeke (Pressurer) Jc2c vs KhJd | Flop 9d7dAs, 200 pot | bet 65 (prob 0.42) | 0 / 0.06 / 0 / 4.58 | Small stab with J-high into a hand that wins at showdown. Fine against range; the cost is hindsight only. | solver |

Preflop paths (chart and call-off) produced **no costly decision** against equilibrium ranges.
- Every chart jam had EV(jam) > 0 against the equilibrium human response (+0.18 to +3.2 bb).
- Every call-off was within 0.02 bb of best against the equilibrium jam range.
- The biggest preflop hindsight losses were hand 6 (Bodhi's KTs squeeze-jam into AT: +3.2 bb by range, −6.9 bb if called) and hand 10 (Paulo folds A3o to Bram's jam, 1.2 bb hindsight).

All of the costly decisions are real-time solver decisions.

## 5. What the logs are missing

1. **The bug that drops Elite hands** (`js/game.js:210`: `+m.eq.toFixed(3)`, `+m.eqTrue.toFixed(3)` with `m.eq === null` from `js/ai/elite.js:609`). This is the top fix. Write `null` instead of calling `toFixed` when the value isn't a number, and log a warning instead of swallowing the error. Every Elite day log so far, downloaded or uploaded, contains only hands with no bot decision.
2. **An explicit decision-path field** (`meta.path`: `chart` / `calloff` / `solver` / `fallback`, plus the fallback reason: multiway, off-tree, extra seat). Right now it has to be parsed from free-text notes (`chart 20bb`, `call-off EV …`, `solved N it/Mms`, `reads (multiway / off-tree)`).
3. **Solver output:** iterations and time as numbers, whether the time cap was hit (about 30% of solves in jsc), the probabilities before and after the archetype lean, `rootActionValues` for the chosen and best action, range sizes, and a summary of the belief range for the opponent (top classes, and the weight on the opponent's real hand after the hand). The last one would have flagged the 75% range-miss rate directly.
4. **Preflop chart context:** node key, depth used, the exploit-tilt deltas and the probabilities before and after exploitation. Call-offs: jam-range width, alpha and equity.
5. **Reproducibility data:** the `aiRng` state at the start of each hand and the uniform draw used for each sample. With these, the replay above would need no search.
6. **Human think time per action** and how a raise was entered (preset, slider or typed). Neither is recorded anywhere.
7. **Reload/restore events.** A reload silently resets Elite's in-hand beliefs and `lastShowBluff` (only `eliteProf` is saved).
8. **A per-hand net vector in the export itself.** `game.history` (in localStorage only) was the only thing that made this analysis possible, and the downloaded exports don't include it.

## Reproducing

Run from `poker/`, with `J=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc`.

1. `python3 -I sim/bench/sessions/leveldb_read.py <COPY of Chrome .../Local Storage/leveldb> <out>`: read-only dump of the `pokerPractice.*` values.
2. `$J sim/bench/sessions/reconstruct.js -- data/ls_*_v1.json out.json`: cards from the seed, validated against the save.
3. `$J sim/bench/sessions/replay.js -- data/ls_*_v1.json data/replay_*.json [maxNodes]`: action recovery. The 42-hand session takes about 4 minutes.
4. `$J sim/bench/sessions/analyze.js -- data/ls_*_v1.json data/replay_*.json data/analysis_*.json`: all-in EV and decision values.
5. `python3 -I sim/bench/sessions/summarize.py`: the tables above. Its output is saved in `data/summary.txt`.

The extracted saves, replays and analyses are in `sim/bench/sessions/data/`.
