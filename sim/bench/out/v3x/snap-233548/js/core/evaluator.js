/* Fast 5-7 card hand evaluator. Returns an integer score; higher is better.
   score = category<<20 | r1<<16 | r2<<12 | r3<<8 | r4<<4 | r5
   categories: 0 high, 1 pair, 2 two pair, 3 trips, 4 straight, 5 flush, 6 full house, 7 quads, 8 straight flush */
(function evaluatorModule(P) {
  'use strict';
  // source kept for the browser's solve worker (js/ai/compute.js builds it from these module functions)
  if (!Object.prototype.hasOwnProperty.call(P, 'SRC')) P.SRC = {};
  P.SRC.evaluator = evaluatorModule;
  var STRAIGHT_HIGH = new Int8Array(8192);
  for (var m = 0; m < 8192; m++) {
    var h = -1;
    for (var top = 12; top >= 4; top--) {
      var mk = 0x1f << (top - 4);
      if ((m & mk) === mk) { h = top; break; }
    }
    if (h < 0 && (m & 0x100f) === 0x100f) h = 3; // wheel A-5
    STRAIGHT_HIGH[m] = h;
  }
  var POPCNT = new Uint8Array(8192);
  for (m = 1; m < 8192; m++) POPCNT[m] = POPCNT[m >> 1] + (m & 1);

  var cnt = new Int8Array(13);
  var sm = new Int32Array(4);
  var sc = new Int8Array(4);

  /* pack top k ranks of mask, starting at shift position (16, 12, ...) */
  function packTop(mask, k, shift) {
    var out = 0;
    for (var r = 12; r >= 0 && k > 0; r--) {
      if (mask & (1 << r)) { out |= r << shift; shift -= 4; k--; }
    }
    return out;
  }

  function evaluate(cards, n) {
    if (n === undefined) n = cards.length;
    cnt.fill(0); sm[0] = sm[1] = sm[2] = sm[3] = 0; sc[0] = sc[1] = sc[2] = sc[3] = 0;
    var rankMask = 0, i, c, r, s;
    for (i = 0; i < n; i++) {
      c = cards[i]; r = c >> 2; s = c & 3;
      cnt[r]++; rankMask |= 1 << r; sm[s] |= 1 << r; sc[s]++;
    }
    var flushSuit = -1;
    for (s = 0; s < 4; s++) if (sc[s] >= 5) flushSuit = s;
    if (flushSuit >= 0) {
      var sh = STRAIGHT_HIGH[sm[flushSuit]];
      if (sh >= 0) return (8 << 20) | (sh << 16);
    }
    var quad = -1, t1 = -1, t2 = -1, p1 = -1, p2 = -1;
    for (r = 12; r >= 0; r--) {
      c = cnt[r];
      if (c === 4) quad = r;
      else if (c === 3) { if (t1 < 0) t1 = r; else if (t2 < 0) t2 = r; }
      else if (c === 2) { if (p1 < 0) p1 = r; else if (p2 < 0) p2 = r; }
    }
    if (quad >= 0) return (7 << 20) | (quad << 16) | packTop(rankMask & ~(1 << quad), 1, 12);
    if (t1 >= 0 && (t2 >= 0 || p1 >= 0)) {
      var pr = t2 > p1 ? t2 : p1;
      return (6 << 20) | (t1 << 16) | (pr << 12);
    }
    if (flushSuit >= 0) return (5 << 20) | packTop(sm[flushSuit], 5, 16);
    var st = STRAIGHT_HIGH[rankMask];
    if (st >= 0) return (4 << 20) | (st << 16);
    if (t1 >= 0) return (3 << 20) | (t1 << 16) | packTop(rankMask & ~(1 << t1), 2, 12);
    if (p1 >= 0 && p2 >= 0) return (2 << 20) | (p1 << 16) | (p2 << 12) | packTop(rankMask & ~(1 << p1) & ~(1 << p2), 1, 8);
    if (p1 >= 0) return (1 << 20) | (p1 << 16) | packTop(rankMask & ~(1 << p1), 3, 12);
    return packTop(rankMask, 5, 16);
  }

  var CAT_NAMES = ['High Card', 'Pair', 'Two Pair', 'Three of a Kind', 'Straight', 'Flush', 'Full House', 'Four of a Kind', 'Straight Flush'];
  function category(score) { return score >> 20; }
  function rankAt(score, i) { return (score >> (16 - 4 * i)) & 15; }

  function describe(score) {
    var C = P.Cards, cat = score >> 20, r1 = rankAt(score, 0), r2 = rankAt(score, 1);
    switch (cat) {
      case 8: return r1 === 12 ? 'Royal Flush' : 'Straight Flush, ' + C.RANK_NAMES[r1] + ' high';
      case 7: return 'Four ' + C.RANK_PLURAL[r1];
      case 6: return 'Full House, ' + C.RANK_PLURAL[r1] + ' full of ' + C.RANK_PLURAL[r2];
      case 5: return 'Flush, ' + C.RANK_NAMES[r1] + ' high';
      case 4: return 'Straight, ' + C.RANK_NAMES[r1] + ' high';
      case 3: return 'Three ' + C.RANK_PLURAL[r1];
      case 2: return 'Two Pair, ' + C.RANK_PLURAL[r1] + ' and ' + C.RANK_PLURAL[r2];
      case 1: return 'Pair of ' + C.RANK_PLURAL[r1];
      default: return C.RANK_NAMES[r1] + ' High';
    }
  }

  /* indices (into cards) of best 5-card hand, for highlighting */
  function best5(cards) {
    var n = cards.length, best = -1, bestIdx = null, tmp = [0, 0, 0, 0, 0];
    if (n <= 5) return cards.map(function (_, i) { return i; });
    for (var a = 0; a < n; a++) for (var b = a + 1; b < n; b++) for (var c = b + 1; c < n; c++)
      for (var d = c + 1; d < n; d++) for (var e = d + 1; e < n; e++) {
        tmp[0] = cards[a]; tmp[1] = cards[b]; tmp[2] = cards[c]; tmp[3] = cards[d]; tmp[4] = cards[e];
        var s = evaluate(tmp, 5);
        if (s > best) { best = s; bestIdx = [a, b, c, d, e]; }
      }
    return bestIdx;
  }

  P.Eval = {
    evaluate: evaluate, describe: describe, category: category, rankAt: rankAt, best5: best5,
    CAT_NAMES: CAT_NAMES, STRAIGHT_HIGH: STRAIGHT_HIGH, POPCNT: POPCNT
  };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
