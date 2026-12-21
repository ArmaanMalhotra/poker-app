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

## 00:20-01:50 results of round 2 so far (agent paused ~00:20-01:52 by the usage limit; benches kept running)
- LBR HU 20bb hum=1, V1 on - off: **+5.50 +- 13.29** (1000 deals, 320 changed): LBR does not win more vs V1 (on +7.2, off +1.7 for Elite).
- **hhq (held-out), V1 on - off: -0.22 +- 1.47** (3000 deals, 338 changed). No gain. Bot rates vs Elite (off): flop HU fold .475
  raise .12, turn .41, river .48.
- fcal (hhq): Elite's predicted vs actual fold. Close at flop 0.33 (.25/.29), 0.75 (.48/.43) and flop jam (.71/.71). Big
  misses where V1 does little: turn pot-size bets b3 pred .53 vs act .75, river b3 pred .62 vs act .90, river jam .76/.90;
  and facing Elite's raises the bots fold far less than predicted (baseline pot-odds rule = a bot artefact, not targeted).
  V1 cuts the mean |pred-act| only .140 -> .120.
- Decision: V1 (full pros table) shows no held-out gain; stop its remaining safety runs (killed queue r2b after the
  running pros pair). New candidate **V2 = tab 'big'**: only the cross-pool over-fold to bets >= pot on turn/river
  (turn b3/b4 +0.40, river b3/b4 +0.30 log-odds; pros 61-75%, HandHQ regs 68-74%, HandHQ low 70-77%, GG 2026 68-73%
  vs Pluribus 56-65%; user 3/3 folds to postflop jams). Caveat: chosen with cross-pool agreement, so hhq/low are not
  fully held out for V2; sticky (station-lite, folds ~40% to big bets) is the stress test.
- Bench option: popBench now splits on ';' or '/' (queue-safe), plus tab=<name>.
- Round 3 queued (chained so I never run > 3 jsc): r3a (P=1, after low_on): hhq_big, lbr_big, sticky off/big, ref_off;
  r3b (P=2, after the pros pair): low_big, pros_big, adv off/big, ref_big. V2 on arms pair with r2 off arms (same seeds).
- 02:14 **low (held-out), V1 on - off: +0.72 +- 1.37** (3000 deals, 309 changed). Pooled held-out V1 (hhq + low):
  **+0.25 +- 1.00** (6000 deals). fcal (low): V1 makes Elite bet pot-size on the turn more (208 -> 296 times) and the bot
  still folds 76% there (pred .54); other cells barely move. V1 stays OFF.
- 02:25 **pros (fit pool), V1 on - off: +1.04 +- 1.59** (2000 deals, 187 changed). Even the fit pool shows no
  significant gain. All three pools pooled: about +0.5, every CI includes 0.
