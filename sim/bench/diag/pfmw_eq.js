/* v3-preflop: multiway preflop equity: Monte Carlo (real cards, ranges from the line) against the Bradley-Terry combination used by
   sim/solve_preflop.js and P.PreSolver, for the big blind closing the action over an open and callers. */
var PFS_LIB = 1; load('sim/bench/diag/pfspots.js');
var P = PFS.P, C = P.Cards, R = P.Ranges, rng = new P.RNG(7), T = +(DX.args.t || 4000), H = (DX.args.h || 'AA TT 77 33 AKo AQs ATo A5s A5o KJo K9o K4o QTo Q7o JTs T9s 87s 76o 54s 74o J5o 72o').split(' ');
function lg(x) { x = Math.min(0.995, Math.max(0.005, x)); return Math.log(x / (1 - x)); }
(DX.args.spots ? DX.args.spots.replace(/_/g, ' ').split(';') : ['6 20 BB r2.1,f,f,f,c', '6 20 BB f,r2.2,c,c,f', '6 20 BB r2.2,c,c,c,c', '6 20 CO f,r2.2,c,c,f,r8,a']).forEach(function (sp) {
  var X = PFS.setup(sp), q = P.Elite.rsAt(X.st, null, -1, 0).spec, opp = q.p.filter(function (x, i) { return i !== q.me; }), n = opp.length, tab = opp.map(function (o) { var cum = [], t = 0; for (var k = 0; k < C.NCOMBO; k++) { t += o.w ? o.w[C.COMBO_CLASS[k]] : 1; cum.push(t); } return cum; });
  function draw(cum) { var u = rng.next() * cum[cum.length - 1], a = 0, b = cum.length - 1; while (a < b) { var m = (a + b) >> 1; if (cum[m] > u) b = m; else a = m + 1; } return a; }
  function pair(wa, wb) { var x = 0, y = 0; for (var a = 0; a < 169; a++) if (wa[a] > 0) { var m = C.CLASS_COMBOS[a] * wa[a]; x += m * R.eqVsClassWeights(a, wb); y += m; } return x / y; }
  var out = [], se = 0;
  H.forEach(function (hn) {
    var c = PFS.CLS[hn], hole = PFS.REP[c], win = 0, m = 0;
    while (m < T) {
      var used = {}, hs = [hole], ok = true; used[hole[0]] = used[hole[1]] = 1;
      for (var i = 0; i < n && ok; i++) { var k = draw(tab[i]), a = C.COMBO_A[k], b = C.COMBO_B[k]; if (used[a] || used[b]) ok = false; used[a] = used[b] = 1; hs.push([a, b]); }
      if (!ok) continue; var bd = []; while (bd.length < 5) { var z = rng.int(52); if (!used[z]) { used[z] = 1; bd.push(z); } }
      var v = hs.map(function (x) { return P.Eval.evaluate(x.concat(bd)); }), mx = Math.max.apply(null, v), ties = v.filter(function (x) { return x === mx; }).length; if (v[0] === mx) win += 1 / ties; m++;
    }
    var e = opp.map(function (o) { return R.eqVsClassWeights(c, o.w); }), mine = 0, ls = []; e.forEach(function (x) { mine += lg(x); });
    opp.forEach(function (o, i) { var s = -lg(e[i]); opp.forEach(function (u, j) { if (j !== i) s += lg(pair(o.w, u.w)); }); ls.push(Math.exp(s / n * 0.9)); });
    mine = Math.exp(mine / n * 0.9); var tot = mine; ls.forEach(function (x) { tot += x; });
    var prod = 1; e.forEach(function (x) { prod *= x; });
    out.push(hn + ' ' + (100 * win / T).toFixed(1) + '/' + (100 * mine / tot).toFixed(1) + '/' + (100 * P.PreSolver.mwShare(mine / tot, n + 1)).toFixed(1));
  });
  print(sp + '  (Monte Carlo / Bradley-Terry / corrected, %)\n   ' + out.join('  '));
});
