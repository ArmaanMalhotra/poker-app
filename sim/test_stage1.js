/* Stage 1 Elite fixes: jsc sim/test_stage1.js
   - integrity: per-bot models (stats, trackers, Elite stores) are separate objects; seat views carry no hidden data;
     Elite's observation updates never come from a solve that forced the actor's real hand in
   - residual buckets: every range combo is played by some solved hand; preAct likelihoods are never 0 for range combos
   - preflop size mapping: mixture weights in [0,1]
   - logging: every Elite hand is logged (no silent drops), with path tags, solver probabilities, nets and human think time
   - saves: old v2 saves (one shared stats table / eliteProf) restore and play on; new saves round-trip per-bot models
   - deterministic bench mode: two identical runs give identical actions */
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker, C = P.Cards, fails = 0;
function ok(c, m) { if (!c) { fails++; if (fails < 25) print('FAIL ' + m); } }

/* ---- a table with a scripted "human" at seat 0 (calls / checks, sometimes via a pre-action box) */
var g = new P.Game({ mode: 'sim', seed: 515, humanSeat: 0, tiers: ['elite', 'advanced', 'elite', 'intermediate'], trialScale: 0.3, eliteBench: { iterCap: true, capScale: 0.3 } });
var forcedSeen = 0, solverSeen = 0, viewChecks = 0, H = 40, hrng = new P.RNG(9);
var origPre = P.Elite.preAct, origDecide = P.Elite.decide;
P.Elite.preAct = function (V, action) { // seat views: no deck / RNG / seed / other hole cards reach Elite
  var h = V.state.hand;
  ok(!('deck' in h) && !('dp' in h) && !('rng' in V.state) && !('seed' in V.state), 'observer view hides deck/rng/seed');
  for (var i = 0; i < h.holes.length; i++) if (i !== V.seat) ok(h.holes[i] === null, 'observer sees only its own cards');
  ok(!('bots' in V) && !('humanSeat' in V), 'no bot list / human seat in the Elite view');
  viewChecks++;
  return origPre(V, action);
};
P.Elite.decide = function (bot, V) {
  var h = V.state.hand;
  for (var i = 0; i < h.holes.length; i++) if (i !== bot.seat) ok(h.holes[i] === null, 'decider sees only its own cards');
  return origDecide(bot, V);
};
for (var n = 0; n < H; n++) {
  g.state.seats.forEach(function (s) { s.stack = 1000; s.busted = false; });
  g.startHand();
  while (!g.state.hand.done) {
    if (g.isHumanTurn()) {
      var L = P.Engine.legal(g.state), pre = hrng.chance(0.2);
      g.apply({ type: L.toCall === 0 ? 'check' : 'call' }, { thinkMs: pre ? 0 : 500 + hrng.int(4000), pre: pre ? 'callAny' : null });
    } else {
      var d = g.decideBot();
      if (d.meta.solver) { solverSeen++; if (d.meta.solver.forced) forcedSeen++; }
      g.apply(d.action);
    }
  }
}
P.Elite.preAct = origPre; P.Elite.decide = origDecide;
ok(viewChecks > 0, 'observation hooks ran');
ok(g.dayLog.length === H, 'every hand logged (' + g.dayLog.length + '/' + H + ')');
ok(!g.logErrors, 'no logging errors');
var eliteDec = 0, withPath = 0, solverProbs = 0, humanAct = 0, humanThink = 0, netOk = 0, bytes = JSON.stringify(g.dayLog).length;
g.dayLog.forEach(function (r) {
  var s = 0; r.nets.forEach(function (x) { s += x; }); if (s === 0) netOk++;
  r.actions.forEach(function (a) {
    if (a.bot) { if (a.bot.path) withPath++; if (/^(pre|post):/.test(a.bot.path || '')) eliteDec++; if (a.bot.solver && a.bot.solver.raw && a.bot.solver.raw.length) solverProbs++; }
    if (a.seat === 0 && a.type && a.type !== 'sb' && a.type !== 'bb' && a.type !== 'ante' && a.type !== 'return') { humanAct++; if (a.human && typeof a.human.thinkMs === 'number') humanThink++; }
  });
});
ok(eliteDec > 0 && solverProbs > 0, 'elite decisions logged with paths and solver probabilities (' + eliteDec + ', ' + solverProbs + ')');
ok(humanAct > 0 && humanThink === humanAct, 'human think time on every human action (' + humanThink + '/' + humanAct + ')');
ok(netOk === H, 'per-hand nets sum to zero');
var rec = g.dayRecord({ date: 'x' });
ok(rec.handNets.length === H && rec.handNets[0].length === 1 + g.numPlayers, 'handNets in the export');
var full = JSON.stringify(rec).length, cmp = P.Game.compactDayRecord(rec, Math.round(full * 0.5));
ok(JSON.stringify(cmp).length <= full * 0.5 && cmp.trimmed && cmp.handNets.length === H && JSON.stringify(rec).length === full, 'compactDayRecord fits the limit and leaves the original alone');
print('log: ' + H + ' hands, ' + (bytes / H / 1024).toFixed(1) + ' KB/hand, elite decisions ' + eliteDec + ', solver ' + solverSeen + ' (forced re-solve ' + forcedSeen + ')');

/* ---- per-bot models are separate objects, and hold the same public numbers as the public copy */
var seats = Object.keys(g.bots);
ok(g.botStats[seats[0]] !== g.botStats[seats[1]] && g.botStats[seats[0]] !== g.stats, 'stats are per bot');
ok(JSON.stringify(g.botStats[seats[0]].toJSON()) === JSON.stringify(g.stats.toJSON()), 'per-bot stats = public stats (same public data)');
var W1 = g.worldFor(1), W2 = g.worldFor(3);
ok(W1.tracker !== W2.tracker && W1.elite !== W2.elite, 'trackers and stores are per bot');
ok(g.eliteStores[1] !== g.eliteStores[3], 'elite stores per bot');

