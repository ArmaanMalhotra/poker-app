# v3-solver: the real-time solver (24 Dec 2026)

**In short.** The solver's iteration count was not the problem: at browser settings one-street solves were already within about 0.1% of the pot of equilibrium (inside their own simplified game). The error was in the model. On turns, valuing the end of the street with the k4 leaf cost about 1-3% of the pot, and four times the iterations did not help. So most of the work went into a faster engine, and the speed goes into playing the river out in turn solves.

## What changed (all in the "v3-solver" CONFIG block of `js/ai/elite.js`)

| switch | default | what it does |
|---|---|---|
| `v3Wasm` | on | Heads-up solves run on a WebAssembly SIMD engine (`sim/wasm/cfr.c`, embedded as `js/ai/solver_wasm.js`, 40 KB). Same algorithm as before. Falls back to the JS engine where SIMD is missing. |
| `v3Turn` | on | Turn solves include the river: every river card, one bet size (0.75 pot) plus all-in, two raises. The k4 leaf stays for trees that would not converge in time (`v3TurnNodes`) and for stacks above 25x pot (`v3TurnSPR`). |
| `v3ExactRo` | on | Flop check-down / all-in equity counts all 1,176 run-outs instead of a sample of 49. |
| `v3Alg` | `dcfr4` | Average strategy weighted by t^4 instead of t^2. |
| `v3Thresh` | 0.02 | Actions played less than 2% are dropped before sampling (heads-up, 3-way, n-way). |

Solver3 and SolverN (3+ players) still use the JS engine and the old update rule.

## Evidence

**Speed** (jsc, idle laptop, 60 iterations, 300 hands a side, up to 3 real spots per format; whole-solve run time, JS vs wasm):

| spot | JS ms | wasm ms | ratio |
|---|---|---|---|
| flop, check-down leaf, 6-max 20bb / 5-max 40bb | 90 / 71 | 11 / 6.5 | 8x / 11x |
| flop, blueprint leaf, HU 20bb | 224 | 33 | 7x |
| flop, k4 leaf, 40-200bb | 176-313 | 59-103 | 2.5-3.2x |
| turn, k4 leaf | 73-269 | 22-91 | 2.6-3.8x |
| river | 4-23 | 1.3-5.7 | 3-5x |

The engine gives the JS engine's solution on the same inputs (`sim/test_wasm.js`: mean strategy gap at most 2e-4, best-response gap at most 1e-4 of the pot). On some real spots individual hands differ more, because rounding changes which near-equal action they pick or how the opponent plays lines that almost never occur; best responses there still agree within about 0.1% of the pot.

**Turn: playing the river out** (`sv3_truth.js`). The bot's whole turn strategy is fixed inside a reference game with all rivers and 0.5 / 1.0 / all-in river bets, and the reference is re-solved around it. Loss = value given up against the free reference, % of pot. Slightly negative means better than the unconverged reference (its own gap is 0.02-3.3%).

| candidate | spots better than k4 | paired change vs k4, set A | set B |
|---|---|---|---|
| k4, 4x iterations | - | +0.01 ± 0.01 (n 5) | -0.02 ± 0.05 (n 6) |
| river played out, all cards, 100 it | 11 / 11 | -0.77 ± 0.39 (n 5) | -3.17 ± 3.29 (n 6, one 11% spot dominates) |
| same, 24 river cards | 11 / 11 | -0.46 ± 0.24 | -2.84 ± 3.04 |
| same, 12 river cards | 7 / 11 | +1.01 ± 1.59 | -1.90 ± 2.36 |
| *12 other spots:* 100 it | 12 / 12 | -1.35 ± 0.94 (n 6) | -1.77 ± 0.61 (n 6) |
| 40 it | 10 / 12 (worse at SPR 40 and 100) | -0.69 ± 0.77 | -0.50 ± 1.29 |
| 25 it | 6 / 12 | +0.20 ± 1.14 | +2.12 ± 3.25 |

This is why the switch is gated by tree size: it needs about 45 or more iterations. Cost on an idle laptop is 2-3 ms per iteration at 20bb and 8-20 ms at 40-200bb. The gate values (2,000 / 1,000 nodes, SPR 25) were read off the same 12 spots and not re-tested on new ones.

**Update rule.** 13 variants were tried on 3 HU 20bb river spots (DCFR with several weights, DCFR+, CFR+, predictive CFR+, PDCFR+, HS-DCFR schedules, simultaneous updates) and 8 on 4 HU 20bb flop spots. Predictive variants were 2-4x worse, simultaneous updates about 10x or more worse. `dcfr4` was chosen and then compared with `dcfr` on spots from all formats, in-game exploitability at 90 / 180 / 360 iterations:

| cell | dcfr | dcfr4 |
|---|---|---|
| turn, HU 100bb | 0.296 / 0.099 / 0.037 | 0.265 / 0.084 / 0.030 |
| river, HU 100bb | 1.129 / 0.348 / 0.108 | 1.047 / 0.276 / 0.095 |
| flop, HU 50bb | 0.419 / 0.282 / 0.249 | 0.328 / 0.211 / 0.176 |

It was lower in every cell at 90 iterations, by 4-50%, and about equal by 360. A small gain. The literature points the same way: [DCFR beats PCFR+ on hold'em endgames](https://arxiv.org/html/2404.09097v2), and [DCFR+ was the fastest on HUNL subgames](https://arxiv.org/html/2404.13891v2). The scheduled variant (HS-DCFR) needs a known iteration count, which a clock-limited solver does not have.

**The "0.1%" actions.** Not a bug. Replaying the logged random numbers reproduces 132 of 133 logged heads-up choices, including both odd ones (draws of 0.99996 and 0.99952). The threshold removes them. It costs almost nothing: the opponent's best response gains 0.004 / 0.004 / 0.020% of the pot (flop / turn / river, 62 spots) at 2%; at 10% it would be 0.30% on rivers.

**Web Worker.** Headless Chrome, HU 100bb autotest: `mode=worker`, no JavaScript errors in the log. A river decision ran 4,000 iterations in 130 ms; a turn decision with the river played out ran 45 iterations in 784 ms while the laptop was busy.

**Safety checks** (`sim/test_wasm.js`): no SIMD plays exactly like `v3Wasm = false`; memory refused falls back to JS; det mode repeats exactly; swapping solvers in and out of memory changes no bits.

## Not shown

- **No bb/100 result.** Paired matches vs elite-ref were started, but the CPU queue did not let them finish. The gains above are direct solver measures only.
- `v3ExactRo` removes sampling noise by construction; its effect on play was not measured separately.
- Phones, Safari and Firefox were not tried. On a slow device the tree limit falls by itself after the first solve that ends too early.
- After a turn bet, the observation solve has a tighter limit than the decision solve, so the two can use different leaves. The gadget then compares values from two models. Not measured.

## What is left

1. **Flop solves with real turn betting.** 12 sampled turns took 6-23 ms per iteration on a loaded machine at 6-max 20bb, so it fits today's budget; flop to river (10 x 10 cards) needs 1-2 s. Passed to v3-postflop with the options to use. The turn result warns that small card samples can cost more than they gain.
2. **Port Solver3 / SolverN to the engine.** 3-way flops get only about 30 iterations, so speed should matter more there than heads-up.
3. **Full hand lists on the river** (no 300-hand cap, no forced re-solve): there is now time for it.
4. Visiting half of the river cards per iteration was tried on 4 turn spots: no clear gain at equal time, reverted.

Rebuild the engine: `pip install ziglang; ZIG="python -m ziglang" sim/wasm/build.sh`.
