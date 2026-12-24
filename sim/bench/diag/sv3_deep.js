/* v3-solver: cost and convergence of deeper solves with the wasm engine.
   jsc sim/bench/diag/sv3_deep.js -- files=... st=2 max=2 its=25,50,100,200 [depth=1 rs=0.5,1 leaf=eq cn=12 mh=300 alg=dcfr] */
load('sim/bench/diag/sv3_lib.js');
var A = DX.args, its = (A.its || '25,50,100,200').split(',').map(Number), agg = {}, algs = (A.alg || 'dcfr').split(',');
SV.specs(A.files, +(A.st || 2), +(A.max || 2), +(A.off || 0)).forEach(function (o) {
  if (Math.min(o.stacks[0], o.stacks[1]) < 0.3 * o.pot) return;
  algs.forEach(function (al) {
    var x = { eng: 'wasm', lock: null, alg: al, exactRo: true }, st = o.board.length - 2;
    if (A.depth) { x.depth = +A.depth; if (A.rs) { var sz = { bet: A.rs.split(',').map(Number), raise: [3.0] }; x.sizesBy = { 2: sz, 3: sz }; } if (A.rr) x.mrBy = { 2: +(A.rt || A.rr), 3: +A.rr }; if (A.leaf) x.leaf = A.leaf; if (A.cn) x.chanceN = { 2: +A.cn, 3: +(A.rn || 48) }; }
    if (A.mh) { x.maxHands = +A.mh; x.resid = Math.round(+A.mh / 10); }
    var t0 = Date.now(), s = SV.mk(o, x); s.wUp(); var t1 = Date.now(), r = [t1 - t0], run = 0, k = 0;
    its.forEach(function (N) { var t = Date.now(); s.run(N - k, 0); k = N; run += Date.now() - t; r.push(100 * s.exploitability()); });
    r.push(run / k); r.push(s.wc.top / 1e6); r.push(s.tree.nodes);
    var key = o.key + ' ' + al; (agg[key] = agg[key] || []).push(r);
    if (A.v) print(key + ' ' + (o.gadget ? 'g ' : '') + 'SPR ' + (Math.min(o.stacks[0], o.stacks[1]) / o.pot).toFixed(1) + ' ' + r.map(function (z) { return z.toFixed(2); }).join(' '));
  });
});
print('cell | build ms | exploitability % pot at ' + its.join(' ') + ' | ms/iter | MB | nodes');
for (var k in agg) print(DX.pad(k, 24) + ' n' + agg[k].length + ' ' + agg[k][0].map(function (_, j) { return DX.mean(agg[k].map(function (r) { return r[j]; })).toFixed(j ? 3 : 0); }).join(' '));
