/* Shared harness for the Phase 0 Elite diagnostics (run from the poker/ directory with jsc).
   load('sim/bench/diag/common.js') then use DX.* . Args: key=value after "--". */
var DX = (function () {
  var args = {};
  Array.prototype.slice.call(globalThis.arguments || []).forEach(function (a) { var kv = a.split('='); args[kv[0]] = kv.length > 1 ? kv[1] : '1'; });
  var CORE = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
    'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
    'js/ai/chat.js', 'js/ai/brain.js'];
  function loadAll(solverPath, elitePath) {
    CORE.forEach(function (f) { load(f); });
    load(solverPath || 'js/ai/solver.js'); load('js/ai/elite_preflop.js'); load('js/ai/icmpf.js'); load(elitePath || 'js/ai/elite.js'); load('js/game.js');
    var Pk = globalThis.Poker;
    // optional overrides: mh=<maxHands> resid=<buckets> det=1 (iteration-capped deterministic solves, CONFIG.iterCap)
    if (args.mh) Pk.Elite.CONFIG.maxHands = +args.mh;
    if (args.resid !== undefined) Pk.Elite.CONFIG.resid = +args.resid;
    if (args.det === '1') Pk.EliteBench = { iterCap: true };
    return Pk;
  }
  var TM = { B: 'beginner', I: 'intermediate', A: 'advanced', E: 'elite' };
  /* mixed table of n seats with nElite elites; the non-elite seats cycle A, I, B */
  function mixedTiers(n, nElite, rot) {
    var t = [], others = ['advanced', 'intermediate', 'beginner'];
    for (var i = 0; i < n; i++) t.push(null);
    // spread the elites around the table
    for (var e = 0; e < nElite; e++) t[Math.floor(e * n / nElite)] = 'elite';
    var k = rot || 0;
    for (i = 0; i < n; i++) if (!t[i]) t[i] = others[(k++) % 3];
    return t;
  }
  function makeGame(P, o) {
    return new P.Game({ mode: 'sim', seed: o.seed >>> 0, humanSeat: -1, tiers: o.tiers, trialScale: o.scale || 1,
      sb: 25, bb: 50, ante: o.ante || 0, startStack: (o.depth || 20) * 50 });
  }
  /* reset every stack to depth (cash-game style) and play one hand; hooks: onDecide(seat, d, game) */
  function playHand(P, g, depth, hooks) {
    var n = g.numPlayers;
    for (var s = 0; s < n; s++) { g.state.seats[s].stack = depth * g.state.bb; g.state.seats[s].busted = false; }
    if (g.liveCount() < 2) return false;
    g.startHand();
    var h = g.state.hand, guard = 0, dec = 0;
    while (!h.done && guard++ < 400) {
      var seat = g.toAct();
      if (hooks && hooks.before) hooks.before(seat, g);
      var d = g.decideBot(); dec++;
      if (hooks && hooks.onDecide) hooks.onDecide(seat, d, g);
      g.apply(d.action);
    }
    return dec;
  }
  function quant(a, q) { if (!a.length) return NaN; var b = a.slice().sort(function (x, y) { return x - y; }); return b[Math.min(b.length - 1, Math.floor(q * b.length))]; }
  function mean(a) { if (!a.length) return NaN; var s = 0; a.forEach(function (x) { s += x; }); return s / a.length; }
  function pad(s, n) { s = String(s); while (s.length < n) s += ' '; return s; }
  function lpad(s, n) { s = String(s); while (s.length < n) s = ' ' + s; return s; }
  /* Wilson 95% interval for a proportion */
  function wilson(k, n) {
    if (!n) return [NaN, NaN];
    var z = 1.96, p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, w = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
    return [Math.max(0, c - w), Math.min(1, c + w)];
  }
  return { args: args, loadAll: loadAll, TM: TM, mixedTiers: mixedTiers, makeGame: makeGame, playHand: playHand, quant: quant, mean: mean, pad: pad, lpad: lpad, wilson: wilson };
})();