- Mechanism check (scratch lockchk.js, direct solver): with pq the root strategy changes (e.g. turn jam 0.14 -> 0.30 of
  Elite's range on Qh Jh 4c 8s) but the opponent's post-lock fold frequency at the child barely moves (.57 -> .58),
  because the lock is relative (logit(f) + lor on the opponent's current strategy) and the unlocked opponent re-adapts
  to Elite's new strategy inside the solve. So the realised exploit is small by construction (RNR-like); that is also
  why fcal "pred" hardly moves. Not a bug; it is the epsilon-safe design inherited from p3's fq locks.
- 02:40 New option **pop.abs** (V3): absolute population fold rates; at those nodes the opponent's fold frequency moves
  aw = w x fade of the way in log-odds toward the rate, upward only (solver pq.abs/pq.aw). Table 'big': bets >= pot,
  turn 65%, river 72%. Direct solver check (aw .85): Elite's turn jam share 0.14 -> 0.53 on Qh Jh 4c 8s, river jam
  0.04 -> 0.30 on Ks 7d 2c 9h 4s; much stronger than the relative locks. V3 tested at w = 0.5 (the epsilon version).
- Cancelled the rest of r3 (V2 safety runs) - they only matter if V2 shows a gain; V2 hhq/low/pros on-arms still running.
- Round 4 queued (3 chains, one slot each, starting as each running job ends): V3 w=.5 on hhq / low (pair with r2 offs),
  LBR (pairs with lbr_off), sticky off/on, Advanced off/on, elite-ref off/on.
- 02:50 **pros, V2 'big' on - off: -0.35 +- 1.14** (2000 deals, 105 changed). Elite bets pot-size on the turn far more
  (124 -> 216) but the bot then folds a little less there (.65 -> .62; it folds a fixed share of its own range, which the
  extra bets don't change), so nothing is gained.
- Queue fix: macOS xargs -I has a 255-byte replacement limit, which silently killed the r4c chain (LBR V3); now
  `xargs -L 1 sim/bench/pop_job.sh`. lbr_v3 started 02:53.
- 02:56 **hhq, V2 'big' on - off: -0.38 +- 1.01** (3000 deals, 157 changed). Turn pot-size bets 206 -> 342, the bot's
  fold there .75 -> .67 (Elite now bets in spots where the bot's range is stronger). V2 null on the fit and the first
  held-out pool; V2 stays OFF.
- 03:05 **low, V2 'big' on - off: +0.88 +- 0.93** (3000 deals, 154 changed). V2 pooled over pros + hhq + low:
  **+0.10 +- 0.59** (8000 deals). V2 is a clean null (tight CI around 0). OFF.
- 03:38 **hhq, V3 (abs 'big', w=.5) on - off: -0.71 +- 1.14** (3000 deals, 182 changed). Same pattern as V2: Elite
  bets >= pot on the turn 206 -> 351 times, the bot's fold there drops .75 -> .67, river .90 -> .74. Null.
- 03:40 CI list (jsc, 16 tests) all pass; new sim/test_pop.js passes (pop off by default; on: locks only solves vs the
  isHuman seat, none at a bot-only table; zero pq table bit-identical; abs table changes the root strategy).
  Not added to sim/ci.sh (shared one-liner; avoid merge conflicts) - run by hand.
- Queued round 5 after r4a/r4b: V3 w=.5 on pros (fit pool), V3 at w=1 on hhq (does more strength help?).
- 03:49 **low, V3 w=.5 on - off: +0.78 +- 1.03** (3000 deals, 161 changed); the low bot keeps folding .76 to turn pot bets
  even as Elite bets them 208 -> 362 times. Held-out V3 pooled (hhq + low): **+0.03 +- 0.77** (6000 deals).
  Note: the low pool is slightly positive under all three variants (+0.72 / +0.88 / +0.78, all n.s., same off arm).
- 04:02 **LBR HU 20bb hum=1, V3 w=.5 on - off: -0.51 +- 8.39** (1000 deals, 105 changed; Elite +1.2 on vs +1.7 off).
  No sign that LBR gains against V3.
- 04:06 **sticky (stress), V3 w=.5 on - off: +0.08 +- 1.94** (1000 deals, 63 changed). Elite bets turn pot-size 50 -> 107
  times; the station-lite folds .44 there (pred .51), and the extra bets break even. Off-arm level: Elite +8.9.

## 04:52 pros V3 (abs=big, w=0.5) vs r2_pros_off
- paired +0.73 +- 1.22 bb/100 (2000 deals, 102 changed). This is the fit pool, so it is not a held-out test; CI includes 0.
- fcal: V3 sends more turn bets >= pot (2|3 n 124 -> 217), and the bots fold 0.61 vs 0.65 in off. Same pattern as hhq/low: the extra bets get folded to less often.

## 05:03 guard rails for V3 (abs=big, w=0.5)
- Advanced (hum=1), seed 3005: paired +0.61 +- 1.31 (1000 deals, 34 changed). Off level +8.46, on +9.08. No loss.
- elite-ref (hum=1), seed 3006: paired +2.30 +- 3.73 (400 deals, 36 changed). No loss, but the CI is wide.
- fcal vs Advanced: same under-prediction at turn >= pot (pred .56, act .75) and river (pred .54-.62, act 1.00).
- Started r6: a second elite-ref pair on seed 3007 (V3 then off, one process in sequence) to tighten the ref CI. ETA ~06:50.

## 05:33 V3 at w=1 on h:low: first CI that excludes 0
- r5_low_v3w1 vs r2_low_off (seed 3003): paired **+1.85 +- 1.29** bb/100 (3000 deals, 311 changed). Levels: off +6.02, on +7.87.
- fcal: Elite bets >= pot on the turn 537 times vs 208 (off), and the bot still folds .77 (same as off). At w=0.5 the extra bets ran into lower fold rates; at w=1 they do not.
- Caveats: this is the 4th variant tried on the low pool (V1, V2, V3 w.5, V3 w1), and w=1 was picked after seeing w=.5, so it is not a clean confirmatory test. The bot folds a fixed quantile of its own range, regardless of how often Elite bets, which favours this exploit.
- Decision: run a confirmation and the w=1 guard rails before 07:15:
  - r7c: a fresh low replicate on a new seed (3013, 2000 deals, off then w1);
  - r7b: Advanced w1 (seed 3005, pairs with r4_adv_off), then elite-ref w1 (seed 3006, pairs with r4_ref_off);
  - r7a: LBR w1 (pairs with lbr_off).
- Stopped the r6 queue after r6_ref_v3 (killed only its xargs; the running job continues), because the w=.5 ref pair is no longer the candidate. r6_ref_v3 will still be paired... it has no off arm, so it is left unpaired.
- Flag stays OFF unless the replicate and guard rails all pass.
- 05:36 correction: killed the unpaired r6_ref_v3 (my PIDs only) and started r7c right away instead of waiting for it.

## 05:38 V3 w=1 on h:hhq
- r5_hhq_v3w1 vs r2_hhq_off (seed 3002): paired -0.37 +- 1.41 (3000 deals, 310 changed).
- fcal: turn >= pot bets 206 -> 539, but the hhq bot's fold rate there drops .75 -> .68; river >= pot .90 -> .78. The hhq pool is the size-sensitive one, and its fold share falls as Elite's big-bet range widens (the extra spots reach it with stronger bot ranges).
- Held-out pooled at w=1 (hhq + low): +0.74 +- 0.95 (6000). Not significant. So the low result does not generalise to hhq; the ship rule's held-out gain is not met by the pooled test. Keep running the low replicate and guard rails to finish the picture.

## 05:51 Advanced, V3 w=1
- r7_adv_v3w1 vs r4_adv_off (seed 3005): paired **+2.27 +- 1.58** (1000 deals, 75 changed). Off +8.46, on +10.74. A gain, not a loss: the Advanced bot over-folds to big turn/river bets too (fcal: pred .56, act .75-1.00).

## 06:34 low replicate at w=1 (new seed 3013, 2000 deals)
- r7_low_v3w1 vs r7_low_off: paired +0.81 +- 1.59 (217 changed). Same sign, CI includes 0. Turn >= pot bets 158 -> 383, bot fold .72 both.
- low pooled (seeds 3003 + 3013): +1.43 +- 1.00 (5000). Includes the seed that prompted the test, so read it as suggestive.
- All held-out at w=1 (low x2 + hhq): +0.75 +- 0.82 (8000). Not significant.
- Verdict: V3 w=1 is the best candidate (positive on low, Advanced +2.27), but it fails the held-out gain test on the pooled held-out set and is negative-ish on hhq. Flag stays OFF.

## 06:36 elite-ref, V3 w=1; CI re-run
- r7_ref_v3w1 vs r4_ref_off (seed 3006): paired +5.36 +- 4.26 (400 deals, 49 changed). No loss. The gain is surprising against an equilibrium-like opponent (its turn fold to >= pot is .51-.57, close to Elite's prediction), and it rests on 49 changed deals, so read it as noise until replicated.
- CI list (16 tests) + test_pop re-run under jsc at 06:33: all bad=0. No engine/AI code changed since the 03:40 run.

## 06:49 LBR, V3 w=1 (last run)
- lbr_v3w1 vs lbr_off (HU 20bb, fcpa): paired -1.94 +- 11.38 (1000 deals, 179 changed). Elite vs LBR: on -0.27, off +1.67 bb/100. Not significantly worse; the CI is wide.
- All my benches are finished; nothing of mine is running. No new experiments after this (the 07:15 cut-off).
- Final: every flag OFF. V3 w=1 is the candidate for the next round (see pop.md section 4).
