/* M1: continuation-value tables for the real-time solver's blueprint leaves (leaf 'bp', research/m1-blueprint-design.md §5).
   jsc sim/blueprint/leafgen.js -- ck=sim/blueprint/runs/r20 abs=sim/blueprint/data/a50 stack=20 out=sim/blueprint/runs/r20.leaf
        [samples=400000 grid=8 seed=1 shrink=20]
   A depth-limited leaf at the end of street s (flop or turn) with pot T and effective stack E is valued, for each pair of
   continuation strategies (j for the OOP player, m for IP; 0 = blueprint, 1 = fold-biased, 2 = call-biased, 3 = raise-biased,
   the biased ones multiply those actions by 5 and renormalise; Brown, Sandholm & Amos 2018), as
       value_OOP = T * equity(exact cards, check-down)  +  T * D_s,ctx[j][m][b_OOP][b_IP]
   where b = the hands' street-s buckets and D (in pot units) is the blueprint's betting correction: E[chips won from the
   leaf when both play the blueprint continuation (variants j, m) - T x the check-down share | buckets], estimated here by
   Monte Carlo over uniformly random deals, each sample's continuation value computed exactly over the abstract tree for all
   16 (j, m) pairs at once. Zero-sum: IP's table is -D transposed.
   Contexts: for each leaf street, the blueprint's street-end (NEXT) nodes are grouped into `grid` log-SPR bins and the most
   reached node of each bin (blueprint self-play visit counts) is the context; the real-time leaf interpolates in log SPR.
   Samples: a pilot of 20k per context measures the per-sample sd; the budget `samples` x contexts is then split in
   proportion to sd^2 (equal standard error per context). Cells with few samples are shrunk toward their row mean (prior
   weight `shrink` samples); smooth=1 adds a count-weighted 3x3 kernel (neighbour weight 0.5) over the strength-ordered
   bucket grid. noise: split-half estimate of the blueprint-pair cell standard error (RMS of half A - half B, / 2).
   Output: <out>.json { nb, B, ctx: [{st, spr, line, n}], D: base64 Float32 (ctx x 16 x B x B) } */
