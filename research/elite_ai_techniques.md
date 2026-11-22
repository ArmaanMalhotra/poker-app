# Elite-Tier Poker AI: Techniques, Numbers, and a JS Implementation Plan

*Research report for the 5-handed NLHE practice app. Constraints: vanilla JS, single thread, file://, about 100–400 ms per decision, 20bb default stacks (up to 100bb+), 50bb tournament with BB ante.*

Numbers come from the primary papers where I could extract them (Pluribus main text and supplement, Libratus, DeepStack, DCFR, ReBeL, safe subgame solving, Supremus). Items marked **[est.]** are my engineering estimates, not published figures.

---

## 0. TL;DR: what to build

1. **Preflop: precomputed tables.** Solve offline in jsc with MCCFR, one table per position and stack-depth bin (10/15/20/30/50/100bb, plus an ante variant). Pluribus also played its blueprint preflop and only searched later streets.
2. **Heads-up postflop: real-time vector CFR re-solving** with **DCFR (α=1.5, β=0 or 0.5, γ=2)**, played from the average strategy.
   - River: exact range-vs-range with the O(n) card-removal showdown sweep (Section 2.1).
   - Turn: river chance node, with the river cards sampled.
   - Flop: depth-limited, using 2–4 continuation-strategy leaf values.
   - At 20bb the SPR is about 3, so trees are tiny. Chance nodes are the real cost, not betting.
3. **Off-tree bets:** add the opponent's exact size to the tree and re-solve from the start of the street (Pluribus/ReBeL). Never just round it. Use pseudo-harmonic mapping only as the preflop/table fallback.
4. **Multiway:** a 3-player vector CFR with a tiny abstraction and an "independent opponents" factorised showdown. Switch to the heads-up solver as soon as it is heads-up.
5. **Exploitation (optional, gated):** a restricted-Nash-response blend inside the solver. Weight the opponent model by data-biased confidence `p = p_max · n/(n+k)`, and cap it with a safe-exploitation budget.
6. **Anti-leak hygiene:** randomise your own sizes slightly (Libratus used ±0–8%). Keep a floor on opponent ranges. Freeze actions already taken. Never overfold to sizes that aren't on the tree.

---

## 1. How the strongest AIs work

### 1.1 Common foundation: CFR and its variants

Counterfactual Regret Minimization (CFR) runs self-play iterations. At each infoset it accumulates the regret of each action and plays regret matching: σ(a) ∝ max(R(a), 0). The **average** strategy converges to Nash equilibrium in two-player zero-sum games.

