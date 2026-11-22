# Tournament mode: simplified plan (BUILT; see README "Tournament mode")

Differences from the plan below, made during the build:
- Blinds start at 10/20 (50bb deep) instead of 25/50, so the early levels are real poker. With 25/50 and 10 hands per level, tournaments lasted only about 36 hands.
- The ante starts at level 4 (50/100).
- Raise amounts snap to $5 while blinds are under 25/50.
- Tournaments average about 47 hands.

## Structure: the same table with three changes
Everything else stays as it is: 5 players, $1,000 each, the same modes (Beginner / Intermediate / Advanced / Mixed), the same UI, and busted players stay out. The three changes:

| | Day (current) | Tournament |
|---|---|---|
| Blinds | Fixed $25/$50 | Go up every **10 hands**: 25/50 → 50/100 → 75/150 → 100/200 → 150/300 → 200/400 → 300/600 → 400/800 → 500/1000… |
| Ante | None | **Big-blind ante** (the BB posts it for the whole table) from level 3, equal to the BB |
| Payout | Keep whatever you have | **Top-heavy: 1st $4,000 · 2nd $1,000 · 3rd–5th $0**. Net = prize − $1,000 buy-in, so +$3,000, ±$0 or −$1,000 |

The rule in one line: **"Win it and take $4,000. Finish second and get your buy-in back."**

The format has no bubble mechanics, payout ladder or prize-money (ICM) maths. With 80/20 the pay jump is small: calling an all-in with 3 left needs about 56% equity instead of 50% (bubble factor 1.25; 65/35 would need 61%). The incentive stays "play to win", which is what makes aggression correct. A tournament lasts about 60–90 hands.

### Why top-heavy means aggressive
- The more of the prize that goes to 1st, the less a gamble costs you relative to what it can win. Under 80/20, chips are worth almost their face value, so a player maximising EV takes every +EV coin-flip.
- Rising blinds make waiting expensive. Each orbit costs a bigger share of your stack, so folding while you wait for a premium hand loses money.
- Antes add dead money to every pot, so stealing the blinds pays more. Open-raising and shoving ranges should widen by about 15–25% compared with the same stack depth without antes.

A good tournament player is therefore looser and more aggressive than the day-mode version of themselves. Most of the mode's character comes from how each personality reacts to these pressures, and that reaction is wrong in different ways for each tier.

## Psychology: what adapts
I'd add three dials to each personality. Each archetype gets a value per tier, sampled with spread like the existing traits.

| Dial | What it means | Low | High |
|---|---|---|---|
| **clockSense** (0–1) | How much it notices rising blinds and adjusts | Plays level 6 like level 1 and blinds out | Adjusts its ranges as the effective stack shrinks |
| **winDrive** (0–1) | Plays for 1st, or to "just get my money back" (2nd place) | Survives, folds to anything | Plays for the $4,000 and accepts variance |
| **pressureResponse** (−1…+1) | How it reacts when its stack is in danger | Freezes and turtles (nit) | Panics into shoving, maniac-style |

### Stage gears
These modify the existing `psyche.mods`, which already changes looseness, aggression, bluffing and fear.

1. **Early (levels 1–2, 20bb or more):** normal play.
   - Beginners feel "it's a long tournament" and play too tight, or too loose because "it's early, chips are cheap".
   - Advanced players keep their edge and avoid flips; `edgeAversion` is full.
2. **Middle (antes start):** the stealing war. Skilled bots notice the dead money, open wider and re-shove over steals. `edgeAversion` falls with depth, because the edge from out-playing people later shrinks as stacks get shorter.
3. **Late (3 left or under 10bb):** push/fold.
   - A high-clockSense bot jams the correct ranges.
   - A low-clockSense bot still limps or min-raises with 6bb.
4. **Heads-up:** the most aggressive stage. The runner-up's money is already locked, so the only question left is 1st, and everyone with any winDrive opens up.

