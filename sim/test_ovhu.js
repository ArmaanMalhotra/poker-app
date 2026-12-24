/* ov-hu checks (research/overnight/hu.md): jsc sim/test_ovhu.js
   1. deepCapOrder (HU200 AKo push/fold cap bug): facing a 200bb open-jam / limp-jam Elite calls AK at least as often as JJ
      and TT (before: AK folded 100%, TT called); 100bb AK calls; 20bb identical with the switch on and off.
   2. sbV5F: Elite SB 4-bets to 22bb at 200bb and faces a non-all-in 5-bet to 49.5bb: AK calls with the switch (folded 77% off);
      72o-type hands are never in that spot, and a 5-bet JAM keeps the chart call-off (unchanged); 20bb untouched.
   3. sbFlopSizes: SRP flop, Elite SB (raiser) checked to: root bet sizes replaced; the BB's solves and 20bb untouched. */
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker, C = P.Cards, En = P.Engine, CFG = P.Elite.CONFIG, fails = 0; CFG.pfV3 = CFG.pfRS = false; CFG.rm.on = false; // (rm: its gadget model takes the place of bbTurnPg)
// // (v3-preflop) these checks pin decisions of the old charts and fallbacks
P.EliteBench = { iterCap: true, capScale: 0.25 };
function ok(c, msg) { if (!c) { fails++; print('FAIL ' + msg); } else print('ok   ' + msg); }

/* o: { n (seats, default 5), level (0-based blind level), stacks: {POS: bb}, busted: [POS..], hero: POS, hole, line: [[POS, 'f'|'c'|'a'|raise-to bb]],
   conf: CONFIG overrides, cash: true for a day (cash) table, depth: start stack (bb) }. Positions are named from the big
   blind backwards over the live seats: BB, SB, BTN, CO, UTG (heads-up: SB, BB). */
