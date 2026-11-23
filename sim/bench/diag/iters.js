/* Iterations reached per solve at wall-clock budgets (for choosing the deterministic bench caps, CONFIG.iterCap).
   jsc sim/bench/diag/iters.js -- n=5 depth=20 hands=60 scale=1 [mh= resid=] [old=<dir with solver.js, elite.js>]
   prints one "IT" line per solve kind and street: median / p25 iterations, share cut by the clock, ms, list sizes */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), OLD = null;
if (A.old) { load('sim/bench/lib.js'); P = BENCH.loadAll(); OLD = BENCH.loadOld(A.old, 'clock'); } // old Elite via bot.impl, wall clock
var N = +(A.n || 5), DEPTH = +(A.depth || 20), HANDS = +(A.hands || 60), SCALE = +(A.scale || 1), rec = {};
P.EliteDiag = { onSolve: function (s, spec, t) {
  var k = t.kind + ':' + s.tree.street, r = rec[k] || (rec[k] = { it: [], ms: [], cut: 0, n: 0, nh: [] });
  r.it.push(s.t); r.ms.push(t.runMs); r.n++; if (s.t < spec.iters) r.cut++; r.nh.push(s.H[0].n + s.H[1].n);
} };
var g = DX.makeGame(P, { seed: (+(A.seed || 1)) * 131 + N * 7 + DEPTH, tiers: DX.mixedTiers(N, N <= 4 ? 1 : 2, +(A.rot || 0)), depth: DEPTH, scale: SCALE });
if (OLD) for (var s0 in g.bots) if (g.bots[s0].tier === 'elite') g.bots[s0].impl = OLD;
for (var k2 = 0; k2 < HANDS; k2++) DX.playHand(P, g, DEPTH, null);
for (var k in rec) { var r = rec[k]; print('IT ' + k + ' n ' + r.n + ' iters med ' + DX.quant(r.it, 0.5) + ' p25 ' + DX.quant(r.it, 0.25) + ' cut ' + Math.round(100 * r.cut / r.n) + '% ms med ' + DX.quant(r.ms, 0.5) + ' hands med ' + DX.quant(r.nh, 0.5)); }
