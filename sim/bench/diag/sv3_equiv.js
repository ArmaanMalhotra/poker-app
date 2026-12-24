/* v3-solver: the wasm engine must reproduce the JS engine (same run-outs, locks, gadgets): max / mean strategy difference at the
   root, BR and EV differences (pot fraction), ms of both. jsc sim/bench/diag/sv3_equiv.js -- files=... it=60 max=2 [depth=1] */
load('sim/bench/diag/sv3_lib.js');
var A = DX.args, IT = +(A.it || 60), agg = {};
SV.specs(A.files, +(A.st || 0), +(A.max || 2), +(A.off || 0)).forEach(function (o) {
  var x = A.depth ? { depth: +A.depth } : {}, t0 = Date.now(), a = SV.mk(o, x), t1 = Date.now(); a.run(IT, 0); var t2 = Date.now();
  x.eng = 'wasm'; var b = SV.mk(o, x), t3; b.wUp(); t3 = Date.now(); b.run(IT, 0); var t4 = Date.now();
  if (!b.we) throw new Error('no wasm: ' + S.WASM.why);
  var ra = a.rootRangeStrategy(), rb = b.rootRangeStrategy(), mx = 0, sm = 0, w = 0, n = ra.H.n, k, h;
  for (h = 0; h < n; h++) for (k = 0; k < ra.A; k++) { var d = Math.abs(ra.st[h * ra.A + k] - rb.st[h * ra.A + k]); mx = Math.max(mx, d); sm += ra.H.w[h] * d; w += k ? 0 : ra.H.w[h]; }
  var pot = o.pot, br = [0, 1].map(function (i) { return Math.abs(a.brValue(i) - b.brValue(i)) / pot; }), ea = a.rootActionEVs(), eb = b.rootActionEVs(), ev = 0;
  for (k = 0; k < ea.length; k++) for (h = 0; h < n; h++) ev = Math.max(ev, Math.abs(ea[k][h] - eb[k][h]) / pot);
  var r = [mx, sm / w, br[0], br[1], ev, t1 - t0, t2 - t1, t3 - t2, t4 - t3];
  (agg[o.key] = agg[o.key] || []).push(r);
  if (A.v) print(o.key + (o.gadget ? ' g' : '') + (o.lock ? ' l' : '') + ' nodes ' + a.tree.nodes + ' n ' + a.H[0].n + '/' + a.H[1].n + ' ' + r.map(function (z) { return z > 1 ? z : z.toExponential(1); }).join(' '));
});
print('cell | max dstrat | mean dstrat | dBR0 dBR1 dEV (pot) | build js, run js, build+load wasm, run wasm (ms, ' + IT + ' it)');
for (var k in agg) print(DX.pad(k, 18) + ' n' + agg[k].length + ' ' + [0, 1, 2, 3, 4].map(function (j) { return Math.max.apply(null, agg[k].map(function (r) { return r[j]; })).toExponential(1); }).join(' ') + ' | ' + [5, 6, 7, 8].map(function (j) { return DX.mean(agg[k].map(function (r) { return r[j]; })).toFixed(1); }).join(' '));
