# Phase 0: action abstraction and translation

**Scripts:**
- `sim/bench/diag/sizes.js`: logs opponent bet sizes vs the solver tree. Summarised by `summarize_sizes.py`.
- `pfmap.js`: preflop pseudo-harmonic mapping, as implemented vs as intended.
- `translate.js`: EV cost of the missing sizes. Summarised by `summarize_translate.py`.

Raw output is in `sim/bench/diag/out/`: `sz_*.txt`, `pf_*.txt`, `tr_*.txt`. The summary is `translate_summary.md`.

## 0. What the abstraction is

**Preflop.** The 5-max MCCFR tree has one raise size per node plus all-in.
- Open sizes are depth-dependent: 2.1bb at shallow depths, 2.5bb at 100bb, SB 3bb, iso 3.5bb.
- 3-bets are about 3.0–3.7× the open and 4-bets about 2.2×, as played by `raiseSize()`.
- Only the SB may limp. Other limpers are treated as dead money and the hand continues as if they had folded.
- An opponent's off-size raise is translated with the pseudo-harmonic mapping onto {tree raise, jam}, in `pfStrategyAt`.

**Postflop** (`SIZES` in `solver.js`):

| street | bet sizes (pot fractions) |
|---|---|
| flop | 0.33, 0.75 |
| turn | 0.5, 1.0 |
| river | 0.33, 0.75, 1.5 |

- Every raise is 3× the current bet.
- All-in is always available. Any size ≥ 0.67 of the cap becomes all-in.
- After 3 bets or raises in a street, only fold, call or all-in remain.
- The tree covers **only the current street**. The end of the street is valued at raw equity over the run-outs, with no future betting at all (depth-limited with an equity leaf, not a continuation-strategy leaf).

**Postflop handling of an off-tree opponent size: no translation.**
1. `preAct` re-solves the actor's decision with the exact size inserted at the root (`extraTo`) to update its range.
2. Elite's next decision is solved from the real state: real pot, real bets.

So translation only matters *inside* Elite's tree, i.e. for the responses Elite assumed when it chose its own action. The re-solve is unsafe (no safe-subgame gadget), which is standard practice.

## 1. Preflop: off-tree sizes and a broken mapping

**Observed raise sizes** (`sizes.js`: 1,526 non-Elite preflop raises at 5/6/3-max, 20–200bb):

| level | non-jam n | size (to / current bet) | by tier | jams |
|---|---|---|---|---|
| open / iso | 978 | median 2.40 (p10 2.40, p90 4.06) | Advanced 2.4, Intermediate 3.0, Beginner 3.0 | 125 |
| 3-bet | 189 | median 3.80 | all tiers 3.8 | 149 |
| 4-bet+ | 34 | median 2.30 | | 51 |

**How often the mapping is needed** (`pfmap.js`: 1,023 mapped raises in spots where an Elite later acts):
- 23.7% are more than 10% away from the tree size. By tier: Beginner 83%, Intermediate 36%, Advanced 18%, and Elite's own raises 12% (iso sizing with limpers).
- 97% of the off-size raises are *bigger* than the tree size, with a median of 1.35× (for example a 3bb open against a 2.1–2.5bb tree open).

**Bug: the pseudo-harmonic mapping never sees the real size.**
- In `pfStrategyAt` the code is `curBefore = (tk.to - (tk.add || 0)) / bb`. The tokens built by `pfHistory` carry `cur` but not `add`, so `curBefore = tk.to` and **x is always 0**. All 2,453 logged mappings had x = 0.
- The tree's raise increment A is then computed relative to the actual raise:
  - when the real raise is larger than the tree raise, A < 0 and `harmonic(A, B, 0)` gives an arbitrary weight;
  - when it is smaller, A > 0 and the weight is 1.
- Effect on raises larger than the tree size (the 97% case):

| | weight on the "standard raise" branch, median |
|---|---|
| intended (pseudo-harmonic) | 0.78 |
| implemented | 0.40 |

  So Elite treats a 3bb open as about 60% of a jam. It defends with jam-calling frequencies (tighter calls and no 3-bets in that branch) and over-folds to bigger opens. The same mixture also feeds `pfRangeOf`, which seeds postflop beliefs.
