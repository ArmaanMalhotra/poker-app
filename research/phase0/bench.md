# Phase 0: Elite adversary benchmark

How to re-run everything: `sim/bench/run_all.sh`. It runs 31 matchups as 4 parallel jsc processes and takes about 50 minutes of wall time (193 process-minutes). For a quick smoke run, use `SCALE_BLOCKS=0.1 sim/bench/run_all.sh`. The outputs are `sim/bench/out/<job>.json` (one JSON line each), `results.jsonl`, `table.md` and `provenance.txt`. The provenance file records the md5 of elite.js, solver.js, game.js, the engine and the bench files. elite.js and solver.js had the same hash before and after this run (015f3cd1… / 4a4dd1eb…).

To run a single matchup: `jsc sim/bench/dup.js -- opp=<advanced|intermediate|s:KIND|lbr:SET> n=<2|6> depth=<bb> hands=<deals per block> blocks=<B> seed=1 scale=0.35`. AIVAT sanity test: `jsc sim/bench/test_aivat.js -- n=2|6 hands=4000 [depth=100]`.

Files (all in `sim/bench/`): `lib.js` (seating, duplicate deals, AIVAT-lite), `dup.js` (harness), `scripted.js` (weak-human bots), `lbr.js` (Local Best Response), `test_aivat.js`, `report.py`, `run_all.sh`. **No changes were made to js/game.js or to any other game file.** A seat whose bot object carries a `bench` field is driven by `bench.act(game, seat)` instead of `game.decideBot()`. Every action still goes through `game.apply()`, so the engine, the HUD stats and Elite's range tracking all see it. Underneath each scripted or LBR seat is a placeholder Intermediate 'tag' bot, so Elite treats it as an exploitable non-elite player.

## Method

**Cash play and duplicate deals.** Blinds are 25/50, with no ante. Every stack is reset to the chosen depth (20bb or 100bb) before every hand. A *block* is `hands` deals. The deck for deal k of block b is a fixed function of (seed, b, k), and so is the button seat, which is forced through `state.btnPos/sbPos/bbPos` and `state.rng`. Each block is replayed n times with the line-up rotated one seat per replay, so the target plays every seat of every deal against the same cards. Each replay uses a fresh `P.Game`, so opponent models start empty and adapt within the block. Blocks were 100 deals heads-up and 50 deals 6-handed. Archetypes are fixed within a block and cycle across blocks. Elite cycles machine/predator/pressurer/ghost/showman. Advanced and Intermediate opponents cycle through their tier's archetypes. 6-handed means Elite plus 5 copies of the opponent type, each copy with its own archetype or seed.

The estimate for one deal is the target's mean net over its n rotations. bb/100 = 100 × the mean over deals. The 95% CI is mean ± 1.96·sd/√deals, treating deals as iid. The JSON also contains block-mean CIs as a robustness check. The "naive" column treats every seat-hand as independent, for comparison.

**AIVAT-lite** (Burch et al. 2018), implemented exactly as follows (`lib.js: aivatCorrections`). The value function is V_i(state) = E[share of the current pots won by seat i at a check-down showdown] − chips seat i has committed. It is computed with every live player's real hole cards (the bench is the evaluator) and with side pots layered exactly. At each chance node (the hole-card deal, flop, turn and river) the control variate E_c[V_i(after c)] − V_i(after actual c) is added.
- Pots don't change at a chance node, and V is an expectation over the remaining board, so E_c[V_i(after)] = V_i(before). For the hole-card deal, all seats are exchangeable before the deal, so E[V_i] = pot/n − posted_i.
- Equities on the flop and turn are exact enumerations over the remaining cards, excluding every dealt hole card, folded hands included. Preflop equities use 1500 Monte-Carlo run-outs from an RNG independent of the deck.
- "dup + all-in EV" keeps only the terms for deals that happen after an all-in (the all-in run-out). That is the standard all-in adjustment.
- Not implemented: AIVAT's action-node terms for the known policy (Elite does expose its action probabilities). With a check-down V they would probably add variance. A learned value function is the obvious next step.

*Why it is unbiased:* each term has conditional mean zero given the history before that chance node. That holds because the next card is uniform over the undealt cards, with burns marginalised. So the corrected sum has the same expectation as the raw net for *any* V. The MC preflop estimate is itself an unbiased estimate of V and does not depend on the deck. `test_aivat.js` checks this empirically:
- the corrections across seats sum to 0 every hand (max error 2e-12 chips);
- the mean correction per seat is within |z| < 1.6 of 0 over 4–6k hands, HU and 6-max, at 20bb and 100bb;
- the per-hand SD halves, e.g. HU 20bb 5.6 → 2.8 bb, HU 100bb 16.7 → 9.4 bb.

Rounding odd chips is irrelevant to the unbiasedness argument (V uses fractional splits).

**Scripted bots** (`scripted.js`). They read only their own hole cards and public information. All of them share one baseline:
- **Preflop:** decisions come from the hand's percentile, with open, call and 3-bet thresholds that depend on position.
- **Postflop:** decisions come from MC equity against random hands, normalised to heads-up. The bot bets 2/3 pot with equity ≥ .75, bets half the time with ≥ .58 when it was the aggressor, c-bets as a bluff 45% heads-up and bluffs 12% elsewhere. Facing a bet it calls when equity exceeds the pot odds + 0.14, and raises 3x with equity ≥ .88.

Leaks:
- **station:** calls postflop with almost anything and calls preflop raises wide.
- **overfold:** folds to the preflop raiser's first flop bet unless equity ≥ .8.
- **minraise:** every bet or raise is a min-raise, and it raises far more often.
- **jammer:** whenever it enters the pot preflop it moves all-in (top 30% first in, 14% facing a raise).
- **riverbluff:** bets pot with 70% of its weak river hands.
- **riverhonest:** never bluffs or bets a medium hand on the river.
- **sizetell:** bets 1.1 pot when strong and 1/3 pot otherwise.
- **tilter:** after any single-hand loss of 20bb or more, plays ×1.8 looser preflop, 3-bets ×2.5, bluffs ×3, calls with a 0.1 lower margin and raises lighter for 15 hands. The timer restarts on every new 20bb+ loss.
- **baseline:** the same baseline with no leak (control).

