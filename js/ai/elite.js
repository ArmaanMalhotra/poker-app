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
    // hands per side in a solve (observation solves: x obsHandsFrac). Of these, `resid` are residual strength buckets
    // that carry the whole range tail beyond the cap (solver.js buildHands), so no belief mass is ever dropped.
    // Stage 1: 230 -> 300 (pruning cost and the over-folding it caused, research/elite-diagnosis.md "Stage 1").
    maxHands: 300, obsHandsFrac: 0.85, flopRunouts: 49,
    resid: 30,
    uniformFloor: 0.015,              // "mix 1-3% uniform into opponent ranges" (safety against range collapse)
    pfN: true,                        // Stage 2.1: 6/9/10-max preflop charts (false = 5-max chart + seat mapping only)
    // Preflop jam hole (research/elite-diagnosis.md): facing an all-in on the chart, call with the chart's own vs-jam
    // node; deviate only when the jammer's per-node jam frequency is outside a 95% interval around the equilibrium one.
    // pfJamChart false = the pre-fix call-off everywhere (allInCall, no push/fold cap); pfJamDecay = per-opportunity decay of
    // the per-node counts (memory ~1/(1-d) opportunities).
    pfJamChart: true, pfJamDecay: 0.97
  };

  /* ------------------------------------------------------------------ preflop chart lookup */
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
  function pfnEntry(K, ante, depth) { // the loaded table for (size, ante, depth), or null (and a load is started)
    var id = K + (ante ? 'a' : 'n') + depth, S = P.ElitePreflopN || (P.ElitePreflopN = {});
    if (S[id] || pfnPending[id]) return S[id] || null;
    pfnPending[id] = 1;
    var file = PFN_BASE + 'pf' + id + '.js';
    try {
      if (typeof document !== 'undefined' && document.createElement) {
        var el = document.createElement('script'); el.src = file; el.async = true;
        (document.head || document.documentElement).appendChild(el);
      } else if (typeof load === 'function') load(file);
    } catch (e) { /* missing file: stay on the 5-max chart */ }
    return S[id] || null;
  }
  function pfnDepths(K, ante) { var I = P.ElitePreflopIndex, e = I && I[K]; return e ? e[ante ? 'a' : 'n'] || null : null; }
  function table(ante, K) {
    if (K && K !== 5) { // a sparse view of the depths loaded so far
      var ds = pfnDepths(K, ante), o = {}, S = P.ElitePreflopN || {};
      if (ds) ds.forEach(function (d) { var e = S[K + (ante ? 'a' : 'n') + d]; if (e) o[d] = e; });
      return Object.keys(o).length ? o : null;
    }
    var PF = P.ElitePreflop; return PF ? (ante ? PF.ante : PF.noante) : null;
  }
  function depthsOf(tb) { return Object.keys(tb).map(Number).sort(function (a, b) { return a - b; }); }
  function decode(ante, depth, key, K) {
    K = K || 5;
    var ck = (K !== 5 ? K : '') + (ante ? 'a' : 'n') + depth + ':' + key;
    if (cache[ck] !== undefined) return cache[ck];
    var d = K !== 5 ? pfnEntry(K, ante, depth) : (table(ante) || {})[depth], n = d && d.nodes[key];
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
    cache[ck] = { acts: acts, pr: pr, A: A, open: d.open, sbOpen: d.sbOpen, iso: d.iso };
    return cache[ck];
  }
  /* strategy at a tree key for a stack depth: interpolated in log-depth between the two nearest solved depths.
     returns {acts:[t...], probs(cls)->{f,c,r,a}, open,...} or null */
  function chart(ante, effBB, key, K) {
    K = K || 5;
    if (K !== 5) { // ask for the two solved depths around effBB first, so they are what gets used once loaded
      var all = pfnDepths(K, ante) || [], j0;
      for (j0 = 0; j0 < all.length && all[j0] < effBB; j0++);
      pfnEntry(K, ante, all[Math.min(j0, all.length - 1)]); if (j0 > 0) pfnEntry(K, ante, all[j0 - 1]);
    }
    var tb = table(ante, K);
    if (!tb) return null;
    var ds = depthsOf(tb), lo = ds[0], hi = ds[ds.length - 1], k;
    for (k = 0; k < ds.length; k++) { if (ds[k] <= effBB) lo = ds[k]; if (ds[k] >= effBB) { hi = ds[k]; break; } }
    if (effBB <= ds[0]) lo = hi = ds[0];
    if (effBB >= ds[ds.length - 1]) lo = hi = ds[ds.length - 1];
    var A = decode(ante, lo, key, K), B = decode(ante, hi, key, K);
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
  function pfSize(state) {
    var h = state.hand, n = 0, i, ante = state.ante > 0;
    for (i = 0; i < h.p.length; i++) if (h.p[i].inHand) n++;
    if (n <= 5 || CONFIG.pfN === false) return 5;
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
    h.actions.forEach(function (a) {
      if (off || a.street !== 0 || a.seat < 0) return;
      if (a.type === 'sb' || a.type === 'bb' || a.type === 'ante' || a.type === 'return' || a.type === 'deal') return;
      var t = a.type === 'fold' ? 'f' : (a.type === 'call' || a.type === 'check') ? 'c' : (a.allIn ? 'a' : 'r');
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
      toks.push({ t: limp ? 'f' : t, limp: limp, ghost: ghost, seat: a.seat, to: a.to, pot: a.pot, cur: a.to - (a.add || 0), stack: h.startStacks[a.seat], facing: a.facing, raiseNum: a.raiseNum });
    });
    if (off) return null;
    toks.K = K; toks.spare = spare; toks.entered = entered; toks.mapped = mapped;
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
    var K = toks.K || 5, k0 = key(toks, upto), base = chart(ante, effBB, k0, K);
    // find the most recent aggressive token before upto
    var j = -1;
    for (var q = upto - 1; q >= 0; q--) if (toks[q].t === 'r' || toks[q].t === 'a') { j = q; break; }
    if (j < 0 || toks[j].seat < 0) return base ? base.probs(cls) : null;
    var tk = toks[j], bb = state.bb;
    // tree sizes at the node where that raise happened
    var parent = chart(ante, effBB, key(toks, j), K);
    if (!parent) return base ? base.probs(cls) : null;
    var Ntree = parent.near, rAct = null;
    Ntree.acts.forEach(function (a) { if (a.t === 'r') rAct = a; });
    // sizes as pot fractions of the raise increment over the bet it faced (tk.cur = the current bet before the raise)
    var potBefore = Math.max(1, tk.pot) / bb, curBefore = tk.cur / bb, x = (tk.to / bb - curBefore) / potBefore;
    var jamTo = tk.stack / bb, B = (jamTo - curBefore) / potBefore;
    var A = rAct ? (rAct.to - curBefore) / potBefore : null;
    var alt = toks.slice(0, upto).map(function (t) { return { t: t.t, ghost: t.ghost }; });
    alt[j].t = tk.t === 'r' ? 'a' : 'r';
    var other = chart(ante, effBB, key(alt, upto), K);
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
     iterCap  deterministic bench caps (Poker.EliteBench): iterations per street of each solve kind, medians reached at
              browser settings (sim/bench/diag/iters.js; see the diagnosis doc) */
  var SEARCH = CONFIG.search = {
    leaf: 'k4', obsLeaf: 'k4', msMul: 1.9, k4FlopMinBB: 35,
    deepen: false, deepTurns: 5, deepHands: 150, deepMin: 8, deepIters: { 1: 40 },
    safe: 'all', safeTol: 0.05,
    ownSizes: null,
    three: true, threeLeaf: 'k4', threeHands: 100, threeResid: 10, threeRunouts: 10, threeRivers: 12, threeMsMul: 1.9, threeMinIters: 12,
    iterCap: { decide: { 1: 180, 2: 220, 3: 260 }, obs: { 1: 110, 2: 140, 3: 150 }, decide3: { 1: 30, 2: 60, 3: 260 } }
  };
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
  function setLeaf(mode, spec) { spec.leaf = leafFor(mode, spec); if (spec.leaf === 'eq' && mode === 'k4' && spec.msBudget) spec.msBudget /= SEARCH.msMul; }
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
    setLeaf(SEARCH.leaf, spec);
    var own = SEARCH.ownSizes && SEARCH.ownSizes[h.street];
    if (own) spec.rootSizes = own;
    // safe re-solving: the opponent's last action was a bet/raise we observed; its whole prior range may "enter" (take that
    // action) or opt out at the value of its best in-tree alternative from the observation solve (Resolve gadget)
    var sf = hb.safe;
    if (sf && sf.idx === h.actions.length && sf.seat === opp && SEARCH.safe !== 'off' && (SEARCH.safe === 'all' || sf.off)) {
      var alt = new Float64Array(NC); for (var k = 0; k < NC; k++) alt[k] = sf.alt[k] + sf.added;
      spec.ranges = me === 0 ? [ranges[0], sf.prior] : [sf.prior, ranges[1]];
      spec.gadget = { p: 1 - me, alt: alt };
    }
    var sol;
    if (SEARCH.deepen && h.street === 1 && spec.leaf === 'eq' && L.toCall >= 0) {
      var B = game.bench || P.EliteBench, ms0 = spec.msBudget;
      spec.msBudget = 0;
      sol = P.Solver.search(spec, [{ iters: iters, frac: 0.35 }, { depth: 1, leaf: 'k4', chanceN: { 2: SEARCH.deepTurns }, sizesBy: { 2: { bet: [0.5, 1.0], raise: [3.0] } }, maxHands: SEARCH.deepHands,
        resid: Math.round(SEARCH.deepHands / 10), iters: B && B.iterCap ? Math.round(SEARCH.deepIters[1] * (B.capScale || 1)) : 100000, min: SEARCH.deepMin }]).run(B && B.iterCap ? 0 : ms0 * SEARCH.msMul);
    } else sol = P.Solver.solve(spec);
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
        if (a >= 0 && actor !== game.seat && action.type === 'raise' && SEARCH.safe !== 'off') pend.safe = safeInfo(sol, a, action, L, h, actor);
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
  /* safe re-solving data for an observed bet/raise (action index a of the observation solve): the actor's prior range,
     and per combo the value (chips relative to the actor's node, per unit of compatible mass) of its best other root
     action - what the hand was guaranteed without taking this one. off = the size is not one of the tree's sizes. */
  function safeInfo(sol, a, action, L, h, actor) {
    var ev = sol.rootActionEVs(), R = sol.tree.root, Hh = sol.H[R.p], alt = new Float64Array(NC), k, x, best;
    var bestH = new Float64Array(Hh.n);
    for (x = 0; x < Hh.n; x++) { best = -1e18; for (k = 0; k < R.acts.length; k++) if (k !== a && ev[k][x] > best) best = ev[k][x]; bestH[x] = best; }
    for (k = 0; k < NC; k++) alt[k] = Hh.map[k] >= 0 ? bestH[Hh.map[k]] : 0;
    var sp = {}, q; for (q in sol.spec) sp[q] = sol.spec[q];
    sp.extraTo = null; sp.leaf = 'eq';
    var tos = P.Solver.buildTree(sp).root.acts.filter(function (A) { return A.kind !== 'fold' && A.kind !== 'check' && A.kind !== 'call'; }).map(function (A) { return A.to; });
    var to = Math.min(action.to, L.maxTo), dmin = 1e18;
    tos.forEach(function (t) { dmin = Math.min(dmin, Math.abs(t - to)); });
    return { seat: actor, prior: null, alt: alt, added: to - h.p[actor].bet, off: dmin > SEARCH.safeTol * L.pot, dist: dmin / Math.max(1, L.pot) };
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
    setLeaf(SEARCH.obsLeaf, spec);
    return P.Solver.solve(spec);
  }
  function scale(game) { return Math.max(0.15, Math.min(1, game.trialScale || 1)); }
  /* iterations and wall-clock budget of a solve: kind 'decide' | 'obs', street 1..3 */
  function budget(game, kind, street, frac) {
    var B = game.bench || P.EliteBench, f = frac || 1;
    if (B && B.iterCap) {
      var caps = B.iterCap === true ? SEARCH.iterCap : B.iterCap, c = caps[kind] && caps[kind][street];
      return { iters: Math.max(1, Math.round((c || SEARCH.iterCap[kind][street]) * f * (B.capScale || 1))), ms: 0 };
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
    if (pend.safe && !h.p[s].folded) { pend.safe.prior = Float32Array.from(hb.b[s]); pend.safe.idx = h.actions.length; hb.safe = pend.safe; } // prior = belief before this action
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
    var toks = pfHistory(st);
    if (!toks) { tag('pre:fallback:extra-seat-entered'); return null; } // too many early entrants to map onto the chart
    // a spare early seat (more dealt in than the chart has seats), first in: reads engine (fallback)
    if (toks.spare > 0 && !toks.entered && seat !== h.sbSeat && seat !== h.bbSeat) { notes.push('early seat outside the ' + toks.K + '-max chart'); tag('pre:fallback:early-seat'); return null; }
    var facingAllIn = L.toCall > 0 && (L.toCall >= L.stack || !L.canRaise && othersAllIn(h, seat));
    if (facingAllIn || lastAggAllIn(h)) {
      var cco = CONFIG.pfJamChart !== false ? chartCallOff(bot, game, toks, cls, effBB, ante, notes) : null;
      if (cco) { tag('pre:allin-chart'); return cco; }
      var aic = allInCall(bot, game, cls, notes) || null; tag(aic ? 'pre:allin-call' : 'pre:fallback:allin-noranges'); return aic;
    }
    var pr = pfStrategyAt(st, toks, toks.length, cls, effBB, ante);
    var limpers = toks.filter(function (t) { return t.limp; }).length;
    if (!pr && seat === h.bbSeat && L.toCall === 0 && limpers) { pr = (chart(ante, effBB, bbVsLimpKey(toks.K), toks.K) || { probs: function () { return null; } }).probs(cls); tag('pre:chart:bb-vs-limp'); }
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
    if (P.EliteDiag) { P.EliteDiag.pfK = toks.K; P.EliteDiag.pfMapped = toks.mapped; }
    var probs = keys.map(function (t) { return (pr[t] || 0) / tot; });
    var t = keys[sample(probs, rng)];
    notes.push('chart ' + (toks.K !== 5 ? toks.K + '-max ' : '') + Math.round(effBB) + 'bb');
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
  function raiseSize(st, h, seat, toks, effBB, ante) {
    var bb = st.bb, ch = chart(ante, effBB, key(toks, toks.length), toks.K), d = ch ? ch.near : null;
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
    // off the chart (Preflop jam hole): an unraised jam the solve never makes (deep first-in or over-a-limp shoves are
    // pruned from the tree). Call no wider than the heads-up push/fold Nash caller at this depth (sim/bench/diag/
    // pfjam.js nash=1: BB calls 21.7 / 14.7 / 11.4 / 8.9 / 4.2% at 20 / 30 / 40 / 50 / 100bb, ~4.3bb / depth, top
    // hands by HU equity): that caller faces the widest jam range that is ever right, so any real jammer is tighter
    if (CONFIG.pfJamChart !== false && ranges.length === 1 && h.raises <= 1 && R.huPercentile) {
      var effB = effStackStart(st, seat) / st.bb, share = clamp(4.3 / Math.max(1, effB), 0.02, 1), pc = R.huPercentile[cls];
      if (pc > share) { var capP = clamp(1 - (pc - share) / 0.02, 0, 1); if (capP < pCall) { pCall = capP; notes.push('off-chart jam: push/fold cap ' + Math.round(share * 100) + '%'); } }
    }
    notes.push('call-off EV ' + evBB.toFixed(1) + 'bb (eq ' + Math.round(eq * 100) + '%)');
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
    var ck = toks.K + '|' + (ante ? 1 : 0) + '|' + effBB.toFixed(3) + '|' + toks.map(function (t) { return t.t + t.seat + ':' + (t.to || 0) + (t.ghost ? 'g' : ''); }).join(',');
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
    for (var q = toks.length - 1; q >= 0; q--) if (toks[q].t === 'r' || toks[q].t === 'a') { if (toks[q].t === 'a' && !chart(ante, effBB, key(toks, toks.length), toks.K)) return null; break; }
    var pr = pfStrategyAt(st, toks, toks.length, cls, effBB, ante);
    if (!pr) return null;
    var tot = (pr.f || 0) + (pr.c || 0) + (pr.r || 0) + (pr.a || 0);
    if (!(tot > 0)) return null;
    var p0 = 1 - (pr.f || 0) / tot; // raising is not possible (or not modelled) facing an all-in: r/a count as a call
    var J = jamNode(st, toks, effBB, ante);
    if (!J) return null;
    // the other live ranges: anyone who has matched the bet (as allInCall), from the chart
    var others = [];
    for (var s = 0; s < h.p.length; s++) {
      if (s === seat || s === J.s || !h.p[s].inHand || h.p[s].folded) continue;
      if (!(h.p[s].allIn || h.p[s].bet >= h.currentBet)) continue;
      var wo = pfRangeOf(st, s, effStackStart(st, s) / st.bb, ante);
      if (!wo) return null;
      others.push(wo);
    }
    var callAmt = Math.min(L.toCall, L.stack), myFinal = h.p[seat].total + callAmt, winPot = 0;
    for (var j = 0; j < h.p.length; j++) if (h.p[j].inHand) winPot += j === seat ? myFinal : Math.min(h.p[j].total, myFinal);
    var bf = 1;
    if (st.tour && P.Tourney) bf = P.Tourney.bubbleFactor(st, seat, h.lastAggressor >= 0 ? h.lastAggressor : -1);
    function soft(w, b) { var rs = [w].concat(others), eq = rs.length === 1 ? R.eqVsClassWeights(cls, w) : R.multiwayEq(cls, rs); return 1 / (1 + Math.exp(-((eq * winPot - callAmt * b) / st.bb) / 0.35)); }
    var pCall = p0, fUse = J.f0, lam = CONFIG.noExploit ? 0 : clamp(2 * (bot.p.exploitWeight || 0), 0, 1);
    if (lam > 0) {
      var pj = prof(game.world(), J.s), cnt = pj.jn && pj.jn[J.key + '@' + jamBucket(effStackStart(st, J.s) / st.bb)];
      if (cnt) { var ci = wilson(cnt[1], cnt[0]); fUse = clamp(J.f0, ci[0], ci[1]); }
    }
    var model = null, c;
    if (fUse > J.f0 + 1e-9 && J.f0 < 1) { // wider: the extra jams are the strongest hands it did not jam (worst case for a caller)
      var rest = new Float64Array(169); for (c = 0; c < 169; c++) rest[c] = J.wb[c] * (1 - J.pa[c]);
      var ext = R.topOf(rest, (fUse - J.f0) / (1 - J.f0), true); model = new Float64Array(169);
      for (c = 0; c < 169; c++) model[c] = J.w0[c] + ext[c];
    } else if (fUse < J.f0 - 1e-9) model = R.topOf(J.w0, fUse / J.f0, true); // tighter: the weakest jams go first
    var shift = 0, s0 = model || bf !== 1 ? soft(J.w0, 1) : 0, sb = bf !== 1 ? soft(J.w0, bf) : s0;
    if (bf !== 1) shift = sb - s0; // bubble pressure: always
    if (model) shift += lam * (soft(model, bf) - sb);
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

  function postflopDecide(bot, game, rng, notes) {
    var st = game.state, h = st.hand, L = En.legal(st), two = hu(h);
    if (!two) {
      var nLive = liveIn(h).length;
      if (nLive === 3 && SEARCH.three) return decide3(bot, game, rng, notes);
      tag(nLive >= 4 ? 'post:fallback:multiway4' : 'post:fallback:multiway'); return null;
    }
    var bd = budget(game, 'decide', h.street);
    var sol = solveFor(game, bot.seat, bd.iters, bd.ms, bot, false), pub = sol;
    if (!sol) { tag('post:fallback:no-beliefs'); return null; }
    var hole = h.holes[bot.seat], combo = C.comboIndex(hole[0], hole[1]);
    var probs = sol.rootProbs(combo), forced = false;
    if (CONFIG.alwaysForce) probs = null; // investigation knob (bench only): decide from a forced solve every time
    if (!probs) { // our hand fell outside the solved list: re-solve with it forced in (for this decision only)
      var bf = budget(game, 'decide', h.street, CONFIG.forcedFrac);
      sol = solveFor(game, bot.seat, bf.iters, bf.ms, bot, true); forced = true;
      probs = sol && sol.rootProbs(combo);
    }
    if (!probs) { tag('post:fallback:combo-pruned'); return null; }
    tag((forced ? 'post:solver:forced' : 'post:solver') + (sol.safe ? ':safe' : ''));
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
    out.solverInfo = { raw: rawProbs.map(function (p) { return +p.toFixed(3); }), it: sol.t, ms: sol.ms, hands: [sol.H[0].n, sol.H[1].n], forced: forced, safe: !!sol.safe };
    return out;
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
      maxHands: SEARCH.threeHands, resid: SEARCH.threeResid, leaf: SEARCH.threeLeaf === 'k4' && (h.street !== 1 || eff >= SEARCH.k4FlopMinBB * st.bb) ? 'k4' : 'eq', flopRunouts: SEARCH.threeRunouts, rivers: SEARCH.threeRivers, bb: st.bb,
      iters: bd.iters, msBudget: bd.ms, rng: new P.RNG((game.botSeed ^ (h.id * 2654435761) ^ (h.actions.length * 193)) >>> 0) };
    if (P.EliteDiag) { P.EliteDiag.kind = 'decide3'; P.EliteDiag.combo = combo; }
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
    // browser (js/ai/compute.js): the think time was drawn when the turn started and the search ran inside it (P.EliteRT)
    var RT = P.EliteRT && P.EliteRT.seat === bot.seat && P.EliteRT.plan ? P.EliteRT.plan : null;
    if (!res) {
      var fb = fallback(bot, game); fb.meta.path = path;
      if (RT) fb.think = thinkFinal(RT, bot, game, { cls: fb.meta.cls, frac: fb.action.to ? (fb.action.to - En.legal(st).myBet) / Math.max(1, En.legal(st).pot) : 0 });
      return fb;
    }
    var L = En.legal(st);
    var think = RT ? thinkFinal(RT, bot, game, res) : thinkTime(bot, game, res, rng);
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
  /* Browser only (js/ai/compute.js): the same think-time distribution as thinkTime, drawn when the bot's turn starts so
     that the search can run for it. Public information only, never the hand or the solve: plan.min is a lower bound of
     the final think time (showman's action-dependent factor is applied after the decision, thinkFinal). */
  function thinkPlan(bot, game) {
    var st = game.state, h = st.hand, L = En.legal(st), style = bot.p.timing || 'flat', rng = game.aiRng;
    var potBB = L.pot / st.bb, med = 2200;
    if (h.street === 0) med = L.toCall > st.bb ? 2300 : 1600;
    else med = 2000 + 350 * h.street;
    if (L.toCall > 0 && h.street > 0) med *= 1.15;
    if (potBB > 25) med *= 1.25;
    if (style === 'ghost') { var g = Math.round(rng.lognormal(med, 0.18)); return { ms: g, min: g }; }
    if (style === 'fast') med *= 0.75;
    var raw = rng.lognormal(med, 0.3), lo = style === 'showman' && h.street > 0 ? 0.75 : 1;
    return { raw: raw, style: style, min: Math.round(Math.max(900, Math.min(raw * lo, 9000))) };
  }
  function thinkFinal(plan, bot, game, res) {
    if (plan.ms !== undefined) return plan.ms;
    var st = game.state, f = 1;
    if (plan.style === 'showman' && st.hand.street > 0) {
      var early = st.handNo < 40, strong = res.cls === 'raise' && (res.frac || 0) >= 0.6;
      f = early ? (strong ? 1.5 : 0.75) : (strong ? 0.75 : 1.5);
    }
    return Math.round(Math.max(900, Math.min(plan.raw * f, 9000)));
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

  P.Elite = { CONFIG: CONFIG, decide: decide, thinkPlan: thinkPlan, preAct: preAct, postAct: postAct, afterHand: afterHand, chart: chart, pfHistory: pfHistory, extraSeats: extraSeats, pfRangeOf: pfRangeOf, harmonic: harmonic, prof: prof };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
