# Phase 0 audit: information leaks and collusion in the bots

Scope: js/game.js, js/ai/{brain,elite,solver,ranges,opponentModel,psyche,leaks,tourneyPsyche,timing,chat}.js,
js/core/{equity,engine}.js, plus js/learn.js and js/ui.js where they touch bot inputs. Read-only audit; no code changed.

Rule audited: a bot may use only its own hole cards, the board, public actions/bet sizes, cards shown at showdown,
chat and think time. It must not see other hole cards, the deck, the RNG state or future board cards, and each bot must
decide on its own (no shared private information, no shared opponent models, no soft-play).

## Summary

| # | Finding | Severity |
|---|---------|----------|
| 1 | The Elite solver's "must" combo (the actor's real hand) is reused to update the actor's range, which is shared with other Elite bots | **Definite leak** (bot-to-bot) |
| 2 | One Elite store (`game.eliteStore`) holds hand beliefs, profiles and `lastSolve` for all Elite bots | **Definite** (shared model, counts as collusion under the rule) |
| 3 | One `Stats` and one `RangeTracker` are shared by every bot | **Definite** under the strict rule (shared model), though it carries no private information |
| 4 | Elite logic branches on whether an opponent is an Elite bot (`game.bots[s].tier`) | Possible leak (hidden identity, not cards) |
| 5 | Decision functions get the whole engine state / `game` (all holes, deck, `dp`, `rng`, `seed`) | Possible leak (exposure only; nothing reads it today) |
| 6 | Solver/MC RNG seeded from `st.seed`, the same master seed that drives the deck shuffle | Possible leak (exposure only; streams are separate) |
| - | Everything else listed under "Verified clean" | Clean |

No code path reads an opponent's hole cards before showdown. No code path reads the deck, `h.dp` or the engine RNG.
Monte Carlo and solver equity use ranges, never real opponent cards. The sampling decks remove only the bot's own cards
and the board.

---

## Findings

### 1. Real hand forced into the solve, then reused to update the shared range (DEFINITE LEAK, bot-to-bot)

`js/ai/elite.js:281-283` (in `solveFor`, called only from `postflopDecide` with `actor = bot.seat`):
```js
var must = [-1, -1];
var hole = h.holes[actor];
must[me] = C.comboIndex(hole[0], hole[1]);
```
`js/ai/solver.js:37-48`: the must combo is always kept, and it outranks every other combo when the hand list is cut to `maxHands`:
```js
if (w > 1e-6 || k === must) idx.push(k);
if (maxHands && idx.length > maxHands) {
  idx.sort(function (a, b) { return (range[b] + (b === must ? 1e9 : 0)) - (range[a] + (a === must ? 1e9 : 0)); });
  idx.length = maxHands;
```
Using its own hand as `must` is legitimate while the bot decides. The leak comes from reusing that solve. `js/ai/elite.js:573` stores it:
```js
store(game.world()).lastSolve = { handId: h.id, actionIndex: h.actions.length, actor: bot.seat, sol: sol };
```
and `preAct` (`js/ai/elite.js:319-331`) reuses it to compute the likelihood of the bot's own action:
```js
if (last && last.handId === h.id && last.actionIndex === h.actions.length && last.actor === actor) sol = last.sol;
...
for (var x = 0; x < NC; x++) lik[x] = 0;
for (var hh = 0; hh < Hh.n; hh++) lik[Hh.combo[hh]] = rr.st[hh * rr.A + a];
```
`postAct` (`js/ai/elite.js:371-377`) then multiplies the public belief `hb.b[actor]` by `lik`. For an Elite actor `alpha = 0`, so `w[k] *= lik[k]`.

Why this leaks: the uniform floor (`floorU`, 0.015) keeps roughly 1,000 combos above 1e-6, so the list is always cut to 230. After the cut:
- every combo outside the top 229 gets `lik = 0` and drops to the 0.0075 floor;
- the bot's actual combo always survives with its real strategy probability.

The belief about Elite bot A, held in the shared store (finding 2), therefore keeps A's true hand alive while look-alike combos are wiped out. When a second Elite bot B later solves against A in the same pot, `solveFor` loads `ranges = [hb.b[oi[0]], hb.b[oi[1]]]` (`elite.js:279`), and those ranges include this tainted entry. The effect is largest when A holds a low-weight combo (a bluff or an odd holding), which is exactly when it is most valuable. The human's range is never updated this way, because `solveForExtra` has no `must`. So the human is not directly cheated, but Elite bots playing each other are not independent.

Fix: never reuse `lastSolve` for observation. Always re-solve with `solveForExtra`, which has no `must`. At minimum, drop `must` from any solve whose root strategy feeds `postAct`.

(The comment "combos pruned from the solve keep their (tiny) weight unchanged-ish" at `elite.js:333` is wrong: pruned combos get `lik = 0`. That is an accuracy bug, separate from the leak.)

### 2. One Elite store shared by every Elite bot (DEFINITE, shared opponent model)

