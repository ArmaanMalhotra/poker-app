# GTO Reference Numbers for a 5-Handed NLHE "Elite" Bot

Purpose: reference numbers to check a home-built preflop equilibrium against, plus postflop heuristics for multiway pots and for sanity-checking a real-time solver.
Compiled 2026-11-21 from public solver-derived sources, cited inline (full list in Section D).

**How to read this report**
- **Seat mapping.** In 5-max the seats are UTG, CO, BTN, SB and BB. 5-max "UTG" acts with 4 players behind, the same as a 6-max HJ, so **compare your 5-max UTG to 6-max HJ numbers**. CO, BTN, SB and BB map directly.
- **Rake.** Most published cash solves are raked (NL500-style: 5%, capped). Rake makes solvers open and defend tighter and pushes the SB toward raise-or-fold. If your game is **unraked**, expect your solver to be somewhat wider (estimate: +2–4 percentage points (pp) RFI, +3–6pp BB defend) and to limp more from the SB.
- **Est.** marks my own derivation or interpolation, not a published number.
- **Source disagreement.** Sources differ by a few pp because of tree size (sizes allowed), rake, and how mixed hands are counted. Treat agreement within ±3pp of RFI or defend % as "validated".

---

## A. PREFLOP

### A1. Raise-first-in (RFI) at 100bb, cash, no ante

| Seat (6-max) | 5-max equiv. | RFI % (BeyondGTO, NL500) | RFI % (PreflopWizard range) | RFI % (PokerCoaching) | Open size |
|---|---|---|---|---|---|
| LJ | (n/a) | 17 | 15–17 (as "UTG") | – | 2.5bb |
| HJ | **UTG** | 22 | 19–22 | 21.4 | 2.5bb (2.0–2.3 in some trees) |
| CO | CO | 28 | 25–28 | 27.8 | 2.5bb |
| BTN | BTN | 42 | 40–45 | 43.5 | 2.5bb (2.0–2.5) |
| SB | SB | 44 (raise only, 3bb) | 39–47 | 62.3 (raise + limp) | 3bb |

Sources: BeyondGTO ranges; PreflopWizard 6-max charts; PokerCoaching preflop charts. ART/GTO's tree opens 2bb (3bb from the SB).

Range strings (PreflopWizard, 100bb):
- **6-max UTG/LJ core (~16%):** `22+, A2s+, K9s+, Q9s+(QTs+), JTs, T9s, AJo+, KQo`. The source string reads "AA-22 AKs-A2s KQs-K9s QJs-QTs JTs T9s AKo-AJo KQo".
- **HJ = 5-max UTG (~20–22%):** the LJ range plus `K8s, Q9s, J9s, 98s, 87s, 76s, ATo, KJo, QJo`.
- **BTN (~42–45%):** the CO range plus `J8s, T7s, 96s, 85s, 74s, 64s, 53s, K9o, Q9o, J9o, T9o, A6o–A2o`.
- **CO (~27%), Est. string:** `22+, A2s+, K6s+, Q8s+, J8s+, T8s+, 97s+, 87s, 76s, 65s, A8o+, A5o, KTo+, QTo+, JTo`.

**SB limp vs raise at 100bb cash.** Sources disagree, and the difference comes from rake and tree design:
- GTOPreflop (raked, 5% rake with a 4bb cap): fold 54.3%, **limp 2.3%**, raise to 3bb 43.4%.
- Simplified trees (BeyondGTO) don't allow a limp: raise 44% to 3bb.
- PreflopWizard claims 25–40% of the SB range limps in solver solutions. That figure is likely from unraked or ante trees; treat it as the upper bound.
- Ante MTT at 100bb (12.5% ante): limp 86%, raise 5.6%, fold 8.4%. The ante makes limping dominant.
- **For your unraked, no-ante 5-max game, Est.:** expect a mixed SB strategy of roughly 30–40% raise and 10–25% limp. If your solver's SB is limp-heavy (>50% limp) with no ante, recheck it.
- BB vs an SB limp (100bb): raises about 40% (40.4% cash, 41.6% ante MTT), with a polar raising range.

### A2. RFI by stack depth (MTT chip-EV, ante; 8-handed source)

No public source gives cash, no-ante RFI at 10–40bb. The closest is BeyondGTO's MTT chip-EV table, below. Use the HJ, CO, BTN and SB columns.

| Stack | HJ (5-max UTG) | CO | BTN | SB (total played) |
|---|---|---|---|---|
| 10bb | 28% | 33% | 41% (≈33% as a jam) | 79% |
| 15bb | 24% | 29% | 38% (≈19% as a jam) | 83% |
| 20bb | 26% | 32% | 42% | 84% |
| 25bb | 28% | 34% | 45% | 84% |
| 40bb | 29% | 37% | 52% | 83% |
| 100bb | 28% | 36% | 56% | 87% |

Source: BeyondGTO ranges page (MTT, chip-EV, ante).

**Removing the ante, Est.:** cut these by roughly 15–25% relative. For example, BTN at 100bb goes from 56% to the cash ~42–45%, and SB "total played" from 87% to ~45–60%. The SB limp-heavy pattern mostly disappears without an ante.

