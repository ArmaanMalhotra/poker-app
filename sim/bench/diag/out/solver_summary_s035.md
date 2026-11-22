
### 5-max 20bb, scale 0.35 (279 solves)

| kind | street | n | iters med (p5) / req | cut by time | run ms med/p95 | build ms med | nodes med/max | hands/side med | range mass pruned med (above-floor) | live combos med | expl %pot med/p95 | expl bb med/p95 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| decide | flop | 101 | 77 (27) / 91 | 51% | 148 / 151 | 5 | 10 / 24 | 230 | 43.4% (41.5%) | 544 | 0.19 / 3.86 | 0.012 / 0.098 |
| decide | turn | 43 | 91 (36) / 91 | 37% | 70 / 150 | 5 | 4 / 24 | 230 | 20.7% (1.9%) | 315 | 0.02 / 1.76 | 0.002 / 0.055 |
| decide | river | 18 | 91 (91) / 91 | 0% | 16 / 80 | 1 | 8 / 32 | 230 | 29.3% (12.9%) | 483 | 0.04 / 12.11 | 0.007 / 0.303 |
| obs | flop | 69 | 33 (14) / 53 | 74% | 79 / 81 | 4 | 12 / 30 | 196 | 46.3% (44.1%) | 474 | 0.47 / 7.67 | 0.035 / 0.251 |
| obs | turn | 32 | 41 (9) / 53 | 62% | 78 / 101 | 4 | 12 / 24 | 196 | 33.9% (26.6%) | 547 | 0.33 / 8.18 | 0.019 / 0.360 |
| obs | river | 16 | 53 (53) / 53 | 0% | 20 / 57 | 1 | 16 / 38 | 196 | 35.8% (22.0%) | 483 | 0.30 / 2.35 | 0.030 / 0.047 |

- decision solves with lock shift != 0: n=161, profile expl median 0.11% pot, p95 4.01%

- decision solves with lock shift == 0: n=1, profile expl median 0.08% pot, p95 0.08%

**Elite-side exploitability vs a 1500-iteration reference (n=7)**

| street | n | Elite loss %pot med / p95 / max | Elite loss bb med / p95 | ref gap %pot med |
|---|---|---|---|---|
| flop | 4 | 0.57 / 16.01 / 16.01 | 0.032 / 0.400 | 0.329 |
| turn | 1 | 0.07 / 0.07 / 0.07 | 0.008 / 0.008 | 0.002 |
| river | 2 | 0.05 / 0.05 / 0.05 | 0.009 / 0.009 | 0.002 |

### 5-max 100bb, scale 0.35 (330 solves)

| kind | street | n | iters med (p5) / req | cut by time | run ms med/p95 | build ms med | nodes med/max | hands/side med | range mass pruned med (above-floor) | live combos med | expl %pot med/p95 | expl bb med/p95 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| decide | flop | 95 | 81 (20) / 91 | 54% | 148 / 152 | 5 | 6 / 28 | 230 | 29.1% (24.5%) | 388 | 0.74 / 14.28 | 0.063 / 0.596 |
| decide | turn | 58 | 91 (23) / 91 | 45% | 144 / 151 | 5 | 6 / 28 | 230 | 17.6% (3.5%) | 330 | 0.15 / 11.42 | 0.033 / 0.592 |
| decide | river | 30 | 91 (91) / 91 | 0% | 17 / 97 | 1 | 6 / 36 | 230 | 15.4% (0.0%) | 248 | 0.28 / 17.89 | 0.063 / 1.699 |
| obs | flop | 75 | 18 (10) / 53 | 75% | 79 / 84 | 4 | 24 / 34 | 196 | 41.3% (38.7%) | 415 | 5.10 / 17.63 | 0.435 / 1.145 |
| obs | turn | 47 | 19 (12) / 53 | 83% | 79 / 83 | 4 | 20 / 34 | 196 | 23.7% (14.2%) | 354 | 3.37 / 15.53 | 0.574 / 0.932 |
| obs | river | 25 | 53 (53) / 53 | 0% | 29 / 52 | 0 | 24 / 42 | 196 | 18.9% (6.5%) | 340 | 0.92 / 4.52 | 0.180 / 0.274 |

- decision solves with lock shift != 0: n=177, profile expl median 0.36% pot, p95 12.12%

- decision solves with lock shift == 0: n=6, profile expl median 3.02% pot, p95 16.41%

**Elite-side exploitability vs a 1500-iteration reference (n=8)**

| street | n | Elite loss %pot med / p95 / max | Elite loss bb med / p95 | ref gap %pot med |
|---|---|---|---|---|
| flop | 2 | 0.37 / 0.37 / 0.37 | 0.021 / 0.021 | 0.151 |
| turn | 3 | 0.04 / 0.07 / 0.07 | 0.011 / 0.013 | 0.000 |
| river | 3 | 0.11 / 66.55 / 66.55 | 0.033 / 10.581 | 0.000 |
