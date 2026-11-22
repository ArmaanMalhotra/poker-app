
### 5-max 20bb, scale 1 (218 solves)

| kind | street | n | iters med (p5) / req | cut by time | run ms med/p95 | build ms med | nodes med/max | hands/side med | range mass pruned med (above-floor) | live combos med | expl %pot med/p95 | expl bb med/p95 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| decide | flop | 83 | 208 (82) / 260 | 58% | 421 / 424 | 5 | 10 / 24 | 230 | 33.8% (28.3%) | 427 | 0.03 / 0.88 | 0.002 / 0.042 |
| decide | turn | 29 | 241 (83) / 260 | 55% | 421 / 425 | 5 | 8 / 24 | 230 | 21.6% (0.0%) | 201 | 0.01 / 0.59 | 0.001 / 0.012 |
| decide | river | 19 | 260 (260) / 260 | 0% | 79 / 222 | 1 | 12 / 32 | 230 | 24.4% (0.0%) | 133 | 0.04 / 6.10 | 0.003 / 0.287 |
| obs | flop | 56 | 112 (41) / 150 | 62% | 221 / 224 | 4 | 12 / 24 | 196 | 45.3% (42.3%) | 553 | 0.09 / 0.94 | 0.005 / 0.048 |
| obs | turn | 18 | 114 (59) / 150 | 72% | 222 / 224 | 5 | 12 / 24 | 196 | 28.5% (10.3%) | 406 | 0.07 / 0.38 | 0.004 / 0.017 |
| obs | river | 13 | 150 (150) / 150 | 0% | 15 / 84 | 0 | 4 / 24 | 196 | 27.4% (0.0%) | 169 | 0.03 / 0.16 | 0.003 / 0.008 |

- decision solves with lock shift != 0: n=131, profile expl median 0.02% pot, p95 0.88%

**Elite-side exploitability vs a 1500-iteration reference (n=16)**

| street | n | Elite loss %pot med / p95 / max | Elite loss bb med / p95 | ref gap %pot med |
|---|---|---|---|---|
| flop | 9 | 0.02 / 0.50 / 0.50 | 0.001 / 0.024 | 0.013 |
| turn | 5 | 0.00 / 0.57 / 0.57 | 0.000 / 0.011 | 0.003 |
| river | 2 | 0.15 / 0.15 / 0.15 | 0.007 / 0.007 | 0.014 |

**Convergence without lock or time budget (n=19): median (p95) profile exploitability % pot, and cumulative ms, by iterations**

| street | n | 10 | 25 | 50 | 100 | 200 | 400 | 800 |
|---|---|---|---|---|---|---|---|---|
| flop | 10 | 3.34 (8.99) 30ms | 0.77 (1.86) 80ms | 0.21 (0.73) 148ms | 0.06 (0.22) 278ms | 0.02 (0.07) 489ms | 0.00 (0.03) 877ms | -0.00 (0.03) 1649ms |
| turn | 5 | 5.19 (8.54) 36ms | 1.26 (2.06) 92ms | 0.39 (0.59) 176ms | 0.13 (0.22) 336ms | 0.04 (0.08) 656ms | 0.01 (0.05) 1312ms | 0.00 (0.02) 2635ms |
| river | 4 | 4.24 (11.89) 3ms | 0.57 (4.06) 8ms | 0.21 (0.90) 18ms | 0.11 (0.40) 34ms | 0.04 (0.15) 69ms | 0.01 (0.06) 137ms | 0.00 (0.02) 272ms |

### 5-max 100bb, scale 1 (316 solves)

| kind | street | n | iters med (p5) / req | cut by time | run ms med/p95 | build ms med | nodes med/max | hands/side med | range mass pruned med (above-floor) | live combos med | expl %pot med/p95 | expl bb med/p95 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| decide | flop | 82 | 149 (56) / 260 | 61% | 421 / 426 | 5 | 14 / 28 | 230 | 35.4% (32.5%) | 469 | 0.76 / 7.60 | 0.048 / 0.575 |
| decide | turn | 54 | 166 (66) / 260 | 63% | 421 / 424 | 4 | 12 / 28 | 230 | 21.0% (0.2%) | 264 | 0.38 / 4.67 | 0.046 / 0.547 |
| decide | river | 32 | 260 (260) / 260 | 0% | 104 / 225 | 1 | 16 / 36 | 230 | 21.7% (0.0%) | 183 | 0.22 / 2.46 | 0.035 / 0.527 |
| obs | flop | 72 | 66 (32) / 150 | 72% | 222 / 224 | 4 | 20 / 34 | 196 | 45.6% (42.8%) | 451 | 0.72 / 5.63 | 0.065 / 0.241 |
| obs | turn | 47 | 90 (33) / 150 | 72% | 222 / 225 | 3 | 12 / 34 | 196 | 25.0% (2.8%) | 292 | 0.15 / 2.98 | 0.030 / 0.235 |
| obs | river | 29 | 150 (150) / 150 | 0% | 67 / 139 | 0 | 20 / 40 | 196 | 21.5% (0.0%) | 193 | 0.16 / 2.51 | 0.030 / 0.066 |

- decision solves with lock shift != 0: n=161, profile expl median 0.44% pot, p95 7.02%

