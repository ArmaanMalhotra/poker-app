/* Opponent modelling.
   - Stats: objective HUD-style counters for every seat (incl. the human), shrunk toward population priors.
   - RangeTracker: Poki-style per-hand combo weight tables, updated after every action using the actor's stats.
   - perceivedRange(): how a given bot *sees* an opponent's range, degraded by its range-reading skill. */
(function (P) {
  'use strict';
  var C = P.Cards, R = P.Ranges, Eq = P.Equity, NC = C.NCOMBO;

  var PRIOR = {
    vpip: 0.30, pfr: 0.17, threeBet: 0.07, foldTo3b: 0.55, limp: 0.10, cbet: 0.60, foldToCbet: 0.45,
    afq: 0.38, foldVsBet: 0.42, wtsd: 0.30, wsd: 0.50, callJam: 0.22, riverBluff: 0.30, jamFirst: 0.10
  };
  var K = 22; // shrinkage strength (pseudo-observations)

  function blankStats() {
    return {
      hands: 0, vpip: 0, pfr: 0, threeBetOpp: 0, threeBet: 0, foldTo3bOpp: 0, foldTo3b: 0, limpOpp: 0, limp: 0,
      cbetOpp: 0, cbet: 0, foldToCbetOpp: 0, foldToCbet: 0, agg: 0, pass: 0, folds: 0, facedBet: 0, foldVsBet: 0,
      sawFlop: 0, wtsd: 0, wsd: 0, jamFaced: 0, callJam: 0, riverBetsShown: 0, riverBluffs: 0, recentBluffHand: -999,
      netWon: 0
    };
  }

  /* one entry per seat; n = table size (default 5) */
  function Stats(n) { this.s = []; for (var i = 0; i < (n || 5); i++) this.s.push(blankStats()); }
  Stats.prototype.get = function (seat, key, weight) {
    var st = this.s[seat], pr = PRIOR[key], x, n;
    switch (key) {
      case 'vpip': x = st.vpip; n = st.hands; break;
      case 'pfr': x = st.pfr; n = st.hands; break;
      case 'threeBet': x = st.threeBet; n = st.threeBetOpp; break;
      case 'foldTo3b': x = st.foldTo3b; n = st.foldTo3bOpp; break;
      case 'limp': x = st.limp; n = st.limpOpp; break;
      case 'cbet': x = st.cbet; n = st.cbetOpp; break;
      case 'foldToCbet': x = st.foldToCbet; n = st.foldToCbetOpp; break;
      case 'afq': x = st.agg; n = st.agg + st.pass + st.folds; break;
      case 'foldVsBet': x = st.foldVsBet; n = st.facedBet; break;
      case 'wtsd': x = st.wtsd; n = st.sawFlop; break;
      case 'wsd': x = st.wsd; n = st.wtsd; break;
      case 'callJam': x = st.callJam; n = st.jamFaced; break;
      case 'riverBluff': x = st.riverBluffs; n = st.riverBetsShown; break;
      default: return pr;
    }
    var w = weight === undefined ? 1 : weight;
    var est = (x + K * pr) / (n + K);
    return pr + (est - pr) * w;
  };
  Stats.prototype.sample = function (seat) { return this.s[seat].hands; };

  /* update counters from a finished hand */
  Stats.prototype.recordHand = function (state) {
    var h = state.hand, acts = h.actions, seen = {}, i, a;
    var pfa = -1, firstRaiser = -1, flopBetBy = -1, flopFirstBetDone = false, jamPending = false;
    var preVol = {}, prePfr = {}, faced3b = {};
    var N = h.p.length;
    while (this.s.length < N) this.s.push(blankStats());
    for (i = 0; i < N; i++) if (h.p[i].inHand) { this.s[i].hands++; seen[i] = true; }
    var raisesPre = 0;
    var sawFlop = {};
    for (var k = 0; k < acts.length; k++) {
      a = acts[k];
      if (a.seat < 0 || a.type === 'sb' || a.type === 'bb' || a.type === 'ante' || a.type === 'return') {
        if (a.type === 'deal' && a.street === 1) {
          for (i = 0; i < N; i++) if (h.p[i].inHand && !foldedBefore(h, i, k)) sawFlop[i] = true;
        }
        if (a.type === 'deal') jamPending = false;
        continue;
      }
      var st = this.s[a.seat], agg = a.type === 'bet' || a.type === 'raise';
      if (jamPending && a.facing > 0) {
        st.jamFaced++;
        if (a.type !== 'fold') st.callJam++;
      }
      if (a.street === 0) {
        if (a.raiseNum === 0 && !preVol[a.seat] && !prePfr[a.seat]) {
          st.limpOpp++;
          if (a.type === 'call') st.limp++;
        }
        if (a.raiseNum === 1 && a.seat !== firstRaiser && !faced3b[a.seat]) {
          st.threeBetOpp++; faced3b[a.seat] = true;
          if (agg) st.threeBet++;
        }
        if (a.raiseNum === 2 && a.seat === firstRaiser) {
          st.foldTo3bOpp++;
          if (a.type === 'fold') st.foldTo3b++;
        }
        if (a.type === 'call' || agg) preVol[a.seat] = true;
        if (agg) { prePfr[a.seat] = true; if (firstRaiser < 0) firstRaiser = a.seat; pfa = a.seat; raisesPre++; }
      } else {
        if (a.street === 1 && a.seat === pfa && !flopFirstBetDone && a.facing === 0) {
          st.cbetOpp++;
          if (agg) { st.cbet++; flopBetBy = a.seat; }
        }
        if (a.street === 1 && flopBetBy >= 0 && a.seat !== flopBetBy && a.raiseNum === 1 && !flopFirstBetDone) {
          st.foldToCbetOpp++;
          if (a.type === 'fold') st.foldToCbet++;
        }
        if (agg) st.agg++;
        else if (a.type === 'call') st.pass++;
        else if (a.type === 'fold') st.folds++;
        if (a.facing > 0) { st.facedBet++; if (a.type === 'fold') st.foldVsBet++; }
        if (a.street === 1 && agg && a.seat !== pfa) flopFirstBetDone = true;
        if (a.street === 1 && agg && a.seat === pfa && a.raiseNum > 0) flopFirstBetDone = true;
      }
      if (agg && a.allIn) jamPending = true;
    }
    for (i in preVol) this.s[i].vpip++;
    for (i in prePfr) this.s[i].pfr++;
    for (i in sawFlop) this.s[i].sawFlop++;
    var res = h.result;
    if (res && !res.uncontested) {
      var winners = {};
      res.winners.forEach(function (w) { winners[w.seat] = true; });
      var self = this;
      res.shown.forEach(function (s) {
        if (sawFlop[s]) { self.s[s].wtsd++; if (winners[s]) self.s[s].wsd++; }
      });
      // river bluffs shown down
      var riverAgg = {};
      for (k = 0; k < acts.length; k++) if (acts[k].street === 3 && (acts[k].type === 'bet' || acts[k].type === 'raise')) riverAgg[acts[k].seat] = true;
      if (h.board.length === 5) {
        var strs = Eq.comboStrengths(h.board);
        res.shown.forEach(function (s) {
          if (!riverAgg[s]) return;
          var ci = C.comboIndex(h.holes[s][0], h.holes[s][1]);
          self.s[s].riverBetsShown++;
          if (strs.made[ci] < 0.45) { self.s[s].riverBluffs++; self.s[s].recentBluffHand = state.handNo; }
        });
      }
    }
    if (res) for (i = 0; i < N; i++) this.s[i].netWon += res.net[i] || 0;
  };
  function foldedBefore(h, seat, idx) {
    for (var k = 0; k < idx; k++) if (h.actions[k].seat === seat && h.actions[k].type === 'fold') return true;
    return false;
  }
  Stats.prototype.toJSON = function () { return this.s; };
  /* old saves hold a 5-entry array; pad to n seats if needed */
  Stats.fromJSON = function (arr, n) { var st = new Stats(n); if (arr) { st.s = arr; while (st.s.length < (n || 0)) st.s.push(blankStats()); } return st; };

  /* ---------------- per-hand range tracker ---------------- */
  function ramp(q, thr, width, floor) {
    if (q <= thr) return 1;
    var v = 1 - (q - thr) / width;
    return v < floor ? floor : v;
  }
  function sig(x) { return 1 / (1 + Math.exp(-x)); }

  var POSF = { 4: 0.78, 3: 0.95, 2: 1.35, 1: 1.1, 0: 1.0 };
  /* bigger tables: each player behind beyond 4 (6-10 handed early seats) tightens the expected range by x0.85 */
  function posF(pb) { return pb > 4 ? POSF[4] * Math.pow(0.85, pb - 4) : POSF[Math.max(0, pb)] || 1; }

  function RangeTracker(state, stats) {
    this.stats = stats;
    var N = state.seats ? state.seats.length : 5, i;
    if (this.w && this.w.length === N) for (i = 0; i < N; i++) this.w[i].fill(1); // new hand: reuse the tables
    else { this.w = []; for (i = 0; i < N; i++) { var a = new Float32Array(NC); a.fill(1); this.w.push(a); } }
    this.handId = state.hand ? state.hand.id : -1;
    this.processed = 0;
  }
  /* catch up with all actions recorded so far in state.hand (idempotent) */
  RangeTracker.prototype.sync = function (state) {
    var h = state.hand;
    if (!h) return;
    if (h.id !== this.handId) { RangeTracker.call(this, state, this.stats); }
    var acts = h.actions;
    while (this.processed < acts.length) { this.observe(state, acts[this.processed], this.processed); this.processed++; }
  };
  RangeTracker.prototype.observe = function (state, a, idx) {
    if (a.seat < 0 || a.type === 'sb' || a.type === 'bb' || a.type === 'ante' || a.type === 'return' || a.type === 'fold') return;
    var h = state.hand, seat = a.seat, w = this.w[seat], st = this.stats, bb = state.bb;
    var agg = a.type === 'bet' || a.type === 'raise';
    var k, q;
    if (a.street === 0) {
      var v = st.get(seat, 'vpip'), r = st.get(seat, 'pfr'), t = st.get(seat, 'threeBet');
      var pb = playersBehindAt(h, seat, idx);
      var pf = posF(pb);
      var isBB = seat === h.bbSeat;
      var stackBB = (h.startStacks[seat]) / bb;
      var pct = R.classPercentile;
      for (k = 0; k < NC; k++) {
        q = pct[C.COMBO_CLASS[k]];
        var m = 1;
        if (agg) {
          if (a.raiseNum === 0) {
            var thr = Math.min(0.9, Math.max(0.03, r * pf * 1.05));
            if (a.allIn && stackBB <= 25) {
              thr = Math.max(thr * 0.8, R.jamPct(Math.max(1, pb), stackBB) * Math.max(0.6, Math.min(2.2, Math.sqrt(r / 0.17))));
              m = ramp(R.huPercentile[C.COMBO_CLASS[k]], thr, 0.04, 0.01);
            } else m = ramp(q, thr, 0.06, 0.015);
          } else if (a.raiseNum === 1) {
            var t3 = Math.min(0.45, Math.max(0.025, t * pf * 1.1));
            if (a.allIn && stackBB <= 25) t3 = Math.max(t3, Math.min(0.5, 0.06 + r * 0.6));
            var cls = C.COMBO_CLASS[k];
            var bluffy = (C.CLASS_SUITED[cls] && (C.CLASS_HI[cls] === 12 || C.CLASS_HI[cls] - C.CLASS_LO[cls] === 1) && q < 0.5) ? 0.18 : 0.015;
            m = Math.max(ramp(q, t3, 0.035, 0.0), t > 0.08 ? bluffy : bluffy * 0.4);
          } else {
            m = ramp(q, a.allIn ? 0.1 : 0.05, 0.03, 0.01);
          }
        } else if (a.type === 'call') {
          if (a.raiseNum === 0) { // limp
            var lt = Math.min(0.95, Math.max(0.05, v * pf));
            m = (q < r * 0.45 ? 0.3 : 1) * ramp(q, lt, 0.1, 0.02);
          } else if (a.raiseNum === 1) {
            var ct = Math.min(0.85, Math.max(0.05, v * 0.6 * pf * (isBB ? 1.5 : 1)));
            if (lastAggAllIn(h, idx)) ct = Math.min(0.9, Math.max(0.04, st.get(seat, 'callJam') * 0.9));
            m = (q < t * 0.4 ? 0.4 : 1) * ramp(q, ct, 0.08, 0.01);
          } else {
            m = ramp(q, lastAggAllIn(h, idx) ? Math.max(0.06, st.get(seat, 'callJam') * 0.6) : 0.12, 0.05, 0.01);
            if (q < 0.015 && !lastAggAllIn(h, idx)) m *= 0.5;
          }
        }
        w[k] *= m;
      }
      return;
    }
    // ---- postflop: thresholds are quantiles of the actor's *current* range (Poki-style, range-relative)
    var board = boardAt(h, idx);
    var S = Eq.comboStrengths(board), str = S.str, made = S.made;
    var afq = st.get(seat, 'afq'), bluff = st.get(seat, 'riverBluff'), fvb = st.get(seat, 'foldVsBet');
    var potB = Math.max(1, a.pot - (a.facing || 0)), size = (a.to - (a.to - a.add) + 0) / Math.max(1, a.pot);
    size = Math.max(0.1, a.add / Math.max(1, a.pot));
    function quant(qq) { return quantile(w, S.order, str, qq); }
    if (agg) {
      // fraction of the range that takes this aggressive action, and the bluff share within it
      var nAgg = a.raiseNum; // 0 = first bet, 1 = raise, 2+ = re-raise
      var betFrac = nAgg === 0 ? Math.min(0.65, Math.max(0.2, afq * 0.95))
        : nAgg === 1 ? Math.min(0.3, Math.max(0.06, afq * 0.35)) : Math.min(0.15, Math.max(0.03, afq * 0.15));
      // flop c-bets by the preflop raiser: use the observed c-bet frequency (autopilot c-bettors bet everything)
      if (nAgg === 0 && a.street === 1 && h.preflopAggressor === seat) betFrac = Math.min(0.95, Math.max(0.25, st.get(seat, 'cbet') * 0.92));
      if (a.allIn && size > 1.2) betFrac *= 0.8;
      var bluffShare = Math.min(0.5, Math.max(0.06, 0.18 + 0.5 * (bluff - 0.3) + (a.street === 3 ? -0.03 : 0.05) - 0.05 * nAgg));
      var vThr = quant(1 - betFrac * (1 - bluffShare));
      var airThr = quant(0.3);
      var omega = Math.min(0.9, betFrac * bluffShare / 0.3);
      // frequent / small bets are merged (medium hands bet too); big or rare bets are polarised
      var mediumW = Math.min(0.95, Math.max(0.03, 0.03 + Math.max(0, betFrac - 0.4) * 1.8 + (size <= 0.45 && nAgg === 0 ? 0.25 : 0)));
      for (k = 0; k < NC; k++) {
        var s1 = str[k], f1 = 1 / (1 + Math.exp(-(s1 - vThr) / 0.03));
        var drawy = a.street < 3 && s1 - made[k] > 0.12;
        if (drawy) f1 = Math.max(f1, Math.min(0.85, omega * 2));
        else if (s1 <= airThr) f1 = Math.max(f1, omega);
        else f1 = Math.max(f1, mediumW);
        w[k] *= f1;
      }
    } else if (a.type === 'call') {
      var ff = Math.min(0.75, Math.max(0.05, (size / (1 + size)) * (fvb / 0.42)));
      var cThr = quant(ff), topThr = quant(0.96);
      for (k = 0; k < NC; k++) {
        var s2 = str[k];
        w[k] *= s2 < cThr ? 0.1 : s2 > topThr ? 0.55 : 1;
      }
    } else if (a.type === 'check') {
      var chThr = quant(0.88);
      for (k = 0; k < NC; k++) if (str[k] > chThr) w[k] *= 0.4;
    }
  };
  /* weighted quantile of strength within range w (order = combos sorted by strength) */
  function quantile(w, order, str, qq) {
    var tot = 0, i;
    for (i = 0; i < order.length; i++) tot += w[order[i]];
    if (tot <= 0) return qq;
    var target = tot * qq, cum = 0;
    for (i = 0; i < order.length; i++) { cum += w[order[i]]; if (cum >= target) return str[order[i]]; }
    return 1;
  }
  function quantileMade() { return 0; }
  function playersBehindAt(h, seat, idx) {
    // count players in hand who had not voluntarily acted/folded before this action and who act after `seat` preflop
    var folded = {}, k;
    for (k = 0; k < idx; k++) if (h.actions[k].type === 'fold') folded[h.actions[k].seat] = true;
    var order = [], s;
    var N = h.p.length;
    for (k = 1; k <= N; k++) { s = (h.bbSeat + k) % N; if (h.p[s].inHand) order.push(s); }
    // order is preflop action order starting UTG ... BB last
    var pos = order.indexOf(seat), cnt = 0;
    for (k = pos + 1; k < order.length; k++) if (!folded[order[k]]) cnt++;
    return cnt;
  }
  function lastAggAllIn(h, idx) {
    for (var k = idx - 1; k >= 0; k--) {
      var a = h.actions[k];
      if (a.type === 'deal') return false;
      if (a.type === 'bet' || a.type === 'raise') return !!a.allIn;
    }
    return false;
  }
  function boardAt(h, idx) {
    for (var k = idx; k >= 0; k--) if (h.actions[k].type === 'deal') return h.actions[k].board;
    return h.board;
  }

  /* How bot sees opponent's range: skill 1 = full Bayesian table; 0 = random hands (level-0 thinking). */
  function perceivedRange(tracker, seat, skill, fearBias) {
    var w = tracker.w[seat];
    if (skill <= 0.02 && !fearBias) return null;
    var g, u;
    if (skill >= 0.3) { g = 0.45 + 0.55 * skill; u = 0.05 * (1 - skill); } // range readers: mild under-weighting of info
    else { g = Math.max(0.02, skill) + (fearBias || 0); u = 0.25 * (1 - skill); } // level-0: mostly any-two-cards
    var out = new Float32Array(NC), mx = 0, k;
    for (k = 0; k < NC; k++) if (w[k] > mx) mx = w[k];
    if (mx <= 0) return null;
    for (k = 0; k < NC; k++) out[k] = (1 - u) * Math.pow(w[k] / mx, g) + u;
    return out;
  }

  P.Model = {
    PRIOR: PRIOR, Stats: Stats, RangeTracker: RangeTracker, perceivedRange: perceivedRange,
    playersBehindAt: playersBehindAt, lastAggAllIn: lastAggAllIn
  };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
