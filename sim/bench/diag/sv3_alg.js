/* v3-solver: CFR update-rule comparison on harvested specs (sv3_corpus.js), per iteration (no wall clock).
   jsc sim/bench/diag/sv3_alg.js -- files=a.txt,b.txt st=3 max=20 its=65,130,260,520 algs=<name;name;...>
   alg name: "a,b,g" DCFR(alpha,beta,gamma) (b=-99: floor at 0, i.e. DCFR+ / CFR+ style; a=99: no discount), suffix "p" = predictive
   (PCFR+ style: strategy from R + last instantaneous regret), "s" = simultaneous updates, "hs30"/"hs15" = HS-DCFR schedules.
   Locks are removed (exploitability is only defined without them). Prints mean exploitability (% pot) per street and iteration count. */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), S = P.Solver, KL = 4;
if (typeof read === 'function') ['js/ai/bpabs.js', 'js/ai/bpleaf.js', 'js/ai/bp/bp20.js'].forEach(function (f) { load(f); });
function rm(src, pr, n, A, st) { for (var h = 0; h < n; h++) { var tot = 0, a, x, k = h * A; for (a = 0; a < A; a++) { x = pr ? src[k + a] + pr[k + a] : src[k + a]; st[k + a] = x > 0 ? x : 0; if (x > 0) tot += x; } for (a = 0; a < A; a++) st[k + a] = tot > 0 ? st[k + a] / tot : 1 / A; } return st; }
function Alg(name, itMax) { var m = /^(hs\d+|[-\d.,]+)([ps]*)(?:w(\d+))?$/.exec(name); this.p = m[2].indexOf('p') >= 0; this.s = m[2].indexOf('s') >= 0; this.d = +(m[3] || 0); this.hs = m[1].slice(0, 2) === 'hs' ? +m[1].slice(2) : 0; var v = m[1].split(',').map(Number); this.a = v[0]; this.b = v[1]; this.g = v[2]; this.n = itMax; }
Alg.prototype.set = function (t) {
  var a = this.a, b = this.b, g = this.g;
  if (this.hs) { a = 1 + 3 * t / this.n; b = -1 - 2 * t / this.n; g = this.hs - 5 * t / this.n; }
  this.pd = a >= 99 ? 1 : Math.pow(t, a) / (Math.pow(t, a) + 1); this.nd = b <= -99 ? 0 : Math.pow(t, b) / (Math.pow(t, b) + 1); this.sd = t <= this.d ? 0 : Math.pow((t - this.d) / (t - this.d + 1), g); this.fl = b <= -99;
};
function upd(X, reg, sum, pr, st, vals, v, rI, n, A) {
  for (var h = 0; h < n; h++) for (var a = 0; a < A; a++) {
    var k = h * A + a, rg = reg[k], d = vals[a][h] - v[h]; rg = (rg > 0 ? rg * X.pd : rg * X.nd) + d; if (X.fl && rg < 0) rg = 0; reg[k] = rg; if (pr) pr[k] = d; sum[k] = sum[k] * X.sd + rI[h] * st[k]; }
}
function cfr(s, X, node, i, rI, rO) {
  var tt = node.t, h, a;
  if (tt === 'L') {
    var vals0 = s.leafVals(node, i, rO, false), n0 = s.H[i].n, st0 = s.leafStrat(node, i, false), v0 = new Float64Array(n0);
    if (X.p) { if (!node.lpr) node.lpr = [new Float32Array(s.H[0].n * KL), new Float32Array(s.H[1].n * KL)]; rm(node.lreg[i], node.lpr[i], n0, KL, st0); }
    for (h = 0; h < n0; h++) { var q = 0; for (a = 0; a < KL; a++) q += st0[h * KL + a] * vals0[a][h]; v0[h] = q; }
    upd(X, node.lreg[i], node.lsum[i], X.p ? node.lpr[i] : null, st0, vals0, v0, rI, n0, KL); return v0;
  }
  if (tt !== 'a' && tt !== 'g') return s.terminal(node, i, rO);
  var p = node.p, A = node.acts.length, n = s.H[p].n, st;
  if (X.p && !node.pr) node.pr = new Float32Array(n * A);
  if (X.s && i === 1 && node.ss) st = node.ss; else { st = rm(node.reg, X.p ? node.pr : null, n, A, new Float64Array(n * A)); if (X.s) node.ss = st; }
  if (p === i) {
    var vals = [], v = new Float64Array(n);
    for (a = 0; a < A; a++) { var ri = new Float64Array(n); for (h = 0; h < n; h++) ri[h] = rI[h] * st[h * A + a]; vals.push(cfr(s, X, node.kids[a], i, ri, rO)); }
    for (h = 0; h < n; h++) { var z = 0; for (a = 0; a < A; a++) z += st[h * A + a] * vals[a][h]; v[h] = z; }
    upd(X, node.reg, node.sum, X.p ? node.pr : null, st, vals, v, rI, n, A); return v;
  }
  var out = null;
  for (a = 0; a < A; a++) { var ro = new Float64Array(n), any = false; for (h = 0; h < n; h++) { ro[h] = rO[h] * st[h * A + a]; if (ro[h] > 0) any = true; } if (!any) continue; var c = cfr(s, X, node.kids[a], i, rI, ro); if (!out) out = c; else for (h = 0; h < c.length; h++) out[h] += c[h]; }
  return out || new Float64Array(s.H[i].n);
}
var its = (A.its || '65,130,260,520').split(',').map(Number), algs = (A.algs || '1.5,0,2').split(';'), res = {}, used = {};
var want = +(A.st || 0), MAX = +(A.max || 1e9), off = +(A.off || 0);
A.files.split(',').forEach(function (f) { read(f).split('\n').forEach(function (l) {
  if (l.slice(0, 5) !== 'SPEC ') return; var o = JSON.parse(l.slice(5)), st = o.board.length - 2; if (want && st !== want) return;
  var key = 'S' + st + ' ' + (st === 3 ? '' : o.leaf) + ' ' + o.fmt; used[key] = (used[key] || 0) + 1; if (used[key] <= off || used[key] > off + MAX) return;
  o.lock = null; o.ranges = o.ranges.map(function (x) { return Float32Array.from(x); }); if (o.gadget) { o.gadget.alt = Float64Array.from(o.gadget.alt); }
  algs.forEach(function (nm) {
    var r = res[key] = res[key] || {}, q = r[nm] = r[nm] || its.map(function () { return []; });
    o.rng = new P.RNG(o.seed); var s = new S.Solver(o), X = new Alg(nm, its[its.length - 1]), H = s.H;
    its.forEach(function (N, k) { while (s.t < N) { s.t++; X.set(s.t); for (var i = 0; i < 2; i++) cfr(s, X, s.tree.top, i, H[i].w, H[1 - i].w); } q[k].push(100 * s.exploitability()); });
  });
}); });
for (var k in res) { print('== ' + k + ' (n ' + res[k][algs[0]][0].length + ')  mean / geomean exploitability % pot at ' + its.join(' '));
  algs.forEach(function (nm) { print('  ' + DX.pad(nm, 12) + res[k][nm].map(function (a) { return DX.mean(a).toFixed(3) + '/' + Math.exp(DX.mean(a.map(function (x) { return Math.log(Math.max(1e-6, x)); }))).toFixed(3); }).join('  ')); }); }
print('RAW ' + JSON.stringify(res));