The tilter's true state is `bench.tilted` / `bench.tiltLeft`. `bench.tiltLog` holds one `{hand, tilted}` per hand, recording the state *during* that hand, for later precision/recall tests. At 20bb a 20bb loss means losing a stack, so the tilter is tilted 41% (HU) to 43% (6-max) of the time. Lower that base rate with a bigger trigger or a shorter window if the tilt-detection test needs one.

**LBR** (`lbr.js`, Lisy & Bowling 2017), heads-up only.
- **Belief:** LBR keeps a belief over Elite's 1326 combos and applies a Bayes update before every Elite action. Elite's policy probabilities are read directly; nothing is sampled.
  - **Preflop:** `Elite.decide` is re-run with Elite's hole cards replaced by one representative combo of each of the 169 classes. The main RNG and Elite's caches are saved and restored. `meta.probs` is pooled into fold, passive and aggressive, so sizes are not distinguished.
  - **Postflop:** LBR reads Elite's own solve for the decision it just made (`lastSolve.rootRangeStrategy`, with Elite's aggression lean re-applied). Combos that the solve pruned get the range-weighted average. Elite always keeps its real hand in its solve, so to avoid leaking the real cards, any combo outside the top maxHands−1 of Elite's own range belief also gets the average.
- **Decision:** LBR maximises the paper's EV. Fold = 0. A call is checked down. For a raise, Elite folds per its policy and otherwise calls and checks down. Elite's fold probability for each combo comes from a hypothetical: the game is cloned (state, tracker and Elite hand beliefs), LBR's raise is applied through Elite's real preAct/postAct observation hooks, including its observation solve, and Elite then solves the node in the clone. In the clone Elite holds LBR's most likely combo, never its real one.
- **Equity:** exact on the turn and river, 150 shared run-outs on the flop, and the class-vs-class table preflop.
- **Action sets:** postflop `fcpa` {fold, call, pot, all-in} and `fchpa` (+ half pot). As in the paper's cheaper variants, preflop is {fold, call}. `+j` also allows a preflop all-in.

## Results

All numbers are Elite's bb/100 (positive = Elite wins) with 95% CIs, scale = 0.35 (Elite trialScale). "CI width vs raw" = AIVAT half-width ÷ raw duplicate half-width. Run on 22 Nov 2026, 4 processes, 14:52–15:42.

