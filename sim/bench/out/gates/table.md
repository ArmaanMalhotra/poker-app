# Phase 2 gates: baseline-959f9f3-quick

Provenance: `JSROOT=/private/tmp/claude-501/-Users-armaanmalhotra-astro205-claude/99f2618e-955d-455f-bf8c-fa92ca34af39/scratchpad/base959/js | MODE=quick SEED=101 DEPTH=20 CAPS=0.35 PROCS=3 NOEXP=econf=noExploit:true EXTRA=`

Elite bb/100 (positive = Elite wins), dup + AIVAT-lite, 95% CI over deals. "deals" = distinct deal sequences x sessions; Elite hands = table hands (every deal is replayed in every seat). n.s. = CI includes 0.

## Gate 1: Elite beats every weak-human bot and tier (HU and 6-max)

| table | opponent | session hands | sessions | Elite hands | dup + AIVAT | raw dup | result | hands/s |
|---|---|---|---|---|---|---|---|---|
| HU | advanced | 400 | 1 | 800 | **+20.0 ± 14.4** | +32.2 ± 25.9 | win | 2.7 |
| HU | beginner | 400 | 1 | 800 | **+35.8 ± 23.8** | +56.1 ± 36.5 | win | 0.7 |
| HU | intermediate | 400 | 1 | 800 | **+24.5 ± 17.9** | +28.1 ± 34.5 | win | 1.4 |
| HU | s:stabber | 400 | 1 | 800 | **-21.2 ± 24.9** | -44.0 ± 34.7 | n.s. | 0.6 |
| HU | s:tilter | 400 | 1 | 800 | **-5.5 ± 18.5** | -12.1 ± 28.5 | n.s. | 0.1 |
| 6-max | advanced | 300 | 1 | 1800 | **+2.6 ± 7.9** | +2.0 ± 15.4 | n.s. | 3.3 |
| 6-max | beginner | 300 | 1 | 1800 | **+34.5 ± 16.8** | +41.1 ± 33.9 | win | 7.7 |
| 6-max | intermediate | 300 | 1 | 1800 | **+8.8 ± 9.9** | +20.5 ± 20.7 | n.s. | 4.3 |
| 6-max | s:baseline | 300 | 1 | 1800 | **+1.7 ± 10.7** | +4.3 ± 17.6 | n.s. | 2.7 |
| 6-max | s:maniac | 300 | 1 | 1800 | **+7.7 ± 14.1** | +2.9 ± 27.6 | n.s. | 8.2 |
| 6-max | s:nit | 300 | 1 | 1800 | **+11.0 ± 9.4** | +17.6 ± 14.7 | win | 2.9 |
| 6-max | s:stabber | 300 | 1 | 1800 | **+13.2 ± 16.5** | +11.9 ± 29.2 | n.s. | 5.6 |
| 6-max | s:station | 300 | 1 | 1800 | **+52.9 ± 18.3** | +57.2 ± 33.3 | win | 4.1 |
| 6-max | s:tilter | 300 | 1 | 1800 | **+9.3 ± 10.6** | +12.2 ± 19.2 | n.s. | 2.5 |

Gate 1: FAIL (6/14 significant wins); not significant/losing: HU s:stabber (n.s.), HU s:tilter (n.s.), 6-max advanced (n.s.), 6-max intermediate (n.s.), 6-max s:baseline (n.s.), 6-max s:maniac (n.s.), 6-max s:stabber (n.s.), 6-max s:tilter (n.s.)

## Gate 2: exploitation value (on − off, paired on the same deals)

| table | opponent | on | off (noExploit) | on − off (paired) | result | gain over control (on − off, minus the same for s:baseline) |
|---|---|---|---|---|---|---|
| HU | s:counter | +21.4 ± 22.7 | +21.6 ± 22.9 | **-0.1 ± 24.1** | n.s. | — |
| HU | s:stabber | -21.2 ± 24.9 | +12.4 ± 23.3 | **-33.6 ± 26.3** | LOSS | — |
| 6-max | s:stabber | +13.2 ± 16.5 | +27.5 ± 17.8 | **-14.3 ± 11.1** | LOSS | — |
| 6-max | s:tilter | +9.3 ± 10.6 | +9.8 ± 12.0 | **-0.5 ± 11.5** | n.s. | — |

## Gate 3: exploitation speed (learning curve within a session)

bb/100 per hand-index bucket (dup + AIVAT, mean over sessions); "gain" rows are on − off per deal. Hands to 80% = first bucket where the 3-bucket moving average reaches 80% of the long-run (second-half) rate; — = long-run rate not significantly > 0. p10–p90 by session bootstrap when there are ≥ 3 sessions.

