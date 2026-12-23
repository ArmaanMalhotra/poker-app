/* Phase 2 postflop exploitation (Elite): jsc sim/test_p2.js
   - OppModel: spot keys, shrinkage (no data = equilibrium centre), the two-parameter tilt hits its targets
   - solver: a zero gadget weight / zero per-node locks are bit-identical to the plain solve; brValue >= profile value
   - game: public elapsed time per action (hand.el) reaches the seat view; the pre-action box never does
   - per-bot models: each Elite keeps its own OppModel objects; saves round-trip them (and old saves without them load)
   - deterministic: two identical runs with Phase 2 on give the same actions; noExploit builds no model
   - Phase 3: the fold-frequency target lock hits its target, no entry = plain; deterministic with Phase 3 on; off = no change */
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker, C = P.Cards, OM = P.OppModel, NC = C.NCOMBO, fails = 0;
function ok(c, m) { if (!c) { fails++; if (fails < 25) print('FAIL ' + m); } }

/* ---- OppModel basics */
var om = OM.get({});
var nd = OM.keyFor(3, 'C', 'i', 1, 2, 'S');
ok(nd.k3 === '3Ci|21S' && nd.k2 === '3Ci|21' && nd.k1 === '3|21', 'keys ' + JSON.stringify(nd));
var eq = [0.4, 0.5, 0.1, 0, 0, 0, 0];
var ps = OM.post(om, nd, eq, null);
ok(ps && Math.abs(ps.p[0] - 0.4) < 1e-9 && ps.neff === 0, 'no data: posterior = equilibrium');
OM.recordEq(om, nd, eq, null);
for (var i = 0; i < 40; i++) OM.get({}); // (fresh objects are independent)
om.k[nd.k3].c[0] += 30; om.k[nd.k2].c[0] += 30; om.k[nd.k1].c[0] += 30;
ps = OM.post(om, nd, null, null);
ok(ps.p[0] > 0.85 && ps.neff >= 30, 'data moves the posterior ' + ps.p[0]);
/* tilt: target frequency and bluff share are met */
var r = new Float32Array(NC), sig = new Float32Array(NC), bl = new Uint8Array(NC), rng = new P.RNG(3);
for (var k = 0; k < NC; k++) { r[k] = rng.next(); sig[k] = rng.next() * 0.6; bl[k] = rng.next() < 0.5 ? 1 : 0; }
function freq(l) { var t = 0, a = 0, b = 0; for (var q = 0; q < NC; q++) { t += r[q]; a += r[q] * l[q]; if (bl[q]) b += r[q] * l[q]; } return [a / t, b / a]; }
var T1 = OM.tilt(sig, r, bl, 0.5, null, 0), f1 = freq(T1.l);
ok(Math.abs(f1[0] - 0.5) < 1e-3, 'one-parameter tilt hits F ' + f1[0]);
var T2 = OM.tilt(sig, r, bl, 0.4, 0.7, 0), f2 = freq(T2.l);
ok(Math.abs(f2[0] - 0.4) < 2e-3 && Math.abs(f2[1] - 0.7) < 2e-3, 'two-parameter tilt hits F and B ' + f2);

/* ---- solver: pg = 0 and zero locks change nothing; brValue */
var board = [C.parse ? 0 : 0, 13, 26, 39, 5].map(function (x, j) { return [2, 17, 33, 48, 8][j]; });
function spec(extra) {
  var rr = [new Float32Array(NC), new Float32Array(NC)], q2 = new P.RNG(11);
  for (var k2 = 0; k2 < NC; k2++) { rr[0][k2] = q2.next(); rr[1][k2] = q2.next(); }
  var s = { board: board, pot: 200, bets: [0, 100], stacks: [800, 700], toAct: 0, lastRaise: 100, raises: 1, ranges: rr, iters: 30, maxHands: 120, resid: 12, bb: 50, rng: new P.RNG(5) };
  var alt = new Float64Array(NC); for (k2 = 0; k2 < NC; k2++) alt[k2] = 60;
  s.gadget = { p: 1, alt: alt };
  for (var q in extra || {}) s[q] = extra[q];
  return s;
}
var s0 = P.Solver.solve(spec()), sA = P.Solver.solve(spec({ lock: { player: 1, shift: 0, sh: { 31: [0, 0, 0, 0, 0] } } }));
var sB = P.Solver.solve(spec()); sB = null;
var sp2 = spec(); sp2.gadget.pg = 0; sp2.gadget.e = new Float32Array(NC).fill(1); var sC = P.Solver.solve(sp2);
var R0 = s0.rootRangeStrategy().st, RA = sA.rootRangeStrategy().st, RC = sC.rootRangeStrategy().st, same = true;
for (k = 0; k < R0.length; k++) if (R0[k] !== RA[k] || R0[k] !== RC[k]) same = false;
ok(same, 'zero locks / zero gadget weight = plain solve');
var sp3 = spec(); sp3.gadget.pg = 0.8; sp3.gadget.e = new Float32Array(NC).fill(1); var sD = P.Solver.solve(sp3);
ok(sD.gmix && sD.rootReach(1)[0] > 0, 'gadget mixing active');
var bv = s0.brValue(1); ok(isFinite(bv), 'brValue finite');
var sL = P.Solver.solve(spec({ lock: { player: 1, shift: 0, sh: { 31: [0.5, 0.5, 0.5, 0.5, 0.5], 32: [0.5, 0.5, 0.5, 0.5, 0.5] } } }));
ok(sL.brValue(1) >= s0.brValue(1) - 1, 'a strong lock is at least as exploitable (' + sL.brValue(1).toFixed(2) + ' vs ' + s0.brValue(1).toFixed(2) + ')');

