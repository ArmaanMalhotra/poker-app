/* Instrumentation neutrality: jsc sim/bench/diag/neutrality.js -- orig=<dir with original solver.js/elite.js> diag=0|1
   Iteration-bound solves (ms budgets disabled) so play is deterministic; prints a hash of every action taken. */
load('sim/bench/diag/common.js');
var A = DX.args, P = A.orig ? DX.loadAll(A.orig + '/solver.orig.js', A.orig + '/elite.orig.js') : DX.loadAll();
P.Elite.CONFIG.msBudget = 1e9; P.Elite.CONFIG.obsMsBudget = 1e9;
if (A.diag === '1') P.EliteDiag = { onDecision: function () {}, onSolve: function (s) { s.exploitability(); } };
var hsh = 2166136261, nAct = 0;
function mix(x) { hsh = Math.imul(hsh ^ x, 16777619) >>> 0; }
[[5, 20], [7, 50], [3, 100]].forEach(function (cfg, ci) {
  var g = DX.makeGame(P, { seed: 31 + ci, tiers: DX.mixedTiers(cfg[0], 2), depth: cfg[1], scale: 0.3 });
  for (var k = 0; k < +(A.hands || 25); k++) DX.playHand(P, g, cfg[1], { onDecide: function (s, d) { nAct++; mix(s); mix(d.action.type.length); mix(d.action.to || 0); } });
  mix(g.aiRng.next() * 1e9 | 0);
});
print('actions ' + nAct + ' hash ' + hsh.toString(16));
