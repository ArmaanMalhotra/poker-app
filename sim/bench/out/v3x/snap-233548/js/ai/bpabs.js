/* M1 blueprint card abstraction (research/m1-blueprint-design.md §2). Shared by the offline trainer (sim/blueprint/) and
   the real-time blueprint leaf (solver.js leaf 'bp'), so the two always bucket a hand the same way.

   Features (all exact enumerations, no sampling; HS = P(win) + P(tie)/2 against a uniformly random opponent hand):
     river  HS on the 5-card board                                        -> bucket = HS quantile bin (equal mass)
     turn   distribution over the 46 rivers of the river HS, as a 10-bin CDF -> bucket = nearest k-means centroid (L2 on CDFs)
     flop   distribution over the 47 turns of the turn EHS (mean river HS), as a 10-bin CDF -> nearest centroid
   This is the potential-aware, distribution-based family (Johanson et al. 2013 "Evaluating state-space abstractions in
   extensive-form games"; Ganzfried & Sandholm 2014 "Potential-aware imperfect-recall abstraction with earth mover's
   distance"): L2 between CDFs is the Cramer distance, a cheap stand-in for 1-D EMD (= L1 between CDFs).
   Suit isomorphism: a board is canonicalised by ordering its suits by (count, rank mask) - ties are boards that are the same
   set under either order - and the hand is mapped with the same permutation.

   P.BPAbs.data (set by a data file or the trainer) = { nb: [169, nF, nT, nR], cF: Float32Array(nF*10), cT: Float32Array(nT*10),
   rEdges: Float32Array(nR-1) }. */