| table | opponent | curve | long-run bb/100 | hands to 80% | p10–p90 | buckets (bb/100, bucket = B hands) |
|---|---|---|---|---|---|---|
| HU | advanced | on | +20.0 ± 21.4 | — | — | B=50: +37 +3 +4 +36 +29 +4 +37 +10 |
| HU | beginner | on | +28.7 ± 32.2 | — | — | B=50: +51 +56 +29 +36 +22 +12 +82 -0 |
| HU | eq | on | -13.7 ± 27.1 | — | — | B=50: +24 -13 -10 -18 |
| HU | intermediate | on | +19.4 ± 25.7 | — | — | B=50: -10 +50 +49 +28 +7 +80 -2 -7 |
| HU | s:counter | on | +12.5 ± 24.8 | — | — | B=50: +86 -37 -11 +107 +7 +83 -29 +20 +3 -14 |
| HU | s:counter | gain | -6.8 ± 27.5 | — | — | B=50: +106 -39 -21 -7 -6 +56 -11 -19 -12 -48 |
| HU | s:stabber | on | -14.1 ± 33.0 | — | — | B=50: -85 -6 -40 +17 -7 -69 +7 +12 |
| HU | s:stabber | gain | -34.5 ± 38.0 | — | — | B=50: -75 -3 -45 -8 +39 -100 -30 -47 |
| HU | s:tilter | on | -15.3 ± 29.9 | — | — | B=50: -21 +16 -14 +37 -21 -18 -29 +7 |
| 6-max | advanced | on | +8.1 ± 12.7 | — | — | B=60: -14 +8 +0 +20 -2 |
| 6-max | beginner | on | +33.4 ± 25.3 | 60 | — | B=60: +31 +44 +11 +30 +56 |
| 6-max | intermediate | on | +8.2 ± 14.2 | — | — | B=60: +6 +14 +14 -1 +12 |
| 6-max | s:baseline | on | +3.1 ± 15.8 | — | — | B=60: -4 -7 +20 +5 -6 |
| 6-max | s:maniac | on | +3.0 ± 19.3 | — | — | B=60: +18 +11 -8 +28 -11 |
| 6-max | s:nit | on | +13.7 ± 12.4 | 240 | — | B=60: +9 +1 +13 +6 +26 |
| 6-max | s:stabber | on | +19.6 ± 25.1 | — | — | B=60: -10 +20 +22 +18 +16 |
| 6-max | s:stabber | gain | -8.9 ± 16.9 | — | — | B=60: -28 -12 -7 -24 +0 |
| 6-max | s:station | on | +53.1 ± 25.2 | 60 | — | B=60: +75 +34 +41 +74 +41 |
| 6-max | s:tilter | on | +10.6 ± 14.5 | — | — | B=60: +3 +2 +20 +17 +5 |
| 6-max | s:tilter | gain | +2.4 ± 18.5 | — | — | B=60: -18 +7 -0 +15 -6 |

## Gate 4: safety

| check | Elite bb/100 | result |
|---|---|---|
| (a) counter-exploiter, whole session | +21.4 ± 22.7 | PASS |
| (a) counter-exploiter, hands ≥ 300 (after its switch) | -5.1 ± 22.1 | WARN (n.s. negative) |
| (a) counter, exploitation on − off (paired), whole / after switch | -0.1 ± 24.1 / -22.5 ± 27.1 | n.s. |
| (a) counter's modes (hands acted in) | bluff 77, probe 263, station 517 | |
| (b) LBR fcpa+j vs Elite, exploitation on | -1.3 ± 29.4 | WARN (n.s. negative) |
| (c) Elite vs equilibrium-only Elite (noExploit opponent) | -4.1 ± 21.4 | WARN (n.s. negative) |

## Gate 5: tilt detection (Elite's per-opponent tilt estimate before each hand vs the tilter's true state)

| table | exploit | tilted share | source | AUC | precision / recall @ thresholds | Elite bb/100 in tilt hands | not tilted |
|---|---|---|---|---|---|---|---|
| HU | on | 7.5% (800 opp-hands) | prof.tilt | 0.873 | 0.15: 0.231 / 0.867; 0.25: 0.275 / 0.867; 0.4: 0.35 / 0.833 | -11.5 ± 86.1 | -5.0 ± 21.9 |
| 6-max | on | 10.6% (9000 opp-hands) | prof.tilt | 0.811 | 0.15: 0.295 / 0.765; 0.25: 0.335 / 0.714; 0.4: 0.404 / 0.611 | +3.8 ± 21.1 | +13.5 ± 16.8 |
| 6-max | off | 9.7% (9000 opp-hands) | prof.tilt | 0.81 | 0.15: 0.272 / 0.758; 0.25: 0.313 / 0.71; 0.4: 0.395 / 0.625 | +11.6 ± 24.7 | +8.4 ± 15.7 |

(In-tilt earnings are per Elite seat-hand with AIVAT, not duplicate-paired: the tilt state differs between replays.)

Total: 21 jobs, 27400 table hands, 13.9 process-hours (0.55 hands/s per process; wall-clock, so it includes any machine sleep).
