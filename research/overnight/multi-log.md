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

## E3 A/B: mwnOn vs off, 6-max 20bb vs Beginner (the table where the fallback is common)
`sim/bench/ov_ab.sh mwn_beg "opp=beginner n=6 depth=20 blocks=4 hands=25 det=1 rs=1" mwnOn:true mwnOn:false 101 115 3`
(each seed = dup.js via mwattr.js, perdeal=1; paired per deal; `python3 sim/bench/diag/ov_pair.py sim/bench/out/ov mwn_beg`)

| opp | deals | on | off | on - off (bb/100, 95% CI) | deals differing |
|---|---|---|---|---|---|
| beginner | 1500 | +38.2 +- 8.3 | +37.8 +- 8.2 | **+0.38 +- 3.63** | 12.9% |

Per-category (ov_seatdiff.py, off-arm category): fb4 hands (3.6% of seat-hands) +0.17 +- 0.68 bb/hand, fb3-allin hands (2.4%)
+0.01 +- 0.99 bb/hand. Neutral at this power; the per-hand SD of a changed multiway hand is ~6 bb, so +-1 bb/100 overall would
need ~15k deals. Decision so far: mwnOn stays OFF (no CI-excluding gain); queued no-loss checks were cancelled in favour of
a higher-frequency multiway leak (E4).

## E4 preflop limped pots: the SB folds its completes behind limpers (flag CONFIG.sbOverLimp, default off)
Found while reading preflopDecide: `if (limpers && toCall > 0 && raises === 0) { pr.f += pr.c; pr.c = 0; } // never over-limp`.
At the SB's first-in node of the 6-max chart the call mass is its complete: class-average f/c/r/a at 20bb = 0.23/0.49/0.15/0.13
(15bb 0.23/0.43/0.06/0.29, 30bb 0.27/0.46/0.28/0). So behind one or more limpers the SB folds every hand it would have limped,
for 0.5bb into a pot of 2.5bb+. Non-SB first-in nodes have c = 0, so only the SB changes. 42% of Elite's preflop decisions vs
Beginners are `pre:chart:limpers`. Fix: sbOverLimp keeps the SB's chart completes (also in the Learn-mode coach mirror).

### E4 result vs Beginner (seeds 101-115, off arm shared with E3's off arm: identical config, det mode)
`sim/bench/ov_ab.sh sbl_beg "opp=beginner n=6 depth=20 blocks=4 hands=25 det=1 rs=1" sbOverLimp:true mwnOn:false 101 115 3`

| opp | deals | on | off | on - off | deals differing |
|---|---|---|---|---|---|
| beginner | 1500 | +42.5 +- 8.6 | +37.8 +- 8.2 | **+4.72 +- 4.00** | 30.5% |

First CI that excludes 0. Queued: 15 more Beginner seeds (116-130), mixed table (201-215), Advanced (401-410).
HU (n=2) cannot reach it: heads-up the SB acts first preflop, so there are never limpers in front of it; LBR (HU only) is
therefore unchanged. All-Elite tournaments: Elite never open-limps outside the SB, so no change there either.

