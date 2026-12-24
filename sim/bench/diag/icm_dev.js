load('sim/bench/lib.js'); var P = BENCH.loadAll(); load('js/ai/icmpf.js');
var I = P.IcmPf, C = P.Cards;
function G(start, bb, ante, prizes, open) {
  var n = start.length, c = start.map(function () { return 0; }), an = c.slice();
  c[n - 2] = Math.min(start[n-2], bb / 2); c[n - 1] = Math.min(start[n-1], bb); an[n - 1] = Math.min(ante, start[n-1]-c[n-1]);
  var g = { n: n, start: start, ante: an, post: start.map(function (x, i) { return n === 2 ? 1 - i : i < n - 2 ? i + 2 : i - n + 2; }), sb: n - 2, bb: bb, prizes: n === 2 ? null : prizes, open: open || 2.1 };
  if (g.prizes) I.scale(g);
  var z = function () { return start.map(function () { return 0; }); };
  return { G: g, s0: { c: c, fold: z(), allin: start.map(function (x, i) { return x - an[i] - c[i] <= 0 ? 1 : 0; }), acted: z(), vol: z(), cur: bb, level: 0, jam: false, p: n - 1 } };
}
function pct(N) { var a = I.average(N), A = N.acts.length, o = N.acts.map(function () { return 0; }); for (var c = 0; c < 169; c++) for (var k = 0; k < A; k++) o[k] += C.CLASS_COMBOS[c] / 1326 * a[c * A + k]; return N.acts.map(function (x, k) { return x.t + (x.t === 'r' ? (x.to) : '') + ' ' + (100 * o[k]).toFixed(1); }).join('  '); }
function show(name, g, it) {
  var t0 = Date.now(), T = new I.Tree(g.G, g.s0, g.G.start.map(I.fullReach)), b = Date.now() - t0; t0 = Date.now(); T.run(it); var ms = Date.now() - t0;
  print('== ' + name + '  nodes ' + T.nodes.length + ' build ' + b + 'ms solve ' + it + ' it ' + ms + 'ms');
  var N = T.root, k = ''; while (N && !N.T) { print('  first-in p' + N.p + ': ' + pct(N)); var f = N.acts[0].t === 'f' ? 0 : -1; if (f < 0) break; N = N.kids[0]; }
  // BB vs SB jam/ BTN jam
  N = T.root; for (var i = 0; i < g.G.n - 1; i++) { var j = N.acts.map(function (a) { return a.t; }).indexOf('a'); if (j >= 0) { var M = N.kids[j], s = ''; while (M && !M.T) { s += ' p' + M.p + ' ' + (pct(M)); M = M.kids[0]; } print('  vs jam of p' + i + ':' + s); } N = N.kids[0]; }
  var E = T.exploit(); print('  ev/bb ' + E.map(function (x) { return (x.ev / g.G.bb).toFixed(3); }).join(' ') + '  BR gain/bb ' + E.map(function (x) { return (x.gain / g.G.bb).toFixed(4); }).join(' '));
  return T;
}
if (typeof NOSHOW === 'undefined') {
var pz = [4000, 1000];
[30, 90, 300].forEach(function (it) { show('5h 10bb chip', G([1000, 1000, 1000, 1000, 1000], 100, 0, null), it); });
show('5h 20bb chip', G([1000, 1000, 1000, 1000, 1000], 50, 0, null, 2), 90);
show('5h 10bb icm', G([1000, 1000, 1000, 1000, 1000], 100, 100, pz), 90);
show('3h icm bubble 15/15/3', G([2100, 2100, 800], 150, 150, pz), 90);
show('HU 10bb', G([1000, 1000], 100, 0, null), 200);
}
