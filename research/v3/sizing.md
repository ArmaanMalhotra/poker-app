# v3-sizing: bet sizes and odd bet sizes (heads-up postflop pots)

**In short:** the bet menus were already close to right. The raise size was not. Elite raised to 3x whatever it faced, which makes no sense against a tiny bet, and now raises by a share of the pot. No other menu beat the standard one clearly enough to switch on, and extra sizes often cost more in solve time than they earned.

## How it was measured
- `sim/bench/diag/menucap.js` collects real Elite decision spots (6-max 20bb and 40bb, heads-up 100bb), with Elite's own beliefs.
- `sim/bench/diag/menus.js` solves each spot with every candidate menu at the same solve time. It locks the resulting first action into a much richer tree (up to about 18 root sizes) and reads off the value Elite is guaranteed. The turn tree plays the river, and the flop tree plays the turn and river, both on sampled cards.
- `sim/bench/diag/offsize.js` replays Elite's full answer to a bet of 10%, 25%, 60%, 130% or 300% pot and measures what the bettor gains by using that size.
- All figures are % of the pot, with 95% CIs. Most turn and flop runs used the engine from before the wasm merge.

## Decisions

| Item | Switch | State | Evidence |
|---|---|---|---|
| Raises as a share of the pot after the call | `raisePot: 0.6` | **ON** | below |
| First-bet all-in limit | `jamBet: {1: 2.5}`, `jamBetMw: 1.5` | **ON**, set after the Claude matches | neutral on the flop, below, so it costs nothing and removes the giant shoves |
| Other root menus (blocks, overbets, 1-3 sizes) | `sizeMenu: null` | off | nothing clearly better, below |
| Covering overbets counted at their full size | `bhExcess` (v3-bughunt) | on | my `capExcess` found the same bug and was dropped in the merge |
| Pick 2-3 sizes per spot by a short wide solve | removed | - | no gain on river, turn or flop |

### Raise size (on)
| Where | Gain over 3x | Spots |
|---|---|---|
| River, first to act | +0.064 ± 0.034; +0.049 ± 0.034 on the new engine | 58; 50 |
| River, checked to | +0.100 ± 0.070; +0.022 ± 0.027 (n.s.) on the new engine | 20; 24 |
| River, facing a bet | +0.009 ± 0.006 (new engine) | 35 |
| Turn, facing a 10% bet: Elite's own value | +0.48 ± 0.38 | 8 |
| Turn, facing a 10% bet: what the bettor gains | 1.27 falls by 0.52 ± 0.40 | 8 |
| River, facing a 10% bet: what the bettor gains | 0.22 falls by 0.12 ± 0.14 (n.s.) | 13 |
| Turn, facing normal bets (0.5 / 0.75 raise) | -0.002 ± 0.038 / +0.055 ± 0.055 | 30 |

The river gain holds against a second reference tree that raises 2.5x and 4x (+0.023 ± 0.019 and +0.031 ± 0.022), so it does not come from the reference sharing the new raise style. Two raise sizes were no better than one. The total river loss was only about 0.2% of the pot, so this recovers roughly a quarter of it.

### Bet menus (unchanged)
- **River:** 0.33/0.75/1.5 is hard to beat. One size (0.5 or 0.75) loses 0.2% first to act. Dropping the middle size loses 0.1-0.17%.
- **River blocks and overbets:** 0.2/0.4/0.75/1.25/2.0 first to act looked good on the first 29 fresh spots (+0.033 ± 0.020), but not on 41 more at 35bb (+0.002 ± 0.017). Pooled: +0.014 ± 0.013 at equal iterations, -0.006 ± 0.015 at equal time. Left off.
- **Turn:** 48 spots, base loss 1.8%. Nothing was significantly better, including 0.33/0.75/1.33, and 0.33/0.75 was significantly worse when checked to (-0.43 ± 0.25). Almost all the loss is solve quality, not sizes. With turn solves that play the river (32 spots) the base loss drops to 0.5-0.9% and again no menu wins; pot-share raises are neutral there (-0.01 ± 0.02 first to act).
- **Flop:** 36 spots, and the live leaf dominates everything: a 7.5% loss when checked to. Do not tune flop menus until the new leaf is in.
- **Published benchmark:** GTO Wizard reports a 0.30% average river loss for its single dynamic size against 8 sizes. In the archived log it plays 0.33/0.75/1.33 on flop and turn, and 0.33/0.67/1/1.5/3 on the river.

### All-in as a first bet on the flop
At SPR 2.5-6 the rich reference still jams 4% of the time; Elite's check-down leaf jams 12%, and the k4 leaf 4%. Removing the option changed the value by -0.08 ± 0.40 (check-down) and -0.34 ± 0.55 (k4) on 7 spots. Above SPR 6 nobody jams. So the over-jamming comes from the leaf, not from having the option. If jams persist with the new leaf, `jamBet: {1: 2.5}` removes them.

### Odd sizes
Folding is close to break-even at every size: 0.57 against 0.57 facing 130% pot, 0.72 against 0.75 facing 300%. On the river the bettor gains under 0.1% of the pot from sizes of 25% and up. On the turn it still gains 0.6-1.1% at every size; that was measured with the old k4 leaf and should be re-measured now that turn solves play the river.

## Limits
- These are direct solve measures. No bb/100 match was run for `raisePot`.
- Odd-size samples are small (4-13 spots per size), and about ten menus were compared per street, so single borderline results mean little.
- 3-way and n-way trees keep the 3x raise.

## Next
1. Re-run `menus.js` on the flop with the fitted leaf (`m = {"base": {}, "noJam": {"jamBet": 2.5}, ...}`).
2. Re-run `offsize.js` on the turn with the river played out.
3. Pot-share raises in `Solver3` / `SolverN`.
