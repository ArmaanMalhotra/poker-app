# Overnight report: ov-multi (6-max 20bb theory floor, multiway and limped pots)

Branch `ov-multi` (from main @c85d91d). The full experiment log, with commands, is in `research/overnight/multi-log.md`.
Every number below is a paired A/B on identical deals: `dup.js` in duplicate mode, det=1 and rs=1, perdeal=1, via
`sim/bench/diag/mwattr.js`, with 100 deals × 6 seats per seed. Values are Elite's AIVAT in bb/100 with 95% CIs, and the CI on
A−B is per deal.

## 1. Diagnosis: where the target format leaks

Path attribution with mwattr.js, 6-max 20bb, 100-300 deals per opponent type:
- **Against Advanced and Intermediate, multiway pots are rare.** A 3-way flop happens in 2-3% of seat-hands, and 4+-way in
  about 0%. The brain.js postflop fallback covers only 0.2-0.5% of hands. No multiway fix can move those numbers by more than
  about 1 bb/100. Elite vs Advanced was +4.0, +2.6 and +14.9 in three 100-deal runs, each ±12-16.
- **Against loose tables the picture changes** (Beginner tier and calling station, the closest app proxies for recreational
  humans):
  - 14-16% of seat-hands see a multiway flop.
  - About 8% of Elite's seat-hands vs Beginners went to the brain.js fallback: 4+-way pots, and 3-way pots with a short
    all-in, which Solver3 cannot represent because it equalises stacks.
  - **42% of Elite's preflop decisions vs Beginners are limped pots** (`pre:chart:limpers`, limpers treated as dead money).
- **Seat-baseline attribution** (new `ov_seatdiff.py`): Elite minus Advanced in the same seat of the same deals, vs Beginners,
  1,500 deals.
  - Overall it is -0.6 ± 8.8 bb/100: Advanced exploits Beginners as well as Elite does.
  - The largest negative cells are all **the big blind in limped pots**: -0.47 bb/hand over 6.4% of seat-hands, plus
    bb-vs-limp -0.37 and off-tree -0.70.
  - The SB in limped pots is slightly negative.
- Two clear defects in the limped-pot code explain this:
  - (a) Behind limpers, the SB folded every hand it would have completed. The 6-max chart's SB first-in node completes about
    49% of classes at 20bb, but `never over-limp` turned all of that into folds.
  - (b) The BB answered any number of limpers with the heads-up BB-vs-SB-complete node, iso-raising about 37% of classes out
    of position into several live players.

## 2. What changed (all behind CONFIG flags in js/ai/elite.js; solver code is a new class)

1. **SB completes behind limpers** (`CONFIG.sbOverLimp`, ON). The SB keeps its chart completes when facing open-limpers;
   raises are unchanged. The Learn-mode coach mirror is updated too. One condition, in preflopDecide and coachPre.
2. **BB tightening in limped pots** (`CONFIG.limpBBTight = 0.3`, ON). BB, unraised pot, at least one open-limper: the chart's
   raises and jams are kept only for classes in the top 0.3 / (live opponents) by playability (`Ranges.PLAY`), and the rest
   check. That is the top 15% against 2 opponents and 10% against 3.
3. **SolverN + decideN** (`CONFIG.mwnOn`, OFF).
   - SolverN is a new n-player postflop solver class in solver.js. Solver3 itself is untouched, apart from one line that
     hands `spec.nway` to SolverN, so the browser's solve worker runs it unchanged.
   - It handles real stacks and exact layered side pots: an all-in player never acts but stays eligible for the pots it
     reached, and folded players count as dead money.
   - It uses a factorised showdown and check-down leaves at the end of the street. It is rooted at the street start, with the
     street's actions replayed.
   - decideN uses it for 4+-way pots and for 3-way pots with an all-in. Per player count it sets the hands per list, tree
     size, run-outs and iteration caps, so that decisions take about 0.2-0.6 s, comparable to Solver3's 3-way flop solves.
   - Verified in headless Chrome: it runs in the solve worker (`COMPUTE mode=worker`), at 130-920 iterations in about 790 ms.
4. **Experiment flags, OFF:** `limpBB` (BB in limped pots via the reads engine), `limpSBTight` (the same tightening for the
   SB), `mwnAll3` (every 3-way pot through SolverN) and `mwnCapMul` (bench only).

