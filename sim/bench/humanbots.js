/* Human-model bots for the H4-lite population-exploit bench (overnight ov-pop, research/overnight/pop.md).
   HUMANBOTS.make(pool, P, seat, game, seed) -> bench object (same interface as SCRIPTED.make: act / handEnd / diag / rng)

   Each bot is the scripted 'baseline' regular (sim/bench/scripted.js: preflop by hand percentile, postflop betting
   by Monte-Carlo equity vs random hands) with its postflop response to a bet replaced by a frequency model of a real
   human pool: facing a single bet (no raise yet on the street) it folds the weakest f and raises the strongest r of
   the hands that reach that spot, with f and r looked up per (street, bet-size bucket, heads-up / multiway) from the
   pool's measured rates. "Weakest" is by the bot's own equity e (vs random hands, e = eq^(1/opponents)); the e-cut
   for a target rate comes from CAL, the e-quantiles of the hands that reached each spot in a calibration run
   (cal=1 logs e per spot into diag(); sim/bench/humanbots_cal.py turns that into CAL). Facing a raise it plays the
   baseline (pot odds + margin).

   Pools (all rates are the pools' own raw rates, heads-up unless MW):
     pros   the 13 Pluribus-game pros (research/h2-human-deviations.md, sim/priors/h2_deviations.json A_fold_vs_bet /
            A_raise_vs_bet, any line, by size). The H4 exploit table is derived from this pool: FIT pool.
     hhq    HandHQ 2009 600/1000NL regulars (h2_deviations.json handhq_high.face, 'reg'). HELD-OUT pool 1: raises a
            lot more (16-25% vs small bets), folds less to small bets and more to big ones (size-sensitive).
     low    HandHQ 2009 25/50NL low pool (research/phase2_priors.md §3.1 fold-vs-size table). HELD-OUT pool 2:
            sticky on the turn and river (fold to turn c-bet 32%), very size-sensitive, folds 75% to overbets.
     sticky a synthetic recreational "calling station lite" (folds 25-35% to everything, raises rarely): a stress
            test for any exploit that bluffs more (not a fitted pool).
   SPR: the pool tables are over all SPRs; at SPR <= 5 (every 20bb pot) the pools fold less. lowSpr adds each pool's
   own measured log-odds offset (fold at SPR <= 5 vs all) where available.
   Information: own hole cards + public information only (as SCRIPTED). */