['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/ai/bpabs.js'].forEach(function (f) { load(f); });
load('sim/blueprint/game.js'); load('sim/blueprint/mccfr.js'); load('sim/blueprint/tables.js');
var P = Poker, C = P.Cards, E = P.Eval;
var args = {}; arguments.forEach(function (a) { var kv = a.split('='); args[kv[0]] = kv.slice(1).join('='); });
var STACK = +(args.stack || 20), CK = args.ck, ABS = args.abs || 'sim/blueprint/data/a50', OUT = args.out || CK + '.leaf';
if (OUT === CK) OUT = CK + '.leaf'; // (never overwrite the checkpoint's own .json)
var NS = +(args.samples || 400000), GRID = +(args.grid || 8), SHRINK = +(args.shrink || 20), rng = new P.RNG(+(args.seed || 1) * 104729 + 3);
var TB = BPTables.load(ABS), nb = TB.nb, G = BPGame.full({ stack: STACK * 50 }, nb), M = new BPMC(G, { rng: rng });
var ck = BPTables.loadCkpt(CK); M.R = ck.R; M.S = ck.S; M.t = ck.meta.t;
var T0 = Date.now();
var deck = new Int32Array(52), cards = new Int32Array(9), b7 = [0, 0, 0, 0, 0, 0, 0], bk = [new Int32Array(4), new Int32Array(4)], res = 0;
for (var i = 0; i < 52; i++) deck[i] = i;
function deal() {
  for (var j = 0; j < 9; j++) { var r = j + Math.floor(rng.next() * (52 - j)), x = deck[j]; deck[j] = deck[r]; deck[r] = x; cards[j] = deck[j]; }
  var k0 = C.comboIndex(cards[0], cards[1]), k1 = C.comboIndex(cards[2], cards[3]);
  TB.bucketsInto(cards, 4, k0, k1, bk);
  for (j = 0; j < 5; j++) b7[j] = cards[4 + j];
  b7[5] = cards[0]; b7[6] = cards[1]; var r0 = E.evaluate(b7, 7);
  b7[5] = cards[2]; b7[6] = cards[3]; var r1 = E.evaluate(b7, 7);
  res = r0 > r1 ? 1 : r0 < r1 ? -1 : 0;
}
/* 1. visit counts of street-end nodes under blueprint self-play (average strategy) */
var visits = new Float64Array(G.N), row = new Float64Array(8);
function play(n) {
  while (true) {
    var k = G.kind[n];
    if (k === 1 || k === 2) return;
    if (k === 3) { visits[n]++; n = G.kid[G.ka[n]]; continue; }
    var p = G.p[n], A = G.nA[n]; M.avg(n, bk[p][G.st[n]], row);
    var u = rng.next(), a = A - 1; for (var q = 0; q < A; q++) { u -= row[q]; if (u <= 0) { a = q; break; } }
    n = G.kid[G.ka[n] + a];
  }
}
var NPLAY = +(args.play || 200000);
for (var s = 0; s < NPLAY; s++) { deal(); play(G.root); }
var ctx = [];
[1, 2].forEach(function (st) {
  var cand = [];
  for (var n = 0; n < G.N; n++) if (G.kind[n] === 3 && G.st[n] === st && visits[n] > 0) { var c = -G.base0[n], spr = (STACK * 50 - c) / G.T[n]; cand.push({ n: n, spr: spr, v: visits[n] }); }
  var lo = Math.log(Math.min.apply(null, cand.map(function (x) { return x.spr; }))), hi = Math.log(Math.max.apply(null, cand.map(function (x) { return x.spr; })));
  var bins = {};
  cand.forEach(function (x) { var b = hi > lo ? Math.min(GRID - 1, Math.floor((Math.log(x.spr) - lo) / (hi - lo) * GRID)) : 0; if (!bins[b] || bins[b].v < x.v) bins[b] = x; });
  Object.keys(bins).sort(function (a, b) { return a - b; }).forEach(function (b) { var x = bins[b]; ctx.push({ st: st, n: x.n, spr: x.spr, T: G.T[x.n], c: -G.base0[x.n], line: G.line[x.n], reach: x.v / NPLAY }); });
});
print('contexts ' + ctx.length + ' (' + ((Date.now() - T0) / 1000).toFixed(1) + 's): ' + ctx.map(function (c) { return 's' + c.st + ' spr ' + c.spr.toFixed(2) + ' ' + c.line + ' ' + (100 * c.reach).toFixed(1) + '%'; }).join(' | '));

/* 2. per context: Monte Carlo over deals, exact 16-pair continuation values over the abstract subtree */
var MUL = 5;
function variant(row, A, acts, j, out) { // j: 0 blueprint, 1 fold x5, 2 check/call x5, 3 bet/raise/all-in x5
  var tot = 0;
  for (var a = 0; a < A; a++) {
    var t = acts[a][0], m = (j === 1 && t === 'f') || (j === 2 && (t === 'c' || t === 'k')) || (j === 3 && (t === 'b' || t === 'r' || t === 'a')) ? MUL : 1;
    out[a] = row[a] * m; tot += out[a];
  }
  for (a = 0; a < A; a++) out[a] = tot > 0 ? out[a] / tot : 1 / A;
}
var vcache = new Map();
function vstrat(n, b) { // the four continuation variants of row (n, b), cached: Float64Array(4 * 8)
  var key = G.off[n] + b * G.nA[n], v = vcache.get(key);
  if (v) return v;
  var A = G.nA[n]; v = new Float64Array(32); M.avg(n, b, row);
  for (var j = 0; j < 4; j++) { variant(row, A, G.acts[n], j, sbuf[0][j]); for (var a = 0; a < A; a++) v[j * 8 + a] = sbuf[0][j][a]; }
  vcache.set(key, v); return v;
}
var vbuf = [], sbuf = [];
for (var d = 0; d < 40; d++) { vbuf.push(new Float64Array(16)); sbuf.push([new Float64Array(8), new Float64Array(8), new Float64Array(8), new Float64Array(8)]); }
/* values for blueprint player 1 (= solver OOP) relative to its chips at the leaf (cLeaf in), into out[j*4+m] with j = OOP's
   variant, m = IP's (blueprint player 0) */
