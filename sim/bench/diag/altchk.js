load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), C = P.Cards, CA = C.COMBO_A, CB = C.COMBO_B, E = P.Eval, rng = new P.RNG(5);
var lines = readFile(A['in']).split('\n'), n = 0;
for (var li = 0; li < lines.length && n < 4; li++) {
  if (lines[li].indexOf('E ') !== 0) continue;
  var rec = JSON.parse(lines[li].slice(2)); if (!rec.spec || !rec.spec.gadget || rec.st !== 1) continue; n++;
  var sp = rec.spec, gp = sp.gadget.p, ep = 1 - gp, bd = sp.board, added = rec.toCallBB * 50, pot0 = rec.potBB * 50 - added;
  var er = sp.ranges[ep], tw = 0; er.forEach(function (x) { tw += x[1]; });
  var rows = [];
  sp.ranges[gp].forEach(function (x, idx) {
    if (idx % 7) return;
    var k = x[0], a = CA[k], b = CB[k], s = 0, m = 0;
    for (var t = 0; t < 300; t++) {
      var u = rng.next() * tw, j = 0; while (j < er.length - 1 && (u -= er[j][1]) > 0) j++;
      var o = er[j][0], oa = CA[o], ob = CB[o];
      if (oa === a || oa === b || ob === a || ob === b) continue;
      var used = {}; [a, b, oa, ob].concat(bd).forEach(function (c) { used[c] = 1; });
      var r1, r2; do { r1 = rng.int(52); } while (used[r1]); used[r1] = 1; do { r2 = rng.int(52); } while (used[r2]);
      var v1 = E.evaluate([a, b].concat(bd, [r1, r2]), 7), v2 = E.evaluate([oa, ob].concat(bd, [r1, r2]), 7);
      s += v1 > v2 ? 1 : v1 === v2 ? 0.5 : 0; m++;
    }
    var eq = s / m; rows.push([eq, (sp.gadget.alt[k] - added) / pot0, x[1]]);
  });
  rows.sort(function (p, q) { return p[0] - q[0]; });
  var out = []; for (var q = 0; q < 10; q++) { var lo = Math.floor(q * rows.length / 10), hi = Math.floor((q + 1) * rows.length / 10), se = 0, sa = 0; for (var i = lo; i < hi; i++) { se += rows[i][0]; sa += rows[i][1]; } out.push((se / (hi - lo)).toFixed(2) + ':' + (sa / (hi - lo)).toFixed(2)); }
  print(rec.pl, rec.line, 'eq:alt/pot by decile', out.join(' '));
}
