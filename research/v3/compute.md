# v3-compute: more thinking inside the time the table already shows

Branch `v3-compute`. Browser scheduling is in `js/ai/compute.js`, one switch is in `js/ai/elite.js`, and two lines are in `js/ui.js`. Think times are not changed anywhere.

## 1. Where the time went before
- The "420 ms" budget was out of date. In the browser a decision already searched for its drawn think time, but only up to 2.3 s. Think times run to 9 s.
- **Nothing was solved while the table showed the last bet, collected chips and dealt a card** (about 2 s at Normal speed). The first decision on every street started cold.
- Pondering used one worker, which paused for every live solve. It skipped 3-way pots and any call or check that closes the street, so those human clicks waited 230-440 ms for a range update.
- Baseline, 2 Chrome runs of 7 minutes: 51 heads-up postflop decisions, about one in five continued a pondered solve.
- There is no skip or fast-forward mode. After the player folds, the bots play on at normal pace.

## 2. What more solver time buys (`compute_gain.js`, `compute_gain.py`)
Each root policy is scored inside a much larger reference solve (all hands, 4x run-outs). Loss is bb per decision over the acting range. 1x is 240 iterations of the 300-hand solve. A bigger hand list gets fewer iterations, so columns compare equal work.

| spot | hands | 0.5x | 1x | 2x | 4x | 8x | gain over 300 hands, last column |
|---|---|---|---|---|---|---|---|
| flop decision (7 spots) | 300 | .0388 | .0382 | .0382 | .0384 | .0388 | |
| | 600 | .0353 | .0297 | .0281 | .0279 | .0278 | **.011 ± .008** |
| | all | .0426 | .0299 | .0257 | .0244 | .0237 | **.015 ± .008** |
| flop range update (4) | 300 | .0160 | .0156 | .0159 | .0158 | .0159 | |
| | 600 | .0173 | .0092 | .0068 | .0063 | .0061 | **.010 ± .008** |
| turn decision (7) | 300 | .0049 | .0044 | .0044 | | | |
| | 600 | .0093 | .0045 | .0029 | | | .0015 ± .0016 (n.s.) |
| | all | .0151 | .0044 | .0022 | | | **.0022 ± .0014** |
| turn range update (9) | 300 | .0180 | .0162 | .0158 | | | |
| | 600 | .0154 | .0093 | .0076 | | | **.008 ± .007** |

- **More iterations buy almost nothing past about 120** on flops and turns. The error left comes from cutting ranges to 270 hands plus 30 buckets. Extra time should go into hands, and the gain is largest on flops and in range updates.
- Too few iterations with a long list is worse than the old setting, so list size has to follow the machine's speed.
- 450 hands: no gain on turns. Averaging 3 solves with different run-outs: no gain. Doubling flop run-outs: not significant.
- 3-way pots: 180 hands instead of 100 looked better (.045 ± .054 on 3 flops, plus one turn and one river spot). Not significant, **not switched on**.
- Rivers: the river part of the short jobs is not usable. The reference was too short and the timings were below the clock's resolution.
- Caveats: few spots per row, 4 row types and 5 settings tried, no confirmation on fresh seeds. The flop rows use the flop leaf from before the v3-postflop and v3-solver changes.

## 3. What changed
`CFG` in `compute.js`, all on, browser only:
| switch | what it does |
|---|---|
| `early` | The next player's own solve starts as soon as the previous action is applied, during the bet / collect / deal display |
| `pool` | 2 ponder workers with 4-7 cores, 3 with 8 or more, running during live solves. Phones, tablets, fewer than 4 cores or under 4 GB keep one, paused during live solves. Workers are created at the first Elite postflop pot. `?pool=N` forces a size |
| `ponder3` | Pondering in 3-way pots (and n-way when `mwnOn` is on) |
| `ponderClose` | Pre-solves the range update for calls and checks that close the street |
| `ponderSizes` 2 | Also ponders the bet sizes this seat used most this session. Elite opponents: the sizes in the solver's own tree |
| `fullThink`, `thinkCapMs` 5000 | Search may use the whole drawn think time up to 5 s (was 2.3 s) |
| `ponderObsMul` 3, `obsLiveMul` 3 | Range updates may run up to 3x longer, only while pondering or inside a bot's fixed wait |

