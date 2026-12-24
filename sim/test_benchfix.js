/* bench-fixes checks (research/elite-diagnosis.md "Bench fixes"): jsc sim/test_benchfix.js
   1. pfx at 200bb (fix 1): with the GTO Wizard opponent's role stats from the live run, Q5o facing a 3-bet to 17.5bb and AJo
      facing a 4-bet to 30.6bb no longer jam (they did with CONFIG.pfxDeepJamBB = 0, the old behaviour); the chart's own jams
      (KK facing the 4-bet) are kept; the cap never applies at 20bb.
   2. Deep postflop trees (fix 2): above CONFIG.deepBB no all-in option is bigger than deepJamMax x the pot after the call;
      at 20bb the spec is untouched (so every 20bb tree is the old one).
   3. Heads-up open-size charts (fix 3): the BB's fold frequency against a 2.0bb open at 200bb is the 2.0bb solve's (about 21%,
      the 2.5bb chart says 36%); an open of exactly 2.5bb, or pfOpenFam false, gives the old chart exactly; in between the
      strategy is a log-size interpolation of the two neighbouring solves. */
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker, C = P.Cards, CFG = P.Elite.CONFIG, fails = 0, t0 = Date.now(); CFG.pfV3 = CFG.pfRS = false; // (v3-preflop) these checks pin decisions of the old charts and fallbacks
P.EliteBench = { iterCap: true, capScale: 0.25 };
function ok(c, msg) { if (!c) { fails++; print('FAIL ' + msg); } else print('ok   ' + msg); }
function card(s) { return C.parseCard(s); }

/* ---- 1. pfx deep jams */
// GTO Wizard's preflop role stats as Elite had them after 7,400 hands of the live run (sim/bench/ext/out/gtow/main.snap.json)
var GTOW_PC = { 'sf@D': [66.67, 12.16, 2.23, 52.28, 0, 8.89, 22.97, 34.81, 0.0, 7.71, 15.05, 16.63, 0.0], 'bo@D': [66.67, 13.01, 39.84, 13.82, 0, 23.74, 30.65, 12.27, 0.0, 15.29, 16.56, 10.01, 0.0], 'bl@D': [66.67, 0, 36.97, 29.7, 0, 0, 38.7, 27.96, 0.0, 0, 16.23, 16.23, 0.0], 'v3@D': [66.66, 33.88, 27.95, 4.84, 0, 37.42, 22.99, 5.78, 0.47, 16.39, 15.05, 5.25, 0.45], 'li@D': [43.17, 22.83, 18.84, 1.5, 0, 23.99, 14.35, 4.84, 0.0, 10.66, 9.58, 4.29, 0.0], 'v4@D': [24.94, 5.63, 12.4, 5.07, 1.83, 9.24, 12.32, 0, 3.37, 5.79, 6.22, 0, 2.92], 'vj@D': [29.69, 19.1, 10.59, 0, 0, 22.07, 7.62, 0, 0, 5.52, 5.52, 0, 0] };
function pfxSpot(depth, eliteSB, hole, line, conf) {
  // line: the opponent's and Elite's preflop raise-tos (bb) in order, starting with the SB's open
  var g = new P.Game({ mode: 'sim', seed: 77, humanSeat: -1, tiers: ['elite', 'elite'], archs: ['machine', 'machine'], trialScale: 0.3, sb: 50, bb: 100, startStack: depth * 100 });
  g.startHand();
  var h = g.state.hand, E = eliteSB ? h.sbSeat : h.bbSeat, O = 1 - E;
  var mine = hole.match(/../g).map(card), used = {}; mine.forEach(function (c) { used[c] = 1; });
  h.holes[E] = mine; var ph = []; for (var c = 51; c >= 0 && ph.length < 2; c--) if (!used[c]) ph.push(c); h.holes[O] = ph;
  var W = g.eliteView(E).world(); W.elite = W.elite || {}; W.elite.prof = W.elite.prof || {};
  W.elite.prof[O] = { vS: 0.9, vL: 0.7, aS: 0.5, aL: 0.35, n: 7400, lastBig: -999, tilt: 0, shownBluff: -999, pc: JSON.parse(JSON.stringify(GTOW_PC)) };
  line.forEach(function (to) { g.apply({ type: 'raise', to: Math.round(to * 100) }); });
  var save = {}, k; for (k in conf || {}) { save[k] = CFG[k]; CFG[k] = conf[k]; }
  var d; try { P.EliteDiag = {}; d = P.Elite.decide(g.bots[E], g.eliteView(E)); } finally { for (k in save) CFG[k] = save[k]; P.EliteDiag = undefined; }
  return d.action.type === 'raise' && d.action.to >= depth * 100 ? 'jam' : d.action.type;
}
(function () {
  var old = { pfxDeepJamBB: 0 };
  ok(pfxSpot(200, true, 'Qc5d', [2.5, 17.5], old) === 'jam', '200bb Q5o vs a 3-bet to 17.5bb: the old pfx jams (the bug reproduces)');
  ok(pfxSpot(200, true, 'Qc5d', [2.5, 17.5]) === 'fold', '200bb Q5o vs a 3-bet to 17.5bb: folds now');
  ok(pfxSpot(200, false, 'AhJd', [2.75, 10.2, 30.6], old) === 'jam', '200bb AJo vs a 4-bet to 30.6bb: the old pfx jams');
  var a = pfxSpot(200, false, 'AhJd', [2.75, 10.2, 30.6]);
  ok(a === 'fold' || a === 'call', '200bb AJo vs a 4-bet to 30.6bb: no jam now (' + a + ')');
  var kk = 0; for (var s = 0; s < 1; s++) kk += pfxSpot(200, false, 'KhKd', [2.25, 8.35, 25.05]) === 'jam' ? 1 : 0;
  // KK's chart jam probability is 84%: the sampled action is a jam on this seed (the cap leaves chart jams alone)
  ok(kk === 1, '200bb KK vs a 4-bet: the chart\'s jam is kept');
  var same = pfxSpot(20, true, 'Qc5d', [2.5, 7]) === pfxSpot(20, true, 'Qc5d', [2.5, 7], old) && pfxSpot(20, false, 'AhJd', [2.5, 7.5, 11]) === pfxSpot(20, false, 'AhJd', [2.5, 7.5, 11], old);
  ok(same, '20bb: the same decisions with and without the deep-jam cap');
})();

