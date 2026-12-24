/* v3-preflop: heads-up preflop charts from P.PreSolver (vector CFR+, no sampling noise), one JSON line per chart in the format
   of sim/solve_preflop.js. Realisation model fitted to GTO Wizard's real 200bb decisions (research/v3/preflop.md).
   At nolimp=<bb> and deeper without an ante the raised lines come from a tree in which the small blind raises or folds (what
   GTO Wizard does: 82% raises, 4% limps); lines after a limp always come from the tree with limps.
   jsc sim/solve_hu.js -- depths=20,100 opens=2,2.25,2.5,3 ante=0 [iters=600] [model=json] [nolimp=60] */
['js/core/rng.js', 'js/core/cards.js', 'js/ai/preflop_data.js', 'js/ai/ranges.js', 'js/ai/solver.js'].forEach(function (f) { load(f); });
var P = globalThis.Poker, C = P.Cards, args = {};
Array.prototype.slice.call(globalThis.arguments || []).forEach(function (a) { var i = a.indexOf('='); args[a.slice(0, i)] = a.slice(i + 1); });
function mod(o) { o = Object.assign({}, o); if (o.q) { o.hv = P.PreSolver.playability(o.q); delete o.q; } return P.PreSolver.model(o); } // q: class terms (sim/bench/post/flopfit.py)
var MODEL = mod(args.model ? JSON.parse(args.model) : {}), IT = +(args.iters || 600), ANTE = +(args.ante || 0), NOLIMP = +(args.nolimp || 60), DIG = '0123456789abcdefghijklmnopqrstuvwxyz';
function tree(S, o, noLimp) {
  var iso = S <= 12 ? 2.5 : S <= 25 ? 3 : 3.5, sz = { c: iso, r: S <= 25 ? 2.6 * o : S <= 45 ? 3.2 * o : 3.8 * o };
  var sp = Object.assign({ me: 0, dead: ANTE, cur: 1, level: 0, lastInc: 1, raiseTo: o, full: true, iters: IT, noLimp: noLimp, sizes: sz,
    p: [{ c: 0.5, S: S, acted: false, vol: false, blind: true, bb: false, pos: 1, w: null }, { c: 1, S: S, acted: false, vol: false, blind: true, bb: true, pos: 0, w: null }] }, MODEL);
  var r = P.PreSolver.solve(sp), T = {}; r.tree.forEach(function (n) { T[n.hist] = n; });
  return { T: T, iso: iso };
}
args.depths.split(',').map(Number).forEach(function (S) { args.opens.split(',').map(Number).forEach(function (o) {
  var A = tree(S, o, false), B = S >= NOLIMP && !ANTE ? tree(S, o, true) : A, out = { n: 2, stack: S, ante: ANTE, open: o, sbOpen: o, iso: A.iso, iters: IT, oc: 0, oop: MODEL.oop, nodes: {} }, kept = 0;
  function put(T, k) {
    var nd = T[k]; if (!nd) return; var N = nd.acts.length, s = '';
    for (var c = 0; c < 169; c++) { var left = 35; for (var a = 0; a < N - 1; a++) { var q = Math.min(left, Math.round(nd.sig[c * N + a] * 35)); s += DIG[q]; left -= q; } }
    out.nodes[k] = [nd.acts.map(function (a) { return a.t + (a.t === 'r' ? +a.to.toFixed(2) : ''); }).join(' '), s]; kept++;
  }
  for (var k in B.T) if (k[0] !== 'c') put(B.T, k);
  for (k in A.T) if (k[0] === 'c') put(A.T, k);
  out.kept = kept; print(JSON.stringify(out));
}); });