| table | depth | opponent | deals | Elite seat-hands | raw duplicate bb/100 | dup + all-in EV | dup + AIVAT-lite | naive (no dup) | CI width vs raw | hands/s |
|---|---|---|---|---|---|---|---|---|---|---|
| HU | 20bb | lbr:fchpa | 800 | 1600 | +19.6 ± 33.2 | +13.4 ± 24.4 | **+14.4 ± 22.2** | +19.6 ± 42.6 | 0.67 | 1.7 |
| HU | 20bb | lbr:fcpa | 1600 | 3200 | +14.5 ± 23.6 | +17.6 ± 17.2 | **+16.5 ± 15.7** | +14.5 ± 29.7 | 0.67 | 2.4 |
| HU | 20bb | lbr:fcpa+j | 2000 | 4000 | -4.5 ± 20.3 | +1.6 ± 13.6 | **+0.3 ± 12.4** | -4.5 ± 24.2 | 0.61 | 3.1 |
| HU | 20bb | advanced | 1600 | 3200 | +19.9 ± 12.8 | +14.8 ± 7.6 | **+11.8 ± 6.3** | +19.9 ± 14.9 | 0.49 | 11.0 |
| HU | 20bb | intermediate | 1600 | 3200 | +13.5 ± 15.9 | +8.8 ± 10.1 | **+9.7 ± 8.6** | +13.5 ± 18.1 | 0.54 | 11.7 |
| HU | 20bb | s:baseline | 1400 | 2800 | +10.4 ± 16.2 | +7.6 ± 13.2 | **+6.4 ± 10.8** | +10.4 ± 21.1 | 0.66 | 7.5 |
| HU | 20bb | s:jammer | 3000 | 6000 | +8.1 ± 9.6 | +10.8 ± 5.9 | **+12.3 ± 5.2** | +8.1 ± 11.3 | 0.55 | 14.7 |
| HU | 20bb | s:minraise | 1200 | 2400 | +14.6 ± 17.4 | +9.5 ± 13.6 | **+9.5 ± 11.7** | +14.6 ± 21.4 | 0.67 | 7.1 |
| HU | 20bb | s:overfold | 1400 | 2800 | +8.9 ± 16.1 | +3.3 ± 12.6 | **+5.9 ± 10.4** | +8.9 ± 20.7 | 0.65 | 7.5 |
| HU | 20bb | s:riverbluff | 1400 | 2800 | -0.3 ± 17.0 | +1.1 ± 13.7 | **+2.2 ± 11.5** | -0.3 ± 21.7 | 0.68 | 7.4 |
| HU | 20bb | s:riverhonest | 1400 | 2800 | +1.4 ± 16.7 | +2.3 ± 12.9 | **+1.9 ± 10.3** | +1.4 ± 21.4 | 0.62 | 7.5 |
| HU | 20bb | s:sizetell | 1400 | 2800 | +11.4 ± 15.6 | +14.7 ± 12.0 | **+12.9 ± 10.1** | +11.4 ± 20.2 | 0.65 | 7.5 |
| HU | 20bb | s:station | 900 | 1800 | +83.5 ± 30.9 | +85.3 ± 25.5 | **+85.3 ± 23.1** | +83.5 ± 42.0 | 0.75 | 4.4 |
| HU | 20bb | s:tilter | 1400 | 2800 | +6.7 ± 17.8 | +4.7 ± 13.6 | **+5.5 ± 11.0** | +6.7 ± 23.2 | 0.62 | 7.5 |
| HU | 100bb | lbr:fcpa | 800 | 1600 | +20.0 ± 122.3 | +47.3 ± 92.2 | **+35.1 ± 87.7** | +20.0 ± 138.7 | 0.72 | 1.8 |
| HU | 100bb | advanced | 1400 | 2800 | +12.7 ± 32.7 | +6.3 ± 25.6 | **+8.6 ± 22.4** | +12.7 ± 38.8 | 0.68 | 8.8 |
| HU | 100bb | intermediate | 1400 | 2800 | +15.1 ± 44.1 | +18.2 ± 32.5 | **+18.0 ± 28.8** | +15.1 ± 54.9 | 0.65 | 8.2 |
| HU | 100bb | s:station | 800 | 1600 | +467.9 ± 151.3 | +480.7 ± 122.3 | **+487.8 ± 120.4** | +467.9 ± 179.5 | 0.80 | 3.9 |
| 6-max | 20bb | advanced | 700 | 4200 | +4.2 ± 11.4 | -0.8 ± 6.5 | **+0.7 ± 5.5** | +4.2 ± 14.7 | 0.48 | 27.4 |
| 6-max | 20bb | intermediate | 1000 | 6000 | +3.0 ± 10.9 | +11.1 ± 6.2 | **+10.2 ± 5.3** | +3.0 ± 14.0 | 0.48 | 27.6 |
| 6-max | 20bb | s:baseline | 650 | 3900 | +2.4 ± 12.2 | +6.7 ± 10.2 | **+6.8 ± 8.1** | +2.4 ± 18.1 | 0.66 | 23.9 |
| 6-max | 20bb | s:jammer | 1500 | 9000 | +14.4 ± 8.9 | +13.3 ± 3.5 | **+13.2 ± 3.4** | +14.4 ± 11.2 | 0.38 | 159.6 |
| 6-max | 20bb | s:minraise | 550 | 3300 | +6.5 ± 11.7 | +4.6 ± 8.8 | **+7.0 ± 7.4** | +6.5 ± 16.9 | 0.63 | 19.6 |
| 6-max | 20bb | s:overfold | 650 | 3900 | -3.3 ± 12.3 | +5.5 ± 9.9 | **+6.1 ± 7.9** | -3.3 ± 17.5 | 0.64 | 23.8 |
| 6-max | 20bb | s:riverbluff | 650 | 3900 | +2.3 ± 12.7 | +6.4 ± 10.2 | **+6.2 ± 8.4** | +2.3 ± 18.1 | 0.66 | 23.2 |
| 6-max | 20bb | s:riverhonest | 650 | 3900 | +0.8 ± 12.3 | +5.7 ± 10.2 | **+7.4 ± 8.0** | +0.8 ± 18.2 | 0.65 | 23.2 |
| 6-max | 20bb | s:sizetell | 650 | 3900 | +8.3 ± 11.9 | +8.4 ± 8.6 | **+6.8 ± 7.0** | +8.3 ± 17.3 | 0.59 | 23.9 |
| 6-max | 20bb | s:station | 900 | 5400 | +82.8 ± 21.1 | +78.8 ± 15.3 | **+79.5 ± 13.1** | +82.8 ± 26.9 | 0.62 | 26.5 |
| 6-max | 20bb | s:tilter | 650 | 3900 | +8.4 ± 14.1 | +10.6 ± 10.0 | **+9.3 ± 8.2** | +8.4 ± 19.4 | 0.59 | 25.1 |
| 6-max | 100bb | advanced | 500 | 3000 | +36.7 ± 31.4 | +9.7 ± 25.9 | **+10.4 ± 23.6** | +36.7 ± 40.5 | 0.75 | 20.2 |
| 6-max | 100bb | intermediate | 600 | 3600 | +16.5 ± 41.2 | +14.4 ± 28.5 | **+15.5 ± 25.4** | +16.5 ± 52.8 | 0.62 | 22.2 |


**What the table supports:**
- **Elite beats Advanced and Intermediate heads-up at 20bb**, by about +12 and +10 bb/100 with AIVAT CIs of ±6 and ±9. Against Advanced the raw duplicate CI already excludes 0. Against Intermediate the raw CI includes 0 and only the AIVAT CI excludes it.
- **The other results are inconclusive.** At 6-max 20bb vs Advanced (+0.7 ± 5.5), at 100bb (±22–29) and against most scripted leaks (±10–12 HU, ±7–8 6-max), the result is either not distinguishable from 0 or only marginally positive.
- **Elite crushes the calling station:** +85 (HU 20bb), +488 (HU 100bb), +80 (6-max).
- **The two river leaks are not being exploited.** Against riverbluff and riverhonest Elite scores about 2 bb/100, well under the no-leak baseline (+6), so it is not visibly cashing in on either.
- **Elite gains little from the leaks overall.** Against most leaky bots its win rate is about the same as against the no-leak baseline; only station and jammer are clearly better.
- **LBR:** none of the three LBR variants found a positive exploit at 20bb: fcpa +16.5 ± 15.7, fchpa +14.4 ± 22.2 and fcpa+j +0.3 ± 12.4, all from Elite's side. The preflop-jam variant comes closest (about even). **This proves nothing about Elite's exploitability.** It only means these exploiters failed, and LBR's check-down assumption is crude at 20bb.

The variance reduction ratio is the AIVAT half-width divided by the raw duplicate half-width:
- 0.38–0.68 at 20bb, so roughly 2–7× fewer hands for the same CI;
- 0.62–0.80 at 100bb, where post-chance betting dominates and the check-down V explains less of it.

Duplicate alone gives only about 10–25% against naive, because Elite and its opponents play very differently.

## Throughput (for budgeting the gates)

