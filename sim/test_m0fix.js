/* M0 fixes (research/elite-diagnosis.md "M0 fixes"): jsc sim/test_m0fix.js
   1. Solver: all-in is a bet/raise option only at a sensible size (solver.js JAM_MAX): never a 50x-pot shove at 200bb,
      still offered at a low stack-to-pot ratio, as the natural size of a big raise, and calling an all-in always works.
   2. Heads-up charts: a 200bb (and 100bb) heads-up hand uses the HU chart (pfHistory K = 2, notes "chart HU 200bb");
      20bb heads-up keeps the 5-max chart without the v3 charts (CONFIG.pfV3); CONFIG.pfHU = false restores the 5-max chart; the HU 200bb file is not the
      100bb one; the chart notes name the chart actually used.
   3. Path tags without P.EliteDiag: chart decisions are tagged pre:chart, not pre:fallback:other. */
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker, C = P.Cards, S = P.Solver, fails = 0, checks = 0;
function ok(c, msg) { checks++; if (!c) { fails++; print('FAIL ' + msg); } }

// ---- 1. solver tree
function rootTos(stack, pot, bets) {
  var spec = { board: [0, 9, 22].map(function (x) { return x; }), pot: pot, bets: bets || [0, 0], stacks: [stack, stack], toAct: 0, lastRaise: 0, raises: bets && bets[1] ? 1 : 0,
    ranges: [null, null], leaf: 'eq', bb: 50 };
  if (bets && bets[1]) spec.toAct = 0;
  return S.buildTree(spec).root.acts;
}
function hasKind(acts, k) { return acts.some(function (a) { return a.kind === k; }); }
var deep = rootTos(9950, 100), shallow = rootTos(200, 100);
ok(!hasKind(deep, 'allin'), '200bb into 2bb: no all-in bet (' + JSON.stringify(deep) + ')');
ok(hasKind(shallow, 'allin'), 'SPR 2: all-in bet offered');
var facing = rootTos(9950, 100 + 50, [0, 50]); // facing a half-pot bet with 199bb behind: call/fold/raise, no 66x shove
ok(hasKind(facing, 'call') && hasKind(facing, 'fold') && !hasKind(facing, 'allin'), 'facing a small bet deep: no all-in raise');
var facingBig = rootTos(1500, 1000 + 1000, [0, 1000]); // facing a pot bet with 30bb behind: shove allowed
ok(hasKind(facingBig, 'allin'), 'facing a pot bet at low SPR: all-in raise offered');
var callJam = rootTos(9950, 100 + 9950, [0, 9950]); // facing an all-in: call is always there
ok(hasKind(callJam, 'call') && hasKind(callJam, 'fold'), 'facing an all-in: call and fold');
// every bet/raise of a deep tree adds at most JAM_MAX x the pot after a call (or is a listed size)
(function () {
  var spec = { board: [0, 9, 22], pot: 100, bets: [0, 0], stacks: [9950, 9950], toAct: 0, lastRaise: 0, raises: 0, ranges: [null, null], leaf: 'eq', bb: 50 }, worst = 0;
  S.eachNode(S.buildTree(spec).root, function (n) {
    if (n.t !== 'a') return;
    var cur = Math.max(n.b[0], n.b[1]), pot = n.pc + n.b[0] + n.b[1], toCall = cur - n.b[n.p];
    n.acts.forEach(function (a) { if (a.kind === 'allin') worst = Math.max(worst, (a.to - cur) / (pot + toCall)); });
  });
  ok(worst <= 10, 'deep tree: largest all-in ' + worst.toFixed(2) + 'x the pot after a call (the bug: 50-100x)');
  print('deep tree (200bb, 2bb pot): largest all-in = ' + worst.toFixed(2) + 'x pot after call (JAM_MAX ' + S.JAM_MAX + ')');
})();
// spec.jamMax = Infinity restores the old tree
(function () {
  var spec = { board: [0, 9, 22], pot: 100, bets: [0, 0], stacks: [9950, 9950], toAct: 0, lastRaise: 0, raises: 0, ranges: [null, null], leaf: 'eq', bb: 50, jamMax: Infinity };
  ok(hasKind(S.buildTree(spec).root.acts, 'allin'), 'jamMax Infinity: the old always-all-in tree');
})();

