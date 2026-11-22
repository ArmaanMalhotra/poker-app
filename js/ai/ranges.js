/* Preflop knowledge: hand rankings, equity matrix lookups, push/fold & opening charts for 5-max with no antes.
   Chart numbers distilled from Nash push/fold solutions (HRC / PokerSkill / BeyondGTO, no-ante adjusted) and
   standard 6-max opening ranges with one seat removed (5-max UTG == 6-max HJ). */
(function (P) {
  'use strict';
  var C = P.Cards, D = P.PreflopData;

  // ---- decode the 169x169 equity matrix
  var M = new Float32Array(169 * 169);
  (function () {
    var A = '0123456789abcdefghijklmnopqrstuvwxyz', s = D.matrix;
    for (var i = 0; i < 169 * 169; i++) M[i] = (A.indexOf(s[2 * i]) * 36 + A.indexOf(s[2 * i + 1])) / 1000;
  })();
  var EQ1 = new Float32Array(D.eq1), EQ3 = new Float32Array(D.eq3);

  // ---- rankings. HU ranking for push/fold (high-card heavy); playability ranking for opens/limps.
  function percentileFrom(score) {
    var order = [];
    for (var i = 0; i < 169; i++) order.push(i);
    order.sort(function (a, b) { return score[b] - score[a]; });
    var pct = new Float32Array(169), cum = 0;
    for (var k = 0; k < 169; k++) {
      var c = order[k];
      pct[c] = (cum + C.CLASS_COMBOS[c] / 2) / 1326;
      cum += C.CLASS_COMBOS[c];
    }
    return { pct: pct, order: order };
  }
  var mean1 = 0, mean3 = 0, sd1 = 0, sd3 = 0, i;
  for (i = 0; i < 169; i++) { mean1 += EQ1[i]; mean3 += EQ3[i]; }
  mean1 /= 169; mean3 /= 169;
  for (i = 0; i < 169; i++) { sd1 += Math.pow(EQ1[i] - mean1, 2); sd3 += Math.pow(EQ3[i] - mean3, 2); }
  sd1 = Math.sqrt(sd1 / 169); sd3 = Math.sqrt(sd3 / 169);
  var playScore = new Float32Array(169);
  for (i = 0; i < 169; i++) playScore[i] = 0.6 * (EQ1[i] - mean1) / sd1 + 0.4 * (EQ3[i] - mean3) / sd3;
  var HU = percentileFrom(EQ1), PLAY = percentileFrom(playScore);

  // ---- charts (percent of hands, 0..1)
  // playersBehind: 4 = UTG (5-handed), 3 = CO, 2 = BTN, 1 = SB, (0 = BB, no open)
  var JAM = { // first-in jam %, chip-EV Nash, no ante: [2bb,5bb,8bb,10bb,12bb,15bb,20bb]
    4: [0.70, 0.40, 0.28, 0.23, 0.20, 0.18, 0.15],
    3: [0.80, 0.48, 0.34, 0.29, 0.26, 0.24, 0.20],
    2: [0.90, 0.60, 0.45, 0.39, 0.35, 0.31, 0.27],
    1: [1.00, 0.80, 0.65, 0.58, 0.52, 0.46, 0.40]
  };
  var JAM_X = [2, 5, 8, 10, 12, 15, 20];
  function interp(xs, ys, x) {
    if (x <= xs[0]) return ys[0];
    for (var k = 1; k < xs.length; k++) if (x <= xs[k]) return ys[k - 1] + (ys[k] - ys[k - 1]) * (x - xs[k - 1]) / (xs[k] - xs[k - 1]);
    return ys[ys.length - 1];
  }
  /* Bigger tables (6-10 handed): the charts are 5-max, so pb (players behind) <= 4 is unchanged; each extra
     player behind beyond 4 tightens first-in ranges by x0.85 and continuing ranges vs such an opener by x0.9. */
  function extraTight(pb, f) { return pb > 4 ? Math.pow(f, pb - 4) : 1; }
  function jamPct(pb, effBB) {
    var xt = extraTight(pb, 0.85);
    pb = Math.max(1, Math.min(4, pb));
    var v = interp(JAM_X, JAM[pb], effBB) * xt;
    if (effBB > 20) v *= Math.max(0.35, 1 - (effBB - 20) * 0.035);
    return v;
  }
  var OPEN = { 4: 0.20, 3: 0.27, 2: 0.42, 1: 0.38 }; // 25bb+ raise-first-in %
  function openPct(pb, effBB) {
    var xt = extraTight(pb, 0.85);
    pb = Math.max(1, Math.min(4, pb));
    var v = OPEN[pb] * xt;
    if (effBB < 25) v *= 0.92; // slightly tighter when shallow (jam/fold dominates the bottom)
    return v;
  }
  // continuing ranges (call + 3bet) vs an open, by defender position and opener players-behind
  function defendPct(isBB, isSB, openerPB, raiseBB) {
    var base = isBB ? [0.40, 0.45, 0.55, 0.60] : isSB ? [0.12, 0.15, 0.20, 0.28] : [0.12, 0.15, 0.20, 0.22];
    var k = Math.max(0, Math.min(3, 4 - openerPB)); // UTG opener ->0 ... SB opener ->3
    var v = base[k] * extraTight(openerPB, 0.9);
    if (raiseBB > 2.5) v *= Math.max(0.55, 1 - (raiseBB - 2.5) * 0.12);
    return v;
  }
  function threeBetPct(isBB, openerPB) {
    var k = Math.max(0, Math.min(3, 4 - openerPB));
    return (isBB ? [0.06, 0.08, 0.10, 0.13] : [0.05, 0.07, 0.10, 0.12])[k] * extraTight(openerPB, 0.9);
  }
  // calling a first-in jam (by jammer players-behind), chip-EV approx. %, at ~10bb; tighter deeper
  function callJamPct(jamPB, effBB, isBB) {
    var k = Math.max(0, Math.min(3, 4 - jamPB));
    var v = (isBB ? [0.17, 0.21, 0.27, 0.38] : [0.10, 0.12, 0.15, 0.20])[k] * extraTight(jamPB, 0.9);
    if (effBB > 10) v *= Math.max(0.45, 1 - (effBB - 10) * 0.04);
    else v *= 1 + (10 - effBB) * 0.08;
    return Math.min(0.95, v);
  }

  /* ---- equity helpers */
  function eqVsClassWeights(cls, w169) {
    var s = 0, tw = 0, row = cls * 169;
    for (var j = 0; j < 169; j++) {
      var w = w169[j];
      if (w <= 0) continue;
      var cw = C.CLASS_COMBOS[j] * w;
      if (j === cls) cw *= C.CLASS_PAIR[j] ? 1 / 6 : C.CLASS_SUITED[j] ? 0.5 : 0.5; // card removal
      s += cw * M[row + j]; tw += cw;
    }
    return tw > 0 ? s / tw : EQ1[cls];
  }
  /* class weights (avg over combos) from combo weights, honouring dead cards */
  function classWeights(w1326, dead) {
    var out = new Float32Array(169), cnt = new Float32Array(169);
    for (var k = 0; k < C.NCOMBO; k++) {
      if (dead && (dead[C.COMBO_A[k]] || dead[C.COMBO_B[k]])) continue;
      var c = C.COMBO_CLASS[k];
      out[c] += w1326 ? w1326[k] : 1; cnt[c] += 1;
    }
    for (var j = 0; j < 169; j++) out[j] = cnt[j] > 0 ? out[j] / C.CLASS_COMBOS[j] : 0;
    return out;
  }
  /* keep only the strongest `frac` of a weighted range (by playability order) */
  function topOf(w169, frac, useHU) {
    var order = (useHU ? HU : PLAY).order, tot = 0, j;
    for (j = 0; j < 169; j++) tot += w169[j] * C.CLASS_COMBOS[j];
    var target = tot * frac, cum = 0, out = new Float32Array(169);
    for (var k = 0; k < 169; k++) {
      var c = order[k], m = w169[c] * C.CLASS_COMBOS[c];
      if (m <= 0) continue;
      if (cum >= target) break;
      var take = Math.min(1, (target - cum) / m);
      out[c] = w169[c] * take; cum += m * take;
    }
    return out;
  }
  function uniform169() { var u = new Float32Array(169); u.fill(1); return u; }
  /* equity vs n opponents with given (class) ranges: HU equities combined via the eq1->eq3 multiway curve */
  function multiwayEq(cls, ranges) {
    var n = ranges.length;
    if (n === 0) return 1;
    if (n === 1) return eqVsClassWeights(cls, ranges[0]);
    var ratio = 1;
    for (var r = 0; r < n; r++) ratio *= eqVsClassWeights(cls, ranges[r]) / EQ1[cls];
    ratio = Math.pow(ratio, 1 / n);
    var e3 = EQ3[cls], e1 = EQ1[cls];
    var base = n === 2 ? Math.sqrt(e1 * e3) * 1.02 : n === 3 ? e3 : e3 * 0.78;
    return Math.max(0.005, Math.min(0.99, base * Math.pow(ratio, n * 0.8)));
  }

  /* crude "beginner" hand score: likes aces, faces, suited and pairs regardless of position. 0..1 */
  function beginnerLooks(cls) {
    var hi = C.CLASS_HI[cls], lo = C.CLASS_LO[cls], s = 0;
    if (C.CLASS_PAIR[cls]) s = 0.55 + hi * 0.035;
    else {
      s = (hi + lo) / 24 * 0.5;
      if (hi === 12) s += 0.22;
      if (lo >= 9) s += 0.12;
      if (C.CLASS_SUITED[cls]) s += 0.12;
      if (hi - lo === 1) s += 0.06;
    }
    return Math.min(1, s);
  }

  var looksScore = new Float32Array(169);
  for (i = 0; i < 169; i++) looksScore[i] = beginnerLooks(i) + 0.15 * (EQ1[i] - mean1) / sd1;
  var LOOKS = percentileFrom(looksScore);

  P.Ranges = {
    looksPercentile: LOOKS.pct, LOOKS: LOOKS,
    M: M, EQ1: EQ1, EQ3: EQ3, HU: HU, PLAY: PLAY,
    classPercentile: PLAY.pct, huPercentile: HU.pct,
    jamPct: jamPct, openPct: openPct, defendPct: defendPct, threeBetPct: threeBetPct, callJamPct: callJamPct,
    eqVsClassWeights: eqVsClassWeights, classWeights: classWeights, topOf: topOf, uniform169: uniform169,
    multiwayEq: multiwayEq, beginnerLooks: beginnerLooks
  };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