(function bpabsModule(P) {
  'use strict';
  if (!Object.prototype.hasOwnProperty.call(P, 'SRC')) P.SRC = {};
  P.SRC.bpabs = bpabsModule;
  var C = P.Cards, E = P.Eval, NC = C.NCOMBO, CA = C.COMBO_A, CB = C.COMBO_B, NBIN = 10;

  /* canonical suit permutation of a board: perm[suit] -> new suit; key = sorted mapped cards packed base 52 */
  function canon(board, n) {
    var cnt = [0, 0, 0, 0], msk = [0, 0, 0, 0], i, c;
    for (i = 0; i < n; i++) { c = board[i]; cnt[c & 3]++; msk[c & 3] |= 1 << (c >> 2); }
    var ord = [0, 1, 2, 3].sort(function (a, b) { return cnt[b] - cnt[a] || msk[b] - msk[a] || a - b; });
    var perm = [0, 0, 0, 0];
    for (i = 0; i < 4; i++) perm[ord[i]] = i;
    var m = [];
    for (i = 0; i < n; i++) { c = board[i]; m.push((c & ~3) | perm[c & 3]); }
    m.sort(function (a, b) { return a - b; });
    var key = 0;
    for (i = 0; i < n; i++) key = key * 52 + m[i];
    return { key: key, perm: perm, cards: m };
  }
  function mapCombo(k, perm) { var a = CA[k], b = CB[k]; return C.comboIndex((a & ~3) | perm[a & 3], (b & ~3) | perm[b & 3]); }

  /* HS of every combo on a 5-card board (NaN = touches the board), by one sorted sweep with per-card counts */
  var hsBuf = [0, 0, 0, 0, 0, 0, 0], hsIdx = new Int16Array(NC), hsRank = new Int32Array(NC), hsC = new Float64Array(52), hsG = new Float64Array(52);
  function riverHS(board, out) {
    out = out || new Float32Array(NC);
    var i, k, n = 0;
    for (i = 0; i < 5; i++) { hsBuf[i] = board[i]; }
    var dm = new Uint8Array(52); for (i = 0; i < 5; i++) dm[board[i]] = 1;
    for (k = 0; k < NC; k++) {
      if (dm[CA[k]] || dm[CB[k]]) { out[k] = NaN; continue; }
      hsBuf[5] = CA[k]; hsBuf[6] = CB[k];
      hsRank[k] = E.evaluate(hsBuf, 7); hsIdx[n++] = k;
    }
    var idx = Array.prototype.slice.call(hsIdx.subarray(0, n)).sort(function (a, b) { return hsRank[a] - hsRank[b]; });
    hsC.fill(0);
    var S = 0, g = 0;
    while (g < n) {
      var R = hsRank[idx[g]], g2 = g + 1;
      while (g2 < n && hsRank[idx[g2]] === R) g2++;
      hsG.fill(0);
      for (i = g; i < g2; i++) { k = idx[i]; hsG[CA[k]]++; hsG[CB[k]]++; }
      var gs = g2 - g;
      for (i = g; i < g2; i++) {
        k = idx[i];
        var w = S - hsC[CA[k]] - hsC[CB[k]], t = gs - hsG[CA[k]] - hsG[CB[k]] + 1;
        out[k] = w + 0.5 * t; // divided below
      }
      for (i = g; i < g2; i++) { k = idx[i]; hsC[CA[k]]++; hsC[CB[k]]++; }
      S += gs; g = g2;
    }
    var opp = n - 2 * 45 - 1; // 1081 - 91 = 990 opponent combos disjoint from a given hand
    for (i = 0; i < n; i++) { k = idx[i]; out[k] /= opp; }
    return out;
  }

  /* turn feature: for each combo, the 10-bin CDF of river HS over the 46 rivers, and EHS; NaN rows = touches the board */
  function turnFeat(board4, feat, ehs) {
    feat = feat || new Float32Array(NC * NBIN); ehs = ehs || new Float32Array(NC);
    var hist = new Float32Array(NC * NBIN), cnt = new Float32Array(NC), sum = new Float64Array(NC), hs = new Float32Array(NC), b5 = board4.slice(0, 4), dm = new Uint8Array(52), k, j;
    for (j = 0; j < 4; j++) dm[board4[j]] = 1;
    for (var r = 0; r < 52; r++) {
      if (dm[r]) continue;
      b5[4] = r; riverHS(b5, hs);
      for (k = 0; k < NC; k++) {
        var v = hs[k]; if (v !== v) continue;
        var bi = Math.min(NBIN - 1, Math.floor(v * NBIN));
        hist[k * NBIN + bi]++; cnt[k]++; sum[k] += v;
      }
    }
    for (k = 0; k < NC; k++) {
      if (dm[CA[k]] || dm[CB[k]]) { ehs[k] = NaN; for (j = 0; j < NBIN; j++) feat[k * NBIN + j] = NaN; continue; }
      var acc = 0;
      for (j = 0; j < NBIN; j++) { acc += hist[k * NBIN + j]; feat[k * NBIN + j] = acc / cnt[k]; }
      ehs[k] = sum[k] / cnt[k];
    }
    return { feat: feat, ehs: ehs };
  }
  /* flop feature from a turn-EHS provider ehsOf(board4) -> Float32Array(NC) (a table lookup offline, turnFeat at run time) */
  function flopFeat(board3, ehsOf, feat) {
    feat = feat || new Float32Array(NC * NBIN);
    var hist = new Float32Array(NC * NBIN), cnt = new Float32Array(NC), dm = new Uint8Array(52), k, j, b4 = board3.slice(0, 3);
    for (j = 0; j < 3; j++) dm[board3[j]] = 1;
    for (var t = 0; t < 52; t++) {
      if (dm[t]) continue;
      b4[3] = t;
      var e = ehsOf(b4);
      for (k = 0; k < NC; k++) {
        var v = e[k]; if (v !== v) continue;
        hist[k * NBIN + Math.min(NBIN - 1, Math.floor(v * NBIN))]++; cnt[k]++;
      }
    }
    for (k = 0; k < NC; k++) {
      if (dm[CA[k]] || dm[CB[k]]) { for (j = 0; j < NBIN; j++) feat[k * NBIN + j] = NaN; continue; }
      var acc = 0;
      for (j = 0; j < NBIN; j++) { acc += hist[k * NBIN + j]; feat[k * NBIN + j] = acc / cnt[k]; }
    }
    return feat;
  }
  /* turn EHS of every combo on a 4-card board, through the canonical board (cached per canonical key) */
  var ehsCache = {}, ehsCacheN = 0;
  function turnEHS(b4) {
    var cn = canon(b4, 4), e = ehsCache[cn.key];
    if (!e) {
      if (ehsCacheN > 4000) { ehsCache = {}; ehsCacheN = 0; }
      e = ehsCache[cn.key] = turnFeat(cn.cards).ehs; ehsCacheN++;
    }
    var out = new Float32Array(NC); // out[k] = e[perm(k)]
    for (var k = 0; k < NC; k++) { var v = e[mapCombo(k, cn.perm)]; out[k] = v === v ? Math.min(254, Math.round(v * 254)) / 254 : NaN; } // (byte-quantised like the offline turn table)
    return out;
  }
  function nearest(feat, off, cent, nc) {
    var best = 0, bd = 1e30;
    for (var c = 0; c < nc; c++) {
      var d = 0, o = c * NBIN;
      for (var j = 0; j < NBIN; j++) { var x = feat[off + j] - cent[o + j]; d += x * x; }
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }
  function riverBucket(hs, edges) { var lo = 0, hi = edges.length; while (lo < hi) { var m = (lo + hi) >> 1; if (hs >= edges[m]) lo = m + 1; else hi = m; } return lo; }

  /* buckets of every combo (Int16Array(NC), -1 = touches the board) on a board of 3, 4 or 5 cards with abstraction data D */
  function bucketsOf(board, D) {
    D = D || P.BPAbs.data;
    var n = board.length, out = new Int16Array(NC), k;
    out.fill(-1);
    if (n === 5) { var hs = riverHS(board); for (k = 0; k < NC; k++) if (hs[k] === hs[k]) out[k] = riverBucket(hs[k], D.rEdges); return out; }
    var feat = n === 4 ? turnFeat(board).feat : flopFeat(board, turnEHS), cent = n === 4 ? D.cT : D.cF, nc = D.nb[n === 4 ? 2 : 1];
    for (k = 0; k < NC; k++) if (feat[k * NBIN] === feat[k * NBIN]) out[k] = nearest(feat, k * NBIN, cent, nc);
    return out;
  }

  P.BPAbs = { NBIN: NBIN, canon: canon, mapCombo: mapCombo, riverHS: riverHS, turnFeat: turnFeat, flopFeat: flopFeat, turnEHS: turnEHS,
    nearest: nearest, riverBucket: riverBucket, bucketsOf: bucketsOf, data: (P.BPAbs && P.BPAbs.data) || null };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
