/* Are deep preflop shoves right once hands are worth what solved flops say? Heads-up, the big blind facing a raise: the value (bb, against
   folding) of calling, a normal 3-bet and all-in for every class, from a P.PreSolver tree, with the pot shares at the "raise-call" and
   "raise, 3-bet, call" flops taken from refsolve.c evh=1 output (src=solved) or from the chart's own realisation model (src=model).
   jsc sim/bench/post/jamev.js -- files=<refsolve outputs, comma separated> [depth=45] [open=2.5] [jamX=12,6.5]   (last lines: the whole big blind strategy with and without those shoves)
   Flop luck is reduced as in flopval.py: share - 1.3 x (sampled equity - true equity). */
['js/core/rng.js', 'js/core/cards.js', 'js/ai/preflop_data.js', 'js/ai/ranges.js', 'js/ai/solver.js'].forEach(function (f) { load(f); });
var P = globalThis.Poker, C = P.Cards, M = P.Ranges.M, A = {}; Array.prototype.slice.call(globalThis.arguments || []).forEach(function (a) { var i = a.indexOf('='); A[a.slice(0, i)] = a.slice(i + 1); });
var S = +(A.depth || 45), o = +(A.open || 2.5), tb = S <= 25 ? 2.6 * o : S <= 45 ? 3.2 * o : 3.8 * o, iso = S <= 12 ? 2.5 : S <= 25 ? 3 : 3.5, m0 = P.PreSolver.model({});
function solve(jx) { var sp = Object.assign({ me: 0, dead: 0, cur: 1, level: 0, lastInc: 1, raiseTo: o, full: true, iters: 400, sizes: { c: iso, r: tb },
  p: [{ c: 0.5, S: S, acted: false, vol: false, blind: true, bb: false, pos: 1, w: null }, { c: 1, S: S, acted: false, vol: false, blind: true, bb: true, pos: 0, w: null }] }, m0); if (jx) sp.jamX = jx; var r = P.PreSolver.solve(sp), T = {}; r.tree.forEach(function (n) { T[n.hist] = n; }); T.V = r.V; return T; }
