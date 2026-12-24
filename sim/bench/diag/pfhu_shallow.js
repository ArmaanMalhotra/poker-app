/* v3-preflop: heads-up solves at 10-60bb with a 0.25bb ante against published solver frequencies (poker.academy, heads-up MTT,
   chip EV): root limp / raise / jam / fold and the big blind facing the raise. jsc ... -- 'p={"oop":..}' (several: p1=, p2=, ..) */
var PFS_LIB = 1; load('sim/bench/diag/pfspots.js');
var P = PFS.P, C = P.Cards, A = DX.args;
var REF = { 10: { root: [10.1, 61.1, 0, 28.8], c: [0, 49.5, 15.2, 35.2], o: 2, iso: 2.5 }, 20: { root: [0.9, 73, 24.9, 1.1], r: [19, 53.1, 9.4, 18.5], o: 2, iso: 3 }, 40: { root: [3.2, 43.7, 53.1, 0], r: [19.9, 56.5, 17.6, 6], o: 2.2, iso: 3.5, tb: 6.9 }, 60: { root: [4, 34.6, 61.5, 0], o: 2.3, iso: 3.5 }, 100: { root: [4, 35, 61, 0], r: [29.7, 0, 0, 0], o: 2.5, iso: 3.5 } };
function hu(S, ante, o) { // whole tree {history: node}
  var R = REF[S], sp = Object.assign({ me: 0, dead: ante, cur: 1, level: 0, lastInc: 1, raiseTo: R.o, full: true, iters: 200, sizes: { c: R.iso, r: R.tb || (S <= 20 ? 5 : 3.5 * R.o) },
    p: [{ c: 0.5, S: S, acted: false, vol: false, blind: true, bb: false, pos: 1, w: null }, { c: 1, S: S, acted: false, vol: false, blind: true, bb: true, pos: 0, w: null }] }, o);
  var r = P.PreSolver.solve(sp), T = {}; r.tree.forEach(function (n) { T[n.hist] = n; n.w = r.V[n.seq]; }); return T;
}
function fr(nd) { var o = [0, 0, 0, 0], t = 0, N = nd.acts.length; for (var c = 0; c < 169; c++) { t += nd.w[c]; nd.acts.forEach(function (a, i) { o['fcra'.indexOf(a.t)] += nd.w[c] * nd.sig[c * N + i]; }); } return o.map(function (x) { return 100 * x / t; }); }
function f(v) { return v.map(function (x) { return x.toFixed(0); }).join('/'); }
Object.keys(A).filter(function (k) { return k[0] === 'p'; }).forEach(function (k) {
  var o = JSON.parse(A[k]), s = '', err = 0; if (o.fit) { delete o.fit; o = P.PreSolver.model(o); }
  Object.keys(REF).forEach(function (S) { var T = hu(+S, 0.25, o), R = REF[S]; s += '\n   ' + S + 'bb root ' + f(fr(T[''])) + ' (ref ' + f(R.root) + ')'; if (R.r) s += '  BB vs raise ' + f(fr(T.r)) + ' (ref ' + f(R.r) + ')'; if (R.c) s += '  BB vs limp ' + f(fr(T.c)) + ' (ref ' + f(R.c) + ')'; });
  print(JSON.stringify(A[k]) + '  fold/call/raise/jam' + s);
});
