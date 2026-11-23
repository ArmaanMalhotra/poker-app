/* Equity estimation, board texture, per-combo strength tables, draw detection. */
(function equityModule(P) {
  'use strict';
  // source kept for the browser's solve worker (js/ai/compute.js builds it from these module functions)
  if (!Object.prototype.hasOwnProperty.call(P, 'SRC')) P.SRC = {};
  P.SRC.equity = equityModule;
  var C = P.Cards, E = P.Eval;
  var NC = C.NCOMBO, CA = C.COMBO_A, CB = C.COMBO_B;

  /* ---------- board texture ---------- */
  function texture(board) {
    var n = board.length, suitCnt = [0, 0, 0, 0], rankCnt = new Array(13).fill(0), mask = 0, hi = 0;
    for (var i = 0; i < n; i++) {
      var r = board[i] >> 2; suitCnt[board[i] & 3]++; rankCnt[r]++; mask |= 1 << r; if (r > hi) hi = r;
    }
    var maxSuit = Math.max.apply(null, suitCnt);
    var paired = false, trips = false;
    for (r = 0; r < 13; r++) { if (rankCnt[r] >= 2) paired = true; if (rankCnt[r] >= 3) trips = true; }
    // connectedness: max number of board ranks within any 5-rank window
    var conn = 0;
    var m2 = mask | ((mask >> 12) & 1); // ace low
    var ext = (mask << 1) | ((mask >> 12) & 1);
    for (var lo = 0; lo <= 9; lo++) {
      var w = (ext >> lo) & 0x1f;
      var c = E.POPCNT[w];
      if (c > conn) conn = c;
    }
    var straightPossible = conn >= 3;
    var fourStraight = conn >= 4;
    var wet = 0;
    if (maxSuit >= 2) wet += n === 3 ? 0.3 : 0.2;
    if (maxSuit >= 3) wet += 0.4;
    if (conn >= 3) wet += 0.35;
    else if (conn === 2) wet += 0.12;
    if (paired) wet -= 0.1;
    if (hi >= 10 && conn < 3 && maxSuit < 3) wet -= 0.05;
    return {
      n: n, maxSuit: maxSuit, monotone: n >= 3 && maxSuit >= 3, flushPossible: maxSuit >= 3, fourFlush: maxSuit >= 4,
      paired: paired, trips: trips, conn: conn, straightPossible: straightPossible, fourStraight: fourStraight,
      highRank: hi, wetness: P.clamp(wet, 0, 1), dry: wet < 0.25
    };
  }

  /* ---------- draws for a specific hole on a board ---------- */
  function draws(hole, board) {
    var res = { flushDraw: false, nutFlushDraw: false, oesd: false, gutshot: false, outs: 0, backdoorFlush: false, overcards: 0 };
    if (board.length >= 5 || board.length < 3) return res;
    var all = hole.concat(board), suitCnt = [0, 0, 0, 0], boardSuit = [0, 0, 0, 0];
    var mask = 0, bmask = 0, i;
    for (i = 0; i < all.length; i++) { suitCnt[all[i] & 3]++; mask |= 1 << (all[i] >> 2); }
    for (i = 0; i < board.length; i++) { boardSuit[board[i] & 3]++; bmask |= 1 << (board[i] >> 2); }
    var made = E.evaluate(all, all.length) >> 20;
    for (var s = 0; s < 4; s++) {
      var holeIn = ((hole[0] & 3) === s ? 1 : 0) + ((hole[1] & 3) === s ? 1 : 0);
      if (suitCnt[s] === 4 && holeIn > 0 && made < 5) {
        res.flushDraw = true;
        // nut draw: we hold the highest missing card of that suit
        var highestMissing = -1;
        for (var r = 12; r >= 0; r--) {
          var onBoard = false;
          for (i = 0; i < board.length; i++) if (board[i] === r * 4 + s) onBoard = true;
          if (!onBoard) { highestMissing = r; break; }
        }
        if ((hole[0] === highestMissing * 4 + s) || (hole[1] === highestMissing * 4 + s)) res.nutFlushDraw = true;
      }
      if (suitCnt[s] === 3 && holeIn > 0 && board.length === 3) res.backdoorFlush = true;
    }
    if (made < 4) {
      var outsRanks = 0;
      if (E.STRAIGHT_HIGH[mask] < 0) {
        for (var rr = 0; rr < 13; rr++) {
          if (mask & (1 << rr)) continue;
          if (E.STRAIGHT_HIGH[mask | (1 << rr)] >= 0 && E.STRAIGHT_HIGH[bmask | (1 << rr)] < 0) outsRanks++;
        }
      }
      if (outsRanks >= 2) res.oesd = true; else if (outsRanks === 1) res.gutshot = true;
    }
    var bHi = 0;
    for (i = 0; i < board.length; i++) bHi = Math.max(bHi, board[i] >> 2);
    res.overcards = ((hole[0] >> 2) > bHi ? 1 : 0) + ((hole[1] >> 2) > bHi ? 1 : 0);
    var outs = 0;
    if (res.flushDraw) outs += 9;
    if (res.oesd) outs += res.flushDraw ? 6 : 8;
    else if (res.gutshot) outs += res.flushDraw ? 3 : 4;
    if (made === 0 && res.overcards) outs += res.overcards * 3;
    res.outs = outs;
    return res;
  }

  /* ---------- per-combo strength on a board (vs uniform random), with draw bonus. Cached by board. ---------- */
  var strengthCache = { key: '', made: null, str: null };
  function comboStrengths(board) {
    var key = board.join(',');
    if (strengthCache.key === key) return strengthCache;
    var made = new Float32Array(NC), str = new Float32Array(NC), scores = new Int32Array(NC);
    var dead = new Uint8Array(52), i;
    for (i = 0; i < board.length; i++) dead[board[i]] = 1;
    if (board.length === 0) {
      var rank = P.Ranges ? P.Ranges.classPercentile : null;
      for (i = 0; i < NC; i++) { var p = rank ? 1 - rank[C.COMBO_CLASS[i]] : 0.5; made[i] = p; str[i] = p; }
      var ord0 = []; for (i = 0; i < NC; i++) ord0.push(i);
      ord0.sort(function (a, b) { return str[a] - str[b]; });
      strengthCache = { key: key, made: made, str: str, order: ord0 };
      return strengthCache;
    }
    var buf = board.slice(), nb = board.length, valid = [];
    buf.push(0, 0);
    for (i = 0; i < NC; i++) {
      if (dead[CA[i]] || dead[CB[i]]) { scores[i] = -1; continue; }
      buf[nb] = CA[i]; buf[nb + 1] = CB[i];
      scores[i] = E.evaluate(buf, nb + 2);
      valid.push(i);
    }
    valid.sort(function (a, b) { return scores[a] - scores[b]; });
    var nv = valid.length, j = 0;
    while (j < nv) { // ties get average percentile
      var k = j;
      while (k + 1 < nv && scores[valid[k + 1]] === scores[valid[j]]) k++;
      var pct = ((j + k) / 2 + 0.5) / nv;
      for (var q = j; q <= k; q++) made[valid[q]] = pct;
      j = k + 1;
    }
    for (i = 0; i < valid.length; i++) {
      var ci = valid[i], m = made[ci], s = m;
      if (nb < 5) {
        var d = draws([CA[ci], CB[ci]], board);
        var bonus = 0;
        if (d.flushDraw) bonus += nb === 3 ? 0.42 : 0.3;
        if (d.oesd) bonus += nb === 3 ? 0.34 : 0.24;
        else if (d.gutshot) bonus += nb === 3 ? 0.15 : 0.1;
        if (d.backdoorFlush) bonus += 0.04;
        if (bonus > 0.6) bonus = 0.6;
        s = m + (1 - m) * bonus;
        if (bonus > 0 && s < 0.55 + bonus * 0.4) s = Math.max(s, 0.5 + bonus * 0.5);
      }
      str[ci] = s;
    }
    var order = valid.slice().sort(function (a, b) { return str[a] - str[b]; });
    strengthCache = { key: key, made: made, str: str, scores: scores, order: order };
    return strengthCache;
  }

  /* ---------- Monte Carlo equity vs per-opponent combo weights ----------
     opts: { hole, board, opps: [Float32Array(1326) | null], trials, rng, strength (Float32Array) }
     returns { eq, n, myScore[], oppScore[], oppStr[], nOpp } so callers can condition on opponent strength. */
  var cumBuf = [];
  function monteCarlo(hole, board, opps, trials, rng, strength) {
    var nOpp = opps.length;
    var dead = new Uint8Array(52), i, j;
    dead[hole[0]] = 1; dead[hole[1]] = 1;
    for (i = 0; i < board.length; i++) dead[board[i]] = 1;
    // cumulative weights per opponent over valid combos
    var cums = [], idxs = [], tots = [];
    for (j = 0; j < nOpp; j++) {
      var w = opps[j];
      var cum = new Float64Array(NC), idx = new Int16Array(NC), m = 0, tot = 0;
      for (i = 0; i < NC; i++) {
        if (dead[CA[i]] || dead[CB[i]]) continue;
        var wi = w ? w[i] : 1;
        if (wi <= 0) continue;
        tot += wi; cum[m] = tot; idx[m] = i; m++;
      }
      if (m === 0) { // degenerate range: fall back to uniform
        for (i = 0; i < NC; i++) { if (dead[CA[i]] || dead[CB[i]]) continue; tot += 1; cum[m] = tot; idx[m] = i; m++; }
      }
      cums.push({ cum: cum, idx: idx, m: m, tot: tot });
    }
    var deck = [];
    for (i = 0; i < 52; i++) if (!dead[i]) deck.push(i);
    var need = 5 - board.length;
    var my = [hole[0], hole[1]].concat(board), opp = new Array(nOpp);
    for (j = 0; j < nOpp; j++) opp[j] = [0, 0].concat(board);
    var nb = board.length;
    var myScore = new Int32Array(trials), oppScore = new Int32Array(trials * nOpp), oppStr = new Float32Array(trials * nOpp);
    var used = new Uint8Array(52), usedList = [];
    var win = 0, t;
    for (t = 0; t < trials; t++) {
      for (i = 0; i < usedList.length; i++) used[usedList[i]] = 0;
      usedList.length = 0;
      for (j = 0; j < nOpp; j++) {
        var cc = cums[j], ci = -1;
        for (var tries = 0; tries < 12; tries++) {
          var u = rng.next() * cc.tot, lo = 0, hi = cc.m - 1;
          while (lo < hi) { var mid = (lo + hi) >> 1; if (cc.cum[mid] < u) lo = mid + 1; else hi = mid; }
          var cand = cc.idx[lo];
          if (!used[CA[cand]] && !used[CB[cand]]) { ci = cand; break; }
        }
        var a, b;
        if (ci < 0) { // fallback random
          do { a = deck[rng.int(deck.length)]; } while (used[a]);
          used[a] = 1; usedList.push(a);
          do { b = deck[rng.int(deck.length)]; } while (used[b]);
          used[b] = 1; usedList.push(b);
          ci = C.comboIndex(a, b);
        } else { a = CA[ci]; b = CB[ci]; used[a] = 1; used[b] = 1; usedList.push(a, b); }
        opp[j][0] = a; opp[j][1] = b;
        oppStr[t * nOpp + j] = strength ? strength[ci] : 0;
      }
      for (var k = 0; k < need; k++) {
        var c;
        do { c = deck[rng.int(deck.length)]; } while (used[c]);
        used[c] = 1; usedList.push(c);
        my[2 + nb + k] = c;
        for (j = 0; j < nOpp; j++) opp[j][2 + nb + k] = c;
      }
      var ms = E.evaluate(my, 7);
      myScore[t] = ms;
      var best = -1, ties = 0;
      for (j = 0; j < nOpp; j++) {
        var os = E.evaluate(opp[j], 7);
        oppScore[t * nOpp + j] = os;
        if (os > best) { best = os; ties = 1; } else if (os === best) ties++;
      }
      if (ms > best) win += 1; else if (ms === best) win += 1 / (ties + 1);
    }
    return { eq: win / trials, n: trials, nOpp: nOpp, myScore: myScore, oppScore: oppScore, oppStr: oppStr };
  }

  /* equity vs only the opponents whose (pre-sampled) strength >= threshold T[j]; trials where nobody qualifies are skipped */
  function conditionalEq(res, T) {
    var n = res.n, k = res.nOpp, win = 0, cnt = 0;
    for (var t = 0; t < n; t++) {
      var best = -1, ties = 0, any = false;
      for (var j = 0; j < k; j++) {
        if (res.oppStr[t * k + j] < T[j]) continue;
        any = true;
        var os = res.oppScore[t * k + j];
        if (os > best) { best = os; ties = 1; } else if (os === best) ties++;
      }
      if (!any) continue;
      cnt++;
      var ms = res.myScore[t];
      if (ms > best) win += 1; else if (ms === best) win += 1 / (ties + 1);
    }
    return cnt > 0 ? win / cnt : res.eq * 0.5;
  }

  /* weighted fraction of a range (combo weights) with strength below T (given dead cards) */
  function massBelow(w, strength, T, dead) {
    var below = 0, tot = 0;
    for (var i = 0; i < NC; i++) {
      if (dead[CA[i]] || dead[CB[i]]) continue;
      var wi = w ? w[i] : 1;
      if (wi <= 0) continue;
      tot += wi;
      if (strength[i] < T) below += wi;
    }
    return tot > 0 ? below / tot : T;
  }
  /* strength value at weighted quantile qq of range w (null = uniform), skipping dead cards */
  function quantile(w, S, qq, dead) {
    var order = S.order, str = S.str, tot = 0, i, c;
    for (i = 0; i < order.length; i++) { c = order[i]; if (dead && (dead[CA[c]] || dead[CB[c]])) continue; tot += w ? w[c] : 1; }
    if (tot <= 0) return qq;
    var target = tot * qq, cum = 0;
    for (i = 0; i < order.length; i++) {
      c = order[i]; if (dead && (dead[CA[c]] || dead[CB[c]])) continue;
      cum += w ? w[c] : 1;
      if (cum >= target) return str[c];
    }
    return 1;
  }
  /* average strength of range */
  function rangeStrength(w, strength, dead) {
    var s = 0, tot = 0;
    for (var i = 0; i < NC; i++) {
      if (dead[CA[i]] || dead[CB[i]]) continue;
      var wi = w ? w[i] : 1;
      if (wi <= 0) continue;
      tot += wi; s += wi * strength[i];
    }
    return tot > 0 ? s / tot : 0.5;
  }

  /* ---------- simple exact-ish equity for showing all-in odds: specific hands ---------- */
  function handsEquity(holes, board, trials, rng) {
    var n = holes.length, wins = new Float64Array(n), dead = new Uint8Array(52), i, j;
    for (i = 0; i < n; i++) { dead[holes[i][0]] = 1; dead[holes[i][1]] = 1; }
    for (i = 0; i < board.length; i++) dead[board[i]] = 1;
    var deck = [];
    for (i = 0; i < 52; i++) if (!dead[i]) deck.push(i);
    var need = 5 - board.length;
    if (need === 0) trials = 1;
    var hands = holes.map(function (h) { return [h[0], h[1]].concat(board); });
    var sc = new Array(n);
    for (var t = 0; t < trials; t++) {
      // partial shuffle
      for (var k = 0; k < need; k++) {
        var r = k + rng.int(deck.length - k);
        var tmp = deck[k]; deck[k] = deck[r]; deck[r] = tmp;
        for (j = 0; j < n; j++) hands[j][2 + board.length + k] = deck[k];
      }
      var best = -1, ties = 0;
      for (j = 0; j < n; j++) { sc[j] = E.evaluate(hands[j], 7); if (sc[j] > best) { best = sc[j]; ties = 1; } else if (sc[j] === best) ties++; }
      for (j = 0; j < n; j++) if (sc[j] === best) wins[j] += 1 / ties;
    }
    var out = [];
    for (j = 0; j < n; j++) out.push(wins[j] / trials);
    return out;
  }

  P.Equity = {
    texture: texture, draws: draws, comboStrengths: comboStrengths, monteCarlo: monteCarlo,
    conditionalEq: conditionalEq, massBelow: massBelow, quantile: quantile, rangeStrength: rangeStrength, handsEquity: handsEquity
  };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
