/* bb-aggr checks (research/elite-diagnosis.md "BB out-of-position aggression"): jsc sim/test_bbaggr.js
   The switches only change Elite's OWN root options when it is the big blind of a heads-up table (exactly 2 dealt in) above
   CONFIG.deepBB: bbNoLead (no flop lead into the preflop raiser), bb3bpSizes (flop c-bet sizes in a pot Elite 3-bet),
   bbTurnSizes (turn root bet sizes after flop check-check; bbTurnAll after any flop line). Each check plays a hand to Elite's decision and
   reads the root spec of its decision solve, with the switches on and off. */
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker, CFG = P.Elite.CONFIG, fails = 0, t0 = Date.now();
P.EliteBench = { iterCap: true, capScale: 0.15 };
function ok(c, msg) { if (!c) { fails++; print('FAIL ' + msg); } else print('ok   ' + msg); }
var ON = { bbNoLead: true, bb3bpSizes: [0.33, 1.25], bbTurnSizes: [0.33, 1.0], bbTurnAll: true };
var OFF = { bbNoLead: false, bb3bpSizes: null, bbTurnSizes: null, bbTurnAll: false };
/* tiers: seat tiers; depth bb; line: actions until Elite's decision ({who:'sb'|'bb'|seat, a:{type,to(bb)}}); elite: 'bb' | 'sb' */
function spot(tiers, depth, line, elite, conf) {
  var save = {}, k; for (k in conf) { save[k] = CFG[k]; CFG[k] = conf[k]; }
  var S0 = P.Solver.solve, roots = [];
  try {
    var g = new P.Game({ mode: 'sim', seed: 91, humanSeat: -1, tiers: tiers, archs: tiers.map(function () { return 'machine'; }), trialScale: 0.3, sb: 50, bb: 100, startStack: depth * 100 });
    g.startHand();
    var h = g.state.hand;
    line.forEach(function (x) {
      var a = { type: x.type }; if (x.to) a.to = Math.round(x.to * 100);
      var n0 = h.actions.length; g.apply(a); if (h.actions.length === n0) throw new Error('illegal ' + JSON.stringify(x));
    });
    var E = elite === 'bb' ? h.bbSeat : h.sbSeat;
    if (h.toAct !== E) throw new Error('not Elite to act: ' + h.toAct + ' vs ' + E);
    P.Solver.solve = function (spec) { if (spec.toAct !== undefined) roots.push({ noRaise: !!spec.noRaise, rootSizes: spec.rootSizes ? JSON.stringify(spec.rootSizes.bet) : null }); return S0.apply(this, arguments); };
    var d = P.Elite.decide(g.bots[E], g.eliteView(E));
    return { roots: roots, d: d, street: h.street };
  } finally { P.Solver.solve = S0; for (k in save) CFG[k] = save[k]; }
}
var C = { type: 'call' }, K = { type: 'check' };
function R(to) { return { type: 'raise', to: to }; }
var HU = ['elite', 'elite'];
(function () {
  // 1. bbNoLead: single-raised pot, BB first to act on the flop
  var srp = [R(2.5), C];
  var a = spot(HU, 200, srp, 'bb', ON), b = spot(HU, 200, srp, 'bb', OFF);
  ok(a.street === 1 && a.roots.length && a.roots.every(function (r) { return r.noRaise; }), '200bb SRP flop, Elite BB first to act: no lead in any decision solve (switch on)');
  ok(a.d.action.type === 'check', '... and it checks (' + a.d.action.type + ')');
  ok(b.roots.every(function (r) { return !r.noRaise && !r.rootSizes; }), '... switch off: the old root');
  var c20 = spot(HU, 20, srp, 'bb', ON), d20 = spot(HU, 20, srp, 'bb', OFF);
  ok(JSON.stringify(c20.roots) === JSON.stringify(d20.roots) && JSON.stringify(c20.d.action) === JSON.stringify(d20.d.action), '20bb: identical with the switches on');
  // Elite as the SB facing the BB's check: untouched
  var sa = spot(HU, 200, [R(2.5), C, K], 'sb', ON), sb = spot(HU, 200, [R(2.5), C, K], 'sb', OFF);
  ok(JSON.stringify(sa.roots) === JSON.stringify(sb.roots) && JSON.stringify(sa.d.action) === JSON.stringify(sb.d.action), '200bb Elite SB on the flop: identical with the switches on');
  // 3 dealt in, heads-up pot (button folds): untouched
  var t3 = ['elite', 'elite', 'elite'];
  var x3 = spot(t3, 200, [R(2.5), { type: 'fold' }, C], 'bb', ON), y3 = spot(t3, 200, [R(2.5), { type: 'fold' }, C], 'bb', OFF);
  ok(JSON.stringify(x3.roots) === JSON.stringify(y3.roots) && JSON.stringify(x3.d.action) === JSON.stringify(y3.d.action), '3-handed table, button raise, SB folds, BB first on the flop: identical with the switches on');
  // 2. bb3bpSizes: Elite (BB) 3-bet, called; first to act on the flop
  var tb = spot(HU, 200, [R(2.5), R(10), C], 'bb', ON);
  ok(tb.roots.length && tb.roots.every(function (r) { return r.rootSizes === '[0.33,1.25]' && !r.noRaise; }), '200bb 3-bet pot Elite 3-bet: flop root sizes [0.33,1.25]');
  var tbo = spot(HU, 200, [R(2.5), R(10), C], 'bb', OFF);
  ok(tbo.roots.every(function (r) { return r.rootSizes === null; }), '... switch off: the standard sizes');
  // 3. bbTurnSizes: SRP, flop checked through, BB first on the turn; and after a called flop check-raise (bbTurnAll)
  var tk = spot(HU, 200, [R(2.5), C, K, K], 'bb', ON);
  ok(tk.street === 2 && tk.roots.length && tk.roots.every(function (r) { return r.rootSizes === '[0.33,1]'; }), '200bb SRP turn after check-check: root bet sizes [0.33,1]');
  var tko = spot(HU, 200, [R(2.5), C, K, K], 'bb', { bbTurnSizes: [0.33, 1.0], bbTurnAll: false, bbNoLead: false, bb3bpSizes: null });
  ok(tko.roots.every(function (r) { return r.rootSizes === '[0.33,1]'; }), '... also without bbTurnAll');
  var tx = spot(HU, 200, [R(2.5), C, K, R(1.65), R(5), C], 'bb', ON), txo = spot(HU, 200, [R(2.5), C, K, R(1.65), R(5), C], 'bb', { bbTurnSizes: [0.33, 1.0] });
  ok(tx.street === 2 && tx.roots.every(function (r) { return r.rootSizes === '[0.33,1]'; }), '200bb SRP turn after a called flop check-raise (bbTurnAll): the same sizes');
  ok(txo.roots.every(function (r) { return r.rootSizes === null; }), '... not without bbTurnAll');
})();
print((fails ? fails + ' FAILED' : 'all passed') + ' (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)');
if (fails) throw new Error(fails + ' failures');
