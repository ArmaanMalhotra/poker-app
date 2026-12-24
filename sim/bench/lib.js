/* Phase 0 adversary benchmark: shared core (run from the poker/ directory with jsc).
   load('sim/bench/lib.js') then use BENCH.*

   - loads the game exactly as the simulators do (real js/ai/elite.js and js/ai/solver.js)
   - seats arbitrary "policies" in a P.Game without touching js/game.js: a seat whose bot carries a `bench`
     object is driven by bench.act(game, seat) instead of game.decideBot(); every action still goes through
     game.apply(), so the engine, the opponent-model stats and Elite's own range tracking see it normally.
     The placeholder bot under a scripted/LBR seat is an Intermediate 'tag' (tier !== 'elite', so Elite treats
     it as an exploitable non-elite opponent, which is what a human is).
   - cash-style play: every stack is reset to the chosen depth before every hand
   - duplicate deals: the button seat and the deck for hand k of block b depend only on (seed, b, k), so each
     rotation of the line-up replays exactly the same cards to the same seats
   - AIVAT-lite chance correction (see aivatCorrections)
   - deterministic Elite (Stage 1): makeGame passes spec.eliteBench to the Game; with { iterCap: true } every Elite solve
     stops at a fixed iteration count per street (P.Elite.CONFIG.iterCap, roughly what a laptop reaches at browser
     settings) instead of on the wall clock, so a run is bit-reproducible whatever the machine load. dup.js uses it by
     default (det=1).
   - per-hand RNG streams (pairing fix, opt-in: spec.reseed / dup.js rs=1, the det=1 default): the game's controller RNG
     (g.aiRng: Brain sampling, Elite's mixed-strategy draw and think time, the call-off coin) is otherwise one stream for
     the whole session, so after the first decision that differs between two paired runs (on/off, A/B) every later
     random draw differs too. With reseed, prepHand derives a hand seed from the deal seed, and before every decision
     g.aiRng (and a scripted/LBR seat's own rng) is replaced by a fresh stream keyed (hand seed, seat, that seat's
     decision ordinal in the hand); between decisions it is a per-hand "misc" stream (hand-end chat, all-in display
     equities, Elite observation calls). Paired runs then share every draw until their own decisions differ, and
     re-synchronise at the next hand. Only the RNG seed changes, no bot sees more information; js/ is untouched (the
     shipped game never sets g.__benchRs). dup.js also reseeds its AIVAT Monte-Carlo stream per deal, so identical
     hands get identical corrections in both runs.
   - old Elite side by side (Stage 1 A/B): loadOld(dir) loads another copy of solver.js + elite.js (e.g. git HEAD) into
     its own namespace; a seat with policy { tier: 'elite', impl: OLD } is then played by that copy (Game bot.impl). */
