/* v3-preflop: heads-up 200bb preflop model against GTO Wizard's real decisions in the archived games (class counts json made by a
   scratch script, never committed): action frequencies and mean log-likelihood of its actions, over realisation parameters.
   jsc sim/bench/diag/pfhu_fit.js -- data=/path/gtowcls.json [grid=1] [oop=..,ip=..,kappa=..,sprd=..] */
var PFS_LIB = 1; load('sim/bench/diag/pfspots.js');
var P = PFS.P, C = P.Cards, A = DX.args, DATA = JSON.parse(read(A.data)), NM = []; for (var k in PFS.CLS) NM[PFS.CLS[k]] = k;
function solveHU(S, open, o) {
  var sp = { me: 0, dead: 0, cur: 1, level: 0, lastInc: 1, raiseTo: open, full: true, noLimp: o.noLimp !== false, iters: o.iters || 300, oop: o.oop, ip: o.ip, kappa: o.kappa, kip: o.kip, hf: o.hf, hv: o.hv, sprd: o.sprd, sizes: o.sizes || {},
    p: [{ c: 0.5, S: S, acted: false, vol: false, blind: true, bb: false, pos: 1, w: null }, { c: 1, S: S, acted: false, vol: false, blind: true, bb: true, pos: 0, w: null }] };
  var r = P.PreSolver.solve(sp), T = {}; r.tree.forEach(function (n) { T[n.hist] = n; }); return T;
}
function score(node, key) { // {n, ll, f: model freq on the seen hands, g: actual}
  var d = DATA[key], ll = 0, n = 0, f = [0, 0, 0, 0], g = [0, 0, 0, 0], AN = node.acts.length, L = 'fcra';
  for (var c = 0; c < 169; c++) { var x = d[NM[c]]; if (!x) continue; var pr = [0, 0, 0, 0]; node.acts.forEach(function (a, i) { pr[L.indexOf(a.t)] += node.sig[c * AN + i]; });
    var m = x[0] + x[1] + x[2] + x[3]; for (var a = 0; a < 4; a++) { f[a] += m * pr[a]; g[a] += x[a]; ll += x[a] * Math.log(0.96 * pr[a] + 0.01); } n += m; }
  function s(v) { return v.map(function (y, i) { return 'FCRJ'[i] + (100 * y / n).toFixed(0); }).join(' '); }
  return { n: n, ll: ll / n, f: s(f), g: s(g), fv: f.map(function (y) { return y / n; }), gv: g.map(function (y) { return y / n; }) };
}
function chartNode(S, key, oz) { var ch = P.Elite.chart(false, S, key, 2, oz), sig = new Float64Array(169 * 4); for (var c = 0; c < 169; c++) { var o = ch.probs(c); 'fcra'.split('').forEach(function (t, i) { sig[c * 4 + i] = o[t]; }); } return { acts: [{ t: 'f' }, { t: 'c' }, { t: 'r' }, { t: 'a' }], sig: sig }; }
function evalAll(o) {
  var t1 = solveHU(200, 2.5, Object.assign({ sizes: { rr: 22, r: 10 } }, o)), t2 = solveHU(200, 2.25, Object.assign({ sizes: { r: 8.35, rr: 25 } }, o));
  return [score(t1[''], 'SB|'), score(t1.r, 'BB|b2.5 '), score(t2.rr, 'SB|b2.25 b8.35 '), score(t1.rrr, 'BB|b2.5 b10 b22 ')];
}
function line(lab, r) { print(DX.pad(lab, 44) + r.map(function (x) { return x.f + ' ll ' + x.ll.toFixed(3); }).join(' | ')); }
var act = [score(chartNode(200, '', 0), 'SB|'), score(chartNode(200, 'r', 2.5), 'BB|b2.5 '), score(chartNode(200, 'rr', 2.25), 'SB|b2.25 b8.35 '), score(chartNode(200, 'rrr', 2.5), 'BB|b2.5 b10 b22 ')];
print(DX.pad('GTO Wizard', 44) + act.map(function (x) { return x.g + ' (n ' + x.n + ')'; }).join(' | ')); line('current charts', act);
if (A.grid) {
  var res = [];
  var G = JSON.parse(A.grid); if (typeof G !== 'object') G = { oop: [0, 0.05, 0.1], ip: [0.07, 0.15, 0.25], kappa: [0.7, 1, 1.3], kip: [0.2, 0.5, 0.8], sprd: [7, 12] };
  (function rec(ks, o) { if (!ks.length) { o.iters = 100; var r = evalAll(o), t = 0; // squared frequency errors (percentage points) at the four nodes, plus the hand-level fit
      [1, 3, 3, 1].forEach(function (w, i) { for (var a = 0; a < 3; a++) { var g = r[i].gv[a], m = r[i].fv[a]; if (a === 2) { g += r[i].gv[3]; m += r[i].fv[3]; } if (i === 0) { if (a) continue; g = 0.135; } t -= w * Math.pow(10 * (m - g), 2); } });
      t += r[1].ll + r[2].ll; res.push([t, JSON.stringify(o), r]); return; }
    G[ks[0]].forEach(function (v) { var q = Object.assign({}, o); q[ks[0]] = v; rec(ks.slice(1), q); }); })(Object.keys(G), {});
  res.sort(function (a, b) { return b[0] - a[0]; }); res.slice(0, 10).forEach(function (x) { line(x[1], x[2]); }); print('worst: '); line(res[res.length - 1][1], res[res.length - 1][2]);
} else line('params', evalAll({ oop: +(A.oop || 0.1), ip: A.ip !== undefined ? +A.ip : 0.07, kappa: +(A.kappa || 1.15), sprd: +(A.sprd || 3.5), kip: A.kip ? +A.kip : undefined, hf: A.hf ? +A.hf : 1 }));
