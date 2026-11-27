/* M1 card-abstraction builder (research/m1-blueprint-design.md §2; features in js/ai/bpabs.js).
   jsc sim/blueprint/abs_build.js -- nf=50 nt=50 nr=50 seed=1 out=sim/blueprint/data/a50 [tsamp=400 fsamp=600 kms=60000 kit=25]
   1. river: HS quantile edges from tsamp random river boards (equal mass per (board, hand));
   2. turn: k-means (k-means++ init, Lloyd) on 10-bin river-HS CDFs of kms (board, hand) samples from tsamp random turns;
      then every canonical turn board (16,432) is featurised and assigned -> turn bucket + EHS (byte) table;
   3. flop: k-means on 10-bin turn-EHS CDFs (from the turn table) of fsamp random flops; every canonical flop (1,755) assigned;
   4. river table: every canonical river board (134,459) -> HS -> bucket.
   Writes <out>/meta.json (bucket counts, centroids, edges, timings) and <out>/{flop,turn,river}.{keys,bkt}.bin
   (+ turn.ehs.bin): keys = Int32 canonical keys (sorted), bkt = Uint8 [board][1326] (255 = touches the board). */
['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/ai/bpabs.js'].forEach(function (f) { load(f); });
var P = Poker, C = P.Cards, A = P.BPAbs, NC = C.NCOMBO, CA = C.COMBO_A, CB = C.COMBO_B, NB = A.NBIN;
var args = {}; arguments.forEach(function (a) { var kv = a.split('='); args[kv[0]] = kv.slice(1).join('='); });
var NF = +(args.nf || 50), NT = +(args.nt || 50), NR = +(args.nr || 50), OUT = args.out || 'sim/blueprint/data/a50';
var TS = +(args.tsamp || 400), FS = +(args.fsamp || 600), KMS = +(args.kms || 60000), KIT = +(args.kit || 25), rng = new P.RNG(+(args.seed || 1));
var T0 = Date.now(), timing = {};
function lap(name) { timing[name] = (Date.now() - T0) / 1000; print(name + ' ' + timing[name].toFixed(1) + 's'); }
function randBoard(n) { var d = [], i; for (i = 0; i < 52; i++) d.push(i); for (i = 0; i < n; i++) { var j = i + rng.int(52 - i), t = d[i]; d[i] = d[j]; d[j] = t; } return d.slice(0, n); }

/* ---- canonical boards of n cards: sorted keys and canonical card lists */
function canonBoards(n) {
  var seen = new Map(), c = [0, 0, 0, 0, 0];
  (function rec(d, from) {
    if (d === n) { var cn = A.canon(c, n); if (!seen.has(cn.key)) seen.set(cn.key, cn.cards); return; }
    for (var x = from; x < 52; x++) { c[d] = x; rec(d + 1, x + 1); }
  })(0, 0);
  var keys = Array.from(seen.keys()).sort(function (a, b) { return a - b; });
  return { keys: Int32Array.from(keys), cards: keys.map(function (k) { return seen.get(k); }) };
}

/* ---- k-means on rows of NB floats (k-means++ init) */
function kmeans(X, n, k) {
  var cent = new Float32Array(k * NB), d2 = new Float64Array(n), i, j, c;
  var first = rng.int(n); for (j = 0; j < NB; j++) cent[j] = X[first * NB + j];
  for (i = 0; i < n; i++) d2[i] = 1e30;
  for (c = 1; c < k; c++) {
    var tot = 0;
    for (i = 0; i < n; i++) { var d = 0; for (j = 0; j < NB; j++) { var x = X[i * NB + j] - cent[(c - 1) * NB + j]; d += x * x; } if (d < d2[i]) d2[i] = d; tot += d2[i]; }
    var r = rng.next() * tot, pick = n - 1;
    for (i = 0; i < n; i++) { r -= d2[i]; if (r <= 0) { pick = i; break; } }
    for (j = 0; j < NB; j++) cent[c * NB + j] = X[pick * NB + j];
  }
  var asg = new Int32Array(n), sum = new Float64Array(k * NB), cnt = new Float64Array(k), inertia = 0;
  for (var it = 0; it < KIT; it++) {
    sum.fill(0); cnt.fill(0); inertia = 0;
    for (i = 0; i < n; i++) {
      var b = A.nearest(X, i * NB, cent, k); asg[i] = b; cnt[b]++;
      for (j = 0; j < NB; j++) { var v = X[i * NB + j], e = v - cent[b * NB + j]; sum[b * NB + j] += v; inertia += e * e; }
    }
    for (c = 0; c < k; c++) {
      if (cnt[c] > 0) for (j = 0; j < NB; j++) cent[c * NB + j] = sum[c * NB + j] / cnt[c];
      else { var q = rng.int(n); for (j = 0; j < NB; j++) cent[c * NB + j] = X[q * NB + j]; } // empty cluster: reseed
    }
  }
  // order clusters by mean CDF (weak first) so bucket ids are monotone in strength (nice for inspection only)
  var ordr = []; for (c = 0; c < k; c++) { var m = 0; for (j = 0; j < NB; j++) m += cent[c * NB + j]; ordr.push([m, c]); }
  ordr.sort(function (a, b) { return b[0] - a[0]; });
  var out = new Float32Array(k * NB); ordr.forEach(function (o, r) { for (j = 0; j < NB; j++) out[r * NB + j] = cent[o[1] * NB + j]; });
  return { cent: out, inertia: inertia / n };
}
function sampleRows(feat, keepP, rows) { for (var k = 0; k < NC; k++) { if (feat[k * NB] !== feat[k * NB]) continue; if (rng.next() < keepP) rows.push(feat.subarray(k * NB, k * NB + NB).slice()); } }
function pack(rows, n) { var X = new Float32Array(n * NB); for (var i = 0; i < n; i++) X.set(rows[i], i * NB); return X; }
function shuffleTrim(rows, n) { for (var i = rows.length - 1; i > 0; i--) { var j = rng.int(i + 1), t = rows[i]; rows[i] = rows[j]; rows[j] = t; } rows.length = Math.min(rows.length, n); return rows; }

