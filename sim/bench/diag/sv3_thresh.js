/* v3-solver: does dropping rare actions (final-strategy thresholding) cost anything? For each spec: solve at the browser's
   iteration count, threshold the acting player's average strategy at the ROOT (what the bot samples from) or at ALL its nodes, and
   measure the opponent's best response (% pot, change vs no threshold). jsc ... -- files=... max=4 [frac=1] */
load('sim/bench/diag/sv3_lib.js');
var A = DX.args, CAP = { 1: 180, 2: 220, 3: 260 }, TH = [0, 0.01, 0.02, 0.03, 0.05, 0.1, 0.2, 0.5], res = {};
function thr(st, A, t) { var o = Float64Array.from(st); for (var h = 0; h < st.length; h += A) { var mx = 0, s = 0, a; for (a = 0; a < A; a++) mx = Math.max(mx, st[h + a]); for (a = 0; a < A; a++) { if (o[h + a] < t && o[h + a] < mx) o[h + a] = 0; s += o[h + a]; } for (a = 0; a < A; a++) o[h + a] /= s; } return o; }
SV.specs(A.files, +(A.st || 0), +(A.max || 3), +(A.off || 0)).forEach(function (o) {
  var it = Math.round(CAP[o.board.length - 2] * +(A.frac || 1)), hero = o.toAct, s = SV.mk(o, { eng: 'wasm', lock: null, exactRo: true, alg: A.alg || 'dcfr4' }), nodes = [];
  s.run(it, 0);
  S.eachNode(s.tree.root, function (n) { if (n.t === 'a' && n.p === hero) nodes.push([n, s.strategy(n, true)]); });
  ['root', 'all'].forEach(function (w) {
    var base = 0, r = TH.map(function (t, k) {
      nodes.forEach(function (x) { x[0].fixed = w === 'all' || x[0] === s.tree.root ? thr(x[1], x[0].acts.length, t) : null; });
      var v = 100 * s.brValue(1 - hero) / o.pot; if (!k) base = v; return v - base; });
    nodes.forEach(function (x) { x[0].fixed = null; });
    var key = 'S' + (o.board.length - 2) + ' ' + w; (res[key] = res[key] || []).push(r);
  });
});
print('opponent best-response gain vs unthresholded, % pot (mean, max), at thresholds ' + TH.join(' '));
for (var k in res) print(DX.pad(k, 8) + ' n' + res[k].length + ' ' + TH.map(function (_, j) { var a = res[k].map(function (r) { return r[j]; }); return DX.mean(a).toFixed(3) + '/' + Math.max.apply(null, a).toFixed(2); }).join('  '));
