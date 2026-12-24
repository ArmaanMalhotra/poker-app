/* v3-solver: the WebAssembly engine (js/ai/solver_wasm.js) against the JS engine, reproducibility, memory swapping, fallback. */
load('sim/bench/diag/common.js');
var P = DX.loadAll(), S = P.Solver, W = S.WASM, bad = 0;
function ok(c, m) { print((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; }
function rng(s) { return new P.RNG(s); }
function mk(len, seed, x) {
  var r = rng(seed), d = []; while (d.length < len) { var c = r.int(52); if (d.indexOf(c) < 0) d.push(c); }
  var R = [0, 1].map(function () { var w = new Float32Array(1326); for (var k = 0; k < 1326; k++) w[k] = r.next() < 0.3 ? r.next() : 0.01; return w; });
  var sp = { board: d, pot: 300, bets: [0, 0], stacks: [900, 900], toAct: 0, lastRaise: 0, raises: 0, checked: false, ranges: R, must: [-1, -1], maxHands: 120, resid: 12, bb: 50, leaf: 'k4', alg: 'dcfr4', rng: rng(7) };
  for (var q in x) sp[q] = x[q]; return new S.Solver(sp);
}
function strat(s) { return s.rootRangeStrategy().st; }
function dist(a, b) { var m = 0; for (var i = 0; i < a.length; i++) m += Math.abs(a[i] - b[i]); return m / a.length; }
function same(a, b) { for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return a.length === b.length; }
var alt = new Float64Array(1326).fill(120), lock = { player: 1, shift: 0.2, pq: { 11: [0.3, 0.3, 0.3, 0.3, 0.3], 21: [0.3, 0.3, 0.3, 0.3, 0.3], 31: [0.3, 0.3, 0.3, 0.3, 0.3], r: 0.7 } };
ok(S.wasmReady(), 'WebAssembly engine available ' + W.why);
[[3, {}], [3, { leaf: 'eq' }], [4, {}], [5, {}], [4, { depth: 1, leaf: 'eq', mrBy: { 3: 1 } }], [4, { gadget: { p: 1, alt: alt } }], [5, { lock: lock }], [4, { lock: lock }]].forEach(function (c, i) {
  var a = mk(c[0], 40 + i, c[1]), x = {}; for (var k in c[1]) x[k] = c[1][k]; x.eng = 'wasm'; var b = mk(c[0], 40 + i, x);
  a.run(20, 0); b.run(20, 0);
  var d = dist(strat(a), strat(b)), v = Math.max(Math.abs(a.brValue(0) - b.brValue(0)), Math.abs(a.brValue(1) - b.brValue(1))) / 300;
  ok(b.we && d < 0.01 && v < 0.002, 'same solution as the JS engine, case ' + i + ': mean strategy gap ' + d.toExponential(1) + ', best-response gap ' + v.toExponential(1) + ' pot');
});
// six solvers interleaved in three memories = the same bits as each one alone
var L = [3, 4, 5, 4, 3, 5].map(function (n, i) { return mk(n, 90 + i, { eng: 'wasm' }); });
for (var t = 0; t < 12; t++) L.forEach(function (s) { s.run(1, 0); });
ok(L.every(function (s, i) { var z = mk([3, 4, 5, 4, 3, 5][i], 90 + i, { eng: 'wasm' }); z.run(12, 0); return same(strat(s), strat(z)); }), 'swapping solvers in and out of memory changes nothing (bit-identical)');
// Elite's play: reproducible with the engine, and complete without it
function play() {
  P.EliteBench = { iterCap: true, capScale: 0.15 }; var g = DX.makeGame(P, { seed: 5, tiers: ['elite', 'elite'], depth: 20 }), o = [], eng = {};
  P.EliteDiag = { onSolve: function (s) { eng[s.we ? 'wasm' : 'js'] = 1; if (s.spec.depth) eng.deep = 1; } };
  for (var k = 0; k < 14; k++) DX.playHand(P, g, 20, { onDecide: function (q, d) { o.push(d.action.type + (d.action.to || '')); } });
  P.EliteDiag = null; return o.join(' ') + ' | ' + Object.keys(eng).sort().join(',');
}
var p1 = play(), p2 = play(); ok(p1 === p2, 'det mode reproducible: ' + p1.split(' ').length + ' actions, engines ' + p1.split('| ')[1]);
ok(/deep/.test(p1) && /wasm/.test(p1), 'turn solves with the river played out are used');
var real = WebAssembly.Module; WebAssembly.Module = function () { throw new Error('no SIMD'); }; W.st = 0; W.pool.length = 0;
var p3 = play(); ok(!S.wasmReady() && W.why === 'no SIMD' && p3.split('| ')[1] === 'js', 'no SIMD: Elite plays on the JS engine (' + p3.split('| ')[1] + ')');
P.Elite.CONFIG.v3Wasm = false; ok(play() === p3, 'no SIMD plays exactly like v3Wasm = false'); P.Elite.CONFIG.v3Wasm = true;
WebAssembly.Module = real; W.st = 0; W.pool.length = 0;
var f = mk(4, 3, { eng: 'wasm' }), up = f.wUp; f.wUp = function () { throw new Error('memory'); }; f.run(10, 0); var j = mk(4, 3, {}); j.run(10, 0);
ok(!f.we && same(strat(f), strat(j)), 'memory refused: the solve continues on the JS engine');
print(bad ? bad + ' FAILURES' : 'ALL OK');