/* 1. river edges */
var hsAll = [];
for (var s = 0; s < TS; s++) { var hs = A.riverHS(randBoard(5)); for (var k = 0; k < NC; k++) if (hs[k] === hs[k]) hsAll.push(hs[k]); }
hsAll.sort(function (a, b) { return a - b; });
var rEdges = new Float32Array(NR - 1);
for (var e = 1; e < NR; e++) rEdges[e - 1] = hsAll[Math.floor(e * hsAll.length / NR)];
hsAll = null;
lap('river edges');

/* 2. turn centroids + table */
var rows = [];
for (s = 0; s < TS; s++) sampleRows(A.turnFeat(randBoard(4)).feat, KMS * 1.5 / (TS * 1035), rows);
shuffleTrim(rows, KMS);
var KT = kmeans(pack(rows, rows.length), rows.length, NT);
lap('turn kmeans (' + rows.length + ' rows, inertia ' + KT.inertia.toExponential(3) + ')');
var TB = canonBoards(4), nTb = TB.keys.length, tBkt = new Uint8Array(nTb * NC), tEhs = new Uint8Array(nTb * NC);
lap('turn boards ' + nTb);
for (var t = 0; t < nTb; t++) {
  var tf = A.turnFeat(TB.cards[t]), o = t * NC;
  for (k = 0; k < NC; k++) {
    if (tf.ehs[k] !== tf.ehs[k]) { tBkt[o + k] = 255; tEhs[o + k] = 255; continue; }
    tBkt[o + k] = A.nearest(tf.feat, k * NB, KT.cent, NT);
    tEhs[o + k] = Math.min(254, Math.round(tf.ehs[k] * 254));
  }
  if (t % 2000 === 0) print('  turn ' + t + '/' + nTb + ' ' + ((Date.now() - T0) / 1000).toFixed(0) + 's');
}
lap('turn table');
var tIdx = new Map(); for (t = 0; t < nTb; t++) tIdx.set(TB.keys[t], t);
function ehsTable(b4) { // turn EHS of every combo from the table
  var cn = A.canon(b4, 4), ti = tIdx.get(cn.key), out = new Float32Array(NC), o2 = ti * NC;
  for (var kk = 0; kk < NC; kk++) { var v = tEhs[o2 + A.mapCombo(kk, cn.perm)]; out[kk] = v === 255 ? NaN : v / 254; }
  return out;
}

/* 3. flop centroids + table */
rows = [];
for (s = 0; s < FS; s++) sampleRows(A.flopFeat(randBoard(3), ehsTable), KMS * 1.5 / (FS * 1176), rows);
shuffleTrim(rows, KMS);
var KF = kmeans(pack(rows, rows.length), rows.length, NF);
lap('flop kmeans (' + rows.length + ' rows, inertia ' + KF.inertia.toExponential(3) + ')');
var FB = canonBoards(3), nFb = FB.keys.length, fBkt = new Uint8Array(nFb * NC);
for (var f = 0; f < nFb; f++) {
  var ff = A.flopFeat(FB.cards[f], ehsTable);
  for (k = 0; k < NC; k++) fBkt[f * NC + k] = ff[k * NB] !== ff[k * NB] ? 255 : A.nearest(ff, k * NB, KF.cent, NF);
}
lap('flop table ' + nFb);

/* 4. river table */
var RB = canonBoards(5), nRb = RB.keys.length, rBkt = new Uint8Array(nRb * NC), hsb = new Float32Array(NC);
lap('river boards ' + nRb);
for (var r = 0; r < nRb; r++) {
  A.riverHS(RB.cards[r], hsb);
  for (k = 0; k < NC; k++) rBkt[r * NC + k] = hsb[k] !== hsb[k] ? 255 : A.riverBucket(hsb[k], rEdges);
}
lap('river table');

writeFile(OUT + '/flop.keys.bin', FB.keys.buffer); writeFile(OUT + '/flop.bkt.bin', fBkt.buffer);
writeFile(OUT + '/turn.keys.bin', TB.keys.buffer); writeFile(OUT + '/turn.bkt.bin', tBkt.buffer); writeFile(OUT + '/turn.ehs.bin', tEhs.buffer);
writeFile(OUT + '/river.keys.bin', RB.keys.buffer); writeFile(OUT + '/river.bkt.bin', rBkt.buffer);
var meta = { nb: [169, NF, NT, NR], nbin: NB, cF: Array.from(KF.cent), cT: Array.from(KT.cent), rEdges: Array.from(rEdges),
  boards: [0, nFb, nTb, nRb], inertia: { flop: KF.inertia, turn: KT.inertia }, args: args, timing: timing };
writeFile(OUT + '/meta.json', JSON.stringify(meta));
lap('done');
