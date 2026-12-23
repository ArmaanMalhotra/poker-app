/* v3-preflop: size and cost of the on-the-fly solves, and how the answer moves with 5x the iterations */
var PFS_LIB = 1; load('sim/bench/diag/pfspots.js');
var P = PFS.P, C = P.Cards;
['6 20 BB f,f,f,r5,f', '6 20 BTN f,r2.2,c', '6 20 BTN f,f,r4', '6 20 HJ r5', '6 20 BB f,r2.2,c,c,f', '6 20 BB r2.2,c,c,c,c', '6 20 SB f,r2.2,c,f', '6 20 HJ f,r2.2,c,c,f,r8', '6 20 BTN c,c,f', '6 40 BTN f,r2.5,c', '6 100 BTN f,r2.5,c', '6 100 BB f,f,f,r5,f', '9 20 LJ r5,f,f', '9 20 CO r2.2,c,f,f,f', '6 20,HJ:9 BB f,r2.2,f,f,f'].forEach(function (s) {
  var X; try { X = PFS.setup(s); } catch (e) { print(String(e)); return; } var st = X.st, r = P.Elite.rsAt(st, null, -1, 0);
  if (!r) { print(s + ' none ' + (P.EliteDiag && P.EliteDiag.rsErr)); return; }
  var sp = r.spec, best = 1e9; for (var k = 0; k < 2; k++) { var t0 = Date.now(); P.PreSolver.solve(sp); best = Math.min(best, Date.now() - t0); }
  sp.iters = r.sol.iters * 5; var q = P.PreSolver.solve(sp), tv = 0, T = 0, A = q.acts.length, evl = 0, w = sp.p[sp.me].w;
  for (var c = 0; c < 169; c++) { var x = C.CLASS_COMBOS[c] * (w ? w[c] : 1), d = 0, b = -1e9, m = 0; T += x; for (var a = 0; a < A; a++) { d += Math.abs(q.pr[c * A + a] - r.sol.pr[c * A + a]) / 2; var e = q.ev[c * A + a]; if (e > b) b = e; m += e * r.sol.pr[c * A + a]; } tv += x * d; evl += x * (b - m); }
  print(DX.pad(s, 30) + ' ' + sp.p.length + ' players ' + DX.lpad(r.sol.nodes, 4) + ' nodes ' + DX.lpad(r.sol.terms, 4) + ' terms ' + DX.lpad(r.sol.iters, 4) + ' it ' + DX.lpad(best, 5) + ' ms  | vs 5x iterations: TV ' + (tv / T).toFixed(3) + ', EV lost ' + (evl / T).toFixed(4) + ' bb');
});