Hands per second per jsc process, with 4 running and other agents sharing the machine, at scale 0.35:

| Matchup | hands/s |
|---|---|
| HU 20bb vs Advanced or Intermediate | about 11 |
| HU 20bb vs scripted bots | 7–7.5 |
| HU 20bb vs station | 4.4 |
| HU 20bb vs jammer | 15 |
| HU 100bb | 8–9 (station 3.9) |
| 6-max 20bb | 20–28 (jammer 160) |
| 6-max 100bb | 20–22 |
| LBR fcpa | 2.4 (20bb), 1.8 (100bb) |
| LBR fchpa | 1.7 |
| LBR fcpa+j | 3.1 |

At scale 1 (the browser setting), HU vs Advanced measured 2.75 hands/s, about 4× slower.

**Hands needed for a ±5 bb/100 AIVAT CI**, from the per-deal SDs above:

| Matchup | Deals | Process-hours |
|---|---|---|
| HU 20bb vs Advanced | ~2.5k | ~0.13 |
| A typical scripted bot | ~7k | ~0.5 |
| 6-max 20bb | ~800–2k | ~0.1–0.15 |
| LBR fcpa 20bb | ~16k | ~3.7 |
| HU 100bb | ~30k | ~2 |

## Caveats

- **Elite strength depends on wall-clock time.** Elite's solver stops on a wall-clock budget, and 48% of the 54k postflop solves stopped before their iteration target. Elite's strength therefore depends on CPU load and on scale. The bench used 0.35, the browser uses 1, so the bench Elite is probably weaker than the shipped one. Setting `msmul=` in dup.js raises the budgets. Results are not bit-reproducible for the same reason.
- **Adaptation is capped by the block length.** Each rotation is a fresh Game, so Elite's opponent modelling only ever sees 100 hands (HU) or 50 hands (6-max). Exploitation over long sessions is under-measured.
- **The CIs are approximate.** They treat deals as iid. Hands inside a block are correlated through adaptation. The block-mean CIs in the JSON (8–30 blocks) are a noisy check and roughly agree.
- **AIVAT-lite has no action-node terms.** The check-down value function ignores future betting, so the reduction is modest at 100bb.
- **LBR approximations:**
  - The preflop action set is restricted, and preflop range updates pool all raise sizes together.
  - Elite raising in response to an LBR bet is treated as a call, as in the paper.
  - The hypothetical Elite response is a fresh solve in a cloned game. Up to the wall-clock budget, that is the same procedure and RNG seed Elite would use for real, but Elite holds a different hole card in the clone, which only affects which combo the solve's pruning keeps.
  - LBR was not run 6-handed (the method is heads-up).
- **The scripted bots are hand-tuned heuristics.** Their thresholds were not fitted to real human data. The tilter's base rate is high at 20bb, as noted above.
- **6-max seating.** Elite's 5-max charts cover the last five seats, so in the 6-max runs one early seat per hand uses the reads-engine fallback. Multiway postflop pots also use the fallback.

---

# Phase 2 bench

Built 2026-11-23 for the Phase 2 gates (research/phase2_research.md §8.0). Only `sim/bench/` changed (not `sim/bench/diag/`); nothing in `js/` was touched. Every existing `dup.js` option and output field is unchanged, and a run without the new options plays the same as before, except for the tilter's trigger (below).

## How to run

- `sim/bench/gates.sh dry` probes hands/s per matchup class (about 60–75 s per probe, at least 2 blocks), saves the rates in `sim/bench/out/gates/rates.json` and prints the estimated wall time of the quick and full suites on `PROCS` (and on 3/4/6) processes. It schedules longest job first. `gates.sh estimate` re-prints the estimate from the saved rates.
- `sim/bench/gates.sh quick` is the between-stage check, about 1 hour on 3 processes (21 jobs).
- `sim/bench/gates.sh full` is the gate suite: at least `TARGET` (20,000) Elite hands per matchup, 59 jobs.
- Both use det=1 caps=0.35, the project's bench setting. `CAPS=1` gives browser-equivalent iteration caps, about 2.5× slower.
- Re-running with the same `LABEL` resumes: finished jobs are skipped.
- `sim/bench/gates.sh validate` checks the long-memory structure (memcheck) and runs the AIVAT unbiasedness tests.
- `sim/bench/gates.sh report <dir>` rebuilds a table. `gates.sh list quick|full` prints the job lists.
- Environment: `PROCS` (3), `SEED` (101), `DEPTH` (20), `CAPS` (0.35), `TARGET`, `NOEXP` (the exploitation-off switch, default `econf=noExploit:true`), `JSROOT`, `LABEL`, `EXTRA` (extra `dup.js` args for every job).
- **Outputs:**
  - each run writes `sim/bench/out/gates/<LABEL>/` (`<job>.json`/`.err`, `jobs.txt`, `provenance.txt`, `table.md`);
  - the latest table is copied to `sim/bench/out/gates/table.md`;
  - `gates.py` builds the table from the JSONs.
- **Frozen baselines:** `JSROOT=<dir>/js` (`dup.js jsroot=`) loads the game modules from a copy of `js/`, so a baseline can run while `js/` is being edited, e.g. `git archive <rev> js | tar -x -C <dir>`. The lazily loaded preflop charts (`js/ai/pf/`) still come from the working tree.

## Long-memory mode