var BENCH = (function () {
  'use strict';
  var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
    'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
    'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js'];
  var P = null;
  var args = {};
  if (globalThis.arguments) Array.prototype.slice.call(globalThis.arguments).forEach(function (a) { var kv = String(a).split('='); args[kv[0]] = kv.length > 1 ? kv.slice(1).join('=') : '1'; });
  /* jsroot=<dir>: load the game's modules from <dir> (a copy of js/, e.g. `git archive <rev> js | tar -x -C D` -> D/js)
     instead of js/, so a frozen baseline can run while js/ is being edited. Lazy-loaded data (js/ai/pf/ preflop
     charts, loaded by elite.js itself) still comes from the working tree. */
  function loadAll() {
    if (P) return P;
    var root = args.jsroot ? String(args.jsroot).replace(/\/$/, '') : null;
    FILES.forEach(function (f) { if (root && /icmpf/.test(f)) { try { load(root + f.slice(2)); } catch (e) { /* older trees have no tournament solver */ } return; } load(root ? root + f.slice(2) : f); });
    P = globalThis.Poker;
    return P;
  }

  function mix(a, b) { var h = (a ^ Math.imul(b + 0x9e3779b9, 0x85ebca6b)) >>> 0; h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0; h ^= h >>> 16; return h >>> 0; }

  /* ------------------------------------------------------------------ table set-up
     spec = { seats: [policy, ...] (policy for seat i), seed, depth, scale }
     policy = { tier: 'elite'|'advanced'|'intermediate'|..., arch: '...' }            -> the game's own bot
            | { factory: function (P, seat, game) -> bench object, name }            -> bench-driven seat */
  function makeGame(spec) {
    var P = loadAll();
    var tiers = [], archs = [];
    spec.seats.forEach(function (pol) {
      if (pol.factory) { tiers.push('intermediate'); archs.push('tag'); } else { tiers.push(pol.tier); archs.push(pol.arch || null); }
    });
    var g = new P.Game({ mode: 'sim', seed: spec.seed >>> 0, humanSeat: -1, tiers: tiers, archs: archs, trialScale: spec.scale || 1,
      sb: 25, bb: 50, startStack: spec.depth * 50, eliteBench: spec.eliteBench || null });
    spec.seats.forEach(function (pol, s) {
      if (pol.factory) { g.bots[s].bench = pol.factory(P, s, g); g.bots[s].benchName = pol.name; }
      if (pol.impl) g.bots[s].impl = pol.impl;
      if (pol.ref) g.bots[s].eliteRef = pol.ref; // frozen reference Elite (loadRef), driven through P.Elite's dispatcher
    });
    if (spec.reseed) g.__benchRs = { on: true };
    return g;
  }

  /* Load solver.js + elite.js from `dir` (e.g. an export of git HEAD) into a namespace of their own that inherits
     everything else from Poker. Their solves are made deterministic too: iteration caps per kind and street
     (`caps`, default = the medians the git-HEAD Elite (230 hands) reaches at browser settings under the same load as
     the new caps in elite.js CONFIG.iterCap, sim/bench/diag/iters.js old=...), no wall clock. Returns that Elite. */
  var OLD_CAPS = { decide: { 1: 240, 2: 240, 3: 260 }, obs: { 1: 130, 2: 150, 3: 150 } };
  function loadOld(dir, caps, capScale) {
    var P = loadAll(), NS = Object.create(P), INV = "(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}))";
    globalThis.__OLDP = NS;
    ['solver.js', 'elite.js'].forEach(function (f) {
      var src = read(dir + '/' + f);
      if (src.indexOf(INV) < 0) throw new Error('unexpected module wrapper in ' + f);
      (0, eval)(src.split(INV).join('(globalThis.__OLDP)'));
    });
    if (NS.Solver === P.Solver || NS.Elite === P.Elite) throw new Error('old modules did not load into their own namespace');
    caps = caps || OLD_CAPS;
    var base = NS.Solver, sc = capScale || 1;
    NS.Solver = Object.create(base);
    NS.Solver.solve = function (spec) {
      var street = spec.board.length === 3 ? 1 : spec.board.length === 4 ? 2 : 3, kind = spec.must && spec.must.some(function (m) { return m >= 0; }) ? 'decide' : 'obs';
      if (caps !== 'clock') { spec.iters = Math.max(1, Math.round(caps[kind][street] * sc)); spec.msBudget = 0; }
      return base.solve(spec);
    };
    return NS.Elite;
  }

  /* Frozen reference Elite ("elite-ref", roadmap M0): sim/bench/ref/<name>/js/ai/{opponentModel,solver,elite_preflop,
     elite}.js + pf/*.js are byte-identical copies of a past commit (elite-ref: js/ at 309417d; md5s in MANIFEST.md5). loadRef evaluates them
     into a namespace of their own that inherits everything else (cards, engine, equity, Brain fallback, Psyche) from
     Poker, and returns that Elite. Unlike loadOld (the old shared-store impl API) the ref speaks the current eliteView
     API, so the Game drives it exactly like P.Elite: a seat whose bot carries `eliteRef` is routed to it by the
     dispatcher that installRefDispatch puts on P.Elite.decide/preAct/postAct/afterHand/thinkPlan (bench-only, the
     shipped game never sets bot.eliteRef). Its solves follow the game's eliteBench (det=1 iteration caps from the
     ref's own frozen CONFIG.search.iterCap), its CONFIG is its own (dup.js cfg=/econf= touch only P.Elite; oppconf=
     / tgtconf= for a ref seat are applied to the ref's CONFIG). Not frozen: the shared modules listed above and the
     Game itself (game.js view construction, RangeTracker objects built by the live opponentModel.js). */
  var refs = {};
  var INV0 = "(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}))";
  function loadRef(name) {
    name = name || 'elite-ref';
    if (refs[name]) return refs[name];
    var P = loadAll(), NS = Object.create(P), key = '__REFP_' + name.replace(/\W/g, '_'), dir = 'sim/bench/ref/' + name + '/js/ai/';
    globalThis[key] = NS;
    NS.ElitePreflopN = {}; // own table of lazily loaded n-max charts (never the live one)
    function ev(path, patch) {
      var src = read(path);
      if (src.indexOf(INV0) < 0) throw new Error('unexpected module wrapper in ' + path);
      src = src.split(INV0).join('(globalThis.' + key + ')');
      if (patch) src = patch(src);
      (0, eval)(src);
    }
    ev(dir + 'opponentModel.js'); ev(dir + 'solver.js'); ev(dir + 'elite_preflop.js');
    ev(dir + 'elite.js', function (src) { // charts that are not in the snapshot must not be fetched from the live js/ai/pf/
      var a = "return 'js/ai/pf/';";
      if (src.split(a).length !== 2) throw new Error('elite-ref: chart path not found in ' + dir + 'elite.js');
      return src.replace(a, "return '" + dir + "pf/__missing__/';");
    });
    var I = NS.ElitePreflopIndex || {}, nCharts = 0;
    Object.keys(I).forEach(function (K) { ['n', 'a'].forEach(function (an) { (I[K][an] || []).forEach(function (d) { ev(dir + 'pf/pf' + K + an + d + '.js'); nCharts++; }); }); });
    ['Elite', 'Solver', 'ElitePreflop', 'ElitePreflopIndex', 'OppModel', 'Model', 'ElitePreflopN'].forEach(function (m) {
      if (!Object.prototype.hasOwnProperty.call(NS, m) || NS[m] === P[m]) throw new Error('elite-ref: ' + m + ' did not load into its own namespace');
    });
    NS.Elite.__ref = { name: name, dir: dir, charts: nCharts };
    refs[name] = NS.Elite;
    installRefDispatch();
    return NS.Elite;
  }
  /* M1 blueprint leaves for the live Elite (dup.js bp=<leafgen json> [bpabs=<abstraction dir>]): loads js/ai/bpabs.js +
     bpleaf.js, registers the table and a fast flop/turn bucket lookup from the offline tables. The leaves are used only with
     cfg=bpLeaf:true (P.Elite.CONFIG.search.bpLeaf); elite-ref's frozen solver has no 'bp' leaf and is unaffected. */
  function loadBP(leafJson, absDir) {
    var P = loadAll();
    load('js/ai/bpabs.js'); load('js/ai/bpleaf.js'); load('sim/blueprint/tables.js');
    var TB = BPTables.load(absDir || 'sim/blueprint/data/a50', true);
    P.BPAbs.data = TB.data;
    P.BPLeaf.lookup = function (board) { return board.length === 5 ? P.BPAbs.bucketsOf(board, TB.data) : TB.bucketsOf(board); };
    P.BPLeaf.register(JSON.parse(read(leafJson)));
    return P.BPLeaf;
  }
  function installRefDispatch() {
    var P = loadAll(), E = P.Elite;
    if (E.__refDispatch) return;
    ['decide', 'preAct', 'postAct', 'afterHand', 'thinkPlan'].forEach(function (nm) {
      var f = E[nm];
      if (typeof f !== 'function') return;
      E[nm] = function () {
        var a = arguments, bot = nm === 'decide' ? a[0] : a[0] && a[0].bot, R = bot && bot.eliteRef;
        if (!R) return f.apply(this, a);
        var c = bot.eliteConf, CFG = R.CONFIG, save = {}, had = {}, k;
        if (!c) return R[nm].apply(R, a);
        for (k in c) { had[k] = Object.prototype.hasOwnProperty.call(CFG, k); save[k] = CFG[k]; CFG[k] = c[k]; }
        try { return R[nm].apply(R, a); } finally { for (k in c) { if (had[k]) CFG[k] = save[k]; else delete CFG[k]; } }
      };
    });
    E.__refDispatch = true;
  }

  /* force the button to seat `btn` for the next hand and reset stacks (cash style) */
  function prepHand(g, btn, depth, dealSeed) {
    var st = g.state, N = st.seats.length;
    for (var s = 0; s < N; s++) { st.seats[s].stack = depth * st.bb; st.seats[s].busted = false; st.seats[s].place = 0; }
    // uneven=<lo>-<hi> (v3-bughunt): each seat of each deal starts with its own log-uniform stack in [lo, hi] bb (the same in every rotation)
    if (args.uneven) { var ur = args.uneven.split('-').map(Number); for (s = 0; s < N; s++) st.seats[s].stack = Math.max(1, Math.round(st.bb * ur[0] * Math.pow(ur[1] / ur[0], mix(mix(dealSeed >>> 0, 0x57ac), s) / 4294967296))); }
    if (N === 2) { st.bbPos = btn; } // engine: bb = next(bbPos), sb = btn = next(bb)
    else { st.sbPos = btn; st.bbPos = (btn + 1) % N; } // engine: btn = prevSB, sb = prevBB, bb = next(prevBB)
    st.rng = dealSeed >>> 0 || 1;
    if (g.__benchRs) seedHand(g, mix(dealSeed >>> 0, 0x5eed1));
  }

  /* per-hand RNG streams (see the header). seedHand: start hand-level streams; decisionSeed: the seed of the stream for the next
     decision of `seat` (keyed by its decision ordinal within the hand). */
  function seedHand(g, handSeed) {
    var P = loadAll(), R = g.__benchRs;
    R.base = handSeed >>> 0; R.n = {};
    R.misc = new P.RNG(mix(R.base, 0x6d15c) || 7);
    g.aiRng = R.misc;
  }
  function decisionSeed(R, seat) {
    R.n[seat] = (R.n[seat] || 0) + 1;
    return mix(mix(R.base, 0x5ea7 + seat), R.n[seat]) || 7;
  }

  /* play one hand; returns the hand object (done) */
  function playHand(g, hooks) {
    var P = loadAll();
    g.startHand();
    var h = g.state.hand, guard = 0;
    while (!h.done && guard++ < 400) {
      var seat = g.toAct(), bot = g.bots[seat], action, RS = g.__benchRs;
      if (RS && RS.base !== undefined) {
        var dsd = decisionSeed(RS, seat);
        if (bot.bench && bot.bench.rng) bot.bench.rng.s = dsd; // scripted / LBR seat: its own stream
        g.aiRng = new P.RNG(dsd);
      }
      if (bot.bench) action = bot.bench.act(g, seat);
      else {
        var t0 = hooks && hooks.timing ? Date.now() : 0;
        var d = g.decideBot();
        if (hooks && hooks.timing) hooks.timing(seat, d, Date.now() - t0);
        if (hooks && hooks.onDecide) hooks.onDecide(seat, d, g);
        action = d.action;
      }
      if (RS && RS.misc) g.aiRng = RS.misc;
      if (hooks && hooks.beforeApply) hooks.beforeApply(seat, action, g);
      for (var q in g.bots) if (g.bots[q].bench && g.bots[q].bench.observe) g.bots[q].bench.observe(g, seat, action); // e.g. LBR range updates
      if (bot.bench && action.ms !== undefined) g._lastDecision = { seat: seat, dec: { think: action.ms } }; // (v3-psyche) a bench bot's public elapsed time -> hand.el
      g.apply(action);
    }
    if (!h.done) throw new Error('hand did not finish');
    for (var s in g.bots) if (g.bots[s].bench && g.bots[s].bench.handEnd) g.bots[s].bench.handEnd(g, +s);
    g.dayLog.length = 0;
    return h;
  }

  /* ------------------------------------------------------------------ AIVAT-lite
     Value function V_i(state) = E[ share of the current pots won by seat i at a check-down showdown ] - chips seat i has
     put in, computed with every live player's real hole cards (the bench is the evaluator, it sees all cards).
     At every chance node (the hole-card deal, flop, turn, river) we add the control variate
        E_c[ V_i(after c) ] - V_i(after actual c) .
     With V defined as an expectation over the remaining board, E_c[V_i(after c)] = V_i(just before c) (pots don't change
     at a chance node), so the term is V_i(before) - V_i(after). For the hole-card deal, before the deal all seats are
     exchangeable, so E[V_i] = pot/n - posted_i. Each term has conditional mean zero given everything before that chance
     node (the next card is uniform over the cards not yet dealt to anyone), so the corrected estimate is unbiased for
     any V; V only decides how much variance is removed. Preflop equities use Monte-Carlo with an RNG independent of the
     deck (an unbiased estimate of V), flop/turn equities are exact enumerations. All-in luck is removed exactly as a
     special case (after an all-in V is a martingale and the terms telescope to the all-in EV). */
  function aivatCorrections(h, mcTrials, rng) {
    var P = loadAll(), E = P.Eval, N = h.p.length;
    var corr = [], corrA = []; for (var i = 0; i < N; i++) { corr.push(0); corrA.push(0); }
    var snapLen = h.allinSnapshot ? h.allinSnapshot.board.length : 99;
    var tot = [], folded = [], inH = [];
    for (i = 0; i < N; i++) { tot.push(0); folded.push(!h.p[i].inHand); inH.push(h.p[i].inHand); }
    var dead = new Uint8Array(52);
    for (i = 0; i < N; i++) if (inH[i]) { dead[h.holes[i][0]] = 1; dead[h.holes[i][1]] = 1; }
    var acts = h.actions, k, a, board = [], blindsDone = false;
    // hole-card deal: correction uses pot after blinds/antes
    function holeTerm() {
      var live = []; for (var j = 0; j < N; j++) if (inH[j]) live.push(j);
      var pot = 0; for (j = 0; j < N; j++) pot += tot[j];
      var V = value(live, []);
      live.forEach(function (j) { corr[j] += (pot / live.length - tot[j]) - V[j]; });
    }
    function value(live, bd) { // V_i for each seat (array), live = non-folded seats
      var pots = buildPots(live), out = []; for (var j = 0; j < N; j++) out.push(-tot[j]);
      var share = runoutShares(live, bd, pots);
      for (j = 0; j < live.length; j++) out[live[j]] += share[j];
      return out;
    }
    function buildPots(live) {
      var lv = live.map(function (s) { return tot[s]; }).filter(function (v, q, arr) { return arr.indexOf(v) === q; }).sort(function (x, y) { return x - y; });
      var pots = [], prev = 0;
      lv.forEach(function (L) {
        var amt = 0; for (var j = 0; j < N; j++) amt += Math.max(0, Math.min(tot[j], L) - prev);
        var el = []; for (j = 0; j < live.length; j++) if (tot[live[j]] >= L) el.push(j); // indices into live
        if (amt > 0) pots.push({ amt: amt, el: el });
        prev = L;
      });
      // folded money above the top live level (cannot happen after returns, kept for safety) goes to the top pot
      var extra = 0; for (var j2 = 0; j2 < N; j2++) extra += Math.max(0, tot[j2] - prev);
      if (extra > 0 && pots.length) pots[pots.length - 1].amt += extra;
      return pots;
    }
    function runoutShares(live, bd, pots) {
      var n = live.length, sh = new Float64Array(n), need = 5 - bd.length, deck = [], j, c;
      if (n === 1) { var all = 0; pots.forEach(function (p) { all += p.amt; }); sh[0] = all; return sh; }
      var used = new Uint8Array(52); for (j = 0; j < 52; j++) used[j] = dead[j];
      bd.forEach(function (x) { used[x] = 1; });
      for (c = 0; c < 52; c++) if (!used[c]) deck.push(c);
      var hands = live.map(function (s) { return [h.holes[s][0], h.holes[s][1]].concat(bd).concat(new Array(need)); });
      var sc = new Float64Array(n), cnt = 0;
      function score() {
        for (var q = 0; q < n; q++) sc[q] = E.evaluate(hands[q], 7);
        for (var pi = 0; pi < pots.length; pi++) {
          var pt = pots[pi], best = -1, nw = 0, e;
          for (e = 0; e < pt.el.length; e++) { var v = sc[pt.el[e]]; if (v > best) { best = v; nw = 1; } else if (v === best) nw++; }
          for (e = 0; e < pt.el.length; e++) if (sc[pt.el[e]] === best) sh[pt.el[e]] += pt.amt / nw;
        }
        cnt++;
      }
      function setCard(slot, card) { for (var q = 0; q < n; q++) hands[q][2 + bd.length + slot] = card; }
      if (need === 0) score();
      else if (need === 1) { for (j = 0; j < deck.length; j++) { setCard(0, deck[j]); score(); } }
      else if (need === 2) { for (j = 0; j < deck.length; j++) for (var m = j + 1; m < deck.length; m++) { setCard(0, deck[j]); setCard(1, deck[m]); score(); } }
      else { // Monte-Carlo over the remaining board (independent RNG)
        var D = deck.length;
        for (var t = 0; t < mcTrials; t++) {
          for (var s2 = 0; s2 < need; s2++) { var r = s2 + rng.int(D - s2); var tmp = deck[s2]; deck[s2] = deck[r]; deck[r] = tmp; setCard(s2, deck[s2]); }
          score();
        }
      }
      for (j = 0; j < n; j++) sh[j] /= cnt;
      return sh;
    }
    for (k = 0; k < acts.length; k++) {
      a = acts[k];
      if (a.type === 'deal') {
        if (!blindsDone) { holeTerm(); blindsDone = true; }
        var live = []; for (i = 0; i < N; i++) if (inH[i] && !folded[i]) live.push(i);
        if (live.length >= 2) {
          var Vb = value(live, board), Va = value(live, a.board);
          var runout = board.length >= snapLen;
          live.forEach(function (j) { corr[j] += Vb[j] - Va[j]; if (runout) corrA[j] += Vb[j] - Va[j]; });
        }
        board = a.board.slice();
        continue;
      }
      if (a.seat < 0) continue;
      if (blindsDone === false && a.type !== 'sb' && a.type !== 'bb' && a.type !== 'ante') { holeTerm(); blindsDone = true; }
      tot[a.seat] += a.add || 0;
      if (a.type === 'fold') folded[a.seat] = true;
    }
    if (!blindsDone) holeTerm(); // (a hand where everyone was all-in from the blinds cannot happen at 20bb+, but be safe)
    return { all: corr, allin: corrA };
  }

  /* ------------------------------------------------------------------ statistics */
  function meanSd(xs) {
    var n = xs.length, m = 0, v = 0;
    for (var i = 0; i < n; i++) m += xs[i];
    m /= Math.max(1, n);
    for (i = 0; i < n; i++) v += (xs[i] - m) * (xs[i] - m);
    return { n: n, mean: m, sd: n > 1 ? Math.sqrt(v / (n - 1)) : NaN };
  }
  function ci95(xs) { var s = meanSd(xs); var se = s.sd / Math.sqrt(s.n); return { n: s.n, mean: s.mean, se: se, lo: s.mean - 1.96 * se, hi: s.mean + 1.96 * se, sd: s.sd }; }

  /* ------------------------------------------------------------------ Phase 2 helpers
     Per-seat Elite CONFIG overrides (e.g. an equilibrium-only opponent, CONFIG.noExploit, against an exploiting target
     in the same game): a seat whose bot carries `eliteConf` = { key: value } gets those top-level P.Elite.CONFIG values
     swapped in for the duration of every Elite entry point it runs (decide, preAct, postAct, afterHand: the game calls
     them through P.Elite.*, and every Elite computation happens inside one of them). Installed only when used, so other
     runs are unchanged. */
  function installSeatConf() {
    var P = loadAll(), E = P.Elite;
    if (!E || E.__seatConf) return;
    var CFG = E.CONFIG;
    function wrap(name, botOf) {
      var f = E[name];
      if (typeof f !== 'function') return;
      E[name] = function () {
        var bot = botOf(arguments), c = bot && bot.eliteConf;
        if (!c) return f.apply(this, arguments);
        var save = {}, had = {}, k;
        for (k in c) { had[k] = Object.prototype.hasOwnProperty.call(CFG, k); save[k] = CFG[k]; CFG[k] = c[k]; }
        try { return f.apply(this, arguments); } finally { for (k in c) { if (had[k]) CFG[k] = save[k]; else delete CFG[k]; } }
      };
    }
    wrap('decide', function (a) { return a[0]; });
    ['preAct', 'postAct', 'afterHand'].forEach(function (nm) { wrap(nm, function (a) { return a[0] && a[0].bot; }); });
    E.__seatConf = true;
  }
  /* parse "k:v,k:v" (values JSON when possible; "k:a;b;c" = the number list [a, b, c]) */
  function parseKV(str) {
    var o = {};
    if (!str) return o;
    String(str).split(',').forEach(function (kv) { if (!kv) return; var p = kv.split(':'), v = p.slice(1).join(':'); if (/^[-0-9.]+(;[-0-9.]+)+$/.test(v)) v = v.split(';').map(Number); else try { v = JSON.parse(v); } catch (e) { /* plain string */ } o[p[0]] = v; });
    return o;
  }
  /* Evaluator-side read of what Elite (seat eSeat) believes about opponent oSeat: its own HUD sample and profile.
     Tolerates missing fields (nulls) so it keeps working while elite.js changes.
     tilts: every tilt estimate found, by source: 'om.cp.score' (Phase 2 change-point score, prof.om.cp.score),
     'prof.<key>' for numeric profile fields among TILT_KEYS (Phase 0/1 'prof.tilt'), 'EliteDiag' (a numeric per-seat
     tilt logged in P.EliteDiag.tilt / .opp[seat].tilt). tilt / tiltSrc = the first of those (or tiltKey if given). */
  var TILT_KEYS = ['tiltP', 'pTilt', 'tiltProb', 'tiltScore', 'tilt'];
  function eliteRead(g, eSeat, oSeat, tiltKey) {
    var out = { n: null, omHands: null, sample: null, tilt: null, tiltSrc: null, tilts: {} };
    try {
      var st = g.eliteStores && g.eliteStores[eSeat], pr = st && st.prof && st.prof[oSeat];
      if (pr) {
        out.n = typeof pr.n === 'number' ? pr.n : null;
        var om = pr.om;
        if (om && typeof om.h === 'number') out.omHands = om.h;
        if (om && om.cp && typeof om.cp.score === 'number') out.tilts['om.cp.score'] = om.cp.score;
        TILT_KEYS.forEach(function (k) { if (typeof pr[k] === 'number') out.tilts['prof.' + k] = pr[k]; });
      }
      var bs = g.botStats && g.botStats[eSeat];
      if (bs && typeof bs.sample === 'function') out.sample = bs.sample(oSeat);
      var D = loadAll().EliteDiag, t = D && (D.tilt || D.tiltScore || (D.opp && D.opp[oSeat] && D.opp[oSeat].tilt));
      if (t && typeof t === 'object') t = t[oSeat];
      if (typeof t === 'number') out.tilts.EliteDiag = t;
      var order = tiltKey ? [tiltKey] : ['om.cp.score'].concat(TILT_KEYS.map(function (k) { return 'prof.' + k; })).concat(['EliteDiag']);
      for (var i = 0; i < order.length; i++) if (out.tilts[order[i]] !== undefined) { out.tilt = out.tilts[order[i]]; out.tiltSrc = order[i]; break; }
    } catch (e) { out.err = String(e); }
    return out;
  }

  return { args: args, loadAll: loadAll, installSeatConf: installSeatConf, parseKV: parseKV, eliteRead: eliteRead, TILT_KEYS: TILT_KEYS, loadOld: loadOld, loadRef: loadRef, loadBP: loadBP, installRefDispatch: installRefDispatch, OLD_CAPS: OLD_CAPS, makeGame: makeGame, prepHand: prepHand, seedHand: seedHand, playHand: playHand, aivatCorrections: aivatCorrections, meanSd: meanSd, ci95: ci95, mix: mix };
})();
