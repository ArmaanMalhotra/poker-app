# Phase 2 gates: quick-20261124-0101

Provenance: `MODE=quick SEED=101 DEPTH=20 CAPS=0.35 PROCS=3 NOEXP=econf=noExploit:true EXTRA=`

Elite bb/100 (positive = Elite wins), dup + AIVAT-lite, 95% CI over deals. "deals" = distinct deal sequences x sessions; Elite hands = table hands (every deal is replayed in every seat). n.s. = CI includes 0.

## Gate 1: Elite beats every weak-human bot and tier (HU and 6-max)

| table | opponent | session hands | sessions | Elite hands | dup + AIVAT | raw dup | result | hands/s |
|---|---|---|---|---|---|---|---|---|
| HU | advanced | 400 | 1 | 800 | **+24.1 ± 12.9** | +30.1 ± 24.6 | win | 4.8 |
| HU | beginner | 400 | 1 | 800 | **+13.2 ± 22.9** | +14.9 ± 35.2 | n.s. | 2.0 |
| HU | intermediate | 400 | 1 | 800 | **+27.0 ± 18.6** | +39.0 ± 35.6 | win | 4.8 |
| HU | s:stabber | 400 | 1 | 800 | **-21.6 ± 23.7** | -36.4 ± 33.0 | n.s. | 1.4 |
| HU | s:tilter | 400 | 1 | 800 | **+2.2 ± 19.7** | -4.3 ± 31.6 | n.s. | 2.8 |
| 6-max | advanced | 300 | 1 | 1800 | **+5.0 ± 8.0** | +1.6 ± 15.0 | n.s. | 9.9 |
| 6-max | beginner | 300 | 1 | 1800 | **+47.9 ± 18.5** | +41.6 ± 39.6 | win | 16.2 |
| 6-max | intermediate | 300 | 1 | 1800 | **+14.1 ± 10.9** | +19.2 ± 21.1 | win | 10.8 |
| 6-max | s:baseline | 300 | 1 | 1800 | **+4.5 ± 11.1** | +5.0 ± 18.5 | n.s. | 8.2 |
| 6-max | s:maniac | 300 | 1 | 1800 | **+8.7 ± 13.3** | +20.5 ± 28.6 | n.s. | 19.4 |
| 6-max | s:nit | 300 | 1 | 1800 | **+13.4 ± 9.7** | +21.7 ± 15.7 | win | 7.6 |
| 6-max | s:stabber | 300 | 1 | 1800 | **+16.3 ± 15.8** | +1.4 ± 28.8 | win | 12.7 |
| 6-max | s:station | 300 | 1 | 1800 | **+56.0 ± 18.9** | +64.8 ± 33.6 | win | 9.5 |
| 6-max | s:tilter | 300 | 1 | 1800 | **+8.1 ± 11.1** | +7.8 ± 19.0 | n.s. | 8.0 |

Gate 1: FAIL (7/14 significant wins); not significant/losing: HU beginner (n.s.), HU s:stabber (n.s.), HU s:tilter (n.s.), 6-max advanced (n.s.), 6-max s:baseline (n.s.), 6-max s:maniac (n.s.), 6-max s:tilter (n.s.)

## Gate 2: exploitation value (on − off, paired on the same deals)

| table | opponent | on | off (noExploit) | on − off (paired) | result | gain over control (on − off, minus the same for s:baseline) |
|---|---|---|---|---|---|---|
| HU | s:counter | +38.8 ± 22.4 | +21.6 ± 22.9 | **+17.2 ± 23.7** | n.s. | — |
| HU | s:stabber | -21.6 ± 23.7 | +12.4 ± 23.3 | **-34.0 ± 26.9** | LOSS | — |
| 6-max | s:stabber | +16.3 ± 15.8 | +21.7 ± 17.9 | **-5.3 ± 12.5** | n.s. | — |
| 6-max | s:tilter | +8.1 ± 11.1 | +10.2 ± 11.2 | **-2.1 ± 11.0** | n.s. | — |

## Gate 3: exploitation speed (learning curve within a session)

bb/100 per hand-index bucket (dup + AIVAT, mean over sessions); "gain" rows are on − off per deal. Hands to 80% = first bucket where the 3-bucket moving average reaches 80% of the long-run (second-half) rate; — = long-run rate not significantly > 0. p10–p90 by session bootstrap when there are ≥ 3 sessions.