- `hands=` is the session length. A *block* is one deal sequence of `hands` deals. It is replayed n times with the line-up rotated one seat per replay, and every replay is a fresh `P.Game`, i.e. a fresh long session.
- Within a session, everything persists: Elite's per-bot store and HUD stats, the opponent models (`prof[seat]`, including the Phase 2 `prof.om`), and the scripted bots' own state.
- Stacks still reset to `depth` every hand (cash style). The button and deck for deal k depend only on (seed, block, k).
- The gate suite uses HU sessions of 1,000 deals (2,000 Elite hands per block) and 6-max sessions of 500 deals (3,000 per block). Quick uses 400/500 and 300.
- One seed (101) is used for every job, so all matchups share the same deal sequences. "On" and "off" runs are then paired deal by deal.
- **`memcheck=1`** verifies the structure and writes `memcheck` into the JSON:
  - the target sits in seat r in replay r;
  - every deal has identical hole cards and blinds, and an identical board prefix, in every replay;
  - Elite's per-opponent hand count (`prof[seat].n`) equals k+1 after hand k, and restarts with every replay;
  - the scripted state is fresh at the start of each replay.
  - Per-session end counts are listed too: profile, HUD sample, `om.h` and the scripted bot's hands.

  **Validated** (`sim/bench/out/gates/validate/`, frozen HEAD Elite):
  - HU vs counter, 2 sessions × 150: 4 seat checks, 300 deal comparisons, 600 count checks, no failures. Each session ends with Elite's count = HUD sample = 150.
  - 6-max vs tilter, 1 × 40: 6 seat checks, 200 deal comparisons, 1,200 count checks, no failures.
  - The same check against the in-progress working tree also passes, with `om.h` = 40 after 40 hands.

## New dup.js options (all optional)

| option | meaning |
|---|---|
| `sopt=k:v,...` | scripted-bot options: `tiltWin`, `tiltLoss`, `tiltLen`, `tiltold`, `stab`, `switch` |
| `tgtconf=k:v,...` / `oppconf=k:v,...` | Elite CONFIG overrides (top-level keys) for the target seat only, or for the opponent Elite seats only. The bench wraps `P.Elite.decide/preAct/postAct/afterHand` and swaps the values in for that seat's calls only (`lib.js installSeatConf`). It is installed only when used. Verified: each seat's decide/preAct/postAct/afterHand calls all ran with its own `noExploit` value, and CONFIG was restored after every call. |
| `opp=eq` | Elite opponent with `noExploit: true` (equilibrium-only), for gate 4c |
| `curve=B` | bb/100 (dup + AIVAT, and raw) per hand-index bucket [0,B), [B,2B)… within the session, plus seconds per bucket |
| `memcheck=1` | see above |
| `ediag=1` | installs `P.EliteDiag` and aggregates everything Elite logs there on the target's decisions: numbers → mean/min/max, strings → counts, log arrays drained in place, records of other seats skipped, `leaks` → top-leak label. Unknown decision-meta fields are aggregated the same way. The reader has no schema; it already reads the exploitation agent's `D.p2` records (`leaks`, `plan`, `conf`, `tilt`, `evGainBB`, budget). |
| `tiltthr=`, `tiltkey=` | tilt-detection thresholds (0.15, 0.25, 0.4) and a forced score field |
| `jsroot=<dir>` | load the game from a copy of `js/` |

## New scripted bots (`scripted.js`)

All of them use only their own cards and public information.

| bot | behaviour | measured vs baseline bots, 800 HU / 600 6-max hands |
|---|---|---|
| `stabber` | HU SB limps every hand; 6-max limps about 2× its open range; never raises first in and checks its BB. Bets ½ pot with 85% (`stab`) of all hands when checked to in a limped or single-raised pot. | HU VPIP 65%, PFR 2%, bets 88% when checked to |
| `nit` | opens 0.55× the baseline range, calls and 3-bets half as often, bets only e ≥ .8, bluffs 4%, folds unless e > odds + .22 | HU VPIP 25%; 6-max VPIP 10% |
| `maniac` | opens 2.2× wider to 3bb and 3-bets 4×. Bets 65% of air and 85% of medium hands at 0.9 pot, raise-bluffs 22%. | HU VPIP 68%, PFR 52%, folds to bets 11% |
| `counter` | gate 4a; details below | — |

**`counter` in detail:**
- **First 300 hands of a session (`switch`):** plays exactly like `station`.
- **Afterwards:** baseline play. Per opponent seat, it tracks fold-to-bet when facing its postflop bets, and river call-down. Each is compared with the minimum-defence reference: fold = bet ÷ pot including the bet.
  - The counts are decayed by 0.985 per opportunity.
  - Excess fold ≥ .10 (z ≥ 1, at least 12 opportunities) → **bluff mode**: bets 75% of air and 60% of medium hands at ¾ pot, raise-bluffs 15%.
  - Excess river call ≥ .12 (z ≥ 1) → **value mode**: no bluffs, bets every e ≥ .6 hand, pot-sized with e ≥ .8.
  - Neither → **probe**: baseline.
- It re-evaluates every hand, so it follows Elite's re-adjustment. Hands per mode are in `oppDiag`.
- In the validation run (frozen Elite) it did switch into bluff mode after 60 station hands, i.e. Elite's fold-to-bet moved.

**Tilter, fixed.**
- **Trigger:** its net over the last 5 *pots it played* (hands with |net| > 1.5bb) is ≤ −1.5 starting stacks.
- **When tilted:** for 12 hands it plays the same as before (×1.8 looser, 3-bets ×2.5, bluffs ×3, calls 0.1 lighter, raises lighter).
- **Why the window counts pots played:** a window of raw hands collapses at 6-max, where the tilter folds most hands. It gave 1.6–5% tilted at 6-max against 9–24% HU for the same thresholds.
- **Tuning:**
  - measured against Elite at 20bb (caps 0.35): HU **17.1%** of hands tilted (1,600 hands, 21 episodes) and 6-max **10.6%** (9,000 tilter-hands, 74 episodes);
  - loss 2.0 gave 4.8% / 7.1%.
  - The rate depends on the opponents, and gate 5 prints it for every run.
- `sopt=tiltold:1` restores the Phase 0 rule (41% tilted at 20bb).
- The true state is still `bench.tilted` / `bench.tiltLog`.

## Gate metrics (`gates.py` → table.md)