var CR = []; (function () { var rep = [], k, c; for (k = 0; k < 1326; k++) if (!rep[C.COMBO_CLASS[k]]) rep[C.COMBO_CLASS[k]] = [C.COMBO_A[k], C.COMBO_B[k]]; for (c = 0; c < 169; c++) { var r = new Float64Array(169); for (k = 0; k < 1326; k++) if (rep[c].indexOf(C.COMBO_A[k]) < 0 && rep[c].indexOf(C.COMBO_B[k]) < 0) r[C.COMBO_CLASS[k]]++; CR.push(r); } })();
// solved shares of player 0 (the big blind) by line and class
var acc = {}; (A.files || '').split(',').forEach(function (f) { if (!f) return; read(f).split('\n').forEach(function (l) { if (l[0] !== 'V') return; var t = l.split(' '), ln = t[1].split('_')[0]; if (t[2] !== '0') return; var per = {}; for (var i = 3; i < t.length; i++) { var x = t[i].split(':'), c = C.COMBO_CLASS[+x[0]], q = per[c] || (per[c] = [0, 0, 0]), w = +x[3]; q[0] += w; q[1] += w * x[1]; q[2] += w * x[2]; } for (var c2 in per) if (per[c2][0] > 0) { var z = (acc[ln] || (acc[ln] = {}))[c2] || (acc[ln][c2] = []); z.push([per[c2][1] / per[c2][0], per[c2][2] / per[c2][0]]); } }); });
function wsum(c, w, f) { var x = 0, y = 0; for (var d = 0; d < 169; d++) { var u = CR[c][d] / C.CLASS_COMBOS[d] * w[d]; y += u; x += u * f(d); } return y > 0 ? x / y : 0; }
function name(c) { var R = '23456789TJQKA'; return R[C.CLASS_HI[c]] + R[C.CLASS_LO[c]] + (C.CLASS_PAIR[c] ? '' : C.CLASS_SUITED[c] ? 's' : 'o'); }
function col(nd, a) { var i = nd.acts.map(function (x) { return x.t; }).indexOf(a), N = nd.acts.length, v = new Float64Array(169); if (i >= 0) for (var c = 0; c < 169; c++) v[c] = nd.sig[c * N + i]; return v; }
function mul(w, v) { return w.map(function (x, c) { return x * v[c]; }); }
var T0 = solve(null), T1 = solve(A.jamX ? A.jamX.split(',').map(Number) : [12, 6.5]);
function value(T, src) { // T: the tree whose small blind we play against
  var r0 = T[''], w = new Float64Array(169).fill(1); for (var c = 0; c < 169; c++) w[c] = C.CLASS_COMBOS[c]; w = mul(w, col(r0, 'r'));
  var J = T0.ra, B = T.rr, jf = col(J, 'f'), jc = col(J, 'c'), bf = col(B, 'f'), bc = col(B, 'c'), ba = col(B, 'a'), out = [], wc = mul(w, bc), wa = mul(w, ba);
  function share(ln, pot, spr, ww, c) { if (src === 'solved' && acc[ln] && acc[ln][c] && acc[ln][c].length >= 3) { var v = acc[ln][c], a = 0, b = 0; v.forEach(function (x) { a += x[0]; b += x[1]; }); return a / v.length - 1.3 * (b / v.length - wsum(c, ww, function (d) { return M[c * 169 + d]; })); }
    return MS[ln][c]; }
  var ms = P.PreSolver.lineShare(m0, (S - o) / (2 * o)), ms3 = P.PreSolver.lineShare(m0, (S - tb) / (2 * tb)), pc = function (x) { return x.map(function (v, c) { return v / C.CLASS_COMBOS[c]; }); }, MS = { rc: ms(pc(w).map(function (x, i) { return w[i]; }), true), rrc: ms3(wc, true) };
  for (c = 0; c < 169; c++) {
    var eqA = wsum(c, wa, function (d) { return M[c * 169 + d]; }), eqJ = wsum(c, mul(w, jc), function (d) { return M[c * 169 + d]; });
    var pf = wsum(c, w, function (d) { return bf[d]; }), pcall = wsum(c, w, function (d) { return bc[d]; }), pa = 1 - pf - pcall;
    var call = share('rc', 2 * o, 0, w, c) * 2 * o - (o - 1), tb3 = pf * (o + 1) + pcall * (share('rrc', 2 * tb, 0, wc, c) * 2 * tb - (tb - 1)) + pa * Math.max(-(tb - 1), eqA * 2 * S - (S - 1));
    var jfv = wsum(c, w, function (d) { return jf[d]; }), jam = jfv * (o + 1) + (1 - jfv) * (eqJ * 2 * S - (S - 1));
    out.push([call, tb3, jam]);
  } return out;
}
var N0 = T0.r, ja = col(N0, 'a'), tot = 0, js = 0; for (var c = 0; c < 169; c++) { tot += C.CLASS_COMBOS[c]; js += C.CLASS_COMBOS[c] * ja[c]; }
print(S + 'bb, raise to ' + o + ', 3-bet to ' + tb + '. The chart shoves ' + (100 * js / tot).toFixed(1) + '% of hands; flops solved: ' + Object.keys(acc).map(function (k) { return k + ' ' + (acc[k][0] || []).length; }).join(', '));
[['model', T0], ['solved', T0], ['solved', T1]].forEach(function (z, k) {
  var v = value(z[1], z[0]), loss = 0, right = 0, jw = 0, l = [], good = 0, gain = 0;
  for (var c = 0; c < 169; c++) { var alt = Math.max(0, v[c][0], v[c][1]), n = C.CLASS_COMBOS[c]; if (ja[c] > 0.02) { jw += n * ja[c]; loss += n * ja[c] * (alt - v[c][2]); l.push([n * ja[c], name(c) + ' ' + Math.round(100 * ja[c]) + '%: ' + [v[c][0], v[c][1], v[c][2]].map(function (x) { return x.toFixed(2); }).join(' / ')]); } if (v[c][2] > alt) { good += n; gain += n * (v[c][2] - alt); } }
  print('\n' + ['shares from the chart model', 'shares from solved flops', 'shares from solved flops, small blind answers as if no shoves'][k] + ': the chart\'s shoves lose ' + (loss / jw).toFixed(2) + 'bb each against the best other action (' + (100 * loss / tot).toFixed(1) + ' bb/100 of these spots). Shoving is best for ' + (100 * good / tot).toFixed(1) + '% of hands, worth ' + (100 * gain / tot).toFixed(1) + ' bb/100');
  l.sort(function (a, b) { return b[0] - a[0]; }); print('  call / 3-bet / shove, bb over folding: ' + l.slice(0, 16).map(function (x) { return x[1]; }).join('   '));
});

