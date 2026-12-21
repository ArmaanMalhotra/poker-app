# Overnight Elite work, 20–21 Dec 2026: summary

Three agents worked in parallel from 23:00 to 07:15 London time, each on its own branch. Branch `elite-overnight` merges all three on top of main (c85d91d). **Nothing is on main or the live site yet.** Every change sits behind a CONFIG switch in `js/ai/elite.js`, and a switch is on only where a paired test showed a gain.

Full reports: `hu.md`, `pop.md`, `multi.md` (and their `*-log.md` logs) in this folder.

## What's switched on

| Change | Where it matters | Paired result (bb/100, 95% CI) |
|---|---|---|
| `sbOverLimp`: the small blind may raise when players have limped in front (it was barred before) | 6-max, loose tables | vs Beginner +5.2 ± 3.0 (3,000 deals); vs calling station +7.8 ± 5.0 |
| `limpBBTight` 0.3: the big blind raises fewer weak hands over limpers and checks them instead | 6-max, loose tables | vs Beginner +3.2 ± 1.9 (3,000 deals) |
| `limpSBTight` 0.3: the same rule for the small blind | 6-max, loose tables | vs Beginner +2.8 ± 1.7 (6,000 deals); vs station +3.1 ± 2.6 |
| `deepCapOrder`: bug fix. At 200bb heads-up, AK folded to an open-jam while TT and JJ called | heads-up, 200bb | AK now calls 64% of the time. 7 of 400 LBR deals change (−4.1 ± 6.0, n.s.) |
| `sbV5F` 0.03: bug fix. After 4-betting, the SB folded AK, AQs, KQs and TT to a 5-bet, because the chart read the 5-bet as a 200bb jam | heads-up, 200bb | as above |

**Combined check of the merged branch against main (07:30, same deals):**
- vs Beginner, 6-max 20bb: **+11.9 ± 13.3 bb/100** (200 deals, 100 changed). That matches the agents' summed estimate of about +11.
- vs elite-ref, at 6-max 20bb and at heads-up 20bb: **identical to main** (0 deals changed). The switched-off code really changes nothing, and nothing leaked into the formats these changes shouldn't touch.

Browser check: 6-max Elite tables play in headless Chrome with no JavaScript errors. That test sometimes times out on main as well (main 2 of 4 runs finished, the merged build 3 of 4), so the timeouts come from the test setup, not the new code.

All 19 test files pass. The two new ones (`test_nway`, `test_pop`) were added to `sim/ci.sh`.

## Built but switched off (not proven yet)
- **Multiway solver (`mwnOn`):** a new 3–6 player postflop solver with side pots (`SolverN` in `solver.js`). It works in the browser worker. vs Beginner it scored +1.5 ± 3.0 and +0.4 ± 3.6, not significant. Next step: a 10k-deal test.
- **Population exploit vs the human seat (`pop`):** a capped fold-rate prior that applies only in solves against the human, plus bots fitted to how real players play (`sim/bench/humanbots.js`). The best variant scored +0.75 ± 0.82 on held-out bots (8,000 deals), not significant, with no cost against Advanced, elite-ref or LBR.
  - Key finding: in every player pool, and in your own 190 hands, Elite **underestimates how often players fold to pot-sized or bigger turn and river bets, by 15–30 points**.
  - Real human hands at 20bb are what will settle it. The hand tracker will provide them.
- **Heads-up turn defence (`bbTurnPg`):** the GTO Wizard logs show Elite's big blind folds too often on the turn. Elite's turn folds were worth about +1.6 to +2.1 bb each if it had called, against roughly 0 for GTO Wizard's own folds; that adds up to about 3 bb/100.
  - The fix cut turn folds from 53% to 42% on 395 replayed GTO Wizard spots (+0.74 ± 0.52 bb per spot).
  - But it **loses heavily to the exploitative bot (LBR)**, so it stays off. Next step: make it switch on only when an opponent's showdowns prove its turn bets are bluffier than expected, then confirm with a GTO Wizard run (needs your approval).
- Small-blind bet-size changes, the turn "gift" gadget (`bbGift`) and `limpBB`: no significant effect.

## Caveats
- The 6-max gains are against the app's loose bots (Beginner, calling station), which stand in for loose humans. Against players who never limp, these changes do nothing.
- The heads-up 200bb fixes are bug fixes. Their bb/100 effect is too small to measure on elite-ref (−2.2 ± 19.9 at 200bb).

## Suggested next steps
1. Merge `elite-overnight` to main and deploy (your call).
2. Finish the hand tracker set-up, so real human hands start coming in and can test the population exploit.
3. The adaptive heads-up turn fix, then a GTO Wizard confirmation run (needs approval).
4. A 10k-deal test of the multiway solver.
