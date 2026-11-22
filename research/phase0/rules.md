# Phase 0: rules engine (`js/core/engine.js`) checked against PokerKit

**Verdict:** the betting logic is sound. Call amounts, min-raise, max-raise, short all-ins not reopening the betting, uncalled-bet returns, side-pot layering without antes, the dead button and the heads-up button all agree with PokerKit or the TDA rules once known conventions are set aside.

There is **one real payout bug: the big-blind ante is refunded to the big blind at showdown.** There are also three smaller legality quirks. Everything else that differs is a documented convention, and in two places PokerKit is the one that departs from the TDA rules.

## Method

- **Reference:** PokerKit 0.7.8 (github.com/uoftcprg/pokerkit). The installed dist-info confirms the MIT licence. It is installed in `sim/bench/.venv`, which is git-ignored.
- **`sim/bench/rules/gen_hands.js`** (jsc) plays random but legal hands through the public `Poker.Engine` API and writes one JSON line per hand.
  - **What it records:**
    - seats, live seats, stacks, blinds and ante
    - button, SB and BB positions, plus the previous hand's positions
    - the posted blinds and ante
    - hole cards, the planned board and the burn cards
    - at every decision point: the engine's `legal()` set (toCall, canCheck, canRaise, minTo, maxTo, currentBet, myBet, stack), the player's `acted`, `betFaced` and `lastRaise` state, and the action taken
    - final per-seat contributions, pots and final stacks
  - **Edge-case skew:**
    - 2–10 seats
    - 12% of stacks at or below about 2bb, so blinds are often short
    - odd blinds such as 1/3, 3/6 and 7/15
    - a big-blind ante in 40% of games
    - a 25–75% chance of shoving whenever raising
    - 12% of hands get a rigged board (royal flush on board, quad 2s, or a K-high straight flush) to force multi-way chops and odd chips
  - **Consecutive hands:** games run up to 50 hands at one table, so busts trigger the dead button and dead SB.
  - **Rigging is done from outside:** the harness rearranges the freshly shuffled `state.hand.deck` before any action and re-deals the holes in engine order. Nothing under `js/` was modified.
- **`sim/bench/rules/check_pokerkit.py`** replays each hand in `NoLimitTexasHoldem`.
  - **Setup:** tournament mode; ante, bet-collection, blind, show/muck, hand-killing and chip push/pull automations; manual hole dealing, burning and board dealing with the engine's exact cards; `ante_trimming_status=False`; the BB ante as a per-seat raw ante; a dead SB modelled as a missing blind.
  - **Seat mapping:** PokerKit index 0 is the first live seat left of the button. That is the SB, or the BB when the SB is dead. Heads-up, PokerKit's reversed blinds put the BB at index 0, which is the same clockwise order.
  - **Checks at every decision:**
    - the actor
    - the call amount
    - whether raising is allowed
    - min raise-to and max raise-to. Both sides use raise-to semantics (the total street bet, ante excluded), so no translation was needed.
  - **Checks at the end of the hand:** final stacks.
  - **Settlement model:** payout differences are put down to causes by an independent settlement model. It has three switchable conventions and reproduces the engine's payouts exactly in 100% of hands.
  - **Button and blinds:** these are checked separately, against an independent implementation of the TDA rules:
    - the BB always moves to the next live seat
    - the SB is last hand's BB, or dead
    - the button is last hand's SB seat, even if that seat is now empty
    - heads-up, the button is the SB and nobody takes the BB twice in a row (Rule 36-C)
  - **`check_pokerkit.py --targeted`** and **`jsc sim/bench/rules/targeted.js`** replay three hand-built scenarios on both sides.
- **To reproduce** (single process, about 18 s):
  ```
  jsc sim/bench/rules/gen_hands.js -- hands=10000 seed=1 > sim/bench/rules/hands.jsonl
  sim/bench/.venv/bin/python sim/bench/rules/check_pokerkit.py sim/bench/rules/hands.jsonl --examples sim/bench/rules/examples.json
  ```
  The output is saved in `sim/bench/rules/check_output.txt`. A second run with seed=2 gave the same categories at the same rates.

## Coverage (seed 1)