## E5 seat-baseline attribution: Elite minus Advanced in the same seat of the same deals, vs Beginners (sim/bench/diag/ov_seatdiff.py)
Advanced-target runs are brain-only (5 s per 100 deals): `mwattr.js -- opp=beginner target=advanced ... seed=101..115`, paired
row by row with E3's off arm. Overall Elite - Advanced = -0.6 +- 8.8 bb/100 (Advanced exploits Beginners as well as Elite does).
Cells (bb per seat-hand, 95% CI): BB in limped pots `pre:chart:limpers` -0.47 +- 0.57 (6.4% of seat-hands), BB `bb-vs-limp`
-0.37 +- 0.88 (2.7%), BB off-tree -0.70 +- 1.25 (0.9%); SB limped -0.09 +- 0.27; other seats in limped pots +0.1..+0.2; 3-way
all-in fallback hands -1.7 +- 1.2 (2.4%, conditioned on Elite's own line, so not causal). The BB in limped pots is the biggest
negative cell: the chart answers it with the BB-vs-SB-complete node (limpers = dead money) and iso-raises ~37% of classes at
20bb out of position into several live limpers.
-> E6: CONFIG.limpBB (default 0): BB, unraised pot, >= limpBB open-limpers in front -> reads engine (like other off-tree spots).

## 01:52 resumed after the usage-limit pause (queue had finished)
### E4 final (sbOverLimp on - off, paired, 20bb 6-max)
| opp | seeds | deals | on | off | on - off | deals differing |
|---|---|---|---|---|---|---|
| beginner | 101-130 | 3000 | +43.2 +- 6.0 | +38.0 +- 5.7 | **+5.18 +- 3.00** | 31.6% |
| mix adv/int/beg | 201-215 | 1500 | +18.8 +- 5.4 | +17.5 +- 5.3 | +1.36 +- 1.70 | 10.2% |
| advanced | 401-410 | 1000 | +3.7 +- 4.3 | +4.0 +- 4.3 | -0.35 +- 0.49 | 0.7% |
Decision: **sbOverLimp ON by default** (CI excludes 0 vs Beginners, mixed positive n.s., Advanced no measurable loss;
HU / LBR / all-Elite tournaments cannot reach it).

### E6 limpBB=1 vs off, Beginner seeds 101-115 (off arm shared): +1.56 +- 2.83 bb/100 (1500 deals, 16.5% differ). n.s. -> OFF.

### Tournament check (5-player, all-Elite; shares postflop code with cash)
`jsc sim/bench/tourney_pair.js -- n=1 seed=1 players=5 tgtconf=mwnOn:true base=mwnOn:false caps=0.3`: 5 paired tournaments,
222 hands, **0/5 pairs differ** (all-Elite fields almost never reach a 4-way or 3-way-all-in postflop decision). sbOverLimp
cannot change all-Elite play (no open-limpers). Nothing to measure there.

## E7 limpBBTight (BB in limped pots keeps chart raises only for the top 0.3/(live opponents) by playability)
A = limpBBTight:0.3, B = limpBBTight:0, both with the new default sbOverLimp on (B arm = E4's on arm, identical config).
`sim/bench/ov_ab.sh lbt_beg "opp=beginner ..." limpBBTight:0.3 limpBBTight:0 101 130 3`

### HU regression check (20bb vs elite-ref)
`dup.js -- ref=elite-ref n=2 depth=20 blocks=2 hands=50 seed=901 det=1 rs=1 perdeal=1 tgtconf=sbOverLimp:true,mwnOn:true` vs
`...:false,...:false`: +13.3 +- 33.1 both arms, **0.0% of deals differ** (bit-identical: neither change is reachable heads-up),
so HU 20bb and LBR (an HU method) are unchanged by construction and in fact.
- E7 interim (19 of 30 seeds): +2.88 +- 2.40 bb/100 (1,900 deals, 13.5% differ). Validation queue (scratchpad queue_e10.sh):
  lbt on mixed 201-215, Advanced 401-410, Intermediate 501-510 (after sbl_int), station 601-610 (after sbl_sta); then E8; then
  mwn on top of sbOverLimp vs Beginner 101-130 (mwn2_beg). NOTE: defaults must not change until that queue ends (several B arms
  are symlinks to earlier runs or run on defaults).

## E8 limpSBTight (same tightening for the SB facing open-limpers; its excess raise mass goes to its complete)
A = limpSBTight:0.3,limpBBTight:0.3 vs B = limpBBTight:0.3 (B = E7's A arm), Beginner 101-130.
- **E7 vs Beginner final: +3.18 +- 1.91 bb/100** (3,000 deals, seeds 101-130, 13.6% of deals differ). CI excludes 0.
- E7 no-loss checks: mixed 201-215 **+1.06 +- 1.24** (1,500 deals, 2.6% differ); Advanced 401-410 identical (0.0% of deals
  differ: Advanced never open-limps); Intermediate 501-510 identical (0.0%).
- E4 extra checks: Intermediate 501-510 identical (0.0%); **calling station 601-610 +7.80 +- 4.95** (1,000 deals, 17.3% differ).
- E7 station 601-610: +1.86 +- 2.19 (1,000 deals, 3.6% differ). **Decision: limpBBTight = 0.3 ON by default** (Beginner CI
  excludes 0; mixed and station positive n.s.; Advanced, Intermediate and HU bit-identical). The flip was made at 04:20, after
  every queued run had been given an explicit limpBBTight in its tgtconf or a symlinked arm, so no running comparison is affected.
- **E8 vs Beginner 101-130: +2.44 +- 2.46 bb/100** (3,000 deals, 13.4% differ). The CI just includes 0. Pre-registered
  follow-up, decided before seeing any more data: 30 more Beginner seeds (131-160, both arms explicit). The decision uses the
  pooled 6,000 deals whatever they show, plus no-loss checks on mixed 201-215 and station 601-610 (scratchpad queue_e11.sh).

### E3b mwnOn again, on top of sbOverLimp (Beginner 101-130; A explicit mwnOn:true,limpBBTight:0,limpSBTight:0; B = E4 on arm)
**+1.52 +- 3.02 bb/100** (3,000 deals, 18.4% differ). Seeds 101-115 overlap with E3 (+0.38 +- 3.63), so the two are not
independent. Still n.s. -> **mwnOn stays OFF**. It is neutral-to-slightly-positive, well tested, and browser-verified; it is
the candidate to turn on once human data or a bigger run shows a gain.

### Tests (05:15-05:26, with sbOverLimp and limpBBTight on by default)
All of the sim/ci.sh list pass (engine button eval ranges solver stage1 elite m0fix benchfix tinyallin tourney rising misc learn
features tracker), and so do test_nway, test_search, test_coach (25/25 spots) and test_tablesize. No FAIL, BAD or Exception.
- **E8 pre-registered pooled result, Beginner 101-160: +2.82 +- 1.67 bb/100** (6,000 deals, 13.5% differ). Seeds 131-160 alone
  gave about +3.2. Mixed and station no-loss checks are running.

## E8 final (06:43): limpSBTight 0.3 → ON
Station no-loss check (seeds 601-610, 1,000 deals): +3.14 ± 2.60 bb/100, 4.4% of deals differ. Every pre-registered criterion is met:
- Beginner pooled +2.82 ± 1.67 (6,000 deals, CI excludes 0);
- mixed -0.18 ± 1.17 (no measurable loss);
- station positive;
- HU unreachable.
Set `CONFIG.limpSBTight = 0.3`. test_elite, test_tablesize and test_misc are clean. Final report committed in research/overnight/multi.md. No more experiments.
