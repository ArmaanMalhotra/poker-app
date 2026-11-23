/* Reference solves for spots dumped by limp.js (dump=1). jsc sim/bench/diag/limpref.js -- in=<file> [max=20] [iters=1000] [variants=cap,capHi,full,k4] [only=face|open] [every=1]
   For each Elite decision spot: Elite's whole-range root frequencies under several solves of the same spec. */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), S = P.Solver, NC = P.Cards.NCOMBO;
var lines = readFile(A['in']).split('\n'), MAX = +(A.max || 20), IT = +(A.iters || 1000), V = (A.variants || 'cap,capHi,full,k4').split(','), EVERY = +(A.every || 1);
function rebuild(o) {
  var sp = {}; for (var k in o) sp[k] = o[k];
  sp.ranges = o.ranges.map(function (lst) { var w = new Float32Array(NC); lst.forEach(function (p) { w[p[0]] = p[1]; }); return w; });
  if (o.gadget) sp.gadget = { p: o.gadget.p, alt: Float64Array.from(o.gadget.alt) };
  sp.rng = new P.RNG(1); sp.msBudget = 0; sp.cancel = null;
  return sp;
}
function freq(s) {
  var rr = s.rootRangeStrategy(), Hh = rr.H, fr = {}, tw = 0, i;
  var reach = s.rootReach(rr.acts && s.tree.root.p);
  for (i = 0; i < Hh.n; i++) tw += Hh.w[i];
  rr.acts.forEach(function (a, j) { var x = 0; for (var i2 = 0; i2 < Hh.n; i2++) x += Hh.w[i2] * rr.st[i2 * rr.A + j]; fr[a.kind + (a.to ? ' ' + a.to : '')] = +(x / tw).toFixed(3); });
  return fr;
}
var n = 0, cnt = 0;
for (var li = 0; li < lines.length && n < MAX; li++) {
  if (lines[li].indexOf('E ') !== 0) continue;
  var rec = JSON.parse(lines[li].slice(2)); if (!rec.spec) continue;
  var face = rec.toCallBB > 0; if (A.only === 'face' && !face || A.only === 'open' && face) continue;
  if ((cnt++) % EVERY) continue;
  n++;
  var out = { hand: rec.hand, pl: rec.pl, st: rec.st, line: rec.line, potBB: rec.potBB, toCallBB: rec.toCallBB, safe: rec.safe, it: rec.it, game: rec.freq };
  V.forEach(function (v) {
    var sp = rebuild(rec.spec), t0 = Date.now(), iters = IT;
    if (v === 'cap') iters = rec.it;
    if (v === 'full' || v === 'fullk4' || v === 'fullnog') { sp.maxHands = 0; }
    if (v === 'k4' || v === 'fullk4') sp.leaf = 'k4';
    if (v === 'nog' || v === 'fullnog') { sp.gadget = null; } // plain re-solve over the posterior (only meaningful if spec.ranges were the posterior: they are the prior when safe)
    if (v === 'enter') { sp.gadget.alt = sp.gadget.alt.map(function () { return -1e9; }); }
    if (v === 'altlo') { var pot0 = rec.potBB * 50 - rec.toCallBB * 50; sp.gadget.alt = sp.gadget.alt.map(function (x) { return x - 0.25 * pot0; }); }
    if (v === 'deep') { sp.depth = 1; sp.leaf = 'k4'; sp.chanceN = { 2: 8 }; sp.sizesBy = { 2: { bet: [0.5, 1.0], raise: [3.0] } }; sp.maxHands = 200; sp.resid = 20; iters = Math.round(IT / 4); }
    var s = new S.Solver(sp); s.run(iters, 0);
    out[v] = freq(s); out[v + 'Ms'] = Date.now() - t0;
  });
  if (rec.spec.gadget) { var al = rec.spec.gadget.alt, lr = rec.spec.ranges[rec.spec.gadget.p], sa = 0, sw = 0; lr.forEach(function (p) { sa += p[1] * al[p[0]]; sw += p[1]; }); out.altMeanBB = +(sa / sw / 50).toFixed(3); }
  print('R ' + JSON.stringify(out));
}