/* the whole strategy: the big blind plays the full tree's chart or the capped tree's (jamX); the small blind opens and answers shoves as in the full tree */
(function () {
  function ev(N, v) { var x = 0; for (var c = 0; c < 169; c++) ['f', 'c', 'r', 'a'].forEach(function (t, k) { var i = N.acts.map(function (z) { return z.t; }).indexOf(t); if (i >= 0 && k) x += C.CLASS_COMBOS[c] * N.sig[c * N.acts.length + i] * v[c][k - 1]; }); return 100 * x / tot; }
  function mix(N) { return ['f', 'c', 'r', 'a'].map(function (t) { var i = N.acts.map(function (z) { return z.t; }).indexOf(t), x = 0; if (i >= 0) for (var c = 0; c < 169; c++) x += C.CLASS_COMBOS[c] * N.sig[c * N.acts.length + i]; return (100 * x / tot).toFixed(0); }).join('/'); }
  print('\nbig blind fold/call/3-bet/shove: full tree ' + mix(T0.r) + ', capped tree ' + mix(T1.r) + '. Value of the whole strategy, bb/100, full -> capped:');
  [['model', T0, 'chart model'], ['solved', T0, 'solved flops'], ['solved', Object.assign({}, T0, { rr: T1.rr }), 'solved flops, small blind answers 3-bets as in the capped tree']].forEach(function (z) { var v = value(z[1], z[0]); print('  ' + z[2] + ': ' + ev(T0.r, v).toFixed(1) + ' -> ' + ev(T1.r, v).toFixed(1)); });
})();
/* the same after a limp: check (model share), raise to `iso` ("crc" flops solved), shove; bb over giving the pot up */
if (acc.crc) (function () {
  var w = new Float64Array(169), c; for (c = 0; c < 169; c++) w[c] = C.CLASS_COMBOS[c]; w = mul(w, col(T0[''], 'c'));
  var I = T1.cr, J = T0.ca, N = T0.c, sj = col(N, 'a'), jc = col(J, 'c'), jf = col(J, 'f'), f = col(I, 'f'), k = col(I, 'c'), wc = mul(w, k), wa = mul(w, col(I, 'a')), ck = P.PreSolver.lineShare(m0, (S - 1) / 2)(w, true), n = 0, l1 = 0, all = 0, l = [], nf = 0;
  for (c = 0; c < 169; c++) {
    all += C.CLASS_COMBOS[c]; if (!(sj[c] > 0.02) || !acc.crc[c] || acc.crc[c].length < 3) continue; nf = acc.crc[c].length;
    var eq = function (ww) { return wsum(c, ww, function (d) { return M[c * 169 + d]; }); }, a = acc.crc[c], x = 0, y = 0; a.forEach(function (q) { x += q[0]; y += q[1]; });
    var sh = x / a.length - 1.3 * (y / a.length - eq(wc)), pf = wsum(c, w, function (d) { return f[d]; }), pc = wsum(c, w, function (d) { return k[d]; }), jp = wsum(c, w, function (d) { return jf[d]; });
    var iv = pf * 2 + pc * (sh * 2 * iso - (iso - 1)) + (1 - pf - pc) * Math.max(-(iso - 1), eq(wa) * 2 * S - (S - 1)), jv = jp * 2 + (1 - jp) * (eq(mul(w, jc)) * 2 * S - (S - 1)), cv = 2 * ck[c], u = C.CLASS_COMBOS[c] * sj[c];
    n += u; l1 += u * (Math.max(iv, cv) - jv); l.push([u, name(c) + ' ' + Math.round(100 * sj[c]) + '%: ' + [cv, iv, jv].map(function (q) { return q.toFixed(2); }).join(' / ')]);
  }
  l.sort(function (a, b) { return b[0] - a[0]; });
  print('\nafter a limp the chart shoves ' + (100 * n / all).toFixed(1) + '% (' + nf + ' flops solved): those shoves lose ' + (l1 / n).toFixed(2) + 'bb each. check / raise / shove: ' + l.slice(0, 14).map(function (q) { return q[1]; }).join('   '));
})();