| table | opponent | curve | long-run bb/100 | hands to 80% | p10–p90 | buckets (bb/100, bucket = B hands) |
|---|---|---|---|---|---|---|
| HU | advanced | on | +28.9 ± 17.5 | 200 | — | B=50: +37 +3 +2 +35 +41 +15 +27 +32 |
| HU | beginner | on | -5.9 ± 29.3 | — | — | B=50: +44 +34 +6 +45 -8 -28 -19 +32 |
| HU | eq | on | -13.7 ± 27.1 | — | — | B=50: +24 -13 -10 -18 |
| HU | intermediate | on | +15.4 ± 26.8 | — | — | B=50: -12 +64 +44 +58 -9 +25 +24 +21 |
| HU | s:counter | on | +24.8 ± 24.2 | 50 | — | B=50: +89 +21 +11 +97 +45 +120 -21 +12 -5 +17 |
| HU | s:counter | gain | +5.5 ± 29.8 | — | — | B=50: +110 +19 +1 -17 +32 +93 -3 -27 -19 -17 |
| HU | s:stabber | on | -5.5 ± 30.1 | — | — | B=50: -86 -39 -57 +30 -11 -53 -3 +45 |
| HU | s:stabber | gain | -26.0 ± 33.8 | — | — | B=50: -76 -36 -61 +5 +34 -84 -41 -13 |
| HU | s:tilter | on | -5.2 ± 26.8 | — | — | B=50: +11 +45 -47 +29 -26 +8 +15 -19 |
| 6-max | advanced | on | +6.2 ± 12.1 | — | — | B=60: -8 +17 -1 +21 -5 |
| 6-max | beginner | on | +51.5 ± 28.5 | 120 | — | B=60: +40 +34 +68 +54 +43 |
| 6-max | intermediate | on | +16.0 ± 16.7 | — | — | B=60: +5 +18 +13 +24 +11 |
| 6-max | s:baseline | on | +11.1 ± 17.1 | — | — | B=60: -4 -9 +14 +5 +16 |
| 6-max | s:maniac | on | +2.1 ± 18.4 | — | — | B=60: +14 +20 +8 +11 -9 |
| 6-max | s:nit | on | +17.7 ± 13.3 | 240 | — | B=60: +9 +1 +18 +8 +30 |
| 6-max | s:stabber | on | +21.2 ± 23.5 | — | — | B=60: -12 +12 +33 +41 +7 |
| 6-max | s:stabber | gain | -4.5 ± 19.2 | — | — | B=60: -13 -5 +6 +5 -19 |
| 6-max | s:station | on | +53.1 ± 27.7 | 60 | — | B=60: +63 +57 +32 +102 +26 |
| 6-max | s:tilter | on | +9.7 ± 15.9 | — | — | B=60: +3 +1 +14 +23 -0 |
| 6-max | s:tilter | gain | +1.0 ± 17.2 | — | — | B=60: -19 +5 -4 +20 -13 |

## Gate 4: safety

| check | Elite bb/100 | result |
|---|---|---|
| (a) counter-exploiter, whole session | +38.8 ± 22.4 | PASS |
| (a) counter-exploiter, hands ≥ 300 (after its switch) | +0.9 ± 18.3 | PASS |
| (a) counter, exploitation on − off (paired), whole / after switch | +17.2 ± 23.7 / -16.4 ± 25.2 | n.s. |
| (a) counter's modes (hands acted in) | bluff 30, probe 309, station 517 | |
| (b) LBR fcpa+j vs Elite, exploitation on | +6.3 ± 32.7 | PASS |
| (c) Elite vs equilibrium-only Elite (noExploit opponent) | -4.1 ± 21.4 | WARN (n.s. negative) |

## Gate 5: tilt detection (Elite's per-opponent tilt estimate before each hand vs the tilter's true state)

| table | exploit | tilted share | source | AUC | precision / recall @ thresholds | Elite bb/100 in tilt hands | not tilted |
|---|---|---|---|---|---|---|---|
| HU | on | 16.5% (800 opp-hands) | om.cp.score | 0.834 | 0.15: 0.304 / 0.992; 0.25: 0.319 / 0.992; 0.4: 0.331 / 0.939 | -23.7 ± 70.6 | +7.3 ± 25.5 |
| | | | prof.tilt | 0.807 | 0.15: 0.343 / 0.841; 0.25: 0.376 / 0.795; 0.4: 0.438 / 0.75 | | |
| 6-max | on | 10.2% (9000 opp-hands) | om.cp.score | 0.788 | 0.15: 0.192 / 0.87; 0.25: 0.21 / 0.85; 0.4: 0.23 / 0.809 | +3.3 ± 21.1 | +11.7 ± 17.1 |
| | | | prof.tilt | 0.812 | 0.15: 0.283 / 0.772; 0.25: 0.321 / 0.714; 0.4: 0.383 / 0.604 | | |
| 6-max | off | 9.8% (9000 opp-hands) | prof.tilt | 0.806 | 0.15: 0.272 / 0.753; 0.25: 0.312 / 0.703; 0.4: 0.39 / 0.613 | +10.6 ± 23.0 | +10.0 ± 16.3 |

(In-tilt earnings are per Elite seat-hand with AIVAT, not duplicate-paired: the tilt state differs between replays.)

## Elite diagnostics logged (P.EliteDiag / decision meta, target decisions)

- `D.p2[].budgetBB`: 10233 values over 17 jobs; e.g. hu_advanced: mean 0.2354
- `D.p2[].conf`: 10233 values over 17 jobs; e.g. hu_advanced: mean 0
- `D.p2[].giftsBB`: 10233 values over 17 jobs; e.g. hu_advanced: mean 0
- `D.p2[].leaks`: 746 values over 17 jobs; e.g. hu_advanced: [] 8
- `D.p2[].leaks.top`: 9487 values over 17 jobs; e.g. hu_advanced: 1Lo|x0:call 377, 1Co|x0:call 14, 1Co|x0:b>1.6 9, 1Li|x0:call 9, 1Ai|x0:call 2
- `D.p2[].opp`: 10233 values over 17 jobs; e.g. hu_advanced: mean 0.5095
- `D.p2[].pg`: 10233 values over 17 jobs; e.g. hu_advanced: mean 0
- `D.p2[].plan`: 10233 values over 17 jobs; e.g. hu_advanced: [] 422
- `D.p2[].spentBB`: 10233 values over 17 jobs; e.g. hu_advanced: mean 0
- `D.p2[].street`: 10233 values over 17 jobs; e.g. hu_advanced: mean 1.5
- `D.p2[].tilt`: 10233 values over 17 jobs; e.g. hu_advanced: mean 0.273
- `D.p2[].tiltDir`: 10233 values over 17 jobs; e.g. hu_advanced: mean 0.0155

Total: 21 jobs, 27400 table hands, 1.6 process-hours (4.71 hands/s per process; wall-clock, so it includes any machine sleep).