/* ---- 2. deep postflop trees */
(function () {
  function spec(depthBB, pot) {
    return { board: [card('Kh'), card('7d'), card('2c')], pot: pot, bets: [0, 0], stacks: [depthBB * 100 - pot / 2, depthBB * 100 - pot / 2], toAct: 0, ranges: null, bb: 100, iters: 1 };
  }
  function fakeGame(depthBB) { return { state: { bb: 100, hand: { p: [{ inHand: true, folded: false }, { inHand: true, folded: false }], startStacks: [depthBB * 100, depthBB * 100] } } }; }
  function maxJamRatio(sp) {
    var T = P.Solver.buildTree(sp), worst = 0;
    P.Solver.eachNode(T.root, function (n) {
      if (n.t !== 'a') return;
      var cur = Math.max(n.b[0], n.b[1]), pot = n.pc + n.b[0] + n.b[1], toCall = cur - n.b[n.p];
      n.acts.forEach(function (a) { if (a.kind === 'allin' && a.to - cur > 0) worst = Math.max(worst, (a.to - cur) / (pot + toCall)); });
    });
    return worst;
  }
  var s200 = spec(200, 500); P.Elite.deepTree(s200, fakeGame(200));
  ok(s200.jamMax === CFG.deepJamMax, '200bb: jamMax set to ' + CFG.deepJamMax);
  var r = maxJamRatio(s200);
  ok(r <= CFG.deepJamMax + 1e-9, '200bb single-raised-pot flop (5bb pot): largest all-in ' + r.toFixed(2) + 'x the pot after the call (old tree: ' + maxJamRatio(spec(200, 500)).toFixed(2) + 'x)');
  var s20 = spec(20, 500), before = JSON.stringify(Object.keys(s20)); P.Elite.deepTree(s20, fakeGame(20));
  ok(JSON.stringify(Object.keys(s20)) === before && s20.jamMax === undefined && s20.sizesBy === undefined, '20bb: spec untouched');
  var s26 = spec(26, 500); P.Elite.deepTree(s26, fakeGame(26));
  ok(s26.jamMax === CFG.deepJamMax, '26bb (above deepBB 25): deep tree');
})();

