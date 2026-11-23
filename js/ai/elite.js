/* Elite tier: near-equilibrium play with a thin, safe layer of exploitation and "elite" psychology.
   (Research notes: research/elite_ai_techniques.md, gto_reference_numbers.md, elite_psychology.md.)

   Table size: the preflop charts are 5-max; at 6-10 handed tables the last five seats use them and the earlier
              seats are handled by the fallback (see extraSeats / pfHistory).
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
              plus a small uniform floor. Multiway pots fall back to the regular hand-reading engine, run with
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
    // hands per side in a solve (observation solves: x obsHandsFrac). Of these, `resid` are residual strength buckets
    // that carry the whole range tail beyond the cap (solver.js buildHands), so no belief mass is ever dropped.
    // Stage 1: 230 -> 300 (pruning cost and the over-folding it caused, research/elite-diagnosis.md "Stage 1").
    maxHands: 300, obsHandsFrac: 0.85, flopRunouts: 49,
    resid: 30,
    uniformFloor: 0.015               // "mix 1-3% uniform into opponent ranges" (safety against range collapse)
  };

  /* ------------------------------------------------------------------ preflop chart lookup */
  var DIG = '0123456789abcdefghijklmnopqrstuvwxyz';
  var cache = {};
  function table(ante) { var PF = P.ElitePreflop; return PF ? (ante ? PF.ante : PF.noante) : null; }
  function depthsOf(tb) { return Object.keys(tb).map(Number).sort(function (a, b) { return a - b; }); }
  function decode(ante, depth, key) {
    var ck = (ante ? 'a' : 'n') + depth + ':' + key;
    if (cache[ck] !== undefined) return cache[ck];
    var tb = table(ante), d = tb && tb[depth], n = d && d.nodes[key];
    if (!n) { cache[ck] = null; return null; }
    var acts = n[0].split(' ').map(function (s) { return { t: s[0], to: s.length > 1 ? +s.slice(1) : 0 }; });
    var A = acts.length, pr = new Float32Array(169 * A), s = n[1];
    for (var c = 0; c < 169; c++) {
      var left = 1;
      for (var a = 0; a < A - 1; a++) { var q = DIG.indexOf(s[c * (A - 1) + a]) / 35; pr[c * A + a] = q; left -= q; }
      pr[c * A + A - 1] = Math.max(0, left);
    }
    cache[ck] = { acts: acts, pr: pr, A: A, open: d.open, sbOpen: d.sbOpen, iso: d.iso };
    return cache[ck];
  }
  /* strategy at a tree key for a stack depth: interpolated in log-depth between the two nearest solved depths.
     returns {acts:[t...], probs(cls)->{f,c,r,a}, open,...} or null */
  function chart(ante, effBB, key) {
    var tb = table(ante);
    if (!tb) return null;
    var ds = depthsOf(tb), lo = ds[0], hi = ds[ds.length - 1], k;
    for (k = 0; k < ds.length; k++) { if (ds[k] <= effBB) lo = ds[k]; if (ds[k] >= effBB) { hi = ds[k]; break; } }
    if (effBB <= ds[0]) lo = hi = ds[0];
    if (effBB >= ds[ds.length - 1]) lo = hi = ds[ds.length - 1];
    var A = decode(ante, lo, key), B = decode(ante, hi, key);
    if (!A && !B) return null;
    if (!A) A = B; if (!B) B = A;
    var w = lo === hi ? 0 : (Math.log(effBB) - Math.log(lo)) / (Math.log(hi) - Math.log(lo));
    return {
      depth: w < 0.5 ? lo : hi, near: w < 0.5 ? A : B,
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

  /* Table size. The solved tree is 5-max (UTG, CO, BTN, SB, BB). With fewer than 5 dealt in, the missing seats are
     folds in front. With more than 5 (6-10 handed), the LAST five seats in preflop order (UTG-equivalent .. BB)
     map onto the tree and the earlier "extra" seats sit in front of it: their folds are dropped, and any voluntary
     action by one of them takes the hand off the tree. extraSeats(h) = those early seats, in action order. */
  function extraSeats(h) {
    var N = h.p.length, order = [], k, s;
    for (k = 1; k <= N; k++) { s = (h.bbSeat + k) % N; if (h.p[s].inHand) order.push(s); } // UTG first .. BB last
    return order.length > 5 ? order.slice(0, order.length - 5) : [];
  }
  /* preflop action tokens so far, as the solved tree sees them (missing seats = folds in front);
     null when an extra early seat (6+ handed) has acted voluntarily: the line is off the solved tree */
  function pfHistory(state) {
    var h = state.hand, n = 0, i, N = h.p.length;
    for (i = 0; i < N; i++) if (h.p[i].inHand) n++;
    var toks = [], extra = extraSeats(h), off = false;
    for (i = 0; i < 5 - n; i++) toks.push({ t: 'f', seat: -1 });
    h.actions.forEach(function (a) {
      if (off || a.street !== 0 || a.seat < 0) return;
      if (a.type === 'sb' || a.type === 'bb' || a.type === 'ante' || a.type === 'return' || a.type === 'deal') return;
      if (extra.indexOf(a.seat) >= 0) { if (a.type !== 'fold') off = true; return; }
      var t = a.type === 'fold' ? 'f' : (a.type === 'call' || a.type === 'check') ? 'c' : (a.allIn ? 'a' : 'r');
      // open-limps (not in the solved tree, where only the SB may limp): treat the limper as dead money and
      // play on as if it had folded (isolation raises are sized up per limper in raiseSize())
      var limp = t === 'c' && a.raiseNum === 0 && a.seat !== h.sbSeat && a.seat !== h.bbSeat;
      toks.push({ t: limp ? 'f' : t, limp: limp, seat: a.seat, to: a.to, pot: a.pot, cur: a.to - (a.add || 0), stack: h.startStacks[a.seat], facing: a.facing, raiseNum: a.raiseNum });
    });
    return off ? null : toks;
  }
  function key(toks, upto) { var s = ''; for (var i = 0; i < upto; i++) s += toks[i].t; return s; }

  /* pseudo-harmonic mapping: probability that a bet of x (pot fractions) is treated as the smaller size a (vs b) */
  function harmonic(a, b, x) {
    if (x <= a) return 1; if (x >= b) return 0;
    return (b - x) * (1 + a) / ((b - a) * (1 + x));
  }

  /* Strategy for a class at preflop decision index `upto` of the history (the decision *after* toks[0..upto-1]).
     If the last opponent raise was a non-standard size, blend the "raise" and "all-in" branches. */
  function pfStrategyAt(state, toks, upto, cls, effBB, ante) {
    var k0 = key(toks, upto), base = chart(ante, effBB, k0);
    // find the most recent aggressive token before upto
    var j = -1;
    for (var q = upto - 1; q >= 0; q--) if (toks[q].t === 'r' || toks[q].t === 'a') { j = q; break; }
    if (j < 0 || toks[j].seat < 0) return base ? base.probs(cls) : null;
    var tk = toks[j], bb = state.bb;
    // tree sizes at the node where that raise happened
    var parent = chart(ante, effBB, key(toks, j));
    if (!parent) return base ? base.probs(cls) : null;
    var Ntree = parent.near, rAct = null;
    Ntree.acts.forEach(function (a) { if (a.t === 'r') rAct = a; });
    // sizes as pot fractions of the raise increment over the bet it faced (tk.cur = the current bet before the raise)
    var potBefore = Math.max(1, tk.pot) / bb, curBefore = tk.cur / bb, x = (tk.to / bb - curBefore) / potBefore;
    var jamTo = tk.stack / bb, B = (jamTo - curBefore) / potBefore;
    var A = rAct ? (rAct.to - curBefore) / potBefore : null;
    var alt = toks.slice(0, upto).map(function (t) { return { t: t.t }; });
    alt[j].t = tk.t === 'r' ? 'a' : 'r';
    var other = chart(ante, effBB, key(alt, upto));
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

  /* equilibrium preflop range of a seat implied by its actions (class weights), or null if off the tree */
  function pfRangeOf(state, seat, effBB, ante) {
    var toks = pfHistory(state), w = new Float32Array(169), c, any = false;
    if (!toks) return null; // off the tree (an extra early seat acted at a 6+ handed table)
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
        var w169 = pfRangeOf(st, s, effBB, ante), w;
        var tw = tracker ? normMax(Float32Array.from(tracker.w[s])) : null;
        if (w169) {
          w = normMax(comboFromClass(w169));
          // how this player has actually been playing (by sample size; our own range is left at equilibrium)
          var alpha = s === game.seat ? 0 : exploitAlpha(game.world(), s, 0.45);
          w = blendGeo(w, tw, alpha);
        } else w = tw || (function () { var u = new Float32Array(NC); u.fill(1); return u; })();
        b.push(floorU(w, CONFIG.uniformFloor));
      }
      S.hand.b = b;
    }
    return S.hand;
  }

  /* ------------------------------------------------------------------ postflop solving */
  function hu(h) { var L = liveIn(h); return L.length === 2 ? L : null; }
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
    var w = bot.p.exploitWeight || 0;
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
  function solveFor(game, actor, iters, ms, lockFor, forceOwn) {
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
      ranges: ranges, must: must, iters: iters, msBudget: ms, maxHands: CONFIG.maxHands, resid: CONFIG.resid, flopRunouts: CONFIG.flopRunouts,
      bb: st.bb, noRaise: !L.canRaise, rng: new P.RNG((game.botSeed ^ (h.id * 2654435761) ^ (h.actions.length * 97)) >>> 0)
    };
    if (lockFor) spec.lock = { player: 1 - me, shift: foldShift(game.world(), lockFor, opp) };
    var sol = P.Solver.solve(spec);
    sol.me = me; sol.seats = oi; sol.actionIndex = h.actions.length; sol.forced = !!forceOwn;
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
    var pend = { actor: actor, two: !!two };
    if (two) {
      var L = En.legal(st), extra = action.type === 'raise' ? [Math.min(action.to, L.maxTo)] : null, sol = null;
      // our own action: the unforced decision solve we just ran is already a public-information solve of this node
      var last = actor === game.seat ? store(game.world()).lastSolve : null;
      if (last && last.handId === h.id && last.actionIndex === h.actions.length && last.actor === actor && last.sol && !last.sol.forced) sol = last.sol;
      else sol = solveForExtra(game, actor, extra);
      if (sol) {
        var a = matchAction(sol, action, En.legal(st));
        if (a >= 0) pend.lik = actionLikelihood(sol, a, h.board);
      }
    }
    var tw = game.tracker && game.tracker.w[actor];
    pend.trBefore = tw ? Float32Array.from(tw) : null;
    return pend;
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
    return lik;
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
      maxHands: Math.round(CONFIG.maxHands * CONFIG.obsHandsFrac), resid: CONFIG.resid, flopRunouts: CONFIG.flopRunouts, bb: st.bb, noRaise: !L.canRaise, extraTo: extra,
      rng: new P.RNG((game.botSeed ^ (h.id * 2246822519) ^ (h.actions.length * 31)) >>> 0)
    };
    return P.Solver.solve(spec);
  }
  function scale(game) { return Math.max(0.15, Math.min(1, game.trialScale || 1)); }
  /* iterations and wall-clock budget of a solve: kind 'decide' | 'obs', street 1..3 */
  function budget(game, kind, street, frac) {
    var B = game.bench || P.EliteBench, f = frac || 1;
    if (B && B.iterCap) {
      var caps = B.iterCap === true ? CONFIG.iterCap : B.iterCap, c = caps[kind] && caps[kind][street];
      return { iters: Math.max(1, Math.round((c || CONFIG.iterCap[kind][street]) * f * (B.capScale || 1))), ms: 0 };
    }
    var sc = scale(game);
    return kind === 'obs' ? { iters: Math.round(CONFIG.obsIters * sc * f), ms: CONFIG.obsMsBudget * sc * f } : { iters: Math.round(CONFIG.iters * sc * f), ms: CONFIG.msBudget * sc * f };
  }

  function postAct(game, pend) {
    if (!pend) return;
    var hb = handBeliefs(game), s = pend.actor, h = game.state.hand;
    if (!hb.b || !hb.b[s]) return;
    if (h.p[s].folded) { hb.b[s] = null; return; }
    var w = hb.b[s], trA = game.tracker && game.tracker.w[s], k;
    var alpha = s === game.seat ? 0 : exploitAlpha(game.world(), s, 0.4);
    // tracker likelihood = how the HUD-stat model thinks this player's hands take this action
    var trLik = null;
    if (pend.trBefore && trA) {
      trLik = new Float32Array(NC);
      for (k = 0; k < NC; k++) trLik[k] = pend.trBefore[k] > 1e-9 ? trA[k] / pend.trBefore[k] : 0;
      normMax(trLik);
    }
    if (pend.lik) {
      for (k = 0; k < NC; k++) {
        var le = pend.lik[k], lt = trLik ? trLik[k] : le;
        w[k] *= (1 - alpha) * le + alpha * lt;
      }
    } else if (trLik) for (k = 0; k < NC; k++) w[k] *= trLik[k];
    normMax(w); floorU(w, CONFIG.uniformFloor * 0.5);
  }

  /* ------------------------------------------------------------------ decision */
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
    // extra early seat at a 6+ handed table: not on the 5-max tree -> reads engine (fallback)
    if (extraSeats(h).indexOf(seat) >= 0) { notes.push('early seat outside the 5-max chart'); tag('pre:fallback:early-seat'); return null; }
    var toks = pfHistory(st);
    if (!toks) { tag('pre:fallback:extra-seat-entered'); return null; } // an extra early seat entered the pot: off the solved tree
    var facingAllIn = L.toCall > 0 && (L.toCall >= L.stack || !L.canRaise && othersAllIn(h, seat));
    if (facingAllIn || lastAggAllIn(h)) { var aic = allInCall(bot, game, cls, notes) || null; tag(aic ? 'pre:allin-call' : 'pre:fallback:allin-noranges'); return aic; }
    var pr = pfStrategyAt(st, toks, toks.length, cls, effBB, ante);
    var limpers = toks.filter(function (t) { return t.limp; }).length;
    if (!pr && seat === h.bbSeat && L.toCall === 0 && limpers) { pr = (chart(ante, effBB, 'fffc') || { probs: function () { return null; } }).probs(cls); tag('pre:chart:bb-vs-limp'); }
    if (!pr) { tag('pre:fallback:off-tree'); return null; } // off the solved tree (odd lines): caller falls back to the reads engine
    if (limpers && L.toCall > 0 && h.raises === 0) { pr.f += pr.c; pr.c = 0; } // never over-limp
    if (limpers) notes.push(limpers + ' limper' + (limpers > 1 ? 's' : '') + ' treated as dead money');
    // archetype lean (small): pressure players widen raises a touch, balanced by keeping value hands
    var lean = bot.p.aggTilt || 0;
    if (lean) { pr.r *= 1 + lean; pr.a *= 1 + lean * 0.5; }
    var mods = gearMods(bot);
    pr.r *= mods.aggr; pr.a *= mods.aggr;
    exploitPreflop(bot, game, pr, notes);
    var keys = ['f', 'c', 'r', 'a'].filter(function (t) {
      if (t === 'f') return L.toCall > 0;
      if (t === 'r' || t === 'a') return L.canRaise;
      return true;
    });
    var tot = 0; keys.forEach(function (t) { tot += pr[t] || 0; });
    if (tot <= 0) { tag('pre:fallback:no-legal-mass'); return null; }
    if (P.EliteDiag && !P.EliteDiag.path) tag(limpers ? 'pre:chart:limpers' : 'pre:chart');
    var probs = keys.map(function (t) { return (pr[t] || 0) / tot; });
    var t = keys[sample(probs, rng)];
    notes.push('chart ' + Math.round(effBB) + 'bb');
    var out = { probs: {}, cls: t };
    keys.forEach(function (k, i) { out.probs[k === 'f' ? 'fold' : k === 'c' ? (L.toCall > 0 ? 'call' : 'check') : k === 'r' ? 'raise' : 'allin'] = probs[i]; });
    if (t === 'f') out.action = { type: 'fold' };
    else if (t === 'c') out.action = { type: L.toCall > 0 ? 'call' : 'check' };
    else if (t === 'a') out.action = { type: 'raise', to: L.maxTo };
    else out.action = { type: 'raise', to: legalTo(L, raiseSize(st, h, seat, toks, effBB, ante)) };
    return out;
  }
  function othersAllIn(h, seat) { for (var i = 0; i < h.p.length; i++) if (i !== seat && h.p[i].inHand && !h.p[i].folded && !h.p[i].allIn) return false; return true; }
  function lastAggAllIn(h) {
    for (var k = h.actions.length - 1; k >= 0; k--) { var a = h.actions[k]; if (a.street !== 0) return false; if (a.type === 'raise' || a.type === 'bet') return !!a.allIn; }
    return false;
  }
  /* Preflop exploitation: how much do the observed tendencies of the players involved change each action's EV?
     Delta = EV(observed stats) - EV(population priors) from the regular EV model; using the difference cancels the
     model's own biases, so against a "typical" player the chart is left alone. Tilt = exp(gamma * delta / bb). */
  function exploitPreflop(bot, game, pr, notes) {
    var w = bot.p.exploitWeight || 0;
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
  function raiseSize(st, h, seat, toks, effBB, ante) {
    var bb = st.bb, ch = chart(ante, effBB, key(toks, toks.length)), d = ch ? ch.near : null;
    var level = 0; toks.forEach(function (t) { if (t.t === 'r' || t.t === 'a') level++; });
    var cur = h.currentBet;
    if (level === 0) {
      var limped = toks.some(function (t) { return t.t === 'c' || t.limp; }), nl = toks.filter(function (t) { return t.limp; }).length;
      if (seat === h.bbSeat && limped) return rnd5(((d ? d.iso : 3.5) + nl) * bb);
      if (seat === h.sbSeat) return rnd5(((d ? d.sbOpen : 3) + nl) * bb);
      return rnd5(((d ? d.open : 2.2) + (nl ? 1.5 + nl : 0)) * bb);   // isolate limpers bigger
    }
    var callers = 0; for (var i = 0; i < h.p.length; i++) if (i !== seat && h.p[i].inHand && !h.p[i].folded && h.p[i].bet === cur) callers++;
    callers = Math.max(0, callers - 1);
    if (level === 1) return rnd5(((seat === h.sbSeat || seat === h.bbSeat) ? 3.7 : 3.0) * cur + callers * cur);
    return rnd5(2.2 * cur);
  }

  /* facing an all-in preflop: exact equity vs the jammer's range (equilibrium + what this player really does) */
  function allInCall(bot, game, cls, notes) {
    var st = game.state, h = st.hand, L = En.legal(st), seat = bot.seat, ante = st.ante > 0;
    var ranges = [];
    for (var s = 0; s < h.p.length; s++) {
      if (s === seat || !h.p[s].inHand || h.p[s].folded) continue;
      // only the shover and anyone who has already matched the bet are live; players still to act (including an
      // opener now facing the shove) usually fold, so their chips are just dead money
      var matchedIt = h.p[s].allIn || h.p[s].bet >= h.currentBet;
      if (!matchedIt) continue;
      var eff = effStackStart(st, s) / st.bb, w = pfRangeOf(st, s, eff, ante);
      var trW = jamRange(game, st, h, s, eff, ante, w) || R.classWeights(game.tracker.w[s], null);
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
    var eq = ranges.length === 1 ? R.eqVsClassWeights(cls, ranges[0]) : R.multiwayEq(cls, ranges);
    var callAmt = Math.min(L.toCall, L.stack);
    var winPot = 0;
    var myFinal = h.p[seat].total + callAmt;
    for (var j = 0; j < h.p.length; j++) if (h.p[j].inHand) winPot += j === seat ? myFinal : Math.min(h.p[j].total, myFinal); // (antes are in totals)
    var bf = 1;
    if (st.tour && P.Tourney) { var v = h.lastAggressor >= 0 ? h.lastAggressor : -1; bf = P.Tourney.bubbleFactor(st, seat, v); }
    var ev = eq * winPot - callAmt * bf - (bf - 1) * 0;
    var evBB = ev / st.bb, pCall = 1 / (1 + Math.exp(-evBB / 0.35));
    notes.push('call-off EV ' + evBB.toFixed(1) + 'bb (eq ' + Math.round(eq * 100) + '%)');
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

  function postflopDecide(bot, game, rng, notes) {
    var st = game.state, h = st.hand, L = En.legal(st), two = hu(h);
    if (!two) { tag('post:fallback:multiway'); return null; }
    var bd = budget(game, 'decide', h.street);
    var sol = solveFor(game, bot.seat, bd.iters, bd.ms, bot, false), pub = sol;
    if (!sol) { tag('post:fallback:no-beliefs'); return null; }
    var hole = h.holes[bot.seat], combo = C.comboIndex(hole[0], hole[1]);
    var probs = sol.rootProbs(combo), forced = false;
    if (!probs) { // our hand fell outside the solved list: re-solve with it forced in (for this decision only)
      var bf = budget(game, 'decide', h.street, CONFIG.forcedFrac);
      sol = solveFor(game, bot.seat, bf.iters, bf.ms, bot, true); forced = true;
      probs = sol && sol.rootProbs(combo);
    }
    if (!probs) { tag('post:fallback:combo-pruned'); return null; }
    tag(forced ? 'post:solver:forced' : 'post:solver');
    var rawProbs = probs.slice();
    var acts = sol.tree.root.acts, mods = gearMods(bot), lean = (bot.p.aggTilt || 0) + (mods.aggr - 1);
    if (lean) {
      probs = probs.map(function (p, a) { var k = acts[a].kind; return (k === 'bet' || k === 'raise' || k === 'allin') ? p * (1 + lean) : p; });
      var t = probs.reduce(function (x, y) { return x + y; }, 0); probs = probs.map(function (p) { return p / t; });
    }
    var a = sample(probs, rng), A = acts[a];
    // sol = the public-information solve (used for our own range update); decSol = the one we decided from
    store(game.world()).lastSolve = { handId: h.id, actionIndex: h.actions.length, actor: bot.seat, sol: pub, decSol: sol };
    notes.push('solved ' + sol.t + ' it/' + sol.ms + 'ms, ' + sol.H[0].n + 'v' + sol.H[1].n + ' hands');
    var out = { probs: {}, cls: A.kind === 'fold' ? 'fold' : (A.kind === 'check' || A.kind === 'call') ? (L.toCall > 0 ? 'call' : 'check') : 'raise', solver: true };
    acts.forEach(function (x, i) { var nm = x.kind + (x.to && x.kind !== 'call' && x.kind !== 'check' ? ' ' + x.to : ''); out.probs[nm] = +(probs[i]).toFixed(3); });
    if (A.kind === 'fold') out.action = { type: 'fold' };
    else if (A.kind === 'check' || A.kind === 'call') out.action = { type: L.toCall > 0 ? 'call' : 'check' };
    else out.action = { type: 'raise', to: legalTo(L, A.to) };
    out.frac = A.to ? (A.to - L.myBet) / Math.max(1, L.pot) : 0;
    out.solverInfo = { raw: rawProbs.map(function (p) { return +p.toFixed(3); }), it: sol.t, ms: sol.ms, hands: [sol.H[0].n, sol.H[1].n], forced: forced };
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
    var d = P.Brain.decide(proxy, game.state, game.world(), game.aiRng);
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
    var res = h.street === 0 ? preflopDecide(bot, game, rng, notes) : postflopDecide(bot, game, rng, notes);
    var path = curPath || (h.street === 0 ? 'pre:fallback:other' : 'post:fallback:other');
    if (D && D.onDecision) D.onDecision({ bot: bot, game: game, path: path, res: res, pfx: D.pfx, notes: notes });
    if (!res) { var fb = fallback(bot, game); fb.meta.path = path; return fb; }
    var L = En.legal(st);
    var think = thinkTime(bot, game, res, rng);
    return {
      action: res.action, think: think,
      meta: { eq: null, eqTrue: null, probs: res.probs, notes: notes, forced: false, cls: res.cls, street: h.street, potBB: L.pot / st.bb, tilt: bot.psyche.tilt, opts: [],
        path: path, solver: res.solverInfo || undefined }
    };
  }

  /* ------------------------------------------------------------------ timing: public information only */
  function thinkTime(bot, game, res, rng) {
    var st = game.state, h = st.hand, L = En.legal(st), style = bot.p.timing || 'flat';
    var potBB = L.pot / st.bb, med = 2200;
    if (h.street === 0) med = L.toCall > st.bb ? 2300 : 1600;
    else med = 2000 + 350 * h.street;
    if (L.toCall > 0 && h.street > 0) med *= 1.15;
    if (potBB > 25) med *= 1.25;
    if (style === 'ghost') return Math.round(rng.lognormal(med, 0.18));          // fixed distribution per street
    if (style === 'fast') med *= 0.75;
    if (style === 'showman') {
      // early on its timing "tells" are genuine (quick when weak, slow when strong); later they are reversed
      var early = st.handNo < 40, strong = res.cls === 'raise' && (res.frac || 0) >= 0.6;
      if (h.street > 0) med *= (early ? (strong ? 1.5 : 0.75) : (strong ? 0.75 : 1.5));
    }
    var ms = rng.lognormal(med, 0.3);
    return Math.round(Math.max(900, Math.min(ms, 9000)));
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
      var score = clamp((pr.vS - pr.vL) / 0.15, 0, 1) + 0.8 * clamp((pr.aS - pr.aL) / 0.2, 0, 1);
      var recent = st.handNo - pr.lastBig <= 20;
      pr.tilt = recent && score >= 1.0 ? clamp(score / 2.2, 0, 1) : pr.tilt * 0.85;
      if (pr.tilt < 0.05) pr.tilt = 0;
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

  P.Elite = { CONFIG: CONFIG, decide: decide, preAct: preAct, postAct: postAct, afterHand: afterHand, chart: chart, pfHistory: pfHistory, extraSeats: extraSeats, pfRangeOf: pfRangeOf, harmonic: harmonic, prof: prof };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
