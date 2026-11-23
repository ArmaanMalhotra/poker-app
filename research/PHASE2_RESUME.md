# Phase 2: paused 2026-11-23 (laptop battery). How to resume

## State
- **`main` @ 959f9f3** is what's deployed: Stage 1, Stage 2 and the Web Worker (Stage 2.3). It passes every test and is safe to deploy.
- **`phase2-wip` @ 074d08d** (currently checked out) holds the paused Phase 2 work in progress. It is **untested and not deployed**, and some files may be half-edited. Do not run `deploy.sh` from this branch until all tests pass.
- All sim, bench and solver processes were killed. Partial outputs are in `sim/bench/diag/out/p2/`, `sim/bench/out/gates/` (if present) and `js/ai/pf/`. The preflop re-solve may have been mid-run, so check `js/ai/pf/pf6*.js` against `git diff main -- js/ai/pf` before trusting them.

## The three paused workstreams

| # | Workstream | Owns | Deliverable section |
|---|---|---|---|
| A | **Bench upgrade:** long-memory sessions, stabber / counter-exploiter / nit / maniac bots, tilter base-rate fix, gate metrics, `sim/bench/gates.sh` with dry-run and quick modes, "before Phase 2" baseline | `sim/bench/` (not `diag/`) | `research/phase0/bench.md` → "Phase 2 bench" |
| B | **Opponent model and postflop exploitation:** `js/ai/oppmodel.js` (per-spot counts shrunk toward equilibrium, archetype backoff, showdown value/bluff tilt, sizing tells, elapsed-time signal, tilt score, leak sheet), model→ranges, confidence-weighted safe re-solve, budgeted spot locks, piKL smoothing, `P.EliteDiag` transparency | postflop parts of `elite.js`, `solver.js`, `oppmodel.js` | `elite-diagnosis.md` → "Phase 2 postflop exploitation" |
| C | **Preflop exploitation at 20bb**, confidence-gated (call-off vs jammers, steals, iso over limpers, BB raise vs limpers, 3-bet vs over-folders, value jams vs stations); **BB defence at 100bb** (overcall option + 6-max re-solve, user approved about 3–5 process-hours); **flat Elite timing**, including the "showman" style | preflop parts of `elite.js`, `timing.js`, `sim/solve_preflop.js`, `js/ai/pf/` | `elite-diagnosis.md` → "Phase 2 preflop exploitation" |

The design spec for all three is `research/phase2_research.md`.

**Rules that apply to every workstream:**
- Use public info only: elapsed think time is allowed, but never the pre-action box.
- Keep per-bot models.
- Never use a forced-hand solve for observation updates.
- The non-Elite action hash must stay `99d31d41`.
- All `sim/test_*.js` and the 4 headless Chrome autotests must pass: `?autotest=elite`, `&players=9`, `?autotest=mixed&tourney=1`, `&compute=slice`.
- Use det=1 caps=0.35 for bench runs.

## To resume
Tell Claude: **"resume phase 2"**. It will try to continue the three agents with their context intact. If that's no longer possible, it will start fresh agents with the briefs above, telling each one to read its own partial diff (`git diff main..phase2-wip -- <its files>`) first and to continue rather than redo the work.

After that come:
1. integrating and testing all three;
2. merging into `main`;
3. deploying;
4. the full 20k-hand gate suite (about 6–10 h; ask before starting);
5. writing `research/elite-v2.md`;
6. an honest Elite mode-card update.

## Numbers so far (from `research/elite-diagnosis.md`)
- **6-max 20bb vs Advanced:** about +5.4 ± 2.5 bb/100.
- **LBR HU 20bb:** fcpa −5.7 ± 16.3; fcpa+j −9.0 ± 10.0.
- **Exploitation:** barely any. River over-bluffer, river under-bluffer and the control earn about the same. This is what Phase 2 is meant to fix.