`js/game.js:61-63`:
```js
return { tracker: this.tracker, stats: this.stats, ..., elite: this.eliteStore || (this.eliteStore = {}), handNo: this.state.handNo };
```
`js/ai/elite.js:173-177, 218-241`: `store(world)` returns this single object, keyed by the observed seat and not by the observer:
```js
function prof(world, seat) { var S = store(world); S.prof = S.prof || {}; return S.prof[seat] || (S.prof[seat] = {...}); }
...
if (!S.hand || S.hand.id !== h.id) S.hand = { id: h.id, b: null, init: false };
```
All Elite bots read and write the same `S.prof` (tilt and shove profiles), `S.hand.b` (in-hand ranges), `S.lastSolve` and `S.lastShowBluff`. `S.prof` and `S.lastShowBluff` contain only public information. `S.hand.b` is contaminated by finding 1, and `S.lastSolve` holds one bot's private solve, which any Elite `preAct` can pick up. The shared store is also persisted (`game.js:244`, `eliteProf`).

Fix: key the store by observer, e.g. `world.elite[bot.seat]`, so `prof`, `hand`, `lastSolve` and `lastShowBluff` are per bot. `preAct` and `postAct` must then update each observing Elite bot's own beliefs.

### 3. One HUD-stat table and one range tracker for all bots (DEFINITE under the strict rule; no private information)

`js/game.js:51,53,78`:
```js
this.stats = new M.Stats(n);
this.tracker = new M.RangeTracker(this.state, this.stats);
... this.tracker = new M.RangeTracker(this.state, this.stats);
```
Every bot reads `world.tracker` and `world.stats` (`brain.js:64,73`; `elite.js:229,338,502`). The inputs are public: actions, sizes and showdown cards (`opponentModel.js:111-129`, which uses only `res.shown`). A bot that ran the same code on its own would get identical numbers, so no information moves between bots. But the rule states that sharing an opponent model counts as collusion. It also means no bot can ever track an opponent differently from another bot, for example because it joined later or watched fewer hands.

Fix: give each bot its own `Stats` and `RangeTracker`, built from the public action log (`game.stats[bot.seat]`, `game.tracker[bot.seat]`). Keep one shared copy for learner mode only.

### 4. Elite bots know which seats are Elite bots (POSSIBLE LEAK, hidden identity)

- `js/ai/elite.js:233`: `alpha = bot && bot.tier === 'elite' ? 0 : exploitAlpha(...)`
- `js/ai/elite.js:363`: same check in `postAct`.
- `js/ai/elite.js:446`: `!(game.bots[s] && game.bots[s].tier === 'elite')`, which leaves Elite seats out of the exploit sample.
- `js/ai/elite.js:507`: `alpha = ob && ob.tier === 'elite' ? 0.1 : ...`
- `js/ai/elite.js:533`: `if (ob && ob.tier === 'elite') return null;` (no jam-range read).
- `js/ai/elite.js:678-679`: image tracking only for Elite seats.

Personalities and tiers are hidden from the human until the recap, and in Mixed mode nobody at a real table would know which opponents are equilibrium players. This is not soft-play: no bot plays more passively against a fellow bot. It is still non-public knowledge about opponents, and it is a channel through which Elite bots treat each other differently from the human.

Fix: replace the `tier` checks with sample-size or observed-deviation tests from the bot's own stats, or treat every seat the same way.

### 5. The full engine state and the whole `game` reach the decision functions (POSSIBLE LEAK, exposure)

`js/game.js:88`:
```js
var d = bot.tier === 'elite' && P.Elite ? P.Elite.decide(bot, this) : P.Brain.decide(bot, this.state, this.world(), this.aiRng);
```
`this.state.hand` contains `holes` (every seat), `deck`, `dp`, and `state.rng` and `state.seed`. `Brain.buildCtx` also puts `state` and `h` into `ctx` (`brain.js:38`), so every downstream module (Leaks, TourneyPsyche, Timing) can reach them. `Elite.decide` gets the entire `game`, including `game.bots[*].psyche` and `.p` for other bots and `humanSeat`. I checked every read (see the clean list): only the bot's own seat is read before showdown. But nothing prevents a future change from cheating.

Fix: build a per-seat `view(seat)` that copies public fields, gives `holes` only for `seat` (and for `res.shown` after showdown), and leaves out `deck`, `dp`, `rng` and `seed`. Pass that view to Brain and Elite.

### 6. Bot RNGs seeded from the master game seed (POSSIBLE LEAK, exposure)

`js/ai/elite.js:288, 351, 451-452`:
```js
rng: new P.RNG((st.seed ^ (h.id * 2654435761) ^ (h.actions.length * 97)) >>> 0)
```
`js/core/engine.js:18-23,38,60` shuffles every deck from `new P.RNG(seed)` and then the chained `state.rng`. The Elite streams are different seeds and never touch `state.rng`, so they cannot predict cards. But any code holding `st.seed` can replay every deck with `new P.RNG(st.seed)`.