- **Volume:** 10,000 hands in 1,938 games. 49,016 decision points were compared, 33,425 of them with raising allowed on both sides. Payouts were compared in 9,801 hands.
- **Live players per hand:** 2: 4,907 · 3: 2,548 · 4: 895 · 5: 545 · 6: 327 · 7: 245 · 8: 182 · 9: 173 · 10: 178.
- **All-ins and short stacks:**
  - 17,929 all-in actions, 1,052 of them short all-in raises or bets
  - 5,303 hands with side pots
  - 309 short-BB hands and 86 short-SB hands
  - 7,668 busts
- **Ties and antes:**
  - 1,219 hands with a split pot, 218 of them with odd chips
  - 4,535 hands with a big-blind ante, including 294 where the BB cannot cover blind plus ante
- **Button and blinds:**
  - 859 dead-button hands (645 games) and 512 dead-SB hands
  - 8,062 hands checked for button and blind placement, including 4,622 heads-up hands

## Results

- **Button and blinds:** 8,062 hands checked, **0 violations**. The dead button, dead SB, the heads-up button posting the SB, and the 3-to-2-player transition (no BB twice in a row) all follow TDA Rules 34 and 36-C.
- **Hands with no disagreement:** 7,184 of 10,000. Every disagreement in the other 2,816 hands falls into one of the named categories below. None is left unexplained.

In the tables, "Hands" counts each hand once, under its first disagreement. "Line N" is the line in `hands.jsonl` for seed 1.

### Genuine engine issues

| # | Category | Hands | Example | Verdict |
|---|---|---|---|---|
| B1 | **BB ante refunded to the BB at showdown** | 1,666 (+51 combined with odd-chip or pot-merge conventions) | line 12, and line 658 | **BUG** (payout) |
| B2 | Raise offered when no opponent can call any more | 611 (627 decision points; 635 engine-side) | line 2 | Minor bug (legality and stats) |
| B3 | SB asked to fold or call when it already covers an all-in short BB | 31 (85 decision points; 23 folds) | line 163 | Minor bug |

**B1: ante refund.** `buildPots()` builds its layers from `p.total`, and `p.total` includes the BB's dead ante. Nobody else ever matches the ante, so whenever the BB reaches showdown with the largest contribution, the top layer is a pot of exactly the ante that only the BB is eligible for. The BB gets the ante back even when it loses.

- **Line 658** (2/5 with a 5 ante): BTN raises to 10, BB 3-bets to 15, BTN calls, and the hand is checked down. BTN wins with a pair of 9s. The engine pots are 32 to BTN and **5 to the BB**. PokerKit gives all 37 to BTN.
- **In every showdown in the sample where the BB was still in and nobody was all-in, the ante went back to the BB:** 61 of 61.
- **The reverse also happens.** A short all-in player is denied part of the ante. In the targeted scenario (25/50 with a 50 BB ante; BTN all-in for 30; SB folds; BB checks it down), BTN wins 85 in the engine and 135 in PokerKit.
- **Why this is a bug:** the engine's own header calls the ante "dead money: it goes into the pot but not into the BB's live bet". Standard practice and PokerKit put dead antes in the main pot. No rule set lets the ante come back to its poster at showdown.
- **Suggested fix (not applied):** in `buildPots`, take each seat's posted ante out of `total` before building the layers, then add the ante to `pots[0]`.
- **Where it matters:** tournament mode from level 4, and any day with the ante option on.

**B2: pointless raise.** `legal()` sets `canRaise` when any other player still has chips (`othersWithChips > 0`). It does not check whether any opponent can match more than the current bet.

- **Line 2:** seat 2 is offered a raise and raises to 110, but seat 0 can reach at most 61 and seat 1 is all-in for 83. The excess comes back as uncalled, so chips are unaffected.
- **The side effects:**
  - the UI and bots are offered a meaningless raise
  - the hand history logs a "raise" or all-in
  - `lastAggressor` and `preflopAggressor` move to that player, which changes showdown order and AI aggressor logic
  - aggression stats (PFR/AF) are inflated
- **What PokerKit does:** it refuses the raise, with "no reason to complete, bet, or raise".

**B3: phantom decision.** When the BB is all-in for less than the SB has already posted, `currentBet` stays at the full BB. The SB is then asked to call or fold, although it already covers every live bet.

