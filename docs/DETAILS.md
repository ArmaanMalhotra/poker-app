# Practice Table: full documentation

The short version is in the [README](../README.md). This file has every rule, setting, bot type, test and calibration run.


Open `index.html` in a browser. There's no build step, no server and no dependencies.

## The game

- **Table:** you plus 4 AI players. Everyone starts the day with **$1,000**. Blinds are **$25/$50**, so stacks are 20bb.
- **Busting:** a player who busts is out until the day ends. There are no rebuys.
- **What counts as a day:** the **local calendar day**.
  - The game is saved in `localStorage` after every action, so you can close the tab and come back, and a refresh can't undo a hand.
  - The day settles at midnight, when you bust, when you win every chip, or when you press **End day**.
  - Your up/down for the day is added to your **all-time net**, which can go negative. The day-over screen has buttons to download that day's hands and your full history as JSON.
- **Modes:**
  - **Beginner**, **Intermediate**, **Advanced** and **Elite** fill all 4 seats with that tier. Each bot gets a different personality. The start screen shows them as a difficulty ladder, each with a one-line description.
  - **Mixed** seats several tiers at one table.
  - Personalities stay hidden until the end-of-day recap, which also shows your VPIP, PFR, aggression and WTSD for the day.
- **Rules:** min-raise equals the last full raise. Short all-ins don't reopen the betting. Uncalled bets are returned. Side pots are layered. Odd chips go to the first winner left of the button. The button follows the TDA dead-button rule, and heads-up the button posts the small blind.
- **Controls:** buttons, a raise slider with ½ pot / ¾ pot / pot / all-in presets, and keys **F** (fold), **C** (check/call) and **R** (raise). There are also check/fold and call-any pre-actions.
- **Learn** (button or **L**) opens learner mode, a study panel on the left. It works in every difficulty. The ⚙ menu turns each section on or off, and every row can be clicked open for the working behind it:
  - **Situation:** position, effective stack, pot, SPR and board texture, each with an explanation.
  - **Your hand odds:** every hand ranking with your exact chance of finishing with it by the river, compared with the typical 7-card odds.
  - **Equity & pot odds:** your equity against likely ranges and against random hands; pot odds using Bet / (Pot + 2×Bet) with a verdict; implied odds, EV of calling, outs and the 4/2 rule; preflop chart advice (RFI, defend and 3-bet, jam-or-fold).
  - **Table equity:** everyone's estimated share. True equities appear once cards are face up, or with the off-by-default X-ray toggle.
  - **Coach:** a 1–2 line summary of each betting round, in the voice of an experienced player.
  - **Opponent ranges:** each opponent's estimated range on a 13×13 grid.
  - **Glossary:** the Poker Club terminology.
  Learner mode uses only information you could see at the table, except X-ray.