## 3. Results

All runs are 6-max 20bb, paired on the same seeds (bb/100, 95% CI). "Differ" is the share of deals where the two arms differ
at all.

| Change (A vs B) | Opponents | Seeds | Deals | A | B | **A − B** | Differ |
|---|---|---|---|---|---|---|---|
| sbOverLimp on vs off | Beginner | 101-130 | 3,000 | +43.2 ± 6.0 | +38.0 ± 5.7 | **+5.18 ± 3.00** | 31.6% |
| | mixed adv/int/beg | 201-215 | 1,500 | +18.8 ± 5.4 | +17.5 ± 5.3 | +1.36 ± 1.70 | 10.2% |
| | calling station | 601-610 | 1,000 | +73.3 ± 11.9 | +65.5 ± 11.2 | **+7.80 ± 4.95** | 17.3% |
| | Advanced | 401-410 | 1,000 | +3.7 ± 4.3 | +4.0 ± 4.3 | -0.35 ± 0.49 | 0.7% |
| | Intermediate | 501-510 | 1,000 | | | 0 (identical) | 0.0% |
| limpBBTight 0.3 vs 0 (sbOverLimp on) | Beginner | 101-130 | 3,000 | +46.4 ± 6.0 | +43.2 ± 6.0 | **+3.18 ± 1.91** | 13.6% |
| | mixed | 201-215 | 1,500 | +19.9 ± 5.5 | +18.8 ± 5.4 | +1.06 ± 1.24 | 2.6% |
| | calling station | 601-610 | 1,000 | +75.2 ± 12.0 | +73.3 ± 11.9 | +1.86 ± 2.19 | 3.6% |
| | Advanced, Intermediate | | 1,000 each | | | 0 (identical) | 0.0% |
| limpSBTight 0.3 vs 0 (both above on) | Beginner | 101-160 | 6,000 | +46.2 ± 4.2 | +43.4 ± 4.2 | **+2.82 ± 1.67** | 13.5% |
| | mixed | 201-215 | 1,500 | +19.7 ± 5.5 | +19.9 ± 5.5 | -0.18 ± 1.17 | 3.7% |
| | calling station | 601-610 | 1,000 | +78.3 ± 12.2 | +75.2 ± 12.0 | **+3.14 ± 2.60** | 4.4% |
| mwnOn vs off (sbOverLimp off) | Beginner | 101-115 | 1,500 | +38.2 ± 8.3 | +37.8 ± 8.2 | +0.38 ± 3.63 | 12.9% |
| mwnOn vs off (sbOverLimp on) | Beginner | 101-130 | 3,000 | +44.7 ± 6.1 | +43.2 ± 6.0 | +1.52 ± 3.02 | 18.4% |
| limpBB=1 vs 0 | Beginner | 101-115 | 1,500 | +39.3 ± 8.0 | +37.8 ± 8.2 | +1.56 ± 2.83 | 16.5% |

Against the old default (all flags off), the combined limped-pot changes vs Beginner add up to roughly +5.2 + 3.2 + 2.8 ≈ +11
bb/100, as a chain of paired steps. That is not one direct measurement.

**Heads-up 20bb vs elite-ref:** with every changed flag on vs off, 100 deals gave +13.3 ± 33.1 in both arms, and **0.0% of deals
differ**. All the changes need open-limpers in front of a blind, or 3+ live players, and neither can happen heads-up. So HU
and LBR (a heads-up method) are unchanged by construction, and in fact.

**Tournament (5-player all-Elite, tourney_pair.js, mwnOn):** 5 paired tournaments, 222 hands, 0/5 pairs differ. All-Elite
fields never open-limp and almost never reach those multiway spots.

**Tests:** all of the sim/ci.sh list, test_nway, test_search, test_coach (25/25 spots) and test_tablesize pass.

## 4. Flags: on/off and why