1. **Gate 1:** Elite bb/100 (dup + AIVAT, 95% CI over deals) for each scripted bot and tier, HU and 6-max. A matchup passes when the CI excludes 0 on the positive side.
2. **Gate 2:** on − off per deal, paired on identical deals (same seed, blocks and session length). "Gain over control" subtracts the same paired difference against `s:baseline`.
3. **Gate 3:** bb/100 per hand-index bucket within a session (`curve`), for the "on" run and for the paired gain (on − off).
   - **Hands to 80%** = the end of the first bucket whose 3-bucket moving average reaches 80% of the long-run rate (the second half of the session). It is reported only when the long-run rate is significantly > 0.
   - With ≥ 3 sessions, a session bootstrap gives p10–p90.
4. **Gate 4:**
   - (a) counter, over the whole session and over hands ≥ 300, plus on − off paired. FAIL only if Elite is significantly negative, WARN if negative but not significant.
   - (b) LBR fcpa+j with exploitation on and off.
   - (c) Elite vs equilibrium-only Elite (`opp=eq`).
5. **Gate 5:** for every hand, Elite's tilt estimate *before* the hand (read with `BENCH.eliteRead` from Elite's own store) against the tilter's true state *during* the hand.
   - **Source:** the Phase 2 change-point score `prof.om.cp.score` when present, else `prof.tilt`. Every source found is also scored separately (`tilt.bySource`).
   - **Reported:** the tilted share, AUC, and precision/recall at 0.15 / 0.25 / 0.4, plus Elite's AIVAT bb/100 in hands with a tilted tilter vs the rest. The earnings are per seat-hand, not duplicate-paired, because the tilt state differs between replays.

## AIVAT-lite with the new bots

Re-checked with `test_aivat.js scripted=… dseed=…`. The new options seat scripted bots and pick the deal seed. All runs are zero-sum to ≤ 4e-12 chips.

| table | depth | bots | hands | z of the mean correction | SD per hand: raw → corrected |
|---|---|---|---|---|---|
| HU | 20bb | maniac vs stabber | 20,000 | 0.24 | 8.7 → 6.1 bb |
| 6-max | 20bb | maniac, stabber, nit, station, tilter, jammer | 8,000 | \|z\| ≤ 1.30 | about −45% |
| HU | 100bb | counter vs maniac, two independent deal seeds | 30,000 each | 0.35 and −0.29 | 27.6 → 22.5 bb |

A first 100bb run gave z = 2.03 over 10k hands. On 30k hands of the same deal seed it was 1.91, and on two fresh deal seeds 0.35 and −0.29, so the first value was noise.

## Throughput and the full-suite estimate

Measured with `gates.sh dry` against the frozen main Elite (959f9f3), 20bb, 2 probe processes, on a machine with a load average of 12–14 on 10 cores (the other agents' sims were also running). Rates are hands/s per process.

| class | caps 0.35 | caps 1 |
|---|---|---|
| HU vs scripted (stabber probe) | 0.64 | 0.25 |
| HU vs station / counter | 0.70 | 0.26 |
| HU vs jammer | 2.6 | — |
| HU vs tier (Advanced probe) | 2.0 | — |
| HU vs LBR fcpa+j | 0.57 | — |
| HU vs equilibrium-only Elite | 0.51 | — |
| 6-max vs scripted (maniac probe) | 16.3 | — |
| 6-max vs station | 6.3 | — |
| 6-max vs jammer | 26.4 | — |
| 6-max vs tier (Intermediate probe) | 4.9 | — |

- **Why HU is slow:** an Elite decision takes 0.44 s at caps 0.35 and 1.1–1.2 s at caps 1 (Stage 2 search: k=4 leaves, safe re-solve). That is ~3–4× slower per hand than Phase 0.
- **6-max is fast** because most hands end preflop.
- **Quick:** 21 jobs, 27,400 hands, 3.2 process-hours, **≈ 1.1 h on 3 processes**.
- **Full (≥ 20k Elite hands per matchup, caps 0.35):**
  - 59 jobs, 1.21M hands, **≈ 262 process-hours**;
  - ≈ 87 h on 3 processes, 66 h on 4, 44 h on 6;
  - the longest single job is 10.9 h.
- **Full at caps 1** is about 2.5× that for the HU jobs, so roughly 600+ process-hours.
- These rates were measured on an overloaded machine. On an idle machine expect roughly 1.5–2× faster.
- **Ways to cut it:**
  - `TARGET=10000` halves it;
  - most of the cost is the 32 HU jobs (HU scripted ≈ 8.7 h each at 20k). Dropping the HU "off" runs for bots whose quick gain is clearly zero saves about 40%;
  - 6-max jobs cost under 1 h each.

## "Before Phase 2" baseline (quick, main 959f9f3)

Run 2026-11-23 with `JSROOT=<git archive 959f9f3>/js gates.sh quick` (caps 0.35, seed 101, 3 processes), so the baseline is the main Elite, not the in-progress Phase 2 code. Full table: `sim/bench/out/gates/baseline-959f9f3-quick/table.md`, also copied to `sim/bench/out/gates/table.md`.

The laptop slept from about 17:40 to 21:04 during the run. The results are unaffected (det=1 does not depend on the clock), but the hands/s figures of jobs that spanned the sleep are wrong. Quick samples are one session per matchup, so CIs are ±10–25 bb/100. These are screening numbers, not gate verdicts.

| check | Elite bb/100 (dup + AIVAT) |
|---|---|
| HU vs Advanced / Intermediate / Beginner | **+20.0 ± 14.4 / +24.5 ± 17.9 / +35.8 ± 23.8** (all significant) |
| 6-max vs Advanced / Intermediate / Beginner | +2.6 ± 7.9 / +8.8 ± 9.9 / **+34.5 ± 16.8** |
| HU vs stabber | −21.2 ± 24.9; exploitation off +12.4 ± 23.3; **on − off −33.6 ± 26.3** (exploitation significantly *hurts*) |
| 6-max vs stabber | +13.2 ± 16.5; **on − off −14.3 ± 11.1** (hurts) |
| 6-max vs station / nit / maniac / baseline / tilter | **+52.9 ± 18.3 / +11.0 ± 9.4** / +7.7 ± 14.1 / +1.7 ± 10.7 / +9.3 ± 10.6 |
| HU vs tilter | −5.5 ± 18.5 |
| 4a counter, whole session / after its switch at 300 | +21.4 ± 22.7 / −5.1 ± 22.1; on − off after the switch −22.5 ± 27.1 (n.s.) |
| 4a counter's modes | station 517, probe 263, bluff 77 hands |
| 4b LBR fcpa+j (exploitation on) | −1.3 ± 29.4 |
| 4c vs equilibrium-only Elite | −4.1 ± 21.4 |
| 5 tilt detection (`prof.tilt`) | HU: tilted 7.5%, AUC 0.87, P/R@0.25 = 0.28/0.87. 6-max: tilted 10.6%, AUC 0.81, P/R@0.25 = 0.34/0.71. |

**Reading.**
- The current exploit layer loses money against the limp-and-stab bot, HU and 6-max. This is the limped-pot leak from elite-diagnosis.md, now made worse by exploitation.
- It gains nothing measurable against the tilter. The counter-exploiter's post-switch phase does not significantly beat Elite.
- Gate 3 shows no measurable learning curve anywhere: no long-run gain was significantly > 0.
- The tilt detector ranks well (AUC 0.8–0.9) but has low precision (0.3). It flags about 3× more hands than are tilted.

# Pairing fix and suite trim

2026-11-25, branch `bench-pairing`. Only `sim/bench/` changed; nothing in `js/` (non-Elite action hash still `99d31d41`, all `sim/test_*.js` pass).

## The problem

Paired runs (exploitation on vs off, or A vs B on the same seed) shared the cards of every deal, but not the bots' random draws. The game has one controller RNG (`g.aiRng`: Brain sampling, Elite's mixed-strategy draw and think time, the call-off coin), and each scripted/LBR bot has one RNG, all running for the whole session. After the first decision where the two runs differ, every later draw is shifted, so later hands play differently even where the change is irrelevant. The AIVAT preflop Monte-Carlo stream had the same problem, so even identical hands got slightly different corrections. In the measurements below, 0–6% of deals had the same value in both arms.