`CONFIG.v3cHands` in `elite.js`: **`'off'` by default** (benches, phones). `compute.js` sets `'fast'` on desktops with a pool: 900 / 600 hands on flops (check-down / k4 leaf), 900 on turns, every hand on rivers, and 600 / 450 / 600 / all for range updates. `adaptHands` returns to 300 hands, between hands only, when flop and turn decisions average under 90 iterations. `?hands=off` disables it.

A solve's match key now covers every field of its spec, so a field added by another branch cannot cause a false match.

"Closeness of the decision" does not steer the budget: iterations are already past the point where they help.

## 4. Checks
- **Final Chrome run** (2 min, 3 ponder workers, other agents' jobs running): 0 JS errors, **0 long tasks of 50 ms or more**, no worker fallback. Earlier runs of this branch had 0-2 long tasks each, on a heavily overloaded machine.
- **Timing.** A bot acts at max(drawn think time, a bound fixed when its turn starts). Over 41 bot actions the real delay was at most 9 ms past that (8 postflop: at most 4 ms). Correlation of delay with hand strength 0.00 (noise ± 0.31). The structural argument is the strong one; the postflop sample is tiny.
- **Reuse.** The two 7-minute runs at Normal pace on this branch, before the last changes: 59 heads-up decisions, about 85% continued an early solve. The final fast-pace run: 4 of 8, because at quarter pace there is little display time to use. These are different hands under different load, so treat them as indicative.
- `sim/test_compute.js` (new) runs the real worker source in jsc. Bot decisions continue early solves in 2-way and 3-way pots, closing calls find their update ready, and **a bot's requests are identical when the other hole cards and the deck are swapped**.
- Bench, `v3cHands` with the since-removed 450-hand table, on vs off: LBR 40bb heads-up +18.9 ± 63 bb/100 (150 deals); 6-max vs Advanced −2.0 ± 9.6 (100 deals). Too small to show anything but a large loss. **The shipped `fast` table has no bb/100 test.**
- `sim/partest.sh` on the final code had not finished at commit time (machine busy): no failure in the jobs done so far. The same tests, except six table sizes, all passed one at a time at 01:43, with tier hash `99d31d41`, before the 450-hand table was removed.

## 5. Merging with v3-solver's WebAssembly engine
**Done on v3-integ:** `wasmMax` 6 / `ponderMax` 6 (3 / 3 on phones), `ponderChunkMs` 150. A 2-minute headless Chrome run (6-handed, 20bb, 2 ponder
workers): 25 of 25 heads-up worker solves on WebAssembly, 0 JS errors, 0 long tasks; `sim/test_compute.js` checks it too. `v3cHands` was not re-measured.
The notes below are from before the merge.

Not merged and not run together. From reading its code, `compute.js` needs:
1. **`workerSource()`**: v3-solver's own line, `if (typeof S.solver_wasm === 'function') names.push('solver_wasm');`, right after the `names.forEach` check. The live, ponder and coach workers all use this source, so one line covers them. `index.html` must load `solver_wasm.js` before `compute.js` (v3-solver's diff does).
2. **`workerMain`, first line**: `if (P.Solver.WASM) P.Solver.WASM.max = 6;`, and lower `CFG.ponderMax` from 12 to 6. The engine keeps 3 solves in memory; a fourth evicts one, which is lossless but means a full reload including the equity matrix. A ponder worker rotates among up to 12 solves, so it would reload constantly. Each memory starts at 10 MB, so use 3 and 3 on phones.
3. **`CFG.workerChunkMs` for pondering**: raise from 60 to about 150 in the two `ponder` messages, for the same reason.
4. Nothing for matching: `eng`, `alg` and `exactRo` are in the key automatically.

Then check that a worker solve really has `we === true`, and re-measure `v3cHands`: check-down leaves now cost hands squared but are far faster, so all hands on every street may be affordable.

A dry-run `git merge-tree` of this branch with `v3-solver` (dc2b2f4) reports no conflicts.

## 6. Left to do
- bb/100 for `v3cHands:fast` at `caps=1` (about browser iterations), after the flop leaf settles.
- 3-way hands 100 to 180: about 20 more spots would decide it.
- Real phones and Safari were not tested.