**Open size by depth** (GTO Wizard "How stack sizes change your range", UTG, MTT):

| Depth | Open size | Notes |
|---|---|---|
| 100bb | 2.3bb | UTG range 16.5% |
| 50bb | – | 17.7% |
| 30bb | 2.1bb | 22 and 33 never played |
| 20bb | 2.0bb (min-raise) | weakest pair played is 66 |
| 17bb | – | 15.8% |
| 14bb | – | min-raise 7.5%, limp 4.6%, some shoving |
| 5bb | – | jam or fold only |

**SB first-in by depth** (GTOPreflop, ante MTT):

| Depth | Limp | Raise | Jam |
|---|---|---|---|
| 10bb | 29.0% | – | 49.1% |
| 15bb | 49.9% | 11.2% (2.5bb) | 23.2% |
| 20bb | 58.0% | 16.9% (3bb) | 11.9% |
| 25bb | 60.6% | 21.4% | 5.6% |
| 40bb | 59.2% | 25.5% (3.5bb) | 0 |

Without an ante, expect a lower limp share and a higher raise/jam share (Est.).

**Rough jam/fold thresholds:**
- Open-jamming becomes part of equilibrium at about 14–15bb first-in (GTO Wizard).
- At about 20bb, the 3-bet jam is the dominant re-raise.
- At 20bb, the PreflopWizard UTG open-jam is about `77+, ATs+, AQo+, KQs`.
- Red Chip heuristic for a 20bb 3-bet jam: worth it when the open is ≥1/10 of the stack IP, or ≥1/12 OOP.

### A3. Facing an open: defend, 3-bet and cold-call (100bb, cash, 2.5x opens, SB opens 3x)

BeyondGTO single tree (NL500):

| Spot | 3-bet | Call | Fold | Defend |
|---|---|---|---|---|
| CO vs HJ (5-max: CO vs UTG) | 8.0 | 5.3 | 86.7 | 13.3 |
| BTN vs HJ (5-max: BTN vs UTG) | 8.2 | 7.8 | 84.0 | 16.0 |
| BTN vs CO | 10.4 | 8.8 | 80.8 | 19.2 |
| SB vs HJ | 7.4 | 5.3 | 87.4 | 12.6 |
| SB vs CO | 9.1 | 4.5 | 86.4 | 13.6 |
| SB vs BTN | 13.2 | 5.2 | 81.7 | 18.4 |
| BB vs HJ (5-max: BB vs UTG) | 7.5 | 23.1 | 69.4 | 30.6 |
| BB vs CO | 10.4 | 26.3 | 63.3 | 36.7 |
| BB vs BTN | 13.4 | 31.7 | 54.9 | 45.1 |
| BB vs SB (3x) | 16.9 | 38.7 | 44.5 | 55.5 |

The BB numbers above come from a raked tree. Other trees give wider BB defense:
- **ART/GTO (2bb opens):** BB vs BTN is 3-bet 10% (to 9.5bb), call 51.1%, fold 38.9%. BB vs HJ is 5.1% / 36% / 59%. BB vs SB (3bb) is 20.3% / 32.3% / 47.4%.
- **GTOPreflop (cash):** BB vs SB 3bb defends 50.0% (call 33.8%, 3-bet to 10bb 16.2%).
- **PreflopWizard (generic):** BB defend ~54% vs HJ, ~58% vs CO, ~65% vs BTN, ~55% vs SB.

**Validation band for BB vs BTN 2.5x, 100bb:**
- Raked: 45–50% defend.
- Unraked or 2bb opens: 55–65% defend.
- 3-bet share: 10–14% in both cases.