The variants (Brown & Sandholm, *Solving Imperfect-Information Games via Discounted Regret Minimization*, AAAI 2019, https://arxiv.org/abs/1809.04040) are summarised below:

| Variant | Positive regrets ×  | Negative regrets × | Avg-strategy weight | Notes |
|---|---|---|---|---|
| Vanilla CFR | 1 | 1 | uniform | slow |
| CFR+ | floor at 0 (RM+) | — | ∝ t² (or t) | DCFR(∞, −∞, 2); used by Libratus subgame solver |
| Linear CFR | t/(t+1) | t/(t+1) | ∝ t | DCFR(1,1,1); used by Pluribus |
| **DCFR** | t^α/(t^α+1) | t^β/(t^β+1) | (t/(t+1))^γ | **α=3/2, β=0, γ=2** "consistently stronger than CFR+"; β=0.5 if you prune negative-regret actions |
| DCFR+ (Supremus) | DCFR-like | | weight max(0, t−d), d=100 | delays averaging; simultaneous updates |

The open-source `postflop-solver` (Rust, b-inary, https://github.com/b-inary/postflop-solver) uses α=1.5 and β=0.5. It sets γ with the strategy-averaging *restarted* at every power of 4: `gamma_t = ((t − 4^⌊log4 t⌋)/(… + 1))^3`. This is a good, proven recipe to copy.

**Implementation tip:** use simultaneous updates for both players in vector form, which Supremus found faster with leaf networks. Apply the discount once per iteration over the whole regret array.

### 1.2 Libratus (CMU, 2017): HUNL, beat 4 top specialists
Source: Brown & Sandholm, Science 2018, https://www.science.org/doi/10.1126/science.aao1733 (PDF: https://noambrown.com/papers/17-Science-Superhuman.pdf).

- **Three modules:**
  1. A blueprint from abstraction plus MCCFR. It had a dense action abstraction preflop and on the flop, and no card abstraction on those rounds.
  2. **Nested safe subgame solving** from the turn onward. It used *unsafe* solving once on first reaching the turn and *safe* solving for later decisions (footnote 45). The augmented subgames were solved with an optimised vector CFR+.
  3. A **self-improver.** Each night it took the opponents' most-used off-tree bet sizes and picked k of them, ranked by frequency × distance to the nearest abstract size. It solved those branches and added them to the blueprint.
- **Bet sizes:** "nice fractions or multiples of the pot", chosen by looking at prior ACPC bots. Some early-tree sizes were set by a parameter-optimisation algorithm.
- **Off-tree bets:** in the subgame-solving rounds it built an augmented subgame for the exact bet. The alternative payoff was the opponent's best in-abstraction action for each hand, so the opponent could be "no better off for having chosen the off-tree action."
- **Off-tree errors:** nested solving cut exploitability from **1465 to 148 (unsafe) or 119 (safe) mbb/g** in a test game, versus action translation (Table 2).
- **Estimated-Maxmargin:** the safe-solving variant it used.
- **Size randomisation:** at the first subgame solve of each hand it **randomised all its own bet sizes by 0–8%**, "forcing the opponent to continually adapt" (footnote 49).
- **Result:** **+147 mbb/g (14.7 bb/100) over 120,000 hands**, 99.98% significance.

### 1.3 Pluribus (CMU/Facebook, 2019): 6-max, beat elite pros
Source: Brown & Sandholm, Science 2019, https://www.science.org/doi/10.1126/science.aay2400. Supplement: https://noambrown.com/papers/19-Science-Superhuman_Supp.pdf.

- **Blueprint:**
  - Training: Linear MCCFR (external sampling), linear weighting for the first 400 minutes, then no discounting.
  - Pruning: after 200 minutes, actions with regret below **−300,000,000** were skipped in 95% of iterations. They were never skipped on the river or when they led directly to a terminal node.
  - Cost: 12,400 core-hours (8 days on 64 cores), under 512 GB of memory.
  - Card abstraction: lossless preflop; 200 buckets per round on later streets in the blueprint; 500 buckets per round for future streets inside search.
- **Bet abstraction:**
  - 1–14 raise sizes depending on the node, all as pot fractions and chosen by hand from sizes earlier versions liked.
  - Blueprint turn and river: at most 3 sizes for the first raise (**0.5P, 1P, all-in**) and 2 for later raises (**1P, all-in**).
  - **Search: 1–6 sizes, "typically no more than five."**
- **Where search runs:**
  - Preflop is played from the blueprint unless the bet is far off-tree.
  - Flop with more than 2 players: the leaves sit at the start of the turn **or right after the second raise, whichever is earlier**.
  - Otherwise search goes to the end of the game.
  - Each solve took **1–33 s** (avg 20 s/hand) on 2 CPUs.
- **Depth-limited search with k = 4 continuation strategies.** At a leaf, each remaining player picks (or mixes) one of 4 strategies for the rest of the game:
  - the unmodified blueprint;
  - the blueprint with **fold probability ×5**, then renormalised;
  - the blueprint with **call probability ×5**;
  - the blueprint with **all raise probabilities ×5**.

  The choice is effectively one more action in the subgame and must be the same across indistinguishable leaves. Both the searcher and the opponents choose. That fixed an earlier version (Modicum), where only the opponent chose and the searcher played too defensively.
- **Solver:** Monte Carlo Linear CFR for large or early subgames. Otherwise a vector Linear CFR that samples one board per thread.
- **Plays the final iteration's strategy, not the average.** This avoids residual bad actions, and the final iterate is "sufficiently unpredictable."
- **Unsafe search with a twist:**
  - It always re-solves from the **start of the current betting round**.
  - Its own action probabilities are frozen for actions it actually took (for its real hand only). Opponents' strategies are not frozen.
  - Beliefs: a 1326-combo vector per player, updated by Bayes from σ, where σ is the blueprint or the last search output.
  - Unsafe search is about 4× faster because folded-out hands need no strategy.
- **Off-tree bets:**
  - In search, the exact action is **added to the subgame and the subgame is re-solved from the round root**.
  - Preflop, slightly off-tree bets are rounded with the pseudo-harmonic mapping.
  - Leaves that don't exist in the blueprint are mapped by deterministic pseudo-harmonic translation.
- **Results:**
  - 5 humans + 1 AI: **+48 mbb/g (4.8 bb/100), SE 25, over 10,000 hands** (AIVAT).
  - 1 human + 5 AI: **+32 mbb/g, SE 15**. Elias lost 40, Ferguson 25. Ferguson's smaller loss is attributed partly to "a more conservative strategy that was biased toward folding in unfamiliar difficult situations."

### 1.4 DeepStack (Alberta, 2017)
Source: Moravčík et al., Science 2017, https://arxiv.org/abs/1701.01724.

- **Continual re-solving:** at every decision it re-solves a depth-limited lookahead. Leaf values come from **deep counterfactual value networks** (flop and turn nets, plus an auxiliary preflop net). Ranges enter the nets as 1000 buckets.
- **Gadget:** a CFR-D gadget, using the opponent's counterfactual values from the previous solve as bounds. This needs no opponent range, but they warm-started with an estimated range mixed with uniform (weight b).
- **Values:** it used self-play values rather than best-response values.
- **Solver:** a CFR/CFR+ hybrid (RM+, uniform weighting, simultaneous updates), skipping early iterations when averaging.
- **Per-street lookahead specs (Table 4):**

| Round | Iterations (omitted from avg) | First action | Second action | Remaining |
|---|---|---|---|---|
| Preflop | 1000 (980) | F,C,½P,P,A | F,C,½P,P,2P,A | F,C,P,A |
| Flop | 1000 (500) | F,C,½P,P,A | F,C,P,A | F,C,P,A |
| Turn | 1000 (500) | F,C,½P,P,A | F,C,P,A | F,C,P,A |
| River | 2000 (1000) | F,C,½P,P,2P,A | F,C,½P,P,2P,A | F,C,P,A |

- **Convergence:** exploitability in a river re-solve falls roughly as a power law with iterations (Fig. 6, log-log). Real-time solves run under 5 s on one GTX 1080.
- **Result:** **+486 mbb/g (AIVAT) vs 33 pros over 44,852 hands.** These were not HU specialists. A DeepStack re-implementation later **lost to Slumbot by 63 mbb/g** (Supremus paper), so DeepStack's raw strength was modest.

### 1.5 Modicum (Brown, Sandholm, Amos, NeurIPS 2018)
"Depth-Limited Solving for Imperfect-Information Games", https://arxiv.org/abs/1805.08195. Leaves get k continuation strategies the opponent chooses among, which is cheap compared with DeepStack's value nets. It **beat Slumbot by 11±5 and Baby Tartanian8 by 6±3 mbb/g on a 4-core CPU**. It is the direct template for laptop-scale or JS-scale depth-limited search.

### 1.6 ReBeL (Facebook, 2020)
Source: https://arxiv.org/abs/2007.13544.

- Self-play RL over **public belief states**, with value and policy nets. Search always runs to the end of the current betting round, using CFR-D/CFR-AVG with **1,024 iterations**.
- To make search safe at test time, it plays the strategy from a random iteration.
- Action set: at most 9 actions. In the TEH test game: first raise 0.5P / 1P / all-in, later raises 0.75P / all-in, perturbed ±0.1P during training.
- Off-tree actions are added to the subgame.
- **Results:** vs Slumbot +45±5, vs BabyTartanian8 +9±4, **vs Dong Kim +165±69 mbb/g over 7,500 hands.** The paper notes "top poker agents typically use between 100 and 1,000 tabular CFR iterations."

### 1.7 Supremus (Zarick, Pellegrino, Brown, Banister, 2020)
Source: https://arxiv.org/abs/2007.10442.

- DeepStack-style, but with a value net at the end of every round except the river, and **DCFR+** (averaging delayed by d=100, simultaneous updates).
- Speed: **1,000 flop iterations in 0.8 s** on GPU.
- Bet sizes (Table 2):
  - First action: F, C, **0.33, 0.5, 0.75, 1, 1.25, 2, all-in**
  - Second action: F, C, 0.25, 0.5, 1, A
  - Third action: F, C, 0.25, A
  - Later actions: F, C, 1, A
- **Result: beat Slumbot by 176±44 mbb/g (17.6 bb/100) over 150k hands.** Against LBR it won 951 mbb/g (DeepStack: 536).

### 1.8 Slumbot (Eric Jackson)
- A huge-abstraction CFR blueprint with **no real-time search and no adaptation**. Off-tree bets go through action translation.
- 2018 ACPC HUNL winner and a public benchmark at slumbot.com. Code: https://github.com/ericgjackson/slumbot2019.
- Even so, a DeepStack re-implementation lost to it, which shows a dense, well-tuned abstraction is very strong.
- Its weaknesses are the classic abstraction ones: discontinuities in its responses to bet sizes, and translation errors.

### 1.9 GTO Wizard AI (Ruse lineage)
Sources: https://blog.gtowizard.com/crushing-a-top-hunl-poker-bot/ and https://arxiv.org/abs/2603.23660.

- Self-play RL with neural networks and real-time depth-limited solving "in seconds", with arbitrary bet sizes.
- **Beat Slumbot by 19.4±4.1 bb/100 over 150k hands** (200bb, ACPC rules). This is the highest Slumbot result I found, but it is vendor-reported.
- GTO Wizard's 2026 LLM benchmark puts the best LLMs at about −16 bb/100 against it (AIVAT).

### 1.10 Open source worth studying
- `b-inary/postflop-solver` (Rust, DCFR, compressed storage, archived) and its browser port **wasm-postflop**.
- **TexasSolver** (C++ DCFR).
- **OpenSpiel** (reference CFR, DCFR, MCCFR, best response).
- **slumbot2019**.
- **PokerRL** (Deep CFR / SD-CFR).

The postflop-solver code is the most useful single reference for the vector-CFR data layout and the showdown evaluation.

### 1.11 Action translation: the pseudo-harmonic mapping
Source: Ganzfried & Sandholm, IJCAI 2013, http://www.cs.cmu.edu/~sandholm/reverse%20mapping.ijcai13.pdf.

Express sizes as **fractions of the pot**. Let A < x < B be the neighbouring abstract sizes. The probability of mapping x to A is:

```
f(x) = ((B − x)(1 + A)) / ((B − A)(1 + x))
```

Map to B with probability 1 − f(x). The mapping is randomised, which resists exploitation. Pluribus used a deterministic variant.

Example: A = 0.5P, B = 1P, x = 0.75P gives f = (0.25·1.5)/(0.5·1.75) = 0.43.

The earlier rules (nearest-in-geometric-distance, hard mapping) are much more exploitable. Translation is still a fallback: Libratus showed re-solving is about 10× less exploitable.

---

## 2. Real-time subgame solver in JS (heads-up)

### 2.0 Data layout and the core loop
- Represent each player's range as a `Float64Array(n)` over the combos not blocked by the board (≤1326; after the river ≤1081). Keep a map from combo index to its two card indices.
- **Range pruning:** drop combos whose reach is below 1e-6 relative to the maximum. In unsafe re-solving those combos have almost no influence. This often cuts 1081 combos to 200–600.
- The tree is a flat array of nodes. Each decision node holds `regret[nActions*n]` and `stratSum[nActions*n]`.
- Iterate with **vector CFR**, one pass per player or a simultaneous pass:

```
cfr(node, p, reachOpp[], reachSelf[]):        // returns cfv[] for player p
  if terminal: return terminalValue(node, p, reachOpp)   // O(n), see 2.1
  if node.player == p:
     σ = regretMatch(node)                    // per combo
     v = 0
     for a: va[a] = cfr(child[a], p, reachOpp, reachSelf*σ[a]); v += σ[a]*va[a]
     for a: regret[a] += va[a] - v            // then DCFR discount per iteration
     stratSum[a] += weight_t * reachSelf*σ[a]
     return v
  else:
     σ = regretMatch(node)                    // opponent's current strategy
     return Σ_a cfr(child[a], p, reachOpp*σ[a], reachSelf)
```

- Play the **average strategy**, or the final iterate as Pluribus did. Sample the action from the mix with a seeded RNG.

### 2.1 O(n) card-removal-aware showdown (the key kernel)
Setup: hero combo h = {c1, c2}, opponent reach vector π over combos o, and hand strength rank(·) on this board.

Hero's terminal value for a showdown where pot P is split by the winner and hero has put in `inv` chips:

```
W(h) = Σ_{o ∩ h = ∅, rank(o) < rank(h)} π(o)       // hero wins
L(h) = Σ_{o ∩ h = ∅, rank(o) > rank(h)} π(o)       // hero loses
T(h) = Σ_{o ∩ h = ∅} π(o)  − W − L                  // ties (incl. none of h itself)
cfv(h) = P·(W + T/2) − inv·(W + L + T)
```

The naive cost is O(n²). The sweep below is O(n), with the sort done once per board.

1. **Once per river board:** evaluate all combos with a 7-card evaluator. Sort them ascending by rank and group equal ranks.
2. **Win sweep (ascending).** Keep `tot = Σ π(o)` over strictly weaker groups and `card[52]`, where `card[c]` is the sum of π(o) over those combos that contain card c. For each rank group:
   - first, for every h in the group: `W(h) = tot − card[c1] − card[c2]`;
   - then add every o in the group: `tot += π(o); card[o.c1] += π(o); card[o.c2] += π(o)`.

   No inclusion-exclusion correction is needed. The only combo that shares *both* cards with h is h itself, and it has the same rank, so it is never in the strictly-weaker sum.
3. **Loss sweep:** the same in descending order, giving L(h).
4. **Compatible total:** `C(h) = Σπ − cardAll[c1] − cardAll[c2] + π(h)`. The `+π(h)` term is the inclusion-exclusion fix, because h was subtracted twice. Then T = C − W − L.
5. **Fold terminals** have the same structure. With fixed payoff u, `cfv(h) = u · C(h)`.

The cost per terminal is about 2n plus 104 card-array operations. If one showdown has a non-uniform payoff for a given hero (for example a side pot), split it into separate pot layers.

**JS performance [est.]:** JSC/V8 manage about 2–5·10⁸ simple typed-array operations per second.
- A river tree with 2 sizes per player and 2 raises has about 15–30 nodes and about 10–20 terminals.
- With n ≈ 500 that is about 1–1.5·10⁵ operations per iteration, so **500–1000 iterations take about 50–250 ms**. A river exact solve fits the budget.

### 2.2 Turn solve with a river chance node
- At the end of turn betting, branch over 44–46 river cards. Each river subtree needs its own sorted ranks; precompute all of them at the start of the solve (46 × n evaluations).
- Reach vectors passing into river card r must **zero the combos containing r**. Sum the values coming back over the rivers not in hero's combo, then **divide by 44**. Every disjoint (hero, opponent) pair has exactly 48 − 4 = 44 compatible rivers, so this gives the exact expectation. The opponent's zeroed reach handles their side of the blocking.
- **Cost reduction:**
  - **Suit isomorphism.** On a monotone or two-tone turn, many rivers are equivalent up to suit permutation. Solve one representative and permute the combo vectors. This saves about 1.5–3× on average.
  - **Chance sampling.** In each iteration traverse only m sampled rivers (m = 4–8), chosen by stratified rotation through the deck. That is unbiased, needs more iterations, and is far cheaper per iteration.
  - **Small river abstraction.** Use 1–2 bet sizes and at most one raise below the turn.
  - **Range pruning** as in 2.0.
- **Budget [est.]:** with n ≈ 400, about 6 turn and river sizes, m = 6 sampled rivers and 300–600 iterations, a turn solve takes about 150–400 ms. At 20bb, turn SPR is usually ≤1.5, so the river is often just check, bet-all-in or call/fold, and the full 44-river enumeration becomes feasible.

### 2.3 Depth-limited flop solving: leaf values
The options, from cheapest to best:

1. **Equity × realisation** (cheapest, biased): `leafEV(h) = pot · EQ(h vs opp range) · R − inv`.
   - EQ is computed by enumerating turns and rivers against the range. With 2,162 runouts that is too slow in real time, so precompute or sample.
   - Typical R values: in position about 1.0–1.1, out of position about 0.85–0.95. R scales up for nutted and high-equity hands and down for weak draws and low pairs.
   - This leaf ignores the betting that is still to come, so the solver will tend to under-bluff and overvalue protection.
2. **Multiple continuation strategies (Modicum/Pluribus)** (recommended). At each flop leaf, compute k value vectors, one per continuation policy for the turn and river, and let both players choose via an extra "leaf action" infoset. Each is a mini-strategy that is cheap to roll out over sampled runouts. Practical k = 3 for JS:
   - (a) **check-down:** raw showdown equity;
   - (b) an **equity-threshold policy:** bet 2/3 pot when hand-strength percentile > 0.75 or with a strong draw, call when pot odds are below equity, otherwise fold;
   - (c) the same policy **biased to aggression**, with its bet frequency ×3–5 like Pluribus's ×5.

   The balance property comes from the opponent choosing among these, not from their exact form.
3. **At 20bb: skip depth limits.** With flop SPR about 2–4, use 1 flop size, 1 turn size and all-in, a raise only to all-in, and solve the full flop→turn→river tree with sampled turn and river cards (chance-sampled vector CFR). This is likely within 400 ms when ranges are pruned and turns are sampled 2–3 per iteration **[est.]**. Use depth-limited leaves only for 50bb+ stacks.
4. **Long term:** a tiny value net, or a lookup table from (board texture class, SPR, range buckets) to leaf values, trained offline in jsc from solved turn subgames. This is the DeepStack/Supremus idea at toy scale.

### 2.4 Iterations, accuracy and abstraction tolerance
- Exploitability is reported in % of pot. Commercial solvers commonly stop at **0.2–0.5% pot**, which is near-invisible to humans.
- For a game bot, **≤1% pot is "elite" and ≤2–3% pot is still strong [est.]**. Measure it: a best-response pass costs the same as one CFR traversal, so compute exploitability every 50 iterations and stop at the target or the time budget.
- DCFR gets small HU river subgames below 1% pot in roughly **100–300 iterations**; turn and flop trees need more. The research bots used 1,000–2,000 iterations (DeepStack, ReBeL); Supremus did 1,000 iterations in 0.8 s.
- **Warm start:** initialise regrets from the previous solve of the same street (same root), or from a heuristic policy. This roughly halves the iterations needed **[est.]**.
- **Bucketing:** lossless hands on the current street matter most. Pluribus kept the current round lossless and used 500 buckets per round for future rounds. For JS:
  - never bucket the current street;
  - on future streets inside the solve, 50–200 buckets by (equity, equity²/potential) is acceptable;
  - range pruning (dropping near-zero combos) is almost free in accuracy.
- **Bet sizes for this app.** Fewer sizes buy more iterations, which is usually the better trade.

| SPR | Flop | Turn | River | Raises |
|---|---|---|---|---|
| ≤ 3 (20bb SRP) | 33%, all-in | 66%, all-in | 75%, all-in | all-in only |
| 3–8 | 33%, 75% | 66%, 125% | 33%, 75%, 150% | 1 size (≈3×) + all-in |
| > 8 (100bb) | 33%, 75%, 125% | 50%, 100%, 150% | 33%, 75%, 150%, all-in | 1 size + all-in, cap 3 raises |

### 2.5 Safe vs unsafe re-solving: is plain Bayesian re-solving enough?
- **Unsafe re-solving:** solve the subgame with ranges from Bayes on *your own computed strategies*, not on the opponent's real tendencies. It has no guarantee. In practice it is very good, and it is what Pluribus used (with round-start roots).
- **Evidence (Brown & Sandholm NeurIPS 2017, https://arxiv.org/abs/1705.02955):**
  - Unsafe had the lowest exploitability in several test games: 14.68 vs Resolve 60.16, Maxmargin 30.05, Reach-Estimate+Distributional 10.21 mbb/g.
  - It was catastrophic in one: 396.8 vs about 10–23 for the safe methods.
  - In nested solving, Reach-Maxmargin was best (119) against Unsafe (148).
- **Safe methods:**
  - The **CFR-D / Resolve gadget** gives the opponent an opt-out at each root hand worth their blueprint counterfactual value.
  - **Maxmargin** maximises the minimum margin.
  - **Reach** variants also credit the opponent's earlier mistakes.
  - Each needs the opponent's per-hand counterfactual values from the previous solve, which you have if you keep them. They cost about 1.5–2× more iterations.
- **Recommendation:** use plain unsafe re-solving plus three mitigations. That is enough for a game bot.
  1. **Re-solve from the start of the current street** and freeze only your own already-taken actions (Pluribus).
  2. **Range floor:** mix each opponent's root range as `(1−ε)·range + ε·uniform_over_unblocked`, with ε ≈ 0.01–0.03. This is DeepStack's conservative warm-start idea. It stops the bot from treating "impossible" hands as truly impossible, which is the main way unsafe solving gets exploited.
  3. Keep the root chance node broad. Exploitability is low when the root follows a high-branching chance node, as at the start of a street.

  If you have spare time, adding a CFR-D gadget is a straightforward later upgrade.

---

## 3. Multiway (3+ players) postflop, cheaply

1. **Preflop:** use the precomputed 5-handed tables (offline MCCFR at each stack depth, with ante variants). Multiway preflop is where search pays off least.
2. **3-way postflop solver:** vector CFR with 3 range vectors and an aggressive abstraction:
   - one bet size (33% pot on the flop, 50–66% on turn and river) plus all-in;
   - one raise (all-in when SPR < 4);
   - **cap of 2 raises per street.** Pluribus put flop leaves "immediately after the second raise" multiway.

   Ranges in 3-way pots are tight, so prune to the top 150–300 combos each.
3. **Factorised showdown (O(n) per opponent).** Assume the opponents' hands are independent, ignoring blockers *between* opponents but keeping hero's blockers. Then:

   ```
   P_win(h) ≈ Π_j  W_j(h) / C_j(h)
   cfv(h)   ≈ Π_j C_j(h) · [pot · Π_j (W_j/C_j) − inv]
   ```

   Here W_j and C_j come from the sweep in 2.1, run on each opponent j's reach. Ties are ignored or treated as half-wins. The error is small in practice; opponent-opponent card overlap has second-order effects **[est.]**.

   For CFR you need the opponent reach product, and that factorises the same way. When an opponent computes values, the "field" is hero plus the other opponent.
4. **No equilibrium guarantee.** CFR in 3-player games doesn't guarantee Nash, but Pluribus showed CFR-style self-play strategies are strong in practice. Use Linear or DCFR with 200–500 iterations and play the average.
5. **Heads-up as soon as possible:** once a player folds, re-root and switch to the HU solver with Bayes-updated ranges.
6. **Fallback (4–5 way pots, or out of time):** use a rule-based "equity vs field" policy.
   - Value-bet when equity vs each opponent range exceeds about 0.6–0.65 (multiplied over opponents).
   - Bluff rarely, about 1/3 of the 2-way frequency, using blocker hands.
   - Continue when equity ≥ the pot odds required against the *combined* field.

   These pots are uncommon at 20bb.

---

## 4. How humans have beaten bots, and what a bot must do

- **Claudico (CMU, 2015):**
  - The four pros won **732,713 chips over 80,000 hands**, about 9.1 bb/100 (91 mbb/g). That was not statistically significant, but it was a moral human win (https://www.cmu.edu/news/stories/archives/2015/may/poker-pros-rake-in-more-chips.html).
  - Leaks: frequent limping ("Claudico" means "I limp") and bizarre bet sizes. Doug Polk noted it would bet "10%" or "1,000%" of pot where a human bets half to three-quarters, which reveals range structure.
  - It also had action-translation errors against off-tree sizes, which led to the nested subgame solving in Libratus.
- **Libratus (2017):**
  - The pros first probed with **bet sizes outside its abstraction**.
  - Overnight, the self-improver solved the top off-tree sizes (by frequency × distance) and added them to the blueprint, closing each hole (https://www.pokernews.com/news/2017/12/top-10-poker-stories-computer-beats-pros-29592.htm). Postflop, nested solving answered exact sizes in real time.
  - Brown later said one apparent weakness (the pros 3-betting about 80%) was actually noise.
- **Slumbot vs humans:**
  - It doesn't adapt and doesn't search. Humans attack its **discontinuities in bet-size responses** (translation boundaries), and post-processing quirks were exploited by script.
  - Few humans stay ahead over 5k+ hands, and none of the public claims I found are rigorous.
- **Pluribus:** humans could not find exploitable weaknesses; its win rate was steady over 10k hands. The best human counter-strategy observed was conservative folding in unfamiliar spots.

**Common bot leaks and the fix for each:**

| Leak | Fix |
|---|---|
| Rounding off-tree sizes (translation error; e.g. a 0.75P bet treated as 1P makes the bot overfold) | Add the exact size to the tree and re-solve. Use randomised pseudo-harmonic only for table lookups. |
| Overfolding to tiny bets or min-raises (5–15% pot) | Always include a small-bet node in the response tree when one is faced. Check MDF sanity: against bet b into pot P, defend ≥ P/(P+b) of the range unless the solver says otherwise. Alert if fold% > 1.3× MDF in logs. |
| Overfolding or overcalling to large overbets and shoves | Same: exact-size re-solve. At 20bb, shove responses are exact via the river solver. |
| Predictable sizing (one size per hand class) | Solve mixed strategies over ≥2 sizes when SPR allows. Randomise own sizes by ±0–8% per hand (Libratus). |
| Unsafe-solving range collapse (hand "can't be there") | ε range floor; re-solve from street root. |
| Line inconsistency across re-solves | Freeze own taken actions (Pluribus). |
| Under-bluffing from equity-only leaves | Multiple continuation strategies at leaves. |
| No adaptation (static bots) | Optional gated exploitation (Section 6), with a safety budget. |
| Timing tells | Constant think-time display, randomised 0.6–2.0 s. |

---

## 5. Benchmarks and what to expect

**Published results (1 bb/100 = 10 mbb/g):**

| Matchup | Result |
|---|---|
| Claudico vs 4 HU pros (2015) | −9.1 bb/100 (80k hands, not significant) |
| DeepStack vs 33 non-specialist pros | +48.6 bb/100 (AIVAT, about 45k hands) |
| Libratus vs 4 top HU specialists | **+14.7 bb/100** (120k hands) |
| ReBeL vs Dong Kim | +16.5 ± 6.9 bb/100 (7.5k hands) |
| Pluribus vs 5 elite pros (6-max) | **+4.8 bb/100** (10k hands, SE 2.5) |
| Pluribus vs Elias / Ferguson (1H+5AI) | +4.0 / +2.5 bb/100 |
| Supremus vs Slumbot | +17.6 bb/100 |
| GTO Wizard AI vs Slumbot | +19.4 bb/100 |
| Modicum vs Slumbot | +1.1 bb/100 |

A world-class human aims for about 5 bb/100 in HU.

**Expected results against a near-GTO bot in this app (5-handed, 20bb, practice setting) [est.]:**

Shallow stacks compress skill edges, because fewer streets carry leverage and decisions are closer to push/fold. Expect smaller magnitudes than in 100bb HU.

| Opponent | vs a near-equilibrium bot (≤1% pot postflop, solid preflop tables) |
|---|---|
| Novice (loose-passive, calls too much, few bluffs) | loses about 30–80 bb/100 at 20bb (more at 100bb) |
| Average online regular | loses about 5–15 bb/100 |
| Strong reg / top pro | roughly −5 to +1 bb/100. Profit only by finding abstraction holes. |

**What fraction of humans beat it:**
- A Pluribus-class bot: essentially nobody, given the elite pros' results.
- A "solid but imperfect" equilibrium bot, roughly Slumbot-class or a 1–3% pot-exploitability real-time solver with sound preflop tables [est.]:
  - **well under 1%** of regular players would be long-run winners;
  - most would be specialists who probe for sizing holes.
- That matches the target of "only roughly the top 100–200 players could beat it". The main risks are off-tree handling and preflop table quality, not raw solver accuracy.

**Variance caveat:** at a 5 bb/100 edge with a 20bb SD of roughly 50–80 bb/100, a session result is noise below about 10k hands. Use AIVAT-style luck adjustment if you evaluate in sim: subtract the all-in equity versus the actual result, and use the bot's own value estimates as control variates.

---

## 6. Exploitation on top of equilibrium (without becoming exploitable)

### 6.1 Theory menu
- **Safe exploitation** (Ganzfried & Sandholm, "Safe Opponent Exploitation", ACM TEAC 2015, https://www.cs.cmu.edu/~sandholm/safeExploitation.teac15.pdf):
  - A strategy is safe if its worst-case expected value is ≥ the game value.
  - You can deviate from equilibrium by risking only what you've already won. **RWYWE** ("risk what you've won in expectation") uses the *expected* gifts the opponent gave, meaning the EV lost by their mistakes measured against equilibrium. This is lower-variance than realised winnings.
  - Per hand: `budget_{t+1} = budget_t + gift_t − (exploitative EV shortfall vs worst case)`, and choose the most exploitative strategy whose worst-case loss ≤ budget.
- **Restricted Nash Response (RNR)** (Johanson, Zinkevich, Bowling, NIPS 2007, https://papers.nips.cc/paper/3306-computing-robust-counter-strategies):
  - Solve a modified game where the opponent must play the model σ_fix with probability p and is free with probability 1−p.
  - The resulting counter-strategy traces the **Pareto frontier** of exploitation vs exploitability. Small p already captures much of the gain at little risk: the published curves are steep near p≈0.
- **Data-Biased Response (DBR)** (Johanson & Bowling, AISTATS 2009, http://proceedings.mlr.press/v5/johanson09a/johanson09a.pdf):
  - Like RNR, but the restriction probability is **per infoset**, based on how many observations n_I support the model there: `P_conf(I) = p_max · min(1, n_I / n_max)` (or a 0/1 threshold).
  - This avoids overfitting to thin data, which is the main failure of plain RNR with sparse models.
- **Node-locking:** the commercial-solver version of RNR with p = 1 at chosen nodes. Lock the opponent's frequency at one node (e.g. fold to c-bet 65%) and re-solve the rest.

### 6.2 Practical recipe for HUD-stat models (small samples)
1. **Shrink stats toward the equilibrium or population prior:** `s_hat = (k·s_prior + n·s_obs) / (k + n)`.
   - k ≈ 30 hands for VPIP/PFR.
   - k ≈ 20–40 *opportunities* for fold-to-c-bet, c-bet%, 3-bet%, fold-to-3-bet.
   - Keep a separate n per stat (opportunities, not hands).
2. **Turn each stat into a node-level frequency target** at the matching tree node. For example, fold-to-c-bet maps to the opponent's fold frequency facing a flop c-bet. Build the model strategy σ_model by reweighting the equilibrium action probabilities with a multiplicative tilt, so the per-combo mix keeps a sensible shape:
   - `σ_model(fold|h) ∝ σ_eq(fold|h) · λ`
   - choose λ by bisection so the range-weighted fold% equals s_hat;
   - renormalise per combo.
3. **DBR-weighted RNR inside your CFR:** at opponent nodes covered by a stat, use
   - `σ_used = p_I · σ_model + (1 − p_I) · σ_cfr`, with `p_I = p_max · n/(n + k)`;
   - **p_max ≈ 0.3–0.5** for postflop frequency stats, ≈0.5–0.7 for blatant preflop leaks such as VPIP 60% [est.].

   Regrets update only through the free (1−p) part.
4. **Ranges follow the model too:** when updating the opponent's Bayesian range after their action, use σ_used, not σ_eq. For example, a 60% VPIP player's calling range is wider.
5. **Exploitability guard:** after solving, compute our strategy's exploitability (one best-response pass). If it exceeds the budget, reduce p_max by half and re-solve, or blend the final strategy toward the equilibrium solve. The budget is RWYWE gifts, or a flat cap like 3% pot per decision.
6. **Tier knobs:** Elite = p_max 0 (pure equilibrium) or ≤0.2 with a strict budget. "Elite-exploitative" = 0.4. The tier then still beats fish faster while staying hard for strong players.
7. **Small-sample warning:** below about 15 opportunities, p_I is ≤ about 0.2, so the bot behaves almost GTO. This is intended: equilibrium already crushes novices, and big exploitative swings are exactly what strong humans bait.

---

## 7. Tournament and stack-depth notes
- **BB ante:** it inflates the starting pot by 1bb, which makes ranges wider and favours stealing. Re-solve or re-generate the preflop tables with the ante; don't reuse no-ante charts.
- **ICM:** chip-EV equilibrium is wrong near the bubble or at a final table. Convert terminal chip outcomes to $EV with Malmuth–Harville ICM in the preflop all-in tables and at postflop all-in terminals. That is cheap, since there is one ICM call per distinct stack outcome, and you can cache them.
- **20bb vs 100bb:** at 20bb, a full flop-to-river solve with tiny abstractions is the best accuracy per millisecond. At 100bb, switch to street-root re-solving with depth-limited flop leaves (2.3, option 2) and richer sizes (2.4 table).

---

## Sources
- Brown & Sandholm, Libratus, Science 2018: https://www.science.org/doi/10.1126/science.aao1733 ; PDF https://noambrown.com/papers/17-Science-Superhuman.pdf
- Brown & Sandholm, Pluribus, Science 2019: https://www.science.org/doi/10.1126/science.aay2400 ; supplement https://noambrown.com/papers/19-Science-Superhuman_Supp.pdf
- Moravčík et al., DeepStack, 2017: https://arxiv.org/abs/1701.01724
- Brown, Sandholm, Amos, Depth-Limited Solving (Modicum), 2018: https://arxiv.org/abs/1805.08195
- Brown, Bakhtin, Lerer, Gong, ReBeL, 2020: https://arxiv.org/abs/2007.13544
- Zarick et al., Supremus, 2020: https://arxiv.org/abs/2007.10442
- Brown & Sandholm, Discounted CFR, 2019: https://arxiv.org/abs/1809.04040
- Brown & Sandholm, Safe and Nested Subgame Solving, 2017: https://arxiv.org/abs/1705.02955
- Ganzfried & Sandholm, Action Translation (pseudo-harmonic), IJCAI 2013: http://www.cs.cmu.edu/~sandholm/reverse%20mapping.ijcai13.pdf
- Ganzfried & Sandholm, Safe Opponent Exploitation, 2015: https://www.cs.cmu.edu/~sandholm/safeExploitation.teac15.pdf
- Johanson, Zinkevich, Bowling, Restricted Nash Response, NIPS 2007: https://papers.nips.cc/paper/3306-computing-robust-counter-strategies
- Johanson & Bowling, Data-Biased Responses, AISTATS 2009: http://proceedings.mlr.press/v5/johanson09a/johanson09a.pdf
- GTO Wizard AI vs Slumbot: https://blog.gtowizard.com/crushing-a-top-hunl-poker-bot/ ; GTO Wizard Benchmark: https://arxiv.org/abs/2603.23660
- postflop-solver (DCFR params): https://github.com/b-inary/postflop-solver ; Slumbot code: https://github.com/ericgjackson/slumbot2019
- Claudico result: https://www.cmu.edu/news/stories/archives/2015/may/poker-pros-rake-in-more-chips.html ; Polk on sizing: https://spectrum.ieee.org/poker-pros-battle-artificial-intelligence-to-statistical-draw
- Libratus overnight patching: https://www.pokernews.com/news/2017/12/top-10-poker-stories-computer-beats-pros-29592.htm ; https://www.cardplayer.com/poker-news/21333-poker-bot-that-dominated-humans-in-heads-up-could-soon-win-at-six-max-computer-scientist-says
