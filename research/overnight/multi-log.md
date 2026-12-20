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