Fix: derive bot RNG seeds from `game.aiRng` or a separate bot seed, and keep `seed` and `rng` out of the bot view (see finding 5).

---

## Verified clean

Hole-card reads (every `.holes[...]` in the AI and game code):
- `brain.js:15`: `h.holes[seat]`, the bot's own seat.
- `elite.js:282`: `h.holes[actor]`. `solveFor` has one caller (`elite.js:562`) with `actor = bot.seat`, so this is the bot's own seat. The leak is the reuse, finding 1.
- `elite.js:396, 564`: own seat.
- `elite.js:649`: inside `res.shown.forEach`, i.e. shown cards.
- `elite.js:681`: inside `res.shown.forEach`, i.e. shown cards.
- `opponentModel.js:125`: inside `res.shown.forEach`, i.e. shown cards.
- `game.js:117`: `allinSnapshot` seats. The snapshot is taken only when no further betting is possible (`engine.js:227-234`), so every one of those hands reaches showdown and is in `res.shown`.
- `game.js:130`: `res.shown` only.
- `game.js:142, 145, 156`: the bot's own (possibly folded) hand. The comparison at `game.js:142` uses `bestScore` from shown hands only.

Showdown and mucking:
- `engine.js:280-285` tables every non-folded hand at showdown; there is no muck option. The UI shows exactly those hands (`ui.js:456-457, 472-474`), so what the bots learn equals what the human sees.
- Folded hands never reach the models. `Stats.recordHand` iterates `res.shown`, uncontested hands have `shown: []` (`engine.js:256`), and the training setting that reveals folded hands (`ui.js:477-478`) is display-only.

Deck, RNG and board:
- No AI file reads `h.deck`, `h.dp` or `state.rng`; the grep is empty outside engine.js.
- `RangeTracker.observe` uses `boardAt(h, idx)`, the board as it was at that action (`opponentModel.js:288-291`), never a later street.

Equity:
- `equity.js:144-199` `monteCarlo`: the dead set is the bot's own hole plus the board, so the sampling deck excludes only those cards. Other players' and folded players' cards stay in the deck. Opponent hands are drawn from range weights.
- `solver.js:54-68` `buildRunouts`: run-out deck excludes the board only. Card removal between players is handled per pair (`compat`, `share`).
- The solver is fed ranges only: `must[1-me] = -1`, and the opponent side is never forced.
- `handsEquity` (real cards) runs only at hand end on hands that are face up (`game.js:118`) and in learner X-ray (`learn.js:343`, display only, its own RNG).

Brain and perception:
- `brain.js:63-134` `perceive` uses only `M.perceivedRange(tracker, …)`, a copy degraded by skill, plus own cards and the board.
- `brain.js:135-664` EV models use stacks, bets, pot, positions and Stats, all public.
- `edgeAversion` (`brain.js:666-677`) uses Stats only.

Psyche and leaks:
- `psyche.js` `afterHand` and `mods` take inputs from `game.js:152-159`: own net, own all-in equity vs shown hands, `res.winners`, `opponentPreflopPct` (shown hands only), own `foldedWouldWin`, and `raisedBy` (public actions).
- No psyche or tell feature reads the human's hand strength.
- `leaks.js` uses `ctx`: own hand, perceived equity, public bets. `ctx.villainShowedBluff` and `ctx.iWasCaughtBluffing` are never set (dead code).

Tournament code:
- `tourneyPsyche.js` and `Tourney.situation` (`tourney.js:64-89`) use public stacks, blinds and levels only.

Elite preflop:
- `pfHistory`, `pfRangeOf`, `allInCall` and `jamRange` use public actions, start stacks and `res.shown`-based `jsp`.
- `afterHand` profiling (`elite.js:633-683`) uses public actions, `res.net`, `res.allinEq` (shown hands) and shown cards.

Soft-play:
- No code checks `humanSeat` or whether an opponent is human in order to play differently. The only identity check is finding 4 (Elite-vs-Elite modelling), which is not passivity toward other bots.

Shared `game.aiRng`:
- It is used by all non-Elite bots and by Elite all-in calls. It is a separate stream (`seed ^ 0x5bd1e995`) from the deck RNG and carries no card information. Bot draws are correlated but not informative.

Timing and pre-actions (allowed data, currently unavailable):
- The human's think time is not recorded anywhere: `game.apply(action)` gets no timestamp, and engine actions have no time field.
- The pre-action checkboxes (`preCheckFold`, `preCallAny`, `ui.js:538-541`) exist only in the DOM, and a pre-action reaches the engine exactly like a clicked action.
- Bots also never see each other's `think` values; they are used only by the UI's `sleep`.
- Timing reads would be allowed, but no bot uses them today.

Chat: `chat.js` only produces lines, and no bot reads chat.

learn.js / ui.js:
- `learn.js:282` uses `perceivedRange`, which returns a copy; `learn.js:399` reads Stats. Neither writes to tracker, stats, Elite store or `aiRng`.
- X-ray uses real holes for display only, with its own RNG.
- UI test autopilot code (`ui.js:1025+`) drives the human seat only.
