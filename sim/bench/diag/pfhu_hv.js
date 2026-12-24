/* v3-preflop: coordinate search for the playability term (a few features of the hand class) and realisation parameters of
   P.PreSolver against GTO Wizard's real heads-up 200bb decisions: data= fit half, test= held-out half (class counts json). */
load('sim/bench/diag/pfhu_fit.js');
var TEST = JSON.parse(read(DX.args.test)), FIT = DATA;
function hvOf(q) {
  var v = new Float64Array(169);
  for (var c = 0; c < 169; c++) {
    var hi = C.CLASS_HI[c], lo = C.CLASS_LO[c], g = Math.min(hi - lo, hi === 12 ? lo + 1 : 99), s = C.CLASS_SUITED[c];
    v[c] = C.CLASS_PAIR[c] ? q.pr : (s ? q.s : 0) + (g <= 1 ? q.g1 : g === 2 ? q.g2 : g === 3 ? q.g3 : g === 4 ? q.g4 : g >= 6 ? q.g6 : 0) * (s ? 0.7 : 1) + q.low * Math.max(0, 8 - hi) / 6 + (lo >= 8 ? q.bw : 0);
  }
  v.tag = JSON.stringify(q); return v;
}
function total(q, data) {
  DATA = data; var o = { oop: q.oop, ip: q.ip, kappa: q.kappa, kip: q.kip, sprd: q.sprd, hf: 1, hv: hvOf(q), iters: 100 }, r = evalAll(o);
  var t = 2 * r[1].ll + r[2].ll + 0.5 * r[0].ll + 0.15 * r[3].ll; r.t = t; return r;
}
var _s = solveHU; solveHU = function (S, open, o) { return _s(S, open, o); };
var q = { pr: 0.1, s: 0.2, g1: 0.12, g2: 0.07, g3: 0.03, g4: 0, g6: -0.05, low: 0, bw: 0.05, oop: 0.12, ip: 0.25, kappa: 1, kip: 0.7, sprd: 4.5 };
var step = { pr: 0.08, s: 0.08, g1: 0.08, g2: 0.06, g3: 0.05, g4: 0.05, g6: 0.05, low: 0.08, bw: 0.06, oop: 0.04, ip: 0.06, kappa: 0.25, kip: 0.25, sprd: 1 };
var best = total(q, FIT); line('start', best);
for (var rd = 0; rd < +(DX.args.rounds || 4); rd++) {
  for (var k in q) [1, -1].some(function (d) { var z = Object.assign({}, q); z[k] = +(z[k] + d * step[k]).toFixed(4); if (z.sprd < 2 || z.kip < 0) return false; var r = total(z, FIT); if (r.t > best.t + 1e-5) { best = r; q = z; return true; } return false; });
  line('round ' + rd + ' t ' + best.t.toFixed(4), best); for (var k2 in step) step[k2] *= 0.7;
}
print(JSON.stringify(q)); line('held out', total(q, TEST)); DATA = TEST;
line('held out, charts', [score(chartNode(200, '', 0), 'SB|'), score(chartNode(200, 'r', 2.5), 'BB|b2.5 '), score(chartNode(200, 'rr', 2.25), 'SB|b2.25 b8.35 '), score(chartNode(200, 'rrr', 2.5), 'BB|b2.5 b10 b22 ')]);