- **Previous hands** (collapsible panel, bottom right) lists your recent hands; click one for the full hand. You see your cards, the board, every action and any cards shown down. Folded and mucked hands stay hidden, as at a real table.
- **Pause** (button or **P**) freezes the table. Chip stacks at each seat and a chip-count bar chart are always shown.
- **Hand tracker (anonymous):** every finished hand on the hosted site becomes a row in the owner's Google Sheet: a readable *Hands* tab (position, cards, board, each street's actions in bb, result, grades of your decisions), a *Sessions* tab (one row per day or tournament) and a *Raw* tab (the full hand record as JSON). The rows are built in `js/tracker.js` and appended by a Google Apps Script web app (`tracker/Code.gs`); set-up steps are in `tracker/README.md`. There are no names or personal data: "You", the bots, a random install id, and a name only if the player types one in Settings. **Settings → Share hand histories** turns it off. Players can still download their own day or history from the day-over screen. `python3 sim/tracker_raw.py Raw.csv` turns a downloaded Raw tab into `logs/tracker-hands.jsonl`.
- **Publishing:** the site is static and served by GitHub Pages from `main` (https://armaanmalhotra.github.io/poker-app/). Every push to `main` deploys it, and the `tests` GitHub Action runs `sim/ci.sh`.
- **Settings:** bot speed, a training option that shows folded and mucked bot hands after each hand, the hand-sharing switch and an optional name for shared hands.

## Table options
A dim **⚙ Table options** link under the mode cards opens a small panel. It is collapsed by default, and a one-line summary plus **Reset to default** appear only when something differs from the defaults. Choices are saved and apply to the next day or tournament:
- **Players:** 3–10 (default 5). Seats are spaced around the felt, and tables with 8 or more seats use slimmer seat plates. Position names scale with the table (UTG, UTG+1…, LJ, HJ, CO, BTN, SB, BB). Bots tighten their early-position ranges per extra player behind. Elite bots use solved charts for their table size: 5-max at 3–5 seats, 6-max at 6, 9-max at 7–9 (the missing early seats count as folds in front) and 9-max plus one spare early seat at 10. The 6/9-max charts are loaded on demand, and the 5-max chart (with the same seat mapping) covers any spot until they arrive.
- **Blinds:** $5/$10 to $100/$200 (default $25/$50). **Starting stack:** 10–200bb (default 20bb). **Ante:** none, or a big-blind ante.
- **Rising blinds** scale with the chosen blinds.
- **Tournaments** use the player count only: 3–6 players pay 80/20 of the pool, 7–10 pay 65/25/10.
- **Test URL params:** `&players=8&bb=20&stack=50&ante=1`. `sim/test_tablesize.js` checks 3–10 seats at several stakes.

## Rising blinds (day mode option)
Tick **Raise blinds** under the Day toggle on the start screen. The day is otherwise unchanged: $1,000 stacks, you keep whatever you have, and the result goes into your all-time net. The only difference is that the blinds start at $25/$50 and go up every 10 hands: 50/100, 75/150, 100/200, 150/300, 200/400, 300/600, 400/800, 500/1000, 750/1500, 1000/2000 (that last level is the cap). There's no ante and no payout. The top bar shows the level and how many hands remain until the next one, and the log notes each blinds-up.

- Change the schedule in `DAY_RISING` in `js/tourney.js`. A day already in progress keeps the schedule it started with.
- The engine uses the same level clock as the tournament (`state.sched` instead of `state.tour`), so the bots adapt through their normal stack-depth logic. None of the tournament psychology applies.
- `jsc sim/test_rising.js` checks that the blinds follow the schedule, chips are conserved, save/restore keeps the schedule, and plain days stay at 25/50. In bot-only play, rising days last about 30 hands before one player has everything.
- Browser test: `?autotest=mixed&rising=1` (add `&hpl=3` for 3-hand levels).

## Tournament mode

Pick **Day** or **Tournament** at the top of the start screen. A tournament uses the same table, the same four modes and the same bots, with three differences:

- **Rising blinds:** levels change every 10 hands: 10/20, 15/30, 25/50, 50/100, 75/150, 100/200…
- **Big-blind ante from level 4:** the big blind also posts an ante the size of the big blind, as dead money for the whole table.
- **Top-heavy payout:** 1st wins $4,000 and 2nd gets the $1,000 buy-in back. The prize minus the buy-in goes into your all-time net (+$3,000, $0 or −$1,000).

Other rules and behaviour:

- **No midnight cut-off:** a tournament runs until one player has every chip.
- **Saving:** it is saved after every action, like a day.
- **Leaving:** **Leave** counts as finishing last of the players still in.
- **On screen:**
  - the top bar shows the level and how many hands remain until the next one
  - a side panel shows the payout and the finishing order
  - learner mode adds the level, ante, M (Harrington's blind-pressure zones) and what the payout does to strategy
  - the results screen shows your place and your tournament record

**How the bots adapt** (`js/ai/tourneyPsyche.js`). Each bot gets three extra dials from its archetype:

- **clockSense:** whether it notices the blinds rising. Low-clockSense players *feel* a few levels behind, so they keep limping and min-raising and end up blinded out.
- **winDrive:** whether it plays for 1st, or just to get its money back.
- **pressureResponse:** whether it freezes or panics into shoving as its blinds-to-stack ratio (M) falls.

On top of the dials:

- **Stage gears:**
  - early: beginners play "chips are cheap" or "be careful"
  - antes: skilled players start a stealing war
  - 3 left: money-back players tighten up
  - heads-up: everyone opens up, because 2nd place is locked in
- **Chip-leader swagger:** the leader bullies the medium stacks.
- **Blind-up jolts:** nervous players react all at once when the level rises.
- **Momentum:** a knockout high after busting someone, and a "second life" after doubling up.
- **Tilt with a deadline:** tilted short stacks shove instead of calling down, and bad beats with 3 left hurt more.
- **Felt bubble factor:**
  - Advanced bots use the real ICM number, which is small for 80/20: about 1.25 with 3 left.
  - Intermediates over-respect it.
  - Beginners either dread busting or ignore it, depending on winDrive.

Edge aversion fades as stacks get shallow. Tournament-only leaks: beginners limp with short stacks; intermediates open small when they should shove.

**Changing the structure:** `CONFIG` in `js/tourney.js` holds:

- buy-in and stack
- hands per level and the blind list
- the level antes start at and their size
- prizes

A tournament in progress keeps the structure it started with. Every dial lives in `TIER_DIALS` / `ARCH_DIALS` in `js/ai/tourneyPsyche.js`.

**Simulating:** `jsc sim/tourney_sim.js -- n=300 tiers=B,B,I,I,A` reports:

- average finish, win rate, top-2 rate and ROI by tier
- how often each tier finishes above another
- preflop aggression by stage (`byarch=1` splits it by archetype)

`nopsy=1` turns the adapted psychology off for A/B comparison. Over 300 tournaments with B,B,I,I,A:

- tournaments last about 47 hands
- intermediate finishes above beginner 62% of the time, advanced above beginner 69% and advanced above intermediate 56%
- ROI: beginners −38%, intermediates +16%, advanced +43%

`jsc sim/test_tourney.js` checks:

- ICM values
- blinds following the schedule
- antes
- chip conservation
- places, prizes
- save/restore

## Elite tier

**December 2026 rebuild (v3):** new solver engine, flop and turn leaves, preflop solves on the fly, prize money in tournaments, opponent model. `research/v3/SUMMARY.md` lists every switch and result; the sections below describe the parts that did not change.

**Goal:** near-equilibrium bots that only strong players should beat. Elite decisions go through `js/ai/elite.js`, not the `brain.js` pipeline. Background and sources are in `research/` (`elite_ai_techniques.md`, `gto_reference_numbers.md`, `elite_psychology.md`).

**Preflop** (`sim/solve_preflop.js` → `js/ai/elite_preflop.js`):
- **Offline equilibrium:** external-sampling MCCFR of the 5-max preflop game at 11 no-ante depths (6, 8, 10, 12, 15, 20, 25, 30, 40, 60, 100bb) and 8 big-blind-ante depths (6–50bb). Strategies are interpolated in log-depth between the nearest solved depths.
- **6-max and 9-max charts** (Stage 2.1, `solve_preflop.js n=6|9`): 13 no-ante depths (6–200bb) and 10 ante depths (6–200bb). Each table size, ante setting and depth is its own file in `js/ai/pf/` (`pf<size><a|n><depth>.js`, run-length coded). A script tag loads it the first time it's needed, so it works on file:// and on the site, and the embedded 5-max chart stays the fallback until the file arrives.
- **Seat mapping:** with fewer seats than the chart, the missing early seats are folds in front. With more seats than the chart, the first spare folds are absorbed as if those players had never been dealt in, and every other seat takes the next chart seat. So an early-seat open maps onto the chart's UTG open and the hand stays on the chart.
- **Odd sizes:** an off-tree raise size is mapped onto neighbouring tree sizes with the pseudo-harmonic mapping (Ganzfried & Sandholm 2013).
- **Limpers:** open-limpers are treated as dead money, and isolation raises get bigger.
- **Flop values:** an equity-realisation model by position, hand type (suited, connected, pairs), raw equity and SPR.
- **Facing all-ins:** exact equity against the shover's range, estimated from that player's shove frequency and the hands it has shown after shoving.
- **Validation against published numbers:** at 100bb it opens UTG 22% / CO 28% / BTN 38%, and BB defends ~52% vs a BTN open with an 11% 3-bet. At 10bb the BB calls an SB jam 35% of the time (published: 37.6%).

**Postflop** (`js/ai/solver.js`):
- **Heads-up pots:** real-time vectorised Discounted CFR (α 1.5, β 0, γ 2), re-solved from the actual decision point, so real pot and bet sizes are used.
- **Showdowns:** an O(n) card-removal-aware sweep per board. Rivers are solved exactly; flop and turn are depth-limited, valuing the end of the street by equity over the run-outs.
- **Accuracy and cost:** exploitability under 0.15% of the pot in 100–300 iterations (about 100–300 ms).
- **Range tracking (Pluribus-style):** each action multiplies the actor's range by the solved strategy's probability of taking it, blended with the HUD-stat model by sample size, with a 1.5% uniform floor.
- **Multiway (3-way) pots:** solved by `Solver3`. Larger multiway pots and uneven 3-way all-ins use the n-way solver `SolverN`. Off-tree spots fall back to the reads engine, run at Elite accuracy.
- **Search:** depth-limited with k=4 continuation leaves (Pluribus) and safe re-solving (`CONFIG.search.safe='all'`). It runs in a Web Worker (`js/ai/compute.js`), with a time-sliced main-thread fallback. Think time is used as search time, with a 2.5 s hard cap.
- **No hidden information:** each Elite bot has its own store and seat view, and never sees other hands, the deck or the RNG.

**Exploitation** is always a capped deviation from equilibrium:
- **Inside the solver:** a fold-frequency lock (restricted-Nash-response style).
- **Preflop (Phase 2, `pfx` in `elite.js`):** per-opponent role stats (first in, facing an open, a 3-bet, an all-in, BB vs a limp, ...) compare each observed action with the chart's own probability at that node. A log-odds shift is used only to the extent the observation lies outside a 95% interval around the equilibrium count. Elite then computes exact preflop EVs on the chart's own tree against the modelled ranges and responses, and tilts the chart as π ∝ σ·exp(Δ/λ). Each deviation is charged its worst-case cost (what it loses if the opponent actually plays the equilibrium) against a small budget: a decaying loan plus half of what the model expected to win. This covers call-offs vs jammers, steals vs over-folders, 3-bets vs over-folders, iso-raise sizing over limpers, value-only jams vs stations and limp/min-raise spammers. `CONFIG.pfx.on = false` restores the Stage 2 EV-delta tilt.
- Both are scaled by each archetype's `exploitWeight` and `adaptHands`.

**Psychology:**
- **Tilt resistance** 0.97–0.99, and no session-result effects.
- **Opponent tilt detection:** an Elite-only read that needs both loss pressure (decayed, in stacks) and a VPIP/aggression shift. Against the scripted tilter, precision is about 0.72 and recall about 0.68 heads-up.
- **Postflop opponent model:** `P.OppModel` plus Phase 3 fold-target locks are built but ship off (`CONFIG.p2.on`, `CONFIG.p3.on`), because in testing they showed no significant gain. See `research/elite-v2.md`. Their replacement, the response model `P.RespModel` (`CONFIG.rm`), is on: `research/v3/exploit.md`.
- **Image:** after showing a river bluff it expects more calls.
- **Deliberate gears:** Pressure Machine runs "hyper"; The Showman switches on a timer, about every 35 hands.
- **Timing** carries no information: it is independent of the hand, the action and how hard the decision was (not even street or pot move it). Styles differ only in their random texture: the Ghost is nearly constant, the Showman tanks and snaps theatrically at random. Chat is sparse.

| Archetype | exploitWeight | adaptHands | Style |
|---|---|---|---|
| The Machine | 0.15 | 120 | Solved strategy, adjusts only to huge proven leaks |
| The Predator | 0.65 | 30 | Profiles you fast and attacks your biggest leak |
| Pressure Machine | 0.30 | 60 | Hyper-aggressive but balanced, fast timing |
| The Ghost | 0.25 | 80 | Fixed timing, consistent sizes, shows nothing |
| The Showman | 0.40 | 50 | Shows bluffs on purpose, theatrical (random) timing, timed gear shifts |

**Tournament:** Elite dials are clockSense 1 and winDrive ~0.9, and it uses the exact bubble factor on all-in calls.

**Calibration** (sim runs, stacks reset to 20bb each hand, ~13k seat-hands each, noise about ±4 bb/100):
- Elite vs Advanced **+6.2 bb/100**, vs Intermediate **+8.5**, vs Beginner **+23**.
- Advanced gets about +28 against Beginners. Equilibrium play extracts slightly less from very weak players than Advanced's heavier exploitation does.
- **Exploit probes** (`sim/probe.js`, 900-hand samples, noisy): a scripted hyper-aggressive bluffer loses ~27 bb/100 vs Elite but only ~5 vs Advanced. A calling-station probe loses ~31–38 vs both.
- **Browser cost:** decisions use the bot's think time, capped at 2.5 s, and run in a Web Worker.
- **Current v2 measurements:** see `research/elite-v2.md`. The calibration numbers above predate v2.

**Tools:**
- `jsc sim/test_solver.js` (showdown sweep vs brute force, convergence), `jsc sim/test_elite.js` (smoke and sanity checks).
- `jsc sim/elite_leaks.js -- tiers=I,I,E,E,I who=elite` shows where a tier wins and loses; `sim/elite_par.sh <tiers> <who> <scale> <days> <procs>` runs it in parallel.
- `jsc sim/probe.js -- probe=bluffer|station tier=advanced|elite` runs the exploit probes.
- `jsc sim/test_pfx.js` checks flat timing and the preflop exploitation layer. `jsc sim/bench/diag/pfx.js -- opp=s:jammer` shows what the preflop reads do. `sim/bench/diag/timing_mi.js` is the think-time independence test (correlation and mutual information).

**Regenerating the preflop charts:**
- For each depth, run `jsc sim/solve_preflop.js -- stack=20 ante=0 iters=100000000 > sim/pf_out/pf_20_0.json`. An `xargs -P 4` loop does them in parallel.
- n-max charts: `n=6 iters=120000000` or `n=9 iters=180000000`, writing to `sim/pf_out/n6/` or `n9/`. The 6-max charts (Phase 2 BB defence) are solved with `oc=1 open=2.2 oop=0.10`: the BB may overcall an open after one cold call, the open is 2.2bb above 45bb, and the out-of-position realisation penalty is 10% (`sim/pf_out/p2/run6.sh`). The 9-max and 5-max charts use the old tree.
- Then run `python3 sim/build_elite_preflop.py`.
- Checks: `python3 sim/pf_report.py <file>` summarises a solve, `sim/pf_stats.py <file>` gives self-play stats against the Pluribus targets, and `sim/pf_compare.py a b` compares two solves. `br=<deals>` adds a sampled best-response check.

**Tuning knobs:** `P.Elite.CONFIG` (`iters`, `msBudget`, `obsIters`, `maxHands`, `flopRunouts`, `uniformFloor`, `gamma`), `SIZES` in `solver.js`, and each archetype's `elite:{...}` parameters in `archetypes.js`.

## How the AI works (`js/ai/`)

Every bot decision runs the same pipeline (`brain.js`):

1. **Perceive.**
   - The bot estimates its equity by Monte Carlo against the ranges it *believes* opponents hold.
   - Those ranges come from a Poki-style Bayesian range tracker (`opponentModel.js`), updated after every action using each player's observed tendencies.
   - Perception is deliberately degraded by tier:
     - **Beginners** are "level-0" thinkers: they treat opponents as holding random cards, only crudely reading "big bet = big hand".
     - **Intermediates** read ranges, but coarsely and with calculation noise.
     - **Advanced** bots read ranges almost exactly.
2. **Estimate EVs.** Every legal option gets an EV.
   - Fold equity comes from the weakest part of each opponent's range, capped by pot odds.
   - Equity-when-called is conditioned on the hands that continue.
   - The model also accounts for stack-to-pot ratio, side pots, realization and implied odds.
3. **Preflop layer.** Humans don't solve preflop, so:
   - Regulars follow learned charts: 5-max opening ranges, no-ante chip-EV push/fold, defend and 3-bet ranges.
   - Beginners judge how good a hand *looks*.
   - Both are shifted by style and mood. EV is still used to choose sizes and to handle shoves.
4. **Personality** (`archetypes.js`).
   - There are 21 archetypes:
     - Beginner: Calling Station, Loose-Passive Fish, Scared Newbie, Wild Gambler, TV-Poker Wannabe, Late-Night Reveler, Show-Off, Odds Calculator.
     - Intermediate: TAG, LAG, Nitty Reg, Thinking Player, Tilt-Prone Reg, Weary Grinder, Sneaky Trapper, Table Bully.
     - Advanced: Balanced Wizard, Exploitative Shark, Pressure Player, Chameleon, Ice-Cold Pro.
     - Elite (5 more): The Machine, The Predator, Pressure Machine, The Ghost, The Showman. Elite decisions bypass this `brain.js` pipeline and go through `elite.js` instead (see **Elite tier** above).
   - Every parameter is re-sampled from a distribution each day, so no two days are the same. A global `GLOBAL_STYLE` shift makes the whole table slightly more aggressive.
   - **Behaviour traits** (`TRAITS`), with per-tier defaults that archetypes can override:
     - volatility (per-hand mood swings)
     - gear shifts (stretches of tightening up, opening up, getting frisky, going into a shell or gambling)
     - shove preference when short
     - bullying short stacks and folders
     - check-raise love, overbet preference, fit-or-fold, chattiness
   - Measured VPIP/PFR/3-bet/c-bet numbers sit inside published tracker ranges for each type.
5. **Psychology** (`psyche.js`).
   - **Tilt:** injustice, cooler, hate-losing, entitlement, revenge and running-bad tilt, following Tendler. Tilt has per-bot resistance and decay, and leaves a grudge against the player who caused it.
   - **Session effects:** after big losses bots loosen and chase losses, and after big wins they tighten (Smith, Levere & Kurtzman 2009; Eil & Lien 2014).
   - **House money vs lock-up:** recreational bots gamble more when up, while regs protect a winning day (Thaler & Johnson 1990).
   - **Biases:** prospect-theory loss aversion, the break-even effect, sunk cost, gambler's fallacy and the hot hand.
   - **Results-oriented regret:** after folding a hand that would have won, a beginner won't fold next time.
   - **Stack effects:** short stacks either play desperately or freeze, and big stacks bully. Late in long sessions, fatigue adds noise.
6. **Exploit layer** (`brain.js`, advanced and lightly intermediate). Measured reads become concrete adjustments, weighted by sample size. It 3-bets players who over-fold to 3-bets, floats auto c-bettors, hero-calls river over-bluffers, bluffs habitual folders, value-bets stations thinner and shoves tighter against players who call shoves light.
7. **Leaks** (`leaks.js`).
   - **Beginner:** limping, limp-calling, min-raising, calling shoves with "any ace or any pair", chasing gutshots, stacking off with top pair, slowplaying, donk-betting, hopeless bluffs, board misreads, being scared of overcards, fancy-play syndrome, hero calls, sunk-cost calls, and sizing bets by hand strength (some do the reverse).
   - **Intermediate:** subtler errors — over-folding to 3-bets and to big river bets, autopilot c-bets, over-bluffing rivers, a capped 3-bet range, levelling itself in close spots, over-adjusting to a bluff it saw, and occasional flashes of brilliance.
8. **Choose (quantal response).** Actions are sampled with a softmax over EV (P ∝ exp(λ·EV)), using a tier-dependent λ, so strategies are mixed rather than deterministic.
9. **Size and timing** (`timing.js`).
   - Beginners leak timing tells: instant check-folds, snap-calls with draws, and long tanks before shoving the nuts.
   - Advanced bots keep timing flat and sometimes reverse it on purpose.
   - Tilted bots act faster.
   - Bots also chat a little (`chat.js`).

**Advanced-specific behaviour:**
- **Fast profiling:** it builds an opponent profile quickly.
- **Safe exploitation:** it moves away from its baseline in proportion to sample size.
- **Not run over:** it defends against frequent bettors using minimum-defence-frequency thinking.
- **Variance control:** it applies skill-adjusted chip value. Against weaker opponents it avoids marginal all-ins, because its chips are worth more than face value when it can outplay the table later.

Bots model *each other* as well as you, so the table doesn't collapse into "everyone targets the human".

## Calibration (`sim/`)

No Node is needed: the simulator runs in macOS's built-in JavaScriptCore.

```
sim/run.sh 300                       # 3 line-ups x 300 bot-only days, in parallel
J=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
$J sim/simulate.js -- days=300 tiers=B,B,B,B,I
$J sim/simulate.js -- days=40 hands=400 cash=1 tiers=B,B,I,I,A   # cash-style (stacks reset): measures skill in bb/100
$J sim/trace.js -- tiers=I,I,A,A,A hands=10                      # print every decision with its option EVs
```

**Results with the shipped settings** (`SKILL` scalars in `archetypes.js`):

| Measure | Beginner | Intermediate | Advanced |
|---|---|---|---|
| Win rate at a mixed table, cash-style | −34 bb/100 | +18 bb/100 | +31 bb/100 |

| Matchup | 400-hand cash-style session | Real format (20bb, no rebuys) |
|---|---|---|
| Intermediate finishes ahead of beginner | 76% | 57–63% |
| Advanced finishes ahead of intermediate | 61% | 53–60% |
| Advanced finishes ahead of beginner | 87% | 64–67% |

In the real format, "ahead" also counts busting later as finishing ahead.

**Why the real format falls short of 85%:**
- With 20bb stacks, fixed blinds and no rebuys, a day usually ends with one player holding all the chips. Even the strongest bot busts on most days.
- Being ahead is therefore mostly about bust order.
- Even when intermediates were made 6× worse, advanced only reached about 61% in that format. The cap comes from the game structure, not the AI.
- Larger skill gaps would need deeper stacks (at 100bb, intermediate vs beginner rose from about 65% to 72%) or longer sessions.
- The tier ordering itself is consistent across every line-up tested.

**Tests:**
- `sim/test_eval.js`: hand-category frequencies over 2M hands match theory.
- `sim/test_engine.js`: chip conservation and side pots.
- `sim/test_button.js`: dead button and heads-up.
- `sim/test_misc.js`: save/restore round-trips.
- `sim/test_coach.js`: the Learn-mode hand review (`js/coach.js`) on spots with a clear answer (pure folds, value bets, calls at the right price, sizing errors), and a check that the grade never depends on hidden cards. `sim/bench/diag/review_compare.js` compares it with the old quick estimate on simulated hands.
- `index.html?autotest=mixed`: headless browser smoke test.

## Extending

The pieces are separated so new features slot in without touching the rest:

- **New character types:** add an entry to `ARCH` in `js/ai/archetypes.js`. You need a tier, a label, a blurb, style numbers and leak probabilities. Table building and the day-end recap pick it up automatically.
- **New mistakes:** add a check in `Leaks.apply` (`js/ai/leaks.js`) and give it a probability in the archetypes that should have it.
- **New emotions or biases:** add the trigger in `Psyche.afterHand` and its effect in `Psyche.mods` (`js/ai/psyche.js`).
- **Hand review (Learn mode):** `js/coach.js` grades your decisions with the Elite engine after each hand: it replays your own seat view through Elite's belief tracking and solves each decision (chart + chart-tree EVs preflop, a realtime solve with your exact bet size postflop) in a low-priority worker (`js/ai/compute.js`). Only your cards and public information are used.
- **Game analysis:** each finished hand is fully described by `game.state.hand`, which holds actions, holes, board and result. `Game.endHand()` returns a per-hand summary, and `Model.Stats` already tracks HUD stats for every seat, including you. A review panel or hand-history export can read these without changing the engine.
- **More players or other formats:** stack size and blinds are `Game` options; `format: 'tourney'` switches on the tournament structure from `js/tourney.js`. The engine assumes 5 seats through `Engine.N`, and the UI seat layout is `SEAT_POS` / `BET_POS` in `js/ui.js`.
- **Table pacing:** all animation and pause lengths are in `PACE` in `js/ui.js`. Bot think times are in `js/ai/timing.js`.

## Testing the UI like a player

`index.html?humantest=mixed` (add `&tourney=1` for a tournament) plays your seat like a person at Normal speed and logs everything visible on screen. Run it in headless Chrome with logging and pass the log to `python3 sim/check_ui_trace.py <log>`. The checker flags board cards appearing out of order, chips moving with no result on screen, results shown before the runout, and raise labels that don't match the amount sent.

## Files

```
index.html  style.css
js/core/  rng.js cards.js evaluator.js equity.js engine.js      js/tourney.js (tournament structure, ICM)
js/ai/    preflop_data.js (generated by sim/gen_data.js: 169x169 equity matrix)
          ranges.js opponentModel.js archetypes.js psyche.js tourneyPsyche.js leaks.js brain.js timing.js chat.js
          solver.js (real-time DCFR postflop solver)   elite.js (Elite tier)
          elite_preflop.js (generated by sim/build_elite_preflop.py: packed preflop equilibria) pf/ (6/9-max charts, lazy-loaded)
js/game.js (controller shared by UI and simulator)   js/storage.js   js/learn.js (learner mode)   js/ui.js
sim/      simulate.js tourney_sim.js run.sh trace.js busts.js gen_data.js test_*.js check_ui_trace.py
          solve_preflop.js pf_out/ pf_report.py build_elite_preflop.py (Elite preflop pipeline)
          test_solver.js test_elite.js elite_leaks.js elite_par.sh probe.js (Elite tests and calibration)
research/ elite_ai_techniques.md gto_reference_numbers.md elite_psychology.md (notes behind the Elite tier)
```