**3-bet sizes (BeyondGTO, 100bb):**
- IP (CO or BTN vs an earlier open): 6.25bb, i.e. 2.5x the open.
- OOP from the blinds vs a 2.5bb open: 7.5bb (3x).
- BB vs SB's 3bb open: 9bb (3x).
- ART/GTO uses 9.5–10bb vs 2bb opens (about 5x, larger because it's OOP and has dead money).
- Rule of thumb: about 3x IP, 3.5–4x OOP (more vs a min-raise).

**3-bet share of the continuing range.** Squeezing from the SB is almost pure 3-bet-or-fold:
- SB vs BTN: 72% of continues are 3-bets.
- BTN vs CO: 54%.
- BB: 22–30%.

**3-bet jam ranges at 15–30bb (Est., built from push/fold math and GTO Wizard qualitative notes; not published cash numbers):**

| Eff. stack | 3-bet jam vs BTN 2–2.2x open (from blinds) | vs HJ/CO open |
|---|---|---|
| 15bb | ~22–28%: `22+, A2s+, K9s+, QTs+, JTs, A7o+, KTo+, QJo` | ~15%: `33+, A7s+, KTs+, A9o+, KQo` |
| 20bb | ~15–18%: `22+, A2s+, KTs+, QJs, A8o+, KJo+` (mixing small pairs) | ~10%: `55+, A9s+, KQs, ATo+, KQo` |
| 25bb | ~11–13%: `44+, A8s+, A5s, KTs+, ATo+, KQo` | ~7%: `77+, AJs+, AQo+` |
| 30bb | ~8–10%. Small 3-bets start replacing jams; AA/KK sometimes flat. | ~5% |

Red Chip notes that at about 20bb solvers often flat premiums (AA, KK) rather than jam.

### A4. Facing a 3-bet (100bb): fold, call, 4-bet

BeyondGTO:

| Opener vs 3-bettor | Fold | Call | 4-bet |
|---|---|---|---|
| HJ vs CO (6.25bb) | 26 | 59 | 15 |
| HJ vs BTN | 23 | 61 | 16 |
| HJ vs SB/BB (7.5bb) | 26 | 64 | 10 |
| CO vs BTN | 27 | 57 | 16 |
| CO vs SB | 27 | 64 | 9 |
| CO vs BB | 31 | 57 | 12 |
| BTN vs SB | 32 | 58 | 10 |
| BTN vs BB | 33 | 56 | 10 |
| SB vs BB (9bb) | 47 | 38 | 16 |

GTOPreflop BvB has the SB vs BB's 3-bet at fold 63.6%, call 21.4%, 4-bet to 27bb 15.0%. A larger 3-bet means more folds.

These numbers are low compared with typical human fold-to-3-bet stats (about 45–60%). The reason is that the 3-bet sizes are small (2.5–3x). With larger 4x OOP 3-bets, expect fold-to-3-bet of 40–50% (Est.).

**4-bet benchmarks:**
- PreflopWizard, as % of hands facing a 3-bet: EP 2–4%, HJ 3–5%, CO 5–7%, BTN 7–10%, SB vs BTN 10–14%.
- Sizes: IP 2.2–2.5x the 3-bet, OOP 2.5–3x. At 50–70bb, the 4-bet is a jam or near-jam.
- Typical 4-bet range (BTN vs CO):
  - Value: `QQ+, AK` (some JJ and AQs vs wide 3-bettors).
  - Bluffs: `A5s–A2s` (blockers), some `KQs, QJs`.
  - Don't 4-bet: offsuit broadways and 88–99; flat these.
- Facing a 4-bet: AA and KK jam or call, QQ and AK mix, JJ and TT mostly call (100bb) or fold. At ≤40bb, any 4-bet commits you.

### A5. Chip-EV Nash push/fold

**(a) Heads-up SB vs BB, NO ante** (PokerLevelUp; matches HRC-style Nash):

| Stack | SB jam % | BB call % |
|---|---|---|
| 5bb | ~71 | ~62 |
| 8bb | ~62 | ~45 |
| 10bb | 58.1 | 37.6 |
| 12bb | ~53 | ~33 |
| 15bb | 45.4 | ~29 |
| 20bb | ~40 | ~22 |

Pailiku gives lower figures (10bb: 52.9 / 34.2; 15bb: 41.2 / 25.2). That is probably hand-class or combo-weighting differences; treat ±5pp as the noise band.

With a BB ante at 10bb, the SB jam rises to about 71% and the BB call to about 53%.

**(b) 6-max first-in jam, 1bb BB ante** (Deepfold, chip-EV). Use the HJ row as 5-max UTG.

| Stack | UTG(6m) | HJ | CO | BTN | SB |
|---|---|---|---|---|---|
| 5bb | 37.0 | 45.1 | 54.1 | 68.6 | 100 |
| 10bb | 23.1 | 29.7 | 37.3 | 53.5 | 68.3 |
| 12bb | 21.0 | 25.2 | 34.8 | 50.2 | 65.0 |
| 15bb | 15.7 | 22.2 | 29.1 | 41.8 | 57.8 |
| 20bb | 12.4 | 16.6 | 22.5 | 35.4 | 51.1 |
| 25bb | 9.4 | 12.1 | 19.6 | 31.5 | 43.6 |

Selected range strings (Deepfold, 1bb BB ante):
- **10bb HJ 29.7%:** `22+, A2s+, K4s+, Q8s+, J9s+, T9s, A4o+, K9o+, QTo+, JTo`
- **10bb CO 37.3%:** `22+, A2s+, K2s+, Q5s+, J7s+, T8s+, 98s, 87s, A2o+, K8o+, Q9o+, JTo+, T9o`
- **10bb BTN 53.5%:** `22+, A2s+, K2s+, Q2s+, J4s+, T6s+, 96s+, 86s+, 75s+, 65s, 54s, A2o+, K2o+, Q7o+, J8o+, T8o+, 98o, 87o`
- **15bb BTN 41.8%:** `22+, A2s+, K2s+, Q4s+, J7s+, T7s+, 97s+, 87s, 76s, 65s, 54s, A2o+, K6o+, Q9o+, J9o+, T9o`
- **15bb SB 57.8%:** `22+, A2s+, K2s+, Q2s+, J2s+, T5s+, 95s+, 85s+, 75s+, 65s+, 54s, A2o+, K2o+, Q4o+, J8o+, T8o+, 98o, 87o`

**BB call vs a jam, 1bb BB ante (Deepfold):**

| Stack | vs HJ | vs CO | vs BTN | vs SB |
|---|---|---|---|---|
| 10bb | 26.4 | 29.7 | 43.6 | 49.3 |
| 15bb | 14.2 | 20.1 | 29.1 | 37.0 |
| 20bb | 9.7 | 13.1 | 21.9 | 30.3 |

Selected call strings:
- **10bb BB vs SB:** `22+, A2s+, K2s+, Q2s+, J6s+, T7s+, 98s, A2o+, K2o+, Q5o+, J8o+, T9o`
- **15bb BB vs BTN:** `22+, A2s+, K6s+, Q9s+, JTs, A2o+, K9o+, QTo+`
- **20bb BB vs BTN:** `22+, A2s+, K9s+, QJs, A5o+, KTo+`

**(c) 6-max jam with a small (0.125bb per player) ante** (PushFoldTrainer, 10bb). This is the closest public match to a no-ante game:

| Seat | Jam % | Range |
|---|---|---|
| UTG(6m) | 22 | `22+, A2s+, K9s+, Q9s+, J9s+, T9s, 98s, A9o+, KJo+` |
| HJ | 28 | `22+, A2s+, K9s+, Q9s+, J9s+, T8s+, 98s, A7o+, A5o, KJo+, QJo` |
| CO | 33 | `22+, A2s+, K7s+, Q9s+, J8s+, T8s+, 98s, 87s, A2o+, KTo+, QJo, JTo` |
| BTN | 40 | `22+, A2s+, K3s+, Q7s+, J8s+, T7s+, 97s+, 86s+, 76s, 65s, A2o+, K9o+, QTo+, JTo` |
| SB | 65 | as published |

PushFoldTrainer's exploit variants for the BTN: jam 52% vs a tight BB, 38% vs a loose BB.

**5-max NO ante 10bb first-in jam, Est.:**

| Seat | Est. jam % |
|---|---|
| UTG (=HJ) | ~25–27% |
| CO | ~31–33% |
| BTN | ~38–42% |
| SB | ~55–60% (equal to HU Nash) |

BB call vs SB is about 37–38%. Vs BTN it is about 28–32%, vs UTG about 18–22%.

Break-even BB call equity (no ante):
- 10bb vs SB jam: 9 to win 11 → 45%.
- 10bb vs BTN jam: 9 to win 11.5 → 43.9%.
- With a 1bb BB ante: ~40–42%.

---

## B. POSTFLOP SOLVER HEURISTICS

### B0. Typical SPRs (Est., computed)

| Pot type | 100bb | 20bb |
|---|---|---|
| SRP BTN 2.5x vs BB call (pot 5.5) | ~17.7 | 2x open (pot 4.5): ~4.0 |
| 3-bet pot IP (CO 2.5 → BTN 6.25, call; pot ~14) | ~6.6 | – (mostly jam/fold) |
| 3-bet pot OOP (BTN 2.5 → BB 7.5–11, call; pot 15.5–22.5) | 4–6 | 3-bet to 5, call: pot ~10.5, SPR ~1.4 |
| 4-bet pot (to ~22–25, call) | ~1.5 | n/a |

At 20bb almost every pot is low-SPR, so the "commit" logic in B5 dominates.

### B1. Flop c-bet frequency and sizing

**Aggregates across all flops:**

| Matchup (100bb cash unless noted) | Bet % | Small (~33%) | Large (~75%) | Source |
|---|---|---|---|---|
| BTN vs BB SRP (IP) | 85.2 | 60.8 | 24.4 | ART/GTO (2bb opens, simple tree) |
| UTG vs BB SRP | 84.2 | 60.6 | 23.5 | ART/GTO |
| SB vs BB SRP (OOP) | 57.7 | 44.7 | 13.0 | ART/GTO |
| BTN vs BB, 1,755 flops, General solution | ~53 | – | – | GTO Wizard |
| BTN vs BB, 100bb dynamic sizing | 54.3 | 36.9 (small) | 17.5 (pot) | GTO Wizard |
| BTN vs BB, 40bb MTT | ~75 | ~54 small | ~10+ large/OB | PokerStrategy using GTOW |
| SB vs BB, 40bb MTT | ~58 | – | – | PokerStrategy |
| 4-bet pots BTN/CO vs BB | 77–79 | – | – | ART/GTO |
| 4-bet pot SB vs BB | 89 | – | – | ART/GTO |

**Why the BTN vs BB numbers differ so much (53% vs 85%).** It depends on whether the BB may donk-lead, and on how many sizes the tree allows. Simplified two-size trees inflate IP c-bet frequency. **Validation band for an IP SRP c-bet: 50–85%**, depending on tree. The OOP SB as PFR should be clearly lower, at 45–60%.

**By texture (BeyondGTO, c-bet % per flop):**
- 3-bet-pot columns: the BB or SB is the OOP 3-bettor.
- "Small" = share of c-bets made with the ~25–33% size.
- SRP sizes are ~1.4bb (≈25% pot) and ~4.4bb (≈80%); 3-bet pot sizes are ~33% and ~100%.

| Flop | Texture | BTN vs BB | CO vs BB | HJ vs BB | BB vs BTN 3BP (OOP) | SB vs BTN 3BP (OOP) | Small share |
|---|---|---|---|---|---|---|---|
| K72r | K-high dry | 98 | 99 | 99 | 98 | 99 | 88% |
| KK3r | paired high | 99 | 100 | 99 | 98 | 100 | 98% |
| A83r | A-high dry | 78 | 95 | 97 | 96 | 99 | 97% |
| AK7r | A-high, 2 broadway | 72 | 81 | 87 | 81 | 97 | 54% |
| QJTr | broadway connected | 81 | 97 | 87 | 97 | 96 | 48% |
| 942r | low dry | 58 | 72 | 95 | 96 | 98 | 49% |
| 663r | low paired | 71 | 63 | 73 | 92 | 97 | 89% |
| 873tt | low two-tone | 55 | 60 | 65 | 64 | 53 | 35% |
| Q95tt | Q-high two-tone | 53 | 57 | 57 | 54 | 52 | 24% |
| A52r | A-high wheel | 52 | 56 | 57 | 43 | 67 | 91% |
| AK4tt | A-high two-tone | 45 | 54 | 58 | 40 | 53 | 14% |
| 987r | middling connected | 48 | 61 | 53 | 45 | 4 | 80% |
| T98 mono | monotone | 55 | 53 | 49 | 22 | 12 | 95% |
| 543r | low connected | 49 | 48 | 52 | 28 | 27 | 72% |
| **Avg** | | 64.5 | 70.3 | 72.5 | 67.5 | 67.5 | |

**Texture rules (GTO Wizard IP c-bet heuristics, plus the above):**
1. **High-card dry (K-high, Q-high, A-high rainbow):** bet very often (75–100%), small (25–33%). A-high is bet slightly less than K/Q-high by the BTN vs BB, because the BB has many Ax.
2. **Paired boards:** bet *more* often than unpaired (often 70–100%), almost always small.
3. **Monotone:** "drastic decrease" in frequency and size. About 50% IP SRP, and only 10–30% for an OOP 3-bettor; small size.
4. **Two-tone:** lower frequency (50–60%) and more polar. A large size is used more (small share 14–35%).
5. **Low/middle connected (543, 654, 987):** lowest frequency (45–50% IP SRP, under 30% OOP 3-bettor). When betting, either a small "range-protection" size or a polar large bet/overbet; disconnected low boards like 852 attract overbets.
6. **Size by connectivity (GTO Wizard):** disconnected boards use 33% often, and 130% overbets are also common. On OESD-possible boards, 66% sees more use and overall frequency drops.
7. **SB as OOP PFR (SRP):** checks a substantial part of its range at all depths. Small bets are the most used size. A/K-high and low-paired boards are bet most. Middle-card flops get bet larger and more polar (overbets ~125% at 60bb; ~75% at 30bb).

**3-bet pots:**
- The OOP 3-bettor c-bets **more** at shallower stacks.
- At SPR <4, small bets can be as small as ~10% pot.
- Deeper 3-bet pots rarely bet more than half pot on the flop.
- High dry flops: 80–100% c-bet OOP. Ace-high: ~60% small (mypokercoaching). Low dry: ~50/50 bet vs check. Low paired: check ~35%.
- IP 3-bettor (GTO Wizard):
  - A93r, BTN vs UTG: 55% equity, checks often.
  - A93r at 40bb: bets 10% pot with more than half its range.
  - 552r at 40bb: c-bets the entire range small.

### B2. Turn and river

**Turn barrels:**
- No clean public aggregate exists.
- After a flop c-bet is called, solvers typically barrel **~45–60%** of the time IP. Example: SB vs BB, one turn, barrels ~58% of range while checking ~56% of its draws. **Est.:** BTN vs BB ~50%.
- Barrel more on overcards that favour the PFR (A/K when the PFR has more of them) and on blanks after polar flop bets.
- Barrel less on cards that complete low straights/flushes for the caller, and on turned kings when the caller is capped otherwise but holds Kx.
- Default turn size 60–75%. Overbets appear on turns where the bettor has a nut advantage over a capped range; e.g. UTG vs BB on K84 at 100bb mostly checks or overbets. At 20bb the same spot uses 50% pot.

**River bet math (single bet, bluffs with 0% equity):**

| Bet size s (× pot) | Bettor bluff share s/(1+2s) | Bluff : value | Caller MDF 1/(1+s) | Alpha s/(1+s) |
|---|---|---|---|---|
| 0.25 | 16.7% | 1 : 5 | 80.0% | 20.0% |
| 0.33 | 20.0% | 1 : 4 | 75.2% | 24.8% |
| 0.50 | 25.0% | 1 : 3 | 66.7% | 33.3% |
| 0.75 | 30.0% | 1 : 2.33 | 57.1% | 42.9% |
| 1.00 | 33.3% | 1 : 2 | 50.0% | 50.0% |
| 1.50 | 37.5% | 1 : 1.67 | 40.0% | 60.0% |
| 2.00 | 40.0% | 1 : 1.5 | 33.3% | 66.7% |
| 3.00 | 42.9% | 1 : 1.33 | 25.0% | 75.0% |

**River frequency heuristics:**
- River betting frequency for the aggressor after bet-bet is typically ~40–55% (Est.).
- Solver rivers are strongly **polar**: either a small block/thin bet (25–33%) or large/overbet (100–200%). Medium sizes are used much less vs a GTO opponent.
- Vs a calling station, the optimal mix shifts to medium (40%/100%) and **never overbets** (GTO Wizard calling-station article).
- Overbet frequency rises flop → turn → river. Overbet when your range has more nuts and the opponent is capped.

### B3. Defender: check-raise, donk, MDF

**Flop check-raise:**
- BB vs BTN small c-bet: ~17.5% averaged over all flops (40bb, GTOW report via PokerStrategy). Favoured on medium paired boards with a flush draw, and on low connected boards.
- 100bb, BB vs a 1/3 c-bet: **Est. 10–15%** aggregate, highest (20–30%) on low connected/two-tone boards, lowest (<8%) on A/K-high dry.
- Monotone: lower check-raise frequency, small raise sizes.

**Donk betting:**
- BB vs BTN: ~2% across all flops (40bb MTT), and 98% check (PokerStrategy).
- Donks are concentrated on low connected boards (654, 765) where the caller has the straights and the PFR's range is weak.
- Turn donks happen mainly on 2–6 cards that hit the BB's range.
- 3-bet pots (CO calling a BTN 3-bet): the caller leads ~5% of flops.
- Practical guidance from GTO Wizard writers is "never donk" unless studied. **A bot can safely set donk ≈ 0 in HU SRPs, with a small leading range on 5–7-high connected flops.**

**MDF vs actual solver defense (GTO Wizard "MDF & Alpha"):**
- Solvers follow MDF closely **in position**, and over-fold **out of position** on average. For example, BB vs BTN over-folds to all flop sizes, because the OOP range realises less equity. SB vs BB is closer to MDF.
- CO vs BB on QQ3r, facing a 33% c-bet: MDF says fold ≤25%; the solver folds **~50%**.
- River example: an OOP 3-bettor facing an 87% pot jam has MDF 53.5%; the solver defends **10.8%**. The bettor's range is nut-heavy and the defender's is bluff-catchers.
- 4-bet pot, BB facing a 134% flop jam: MDF says call 43%; the solver calls ~53%, about 10pp *over* MDF.
- **Sanity rule for your real-time solver:** defend frequency within roughly −25pp to +10pp of MDF is normal. Persistent defense *above* MDF facing big river bets, or under-defense facing tiny flop bets with an uncapped range, is suspicious.

**Multiway MDF (GTO Wizard):**
- The average per-player defend share is 1 − α^(1/n).
- 10% pot bet: heads-up defend ~91%; with 8 defenders, required total defense ~26%.
- 125% overbet: 44% heads-up vs ~25% each when 3-way.

### B4. Low SPR (<3)

| SPR | Break-even equity to call an all-in (pot P, stack = SPR·P) | Solver behaviour |
|---|---|---|
| 1 | 33% | Any pair or decent draw gets it in; very small flop bets or a jam; little or no bluffing needed |
| 2 | 40% | Top pair or better stacks off; most second pairs, most flush draws, OESD + backdoor flush draw (BDFD) call a jam. The jammer rarely jams at equilibrium. |
| 3 | 43% | Top pair good kicker+ commits; strong draws commit |
| ~4–5 | ~44–45% | Top pair is "dicey"; NFD marginal; OESD without a flush draw folds |
| ~16 (100bb SRP) | ~48% | Top pairs and NFDs are indifferent vs a flop jam |

Source: GTO Wizard SPR article (14bb SRP, J85 example).

**Operational rules at SPR <3:**
- Use small sizes (10–33%) on the flop, or check-jam.
- Bet sizing collapses to "bet once, jam next street". A 1/3-pot flop bet at SPR 2 makes the turn jam about pot-sized.
- Geometric sizing to get all-in over n streets: bet fraction f = ((1 + 2·SPR)^(1/n) − 1)/2.
  - SPR 2, 2 streets: f ≈ 0.62 pot per street.
  - SPR 1.4, 2 streets: f ≈ 0.48.

### B5. Multiway (3-way) heuristics

| Aspect | Heads-up | 3-way | Source |
|---|---|---|---|
| PFR c-bet frequency | 50–85% | **~25–45%** (Est.); can be as low as ~12% in specific spots | PokerNews/GTOW example |
| OOP player | mixes leads/checks | checks almost everything without a made hand | PokerNews/GTOW |
| BTN facing a ¼-pot CO c-bet, T74tt | fold 10 / call 73 / raise 17 | fold 31 / call 39 / raise 30 | GTOW "Monkey in the Middle" |
| BTN on K72r (3-way) | – | raise ~16, call ~54 | same |
| BB folds after a CO raise | – | ~85% (vs ~45% if CO calls) | same |
| Bluffs | ~1/3–1/4 of bets | much fewer; bluffs need real equity (strong draws, backdoors + overcards) | GTOW 10 tips |
| Value threshold | top pair weak kicker often bets 2–3 streets | top pair good kicker+ for multi-street value; second pair mostly checks (Est.) | GTOW |
| Defense | near MDF | each player folds much more (α^(1/n)) | GTOW |
| Sizing | 25–33% common | "smaller multiway" is the norm, but larger (50–66%) appears on A/K-high and paired boards where the PFR holds more top pairs | GTOW 3-way solving post |

Equity drops sharply multiway: an overpair with ~60% equity HU can fall to the low-40s against three calling ranges. Raise for equity denial in the middle position (the "monkey in the middle" raises 30% on T74tt to fold out the BB).

---

## C. TOP-LEVEL HUMANS vs GOOD REGULARS, and EXPLOITING WEAK PLAYERS

### C1. What separates the top tier (synthesis)

**Strategic:**
1. **Ranges and frequencies, not hands.** Top players think in terms of whole-range construction and the "why" behind solver lines, rather than copying plays (Galfond).
2. **Deliberate, calculated deviation.** They find a pool leak, identify its cause (e.g. underbluffing *causes* overfolding), and take the complementary side. This is Galfond's "adaptive equilibrium". Good regulars often know GTO baselines but deviate on feel or not at all.
3. **Fast, evidence-weighted adjustment.** They move off baseline on small samples when the exploit is cheap if wrong, e.g. a 1/2-pot bluff only needs 33% folds. They move slowly when the exploit is costly if wrong, e.g. hero-folding nutted hands.
4. **Use of polar sizing and overbets.** They use them where they have a nut advantage. Regulars over-use medium "default" sizes.
5. **Mixing and unpredictability** vs observant players, and pure exploitation vs unobservant ones.

**Psychological:**
- Tilt resistance: recognising tilt early and stopping, rather than "never tilting" (PokerCoaching tilt guide).
- Results-independence: judging decisions by EV, not outcome.
- Stamina and focus over long sessions.
- Table selection: an elite edge comes as much from game choice as from skill.

### C2. Exploit table (directions from sources; magnitudes Est. unless cited)

| Opponent type / observed leak | Adjustment | Rough magnitude |
|---|---|---|
| **Calling station** (calls flop/turn too much, rarely raises) | Widen value, cut bluffs to near 0 on the river; medium sizes (40–100%), no overbets; c-bet more for thin value | GTOW: UTG flop c-bet 83% vs station vs 71% vs GTO (¼-pot tree); river bluffs → ~0; thin value 1–2 hand strengths lower (Ax-weak kicker / second pair for 1 street) |
| **Nit** (overfolds, under-raises) | Bluff more, especially flop small c-bets at 25%; barrel turns **less** unless the card favours you; fold to their raises | GTOW: extra c-bets all 25% pot; turn barrels reduced; fold to raises +10–20pp over baseline (Est.) |
| **Maniac** (bets/raises too much) | Check more, call down wider, raise for value more, never lead into them; drop your own c-bet frequency | GTOW: maniac model bets +6% pot incentive; GTO checks back ~20% vs maniac ~0%; CO leads 5% → 0% vs maniac |
| **Passive player raises** (river raise, turn check-raise) | Over-fold bluff-catchers; low-stakes pools underbluff river raises | Fold one-pair hands to river raises far above MDF (bluff-catcher defense −20 to −40pp, Est.) |
| **Pool over-folds rivers** | Bluff more on rivers | Overfold ~14% vs solver at low stakes (single source; treat as Est.); a ½-pot bluff needs only 33% folds |
| **Limpers** | Iso-raise: 4bb + 1bb per limper IP (+1bb OOP); iso wider IP vs weak-passive limpers; tighten iso vs sticky never-folders and value-heavy | Iso range ~1.5× the normal RFI from that seat vs a recreational limper (Est.) |
| **Tilted opponent** | Keep a solid baseline; value-bet bigger, stop bluffing, call down wider vs over-aggression, trap more; revert once they settle | Value sizes +25–50% (Est.); bluffs → ~0 for the episode |
| **Short-stacked weak player** | Push/fold exploit: jam wider vs tight callers, tighter vs loose callers | PushFoldTrainer: BTN 10bb jam 40% GTO → 52% vs tight BB, 38% vs loose |

### C3. Bot implementation notes (Est.)

- **Bayesian opponent model.** Start at GTO priors and update VPIP/PFR/fold-to-cbet/AF tags with roughly 30–100 hand pseudo-counts. Apply cheap exploits (bluff frequency vs folders) after ~20–30 observations. Apply expensive ones (hero-folds, removing bluff-catchers) only after strong evidence or population priors.
- **Bounded deviation.** Use node-locking or a "restricted Nash response". Mix the GTO strategy with the best response at weight w ∈ [0, 0.7] scaled by confidence; this limits exploitability.
- **Multiway default.** Tighten value thresholds by about one hand-class and cut pure bluffs by more than half vs the HU strategy.

---

## D. Sources

- BeyondGTO ranges (RFI, MTT depth table): https://beyondgto.com/ranges
- BeyondGTO defense matrix: https://beyondgto.com/defense and https://beyondgto.com/defense/bb-vs-btn
- BeyondGTO 3-bet study (3-bet/call/fold, fold-to-3-bet, 4-bet): https://beyondgto.com/blog/3-bet-poker-strategy
- BeyondGTO c-bet by board: https://beyondgto.com/spots
- PreflopWizard 6-max charts: https://www.preflopwizard.app/blog/6-max-preflop-charts
- PreflopWizard 4-bet guide: https://www.preflopwizard.app/blog/poker-4bet-strategy
- PokerCoaching preflop charts: https://pokercoaching.com/preflop-charts/
- ART/GTO BB defense: https://artgto.com/learn/ranges/big-blind-defense/
- ART/GTO flop reports: https://artgto.com/learn/flop-reports/
- GTOPreflop blind-vs-blind: https://gtopreflop.com/posts/blind-vs-blind-strategy
- Deepfold push/fold chart (1bb BB ante): https://deepfold.co/en/training/push-fold-chart
- PushFoldTrainer 10bb (0.125 ante): https://www.pushfoldtrainer.com/guides/10bb-push-fold-chart
- PokerLevelUp HU push/fold (no ante): https://pokerlevelup.com/learn/push-fold-charts
- Pailiku HU push/fold: https://pailiku.com/push-fold
- GTO Wizard, How stack sizes change your range: https://blog.gtowizard.com/how-stack-sizes-change-your-range/
- GTO Wizard, Flop heuristics IP c-betting: https://blog.gtowizard.com/flop-heuristics-ip-c-betting-in-cash-games/
- GTO Wizard, SB c-betting in SRP: https://blog.gtowizard.com/aggregate-flop-strategy-sb-c-betting-in-srp/
- GTO Wizard, C-betting IP in 3-bet pots: https://blog.gtowizard.com/c-betting-ip-in-3-bet-pots/
- GTO Wizard, C-betting OOP in 3-bet pots: https://blog.gtowizard.com/c-betting-oop-in-3-bet-pots/
- mypokercoaching, OOP 3-bet pot dry flops: https://www.mypokercoaching.com/c-betting-out-of-position-in-3-bet-pots-dry-flops/
- PokerCoaching, paired boards in 3-bet pots: https://pokercoaching.com/blog/c-betting-on-paired-boards-in-3-bet-pots/
- GTO Wizard, MDF & Alpha: https://blog.gtowizard.com/mdf-alpha/
- GTO Wizard, Stack-to-pot ratio: https://blog.gtowizard.com/stack-to-pot-ratio/
- GTO Wizard, Monkey in the Middle (3-way): https://blog.gtowizard.com/monkey-in-the-middle-3-way-pot-heuristics/
- GTO Wizard, 10 tips for multiway pots: https://blog.gtowizard.com/10-tips-multiway-pots-in-poker/
- GTO Wizard, 3-way solving launch: https://blog.gtowizard.com/now_live_3_way_solving_nodelocking_2_0_and_50k_icm_ft_sims/
- PokerNews multiway GTOW hand: https://www.pokernews.com/strategy/struggling-in-multiway-pots-gto-wizard-shows-the-answer-51069.htm
- PokerStrategy, Common Spots BTN vs BB: https://www.pokerstrategy.com/news/content/Common-Spots-BTN-vs-BB_128759/
- PokerStrategy, Common Spots SB vs BB: https://www.pokerstrategy.com/news/content/Common-Spots-SB-vs-BB_128839/
- GTO Wizard, Is donk betting for donkeys: https://blog.gtowizard.com/is-donk-betting-for-donkeys/
- GTO Wizard, Flop heuristics defending blinds (MTT): https://blog.gtowizard.com/flop-heuristics-for-defending-the-blinds-in-mtts/
- GTO Wizard, Principles of turn strategy: https://blog.gtowizard.com/principles-of-turn-strategy/
- GipsyTeam, GTO for dummies: overbets: https://www.gipsyteam.com/news/26-10-2023/gto-for-dummies-overbets
- GTO Wizard, Exploiting Profiles I (calling station): https://blog.gtowizard.com/exploiting-profiles-episode-i-the-calling-station/
- GTO Wizard, Exploiting Profiles II (nit): https://blog.gtowizard.com/exploiting-profiles-episode-ii-the-nit/
- GTO Wizard, Exploiting Profiles III (maniac): https://blog.gtowizard.com/exploiting-profiles-episode-iii-the-maniac/
- Phil Galfond, Understanding your player pool: https://www.philgalfond.com/articles/how-understanding-your-player-pool-can-boost-your-winrate/
- GTO Wizard, Calling down over-bluffed lines at lower limits: https://blog.gtowizard.com/calling-down-the-over-bluffed-lines-in-lower-limits/
- PokerCoaching, tilt: https://pokercoaching.com/blog/poker-tilt/
- PokerStars Learn, exploiting tilt: https://pokerstarslearn.com/lesson/exploit-your-opponents-when-they-are-on-tilt
- Red Chip preflop charts (20bb 3-bet jam heuristic): https://redchippoker.com/preflop-poker-charts/
- ThinkGTO iso-raising framework: https://thinkgto.com/blog/how-to-punish-limpers-isolation-raising-framework

**Known gaps.** No free public source gives:
1. Cash, **no-ante** RFI and 3-bet-jam tables at 15–40bb.
2. Per-texture check-raise tables at 100bb.
3. A published BTN vs BB turn-barrel aggregate.

Those cells are marked Est. and are the best targets for your own solver to fill in.
