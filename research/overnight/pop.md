# H4-lite: a bounded population exploit against the human seat (overnight 2026-12-20/21, branch ov-pop)

**Bottom line.** I built the whole pipeline: a human-seat flag, human-model bots fitted to three real pools, a
population lock in Elite's solver (three variants), and new bench tooling. None of the three variants showed a
significant gain against the human-model bots. That includes the pool the offsets were fitted on, and two held-out
pools. Every paired CI includes 0, and the pooled estimates are within about ±1 bb/100 of zero. Nothing was lost
either: LBR, Advanced, elite-ref and the station-lite stress bot show no significant cost. **Every flag ships OFF.**
With the flag off, shipped behaviour is bit-identical to main.

The live log, with every command and decision, is `research/overnight/pop-log.md`. The agent was paused by the usage
limit from about 00:20 to 01:52; the benches kept running.

## 1. What was built

1. **How Elite knows the human seat.** `state.seats[s].isHuman` is already in every Elite seat view: engine.js
   sets it for the app's player seat, and `Game.seatView` copies the state. It is the public "You" label, so no new
   information is exposed. test_stage1's rule that no `humanSeat` index appears in the view still holds. Only the new
   layer reads the flag; bots are never targeted. In the bench, `dup.js hum=1` flags every opponent seat.
2. **Human-model bots** (`sim/bench/humanbots.js`, `opp=h:<pool>`).
   - Base: the scripted baseline regular (preflop by percentile, postflop betting by equity).
   - Facing a single postflop bet, it folds the weakest *f* and raises the strongest *r* of the hands that reach the
     spot. Rates come from the pool's measured raw data, per street × bet-size bucket × HU/MW, with an SPR ≤ 5
     correction.
   - The e-cuts come from per-pool, per-cell calibration quantiles (`humanbots_cal.py` → `humanbots_cal.json`,
     iterated once on Elite runs).
   - Pools:
     - **pros**: the H2 Pluribus pros. This is the FIT pool: the offsets are derived from it.
     - **hhq**: HandHQ 2009 600/1000NL regs. HELD-OUT; raises a lot, size-sensitive.
     - **low**: HandHQ 2009 25/50NL. HELD-OUT; sticky on turn and river, folds 75% to overbets.
     - **sticky**: a synthetic station-lite, used as a stress test.
   - Achieved rates against Elite are within about 5–10 pp of target in the big cells (`humanbots_freq.py`).