var HUMANBOTS = (function () {
  'use strict';
  // fold / raise targets: [street 1..3][bucket 0..4]; buckets by bet / pot-before-bet: <0.4, 0.4-0.7, 0.7-1.0, 1.0-1.6, >=1.6
  var POOLS = {
    pros: {
      fold: { 1: [0.386, 0.416, 0.498, 0.60, 0.65], 2: [0.349, 0.450, 0.517, 0.613, 0.65], 3: [0.481, 0.609, 0.581, 0.747, 0.76] },
      raise: { 1: [0.07, 0.06, 0.043, 0.02, 0.02], 2: [0.092, 0.048, 0.042, 0.03, 0.03], 3: [0.18, 0.081, 0.063, 0.03, 0.03] },
      mwAdd: { 1: 0.55, 2: 0.55, 3: 0.55 }, // log-odds added to the HU fold rate in multiway pots (flop: 64.8% MW vs 41.9% HU)
      lowSpr: { 1: -0.06, 2: -0.27, 3: 0.03 }
    },
    hhq: {
      fold: { 1: [0.328, 0.484, 0.561, 0.702, 0.702], 2: [0.264, 0.501, 0.569, 0.676, 0.676], 3: [0.360, 0.558, 0.642, 0.742, 0.742] },
      raise: { 1: [0.254, 0.162, 0.126, 0.053, 0.053], 2: [0.193, 0.108, 0.087, 0.03, 0.03], 3: [0.159, 0.086, 0.065, 0.02, 0.02] },
      mwAdd: { 1: 0.80, 2: 1.0, 3: 1.15 },
      lowSpr: { 1: -0.20, 2: -0.23, 3: -0.17 }
    },
    low: {
      fold: { 1: [0.46, 0.56, 0.62, 0.75, 0.75], 2: [0.32, 0.51, 0.60, 0.70, 0.70], 3: [0.39, 0.56, 0.67, 0.77, 0.77] },
      raise: { 1: [0.15, 0.12, 0.10, 0.04, 0.04], 2: [0.09, 0.07, 0.06, 0.03, 0.03], 3: [0.10, 0.06, 0.05, 0.02, 0.02] },
      mwAdd: { 1: 0.6, 2: 0.6, 3: 0.6 },
      lowSpr: { 1: -0.15, 2: -0.15, 3: -0.15 }
    },
    sticky: {
      fold: { 1: [0.22, 0.27, 0.30, 0.38, 0.42], 2: [0.22, 0.27, 0.30, 0.38, 0.42], 3: [0.25, 0.30, 0.33, 0.42, 0.45] },
      raise: { 1: [0.05, 0.04, 0.03, 0.02, 0.02], 2: [0.04, 0.03, 0.03, 0.02, 0.02], 3: [0.04, 0.03, 0.02, 0.02, 0.02] },
      mwAdd: { 1: 0.4, 2: 0.4, 3: 0.4 },
      lowSpr: { 1: 0, 2: 0, 3: 0 }
    }
  };
  /* CAL[key] = e at quantiles 0, 0.05, ..., 1 of the hands that faced a single bet there (key: street|bucket|hu or mw),
     from a calibration run (filled in below by sim/bench/humanbots_cal.py output; until then a linear placeholder) */
  var CAL = null;
  try { if (typeof read === 'function') CAL = JSON.parse(read('sim/bench/humanbots_cal.json')); } catch (e) { CAL = null; }
  function setCal(c) { CAL = c; }
  function bucketOf(fx) { return fx < 0.4 ? 0 : fx < 0.7 ? 1 : fx < 1.0 ? 2 : fx < 1.6 ? 3 : 4; }
  function logit(p) { p = Math.max(1e-4, Math.min(1 - 1e-4, p)); return Math.log(p / (1 - p)); }
  function sig(x) { return 1 / (1 + Math.exp(-x)); }
  function quant(pool, key, q) { // e at quantile q of the calibration distribution: pool cell -> pool street -> all cell -> all street
    var sk = key.replace(/\|\d\|/, '|*|'), Cp = CAL && CAL[pool], Ca = CAL && CAL._all;
    var row = CAL && ((Cp && (Cp[key] || Cp[sk])) || (Ca && (Ca[key] || Ca[sk])) || CAL[key] || CAL[sk]);
    if (!row) return q; // placeholder: e ~ uniform
    var x = Math.max(0, Math.min(1, q)) * (row.length - 1), i = Math.min(row.length - 2, Math.floor(x)), t = x - i;
    return row[i] * (1 - t) + row[i + 1] * t;
  }

  function make(pool, P, seat, game, seed, opts) {
    var O = opts || {}, CALMODE = O.cal === 1 || O.cal === '1';
    var PL = POOLS[pool];
    if (CALMODE) PL = null;
    else if (!PL) throw new Error('unknown human pool ' + pool);
    var En = P.Engine, Eq = P.Equity;
    var base = SCRIPTED.make('baseline', P, seat, game, seed, opts);
    var me = { kind: 'h:' + pool, rng: base.rng, counts: {}, handsPlayed: 0 };
    function bump(k, v) { me.counts[k] = (me.counts[k] || 0) + (v === undefined ? 1 : v); }
    function liveOpps(h) { var n = 0; for (var i = 0; i < h.p.length; i++) if (i !== seat && h.p[i].inHand && !h.p[i].folded) n++; return n; }
    function betsThisStreet(h) { var n = 0; for (var k = h.actions.length - 1; k >= 0; k--) { var a = h.actions[k]; if (a.type === 'deal') break; if (a.type === 'bet' || a.type === 'raise') n++; } return n; }
    function strength(h) {
      var n = liveOpps(h), opps = []; for (var i = 0; i < n; i++) opps.push(null);
      var r = Eq.monteCarlo(h.holes[seat], h.board, opps, 260, me.rng);
      return Math.pow(r.eq, 1 / Math.max(1, n));
    }
    function raiseTo(L, to) { to = Math.round(to); if (to < L.minTo) to = L.minTo; if (to >= 0.6 * L.maxTo) to = L.maxTo; return { type: 'raise', to: Math.min(to, L.maxTo) }; }
    function facing(st, h, L) {
      var nb = betsThisStreet(h);
      if (nb !== 1) return null; // facing a raise: baseline
      var bet = L.toCall, potBefore = Math.max(1, L.pot - bet), fx = bet / potBefore, b = bucketOf(fx), mw = liveOpps(h) >= 2;
      var e = strength(h), street = h.street, cell = street + '|' + b + '|' + (mw ? 'mw' : 'hu');
      bump('cal.' + cell + '.e' + Math.min(39, Math.floor(e * 40))); // e histogram per spot (calibration input)
      if (CALMODE) return null;
      var eff = Math.min(L.stack + L.myBet, maxOppStack(st, h)) , spr = eff / Math.max(1, L.pot - bet);
      var lf = logit(PL.fold[street][b]) + (mw ? PL.mwAdd[street] : 0) + (spr <= 5 ? PL.lowSpr[street] : 0);
      var f = sig(lf), r = PL.raise[street][b] * (mw ? 0.6 : 1);
      var allInCall = L.toCall >= L.stack, canR = L.canRaise && !allInCall;
      if (!canR) r = 0;
      var qe = 1 - r, th = quant(pool, cell, f), tr = quant(pool, cell, Math.max(f, qe));
      bump('face.' + cell); bump('faceAll.' + street);
      if (e < th) { bump('fold.' + cell); bump('foldAll.' + street); return { type: 'fold' }; }
      if (canR && r > 0 && e >= tr) { bump('raise.' + cell); return raiseTo(L, L.currentBet * 3); }
      return { type: 'call' };
    }
    function maxOppStack(st, h) { var m = 0; for (var i = 0; i < h.p.length; i++) if (i !== seat && h.p[i].inHand && !h.p[i].folded) m = Math.max(m, st.seats[i].stack + h.p[i].bet); return m; }
    me.act = function (game, s) {
      var st = game.state, h = st.hand, L = En.legal(st);
      if (h.street > 0 && L.toCall > 0) {
        var a = facing(st, h, L);
        if (a) return a;
      }
      return base.act(game, s);
    };
    me.handEnd = function (game, s) { me.handsPlayed++; if (base.handEnd) base.handEnd(game, s); };
    me.observe = function () {};
    me.diag = function () { var o = {}, k; for (k in me.counts) o[me.kind + '.' + k] = me.counts[k]; var d = base.diag(); for (k in d) o[k] = d[k]; return o; };
    Object.defineProperty(me, 'tilted', { get: function () { return false; } });
    return me;
  }
  return { make: make, POOLS: POOLS, setCal: setCal, bucketOf: bucketOf };
})();