- **Line 163** (3/6): the BB is all-in for 2 and the SB has posted 3. The engine offers the SB call 3 or fold.
- **What goes wrong:** in this sample the SB folded 23 times, conceding a pot it was already all-in-matched in. Calls are harmless, because the excess is returned.
- **What PokerKit does:** no decision is offered, and the hand goes straight to showdown.
- **Suggested fix:** skip any actor whose bet already matches or exceeds every other live player's bet when nobody else can act.

**Related, harmless:** 358 engine-only "decisions" where the BB's only option is a free check, because everyone else is all-in. PokerKit skips these. The checker skips them too and does not count them as disagreements.

### Conventions (not bugs)

| # | Category | Hands | Example | Who follows the rules |
|---|---|---|---|---|
| C1 | Short BB with an ante: engine posts **blind first**, PokerKit **ante first** | 293 | line 48 | Engine follows TDA RP-11 as of 2024; PokerKit follows the 2019 version |
| C2 | Short all-in BB: engine makes callers match the **full BB**, PokerKit the posted amount | 125 | line 160 | Engine (TDA 56-B: a short all-in blind doesn't change pre-flop amounts); PokerKit uses the literal maximum bet |
| C3 | Odd chips when a pot has 2+ leftover chips: engine gives **one each, clockwise** from the button; PokerKit gives the **whole remainder** to the first winner | 18 (+48 combined with B1) | line 159 | Both fit TDA Rule 21, which only says "the odd chip goes to the first seat left of the button" |
| C4 | Pot merging: PokerKit kills losing hands, merges pots with the same surviving winners, then splits once; the engine splits each side pot separately | 6 (+3 combined with B1) | line 2713 | Engine matches dealer practice; PokerKit's merge can cancel odd chips. Off by one chip. |
| P1 | **PokerKit** lets a short all-in raise over the BB **pre-flop** reopen the betting | 15 | line 1084, and targeted case 2 | **Engine is right** (TDA 49-A) |

**C1, line 48** (2/5 with a 5 ante): the BB has 7. The engine posts the 5 blind and a 2 ante, so UTG's call is 5. PokerKit posts the 5 ante and a 2 blind, so the call is 2. Every later number differs as a result.

**C2, line 160** (3/6): the BB is all-in for 1. The engine says call 6, min raise-to 12. PokerKit says call 3, min raise-to 9.

**C3, line 159:** a royal flush on the board chops four layered pots, with remainders of 1, 3 and 2 chips. The engine spreads each remainder one chip per winner, clockwise. PokerKit gives each whole remainder to the first winner. Net effect: seat 4 gets 2 more chips and seat 1 gets 2 fewer.

**P1, line 1084** (3/6):
- UTG limps for 6 and the SB completes.
- The BB, holding 8, shoves to 8, which is +2: not a full raise.
- The engine lets UTG and the SB only call or fold, which is correct.
- PokerKit lets them raise, because its pre-flop `completion_betting_or_raising_amount` starts at 0 rather than at the BB.
- Postflop, and for cumulative short all-ins (targeted case 1), the two agree.

The other disagreement types are knock-on effects of a C1 or C2 hand, not separate causes: 26 `action_rejected`, 227 later payout differences, and the min/max raise differences inside short-BB hands.

### Shared deviation (both engines agree, but strict TDA differs)

A player checks, and an opponent then bets all-in for less than a minimum bet. Both engines let the checker raise. Read literally, TDA 49-A ("will not reopen betting for players who have already acted and are not facing at least a full bet") says the checker may only call or fold.

This came up 5 times in 10,000 hands (for example line 2689, a 1-chip all-in bet with a 5 BB). Impact is low, so this is noted but not called a bug.

### Rules confirmed correct (no disagreements at all)

- **Short all-ins not reopening the betting:** 116 engine decisions refused a raise to a player who had already acted, 7 of them postflop. All agree with PokerKit, except the 15 pre-flop P1 cases where PokerKit is wrong.
- **Cumulative short all-ins** (targeted case 1): a player who called the first short all-in and faces only +40 of an 80 full raise cannot raise, on both engines.
- **Min-raise equals the last full raise,** including after a short all-in, and a min bet of 1 BB.
- **Max raise-to equals the stack.**
- **Uncalled bets are returned.**
- **Side pots without antes:** 5,303 hands.
- **Hand evaluation:** every showdown winner agreed.
- **Action order:** heads-up, the SB acts first pre-flop and the BB first postflop; the dead-button and dead-SB orders also match.

## Files

- `sim/bench/rules/gen_hands.js`, `sim/bench/rules/check_pokerkit.py`, `sim/bench/rules/targeted.js`
- `sim/bench/rules/check_output.txt`: full checker output for seed 1
- `sim/bench/rules/examples.json`: the first example of each category
- `sim/bench/rules/hands.jsonl`: 20 MB, git-ignored; regenerate it with the command above
- `.gitignore` additions: `sim/bench/.venv/`, `sim/bench/rules/hands.jsonl`, `sim/bench/rules/__pycache__/`

## After fix

All three engine issues are fixed in `js/core/engine.js`. Nothing else under `js/` was touched.

- **B1, ante to the main pot.** `buildPots()` takes each seat's posted BB ante (read from the hand's `ante` action, so restored mid-hand states work too) out of its contribution before layering. It then adds the ante to `pots[0]`, which every live player is eligible for. This follows the TDA/BARGE big-blind ante: dead money in the main pot, never an unmatched layer refunded to the BB. Posting order is unchanged: blind first, then ante (C1). Targeted case 3 now matches PokerKit: BTN wins 135 (it was 85).
- **B2, no pointless raise.** `legal()` offers a raise only if some other live, not-all-in player has `bet + stack > currentBet`, which is PokerKit's test. `currentBet` is the full BB under C2.
- **B3, no phantom decision.** `needsAction()` skips a player who faces a "call" (`bet < currentBet`) when every other live player is all-in and none has a bigger bet. The full-BB rule (TDA 56-B, C2) is kept, because it sets the price for anyone who has a real decision. Here nobody can act after the SB, so any chips the SB adds beyond the all-in BB's amount come straight back as an uncalled bet. Folding would concede a pot the SB has already matched. Completing to a full BB changes no chip outcome, so no decision is offered, as in PokerKit and dealer practice.
- **Free checks are unchanged.** The engine still gives the BB its free check when everyone else is all-in. PokerKit itself is inconsistent here: it skips the check in some spots and offers it in others.