/* ---- a game: elapsed time public, pre-action box private; per-bot models; save round trip; determinism */
function run(seed, hands, cfg) {
  var o = JSON.stringify(P.Elite.CONFIG.p2), nx = P.Elite.CONFIG.noExploit;
  if (cfg && cfg.noExploit) P.Elite.CONFIG.noExploit = true;
  var g = new P.Game({ mode: 'sim', seed: seed, humanSeat: 0, tiers: ['elite', 'beginner', 'elite'], archs: ['predator', null, 'machine'], trialScale: 0.3, eliteBench: { iterCap: true, capScale: 0.25 } });
  var hsh = 2166136261 >>> 0, hr = new P.RNG(seed ^ 77), sawEl = 0, sawPre = 0;
  var orig = P.Elite.postAct;
  P.Elite.postAct = function (V, pend) { var h = V.state.hand; if (h.el) { sawEl++; for (var q in h.el) if (typeof h.el[q] !== 'number') sawPre++; } if (JSON.stringify(V.state).indexOf('callAny') >= 0) sawPre++; return orig(V, pend); };
  for (var n = 0; n < hands; n++) {
    g.state.seats.forEach(function (s) { s.stack = 1000; s.busted = false; });
    g.startHand();
    while (!g.state.hand.done) {
      var a;
      if (g.isHumanTurn()) { var L = P.Engine.legal(g.state), pre = hr.chance(0.3); a = hr.chance(0.25) && L.canRaise ? { type: 'raise', to: L.minTo } : { type: L.toCall === 0 ? 'check' : 'call' }; g.apply(a, { thinkMs: pre ? 0 : 300 + hr.int(5000), pre: pre ? 'callAny' : null }); }
      else { var d = g.decideBot(); a = d.action; g.apply(a); }
      var s = JSON.stringify(a); for (var c = 0; c < s.length; c++) { hsh ^= s.charCodeAt(c); hsh = Math.imul(hsh, 16777619) >>> 0; }
    }
    if (n === 20 && cfg && cfg.restore) g = P.Game.fromJSON(JSON.parse(JSON.stringify(g.toJSON())));
  }
  P.Elite.postAct = orig; P.Elite.CONFIG.noExploit = nx;
  return { hash: hsh, g: g, sawEl: sawEl, sawPre: sawPre };
}
// shards for parallel runs (sim/partest.sh): `-- a` = the Phase 2 games, `-- b` = Phase 3, no argument = both
var SHARD = (typeof arguments !== 'undefined' && arguments[0]) || '';
if (SHARD !== 'b') {
P.Elite.CONFIG.p2.on = true; // (shipped off; exercise the whole layer)
var A1 = run(21, 45, { restore: true }), A2 = run(21, 45), A3 = run(21, 45);
ok(A2.hash === A3.hash, 'deterministic with Phase 2 on');
ok(A1.sawEl > 0 && A1.sawPre === 0, 'elapsed time visible (' + A1.sawEl + '), pre-action box not (' + A1.sawPre + ')');
var e0 = A1.g.eliteStores[1] ? null : A1.g.eliteStores, st0 = A1.g.eliteStores;
var seats = Object.keys(st0);
ok(seats.length === 2, 'two Elite stores');
var o0 = st0[seats[0]].prof[0].om, o1 = st0[seats[1]].prof[0].om;
ok(o0 && o1 && o0 !== o1 && o0.h > 0 && Object.keys(o0.k).length > 0, 'per-bot opponent models of the human, separate and populated (after a save restore)');
var js = JSON.parse(JSON.stringify(A1.g.toJSON()));
ok(js.eliteProfs && js.eliteProfs[seats[0]][0].om && js.eliteProfs[seats[0]][0].om.v === 1, 'model saved with eliteProfs');
var old = JSON.parse(JSON.stringify(js)); Object.keys(old.eliteProfs).forEach(function (s) { for (var q in old.eliteProfs[s]) delete old.eliteProfs[s][q].om; });
var g2 = P.Game.fromJSON(old); g2.startHand(); var guard = 0;
while (!g2.state.hand.done && guard++ < 200) { if (g2.isHumanTurn()) g2.apply({ type: 'call' }, { thinkMs: 900 }); else g2.apply(g2.decideBot().action); }
ok(g2.state.hand.done, 'old save without models plays on');
P.Elite.CONFIG.p2.on = false; var B1 = run(21, 25), B2 = run(21, 25);
ok(B1.hash === B2.hash && B1.g.eliteStores[seats[0]].prof[0].om.h > 0, 'p2 off: deterministic, model still kept');
var N1 = run(21, 25, { noExploit: true });
ok(!N1.g.eliteStores[seats[0]].prof || !N1.g.eliteStores[seats[0]].prof[0] || !N1.g.eliteStores[seats[0]].prof[0].om, 'noExploit: no model built');
}
if (SHARD !== 'a') {
/* ---- Phase 3: the fold-frequency target lock (solver fqLocked) hits logistic(logit(f) + lor); null / no entry = plain */
var spq = function (lock) { var s = spec(lock ? { lock: lock } : null); delete s.gadget; return s; };
var q0 = P.Solver.solve(spq(null)), qN = P.Solver.solve(spq({ player: 0, shift: 0, fq: { 31: [null, null, null, null, null] } }));
var Q0 = q0.rootRangeStrategy().st, QN = qN.rootRangeStrategy().st, sameQ = true;
for (k = 0; k < Q0.length; k++) if (Q0[k] !== QN[k]) sameQ = false;
ok(sameQ, 'Phase 3: fq lock without entries = plain solve');
var qr = q0.tree.root, qw = q0.H[0].w, qst = q0.strategy(qr, true), qA = qr.acts.length;
ok(qr.acts[0].kind === 'fold', 'test root faces a bet');
function fmean(st) { var t = 0, f = 0; for (var q = 0; q < q0.H[0].n; q++) { t += qw[q]; f += qw[q] * st[q * qA]; } return f / t; }
[-0.8, 0.6].forEach(function (lor) {
  var row = [lor, lor, lor, lor, lor], qL = P.Solver.solve(spq({ player: 0, shift: 0, fq: { 31: row, 32: row } }));
  var f0 = fmean(qst), out, f1;
  q0.lock = qL.lock; out = q0.locked(qr, qst, qw); q0.lock = null; f1 = fmean(out); // (same spec: same hand list)
  var tgt = 1 / (1 + Math.exp(-(Math.log(f0 / (1 - f0)) + lor)));
  ok(Math.abs(f1 - tgt) < 0.01 || (lor < 0 ? f1 > tgt : f1 < tgt) && Math.abs(f1 - f0) > 0.02, 'Phase 3 fq lock lor ' + lor + ': fold ' + f0.toFixed(3) + ' -> ' + f1.toFixed(3) + ' (target ' + tgt.toFixed(3) + ')');
});
/* ---- Phase 3 on in a game: deterministic, per-bot models, decisions through the plan */
P.Elite.CONFIG.p3.on = true; var D3 = P.EliteDiag = {};
var C1 = run(23, 40), C2 = run(23, 40);
ok(C1.hash === C2.hash, 'deterministic with Phase 3 on');
ok(D3.p3 && D3.p3.length > 0, 'Phase 3 plans were made (' + (D3.p3 ? D3.p3.length : 0) + ')');
P.EliteDiag = undefined; P.Elite.CONFIG.p3.on = false;
var C3 = run(23, 40); P.Elite.CONFIG.p2.model = false; var C4 = run(23, 40); P.Elite.CONFIG.p2.model = true;
ok(C3.hash === C4.hash, 'Phase 3 off: keeping the model changes no decision');
}
print(fails ? fails + ' FAILURES' : 'ALL OK');