The deck was already shared: `prepHand` sets the engine's deck RNG to the deal seed (seed, block, k) before every hand, and nothing else draws from it (re-checked by `test_pairing.js` and memcheck).

## The fix (`lib.js` `seedHand`, `dup.js rs=`)

- **`rs=1`** is the default whenever `det=1`; `rs=0` restores the old single stream. The flag is set by `BENCH.makeGame({ reseed: true })` and stored as `g.__benchRs`. The shipped game never sets it, and `js/` is untouched.
- **Per-decision streams:** `prepHand` derives a hand seed from the deal seed. Before each decision, `playHand` gives the acting seat a fresh stream keyed by (hand seed, seat, that seat's decision number in this hand). This stream becomes `g.aiRng`, or for scripted/LBR seats it reseeds the bot's own `rng`, now exposed as `bench.rng`.
- **Between decisions** a per-hand "misc" stream is used (hand-end chat, all-in display equities, Elite's observation calls).
- **AIVAT:** `dup.js` reseeds its Monte-Carlo stream per deal, so identical hands get identical corrections.
- **Effect:** the two arms make the same draws until their own decisions differ within a hand, and are back in step at the next hand. Long-memory state (HUD stats, opponent models) can still differ after a hand that played out differently; that is real treatment effect, not noise.
- **Fairness:** only the RNG seed changes. No bot gets any extra information. Elite's solver RNG was already derived from (botSeed, hand id, action count).
- **Output:** `rs` is reported in the dup.js JSON.
- **Tests** (`test_pairing.js` also runs in `gates.sh validate`):
  - `sim/bench/test_pairing.js`: decks identical with and without rs. Two rs=1 runs are bit-identical. An extra controller and scripted-bot draw injected mid-hand changes 0 of 150 hands with rs=1, but 53 of 150 with rs=0 (vs maniac).
  - `test_aivat.js rs=1` is unbiased: HU scripted z = 0.85; HU tiers z = 0.65; 6-max \|z\| ≤ 1.67, all OK. It removes the same variance as rs=0: 8.75 → 6.19 bb.
  - Distribution check, Intermediate vs maniac / stabber / station, 2 × 60k hands each, rs=0 vs rs=1 on the same deals: AIVAT bb/100 −9.2/−9.4, −7.9/−4.8; −15.8/−14.6, −14.2/−14.5; +71.6/+69.1, +73.5/+73.4 (each ±3.8). No shift.

## Variance reduction (measured)

HU 20bb, det=1, caps 0.35, Elite vs opponent, `econf=noExploit:true` for "off". Sessions of 200 deals × 2 (150 × 2 for stabber), so 400 (300) deals per arm and each deal is played in both seats. "Before" means the old bench code (snapshot) and "after" means rs=1; both use the same seed and the same Elite code. Every value is bb/100, dup + AIVAT, 95% CI half-width over deals.

| matchup | deals | on − off CI before → after | per-deal SD of on − off (bb) | deals with identical value | hands for the same CI |
|---|---|---|---|---|---|
| vs Intermediate | 400 | ±21.6 → **±12.1** | 2.20 → 1.23 | 0% → 70% | ÷3.2 |
| vs s:jammer | 400 | ±13.8 → ±12.1 | 1.41 → 1.24 | 2% → 88% | ÷1.3 |
| vs s:stabber (seed 101) | 300 | ±26.3 → ±21.4 | 2.33 → 1.89 | 0% → 66% | ÷1.5 |
| vs s:stabber (seed 202) | 300 | ±32.1 → ±20.1 | 2.84 → 1.78 | 6% → 61% | ÷2.5 |
| vs s:station | 400 | ±33.3 → ±32.7 | 3.40 → 3.34 | 2% → 42% | ÷1.0 |

**Absolute win rate** (the "on" arm's dup + AIVAT CI) does not change: ±19.4 → ±17.2 vs Intermediate, ±32.0 → ±33.5 vs station, ±13.1 → ±15.8 vs jammer, ±26.3 → ±27.1 and ±29.4 → ±24.1 vs stabber. This is expected. Seat swapping pairs *different* policies on the same cards, so shared draws do not correlate them.

**Reading.**
- The fix removes the noise from hands the treatment does not touch. What remains is the variance of the hands where on and off really act differently.
- When exploitation changes few decisions (Intermediate, stabber), the paired CI shrinks 1.2–1.8×, i.e. 1.5–3× fewer hands for the same CI.
- When it changes the big pots (station: value-betting thinner in most hands; jammer: call-off decisions, all-in pots), the CI barely moves, even with 88% of deals identical.
- A further cut would need action-node control variates (full AIVAT with Elite's own strategy probabilities). That is not done.

**Means.** On − off, before / after: Intermediate +8.9 / +2.7, station +24.6 / +29.1, jammer +11.7 / +5.1, stabber (seed 202) −3.6 / −5.5. All are consistent. Stabber seed 101 moved from −27.5 ± 26.3 to +22.1 ± 21.4. Seed 202 and the distribution checks show no shift, so this is most likely path dependence in a long-memory exploitation session, where an RNG change sends Elite's opponent model down a different path. The per-deal CIs treat deals as iid and ignore that session-level variance (2 sessions here). The full suite's 10 sessions per HU matchup and the gates.py session bootstrap are the better guide.

**Effect on the suite:** the gates keep the spec's ≥ 20k Elite hands per matchup. The pairing fix makes gate 2's on − off CIs tighter at that size, by 0–45% depending on the matchup. It does not reduce the hands needed for gate 1 (absolute win rates).

## Suite trim (`gates.sh`, `OFFS=gate` default)

- **What each gate reads:**
  - gate 2 reads on − off for every single-leak bot: the Phase 0 kinds station, overfold, minraise, jammer, riverbluff, riverhonest, sizetell, tilter (phase2_research.md §8 "against each single-leak scripted bot"), plus the control s:baseline and s:stabber (target ≥ +8);
  - gate 3 reads the gain curves of the same runs;
  - gate 4a reads counter on/off, gate 4b reads LBR on/off, gate 4c reads `hu_eq`;
  - gate 5 reads the tilter runs.
- **Dropped:** `hu_s_nit_off`, `hu_s_maniac_off`, `m6_s_nit_off`, `m6_s_maniac_off`. nit and maniac are whole-style bots used only by gate 1 (their "on" runs stay). No gate or calibration target uses their on − off.
- **Everything else is kept.** No threshold, session length, block count or hand target changed.
- **Restore the dropped runs:** `OFFS=all` (59 jobs).
- **Full suite:** 59 → 55 jobs, 1.207M → 1.125M hands.
- **`RATESCALE=`** (estimate only) scales the probed rates, e.g. for running 9 processes on a machine whose rates were probed with 2.

## New full-suite estimate (≥ 20k Elite hands per matchup, caps 0.35)

- **Rates:** re-probed with `PROCS=2 gates.sh dry` on 2026-11-25 against the current working tree. Both probes were niced and ran while the app was in use in the browser (load average 4.4–5.1). The rates are in `sim/bench/out/gates/rates.json`:
  - HU: scripted 1.68, station 2.00, jammer 5.15, tier 4.13, LBR 1.00, eq 1.36 hands/s per process;
  - 6-max: scripted 29.3, station 7.1, jammer 51.7, tier 11.8 hands/s per process.
  - These are 2.5–3× the 2026-11-23 table above, which was measured on a machine loaded to 12–14.
- **Full suite** (55 jobs, 1.125M hands, measured rates): **99 process-hours**. The longest job is `hu_lbr_fcpaj*` at 5.6 h. With `OFFS=all` it is 106 process-hours.
- **The 9-process caveat:** this machine is an M4 with 4 performance and 6 efficiency cores. The two probe processes ran on performance cores.
  - One probe pinned to efficiency cores (`taskpolicy -b`, background QoS, so a pessimistic bound) ran at 0.25× the performance-core rate: 0.44 vs 1.76 hands/s.
  - Assuming a normal-priority efficiency core runs at about 0.35×, 9 processes average about (4 + 5 × 0.35) / 9 ≈ 0.64 of the probed rate.
- **Wall clock on 9 processes:**

| assumption | process-hours | wall clock on 9 processes | longest job |
|---|---|---|---|
| probed rate, no core penalty (`RATESCALE=1`) | 99 | 11.1 h | 5.6 h |
| **realistic, `RATESCALE=0.64`** | 155 | **≈ 17 h** | 8.7 h |
| pessimistic, `RATESCALE=0.58` | 171 | 19 h | 9.6 h |

- **Verdict:** at the spec's 20k it does **not** fit in one 8-hour night on this laptop. It needs about 17 h, i.e. one night plus most of a day, or two nights.
- **Resume granularity:** `LABEL` resume works per job. A job killed part-way restarts from scratch, so for two nights let the second night finish the remaining jobs. Splitting jobs into block ranges would make resume finer, but it is not implemented.
- **What fits in 8 h:** `TARGET=10000` (half the hands, ≈ 8.5 h at `RATESCALE=0.64`), but that is below the spec minimum. Neither `TARGET` nor the gate thresholds were changed.
- **Launch** from `poker/`, with sleep prevented. The last baseline lost 3 h to laptop sleep.

      PROCS=9 LABEL=full-pairing caffeinate -is nohup bash sim/bench/gates.sh full > sim/bench/out/gates/full-pairing.log 2>&1 &

  Re-running the same command resumes. `gates.sh report sim/bench/out/gates/full-pairing` rebuilds the table at any point.