- decision solves with lock shift == 0: n=7, profile expl median 0.12% pot, p95 0.80%

**Elite-side exploitability vs a 1500-iteration reference (n=20)**

| street | n | Elite loss %pot med / p95 / max | Elite loss bb med / p95 | ref gap %pot med |
|---|---|---|---|---|
| flop | 14 | 0.54 / 5.53 / 5.53 | 0.032 / 0.387 | 0.022 |
| turn | 5 | 1.08 / 6.22 / 6.22 | 0.135 / 0.560 | 0.004 |
| river | 1 | 0.09 / 0.09 / 0.09 | 0.017 / 0.017 | 0.012 |

**Convergence without lock or time budget (n=23): median (p95) profile exploitability % pot, and cumulative ms, by iterations**

| street | n | 10 | 25 | 50 | 100 | 200 | 400 | 800 |
|---|---|---|---|---|---|---|---|---|
| flop | 11 | 3.24 (34.64) 27ms | 0.97 (9.31) 72ms | 0.41 (3.87) 141ms | 0.10 (1.49) 272ms | 0.02 (0.60) 513ms | -0.00 (0.27) 985ms | -0.00 (0.14) 1872ms |
| turn | 11 | 3.45 (27.81) 13ms | 0.64 (6.53) 33ms | 0.20 (2.45) 63ms | 0.13 (1.04) 124ms | 0.03 (0.50) 245ms | 0.01 (0.23) 489ms | 0.00 (0.11) 951ms |
| river | 1 | 1.85 (1.85) 1ms | 0.37 (0.37) 3ms | 0.07 (0.07) 5ms | 0.02 (0.02) 9ms | 0.00 (0.00) 20ms | 0.00 (0.00) 38ms | 0.00 (0.00) 72ms |

### 3-max 200bb, scale 1 (120 solves)

| kind | street | n | iters med (p5) / req | cut by time | run ms med/p95 | build ms med | nodes med/max | hands/side med | range mass pruned med (above-floor) | live combos med | expl %pot med/p95 | expl bb med/p95 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| decide | flop | 32 | 260 (44) / 260 | 50% | 422 / 426 | 5 | 6 / 28 | 230 | 50.0% (48.4%) | 504 | 0.22 / 5.96 | 0.046 / 0.231 |
| decide | turn | 19 | 144 (55) / 260 | 63% | 422 / 426 | 5 | 14 / 28 | 230 | 20.8% (10.2%) | 414 | 0.13 / 5.57 | 0.023 / 0.295 |
| decide | river | 13 | 260 (260) / 260 | 0% | 45 / 288 | 0 | 6 / 40 | 230 | 21.3% (0.0%) | 233 | 0.04 / 0.78 | 0.015 / 0.076 |
| obs | flop | 28 | 55 (28) / 150 | 64% | 222 / 227 | 4 | 20 / 34 | 196 | 58.7% (57.4%) | 522 | 1.63 / 6.10 | 0.114 / 0.495 |
| obs | turn | 16 | 55 (34) / 150 | 75% | 222 / 228 | 4 | 20 / 34 | 196 | 32.2% (27.2%) | 441 | 1.43 / 4.78 | 0.233 / 0.431 |
| obs | river | 12 | 150 (150) / 150 | 0% | 80 / 162 | 1 | 26 / 40 | 196 | 25.2% (8.1%) | 404 | 0.22 / 1.21 | 0.062 / 0.134 |

- decision solves with lock shift != 0: n=63, profile expl median 0.12% pot, p95 5.57%

- decision solves with lock shift == 0: n=1, profile expl median 0.02% pot, p95 0.02%

**Elite-side exploitability vs a 1500-iteration reference (n=10)**

| street | n | Elite loss %pot med / p95 / max | Elite loss bb med / p95 | ref gap %pot med |
|---|---|---|---|---|
| flop | 4 | 3.12 / 5.48 / 5.48 | 0.110 / 0.187 | 0.014 |
| turn | 4 | 1.83 / 2.96 / 2.96 | 0.159 / 0.258 | 0.038 |
| river | 2 | 0.11 / 0.11 / 0.11 | 0.016 / 0.016 | 0.030 |

**Convergence without lock or time budget (n=7): median (p95) profile exploitability % pot, and cumulative ms, by iterations**

| street | n | 10 | 25 | 50 | 100 | 200 | 400 | 800 |
|---|---|---|---|---|---|---|---|---|
| flop | 3 | 56.67 (58.84) 76ms | 12.09 (14.60) 199ms | 6.30 (6.33) 405ms | 2.84 (2.92) 756ms | 1.02 (1.22) 1486ms | 0.46 (0.55) 2874ms | 0.11 (0.25) 5580ms |
| turn | 3 | 2.87 (23.89) 14ms | 0.78 (6.31) 37ms | 0.20 (2.93) 82ms | 0.03 (0.91) 154ms | 0.01 (0.37) 300ms | 0.00 (0.16) 589ms | 0.00 (0.06) 1139ms |
| river | 1 | 20.93 (20.93) 11ms | 8.57 (8.57) 26ms | 3.43 (3.43) 52ms | 1.19 (1.19) 100ms | 0.21 (0.21) 190ms | 0.08 (0.08) 371ms | 0.03 (0.03) 697ms |