| Flag | Default | Why |
|---|---|---|
| `sbOverLimp` | **ON** (was implicitly off) | It is a bug fix and a measured gain: Beginner +5.2 ± 3.0, station +7.8 ± 5.0, mixed +1.4 ± 1.7, Advanced -0.35 ± 0.49 (0.7% of deals differ). HU is bit-identical. |
| `limpBBTight` = 0.3 | **ON** | Beginner +3.2 ± 1.9. Mixed (+1.1 ± 1.2) and station (+1.9 ± 2.2) are positive, n.s. Advanced, Intermediate and HU are identical. |
| `limpSBTight` = 0.3 | **ON** | Pre-registered pooled test: Beginner +2.8 ± 1.7 (6,000 deals) and station +3.1 ± 2.6. Mixed is -0.2 ± 1.2 (no measurable loss). HU is unreachable. |
| `mwnOn` (SolverN / decideN) | OFF | Neutral: +0.4 ± 3.6 and +1.5 ± 3.0 vs Beginner. No CI-excluding gain, so the ship rule keeps it off. It is tested, browser-verified, and ready. |
| `limpBB` (BB limped pots → reads engine) | OFF | +1.6 ± 2.8, n.s.; `limpBBTight` replaces it. |
| `mwnAll3`, `mwnCapMul` | OFF / 1 | Experiment knobs, not run. |

Caveat on the limped-pot results: the gains come from app bots (Beginner tier, scripted calling station), which limp far more
than Advanced or equilibrium players. They are the best available proxy for loose human tables, not proof against humans.
The tightening rules are simple heuristics on top of the chart, not equilibrium play. Against opponents who never limp they
change nothing.

## 5. Tools added

- `sim/bench/diag/mwattr.js`: a dup.js wrapper. It gives per-seat-hand AIVAT with the deepest postflop path class, flop players,
  position and preflop path. It also prints per-path decision times (PATHMS), and adds `opp=mix:t1,t2,...` (mixed tables) and
  `show=<regex>` (prints decisions).
- `sim/bench/ov_ab.sh`: runs a paired A/B over a range of seeds, in parallel, skipping files that already exist.
  `sim/bench/diag/ov_pair.py` pools the paired result.
- `sim/bench/diag/ov_seatdiff.py`: compares the target against another policy in the same seat of the same deals (for
  example, Advanced in Elite's seat), broken down by hand category. This is how the limped-pot leaks were found.
- `sim/test_nway.js`: SolverN tests: side-pot payoffs, zero-sum and convergence. It is not yet in `sim/ci.sh`; I left that
  file alone because other branches share it. Add `nway` to its list on merge.

## 6. Next steps

1. **Merge:** add `nway` to the list in `sim/ci.sh`. The new CONFIG keys are all top-level (`mwnOn`, `mwnAll3`, `mwnCapMul`,
   `mwn`, `sbOverLimp`, `limpBB`, `limpBBTight`, `limpSBTight`) in their own commented block after `CONFIG.search`. The
   elite.js edits elsewhere are single lines:
   - the routing in postflopDecide;
   - two conditions in preflopDecide;
   - the matching condition in coachPre.
   solver.js has one line in Solver3 plus a new block before `search()`.
2. **mwnOn** is the theory-floor fix the roadmap asked for (no more brain.js postflop in 4+-way or 3-way-all-in pots). It
   is neutral to slightly positive here (+0.4 ± 3.6 and +1.5 ± 3.0), and each changed hand has an SD of about 6 bb, so a
   decisive bot test needs about 15k deals.
   - Option 1: turn it on for the theory-floor argument after one long run.
   - Option 2: wait for human hands.
   - Possible improvements: k4-style continuation leaves for 2-live sub-pots, a belief update from the multiway solve
     (multiway pots now update beliefs only through the HUD tracker), and more hands per list for N=4.
3. **Limped pots** are where loose, human-like tables differ most from the chart world.
   - The fixes so far are a correction (SB completes) and a simple, measured tightening.
   - A proper fix is to solve limped trees. One option is a 6-max 20bb preflop MCCFR with limp options for every seat, so
     that iso / over-limp / BB-raise ranges come from equilibrium instead of the dead-money mapping.
   - The thresholds (0.3 / live opponents) were not tuned. Try 0.2 and 0.45 on new seeds.
4. **BB in limped pots postflop** is still the weakest seat-baseline cell after the preflop fix: -0.37 ± 0.67 bb/hand when
   both saw the flop. Rerun `ov_seatdiff.py` on the new defaults to see what is left.
5. **Advanced-tier gap.** Against Advanced, nothing in this workstream changes play: it never limps, and multiway pots are
   rare. The +5 n.s. there is a HU-postflop / steal question, not a multiway one. The seat-baseline tool is the right way to
   find it: run it vs Advanced with 3k+ deals.
