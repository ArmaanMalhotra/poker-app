/* the cases of sim/bench/diag/icm_nash.py on js/ai/icmpf.js in push/fold mode (jamOnly, one caller) */
var NOSHOW = 1; load('sim/bench/diag/icm_dev.js');
[['HU 5bb', [500, 500], 100, 0, null], ['HU 10bb', [1000, 1000], 100, 0, null], ['HU 15bb', [1500, 1500], 100, 0, null], ['HU 20bb', [2000, 2000], 100, 0, null],
  ['4-max bubble 50/30/20, 10bb each', [1000, 1000, 1000, 1000], 100, 0, [50, 30, 20]], ['3 left 80/20, 10bb each', [1000, 1000, 1000], 100, 0, [80, 20]],
  ['3 left 80/20, 15/15/3 + ante', [2100, 2100, 800], 150, 150, [80, 20]], ['5 left 80/20 uneven, ante', [1700, 900, 600, 400, 1400], 100, 100, [80, 20]]].forEach(function (x) {
  var g = G(x[1], x[2], x[3], x[4]); g.G.jamOnly = 1; var T = new I.Tree(g.G, g.s0, g.G.start.map(I.fullReach)).run(300), jam = [], call = [], N = T.root;
  function f(N, t) { var a = I.average(N), A = N.acts.length, k = N.acts.map(function (y) { return y.t; }).indexOf(t), s = 0; for (var c = 0; c < 169; c++) s += C.CLASS_COMBOS[c] / 13.26 * a[c * A + k]; return s; }
  for (var i = 0; i < x[1].length - 1; i++) { jam.push(f(N, 'a').toFixed(1)); var M = N.kids[1]; while (M && !M.T) { call.push(i + '<' + M.p + ' ' + f(M, 'c').toFixed(1)); M = M.kids[0]; } N = N.kids[0]; }
  print((x[0] + '                                    ').slice(0, 36) + ' jam ' + jam.join(' ') + ' | call ' + call.join(' '));
});