**Harness changes:** in `check_pokerkit.py`, the settlement model's engine baseline is now `ante_in_main_pot`. Old hand files fall back to the old baseline.

**Re-run (seed 1, the same commands as above):**
- **Volume:** 10,000 hands in 2,142 games; 51,726 decisions compared; 9,902 payouts compared. The hand stream differs from the earlier run because the legal sets changed.
- **Engine-only quirks:** 0 pointless raises replayed (it was 283), and 72 forced checks skipped.
- **Engine invariants:** "raise offered though no opponent can call more" is **0** (it was 635), and "fold/call offered while already covering every live bet" is **0** (it was 85).
- **Button and blinds:** 7,858 hands checked, 0 violations.
- **Hands with any disagreement:** **500** (it was 2,816).

| Root cause | Before | After |
|---|---|---|
| B1 payout: ante in main pot (incl. combined) | 1,717 | **0** |
| B2 raise offered with no opponent able to call | 611 | **0** |
| B3 decision offered when already covering all-in BB | 31 | **0** |
| C1 short BB ante posting order | 293 | 230 |
| C2 full BB to call | 125 | 139 |
| C3 odd-chip remainder | 18 | 104 |
| C4 pot merge before split | 6 | 12 |
| P1 PokerKit pre-flop short all-in reopens | 15 | 15 |

- **C3 grew** because 48 hands that were previously filed under "B1+odd chip" now show up as plain C3, and each main pot now also carries the ante.
- **The leftover disagreement points are all knock-ons of C1 or C2:** every `action_order`, `action_rejected`, `after_action_diff` and the 9 `unexplained` payout points are inside hands whose root cause is C1 or C2.

**Other checks:**
- `sim/test_{engine,tourney,rising,tablesize,button,misc}.js` all pass; engine: 13,878 hands, 0 bad.
- A bot-only chip-conservation run (30 day and tourney games, 1,472 hands, 130 with an ante) found 0 chip errors.
- `sim/simulate.js days=20 hands=100` runs cleanly.