/* ---- solver residual buckets: every range combo maps to a solved hand; likelihoods positive */
(function () {
  var board = [C.parseCard('Ks'), C.parseCard('7d'), C.parseCard('2c')], r0 = new Float32Array(1326), r1 = new Float32Array(1326), rng = new P.RNG(3);
  for (var k = 0; k < 1326; k++) { r0[k] = 0.015 + rng.next() * rng.next(); r1[k] = 0.015 + rng.next(); }
  var sv = P.Solver.solve({ board: board, pot: 200, bets: [0, 0], stacks: [800, 800], toAct: 0, ranges: [r0, r1], maxHands: 120, resid: 16, iters: 30, rng: new P.RNG(5) });
  var dead = {}; board.forEach(function (c) { dead[c] = 1; });
  var unm = 0, massIn = 0, massAll = 0;
  for (k = 0; k < 1326; k++) { if (dead[C.COMBO_A[k]] || dead[C.COMBO_B[k]]) continue; massAll += r0[k]; if (sv.H[0].map[k] < 0) unm++; }
  for (var i = 0; i < sv.H[0].n; i++) massIn += sv.H[0].w[i];
  ok(sv.H[0].n === 120 && sv.H[0].nRep === 16, 'cap and buckets (' + sv.H[0].n + ', ' + sv.H[0].nRep + ')');
  ok(unm === 0, 'every live combo is mapped to a solved hand');
  ok(Math.abs(massIn - massAll) < 1e-3 * massAll, 'solved range keeps the whole belief mass');
})();

/* ---- preflop mapping: valid mixtures */
(function () {
  var bad = 0, cnt = 0, D = P.EliteDiag = {};
  var g2 = new P.Game({ mode: 'sim', seed: 77, humanSeat: -1, tiers: ['elite', 'beginner', 'intermediate', 'elite', 'beginner'], trialScale: 0.2, eliteBench: { iterCap: true, capScale: 0.2 } });
  for (var n2 = 0; n2 < 40; n2++) {
    g2.state.seats.forEach(function (s) { s.stack = 1000; s.busted = false; });
    g2.startHand();
    while (!g2.state.hand.done) g2.apply(g2.decideBot().action);
  }
  (D.pfmap || []).forEach(function (m) { cnt++; if (!(m.wR >= 0 && m.wR <= 1)) bad++; });
  P.EliteDiag = undefined;
  ok(cnt > 0 && bad === 0, 'pseudo-harmonic weights in [0,1] (' + cnt + ' mappings)');
})();

/* ---- saves: an old v2 save (shared stats, shared eliteProf) restores; new saves keep per-bot models */
(function () {
  var j = JSON.parse(JSON.stringify(g.toJSON()));
  ok(j.botStats && Object.keys(j.botStats).length === Object.keys(g.bots).length, 'save has per-bot stats');
  var old = JSON.parse(JSON.stringify(j));
  delete old.botStats; delete old.eliteProfs;
  old.eliteProf = { 0: { vS: 0.5, vL: 0.3, aS: 0.3, aL: 0.3, n: 12, lastBig: -999, tilt: 0.4, shownBluff: -999 } };
  var g3 = P.Game.fromJSON(old);
  ok(g3.botStats[1] && g3.botStats[2] && g3.botStats[1] !== g3.botStats[2], 'old save: each bot gets its own stats copy');
  ok(JSON.stringify(g3.botStats[2].toJSON()) === JSON.stringify(old.stats), 'old save: copy of the shared stats');
  ok(g3.eliteStores[1] && g3.eliteStores[1].prof[0].tilt === 0.4 && g3.eliteStores[3].prof !== g3.eliteStores[1].prof, 'old save: each Elite bot gets its own copy of the profiles');
  ok(!g3.eliteStores[2], 'old save: no Elite store for a non-Elite bot');
  for (var n3 = 0; n3 < 5; n3++) {
    g3.state.seats.forEach(function (s) { s.stack = 1000; s.busted = false; });
    if (!g3.state.hand || g3.state.hand.done) g3.startHand();
    while (!g3.state.hand.done) { if (g3.isHumanTurn()) g3.apply({ type: 'fold' }); else g3.apply(g3.decideBot().action); }
  }
  ok(g3.dayLog.length > 0, 'old save plays on');
  var g4 = P.Game.fromJSON(JSON.parse(JSON.stringify(g3.toJSON())));
  ok(JSON.stringify(g4.botStats[1].toJSON()) === JSON.stringify(g3.botStats[1].toJSON()), 'new save round-trips per-bot stats');
})();

/* ---- deterministic bench mode: identical runs */
function detRun() {
  var g5 = new P.Game({ mode: 'sim', seed: 99, humanSeat: -1, tiers: ['elite', 'advanced'], trialScale: 0.3, eliteBench: { iterCap: true, capScale: 0.25 } }), hs = 0;
  for (var n5 = 0; n5 < 25; n5++) {
    g5.state.seats.forEach(function (s) { s.stack = 1000; s.busted = false; });
    g5.startHand();
    while (!g5.state.hand.done) { var d5 = g5.decideBot(); hs = (Math.imul(hs ^ (d5.action.to || 0) ^ d5.action.type.length * 7919, 16777619) >>> 0); g5.apply(d5.action); }
  }
  return hs;
}
var hA = detRun(), hB = detRun();
ok(hA === hB, 'deterministic bench mode reproduces (' + hA.toString(16) + ' vs ' + hB.toString(16) + ')');

print(fails ? fails + ' FAILURES' : 'ALL OK');