- **2% of mappings get a negative weight**, as low as −0.29. Examples: a 4.06bb open vs a 2.1bb tree open; a 6.1bb iso vs a 3bb tree iso. That produces an invalid mixture: probabilities above 1 or below 0, which then enter `sample()` and the range products.
- Jams are unaffected: x = 0 = B gives weight 0, which is the jam branch, correct by accident.
- **Fix:** use `tk.cur` (already in the token) instead of `tk.to - tk.add`. `pfmap.js` computes the intended `wFix` alongside the implemented value for comparison.
- Not measured here: the EV cost of this bug in bb/100. It needs an A/B run of Elite with the one-line fix, which belongs to the bench.

**Other preflop gaps.**
- Open-limps by non-SB seats: limpers are dead money (4.3% of Elite decisions).
- Limp-raise and other odd lines are off-tree (0.25% of decisions).
- Every voluntary action by an early seat at 6+ seats takes the hand off-tree (coverage.md).
- There is one raise size per node, so 3-bet sizing (3.8× from the bots) and 4-bet sizing map onto a single size plus jam.

## 2. Postflop: how often opponents' sizes are off the tree

499 non-Elite bets and raises in heads-up pots against an Elite: 5-max 20bb and 100bb, 6-max 50bb and 3-max 200bb, at sim settings.
- "Off-tree" means more than 5% of the pot from the nearest tree size at that node. The node is rebuilt with `Solver.buildTree` at the bettor's decision point.
- "Beyond depth limit" means the node was not inside Elite's most recent decision solve: Elite last solved on an earlier street, or not at all this hand.

| group | n | off-tree | off > 25% pot | median distance (% pot) | beyond depth limit |
|---|---|---|---|---|---|
| all | 499 | 45% | 10% | 1.8 | 62% |
| non-all-in | 422 | 54% | 11% | 10.0 | 66% |
| Beginner / Intermediate / Advanced | 196 / 187 / 116 | 50% / 40% / 46% | 8% / 4% / 22% | | 59–66% |
| flop bets | 275 | 42% | 11% | 1.7 | 66% |
| turn bets | 113 | **64%** | 10% | 14.8 | 73% |
| river bets | 68 | 38% | 7% | 1.7 | 62% |
| flop / turn / river raises | 36 / 4 / 3 | 33% / 25% / 0% | | | 8% / 0% / 0% |
| donk leads | 112 | 48% | 18% | 1.9 | **100%** |
| probes (OOP lead after a checked-through street) | 47 | 55% | 9% | 10.0 | **100%** |
| all-ins | 77 | 0% | 0% | | 42% |