/* ---- 3. open-size charts */
(function () {
  var I = P.ElitePreflopIndex[2];
  ok(I && I.on && I.on.length >= 3, 'index lists the heads-up open-size families (' + (I && I.on) + ')');
  // the BB facing the SB's open at 200bb, as the chart is asked for it (pfStrategyAt), for a given real open size
  function bbFold(open, conf) {
    var g = new P.Game({ mode: 'sim', seed: 5, humanSeat: -1, tiers: ['elite', 'elite'], archs: ['machine', 'machine'], trialScale: 0.3, sb: 50, bb: 100, startStack: 20000 });
    g.startHand();
    var save = {}, k; for (k in conf || {}) { save[k] = CFG[k]; CFG[k] = conf[k]; }
    try {
      g.apply({ type: 'raise', to: Math.round(open * 100) });
      var st = g.eliteView(g.state.hand.bbSeat).state, toks = P.Elite.pfHistory(st), f = 0, W = 0, vec = [];
      for (var c = 0; c < 169; c++) {
        var pr = P.Elite.pfStrategyAt(st, toks, toks.length, c, 200, false);
        f += C.CLASS_COMBOS[c] * pr.f; W += C.CLASS_COMBOS[c]; vec.push(pr.f, pr.c, pr.r, pr.a);
      }
      return { f: f / W, vec: vec, oz: toks.oz };
    } finally { for (k in save) CFG[k] = save[k]; }
  }
  var b25 = bbFold(2.5), b25off = bbFold(2.5, { pfOpenFam: false }), b20 = bbFold(2.0), b20off = bbFold(2.0, { pfOpenFam: false }), b225 = bbFold(2.25), b21 = bbFold(2.1);
  ok(JSON.stringify(b25.vec) === JSON.stringify(b25off.vec), '2.5bb open: exactly the old chart');
  ok(JSON.stringify(b20off.vec) === JSON.stringify(b25off.vec), 'pfOpenFam false: a 2.0bb open gets the 2.5bb chart (old behaviour)');
  ok(b20.f > 0.17 && b20.f < 0.25, '200bb BB fold vs a 2.0bb open: ' + (100 * b20.f).toFixed(1) + '% (2.5bb chart: ' + (100 * b25.f).toFixed(1) + '%)');
  ok(b21.f > Math.min(b20.f, b225.f) - 1e-9 && b21.f < Math.max(b20.f, b225.f) + 1e-9, '2.1bb open: between the 2.0 and 2.25 solves (' + (100 * b21.f).toFixed(1) + '%)');
  // the v3 charts: GTO Wizard's archived BB folds 26.1% to a 2.5bb open (6342 hands); smaller opens are defended wider, in order
  var v3 = [2, 2.25, 2.5, 3].map(function (x) { return bbFold(x, { pfV3: true }).f; }), txt = v3.map(function (x) { return (100 * x).toFixed(1) + '%'; }).join(' / ');
  ok(Math.abs(v3[2] - 0.261) < 0.03 && v3[0] > 0.1 && v3[0] < v3[1] && v3[1] < v3[2] && v3[2] < v3[3], 'v3 charts: BB fold vs 2 / 2.25 / 2.5 / 3bb: ' + txt);
  print('BB fold vs open at 200bb: 2.0 ' + (100 * b20.f).toFixed(1) + '%, 2.1 ' + (100 * b21.f).toFixed(1) + '%, 2.25 ' + (100 * b225.f).toFixed(1) + '%, 2.5 ' + (100 * b25.f).toFixed(1) + '%, 3.0 ' + (100 * bbFold(3.0).f).toFixed(1) + '%');
})();

print((fails ? fails + ' FAILED' : 'all passed') + ' (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)');
if (fails) throw new Error(fails + ' failures');
