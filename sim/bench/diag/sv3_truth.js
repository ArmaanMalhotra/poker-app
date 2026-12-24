/* v3-solver: how good is a candidate solve's current-street strategy in a deeper, finer reference game?
   Turn spots: reference = turn + river betting, all rivers, river sizes 0.5 / 1 / all-in (3 raises); flop spots (st=1): flop + turn
   betting on tn sampled turn cards with k4 leaves... The player to act (hero) has its whole current-street strategy fixed to the
   candidate's; the reference is re-solved around it and G = hero's guaranteed value (pot - opponent's best response).
   G loss = G(free reference) - G(candidate), % of the root pot; paired across candidates (same spots, same reference).
   jsc sim/bench/diag/sv3_truth.js -- files=... st=2 max=2 off=0 refit=150 "cands=name:key=val,key=val;..."  keys: it, depth, rb (later bet
   sizes a/b), rr (later raises), cn (sampled next cards), leaf, exactRo, mh. Prints "TR {...}" per spot + a summary. */
load('sim/bench/diag/sv3_lib.js');
var A = DX.args, ST = +(A.st || 2), REFIT = +(A.refit || 150), LATER = { bet: [0.5, 1.0], raise: [3.0] };
var cands = Array.prototype.slice.call(globalThis.arguments).filter(function (x) { return x.slice(0, 6) === 'cands='; })[0].slice(6).split(';').map(function (c) {
  var p = c.split(':'), o = { name: p[0] }; (p[1] || '').split(',').forEach(function (kv) { var q = kv.split('='); if (q[0]) o[q[0]] = isNaN(+q[1]) ? q[1] : +q[1]; }); return o; });
function later(o, sz) { var by = {}, k; for (k in o.sizesBy || {}) by[k] = o.sizesBy[k]; for (k = ST + 1; k <= 3; k++) by[k] = sz; return by; } // (the current street keeps the spec's own sizes)
function opts(c, o) {
  var x = { eng: 'wasm', lock: null, gadget: null, must: null };
  if (c.depth) { x.depth = c.depth; x.leaf = c.leaf || 'eq'; var sz = c.rb ? { bet: String(c.rb).split('/').map(Number), raise: [3.0] } : LATER; x.sizesBy = later(o, sz); if (c.rr !== undefined) x.mrBy = { 2: c.rr, 3: c.rr }; if (c.cn) x.chanceN = { 2: c.cn, 3: c.cn }; }
  else if (c.leaf) x.leaf = c.leaf;
  if (c.exactRo) x.exactRo = true; if (c.mh) { x.maxHands = c.mh; x.resid = Math.round(c.mh / 10); } if (c.alg) x.alg = c.alg;
  return x;
}
function refOpts(o) { return ST === 2 ? { eng: 'wasm', lock: null, gadget: null, must: null, depth: 1, leaf: 'eq', sizesBy: later(o, LATER) }
  : { eng: 'wasm', lock: null, gadget: null, must: null, depth: 1, leaf: A.rleaf || 'k4', exactRo: true, sizesBy: later(o, LATER), chanceN: { 2: +(A.tn || 16) } }; }
function pw(a, b, fn) { if (!a || !b || a.t !== 'a' || b.t !== 'a') return; if (a.acts.length !== b.acts.length) throw new Error('tree mismatch'); fn(a, b); for (var i = 0; i < a.kids.length; i++) pw(a.kids[i], b.kids[i], fn); }
var res = {}, n = 0; cands.forEach(function (c) { res[c.name] = []; });
SV.specs(A.files, ST, +(A.max || 2), +(A.off || 0)).forEach(function (o) {
  if (Math.min(o.stacks[0], o.stacks[1]) < 0.4 * o.pot) return;
  var hero = o.toAct, t0 = Date.now(), ref = SV.mk(o, refOpts(o)); ref.run(REFIT, 0);
  var G0 = o.pot - ref.brValue(1 - hero), gap = 100 * ref.exploitability(), row = { key: o.key, spr: +(Math.min(o.stacks[0], o.stacks[1]) / o.pot).toFixed(2), gap: +gap.toFixed(3) };
  cands.forEach(function (c) {
    var s = SV.mk(o, opts(c, o)); s.run(c.it || 200, 0);
    var z = SV.mk(o, refOpts(o));
    pw(s.tree.root, z.tree.root, function (x, y) { if (x.p !== hero) return; // (map hands: the candidate may use another hand list)
      var st = s.strategy(x, true), Ac = x.acts.length, Hz = z.H[hero], f = new Float64Array(Hz.n * Ac); for (var h = 0; h < Hz.n; h++) { var m = s.H[hero].map[Hz.combo[h]]; for (var a = 0; a < Ac; a++) f[h * Ac + a] = m >= 0 ? st[m * Ac + a] : 1 / Ac; } y.fixed = f; });
    z.run(REFIT, 0); var L = 100 * (G0 - (o.pot - z.brValue(1 - hero))) / o.pot; row[c.name] = +L.toFixed(3); res[c.name].push(L);
  });
  row.ms = Date.now() - t0; print('TR ' + JSON.stringify(row));
});
cands.forEach(function (c, i) { var a = res[c.name], b = res[cands[0].name], d = a.map(function (x, k) { return x - b[k]; }), m = DX.mean(d), sd = Math.sqrt(DX.mean(d.map(function (x) { return (x - m) * (x - m); }))); print(DX.pad(c.name, 12) + ' G loss ' + DX.mean(a).toFixed(3) + '% pot (n ' + a.length + '), vs ' + cands[0].name + ' ' + m.toFixed(3) + ' +- ' + (1.96 * sd / Math.sqrt(Math.max(1, a.length - 1))).toFixed(3)); });