Size histogram of non-all-in opponent bets (pot fractions). Tree sizes in brackets.
- **Flop** [0.33, 0.75]: 0.30–0.40: 88; 0.45–0.55: 57; 0.55–0.65: 22; 0.70–0.80: 25; 0.9–1.1: 36; 1.3–1.6: 15.
- **Turn** [0.5, 1.0]: 0.30–0.40: **41**; 0.45–0.55: 16; 0.55–0.65: 13; 0.70–0.80: 8; 0.9–1.1: 12; 1.3–1.6: 10.
- **River** [0.33, 0.75, 1.5]: 0.30–0.40: 24; 0.45–0.55: 7; 0.55–0.65: 7; 0.70–0.80: 4; 0.9–1.1: 12; 1.3–1.6: 2.
- **Flop raises**, as raise increment over the pot after calling (the tree's 3× raise is about 0.5 here): 0.45–0.55: 10; 0.55–0.9: 6.

## 3. EV cost of the missing sizes (turn and river)

**Method** (`translate.js`).
- Spots: 60 real Elite decision spots (10 turn + 10 river per config) at 5-max 20bb, 5-max 100bb and 3-max 200bb, with the beliefs Elite actually had.
- For each spot and each opponent size x missing from the tree:
  - **Tree B** is the solver's tree plus x for the *opponent* at every opponent node of the street.
  - **G_B** is Elite's guaranteed value (pot − opponent best response) when Elite solves tree B, i.e. knowing that x exists.
  - **G_B|A** is the same, but Elite's **root** strategy is fixed to the solution of the real tree A. Below the root Elite plays tree B's solution, just as the real bot re-solves after seeing x.
  - **cost = G_B − G_B|A.**
- 600 iterations each, no lock, same run-outs. 137 (spot, size) pairs; sizes that collapse onto existing ones at low SPR are skipped.

| street | inserted opponent size | pairs | cost, bb (median / max) | cost, % pot (median / max) | opponent's use of x at equilibrium, median |
|---|---|---|---|---|---|
| turn | bet 0.33p | 12 | 0.000 / 0.006 | 0.00 / 0.10 | 0.3–0.7% |
| turn | bet 0.75p | 11 | 0.000 / 0.008 | 0.00 / 0.13 | 0.4–3.9% |
| turn | bet 1.5p / 2p (overbets) | 14 | 0.000 / 0.007 | 0.00 / 0.12 | 0–1.9% |
| turn | raise 2.2× / 4× | 33 | 0.000 / 0.023 | 0.00 / 0.39 | 0–2.6% |
| river | bet 0.5p / 1p | 20 | 0.000 / 0.008 | 0.00 / 0.06 | 0.1–7.5% |
| river | bet 2p / 3p (overbets) | 13 | 0.000 / 0.002 | 0.00 / 0.02 | 0–1.9% |
| river | raise 2.2× / 4× | 34 | 0.000 / 0.021 | 0.00 / 0.18 | 0.5–3.0% |

**Overall: mean cost 0.008% of the pot (0.0006 bb) per decision, p95 0.10%, max 0.39%.** Per-config rows are in `out/translate_summary.md`. The solve-gap noise floor is 0.01–1.7% of the pot.

**Reading.** Given that Elite re-solves from the real size, missing *within-street* sizes cost essentially nothing. Two reasons:
- an equilibrium opponent rarely gains from the extra size (it uses x in under 4% of its actions);
- Elite's root choice is robust to it.

**Caveats.**
- These are equilibrium measures against a best-responding opponent. They don't capture how much *more* Elite could win by having the bots' actual sizes in its model.
- The root-fixed method assumes Elite's later re-solve is accurate, but it actually runs on the miscalibrated, capped ranges described in solver.md §4.

## 4. The abstraction that does matter: the depth limit

**62% of opponent bets, and 100% of donk leads and probes, happen at nodes that no Elite solve contained.**
- When Elite acted on the previous street, its tree ended at "the street is over, value = equity". It modelled no turn or river betting at all: no donk leads, no probes, no barrels.
- So every flop or turn action Elite takes is chosen as if all later streets were checked down, with perfect equity realisation for both sides.
- That over-values hands with raw equity and no playability (and calling ranges out of position), and under-values position and implied odds.
- These errors aren't visible in the subgame exploitability numbers, which are measured inside the same depth-limited abstraction.
- This wasn't quantified here: it needs a two-street (turn+river) solver as the reference. It is the most likely remaining large abstraction error at 50bb+ (SPR > 2).
- At 20bb, flop SPR is often below 3 and sizes collapse to all-in, so it matters less there.

## 5. Missing sizes

**Flop**
- 0.5p and 0.6p: the bots' most common non-tree flop sizes, 79 of 247.
- Pot-size 1.0p (36 of 247).
- 1.5p overbet (15 of 247).
- Small probe or donk 0.2–0.25p.

**Turn**
- **0.33p**: the single most common turn bet (41 of 100), against a tree that starts at 0.5p.
- 0.6–0.75p.
- 1.5–2p overbets (above 1.0p only all-in exists).

**River**
- 0.5p, 0.6p and 1.0p (26 of 57 between them).
- 2–3p overbets (above 1.5p only all-in).
- Blocking bets of about 0.2p.

**Raises** (all streets)
- Only 3.0× the bet and all-in exist.
- Missing: min-raise / 2–2.5× (the bots' raise is `2.6·cur + 0.3·(pot−cur)`, i.e. about 2.6–3.3×), 4×+ (Advanced uses `3.4·cur + 0.4·(pot−cur)`), and a second raise size at deep SPR.
- After 3 bets or raises only all-in remains.

**Donk leads and probes**
- They are in the tree only once that street's own solve starts: the OOP root on the new street has the bet sizes.
- From the previous street they are beyond the depth limit (§4).

**Low SPR**
- The "≥ 0.67 × cap → all-in" rule collapses most sizes to a shove. This is fine at 20bb but removes all non-all-in raises on the turn and river.

**Preflop**
- One raise size per node (plus jam), no non-SB limps, no limp-raises.
- The broken off-size mapping (§1).

## 6. Where this leaves EV

1. **Preflop size mapping bug.** It affects 24% of mapped raises, which are the Beginner and Intermediate 3bb opens. Elite treats them as about 60% jams. It is a one-line fix, with the EV to be measured on the bench.
2. **Depth limit.** All later-street betting is invisible to the current decision. Not quantified, and probably the biggest postflop abstraction error at deep stacks.
3. **Within-street size translation: negligible.** Mean 0.008% of the pot. Adding sizes buys little, and the iterations they cost matter more (solver.md §2).
