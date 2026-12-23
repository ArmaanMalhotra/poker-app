/* ov-pop H4-lite population layer (CONFIG.pop): jsc sim/test_pop.js
   - off by default: no solve gets a population lock
   - on: only solves against the seat flagged isHuman (the app's player seat) get one; never against bots
   - solver: a zero pq table is a no-op; a non-zero one changes the root strategy */
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker, C = P.Cards, fails = 0;
function ok(c, m) { if (!c) { fails++; print('FAIL ' + m); } }
ok(P.Elite.CONFIG.pop && P.Elite.CONFIG.pop.on === false, 'CONFIG.pop ships off');
/* who gets locked: wrap Solver.solve and record the locked seat of every decision solve with a pq lock */
var origSolve = P.Solver.solve, locked = [], cur = null;
P.Solver.solve = function (spec) { if (spec.lock && spec.lock.pq && cur) locked.push(cur); return origSolve.apply(this, arguments); };
function play(humanSeat, on, H) {
  locked = [];
  P.Elite.CONFIG.popBench = on ? 'on=1' : null;
  var tiers = humanSeat >= 0 ? ['elite', 'elite', 'elite'] : ['elite', 'elite', 'elite', 'elite'];
  var g = new P.Game({ mode: 'sim', seed: 4242, humanSeat: humanSeat, tiers: tiers, trialScale: 0.3, eliteBench: { iterCap: true, capScale: 0.25 } }), rng = new P.RNG(5), n = 0;
  for (var k = 0; k < H; k++) {
    g.state.seats.forEach(function (s) { s.stack = 1000; s.busted = false; });
    g.startHand();
    while (!g.state.hand.done) {
      if (g.isHumanTurn()) { var L = P.Engine.legal(g.state); g.apply({ type: L.toCall === 0 ? (rng.chance(0.3) && L.canRaise ? 'raise' : 'check') : 'call', to: L.minTo }, { thinkMs: 900 }); continue; }
      var h = g.state.hand, seat = g.toAct(), live = [];
      for (var i = 0; i < h.p.length; i++) if (h.p[i].inHand && !h.p[i].folded) live.push(i);
      cur = { seat: seat, opp: live.length === 2 ? live[live.length - 1 - live.indexOf(seat)] : -1 };
      var d = g.decideBot(); cur = null; n++;
      g.apply(d.action);
    }
  }
  P.Elite.CONFIG.popBench = null;
  return { locked: locked.slice(), g: g };
}
var a = play(0, false, 30);
ok(a.locked.length === 0, 'off: no population lock (' + a.locked.length + ')');
var b = play(0, true, 30);
ok(b.locked.length > 0, 'on: population locks vs the human seat (' + b.locked.length + ')');
ok(b.locked.every(function (x) { return x.opp === 0; }), 'on: only solves against seat 0 (the human) are locked');
var c = play(-1, true, 30);
ok(c.locked.length === 0, 'on, no human at the table: no lock (' + c.locked.length + ')');
P.Solver.solve = origSolve;
/* solver: zero table = no-op, non-zero = different root strategy */
var rng = new P.RNG(7); function rr() { var w = new Float32Array(1326); for (var k = 0; k < 1326; k++) w[k] = rng.next() < 0.5 ? rng.next() : 0; return w; }
var R0 = rr(), R1 = rr(), board = 'Qh Jh 4c 8s'.split(' ').map(C.parseCard);
function root(lock) {
  var sp = { board: board, pot: 500, bets: [0, 0], stacks: [700, 700], toAct: 0, ranges: [R0, R1], maxHands: 120, iters: 120, rng: new P.RNG(3), flopRunouts: 49, bb: 50, leaf: 'eq' };
  if (lock) sp.lock = lock;
  var sv = P.Solver.solve(sp); return Array.prototype.slice.call(sv.strategy(sv.tree.root, true));
}
var s0 = root(null), sz = root({ player: 1, shift: 0, pq: { 21: [0, 0, 0, 0, 0], 31: [0, 0, 0, 0, 0] } }), s1 = root({ player: 1, shift: 0, pq: { abs: { 21: [0, 0, 0, 0.65, 0.65], 31: [0, 0, 0, 0.72, 0.72] }, aw: 0.85 } });
var dz = 0, d1 = 0; for (var i = 0; i < s0.length; i++) { dz = Math.max(dz, Math.abs(s0[i] - sz[i])); d1 = Math.max(d1, Math.abs(s0[i] - s1[i])); }
ok(dz === 0, 'zero pq table is bit-identical (' + dz + ')');
ok(d1 > 0.05, 'abs pq changes the root strategy (' + d1.toFixed(3) + ')');
print(fails ? fails + ' FAILURES' : 'ALL OK');