function cont(n, d, cLeaf, out) {
  var k = G.kind[n], q;
  if (k === 1 || k === 2) {
    var share = k === 1 ? (G.w[n] === 1 ? 1 : 0) : res === 0 ? 0.5 : res < 0 ? 1 : 0, u = G.base1[n] + share * G.T[n] + cLeaf;
    for (q = 0; q < 16; q++) out[q] = u;
    return;
  }
  if (k === 3) { cont(G.kid[G.ka[n]], d, cLeaf, out); return; }
  var p = G.p[n], A = G.nA[n], vs = vstrat(n, bk[p][G.st[n]]), ch = vbuf[d + 1], j;
  for (q = 0; q < 16; q++) out[q] = 0;
  for (var a = 0; a < A; a++) {
    if (vs[a] + vs[8 + a] + vs[16 + a] + vs[24 + a] === 0) continue;
    cont(G.kid[G.ka[n] + a], d + 1, cLeaf, ch);
    if (p === 1) { for (j = 0; j < 4; j++) { var pj = vs[j * 8 + a]; if (pj === 0) continue; for (var m = 0; m < 4; m++) out[j * 4 + m] += pj * ch[j * 4 + m]; } }
    else { for (var m2 = 0; m2 < 4; m2++) { var pm = vs[m2 * 8 + a]; if (pm === 0) continue; for (var j2 = 0; j2 < 4; j2++) out[j2 * 4 + m2] += pm * ch[j2 * 4 + m2]; } }
  }
}
var Bmax = Math.max(nb[1], nb[2]), CT = ctx.length, D = new Float32Array(CT * 16 * Bmax * Bmax), stats = [], SMOOTH = args.smooth === '1';
// pilot: per-sample sd of each context -> sample allocation
var PIL = 20000, sds = ctx.map(function (cx) {
  var child = G.kid[G.ka[cx.n]], out = vbuf[0], s1 = 0, s2 = 0;
  for (var q = 0; q < PIL; q++) { deal(); cont(child, 1, cx.c, out); var dv = (out[0] - (res === 0 ? 0.5 : res < 0 ? 1 : 0) * cx.T) / cx.T; s1 += dv; s2 += dv * dv; }
  return Math.sqrt(Math.max(1e-6, s2 / PIL - (s1 / PIL) * (s1 / PIL)));
});
var sdTot = sds.reduce(function (a, x) { return a + x * x; }, 0);
ctx.forEach(function (cx, ci) {
  var B = nb[cx.st], sum = new Float64Array(16 * B * B), cnt = new Float64Array(B * B), child = G.kid[G.ka[cx.n]], out = vbuf[0], t1 = Date.now(), sq = 0;
  var hA = new Float64Array(B * B), cA = new Float64Array(B * B), NSc = Math.max(20000, Math.round(NS * CT * sds[ci] * sds[ci] / sdTot));
  for (var s2 = 0; s2 < NSc; s2++) {
    deal();
    var bo = bk[1][cx.st], bi = bk[0][cx.st], cell = bo * B + bi;      // OOP = blueprint player 1, IP = player 0
    cont(child, 1, cx.c, out);
    var eqv = (res === 0 ? 0.5 : res < 0 ? 1 : 0) * cx.T;
    for (var q = 0; q < 16; q++) { var dv = (out[q] - eqv) / cx.T; sum[q * B * B + cell] += dv; if (q === 0) { sq += dv * dv; if (s2 & 1) { hA[cell] += dv; cA[cell]++; } } }
    cnt[cell]++;
  }
  // split-half noise of the blueprint-pair cells (cells with >= 2 samples in each half)
  var nd = 0, nn = 0;
  for (var z0 = 0; z0 < B * B; z0++) { var ca = cA[z0], cb = cnt[z0] - ca; if (ca >= 2 && cb >= 2) { var da = hA[z0] / ca, db = (sum[z0] - hA[z0]) / cb; nd += (da - db) * (da - db); nn++; } }
  cx.noise = nn ? Math.sqrt(nd / nn) / 2 : NaN; cx.samples = NSc;
  if (SMOOTH) { // count-weighted 3x3 kernel on (sum, cnt)
    var ks = new Float64Array(16 * B * B), kc = new Float64Array(B * B);
    for (var x0 = 0; x0 < B; x0++) for (var y0 = 0; y0 < B; y0++) for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) {
      var x1 = x0 + dx, y1 = y0 + dy; if (x1 < 0 || y1 < 0 || x1 >= B || y1 >= B) continue;
      var kw = (dx ? 0.5 : 1) * (dy ? 0.5 : 1), c1 = x1 * B + y1, c0 = x0 * B + y0;
      kc[c0] += kw * cnt[c1]; for (var q3 = 0; q3 < 16; q3++) ks[q3 * B * B + c0] += kw * sum[q3 * B * B + c1];
    }
    sum = ks; cnt = kc;
  }
  // row-mean shrinkage, then write
  var base = ci * 16 * Bmax * Bmax, filled = 0, mean0 = 0;
  for (var q2 = 0; q2 < 16; q2++) for (var x = 0; x < B; x++) {
    var rs = 0, rc = 0; for (var y = 0; y < B; y++) { rs += sum[q2 * B * B + x * B + y]; rc += cnt[x * B + y]; }
    var rm = rc > 0 ? rs / rc : 0;
    for (y = 0; y < B; y++) { var c2 = cnt[x * B + y]; D[base + q2 * Bmax * Bmax + x * Bmax + y] = (sum[q2 * B * B + x * B + y] + SHRINK * rm) / (c2 + SHRINK); if (q2 === 0 && c2 > 0) filled++; }
  }
  for (var z = 0; z < B * B; z++) mean0 += sum[z];
  cx.n_ = NSc; cx.meanD0 = mean0 / (SMOOTH ? cnt.reduce(function (a, x) { return a + x; }, 0) : NSc); cx.cellsFilled = filled / (B * B); cx.secs = (Date.now() - t1) / 1000;
  print('ctx ' + ci + ' s' + cx.st + ' spr ' + cx.spr.toFixed(2) + ': samples ' + NSc + ', mean D00 ' + cx.meanD0.toFixed(4) + ' sd ' + sds[ci].toFixed(3) + ' cell noise (se) ' + cx.noise.toFixed(4) + ' cells ' + (100 * cx.cellsFilled).toFixed(0) + '% ' + cx.secs.toFixed(1) + 's');
});
function b64(u8) { var s = '', CH = 8192; for (var o = 0; o < u8.length; o += CH) s += String.fromCharCode.apply(null, u8.subarray(o, o + CH)); return btoa(s); }
var outObj = { stack: STACK, nb: nb, B: Bmax, mul: MUL, ckT: M.t, ctx: ctx.map(function (c) { return { st: c.st, spr: c.spr, T: c.T, line: c.line, reach: c.reach, meanD0: c.meanD0, sd: sds[ctx.indexOf(c)], noise: c.noise, samples: c.samples, cells: c.cellsFilled }; }),
  D: b64(new Uint8Array(D.buffer)), secs: (Date.now() - T0) / 1000 };
writeFile(OUT + '.json', JSON.stringify(outObj));
print('wrote ' + OUT + '.json (' + (D.length * 4 / 1e6).toFixed(2) + ' MB float32) in ' + outObj.secs.toFixed(0) + 's');
