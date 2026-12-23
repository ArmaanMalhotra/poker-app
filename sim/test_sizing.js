/* v3-sizing checks (research/v3/sizing.md): jsc sim/test_sizing.js
   1. capExcess: an opponent who covers Elite bets more than Elite can call -> the solver sees only the matchable part. */
load('sim/bench/diag/common.js');
var P = DX.loadAll(), En = P.Engine, CFG = P.Elite.CONFIG, fails = 0;
P.EliteBench = { iterCap: true, capScale: 0.3 };
function ok(c, msg) { if (!c) fails++; print((c ? 'ok   ' : 'FAIL ') + msg); }
/* heads-up cash hand, stacks in bb by position; the line, then Elite's decision; returns the specs it solved */
function spot(stBB, line, who, conf) {
  var save = {}, k, S0 = P.Solver.solve, specs = []; for (k in conf) { save[k] = CFG[k]; CFG[k] = conf[k]; }
  try {
    var o = { mode: 'sim', seed: 91, humanSeat: -1, tiers: ['elite', 'elite'], archs: ['machine', 'machine'], trialScale: 0.3, sb: 50, bb: 100, startStack: 2000 };
    var g0 = new P.Game(o); g0.startHand(); var sb = g0.state.hand.sbSeat, g = new P.Game(o);
    g.state.seats[sb].stack = stBB.SB * 100; g.state.seats[1 - sb].stack = stBB.BB * 100; g.startHand();
    var h = g.state.hand; if (h.sbSeat !== sb) throw new Error('seats moved');
    P.Solver.solve = function (spec) { var s = S0.apply(this, arguments); specs.push({ spec: spec, sol: s }); return s; };
    line.forEach(function (x) { var L = En.legal(g.state); g.apply(x === 'c' ? { type: L.toCall ? 'call' : 'check' } : { type: 'raise', to: x === 'a' ? L.maxTo : Math.round(x * 100) }); });
    var E = who === 'bb' ? h.bbSeat : h.sbSeat; if (h.toAct !== E) throw new Error('not Elite to act');
    specs.length = 0;
    var d = P.Elite.decide(g.bots[E], g.eliteView(E)), z = specs[0], R = z.sol.rootRangeStrategy(), f = 0, w = 0;
    for (var i = 0; i < R.H.n; i++) { f += R.H.w[i] * R.st[i * R.A]; w += R.H.w[i]; }
    return { spec: z.spec, sol: z.sol, fold: f / w, acts: R.acts, d: d, g: g };
  } finally { P.Solver.solve = S0; for (k in save) CFG[k] = save[k]; }
}
(function () {
  // SRP, flop checked by the BB (20bb), the SB covers with 100bb and shoves; the same with equal 20bb stacks
  [['flop', [2.5, 'c', 'c', 'a']], ['turn', [2.5, 'c', 'c', 'c', 'c', 'a']]].forEach(function (c) {
    var on = spot({ SB: 100, BB: 20 }, c[1], 'bb', { capExcess: true }), off = spot({ SB: 100, BB: 20 }, c[1], 'bb', { capExcess: false }), eq = spot({ SB: 20, BB: 20 }, c[1], 'bb', { capExcess: true });
    ok(on.spec.pot === eq.spec.pot && on.spec.bets[1] === eq.spec.bets[1] && on.spec.pot === 500 + 1750, c[0] + ': covering shove: pot as with equal stacks (' + on.spec.pot + ', before ' + off.spec.pot + ')');
    ok(Math.abs(on.fold - eq.fold) < 0.02, '... Elite range folds ' + on.fold.toFixed(3) + ' (equal stacks ' + eq.fold.toFixed(3) + ', before the fix ' + off.fold.toFixed(3) + ')');
    var e2 = spot({ SB: 20, BB: 20 }, c[1], 'bb', { capExcess: false });
    ok(JSON.stringify(e2.d.probs) === JSON.stringify(eq.d.probs), '... equal stacks: identical with the switch off');
  });
})();
print(fails ? fails + ' FAILURES' : 'all passed'); if (fails) throw new Error(fails + ' failures');