// ---- 2. heads-up charts
ok(P.ElitePreflopIndex && P.ElitePreflopIndex[2] && P.ElitePreflopIndex[2].n.indexOf(200) >= 0, 'HU chart index lists 200bb');
function huHand(depth, cfgHU) {
  P.Elite.CONFIG.pfHU = cfgHU;
  var g = new P.Game({ mode: 'sim', seed: 777 + depth, humanSeat: -1, tiers: ['elite', 'elite'], trialScale: 0.3, sb: 25, bb: 50, startStack: depth * 50 });
  var res = { K: [], notes: [], paths: [] };
  for (var k = 0; k < 6; k++) {
    for (var s = 0; s < 2; s++) { g.state.seats[s].stack = depth * 50; g.state.seats[s].busted = false; }
    g.startHand();
    var h = g.state.hand, guard = 0;
    while (!h.done && guard++ < 200) {
      if (h.street === 0) res.K.push(P.Elite.pfHistory(g.state).K);
      var d = g.decideBot();
      if (h.street === 0) { res.notes.push((d.meta.notes || []).join(' ')); res.paths.push(d.meta.path); }
      g.apply(d.action);
    }
  }
  P.Elite.CONFIG.pfHU = true;
  return res;
}
var r200 = huHand(200, true), r100 = huHand(100, true), r20 = huHand(20, true), r200off = huHand(200, false);
ok(r200.K.every(function (k) { return k === 2; }), 'HU 200bb uses the HU chart: ' + r200.K.join(','));
ok(r100.K.every(function (k) { return k === 2; }), 'HU 100bb uses the HU chart');
ok(r20.K.every(function (k) { return k === 2; }), 'HU 20bb uses the v3 heads-up chart');
P.Elite.CONFIG.pfV3 = false; ok(huHand(20, true).K.every(function (k) { return k === 5; }), 'HU 20bb keeps the 5-max chart without pfV3'); P.Elite.CONFIG.pfV3 = true;
ok(r200off.K.every(function (k) { return k === 5; }), 'pfHU false: 5-max chart');
ok(r200.notes.some(function (n) { return /chart HU 200bb/.test(n); }), 'notes name the HU 200bb chart: ' + r200.notes.filter(function (n) { return /chart/.test(n); })[0]);
ok(!r200off.notes.some(function (n) { return /chart 200bb/.test(n); }) && r200off.notes.some(function (n) { return /chart 100bb \(200bb deep\)/.test(n); }), '5-max chart at 200bb is labelled as the 100bb chart: ' + r200off.notes.filter(function (n) { return /chart/.test(n); })[0]);
(function () {
  var a = P.Elite.chart(false, 200, '', 2), b = P.Elite.chart(false, 100, '', 2), d = 0;
  for (var c = 0; c < 169; c++) { var x = a.probs(c), y = b.probs(c); d = Math.max(d, Math.abs(x.r - y.r), Math.abs(x.c - y.c)); }
  ok(a.lo === 200 && b.lo === 100 && d > 0.05, 'HU 200bb and 100bb charts differ (max class difference ' + d.toFixed(2) + ')');
  var sb = 0, n = 0; for (var c2 = 0; c2 < 169; c2++) { sb += C.CLASS_COMBOS[c2] * a.probs(c2).f; n += C.CLASS_COMBOS[c2]; }
  ok(sb / n < 0.3, 'HU 200bb: the SB (in position) folds < 30% first in (' + (sb / n).toFixed(3) + ')');
})();

// ---- 3. path tags without P.EliteDiag
ok(!P.EliteDiag, 'no EliteDiag installed');
var all = r200.paths.concat(r20.paths);
ok(all.length > 0 && all.every(function (p) { return p !== 'pre:fallback:other'; }), 'no pre:fallback:other on chart decisions: ' + all.filter(function (p) { return p === 'pre:fallback:other'; }).length);
ok(all.some(function (p) { return /^pre:chart/.test(p); }), 'chart decisions tagged pre:chart');

print('m0fix: ' + checks + ' checks, ' + fails + ' failures');
if (fails) throw new Error(fails + ' failures');
