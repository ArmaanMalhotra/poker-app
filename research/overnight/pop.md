# H4-lite: a bounded population exploit against the human seat (overnight, branch ov-pop) — DRAFT

(draft skeleton; numbers filled in at the end of the night)

## What was built
1. **Human-seat flag.** Elite already receives `state.seats[s].isHuman` in its seat view (engine.js sets it for the
   app's player seat; Game.seatView copies state). It is public (the "You" label), so using it reveals nothing new.
   Only the population layer reads it; bots are never targeted. Bench: `dup.js hum=1` flags every opponent seat.
2. **Human-model bots** (`sim/bench/humanbots.js`, `opp=h:<pool>`): the scripted baseline regular, with the response to a
   single postflop bet replaced by a frequency model of a real pool: fold the weakest f, raise the strongest r of the
   hands that reach the spot, per street x bet-size bucket x HU/MW, at the pool's measured rates (SPR <= 5 corrected).
   e-cuts from per-pool, per-cell calibration quantiles (`humanbots_cal.py` -> `humanbots_cal.json`).
   Pools: `pros` (H2 Pluribus pros: the FIT pool), `hhq` (HandHQ 2009 600/1000NL regs) and `low` (HandHQ 2009
   25/50NL) as HELD-OUT pools, `sticky` (synthetic station-lite) as a stress test.
3. **CONFIG.pop** (js/ai/elite.js) + solver lock `pq` (js/ai/solver.js): in heads-up postflop decision solves against the
   human seat, the opponent's reach-weighted fold frequency facing a single bet is moved by a log-odds offset per
   street x size bucket (pros vs Pluribus, strength-adjusted, SPR <= 5 corrected), scaled by `w` (epsilon knob) and
   fading as Elite's own HUD read of that player accumulates (x nK/(nK + bets faced), nK = 30). Optional `rm`
   (raise multiplier, the pros' under-raising) is implemented but untested/off.
4. **Bench tooling**: `dup.js fcal=1` (predicted vs actual opponent fold after Elite's HU postflop bets),
   `sim/bench/pop_pair.py` (paired deal-by-deal on - off), `pop_run.sh`, `pop_queue.sh`, `humanbots_freq.py`.

## Results
(table)

## Flags
(on/off and why)

## Next steps
(list)