function pspot(o) {
  var n = o.n || 5, opts = { mode: 'sim', format: o.cash ? 'day' : 'tourney', seed: 11, humanSeat: -1, tiers: Array(n).fill('elite'), archs: Array(n).fill('machine'), trialScale: 0.3 };
  if (o.cash) { opts.sb = 50; opts.bb = 100; opts.startStack = (o.depth || 100) * 100; }
  function mk() { var g = new P.Game(opts); g.state.handNo = (o.level || 0) * 10; return g; }
  var NAMES = ['BB', 'SB', 'BTN', 'CO', 'UTG'];
  function posMap(g, h) { // seat by position name, from the BB backwards over the seats dealt in
    var m = {}, live = [], k, s;
    for (k = 1; k <= n; k++) { s = (h.bbSeat + k) % n; if (h.p[s].inHand) live.push(s); }
    if (live.length === 2) { m.SB = h.sbSeat; m.BB = h.bbSeat; return m; }
    for (k = 0; k < live.length; k++) m[NAMES[k]] = live[live.length - 1 - k];
    return m;
  }
  var bustN = (o.busted || []).length;
  // first pass: which seats get which position (busting seats changes the order; bust the seats right after the BB)
  var g0 = mk(), bust = [];
  if (bustN) { var b0 = mk(); b0.startHand(); for (var q = 1; q <= bustN; q++) bust.push((b0.state.hand.bbSeat + q) % n); }
  bust.forEach(function (s) { g0.state.seats[s].stack = 0; g0.state.seats[s].busted = true; });
  g0.startHand();
  var map = posMap(g0, g0.state.hand), g = mk(), bb = g.state.bb;
  bust.forEach(function (s) { g.state.seats[s].stack = 0; g.state.seats[s].busted = true; });
  var bbLv = g0.state.bb;
  for (var p in o.stacks) g.state.seats[map[p]].stack = Math.round(o.stacks[p] * bbLv);
  g.startHand();
  var h = g.state.hand; bb = g.state.bb;
  var map2 = posMap(g, h); for (var p2 in map) if (map2[p2] !== map[p2]) throw new Error('position map moved');
  var hero = map[o.hero], used = {};
  var mine = o.hole.match(/../g).map(function (c) { return C.parseCard(c); }); mine.forEach(function (c) { used[c] = 1; });
  for (var s2 = 0; s2 < n; s2++) { if (s2 === hero) { h.holes[s2] = mine; continue; } var ph = []; for (var c = 51; c >= 0 && ph.length < 2; c--) if (!used[c]) { ph.push(c); used[c] = 1; } h.holes[s2] = ph; }
  o.line.forEach(function (a) {
    if (h.toAct !== map[a[0]]) throw new Error('order: expected ' + a[0] + ' (seat ' + map[a[0]] + ') got seat ' + h.toAct);
    var L = En.legal(g.state);
    if (a[1] === 'f') g.apply({ type: 'fold' }); else if (a[1] === 'c') g.apply({ type: L.toCall ? 'call' : 'check' }); else if (a[1] === 'a') g.apply({ type: 'raise', to: L.maxTo }); else g.apply({ type: 'raise', to: Math.round(a[1] * bb) });
  });
  if (h.toAct !== hero) throw new Error('hero not to act');
  var save = {}, had = {}, k; for (k in o.conf || {}) { had[k] = k in CFG; save[k] = CFG[k]; CFG[k] = o.conf[k]; }
  var d, bfv = P.Tourney.bubbleFactor(g.state, hero, h.lastAggressor);
  try { P.EliteDiag = {}; d = P.Elite.decide(g.bots[hero], g.eliteView(hero)); d.path = P.EliteDiag.path; } finally { for (k in save) { if (had[k]) CFG[k] = save[k]; else delete CFG[k]; } P.EliteDiag = undefined; }
  var pc = d.probs && d.probs.call !== undefined ? d.probs.call : (d.meta && d.meta.probs && d.meta.probs.call !== undefined ? d.meta.probs.call : (d.action.type === 'call' ? 1 : 0));
  return { pCall: pc, pFold: +(d.meta && d.meta.probs && d.meta.probs.fold || 0), act: d.action.type, path: d.path || (d.meta && d.meta.path), notes: (d.meta && d.meta.notes || []).join(' | '), bf: bfv };
}
var HU = ['elite', 'elite'];
function rspot(depth, line, elite, conf) { // root spec sizes of Elite's decision solves (from test_bbaggr.js)
  var save = {}, k; for (k in conf) { save[k] = CFG[k]; CFG[k] = conf[k]; }
  var S0 = P.Solver.solve, roots = [], pgs = [];
  try {
    var g = new P.Game({ mode: 'sim', seed: 91, humanSeat: -1, tiers: HU, archs: ['machine', 'machine'], trialScale: 0.3, sb: 50, bb: 100, startStack: depth * 100 });
    g.startHand();
    var h = g.state.hand;
    line.forEach(function (x) { var a = { type: x.type }; if (x.to) a.to = Math.round(x.to * 100); var n0 = h.actions.length; g.apply(a); if (h.actions.length === n0) throw new Error('illegal ' + JSON.stringify(x)); });
    var E = elite === 'bb' ? h.bbSeat : h.sbSeat;
    if (h.toAct !== E) throw new Error('not Elite to act');
    P.Solver.solve = function (spec) { if (spec.toAct !== undefined) { roots.push(spec.rootSizes ? JSON.stringify(spec.rootSizes.bet) : null); pgs.push(spec.gadget ? spec.gadget.pg || 0 : -1); } return S0.apply(this, arguments); };
    var d = P.Elite.decide(g.bots[E], g.eliteView(E));
    return { roots: roots, d: d, pgs: pgs };
  } finally { P.Solver.solve = S0; for (k in save) CFG[k] = save[k]; }
}
(function () {
  // 1. deepCapOrder
  function jam(depth, hole, line, hero, on) { return pspot({ n: 2, cash: true, depth: depth, stacks: { SB: depth, BB: depth }, hero: hero, hole: hole, line: line, conf: { deepCapOrder: on } }); }
  var OJ = [['SB', 'a']], LJ = [['SB', 'c'], ['BB', 'a']];
  [[OJ, 'BB', 'open-jam'], [LJ, 'SB', 'limp-jam']].forEach(function (c) {
    var ak = jam(200, 'AhKd', c[0], c[1], true), jj = jam(200, 'JhJd', c[0], c[1], true), tt = jam(200, 'TsTd', c[0], c[1], true), ak0 = jam(200, 'AhKd', c[0], c[1], false);
    ok(ak.pCall > 0.3 && ak.pCall >= tt.pCall && jj.pCall > 0.5, '200bb ' + c[2] + ': AKo calls ' + ak.pCall.toFixed(2) + ' (JJ ' + jj.pCall.toFixed(2) + ', TT ' + tt.pCall.toFixed(2) + ')');
    ok(ak0.pCall < 0.05, '... switch off reproduces the bug (AKo ' + ak0.pCall.toFixed(2) + ')');
    var a1 = jam(100, 'AhKd', c[0], c[1], true);
    ok(a1.pCall > 0.9, '100bb ' + c[2] + ': AKo calls ' + a1.pCall.toFixed(2));
  });
  ['AhKd', 'Ts9s', 'QhJd', '8c8d'].forEach(function (ho) {
    var x = jam(20, ho, OJ, 'BB', true), y = jam(20, ho, OJ, 'BB', false);
    ok(x.pCall === y.pCall && x.act === y.act, '20bb open-jam ' + ho + ': identical (' + x.pCall.toFixed(2) + ')');
  });
  // 2. sbV5F
  var L5 = [['SB', 2.5], ['BB', 10], ['SB', 22], ['BB', 49.5]];
  function v5(depth, hole, line, f) { return pspot({ n: 2, cash: true, depth: depth, stacks: { SB: depth, BB: depth }, hero: 'SB', hole: hole, line: line, conf: { sbV5F: f } }); }
  var on = v5(200, 'AhKs', L5, 0.03), off = v5(200, 'AhKs', L5, 0);
  ok(on.pCall > 0.9 && /sbV5/.test(on.notes), '200bb SB 4-bet, faces a 5-bet to 49.5bb: AKs calls ' + on.pCall.toFixed(2) + ' (off ' + off.pCall.toFixed(2) + ')');
  var nine = v5(200, '9d9c', L5, 0.03);
  ok(nine.pCall < 0.2, '... 99 still folds (' + nine.pCall.toFixed(2) + ')');
  var LJ5 = [['SB', 2.5], ['BB', 10], ['SB', 22], ['BB', 'a']], ja = v5(200, 'AhKs', LJ5, 0.03), jb = v5(200, 'AhKs', LJ5, 0);
  ok(ja.pCall === jb.pCall && ja.path === jb.path, '... a 5-bet JAM: unchanged (' + ja.path + ' ' + ja.pCall.toFixed(2) + ')');
  var t20a = v5(20, 'AhKs', [['SB', 2], ['BB', 6]], 0.03), t20b = v5(20, 'AhKs', [['SB', 2], ['BB', 6]], 0);
  ok(t20a.pCall === t20b.pCall && t20a.act === t20b.act, '20bb SB facing a 3-bet: identical');
  // the same spots as Elite plays them now (v3 charts and the on-the-fly solve): no strong hand folds, trash does
  function now(hero, hole, line) { return pspot({ n: 2, cash: true, depth: 200, stacks: { SB: 200, BB: 200 }, hero: hero, hole: hole, line: line, conf: { pfV3: true, pfRS: true, sbV5F: 0.03 } }); }
  ['AhKs', 'KhKd', 'QhQd'].forEach(function (x) { var z = now('SB', x, L5); ok(z.pFold < 0.02, '... v3: ' + x + ' continues vs the 5-bet (' + z.path + ', folds ' + z.pFold.toFixed(2) + ')'); });
  ['7h2d', 'Jh4d', '9h3s'].forEach(function (x) { var z = now('SB', x, L5); ok(z.pFold > 0.95, '... v3: ' + x + ' folds, though it never takes this line (' + z.path + ', folds ' + z.pFold.toFixed(2) + ')'); });
  print('for the record, v3: 99 vs the 5-bet calls ' + now('SB', '9d9c', L5).pCall.toFixed(2) + ', 66 ' + now('SB', '6d6c', L5).pCall.toFixed(2) + ', AJo ' + now('SB', 'AhJd', L5).pCall.toFixed(2));
  var L4 = [['SB', 2.25], ['BB', 8.35], ['SB', 25.05]];
  ['AhAd', 'KhKd', 'QhQd', 'AhKd'].forEach(function (x) { var z = now('BB', x, L4); ok(z.pFold < 0.02, 'v3: ' + x + ' in the BB vs a 4-bet to 25bb never folds (' + z.path + ')'); });
  ok(now('BB', '7h2d', L4).pFold > 0.95, 'v3: 72o folds to it');
  // 3. sbFlopSizes
  var C1 = { type: 'call' }, K1 = { type: 'check' }, R1 = function (to) { return { type: 'raise', to: to }; };
  var a = rspot(200, [R1(2.5), C1, K1], 'sb', { sbFlopSizes: [0.33] }), b = rspot(200, [R1(2.5), C1, K1], 'sb', { sbFlopSizes: null });
  ok(a.roots.length && a.roots.every(function (r) { return r === '[0.33]'; }), '200bb SRP flop, Elite SB checked to: root sizes [0.33]');
  ok(b.roots.every(function (r) { return r === null; }), '... switch off: the tree sizes');
  var c20 = rspot(20, [R1(2.5), C1, K1], 'sb', { sbFlopSizes: [0.33] }), d20 = rspot(20, [R1(2.5), C1, K1], 'sb', { sbFlopSizes: null });
  ok(JSON.stringify(c20.roots) === JSON.stringify(d20.roots) && JSON.stringify(c20.d.action) === JSON.stringify(d20.d.action), '20bb: identical with the switch on');
  var t3a = rspot(200, [R1(2.5), R1(10), C1, K1], 'sb', { sbFlopSizes: [0.33], sbFlopAll: true }), t3b = rspot(200, [R1(2.5), R1(10), C1, K1], 'sb', { sbFlopSizes: [0.33] });
  ok(t3a.roots.length && t3a.roots.every(function (r) { return r === '[0.33]'; }) && t3b.roots.every(function (r) { return r === null; }), '200bb 3-bet pot, Elite SB (caller) checked to: [0.33] only with sbFlopAll');
  var lpa = rspot(200, [C1, K1, K1], 'sb', { sbFlopSizes: [0.33], sbFlopAll: true });
  ok(lpa.roots.length && lpa.roots.every(function (r) { return r === '[0.33]'; }), '200bb limped pot, Elite SB checked to: [0.33] with sbFlopAll');
  // 4. bbTurnPg: the BB facing a turn bet (SRP, flop bet-call, turn check-bet): gadget pg set; flop / river / 20bb untouched
  var TL = [R1(2.5), C1, K1, R1(1.65), C1, K1, R1(4)];
  var tp = rspot(200, TL, 'bb', { bbTurnPg: 1, bbTurnTau: 0.5 }), tp0 = rspot(200, TL, 'bb', { bbTurnPg: 0 });
  ok(tp.pgs.length && tp.pgs.some(function (x) { return x === 1; }) && tp0.pgs.every(function (x) { return x <= 0; }), '200bb BB facing a turn bet: turn gadget pg 1 with bbTurnPg (' + tp.pgs + ' vs ' + tp0.pgs + ')');
  // 4c. v3TurnObs: the observation of a deep turn bet plays the river out on the thin tree; off = the k4 leaf; small trees and 20bb unchanged
  if (P.Solver.wasmReady && P.Solver.wasmReady()) (function () {
    var OB = CFG.v3TurnObs || { bet: [0.75], raises: 2, rivRaises: 1, nodes: 2500, iters: 80, work: 150000, msMul: 2, min: 30, spr: 60 };
    function obsOf(depth, line, conf) { var o = []; P.EliteDiag = { onSolve: function (s, spec, t) { if (t.kind === 'obs' && spec.board.length === 4 && spec.toAct === 1) o.push([spec.depth || 0, spec.v3thin || 0, spec.v3n || 0, s.t]); } }; try { rspot(depth, line, 'bb', conf); } finally { P.EliteDiag = undefined; } return o; }
    var T2 = [R1(2.5), C1, K1, R1(1.65), C1, K1, R1(4)], on = obsOf(200, T2, { v3TurnObs: OB }), off = obsOf(200, T2, { v3TurnObs: null });
    ok(on.length && on.every(function (x) { return x[0] === 1 && x[1] === 1 && x[2] <= OB.nodes && x[3] > 0; }), 'v3TurnObs: 200bb turn bet, the observation solve plays the river out on the thin tree (' + JSON.stringify(on) + ')');
    ok(off.length && off.every(function (x) { return x[0] === 0; }), '... off: the k4 leaf (' + JSON.stringify(off) + ')');
    var S2 = [R1(2), C1, K1, R1(1.3), C1, K1, R1(3)], s1 = obsOf(20, S2, { v3TurnObs: OB }), s0 = obsOf(20, S2, { v3TurnObs: null });
    ok(s0.length && JSON.stringify(s1) === JSON.stringify(s0), '... 20bb, where the full tree fits: identical (' + JSON.stringify(s1) + ')');
  })();
  // 4b. v3-turnfix: the size cap (full weight up to 1.05 x pot, none from 1.6 x) and the showdown-adaptive weight
  var CAP = { bbTurnPg: 1, bbTurnTau: 0.5, turnPgFull: 1.05, turnPgMax: 1.6 }, TJ = TL.slice(0, 6).concat([R1(20)]);
  var c1 = rspot(200, TL, 'bb', CAP), c2 = rspot(200, TJ, 'bb', CAP), c3 = rspot(200, TJ, 'bb', { bbTurnPg: 0 });
  ok(c1.pgs.some(function (x) { return x === 1; }), 'size cap: a 0.5-pot turn bet keeps the full weight (' + c1.pgs + ')');
  ok(JSON.stringify(c2.pgs) === JSON.stringify(c3.pgs) && JSON.stringify(c2.d.action) === JSON.stringify(c3.d.action), 'size cap: a 2.4-pot overbet is identical to the switch off (' + c2.pgs + ')');
  var AD = { bbTurnPg: 1, bbTurnTau: 0.5, turnAdapt: { L0: -1, decay: 0.98, clip: 1.5, cap: 4 } }, a1 = rspot(200, TL, 'bb', AD), w0 = 1 / (1 + Math.exp(1));
  ok(a1.pgs.some(function (x) { return Math.abs(x - w0) < 1e-9; }), 'turnAdapt: before any showdown the weight is logistic(L0) (' + a1.pgs.map(function (x) { return (+x).toFixed(3); }) + ')');
  var FL = [R1(2.5), C1, K1, R1(1.65)], fp = rspot(200, FL, 'bb', { bbTurnPg: 1 }), fp0 = rspot(200, FL, 'bb', { bbTurnPg: 0 });
  ok(JSON.stringify(fp.pgs) === JSON.stringify(fp0.pgs) && JSON.stringify(fp.d.action) === JSON.stringify(fp0.d.action), '... facing a FLOP bet: identical');
  var t20 = rspot(20, [R1(2), C1, K1, R1(1.3), C1, K1, R1(3)], 'bb', { bbTurnPg: 1, bbTurnTau: 0.5 }), t200 = rspot(20, [R1(2), C1, K1, R1(1.3), C1, K1, R1(3)], 'bb', { bbTurnPg: 0 });
  ok(JSON.stringify(t20.pgs) === JSON.stringify(t200.pgs) && JSON.stringify(t20.d.action) === JSON.stringify(t200.d.action), '20bb BB facing a turn bet: identical');
  var bbA = rspot(200, [R1(2.5), C1], 'bb', { sbFlopSizes: [0.33] }), bbB = rspot(200, [R1(2.5), C1], 'bb', { sbFlopSizes: null });
  ok(JSON.stringify(bbA.roots) === JSON.stringify(bbB.roots) && JSON.stringify(bbA.d.action) === JSON.stringify(bbB.d.action), '200bb Elite BB first on the flop: identical');
})();
print(fails ? fails + ' FAILED' : 'all passed');
if (fails) throw new Error(fails + ' failures');