3. **CONFIG.pop** (js/ai/elite.js, its own commented block) plus solver lock `pq` (js/ai/solver.js; `locked()`
   now wraps the old body, renamed `locked0`).
   - Scope: heads-up postflop decision solves against the human seat.
   - Effect: the opponent's fold frequency facing a single bet is moved per street × size bucket.
   - Scaling: × `w` (the ε knob).
   - Fade: × nK/(nK + bets faced in Elite's own HUD), nK = 30, so per-player evidence takes over.
   - Variants:
     - **V1** `fq` (default table): relative log-odds offsets = pros vs Pluribus, strength-adjusted per size cell,
       plus each street's SPR ≤ 5 correction. Values: flop [.335, .02, −.205, 0, 0], turn [.185, .255, −.11, .40, .40],
       river [.32, .55, .40, .17, .17].
     - **V2** `tab=big`: relative offsets only for bets ≥ pot on turn and river (+.40 / +.30). This is the one
       over-fold every pool agrees on: pros 61–75%, HandHQ regs 68–74%, HandHQ low 70–77%, GG 2026 68–73%, against
       Pluribus 56–65%. The user also folded 3/3 to postflop jams.
     - **V3** `abs=big`: absolute rates (turn 65%, river 72% for bets ≥ pot). The fold frequency moves w of the way
       toward them in log-odds, upward only. Tested at w = 0.5.
   - `rm` (raise multiplier for the pros' under-raising) is implemented but was not tested.
   - Bench override: `tgtconf=popBench:on=1/tab=big/abs=big/w=0.5`.
4. **Tooling.**
   - `dup.js fcal=1`: Elite's predicted versus the actual opponent fold after each HU postflop bet.
   - `sim/bench/pop_pair.py`: paired deal-by-deal difference.
   - `pop_fcal.py`, `humanbots_freq.py`, `pop_run.sh`, `pop_queue.sh`, `pop_job.sh`.
   - `sim/test_pop.js`: off by default; on, it locks only solves against the isHuman seat, and none at a bot-only
     table; a zero table is bit-identical. It is not added to ci.sh, to avoid a merge conflict; run it by hand.
   - The user's 190 logged hands (aggregates only): VPIP 36%, PFR 25%, folded 9/13 facing flop bets, raised 0/13,
     folded 3/3 to postflop jams. It is the same direction as the pros (over-folding, passive).

## 2. Results

6-max 20bb duplicate, det=1, caps=0.35, rs=1, perdeal=1, hum=1, hands=20 per session. Paired on − off on the same
seeds, Elite bb/100, 95% CI over deals. "Changed" = deals where any decision differed.

| Opponent (role) | V1 full pros table | V2 big bets, relative | V3 big bets, absolute w=.5 |
|---|---|---|---|
| h:pros (fit) | +1.04 ± 1.59 (2000; pilot +2.17 ± 3.25 / 600) | −0.35 ± 1.14 (2000) | +0.73 ± 1.22 (2000) |
| h:hhq (held-out) | −0.22 ± 1.47 (3000) | −0.38 ± 1.01 (3000) | −0.71 ± 1.14 (3000) |
| h:low (held-out) | +0.72 ± 1.37 (3000) | +0.88 ± 0.93 (3000) | +0.78 ± 1.03 (3000) |
| held-out pooled | +0.25 ± 1.00 (6000) | +0.25 (hhq+low) / all three +0.10 ± 0.59 (8000) | +0.03 ± 0.77 (6000) |
| h:sticky (stress) | — | — | +0.08 ± 1.94 (1000) |
| Advanced (hum=1) | — | — | +0.61 ± 1.31 (1000) |
| elite-ref (hum=1) | — | — | +2.30 ± 3.73 (400; seed 3006) |
| LBR fcpa, HU 20bb (hum=1) | +5.5 ± 13.3 (1000) | — | −0.5 ± 8.4 (1000) |
| V3 at w=1: h:low / h:hhq / pooled | | | +1.85 ± 1.29 (3000) / −0.37 ± 1.41 (3000) / +0.74 ± 0.95 (6000) |

Elite's level against the off arms (dup + AIVAT): pros +1.2, hhq +4.0, low +6.0, sticky +8.9.

**Why nothing moves (fcal).**
- Elite's predicted folds are close to the bots' real folds at its flop sizes:
  - 0.33 pot: predicted .25, actual .29;
  - 0.75 pot: predicted .48, actual .43;
  - flop jam: predicted .71, actual .71.
- They are far too low for big turn and river bets, in every pool:
  - pot-size turn bets: predicted .53, actual .65–.77;
  - river bets ≥ pot: predicted .62, actual .90.
- V2 and V3 target exactly that. Elite then bets ≥ pot on the turn 60–75% more often (e.g. hhq 206 → 351 times).
  But in the extra spots the bots hold stronger ranges and fold less (hhq turn .75 → .67, river .90 → .74), so the
  money stays flat.
- The relative locks (V1, V2) are weak by construction. The lock is logit(f) + offset on the opponent's current
  strategy, and the unlocked opponent re-adapts inside the solve. In a direct solver check, the post-lock fold rate
  hardly moved, although Elite's root strategy did change (`pop-log.md`, 02:25).
- In short: a population-level fold-rate prior, applied as a lock in Elite's own solve, does not convert into money
  against opponents whose folding comes from a fixed share of their own range. The edge such players give is
  already mostly collected by the equilibrium strategy.

## 3. Flags (all OFF) and why
- `CONFIG.pop.on = false`: no variant passes the ship rule's first condition (a gain whose CI excludes 0 against the
  human-like held-out pools). The safety conditions look fine (see the table), so it is safe to keep the code. It
  changes nothing while off; test_pop checks bit-identity at the solver level.
- `pop.rm` is untested and stays 1 (off).
- No other CONFIG was touched. The shared-file edits are one commented CONFIG block plus `popPlan` in elite.js, three
  lines in `solveFor`, the `locked` → `locked0` wrapper in solver.js, and opt-in options in dup.js (`h:` bots,
  `hum=1`, `fcal=1`).

## 4. What to do next
1. **Get real human data before more population work.** The bots are the weak link: they fold a fixed share of
   whatever range reaches a spot. Real humans may react to Elite's frequency changes differently, in either
   direction. The ≥ 3k human hands at 20bb that H2 §4 asks for remain the gate. Re-run `fcal` on real human hands
   (the log format has everything needed).
2. **Big-bet over-folding is the one robust signal**: in every pool and in the user's own hands, Elite
   under-predicts folds to turn/river bets ≥ pot by 15–30 pp. Next, try it as a *belief* change (the human's
   continuing range after facing a big bet is stronger than Elite thinks) or as an H5 per-player read, rather than a
   population lock. Test it with V3 at w=1 (row above) and against real users.
3. **Bench gaps.**
   - `h:` bots facing a raise use the baseline pot-odds rule, which calls far too much (they fold 10–20% to Elite's
     raises, against a predicted 45%). Give them a pool-fitted facing-raise model.
   - Add a mixed line-up option (1 human-model bot + 4 Elite) to mirror the app table.
4. **If population work resumes:** multiway over-folding (X8/X9) is the most universal deviation, but it needs a lock
   in `Solver3` / the 4+-way path (coordinate with the ov-multi branch).

Branch head: see the final commit.
