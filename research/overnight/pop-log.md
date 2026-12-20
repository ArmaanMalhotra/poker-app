# ov-pop overnight log (H4-lite: bounded population exploit vs the human seat, 6-max 20bb)

Running log, appended after every experiment. Final report: research/overnight/pop.md.
Conventions: jsc dup.js, n=6 depth=20 det=1 caps=0.35 rs=1 perdeal=1 unless stated. Paired = same seed, deal-by-deal
difference of perDealAivat (on - off), bb/100 with 95% CI over deals (sim/bench/pop_pair.py).

## 2026-12-20 22:57 start
- Merged `h2-deviations` (2ad3a37) into ov-pop.
- How Elite knows the human seat: `state.seats[s].isHuman` is already in every seat view (engine.js newGame sets it
  for game.humanSeat; Game.seatView shallow-copies state). It is the public "You" label, so no new information is
  exposed; test_stage1's "no humanSeat in the view" rule is untouched. Bench: dup.js `hum=1` sets it on every
  opponent seat (the bench has no real human; humanSeat = -1).
- User's own 190 logged hands (5-max tourney, aggregates only): VPIP 36%, PFR 25%, folds 9/13 facing flop bets,
  raised 0/13 facing flop bets, folded 3/3 to postflop jams, own flop bets ~1.05 pot. Tiny sample, but same direction
  as the H2 pros (over-folding, under-raising), not a calling station.

## Human-model bots (sim/bench/humanbots.js, opp=h:<pool>)
- Scripted 'baseline' regular + a frequency model when facing a single postflop bet: fold the weakest f, raise the
  strongest r of the hands reaching the spot, per (street, size bucket, HU/MW), from the pool's measured raw rates;
  e-cuts from calibration quantiles (sim/bench/humanbots_cal.py -> sim/bench/humanbots_cal.json).
- Pools: pros (H2 Pluribus pros; FIT pool), hhq (HandHQ 2009 600/1000NL regs; held-out), low (HandHQ 2009 25/50NL;
  held-out, sticky turn/river, size-sensitive), sticky (synthetic station-lite stress test).
- Calibration 1: target=advanced table, h:pros sopt=cal:1 (baseline responses, logging e), 10k deals ->
  per-street pooled quantiles. Check vs Advanced (4k deals each): achieved flop HU fold pros .44 (target ~.40-.42),
  hhq .475, low .568, sticky .283; turn pros .38, hhq .47, low .46, sticky .26; river pros .47, hhq .41, low .36,
  sticky .22. River small-bet cells under-fold (pooled quantile vs that cell's stronger range); re-calibrating with
  Elite as the bettor next.

## Elite side (CONFIG.pop, default off)
- js/ai/elite.js: CONFIG.pop block + popPlan(); solveFor adds spec.lock.pq when the opponent seat isHuman.
- js/ai/solver.js: lock.pq applied after the other locks (locked() wraps the old body, renamed locked0) via fqLocked.
- Offsets fq (log-odds, pros vs Pluribus, strength-adjusted per size cell + street SPR<=5 correction):
  flop [.335, .02, -.205, 0, 0], turn [.185, .255, -.11, .40, .40], river [.32, .55, .40, .17, .17];
  x w, fading with nK/(nK + n faced bets), nK = 30.
- Smoke test (20 deals): pop applied in 24 decision solves, decisions change only in those hands.

## 23:15-23:35 pilot (600 deals, seeds 1001 pros / 1002 hhq; `sim/bench/pop_run.sh`, on = tgtconf=popBench:on=1, w=1, sets=all)
- Bot frequencies vs Elite (off arm, HU facing a single bet, all sizes): pros flop fold .41 raise .06, turn .32, river .43;
  hhq flop .47 raise .15, turn .50, river .43 raise .10. Elite's flop bets seen are mostly 0.75 pot and jams (0.33 rare).
- pros (fit pool): on - off **+2.17 +- 3.25** bb/100 (600 deals, 73 deals changed). Elite vs the off arm only +1.3.
- Added (not yet tested) pop.rm: raise-share multiplier at nb=1 nodes (pros' under-raising, X6/X7); off by default (rm 1).
- Started LBR HU 20bb hum=1 on/off (seed 2001, 1000 deals each, ~1h).
- hhq (held-out) pilot: on - off **-1.12 +- 3.47** (600 deals, 64 changed). Both pilots are noise-level: |effect| <~ 3.
- Calibration check vs Elite showed per-cell misses up to ~10pp (e.g. pros bot vs Elite's 0.75 flop c-bet folded 38%
  vs target 48%; river 1/3-pot 29% vs 49%), because the street-pooled e-quantiles ignore the line. -> CAL v2: per-pool,
  per-cell quantiles from the pilots' own Elite runs (+300-deal low/sticky runs c2_*), street-pooled fallback.
  The pilot used CAL v1, so it is not pooled with later runs.
- New diagnostic dup.js fcal=1: after each HU postflop bet of the target from a solve, the solve's predicted opponent
  fold frequency at that node (after its own locks) vs the actual fold. Lower-variance mechanism check than bb/100:
  does the population lock move Elite's predictions toward what these opponents really do?

## 23:45 round 2 (CAL v2, V1 = pop on, w=1, sets=all; fcal=1)
- queue r2a (1 slot while LBR runs): hhq 3000 deals on/off (seed 3002), low 3000 on/off (seed 3003)
- queue r2b (2 slots after LBR): pros 2000 (3001), advanced 1000 (3005), elite-ref 400 (3006), sticky 1000 (3004)