### Tournament-specific emotions
These hook into the existing tilt, fear and mood state.
- **Blind-up jolt:** when the level rises, low-clockSense players often don't react for a few hands. Nervous archetypes react all at once with a burst of shoves ("I have to do something").
- **The level clock:** as M falls below about 6, the pressureResponse dial decides whether the bot freezes or panics. This replaces the current flat short-stack desperation boost.
- **Chip-leader swagger:** the big stack gets more confident and attacks the medium stacks, who fear busting before second place. This is the existing `bullyShort` trait, keyed to stack rank instead of a fixed 12bb.
- **Second-life mode:** after a short-stack double-up, beginners feel safe and tighten again (wrong); regs keep pushing.
- **Knockout high:** busting someone gives a confidence and mood boost for a few hands (looser).
- **"Get my money back":** with 3 left, low-winDrive bots (scared, nitreg, calculator) tighten up to reach 2nd. Once heads-up, their winDrive kicks in and they relax and loosen.
- **Tilt with a deadline:** tilt can't be waited out when blinds rise. A tilted short stack shoves on tilt instead of calling down. Bad-beat tilt on the final 3 is 1.5× stronger.

### By tier (the mistakes that separate them)
- **Beginner:**
  - clockSense 0.1–0.3 (blinds out or panics).
  - winDrive varies a lot by archetype:
    - gambler, reveler and station: high winDrive, too loose
    - scared and calculator: "get my money back", too tight
  - Limps and min-raises at 6bb, and calls shoves with any ace "because it's a tournament".
- **Intermediate:**
  - clockSense about 0.6.
  - Slightly too tight with 3 left (over-respects the small pay jump).
  - Opens too small with 12bb instead of jamming.
  - Nitreg and grinder are the most "money back"-minded, LAG and bully the most aggressive.
- **Advanced:**
  - clockSense 1 and winDrive high.
  - Exploits everyone's fear with 3 left and steals relentlessly once antes start.
  - Its edge aversion fades correctly with depth.

## UI (minimal)
- **Top bar:** "Tournament · Level 3 · 75/150 (ante 150) · next level in 4 hands".
- **Seats:** stacks are also shown in bb, as they are today.
- **Prize line in the side panel:** "1st $4,000 · 2nd $1,000", with the finishing order as players bust.
- **Start screen:** a format toggle, Day or Tournament, above the 4 mode cards.
- **Learner mode:** the situation panel adds level, ante and M (blind pressure). The coach mentions antes ("dead money: steal more") and the "money back" pay jump with 3 left.
- **Results screen:** your finish (1st–5th), your prize, net, and your tournament record (wins, money-backs, average finish).

## Implementation
1. **`engine.js`:**
   - `opts.schedule` and `handsPerLevel`; `startHand` sets the blinds by level.
   - New `'ante'` post, added to `p.total` (dead money) but not `p.bet`.
   - Record the order players bust in. If two bust in the same hand, the bigger starting stack finishes higher.
2. **`game.js`:**
   - `format: 'day' | 'tourney'`, replacing the hard-coded 25/50.
   - `isOver()` when one player is left, then the payout.
   - Save version v2.
3. **`brain.js`:**
   - The context gets `level`, `ante`, `M` and `stage`.
   - `effBB` for the charts uses the ante-adjusted pot.
   - Edge aversion scales with depth.
   - With 3 left, a tiny risk premium (the 80/20 jump) for players with low winDrive. For advanced bots, apply the exact value from a 5-line table (no ICM module needed).
4. **`psyche.js`:**
   - Stage gears plus the three dials in `mods`.
   - Blind-up jolt, knockout high, second-life and tilt-with-deadline events in `afterHand`.
   - Replace the flat short-stack desperation with `pressureResponse`.
5. **`archetypes.js`:** `clockSense`, `winDrive` and `pressureResponse` per archetype, with spread.
6. **`leaks.js`:** add `limpShort`, `openSmallShort`, `blindOut` (low clockSense) and `anyAceTourney`.
7. **`storage.js`:**
   - Separate `db.tourney` slot and `tourneyHistory`.
   - The result goes into the all-time net.
   - Day and tournament can be played on the same date.
8. **`ui.js` / `learn.js`:**
   - Level line, prize line, format toggle, results screen.
   - The `'ante'` post is added to the blind filters, so it doesn't count toward VPIP.
9. **Simulator:**
   - `simulate.js tourney=1`: finish distribution and ROI per tier.
   - Check that the higher tier finishes above the lower one, and that VPIP and aggression rise by stage.
   - Tune the three dials until it does.
