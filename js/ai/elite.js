/* Elite tier: near-equilibrium play with a thin, safe layer of exploitation and "elite" psychology.
   (Research notes: research/elite_ai_techniques.md, gto_reference_numbers.md, elite_psychology.md.)

   Table size: 5-max charts at 3-5 seats, 6-max at 6, 9-max at 7-10 (lazy-loaded from js/ai/pf/; spare early seats
              are absorbed by the first folds, see pfSize / pfHistory).
   Preflop  - an equilibrium for the 5-max preflop game solved offline by external-sampling MCCFR at 11 stack
              depths (no ante) and 8 depths (big-blind ante), sim/solve_preflop.js -> js/ai/elite_preflop.js.
              Depths are interpolated; an opponent's off-tree raise size is mapped onto the neighbouring tree
              sizes with the pseudo-harmonic mapping (Ganzfried & Sandholm 2013). Facing an all-in, the call is
              decided by exact equity against the jammer's range (equilibrium range blended with what this
              particular player has shown), which is where the money is against humans.
   Postflop - heads-up pots are re-solved in real time from the actual decision point with the vectorised CFR
              solver (js/ai/solver.js) over both players' ranges. Ranges are tracked Pluribus-style: every action
              multiplies the actor's range by the probability the solved strategy takes that action with each
              hand, blended (safely, by sample size) with the HUD-stat model of how that player really plays,
              plus a small uniform floor. Stage 2.2 (CONFIG.search): depth-limited leaves with four continuation
              strategies per player, safe (gadget) re-solving after off-tree bets, and a 3-player solve rooted at the
              start of the street for 3-way pots; 4+ way pots fall back to the regular hand-reading engine, run with
              Elite accuracy.
   Exploitation is always a capped deviation from equilibrium (restricted-Nash-response style fold-frequency lock
   inside the solver; range blending), scaled by each archetype's exploitWeight and by how much it has seen.
   Integrity (Stage 1): each Elite bot sees only its seat view and keeps its own stats, tracker, profiles and beliefs;
   observation updates never use a solve that forced a real hand in; opponents are modelled from behaviour only.
   Psychology: near tilt-proof, results-independent, reads opponents' tilt and adjusts, deliberate (not emotional)
   gear changes, image awareness, and timing that carries no information about its hand. */
(function (P) {
  'use strict';
  var C = P.Cards, En = P.Engine, R = P.Ranges, clamp = P.clamp, NC = C.NCOMBO, CA = C.COMBO_A, CB = C.COMBO_B;

  var CONFIG = {
    iters: 260, msBudget: 420,       // decision solves (browser)
    obsIters: 150, obsMsBudget: 220, // solves used only to update the actor's range after an opponent's action
    forcedFrac: 0.6,                  // budget share of the re-solve when the bot's own hand fell outside the solved list
    // Deterministic bench mode (Poker.EliteBench = { iterCap: true } or { iterCap: {decide:{..}, obs:{..}} }): solves
    // stop at a fixed iteration count per street instead of on the wall clock, so results are bit-reproducible.
    // The defaults are the median iterations a decision / observation solve reaches at browser settings
    // (trialScale 1, the budgets above, 300 hands) on a 10-core Apple-silicon laptop running 6 jsc processes
    // (sim/bench/diag/iters.js, 20/50/100bb): research/elite-diagnosis.md, "Stage 1".
    iterCap: { decide: { 1: 180, 2: 220, 3: 260 }, obs: { 1: 110, 2: 140, 3: 150 } },
    // M2 bench knobs (det mode only, default 1 = unchanged): multiplier on every iteration cap (capMul) and, on top, on the
    // decision solves' caps (capMulDec), to emulate a faster solver / pondering at equal wall time (dup.js tgtconf=...)
    capMul: 1, capMulDec: 1,
    // hands per side in a solve (observation solves: x obsHandsFrac). Of these, `resid` are residual strength buckets
    // that carry the whole range tail beyond the cap (solver.js buildHands), so no belief mass is ever dropped.
    // Stage 1: 230 -> 300 (pruning cost and the over-folding it caused, research/elite-diagnosis.md "Stage 1").
    maxHands: 300, obsHandsFrac: 0.85, flopRunouts: 49,
    resid: 30,
    uniformFloor: 0.015,              // "mix 1-3% uniform into opponent ranges" (safety against range collapse)
    likTremble: 0,                    // leak-fold: postflop opponent updates, share of the action explained hand-independently
    pfN: true,                        // Stage 2.1: 6/9/10-max preflop charts (false = 5-max chart + seat mapping only)
    // Preflop jam hole (research/elite-diagnosis.md): facing an all-in on the chart, call with the chart's own vs-jam
    // node; deviate only when the jammer's per-node jam frequency is outside a 95% interval around the equilibrium one.
    // pfJamChart false = the pre-fix call-off everywhere (allInCall, no push/fold cap); pfJamDecay = per-opportunity decay of
    // the per-node counts (memory ~1/(1-d) opportunities).
    pfJamChart: true, pfJamDecay: 0.97,
    // Tiny all-ins: facing a preflop all-in whose size D (the chips Elite can put
    // in this street, min(current bet, own stack), bb) is at most maxBB, or at most relMaxBB and at most rel x the depth the
    // chart would be read at, the chart cannot price the call: it is read at the effective stack vs the largest live stack
    // (often a deep player still to act) and clamped to its shallowest solved depth (6bb), so it answered a 1.35bb shove as
    // a full 6-20bb one. Instead (tinyAllInCall) the call is priced exactly: the real amount to call vs the real pot (dead
    // blinds, antes, callers), the all-in players' ranges from the push/fold chart at their own depth and position
    // (R.jamPct, any two for a blind posted all-in; the pfx role stat's observed jam deviation, gated, shifts it), players
    // still to act behind entering (raise: Elite folds, call: multiway, equity realised at `realize` while anyone can still
    // bet), ICM through the bubble factor on chips lost only. pCall = logistic(EV / tau), tau = tau bb x clamp(call/4bb,
    // 0.1, 1) so a +0.5bb call for 0.35bb is not a coin flip. on false = the old behaviour (chart / allInCall).
    tinyAllIn: { on: true, maxBB: 5, rel: 0.4, relMaxBB: 12, behindRaise: 0.3, realize: 0.9, tau: 0.35 },
    // M0 fixes: heads-up charts (js/ai/pf/pf2n<depth>.js, sim/solve_preflop.js n=2: the SB is in position postflop) for
    // heads-up hands at least pfHUMin x the shallowest solved HU depth deep; shallower (or with antes, or while the file
    // loads) heads-up keeps the 5-max chart with three folds in front. false = never.
    pfHU: true, pfHUMin: 0.9,
    // bench-fixes (fix 1): above this effective stack (bb) the preflop exploitation layer (pfx) may never raise the
    // all-in probability above the chart's. pfx evaluates a jam the chart (nearly) never makes against the responder's
    // chart strategy at the facing-jam node, which deep is fitted to a nut-only jam range (fold all but AA/KK), so an
    // off-path 200bb jam looks like a free steal; the 3% tau anchor then turned 0% into 96-100% (vs GTO Wizard: Q5o
    // over a 3-bet, AJo/KQs over a 4-bet). 0 = off (the old behaviour). 20bb play (validated) is untouched.
    pfxDeepJamBB: 40,
    // bench-fixes (fix 2): postflop trees when the hand's effective starting stack is above deepBB (bb). All-in is a bet/raise
    // option only up to deepJamMax x the pot after the call (solver.js JAM_MAX = 12 otherwise); deepOver > 0 adds a bet of
    // that many pots on the flop and turn. At or below deepBB every tree is unchanged (20bb play identical).
    deepBB: 25, deepJamMax: 4, deepOver: 0,
    // bench-fixes (fix 3): heads-up charts per SB open size (see chart()); false = the 2.5bb chart for every open size.
    // benchSbOpen (bench only, never set by the game): this Elite's SB plays the root of that open-size family and opens it.
    pfOpenFam: true, benchSbOpen: 0,
    // experiment 4 (bench only, never set by the game): the out-of-position player never leads the flop into the preflop raiser
    benchNoLead: false,
    // bb-aggr (research/elite-diagnosis.md "BB out-of-position aggression"): Elite's OWN root options when it is the big blind
    // of a heads-up table (exactly 2 dealt in) and the hand's effective starting stack is above deepBB (bbDeep). Root only, so
    // the modelled opponent tree is unchanged; observation solves of Elite's own action use the same root.
    //   bbNoLead     flop, first to act, the opponent made the last preflop raise: no bet (check only)
    //   bb3bpSizes   flop, first to act, Elite made the last of 2 preflop raises (Elite 3-bet, called): root bet sizes (null = tree)
    //   bbTurnSizes  turn, single-raised pot, flop checked through, first to act: root bet sizes (null = tree [0.5, 1.0]);
    //                bbTurnAll: after any flop line (also after a called flop check-raise or lead)
    // ON since the bb integration (2026-11-29): leads 19% vs GTO Wizard-as-BB 1.4%; lead line -3.5 +- 1.7 bb/100 of BB hands
    bbNoLead: true, bb3bpSizes: null, bbTurnSizes: null, bbTurnAll: false,
    // bb-belief: Elite as the big blind of a heads-up hand (exactly 2 dealt in) deeper than deepBB, observing the in-position
    // opponent's bet or raise. Measured vs GTO Wizard's real cards, the observation solve's likelihood makes the bettor's
    // range too value-heavy (strength PIT 0.38, 28% of real hands in the lightest 10% of the belief). bbLikTemper = tau:
    // the update uses lik^tau (1 = off; the tremble bbLikTremble is mixed in first, as likTremble). bbGadPg: weight of
    // that tempered likelihood as the safe gadget's entering decision when facing that bet (the solver's pg/e mixing;
    // 0 = the plain Resolve gadget). Elite's SB play, other tables and depths are untouched.
    // bbLikPassive: the same tempering for that opponent's checks and calls; bbPfTemper: its preflop belief range ^tau
    // when postflop beliefs start (1 = off).
    bbLikTemper: 1, bbLikTremble: 0, bbGadPg: 0, bbLikPassive: 1, bbPfTemper: 1,
    // ---- ov-hu (overnight HU deep-stack work, 2026-12-20): every switch below is scoped to heads-up hands deeper than deepBB
    // sb-proto (scratch): Elite as the small blind/button of a heads-up hand deeper than deepBB (sbDeep).
    //   sbV5F     preflop, facing a non-all-in re-raise after Elite's own voluntary raise (5-bet over its 4-bet, 4-bet over its
    //             limp-raise): continue (call) at least as often as the equity vs the top sbV5F of hands pays
    //             (eq x sbV5Real x final pot - call, logistic); 0 = off (chart)
    //   sbFlopSizes  SRP flop, Elite the preflop raiser, in position after a check: root bet sizes (null = tree 0.33/0.75)
    //   sbTurnSizes  SRP turn, Elite the preflop raiser, in position after a check: root bet sizes (null = tree 0.5/1.0)
    //   sbRivSizes   SRP river, the same (null = tree 0.33/0.75/1.5)
    //   sbFlopAll    (ov-hu) sbFlopSizes on every flop Elite (SB) is checked to: also limped, 3-bet (as the caller) and 4-bet pots
    // ov-hu: sbV5F ON at 0.03 (bug fix: AK/AQs/KQs/TT folded to a 49.5bb 5-bet read as a 200bb jam; no measurable loss in the gates)
    sbV5F: 0.03, sbV5Real: 0.9, sbV5T: 1.0, sbFlopSizes: null, sbTurnSizes: null, sbRivSizes: null, sbFlopAll: false,
    // turn-fix prototype (Reach gadget, Brown & Sandholm 2017): the in-position opponent's earlier actions this hand
    // that its observation solve rated below its best root action leave per-combo gifts (chips); the safe gadget facing
    // its bet on streets bbGiftSt lowers each combo's alt by bbGift x gift (capped at bbGiftCap x pot). 0 = off.
    bbGift: 0, bbGiftCap: 0.5, bbGiftSt: [2],
    // deepCapOrder (HU200 AKo push/fold cap bug): facing an off-chart jam (open-jam, jam over a limp) with the effective stack
    // above deepBB, the push/fold cap keeps the top `share` (4.3bb / depth) of hands, ranked by equity vs random, so at 200bb
    // TT/JJ called while AK folded (+67bb call-off EV). true = rank by equity vs the top `share` of hands (the tight range a
    // deep jam actually is): AK ranks above JJ. false = the old ranking. At or below deepBB nothing changes.
    deepCapOrder: true,
    // bbTurnPg / bbTurnTau (ov-hu, the BB turn fold pin): Elite as the heads-up big blind deeper than deepBB facing the in-position
    // opponent's TURN bet or raise. Against GTO Wizard's real hands the turn folds had call-down EV +2.1 +- 1.3 bb (vs 0.75 pot)
    // and +1.6 +- 0.9 (vs 0.33 pot) per fold, while river folds were ~0 (-0.5): the safe gadget pins the turn fold at the
    // observation solve's equilibrium (the bettor's weakest hands opt out at a high check-back value). bbTurnPg = weight of the
    // Bayesian entering model in the turn gadget (the solver's pg/e mixing; 1 - pg stays the free Resolve choice), the model
    // being the observation likelihood ^ bbTurnTau (flatter = more bluffs believed). Beliefs themselves are not changed.
    // 0 = off. Flop, river, the SB and every other format are untouched.
    // turnPgSB: the same turn gadget when Elite is the SB facing the BB's turn bet (its turn folds: +2.0 +- 1.9 / +1.0 +- 1.7 bb, n.s.)
    bbTurnPg: 0, bbTurnTau: 1, turnPgSB: false,
    // ---- v3-turnfix (research/v3/turnfix.md): scope and safety of the turn gadget above
    //   turnPgFull / turnPgMax   the entering-model weight is bbTurnPg for bets up to turnPgFull x the pot and falls linearly to 0
    //             (the safe gadget) at turnPgMax: against big overbets and jams the flat model is exploitable (LBR), against
    //             ordinary sizes it is not. Infinity = every size (ov-hu's version).
    //   turnAdapt null = off (the weight above for everyone). {L0, decay, clip, cap}: weight x P(this opponent's turn bets are as
    //             bluffy as the flat model), from its SHOWN hands only: log odds = L0 + sum of decay^age x
    //             clamp(log P(hand | flat model) - log P(hand | plain model), +-clip), clamped to +-cap.
    turnPgFull: Infinity, turnPgMax: Infinity, turnAdapt: null,
    // ---- v3-preflop (research/v3/preflop.md): every switch of that branch is in this block
    // pfRS: preflop spots the charts do not have are solved on the fly (rsWhy / rsAt / P.PreSolver) instead of being read off
    // the nearest chart node or handed to the reads fallback. false = the old behaviour everywhere.
    // pfRSLimp: 0 = with open-limpers in an unraised pot keep the chart (limpers as dead money); 1 = solve those spots too
    // pfRSBB: also solve the big blind against a single raise (not heads-up). Closer to strong players at 100bb than the chart, but
    //         unproven at other depths, too loose against the small blind when short, and it skips the per-player exploit step
    // pfRSOpt:
    //   up / down  a raise more than `up` x / less than `down` x the chart's size counts as a different spot
    //   short      a raiser with less than this share of the depth the chart is read at counts as a different spot
    //   openTight  a bigger open means a tighter range: top (2.5 / size)^openTight of the chart's opens
    //   model      overrides of the equity-realisation model (P.PreSolver FIT, fitted to GTO Wizard's real heads-up decisions); maxNodes: size at which the tree is trimmed
    //   model3     the same for two players left after a re-raise at tables of 3+: the in-position player realises less there. Fitted on half
    //              of the Pluribus-match decisions of openers facing a 3-bet, checked on the other half (research/v3/preflop.md)
    //   deep3      an opener facing a 3-bet at least this deep (bb), not first to act at the table: solve instead of the chart (0 = off)
    // pfV3: re-solved charts in js/ai/pf/v3/ (index PF3 below) with the fitted equity-realisation model; a table size, ante or
    // depth that has no v3 chart keeps the old one. false = the old charts everywhere.
    pfV3: true,
    pfRS: true, pfRSLimp: 0, pfRSBB: false,
    pfRSOpt: { up: 1.18, down: 0.8, short: 0.7, openTight: 0.5, model: {}, model3: { kip: 1.4, ip: 0.15 }, deep3: 60, maxNodes: 160 }
  };
  /* ==== v3-bughunt (research/v3/bughunt.md): correctness fixes, all ON; false = the old (wrong) behaviour, kept only for
     paired tests. With equal starting stacks play changes only through bhLimpFold, bhJamCallers, bhEarlySeat (10 players) and bhCallers.
       bhExcess    postflop: chips an opponent bets beyond what the other player can match come back to it, so they are taken out of
                   the solve's pot and bet (before, a short stack facing a covering jam was offered the whole overbet as pot)
       bhJamDepth  preflop: a call of an all-in is read at the depth actually at stake (min of the bet and Elite's stack), not at
                   the depth of the deepest live player (a 20bb shove at a 100bb table was answered with a 100bb range)
       bhEffRaise  preflop: a raise that covers every other live stack is an all-in on the chart, and the size mapping between the
                   chart's raise and its all-in uses the stack in play, not the raiser's own (100bb raising to 20bb into 20bb)
       bhLimpFold  preflop: an open-limper (dead money, already folded on the chart) folding later adds no second fold to the line
       bhNoRaise   preflop: when Elite may not raise, the chart's raise share calls (as facing an all-in) instead of vanishing
       bhJamCallers preflop: the solved tree stops at 3 players in a pot, so facing a jam and two callers its node only has a fold and
                   Elite folded every hand, aces included. Such a node (no call action) is now priced by exact equity
       bhEarlySeat preflop, first in from a seat the chart does not have (10-handed; 6+ while the big charts load): the chart's first
                   seat, no wider than the opening share for the real number of players behind; before, the reads engine, whose
                   raise class is anchored on the open-jam's EV and folded AA 80% / QQ 93% at 25bb
       bhCallers   preflop: a raise with more cold callers than the tree has: the surplus callers become dead money for the raising
                   range (non-premium raises halved) and the rest calls by its multiway price; before, the reads engine, which
                   priced a squeeze against the raiser alone and raised ~100% (76s over a 3-bet and a cold call). Raised
                   pots on no chart at all (a limp-re-raise, ...): the top 3% raises, everything else by the same price. Also
                   where the tree has the line but no overcall (raise, cold call, Elite not in the BB: 55 folded 97%)
       bhMwEq      preflop equity against several ranges: Ranges.multiwayEq (the shared approximation, untouched for the other tiers)
                   is 3 to 8 points too low against real calling ranges (55 against three: 15% for a true 24%), so Elite folded
                   too much in every multiway all-in. mwEq is refitted to 1560 Monte Carlo spots (sim/bench/diag/bh_mweq.js) (held-out error 1.4 points)
       bhBfRatio   tournaments: the bubble-factor correction of a chart call-off scales the chart's probability by the change of the
                   exact one (before, it was a difference: where the two disagreed 55 kept half its calls and 88 none)
       bhTinyRaise small all-in with players behind: a raise behind was counted as a lost call for every hand, so QQ folded 82% to a
                   1.4bb jam with 8 players to act; hands with 55%+ against the top 12% now keep their share of the main pot
       bhUneven3   3-way postflop solve with a shortest stack below bhUneven3 x the second deepest (or a bet above it): the n-way
                   solver with real stacks and side pots; decide3 gives everyone the shortest stack, so a 12bb bet with a 5bb
                   player in the pot was priced as a 5bb call. 0 = off */
  CONFIG.bhJamCallers = true; CONFIG.bhEarlySeat = true; CONFIG.bhCallers = true; CONFIG.bhMwEq = true; CONFIG.bhBfRatio = true; CONFIG.bhTinyRaise = true; CONFIG.bhUneven3 = 0.6;
  CONFIG.bhExcess = true; CONFIG.bhJamDepth = true; CONFIG.bhEffRaise = true; CONFIG.bhLimpFold = true; CONFIG.bhNoRaise = true;

  /* ------------------------------------------------------------------ preflop chart lookup */
  /* ---- v3-icm: tournament equity (research/v3/icm.md). Only read when the table is a tournament (state.tour).
     pf        preflop from the hand's own equilibrium (js/ai/icmpf.js): real stacks, ante, ICM prize equity of every seat. false =
               the equal-stack chip-EV charts with a bubble factor on the call-off, as before
     pfMaxBB   ... for seats whose effective stack is at most this many big blinds (deeper: the charts)
     open      first-in raise size (bb) in that tree
     post      heads-up and 3-way postflop solves on prize equity instead of chips (solver.js spec.util); no effect with two left
     bfLost    bug fix: where the bubble factor is still used (call-offs deeper than pfMaxBB, spots off the model) it weighs only the
               chips lost. Before, it was charged on the call whether it won or lost: with bf 1.25 an even-money call-off
               needed 62.5% equity instead of 55.6%
     days      the same solver with chip EV on days with rising blinds (no rebuys, so stacks drift apart): true = rising-blind days,
               'all' = every cash day */
  CONFIG.icm = { pf: true, pfMaxBB: 26, open: 2.1, post: true, bfLost: true, days: false };
  var DIG = '0123456789abcdefghijklmnopqrstuvwxyz';
  var cache = {};
  /* Stage 2.1: n-max charts (6, 9, 10-max; sim/solve_preflop.js n=..) live in js/ai/pf/pf<K><a|n><depth>.js, one file per
     table size / ante / depth, loaded on demand by a script tag (works on file:// and on the site; plain load() under
     jsc, which is synchronous, so sims stay deterministic). Until a file arrives the embedded 5-max chart is used with
     the seat mapping below. P.ElitePreflopIndex (in elite_preflop.js) lists the solved depths. */
  var PFN_BASE = (function () {
    try { var cs = typeof document !== 'undefined' && document.currentScript; if (cs && cs.src) return cs.src.replace(/[^\/]*$/, '') + 'pf/'; } catch (e) { /* not a browser */ }
    return 'js/ai/pf/';
  })();
  var pfnPending = {};
  /* v3-preflop charts (js/ai/pf/v3/pf<K><a|n><depth>[o<100 x open>].js): solved depths by table size, 'on' / 'oa' = heads-up open sizes */
  var PF3 = {'2':{'a':[6,8,10,12,15,20,25,30,40,50,75,100,200],'n':[6,8,10,12,15,20,25,30,40,50,75,100,150,200],'oa':[2,2.25,3],'on':[2,2.25,3]}};
  function v3For(K, ante) { var e = CONFIG.pfV3 && PF3[K]; return e && e[ante ? 'a' : 'n'] ? 'v' : ''; } // '' = the old chart family
  function famTag(fam) { return fam ? 'o' + Math.round(fam * 100) : ''; } // fix 3: heads-up open-size family ('' = the 2.5bb base)
  function pfnEntry(K, ante, depth, fam) { // the loaded table for (size, ante, depth[, open family]), or null (and a load is started)
    var v3 = v3For(K, ante), id = v3 + K + (ante ? 'a' : 'n') + depth + famTag(fam), S = P.ElitePreflopN || (P.ElitePreflopN = {});
    if (S[id] || pfnPending[id]) return S[id] || null;
    pfnPending[id] = 1;
    var file = PFN_BASE + (v3 ? 'v3/pf' + id.slice(1) : 'pf' + id) + '.js';
    try {
      if (typeof document !== 'undefined' && document.createElement) {
        var el = document.createElement('script'); el.src = file; el.async = true;
        (document.head || document.documentElement).appendChild(el);
      } else if (typeof load === 'function') load(file);
    } catch (e) { /* missing file: stay on the 5-max chart */ }
    return S[id] || null;
  }
  function pfnDepths(K, ante) { var I = v3For(K, ante) ? PF3 : P.ElitePreflopIndex, e = I && I[K]; return e ? e[ante ? 'a' : 'n'] || null : null; }
  function table(ante, K, fam) {
    if (K && (K !== 5 || v3For(5, ante))) { // a sparse view of the depths loaded so far
      var ds = pfnDepths(K, ante), o = {}, S = P.ElitePreflopN || {};
      if (ds) ds.forEach(function (d) { var e = S[v3For(K, ante) + K + (ante ? 'a' : 'n') + d + famTag(fam)]; if (e) o[d] = e; });
      if (Object.keys(o).length || K !== 5) return Object.keys(o).length ? o : null; // (5-max: the embedded chart until a v3 file is loaded)
    }
    var PF = P.ElitePreflop; return PF ? (ante ? PF.ante : PF.noante) : null;
  }
  function depthsOf(tb) { return Object.keys(tb).map(Number).sort(function (a, b) { return a - b; }); }
  function decode(ante, depth, key, K, fam) {
    K = K || 5;
    var v3 = v3For(K, ante), S5 = P.ElitePreflopN || {}; if (v3 && K === 5 && !S5['v5' + (ante ? 'a' : 'n') + depth]) v3 = '';
    var ck = v3 + (K !== 5 ? K : '') + (ante ? 'a' : 'n') + depth + famTag(fam) + ':' + key;
    if (cache[ck] !== undefined) return cache[ck];
    var d = K !== 5 || v3 ? pfnEntry(K, ante, depth, fam) : ((P.ElitePreflop || {})[ante ? 'ante' : 'noante'] || {})[depth], n = d && d.nodes[key];
    if (!n) { if (d) cache[ck] = null; return null; }
    var acts = n[0].split(' ').map(function (s) { return { t: s[0], to: s.length > 1 ? +s.slice(1) : 0 }; });
    var A = acts.length, pr = new Float32Array(169 * A), s = n[1];
    if (s.indexOf('.') >= 0) { // n-max files: run-length coded ("<class token>.<repeat count in base 36>")
      var ex = '', i = 0, tk = '';
      while (i < s.length) { if (s[i] === '.') { for (var r = DIG.indexOf(s[i + 1]); r > 1; r--) ex += tk; i += 2; } else { tk = s.substr(i, A - 1); ex += tk; i += A - 1; } }
      s = ex;
    }
    for (var c = 0; c < 169; c++) {
      var left = 1;
      for (var a = 0; a < A - 1; a++) { var q = DIG.indexOf(s[c * (A - 1) + a]) / 35; pr[c * A + a] = q; left -= q; }
      pr[c * A + A - 1] = Math.max(0, left);
    }
    cache[ck] = { acts: acts, pr: pr, A: A, open: d.open, sbOpen: d.sbOpen, iso: d.iso, oop: d.oop !== undefined ? d.oop : 0.12 };
    return cache[ck];
  }
  /* strategy at a tree key for a stack depth: interpolated in log-depth between the two nearest solved depths.
     returns {acts:[t...], probs(cls)->{f,c,r,a}, open,...} or null */
  /* fix 3: heads-up, once the SB has open-raised to oz bb (toks.oz), the strategy is interpolated (in log open size) between
     the two nearest charts solved with that SB open size (pf2n<depth>o<100 x open>.js; the base pf2n<depth>.js files are
     the 2.5bb solve). Any other line, an open of exactly 2.5bb, or CONFIG.pfOpenFam false: the base chart, as before. */
  var PF_HU_OPEN = 2.5;
  function chart(ante, effBB, key, K, oz) {
    var I = v3For(2, ante) ? PF3 : P.ElitePreflopIndex, fl = K === 2 && oz > 0 && CONFIG.pfOpenFam !== false && I && I[2] && I[2]['o' + (ante ? 'a' : 'n')];
    if (!fl || Math.abs(oz - PF_HU_OPEN) < 1e-6) return chart1(ante, effBB, key, K, 0);
    var fs = fl.concat([PF_HU_OPEN]).sort(function (a, b) { return a - b; }), f1 = fs[0], f2 = fs[fs.length - 1], j;
    if (oz <= f1) f2 = f1; else if (oz >= f2) f1 = f2;
    else for (j = 0; j + 1 < fs.length; j++) if (fs[j] <= oz && oz <= fs[j + 1]) { f1 = fs[j]; f2 = fs[j + 1]; break; }
    var w = f1 === f2 ? 0 : (Math.log(oz) - Math.log(f1)) / (Math.log(f2) - Math.log(f1));
    var A = chart1(ante, effBB, key, K, f1 === PF_HU_OPEN ? 0 : f1), B = f2 === f1 ? A : chart1(ante, effBB, key, K, f2 === PF_HU_OPEN ? 0 : f2);
    if (!A && !B) return chart1(ante, effBB, key, K, 0); // family files not loaded (yet): the base chart
    if (!A || !B || A === B) return A || B;
    var nr = w < 0.5 ? A : B;
    return { depth: nr.depth, near: nr.near, lo: nr.lo, hi: nr.hi, fam: [f1, f2, w],
      probs: function (cls) { var o1 = A.probs(cls), o2 = B.probs(cls), o = {}; ['f', 'c', 'r', 'a'].forEach(function (t) { o[t] = (1 - w) * o1[t] + w * o2[t]; }); return o; } };
  }
  function chart1(ante, effBB, key, K, fam) {
    K = K || 5;
    if (K !== 5 || v3For(5, ante)) { // ask for the two solved depths around effBB first, so they are what gets used once loaded
      var all = pfnDepths(K, ante) || [], j0;
      for (j0 = 0; j0 < all.length && all[j0] < effBB; j0++);
      pfnEntry(K, ante, all[Math.min(j0, all.length - 1)], fam); if (j0 > 0) pfnEntry(K, ante, all[j0 - 1], fam);
    }
    var tb = table(ante, K, fam);
    if (!tb) return null;
    var ds = depthsOf(tb), lo = ds[0], hi = ds[ds.length - 1], k;
    for (k = 0; k < ds.length; k++) { if (ds[k] <= effBB) lo = ds[k]; if (ds[k] >= effBB) { hi = ds[k]; break; } }
    if (effBB <= ds[0]) lo = hi = ds[0];
    if (effBB >= ds[ds.length - 1]) lo = hi = ds[ds.length - 1];
    var A = decode(ante, lo, key, K, fam), B = decode(ante, hi, key, K, fam);
    if (!A && !B) return null;
    if (!A) A = B; if (!B) B = A;
    var w = lo === hi ? 0 : (Math.log(effBB) - Math.log(lo)) / (Math.log(hi) - Math.log(lo));
    return {
      depth: w < 0.5 ? lo : hi, near: w < 0.5 ? A : B, lo: lo, hi: hi,
      probs: function (cls) {
        var o = { f: 0, c: 0, r: 0, a: 0 };
        [[A, 1 - w], [B, w]].forEach(function (pair) {
          var N = pair[0], ww = pair[1];
          if (ww <= 0) return;
          for (var a = 0; a < N.A; a++) o[N.acts[a].t] += ww * N.pr[cls * N.A + a];
        });
        return o;
      }
    };
  }

  /* Table size (Stage 2.1). Chart size K for a hand with n dealt in: 3-5 -> the embedded 5-max chart; 6 -> 6-max;
     7-9 -> 9-max; 10 -> 10-max (else 9-max). While an n-max file is still loading (or with CONFIG.pfN off) the 5-max
     chart is used. With n < K the missing seats are folds in front (UTG.. of a 9-max table folded; exact up to the
     card removal of the folded hands). With n > K there are n-K "spare" seats: the first n-K folds (or open-limps,
     kept as dead money) by non-blind seats are absorbed, as if those players had never been dealt in, and every
     other seat takes the next chart seat in order. So an early-seat open maps onto the chart's first open (UTG) and
     everyone behind stays on the chart; only a line with more than K-2 non-blind entrants before n-K folds (a
     non-blind seat would need a blind's chart seat) is off the tree. When all spare seats fold first this is the old
     "extra seats' folds are dropped" mapping. extraSeats(h, K) = the first n-K seats in action order: when one of
     them is first in (nobody has entered yet) it uses the fallback, as before. */
  function seatOrder(h) {
    var N = h.p.length, order = [], k, s;
    for (k = 1; k <= N; k++) { s = (h.bbSeat + k) % N; if (h.p[s].inHand) order.push(s); } // UTG first .. BB last
    return order;
  }
  function extraSeats(h, K) { var order = seatOrder(h), k = K || 5; return order.length > k ? order.slice(0, order.length - k) : []; }
  function pfnPrefetch(K, ante, effBB) { // the two solved depths around effBB
    var all = pfnDepths(K, ante) || [], j;
    if (!all.length) return;
    for (j = 0; j < all.length && all[j] < effBB; j++);
    pfnEntry(K, ante, all[Math.min(j, all.length - 1)]); if (j > 0) pfnEntry(K, ante, all[j - 1]);
  }
  function huChartOn(state) { // M0 fixes: a heads-up hand deep enough for the HU charts (prefetches them)
    var h = state.hand, ante = state.ante > 0, ds = CONFIG.pfHU === false ? null : pfnDepths(2, ante), e = Infinity, i;
    if (!ds || !ds.length) return false;
    for (i = 0; i < h.p.length; i++) if (h.p[i].inHand) e = Math.min(e, h.startStacks[i] / state.bb);
    if (!(e >= ds[0] * (CONFIG.pfHUMin || 0.9))) return false;
    pfnPrefetch(2, ante, e);
    return !!table(ante, 2);
  }
  function pfSize(state) {
    var h = state.hand, n = 0, i, ante = state.ante > 0;
    for (i = 0; i < h.p.length; i++) if (h.p[i].inHand) n++;
    if (n === 2 && huChartOn(state)) return 2;
    if (n <= 5 || CONFIG.pfN === false) { if (v3For(5, ante)) for (i = 0; i < h.p.length; i++) if (h.p[i].inHand) pfnPrefetch(5, ante, h.startStacks[i] / state.bb); return 5; }
    var want = n === 6 ? [6] : n <= 9 ? [9] : [10, 9];
    for (var w = 0; w < want.length; w++) {
      var K = want[w];
      if (!pfnDepths(K, ante)) continue;
      for (i = 0; i < h.p.length; i++) if (h.p[i].inHand) pfnPrefetch(K, ante, h.startStacks[i] / state.bb);
      if (table(ante, K)) return K;
    }
    return 5;
  }
  /* preflop action tokens so far, as the solved tree sees them (see above); toks.K = chart size, toks.spare = spare
     seats not yet absorbed, toks.entered = someone has voluntarily entered. null when the line is off the tree. */
  function pfHistory(state) {
    var h = state.hand, K = pfSize(state), n = seatOrder(h).length, i;
    var toks = [], off = false, spare = Math.max(0, n - K), nb = Math.max(0, K - n), seen = {}, entered = false, mapped = false;
    for (i = 0; i < K - n; i++) toks.push({ t: 'f', seat: -1 });
    var limpedS = {}, reach = h.p.map(function (p, j) { return p.inHand ? h.startStacks[j] : 0; }); // (v3-bughunt) reach: the most each live seat can have in front
    h.actions.forEach(function (a, ai) {
      if (off || a.street !== 0 || a.seat < 0) return;
      if (a.type === 'ante') reach[a.seat] -= a.add;
      if (a.type === 'sb' || a.type === 'bb' || a.type === 'ante' || a.type === 'return' || a.type === 'deal') return;
      var t = a.type === 'fold' ? 'f' : (a.type === 'call' || a.type === 'check') ? 'c' : (a.allIn ? 'a' : 'r'), inPlay = h.startStacks[a.seat];
      if (t === 'f') reach[a.seat] = 0;
      if (CONFIG.bhEffRaise && (t === 'r' || t === 'a')) { // the stack in play: the deepest other live player
        var mo = 0; for (var j = 0; j < reach.length; j++) if (j !== a.seat && reach[j] > mo) mo = reach[j];
        if (a.to >= mo) t = 'a';
        inPlay = Math.min(inPlay, Math.max(mo, a.facing + a.to - (a.add || 0)));
      }
      if (t === 'f' && limpedS[a.seat] && CONFIG.bhLimpFold) return; // its chart seat has folded already
      // open-limps (not in the solved tree, where only the SB may limp): treat the limper as dead money and
      // play on as if it had folded (isolation raises are sized up per limper in raiseSize())
      var limp = t === 'c' && a.raiseNum === 0 && a.seat !== h.sbSeat && a.seat !== h.bbSeat, ghost = false;
      if (n > K && !seen[a.seat] && a.seat !== h.sbSeat && a.seat !== h.bbSeat) { // first action of a non-blind seat
        seen[a.seat] = 1;
        if (spare > 0 && (t === 'f' || limp)) { spare--; if (t === 'f') return; ghost = mapped = true; } // absorbed
        else if (nb >= K - 2) { off = true; return; } // would need a blind's chart seat
        else { nb++; if (spare > 0) mapped = true; } // an entrant ahead of an unabsorbed spare seat: shifted onto the chart
      }
      if (t !== 'f') entered = true;
      if (limp) limpedS[a.seat] = 1;
      toks.push({ t: limp ? 'f' : t, limp: limp, ghost: ghost, seat: a.seat, to: a.to, pot: a.pot, cur: a.to - (a.add || 0), stack: inPlay, facing: a.facing, raiseNum: a.raiseNum, ai: ai });
    });
    if (off) return null;
    toks.K = K; toks.spare = spare; toks.entered = entered; toks.mapped = mapped;
    // fix 3: heads-up, the SB's open-raise size (bb) selects the open-size family of the chart (0 = none: the base chart)
    toks.oz = 0; var ante3 = state.ante > 0;
    if (CONFIG.pfOpenFam === false) toks.oz = 0;
    else if (K === 2 && toks.length && toks[0].seat === h.sbSeat && toks[0].t === 'r') toks.oz = toks[0].to / state.bb;
    else if (K === 2 && v3For(2, ante3) && (!toks.length || toks[0].seat === h.sbSeat)) { // (v3-preflop) first in or after a limp: the open size Elite uses at this depth
      var e3 = Infinity; for (i = 0; i < h.p.length; i++) if (h.p[i].inHand) e3 = Math.min(e3, h.startStacks[i] / state.bb);
      toks.oz = toks.length || !(CONFIG.benchSbOpen > 0) ? (e3 <= 30 ? 2 : e3 <= 75 ? 2.25 : 2.5) : +CONFIG.benchSbOpen;
    } else if (K === 2 && !toks.length && CONFIG.benchSbOpen > 0) toks.oz = +CONFIG.benchSbOpen; // bench only: an SB that plays the family's root
    return toks;
  }
  function key(toks, upto) { var s = ''; for (var i = 0; i < upto; i++) if (!toks[i].ghost) s += toks[i].t; return s; } // absorbed limpers have no chart seat
  function bbVsLimpKey(K) { var s = ''; for (var i = 0; i < K - 2; i++) s += 'f'; return s + 'c'; }

  /* pseudo-harmonic mapping: probability that a bet of x (pot fractions) is treated as the smaller size a (vs b) */
  function harmonic(a, b, x) {
    if (x <= a) return 1; if (x >= b) return 0;
    return (b - x) * (1 + a) / ((b - a) * (1 + x));
  }

  /* Strategy for a class at preflop decision index `upto` of the history (the decision *after* toks[0..upto-1]).
     If the last opponent raise was a non-standard size, blend the "raise" and "all-in" branches. */
  function pfStrategyAt(state, toks, upto, cls, effBB, ante) {
        var K = toks.K || 5, k0 = key(toks, upto), oz = toks.oz, base = chart(ante, effBB, k0, K, oz);
    // find the most recent aggressive token before upto
    var j = -1;
    for (var q = upto - 1; q >= 0; q--) if (toks[q].t === 'r' || toks[q].t === 'a') { j = q; break; }
    if (j < 0 || toks[j].seat < 0) return base ? base.probs(cls) : null;
    var tk = toks[j], bb = state.bb;
    // tree sizes at the node where that raise happened
    var parent = chart(ante, effBB, key(toks, j), K, oz);
    if (!parent) return base ? base.probs(cls) : null;
    var Ntree = parent.near, rAct = null;
    Ntree.acts.forEach(function (a) { if (a.t === 'r') rAct = a; });
    // sizes as pot fractions of the raise increment over the bet it faced (tk.cur = the current bet before the raise)
    var potBefore = Math.max(1, tk.pot) / bb, curBefore = tk.cur / bb, x = (tk.to / bb - curBefore) / potBefore;
    var jamTo = tk.stack / bb; if (CONFIG.bhEffRaise) jamTo = Math.min(jamTo, effBB); // (v3-bughunt) all-in for the depth the chart is read at
    var B = (jamTo - curBefore) / potBefore;
    var A = rAct ? (rAct.to - curBefore) / potBefore : null;
    var alt = toks.slice(0, upto).map(function (t) { return { t: t.t, ghost: t.ghost }; });
    alt[j].t = tk.t === 'r' ? 'a' : 'r';
    var other = chart(ante, effBB, key(alt, upto), K, oz);
    if (CONFIG.bhEffRaise && tk.t === 'r' && tk.to / bb >= effBB - 1e-6 && other) return other.probs(cls); // it puts the stack in play all-in
    if (A === null || A >= B) return base ? base.probs(cls) : (other ? other.probs(cls) : null);
    var wR = clamp(harmonic(Math.max(0, A), B, x), 0, 1); // weight on the "standard raise" branch (a valid mixture)
    if (P.EliteDiag && cls === 0) (P.EliteDiag.pfmap = P.EliteDiag.pfmap || []).push({ hand: state.hand.id, upto: upto, x: x, A: A, B: B, wR: wR, t: tk.t, seat: tk.seat, effBB: effBB, to: tk.to / bb, cur: tk.cur / bb, pot: potBefore, rTo: rAct ? rAct.to : null, jamTo: jamTo, facing: (tk.facing || 0) / bb, key: key(toks, j) });
    var pr = tk.t === 'r' ? base : other, pa = tk.t === 'a' ? base : other;
    if (!pr && !pa) return null;
    if (!pr) return pa.probs(cls); if (!pa) return pr.probs(cls);
    var o1 = pr.probs(cls), o2 = pa.probs(cls), o = {};
    ['f', 'c', 'r', 'a'].forEach(function (t) { o[t] = wR * (o1[t] || 0) + (1 - wR) * (o2[t] || 0); });
    return o;
  }

  /* ------------------------------------------------------------------ v3-preflop: on-the-fly preflop solve (CONFIG.pfRS)
     The charts cover one raise size per node, at most one cold caller, no limpers and equal stacks. Everything else people do
     (4-5x opens, an open with callers in front, limps and limp-raises, small 3-bets, a short raiser) used to be answered by
     the nearest chart node (a 5bb open at 20bb was read as a 2.1bb one, because the all-in branch the size mapping needs is
     pruned from the chart; an open plus a caller had no call at all) or by the reads fallback, which squeezed K8o and T4o.
     rsWhy() decides whether a decision is such a spot; rsAt() then solves the remaining preflop betting from the real bets,
     stacks and dead money with P.PreSolver (js/ai/solver.js), both sides from the ranges their actions imply (rsRange).
     Public information only; the same line gives the same solution in every seat, so the result is cached by line. */
  function rsOn() { return !!CONFIG.pfRS && !!P.PreSolver; }
  function rsVol(a) { return a.street === 0 && a.seat >= 0 && (a.type === 'fold' || a.type === 'call' || a.type === 'check' || a.type === 'raise' || a.type === 'bet'); }
  function rsPB(h, seat) { var o = seatOrder(h); return Math.max(1, o.length - 1 - o.indexOf(seat)); } // players behind, before anyone acts
  /* why the chart cannot answer decision `upto` (null = it can). toks null = the line does not fit any chart */
  function rsWhy(st, toks, upto, seat, ante) {
    var h = st.hand, R0 = CONFIG.pfRSOpt, i, lvl = 0, callers = 0, limps = 0, lastR = -1, own = false;
    if (!toks) return 'line';
    var idx = upto < toks.length ? toks[upto].ai : h.actions.length;
    for (i = 0; i < upto; i++) {
      var t = toks[i]; if (t.seat < 0) continue;
      if (t.t === 'r' || t.t === 'a') { lvl++; callers = 0; lastR = i; } else if (t.limp) limps++; else if (t.t === 'c' && lvl > 0) callers++;
      if (t.seat === seat) own = true;
    }
    if (!lvl) return limps && CONFIG.pfRSLimp ? 'limp' : null;
    if (toks[lastR].t === 'a') return null; // facing an all-in: chartCallOff / tinyAllInCall / allInCall
    if (limps) return 'limper, raised';
    var eff = 0, me = h.startStacks[seat], K = toks.K || 5; // depth the chart would be read at
    for (i = 0; i < h.p.length; i++) if (i !== seat && h.p[i].inHand && !rsFolded(h, i, idx)) eff = Math.max(eff, h.startStacks[i]);
    eff = Math.min(eff, me) / st.bb;
    if (callers) return 'callers'; // the charts have no call (or, 6-max big blind, a rarely visited and noisy one)
    if (R0.deep3 && K > 2 && lvl === 2 && own && eff >= R0.deep3 && seatOrder(h)[0] !== seat && h.p.filter(function (x, q) { return x.inHand && !rsFolded(h, q, idx); }).length === 2) return 'opener vs 3-bet';
    if (CONFIG.pfRSBB && K > 2 && lvl === 1 && seat === h.bbSeat) return 'bb vs open';
    if (h.startStacks[toks[lastR].seat] / st.bb < R0.short * eff) return 'short raiser';
    for (i = 0; i <= lastR; i++) {
      if (toks[i].t !== 'r' || toks[i].seat < 0) continue;
      var par = chart(ante, eff, key(toks, i), K, toks.oz), rt = null;
      if (par) par.near.acts.forEach(function (a) { if (a.t === 'r') rt = a.to; });
      if (rt === null) return 'no raise on the chart';
      var x = toks[i].to / st.bb;
      if (K === 2 && i === 0 && CONFIG.pfOpenFam !== false && toks.oz) rt = clamp(x, 2, 3); // heads-up open-size families
      if (lvl > 1 && i > 0) { var pc = 0, q; for (q = i - 1; q >= 0; q--) if (toks[q].t === 'r') { pc = toks[q].to / st.bb; break; } if (pc) { var p0 = chart(ante, eff, key(toks, q), K, toks.oz), r0 = null; if (p0) p0.near.acts.forEach(function (a) { if (a.t === 'r') r0 = a.to; }); if (r0) rt *= pc / r0; } }
      if (x / rt > R0.up || x / rt < R0.down) return 'raise size';
    }
    if (!chart(ante, eff, key(toks, upto), K, toks.oz)) return 'pruned';
    return null;
  }
  function rsFolded(h, s, idx) { for (var i = 0; i < idx; i++) if (h.actions[i].seat === s && h.actions[i].type === 'fold') return true; return false; }
  var RS_LIMP = null;
  function rsLimpRange(sb) { // population open-limp range by playability percentile: capped, few premiums (sb: the small blind completing behind limpers)
    if (!RS_LIMP) RS_LIMP = [0, 1].map(function (b) {
      var w = new Float64Array(169);
      for (var c = 0; c < 169; c++) { var p = R.PLAY.pct[c]; w[c] = b ? (p < 0.1 ? 0.5 : p < 0.7 ? 1 : 0.35) : p < 0.04 ? 0.35 : p < 0.12 ? 0.6 : p < 0.5 ? 1 : p < 0.75 ? 1 - 3.4 * (p - 0.5) : 0.1; }
      return w;
    });
    return RS_LIMP[sb ? 1 : 0];
  }
  /* range of a seat after its voluntary actions among h.actions[0..idx): chart strategies where the chart covers the spot, a
     limp range, and simple continuing ranges for actions at spots the chart does not have. null = nothing special in its line
     (use the plain chart path) when idx is the end of preflop. */
  function rsRange(st, seat, idx, ante, own, all) { // all: also return a plain chart range
    var h = st.hand, toks = pfHistory(st), bb = st.bb, w = null, k, c, special = false, lvl = 0, callers = 0, opener = -1, tix = {};
    if (toks) toks.forEach(function (t, i) { if (t.seat >= 0) tix[t.ai] = i; });
    for (k = 0; k < idx && k < h.actions.length; k++) {
      var a = h.actions[k]; if (!rsVol(a)) continue;
      var rz = a.type === 'raise' || a.type === 'bet';
      if (a.seat === seat && a.type !== 'fold' && !(a.type === 'check' && !rz && lvl === 0 && !anyLimp(h, k))) {
        w = w || new Float64Array(169).fill(1);
        var ti = toks ? tix[k] : undefined, limp = !rz && lvl === 0 && seat !== h.bbSeat && !(seat === h.sbSeat && !anyLimp(h, k)), pv = null, why = null;
        if (limp) { pv = rsLimpRange(seat === h.sbSeat); special = true; }
        else {
          why = ti === undefined ? 'line' : lastAggAllInAt(h, k) ? null : rsWhy(st, toks, ti, seat, ante);
          if (why) special = true;
          if (why && own) { var so = rsAt(st, toks, ti === undefined ? -1 : ti, ante, k, seat); if (so) { pv = new Float64Array(169); for (c = 0; c < 169; c++) { var o = so.probs(c); pv[c] = rz ? (a.allIn ? o.a : o.r + (so.hasR ? 0 : o.a)) : o.c; } } }
          else if (!why && ti !== undefined) {
            var eff = Math.min(h.startStacks[seat], maxOther(h, seat, k)) / bb, m = 0, mr = 0, vr = new Float64Array(169), va = new Float64Array(169), ok = true;
            for (c = 0; c < 169; c++) { var q = pfStrategyAt(st, toks, ti, c, eff, ante); if (!q) { ok = false; break; } vr[c] = rz ? (a.allIn ? q.a : q.r) : q.c; va[c] = rz ? q.r + q.a : q.c; m += C.CLASS_COMBOS[c] * w[c]; mr += C.CLASS_COMBOS[c] * w[c] * vr[c]; }
            if (ok && m > 0) { pv = mr / m < 0.01 && rz ? va : vr; if (rz && lvl === 0 && !a.allIn) pv = rsOpenSize(pv, a.to / bb, pv === va); }
          }
          if (!pv) { pv = rsGuess(st, h, seat, w, a, rz, lvl, callers, opener); special = true; }
        }
        var tot = 0; for (c = 0; c < 169; c++) tot += w[c] * pv[c] * C.CLASS_COMBOS[c];
        if (tot > 0.5) for (c = 0; c < 169; c++) w[c] *= pv[c]; else { pv = rsGuess(st, h, seat, w, a, rz, lvl, callers, opener); for (c = 0; c < 169; c++) w[c] *= pv[c]; special = true; }
      }
      if (rz) { lvl++; callers = 0; if (lvl === 1) opener = a.seat; } else if (a.type === 'call' && lvl > 0) callers++;
    }
    if (!all && !special) return null;
    if (!w) return null;
    var mx = 0; for (c = 0; c < 169; c++) mx = Math.max(mx, w[c]);
    if (!(mx > 0)) return null;
    for (c = 0; c < 169; c++) w[c] /= mx;
    return Float32Array.from(w);
  }
  function anyLimp(h, k) { for (var i = 0; i < k; i++) { var a = h.actions[i]; if (a.street === 0 && a.type === 'call' && a.raiseNum === 0) return true; } return false; }
  function lastAggAllInAt(h, k) { for (var i = k - 1; i >= 0; i--) { var a = h.actions[i]; if (a.type === 'raise' || a.type === 'bet') return !!a.allIn; } return false; }
  function maxOther(h, seat, k) { var m = 0; for (var i = 0; i < h.p.length; i++) if (i !== seat && h.p[i].inHand && !rsFolded(h, i, k)) m = Math.max(m, h.startStacks[i]); return m; }
  function rsOpenSize(v, x) { // a bigger open is a tighter range: keep the top (2.5 / size)^openTight of the chart's opens
    var sh = x > 2.6 ? Math.pow(2.5 / x, CONFIG.pfRSOpt.openTight) : 1;
    return sh < 1 ? R.topOf(v, sh, false) : v;
  }
  /* v3-day: a short stack shoves over an open far wider than threeBetPct says, most of all with a caller's chips in the middle. Fitted to
     rsAt's own solutions at 4-22bb (research/v3/day.md); it assumed 5% from a 7bb squeeze and folded sevens getting 2.4 to 1 */
  function jamWide(S, callers) { return !CONFIG.jamWide || S > 50 ? 1 : (S > 25 ? 1 + 0.5 * (50 - S) / 25 : 1.5) * Math.max(1, callers ? Math.pow(8 / S, 2.1) : 5 / S); }
  function rsGuess(st, h, seat, w, a, rz, lvl, callers, opener) { // multiplier on w for an action no chart node describes
    var isBB = seat === h.bbSeat, isSB = seat === h.sbSeat, prior = w.map(function (x) { return x; }), f, out, c, tm = 0, to = 0;
    for (c = 0; c < 169; c++) tm += prior[c] * C.CLASS_COMBOS[c]; tm /= 1326;
    if (lvl === 0) { f = rz ? R.openPct(rsPB(h, seat), h.startStacks[seat] / st.bb) : 1; out = R.topOf(prior, Math.min(1, f / Math.max(1e-6, tm)), false); }
    else if (rz) { f = lvl === 1 ? R.threeBetPct(isBB, opener >= 0 ? rsPB(h, opener) : 2) * (a.allIn ? 1.1 * jamWide(a.to / st.bb, callers) : 0.9) : 0.03; f = Math.max(f, lvl === 1 ? 0 : 0.25 * tm); out = R.topOf(prior, Math.min(1, f / Math.max(1e-6, tm)), true); }
    else { // a flat: wide by price and position, premiums mostly re-raise
      var need = (a.facing || 0) / Math.max(1, (a.pot || 0) + (a.facing || 0));
      f = lvl === 1 ? R.defendPct(isBB, isSB, opener >= 0 ? rsPB(h, opener) : 2, a.to / st.bb) * (callers ? 1.15 : 1) : clamp(0.75 - 1.1 * need, 0.15, 0.6) * tm;
      out = R.topOf(prior, Math.min(1, f / Math.max(1e-6, tm)), false);
      var top = R.topOf(prior, Math.min(1, 0.035 / Math.max(1e-6, tm)), true);
      for (c = 0; c < 169; c++) if (top[c] > 0 && lvl === 1) out[c] = Math.max(out[c], prior[c]) * 0.3;
    }
    var v = new Float64Array(169); for (c = 0; c < 169; c++) v[c] = prior[c] > 0 ? Math.min(1, out[c] / prior[c]) : 0;
    return v;
  }
  var rsCache = {}, rsKeys = [];
  /* the solution of the preflop decision at token `upto` (or at action index k of `seat` when the line has no tokens) */
  function rsAt(st, toks, upto, ante, k, seat) {
    var h = st.hand, bb = st.bb, N = h.p.length, i, s;
    var idx = k !== undefined ? k : upto >= 0 && toks && upto < toks.length ? toks[upto].ai : h.actions.length;
    if (seat === undefined) seat = idx < h.actions.length ? h.actions[idx].seat : h.toAct;
    var ck = (CONFIG.pfV3 ? 'v' : '') + JSON.stringify([CONFIG.pfRSOpt.model, CONFIG.pfRSOpt.model3]) + N + '|' + (st.ante || 0) / bb + '|' + (h.btn - h.bbSeat + N) % N + '|', rel = function (x) { return (x - h.bbSeat + N) % N; };
    for (i = 0; i < N; i++) { s = (h.bbSeat + i) % N; ck += (h.p[s].inHand ? Math.round(10 * h.startStacks[s] / bb) : 'x') + ','; }
    for (i = 0; i < idx; i++) if (rsVol(h.actions[i])) ck += h.actions[i].type[0] + rel(h.actions[i].seat) + (h.actions[i].type === 'raise' || h.actions[i].type === 'bet' ? Math.round(20 * h.actions[i].to / bb) : '');
    if (rsCache[ck] !== undefined) return rsCache[ck];
    // public state just before action idx
    var bet = [], tot = [], fold = [], acted = [], vol = [], cold = [], cur = bb, inc = bb, lvl = 0;
    for (s = 0; s < N; s++) { bet.push(0); tot.push(0); fold.push(!h.p[s].inHand); acted.push(false); vol.push(false); }
    for (i = 0; i < idx; i++) {
      var a = h.actions[i]; if (a.seat < 0 || a.street !== 0) continue;
      s = a.seat; tot[s] += a.add || 0; if (a.type !== 'ante') bet[s] += a.add || 0;
      if (!rsVol(a)) continue;
      cold[s] = a.type === 'call' && (cold[s] || lvl > 0 && !vol[s] && s !== h.bbSeat);
      acted[s] = true;
      if (a.type === 'fold') fold[s] = true;
      else if (a.type === 'raise' || a.type === 'bet') { inc = Math.max(inc, a.to - cur); cur = Math.max(cur, a.to); lvl++; vol[s] = true; for (var z = 0; z < N; z++) if (z !== s) acted[z] = false; }
      else if (a.type === 'call') vol[s] = true;
    }
    var sp = { p: [], dead: 0, cur: cur / bb, level: lvl, lastInc: inc / bb, me: -1, maxNodes: CONFIG.pfRSOpt.maxNodes }, md = P.PreSolver.model(CONFIG.pfRSOpt.model);
    for (i in md) sp[i] = md[i];
    for (i = 1; i <= N; i++) {
      s = (h.btn + i) % N; if (!h.p[s].inHand) continue;
      if (fold[s]) { sp.dead += tot[s] / bb; continue; }
      sp.dead += (tot[s] - bet[s]) / bb;
      if (s === seat) sp.me = sp.p.length;
      sp.p.push({ c: bet[s] / bb, S: (h.startStacks[s] - (tot[s] - bet[s])) / bb, acted: acted[s], vol: vol[s], cold: !!cold[s], bb: s === h.bbSeat, blind: s === h.bbSeat || s === h.sbSeat, pos: i, w: rsRange(st, s, idx, ante, s === seat && vol[s], true) });
    }
    if (N > 2 && lvl >= 2 && sp.p.length === 2 && CONFIG.pfRSOpt.model3) for (i in CONFIG.pfRSOpt.model3) sp[i] = CONFIG.pfRSOpt.model3[i];
    var res = null;
    if (sp.me >= 0 && sp.p.length >= 2) {
      var cal = 0, lim = 0; sp.p.forEach(function (x, j) { if (j !== sp.me && Math.abs(x.c - sp.cur) < 1e-6 && x.vol) cal++; });
      var blind = seat === h.bbSeat || seat === h.sbSeat;
      sp.raiseTo = rnd5((lvl === 0 ? (blind ? 3.5 : 2.5) + cal : lvl === 1 ? (blind ? 3.7 : 3) * sp.cur + Math.max(0, cal - 1) * sp.cur : 2.2 * sp.cur) * bb) / bb;
      sp.raiseTo = Math.max(sp.raiseTo, sp.cur + sp.lastInc);
      if (rsDefer) throw { rsJob: rsStart(sp, ck) }; // (rsJob: this solve is wanted; run it in slices)
      res = rsDone(rsStart(sp, ck)); rsStats.sync++;
    }
    rsPut(ck, res);
    return res;
  }
  var rsDefer = false, rsStats = { sync: 0, jobs: 0, maxMs: 0 };
  function rsPut(ck, res) { if (rsKeys.length > 300) delete rsCache[rsKeys.shift()]; rsKeys.push(ck); rsCache[ck] = res; }
  function rsFail(e) { if (P.EliteDiag) P.EliteDiag.rsErr = String(e); return null; }
  function rsStart(sp, ck) { return { sp: sp, ck: ck, t0: Date.now(), j: null, r: null }; }
  function rsStep(q, ms) { try { if (!q.j) { q.j = P.PreSolver.job(q.sp); if (ms < Infinity) return false; } if (!q.j.step(ms)) return false; q.r = q.j.res; } catch (e) { q.r = rsFail(e); } return true; }
  function rsDone(q) { rsStep(q, Infinity); return rsWrap(q); }
  function rsWrap(q) {
      var r = q.r, sp = q.sp, t0 = q.t0, res = null;
      if (r) {
        var A = r.acts.length, ti = r.acts.map(function (x) { return x.t; });
        res = { sol: r, spec: sp, to: sp.raiseTo, ms: Date.now() - t0, hasR: ti.indexOf('r') >= 0, hasA: ti.indexOf('a') >= 0,
          probs: function (c) { var o = { f: 0, c: 0, r: 0, a: 0 }; for (var j = 0; j < A; j++) o[ti[j]] = r.pr[c * A + j]; return o; },
          ev: function (c) { var o = {}; for (var j = 0; j < A; j++) o[ti[j]] = r.ev[c * A + j]; return o; } };
      }
      return res;
  }
  /* (compute.js) the next on-the-fly preflop solve this seat's decision or range lookups need, as { step(ms) -> finished } to run
     in slices, or null. The solutions land in rsAt's cache, so what is played is the same with and without it. Which solves are
     wanted depends on the public line only (never on the hole cards), and rsNeed follows the order of preflopDecide. */
  function rsJob(game) {
    if (!rsOn() || !game || !game.state || !game.state.hand) return null;
    rsDefer = true;
    try { rsNeed(game); } catch (e) {
      if (!e || !e.rsJob) throw e;
      var q = e.rsJob; rsStats.jobs++;
      return { step: function (ms) { var t = Date.now(), done = rsStep(q, ms); if (done) rsPut(q.ck, rsWrap(q)); rsStats.maxMs = Math.max(rsStats.maxMs, Date.now() - t); return done; } };
    } finally { rsDefer = false; }
    return null;
  }
  function rsNeed(game) {
    var st = game.state, h = st.hand, seat = game.seat, ante = st.ante > 0, p = h.p[seat];
    if (h.done || !p || !p.inHand || p.folded) return;
    if (h.street > 0) { // its own range, looked up once when the beliefs start (handBeliefs)
      var H = store(game.world()).hand;
      if (!(H && H.id === h.id && H.init)) pfRangeOf(st, seat, effStackStart(st, seat) / st.bb, ante, true);
      return;
    }
    if (h.toAct !== seat) return;
    if (icmScope(st, seat)) { var D = icmAt(st), N = D && D.node; if (N && !N.T && D.order[N.p] === seat) return; }
    var L = En.legal(st), toks = pfHistory(st), eff = effStack(st, seat) / st.bb;
    if (L.toCall < L.stack && !lastAggAllIn(h)) { if (rsWhy(st, toks, toks ? toks.length : 0, seat, ante)) rsAt(st, null, -1, ante); return; }
    if (!toks || st.tour || !rsBehind(h, seat) || !(L.toCall > 0)) return;
    var me = { seat: seat, p: {} };
    if (tinyOn() && tinyAllInCall(me, game, toks, 0, eff, [])) return;
    if (CONFIG.bhJamDepth) eff = Math.min(eff, jamDepth(st, h, seat));
    if (toks.some(function (t) { return t.t === 'c' && !t.limp && t.seat !== seat; }) || CONFIG.pfJamChart === false || !chartHasCallOff(st, toks, eff, ante)) rsAt(st, null, -1, ante);
  }
  function chartHasCallOff(st, toks, eff, ante) { // chartCallOff's conditions for having an answer
    for (var q = toks.length - 1; q >= 0; q--) if (toks[q].t === 'r' || toks[q].t === 'a') { if (toks[q].t === 'a' && !chart(ante, eff, key(toks, toks.length), toks.K, toks.oz)) return false; break; }
    return !!pfStrategyAt(st, toks, toks.length, 0, eff, ante) && !!jamNode(st, toks, eff, ante);
  }
  /* equilibrium preflop range of a seat implied by its actions (class weights), or null if off the tree */
  function pfRangeOf(state, seat, effBB, ante, own) { // own: Elite's own range (its re-solved decisions are looked up, not guessed)
    var iw = icmRange(state, seat); if (iw) return iw; // (v3-icm)
    if (rsOn()) { var wr = rsRange(state, seat, state.hand.actions.length, ante, own); if (wr) return wr; }
    var toks = pfHistory(state), w = new Float32Array(169), c, any = false;
    if (!toks) return null; // off the tree
    for (c = 0; c < 169; c++) w[c] = 1;
    for (var i = 0; i < toks.length; i++) {
      if (toks[i].seat !== seat) continue;
      if (toks[i].limp) return null;
      var t = toks[i].t, ok = true;
      for (c = 0; c < 169; c++) {
        var pr = pfStrategyAt(state, toks, i, c, effBB, ante);
        if (!pr) { ok = false; break; }
        var pa = pr[t];
        if (t === 'a' && pa < 0.002 && pr.r > 0) pa = pr.r * 0.5 + pa; // tree had no jam here: treat like its raise
        w[c] *= pa;
      }
      if (!ok) return null;
      any = true;
    }
    if (!any) return w;
    var mx = 0; for (c = 0; c < 169; c++) mx = Math.max(mx, w[c]);
    if (mx <= 0) return null;
    for (c = 0; c < 169; c++) w[c] /= mx;
    return w;
  }

  /* Postflop belief about an opponent's preflop range (leak-fold, research/elite-diagnosis.md "Over-folding"): the chart
     range of pfRangeOf, but with each of the opponent's chart actions taken under its pfx role model (pfxModel: the chart
     tilted to the gated, observed action frequencies of that role) - the same model pfx already uses for the ranges
     entering its preflop decisions. An opponent with no gated evidence (an equilibrium player, or too few hands) keeps
     exactly the chart range. Example: an opener who raises 81% where the chart raises 52% (and limps 34%) has the chart's
     limp hands in its raise range too, instead of being believed to hold only the chart's raise range. */
  function pfBeliefRange(game, seat, effBB, ante) {
    var im = icmBelief(game, seat); if (im) return im; // (v3-icm)
    var st = game.state, w0 = pfRangeOf(st, seat, effBB, ante);
    if (!w0 || !pfxOn() || !PFX.belief) return w0;
    var toks = pfHistory(st);
    if (!toks || toks.spare > 0 || toks.mapped) return w0;
    var rp = pfxReplay(st, toks, toks.length, effBB);
    if (!rp) return w0;
    var K = toks.K, ctx = { K: K, S: effBB, real: rp.real, W: game.world(), bucket: [], tc: {}, dl: {}, nUsed: 0, moved: false }, q, c;
    for (q = 0; q < K; q++) ctx.bucket.push(rp.real[q] >= 0 ? jamBucket(effStackStart(st, rp.real[q]) / st.bb) : 's');
    var w = new Float64Array(169), sPast = tState(K), bb = st.bb;
    for (c = 0; c < 169; c++) w[c] = 1;
    for (var i = 0; i < toks.length; i++) {
      var tk = toks[i], p = rp.seatAt[i];
      if (tk.ghost || p < 0) continue;
      var sBefore = sPast; sPast = tApply(sPast, p, tk.t, tk.t === 'r' ? (tk.to || 0) / bb : 0, 0, effBB);
      if (tk.seat !== seat) continue;
      if (tk.limp || tk.t === 'a') return w0; // dead-money limps and jams: the chart path (pfRangeOf's jam fallback)
      var nv = pfxVec(st, toks, i, effBB, ante);
      if (!nv) return w0;
      var sm = pfxModel(ctx, sBefore, p, nv, w, '#' + i), ai = TI[tk.t];
      for (c = 0; c < 169; c++) w[c] *= sm[c * 4 + ai];
    }
    if (!ctx.moved) return w0;
    var mx = 0; for (c = 0; c < 169; c++) mx = Math.max(mx, w[c]);
    if (!(mx > 0)) return w0;
    var out = new Float32Array(169); for (c = 0; c < 169; c++) out[c] = w[c] / mx;
    return out;
  }

  /* ------------------------------------------------------------------ v3-icm: tournament preflop (js/ai/icmpf.js)
     In a tournament (CONFIG.icm.pf), when the deciding seat's effective stack is at most pfMaxBB, the preflop decision comes
     from the equilibrium of the hand actually being played (real stacks, blinds, ante, prize equity of every seat) instead
     of the equal-stack chip-EV charts with a bubble factor on the call-off. The exploitation layer is the same as on the
     charts (role statistics -> tilted opponent model -> piKL within the pfx budget), on this tree's action values. */
  function bfLost() { return !!(CONFIG.icm && CONFIG.icm.bfLost); }
  function icmGame(st) { var I = CONFIG.icm; return !!(I && I.pf && P.IcmPf && (st.tour || I.days && st.sched || I.days === 'all')); }
  function icmScope(st, seat) { var I = CONFIG.icm; return !!(icmGame(st) && st.hand && effStackStart(st, seat) <= I.pfMaxBB * st.bb); }
  function icmAt(st) { return P.IcmPf.at(st, { open: CONFIG.icm.open }); }
  function icmTilt(ctx, node, reach) { // the opponent's strategy at a node under its role model, or null (no gated evidence)
    var seat = ctx.D.order[node.p], ck = node.id + '#' + (node.tree ? node.tree.uid || (node.tree.uid = ++icmUid) : 0);
    if (ctx.c[ck] !== undefined) return ctx.c[ck];
    var out = null, rk = seat + node.role, dl = ctx.dl[rk], A = node.acts.length, c, a;
    if (dl === undefined) dl = ctx.dl[rk] = seat === ctx.me ? null : pfxRoleDelta(ctx.W, seat, node.role, jamBucket(effStackStart(ctx.st, seat) / ctx.st.bb));
    if (dl) {
      var av = P.IcmPf.average(node), pr = new Float64Array(676), has = [0, 0, 0, 0], ix = node.acts.map(function (x) { return TI[x.t]; }), f = [0, 0, 0, 0], ft = [0, 0, 0, 0], W = 0, tot = 0;
      ix.forEach(function (i) { has[i] = 1; });
      for (c = 0; c < 169; c++) { W += reach.v[c]; for (a = 0; a < A; a++) { pr[c * 4 + ix[a]] = av[c * A + a]; f[ix[a]] += reach.v[c] * av[c * A + a]; } }
      if (W > 0 && A > 1) {
        for (a = 0; a < 4; a++) if (has[a]) { ft[a] = sigm(logit(f[a] / W) + dl.d[a]); tot += ft[a]; }
        for (a = 0; a < 4; a++) ft[a] /= tot;
        var q = pfxTilt(pr, has, reach.v, ft);
        out = new Float64Array(169 * A);
        for (c = 0; c < 169; c++) for (a = 0; a < A; a++) out[c * A + a] = q[c * 4 + ix[a]];
        ctx.n = Math.max(ctx.n, dl.n); ctx.moved = true;
      }
    }
    ctx.c[ck] = out;
    return out;
  }
  var icmUid = 0;
  // (compute.js) the next solve this hand still needs, as a job to run in slices. Any seat in scope counts: a deep seat on the
  // charts still needs a short opponent's range after the flop
  function icmJob(game) { var st = game && game.state, h = st && st.hand; return h && icmGame(st) && seatOrder(h).some(function (s) { return icmScope(st, s); }) ? P.IcmPf.job(st, { open: CONFIG.icm.open }) : null; }
  function icmCtx(game, D) { return { D: D, W: game.world(), st: game.state, me: game.seat, c: {}, dl: {}, n: 0, moved: false }; }
  function icmModelReach(ctx, i) { // seat index i's range under its role model (combo-share weights)
    var r = P.IcmPf.fullReach();
    ctx.D.steps.forEach(function (s) {
      if (s.i !== i) return;
      var q = s.j >= 0 ? icmTilt(ctx, s.node, r) : null, A = s.node.acts.length, n = new P.IcmPf.Reach(), c, t = 0;
      for (c = 0; c < 169; c++) { n.v[c] = q ? r.v[c] * q[c * A + s.j] : s.reach.v[c] > 0 ? r.v[c] * s.after.v[c] / s.reach.v[c] : 0; t += n.v[c]; }
      if (!(t > 0)) { n = s.after; t = 1; }
      for (c = 0; c < 169; c++) n.v[c] /= t;
      n.set(); r = n;
    });
    return r;
  }
  function icmWeights(r) { var w = new Float32Array(169), mx = 0, c; for (c = 0; c < 169; c++) { w[c] = r.v[c] / C.CLASS_COMBOS[c]; mx = Math.max(mx, w[c]); } if (!(mx > 0)) return null; for (c = 0; c < 169; c++) w[c] /= mx; return w; }
  function icmRange(st, seat) { // equilibrium range of a seat after its preflop actions (class weights), or null
    if (!icmScope(st, seat)) return null;
    var D = icmAt(st), i = D ? D.order.indexOf(seat) : -1;
    return i >= 0 ? icmWeights(D.R[i]) : null;
  }
  function icmBelief(game, seat) { // the same under the opponent's role model
    if (!icmScope(game.state, seat)) return null;
    var D = icmAt(game.state), i = D ? D.order.indexOf(seat) : -1;
    if (i < 0) return null;
    if (!pfxOn() || !PFX.belief || CONFIG.noExploit) return icmWeights(D.R[i]);
    return icmWeights(icmModelReach(icmCtx(game, D), i));
  }
  function icmRecord(game, st) { // role statistics of this hand (as pfxRecord), expected frequencies from the hand's own solve
    if (!icmGame(st)) return false;
    var mx = 0; seatOrder(st.hand).forEach(function (s) { mx = Math.max(mx, effStackStart(st, s)); });
    if (mx > CONFIG.icm.pfMaxBB * st.bb) return false; // someone was still on the charts: one yardstick per hand
    var D = icmAt(st); if (!D) return false;
    var W = game.world(), dec = PFX.decay;
    D.steps.forEach(function (s) {
      if (s.j < 0 && s.t !== 'r' && s.t !== 'a') return; // a limp the tree has not
      var seat = D.order[s.i], pj = prof(W, seat), rk = s.node.role + '@' + jamBucket(effStackStart(st, seat) / st.bb), av = P.IcmPf.average(s.node), A = s.node.acts.length, f = [0, 0, 0, 0], c, a;
      if (A < 2) return;
      for (c = 0; c < 169; c++) for (a = 0; a < A; a++) f[TI[s.node.acts[a].t]] += s.reach.v[c] * av[c * A + a];
      pj.pc = pj.pc || {};
      var e = pj.pc[rk] || (pj.pc[rk] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), ai = TI[s.t];
      e[0] = e[0] * dec + 1;
      for (a = 0; a < 4; a++) { var fa = f[a] / s.reach.m; e[1 + a] = e[1 + a] * dec + (a === ai ? 1 : 0); e[5 + a] = e[5 + a] * dec + fa; e[9 + a] = e[9 + a] * dec + fa * (1 - fa); }
    });
    return true;
  }
  /* postflop payoffs (CONFIG.icm.post): for each live seat a table chips after the hand -> prize equity (chips-equivalents, scaled as
     in icmpf.js at the start of the hand), over everything it can end up with: from bust to all the chips in play between
     the live seats. The chips it does not end up with go to its live opponents in proportion to their stacks (exact heads-up).
     stacks = chips behind at the solve's root, pot = the pot there. null = chips (cash, two players left, switched off) */
  function icmUtil(st, seats, stacks, pot) {
    var I = CONFIG.icm, t = st.tour, h = st.hand;
    if (!I || !I.post || !t || !t.prizes || !P.IcmPf) return null;
    var idx = [], q; for (q = 0; q < h.startStacks.length; q++) if (h.startStacks[q] > 0) idx.push(q);
    if (idx.length <= 2) return null;
    var g = { start: idx.map(function (x) { return h.startStacks[x]; }), bb: st.bb, prizes: t.prizes }, now = idx.map(function (x) { return st.seats[x].stack; }), M = 48;
    P.IcmPf.scale(g);
    var o = { lo: [], dx: [], v: [] }, tot = pot; stacks.forEach(function (x) { tot += x; });
    seats.forEach(function (s, i) {
      var me = idx.indexOf(s), rest = tot - stacks[i] - pot, tb = new Float64Array(M + 1), k;
      for (k = 0; k <= M; k++) {
        var mine = tot * k / M, fin = now.slice(); fin[me] = mine;
        seats.forEach(function (z, j) { if (j !== i) fin[idx.indexOf(z)] = (tot - mine) * (rest > 0 ? stacks[j] / rest : 1 / (seats.length - 1)); });
        tb[k] = P.IcmPf.equity(fin, g.start, g.prizes)[me] * g.unit[me];
      }
      var u = { lo: [-stacks[i]], dx: [tot / M], v: [tb] }, u0 = P.Solver.utilAt(u, 0, 0);
      for (k = 0; k <= M; k++) tb[k] -= u0;
      o.lo.push(-stacks[i]); o.dx.push(tot / M); o.v.push(tb);
    });
    return o;
  }
  function icmQ(game, D, cls) { // action values (bb-equivalents) of the hand's class: opponents at equilibrium / under their role models
    var ctx = icmCtx(game, D), N = D.node, R2 = D.R.slice(), q, live = 0;
    for (q = 0; q < D.G.n; q++) if (q !== N.p && !N.st.fold[q]) { R2[q] = icmModelReach(ctx, q); live++; }
    var qm = P.IcmPf.actionValues(D, function (nd, r) { return icmTilt(ctx, nd, r); }, R2, D.F);
    if (!ctx.moved) return null;
    var qe = P.IcmPf.actionValues(D), o = { eq: {}, model: {}, acts: [], moved: true, n: ctx.n };
    N.acts.forEach(function (x, a) { o.acts.push(x.t); o.eq[x.t] = qe[a][cls] / D.G.bb; o.model[x.t] = qm[a][cls] / D.G.bb; });
    return o;
  }
  function icmCoach(game, action, L, cls, effBB) { // Learn-mode review of a tournament hand (coachPre's result, prices in chips-equivalents)
    var st = game.state, h = st.hand, seat = game.seat;
    if (!icmScope(st, seat)) return null;
    var D = icmAt(st), N = D && D.node;
    if (!N || N.T || D.order[N.p] !== seat) return null;
    var av = P.IcmPf.average(N), A = N.acts.length, Q = P.IcmPf.actionValues(D), acts = [], probs = [], ev = [], user = -1, myTo = 0, tot = 0;
    var facing = L.toCall > 0 && (L.toCall >= L.stack || !L.canRaise && othersAllIn(h, seat));
    var ut = action && action.type === 'raise' ? Math.min(action.to, L.maxTo) : 0, jam = ut && ut >= L.maxTo;
    N.acts.forEach(function (x, a) {
      if ((x.t === 'r' || x.t === 'a') && !L.canRaise || x.t === 'f' && !(L.toCall > 0)) return;
      var to = x.t === 'r' ? legalTo(L, x.to) : x.t === 'a' ? L.maxTo : x.t === 'c' && L.toCall > 0 ? h.currentBet : 0, kind = x.t === 'f' ? 'fold' : x.t === 'c' ? (L.toCall > 0 ? 'call' : 'check') : x.t === 'r' ? 'raise' : 'allin';
      if (x.t === 'r') myTo = to;
      acts.push({ kind: kind, to: to }); probs.push(av[cls * A + a]); ev.push(Q[a][cls]); tot += av[cls * A + a];
      if (action && (action.type === kind || action.type === 'call' && kind === 'check' || action.type === 'check' && kind === 'call' || jam && kind === 'allin' || ut && !jam && kind === 'raise')) user = acts.length - 1;
    });
    if (!(tot > 0)) return null;
    if (ut && !jam && (user < 0 || Math.abs(ut - myTo) > Math.max(st.bb * 0.15, 0.08 * myTo))) { acts.push({ kind: 'raise', to: ut, extra: true }); probs.push(0); ev.push(user >= 0 ? ev[user] : null); user = acts.length - 1; }
    var bf = facing ? P.Tourney.bubbleFactor(st, seat, h.lastAggressor >= 0 ? h.lastAggressor : -1) : 1;
    return { street: 0, acts: acts, probs: probs.map(function (p) { return p / tot; }), ev: ev, user: user, chart: 'tournament solve (' + D.G.n + ' left, ' + Math.round(effBB) + 'bb)', myTo: myTo || L.minTo, bf: bf,
      facingAllIn: facing, limpers: 0, model: null, cls: cls, K: D.G.n };
  }
  function icmPre(bot, game, cls, L, effBB, rng, notes) {
    var st = game.state, seat = bot.seat;
    if (!icmScope(st, seat)) return null;
    var D = icmAt(st), N = D && D.node;
    if (!N || N.T || D.order[N.p] !== seat) return null;
    var av = P.IcmPf.average(N), A = N.acts.length, pr = { f: 0, c: 0, r: 0, a: 0 }, to = 0;
    N.acts.forEach(function (x, a) { pr[x.t] = av[cls * A + a]; if (x.t === 'r') to = x.to; });
    var lean = bot.p.aggTilt || 0, g = gearMods(bot).aggr;
    if (L.canRaise) { pr.r *= (1 + lean) * g; pr.a *= (1 + lean * 0.5) * g; } else { pr.c += pr.r + pr.a; pr.r = pr.a = 0; }
    if (L.toCall === 0) { pr.c += pr.f; pr.f = 0; }
    var keys = ['f', 'c', 'r', 'a'].filter(function (t) { return t === 'f' ? L.toCall > 0 : t === 'c' ? true : L.canRaise; });
    if (pfxOn() && !CONFIG.noExploit && (bot.p.exploitWeight || 0) > 0.01) {
      var Q = icmQ(game, D, cls);
      if (Q) pfxExploit(bot, game, null, cls, effBB, st.ante > 0, pr, keys, notes, Q);
    }
    var tot = 0; keys.forEach(function (t) { tot += pr[t] || 0; });
    if (!(tot > 0)) return null;
    var probs = keys.map(function (t) { return (pr[t] || 0) / tot; }), t = keys[sample(probs, rng)], out = { probs: {}, cls: t };
    keys.forEach(function (k, i) { out.probs[k === 'f' ? 'fold' : k === 'c' ? (L.toCall > 0 ? 'call' : 'check') : k === 'r' ? 'raise' : 'allin'] = probs[i]; });
    tag('pre:icm');
    notes.push('tournament solve, ' + D.G.n + ' left, ' + Math.round(effBB) + 'bb');
    out.action = t === 'f' ? { type: 'fold' } : t === 'c' ? { type: L.toCall > 0 ? 'call' : 'check' } : { type: 'raise', to: t === 'a' ? L.maxTo : legalTo(L, to) };
    return out;
  }

  /* ------------------------------------------------------------------ per-bot store
     Every function below receives `G`, the deciding / observing bot's own view (Game.eliteView): G.state is the seat
     view (no deck, no RNG, no other hole cards), G.world() its private stats / tracker / store, G.tracker its own
     range tracker, G.botSeed its private RNG seed. Nothing here can tell whether an opponent is a bot or which tier
     it is: every opponent is modelled from observed behaviour only. */
  function store(world) { return world.elite || (world.elite = {}); }
  function prof(world, seat) {
    var S = store(world); S.prof = S.prof || {};
    return S.prof[seat] || (S.prof[seat] = { vS: 0.3, vL: 0.3, aS: 0.3, aL: 0.3, n: 0, lastBig: -999, tilt: 0, shownBluff: -999 });
  }
  function liveIn(h) { var o = []; for (var i = 0; i < h.p.length; i++) if (h.p[i].inHand && !h.p[i].folded) o.push(i); return o; }

  function effStack(state, seat) {
    var h = state.hand, me = state.seats[seat].stack + h.p[seat].bet, mx = 0;
    for (var i = 0; i < h.p.length; i++) if (i !== seat && h.p[i].inHand && !h.p[i].folded) mx = Math.max(mx, state.seats[i].stack + h.p[i].bet);
    return Math.min(me, mx);
  }
  function effStackStart(state, seat) {
    var h = state.hand, me = h.startStacks[seat], mx = 0;
    for (var i = 0; i < h.p.length; i++) if (i !== seat && h.p[i].inHand) mx = Math.max(mx, h.startStacks[i]);
    return Math.min(me, mx);
  }

  /* How much this player's own observed tendencies should override the equilibrium model (0..cap) */
  function exploitAlpha(world, seat, cap) {
    if (CONFIG.noExploit) return 0; // investigation knob (bench only)
    var n = world.stats.sample(seat);
    return clamp(cap * n / (n + 60), 0, cap);
  }

  /* expand class weights to combo weights */
  function comboFromClass(w169, dead) {
    var w = new Float32Array(NC);
    for (var k = 0; k < NC; k++) if (!dead || (!dead[CA[k]] && !dead[CB[k]])) w[k] = w169[C.COMBO_CLASS[k]];
    return w;
  }
  function normMax(w) { var mx = 0, k; for (k = 0; k < w.length; k++) if (w[k] > mx) mx = w[k]; if (mx > 0) for (k = 0; k < w.length; k++) w[k] /= mx; return w; }
  function blendGeo(a, b, alpha) { // a^(1-alpha) * b^alpha
    if (!b || alpha <= 0) return a;
    var o = new Float32Array(NC);
    for (var k = 0; k < NC; k++) o[k] = Math.pow(Math.max(a[k], 1e-6), 1 - alpha) * Math.pow(Math.max(b[k], 1e-6), alpha);
    return normMax(o);
  }
  function floorU(w, f) { for (var k = 0; k < NC; k++) w[k] = (1 - f) * w[k] + f; return w; }

  /* hand-local beliefs: the range of every player still in, kept in step with the action */
  function handBeliefs(game) {
    var S = store(game.world()), st = game.state, h = st.hand;
    if (!S.hand || S.hand.id !== h.id) S.hand = { id: h.id, b: null, init: false };
    if (!S.hand.init && h.street > 0) {
      S.hand.init = true;
      var ante = st.ante > 0, b = [];
      var tracker = game.tracker;
      for (var s = 0; s < h.p.length; s++) {
        if (!h.p[s].inHand || h.p[s].folded) { b.push(null); continue; }
        var effBB = effStackStart(st, s) / st.bb;
        var w169 = s === game.seat ? pfRangeOf(st, s, effBB, ante, true) : pfBeliefRange(game, s, effBB, ante), w;
        var tw = tracker ? normMax(Float32Array.from(tracker.w[s])) : null;
        if (w169) {
          w = normMax(comboFromClass(w169));
          // how this player has actually been playing (by sample size; our own range is left at equilibrium)
          var alpha = s === game.seat ? 0 : exploitAlpha(game.world(), s, 0.45);
          w = blendGeo(w, tw, alpha);
        } else w = tw || (function () { var u = new Float32Array(NC); u.fill(1); return u; })();
        if (CONFIG.bbPfTemper !== 1 && bbDeepOpp(game, s)) { var tp = +CONFIG.bbPfTemper; for (var k0 = 0; k0 < NC; k0++) w[k0] = Math.pow(w[k0], tp); } // (bb-belief)
        b.push(floorU(w, CONFIG.uniformFloor));
      }
      S.hand.b = b;
      if (rmOn()) S.hand.b0 = b.map(function (x) { return x ? Float32Array.from(x) : null; }); // (v3-exploit: flop ranges for the end-of-hand update)
    }
    return S.hand;
  }

  /* ------------------------------------------------------------------ postflop solving */
  /* Stage 2.2 postflop search (research/elite-diagnosis.md, "Stage 2.2"). Each piece can be switched off here.
     leaf     depth-limited leaves of heads-up solves: 'k4' = four continuation strategies per player (Pluribus),
              'eq' = the Stage 1 check-down leaf; obsLeaf the same for observation solves
     k4FlopMinBB  flop solves use k4 leaves only when the smaller stack (behind + in front) is at least this many big
              blinds; below it the check-down leaf (measured: k4 helps on every turn and on 50-100bb flops, hurts on 20bb
              flops at every SPR)
     deepen   iterative deepening for flop decisions that use the check-down leaf (shallow stacks): after the check-down solve, a flop+turn solve (deepTurns
              sampled turn cards, k4 leaves at the turn end, deepHands per side) replaces it once it has deepMin iterations
              (P.Solver.search). Promising in the reference test at 20bb but not benched: off.
     msMul    wall-clock budget multiplier for heads-up solves with k4 leaves (k4 leaves cost about 2x per iteration)
     safe     safe re-solving after an opponent's bet/raise: 'offtree' = only when the size is off Elite's tree,
              'all' = every bet/raise, 'off' = plain (unsafe) Bayesian re-solve as in Stage 1. 'all' since the LBR
              investigation: an exploiter that bets a value-heavy range at on-tree sizes beat the unsafe re-solve
              (research/elite-diagnosis.md, "LBR regression investigation")
     ownSizes extra sizes for Elite's OWN root options (null = the standard tree)
     three    3-way pots: depth-limited 3-player solve (Solver3) instead of the brain.js fallback
     bpLeaf   M1 (research/m1-blueprint-design.md; research/elite-diagnosis.md "M1 blueprint leaves shipped"): flop solves
              use the blueprint continuation leaves (solver leaf 'bp', table js/ai/bp/bp20.js from sim/blueprint/ship.py)
              instead of the check-down leaf (bpFlop; or of k4 at flops of k4FlopMinBB and deeper) - ONLY where it was tested
              (bpGate): a heads-up table (2 players dealt in), no antes, the hand's effective starting stack within
              [bpMinBB, bpMaxBB] and a shipped table for that depth (bpDepths, loaded on demand). Measured +5.08 +- 1.84
              bb/100 vs elite-ref at 20bb HU (29,500 paired deals). Everywhere else, and until the file has loaded, every
              solve is exactly as before. bpTurn: also on turns (off: leafref at 20bb measured bp worse than k4 on turns)
     iterCap  deterministic bench caps (Poker.EliteBench): iterations per street of each solve kind, medians reached at
              browser settings (sim/bench/diag/iters.js; see the diagnosis doc) */
  var SEARCH = CONFIG.search = {
    leaf: 'k4', obsLeaf: 'k4', msMul: 1.9, k4FlopMinBB: 35,
    deepen: false, deepTurns: 5, deepHands: 150, deepMin: 8, deepIters: { 1: 40 },
    safe: 'all', safeTol: 0.05,
    ownSizes: null,
    bpLeaf: true, bpFlop: true, bpTurn: false, bpMinBB: 16, bpMaxBB: 25, bpDepths: [20],
    three: true, threeLeaf: 'k4', threeHands: 100, threeResid: 10, threeRunouts: 10, threeRivers: 12, threeMsMul: 1.9, threeMinIters: 12,
    iterCap: { decide: { 1: 180, 2: 220, 3: 260 }, obs: { 1: 110, 2: 140, 3: 150 }, decide3: { 1: 30, 2: 60, 3: 260 } }
  };
  /* ---- v3-postflop (research/v3/postflop.md): leaves of heads-up pots at 6-max stack depths -----------------------------
     CONFIG.v3Post  false = the whole block off (top-level so that dup.js tgtconf=v3Post:false can pair it)
     fitFlop    flop solves of a hand whose effective starting stack is at most fitMaxBB value a flop that ends with chips
                behind by the fitted leaf (solver.js FIT: check-down equity + a betting correction learned from full turn and
                river solves of 6-max heads-up pots) instead of check-down equity / k4. The blueprint leaf of 20bb
                heads-up tables (bpGate) keeps priority. false = as before.
     fitTurn    the same for turn solves (instead of k4), with its own table. OFF: no better than k4 on 42 held-out turns (v3Turn is)
     fitMaxBB   the table was trained on 14-38bb hands
     fitDepth   (wasm engine only) 1 = those flop solves also play the turn: betting on fitTurnCards sampled turn cards (sizes
                fitTurnBet x pot and all-in, fitTurnRaises raises) with the turn's fitted leaf at the end of the turn; 2 = the
                river too (fitRiverCards per turn); 0 = the fitted leaf at the end of the flop. fitIters = iteration caps
                (decision, observation), fitHands = hands per side (0 = CONFIG.maxHands)
     bpBigTable bench only: the 20bb heads-up blueprint leaves also in heads-up pots of bigger tables */
  CONFIG.v3Post = true;
  SEARCH.fitFlop = true; SEARCH.fitTurn = false; SEARCH.fitMaxBB = 45; SEARCH.bpBigTable = false;
  SEARCH.fitDepth = 1; SEARCH.fitTurnCards = 12; SEARCH.fitRiverCards = 8; SEARCH.fitTurnBet = [0.75]; SEARCH.fitTurnRaises = 2; SEARCH.fitIters = [60, 40]; SEARCH.fitHands = 200;
  function fitDeep(spec, obs) { // (called by v3Spec: the engine is wasm)
    var d = +SEARCH.fitDepth, by = {}, k, L = { bet: [].concat(SEARCH.fitTurnBet), raise: P.Solver.SIZES[2].raise };
    if (!d || spec.leaf !== 'fit' || spec.board.length !== 3) return;
    for (k in spec.sizesBy || {}) by[k] = spec.sizesBy[k];
    by[2] = L; by[3] = L; spec.sizesBy = by; spec.mrBy = { 2: +SEARCH.fitTurnRaises, 3: +SEARCH.fitTurnRaises };
    if (spec.msBudget) spec.msBudget *= SEARCH.msMul; // (the same wall time as a k4 solve)
    spec.depth = d; spec.chanceN = { 2: +SEARCH.fitTurnCards, 3: +SEARCH.fitRiverCards };
    if (d > 1 || !P.Solver.FIT[2]) spec.leaf = 'eq';
    if (SEARCH.fitHands > 0) { spec.maxHands = +SEARCH.fitHands; spec.resid = Math.round(spec.maxHands / 10); }
    spec.iters = Math.max(1, Math.round(SEARCH.fitIters[obs ? 1 : 0] * (spec.iters / SEARCH.iterCap[obs ? 'obs' : 'decide'][1])));
  }
  function fitOn(game, street) {
    if (!CONFIG.v3Post || !(street === 1 ? SEARCH.fitFlop : street === 2 ? SEARCH.fitTurn : false) || !(P.Solver.FIT && P.Solver.FIT[street])) return false;
    var st = game && game.state, h = st && st.hand, two = h && h.startStacks && hu(h);
    return !!two && Math.min(h.startStacks[two[0]], h.startStacks[two[1]]) <= SEARCH.fitMaxBB * st.bb;
  }
  /* ------------------------------------------------------------------ v3-solver (research/v3/solver.md): heads-up solves
     v3Wasm    run them on the WebAssembly SIMD engine (sim/wasm/cfr.c, js/ai/solver_wasm.js): same algorithm, several times
               the iterations per second; falls back to the JS engine where WebAssembly SIMD is missing
     v3Alg     CFR update rule (solver.js ALGS): 'dcfr' = the old one, 'dcfr4' = strategy weights t^4 instead of t^2
     v3ExactRo flop check-down / all-in equities over all 1,176 run-outs instead of 49 sampled ones (wasm only)
     v3Turn    turn solves play the river out (every river card, coarse river tree) instead of valuing the end of the turn
               with the k4 leaf (wasm only); v3TurnBet / v3TurnRaises = river bet sizes (x pot, all-in is added) and raises,
               v3TurnCards = river cards sampled (0 = all: 12 or 24 sampled cards lose most of the gain), v3TurnIters = iteration
               caps (decision, observation). Trees above v3TurnNodes [decision, observation] nodes keep the k4 leaf: they would
               not converge in the browser's budget (about 0.008 ms per node and iteration on an M-series laptop); on a slower
               machine that limit falls by itself whenever such a solve ends with fewer than v3TurnMin iterations. Stacks above
               v3TurnSPR x pot keep the k4 leaf too. (Street-strategy loss vs k4: better at 100 iterations on 23 of 23 spots;
               at 40 better on 10 of 12, worse on both spots with SPR > 25; at 25 worse than k4) */
  CONFIG.v3Wasm = true;
  CONFIG.v3Alg = 'dcfr4';
  CONFIG.v3ExactRo = true;
  /* v3Thresh: actions the final strategy plays less often than this are dropped before sampling and the rest renormalised (the
     residue of an unconverged average strategy; HU, 3-way and n-way solves). Measured at the browser's iteration counts, the
     opponent's best response gains 0.004 / 0.004 / 0.020% of the pot (flop / turn / river, 62 spots) at 0.02: free. 0 = off */
  CONFIG.v3Thresh = 0.02;
  CONFIG.v3Turn = true;
  /* v3-turnfix (research/v3/turnfix.md). v3TurnObs: the observation solve of a heads-up turn action whose full river-out tree is over
     v3TurnNodes[1] plays the river out on a thinner tree instead of falling back to the k4 leaf. The safe gadget holds Elite's fold at
     that solve's answer, so with k4 there v3Turn never reached the turn fold. bet = turn sizes besides the observed one, raises /
     rivRaises = bets + raises per street, nodes / iters / work (nodes x iterations, det mode) = limits, msMul = clock multiplier,
     min = iterations below which this machine's node limit falls, spr = deepest stack (x pot). Only hands deeper than deepBB: at 20bb it
     was not measured. null = off. */
  // ON (heads-up big blind, 120 logged GTO Wizard spots: turn fold 0.515 -> 0.486, break-even 0.402; a best response gains no more; same time)
  CONFIG.v3TurnObs = { bet: [0.75], raises: 2, rivRaises: 1, nodes: 2500, iters: 80, work: 150000, msMul: 2, min: 30, spr: 60 };
  /* sizeSmooth: reading an opponent's first bet of a street of at most sizeSmoothMax x pot, P(size | hand) = (1 - m) x solve +
     m x P(any bet | hand) x the size's share. Belief update only: the safe gadget does not use it. 0 = off */
  CONFIG.sizeSmooth = 0; CONFIG.sizeSmoothMax = 1.05;
  /* ==== v3-sizing (research/v3/sizing.md): bet and raise sizes of the heads-up postflop trees (decision and observation solves)
       raisePot   raises by this fraction of the pot after the call, instead of to 3x the bet (null = 3x). 3x only suits bets near half pot:
                  against a 10% pot bet it raised to 30% pot, which made tiny bets nearly free. Measured on direct solves (value guaranteed
                  against a richer tree): river +0.06 / +0.10% of the pot (out of / in position), turn facing 10% bets +0.5%.
       jamBet     {street: x}: first bet all-in only when the stack is at most x pots (null = the raise limit, 12 pots; 4 deep heads-up).
                  Elite's own decisions only (an opponent's jam stays in the solves that read it), heads-up, 3-way and n-way. On for the
                  flop: value-neutral in direct solves (-0.08 +- 0.40, -0.34 +- 0.55% of the pot), a rich reference jams there 0.1% of the
                  time, and nearly every Claude match report named 3-4x pot flop jams as the oddest thing Elite did.
       sizeMenu   {street: {o: [...], x: [...]}}: root bet sizes of Elite's own first bet when it is first to act / checked to; a street or
                  position left out keeps the tree's sizes. null (off): nothing tried on any street was clearly better. The closest was
                  { 3: { o: [0.2, 0.4, 0.75, 1.25, 2.0] } } (small river blocks and 2x overbets): +0.014 +- 0.013% of the pot on 70 fresh
                  spots at equal iterations, -0.006 +- 0.015 at equal time. */
  CONFIG.openStyle = { pressurer: [0.2, 0.3], predator: [0, 0.1], ghost: [-0.1, 0], showman: [0, 0.1, 0.2, 0.3] }; // bb added to a first-in open, by personality ('machine' never varies); null = off
  CONFIG.twin = true; // a hand outside the solved list plays its suit-twin's strategy (P.Solver.twinPos); false = always a second solve with it forced in
  /* v3-day (research/v3/day.md: nine Claude sessions of the $1000 day game).
     jamRaise   {street: x}: an all-in RAISE is offered only when it is at most x pots (the pot after the call). Elite shoved over small
                flop bets 7-10% of the time where the reference solver does it 1%
     jamWide    the guessed range of a shove over an open widens as the stack gets shorter (function jamWide)
     pfxStepN   a preflop read moves an action's probability by at most n / (n + pfxStepN) (n = opportunities seen). It went from 0 to
                99% all-in after 7-8 hands (K6o for 39bb), which three players noticed and one planned to farm. Answers to an
                all-in (call or fold) are not limited: that evidence is direct
     pfxDeepJamBB 22 (was 40): above it a read never makes Elite shove more often than the chart does */
  CONFIG.jamWide = true; CONFIG.jamRaise = { 1: 1.5 }; CONFIG.pfxStepN = 20; CONFIG.pfxDeepJamBB = 22;
  CONFIG.twinMw = false; // the same lists in pots with 3+ players: no gain on 48 real spots (-0.02 +- 0.36% of the pot), and the bot's own hand is always in those solves anyway
  CONFIG.raisePot = 0.6; CONFIG.jamBet = { 1: 2.5 }; CONFIG.jamBetMw = 1.5; // (3+ players: the check-down leaf overrates jams, so tighter)
  CONFIG.sizeMenu = null;
  CONFIG.v3TurnBet = [0.75]; CONFIG.v3TurnRaises = 2; CONFIG.v3TurnCards = 0; CONFIG.v3TurnIters = [100, 60];
  CONFIG.v3TurnNodes = [2000, 1000]; CONFIG.v3TurnMin = 45; CONFIG.v3TurnSPR = 25;
  /* ------------------------------------------------------------------ overnight ov-multi: n-way postflop solves
     (research/overnight/multi.md). The postflop pots that fell back to brain.js: 4+ live players, and 3 live with
     someone all-in (Solver3 equalises stacks, so it cannot take a short all-in). decideN solves them with
     Solver.SolverN: exact layered side pots, real stacks, check-down leaves at the street end, rooted at the street
     start with the street's actions replayed, the bot's own combo forced in; through P.Solver.solve3 (spec.nway) so the
     browser runs it in the solve worker like a 3-way solve. Top-level flag (bench: tgtconf=mwnOn:true):
       mwnOn    false = the brain.js fallback as before
     CONFIG.mwn (read at every call):
       maxN     most live players solved (more: fallback); hands, maxRaises (bets+raises per street), jamRaise (one more
                raise level, all-in only) and maxRunouts (flop (turn, river) samples kept) are indexed by live players
       resid    residual buckets per hand list; runouts: flop samples (min 49); rivers (by live players): river cards on the turn
       msMul    browser budget = CONFIG.msBudget x msMul x trialScale (as decide3)
       iterCap  det-mode caps per street (x iterMul by live players); minIters: fewer -> fallback */
  CONFIG.mwnOn = true; // (v3: neutral to slightly positive in 4,500 deals; on because the crude rule it replaces jams top pair for twice the pot 4-way)
  CONFIG.mwnAll3 = false; // (experiment) every 3-way pot through decideN instead of decide3 / Solver3
  CONFIG.mwnCapMul = 1;   // (bench experiment) multiplier on decideN's det-mode iteration caps
  /* overnight ov-multi, preflop limped pots: facing open-limpers (treated as dead money, see pfHistory) Elite never
     over-limps: the chart's call mass is folded. For the small blind the chart's "call" at its first-in node is its
     complete (about half of all hands at 15-30bb 6-max), so with limpers in front the SB folded every hand it would
     have limped, for 0.5bb into a bigger pot. sbOverLimp true = the SB keeps its chart completes (raises unchanged);
     false = the old behaviour. */
  // ON (overnight): vs Beginner +5.18 +- 3.00 bb/100 (3,000 paired deals), mixed table +1.4 +- 1.7, Advanced -0.35 +- 0.49
  CONFIG.sbOverLimp = true;
  /* limpBB: the big blind in an unraised pot with at least limpBB open-limpers in front (not counting the SB) decides with
     the reads engine (brain.js as Advanced, leaks off, Elite's own reads), like other off-tree preflop spots; 0 = off.
     The chart answers that spot with its BB-vs-SB-complete node (limpers = dead money), so it iso-raises ~37% of classes
     at 20bb out of position into several live players. Measured vs Beginners (Elite minus Advanced in the same seat, same
     deals): BB limped-pot spots -0.45 bb per hand over ~10% of seat-hands (n.s.), the largest negative cell. */
  CONFIG.limpBB = 0;
  /* limpBBTight (0 = off): the big blind, unraised pot, open-limpers in front: keep the chart's raises / jams only for
     classes in the top limpBBTight / (live opponents) by playability (Ranges.PLAY), check the rest (a multiway iso from
     out of position needs a stronger hand than the heads-up BB-vs-SB-complete node the chart reads). */
  // ON (overnight): vs Beginner +3.18 +- 1.91 bb/100 (3,000 paired deals), mixed +1.06 +- 1.24, station +1.86 +- 2.19,
  // Advanced / Intermediate / heads-up bit-identical (no open-limpers)
  CONFIG.limpBBTight = 0.3;
  // limpSBTight: the same for the small blind facing open-limpers (its excess raise mass goes to its complete). ON (overnight):
  // vs Beginner +2.82 +- 1.67 bb/100 (6,000 paired deals), station +3.14 +- 2.60, mixed -0.18 +- 1.17, Advanced/HU unreachable
  CONFIG.limpSBTight = 0.3;
  CONFIG.mwn = { maxN: 6, hands: [0, 0, 0, 80, 50, 40, 30], maxRaises: [0, 0, 0, 2, 1, 1, 1], jamRaise: [0, 0, 0, 0, 1, 0, 0], maxRunouts: [0, 0, 0, 20, 12, 12, 12],
    resid: 8, runouts: 10, rivers: [0, 0, 0, 12, 8, 8, 8], msMul: 1.9, iterCap: { 1: 30, 2: 60, 3: 200 }, iterMul: [0, 0, 0, 1, 1, 0.67, 0.5], minIters: 8 };
  /* ------------------------------------------------------------------ v3-compute: hands per side by street
     (research/v3/compute.md). Extra solver time is worth almost nothing as iterations (the 300-hand game is solved to a few
     mbb after ~150) but a lot as hands: cutting a range to 270 hands + 30 strength buckets costs several times more EV at the
     root than stopping early. `dec` = decision solves, `obs` = observation solves (range updates); per street, flop = [check-
     down / blueprint leaf, k4 leaf]; a value >= 1326 is every hand (no buckets, and the bot's own hand is never missing, so
     no forced re-solve). 'off' = CONFIG.maxHands / obsHandsFrac as before
     (phones, slow machines, the benches). js/ai/compute.js switches to 'fast' on desktop browsers with a worker pool. 450 hands
     was measured too: no gain on turns. */
  CONFIG.v3cHands = 'off'; // 'off' | 'fast' (a key of v3cTab)
  CONFIG.v3cTab = {
    fast: { dec: { 1: [900, 600], 2: 900, 3: 1326 }, obs: { 1: [600, 450], 2: 600, 3: 1326 } } };
  function v3cHands(spec, kind) {
    var V = CONFIG.v3cTab[CONFIG.v3cHands]; if (!V) return;
    var st = spec.board.length - 2, n = V[kind][st]; if (n && n.length) n = n[spec.leaf === 'k4' ? 1 : 0];
    if (n > spec.maxHands) { spec.maxHands = n; spec.resid = n >= NC ? 0 : Math.max(spec.resid || 0, Math.round(n / 14)); }
  }
  /* ------------------------------------------------------------------ Phase 2: postflop safe exploitation
     (research/phase2_research.md recommendations 2, 3, 4, 6; the per-opponent model is P.OppModel in opponentModel.js,
     kept in this bot's own profile of each opponent). With no data every piece is exactly the Stage 2 behaviour.
     tilt     model -> ranges: after an opponent's action its range is multiplied by (1 - a) sigma_eq + a l, l = the
              two-parameter value / bluff odds tilt that matches the model's frequency for that spot (and its shown bluff
              share, else the sizing tell); a = P_max n / (n + s) from the decayed opportunities at the spot
     gadget   confidence-weighted safe re-solve: with weight pg (same confidence form) the gadget's entering range is the
              model posterior, with 1 - pg the free worst case (pg = 0: today's Resolve gadget)
     locks    budgeted spot locks at bluff spots: the opponent's fold frequency facing Elite's bets, per street / bets so
              far / size bucket, shifted toward the model (shift = confidence x deviation, never a full lock), gated by
              P(deviation has that sign) >= the archetype's gate, with hysteresis (off only 1 sd below the gate)
     budget   RWYWE (Ganzfried & Sandholm 2015) with a decaying loan: gifts = the least regret the opponent's observed
              actions can have cost it given the model's frequency (corrected with the real hand at showdown), plus
              k0 x stack x 0.99^hands; each exploit decision prices its lock with one BR pass (the opponent's BR value
              vs the exploit solve minus vs the plain one) and mixes the exploit policy in only up to the allowance
     pikl     final root policy pi ~ tau exp(Q/lambda), tau = the plain (safe) solve's strategy with a kappa x c share of
              the exploit solve's, lambda = lam_arch x pot / max(0.05, c) (Jacob et al. 2022)
     timing   per-opponent elapsed-time likelihood ratios (OppModel.tLR), tie-breaker weight
     maxSpeed dev flag: no budget, no piKL (the exploit solve is played), P_max 1, s / 3, gate 0.5 */
  // Shipped OFF (research/elite-diagnosis.md "Phase 2 postflop exploitation"): on long-memory paired runs no opponent showed a
  // significant gain over the pre-Phase-2 exploitation, and the calling station lost 43 +- 20 bb/100; the model itself is
  // still kept (p2.model) for the leak sheet and the P.EliteDiag log. p2.on = true turns the whole layer on.
  var P2 = CONFIG.p2 = {
    on: false, tilt: true, gadget: true, locks: true, budget: true, pikl: true, timing: true, maxSpeed: false, offEq: true, hud: false, legacy: false, model: true,
    exploitFrac: 0.6, epsB: 0.25, epsPot: 0.05, kappa: 0.5, minConf: 0.02, minShift: 0.01, loanDecay: 0.99,
    arch: { // research §2.4: P_max, s (opportunities to half confidence), lock gate, k0 (x start stack), piKL lambda (pot units)
      machine: { pmax: 0.35, s: 20, gate: 0.95, k0: 0.05, lam: 0.25 },
      ghost: { pmax: 0.5, s: 15, gate: 0.9, k0: 0.10, lam: 0.15 },
      pressurer: { pmax: 0.6, s: 12, gate: 0.9, k0: 0.15, lam: 0.10 },
      showman: { pmax: 0.7, s: 10, gate: 0.85, k0: 0.15, lam: 0.10 },
      predator: { pmax: 0.9, s: 6, gate: 0.8, k0: 0.25, lam: 0.05 }
    }
  };
  /* ------------------------------------------------------------------ Phase 3: postflop exploitation on one solve
     (research/elite-diagnosis.md "Phase 3 postflop exploitation"). Keeps the pre-Phase-2 layer (HUD-tracker blend in the
     range update, the global fold shift) and adds, from the Phase 2 node model (P.OppModel), with confidence
     c = P_max n / (n + s) of the archetype (P2.arch):
     lik      model -> ranges without the circular reference: the model's frequency F of the observed action at that
              spot (odds ratio against the equilibrium frequency recorded there, applied to this instance's equilibrium
              frequency pHere). Excess (F > pHere): the extra takers come from the hands equilibrium does not take it
              with, l = sigma + (1 - sigma) (F - pHere) / (1 - pHere) - a station's junk calls and a stabber's air stay
              in its range, so later equilibrium references are computed on the wide range. Deficit: the Phase 2 value /
              bluff odds tilt. Likelihood (1 - c) sigma + c l
     locks    per-spot fold-frequency targets inside the decision solve (current street, bets so far, facing-size
              bucket) for the opponent facing Elite's bets: log-odds offset c (logit p_model - logit p_eq) applied to the
              node's own reach-weighted fold frequency (solver fqLocked), so the deviation is measured where it was
              observed and moves the solve's node by the same odds ratio; only when |p - eq| / sd >= zGate; other
              nodes keep the global fold shift
     pool     the fold read of a facing-bet spot is shrunk to a pooled read over every facing-bet spot with the same
              bets count (foldLor), so every one of the current street's 10 (bets, size) cells gets a target; used by
              locks and by lik at facing-bet spots (and the same for the check frequency where it is not facing a bet)
     chk      check-frequency target at the opponent's nodes not facing a bet on the current street (a stabber that
              bets 85% when checked to: the solve expects the stab, so it checks more and check-raises / floats)
     spread   (pool off) sizes not seen yet take the nearest seen size's offset x spread^distance
     gadget   the Phase 2 confidence-weighted safe re-solve (entering range = the model belief with weight c)
     hudK     the HUD-tracker blend is scaled by (1 - hudK c) where the model is confident
     N0       > 0: spot reads from p3Post (plain back-off shrinkage, N0 pseudo-counts per level) instead of OppModel.post
     poolSt   the pooled read is per street (a flop-only over-folder does not leak into turn / river reads)
     gK, gpg  gadget weight = gK x P_max n / (n + s) from p3Post (gpg: a fixed weight, dev)
     dDef     deficit tilt: value / bluff log-odds offset when no showdown or sizing data says otherwise
   Shipped OFF (research/elite-diagnosis.md "Phase 3 postflop exploitation"): no opponent showed a significant paired
   gain over the pre-Phase-2 layer at 1-2k deals (station -4 +- 14, stabber +8.5 +- 13, over-folder and tiers within +-5 of 0), and
   lik / gadget / chk each measured negative. The defaults below are the best (neutral, safe) variant: on = locks only. */
  var P3 = CONFIG.p3 = { on: false, lik: false, locks: true, gadget: false, zGate: 1, minN: 1, lorCap: 3, hudK: 0, minConf: 0.02, spread: 0, pool: true, chk: false, N0: 4, gK: 1, gpg: null, poolSt: true, dDef: 0 };
  /* ---- H4-lite: population prior against the human seat (overnight branch ov-pop; research/overnight/pop.md) ----
     An "unknown human" prior. In a heads-up postflop decision solve against the seat the table marks as the human
     (state.seats[s].isHuman: the player's own "You" seat in the app, public information; bots are never targeted),
     the opponent's reach-weighted fold frequency facing a single bet is moved by a log-odds offset per street and
     facing-size bucket (solver lock pq, applied on top of the shipped HUD fold shift; js/ai/solver.js locked()).
     The offsets fq[street] (buckets bet/pot < 0.4, 0.4-0.7, 0.7-1.0, 1.0-1.6, >= 1.6) are the H2 study's pros-vs-Pluribus
     fold differences (research/h2-human-deviations.md; strength-adjusted per size cell, plus each street's SPR <= 5
     correction, since every 20bb pot is low-SPR): pros fold more to small flop bets and less to big ones, more to turn
     and river bets. They are scaled by w (the epsilon knob: 0 = off, 1 = the full pros estimate) and fade as the
     per-opponent read takes over: x nK / (nK + n), n = bets this seat has faced in this bot's own HUD.
     sets: which streets are used ('flop', 'tr' = turn + river, 'all'). Bench: tgtconf=popBench:on=1;w=0.5;sets=flop. Shipped OFF unless research/overnight/pop.md says otherwise. */
  // rm: raise multiplier facing a single bet (1 = none; e.g. 0.5 = the pros' under-raising at SPR <= 5, X6/X7), same w / fade
  var POP = CONFIG.pop = { on: false, w: 1, nK: 30, sets: 'all', rm: 1,
    fq: { 1: [0.335, 0.02, -0.205, 0, 0], 2: [0.185, 0.255, -0.11, 0.40, 0.40], 3: [0.32, 0.55, 0.40, 0.17, 0.17] },
    // tab: a named offset table instead of fq. 'big' = only the cross-pool over-fold to big turn / river bets and jams
    // (bet >= pot: pros 61-75%, HandHQ regs 68-74%, HandHQ 25/50NL 70-77%, GG 2026 68-73% vs Pluribus 56-65%; H2 X4)
    tab: null, tabs: { big: { 1: [0, 0, 0, 0, 0], 2: [0, 0, 0, 0.40, 0.40], 3: [0, 0, 0, 0.30, 0.30] }, none: {} },
    // abs: a named table of ABSOLUTE population fold rates (0 = none); at those nodes the opponent's fold frequency moves
    // aw = w x fade of the way (log-odds) toward the rate, upward only. 'big': bets >= pot, turn 65%, river 72% (the
    // cross-pool rates above, rounded down; Pluribus 56% / 65%). Stronger than the relative offsets (the opponent can
    // no longer re-adapt them away inside the solve), so also more exploitable.
    abs: null, absTabs: { big: { 2: [0, 0, 0, 0.65, 0.65], 3: [0, 0, 0, 0.72, 0.72] } } };
  function popCfg() { // CONFIG.pop, with bench-only overrides CONFIG.popBench = 'on=1;w=0.5;sets=flop' (dup.js tgtconf=popBench:...)
    var c = CONFIG.pop || POP, o = CONFIG.popBench;
    if (!o || typeof o !== 'string') return c;
    if (popCfg.k === o) return popCfg.v;
    var v = {}, k; for (k in c) v[k] = c[k];
    o.split(/[;/]/).forEach(function (kv) { var q = kv.split('='); if (q.length < 2) return; var x = q[1]; v[q[0]] = x === 'true' || x === 'on' ? true : x === 'false' || x === 'off' ? false : isNaN(+x) ? x : +x; });
    popCfg.k = o; popCfg.v = v;
    return v;
  }
  function popPlan(game, opp) { // {street*10 + 1: [offset per bucket]} for this decision's solve, or null
    var POP = popCfg();
    if (!POP.on || CONFIG.noExploit || !(POP.w > 0)) return null;
    var st = game.state, h = st.hand, seat = st.seats && st.seats[opp];
    if (!seat || !seat.isHuman || !h || h.street < 1) return null;
    var W = game.world(), S = W && W.stats && W.stats.s && W.stats.s[opp], n = S ? S.facedBet || 0 : 0;
    var k = POP.w * POP.nK / (POP.nK + n), out = {}, any = false, str, b;
    for (str = h.street; str <= 3; str++) {
      if (POP.sets === 'flop' && str !== 1) continue;
      if (POP.sets === 'tr' && str === 1) continue;
      var row = (POP.tab && POP.tabs && POP.tabs[POP.tab] || POP.fq)[str], r2 = [];
      for (b = 0; b < 5; b++) { var v = row ? Math.round(k * (row[b] || 0) * 1e4) / 1e4 : 0; r2.push(v); if (v) any = true; }
      out[str * 10 + 1] = r2;
    }
    var AT = POP.abs && POP.absTabs && POP.absTabs[POP.abs];
    if (AT && k > 0) { out.abs = {}; for (str = h.street; str <= 3; str++) if (AT[str]) out.abs[str * 10 + 1] = AT[str]; out.aw = Math.round(k * 1e4) / 1e4; any = true; }
    if (POP.rm !== undefined && POP.rm < 1 && (POP.sets === 'all' || POP.sets === 'flop' ? true : h.street > 1)) { out.r = Math.round((1 - k * (1 - POP.rm)) * 1e4) / 1e4; any = true; }
    return any ? out : null;
  }
  /* ==== v3-psyche: psychology reads (research/v3/psyche.md; P.PsyRead in js/ai/psyche.js) ====
     Two habits that really predicted what players did next on about 620k human hands, capped:
       river   the share of bluffs in its river bets and raises, by size: moves Elite's belief to that share and, with weight
               pmax x confidence, the opponent's entering range in the safe re-solve. true: learned from balance; 'pop': starts from what
               people in general do (big bets and raises are under-bluffed) and learns this player's own deviation
       tilt    how much looser (tighter) it enters pots in the 10 hands after losing (winning) half a stack: shifts its
               fold / raise log-odds in the preflop opponent model (pfx)
       timing  fast / slow river bets as a tell: no human data to support it, off
     who: 'human' = only the seat the table marks as human (isHuman), 'all' = everyone (bench). */
  var PSY = CONFIG.psy = { river: 'pop', tilt: false, timing: false, who: 'human', pmax: 1.2, min: 0.1 }; // pmax x confidence 0.7 = 0.84 for a new player
  // tilt is off: it finds the habit but lost 0.13 +- 0.13 bb/100 against it and 0.21 +- 0.07 when the read was wrong
  function psyCfg() { // bench: tgtconf=psyBench:river=pop/tilt=1/who=all
    var o = CONFIG.psyBench;
    if (!o || typeof o !== 'string') return CONFIG.psy || PSY;
    if (psyCfg.k === o) return psyCfg.v;
    var v = {}, k; for (k in PSY) v[k] = PSY[k];
    o.split('/').forEach(function (kv) { var q = kv.split('='); v[q[0]] = isNaN(+q[1]) ? q[1] : +q[1]; });
    psyCfg.k = o; psyCfg.v = v; return v;
  }
  function psyWarm(c) { // bench only (psyBench wl= / wb=): what is a read worth once it is known? wl: always in the after-loss state, wb: bluff log-odds
    if (psyWarm.k === c) return psyWarm.y;
    var y = P.PsyRead.fresh(); y.hu = 1; y.sl = 1;
    if (c.wl) { y.E.m[1] = c.wl; y.E.V[4] = 0.02; }
    if (c.wb) { y.B.m[0] = c.wb; y.B.V[0] = 0.04; y.R.m[0] = c.wb; y.R.V[0] = 0.04; }
    psyWarm.k = c; psyWarm.y = y; return y;
  }
  function psyOf(world, seat, key) { // the reads of this opponent if signal `key` applies to it, or null
    var c = psyCfg();
    if (!c[key] || CONFIG.noExploit || !P.PsyRead) return null;
    if (c.wl || c.wb) return psyWarm(c); // bench only
    var y = prof(world, seat).psy;
    return y && (c.who === 'all' || y.hu) ? y : null;
  }
  /* river bet / raise at action idx of `opp`, w = Elite's belief after it: {f: factor per combo that moves the share of bluffs in w to the
     expected one, c: weight in the safe re-solve}, or null. seen (0..1) = how much CONFIG.rm already knows about this player: rm learns
     from the same showdowns, so with rm on only the population part is used, and it fades as rm learns (no evidence counted twice) */
  function psyRiver(game, opp, idx, w, seen) {
    var h = game.state.hand, c = psyCfg(), pop = c.river === 'pop', k;
    if (!c.river || h.street !== 3 || h.board.length !== 5 || CONFIG.noExploit || !P.PsyRead) return null;
    var y = psyOf(game.world(), opp, 'river') || (pop && (c.who === 'all' || game.state.seats[opp].isHuman) ? P.PsyRead.fresh() : null);
    var A = y ? P.PsyRead.riverShare(y, h.actions[idx], h.el ? h.el[idx] : undefined, c.timing ? null : ['base', 'raise', 'size'], pop, !rmOn()) : null;
    if (!A) return null;
    var v = P.Equity.comboStrengths(h.board).made, t = 0, b = 0, cap = P.PsyRead.CFG.capB;
    for (k = 0; k < NC; k++) if (w[k] > 0) { t += w[k]; if (v[k] < P.PsyRead.CFG.bluffMade) b += w[k]; }
    if (!(b > 0) || !(t > b)) return null;
    var d = clamp(A.t - Math.log(b / (t - b)), -cap, Math.max(0, A.own)) * (1 - seen); // more bluffs than Elite expects: only on this player's own evidence
    if (Math.abs(d) < c.min) return null;
    var f = new Float32Array(NC);
    for (k = 0; k < NC; k++) f[k] = Math.exp(d * (1 - clamp((v[k] - 0.45) / 0.2, 0, 1)));
    if (P.EliteDiag) (P.EliteDiag.psyR = P.EliteDiag.psyR || []).push({ d: d, b: b / t, c: A.c });
    return { f: f, c: c.pmax * A.c * (1 - seen) };
  }
  /* preflop: add the after-loss / after-win shift to a gated role shift D = {d: [f, c, r, a], n} (or null) */
  function psyPre(W, seat, D) {
    var y = psyOf(W, seat, 'tilt'), A = y ? P.PsyRead.entry(y, null) : null;
    if (!A || Math.abs(A.d) < psyCfg().min) return D;
    var d = D ? D.d.slice() : [0, 0, 0, 0]; d[0] -= A.d; d[2] += 0.5 * A.d; d[3] += 0.5 * A.d;
    if (P.EliteDiag) P.EliteDiag.psyE = A.d;
    return { d: d, n: Math.max(D ? D.n : 0, 20 * A.c) };
  }
  /* ---- v3-exploit (research/v3/exploit.md): response model + data-biased response (P.RespModel in opponentModel.js). A model of how
     each opponent plays by absolute hand strength, learned from public actions and showdowns, replaces the HUD layer postflop:
       use     the decision solve: the opponent plays the model with probability p, a free best response otherwise (replaces foldShift)
       lik     beliefs: likelihood of an opponent's action = (1 - c) equilibrium + c model (replaces the HUD-tracker blend)
       gad     safe gadget: weight of the model as the bettor's entering decision (x the same confidence)
       pmax    cap of p. noq (bench only): ignore the model-vs-equilibrium posterior q
     Bench: tgtconf=rmBench:on=1/pmax=0.5 */
  var RMC = CONFIG.rm = { on: true, use: true, lik: true, gad: 1, pmax: 0.5, likMax: 0.7, noq: false, n0: 15, nohud: true };
  function rmCfg() {
    var s = CONFIG.rmBench; if (!s) return RMC;
    if (rmCfg.s === s) return rmCfg.o;
    var o = {}, k; for (k in RMC) o[k] = RMC[k];
    String(s).split('/').forEach(function (kv) { var p = kv.split('='), v = p[1]; o[p[0]] = v === 'true' ? true : v === 'false' ? false : +v; });
    rmCfg.s = s; rmCfg.o = o; return o;
  }
  function rmOn() { return !!P.RespModel && !CONFIG.noExploit && !!rmCfg().on; }
  /* public betting context of `seat` on the current street: 0 has the initiative, 1 can stab after a check, 2 leads */
  function rmCtx(h, seat, chk) { var i = -1, nx = -1; h.actions.forEach(function (a) { if (a.type === 'deal') { if (nx >= 0) i = nx; nx = -1; } else if (a.seat >= 0 && (a.type === 'bet' || a.type === 'raise')) nx = a.seat; }); return i === seat ? 0 : chk ? 1 : 2; }
  function rmLock(game, opp, oppIP) {
    var pr = prof(game.world(), opp), h = game.state.hand;
    var rm = P.RespModel.get(pr), L = P.RespModel.lockFor(rm, h.street, rmCtx(h, opp, oppIP), rmCfg(), pr.rmAdj || null);
    if (h.street === 2) L.nx = P.RespModel.lockFor(rm, 3, oppIP ? 1 : 2, rmCfg(), pr.rmAdj || null); // turn solves that play the river out (v3Turn)
    return L;
  }
  /* before an opponent's heads-up postflop action: the model's per-combo likelihood of it and the live model-vs-equilibrium score */
  function rmPre(game, sol, action, L, h, actor) {
    var RM = P.RespModel, pr = prof(game.world(), actor), rm = RM.get(pr), nb = 0, chk = false, k, x;
    for (k = h.actions.length - 1; k >= 0 && h.actions[k].type !== 'deal'; k--) { if (h.actions[k].type === 'bet' || h.actions[k].type === 'raise') nb++; if (h.actions[k].type === 'check') chk = true; }
    if (L.toCall > 0 !== nb > 0) return null;
    var cat = action.type === 'fold' ? 0 : action.type === 'raise' || action.type === 'bet' ? 2 : 1;
    var sp = { st: h.street, nb: nb, cx: rmCtx(h, actor, chk), fx: L.toCall > 0 ? L.toCall / Math.max(1, L.pot - L.toCall) : 0, canRaise: L.canRaise };
    var cv = RM.catCurve(rm, sp, cat, pr.rmAdj || null), str = P.Equity.comboStrengths(h.board).str, w = handBeliefs(game).b[actor], l = new Float32Array(NC), pm = 0, tw = 0, pe = 0, te = 0;
    if (!w) return null;
    for (k = 0; k < NC; k++) { l[k] = cv[RM.bin(str[k])]; if (w[k] > 0) { pm += w[k] * l[k]; tw += w[k]; } }
    var rr = sol.rootRangeStrategy(), Hh = rr.H;
    for (x = 0; x < Hh.n; x++) { te += Hh.w[x]; for (k = 0; k < rr.A; k++) { var kd = rr.acts[k].kind; if ((kd === 'fold' ? 0 : kd === 'check' || kd === 'call' ? 1 : 2) === cat) pe += Hh.w[x] * rr.st[x * rr.A + k]; } }
    var LK = RM.lockFor(rm, h.street, sp.cx, rmCfg(), pr.rmAdj || null), c = nb === 0 ? LK.pB : nb === 1 ? LK.p1 : LK.p2, C2 = rmCfg();
    return { l: l, c: Math.min(C2.likMax, c * C2.likMax / Math.max(0.01, C2.pmax)), pc: c, pm: tw > 0 ? pm / tw : 0.5, pe: te > 0 ? pe / te : 0.5, facing: nb > 0, rm: rm, agg: cat === 2, sw: pe > 0 && pm > 0 };
  }
  function p3on() { return P3.on && !CONFIG.noExploit && !!P.OppModel; }
  function p2on() { return P2.on && !CONFIG.noExploit && !!P.OppModel; }
  // the model itself (counts, equilibrium EWMAs, showdowns, timing, leak sheet) is kept whenever p2.model is set, even with
  // p2.on false (then nothing in it reaches a decision: the pre-Phase-2 exploitation decides, bit-identically)
  function p2model() { return (P2.on || P2.model || P3.on) && !CONFIG.noExploit && !!P.OppModel; }
  function archP(bot) {
    var a = P2.arch[bot && bot.p && bot.p.arch] || P2.arch.pressurer;
    return P2.maxSpeed ? { pmax: 1, s: a.s / 3, gate: 0.5, k0: a.k0, lam: a.lam } : a;
  }
  function OMof(world, seat) { return P.OppModel.get(prof(world, seat)); }
  function confOf(ps, ap) { return ps ? ap.pmax * ps.neff / (ps.neff + ap.s) : 0; }
  function archOf(game, seat) { // archetype-mixture posterior of an opponent from this bot's HUD counts, cached per hand
    var S = store(game.world()), h = game.state.hand, c = S.archC;
    if (!c || c.hand !== h.id) c = S.archC = { hand: h.id, v: {} };
    return c.v[seat] || (c.v[seat] = P.OppModel.archMix(game.world().stats.s[seat]));
  }
  function evOf(sol) { return sol._evc || (sol._evc = sol.rootActionEVs()); }
  function loanOf(game, om, bot) { return archP(bot).k0 * (game.world().startStack || 1000) * Math.pow(P2.loanDecay, om.h); }
  /* category frequency vector of the actor's root strategy in an observation solve (and the bluff share per category) */
  function eqVector(sol, L, board) {
    var OM = P.OppModel, rr = sol.rootRangeStrategy(), Hh = rr.H, A = rr.A, st = rr.st, cats = [], a, x;
    for (a = 0; a < A; a++) cats.push(OM.catOfTo(rr.acts[a].kind, rr.acts[a].to, L.currentBet, L.pot + L.toCall));
    var S = P.Equity.comboStrengths(board), river = board.length === 5, eq = [0, 0, 0, 0, 0, 0, 0], bl = [0, 0, 0, 0, 0, 0, 0], tw = 0, be = [];
    for (x = 0; x < Hh.n; x++) {
      var w = Hh.w[x]; if (!(w > 0)) continue;
      tw += w;
      var cb = Hh.combo[x], isb = (river ? S.made[cb] : S.str[cb]) < OM.CFG.bluffMade;
      for (a = 0; a < A; a++) { var q = w * st[x * A + a]; eq[cats[a]] += q; if (isb) bl[cats[a]] += q; }
    }
    for (a = 0; a < 7; a++) { be.push(eq[a] > 0 ? bl[a] / eq[a] : 0); eq[a] = tw > 0 ? eq[a] / tw : 0; }
    return { eq: eq, be: be, cats: cats };
  }
  /* preAct part (no side effects: also run as a dry run by compute.js): the spot, the equilibrium vector, and every
     solved hand's regret for the observed action (best root action value - its value) for the budget's gifts */
  function p2Pre(game, sol, a, L, h, actor) {
    var nd = P.OppModel.nodeAt(h, h.actions.length, actor), ev = eqVector(sol, L, h.board);
    var o = { nd: nd, eq: ev.eq, be: ev.be, cat: ev.cats[a], idx: h.actions.length };
    if (P2.budget && p2on()) {
      var E = evOf(sol), Hh = sol.H[sol.tree.root.p], gap = new Float32Array(Hh.n), x, k;
      if (E && E.length === ev.cats.length) {
        for (x = 0; x < Hh.n; x++) { var b = -1e18; for (k = 0; k < E.length; k++) if (E[k][x] > b) b = E[k][x]; gap[x] = Math.max(0, b - E[a][x]); }
        o.gap = gap; o.gw = Float64Array.from(Hh.w); o.gmap = Hh.map;
      }
    }
    return o;
  }
  /* postAct part: model -> range (o.mix = the likelihood that replaces sigma_eq), the equilibrium EWMA, gifts */
  function p2Post(game, hb, pend) {
    var o = pend.p2, s = pend.actor, h = game.state.hand, OM = P.OppModel, om = OMof(game.world(), s), ap = archP(game.bot);
    var r = hb.b[s], sig = pend.lik, arch = archOf(game, s), k;
    var ps = OM.post(om, o.nd, o.eq, arch), alpha = P2.tilt && p2on() ? confOf(ps, ap) : 0;
    var S = P.Equity.comboStrengths(h.board), river = h.board.length === 5, isBl = new Uint8Array(NC);
    for (k = 0; k < NC; k++) isBl[k] = (river ? S.made[k] : S.str[k]) < OM.CFG.bluffMade ? 1 : 0;
    var tot = 0, fa = 0, fbl = 0;
    for (k = 0; k < NC; k++) { var q = r[k] * sig[k]; tot += r[k]; fa += q; if (isBl[k]) fbl += q; }
    var pHere = tot > 0 ? fa / tot : 0, bHere = fa > 0 ? fbl / fa : 0, F = pHere, mix = null, c = o.cat;
    o.alpha = alpha;
    if (sig && alpha > 0.001 && ps && pHere > 1e-4) {
      F = OM.fromOdds(OM.odds(pHere) * OM.odds(ps.p[c]) / OM.odds(ps.eq[c]));
      var bp = OM.bluffPost(om, o.nd, c), B = null, d = 0;
      if (bp) B = OM.fromOdds(OM.odds(bHere) * OM.odds(bp.b) / OM.odds(bp.beq));
      else if (c >= 2) {
        var tz = OM.sizeTell(om), x = Math.log(Math.max(0.05, OM.sizeOf(h.actions[o.idx])));
        if (tz.conf > 0) d = clamp(2 * tz.z * tz.conf * (x - tz.mx) / Math.max(0.2, tz.sx), -3, 3);
      }
      var T = OM.tilt(sig, r, isBl, F, B, d), zq = P2.offEq ? OM.offEqPost(om, o.nd, c).z : 0;
      // (1 - z) of the takers follow the tilted equilibrium, z are off-equilibrium hands (any hand, at frequency F)
      if (T) { mix = new Float32Array(NC); for (k = 0; k < NC; k++) mix[k] = (1 - alpha) * sig[k] + alpha * ((1 - zq) * T.l[k] + zq * F); o.lv = T.lv; o.lb = T.lb; o.F = F; o.B = B; o.z = zq; }
    }
    // elapsed time of the action against this player's own baseline (public; tie-breaker weight, OppModel.tLR clamps)
    var ms = P2.timing && p2on() && h.el ? h.el[o.idx] : undefined, a0 = h.actions[o.idx];
    if (ms !== undefined && a0) {
      var lr = OM.tLR(om, a0.street, a0.type, OM.tBucket(om, a0.street, a0.type, ms));
      if (lr) { if (!mix) mix = Float32Array.from(sig); for (k = 0; k < NC; k++) mix[k] *= S.str[k] >= OM.CFG.valueStr ? lr.s : S.str[k] < 0.45 ? lr.w : 1; o.tlr = lr; }
    }
    o.mix = mix;
    if (p3on() && P3.lik && sig && ps && pHere > 1e-4 && pHere < 1 - 1e-4) { // Phase 3 likelihood (see P3)
      var c3 = confOf(ps, ap), F3, l3 = null;
      var cq = o.nd.fb === 'x' ? 1 : 0; // the read's category: fold facing a bet, check otherwise
      if (P3.pool && o.eq[cq] > 0 && o.eq[cq] < 1 && (cq === 0 || c >= 1)) { // the pooled read (confidence is inside lor)
        var fl3 = foldLor(om, o.nd, arch, ap), e0 = o.eq[cq], Ff = 1 / (1 + Math.exp(-(logit(e0) + fl3.lor)));
        F3 = c === cq ? Ff : pHere * (1 - Ff) / (1 - e0);
        F3 = clamp(F3, 1e-4, 1 - 1e-4); c3 = Math.abs(fl3.lor) >= 0.05 ? 1 : 0;
      } else F3 = OM.fromOdds(OM.odds(pHere) * OM.odds(ps.p[c]) / OM.odds(ps.eq[c]));
      if (c3 >= P3.minConf) {
        if (F3 > pHere) { var q3 = (F3 - pHere) / (1 - pHere); l3 = new Float32Array(NC); for (k = 0; k < NC; k++) l3[k] = sig[k] + (1 - sig[k]) * q3; }
        else {
          var bp3 = OM.bluffPost(om, o.nd, c), B3 = null, d3 = 0;
          if (bp3) B3 = OM.fromOdds(OM.odds(bHere) * OM.odds(bp3.b) / OM.odds(bp3.beq));
          else if (c >= 2) {
            var tz3 = OM.sizeTell(om), x3 = Math.log(Math.max(0.05, OM.sizeOf(h.actions[o.idx])));
            if (tz3.conf > 0) d3 = clamp(2 * tz3.z * tz3.conf * (x3 - tz3.mx) / Math.max(0.2, tz3.sx), -3, 3);
          }
          if (B3 === null && !d3 && P3.dDef && c !== 0) d3 = P3.dDef; // takes it less often than equilibrium: the takers lean to value
          var T3 = OM.tilt(sig, r, isBl, F3, B3, d3); if (T3) l3 = T3.l;
        }
        if (l3) { var m3 = new Float32Array(NC); for (k = 0; k < NC; k++) m3[k] = (1 - c3) * sig[k] + c3 * l3[k]; o.mix3 = m3; o.c3 = Math.min(1, c3); o.F3 = F3; o.pH = pHere; }
        if (P.EliteDiag && P.EliteDiag.p3obs) P.EliteDiag.p3obs.push({ hand: h.id, seat: game.seat, k: o.nd.k3, cat: c, pH: +pHere.toFixed(3), F: +F3.toFixed(3), c: +c3.toFixed(3) }); // dev log
      }
    }
    (hb.sigs || (hb.sigs = [])).push({ seat: s, idx: o.idx, sig: sig }); // for the off-equilibrium share at showdown
    OM.recordEq(om, o.nd, o.eq, o.be);
    if (P2.budget && o.gap) {
      // gifts: the least regret per instance of the hands that must take this action at the model's frequency (cheapest
      // hands first), minus the same for the equilibrium frequency (= the observation solve's own convergence noise)
      var need = (1 - alpha) * pHere + alpha * F, gp = o.gap, gw = o.gw, n = gp.length, ord = [], tw = 0, i;
      for (i = 0; i < n; i++) { tw += gw[i]; ord.push(i); }
      ord.sort(function (u, v) { return gp[u] - gp[v] || u - v; });
      var fill = function (mass) { var left = mass * tw, acc = 0; for (var j = 0; j < n && left > 0; j++) { var m = Math.min(left, gw[ord[j]]); acc += m * gp[ord[j]]; left -= m; } return mass * tw > 0 ? acc / (mass * tw) : 0; };
      var base = fill(pHere), gift = Math.max(0, fill(need) - base), gc = new Float32Array(NC);
      for (k = 0; k < NC; k++) gc[k] = Math.max(0, (o.gmap[k] >= 0 ? gp[o.gmap[k]] : base) - base);
      om.bud.k += gift; om.bud.g += gift;
      (hb.gifts || (hb.gifts = [])).push({ seat: s, est: gift, gap: gc });
    }
  }
  /* exploit plan for a decision (no side effects): the gadget weight and the per-spot fold locks, or null */
  function exploitPlan(game, bot, oi, me) {
    if (!p2on() || !(P2.gadget || P2.locks)) return null;
    var h = game.state.hand, opp = oi[1 - me], OM = P.OppModel, om = OMof(game.world(), opp), ap = archP(bot), arch = archOf(game, opp);
    var hb = handBeliefs(game), out = { pg: 0, e: null, sh: null, conf: 0, desc: [], lk: {}, evk: [] }, k;
    var sf = hb.safe;
    if (P2.gadget && sf && sf.nd && sf.idx === h.actions.length && sf.seat === opp && SEARCH.safe !== 'off' && (SEARCH.safe === 'all' || sf.off)) {
      var pg = confOf(OM.post(om, sf.nd, null, arch), ap);
      if (pg >= P2.minConf) {
        var r = sf.prior, m = hb.b[opp], mx = 0, e = new Float32Array(NC);
        for (k = 0; k < NC; k++) if (r[k] > 1e-9) mx = Math.max(mx, m[k] / r[k]);
        if (mx > 0) { for (k = 0; k < NC; k++) e[k] = r[k] > 1e-9 ? Math.min(1, m[k] / (r[k] * mx)) : 0; out.pg = pg; out.e = e; out.conf = pg; out.desc.push('gadget ' + pg.toFixed(2)); }
      }
    }
    if (P2.locks) {
      var n0 = OM.nodeAt(h, h.actions.length, opp), sh = {}, any = false, zg = 0;
      // gate as a z threshold: P(the deviation has this sign) >= gate
      for (var lo = 0, hi = 6, it = 0; it < 40; it++) { zg = 0.5 * (lo + hi); if (OM.phi(zg) < ap.gate) lo = zg; else hi = zg; }
      for (var nb = 1; nb <= 2; nb++) for (var b = 0; b < 5; b++) {
        var nd = OM.keyFor(h.street, n0.role, n0.pos, nb, b, n0.pt), ps = OM.post(om, nd, null, arch);
        if (!ps || ps.n[1] < 1 || !(ps.eq[0] > 0 || ps.p[0] > 0)) continue; // never seen there: no lock (unexplored region)
        out.evk.push(nd.k3);
        var dev = ps.p[0] - ps.eq[0], z = Math.abs(dev) / ps.sd(0), on = om.lk[nd.k3];
        if (!(z >= zg || (on && z >= zg - 1))) continue;
        out.lk[nd.k3] = 1;
        var shift = confOf(ps, ap) * dev;
        if (Math.abs(shift) < P2.minShift) continue;
        (sh[h.street * 10 + nb] || (sh[h.street * 10 + nb] = [0, 0, 0, 0, 0]))[b] = shift; any = true;
        out.conf = Math.max(out.conf, confOf(ps, ap));
        out.desc.push('fold ' + nd.k2 + (dev > 0 ? ' +' : ' ') + shift.toFixed(2));
      }
      if (any) out.sh = sh;
    }
    out.lockKeys = Object.keys(out.lk);
    return out.pg > 0 || out.sh ? out : { none: true, lk: out.lk, evk: out.evk, desc: [], conf: 0 };
  }
  /* Phase 3 fold read of an opponent facing a bet at spot nd: the log-odds offset of its fold frequency against the
     equilibrium frequency recorded at the same instances. Spot level (OppModel.post, k3 -> k1 back-off) with weight
     n / (n + s), the rest from a pooled read over every facing-bet spot with the same bets count (all streets and
     sizes; reference = the pooled recorded equilibrium frequency), which is what catches a station that is rarely
     bet into at any one spot. Each part only if |p - eq| / sd >= zGate. Returns {lor, c} (c = the confidence used) */
  var POOLC = typeof WeakMap === 'function' ? new WeakMap() : null;
  function foldPool(om, nbc, st) { // nbc 0: check frequency where not facing a bet (category 1), 1 / 2: fold facing a bet; st: one street (0 = all)
    var cc = POOLC && POOLC.get(om), nk = Object.keys(om.k).length, ck = nbc + 3 * (st || 0);
    if (cc && cc.h === om.h && cc.nk === nk && cc.v[ck] !== undefined) return cc.v[ck];
    var cat = nbc === 0 ? 1 : 0, sr = st ? String(st) : '[123]', re = new RegExp('^' + sr + (nbc === 0 ? '\\|x0$' : nbc === 1 ? '\\|[0-4]1$' : '\\|[0-4]2$'));
    var c0 = 0, n = 0, en = 0, key, R;
    for (key in om.k) {
      if (!re.test(key)) continue;
      R = om.k[key]; if (!R.e) continue;
      var nn = R.c[0] + R.c[1] + R.c[2] + R.c[3] + R.c[4] + R.c[5] + R.c[6];
      c0 += R.c[cat]; n += nn; en += nn * R.e[cat];
    }
    var e = n > 0 ? en / n : 0, v = n > 0 && e > 0 && e < 1 ? { p: (c0 + 2 * e) / (n + 2), e: e, n: n } : null;
    if (POOLC) { if (!cc || cc.h !== om.h || cc.nk !== nk) { cc = { h: om.h, nk: nk, v: {} }; POOLC.set(om, cc); } cc.v[ck] = v; }
    return v;
  }
  /* Phase 3 spot read of category cat: decayed counts backed off k3 -> k2 -> k1, each level shrunk to its parent with
     P3.N0 pseudo-counts and the top level to the equilibrium frequency recorded there (no re-centring of every level
     on the equilibrium, unlike OppModel.post, whose layered prior needs ~4x the data to move). {p, eq, neff, sd} or null */
  function p3Post(om, nd, cat) {
    var R1 = om.k[nd.k1], R2 = om.k[nd.k2], R3 = om.k[nd.k3], N = P3.N0;
    var e = (R3 && R3.e) || (R2 && R2.e) || (R1 && R1.e);
    if (!e || !(e[cat] > 0 && e[cat] < 1)) return null;
    var cnt = function (R) { return R ? [R.c[cat], R.c[0] + R.c[1] + R.c[2] + R.c[3] + R.c[4] + R.c[5] + R.c[6]] : [0, 0]; };
    var a1 = cnt(R1), a2 = cnt(R2), a3 = cnt(R3);
    var p1 = (a1[0] + N * e[cat]) / (a1[1] + N), p2 = (a2[0] + N * p1) / (a2[1] + N), p3 = (a3[0] + N * p2) / (a3[1] + N);
    var neff = a3[1] + 0.5 * Math.max(0, a2[1] - a3[1]) + 0.25 * Math.max(0, a1[1] - a2[1]);
    return { p: p3, eq: e[cat], neff: neff, sd: Math.sqrt(Math.max(1e-6, p3 * (1 - p3)) / (neff + N)) };
  }
  function foldLor(om, nd, arch, ap) { // (nd.nb 0: the check frequency, category 1)
    if (P3.N0 > 0) {
      var cq = Math.min(2, nd.nb) === 0 ? 1 : 0, pr = p3Post(om, nd, cq), plq = P3.pool ? foldPool(om, Math.min(2, nd.nb), P3.poolSt ? nd.st : 0) : null, lS = 0, wq = 0, lP = 0, cq2 = 0;
      if (pr && pr.neff > 0) { wq = pr.neff / (pr.neff + ap.s); if (Math.abs(pr.p - pr.eq) / pr.sd >= P3.zGate) lS = logit(pr.p) - logit(pr.eq); }
      if (plq) { cq2 = plq.n / (plq.n + ap.s); if (Math.abs(plq.p - plq.e) / Math.sqrt(Math.max(1e-6, plq.p * (1 - plq.p)) / (plq.n + 2)) >= P3.zGate) lP = logit(plq.p) - logit(plq.e); }
      return { lor: clamp(ap.pmax * (wq * lS + (1 - wq) * cq2 * lP), -P3.lorCap, P3.lorCap), c: ap.pmax * Math.max(wq, cq2) };
    }
    var OM = P.OppModel, ps = OM.post(om, nd, null, arch), nbc = Math.min(2, nd.nb), cat = nbc === 0 ? 1 : 0, pl = P3.pool ? foldPool(om, nbc) : null;
    var lorS = 0, wS = 0, lorP = 0, cP = 0;
    if (ps && ps.eq[cat] > 0 && ps.eq[cat] < 1 && ps.neff > 0) {
      wS = ps.neff / (ps.neff + ap.s);
      if (Math.abs(ps.p[cat] - ps.eq[cat]) / ps.sd(cat) >= P3.zGate) lorS = logit(ps.p[cat]) - logit(ps.eq[cat]);
    }
    if (pl) {
      cP = pl.n / (pl.n + ap.s);
      if (Math.abs(pl.p - pl.e) / Math.sqrt(Math.max(1e-6, pl.p * (1 - pl.p)) / (pl.n + 2)) >= P3.zGate) lorP = logit(pl.p) - logit(pl.e);
    }
    var lor = clamp(ap.pmax * (wS * lorS + (1 - wS) * cP * lorP), -P3.lorCap, P3.lorCap);
    return { lor: lor, c: ap.pmax * Math.max(wS, cP), ps: ps, pl: pl };
  }
  /* Phase 3 plan for a decision (no side effects): per-spot fold-frequency targets and the gadget weight, or null */
  function p3Plan(game, bot, oi, me) {
    if (!p3on() || !(P3.locks || P3.gadget)) return null;
    var h = game.state.hand, opp = oi[1 - me], OM = P.OppModel, om = OMof(game.world(), opp), ap = archP(bot), arch = archOf(game, opp);
    var hb = handBeliefs(game), out = { fq: null, pg: 0, e: null, desc: [] }, k, sf = hb.safe;
    if (P3.gadget && sf && sf.nd && sf.idx === h.actions.length && sf.seat === opp && SEARCH.safe !== 'off' && (SEARCH.safe === 'all' || sf.off)) {
      var pq = P3.N0 > 0 ? p3Post(om, sf.nd, 1) : null, pg = P3.gpg !== undefined && P3.gpg !== null ? P3.gpg : pq ? clamp(P3.gK * ap.pmax * pq.neff / (pq.neff + ap.s), 0, 1) : confOf(OM.post(om, sf.nd, null, arch), ap);
      if (pg >= P3.minConf) {
        var r = sf.prior, m = hb.b[opp], mx = 0, e = new Float32Array(NC);
        for (k = 0; k < NC; k++) if (r[k] > 1e-9) mx = Math.max(mx, m[k] / r[k]);
        if (mx > 0) { for (k = 0; k < NC; k++) e[k] = r[k] > 1e-9 ? Math.min(1, m[k] / (r[k] * mx)) : 0; out.pg = pg; out.e = e; out.desc.push('gadget ' + pg.toFixed(2)); }
      }
    }
    if (P3.locks) {
      var n0 = OM.nodeAt(h, h.actions.length, opp), fq = {};
      if (P3.chk && P3.pool) { // its check frequency where it is not facing a bet (a stabber checks far less than equilibrium)
        var fx = foldLor(om, OM.keyFor(h.street, n0.role, n0.pos, 0, 0, n0.pt), arch, ap);
        if (Math.abs(fx.lor) >= 0.05) { fq[h.street * 10] = [Math.round(fx.lor * 1e4) / 1e4]; out.fq = fq; out.desc.push('check lor ' + fq[h.street * 10][0].toFixed(2)); }
      }
      for (var nb = 1; nb <= 2; nb++) for (var b = 0; b < 5; b++) {
        var nd = OM.keyFor(h.street, n0.role, n0.pos, nb, b, n0.pt), lor, fl = null;
        if (P3.pool) { fl = foldLor(om, nd, arch, ap); lor = fl.lor; }
        else {
          var ps = OM.post(om, nd, null, arch);
          if (!ps || ps.neff < P3.minN || !(ps.eq[0] > 0)) continue;
          var dev = ps.p[0] - ps.eq[0];
          if (Math.abs(dev) / ps.sd(0) < P3.zGate) continue;
          lor = clamp(confOf(ps, ap) * (logit(ps.p[0]) - logit(ps.eq[0])), -P3.lorCap, P3.lorCap);
        }
        if (Math.abs(lor) < 0.05) continue;
        var key = h.street * 10 + nb, row = fq[key] || (fq[key] = [null, null, null, null, null]);
        row[b] = Math.round(lor * 1e4) / 1e4; out.fq = fq;
        if (b === 0 || !fl) out.desc.push('fold ' + nd.k2 + ' lor ' + row[b].toFixed(2));
      }
      // sizes not seen yet at that street / bets count: the nearest seen size's offset x spread^distance
      if (out.fq && P3.spread > 0) for (var rk in fq) {
        var rw = fq[rk], src = rw.slice();
        for (var b2 = 0; b2 < 5; b2++) if (src[b2] === null) {
          var best = null, bd = 9;
          for (var b3 = 0; b3 < 5; b3++) if (src[b3] !== null && Math.abs(b3 - b2) < bd) { bd = Math.abs(b3 - b2); best = src[b3]; }
          if (best !== null) rw[b2] = Math.round(best * Math.pow(P3.spread, bd) * 1e4) / 1e4;
        }
      }
    }
    return out.fq || out.pg > 0 ? out : null;
  }
  /* the exploit solve (bot's hand forced in: decision only), the budget check and piKL; returns the final root policy */
  function exploitDecide(game, bot, sol0, s0, combo, xp, oi, me, L) {
    var h = game.state.hand, opp = oi[1 - me], bx = budget(game, 'decide', h.street, P2.exploitFrac);
    var sol1 = solveFor(game, bot.seat, bx.iters, bx.ms, bot, true, { xp: xp, br: P2.budget });
    var s1 = sol1 && !sol1.empty ? sol1.rootProbs(combo) : null;
    if (!s1 || s1.length !== s0.length) return null;
    var E = evOf(sol1), x = sol1.H[sol1.tree.root.p].pos[combo], A = s1.length, a;
    if (!E || E.length !== A || x < 0) return null;
    var Q = [], mq = -1e18; for (a = 0; a < A; a++) { Q.push(E[a][x]); if (Q[a] > mq) mq = Q[a]; }
    var ap = archP(bot), c = Math.max(xp.conf, 1e-3), pot = Math.max(1, L.pot), pi = [], tot = 0;
    var kap = P2.kappa * c, lam = ap.lam * pot / Math.max(0.05, c);
    if (P2.maxSpeed || !P2.pikl) pi = s1.slice();
    else {
      for (a = 0; a < A; a++) { var v = ((1 - kap) * s0[a] + kap * s1[a]) * Math.exp((Q[a] - mq) / lam); pi.push(v); tot += v; }
      for (a = 0; a < A; a++) pi[a] = tot > 0 ? pi[a] / tot : s0[a];
    }
    var t = 1, eps = 0, allow = 0, B = 0, om = OMof(game.world(), opp);
    if (P2.budget && !P2.maxSpeed) {
      eps = Math.max(0, sol1.brValue(1 - me) - sol0.brValue(1 - me));
      B = loanOf(game, om, bot) + Math.max(0, om.bud.k);
      allow = Math.min(P2.epsB * B, P2.epsPot * pot);
      t = eps > allow ? allow / Math.max(1e-9, eps) : 1;
    }
    var fin = [], gain = 0;
    for (a = 0; a < A; a++) { fin.push((1 - t) * s0[a] + t * pi[a]); gain += (fin[a] - s0[a]) * Q[a]; }
    return { probs: fin, t: t, eps: eps, allow: allow, B: B, gain: gain, s1: s1, pi: pi, it: sol1.t, sol1: sol1, kap: kap, lam: lam, maxSpeed: P2.maxSpeed || !P2.pikl };
  }
  /* beliefs at the start of the current street (for round-start rooted 3-way solves): taken before the street's first
     action is applied, which is the first preAct / decision of the street */
  function streetSnap(hb, h) {
    if (hb.snapStreet === h.street || !hb.b) return;
    hb.snapStreet = h.street; hb.snap = hb.b.map(function (w) { return w ? Float32Array.from(w) : null; });
  }
  /* the leaf used by a heads-up solve of this node; with 'eq' the k4 wall-clock multiplier is taken back */
  function leafFor(mode, spec) {
    if (mode !== 'k4' || spec.board.length !== 3) return mode;
    return Math.min(spec.stacks[0] + spec.bets[0], spec.stacks[1] + spec.bets[1]) >= SEARCH.k4FlopMinBB * (spec.bb || 50) ? 'k4' : 'eq';
  }
  function pfLastRaiser(h) { var r = -1; h.actions.forEach(function (a) { if (a.street === 0 && (a.type === 'raise' || a.type === 'bet')) r = a.seat; }); return r; }
  /* fix 2: deep-stack tree options (see CONFIG.deepBB); the same for decision and observation solves of a hand */
  function deepTree(spec, game) {
    var st = game && game.state, h = st && st.hand, two = h && hu(h), e = Infinity, i;
    if (!two || !h.startStacks || !(CONFIG.deepJamMax > 0 || CONFIG.deepOver > 0)) return;
    for (i = 0; i < two.length; i++) e = Math.min(e, h.startStacks[two[i]] / st.bb);
    if (!(e > CONFIG.deepBB)) return;
    if (CONFIG.deepJamMax > 0) spec.jamMax = CONFIG.deepJamMax;
    if (CONFIG.deepOver > 0) {
      var Z = P.Solver.SIZES, o = +CONFIG.deepOver;
      spec.sizesBy = { 1: { bet: Z[1].bet.concat([o]), raise: Z[1].raise }, 2: { bet: Z[2].bet.concat([o]), raise: Z[2].raise }, 3: Z[3] };
    }
  }
  /* bb-aggr gate: this Elite is the big blind of a heads-up table (exactly 2 players dealt in) and the hand's effective
     starting stack is above CONFIG.deepBB (like deepTree, antes are not excluded) */
  function bbDeep(game) {
    var st = game && game.state, h = st && st.hand, n = 0, e = Infinity, i;
    if (!h || !h.startStacks || h.bbSeat !== game.seat) return false;
    for (i = 0; i < h.p.length; i++) if (h.p[i].inHand) { n++; e = Math.min(e, h.startStacks[i] / st.bb); }
    return n === 2 && e > CONFIG.deepBB;
  }
  /* bb-aggr root options (see CONFIG.bbNoLead / bb3bpSizes / bbTurnSizes) for a solve rooted at Elite's own node */
  function bbAggr(spec, game, actor, me, L) {
    if (!(CONFIG.bbNoLead || CONFIG.bb3bpSizes || CONFIG.bbTurnSizes)) return;
    var h = game.state.hand;
    if (actor !== game.seat || me !== 0 || L.toCall !== 0 || spec.checked || !bbDeep(game)) return;
    var pr = [], fl = [], i, a;
    for (i = 0; i < h.actions.length; i++) {
      a = h.actions[i];
      if (a.street === 0 && (a.type === 'raise' || a.type === 'bet')) pr.push(a.seat);
      if (a.street === 1 && a.seat >= 0 && a.type !== 'deal' && a.type !== 'return') fl.push(a.type);
    }
    var Z = P.Solver.SIZES, last = pr.length ? pr[pr.length - 1] : -1;
    if (h.street === 1 && CONFIG.bbNoLead && pr.length >= 1 && last !== actor) spec.noRaise = true;
    else if (h.street === 1 && CONFIG.bb3bpSizes && pr.length === 2 && last === actor) spec.rootSizes = { bet: [].concat(CONFIG.bb3bpSizes), raise: Z[1].raise };
    else if (h.street === 2 && CONFIG.bbTurnSizes && pr.length === 1 && last !== actor && (CONFIG.bbTurnAll || (fl.length === 2 && fl[0] === 'check' && fl[1] === 'check'))) spec.rootSizes = { bet: [].concat(CONFIG.bbTurnSizes), raise: Z[2].raise };
  }
  function sbDeep(game) {
    var st = game && game.state, h = st && st.hand, n = 0, e = Infinity, i;
    if (!h || !h.startStacks || h.bbSeat === game.seat) return false;
    for (i = 0; i < h.p.length; i++) if (h.p[i].inHand) { n++; e = Math.min(e, h.startStacks[i] / st.bb); }
    return n === 2 && e > CONFIG.deepBB;
  }
  function sbAggr(spec, game, actor, me, L) {
    if (!(CONFIG.sbFlopSizes || CONFIG.sbTurnSizes || CONFIG.sbRivSizes)) return;
    var h = game.state.hand;
    if (actor !== game.seat || me !== 1 || L.toCall !== 0 || !sbDeep(game)) return;
    var pr = [], i, a;
    for (i = 0; i < h.actions.length; i++) { a = h.actions[i]; if (a.street === 0 && (a.type === 'raise' || a.type === 'bet')) pr.push(a.seat); }
    if ((pr.length !== 1 || pr[0] !== actor) && !(CONFIG.sbFlopAll && h.street === 1)) return; // (ov-hu) sbFlopAll: any pot type
    var Z = P.Solver.SIZES, sz = h.street === 1 ? CONFIG.sbFlopSizes : h.street === 2 ? CONFIG.sbTurnSizes : CONFIG.sbRivSizes;
    if (sz) spec.rootSizes = { bet: [].concat(sz), raise: Z[h.street].raise };
  }
  function v3Engine() { return !!CONFIG.v3Wasm && !!P.Solver.wasmReady && P.Solver.wasmReady(); }
  function v3Spec(spec, obs) { // (v3-solver: engine and depth of a heads-up solve; after the leaf and tree options are set)
    if (!v3Engine() || spec.util) return; // (prize-equity payoffs, v3-icm: JS engine only)
    spec.eng = 'wasm'; spec.alg = CONFIG.v3Alg || 'dcfr'; spec.exactRo = !!CONFIG.v3ExactRo;
    fitDeep(spec, obs); // (v3-postflop: flops)
    var deepObs = obs && !!CONFIG.v3TurnObs && spec.jamMax !== undefined; // (deepTree sets jamMax only above deepBB: shallow hands are untouched)
    if (!CONFIG.v3Turn || spec.board.length !== 4 || Math.min(spec.stacks[0], spec.stacks[1]) > (deepObs ? Math.max(CONFIG.v3TurnSPR, CONFIG.v3TurnObs.spr) : CONFIG.v3TurnSPR) * spec.pot) return;
    var q = obs ? 1 : 0, sp = {}, by = {}, k, n;
    for (k in spec) sp[k] = spec[k];
    for (k in spec.sizesBy || {}) by[k] = spec.sizesBy[k];
    by[3] = { bet: [].concat(CONFIG.v3TurnBet), raise: P.Solver.SIZES[3].raise, raiseP: CONFIG.raisePot ? [].concat(CONFIG.raisePot) : undefined }; // (raiseP: v3-sizing)
    sp.depth = 1; sp.leaf = 'eq'; sp.sizesBy = by; sp.mrBy = { 3: +CONFIG.v3TurnRaises };
    if (CONFIG.v3TurnCards > 0) sp.chanceN = { 3: +CONFIG.v3TurnCards };
    n = P.Solver.buildTree(sp).nodes;
    var T = deepObs ? CONFIG.v3TurnObs : null, thin = false;
    if (n > Math.min(CONFIG.v3TurnNodes[q], v3Cap[q]) && T) { // (v3-turnfix: the observed bet and few other lines, still every river card)
      by[2] = { bet: [].concat(T.bet), raise: P.Solver.SIZES[2].raise, raiseP: CONFIG.raisePot ? [].concat(CONFIG.raisePot) : undefined };
      sp.mr0 = T.raises; sp.mrBy = { 3: T.rivRaises }; sp.rootSizes = null; sp.sizes = null;
      n = P.Solver.buildTree(sp).nodes; thin = n <= Math.min(T.nodes, v3ThinCap);
      if (thin) { spec.rootSizes = null; spec.sizes = null; spec.v3thin = 1; }
    }
    if (!thin && n > Math.min(CONFIG.v3TurnNodes[q], v3Cap[q])) return;
    ['depth', 'leaf', 'sizesBy', 'mrBy', 'mr0', 'chanceN'].forEach(function (f) { if (sp[f] !== undefined) spec[f] = sp[f]; });
    spec.v3n = n;
    var it = CONFIG.v3TurnIters[q] * (spec.iters / SEARCH.iterCap[obs ? 'obs' : 'decide'][2]);
    // det mode (no clock): no more iterations than the browser's budget allows for a tree of this size
    spec.iters = Math.max(1, Math.round(spec.msBudget ? Math.min(CONFIG.v3TurnIters[q], it) : Math.min(it, (obs ? 52000 : 100000) / n)));
    if (thin) { // det: the work a live observation may do (compute.js obsLiveMul x its budget); browser: more clock for this one solve
      spec.iters = Math.max(1, Math.round(Math.min(T.iters * (spec.msBudget ? 1 : Math.min(1, it / CONFIG.v3TurnIters[1])), spec.msBudget ? 1e9 : T.work / n)));
      if (spec.msBudget) spec.msBudget *= T.msMul;
    }
  }
  var v3Cap = [Infinity, Infinity], v3ThinCap = Infinity;
  function v3Done(sol, spec, obs) { // (v3-solver: too few iterations on this machine -> smaller trees only from now on)
    if (spec.v3thin) { if (spec.msBudget && sol && !sol.empty && sol.t < Math.min(CONFIG.v3TurnObs.min, spec.iters)) v3ThinCap = Math.min(v3ThinCap, spec.v3n * Math.max(1, sol.t) / CONFIG.v3TurnObs.min); return sol; }
    if (spec.v3n && spec.msBudget && sol && !sol.empty && sol.t < Math.min(CONFIG.v3TurnMin, spec.iters)) v3Cap[obs ? 1 : 0] = Math.min(v3Cap[obs ? 1 : 0], spec.v3n * Math.max(1, sol.t) / CONFIG.v3TurnMin);
    return sol;
  }
  function sizeMenus(spec) { // v3-sizing: CONFIG.raisePot
    var Z = P.Solver.SIZES, RP = CONFIG.raisePot, st = spec.board.length - 2, by = spec.sizesBy || {}, o = {}, k, b;
    if (RP) { for (k = 1; k <= 3; k++) { b = by[k] || Z[k]; o[k] = { bet: b.bet, raise: b.raise, raiseP: [].concat(RP) }; } spec.sizesBy = o; }
  }
  function jamLimit(spec, multi) {
    var jr = CONFIG.jamRaise && CONFIG.jamRaise[spec.board.length - 2]; if (jr > 0 && !multi) spec.jamMax = Math.min(+jr, spec.jamMax === undefined ? P.Solver.JAM_MAX : spec.jamMax); var j = CONFIG.jamBet && CONFIG.jamBet[spec.board.length - 2]; if (j !== undefined && j !== null) spec.jamBet = multi ? Math.min(+j, CONFIG.jamBetMw) : +j; }
  function ownMenu(spec, game, actor) { // v3-sizing: CONFIG.sizeMenu, the root of Elite's own first bet only
    if (actor === game.seat) jamLimit(spec);
    var st = spec.board.length - 2, M = CONFIG.sizeMenu && CONFIG.sizeMenu[st], m = M && actor === game.seat && spec.bets[0] === spec.bets[1] && M[spec.toAct === 1 ? 'x' : 'o'];
    if (m) spec.rootSizes = { bet: m, raise: P.Solver.SIZES[st].raise };
  }
  function setLeaf(mode, spec, game) {
    deepTree(spec, game);
    sizeMenus(spec);
    spec.leaf = mode === 'k4' && fitOn(game, spec.board.length - 2) ? 'fit' : leafFor(mode, spec); if ((spec.leaf === 'eq' || spec.leaf === 'fit') && mode === 'k4' && spec.msBudget) spec.msBudget /= SEARCH.msMul;
    if (mode === 'k4' && (spec.board.length === 3 ? spec.leaf === 'k4' || SEARCH.bpFlop : spec.board.length === 4 && SEARCH.bpTurn) && bpGate(game)) spec.leaf = 'bp'; // (M1)
  }
  /* M1 blueprint leaves: the depth of the shipped table this hand may use, or 0. Explicit guard: a heads-up table (exactly
     2 players dealt in; heads-up pots of bigger tables are excluded), no antes, the effective starting stack of the hand
     within [bpMinBB, bpMaxBB] (the table was trained and benched at 20bb HU). Starts the lazy load of the table file
     (browser: a script tag, so the first solves before it arrives keep the old leaves; jsc: a synchronous load()). */
  var BP_BASE = PFN_BASE.replace(/pf\/$/, 'bp/'), bpPending = {};
  function bpDepth(game) {
    if (!SEARCH.bpLeaf || !game || !game.state) return 0;
    var st = game.state, h = st.hand, n = 0, e = Infinity, i;
    if (!h || st.ante > 0 || !h.startStacks) return 0;
    for (i = 0; i < h.p.length; i++) if (h.p[i].inHand) { n++; e = Math.min(e, h.startStacks[i] / st.bb); }
    if (n !== 2 && SEARCH.bpBigTable) { var hl = hu(h); if (!hl) return 0; n = 2; e = Math.min(h.startStacks[hl[0]], h.startStacks[hl[1]]) / st.bb; } // (v3-postflop)
    if (n !== 2 || !(e >= SEARCH.bpMinBB && e <= SEARCH.bpMaxBB)) return 0;
    var ds = SEARCH.bpDepths || [], d = 0, bd = Infinity;
    for (i = 0; i < ds.length; i++) { var x = Math.abs(Math.log(ds[i] / e)); if (x < bd) { bd = x; d = ds[i]; } }
    return d;
  }
  function bpLoad(d) {
    if ((P.BPLeaf && P.BPLeaf.has(d)) || bpPending[d]) return;
    bpPending[d] = 1;
    try {
      if (typeof document !== 'undefined' && document.createElement) {
        var el = document.createElement('script'); el.src = BP_BASE + 'bp' + d + '.js'; el.async = true;
        (document.head || document.documentElement).appendChild(el);
      } else if (typeof load === 'function') {
        if (!P.BPAbs) load(BP_BASE + '../bpabs.js');
        if (!P.BPLeaf) load(BP_BASE + '../bpleaf.js');
        load(BP_BASE + 'bp' + d + '.js');
      }
    } catch (e) { /* missing file: keep the old leaves */ }
  }
  function bpGate(game) {
    var d = bpDepth(game);
    if (!d) return false;
    bpLoad(d);
    return !!(P.BPLeaf && P.BPLeaf.has(d) && P.BPLeaf.ready());
  }
  function hu(h) { var L = liveIn(h); return L.length === 2 ? L : null; }
  /* bb-belief gate: this view's seat is the big blind of a hand dealt to exactly 2 players, the actor is the other
     player, and the effective starting stack is above CONFIG.deepBB */
  function bbDeepOpp(game, actor) {
    var st = game && game.state, h = st && st.hand, n = 0, e = Infinity, i;
    if (!h || !h.startStacks || game.seat !== h.bbSeat || actor === game.seat) return false;
    for (i = 0; i < h.p.length; i++) if (h.p[i].inHand) { n++; e = Math.min(e, h.startStacks[i] / st.bb); }
    return n === 2 && e > CONFIG.deepBB;
  }
  /* ov-hu (turnPgSB): the mirror of bbDeepOpp for Elite as the small blind of a deep heads-up hand */
  function sbDeepOpp(game, actor) {
    var st = game && game.state, h = st && st.hand, n = 0, e = Infinity, i;
    if (!h || !h.startStacks || game.seat === h.bbSeat || actor === game.seat) return false;
    for (i = 0; i < h.p.length; i++) if (h.p[i].inHand) { n++; e = Math.min(e, h.startStacks[i] / st.bb); }
    return n === 2 && e > CONFIG.deepBB;
  }
  /* v3-turnfix: weight of the turn gadget's entering model against this opponent's bet of frac x pot */
  function turnPg(game, opp, frac) {
    var pg = +CONFIG.bbTurnPg, lo = CONFIG.turnPgFull, hi = CONFIG.turnPgMax, A = CONFIG.turnAdapt;
    if (frac > lo) pg *= hi > lo ? clamp((hi - frac) / (hi - lo), 0, 1) : 0;
    if (A && pg > 0) { var t = prof(game.world(), opp).tbl, l = A.L0 + (t ? t.L : 0); pg *= 1 / (1 + Math.exp(-l)); }
    return pg;
  }
  /* v3-turnfix (turnAdapt): after a hand whose turn bettor showed its cards, how much better the flat entering model explains
     the shown hand than the plain one, both as a distribution over the hands it could hold (our own cards removed) */
  function turnEvidence(game, S, h, res, W) {
    var A = CONFIG.turnAdapt, T = S.hand && S.hand.id === h.id ? S.hand.tbet : null;
    if (!A || !T || res.uncontested || res.shown.indexOf(T.seat) < 0 || !h.holes[T.seat]) return;
    var my = h.holes[game.seat], x = C.comboIndex(h.holes[T.seat][0], h.holes[T.seat][1]), dead = {}, a = 0, b = 0, tau = +CONFIG.bbTurnTau, k;
    if (!my) return;
    T.board.concat(my).forEach(function (c) { dead[c] = 1; });
    for (k = 0; k < NC; k++) if (!dead[CA[k]] && !dead[CB[k]]) { a += T.w[k] * T.lik[k]; b += T.w[k] * Math.pow(T.lik[k], tau); }
    if (!(a > 0 && b > 0)) return;
    var d = Math.log(Math.pow(T.lik[x], tau) / b) - Math.log(T.lik[x] / a), t = prof(W, T.seat), q = t.tbl || (t.tbl = { L: 0, n: 0 });
    q.L = clamp(q.L * A.decay + clamp(d, -A.clip, A.clip), -A.cap, A.cap); q.n++;
  }
  function oopIp(h, two) {
    var N = h.p.length, a = two[0], b = two[1], da = (a - h.btn + N - 1) % N, db = (b - h.btn + N - 1) % N; // seat after button acts first
    return da < db ? [a, b] : [b, a];
  }
  function streetChecked(h, seat) {
    for (var k = h.actions.length - 1; k >= 0; k--) {
      var a = h.actions[k];
      if (a.type === 'deal') return false;
      if (a.seat === seat && a.type === 'check') return true;
    }
    return false;
  }
  /* exploit lock for the solver: how much more (or less) than equilibrium this opponent folds to bets */
  function foldShift(world, bot, opp) {
    var w = CONFIG.noExploit ? 0 : bot.p.exploitWeight || 0;
    if (w <= 0) return 0;
    var st = world.stats, n = st.s[opp].facedBet;
    var conf = clamp(n / (n + (bot.p.adaptHands || 60) * 0.35), 0, 1);
    var dev = st.get(opp, 'foldVsBet') - M().PRIOR.foldVsBet;      // +: over-folds, -: calling station
    var shift = clamp(dev * 1.6, -0.45, 0.45) * conf * w;
    var pr = prof(world, opp);
    if (pr.tilt > 0) shift -= 0.18 * pr.tilt * Math.min(1, 1.5 * w + 0.3);  // tilted players call (and spew) more
    // image: right after we showed a bluff, observant players call lighter for a while
    var sb = store(world).lastShowBluff;
    if (sb && sb.seat === bot.seat && world.handNo - sb.hand < 15) shift -= 0.08;
    return shift;
  }
  function M() { return P.Model; }

  /* forceOwn: put the bot's real combo into the hand list even if the cut would drop it. Without it the solve
     depends only on public information (beliefs, stats, the bot's private seed), so it can also serve as this bot's
     observation of its own action; a forced solve is used for the decision only. */
  function solveFor(game, actor, iters, ms, lockFor, forceOwn, x2) {
    var st = game.state, h = st.hand, L = En.legal(st), two = hu(h);
    var hb = handBeliefs(game);
    if (!two || !hb.b) return null;
    var oi = oopIp(h, two), me = oi[0] === actor ? 0 : 1, opp = oi[1 - me];
    var ranges = [hb.b[oi[0]], hb.b[oi[1]]];
    if (!ranges[0] || !ranges[1]) return null;
    var must = [-1, -1];
    var hole = h.holes[actor];
    if (forceOwn) must[me] = C.comboIndex(hole[0], hole[1]);
    if (P.EliteDiag) { P.EliteDiag.kind = forceOwn ? 'decide-forced' : 'decide'; P.EliteDiag.combo = C.comboIndex(hole[0], hole[1]); } // dev diagnostics only
    var spec = {
      board: h.board.slice(), pot: L.pot, bets: [h.p[oi[0]].bet, h.p[oi[1]].bet], stacks: [st.seats[oi[0]].stack, st.seats[oi[1]].stack],
      toAct: me, lastRaise: h.lastRaise, raises: h.raises, checked: me === 1 && L.toCall === 0 && streetChecked(h, oi[0]),
      ranges: ranges, must: must, iters: iters, msBudget: ms, maxHands: CONFIG.maxHands, resid: CONFIG.resid, twin: !!CONFIG.twin, flopRunouts: CONFIG.flopRunouts,
      bb: st.bb, noRaise: !L.canRaise, rng: new P.RNG((game.botSeed ^ (h.id * 2654435761) ^ (h.actions.length * 97)) >>> 0),
      owner: game.seat // (M2 pondering, js/ai/compute.js: a pre-solved result is only ever handed to the bot that pondered it)
    };
    if (CONFIG.benchNoLead && h.street === 1 && me === 0 && L.toCall === 0 && !spec.checked && pfLastRaiser(h) === opp) spec.noRaise = true; // (experiment 4, bench only)
    if (lockFor && (!p2on() || P2.legacy)) spec.lock = { player: 1 - me, shift: foldShift(game.world(), lockFor, opp) }; // (p2.legacy: keep the global fold shift)
    var x3 = x2 && x2.p3;
    if (lockFor && x3 && x3.fq && spec.lock) spec.lock.fq = x3.fq;
    var rml = lockFor && rmOn() && rmCfg().use ? rmLock(game, opp, me === 0) : null; // (v3-exploit) response-model lock instead of the global fold shift
    if (rml) spec.lock = { player: 1 - me, shift: 0, mdl: rml };
    var pq = lockFor ? popPlan(game, opp) : null; // (ov-pop H4-lite: population fold offsets vs the human seat)
    if (pq) { spec.lock = spec.lock || { player: 1 - me, shift: 0 }; spec.lock.pq = pq; if (P.EliteDiag) P.EliteDiag.pop = (P.EliteDiag.pop || 0) + 1; } // Phase 3 per-spot fold-frequency targets (other nodes: the global shift)
    trimExcess(spec);
    var xp = x2 && x2.xp;
    if (xp && xp.sh) spec.lock = { player: 1 - me, shift: 0, sh: xp.sh }; // Phase 2 budgeted spot locks (exploit solve only)
    if (x2 && x2.br) spec.wantBR = 1 - me;   // one BR pass of the opponent (budget); the worker returns it with the result
    if (xp) spec.wantEV = true;
    if (x2 && x2.coach) { spec.wantEV = true; if (x2.coach.extraTo) spec.extraTo = x2.coach.extraTo; } // Learn-mode review only (coachSpot)
    spec.util = icmUtil(st, oi, spec.stacks, spec.pot) || undefined; // (v3-icm)
    setLeaf(SEARCH.leaf, spec, game);
    v3cHands(spec, 'dec');
    var own = SEARCH.ownSizes && SEARCH.ownSizes[h.street];
    ownMenu(spec, game, actor);
    if (own) spec.rootSizes = own;
    bbAggr(spec, game, actor, me, L);
    sbAggr(spec, game, actor, me, L);
    // safe re-solving: the opponent's last action was a bet/raise we observed; its whole prior range may "enter" (take that
    // action) or opt out at the value of its best in-tree alternative from the observation solve (Resolve gadget)
    var sf = hb.safe;
    if (sf && sf.idx === h.actions.length && sf.seat === opp && SEARCH.safe !== 'off' && (SEARCH.safe === 'all' || sf.off)) {
      var alt = new Float64Array(NC); for (var k = 0, add = spec.util ? P.Solver.utilAt(spec.util, 1 - me, sf.added) : sf.added; k < NC; k++) alt[k] = sf.alt[k] + add; // (v3-icm: the same shift in prize equity)
      if (CONFIG.bbGift > 0 && sf.gift && CONFIG.bbGiftSt.indexOf(h.street) >= 0 && bbDeepOpp(game, opp)) { // (turn-fix) Reach gadget
        var gcap = CONFIG.bbGiftCap * L.pot, gl = +CONFIG.bbGift;
        for (k = 0; k < NC; k++) if (sf.gift[k] > 0) alt[k] -= Math.min(gcap, gl * sf.gift[k]);
      }
      spec.ranges = me === 0 ? [ranges[0], sf.prior] : [sf.prior, ranges[1]];
      spec.gadget = { p: 1 - me, alt: alt };
      if (xp && xp.pg > 0 && xp.e) { spec.gadget.pg = xp.pg; spec.gadget.e = xp.e; } // Phase 2 confidence-weighted gadget
      else if (x3 && x3.pg > 0 && x3.e) { spec.gadget.pg = x3.pg; spec.gadget.e = x3.e; } // (Phase 3: the same gadget)
      else if (sf.psy) { spec.gadget.pg = Math.max(sf.psy.c, sf.rmP || 0); spec.gadget.e = sf.psy.e; } // (v3-psyche: how often its river bets are bluffs)
      else if (sf.rmE && lockFor && rmOn()) { spec.gadget.pg = sf.rmP; spec.gadget.e = sf.rmE; } // (v3-exploit)
      else if (CONFIG.bbTurnPg > 0 && sf.ltT && h.street === 2 && (bbDeepOpp(game, opp) || (CONFIG.turnPgSB && sbDeepOpp(game, opp)))) { // (ov-hu, v3-turnfix)
        var tpg = turnPg(game, opp, L.toCall / Math.max(1, L.pot - L.toCall));
        if (tpg > 0.02) { spec.gadget.pg = tpg; spec.gadget.e = sf.ltT; }
      }
      else if (CONFIG.bbGadPg > 0 && sf.lt && bbDeepOpp(game, opp)) { spec.gadget.pg = +CONFIG.bbGadPg; spec.gadget.e = sf.lt; } // (bb-belief)
    }
    v3Spec(spec, false);
    var sol;
    if (SEARCH.deepen && h.street === 1 && spec.leaf === 'eq' && L.toCall >= 0) {
      var B = game.bench || P.EliteBench, ms0 = spec.msBudget;
      spec.msBudget = 0;
      sol = P.Solver.search(spec, [{ iters: iters, frac: 0.35 }, { depth: 1, leaf: 'k4', chanceN: { 2: SEARCH.deepTurns }, sizesBy: { 2: { bet: [0.5, 1.0], raise: [3.0] } }, maxHands: SEARCH.deepHands,
        resid: Math.round(SEARCH.deepHands / 10), iters: B && B.iterCap ? Math.round(SEARCH.deepIters[1] * (B.capScale || 1)) : 100000, min: SEARCH.deepMin }]).run(B && B.iterCap ? 0 : ms0 * SEARCH.msMul);
    } else sol = v3Done(P.Solver.solve(spec), spec, false);
    sol.me = me; sol.seats = oi; sol.actionIndex = h.actions.length; sol.forced = !!forceOwn; sol.safe = !!spec.gadget;
    return sol;
  }

  /* map a real engine action to a root action of a solve (exact sizes are in the tree's root via extraTo) */
  function matchAction(sol, action, L) {
    var acts = sol.tree.root.acts, best = -1, bd = 1e18;
    for (var a = 0; a < acts.length; a++) {
      var A = acts[a], k = A.kind;
      if (action.type === 'fold') { if (k === 'fold') return a; continue; }
      if (action.type === 'check' || action.type === 'call') { if (k === 'check' || k === 'call') return a; continue; }
      if (k === 'fold' || k === 'check' || k === 'call') continue;
      var d = Math.abs(A.to - action.to);
      if (d < bd) { bd = d; best = a; }
    }
    return best;
  }

  /* ------------------------------------------------------------------ action-observation hooks (Game.apply) */
  /* game = the observing Elite bot's view. The actor may be an opponent or the observer itself (its own range as the
     table sees it). Either way the update comes from an observation solve over the actor's whole belief range, which
     never contains the actor's real cards: the observer's own decision solve (which forces its real combo in) is
     never reused here. */
  function preAct(game, action) {
    var st = game.state, h = st.hand;
    if (!h || h.done || h.street === 0) return null;
    var actor = h.toAct, two = hu(h);
    var hb = handBeliefs(game);
    if (!hb.b) return null;
    streetSnap(hb, h);
    var pend = { actor: actor, two: !!two, agg: action.type === 'raise' || action.type === 'bet' };
    if (two) {
      var L = En.legal(st), extra = action.type === 'raise' ? [matchedTo(st, h, actor, Math.min(action.to, L.maxTo))] : null, sol = null;
      // our own action: the unforced decision solve we just ran is already a public-information solve of this node
      var last = actor === game.seat ? store(game.world()).lastSolve : null;
      if (last && last.handId === h.id && last.actionIndex === h.actions.length && last.actor === actor && last.sol && !last.sol.forced) sol = last.sol;
      else sol = solveForExtra(game, actor, extra);
      if (sol) {
        var a = matchAction(sol, action, En.legal(st));
        if (a >= 0) pend.lik = actionLikelihood(sol, a, h.board);
        if (a >= 0 && CONFIG.sizeSmooth > 0 && actor !== game.seat && pend.agg && L.toCall === 0 && action.to - h.p[actor].bet <= CONFIG.sizeSmoothMax * L.pot) smoothSize(pend.lik, sol, h.board); // (v3-turnfix)
        if (a >= 0 && actor !== game.seat && action.type === 'raise' && SEARCH.safe !== 'off') pend.safe = safeInfo(sol, a, action, L, h, actor);
        if (a >= 0 && actor !== game.seat && rmOn() && !sol.empty) pend.rm = rmPre(game, sol, action, L, h, actor); // (v3-exploit)
        if (a >= 0 && actor !== game.seat && p2model() && !sol.empty) pend.p2 = p2Pre(game, sol, a, L, h, actor);
        if (a >= 0 && CONFIG.bbGift > 0 && !sol.empty && bbDeepOpp(game, actor)) pend.gift = giftOf(sol, a); // (turn-fix)
      }
    }
    var tw = game.tracker && game.tracker.w[actor];
    pend.trBefore = tw ? Float32Array.from(tw) : null;
    return pend;
  }
  /* v3-turnfix (CONFIG.sizeSmooth): share part of the size choice between hands. lik.agg (the size's frequency) is unchanged */
  function smoothSize(lik, sol, board) {
    var m = +CONFIG.sizeSmooth, ck = -1, k; sol.tree.root.acts.forEach(function (x, i) { if (x.kind === 'check') ck = i; });
    if (ck < 0) return;
    var c = actionLikelihood(sol, ck, board), sh = lik.agg / Math.max(1e-6, 1 - c.agg);
    for (k = 0; k < NC; k++) lik[k] = (1 - m) * lik[k] + m * Math.max(0, 1 - c[k]) * sh;
  }
  /* Likelihood of root action a for every combo of the actor's range. Never 0 just because a combo was not solved
     individually: tail combos take their residual bucket's strategy (solver H.map); anything still unmapped (a range
     too big without buckets) takes the strategy of the kept combo nearest in board strength, and combos the range
     gives no weight at all take the action's aggregate frequency over the solved range. */
  function actionLikelihood(sol, a, board) {
    var rr = sol.rootRangeStrategy(), Hh = rr.H, A = rr.A, st = rr.st, lik = new Float32Array(NC), map = Hh.map || Hh.pos, x, hh;
    var agg = 0, tw = 0;
    for (hh = 0; hh < Hh.n; hh++) { agg += Hh.w[hh] * st[hh * A + a]; tw += Hh.w[hh]; }
    agg = tw > 0 ? agg / tw : 1 / A;
    var str = null, byStr = null;
    for (x = 0; x < NC; x++) {
      var m = map[x];
      if (m >= 0) { lik[x] = st[m * A + a]; continue; }
      if (Hh.nRep || !sol.spec || !sol.spec.ranges || !(sol.spec.ranges[sol.tree.root.p][x] > 1e-6)) { lik[x] = agg; continue; }
      if (!byStr) { // nearest-strength kept combo
        str = P.Equity.comboStrengths(board).str;
        byStr = []; for (hh = 0; hh < Hh.n; hh++) byStr.push(hh);
        byStr.sort(function (p, q) { return str[Hh.combo[p]] - str[Hh.combo[q]]; });
      }
      var lo = 0, hi = byStr.length - 1, v = str[x];
      while (lo < hi) { var mid = (lo + hi) >> 1; if (str[Hh.combo[byStr[mid]]] < v) lo = mid + 1; else hi = mid; }
      if (lo > 0 && Math.abs(str[Hh.combo[byStr[lo - 1]]] - v) < Math.abs(str[Hh.combo[byStr[lo]]] - v)) lo--;
      lik[x] = byStr.length ? st[byStr[lo] * A + a] : agg;
    }
    lik.agg = agg; // the action's frequency over the solved range (leak-fold: the tremble of opponent updates)
    return lik;
  }
  /* safe re-solving data for an observed bet/raise (action index a of the observation solve): the actor's prior range,
     and per combo the value (chips relative to the actor's node, per unit of compatible mass) of its best other root
     action - what the hand was guaranteed without taking this one. off = the size is not one of the tree's sizes. */
  function safeInfo(sol, a, action, L, h, actor) {
    var ev = evOf(sol), R = sol.tree.root, Hh = sol.H[R.p], alt = new Float64Array(NC), k, x, best;
    var bestH = new Float64Array(Hh.n);
    for (x = 0; x < Hh.n; x++) { best = -1e18; for (k = 0; k < R.acts.length; k++) if (k !== a && ev[k][x] > best) best = ev[k][x]; bestH[x] = best; }
    for (k = 0; k < NC; k++) alt[k] = Hh.map[k] >= 0 ? bestH[Hh.map[k]] : 0;
    var sp = {}, q; for (q in sol.spec) sp[q] = sol.spec[q];
    sp.extraTo = null; sp.leaf = 'eq';
    var tos = P.Solver.buildTree(sp).root.acts.filter(function (A) { return A.kind !== 'fold' && A.kind !== 'check' && A.kind !== 'call'; }).map(function (A) { return A.to; });
    var to = Math.min(action.to, L.maxTo), dmin = 1e18, SP = sol.spec;
    if (CONFIG.bhExcess && SP) to = Math.min(to, Math.max(SP.bets[1 - R.p] + SP.stacks[1 - R.p], L.currentBet)); // (as matchedTo: chips that can be called)
    tos.forEach(function (t) { dmin = Math.min(dmin, Math.abs(t - to)); });
    return { seat: actor, prior: null, alt: alt, added: to - h.p[actor].bet, off: dmin > SEARCH.safeTol * L.pot, dist: dmin / Math.max(1, L.pot) };
  }
  /* turn-fix: per combo, chips the actor gave up by taking root action a instead of its best root action (>= 0) */
  function giftOf(sol, a) {
    var ev = evOf(sol), R = sol.tree.root, Hh = sol.H[R.p], g = new Float64Array(NC), k, x;
    var gh = new Float64Array(Hh.n);
    for (x = 0; x < Hh.n; x++) { var best = -1e18; for (k = 0; k < R.acts.length; k++) if (ev[k][x] > best) best = ev[k][x]; gh[x] = Math.max(0, best - ev[a][x]); }
    for (k = 0; k < NC; k++) g[k] = Hh.map[k] >= 0 ? gh[Hh.map[k]] : 0;
    return g;
  }
  /* (v3-bughunt, CONFIG.bhExcess) heads-up: the part of a bet the other player cannot match is returned (rules engine:
     returnUncalled), so it is neither in the pot nor at risk: moved from the bet back to the bettor's stack in a solve's spec */
  function trimExcess(spec) {
    if (!CONFIG.bhExcess) return;
    for (var q = 0; q < 2; q++) {
      var x = spec.bets[q] - (spec.bets[1 - q] + spec.stacks[1 - q]);
      if (x > 0) { spec.bets[q] -= x; spec.stacks[q] += x; spec.pot -= x; }
    }
  }
  /* the same for a raise-to of `actor`: at most what the other player of a heads-up pot can have in front */
  function matchedTo(st, h, actor, to) {
    var two = CONFIG.bhExcess && hu(h); if (!two) return to;
    var o = two[0] === actor ? two[1] : two[0];
    return Math.min(to, Math.max(st.seats[o].stack + h.p[o].bet, h.currentBet));
  }
  function solveForExtra(game, actor, extra) {
    var st = game.state, h = st.hand, L = En.legal(st), two = hu(h), hb = handBeliefs(game);
    if (!two || !hb.b) return null;
    var oi = oopIp(h, two), me = oi[0] === actor ? 0 : 1;
    if (P.EliteDiag) P.EliteDiag.kind = 'obs';
    var spec = {
      board: h.board.slice(), pot: L.pot, bets: [h.p[oi[0]].bet, h.p[oi[1]].bet], stacks: [st.seats[oi[0]].stack, st.seats[oi[1]].stack],
      toAct: me, lastRaise: h.lastRaise, raises: h.raises, checked: me === 1 && L.toCall === 0 && streetChecked(h, oi[0]),
      ranges: [hb.b[oi[0]], hb.b[oi[1]]], iters: budget(game, 'obs', h.street).iters, msBudget: budget(game, 'obs', h.street).ms,
      maxHands: Math.round(CONFIG.maxHands * CONFIG.obsHandsFrac), resid: CONFIG.resid, twin: !!CONFIG.twin, flopRunouts: CONFIG.flopRunouts, bb: st.bb, noRaise: !L.canRaise, extraTo: extra, owner: game.seat,
      rng: new P.RNG((game.botSeed ^ (h.id * 2246822519) ^ (h.actions.length * 31)) >>> 0)
    };
    trimExcess(spec);
    spec.util = icmUtil(st, oi, spec.stacks, spec.pot) || undefined; // (v3-icm)
    setLeaf(SEARCH.obsLeaf, spec, game);
    v3cHands(spec, 'obs');
    ownMenu(spec, game, actor);
    bbAggr(spec, game, actor, me, L);
    v3Spec(spec, true);
    return v3Done(P.Solver.solve(spec), spec, true);
  }
  function scale(game) { return Math.max(0.15, Math.min(1, game.trialScale || 1)); }
  /* iterations and wall-clock budget of a solve: kind 'decide' | 'obs', street 1..3 */
  function budget(game, kind, street, frac) {
    var B = game.bench || P.EliteBench, f = frac || 1;
    if (B && B.iterCap) {
      var caps = B.iterCap === true ? SEARCH.iterCap : B.iterCap, c = caps[kind] && caps[kind][street];
      var cm = (CONFIG.capMul || 1) * (kind !== 'obs' ? CONFIG.capMulDec || 1 : 1);
      return { iters: Math.max(1, Math.round((c || SEARCH.iterCap[kind][street]) * f * (B.capScale || 1) * cm)), ms: 0 };
    }
    var sc = scale(game);
    if (kind === 'decide3') return { iters: Math.round(CONFIG.iters * 2 * sc * f), ms: CONFIG.msBudget * SEARCH.threeMsMul * sc * f };
    var mm = (kind === 'obs' ? SEARCH.obsLeaf : SEARCH.leaf) === 'k4' ? SEARCH.msMul : 1;
    return kind === 'obs' ? { iters: Math.round(CONFIG.obsIters * sc * f), ms: CONFIG.obsMsBudget * mm * sc * f } : { iters: Math.round(CONFIG.iters * sc * f), ms: CONFIG.msBudget * mm * sc * f };
  }

  function postAct(game, pend) {
    if (!pend) return;
    var hb = handBeliefs(game), s = pend.actor, h = game.state.hand;
    if (!hb.b || !hb.b[s]) return;
    hb.safe = null;
    if (pend.safe && !h.p[s].folded) { pend.safe.prior = Float32Array.from(hb.b[s]); pend.safe.idx = h.actions.length; hb.safe = pend.safe; if (pend.p2) pend.safe.nd = pend.p2.nd; } // prior = belief before this action
    if (pend.safe && hb.gift && hb.gift[s]) pend.safe.gift = Float64Array.from(hb.gift[s]); // (turn-fix) gifts before this action
    if (pend.gift) { if (!hb.gift) hb.gift = {}; var G0 = hb.gift[s] || (hb.gift[s] = new Float64Array(NC)); for (var kg = 0; kg < NC; kg++) G0[kg] += pend.gift[kg]; }
    if (pend.p2 && pend.lik) p2Post(game, hb, pend); // Phase 2 model (needs the range before the update)
    if (h.p[s].folded) { hb.b[s] = null; return; }
    var w = hb.b[s], trA = game.tracker && game.tracker.w[s], k;
    var alpha = s === game.seat || (p2on() && !P2.hud) ? 0 : exploitAlpha(game.world(), s, 0.4); // Phase 2: the node model replaces the HUD blend (unless p2.hud)
    if (pend.rm && rmCfg().nohud) alpha = 0; // (v3-exploit: the response model replaces the HUD blend)
    // tracker likelihood = how the HUD-stat model thinks this player's hands take this action
    var trLik = null;
    if (pend.trBefore && trA) {
      trLik = new Float32Array(NC);
      for (k = 0; k < NC; k++) trLik[k] = pend.trBefore[k] > 1e-9 ? trA[k] / pend.trBefore[k] : 0;
      normMax(trLik);
    }
    if (pend.lik && pend.p2 && pend.p2.mix3 && p3on()) { // Phase 3: the model likelihood, HUD-tracker blend kept (scaled by hudK)
      var M3 = pend.p2.mix3, a3 = alpha * (1 - P3.hudK * pend.p2.c3);
      for (k = 0; k < NC; k++) w[k] *= (1 - a3) * M3[k] + a3 * (trLik ? trLik[k] : M3[k]);
    } else if (pend.lik && pend.p2 && pend.p2.mix) { var MX = pend.p2.mix; for (k = 0; k < NC; k++) w[k] *= (1 - alpha) * MX[k] + alpha * (trLik ? trLik[k] : MX[k]); }
    else if (pend.lik) {
      // leak-fold: an opponent's observed action is explained by the observation solve's strategy with probability
      // 1 - likTremble and by its hand-independent frequency (lik.agg) otherwise, so a hand the solve says almost
      // never takes the action is down-weighted, not removed (research/elite-diagnosis.md "Over-folding": vs a real
      // GTO opponent the solve gave its actual hand < 2% of the action in a third of the spots)
      var eps = s === game.seat ? 0 : CONFIG.likTremble || 0, ag = pend.lik.agg || 0;
      var rmq = pend.rm && rmCfg().lik ? pend.rm : null;
      var tau = 1, lv = null; // bb-belief (CONFIG.bbLikTemper): tempered likelihood of the in-position bettor's bet/raise
      if (pend.agg && (CONFIG.bbLikTemper !== 1 || CONFIG.bbLikTremble > 0 || CONFIG.bbGadPg > 0) && bbDeepOpp(game, s)) { tau = +CONFIG.bbLikTemper; eps = CONFIG.bbLikTremble > 0 ? +CONFIG.bbLikTremble : eps; lv = new Float32Array(NC); }
      else if (!pend.agg && CONFIG.bbLikPassive !== 1 && bbDeepOpp(game, s)) { tau = +CONFIG.bbLikPassive; lv = new Float32Array(NC); }
      var lgT = pend.agg && CONFIG.bbTurnPg > 0 && game.state.hand.street === 2 && (bbDeepOpp(game, s) || (CONFIG.turnPgSB && sbDeepOpp(game, s))) ? new Float32Array(NC) : null, tauT = +CONFIG.bbTurnTau; // (ov-hu)
      for (k = 0; k < NC; k++) {
        var le = eps > 0 ? (1 - eps) * pend.lik[k] + eps * ag : pend.lik[k], lt;
        if (lgT) lgT[k] = tauT === 1 ? le : Math.pow(Math.max(le, 0), tauT);
        if (lv) { le = tau === 1 ? le : Math.pow(Math.max(le, 0), tau); lv[k] = le; }
        lt = trLik ? trLik[k] : le;
        if (rmq) le = (1 - rmq.c) * le + rmq.c * rmq.l[k]; // (v3-exploit)
        w[k] *= (1 - alpha) * le + alpha * lt;
      }
      if (lv && hb.safe && hb.safe === pend.safe) hb.safe.lt = normMax(lv); // the gadget's entering model (bbGadPg)
      if (lgT && CONFIG.turnAdapt && !hb.tbet) { // (v3-turnfix) kept for turnEvidence: the first turn bet, belief before it and the plain likelihood
        var tb = hb.tbet = { seat: s, board: h.board.slice(), w: new Float32Array(NC), lik: new Float32Array(NC) };
        for (k = 0; k < NC; k++) { tb.lik[k] = Math.max(1e-4, (1 - eps) * pend.lik[k] + eps * ag); tb.w[k] = pend.safe && pend.safe.prior ? pend.safe.prior[k] : 1; }
      }
      if (lgT && hb.safe && hb.safe === pend.safe) hb.safe.ltT = normMax(lgT); // (ov-hu) the turn gadget's entering model (bbTurnPg)
    } else if (trLik) for (k = 0; k < NC; k++) w[k] *= trLik[k];
    if (pend.agg && s !== game.seat) { // (v3-psyche) how honest this player's river bets have been: the belief, and the safe re-solve's entering model
      var pt = psyRiver(game, s, h.actions.length - 1, w, pend.rm ? clamp(pend.rm.c / rmCfg().likMax, 0, 1) : 0);
      if (pt) {
        for (k = 0; k < NC; k++) w[k] *= pt.f[k];
        if (hb.safe && hb.safe === pend.safe) { var ep = new Float32Array(NC), p0 = hb.safe.prior; for (k = 0; k < NC; k++) ep[k] = p0[k] > 0 ? w[k] / p0[k] : 0; hb.safe.psy = { c: pt.c, e: normMax(ep) }; } // rm's reading is in w
      }
    }
    normMax(w); floorU(w, CONFIG.uniformFloor * 0.5);
    if (pend.rm) { // (v3-exploit) the gadget's entering model for a bet, and the score of the model's prediction
      var gd = +rmCfg().gad || 0;
      if (gd > 0 && pend.rm.agg && hb.safe && hb.safe === pend.safe) { hb.safe.rmE = normMax(Float32Array.from(pend.rm.l)); hb.safe.rmP = clamp(gd * pend.rm.pc, 0, 0.95); }
      P.RespModel.score(pend.rm.rm, pend.rm.facing, pend.rm.pm, pend.rm.pe);
    }
  }

  /* ------------------------------------------------------------------ decision */
  function v3Drop(probs) { // (v3-solver, CONFIG.v3Thresh)
    var th = +CONFIG.v3Thresh || 0, t = 0;
    if (!(th > 0)) return probs;
    var out = probs.map(function (p) { p = p >= th ? p : 0; t += p; return p; });
    return t > 0 ? out.map(function (p) { return p / t; }) : probs;
  }
  function sample(probs, rng) {
    var u = rng.next(), k;
    for (k = 0; k < probs.length; k++) { u -= probs[k]; if (u <= 0) return k; }
    return probs.length - 1;
  }
  function rnd5(x) { return Math.max(5, Math.round(x / 5) * 5); }
  function legalTo(L, to) {
    to = Math.round(to);
    if (to < L.minTo) to = L.minTo;
    if (to >= 0.9 * L.maxTo) to = L.maxTo;
    return Math.min(to, L.maxTo);
  }

  function preflopDecide(bot, game, rng, notes) {
    var st = game.state, h = st.hand, L = En.legal(st), seat = bot.seat, bb = st.bb;
    var hole = h.holes[seat], cls = C.classOf(hole[0], hole[1]), ante = st.ante > 0;
    var effBB = effStack(st, seat) / bb;
    var icp = icmPre(bot, game, cls, L, effBB, rng, notes); // (v3-icm) tournaments: this hand's own equilibrium, real stacks and prize equity
    if (icp) return icp;
    var toks = pfHistory(st);
    var rsY = rsOn() && L.toCall < L.stack && !lastAggAllIn(h) ? rsWhy(st, toks, toks ? toks.length : 0, seat, ante) : null; // (v3-preflop)
    if (rsY) { var rsD = rsDecide(bot, game, rng, notes, L, cls, ante, rsY); if (rsD) return rsD; }
    if (!toks) { tag('pre:fallback:extra-seat-entered'); return null; } // too many early entrants to map onto the chart
    // a spare early seat (more dealt in than the chart has seats), first in: reads engine (fallback)
    var early = toks.spare > 0 && !toks.entered && seat !== h.sbSeat && seat !== h.bbSeat;
    if (early && !(CONFIG.bhEarlySeat && !toks.length)) { notes.push('early seat outside the ' + toks.K + '-max chart'); tag('pre:fallback:early-seat'); return null; }
    var facingAllIn = L.toCall > 0 && (L.toCall >= L.stack || !L.canRaise && othersAllIn(h, seat));
    if (facingAllIn || lastAggAllIn(h)) {
      var tny = tinyOn() ? tinyAllInCall(bot, game, toks, cls, effBB, notes) : null;
      if (tny) { tag('pre:allin-tiny'); return tny; }
      if (CONFIG.bhJamDepth) effBB = Math.min(effBB, jamDepth(st, h, seat)); // (v3-bughunt)
      // (v3-preflop) after a cold call with someone still to act the chart's node is sampling noise (HJ called a jam over its open and a call with T9s 86%)
      if (rsOn() && !st.tour && rsBehind(h, seat) && toks.some(function (t) { return t.t === 'c' && !t.limp && t.seat !== seat; })) { var rsC = rsDecide(bot, game, rng, notes, L, cls, ante, 'all-in after a call, players behind'); if (rsC) return rsC; }
      var cco = CONFIG.pfJamChart !== false ? chartCallOff(bot, game, toks, cls, effBB, ante, notes) : null;
      if (cco) { tag('pre:allin-chart'); return cco; }
      // (v3-preflop) an all-in the chart does not have, with someone still to act behind: the solve prices what they can do too
      // (allInCall counts their chips as dead money). Chip EV only, so tournaments keep allInCall's bubble factor.
      if (rsOn() && !st.tour && rsBehind(h, seat)) { var rsJ = rsDecide(bot, game, rng, notes, L, cls, ante, 'all-in, players behind'); if (rsJ) return rsJ; }
      var aic = allInCall(bot, game, cls, notes) || null; tag(aic ? 'pre:allin-call' : 'pre:fallback:allin-noranges'); return aic;
    }
    var pr = pfStrategyAt(st, toks, toks.length, cls, effBB, ante);
    if (early && pr && R.PLAY.pct[cls] > R.openPct(seatsBehind(h, seat), effBB)) pr = { f: 1, c: 0, r: 0, a: 0 }; // (v3-bughunt, bhEarlySeat)
    var xc = CONFIG.bhCallers && (!pr || noOvercall(h, seat, toks, effBB, ante)) ? extraCallers(game, seat, toks, cls, effBB, ante, L, pr) : null; if (xc) { pr = xc.pr; notes.push(xc.note); tag('pre:chart:callers'); } // (v3-bughunt)
    if (pr && CONFIG.bhNoRaise && !L.canRaise) { pr.c = (pr.c || 0) + (pr.r || 0) + (pr.a || 0); pr.r = 0; pr.a = 0; } // (v3-bughunt)
    var limpers = toks.filter(function (t) { return t.limp; }).length;
    if (!pr && seat === h.bbSeat && L.toCall === 0 && limpers) { pr = (chart(ante, effBB, bbVsLimpKey(toks.K), toks.K) || { probs: function () { return null; } }).probs(cls); tag('pre:chart:bb-vs-limp'); }
    if (!pr) { tag('pre:fallback:off-tree'); return null; } // off the solved tree (odd lines): caller falls back to the reads engine
    if (CONFIG.limpBB > 0 && seat === h.bbSeat && h.raises === 0 && limpers >= CONFIG.limpBB) { tag('pre:fallback:limped-bb'); return null; } // (overnight ov-multi, CONFIG.limpBB)
    var tightL = seat === h.bbSeat ? CONFIG.limpBBTight : seat === h.sbSeat ? CONFIG.limpSBTight : 0;
    if (tightL > 0 && h.raises === 0 && limpers > 0) { // (overnight ov-multi, CONFIG.limpBBTight / limpSBTight)
      var nOpp = 0; for (var q0 = 0; q0 < h.p.length; q0++) if (q0 !== seat && h.p[q0].inHand && !h.p[q0].folded) nOpp++;
      if (R.PLAY.pct[cls] > tightL / Math.max(1, nOpp)) { pr.c = (pr.c || 0) + (pr.r || 0) + (pr.a || 0); pr.r = 0; pr.a = 0; }
    }
    if (limpers && L.toCall > 0 && h.raises === 0 && !(CONFIG.sbOverLimp && seat === h.sbSeat)) { pr.f += pr.c; pr.c = 0; } // never over-limp (CONFIG.sbOverLimp: the SB keeps its chart completes)
    if (limpers) notes.push(limpers + ' limper' + (limpers > 1 ? 's' : '') + ' treated as dead money');
    // archetype lean (small): pressure players widen raises a touch, balanced by keeping value hands
    var lean = bot.p.aggTilt || 0;
    if (lean) { pr.r *= 1 + lean; pr.a *= 1 + lean * 0.5; }
    var mods = gearMods(bot);
    pr.r *= mods.aggr; pr.a *= mods.aggr;
    var keys = ['f', 'c', 'r', 'a'].filter(function (t) {
      if (t === 'f') return L.toCall > 0;
      if (t === 'r' || t === 'a') return L.canRaise;
      return true;
    });
    if (xc) { /* off the tree: nothing to exploit against */ } else if (pfxOn()) pfxExploit(bot, game, toks, cls, effBB, ante, pr, keys, notes); // Phase 2: exact EVs vs the per-node model
    else exploitPreflop(bot, game, pr, notes);
    if (CONFIG.sbV5F > 0 && L.toCall > 0 && sbDeep(game)) sbV5(st, h, seat, L, cls, pr, notes);
    var tot = 0; keys.forEach(function (t) { tot += pr[t] || 0; });
    if (tot <= 0) { tag('pre:fallback:no-legal-mass'); return null; }
    if (!curPath) tag(limpers ? 'pre:chart:limpers' : 'pre:chart');
    if (P.EliteDiag) { P.EliteDiag.pfK = toks.K; P.EliteDiag.pfMapped = toks.mapped; }
    var probs = keys.map(function (t) { return (pr[t] || 0) / tot; });
    var t = keys[sample(probs, rng)];
    notes.push(chartLabel(xc ? xc.toks : toks, effBB, ante));
    var out = { probs: {}, cls: t };
    keys.forEach(function (k, i) { out.probs[k === 'f' ? 'fold' : k === 'c' ? (L.toCall > 0 ? 'call' : 'check') : k === 'r' ? 'raise' : 'allin'] = probs[i]; });
    if (t === 'f') out.action = { type: 'fold' };
    else if (t === 'c') out.action = { type: L.toCall > 0 ? 'call' : 'check' };
    else if (t === 'a') out.action = { type: 'raise', to: L.maxTo };
    else {
      var rTo = raiseSize(st, h, seat, xc ? xc.toks : toks, effBB, ante, game, bot);
      if (h.raises === 0 && !limpers && !xc && toks.K > 2 && effBB >= 12) rTo += openStyle(bot, game, h) * bb;
      out.action = { type: 'raise', to: legalTo(L, rTo) };
    }
    return out;
  }
  /* (v3-bughunt, bhMwEq) all-in equity of a class against 2+ class ranges: log-linear in the product of its heads-up equity ratios */
  var MWC = [[-0.070, 0.506, -0.115, -0.043, 0.945], [-0.017, 0.313, -0.129, -0.051, 1.491], [0.044, 0.257, -0.231, -0.090, 1.551],
    [0.061, 0.184, -0.232, -0.096, 1.535], [0.195, 0.184, -0.258, -0.088, 1.353]], MWB = [0, 1, 0.78, 0.62, 0.5];
  var mwOld = R.multiwayEq;
  function mwEq(cls, ranges) {
    var n = ranges.length, i, lp = 0, e1 = R.EQ1[cls], e3 = R.EQ3[cls];
    if (!CONFIG.bhMwEq || n < 2) return mwOld(cls, ranges);
    for (i = 0; i < n; i++) lp += Math.log(Math.max(1e-3, R.eqVsClassWeights(cls, ranges[i]) / e1));
    var k = Math.min(n, 6) - 2, c = MWC[k], b = (k === 0 ? 1.02 * Math.sqrt(e1 * e3) : e3 * MWB[k]) * Math.pow(0.82, Math.max(0, n - 6));
    return clamp(b * Math.exp(c[0] + lp * (c[1] + (C.CLASS_PAIR[cls] ? c[2] : 0) + (C.CLASS_SUITED[cls] ? c[3] : 0) + c[4] * (e1 - 0.5))), 0.005, 0.99);
  }
  /* (v3-bughunt) helpers of bhEarlySeat / bhCallers / bhJamCallers */
  function seatsBehind(h, seat) { var o = seatOrder(h); return Math.max(1, o.length - 1 - o.indexOf(seat)); }
  function noCallNode(toks, effBB, ante) { // the chart knows this line but has no call in it (its cap on players per pot)
    var n = chart(ante, effBB, key(toks, toks.length), toks.K, toks.oz);
    return !!n && !n.near.acts.some(function (a) { return a.t !== 'f'; });
  }
  function noOvercall(h, seat, toks, effBB, ante) { // on the chart behind a raise and a cold call, where the tree only lets us raise or fold
    var n = chart(ante, effBB, key(toks, toks.length), toks.K, toks.oz), m = 0, i;
    if (!n || h.raises < 1 || n.near.acts.some(function (a) { return a.t === 'c'; })) return false;
    for (i = 0; i < h.p.length; i++) if (i !== seat && h.p[i].inHand && !h.p[i].folded && h.p[i].bet >= h.currentBet) m++;
    return m >= 2;
  }
  function extraCallers(game, seat, toks, cls, effBB, ante, L, on) { // on: the chart's strategy when the line itself is on it
    var st = game.state, h = st.hand, bb = st.bb, t2 = toks.slice(), i, j, c = on || null, drop = 0;
    ['K', 'spare', 'entered', 'mapped', 'oz'].forEach(function (k) { t2[k] = toks[k]; });
    if (!(L.toCall > 0) || h.raises < 1) return null;
    var pct = R.PLAY.pct[cls], own = pct <= (h.raises > 2 ? 0.015 : 0.03) ? { f: 0, c: 0, r: 1, a: 0 } : { f: 1, c: 0, r: 0, a: 0 }; // a line no chart has (a limp-re-raise, ...): only the top raises
    while (!c) { // the latest cold call becomes a fold (as open-limpers do), until the line is on the chart
      for (i = t2.length - 1; i >= 0 && !(t2[i].t === 'c' && t2[i].seat !== seat && t2[i].seat >= 0); i--);
      if (i < 0) { c = own; break; }
      var s = t2[i].seat, o = {}, later = [];
      for (j = i + 1; j < t2.length; j++) if (t2[j].seat === s) { if (t2[j].t !== 'f') c = own; later.push(j); }
      if (c) break;
      for (j in t2[i]) o[j] = t2[i][j]; o.t = 'f'; t2[i] = o;
      while (later.length) t2.splice(later.pop(), 1); // its real fold: already out
      drop++; c = pfStrategyAt(st, t2, t2.length, cls, effBB, ante);
    }
    var ranges = [], cut = on || pct <= 0.05 ? 1 : 0.5, r = (c.r || 0) * cut, a = (c.a || 0) * cut, tot = (c.f || 0) + (c.c || 0) + (c.r || 0) + (c.a || 0);
    if (!(tot > 0)) return null;
    for (i = 0; i < h.p.length; i++) {
      if (i === seat || !h.p[i].inHand || h.p[i].folded || h.p[i].bet < h.currentBet && !h.p[i].allIn) continue;
      ranges.push(pfRangeOf(st, i, effStackStart(st, i) / bb, ante) || R.topOf(R.uniform169(), h.raises > 1 ? 0.08 : 0.2, false));
    }
    var call = Math.min(L.toCall, L.stack), fin = h.p[seat].total + call, win = 0;
    for (i = 0; i < h.p.length; i++) if (h.p[i].inHand) win += i === seat ? fin : Math.min(h.p[i].total, fin);
    var ip = seat !== h.sbSeat && seat !== h.bbSeat, real = (ip ? 0.88 : 0.76) * (C.CLASS_PAIR[cls] || C.CLASS_SUITED[cls] ? 1 : 0.9);
    var eq = mwEq(cls, ranges), left = Math.max(0, effStack(st, seat) - h.p[seat].bet - call), imp = (C.CLASS_PAIR[cls] ? 0.1 : C.CLASS_SUITED[cls] ? 0.04 : 0) * Math.min(0.3 * left, win); // implied odds of a set / flush
    var ev = (real * eq * win - call + imp) / bb, pc = 1 / (1 + Math.exp(-ev / clamp(0.1 * call / bb, 0.08, 0.35)));
    pc = Math.max(pc, (c.c || 0) / tot); r /= tot; a /= tot;
    var o2 = Math.max(0, 1 - r - a); return { pr: { f: o2 * (1 - pc), c: o2 * pc, r: r, a: a }, toks: t2, note: (on ? 'no overcall on the chart' : c === own ? 'off every chart' : drop + ' surplus caller' + (drop > 1 ? 's' : '') + ' as dead money') + ', call EV ' + ev.toFixed(2) + 'bb (eq ' + Math.round(100 * eq) + '%)' };
  }
  function rsBehind(h, seat) { for (var i = 0; i < h.p.length; i++) if (i !== seat && h.p[i].inHand && !h.p[i].folded && !h.p[i].allIn && h.p[i].bet < h.currentBet) return true; return false; }
  function rsDecide(bot, game, rng, notes, L, cls, ante, why) { // (v3-preflop) a decision from the on-the-fly solve
    var st = game.state, so = rsAt(st, null, -1, ante);
    if (!so) return null;
    var o = so.probs(cls), ks = ['f', 'c', 'r', 'a'].filter(function (t) { return t === 'f' ? L.toCall > 0 : t === 'c' ? true : L.canRaise; }), tot = 0, aggr = gearMods(bot).aggr;
    o.r *= aggr * (1 + (bot.p.aggTilt || 0)); o.a *= aggr * (1 + 0.5 * (bot.p.aggTilt || 0));
    ks.forEach(function (t) { tot += o[t] || 0; });
    if (!(tot > 0)) return null;
    var probs = ks.map(function (t) { return (o[t] || 0) / tot; }), t = ks[sample(probs, rng)], out = { probs: {}, cls: t };
    ks.forEach(function (k, i) { out.probs[k === 'f' ? 'fold' : k === 'c' ? (L.toCall > 0 ? 'call' : 'check') : k === 'r' ? 'raise' : 'allin'] = probs[i]; });
    out.action = t === 'f' ? { type: 'fold' } : t === 'c' ? { type: L.toCall > 0 ? 'call' : 'check' } : { type: 'raise', to: t === 'a' ? L.maxTo : legalTo(L, so.to * st.bb) };
    tag('pre:solve:' + why.replace(/,? /g, '-'));
    notes.push('solved preflop on the fly (' + why + '): ' + so.spec.p.length + ' players, ' + so.sol.nodes + ' nodes, ' + so.sol.iters + ' it');
    return out;
  }
  function sbV5(st, h, seat, L, cls, pr, notes) {
    var mine = 0, after = 0, i, a;
    for (i = 0; i < h.actions.length; i++) { a = h.actions[i]; if (a.street !== 0 || !(a.type === 'raise' || a.type === 'bet')) continue; if (a.seat === seat) { mine++; after = 0; } else after++; }
    if (!(mine >= 1 && after >= 1)) return;
    var nr = 0; for (i = 0; i < h.actions.length; i++) { a = h.actions[i]; if (a.street === 0 && (a.type === 'raise' || a.type === 'bet')) nr++; }
    if (nr < 3) return;
    var eq = R.eqVsClassWeights(cls, R.topOf(R.uniform169(), CONFIG.sbV5F, true));
    var call = Math.min(L.toCall, L.stack), fin = L.pot + call, ev = (eq * CONFIG.sbV5Real * fin - call) / st.bb;
    var pc = 1 / (1 + Math.exp(-ev / CONFIG.sbV5T));
    var tot = (pr.f || 0) + (pr.c || 0) + (pr.r || 0) + (pr.a || 0); if (!(tot > 0)) return;
    var keep = ((pr.r || 0) + (pr.a || 0)) / tot, want = pc * (1 - keep) * tot;
    if ((pr.c || 0) < want) { var d = want - (pr.c || 0); pr.c = want; pr.f = Math.max(0, (pr.f || 0) - d); notes.push('sbV5 eq ' + eq.toFixed(2) + ' ev ' + ev.toFixed(1) + 'bb call>=' + Math.round(pc * 100) + '%'); }
  }
  /* M0 fixes: the chart actually used (before, the label showed the effective stack: "chart 200bb" for the 100bb chart) */
  function chartLabel(toks, effBB, ante) {
    var K = toks.K || 5, ch = chart(ante, effBB, key(toks, toks.length), K, toks.oz), name = K === 2 ? 'HU ' : K !== 5 ? K + '-max ' : '';
    if (!ch) return 'chart ' + name + '(' + Math.round(effBB) + 'bb deep)';
    var d = ch.lo === ch.hi ? ch.lo + 'bb' : ch.lo + '/' + ch.hi + 'bb';
    return 'chart ' + name + d + (ch.lo === ch.hi && Math.abs(effBB - ch.lo) > 0.05 * ch.lo ? ' (' + Math.round(effBB) + 'bb deep)' : '');
  }
  /* (v3-bughunt, CONFIG.bhJamDepth) facing an all-in: the depth at stake in bb = the bet, or Elite's whole stack if smaller */
  function jamDepth(st, h, seat) { return Math.max(1, Math.min(h.currentBet, st.seats[seat].stack + h.p[seat].bet) / st.bb); }
  function othersAllIn(h, seat) { for (var i = 0; i < h.p.length; i++) if (i !== seat && h.p[i].inHand && !h.p[i].folded && !h.p[i].allIn) return false; return true; }
  function lastAggAllIn(h) {
    for (var k = h.actions.length - 1; k >= 0; k--) { var a = h.actions[k]; if (a.street !== 0) return false; if (a.type === 'raise' || a.type === 'bet') return !!a.allIn; }
    return false;
  }
  /* Preflop exploitation: how much do the observed tendencies of the players involved change each action's EV?
     Delta = EV(observed stats) - EV(population priors) from the regular EV model; using the difference cancels the
     model's own biases, so against a "typical" player the chart is left alone. Tilt = exp(gamma * delta / bb). */
  function exploitPreflop(bot, game, pr, notes) {
    var w = CONFIG.noExploit ? 0 : bot.p.exploitWeight || 0; // (noExploit: bench knob, now also covers preflop)
    if (w <= 0.01 || !P.Brain.optionEVs) return;
    var st = game.state, h = st.hand, W = game.world(), n = 0, k = 0;
    for (var s = 0; s < h.p.length; s++) if (s !== bot.seat && h.p[s].inHand && !h.p[s].folded) { n += W.stats.sample(s); k++; }
    if (!k) return;
    var conf = (n / k) / (n / k + (bot.p.adaptHands || 60));
    var gamma = (+(P.Elite && P.Elite.CONFIG.gamma) || 1.4) * w * conf;
    if (gamma < 0.02) return;
    var rng = new P.RNG((game.botSeed ^ (h.id * 7919) ^ bot.seat) >>> 0);
    var A = P.Brain.optionEVs(bot, st, W, rng, 1), B = P.Brain.optionEVs(bot, st, W, new P.RNG((game.botSeed ^ (h.id * 7919) ^ bot.seat) >>> 0), 0);
    function best(opts) {
      var o = {};
      opts.forEach(function (x) { var t = x.cls === 'fold' ? 'f' : (x.cls === 'call' || x.cls === 'check') ? 'c' : x.jam ? 'a' : 'r'; if (o[t] === undefined || x.ev > o[t]) o[t] = x.ev; });
      return o;
    }
    var ea = best(A.opts), eb = best(B.opts), bb = st.bb, moved = 0;
    ['f', 'c', 'r', 'a'].forEach(function (t) {
      if (ea[t] === undefined || eb[t] === undefined || !(pr[t] > 0)) return;
      var d = clamp((ea[t] - eb[t]) / bb, -6, 6);
      var f = Math.exp(gamma * d);
      pr[t] *= f; moved = Math.max(moved, Math.abs(d));
    });
    // a little probability for an action the chart never takes, if the read makes it clearly better
    ['r', 'a'].forEach(function (t) {
      if (pr[t] > 0 || ea[t] === undefined || eb[t] === undefined) return;
      var d = (ea[t] - eb[t]) / bb - 1.5;
      if (d > 0) pr[t] = Math.min(0.5, 0.04 * gamma * d);
    });
    if (moved > 1) notes.push('exploit tilt ' + gamma.toFixed(2));
  }

  /* the tree's raise size, applied to the real situation */
  /* Opening size as a personal habit (Claude match reports: "every open is 2.1, from every seat, every time"). It depends on who opens
     and on the hand number, never on the cards, so it tells an opponent nothing. Tables of 3+, first in, chart opens only. */
  function openStyle(bot, game, h) {
    var S = CONFIG.openStyle && CONFIG.openStyle[bot.p && bot.p.arch]; if (!S) return 0;
    var x = Math.imul((game.botSeed ^ Math.imul(h.id + 1, 2654435761)) >>> 0, 2246822519) >>> 0;
    return S[(x >>> 8) % S.length];
  }
  function raiseSize(st, h, seat, toks, effBB, ante, game, bot) {
    var bb = st.bb, ch = chart(ante, effBB, key(toks, toks.length), toks.K, toks.oz), d = ch ? ch.near : null;
    var level = 0; toks.forEach(function (t) { if (t.t === 'r' || t.t === 'a') level++; });
    var cur = h.currentBet;
    if (level === 0) {
      var limped = toks.some(function (t) { return t.t === 'c' || t.limp; }), nl = toks.filter(function (t) { return t.limp; }).length;
      var im = 1; if (limped) { try { im = pfxIsoMult(game, bot, toks); } catch (e) { im = 1; } } // Phase 2: iso size vs how this limper answers isos
      if (seat === h.bbSeat && limped) return rnd5(cur + (((d ? d.iso : 3.5) + nl) * bb - cur) * im);
      if (seat === h.sbSeat) return rnd5(cur + (((d ? d.sbOpen : 3) + nl) * bb - cur) * im);
      return rnd5(cur + (((d ? d.open : 2.2) + (nl ? 1.5 + nl : 0)) * bb - cur) * im);   // isolate limpers bigger
    }
    var callers = 0; for (var i = 0; i < h.p.length; i++) if (i !== seat && h.p[i].inHand && !h.p[i].folded && h.p[i].bet === cur) callers++;
    callers = Math.max(0, callers - 1);
    if (level === 1) return rnd5(((seat === h.sbSeat || seat === h.bbSeat) ? 3.7 : 3.0) * cur + callers * cur);
    return rnd5(2.2 * cur);
  }

  /* facing an all-in preflop: exact equity vs the jammer's range (equilibrium + what this player really does) */
  /* ov-hu (deepCapOrder): percentile of a class (0 = best) when the 169 classes are ranked by equity vs the top `share` of
     hands (HU order), cached per share in 0.1% steps */
  var capPctCache = {};
  function deepCapPct(cls, share) {
    var key = Math.round(share * 1000), pct = capPctCache[key];
    if (!pct) {
      var vs = R.topOf(R.uniform169(), key / 1000, true), sc = new Float32Array(169), order = [], c, k, cum = 0;
      for (c = 0; c < 169; c++) { sc[c] = R.eqVsClassWeights(c, vs); order.push(c); }
      order.sort(function (a, b) { return sc[b] - sc[a] || a - b; });
      pct = new Float32Array(169);
      for (k = 0; k < 169; k++) { c = order[k]; pct[c] = (cum + C.CLASS_COMBOS[c] / 2) / 1326; cum += C.CLASS_COMBOS[c]; }
      capPctCache[key] = pct;
    }
    return pct[cls];
  }
  function allInCall(bot, game, cls, notes) {
    var st = game.state, h = st.hand, L = En.legal(st), seat = bot.seat, ante = st.ante > 0;
    var ranges = [];
    for (var s = 0; s < h.p.length; s++) {
      if (s === seat || !h.p[s].inHand || h.p[s].folded) continue;
      // only the shover and anyone who has already matched the bet are live; players still to act (including an
      // opener now facing the shove) usually fold, so their chips are just dead money
      var matchedIt = h.p[s].allIn || h.p[s].bet >= h.currentBet;
      if (!matchedIt) continue;
      var eff = effStackStart(st, s) / st.bb; if (CONFIG.bhJamDepth) eff = Math.min(eff, jamDepth(st, h, seat)); // (v3-bughunt)
      var w = pfRangeOf(st, s, eff, ante), trW = jamRange(game, st, h, s, eff, ante, w) || R.classWeights(game.tracker.w[s], null);
      var nS = game.world().stats.sample(s);
      // all-in calls are pure range-vs-hand maths: lean on what this player has actually been doing as soon as
      // there is any sample at all (the population model already starts from sensible priors)
      var pjs = prof(game.world(), s), nJ = pjs.jo ? pjs.jo[0] + pjs.jo[1] + pjs.jo[2] : 0;
      var alpha = clamp(0.25 + 0.65 * nJ / (nJ + 15), 0, 0.9);
      var pr = prof(game.world(), s);
      if (pr.tilt > 0) alpha = Math.min(0.85, alpha + 0.3 * pr.tilt); // tilted: their range is whatever they are doing now
      if (!w) w = trW;
      else { var mx = 0, c; for (c = 0; c < 169; c++) mx = Math.max(mx, trW[c]); for (c = 0; c < 169; c++) w[c] = Math.pow(Math.max(w[c], 1e-5), 1 - alpha) * Math.pow(Math.max(trW[c] / (mx || 1), 1e-5), alpha); }
      ranges.push(w);
    }
    if (!ranges.length) return null;
    var eq = ranges.length === 1 ? R.eqVsClassWeights(cls, ranges[0]) : mwEq(cls, ranges);
    var callAmt = Math.min(L.toCall, L.stack);
    var winPot = 0;
    var myFinal = h.p[seat].total + callAmt;
    for (var j = 0; j < h.p.length; j++) if (h.p[j].inHand) winPot += j === seat ? myFinal : Math.min(h.p[j].total, myFinal); // (antes are in totals)
    var bf = 1;
    if (st.tour && P.Tourney) { var v = h.lastAggressor >= 0 ? h.lastAggressor : -1; bf = P.Tourney.bubbleFactor(st, seat, v); }
    var ev = eq * winPot - callAmt - (bf - 1) * callAmt * (bfLost() ? 1 - eq : 1); // (v3-icm: bf weighs only the chips that are lost)
    var evBB = ev / st.bb, pCall = 1 / (1 + Math.exp(-evBB / 0.35));
    // off the chart (Preflop jam hole): an unraised jam the solve never makes (deep first-in or over-a-limp shoves are
    // pruned from the tree). Call no wider than the heads-up push/fold Nash caller at this depth (sim/bench/diag/
    // pfjam.js nash=1: BB calls 21.7 / 14.7 / 11.4 / 8.9 / 4.2% at 20 / 30 / 40 / 50 / 100bb, ~4.3bb / depth, top
    // hands by HU equity): that caller faces the widest jam range that is ever right, so any real jammer is tighter
    if (CONFIG.pfJamChart !== false && ranges.length === 1 && h.raises <= 1 && R.huPercentile) {
      var effB = effStackStart(st, seat) / st.bb; if (CONFIG.bhJamDepth) effB = Math.min(effB, jamDepth(st, h, seat));
      var share = clamp(4.3 / Math.max(1, effB), 0.02, 1), pc = R.huPercentile[cls];
      if (CONFIG.deepCapOrder && effB > CONFIG.deepBB) pc = deepCapPct(cls, share); // (ov-hu) AK above JJ vs a deep jam
      if (pc > share) { var capP = clamp(1 - (pc - share) / 0.02, 0, 1); if (capP < pCall) { pCall = capP; notes.push('off-chart jam: push/fold cap ' + Math.round(share * 100) + '%'); } }
    }
    notes.push('call-off EV ' + evBB.toFixed(1) + 'bb (eq ' + Math.round(eq * 100) + '%)');
    var call = game.aiRng.next() < pCall;
    return { action: { type: call ? 'call' : 'fold' }, probs: { call: pCall, fold: 1 - pCall }, cls: call ? 'call' : 'fold' };
  }

  /* Facing a small preflop all-in (CONFIG.tinyAllIn): an explicit price of the call. Null when the spot is not small (the
     chart / allInCall path then decides, as before). Public information only: stacks, bets, the action, Elite's own
     opponent statistics. */
  function tinyOn() { var T = CONFIG.tinyAllIn; return !!T && T.on !== false; }
  function tinyAllInCall(bot, game, toks, cls, effBB, notes) {
    var T = CONFIG.tinyAllIn, st = game.state, h = st.hand, L = En.legal(st), seat = bot.seat, bb = st.bb, N = h.p.length, i, s;
    if (!(L.toCall > 0)) return null;
    var myStack = st.seats[seat].stack + h.p[seat].bet, D = Math.min(h.currentBet, myStack) / bb;
    if (!(D <= T.maxBB || (D <= T.relMaxBB && D <= T.rel * effBB))) return null;
    var callAmt = Math.min(L.toCall, L.stack), myFinal = h.p[seat].total + callAmt, iAllIn = callAmt >= L.stack;
    // the preflop action replayed: per seat its last voluntary action, the raises before it, the seats folded before it
    var order = seatOrder(h), pos = {}, last = {}, raises = 0, folded = {};
    order.forEach(function (x, k) { pos[x] = k; });
    h.actions.forEach(function (a) {
      if (a.street !== 0 || a.seat < 0 || a.type === 'sb' || a.type === 'bb' || a.type === 'ante' || a.type === 'return' || a.type === 'deal') return;
      var f = {}; for (var q in folded) f[q] = 1;
      if (a.type === 'fold') { folded[a.seat] = 1; return; }
      last[a.seat] = { a: a, raisesBefore: raises, folded: f };
      if (a.type === 'raise' || a.type === 'bet') raises++;
    });
    function rangeOf(s) { // the class range of a seat that has matched the bet (or is all-in)
      var r = last[s];
      if (!r) return R.uniform169(); // all-in from posting a blind (or ante): any two cards
      var a = r.a, mx = 0, pb = 0, k;
      for (k = 0; k < N; k++) if (k !== s && h.p[k].inHand && !r.folded[k]) mx = Math.max(mx, h.startStacks[k]);
      var Dj = Math.max(1, Math.min(h.startStacks[s], mx) / bb), f;
      for (k = 0; k < order.length; k++) { var o = order[k]; if (pos[o] > pos[s] && !r.folded[o] && h.startStacks[o] > 0) pb++; }
      if (a.type === 'raise' || a.type === 'bet') {
        f = (a.allIn ? R.jamPct(pb, Dj) : R.openPct(pb, Dj)) * Math.pow(a.allIn ? 0.6 : 0.4, r.raisesBefore);
        if (a.allIn && h.lastAggressor === s) { // the pfx role stat's gated jam deviation (0 for an equilibrium player)
          var lam = CONFIG.noExploit ? 0 : clamp(2 * (bot.p.exploitWeight || 0), 0, 1), d = 0;
          if (lam > 0 && pfxOn()) { try { d = pfxJamShift(game, toks, s) || 0; } catch (e) { d = 0; } }
          if (d) f = sigm(logit(clamp(f, 0.01, 0.99)) + lam * d);
        }
      } else { // a call (of the all-in, or a limp): wide, by the price it got
        var need = (a.facing || 0) / Math.max(1, (a.pot || 0) + (a.facing || 0));
        f = clamp(0.9 - 2.8 * need, 0.05, 0.9);
      }
      return R.topOf(R.uniform169(), clamp(f, 0.02, 1), true);
    }
    var live = [], behind = [], liveChips = false;
    for (s = 0; s < N; s++) {
      if (s === seat || !h.p[s].inHand || h.p[s].folded) continue;
      if (h.p[s].allIn || h.p[s].bet >= h.currentBet) { live.push(rangeOf(s)); if (!h.p[s].allIn && st.seats[s].stack > 0) liveChips = true; continue; }
      if (st.seats[s].stack <= 0) continue;
      behind.push(s);
    }
    if (!live.length) return null;
    var pot0 = 0;
    for (s = 0; s < N; s++) if (h.p[s].inHand) pot0 += s === seat ? myFinal : Math.min(h.p[s].total, myFinal); // dead blinds, antes, callers
    // players still to act once Elite has called: each enters with e (by its price); of those, a share raises (Elite, not
    // all-in, then folds: the call is lost) and the rest call (multiway main pot, their range the top e)
    var B = behind.map(function (s) {
      var add = Math.max(0, Math.min(st.seats[s].stack + h.p[s].total, myFinal) - h.p[s].total), need = add / Math.max(1, pot0 + add);
      var e = clamp(0.9 - 2.8 * need, 0.05, 0.9), rho = iAllIn || st.seats[s].stack <= add ? 0 : T.behindRaise;
      return { add: add, e: e, pR: e * rho, pC: e * (1 - rho) / (1 - e * rho), w: R.topOf(R.uniform169(), e, true), chips: st.seats[s].stack > add };
    });
    var pNoRaise = 1; B.forEach(function (b) { pNoRaise *= 1 - b.pR; });
    var bf = 1;
    if (st.tour && P.Tourney) bf = P.Tourney.bubbleFactor(st, seat, h.lastAggressor >= 0 ? h.lastAggressor : -1);
    var evNR = 0, nb = Math.min(B.length, 8), m, eq0 = null;
    for (m = 0; m < (1 << nb); m++) {
      var pr = 1, rs = live.slice(), pot = pot0, chips = liveChips;
      for (i = 0; i < nb; i++) {
        if (m & (1 << i)) { pr *= B[i].pC; rs.push(B[i].w); pot += B[i].add; if (B[i].chips) chips = true; } else pr *= 1 - B[i].pC;
      }
      if (pr < 1e-6) continue;
      var eq = rs.length === 1 ? R.eqVsClassWeights(cls, rs[0]) : mwEq(cls, rs);
      if (m === 0) eq0 = eq;
      if (chips && !iAllIn) eq *= T.realize; // someone can still bet Elite off its share of the pot
      evNR += pr * (eq * (pot - callAmt) - (1 - eq) * callAmt * bf); // ICM: chips lost weigh bf, chips won 1
    }
    var evR = -callAmt * bf;
    if (CONFIG.bhTinyRaise && pNoRaise < 1) { // (v3-bughunt) a hand ahead of a raising range does not fold to the raise: at least its share of the main pot
      var top = R.topOf(R.uniform169(), 0.12, true), addR = 0; B.forEach(function (b) { if (b.pR > 0) addR = Math.max(addR, b.add); });
      if (R.eqVsClassWeights(cls, top) >= 0.55) { var eqR = mwEq(cls, live.concat([top])); evR = Math.max(evR, eqR * (pot0 + addR - callAmt) - (1 - eqR) * callAmt * bf); }
    }
    var ev = pNoRaise * evNR + (1 - pNoRaise) * evR, evBB = ev / bb;
    var tau = T.tau * clamp(callAmt / bb / 4, 0.1, 1), pCall = 1 / (1 + Math.exp(-evBB / tau));
    notes.push('small all-in (' + D.toFixed(1) + 'bb): call ' + (callAmt / bb).toFixed(2) + 'bb into ' + ((pot0 - callAmt) / bb).toFixed(1) + 'bb, eq ' + Math.round((eq0 === null ? 0 : eq0) * 100) + '%' +
      (B.length ? ', ' + B.length + ' behind (raise ' + Math.round((1 - pNoRaise) * 100) + '%)' : '') + (bf > 1.005 ? ', bf ' + bf.toFixed(2) : '') + ', EV ' + evBB.toFixed(2) + 'bb');
    var call = game.aiRng.next() < pCall;
    return { action: { type: call ? 'call' : 'fold' }, probs: { call: pCall, fold: 1 - pCall }, cls: call ? 'call' : 'fold' };
  }

  /* Facing an all-in on the solved tree (Preflop jam hole fix). The chart's own vs-jam node is the equilibrium
     response, so the jammer cannot gain by changing which hands it jams (allInCall instead best-responded to a
     top-x%-by-equity model of the jam range, which drops the chart's polarised bluff jams and folded ~half of the
     chart's calls: LBR then jammed any two cards). Exploitation: the jammer's jam frequency at this very node (decayed
     per-node counts, profile `jn`) moves the modelled range only when the equilibrium frequency f0 lies outside the
     95% Wilson interval of the observations; the frequency used is the nearest end of that interval. Wider than f0:
     the extra jams are the strongest hands (HU equity) of the rest of its range at the node, the worst case for a
     caller, so an opponent cannot profit by jamming more often with value; tighter: the weakest jams go first.
     The chart's call probability is then shifted by the change in the (soft) best response, model range vs the
     equilibrium range, scaled by the bot's exploitWeight (x2, capped at 1); with no evidence the shift is exactly 0.
     Tournament bubble factors enter through the same shift. Null when the line or a live range is off the tree. */
  var jamCache = { k: null, v: null };
  function jamNode(st, toks, effBB, ante) { // public part, shared by every observer: {s, wb, pa, f0, w0, key} or null
    var j = -1, q, c;
    for (q = toks.length - 1; q >= 0; q--) if (toks[q].t === 'r' || toks[q].t === 'a') { j = q; break; }
    if (j < 0 || toks[j].seat < 0) return null;
    var ck = v3For(toks.K, ante) + toks.K + '|' + (ante ? 1 : 0) + '|' + effBB.toFixed(3) + '|' + toks.oz + '|' + st.bb + '|' + toks.map(function (t) { return t.t + t.seat + ':' + (t.to || 0) + '/' + (t.stack || 0) + (t.ghost ? 'g' : ''); }).join(',');
    if (jamCache.k === ck) return jamCache.v;
    var s = toks[j].seat, wb = new Float64Array(169), pa = new Float64Array(169), pR = new Float64Array(169), ok = true, ma = 0;
    for (c = 0; c < 169; c++) wb[c] = 1;
    for (var i = 0; i <= j && ok; i++) {
      if (toks[i].seat !== s) continue;
      if (toks[i].limp) { ok = false; break; }
      for (c = 0; c < 169; c++) {
        var pr = pfStrategyAt(st, toks, i, c, effBB, ante);
        if (!pr) { ok = false; break; }
        var t = toks[i].t, x = pr[t] || 0;
        if (i === j) { pa[c] = x; pR[c] = pr.r || 0; ma += C.CLASS_COMBOS[c] * x; } else wb[c] *= x;
      }
    }
    // a jam where the tree has (almost) none: treat like its raise, as pfRangeOf does per class. Only for the node as
    // a whole: per class (pfRangeOf) it adds half of the raise range to a jam range the tree does have (stronger hands)
    if (ok && toks[j].t === 'a' && ma < 0.002 * 1326) for (c = 0; c < 169; c++) pa[c] += pR[c] * 0.5;
    var v = null;
    if (ok) {
      var m = 0, mj = 0, w0 = new Float64Array(169);
      for (c = 0; c < 169; c++) { w0[c] = wb[c] * pa[c]; m += C.CLASS_COMBOS[c] * wb[c]; mj += C.CLASS_COMBOS[c] * w0[c]; }
      if (m > 0 && mj > 0) v = { s: s, wb: wb, pa: pa, w0: w0, f0: mj / m, key: key(toks, j) };
    }
    jamCache.k = ck; jamCache.v = v;
    return v;
  }
  function jamBucket(bbs) { return bbs <= 12 ? 's' : bbs <= 27 ? 'm' : bbs <= 45 ? 'd' : 'D'; }
  function wilson(x, n) { var z = 1.96, z2 = z * z; if (n <= 0) return [0, 1]; var ctr = (x + z2 / 2) / (n + z2), hw = z * Math.sqrt(Math.max(0, x * (n - x) / n) + z2 / 4) / (n + z2); return [Math.max(0, ctr - hw), Math.min(1, ctr + hw)]; }
  function chartCallOff(bot, game, toks, cls, effBB, ante, notes) {
    var st = game.state, h = st.hand, L = En.legal(st), seat = bot.seat;
    // the vs-jam node itself must be on the chart: when a deep jam was pruned from the solve (never reached), the
    // size mapping would answer with the node behind the standard raise instead (a 50bb shove read as a 3bb open)
    for (var q = toks.length - 1; q >= 0; q--) if (toks[q].t === 'r' || toks[q].t === 'a') { if (toks[q].t === 'a' && !chart(ante, effBB, key(toks, toks.length), toks.K, toks.oz)) return null; break; }
    var pr = pfStrategyAt(st, toks, toks.length, cls, effBB, ante);
    if (!pr) return null;
    var tot = (pr.f || 0) + (pr.c || 0) + (pr.r || 0) + (pr.a || 0);
    if (!(tot > 0)) return null;
    var p0 = 1 - (pr.f || 0) / tot; // raising is not possible (or not modelled) facing an all-in: r/a count as a call
    var J = jamNode(st, toks, effBB, ante);
    if (!J) return null;
    var nc = !!CONFIG.bhJamCallers && noCallNode(toks, effBB, ante); // (v3-bughunt)
    // the other live ranges: anyone who has matched the bet (as allInCall), from the chart
    var others = [];
    for (var s = 0; s < h.p.length; s++) {
      if (s === seat || s === J.s || !h.p[s].inHand || h.p[s].folded) continue;
      if (!(h.p[s].allIn || h.p[s].bet >= h.currentBet)) continue;
      var wo = pfRangeOf(st, s, CONFIG.bhJamDepth ? Math.min(effBB, effStackStart(st, s) / st.bb) : effStackStart(st, s) / st.bb, ante);
      if (!wo && nc) wo = R.topOf(R.uniform169(), 0.06, true); // a caller the tree does not have
      if (!wo) return null;
      others.push(wo);
    }
    var callAmt = Math.min(L.toCall, L.stack), myFinal = h.p[seat].total + callAmt, winPot = 0;
    for (var j = 0; j < h.p.length; j++) if (h.p[j].inHand) winPot += j === seat ? myFinal : Math.min(h.p[j].total, myFinal);
    var bf = 1;
    if (st.tour && P.Tourney) bf = P.Tourney.bubbleFactor(st, seat, h.lastAggressor >= 0 ? h.lastAggressor : -1);
    function soft(w, b) { var rs = [w].concat(others), eq = rs.length === 1 ? R.eqVsClassWeights(cls, w) : mwEq(cls, rs); return 1 / (1 + Math.exp(-((eq * winPot - callAmt - (b - 1) * callAmt * (bfLost() ? 1 - eq : 1)) / st.bb) / 0.35)); }
    if (nc) p0 = soft(J.w0, 1);
    var pCall = p0, fUse = J.f0, lam = CONFIG.noExploit ? 0 : clamp(2 * (bot.p.exploitWeight || 0), 0, 1);
    if (lam > 0) {
      var pj = prof(game.world(), J.s), cnt = pj.jn && pj.jn[J.key + '@' + jamBucket(effStackStart(st, J.s) / st.bb)];
      if (cnt) { var ci = wilson(cnt[1], cnt[0]); fUse = clamp(J.f0, ci[0], ci[1]); }
      // Phase 2: the jammer's role stat pools every node of the same kind (first-in jams from any seat, re-jams over
      // opens, ...), so it gets significant much sooner than this one node's count; the larger gated deviation is used
      if (pfxOn()) {
        var fr = null; try { fr = pfxJamRole(game, toks, J, effBB); } catch (e) { fr = null; }
        if (fr !== null && Math.abs(fr - J.f0) > Math.abs(fUse - J.f0) && (fr - J.f0) * (fUse - J.f0) >= 0) fUse = fr;
      }
    }
    var model = null, c;
    if (fUse > J.f0 + 1e-9 && J.f0 < 1) { // wider: the extra jams are the strongest hands it did not jam (worst case for a caller)
      var rest = new Float64Array(169); for (c = 0; c < 169; c++) rest[c] = J.wb[c] * (1 - J.pa[c]);
      var ext = R.topOf(rest, (fUse - J.f0) / (1 - J.f0), true); model = new Float64Array(169);
      for (c = 0; c < 169; c++) model[c] = J.w0[c] + ext[c];
    } else if (fUse < J.f0 - 1e-9) model = R.topOf(J.w0, fUse / J.f0, true); // tighter: the weakest jams go first
    var shift = 0, s0 = model || bf !== 1 ? soft(J.w0, 1) : 0, sb = bf !== 1 ? soft(J.w0, bf) : s0;
    if (bf !== 1) shift = !CONFIG.bhBfRatio ? sb - s0 : sb < s0 ? p0 * (sb / s0 - 1) : (1 - p0) * (1 - (1 - sb) / Math.max(1e-9, 1 - s0)); // bubble pressure: always; (v3-bughunt) as a ratio
    if (model) {
      var dx = lam * (soft(model, bf) - sb);
      // budget (pfx): what the extra calls (folds) would lose against the equilibrium jam range
      if (pfxOn() && dx) {
        var evC = function (q) { return (q * winPot - callAmt - (bf - 1) * callAmt * (bfLost() ? 1 - q : 1)) / st.bb; }, eqE = evC(R.eqVsClassWeights(cls, J.w0)), eqM = evC(R.eqVsClassWeights(cls, model));
        if (others.length) { eqE = evC(mwEq(cls, [J.w0].concat(others))); eqM = evC(mwEq(cls, [model].concat(others))); }
        var Bq = pfxBudget(game, bot), av = PFX.capFrac * (Bq.loan + Math.max(0, Bq.k)), ex = Math.max(0, -dx * eqE);
        if (ex > av) { dx *= av / ex; ex = av; }
        var gn = Math.max(0, dx * eqM);
        Bq.k += PFX.rho * gn - ex; Bq.spent += ex; Bq.credited += PFX.rho * gn; Bq.n++;
        if (P.EliteDiag) P.EliteDiag.pfx = { s0: { c: p0, f: 1 - p0 }, pi: { c: p0 + dx, f: 1 - p0 - dx }, eq: { c: eqE, f: 0 }, model: { c: eqM, f: 0 }, n: 0, e: ex, g: gn, sc: 1, ms: 0, callOff: true, fUse: fUse, f0: J.f0 };
      }
      shift += dx;
    }
    pCall = clamp(p0 + shift, 0, 1);
    notes.push('call-off chart ' + Math.round(p0 * 100) + '%' + (model ? ', jam freq ' + Math.round(J.f0 * 100) + '% -> ' + Math.round(fUse * 100) + '%' : '') + (shift ? ', shift ' + (shift >= 0 ? '+' : '') + Math.round(shift * 100) + '%' : ''));
    var call = game.aiRng.next() < pCall;
    return { action: { type: call ? 'call' : 'fold' }, probs: { call: pCall, fold: 1 - pCall }, cls: call ? 'call' : 'fold' };
  }

  /* A jammer's range from how often this player shoves at this raise level (shrunk toward the equilibrium
     frequency), taken as the top fraction of hands by all-in equity. Null when we have no reason to deviate. */
  function jamRange(game, st, h, s, eff, ante, eqW) {
    var lvl = 0, found = false;
    h.actions.forEach(function (a) {
      if (found || a.street !== 0 || a.seat < 0 || a.type === 'sb' || a.type === 'bb' || a.type === 'ante' || a.type === 'return' || a.type === 'deal') return;
      if (a.seat === s && a.allIn && (a.type === 'raise' || a.type === 'bet')) { found = true; return; }
      if (a.type === 'raise' || a.type === 'bet') lvl++;
    });
    if (!found) return null;
    var L2 = Math.min(2, lvl), pj = prof(game.world(), s);
    // equilibrium jam frequency here: mass of the equilibrium range relative to all hands
    var f0 = [0.1, 0.08, 0.1][L2];
    if (eqW) { var m = 0; for (var c = 0; c < 169; c++) m += eqW[c] * C.CLASS_COMBOS[c]; f0 = clamp(m / 1326, 0.02, 0.9); }
    var x = pj.jx ? pj.jx[L2] : 0, n = pj.jo ? pj.jo[L2] : 0, K = 10;
    var f = clamp((x + K * f0) / (n + K), 0.015, 0.95);
    // the hands it has actually shown after shoving say how wide it really shoves (a top-f range has mean
    // percentile f/2); a few showdowns outweigh the frequency estimate, which can't see range shape
    if (pj.jsp && pj.jsp[1] > 0) {
      var K2 = 3, mean = (pj.jsp[0] + K2 * f / 2) / (pj.jsp[1] + K2);
      f = clamp(2 * mean, 0.02, 0.95);
    }
    var u = R.uniform169();
    if (P.Elite.debug) P.Elite.debug.push({ seat: s, lvl: L2, f0: +f0.toFixed(3), x: x, n: n, jsp: pj.jsp ? [+(pj.jsp[0]).toFixed(2), pj.jsp[1]] : null, f: +f.toFixed(3) });
    return R.topOf(u, f, true);
  }

  /* ------------------------------------------------------------------ Phase 2 preflop exploitation (pfx)
     research/phase2_research.md rec. 5 / §5.1, research/elite-diagnosis.md "Phase 2 preflop exploitation".
     1. Per-opponent role statistics (afterHand -> pfxRecord): every time a seat acts at a chart node, one decayed
        opportunity of its role (fi first in, sf SB first in, bl BB vs a limp, li limper facing the iso, vo / bo facing
        an open, v3 facing a 3-bet, v4 facing a 4-bet+, vj facing an all-in) and depth bucket, with the observed action
        and the *equilibrium* probability of each action at that very node for that seat's equilibrium range (so roles
        pool nodes with different equilibrium frequencies: observed counts O are compared with expected counts E).
     2. Gate: an action's log-odds shift d is non-zero only when O lies outside a z-sd interval around E (Poisson-
        binomial variance); the shift used is to the *nearest edge* of that interval, so it grows with the evidence and
        is exactly 0 for an equilibrium player. Confidence c = n / (n + s), s = adaptHands / 5 opportunities.
     3. Model: at any chart node an opponent's strategy is the chart's, tilted per class (iterative proportional fitting
        with a 2% uniform floor) so that its action frequencies become sigmoid(logit f_eq + d). Ranges entering the
        decision are rebuilt under the model too (a min-raise spammer's open range is wide).
     4. Exact preflop EVs: the chart's own tree (sim/solve_preflop.js transitions and terminal values: all-in showdowns
        on the class equity matrix, flops through the same equity-realisation model) is walked from the decision node
        for Elite's actual class, opponents' ranges as class vectors (card removal by Elite's hand), Elite best-responding
        at its later nodes. Q_eq: everyone plays the chart; Q_model: opponents play the model. Delta = Q_model - Q_eq.
     5. piKL: pi(a) ~ tau(a) exp(Delta'(a) / lambda), tau = the chart (an action the chart nearly never takes gets a 2%
        anchor when its model gain is clear), lambda = lamK / (exploitWeight x c); Delta' never tilts towards an action
        that is worse than the model-best by more than `tol`.
     6. Budget: exposure e = sum (sigma - pi) Q_eq (what the deviation loses if the opponent is in fact playing the
        equilibrium). A decision may spend at most capFrac of B = loan + max(0, k); the deviation is shrunk (bisection
        on 1/lambda) until it fits. k += rho x (model-expected gain) - e. So the total exposure is bounded by the loan
        plus rho times what the model expected to win.
     7. belief (leak-fold): the postflop beliefs about an opponent's preflop range use the same role model
        (pfBeliefRange), so an opener who raises far more often than the chart is not believed to hold only the chart's
        raise range. No gated evidence = the chart range, exactly as before. */
  var PFX = CONFIG.pfx = {
    on: true, belief: true, decay: 0.985, z: 1.96, minN: 4, floor: 0.02, tauFloor: 0.03, tauGain: 0.1, tol: 0.15, lamK: 0.1,
    capFrac: 0.25, loanK: 0.35, loanDecay: 0.99, rho: 0.5
  };
  function pfxOn() { return !!CONFIG.pfx && CONFIG.pfx.on !== false; } // econf=pfx:{"on":false} (bench) = the Stage 2 preflop layer
  var PF_HF = (function () { // sim/solve_preflop.js realisation factor per class
    var o = new Float32Array(169);
    for (var c = 0; c < 169; c++) {
      var hi = C.CLASS_HI[c], lo = C.CLASS_LO[c], gap = hi - lo, f = 1;
      if (C.CLASS_PAIR[c]) f += 0.03;
      else {
        if (C.CLASS_SUITED[c]) f += 0.05;
        f += gap === 1 ? 0.03 : gap === 2 ? 0.018 : gap === 3 ? 0.008 : 0;
        if (!C.CLASS_SUITED[c] && gap >= 4 && hi < 11) f -= 0.05;
        if (hi >= 10 && lo >= 9) f += 0.02;
      }
      o[c] = f;
    }
    return o;
  })();
  var TI = { f: 0, c: 1, r: 2, a: 3 }, TL = ['f', 'c', 'r', 'a'];
  // solved-tree state machine (sim/solve_preflop.js build()): chart seats 0..K-1, K-2 = SB, K-1 = BB. cur = the real current
  // bet (bb), tc = the tree's (raises below the decision are scaled by cur / tc)
  function tState(K) { var c = new Float64Array(K); c[K - 2] = 0.5; c[K - 1] = 1; return { K: K, c: c, fold: new Uint8Array(K), allin: new Uint8Array(K), acted: new Uint8Array(K), vol: new Uint8Array(K), cur: 1, tc: 1, level: 0, p: K - 1 }; }
  function tClone(s) { return { K: s.K, c: Float64Array.from(s.c), fold: Uint8Array.from(s.fold), allin: Uint8Array.from(s.allin), acted: Uint8Array.from(s.acted), vol: Uint8Array.from(s.vol), cur: s.cur, tc: s.tc, level: s.level, p: s.p }; }
  function tNext(s) { for (var k = 1; k <= s.K; k++) { var q = (s.p + k) % s.K; if (s.fold[q] || s.allin[q]) continue; if (!s.acted[q] || s.c[q] < s.cur - 1e-9) return q; } return -1; }
  function tLive(s) { var n = 0; for (var q = 0; q < s.K; q++) if (!s.fold[q]) n++; return n; }
  function tApply(s, p, t, to, tto, S) { // to: the real raise-to (bb), tto: the tree's
    var n = tClone(s); n.p = p;
    if (t === 'f') { n.fold[p] = 1; n.acted[p] = 1; return n; }
    if (t === 'c') { n.c[p] = Math.min(S, s.cur); n.acted[p] = 1; if (s.cur > 1 || p !== s.K - 1) n.vol[p] = 1; if (n.c[p] >= S - 1e-9) n.allin[p] = 1; return n; }
    if (t === 'a' || to >= 0.9 * S) { to = S; tto = S; }
    n.c[p] = to; n.cur = to; n.tc = tto || to; n.level++; n.vol[p] = 1;
    for (var q = 0; q < s.K; q++) n.acted[q] = 0;
    n.acted[p] = 1; if (to >= S - 1e-9) n.allin[p] = 1;
    return n;
  }
  function tRole(s, p, S) {
    var K = s.K;
    if (s.cur >= S - 1e-9 && s.level > 0) return 'vj';
    if (s.level === 0) return p === K - 1 ? 'bl' : p === K - 2 ? 'sf' : 'fi';
    if (s.level === 1) return p === K - 2 && s.vol[p] && s.c[p] >= 1 ? 'li' : p === K - 1 ? 'bo' : 'vo';
    return s.level === 2 ? 'v3' : 'v4';
  }
  // chart strategy at a tree key as 4 columns f/c/r/a per class (interpolated in depth), the tree's raise size, which actions exist
  var pfxNodeCache = {}, pfxNodeN = 0;
  function pfxNode(ante, effBB, key, K, oz) {
    var ck = v3For(K, ante) + K + (ante ? 'a' : 'n') + effBB.toFixed(2) + (oz ? 'o' + oz.toFixed(3) : '') + ':' + key;
    if (pfxNodeCache[ck] !== undefined) return pfxNodeCache[ck];
    if (++pfxNodeN > 4000) { pfxNodeCache = {}; pfxNodeN = 0; }
    var ch = chart(ante, effBB, key, K, oz), v = null;
    if (ch) {
      var pr = new Float64Array(676), has = [0, 0, 0, 0], rTo = null;
      ch.near.acts.forEach(function (a) { has[TI[a.t]] = 1; if (a.t === 'r') rTo = a.to; });
      for (var c = 0; c < 169; c++) { var o = ch.probs(c); for (var a = 0; a < 4; a++) { pr[c * 4 + a] = o[TL[a]] || 0; if (pr[c * 4 + a] > 0) has[a] = 1; } }
      v = { pr: pr, has: has, rTo: rTo, oop: ch.near.oop !== undefined ? ch.near.oop : 0.12 };
    }
    pfxNodeCache[ck] = v;
    return v;
  }
  // the strategy at history index i (real sizes, pseudo-harmonic mapping), same 4-column layout
  var pfxVecCache = { k: null, v: {} };
  function pfxVec(st, toks, i, effBB, ante) {
    var hk = st.hand.id + '|' + toks.oz + '|' + toks.map(function (t) { return t.t + t.seat + ':' + (t.to || 0); }).join(','), ck = v3For(toks.K, ante) + i + '|' + effBB.toFixed(2) + '|' + (ante ? 1 : 0);
    if (pfxVecCache.k !== hk) { pfxVecCache.k = hk; pfxVecCache.v = {}; }
    if (pfxVecCache.v[ck] !== undefined) return pfxVecCache.v[ck];
    var pr = new Float64Array(676), has = [0, 0, 0, 0], v = { pr: pr, has: has };
    for (var c = 0; c < 169 && v; c++) {
      var o = pfStrategyAt(st, toks, i, c, effBB, ante);
      if (!o) { v = null; break; }
      for (var a = 0; a < 4; a++) { pr[c * 4 + a] = o[TL[a]] || 0; if (pr[c * 4 + a] > 0) has[a] = 1; }
    }
    pfxVecCache.v[ck] = v;
    return v;
  }
  /* replay of the history on the tree: {s (state before toks[upto]), seatAt[i] (chart seat of token i), real (chart seat ->
     real seat, -1 phantom/absorbed, undefined not yet acted)} */
  function pfxReplay(st, toks, upto, S) {
    var K = toks.K, s = tState(K), real = new Array(K), seatAt = [], ii = 0, bb = st.bb, limped = {};
    for (var i = 0; i < upto; i++) {
      var tk = toks[i]; if (tk.ghost) { seatAt.push(-1); continue; }
      if (tk.seat >= 0 && limped[tk.seat]) return null; // a limper (dead money on the chart) acting again: off the map
      if (tk.limp) limped[tk.seat] = 1;
      var p = tNext(s); if (p < 0) return null;
      seatAt.push(p); real[p] = tk.seat;
      var to = 0, tto = 0;
      if (tk.t === 'r') { var nd = pfxNode(st.ante > 0, S, key(toks, i), K, toks.oz); to = (tk.to || 0) / bb; tto = nd && nd.rTo ? nd.rTo : to; }
      s = tApply(s, p, tk.t, to, tto, S); ii++;
    }
    return { s: s, seatAt: seatAt, real: real };
  }
  function pfxStat(W, seat, rk) { // the single accessor for per-opponent preflop role stats (swap point for js/ai/oppmodel.js)
    var OM = P.OppModel;
    if (OM && typeof OM.preflopRole === 'function') { var x = OM.preflopRole(W, seat, rk); if (x !== undefined) return x; }
    var pj = prof(W, seat); return pj.pc ? pj.pc[rk] || null : null;
  }
  function logit(f) { f = clamp(f, 0.003, 0.997); return Math.log(f / (1 - f)); }
  function sigm(x) { return 1 / (1 + Math.exp(-x)); }
  function pfxDelta(e) { // gated log-odds shift per action from a role stat [n, O x4, E x4, V x4], or null
    if (!e || e[0] < PFX.minN) return null;
    var n = e[0], d = [0, 0, 0, 0], any = false;
    for (var a = 0; a < 4; a++) {
      var O = e[1 + a], E = e[5 + a], sd = Math.sqrt(e[9 + a] + 0.25), ex = O - E;
      var cons = ex > 0 ? Math.max(0, ex - PFX.z * sd) : Math.min(0, ex + PFX.z * sd);
      if (!cons) continue;
      d[a] = logit((E + cons) / n) - logit(E / n); any = true;
    }
    return any ? { d: d, n: n } : null;
  }
  /* a role's stat with back-off: while a role has fewer than 8 opportunities of its own, the same player's other roles of
     the same family (facing a raise / first in) lend their fold evidence at half weight */
  var PFX_FAM = { vo: 'R', bo: 'R', v3: 'R', v4: 'R', vj: 'R', li: 'R', fi: 'F', sf: 'F', bl: 'B' };
  function pfxRoleDelta(W, seat, role, bucket) { return psyPre(W, seat, pfxRoleDelta0(W, seat, role, bucket)); } // (v3-psyche)
  function pfxRoleDelta0(W, seat, role, bucket) {
    var own = pfxStat(W, seat, role + '@' + bucket), fam = PFX_FAM[role], n = own ? own[0] : 0, e = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], k;
    if (own && own[0] >= 8) return pfxDelta(own); // enough of its own evidence: roles can disagree (folds as BB, not as opener)
    if (own) for (k = 0; k < 13; k++) e[k] = own[k];
    for (var r in PFX_FAM) { // only the fold columns are pooled (the other columns mean different things in other roles)
      if (r === role || PFX_FAM[r] !== fam) continue;
      var o = pfxStat(W, seat, r + '@' + bucket);
      if (o) { n += 0.5 * o[0]; e[1] += 0.5 * o[1]; e[5] += 0.5 * o[5]; e[9] += 0.5 * o[9]; }
    }
    e[0] = n;
    var Df = pfxDelta([n, e[1], 0, 0, 0, e[5], 0, 0, 0, e[9], 0, 0, 0]), Do = pfxDelta(own);
    if (!Df && !Do) return null;
    var d = Do ? Do.d.slice() : [0, 0, 0, 0];
    d[0] = Df ? Df.d[0] : 0;
    return { d: d, n: Math.max(Do ? Do.n : 0, Df ? n : 0) };
  }
  // class strategies tilted to hit target frequencies ft (IPF over a per-action exponential tilt with a uniform floor)
  function pfxTilt(pr, has, w, ft) {
    var A = 0, a, c, fl = PFX.floor; for (a = 0; a < 4; a++) A += has[a];
    var base = new Float64Array(676), th = [0, 0, 0, 0], q = new Float64Array(676), W = 0;
    for (c = 0; c < 169; c++) { W += w[c]; for (a = 0; a < 4; a++) base[c * 4 + a] = has[a] ? (1 - fl) * pr[c * 4 + a] + fl / A : 0; }
    if (W <= 0) return pr;
    for (a = 0; a < 4; a++) if (has[a] && !(ft[a] > 0)) th[a] = -40;
    for (var it = 0; it < 40; it++) {
      var cur = [0, 0, 0, 0], e = [Math.exp(th[0]), Math.exp(th[1]), Math.exp(th[2]), Math.exp(th[3])];
      for (c = 0; c < 169; c++) {
        var t = 0; for (a = 0; a < 4; a++) { q[c * 4 + a] = base[c * 4 + a] * e[a]; t += q[c * 4 + a]; }
        if (t > 0) for (a = 0; a < 4; a++) { q[c * 4 + a] /= t; cur[a] += w[c] * q[c * 4 + a]; }
      }
      var err = 0;
      for (a = 0; a < 4; a++) if (has[a] && ft[a] > 0) { var r = ft[a] / Math.max(1e-12, cur[a] / W); th[a] += Math.log(r); err = Math.max(err, Math.abs(cur[a] / W - ft[a])); }
      if (err < 1e-3) break;
    }
    return q;
  }
  // the model strategy of chart seat p at a node (eq when it has no gated evidence for that role)
  function pfxModel(ctx, s, p, node, w, ck) {
    if (ctx.tc[ck] !== undefined) return ctx.tc[ck];
    var seat = ctx.real[p], out = node.pr;
    if (seat !== undefined && seat >= 0) {
      var rk = tRole(s, p, ctx.S) + '@' + ctx.bucket[p], D = ctx.dl[seat + rk];
      if (D === undefined) D = ctx.dl[seat + rk] = pfxRoleDelta(ctx.W, seat, tRole(s, p, ctx.S), ctx.bucket[p]);
      if (D) {
        var f = [0, 0, 0, 0], W = 0, c, a, ft = [0, 0, 0, 0], tot = 0;
        for (c = 0; c < 169; c++) { W += w[c]; for (a = 0; a < 4; a++) f[a] += w[c] * node.pr[c * 4 + a]; }
        if (W > 0) {
          for (a = 0; a < 4; a++) if (node.has[a]) { ft[a] = sigm(logit(f[a] / W) + D.d[a]); tot += ft[a]; }
          for (a = 0; a < 4; a++) ft[a] /= tot;
          out = pfxTilt(node.pr, node.has, w, ft);
          ctx.nUsed = Math.max(ctx.nUsed, D.n); ctx.moved = true;
        }
      }
    }
    ctx.tc[ck] = out;
    return out;
  }
  function vsum(v) { var t = 0; for (var c = 0; c < 169; c++) t += v[c]; return t; }
  function pfxTerm(ctx, s, V) {
    var K = s.K, me = ctx.me, pot = ctx.dead, q, c;
    for (q = 0; q < K; q++) pot += s.c[q];
    var cost = s.c[me], mass = 1, live = [];
    for (q = 0; q < K; q++) { if (q === me || !V[q]) continue; var m = vsum(V[q]); if (s.fold[q]) mass *= m; else live.push(q); }
    if (s.fold[me]) { for (q = 0; q < live.length; q++) mass *= vsum(V[live[q]]); return -cost * mass; }
    if (!live.length) return (pot - cost) * mass;
    var term = 'flop', anyAll = false, withChips = 0;
    for (q = 0; q < K; q++) if (!s.fold[q]) { if (s.allin[q]) anyAll = true; else withChips++; }
    if (anyAll || withChips <= 1) term = 'allin';
    var row = ctx.cls * 169, M = R.M;
    var spr = (ctx.S - s.cur) / pot, d = Math.min(1, spr / 3.5), lastPos = -1, n = live.length + 1;
    if (term === 'flop') { lastPos = ctx.post[me]; live.forEach(function (x) { if (ctx.post[x] > lastPos) lastPos = ctx.post[x]; }); }
    function pos(x) { return ctx.post[x] === lastPos ? 1 + 0.07 * d : (1 - ctx.oop * d) * (n > 2 ? 0.92 : 1); }
    if (live.length === 1) {
      var j = live[0], v = V[j], tot = 0, pm = pos(me), po = term === 'flop' ? pos(j) : 0, hm = PF_HF[ctx.cls] - 1;
      for (c = 0; c < 169; c++) {
        if (!(v[c] > 0)) continue;
        var e = M[row + c], u;
        if (term === 'allin') u = pot * e - cost;
        else {
          var Rm = pm * Math.max(0.3, 1 + d * (1.15 * (e - 0.5) + hm)), Ro = po * Math.max(0.3, 1 + d * (1.15 * (0.5 - e) + PF_HF[c] - 1));
          u = pot * e * Rm / (e * Rm + (1 - e) * Ro + 1e-12) - cost;
        }
        tot += v[c] * u;
      }
      return mass * tot;
    }
    var rs = live.map(function (x) { var w = new Float32Array(169), m = vsum(V[x]); mass *= m; for (c = 0; c < 169; c++) w[c] = V[x][c] / (C.CLASS_COMBOS[c] * m || 1); return w; });
    var em = R.multiwayEq(ctx.cls, rs);
    if (term === 'allin') return mass * (pot * em - cost);
    var Rme = pos(me) * Math.max(0.3, 1 + d * (1.15 * (em - 1 / n) + PF_HF[ctx.cls] - 1)), po2 = 0;
    live.forEach(function (x) { po2 += pos(x); }); po2 /= live.length;
    var Ro2 = po2 * Math.max(0.3, 1 + d * 1.15 * ((1 - em) / (n - 1) - 1 / n));
    return mass * (pot * em * Rme / (em * Rme + (1 - em) * Ro2 + 1e-12) - cost);
  }
  function pfxWalk(ctx, s, k, V, model) {
    if (tLive(s) === 1) return pfxTerm(ctx, s, V);
    var p = tNext(s);
    if (p < 0) return pfxTerm(ctx, s, V);
    if (++ctx.nodes > 20000) throw new Error('pfx: tree too large');
    var node = pfxNode(ctx.ante, ctx.S, k, ctx.K, ctx.oz), toCall = s.cur - s.c[p];
    if (!node) { var t0 = toCall > 1e-9 ? 'f' : 'c'; return pfxWalk(ctx, tApply(s, p, t0, 0, 0, ctx.S), k + t0, V, model); } // pruned from the chart
    var rTo = node.rTo ? node.rTo * s.cur / s.tc : 0, a, v;
    if (p === ctx.me) {
      var best = -1e18;
      for (a = 0; a < 4; a++) if (node.has[a]) { v = pfxWalk(ctx, tApply(s, p, TL[a], rTo, node.rTo, ctx.S), k + TL[a], V, model); if (v > best) best = v; }
      return best;
    }
    var w = V[p], sg = model ? pfxModel(ctx, s, p, node, w, k) : node.pr, tot = 0;
    for (a = 0; a < 4; a++) {
      if (!node.has[a]) continue;
      var w2 = new Float64Array(169), m = 0;
      for (var c = 0; c < 169; c++) { w2[c] = w[c] * sg[c * 4 + a]; m += w2[c]; }
      if (m < 1e-7) continue;
      var V2 = V.slice(); V2[p] = w2;
      tot += pfxWalk(ctx, tApply(s, p, TL[a], rTo, node.rTo, ctx.S), k + TL[a], V2, model);
    }
    return tot;
  }
  /* Q_eq and Q_model (bb) of each action available to `seat` at the current chart node. null = not applicable (off the
     map, unknown seats, nothing to exploit). opts.myTo = our raise-to (bb), opts.force = evaluate even with no evidence */
  function pfxQ(game, seat, toks, cls, effBB, ante, opts) {
    var st = game.state, h = st.hand, bb = st.bb, K = toks.K;
    if (toks.spare > 0 || toks.mapped) return null;
    var S = effBB, rp = pfxReplay(st, toks, toks.length, S);
    if (!rp) return null;
    var s = rp.s, me = tNext(s);
    if (me < 0) return null;
    var real = rp.real; real[me] = seat;
    // chart seats that have not acted yet: blinds, then the remaining non-blind seats in action order
    if (real[K - 2] === undefined) real[K - 2] = h.sbSeat;
    if (real[K - 1] === undefined) real[K - 1] = h.bbSeat;
    var taken = {}; real.forEach(function (x) { if (x !== undefined && x >= 0) taken[x] = 1; });
    var rest = seatOrder(h).filter(function (x) { return !taken[x] && x !== h.sbSeat && x !== h.bbSeat; }), q;
    for (q = 0; q < K - 2; q++) if (real[q] === undefined) real[q] = rest.length ? rest.shift() : -1;
    // the real money: current bets of chart seats, the rest of the pot is dead (antes, absorbed limpers)
    var potAll = 0, onTree = 0;
    for (q = 0; q < h.p.length; q++) if (h.p[q].inHand) potAll += h.p[q].total;
    for (q = 0; q < K; q++) { var rs = real[q]; s.c[q] = rs >= 0 ? h.p[rs].bet / bb : 0; onTree += s.c[q]; if (rs >= 0 && (h.p[rs].folded || !h.p[rs].inHand)) s.fold[q] = 1; if (rs >= 0 && h.p[rs].allIn) s.allin[q] = 1; }
    s.cur = Math.max(1, h.currentBet / bb);
    var hole = h.holes[seat], compat = new Float64Array(169);
    for (var k = 0; k < NC; k++) { if (CA[k] === hole[0] || CA[k] === hole[1] || CB[k] === hole[0] || CB[k] === hole[1]) continue; compat[C.COMBO_CLASS[k]] += 1; }
    var ctx = { K: K, S: S, oz: toks.oz, me: me, cls: cls, ante: ante, dead: Math.max(0, potAll / bb - onTree), post: [], real: real, W: game.world(), bucket: [], tc: {}, dl: {}, nUsed: 0, moved: false, nodes: 0, oop: 0.12 };
    for (q = 0; q < K; q++) { ctx.post.push(K === 2 ? 1 - q : q < K - 2 ? q + 2 : q - (K - 2)); ctx.bucket.push(real[q] >= 0 ? jamBucket(effStackStart(st, real[q]) / bb) : 's'); }
    var here = pfxNode(ante, S, key(toks, toks.length), K, toks.oz);
    if (!here) return null;
    ctx.oop = here.oop;
    // entering ranges: equilibrium and model (each past action of a live opponent, under its role model)
    var Ve = [], Vm = [], t0 = Date.now();
    for (q = 0; q < K; q++) { Ve.push(null); Vm.push(null); if (q === me || s.fold[q] || real[q] < 0) continue; Ve[q] = Float64Array.from(compat); Vm[q] = Float64Array.from(compat); }
    var sPast = tState(K);
    for (var i = 0; i < toks.length; i++) {
      var tk = toks[i], p = rp.seatAt[i];
      if (tk.ghost || p < 0) continue;
      var sBefore = sPast; sPast = tApply(sPast, p, tk.t, tk.t === 'r' ? (tk.to || 0) / bb : 0, 0, S);
      if (!Ve[p]) continue;
      var nv = pfxVec(st, toks, i, effBB, ante);
      if (!nv) return null;
      var ai = TI[tk.t], sm = pfxModel(ctx, sBefore, p, nv, Vm[p], '#' + i);
      for (var c = 0; c < 169; c++) { Ve[p][c] *= nv.pr[c * 4 + ai]; Vm[p][c] *= sm[c * 4 + ai]; }
    }
    for (q = 0; q < K; q++) if (Ve[q]) {
      var me1 = vsum(Ve[q]), mm1 = vsum(Vm[q]);
      if (!(me1 > 0) || !(mm1 > 0)) return null;
      for (c = 0; c < 169; c++) { Ve[q][c] /= me1; Vm[q][c] /= mm1; }
    }
    // does any opponent have gated evidence at a node of this subtree? (cheap probe: the role stats of live opponents)
    if (!opts.force && !ctx.moved) {
      var anyD = false;
      for (q = 0; q < K && !anyD; q++) if (Ve[q]) ['fi', 'sf', 'bl', 'li', 'vo', 'bo', 'v3', 'v4', 'vj'].forEach(function (r) { if (!anyD && pfxRoleDelta(ctx.W, real[q], r, ctx.bucket[q])) anyD = true; });
      if (!anyD) return null;
    }
    if (P.EliteDiag) P.EliteDiag.pfxV = { Ve: Ve, Vm: Vm, real: real, me: me }; // dev diagnostics only
    var out = { eq: {}, model: {}, acts: [], n: 0 };
    for (var a = 0; a < 4; a++) {
      if (!here.has[a]) continue;
      var t = TL[a], to = t === 'r' ? opts.myTo : 0, s1 = tApply(s, me, t, to, here.rTo || to, S);
      out.acts.push(t);
      out.eq[t] = pfxWalk(ctx, s1, key(toks, toks.length) + t, Ve, false);
      out.model[t] = pfxWalk(ctx, s1, key(toks, toks.length) + t, Vm, true);
    }
    out.n = ctx.nUsed; out.moved = ctx.moved; out.ms = Date.now() - t0;
    return out;
  }
  /* chartCallOff: the jammer's gated jam frequency at its jam node from its pooled role stat (null = no evidence) */
  function pfxJamRole(game, toks, J, effBB) {
    var st = game.state, j = -1, q;
    for (q = toks.length - 1; q >= 0; q--) if (toks[q].t === 'r' || toks[q].t === 'a') { j = q; break; }
    if (j < 0 || toks[j].t !== 'a' || toks.spare > 0 || toks.mapped) return null;
    var effB = effStackStart(st, J.s) / st.bb, rp = pfxReplay(st, toks, j, effB);
    if (!rp) return null;
    var p = tNext(rp.s); if (p < 0) return null;
    var D = psyPre(game.world(), J.s, pfxDelta(pfxStat(game.world(), J.s, tRole(rp.s, p, effB) + '@' + jamBucket(effB))));
    if (!D || !D.d[3]) return null;
    return sigm(logit(J.f0) + D.d[3]);
  }
  /* tinyAllInCall: the gated logit shift of the jammer's jam frequency in its role (pooled role stat, as pfxJamRole), 0 = none */
  function pfxJamShift(game, toks, s) {
    var st = game.state, j = -1, q;
    for (q = toks.length - 1; q >= 0; q--) if (toks[q].t === 'r' || toks[q].t === 'a') { j = q; break; }
    if (j < 0 || toks[j].t !== 'a' || toks[j].seat !== s || toks.spare > 0 || toks.mapped) return 0;
    var effB = effStackStart(st, s) / st.bb, rp = pfxReplay(st, toks, j, effB);
    if (!rp) return 0;
    var p = tNext(rp.s); if (p < 0) return 0;
    var D = psyPre(game.world(), s, pfxDelta(pfxStat(game.world(), s, tRole(rp.s, p, effB) + '@' + jamBucket(effB))));
    return D && D.d[3] ? D.d[3] : 0;
  }
  function pfxBudget(game, bot) {
    var st = game.state, S = store(game.world()), w = bot.p.exploitWeight || 0;
    if (!S.pfxB) S.pfxB = { k: 0, h0: st.handNo || 0, loan0: clamp(PFX.loanK * w, 0.05, 0.25) * (st.hand.startStacks[bot.seat] / st.bb), spent: 0, credited: 0, n: 0 };
    var B = S.pfxB; B.loan = B.loan0 * Math.pow(PFX.loanDecay, Math.max(0, (st.handNo || 0) - B.h0));
    return B;
  }
  /* piKL over the chart probabilities pr (f/c/r/a, modified in place) for the legal keys */
  function pfxExploit(bot, game, toks, cls, effBB, ante, pr, keys, notes, Qx) { // Qx (v3-icm): the action values, already computed
    var w = CONFIG.noExploit ? 0 : bot.p.exploitWeight || 0;
    if (w <= 0.01) return;
    var st = game.state, h = st.hand, L = En.legal(st), myTo = 0;
    if (!Qx && keys.indexOf('r') >= 0) myTo = legalTo(L, raiseSize(st, h, bot.seat, toks, effBB, ante, game, bot)) / st.bb;
    var Q;
    if (Qx) Q = Qx; else try { Q = pfxQ(game, bot.seat, toks, cls, effBB, ante, { myTo: myTo }); } catch (e) { Q = null; }
    if (!Q || !Q.moved) return;
    var ks = keys.filter(function (t) { return Q.acts.indexOf(t) >= 0; });
    if (ks.length < 2) return;
    var s0 = {}, tot = 0, bestM = -1e18, dj = +CONFIG.pfxDeepJamBB || 0, deep = dj > 0 && effBB > dj, deepJ = deep && ks.indexOf('a') >= 0;
    // fix 1: deep, a raise or jam the chart (nearly) never makes gets no tau anchor (its value is read off responses fitted
    // to the chart's own narrow range), and a jam's model value is not trusted at all, so it does not set the model-best
    ks.forEach(function (t) { tot += pr[t] || 0; if (Q.model[t] > bestM && !(deepJ && t === 'a')) bestM = Q.model[t]; });
    if (!(tot > 0)) return;
    ks.forEach(function (t) { s0[t] = (pr[t] || 0) / tot; });
    var dl = {}, tau = {};
    ks.forEach(function (t) {
      var d = Q.model[t] - Q.eq[t];
      if (Q.model[t] + PFX.tol < bestM) d = Math.min(d, Q.model[t] - bestM + PFX.tol);
      dl[t] = d;
      tau[t] = s0[t] + (s0[t] < PFX.tauFloor && d > PFX.tauGain && Q.model[t] + PFX.tol >= bestM && !(deep && (t === 'r' || t === 'a')) ? PFX.tauFloor : 0);
    });
    if (deepJ) { tau.a = s0.a; dl.a = Math.min(dl.a, 0); } // fix 1: no anchor and no tilt towards a deep jam
    var conf = Q.n / (Q.n + Math.max(3, (bot.p.adaptHands || 60) / 5)), inv0 = w * conf / PFX.lamK;
    function pol(inv) {
      var o = {}, t2 = 0, mx = -1e18;
      ks.forEach(function (t) { if (tau[t] > 0) mx = Math.max(mx, inv * dl[t]); });
      ks.forEach(function (t) { o[t] = tau[t] > 0 ? tau[t] * Math.exp(inv * dl[t] - mx) : 0; t2 += o[t]; });
      ks.forEach(function (t) { o[t] /= t2; });
      return o;
    }
    function expo(pi) { var e = 0; ks.forEach(function (t) { e += (s0[t] - pi[t]) * Q.eq[t]; }); return Math.max(0, e); }
    function gain(pi) { var g = 0; ks.forEach(function (t) { g += (pi[t] - s0[t]) * Q.model[t]; }); return g; }
    var B = pfxBudget(game, bot), avail = PFX.capFrac * (B.loan + Math.max(0, B.k)), pi = pol(inv0), e = expo(pi), sc = 1;
    if (e > avail) { // shrink the deviation until it fits the budget
      var lo = 0, hi = 1;
      for (var it = 0; it < 18; it++) { var mid = (lo + hi) / 2; if (expo(pol(inv0 * mid)) > avail) hi = mid; else lo = mid; }
      sc = lo; pi = pol(inv0 * sc); e = expo(pi);
    }
    if (deepJ && pi.a > s0.a) { // fix 1: never a deep jam above the chart's (the other actions keep their ratios)
      var rest = 1 - pi.a, want = 1 - s0.a;
      ks.forEach(function (t) { if (t !== 'a') pi[t] = rest > 1e-12 ? pi[t] * want / rest : s0[t]; });
      pi.a = s0.a; e = expo(pi);
    }
    if (CONFIG.pfxStepN > 0 && (ks.indexOf('r') >= 0 || ks.indexOf('a') >= 0)) { // v3-day: no huge jump on a handful of hands
      var most = 0, step = Q.n / (Q.n + CONFIG.pfxStepN); ks.forEach(function (t) { most = Math.max(most, Math.abs(pi[t] - s0[t])); });
      if (most > step) { ks.forEach(function (t) { pi[t] = s0[t] + step / most * (pi[t] - s0[t]); }); e = expo(pi); }
    }
    var g = gain(pi);
    B.k += PFX.rho * Math.max(0, g) - e; B.spent += e; B.credited += PFX.rho * Math.max(0, g); B.n++;
    ks.forEach(function (t) { pr[t] = pi[t] * tot; });
    if (P.EliteDiag) P.EliteDiag.pfx = { s0: s0, pi: pi, eq: Q.eq, model: Q.model, n: Q.n, conf: conf, e: e, g: g, sc: sc, B: B.loan + B.k, ms: Q.ms };
    var mv = 0; ks.forEach(function (t) { mv = Math.max(mv, Math.abs(pi[t] - s0[t])); });
    if (mv > 0.05) notes.push('preflop read (n=' + Math.round(Q.n) + '): ' + ks.map(function (t) { return t + ' ' + Math.round(s0[t] * 100) + '->' + Math.round(pi[t] * 100) + '%'; }).join(', ') + (sc < 1 ? ' (budget-capped)' : ''));
  }
  /* afterHand: one opportunity per chart node a seat acted at (role stats above); plus, for open-limpers the chart treats
     as dead money (non-blind limps), how they answered a raise after limping ('ol': decayed [n, fold, call, raise]) */
  function pfxRecord(game, st, toks) {
    var W = game.world(), bb = st.bb, dec = PFX.decay, K = toks.K, h = st.hand;
    if (toks.spare > 0 || toks.mapped) return;
    var arr = {}, sPast = tState(K), limped = {}, icmRec = icmRecord(game, st); // (v3-icm) expected frequencies from the hand's own solve
    for (var i = 0; !icmRec && i < toks.length; i++) {
      var tk = toks[i];
      if (tk.ghost) continue;
      if (tk.seat >= 0 && limped[tk.seat]) break; // a dead-money limper acting again: the rest is off the map
      if (tk.limp) limped[tk.seat] = 1;
      var p = tNext(sPast); if (p < 0) break;
      var effB = effStackStart(st, Math.max(0, tk.seat)) / bb, sB = sPast;
      sPast = tApply(sPast, p, tk.t, tk.t === 'r' ? (tk.to || 0) / bb : 0, 0, effB);
      if (tk.seat < 0 || tk.limp) continue;
      var nv = pfxVec(st, toks, i, effB, st.ante > 0);
      if (!nv) break;
      var w = arr[tk.seat] || (arr[tk.seat] = (function () { var x = new Float64Array(169); for (var c = 0; c < 169; c++) x[c] = C.CLASS_COMBOS[c]; return x; })());
      var f = [0, 0, 0, 0], Wt = 0, c, a;
      for (c = 0; c < 169; c++) { Wt += w[c]; for (a = 0; a < 4; a++) f[a] += w[c] * nv.pr[c * 4 + a]; }
      if (Wt > 0) {
        var pj = prof(W, tk.seat), rk = tRole(sB, p, effB) + '@' + jamBucket(effB);
        pj.pc = pj.pc || {};
        var e = pj.pc[rk] || (pj.pc[rk] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), ai = TI[tk.t];
        e[0] = e[0] * dec + 1;
        for (a = 0; a < 4; a++) { var fa = f[a] / Wt; e[1 + a] = e[1 + a] * dec + (a === ai ? 1 : 0); e[5 + a] = e[5 + a] * dec + fa; e[9 + a] = e[9 + a] * dec + fa * (1 - fa); }
      }
      for (c = 0; c < 169; c++) w[c] *= nv.pr[c * 4 + TI[tk.t]];
    }
    // dead-money limpers facing a raise: their first answer (from the raw action list)
    var raised = false, lim = {}, done = {};
    h.actions.forEach(function (a2) {
      if (a2.street !== 0 || a2.seat < 0 || a2.type === 'sb' || a2.type === 'bb' || a2.type === 'ante' || a2.type === 'return' || a2.type === 'deal') return;
      if (!raised && a2.type === 'call' && a2.raiseNum === 0 && a2.seat !== h.sbSeat && a2.seat !== h.bbSeat) { lim[a2.seat] = 1; return; }
      if (a2.type === 'raise' || a2.type === 'bet') { if (raised && lim[a2.seat] && !done[a2.seat]) { upd(a2.seat, 3); } raised = true; return; }
      if (raised && lim[a2.seat] && !done[a2.seat]) upd(a2.seat, a2.type === 'fold' ? 1 : 2);
    });
    function upd(seat, k) {
      done[seat] = 1;
      var pj = prof(W, seat), rk = 'ol@' + jamBucket(effStackStart(st, seat) / bb);
      pj.pc = pj.pc || {};
      var e = pj.pc[rk] || (pj.pc[rk] = [0, 0, 0, 0]);
      for (var q = 0; q < 4; q++) e[q] *= dec;
      e[0] += 1; e[k] += 1;
    }
  }
  /* iso-raise size over limpers: a limper that (provably) rarely folds to the iso is charged more, one that over-folds
     gets a cheaper raise. On-chart SB limpers: their 'li' role shift on folding; dead-money limpers: their 'ol' fold rate,
     gated by a 95% Wilson interval around 50%. Returns a multiplier on the raise increment (1 = the chart's size). */
  function pfxIsoMult(game, bot, toks) {
    if (CONFIG.noExploit || !pfxOn() || !game || !bot) return 1;
    var w = bot.p.exploitWeight || 0, st = game.state, ds = [], W = game.world();
    toks.forEach(function (t) {
      if (t.seat < 0 || !(t.t === 'c' || t.limp)) return;
      var b = jamBucket(effStackStart(st, t.seat) / st.bb);
      if (t.limp) {
        var e = pfxStat(W, t.seat, 'ol@' + b);
        if (e && e[0] >= 5) { var ci = wilson(e[1], e[0]); ds.push(ci[1] < 0.5 ? logit(ci[1]) : ci[0] > 0.5 ? logit(ci[0]) : 0); }
      } else {
        var D = pfxDelta(pfxStat(W, t.seat, 'li@' + b));
        if (D) ds.push(D.d[0]);
      }
    });
    if (!ds.length) return 1;
    var d = 0; ds.forEach(function (x) { d += x; }); d /= ds.length;
    return 1 + Math.min(1, 2 * w) * 0.25 * clamp(-d, -1, 2);
  }

  function postflopDecide(bot, game, rng, notes) {
    var st = game.state, h = st.hand, L = En.legal(st), two = hu(h);
    if (!two) {
      var nLive = liveIn(h).length;
      if (mwnWants(h, nLive)) return decideN(bot, game, rng, notes); // (overnight ov-multi, CONFIG.mwnOn)
      if (nLive === 3 && SEARCH.three && uneven3(st, h)) return decideN(bot, game, rng, notes); // (v3-bughunt)
      if (nLive === 3 && SEARCH.three) return decide3(bot, game, rng, notes);
      tag(nLive >= 4 ? 'post:fallback:multiway4' : 'post:fallback:multiway'); return null;
    }
    var bd = budget(game, 'decide', h.street);
    // Phase 2: is there anything to exploit at this decision (gadget weight / spot locks)? Then the plain solve also
    // prices the opponent's best response (budget) and leaves part of the turn to the exploit solve (browser)
    var oi2 = oopIp(h, two), me2 = oi2[0] === bot.seat ? 0 : 1, xp = exploitPlan(game, bot, oi2, me2), xa = xp && !xp.none ? xp : null;
    var x0 = xa ? { br: P2.budget, share: 1 / (1 + P2.exploitFrac) } : null;
    var x3 = p3Plan(game, bot, oi2, me2); // Phase 3 (in the decision solve itself)
    if (x3) { x0 = x0 || {}; x0.p3 = x3; notes.push('p3 ' + x3.desc.join(', ')); if (P.EliteDiag) { var D3 = P.EliteDiag; (D3.p3 || (D3.p3 = [])).push({ hand: h.id, street: h.street, seat: bot.seat, pg: x3.pg, nfq: x3.desc.length - (x3.pg > 0 ? 1 : 0) }); if (D3.p3.length > 5000) D3.p3.shift(); } }
    var sol = solveFor(game, bot.seat, bd.iters, bd.ms, bot, false, x0), pub = sol;
    if (!sol) { tag('post:fallback:no-beliefs'); return null; }
    var hole = h.holes[bot.seat], combo = C.comboIndex(hole[0], hole[1]);
    var probs = sol.rootProbs(combo), forced = false;
    if (!probs && CONFIG.twin && !xa) { // a suit-twin's strategy from this solve, instead of a second and shorter one
      var tw = P.Solver.twinPos(sol.H[sol.tree.root.p], combo, h.board);
      if (tw >= 0) { probs = sol.rootProbs(sol.H[sol.tree.root.p].combo[tw]); if (probs) notes.push('played as its suit-twin ' + C.cardStr(C.COMBO_A[sol.H[sol.tree.root.p].combo[tw]]) + C.cardStr(C.COMBO_B[sol.H[sol.tree.root.p].combo[tw]])); }
    }
    if (CONFIG.alwaysForce) probs = null; // investigation knob (bench only): decide from a forced solve every time
    if (!probs) { // our hand fell outside the solved list: re-solve with it forced in (for this decision only)
      var bf = budget(game, 'decide', h.street, CONFIG.forcedFrac);
      sol = solveFor(game, bot.seat, bf.iters, bf.ms, bot, true, x0); forced = true;
      probs = sol && sol.rootProbs(combo);
    }
    if (!probs) { tag('post:fallback:combo-pruned'); return null; }
    var rawProbs = probs.slice();
    var X = xa ? exploitDecide(game, bot, sol, probs, combo, xa, oi2, me2, L) : null;
    if (xp) p2Commit(game, bot, xp, X, oi2[1 - me2], L, notes);
    else if (P.EliteDiag && p2model()) p2Commit(game, bot, { desc: [], conf: 0, evk: [], lk: {}, off: true }, null, oi2[1 - me2], L, notes);
    if (X && X.t > 0) probs = X.probs;
    tag((forced ? 'post:solver:forced' : 'post:solver') + (sol.safe ? ':safe' : '') + (X && X.t > 0 ? ':x' : '') + (x3 ? ':p3' : ''));
    var acts = sol.tree.root.acts, mods = gearMods(bot), lean = (bot.p.aggTilt || 0) + (mods.aggr - 1);
    if (lean) {
      probs = probs.map(function (p, a) { var k = acts[a].kind; return (k === 'bet' || k === 'raise' || k === 'allin') ? p * (1 + lean) : p; });
      var t = probs.reduce(function (x, y) { return x + y; }, 0); probs = probs.map(function (p) { return p / t; });
    }
    probs = v3Drop(probs);
    var a = sample(probs, rng), A = acts[a];
    // sol = the public-information solve (used for our own range update); decSol = the one we decided from
    store(game.world()).lastSolve = { handId: h.id, actionIndex: h.actions.length, actor: bot.seat, sol: pub, decSol: sol, xsol: X && X.t > 0 ? xsolOf(pub, X) : null };
    notes.push('solved ' + sol.t + ' it/' + sol.ms + 'ms, ' + sol.H[0].n + 'v' + sol.H[1].n + ' hands');
    var out = { probs: {}, cls: A.kind === 'fold' ? 'fold' : (A.kind === 'check' || A.kind === 'call') ? (L.toCall > 0 ? 'call' : 'check') : 'raise', solver: true };
    acts.forEach(function (x, i) { var nm = x.kind + (x.to && x.kind !== 'call' && x.kind !== 'check' ? ' ' + x.to : ''); out.probs[nm] = +(probs[i]).toFixed(3); });
    if (A.kind === 'fold') out.action = { type: 'fold' };
    else if (A.kind === 'check' || A.kind === 'call') out.action = { type: L.toCall > 0 ? 'call' : 'check' };
    else out.action = { type: 'raise', to: legalTo(L, A.to) };
    out.frac = A.to ? (A.to - L.myBet) / Math.max(1, L.pot) : 0;
    out.solverInfo = { raw: rawProbs.map(function (p) { return +p.toFixed(3); }), it: sol.t, ms: sol.ms, hands: [sol.H[0].n, sol.H[1].n], forced: forced, safe: !!sol.safe };
    if (X) out.solverInfo.p2 = { t: +X.t.toFixed(3), eps: +(X.eps / st.bb).toFixed(3), gainBB: +(X.gain / st.bb).toFixed(4), it: X.it, final: X.probs.map(function (p) { return +p.toFixed(3); }) };
    return out;
  }
  /* after an exploit decision (all solves done): spend the budget, update the lock hysteresis, dev log (P.EliteDiag) */
  function p2Commit(game, bot, xp, X, opp, L, notes) {
    var om = OMof(game.world(), opp), bb = game.state.bb, k;
    (xp.evk || []).forEach(function (q) { if (xp.lk[q]) om.lk[q] = 1; else delete om.lk[q]; }); // lock hysteresis
    if (X && X.t > 0) { var sp = X.t * X.eps; om.bud.k -= sp; om.bud.s += sp; om.bud.n++; }
    if (X) notes.push('exploit ' + (xp.desc || []).join(', ') + ' | t ' + X.t.toFixed(2) + ' eps ' + (X.eps / bb).toFixed(2) + 'bb gain ' + (X.gain / bb).toFixed(3) + 'bb');
    var D = P.EliteDiag;
    if (D) {
      var h = game.state.hand, cp = om.cp;
      var rec = { hand: h.id, street: h.street, seat: bot.seat, opp: opp, leaks: P.OppModel.leaks(om, archOf(game, opp), 3), plan: xp.desc || [], pg: xp.pg || 0,
        conf: +(xp.conf || 0).toFixed(3), tilt: cp.score, tiltDir: cp.dir, budgetBB: +((loanOf(game, om, bot) + Math.max(0, om.bud.k)) / bb).toFixed(2),
        giftsBB: +(om.bud.g / bb).toFixed(2), spentBB: +(om.bud.s / bb).toFixed(2) };
      if (X) { rec.t = +X.t.toFixed(3); rec.epsBB = +(X.eps / bb).toFixed(3); rec.allowBB = +(X.allow / bb).toFixed(3); rec.evGainBB = +(X.gain / bb).toFixed(4); rec.eq = X.s1 && X.probs ? null : null; rec.final = X.probs.map(function (p) { return +p.toFixed(3); }); }
      D.p2 = D.p2 || []; D.p2.push(rec); if (D.p2.length > 5000) D.p2.shift();
      if (D.onP2) D.onP2(rec);
    }
  }
  /* the exploit-adjusted root policy of every hand of the public solve (for evaluators that best-respond to Elite's real
     policy, e.g. LBR: lastSolve.xsol): same piKL / budget mix as the decision, per hand, from the exploit solve's values */
  function xsolOf(pub, X) {
    var cache = null;
    return { forced: false, tree: pub.tree, H: pub.H, rootRangeStrategy: function () {
      if (cache) return cache;
      var rr = pub.rootRangeStrategy(), Hh = rr.H, A = rr.A, s1 = X.sol1, E = evOf(s1), R1 = s1.rootRangeStrategy(), H1 = R1.H, st = new Float64Array(Hh.n * A), x, a;
      for (x = 0; x < Hh.n; x++) {
        var y = H1.map[Hh.combo[x]], s0 = [], q = [], mq = -1e18, tot = 0, pi = [];
        for (a = 0; a < A; a++) s0.push(rr.st[x * A + a]);
        if (y < 0 || !E || E.length !== A) { for (a = 0; a < A; a++) st[x * A + a] = s0[a]; continue; }
        for (a = 0; a < A; a++) { q.push(E[a][y]); if (q[a] > mq) mq = q[a]; }
        for (a = 0; a < A; a++) { var s1a = R1.st[y * A + a], v = X.maxSpeed ? s1a : ((1 - X.kap) * s0[a] + X.kap * s1a) * Math.exp((q[a] - mq) / X.lam); pi.push(v); tot += v; }
        for (a = 0; a < A; a++) st[x * A + a] = (1 - X.t) * s0[a] + X.t * (tot > 0 ? pi[a] / tot : s0[a]);
      }
      cache = { H: Hh, A: A, st: st, acts: rr.acts };
      return cache;
    } };
  }

  /* 3-way pot: depth-limited 3-player solve rooted at the start of the street (Solver3), the street's actions replayed.
     Ranges = beliefs at the start of the street; the bot's own combo is forced in (decision only, never an observation). */
  function decide3(bot, game, rng, notes) {
    var st = game.state, h = st.hand, L = En.legal(st), N = h.p.length, live = liveIn(h), k, i;
    for (i = 0; i < live.length; i++) if (h.p[live[i]].allIn || st.seats[live[i]].stack === 0) { tag('post:fallback:multiway-allin'); return null; }
    var hb = handBeliefs(game);
    if (!hb.b) { tag('post:fallback:no-beliefs'); return null; }
    streetSnap(hb, h);
    var order = live.slice().sort(function (a, b) { return ((a - h.btn + N - 1) % N) - ((b - h.btn + N - 1) % N); });
    var ranges = order.map(function (s) { return hb.snap && hb.snap[s] ? hb.snap[s] : hb.b[s]; });
    if (ranges.some(function (r) { return !r; })) { tag('post:fallback:no-beliefs'); return null; }
    for (k = h.actions.length - 1; k >= 0 && h.actions[k].type !== 'deal'; k--);
    var path = [], off = false;
    for (i = k + 1; i < h.actions.length; i++) {
      var a = h.actions[i];
      if (a.seat < 0 || a.type === 'return') continue;
      if (order.indexOf(a.seat) < 0) { if (a.type === 'bet' || a.type === 'raise') off = true; continue; } // a player who has since folded: dead money
      path.push({ kind: a.type === 'bet' || a.type === 'raise' ? 'raise' : a.type, to: a.to });
    }
    if (off) { tag('post:fallback:3way-offpath'); return null; }
    var eff = Math.min.apply(null, order.map(function (s) { return st.seats[s].stack + h.p[s].bet; }));
    var pot0 = L.pot; order.forEach(function (s) { pot0 -= h.p[s].bet; });
    var me = order.indexOf(bot.seat), must = [-1, -1, -1], hole = h.holes[bot.seat], combo = C.comboIndex(hole[0], hole[1]);
    must[me] = combo;
    var bd = budget(game, 'decide3', h.street);
    var spec = { board: h.board.slice(), pot: pot0, bets: [0, 0, 0], stacks: [eff, eff, eff], toAct: 0, ranges: ranges, must: must, path: path,
      maxHands: SEARCH.threeHands, resid: SEARCH.threeResid, twin: !!(CONFIG.twin && CONFIG.twinMw), leaf: SEARCH.threeLeaf === 'k4' && (h.street !== 1 || eff >= SEARCH.k4FlopMinBB * st.bb) ? 'k4' : 'eq', flopRunouts: SEARCH.threeRunouts, rivers: SEARCH.threeRivers, bb: st.bb,
      iters: bd.iters, msBudget: bd.ms, rng: new P.RNG((game.botSeed ^ (h.id * 2654435761) ^ (h.actions.length * 193)) >>> 0) };
    if (P.EliteDiag) { P.EliteDiag.kind = 'decide3'; P.EliteDiag.combo = combo; }
    jamLimit(spec, true);
    spec.util = icmUtil(st, order, order.map(function (s) { return st.seats[s].stack + h.p[s].bet; }), pot0) || undefined; // (v3-icm)
    var sol = P.Solver.solve3(spec), cur = sol.tree.cur;
    if (!cur || cur.p !== me) { tag('post:fallback:3way-offpath'); return null; }
    var probs = sol.curProbs(combo);
    if (!probs || sol.t < Math.min(SEARCH.threeMinIters, bd.iters)) { tag('post:fallback:3way-budget'); return null; }
    tag('post:solver3');
    var rawProbs = probs.slice(), acts = cur.acts, mods = gearMods(bot), lean = (bot.p.aggTilt || 0) + (mods.aggr - 1);
    if (lean) {
      probs = probs.map(function (p, j) { var kd = acts[j].kind; return (kd === 'bet' || kd === 'raise' || kd === 'allin') ? p * (1 + lean) : p; });
      var t = probs.reduce(function (x, y) { return x + y; }, 0); probs = probs.map(function (p) { return p / t; });
    }
    probs = v3Drop(probs);
    var A = acts[sample(probs, rng)];
    notes.push('3-way solved ' + sol.t + ' it/' + sol.ms + 'ms, ' + sol.H.map(function (x) { return x.n; }).join('v') + ' hands');
    var out = { probs: {}, cls: A.kind === 'fold' ? 'fold' : (A.kind === 'check' || A.kind === 'call') ? (L.toCall > 0 ? 'call' : 'check') : 'raise', solver: true };
    acts.forEach(function (x, j) { var nm = x.kind + (x.to && x.kind !== 'call' && x.kind !== 'check' ? ' ' + x.to : ''); out.probs[nm] = +(probs[j]).toFixed(3); });
    if (A.kind === 'fold') out.action = L.toCall > 0 ? { type: 'fold' } : { type: 'check' };
    else if (A.kind === 'check' || A.kind === 'call') out.action = { type: L.toCall > 0 ? 'call' : 'check' };
    else if (!L.canRaise) out.action = { type: L.toCall > 0 ? 'call' : 'check' };
    else out.action = { type: 'raise', to: legalTo(L, A.to) };
    out.frac = A.to ? (A.to - L.myBet) / Math.max(1, L.pot) : 0;
    out.solverInfo = { raw: rawProbs.map(function (p) { return +p.toFixed(3); }), it: sol.t, ms: sol.ms, hands: sol.H.map(function (x) { return x.n; }), forced: true, three: true };
    return out;
  }

  /* overnight ov-multi: n-way postflop solve (CONFIG.mwnOn; see CONFIG.mwn) */
  function mwnWants(h, nLive) {
    var M = CONFIG.mwn;
    if (!CONFIG.mwnOn || !M || nLive < 3 || nLive > M.maxN) return false;
    if (nLive >= 4 || CONFIG.mwnAll3) return true;
    for (var i = 0; i < h.p.length; i++) if (h.p[i].inHand && !h.p[i].folded && h.p[i].allIn) return true;
    return false;
  }
  function uneven3(st, h) { // (v3-bughunt, bhUneven3) nobody all-in, and the shortest stack is not the game the two others play
    if (!(CONFIG.bhUneven3 > 0) || !CONFIG.mwn) return false;
    var v = liveIn(h).map(function (s) { return h.p[s].allIn ? 0 : st.seats[s].stack; }), d = liveIn(h).map(function (s) { return st.seats[s].stack + h.p[s].bet; }).sort(function (a, b) { return a - b; });
    return Math.min.apply(null, v) > 0 && (h.currentBet > d[0] || d[0] < CONFIG.bhUneven3 * d[1]);
  }
  function mwnBudget(game, street, n) {
    var M = CONFIG.mwn, B = game.bench || P.EliteBench, nf = M.iterMul[n] || 0.5;
    if (B && B.iterCap) {
      var c = (B.iterCap !== true && B.iterCap.decideN && B.iterCap.decideN[street]) || M.iterCap[street];
      return { iters: Math.max(1, Math.round(c * nf * (B.capScale || 1) * (CONFIG.capMul || 1) * (CONFIG.capMulDec || 1) * (CONFIG.mwnCapMul || 1))), ms: 0 };
    }
    var sc = scale(game);
    return { iters: Math.round(CONFIG.iters * 2 * sc), ms: CONFIG.msBudget * M.msMul * sc };
  }
  function decideN(bot, game, rng, notes) {
    var st = game.state, h = st.hand, L = En.legal(st), N = h.p.length, live = liveIn(h), M = CONFIG.mwn, i, k;
    var hb = handBeliefs(game);
    if (!hb.b) { tag('post:fallback:no-beliefs'); return null; }
    streetSnap(hb, h);
    var order = live.slice().sort(function (a, b) { return ((a - h.btn + N - 1) % N) - ((b - h.btn + N - 1) % N); });
    var ranges = order.map(function (s) { return hb.snap && hb.snap[s] ? hb.snap[s] : hb.b[s]; });
    if (ranges.some(function (r) { return !r; })) { tag('post:fallback:no-beliefs'); return null; }
    for (k = h.actions.length - 1; k >= 0 && h.actions[k].type !== 'deal'; k--);
    var path = [], off = false;
    for (i = k + 1; i < h.actions.length; i++) {
      var a = h.actions[i];
      if (a.seat < 0 || a.type === 'return') continue;
      if (order.indexOf(a.seat) < 0) { if (a.type === 'bet' || a.type === 'raise') off = true; continue; } // folded since: dead money
      path.push({ kind: a.type === 'bet' || a.type === 'raise' ? 'raise' : a.type, to: a.to });
    }
    if (off) { tag('post:fallback:nway-offpath'); return null; }
    var n = order.length, stacks = [], contrib = [], bets = [], dead = [], sumC = 0, sumD = 0, sumB = 0;
    order.forEach(function (s) { var p = h.p[s]; stacks.push(st.seats[s].stack + p.bet); contrib.push(p.total - p.bet); bets.push(0); sumC += p.total - p.bet; sumB += p.bet; });
    for (i = 0; i < N; i++) if (order.indexOf(i) < 0 && h.p[i].total > 0) { dead.push(h.p[i].total); sumD += h.p[i].total; }
    var pc = L.pot - sumB, extra = pc - sumC - sumD;
    if (extra < -1e-6 || extra > 0.5 * pc) { tag('post:fallback:nway-pot'); return null; }
    var me = order.indexOf(bot.seat), must = order.map(function () { return -1; }), hole = h.holes[bot.seat], combo = C.comboIndex(hole[0], hole[1]);
    must[me] = combo;
    var bd = mwnBudget(game, h.street, n);
    var spec = { nway: true, board: h.board.slice(), pot: pc, bets: bets, stacks: stacks, contrib: contrib, dead: dead, extraDead: extra, toAct: 0, ranges: ranges, must: must, path: path,
      maxHands: M.hands[n] || 30, resid: M.resid, twin: !!(CONFIG.twin && CONFIG.twinMw), flopRunouts: M.runouts, rivers: M.rivers[n] || 8, maxRaises: M.maxRaises[n] || 1, jamRaise: !!M.jamRaise[n], maxRunouts: M.maxRunouts[n] || 12, bb: st.bb,
      iters: bd.iters, msBudget: bd.ms, rng: new P.RNG((game.botSeed ^ (h.id * 2654435761) ^ (h.actions.length * 193)) >>> 0) };
    if (P.EliteDiag) { P.EliteDiag.kind = 'decideN'; P.EliteDiag.combo = combo; }
    jamLimit(spec, true);
    var sol = P.Solver.solve3(spec), cur = sol.tree.cur;
    if (!cur || cur.p !== me) { tag('post:fallback:nway-offpath'); return null; }
    var probs = sol.curProbs(combo);
    if (!probs || sol.t < Math.min(M.minIters, bd.iters)) { tag('post:fallback:nway-budget'); return null; }
    tag('post:solverN');
    var rawProbs = probs.slice(), acts = cur.acts, mods = gearMods(bot), lean = (bot.p.aggTilt || 0) + (mods.aggr - 1);
    if (lean) {
      probs = probs.map(function (p, j) { var kd = acts[j].kind; return (kd === 'bet' || kd === 'raise' || kd === 'allin') ? p * (1 + lean) : p; });
      var t = probs.reduce(function (x, y) { return x + y; }, 0); probs = probs.map(function (p) { return p / t; });
    }
    probs = v3Drop(probs);
    var A = acts[sample(probs, rng)];
    notes.push(n + '-way solved ' + sol.t + ' it/' + sol.ms + 'ms, ' + sol.H.map(function (x) { return x.n; }).join('v') + ' hands');
    var out = { probs: {}, cls: A.kind === 'fold' ? 'fold' : (A.kind === 'check' || A.kind === 'call') ? (L.toCall > 0 ? 'call' : 'check') : 'raise', solver: true };
    acts.forEach(function (x, j) { var nm = x.kind + (x.to && x.kind !== 'call' && x.kind !== 'check' ? ' ' + x.to : ''); out.probs[nm] = +(probs[j]).toFixed(3); });
    if (A.kind === 'fold') out.action = L.toCall > 0 ? { type: 'fold' } : { type: 'check' };
    else if (A.kind === 'check' || A.kind === 'call') out.action = { type: L.toCall > 0 ? 'call' : 'check' };
    else if (!L.canRaise) out.action = { type: L.toCall > 0 ? 'call' : 'check' };
    else out.action = { type: 'raise', to: legalTo(L, A.to) };
    out.frac = A.to ? (A.to - L.myBet) / Math.max(1, L.pot) : 0;
    out.solverInfo = { raw: rawProbs.map(function (p) { return +p.toFixed(3); }), it: sol.t, ms: sol.ms, hands: sol.H.map(function (x) { return x.n; }), forced: true, nway: n };
    return out;
  }

  /* deliberate gear (Pressure Machine 'hyper', Mind-Games timed switches): not emotional, so they don't track results */
  function gearMods(bot) {
    var g = bot.psyche.eliteGear;
    return { aggr: g ? g.aggr : 1 };
  }

  /* fallback: the regular hand-reading engine run with Elite accuracy (multiway pots, off-tree preflop lines) */
  function fallback(bot, game) {
    var proxy = Object.create(bot);
    proxy.tier = 'advanced';
    proxy.p = Object.create(bot.p);
    proxy.p.leaks = {};
    var d; R.multiwayEq = mwEq; // (v3-bughunt, bhMwEq) the reads engine prices Elite's multiway spots with it too
    try { d = P.Brain.decide(proxy, game.state, game.world(), game.aiRng); } finally { R.multiwayEq = mwOld; }
    d.meta.notes = (d.meta.notes || []).concat(['reads (multiway / off-tree)']);
    return d;
  }

  /* dev-only diagnostics (P.EliteDiag, default undefined): records which path produced each decision.
     Only writes to the diag object; never touches game state or any RNG. */
  /* The path tag is also logged with every decision (meta.path, game.js hand log). */
  var curPath = null;
  function tag(path) { curPath = path; var D = P.EliteDiag; if (D) D.path = path; }
  function decide(bot, game) {
    var st = game.state, h = st.hand, rng = game.aiRng, notes = [];
    var D = P.EliteDiag;
    curPath = null;
    if (D) { D.path = null; D.pfx = null; }
    if (h.street === 0) { var bpd = bpDepth(game); if (bpd) bpLoad(bpd); } // (M1: fetch the blueprint leaves before the flop)
    var res = h.street === 0 ? preflopDecide(bot, game, rng, notes) : postflopDecide(bot, game, rng, notes);
    var path = curPath || (h.street === 0 ? 'pre:fallback:other' : 'post:fallback:other');
    if (D && D.onDecision) D.onDecision({ bot: bot, game: game, path: path, res: res, pfx: D.pfx, notes: notes });
    // browser (js/ai/compute.js): the think time was drawn when the turn started and the search ran inside it (P.EliteRT)
    var RT = P.EliteRT && P.EliteRT.seat === bot.seat && P.EliteRT.plan ? P.EliteRT.plan : null;
    if (!res) {
      var fb = fallback(bot, game); fb.meta.path = path;
      fb.think = RT ? thinkFinal(RT) : thinkTime(bot, game, null, rng); // never the reads engine's difficulty-dependent timing
      return fb;
    }
    var L = En.legal(st);
    var think = RT ? thinkFinal(RT) : thinkTime(bot, game, res, rng);
    return {
      action: res.action, think: think,
      meta: { eq: null, eqTrue: null, probs: res.probs, notes: notes, forced: false, cls: res.cls, street: h.street, potBB: L.pot / st.bb, tilt: bot.psyche.tilt, opts: [],
        path: path, solver: res.solverInfo || undefined }
    };
  }

  /* ------------------------------------------------------------------ timing: no information at all (Phase 2 flat timing)
     Elite's think time is statistically independent of its hand, its action, the decision's difficulty and the solve:
     it is drawn from a per-style distribution that depends on nothing but randomness (one lognormal from the decision
     RNG, as before, so the RNG stream is unchanged, plus a private stream seeded from the bot's own seed and public
     counters) and a slow per-bot "tempo" drift over hand numbers. Not even street, pot or facing-a-bet move it: those
     are public, but they correlate with what the bot holds and does, so they would make think time and action
     dependent. Human-like texture comes from the mixture: a long right tail (re-checking), occasional quick actions and,
     for the showman, theatrical tanks and snaps - all at random. research/elite-diagnosis.md "Phase 2 preflop
     exploitation" (flat timing; sim/bench/diag/timing_mi.js measures correlation and mutual information). */
  var TSTYLE = {
    flat:    { med: 2100, sig: 0.30, tail: 0.05, snap: 0.04, tank: 0 },
    fast:    { med: 1500, sig: 0.28, tail: 0.04, snap: 0.06, tank: 0 },
    ghost:   { med: 2000, sig: 0.12, tail: 0, snap: 0, tank: 0 },
    showman: { med: 2300, sig: 0.42, tail: 0.04, snap: 0.10, tank: 0.10 }
  };
  function thinkDraw(bot, game, rng) {
    var st = game.state, h = st.hand, T = TSTYLE[bot.p.timing] || TSTYLE.flat;
    var z = rng.lognormal(1, T.sig); // the decision RNG's single draw (same consumption as the old timing)
    var pr = new P.RNG(((game.botSeed || 7) ^ Math.imul((st.handNo || 0) + 1, 0x9e3779b1) ^ Math.imul((h ? h.actions.length : 0) + 7, 0x85ebca6b) ^ 0x51ed27) >>> 0);
    var tempo = Math.exp(0.12 * Math.sin(2 * Math.PI * ((st.handNo || 0) / 41 + ((game.botSeed || 7) % 1000) / 1000)));
    var ms = T.med * tempo * z, u = pr.next();
    if (u < T.snap) ms = 950 + pr.int(500);                                   // a quick click
    else if (u < T.snap + T.tank) ms = 3800 + pr.int(4200);                   // a theatrical tank
    else if (u < T.snap + T.tank + T.tail) ms += 1500 + pr.int(3000);        // double-checking
    return Math.round(Math.max(900, Math.min(ms, 9000)));
  }
  function thinkTime(bot, game, res, rng) { return thinkDraw(bot, game, rng); }
  /* Browser only (js/ai/compute.js): the think time is drawn when the bot's turn starts so that the search can run for it.
     It is final at that point (nothing about the decision changes it); plan.min = plan.ms is kept for compute.js. */
  function thinkPlan(bot, game) { var ms = thinkDraw(bot, game, game.aiRng); return { ms: ms, min: ms }; }
  function thinkFinal(plan) { return plan.ms !== undefined ? plan.ms : Math.round(Math.max(900, Math.min(plan.raw || 2000, 9000))); }

  /* ------------------------------------------------------------------ Learn-mode hand review (js/coach.js)
     The engine's view of one decision of game.seat, the player being reviewed. `game` is a coach view built like
     Game.eliteView for that seat (its seat view: public information plus its own two cards; a copy of the public HUD
     stats; its own tracker and store, kept up to date by preAct / postAct exactly as an Elite bot's), `bot` a persona
     with a typical Elite bot's exploitation settings, `action` what the player did. Returns the action mix the engine
     plays with that hand at that node and, where it can price them, each action's EV in chips (only differences mean
     anything): { acts: [{kind, to}], probs, ev | null, user: index of the player's action, ... }, or null (no engine
     answer: multiway 4+, off the chart). Never called by a bot; the only state it writes is the coach view's own. */
  function coachSpot(game, bot, action) {
    var st = game.state, h = st.hand, L = En.legal(st);
    if (!h || h.done || !L || L.seat !== game.seat) return null;
    return h.street === 0 ? coachPre(game, bot, action, L) : coachPost(game, bot, action, L);
  }
  function coachPre(game, bot, action, L) {
    var st = game.state, h = st.hand, seat = game.seat, bb = st.bb, hole = h.holes[seat];
    var cls = C.classOf(hole[0], hole[1]), ante = st.ante > 0, effBB = effStack(st, seat) / bb;
    var ci = icmCoach(game, action, L, cls, effBB); if (ci) return ci; // (v3-icm)
    var toks = pfHistory(st);
    if (!toks) return null;
    if (toks.spare > 0 && !toks.entered && seat !== h.sbSeat && seat !== h.bbSeat) return null; // early seat outside the chart
    var facingAllIn = L.toCall > 0 && (L.toCall >= L.stack || !L.canRaise && othersAllIn(h, seat));
    var pr = pfStrategyAt(st, toks, toks.length, cls, effBB, ante);
    var limpers = toks.filter(function (t) { return t.limp; }).length;
    if (!pr && seat === h.bbSeat && L.toCall === 0 && limpers) pr = (chart(ante, effBB, bbVsLimpKey(toks.K), toks.K) || { probs: function () { return null; } }).probs(cls);
    if (!pr) return null;
    pr = { f: pr.f || 0, c: pr.c || 0, r: pr.r || 0, a: pr.a || 0 };
    if (limpers && L.toCall > 0 && h.raises === 0 && !(CONFIG.sbOverLimp && seat === h.sbSeat)) { pr.f += pr.c; pr.c = 0; } // never over-limp (CONFIG.sbOverLimp: the SB keeps its chart completes)
    if (!L.canRaise) { pr.c += pr.r + pr.a; pr.r = pr.a = 0; }
    if (L.toCall === 0) { pr.c += pr.f; pr.f = 0; }
    var myTo = L.canRaise ? legalTo(L, raiseSize(st, h, seat, toks, effBB, ante, game, bot)) : 0;
    if (myTo >= L.maxTo) { pr.a += pr.r; pr.r = 0; }
    var Q = null, Qu = null, userTo = action && action.type === 'raise' ? Math.min(action.to, L.maxTo) : 0;
    try { Q = pfxQ(game, seat, toks, cls, effBB, ante, { myTo: (myTo || L.minTo) / bb, force: true }); } catch (e) { Q = null; }
    var extra = userTo && userTo < L.maxTo && myTo && Math.abs(userTo - myTo) > Math.max(st.bb * 0.15, 0.08 * myTo);
    if (Q && extra) { try { Qu = pfxQ(game, seat, toks, cls, effBB, ante, { myTo: userTo / bb, force: true }); } catch (e) { Qu = null; } }
    var callAmt = Math.min(L.toCall, L.stack), bf = 1;
    if (st.tour && P.Tourney && facingAllIn) bf = P.Tourney.bubbleFactor(st, seat, h.lastAggressor >= 0 ? h.lastAggressor : -1);
    var evc = null; // chip EVs (Q is in bb), relative values only
    if (Q) evc = { f: Q.eq.f, c: Q.eq.c, r: Q.eq.r, a: Q.eq.a };
    else if (facingAllIn) { // the chart's jam range and the exact all-in equity (as chartCallOff)
      var J = jamNode(st, toks, effBB, ante);
      if (J) {
        var myFinal = h.p[seat].total + callAmt, winPot = 0;
        for (var j = 0; j < h.p.length; j++) if (h.p[j].inHand) winPot += j === seat ? myFinal : Math.min(h.p[j].total, myFinal);
        evc = { f: 0, c: (R.eqVsClassWeights(cls, J.w0) * winPot - callAmt) / bb };
      }
    }
    if (evc && bf > 1 && evc.c !== undefined) evc.c -= (bf - 1) * callAmt / bb; // tournament: a lost all-in hurts more than a won one helps
    var acts = [], probs = [], ev = [], jam = userTo && userTo >= L.maxTo;
    if (Q && jam && evc.a === undefined) { try { var Qj = pfxQ(game, seat, toks, cls, effBB, ante, { myTo: L.maxTo / bb, force: true }); if (Qj && Qj.eq.r !== undefined) evc.a = Qj.eq.r; } catch (e) { /* no price */ } }
    function add(kind, to, p, q) { acts.push({ kind: kind, to: to }); probs.push(p); ev.push(q === undefined || q === null || !evc ? null : q * bb); }
    if (L.toCall > 0) add('fold', 0, pr.f, evc && evc.f);
    add(L.toCall > 0 ? 'call' : 'check', L.toCall > 0 ? h.currentBet : 0, pr.c, evc && evc.c);
    if (L.canRaise && myTo < L.maxTo && (pr.r > 0 || (evc && evc.r !== undefined) || (userTo && !jam))) add('raise', myTo, pr.r, evc && evc.r);
    if (L.canRaise && (pr.a > 0 || (evc && evc.a !== undefined) || jam)) add('allin', L.maxTo, pr.a, evc && evc.a);
    var tot = 0; probs.forEach(function (p) { tot += p; });
    if (!(tot > 0)) return null;
    probs = probs.map(function (p) { return p / tot; });
    var user = -1;
    if (action) acts.forEach(function (A, i) {
      if (action.type === 'fold' && A.kind === 'fold') user = i;
      else if ((action.type === 'call' || action.type === 'check') && (A.kind === 'call' || A.kind === 'check')) user = i;
    });
    if (userTo) {
      if (jam) acts.forEach(function (A, i) { if (A.kind === 'allin') user = i; });
      else if (extra) { add('raise', userTo, 0, Qu ? Qu.eq.r : null); acts[acts.length - 1].extra = true; user = acts.length - 1; }
      else acts.forEach(function (A, i) { if (A.kind === 'raise') user = i; });
    }
    var evOk = ev.some(function (x) { return x !== null; });
    var mdl = Q && Q.moved ? Q.model : null;
    return { street: 0, acts: acts, probs: probs, ev: evOk ? ev : null, user: user, chart: chartLabel(toks, effBB, ante), myTo: myTo, bf: bf, facingAllIn: facingAllIn,
      limpers: limpers, model: mdl, cls: cls, K: toks.K };
  }
  function coachPost(game, bot, action, L) {
    var st = game.state, h = st.hand, seat = game.seat, hole = h.holes[seat], combo = C.comboIndex(hole[0], hole[1]), two = hu(h);
    var extra = action && action.type === 'raise' ? [matchedTo(st, h, seat, Math.min(action.to, L.maxTo))] : null;
    if (two) {
      var bd = budget(game, 'decide', h.street);
      var sol = solveFor(game, seat, bd.iters, bd.ms, bot, true, { coach: { extraTo: extra } });
      if (!sol || sol.empty) return null;
      var probs = sol.rootProbs(combo);
      if (!probs) return null;
      var R0 = sol.tree.root, hi = sol.H[R0.p].pos[combo], E = sol.rootActionEVs();
      var ev = E && E.length === R0.acts.length ? E.map(function (v) { return v[hi]; }) : null;
      var hb = handBeliefs(game), oi = sol.seats;
      return { street: h.street, acts: R0.acts.map(function (A) { return { kind: A.kind, to: A.to }; }), probs: probs, ev: ev, user: action ? matchAction(sol, action, L) : -1,
        it: sol.t, safe: !!sol.safe, ranges: oi.map(function (s) { return { seat: s, w: hb.b[s] }; }) };
    }
    var live = liveIn(h), N = h.p.length, i, k;
    if (live.length !== 3 || !SEARCH.three) return null;
    for (i = 0; i < live.length; i++) if (h.p[live[i]].allIn || st.seats[live[i]].stack === 0) return null;
    var hb3 = handBeliefs(game);
    if (!hb3.b) return null;
    streetSnap(hb3, h);
    var order = live.slice().sort(function (a, b) { return ((a - h.btn + N - 1) % N) - ((b - h.btn + N - 1) % N); });
    var ranges = order.map(function (s) { return hb3.snap && hb3.snap[s] ? hb3.snap[s] : hb3.b[s]; });
    if (ranges.some(function (r) { return !r; })) return null;
    for (k = h.actions.length - 1; k >= 0 && h.actions[k].type !== 'deal'; k--);
    var path = [];
    for (i = k + 1; i < h.actions.length; i++) {
      var a = h.actions[i];
      if (a.seat < 0 || a.type === 'return') continue;
      if (order.indexOf(a.seat) < 0) { if (a.type === 'bet' || a.type === 'raise') return null; continue; }
      path.push({ kind: a.type === 'bet' || a.type === 'raise' ? 'raise' : a.type, to: a.to });
    }
    var eff = Math.min.apply(null, order.map(function (s) { return st.seats[s].stack + h.p[s].bet; }));
    var pot0 = L.pot; order.forEach(function (s) { pot0 -= h.p[s].bet; });
    var me = order.indexOf(seat), must = [-1, -1, -1];
    must[me] = combo;
    var bd3 = budget(game, 'decide3', h.street);
    var spec = { board: h.board.slice(), pot: pot0, bets: [0, 0, 0], stacks: [eff, eff, eff], toAct: 0, ranges: ranges, must: must, path: path,
      maxHands: SEARCH.threeHands, resid: SEARCH.threeResid, twin: !!(CONFIG.twin && CONFIG.twinMw), leaf: SEARCH.threeLeaf === 'k4' && (h.street !== 1 || eff >= SEARCH.k4FlopMinBB * st.bb) ? 'k4' : 'eq', flopRunouts: SEARCH.threeRunouts, rivers: SEARCH.threeRivers, bb: st.bb,
      iters: bd3.iters, msBudget: bd3.ms, extraTo: extra, rng: new P.RNG((game.botSeed ^ (h.id * 2654435761) ^ (h.actions.length * 193)) >>> 0) };
    var sol3 = P.Solver.solve3(spec), cur = sol3.tree.cur;
    if (!cur || cur.p !== me) return null;
    var p3 = sol3.curProbs(combo);
    if (!p3) return null;
    var acts = cur.acts.map(function (A) { return { kind: A.kind, to: A.to }; }), user = -1, bd = 1e18;
    var E3 = sol3.curActionEVs ? sol3.curActionEVs() : null, h3 = sol3.H[me].pos[combo];
    var ev3 = E3 && E3.length === acts.length && h3 >= 0 ? E3.map(function (v) { return v[h3]; }) : null;
    if (action) acts.forEach(function (A, j) {
      if (action.type === 'fold') { if (A.kind === 'fold') user = j; return; }
      if (action.type === 'check' || action.type === 'call') { if (A.kind === 'check' || A.kind === 'call') user = j; return; }
      if (A.kind === 'fold' || A.kind === 'check' || A.kind === 'call') return;
      var d = Math.abs(A.to - action.to); if (d < bd) { bd = d; user = j; }
    });
    return { street: h.street, acts: acts, probs: p3, ev: ev3, user: user, it: sol3.t, three: true, ranges: order.filter(function (s) { return s !== seat; }).map(function (s) { return { seat: s, w: hb3.b[s] }; }) };
  }

  /* ------------------------------------------------------------------ end of hand: opponent profiling (tilt, image) */
  function afterHand(game) {
    var st = game.state, h = st.hand, res = h.result, W = game.world(), S = store(W);
    if (!h || !res) return;
    // preflop shove frequency per raise level (0 = first in, 1 = facing one raise, 2 = facing two or more)
    var lvl = 0;
    h.actions.forEach(function (a) {
      if (a.street !== 0 || a.seat < 0 || a.type === 'sb' || a.type === 'bb' || a.type === 'ante' || a.type === 'return' || a.type === 'deal') return;
      var pj = prof(W, a.seat), L2 = Math.min(2, lvl);
      if (!pj.jo) { pj.jo = [0, 0, 0]; pj.jx = [0, 0, 0]; }
      var stackBB = h.startStacks[a.seat] / st.bb;
      if (stackBB <= 40) { pj.jo[L2]++; if ((a.type === 'raise' || a.type === 'bet') && a.allIn) pj.jx[L2]++; }
      if (a.type === 'raise' || a.type === 'bet') lvl++;
    });
    // per-node jam frequency (chartCallOff): at every chart node a seat acted at, one decayed opportunity, and a jam if
    // it went all-in there; keyed by the chart key and a depth bucket of its effective starting stack
    var toksH = pfHistory(st), dec = CONFIG.pfJamDecay || 0.97;
    if (toksH && pfxOn()) { try { pfxRecord(game, st, toksH); } catch (e) { /* never let the read break a hand */ } }
    if (toksH) toksH.forEach(function (t, i) {
      if (t.seat < 0 || t.ghost) return;
      var pj = prof(W, t.seat), kk = key(toksH, i) + '@' + jamBucket(effStackStart(st, t.seat) / st.bb);
      pj.jn = pj.jn || {};
      var e = pj.jn[kk] || (pj.jn[kk] = [0, 0]);
      e[0] = e[0] * dec + 1; e[1] = e[1] * dec + (t.t === 'a' ? 1 : 0);
    });
    if (!res.uncontested) res.shown.forEach(function (sh) {
      var jammed = h.actions.some(function (a) { return a.seat === sh && a.street === 0 && a.allIn && (a.type === 'raise' || a.type === 'bet'); });
      if (!jammed) return;
      var pj = prof(W, sh), hc = h.holes[sh];
      pj.jsp = pj.jsp || [0, 0];
      pj.jsp[0] += R.huPercentile[C.classOf(hc[0], hc[1])]; pj.jsp[1]++;
    });
    for (var s = 0; s < h.p.length; s++) {
      if (!h.p[s].inHand) continue;
      var pr = prof(W, s), vol = 0, acts = 0, agg = 0;
      h.actions.forEach(function (a) {
        if (a.seat !== s) return;
        if (a.street === 0 && (a.type === 'call' || a.type === 'raise' || a.type === 'bet')) vol = 1;
        if (a.type === 'call' || a.type === 'raise' || a.type === 'bet' || a.type === 'check' || a.type === 'fold') acts++;
        if (a.type === 'raise' || a.type === 'bet') agg++;
      });
      var aggr = acts ? agg / acts : pr.aS;
      pr.n++;
      pr.vS += (vol - pr.vS) * 0.16; pr.vL += (vol - pr.vL) / Math.min(pr.n + 4, 200);
      pr.aS += (aggr - pr.aS) * 0.16; pr.aL += (aggr - pr.aL) / Math.min(pr.n + 4, 200);
      var net = res.net[s] || 0;
      var badBeat = res.allinEq && res.allinEq[s] !== undefined && res.allinEq[s] >= 0.72 && net < 0;
      if (net <= -0.45 * h.startStacks[s] || badBeat) pr.lastBig = st.handNo;
      // tilt read (Phase 3, research/elite-diagnosis.md "Phase 3 preflop regression check and tilt"): loss pressure x
      // behavioural shift. tL = losses in starting stacks, decayed 0.85 per played pot (|net| > 1.5bb) or loss, paid back
      // by wins; an episode opens when tL >= 1.2 stacks and lasts 8 hands (tPk = its peak). The score is the pressure
      // (0 at 1.2, 1 at 1.8 stacks) times 0.1 + 0.9 x the short-vs-long VPIP/aggression shift, so a loss alone reads at most
      // 0.1: a positive read needs the player to have loosened up / sped up aggression too.
      var score = clamp((pr.vS - pr.vL) / 0.15, 0, 1) + 0.8 * clamp((pr.aS - pr.aL) / 0.2, 0, 1);
      if (pr.tL === undefined) { pr.tL = 0; pr.tPk = 0; pr.tSince = 999; }
      if (Math.abs(net) > 1.5 * st.bb || net < 0) pr.tL = Math.max(0, pr.tL * 0.85 - net / Math.max(1, h.startStacks[s]));
      pr.tSince++;
      if (pr.tL >= 1.2) { pr.tPk = pr.tSince > 8 ? pr.tL : Math.max(pr.tPk, pr.tL); pr.tSince = 0; }
      pr.tilt = pr.tSince <= 8 ? clamp((pr.tPk - 1.2) / 0.6, 0, 1) * (0.1 + 0.9 * clamp(score, 0, 1)) : 0;
      if (pr.tilt < 0.05) pr.tilt = 0;
    }
    // Phase 2 node model of every opponent in the hand: decay, counts, showdowns, timing, change point; the gifts estimated
    // during the hand are corrected with the real hand when it was shown
    if (p2model()) for (var s3 = 0; s3 < h.p.length; s3++) {
      if (s3 === game.seat || !h.p[s3].inHand) continue;
      var om3 = OMof(W, s3), hc3 = h.holes[s3], sh3 = !res.uncontested && res.shown.indexOf(s3) >= 0 && hc3 ? C.comboIndex(hc3[0], hc3[1]) : -1;
      var oe3 = null;
      if (sh3 >= 0 && S.hand && S.hand.id === h.id && S.hand.sigs) { oe3 = {}; S.hand.sigs.forEach(function (g) { if (g.seat === s3) oe3[g.idx] = g.sig[sh3] < 0.02 ? 1 : 0; }); }
      P.OppModel.endHand(om3, h, s3, sh3, prof(W, s3).lastBig === st.handNo, oe3);
      if (sh3 >= 0 && S.hand && S.hand.id === h.id && S.hand.gifts) S.hand.gifts.forEach(function (g) { if (g.seat === s3) { var d = g.gap[sh3] - g.est; om3.bud.k += d; om3.bud.g += d; } });
      om3.bud.k = Math.round(om3.bud.k * 100) / 100; om3.bud.g = Math.round(om3.bud.g * 100) / 100; om3.bud.s = Math.round(om3.bud.s * 100) / 100;
    }
    if (P.PsyRead) for (var s4 = 0; s4 < h.p.length; s4++) if (s4 !== game.seat && h.p[s4].inHand) { // (v3-psyche) recorded always, used only by CONFIG.psy
      var py = P.PsyRead.get(prof(W, s4)); py.hu = st.seats[s4].isHuman ? 1 : 0;
      P.PsyRead.endHand(py, h, s4, !res.uncontested && res.shown.indexOf(s4) >= 0 && h.holes[s4] ? C.comboIndex(h.holes[s4][0], h.holes[s4][1]) : -1, P.Equity.comboStrengths);
    }
    turnEvidence(game, S, h, res, W); // (v3-turnfix)
    if (rmOn() && S.hand && S.hand.id === h.id && S.hand.b0) for (var s4 = 0; s4 < h.p.length; s4++) { // (v3-exploit) learn from every heads-up postflop pot
      if (s4 === game.seat || !h.p[s4].inHand || !S.hand.b0[s4]) continue;
      var dd = new Uint8Array(52), own4 = h.holes[game.seat], shk = !res.uncontested && res.shown.indexOf(s4) >= 0 && h.holes[s4];
      h.board.forEach(function (c) { dd[c] = 1; }); if (own4) own4.forEach(function (c) { dd[c] = 1; });
      if (!res.uncontested) res.shown.forEach(function (q4) { if (q4 !== s4 && h.holes[q4]) h.holes[q4].forEach(function (c) { dd[c] = 1; }); });
      P.RespModel.endHand(P.RespModel.get(prof(W, s4)), h, s4, S.hand.b0[s4], shk ? C.comboIndex(shk[0], shk[1]) : -1, dd);
    }
    // image: this bot showed down a river bluff (its own image only)
    if (!res.uncontested && h.board.length === 5) {
      var strs = P.Equity.comboStrengths(h.board);
      res.shown.forEach(function (s2) {
        if (s2 !== game.seat) return;
        var riverAgg = h.actions.some(function (a) { return a.seat === s2 && a.street === 3 && (a.type === 'bet' || a.type === 'raise'); });
        if (riverAgg && strs.made[C.comboIndex(h.holes[s2][0], h.holes[s2][1])] < 0.45) S.lastShowBluff = { seat: s2, hand: st.handNo };
      });
    }
    // deliberate gears (this bot's own)
    var bot = game.bot;
    if (bot) {
      var ps = bot.psyche, g = ps.eliteGear, style = bot.p.gearStyle;
      if (g && --g.left <= 0) { ps.eliteGear = null; P.Psyche.logEvent(bot, st.handNo, 'shifts back to its baseline'); }
      if (!ps.eliteGear && style) {
        var r = new P.RNG(((ps.rs || 7) ^ (st.handNo * 40503)) >>> 0);
        if (style === 'hyper' && r.chance(0.05)) { ps.eliteGear = { aggr: 1.12, left: 12 + r.int(14), name: 'hyper' }; P.Psyche.logEvent(bot, st.handNo, 'shifts into a hyper-aggressive gear'); }
        if (style === 'timed' && st.handNo % 35 === 34) { var up = r.chance(0.5); ps.eliteGear = { aggr: up ? 1.12 : 0.9, left: 15 + r.int(10), name: up ? 'aggressive' : 'tight' }; P.Psyche.logEvent(bot, st.handNo, up ? 'deliberately opens up (timed against your adjustments)' : 'deliberately tightens up'); }
      }
    }
  }

  P.Elite = { mwEq: mwEq, CONFIG: CONFIG, decide: decide, coachSpot: coachSpot, icmJob: icmJob, rsJob: rsJob, rsStats: rsStats, rsClear: function () { rsCache = {}; rsKeys = []; }, thinkPlan: thinkPlan, preAct: preAct, postAct: postAct, afterHand: afterHand, chart: chart, pfHistory: pfHistory, extraSeats: extraSeats, pfRangeOf: pfRangeOf, pfStrategyAt: pfStrategyAt, rsAt: rsAt, rsWhy: rsWhy, rsRange: rsRange, deepTree: deepTree, harmonic: harmonic, prof: prof, store: store, pfx: { delta: pfxDelta, Q: pfxQ, stat: pfxStat, record: pfxRecord, tilt: pfxTilt }};
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
