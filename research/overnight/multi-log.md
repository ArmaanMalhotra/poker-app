# Overnight log: ov-multi (6-max 20bb theory floor, multiway pots)

Branch `ov-multi` from main @c85d91d. JS via jsc, `nice -n 10`, at most 3 heavy processes. Benches: det=1 rs=1 (paired streams).

## 22:57 start
- Read roadmap-humans.md (Pillar A, section 1), dup.js header, elite.js postflopDecide / decide3 / fallback, Solver3.
- Postflop routing at 6-max: 2 live -> HU solver; 3 live -> decide3 (Solver3), but falls back to brain.js when any live
  player is all-in (`multiway-allin`), when a folded player bet earlier this street (`3way-offpath`) or too few iterations;
  4+ live -> brain.js (`multiway4`).

## E1 diagnosis: path attribution (sim/bench/diag/mwattr.js, new)
Wrapper around dup.js: per target seat-hand, AIVAT value with the deepest postflop path class used, players at the flop,
position, preflop path. Adds opp=mix:t1,t2,... (mixed table) inside the wrapper only.
Runs (blocks=4 hands=25 = 100 deals x 6 seats each, det=1 rs=1, 20bb):
`jsc sim/bench/diag/mwattr.js -- opp=<X> n=6 depth=20 blocks=4 hands=25 seed=<s> det=1 rs=1 perdeal=1`

| opponents | deals | Elite AIVAT bb/100 | flop 3-way | flop 4+-way | brain fallback hands (4+ / 3-way all-in) | postflop paths |
|---|---|---|---|---|---|---|
| advanced (s1-3) | 300 | +4.0, +2.6, +14.9 (each +-12..16) | 2.0-2.5% of seat-hands | ~0% | 0.2-0.5% | HU solver 13-17% of hands |
| mix adv/int/beg (s11) | 100 | +13.5 +- 20.7 | 2.8% | 0.2% | 0.4% | |
| intermediate (s12) | 100 | -13.7 +- 17.1 | 2.2% | 0.2% | 0.5% | |
| beginner (s13) | 100 | +32.1 +- 31.3 | 7.8% | 6.0% | **4.8% fb4 + 3.0% fb3-allin = 7.8%** | 42% of preflop decisions are `pre:chart:limpers` |
| s:station (s14) | 100 | +45.3 +- 26.6 | 8.0% | 1.8% | 1.7% fb4 | |

Reading:
- Against the app's Advanced/Intermediate tiers multiway pots are rare (2-3% of seat-hands see a 3-way flop, 4+-way ~0),
  so no multiway fix can move those numbers by more than ~1 bb/100. Per-category AIVAT means are far too noisy at 100-300 deals
  to localise a leak (every category CI includes 0).
- Against loose opponents (Beginner tier, calling station: the closest app proxies for recreational humans at 20bb) 14-16% of
  seat-hands see a multiway flop, and **~8% of Elite's seat-hands vs Beginners use the brain.js fallback postflop**
  (4+-way pots, and 3-way pots with a short all-in that Solver3 cannot represent). That is the biggest solver-coverage hole in
  the target format, and it grows with looser (human-like) tables. Chosen fix: a solver for exactly those pots.
- Second candidate noted for later: limped pots (`pre:chart:limpers`, limpers = dead money, never over-limp) are 42% of preflop
  decisions vs Beginners.

## E2 fix: SolverN + decideN (flag CONFIG.mwnOn, default off)
- js/ai/solver.js: new SolverN (separate class; Solver3 untouched except `if (spec.nway) return new SolverN(spec)` so the
  browser compute layer's solve3 provider/worker runs it unchanged). N players in action order, real stacks, all-in players
  never act but stay eligible, exact layered side pots at every showdown (contrib before the street + dead money of folded
  players), factorised showdown like Solver3, check-down leaves at the end of the street, street actions replayed to tree.cur.
- js/ai/elite.js: CONFIG.mwnOn / CONFIG.mwn block, decideN() (copy of decide3's shape), routed by one line in postflopDecide
  for 4+ live, or 3 live with someone all-in.
- Tree/time settings (bench at load ~10-20): N=3 80 hands, 2 raises, 20 flop run-outs (~10 ms/iter); N=4 50 hands, 1 bet +
  jam-only raise, 12 run-outs (~21 ms/iter); N=5 40 hands (~25 ms/iter); N=6 30 hands (~56 ms/iter). Det caps flop/turn/river
  30/60/200 x iterMul (1, 1, 0.67, 0.5 for N=3..6). In-bench decision times: N=3 flop ~190 ms, N=4 flop ~600 ms (Solver3 3-way
  flop ~520 ms on the same run), N=4 turn ~1.1 s before cutting turn rivers to 8.
- sim/test_nway.js (new): equal-stack N=3 tree identical in size to Solver3 eq-leaf tree; zero-sum within 2% (N=3) / 8% (N=5,
  opponent-opponent card removal ignored); exact side-pot payoffs with single-combo ranges; layers sum to the pot; convergence.
- Browser check (headless Chrome, `index.html?autotest=elite&players=6&stack=20&days=5` with a scratch copy of index.html that
  sets mwnOn=true and seats 2 Elites among Beginners; not committed): `COMPUTE mode=worker`; 3 `post:solverN` decisions ran in
  the solve worker through the solve3 provider (132-920 iterations in ~790 ms each), no JS errors, other paths unchanged.
- Sample decisions (`mwattr.js ... show=solverN`): folds TT on Ac6c4s 4-way facing 8bb into 40bb, folds air to shoves, calls a
  flush draw cheaply and folds it to a turn shove; one questionable 4-way flop jam with A6o on 8s8c2c (15bb into 20bb).
