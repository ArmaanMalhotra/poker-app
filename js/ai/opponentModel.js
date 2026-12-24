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

/* ==================================================================== Phase 2 (Elite only): per-opponent node model
   research/phase2_research.md §1.3-1.4, §4. Pure functions over a plain JSON object `om` that lives in an Elite bot's
   own profile of one opponent (store.prof[seat].om, so it is saved with eliteProfs and old saves just start empty).
   Public information only: actions, sizes, showdowns and elapsed think time (never which pre-action box was used).
   - Node statistics (ASHE PRT-lite): decayed action counts per public betting spot, key = street | role (A preflop
     aggressor, C caller, L limped pot) | position (i/o) | facing (x, or the size bucket of the bet faced) | bets so far
     this street | pot type (L limped, S single-raised, 3 three-bet+). Categories: 0 fold, 1 check/call, 2..6 bet/raise
     by pot-fraction bucket (<0.4, 0.4-0.7, 0.7-1.0, 1.0-1.6, >1.6). Back-off levels k1 (street|facing|bets) <- k2
     (+role, position) <- k3 (+pot type).
   - Shrinkage (Ganzfried & Sandholm 2011 DBBR): every level's prior centre is 0.5 x Elite's own equilibrium frequency
     at that node (an EWMA of the observation solves' range-weighted root strategy) + 0.5 x the parent posterior; k1's
     parent is the population / archetype-mixture prior (population_priors.json, low pool, k-means clusters, mixture
     posterior from the HUD counts with temperature 1.5), N0 = 6 pseudo-counts at k2/k3, Apop = 12 at k1.
   - Showdowns: per key and category, how many shown hands were bluffs (river: made-hand percentile < 0.45; flop/turn:
     strength incl. draws < 0.45, counted at half weight because later streets select them), against the equilibrium's
     own bluff share of that action (EWMA), so the selection bias of shown hands cancels to first order.
   - Sizing tell: Bayesian correlation of shown strength with log(bet size / pot), Fisher-z prior N(0.2, 0.3^2).
   - Timing: per action class a log-time baseline of this player's own (EWMA, 20+ actions); an action is instant / fast /
     normal / slow against it; likelihood ratios strong-vs-weak by bucket learned from showdowns and fold-after-instant-
     check, neutral priors, clamped [0.67, 1.5] until 15 informative events, then [0.4, 2.5].
   - Tilt score: BOCPD-lite change-point probability (short vs long window of VPIP / PFR / aggression over the last 10
     hands, hazard 1/250 per hand, 1/20 for 15 hands after a big loss or bad beat); used only to forget faster.
   - Leak sheet: every node frequency / composition / tell that deviates from equilibrium, with size and confidence. */
(function (P) {
  'use strict';
  var NA = 7, BUCK = [0.4, 0.7, 1.0, 1.6], CATN = ['fold', 'call', 'b<.4', 'b.4-.7', 'b.7-1', 'b1-1.6', 'b>1.6'];
  var CFG = {
    decay: 0.995, decayFast: 0.95, N0: 6, Apop: 12, wPar: 0.5, eqRate: 0.08,
    sdK: 5, bluffMade: 0.45, earlyW: 0.5, tau: 1.5,
    szPrior: [0.2, 0.3], valueStr: 0.6,
    tm: { min: 20, instantMs: 400, clampA: [0.67, 1.5], clampB: [0.4, 2.5], nB: 15, prior: 10, rate: 0.05 },
    cp: { win: 10, h0: 1 / 250, h1: 1 / 20, trigLen: 15, temp: 2 }
  };
  /* population_priors.json (low pool): per cluster [name, weight, Beta(a,b) of vpip, pfr, open_limp, fold_to_3bet,
     fold_to_cbet_flop, wtsd, fold_to_cbet_turn, fold_vs_bet_river, river_bet_sd_lost]; pop = whole-pool Betas;
     fvb = fold vs bet by size bucket (<0.4, 0.4-0.7, 0.7-1.0, >1.0) per street */
  var POP = {"cl":[["nit",0.258,[10.73,43.56],[6.1,54.42],[0.56,7.84],[11.18,10.91],[193.78,111.86],[85.56,250.98],[7.02,12.01],[36.37,22.18],[5.8,9.8]],["TAG",0.2671,[22.94,90.33],[27.32,149.86],[0.15,9.68],[6.6,4.5],[92.85,67.15],[619.48,2235.63],[1851.08,3148.92],[131.51,73.71],[1.32,1.44]],["LAG",0.2534,[13.29,47.26],[22.18,130.94],[0.37,10.56],[3.81,4.07],[179.2,263.18],[280.21,593.99],[41.33,77.99],[35.54,33.98],[1.83,1.95]],["maniac",0.0902,[5.15,8.81],[18.3,57.6],[0.25,3.35],[4.09,3.56],[40.84,37.88],[47.49,139.95],[274.96,568.45],[19.92,14.31],[3.16,2.13]],["station",0.1313,[8.06,10.79],[2.2,21.7],[4.24,7.26],[2.74,7.49],[31.3,29.66],[24.37,53.66],[5.19,9.46],[25.14,21.28],[2.0,1.94]]],"pop":[[3.46,7.51],[3.21,21.12],[0.39,2.06],[2.85,3.34],[19.74,17.84],[19.52,50.1],[14.55,29.12],[20.82,16.47],[2.26,2.03]],"fvb":{"1":[0.462,0.5568,0.6246,0.748],"2":[0.3227,0.5085,0.5986,0.701],"3":[0.3884,0.5617,0.668,0.7716]}};

  function bucket(x) { for (var i = 0; i < 4; i++) if (x < BUCK[i]) return i; return 4; }
  /* pot fraction of a bet / raise record: raise increment over the bet faced, per pot after calling */
  function sizeOf(a) { var my = a.to - (a.add || 0), cur = my + (a.facing || 0); return (a.to - cur) / Math.max(1, (a.pot || 0) + (a.facing || 0)); }
  function catOf(a) { return a.type === 'fold' ? 0 : (a.type === 'check' || a.type === 'call') ? 1 : 2 + bucket(sizeOf(a)); }
  function catOfTo(kind, to, cur, potAfterCall) { return kind === 'fold' ? 0 : (kind === 'check' || kind === 'call') ? 1 : 2 + bucket((to - cur) / Math.max(1, potAfterCall)); }
  function isPlayer(a) { return a.seat >= 0 && a.type !== 'sb' && a.type !== 'bb' && a.type !== 'ante' && a.type !== 'return' && a.type !== 'deal'; }

  /* the public spot of `seat`'s decision before action index idx: {st, role, pos, nb, fb, pt, k1, k2, k3} */
  function nodeAt(h, idx, seat) {
    var N = h.p.length, pre = 0, pfa = -1, st = 0, nb = 0, lx = 0, folded = {}, k, a;
    for (k = 0; k < idx && k < h.actions.length; k++) {
      a = h.actions[k];
      if (a.type === 'deal') { st = a.street; nb = 0; lx = 0; continue; }
      if (!isPlayer(a)) continue;
      if (a.type === 'fold') folded[a.seat] = 1;
      if (a.type === 'bet' || a.type === 'raise') { if (a.street === 0) { pre++; pfa = a.seat; } else { nb++; lx = sizeOf(a); } }
    }
    var d = function (s) { return (s - h.btn + N - 1) % N; }, ip = true;
    for (k = 0; k < N; k++) if (k !== seat && h.p[k].inHand && !folded[k] && d(k) > d(seat)) ip = false;
    var role = pfa < 0 ? 'L' : pfa === seat ? 'A' : 'C', pos = ip ? 'i' : 'o', fb = nb === 0 ? 'x' : String(bucket(lx)), nbc = Math.min(nb, 2);
    var pt = pre === 0 ? 'L' : pre === 1 ? 'S' : '3';
    return { st: st, role: role, pos: pos, nb: nb, fb: fb, pt: pt, k1: st + '|' + fb + nbc, k2: st + role + pos + '|' + fb + nbc, k3: st + role + pos + '|' + fb + nbc + pt };
  }
  /* the same key for a hypothetical spot (opponent nodes inside Elite's own solve tree) */
  function keyFor(st, role, pos, nb, b, pt) {
    var fb = nb === 0 ? 'x' : String(b), nbc = Math.min(nb, 2);
    return { st: st, role: role, pos: pos, nb: nb, fb: fb, pt: pt, k1: st + '|' + fb + nbc, k2: st + role + pos + '|' + fb + nbc, k3: st + role + pos + '|' + fb + nbc + pt };
  }

  function fresh() { return { v: 1, h: 0, k: {}, sz: [0, 0, 0, 0, 0, 0], tm: { b: {}, lr: {}, fi: [0, 0], fo: [0, 0] }, cp: { r: [], S: [0.3, 0.15, 0.3], Lg: [0.3, 0.15, 0.3], n: 0, trig: -999, score: 0, dir: 0 }, bud: { k: 0, g: 0, s: 0, n: 0 }, lk: {} }; }
  function get(pr) { if (!pr.om || pr.om.v !== 1) pr.om = fresh(); return pr.om; }
  function zeros() { return [0, 0, 0, 0, 0, 0, 0]; }
  function rec(om, key) { var R = om.k[key] || (om.k[key] = { c: zeros(), e: null, en: 0, sn: zeros(), sb: zeros(), be: null }); if (!R.sq) { R.sq = zeros(); R.so = zeros(); } return R; }
  function r4(x) { return Math.round(x * 1e4) / 1e4; }

  /* equilibrium frequency (and bluff share) of each category at a spot, from an observation solve */
  function recordEq(om, nd, eq, be) {
    [nd.k1, nd.k2, nd.k3].forEach(function (key) {
      var R = rec(om, key), w = Math.max(CFG.eqRate, 1 / (R.en + 1)), a;
      if (!R.e) { R.e = eq.map(r4); R.be = be ? be.map(r4) : null; }
      else {
        for (a = 0; a < NA; a++) R.e[a] = r4(R.e[a] + w * (eq[a] - R.e[a]));
        if (be) { if (!R.be) R.be = be.map(r4); else for (a = 0; a < NA; a++) if (eq[a] > 1e-4) R.be[a] = r4(R.be[a] + w * (be[a] - R.be[a])); }
      }
      R.en = Math.min(R.en + 1, 1e6);
    });
  }
  function sum(c) { var s = 0; for (var a = 0; a < c.length; a++) s += c[a]; return s; }

  /* ---------------- archetype mixture (correlated prior, Southey et al.'s lesson) */
  function lgamma(x) { // Lanczos
    var g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
    if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);
    x -= 1; var s = c[0]; for (var i = 1; i < g + 2; i++) s += c[i] / (x + i);
    var t = x + g + 0.5; return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(s);
  }
  function lbeta(a, b) { return lgamma(a) + lgamma(b) - lgamma(a + b); }
  function bbLik(x, n, ab) { return n > 0 ? lbeta(x + ab[0], n - x + ab[1]) - lbeta(ab[0], ab[1]) : 0; }
  /* st = this bot's HUD counters of the opponent (Stats.s[seat]) -> {w: cluster posterior, m(i): predictive mean of stat i} */
  function archMix(st) {
    var obs = st ? [[st.vpip, st.hands], [st.pfr, st.hands], [st.limp, st.limpOpp], [st.foldTo3b, st.foldTo3bOpp], [st.foldToCbet, st.foldToCbetOpp], [st.wtsd, st.sawFlop]] : [];
    var lw = POP.cl.map(function (c) {
      var l = Math.log(c[1]);
      for (var i = 0; i < obs.length; i++) l += bbLik(Math.min(obs[i][0], obs[i][1]), obs[i][1], c[2 + i]) / CFG.tau;
      return l;
    });
    var mx = Math.max.apply(null, lw), w = lw.map(function (l) { return Math.exp(l - mx); }), t = sum(w);
    w = w.map(function (x) { return x / t; });
    return { w: w, m: function (i) { var m = 0; for (var k = 0; k < w.length; k++) { var ab = POP.cl[k][2 + i]; m += w[k] * ab[0] / (ab[0] + ab[1]); } return m; },
      pm: function (i) { var ab = POP.pop[i]; return ab[0] / (ab[0] + ab[1]); } };
  }
  /* population / archetype prior frequency vector at a spot (fold facing a bet only; spread like eq otherwise) */
  function popPrior(nd, eq, arch) {
    if (!eq) return null;
    if (nd.fb === 'x' || !arch) return eq;
    var b = +nd.fb, row = POP.fvb[nd.st]; if (!row) return eq;
    var f = row[Math.min(3, b)] + (b === 4 ? 0.03 : 0), si = nd.st === 1 ? 4 : nd.st === 2 ? 6 : 7;
    f = Math.max(0.02, Math.min(0.97, f * arch.m(si) / arch.pm(si)));
    var rest = 1 - eq[0], o = [];
    for (var a = 0; a < NA; a++) o.push(a === 0 ? f : rest > 1e-9 ? eq[a] * (1 - f) / rest : (1 - f) / (NA - 1));
    return o;
  }
  function mixv(e, par, w) { if (!e) return par; if (!par) return e; var o = []; for (var a = 0; a < NA; a++) o.push((1 - w) * e[a] + w * par[a]); return o; }
  /* posterior action frequencies at a spot. eqHere = this decision's own equilibrium vector (optional). Returns
     {p, eq (the equilibrium vector at the deepest level that has one), n (counts at k3/k2/k1), neff, sd(a)} or null */
  function post(om, nd, eqHere, arch) {
    var R1 = om.k[nd.k1], R2 = om.k[nd.k2], R3 = om.k[nd.k3];
    var e1 = (R1 && R1.e) || eqHere || null, e2 = (R2 && R2.e) || e1, e3 = (R3 && R3.e) || e2;
    if (!e3) return null;
    var c1 = R1 ? R1.c : zeros(), c2 = R2 ? R2.c : zeros(), c3 = R3 ? R3.c : zeros(), n1 = sum(c1), n2 = sum(c2), n3 = sum(c3), a;
    var cen = mixv(e1, popPrior(nd, e1, arch), CFG.wPar), p1 = [], p2 = [], p3 = [];
    for (a = 0; a < NA; a++) p1.push((c1[a] + CFG.Apop * cen[a]) / (n1 + CFG.Apop));
    cen = mixv(e2, p1, CFG.wPar);
    for (a = 0; a < NA; a++) p2.push((c2[a] + CFG.N0 * cen[a]) / (n2 + CFG.N0));
    cen = mixv(e3, p2, CFG.wPar);
    for (a = 0; a < NA; a++) p3.push((c3[a] + CFG.N0 * cen[a]) / (n3 + CFG.N0));
    var neff = n3 + 0.5 * Math.max(0, n2 - n3) + 0.25 * Math.max(0, n1 - n2);
    return { p: p3, eq: e3, n: [n3, n2, n1], neff: neff, sd: function (i) { return Math.sqrt(Math.max(1e-6, p3[i] * (1 - p3[i])) / (neff + CFG.N0)); } };
  }
  /* shown bluff share of category `cat` at a spot (k2, backed off to k1), against the equilibrium's own share there */
  function bluffPost(om, nd, cat) {
    var R2 = om.k[nd.k2], R1 = om.k[nd.k1];
    var be = (R2 && R2.be && R2.be[cat]) || (R1 && R1.be && R1.be[cat]);
    if (!be) return null;
    var sn = R2 ? R2.sn[cat] : 0, sb = R2 ? R2.sb[cat] : 0;
    if (R1) { sn += 0.5 * Math.max(0, R1.sn[cat] - sn); sb += 0.5 * Math.max(0, R1.sb[cat] - sb); }
    if (sn < 0.5) return null;
    return { b: (sb + CFG.sdK * be) / (sn + CFG.sdK), beq: be, n: sn };
  }
  /* share of the hands taking category `cat` at a spot that the equilibrium (almost) never takes it with (shown hands
     whose equilibrium probability of that action was < 2%): the off-equilibrium part of the range, which no odds tilt of
     sigma_eq can reach (a station's junk calls, a maniac's pure-check hands that bet). Prior 0.04 with strength 4. */
  function offEqPost(om, nd, cat) {
    var R2 = om.k[nd.k2], R1 = om.k[nd.k1], n = R2 && R2.sq ? R2.sq[cat] : 0, x = R2 && R2.so ? R2.so[cat] : 0;
    if (R1 && R1.sq) { n += 0.5 * Math.max(0, R1.sq[cat] - n); x += 0.5 * Math.max(0, R1.so[cat] - x); }
    return { z: (x + 4 * 0.04) / (n + 4), n: n };
  }
  /* sizing tell: posterior Fisher-z of corr(log size, shown strength) and the size scale, or null */
  function sizeTell(om) {
    var S = om.sz, n = S[0];
    if (n < 4) return { z: CFG.szPrior[0], n: n, conf: 0, mx: 0, sx: 1 };
    var mx = S[1] / n, my = S[2] / n, vx = S[3] / n - mx * mx, vy = S[4] / n - my * my, cxy = S[5] / n - mx * my;
    if (vx < 1e-6 || vy < 1e-6) return { z: CFG.szPrior[0], n: n, conf: 0, mx: mx, sx: 1 };
    var r = Math.max(-0.99, Math.min(0.99, cxy / Math.sqrt(vx * vy))), zo = 0.5 * Math.log((1 + r) / (1 - r));
    var p0 = 1 / (CFG.szPrior[1] * CFG.szPrior[1]), pn = Math.max(0, n - 3);
    return { z: (CFG.szPrior[0] * p0 + zo * pn) / (p0 + pn), n: n, conf: pn / (pn + 10), mx: mx, sx: Math.sqrt(vx) };
  }

  /* ---------------- timing */
  function tclass(street, type) { return (street === 0 ? 'p' : 'q') + (type === 'fold' ? 'f' : (type === 'check' || type === 'call') ? 'c' : 'a'); }
  function tBucket(om, street, type, ms) {
    if (ms === null || ms === undefined || !(ms >= 0)) return -1;
    var B = om.tm.b[tclass(street, type)];
    if (ms < CFG.tm.instantMs) return 0;
    if (!B || B[0] < CFG.tm.min) return -1;
    var z = (Math.log(ms + 1) - B[1]) / Math.sqrt(Math.max(1e-4, B[2]));
    return z < -1.5 ? 0 : z < -0.5 ? 1 : z > 1 ? 3 : 2;
  }
  function tLearn(om, street, type, ms) {
    if (ms === null || ms === undefined || !(ms >= 0)) return;
    var c = tclass(street, type), B = om.tm.b[c] || (om.tm.b[c] = [0, 0, 0]), x = Math.log(ms + 1);
    if (B[0] < 1) { B[0] = 1; B[1] = r4(x); B[2] = 0.25; return; }
    var w = Math.max(CFG.tm.rate, 1 / (B[0] + 1)), d = x - B[1];
    B[1] = r4(B[1] + w * d); B[2] = r4(Math.max(0.01, (1 - w) * (B[2] + w * d * d))); B[0] = Math.min(B[0] + 1, 1e6);
  }
  /* likelihood ratios {s: strong hands, w: weak hands} for a postflop action at a timing bucket, or null (no info) */
  function tLR(om, street, type, b) {
    if (b < 0 || street === 0) return null;
    var c = tclass(street, type), L = om.tm.lr[c];
    var out = { s: 1, w: 1, n: 0 };
    if (L) {
      var all = [0, 0]; for (var q = 0; q < 4; q++) { all[0] += L[q * 2]; all[1] += L[q * 2 + 1]; }
      var ra = (all[1] + 1) / (all[0] + 2), nb = L[b * 2], rb = (L[b * 2 + 1] + CFG.tm.prior * ra) / (nb + CFG.tm.prior);
      out.s = rb / ra; out.w = (1 - rb) / (1 - ra); out.n = nb;
    }
    if (type === 'check' && b === 0) { // instant checks: how often they then fold to a bet, vs after any check
      var fi = om.tm.fi, fo = om.tm.fo, base = (fo[1] + 1) / (fo[0] + 2), ri = (fi[1] + 6 * base) / (fi[0] + 6);
      out.w *= ri / base; out.s *= (1 - ri) / (1 - base); out.n += fi[0];
    }
    var cl = out.n >= CFG.tm.nB ? CFG.tm.clampB : CFG.tm.clampA;
    out.s = Math.max(cl[0], Math.min(cl[1], out.s)); out.w = Math.max(cl[0], Math.min(cl[1], out.w));
    return (Math.abs(out.s - 1) < 1e-3 && Math.abs(out.w - 1) < 1e-3) ? null : out;
  }

  /* ---------------- change point (tilt score) */
  function cpHand(om, x, trigger) { // x = [vpip 0/1, pfr 0/1, aggressive actions, actions]
    var C2 = om.cp, K = CFG.cp;
    if (trigger) C2.trig = om.h;
    C2.r.push(x); if (C2.r.length > K.win) C2.r.shift();
    var llr = 0;
    C2.r.forEach(function (y) {
      for (var i = 0; i < 2; i++) { var s = Math.max(0.02, Math.min(0.98, C2.S[i])), l = Math.max(0.02, Math.min(0.98, C2.Lg[i])); llr += y[i] ? Math.log(s / l) : Math.log((1 - s) / (1 - l)); }
      if (y[3] > 0) { var sa = Math.max(0.02, Math.min(0.98, C2.S[2])), la = Math.max(0.02, Math.min(0.98, C2.Lg[2])); llr += y[2] * Math.log(sa / la) + (y[3] - y[2]) * Math.log((1 - sa) / (1 - la)); }
    });
    var hz = om.h - C2.trig <= K.trigLen ? K.h1 : K.h0, pri = Math.min(0.6, K.win * hz);
    C2.score = r4(C2.n >= 20 ? 1 / (1 + Math.exp(-(llr / K.temp + Math.log(pri / (1 - pri))))) : 0);
    C2.dir = r4(C2.S[2] - C2.Lg[2]);
    C2.n++;
    var aggr = x[3] ? x[2] / x[3] : C2.S[2], wl = 1 / Math.min(C2.n + 4, 200), vals = [x[0], x[1], aggr];
    for (var i = 0; i < 3; i++) { C2.S[i] = r4(C2.S[i] + 0.15 * (vals[i] - C2.S[i])); C2.Lg[i] = r4(C2.Lg[i] + wl * (vals[i] - C2.Lg[i])); }
  }

  /* ---------------- end of hand: decay, counts, showdowns, timing, change point */
  function boardAt(h, idx) { for (var k = idx; k >= 0; k--) if (h.actions[k] && h.actions[k].type === 'deal') return h.actions[k].board; return []; }
  function endHand(om, h, seat, shownCombo, trigger, offEq) { // offEq: {action index: 1 if the shown hand had ~0 equilibrium probability of that action}
    var C = P.Cards, Eq = P.Equity, dec = om.cp.score > 0.5 ? CFG.decayFast : CFG.decay, key, a, k, i;
    for (key in om.k) {
      var R = om.k[key];
      for (a = 0; a < NA; a++) { R.c[a] = r4(R.c[a] * dec); R.sn[a] = r4(R.sn[a] * dec); R.sb[a] = r4(R.sb[a] * dec); if (R.sq) { R.sq[a] = r4(R.sq[a] * dec); R.so[a] = r4(R.so[a] * dec); } }
      if (sum(R.c) < 0.03 && sum(R.sn) < 0.03 && R.en < 3) delete om.k[key];
    }
    for (i = 0; i < 6; i++) om.sz[i] = r4(om.sz[i] * dec);
    om.h++;
    var vol = 0, pfr = 0, agg = 0, acts = 0, el = h.el || {}, lastChkInstant = -1;
    for (k = 0; k < h.actions.length; k++) {
      a = h.actions[k];
      if (!isPlayer(a) || a.seat !== seat) continue;
      var ag = a.type === 'bet' || a.type === 'raise';
      acts++; if (ag) agg++;
      if (a.street === 0) { if (a.type === 'call' || ag) vol = 1; if (ag) pfr = 1; }
      var ms = el[k], tb = tBucket(om, a.street, a.type, ms);
      if (a.street > 0) {
        var nd = nodeAt(h, k, seat), cat = catOf(a);
        [nd.k1, nd.k2, nd.k3].forEach(function (kk) { rec(om, kk).c[cat] += 1; });
        if (a.type === 'check') lastChkInstant = tb === 0 ? a.street : -1;
        if ((a.facing || 0) > 0) {
          var prevChk = false; for (var q = k - 1; q >= 0 && h.actions[q].type !== 'deal'; q--) if (h.actions[q].seat === seat && h.actions[q].type === 'check') { prevChk = true; break; }
          if (prevChk) { om.tm.fo[0]++; if (a.type === 'fold') om.tm.fo[1]++; if (lastChkInstant === a.street) { om.tm.fi[0]++; if (a.type === 'fold') om.tm.fi[1]++; } }
        }
        if (shownCombo >= 0 && cat >= 1) {
          var S = Eq.comboStrengths(boardAt(h, k)), river = a.street === 3, sv = river ? S.made[shownCombo] : S.str[shownCombo], bl = sv < CFG.bluffMade ? 1 : 0, wt = river ? 1 : CFG.earlyW;
          var oe = offEq && offEq[k] !== undefined ? offEq[k] : -1;
          [nd.k1, nd.k2].forEach(function (kk) { var R2 = rec(om, kk); R2.sn[cat] += wt; R2.sb[cat] += wt * bl; if (oe >= 0) { R2.sq[cat] += 1; R2.so[cat] += oe; } });
          if (ag) { var x = Math.log(Math.max(0.05, sizeOf(a))), y = S.str[shownCombo]; om.sz[0] += 1; om.sz[1] += x; om.sz[2] += y; om.sz[3] += x * x; om.sz[4] += y * y; om.sz[5] += x * y; }
          if (tb >= 0) { var c = tclass(a.street, a.type), L = om.tm.lr[c] || (om.tm.lr[c] = [0, 0, 0, 0, 0, 0, 0, 0]); L[tb * 2]++; if (S.str[shownCombo] >= CFG.valueStr) L[tb * 2 + 1]++; }
        }
      }
      tLearn(om, a.street, a.type, ms);
    }
    if (acts) cpHand(om, [vol, pfr, agg, acts], trigger);
  }

  /* ---------------- leak sheet: deviations from equilibrium with size and confidence */
  function phi(z) { var t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2), p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; }
  function leaks(om, arch, top) {
    var out = [], seen = {};
    for (var key in om.k) {
      if (key.indexOf('|') !== 3 || key.length !== 6) continue; // k2 keys: street role pos | facing bets
      var R = om.k[key]; if (!R.e) continue;
      var nd = { st: +key[0], role: key[1], pos: key[2], fb: key[4], k2: key, k1: key[0] + '|' + key.slice(4), k3: key + '?' };
      var ps = post(om, nd, null, arch); if (!ps) continue;
      for (var a = 0; a < NA; a++) {
        if (R.c[a] + R.e[a] * 10 < 0.5) continue;
        var dev = ps.p[a] - ps.eq[a], z = dev / ps.sd(a), cf = 2 * phi(Math.abs(z)) - 1;
        if (Math.abs(dev) < 0.03) continue;
        out.push({ what: key + ':' + CATN[a], size: r4(dev), eq: r4(ps.eq[a]), p: r4(ps.p[a]), n: r4(ps.n[1]), conf: r4(cf), score: Math.abs(dev) * cf * Math.sqrt(1 + ps.n[1]) });
      }
      for (a = 1; a < NA; a++) {
        var bp = bluffPost(om, nd, a); if (!bp || seen[key + a]) continue; seen[key + a] = 1;
        var dv = bp.b - bp.beq, sdb = Math.sqrt(bp.b * (1 - bp.b) / (bp.n + CFG.sdK)), cfb = 2 * phi(Math.abs(dv / sdb)) - 1;
        if (Math.abs(dv) >= 0.05) out.push({ what: key + ':' + CATN[a] + ':bluffshare', size: r4(dv), eq: r4(bp.beq), p: r4(bp.b), n: r4(bp.n), conf: r4(cfb), score: Math.abs(dv) * cfb * Math.sqrt(1 + bp.n) });
      }
    }
    var tz = sizeTell(om);
    if (tz.n >= 4) out.push({ what: 'size->strength z', size: r4(tz.z), eq: 0, p: r4(tz.z), n: tz.n, conf: r4(tz.conf), score: Math.abs(tz.z) * tz.conf });
    out.sort(function (x, y) { return y.score - x.score; });
    return out.slice(0, top || 5);
  }

  /* ---------------- model -> range: two-parameter value / bluff odds tilt (research §2.4c)
     sig = equilibrium probability of the observed action per combo, r = the actor's range before it, isBl = bluff region,
     F = target frequency of the action over r, B = target bluff share among the hands taking it (null: one parameter,
     d = log(lambdaV / lambdaBl) from the sizing tell). l(h) = lam sig / (lam sig + 1 - sig). Returns Float32Array or null */
  function tilt(sig, r, isBl, F, B, d) {
    var NC = sig.length, l = new Float32Array(NC), tot = 0, k;
    for (k = 0; k < NC; k++) tot += r[k];
    if (!(tot > 0)) return null;
    function massAt(lam, which) { // which: 0 bluff region only, 1 value region only, 2 both with offset d
      var m = 0;
      for (var q = 0; q < NC; q++) {
        var w = r[q]; if (!(w > 0)) continue;
        var bl = isBl[q];
        if (which === 0 && !bl) continue; if (which === 1 && bl) continue;
        var L = which === 2 ? lam * Math.exp(bl ? -d / 2 : d / 2) : lam, s = sig[q];
        m += w * L * s / (L * s + 1 - s);
      }
      return m / tot;
    }
    function solve(target, which) {
      var lo = -12, hi = 12;
      if (massAt(Math.exp(hi), which) <= target) return Math.exp(hi);
      if (massAt(Math.exp(lo), which) >= target) return Math.exp(lo);
      for (var it = 0; it < 36; it++) { var mid = 0.5 * (lo + hi); if (massAt(Math.exp(mid), which) < target) lo = mid; else hi = mid; }
      return Math.exp(0.5 * (lo + hi));
    }
    var lv, lb;
    if (B !== null && B !== undefined) { lb = solve(B * F, 0); lv = solve((1 - B) * F, 1); }
    else { var lam = solve(F, 2); lv = lam * Math.exp(d / 2); lb = lam * Math.exp(-d / 2); }
    for (k = 0; k < NC; k++) { var L2 = isBl[k] ? lb : lv, s2 = sig[k]; l[k] = L2 * s2 / (L2 * s2 + 1 - s2); }
    return { l: l, lv: lv, lb: lb };
  }
  function odds(p) { p = Math.max(0.002, Math.min(0.998, p)); return p / (1 - p); }
  function fromOdds(o) { return o / (1 + o); }

  P.OppModel = { CFG: CFG, NA: NA, CATN: CATN, bucket: bucket, sizeOf: sizeOf, catOf: catOf, catOfTo: catOfTo, nodeAt: nodeAt, keyFor: keyFor,
    get: get, recordEq: recordEq, archMix: archMix, post: post, bluffPost: bluffPost, offEqPost: offEqPost, sizeTell: sizeTell,
    tBucket: tBucket, tLR: tLR, endHand: endHand, leaks: leaks, tilt: tilt, odds: odds, fromOdds: fromOdds, phi: phi };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));

/* ==================================================================== v3-exploit (Elite only): response model ("rm")
   research/v3/exploit.md. A per-opponent model of HOW A PLAYER ACTS WITH A GIVEN HAND STRENGTH, in absolute terms (not as an
   offset from Elite's own equilibrium, which moved with the beliefs and was circular in p2 / p3). Policy family, by strength s
   (P.Equity.comboStrengths(board).str, percentile vs random incl. draws) and public spot:
     continue vs a bet   sig((s - cut) / w), cut = human baseline + d + k * odds    grid over (d, k, w)
     raise vs a bet      rv above a value threshold, rb with air                grid over (thr, rv, rb)
     bet when unbet      bv above a value threshold, bm in the middle, ba air   grid over (thr, bv, bm, ba)
   Learning (Bayes over each grid, Southey et al. 2005 "Bayes' Bluff"): at the end of a hand every postflop heads-up action of
   the player is scored under every grid point, averaged over the hands it can hold given its preflop range and its OTHER
   actions of the hand (or exactly its hand when shown). Cells (street x spot) share evidence with weight kap. Old evidence
   decays per hand, faster when the model has recently predicted worse than Elite's own equilibrium.
   Use (data-biased response, Johanson & Bowling 2009): inside Elite's decision solve the player follows the posterior-mean
   policy with probability p and is a free (best-responding) player with 1 - p; p = pmax x q x confidence, where q is the
   fixed-share posterior that this model predicts the player's actions better than the equilibrium does (an opponent that
   switches style, or baits, drags q down within some tens of actions). Plain JSON state in the bot's profile (prof[seat].rm).
   Hook for other per-opponent signals (tilt, timing, image...): prof[seat].rmAdj = { call: shift of the continue threshold
   (-.1 = calls lighter), bluff: multiplier of its air / medium bet and raise rates, conf: multiplier of p }. Absent = neutral. */
(function (P) {
  'use strict';
  var NB = 40, FX = [0.2, 0.33, 0.5, 0.75, 1.0, 1.5, 2.5, 5], TREM = 0.02;
  var CFG = { kap: 0.35, kapNb: 0.15, priW: 5, decay: 0.995, decayFast: 0.9, spThr: -0.15, spGain: 0.2, qShare: 0.015, q0: 0.5, n0: 15, nPrior: 4, eqMin: 0.03 };
  /* prior per cell = CFG.priW x the mean log likelihood per action of the same 13 pros (sim/priors/rm_prior.js; aggregates only) */
  var PRI = {F11:[-1.43,-.8,-1.42,-.8,-1.42,-.8,-1.19,-.51,-1.18,-.51,-1.15,-.51,-.8,-.28,-.79,-.28,-.77,-.28,-.37,-.12,-.37,-.12,-.38,-.12,-.12,-.03,-.12,-.03,-.14,-.03,-.08,-.01,-.07,0,-.08,0,-.3,-.09,-.28,-.08,-.28,-.08],F12:[-1.4,-.7,-1.36,-.66,-1.31,-.63,-1.03,-.43,-.95,-.39,-.89,-.37,-.55,-.21,-.48,-.18,-.45,-.17,-.23,-.08,-.19,-.06,-.18,-.05,-.11,-.01,-.09,0,-.1,0,-.14,-.01,-.14,-.01,-.15,-.01,-.36,-.12,-.38,-.13,-.41,-.14],F21:[-1.69,-1.02,-1.56,-.85,-1.36,-.72,-1.42,-.7,-1.19,-.53,-.98,-.44,-1.05,-.43,-.78,-.28,-.62,-.23,-.65,-.22,-.42,-.11,-.38,-.11,-.35,-.1,-.21,-.02,-.29,-.06,-.2,-.02,-.15,0,-.32,-.07,-.27,-.05,-.35,-.09,-.55,-.19],F22:[-1.59,-1.04,-1.47,-.82,-1.26,-.64,-1.41,-.74,-1.14,-.52,-.89,-.37,-1.08,-.47,-.76,-.27,-.56,-.19,-.73,-.26,-.43,-.11,-.35,-.08,-.45,-.11,-.22,-.02,-.24,-.05,-.22,-.01,-.14,0,-.3,-.1,-.12,0,-.35,-.1,-.7,-.26],F31:[-1.69,-.99,-1.3,-.66,-.97,-.48,-1.26,-.64,-.86,-.36,-.65,-.26,-.87,-.38,-.51,-.16,-.44,-.13,-.58,-.19,-.28,-.04,-.34,-.08,-.39,-.08,-.18,0,-.34,-.08,-.25,-.03,-.21,-.02,-.44,-.13,-.28,-.05,-.46,-.13,-.64,-.26],F32:[-1.34,-.98,-1.1,-.61,-.86,-.41,-1.16,-.7,-.81,-.36,-.6,-.24,-.98,-.46,-.54,-.18,-.45,-.14,-.77,-.27,-.34,-.07,-.43,-.12,-.56,-.14,-.27,-.03,-.46,-.14,-.31,-.04,-.33,-.04,-.53,-.19,-.16,0,-.5,-.13,-.62,-.3],R11:[-.01,0,-.01,-.06,-.05,-.06,-.54,-.53,-.55,-.03,-.03,-.04,-.05,-.04,-.05,-.33,-.32,-.33,-.05,-.04,-.05,-.04,-.03,-.04,-.11,-.1,-.11],R12:[-.01,0,-.01,-.13,-.13,-.14,-.88,-.88,-.89,0,0,-.01,-.09,-.08,-.09,-.64,-.64,-.65,-.01,-.01,-.02,-.05,-.04,-.05,-.3,-.29,-.3],R21:[0,-.01,-.03,-.11,-.11,-.13,-.72,-.72,-.75,-.01,-.01,-.03,-.06,-.07,-.09,-.4,-.41,-.43,0,0,-.02,0,-.01,-.03,-.1,-.1,-.12],R22:[-.02,-.02,-.03,-.22,-.22,-.23,-1.2,-1.21,-1.22,-.02,-.02,-.03,-.19,-.19,-.2,-.93,-.93,-.94,0,0,-.01,-.09,-.09,-.1,-.45,-.45,-.46],R31:[-.09,-.09,-.12,-.09,-.1,-.13,-.42,-.42,-.46,-.08,-.08,-.12,-.04,-.04,-.07,-.14,-.15,-.18,-.09,-.1,-.13,-.02,-.03,-.06,0,0,-.04],R32:[-.09,-.09,-.11,-.19,-.19,-.22,-.91,-.91,-.94,-.06,-.06,-.09,-.1,-.1,-.13,-.47,-.47,-.5,-.04,-.04,-.07,0,0,-.03,-.07,-.07,-.09],B10:[-.29,-.22,-.18,-.16,-.18,-.14,-.11,-.11,-.14,-.11,-.09,-.1,-.15,-.09,-.04,-.03,-.07,-.03,0,0,-.05,-.02,-.01,-.02,-.35,-.29,-.25,-.23,-.29,-.25,-.23,-.23,-.31,-.28,-.27,-.28,-.4,-.33,-.28,-.25,-.17,-.13,-.1,-.1,-.13,-.1,-.09,-.1,-.29,-.22,-.17,-.14,-.08,-.04,-.02,-.01,-.06,-.03,-.01,-.03,-.41,-.34,-.29,-.26,-.23,-.18,-.16,-.15,-.23,-.2,-.18,-.19,-.49,-.41,-.36,-.33,-.17,-.12,-.1,-.09,-.13,-.1,-.09,-.1,-.39,-.31,-.26,-.23,-.09,-.04,-.02,-.01,-.07,-.04,-.03,-.04,-.4,-.33,-.28,-.25,-.12,-.08,-.05,-.05,-.13,-.1,-.09,-.1],B11:[-.1,-.07,-.08,-.13,-.06,-.04,-.06,-.13,-.07,-.07,-.1,-.18,-.09,-.06,-.07,-.12,-.06,-.05,-.07,-.13,-.09,-.09,-.12,-.2,-.4,-.38,-.39,-.44,-.4,-.38,-.41,-.47,-.46,-.46,-.49,-.57,-.16,-.12,-.12,-.17,-.06,-.04,-.06,-.13,-.11,-.1,-.14,-.22,-.12,-.09,-.09,-.14,-.04,-.03,-.05,-.11,-.11,-.11,-.14,-.22,-.29,-.26,-.26,-.31,-.23,-.22,-.24,-.3,-.33,-.33,-.36,-.45,-.2,-.17,-.17,-.22,-.05,-.04,-.06,-.13,-.16,-.16,-.19,-.27,-.15,-.11,-.11,-.16,-.01,0,-.02,-.09,-.14,-.13,-.16,-.25,-.16,-.13,-.13,-.17,-.04,-.03,-.05,-.11,-.19,-.19,-.22,-.31],B12:[-.08,-.1,-.15,-.25,-.13,-.16,-.21,-.32,-.24,-.27,-.33,-.46,-.34,-.36,-.41,-.51,-.4,-.43,-.48,-.59,-.52,-.55,-.62,-.75,-1.04,-1.06,-1.11,-1.21,-1.12,-1.15,-1.21,-1.32,-1.28,-1.31,-1.38,-1.51,-.04,-.06,-.11,-.21,-.14,-.17,-.23,-.34,-.37,-.4,-.47,-.6,-.21,-.22,-.28,-.38,-.32,-.34,-.4,-.51,-.56,-.59,-.66,-.79,-.64,-.66,-.71,-.81,-.78,-.8,-.86,-.97,-1.06,-1.09,-1.16,-1.29,0,-.02,-.07,-.17,-.15,-.18,-.24,-.35,-.51,-.54,-.61,-.74,-.08,-.1,-.15,-.25,-.24,-.27,-.32,-.43,-.61,-.64,-.71,-.84,-.28,-.3,-.35,-.45,-.46,-.48,-.54,-.65,-.86,-.89,-.96,-1.09],B20:[-.15,-.12,-.12,-.15,-.12,-.09,-.1,-.14,-.13,-.11,-.12,-.18,-.08,-.05,-.05,-.09,-.07,-.05,-.06,-.1,-.1,-.09,-.1,-.15,-.37,-.35,-.35,-.39,-.39,-.37,-.37,-.42,-.45,-.44,-.45,-.51,-.21,-.17,-.17,-.2,-.11,-.09,-.1,-.14,-.17,-.16,-.17,-.23,-.13,-.1,-.09,-.12,-.05,-.03,-.04,-.08,-.12,-.11,-.12,-.18,-.28,-.25,-.24,-.27,-.22,-.2,-.21,-.25,-.32,-.31,-.32,-.38,-.24,-.21,-.2,-.23,-.11,-.09,-.1,-.14,-.22,-.21,-.22,-.28,-.13,-.1,-.09,-.12,-.02,0,-.01,-.05,-.15,-.13,-.15,-.2,-.12,-.09,-.08,-.11,-.03,-.01,-.02,-.06,-.19,-.17,-.19,-.24],B21:[-.1,-.08,-.09,-.15,-.08,-.07,-.09,-.15,-.12,-.1,-.13,-.2,-.08,-.06,-.07,-.13,-.08,-.07,-.09,-.15,-.14,-.12,-.15,-.23,-.39,-.37,-.39,-.45,-.42,-.41,-.43,-.5,-.52,-.51,-.53,-.61,-.14,-.12,-.12,-.18,-.09,-.07,-.09,-.15,-.19,-.17,-.2,-.28,-.09,-.06,-.07,-.12,-.05,-.03,-.05,-.11,-.16,-.15,-.18,-.26,-.23,-.2,-.21,-.26,-.21,-.19,-.21,-.27,-.36,-.34,-.37,-.45,-.18,-.15,-.16,-.21,-.09,-.07,-.09,-.15,-.24,-.23,-.26,-.34,-.09,-.06,-.07,-.12,-.02,0,-.02,-.08,-.19,-.18,-.21,-.28,-.08,-.05,-.06,-.11,-.02,0,-.02,-.09,-.22,-.21,-.23,-.31],B22:[-.01,-.01,-.03,-.09,-.02,-.02,-.04,-.11,-.06,-.06,-.1,-.17,-.18,-.17,-.2,-.26,-.2,-.2,-.22,-.29,-.26,-.26,-.3,-.37,-.8,-.8,-.83,-.89,-.85,-.85,-.88,-.95,-.96,-.96,-.99,-1.07,-.02,-.01,-.03,-.09,-.02,-.02,-.05,-.12,-.17,-.18,-.21,-.29,-.12,-.11,-.13,-.19,-.13,-.13,-.16,-.23,-.3,-.3,-.34,-.42,-.5,-.5,-.52,-.58,-.54,-.54,-.57,-.64,-.75,-.75,-.79,-.86,-.01,0,-.02,-.08,-.03,-.03,-.06,-.13,-.29,-.3,-.33,-.41,-.03,-.02,-.04,-.1,-.07,-.07,-.09,-.16,-.34,-.35,-.38,-.46,-.16,-.15,-.17,-.23,-.22,-.22,-.25,-.31,-.54,-.54,-.58,-.65],B30:[-.36,-.21,-.16,-.2,-.36,-.22,-.18,-.22,-.38,-.25,-.21,-.26,-.25,-.1,-.05,-.09,-.26,-.12,-.07,-.12,-.29,-.15,-.11,-.17,-.4,-.25,-.21,-.24,-.42,-.28,-.24,-.28,-.47,-.33,-.3,-.35,-.36,-.21,-.16,-.2,-.36,-.22,-.18,-.22,-.43,-.29,-.26,-.31,-.22,-.06,-.02,-.05,-.23,-.08,-.04,-.09,-.3,-.17,-.13,-.19,-.23,-.08,-.03,-.07,-.26,-.11,-.07,-.12,-.36,-.22,-.19,-.24,-.45,-.3,-.25,-.29,-.36,-.21,-.17,-.22,-.42,-.28,-.25,-.3,-.3,-.15,-.1,-.14,-.23,-.09,-.05,-.09,-.31,-.18,-.14,-.2,-.24,-.08,-.04,-.07,-.18,-.04,0,-.04,-.28,-.15,-.11,-.17],B31:[-.2,-.12,-.12,-.2,-.21,-.13,-.13,-.22,-.23,-.16,-.17,-.27,-.15,-.06,-.06,-.14,-.16,-.08,-.08,-.17,-.19,-.12,-.13,-.24,-.36,-.28,-.27,-.36,-.38,-.31,-.31,-.4,-.45,-.38,-.39,-.49,-.22,-.14,-.14,-.22,-.21,-.13,-.13,-.22,-.28,-.21,-.22,-.33,-.12,-.04,-.04,-.12,-.12,-.05,-.05,-.14,-.22,-.15,-.16,-.26,-.16,-.08,-.08,-.16,-.18,-.11,-.11,-.2,-.31,-.24,-.25,-.35,-.29,-.2,-.2,-.28,-.2,-.13,-.13,-.22,-.31,-.24,-.25,-.36,-.18,-.1,-.09,-.17,-.11,-.04,-.04,-.13,-.23,-.16,-.18,-.28,-.13,-.04,-.04,-.12,-.08,0,0,-.09,-.21,-.14,-.15,-.26],B32:[-.1,-.01,0,-.06,-.12,-.03,-.02,-.09,-.16,-.08,-.07,-.15,-.17,-.08,-.07,-.13,-.19,-.11,-.1,-.17,-.24,-.16,-.16,-.24,-.6,-.51,-.5,-.57,-.64,-.56,-.55,-.62,-.72,-.64,-.64,-.72,-.1,-.01,0,-.06,-.12,-.04,-.03,-.1,-.23,-.15,-.15,-.23,-.12,-.03,-.01,-.07,-.15,-.06,-.05,-.12,-.27,-.19,-.19,-.27,-.37,-.28,-.26,-.32,-.41,-.33,-.32,-.39,-.57,-.49,-.49,-.57,-.15,-.06,-.05,-.11,-.12,-.04,-.03,-.1,-.28,-.2,-.2,-.28,-.13,-.04,-.03,-.09,-.12,-.04,-.03,-.1,-.3,-.21,-.21,-.29,-.23,-.14,-.12,-.19,-.23,-.15,-.14,-.21,-.43,-.35,-.35,-.43]};
  function sig(x) { return x > 30 ? 1 : x < -30 ? 0 : 1 / (1 + Math.exp(-x)); }
  function odds(fx) { return fx / (1 + 2 * fx); }
  var S = []; for (var i0 = 0; i0 < NB; i0++) S.push((i0 + 0.5) / NB);
  // ---- grids: parameters, log prior, curves
  var GF = [], GR = [], GB = [];
  // continue threshold = BASE[cell] + d + KB[street] * kk * (odds - odds(.5 pot)), width w: BASE / KB are what strong human players
  // do (13 pros, 5,300 Pluribus-game pots with every card known: they fold softly by strength, and far more to big turn / river
  // bets than pot odds alone say); d = this player's looseness, shared across streets; kk its size sensitivity
  var BASE = { 11: 0.57, 21: 0.59, 31: 0.60, 12: 0.66, 22: 0.66, 32: 0.68 }, KB = [0, 0.6, 1.5, 2.0];
  [-0.34, -0.24, -0.15, -0.07, 0, 0.08, 0.18].forEach(function (d) { [0, 1, 1.8].forEach(function (kk) { [0.035, 0.1].forEach(function (w) { GF.push({ d: d, k: kk, w: w, lp: -0.5 * Math.pow(d / 0.16, 2) - 0.5 * Math.pow((kk - 1) / 0.8, 2) }); }); }); });
  [0.70, 0.80, 0.90].forEach(function (t) { [0.12, 0.4, 0.9].forEach(function (rv) { [0.01, 0.06, 0.18].forEach(function (rb) {
    GR.push({ c: S.map(function (s) { return rv * sig((s - t) / 0.025) + rb * sig((0.5 - s) / 0.04); }), lp: rb > 0.1 ? -0.7 : 0 }); }); }); });
  [0.60, 0.72, 0.85].forEach(function (t) { [0.3, 0.6, 0.92].forEach(function (bv) { [0.08, 0.35, 0.7].forEach(function (bm) { [0.03, 0.15, 0.35, 0.62].forEach(function (ba) {
    GB.push({ c: S.map(function (s) { var v = sig((s - t) / 0.025), md = sig((s - 0.5) / 0.03) * (1 - v), ai = 1 - v - md; return bv * v + bm * md + ba * Math.max(0, ai); }), lp: 0 }); }); }); }); });
  function contAt(g, fx, cell, dc) { var c = BASE[cell] + g.d + (dc || 0) + KB[+cell[0]] * g.k * (odds(fx) - 0.25); return S.map(function (s) { return sig((s - c) / g.w); }); }
  function fresh() { return { v: 1, n: 0, LF: {}, LR: {}, LB: {}, nc: {}, qF: CFG.q0, qB: CFG.q0, dS: 0, dL: 0, dn: 0, sz: [2, 2 * Math.log(0.6)], ver: 0 }; }
  function get(pr) { if (!pr.rm || pr.rm.v !== 1) pr.rm = fresh(); return pr.rm; }
  function bin(s) { var b = Math.floor(s * NB); return b < 0 ? 0 : b >= NB ? NB - 1 : b; }
  // cell keys: fold / raise 'street n' (n = 1 first bet, 2 a raise), bet 'street c' (c 0 initiative, 1 stab after a check, 2 lead)
  function kapOf(a, b) { return a === b ? 1 : a[1] === b[1] ? CFG.kap : CFG.kapNb; }
  function posterior(L, G, cell) {
    var kd = G === GF ? 'F' : G === GR ? 'R' : 'B', E = PRI && PRI[kd + cell], lp = G.map(function (g, q) { return g.lp + (E ? CFG.priW * E[q] : 0); }), k, i;
    for (k in L) { var w = kapOf(k, cell), row = L[k]; for (i = 0; i < lp.length; i++) lp[i] += w * row[i]; }
    var mx = Math.max.apply(null, lp), t = 0, o = lp.map(function (x) { var y = Math.exp(x - mx); t += y; return y; });
    return o.map(function (x) { return x / t; });
  }
  function neff(rm, kind, cell) { var n = 0; for (var k in rm.nc) if (k[0] === kind) n += rm.nc[k] * kapOf(k.slice(1), cell); return n; }
  function meanCurve(w, curveOf) { var o = new Array(NB), i, b; for (b = 0; b < NB; b++) o[b] = 0; for (i = 0; i < w.length; i++) { if (w[i] < 1e-4) continue; var c = curveOf(i); for (b = 0; b < NB; b++) o[b] += w[i] * c[b]; } return o; }
  var memo = typeof WeakMap === 'function' ? new WeakMap() : null;
  function post(rm, kind, cell) { // cached per state version
    var M = memo && memo.get(rm); if (!M || M.ver !== rm.ver) { M = { ver: rm.ver, p: {} }; if (memo) memo.set(rm, M); }
    var k = kind + cell; return M.p[k] || (M.p[k] = posterior(kind === 'F' ? rm.LF : kind === 'R' ? rm.LR : rm.LB, kind === 'F' ? GF : kind === 'R' ? GR : GB, cell));
  }
  function contCurve(rm, cell, fx, adj) {
    var w = post(rm, 'F', cell), d = adj && adj.call || 0;
    return meanCurve(w, function (i) { return contAt(GF[i], fx, cell, d); });
  }
  function tiltAir(c, m) { return c.map(function (x, b) { return S[b] < 0.7 ? Math.min(0.95, x * m) : x; }); }
  function raiseCurve(rm, cell, adj) { var c = meanCurve(post(rm, 'R', cell), function (i) { return GR[i].c; }); return adj && adj.bluff ? tiltAir(c, adj.bluff) : c; }
  function betCurve(rm, cell, adj) { var c = meanCurve(post(rm, 'B', cell), function (i) { return GB[i].c; }); return adj && adj.bluff ? tiltAir(c, adj.bluff) : c; }
  function tr(x, n) { return (1 - TREM) * x + TREM / n; }
  /* probability of an action category (0 fold, 1 passive, 2 aggressive) per strength bin at a spot {st, nb, cx, fx, canRaise} */
  function catCurve(rm, sp, cat, adj) {
    if (sp.nb === 0) { var B = betCurve(rm, '' + sp.st + sp.cx, adj); return B.map(function (x) { return tr(cat === 2 ? x : 1 - x, 2); }); }
    var cell = '' + sp.st + Math.min(2, sp.nb), F = contCurve(rm, cell, sp.fx, adj), R = sp.canRaise ? raiseCurve(rm, cell, adj) : null, n = R ? 3 : 2;
    return F.map(function (c, b) { var r = R ? R[b] : 0; return tr(cat === 2 ? r : cat === 1 ? (1 - r) * c : (1 - r) * (1 - c), n); });
  }
  function confOf(rm, kind, cell, C2) { var n = neff(rm, kind, cell) + CFG.nPrior; return n / (n + (C2 && C2.n0 !== undefined ? C2.n0 : CFG.n0)); }
  /* solver lock (plain data; js/ai/solver.js mdlStrat) for the opponent's nodes on street st, cx = its betting context */
  function lockFor(rm, st, cx, C2, adj) {
    var pm = C2.pmax * (adj && adj.conf !== undefined ? adj.conf : 1), c1 = st + '1', c2 = st + '2', cb = '' + st + cx, r3 = function (c) { return c.map(function (x) { return Math.round(x * 1e4) / 1e4; }); };
    var q = function (x) { return C2.noq ? 1 : Math.min(1, 2 * x); }; // full weight unless the model predicts worse than the equilibrium
    return { FX: FX, NB: NB, tr: TREM, F1: FX.map(function (f) { return r3(contCurve(rm, c1, f, adj)); }), F2: FX.map(function (f) { return r3(contCurve(rm, c2, f, adj)); }),
      R1: r3(raiseCurve(rm, c1, adj)), R2: r3(raiseCurve(rm, c2, adj)), B: r3(betCurve(rm, cb, adj)), sz: Math.exp(rm.sz[1] / rm.sz[0]),
      p1: pm * q(rm.qF) * confOf(rm, 'F', c1, C2), p2: pm * q(rm.qF) * confOf(rm, 'F', c2, C2), pB: pm * q(rm.qB) * confOf(rm, 'B', cb, C2) };
  }
  /* live scoring of one observed action: pm / pe = the model's and the equilibrium's predictive probability of its category */
  function score(rm, facing, pm, pe) {
    var k = facing ? 'qF' : 'qB', a = Math.max(CFG.eqMin, pm), b = Math.max(CFG.eqMin, pe), q = rm[k];
    q = q * a / (q * a + (1 - q) * b); rm[k] = Math.round(1e4 * ((1 - CFG.qShare) * q + CFG.qShare * CFG.q0)) / 1e4;
    var d = Math.log(a / b); rm.dn++; rm.dS += (d - rm.dS) * 0.12; rm.dL += (d - rm.dL) / Math.min(rm.dn + 5, 150);
    rm.dS = Math.round(rm.dS * 1e4) / 1e4; rm.dL = Math.round(rm.dL * 1e4) / 1e4;
  }
  /* the postflop heads-up actions of `seat` in a finished hand: [{idx, st, nb, cx, fx, canRaise, cat, size, board}] */
  function spots(h, seat) {
    var N = h.p.length, out = [], live = 0, fold = {}, st = 0, nb = 0, init = -1, next = -1, chk = false, board = null, lx = 0, k, a;
    for (k = 0; k < N; k++) if (h.p[k].inHand) live++;
    for (k = 0; k < h.actions.length; k++) {
      a = h.actions[k];
      if (a.type === 'deal') { st = a.street; nb = 0; chk = false; board = a.board; lx = 0; if (next >= 0) init = next; next = -1; continue; }
      if (a.seat < 0 || a.type === 'sb' || a.type === 'bb' || a.type === 'ante' || a.type === 'return') continue;
      var ag = a.type === 'bet' || a.type === 'raise', fc = a.facing || 0;
      if (st > 0 && live === 2 && a.seat === seat && board) {
        var stk = (a.add || 0), sp = { idx: k, st: st, nb: nb, cx: init === seat ? 0 : chk ? 1 : 2, fx: fc > 0 ? fc / Math.max(1, a.pot - fc) : 0, canRaise: !lx, cat: a.type === 'fold' ? 0 : ag ? 2 : 1, board: board.slice(0, 2 + st) };
        if (ag && nb === 0) sp.size = (a.add || 0) / Math.max(1, a.pot);
        if (sp.nb > 0 !== fc > 0) sp = null; if (sp) out.push(sp);
      }
      if (a.type === 'fold') { fold[a.seat] = 1; live--; }
      if (ag) { nb++; next = a.seat; lx = a.allIn ? 1 : 0; }
      if (a.type === 'check') chk = true;
    }
    return out;
  }
  /* end of hand: w0 = the player's range (per combo) when the flop came, shown = its combo or -1, dead = cards it cannot hold */
  function endHand(rm, h, seat, w0, shown, dead) {
    var C = P.Cards, NC = C.NCOMBO, k, i, j, b, key, fast = (rm.dn > 12 && rm.dS < -0.08 && rm.dS < rm.dL - 0.08) , dec = Math.min(fast ? CFG.decayFast : CFG.decay, CFG.decay - CFG.spGain * Math.max(0, Math.min(1, (CFG.spThr - (rm.sp || 0)) / 0.3)));
    [rm.LF, rm.LR, rm.LB].forEach(function (L) { for (key in L) for (i = 0; i < L[key].length; i++) L[key][i] = Math.round(L[key][i] * dec * 1e3) / 1e3; });
    for (key in rm.nc) rm.nc[key] = Math.round(rm.nc[key] * dec * 1e3) / 1e3;
    rm.n++;
    var sp = spots(h, seat);
    if (sp.length && w0) {
      var bins = [], lik = [];
      sp.forEach(function (x) {
        var str = P.Equity.comboStrengths(x.board).str, bb = new Uint8Array(NC), cv = catCurve(rm, x, x.cat, null), l = new Float32Array(NC);
        for (var c = 0; c < NC; c++) { bb[c] = bin(str[c]); l[c] = cv[bb[c]]; }
        bins.push(bb); lik.push(l);
      });
      for (i = 0; i < sp.length; i++) {
        var W = new Float64Array(NB), tw = 0, x = sp[i], B = bins[i];
        if (shown >= 0) { W[B[shown]] = 1; tw = 1; }
        else for (k = 0; k < NC; k++) {
          var w = w0[k]; if (!(w > 1e-6) || dead[C.COMBO_A[k]] || dead[C.COMBO_B[k]]) continue;
          for (j = 0; j < sp.length; j++) if (j !== i) w *= lik[j][k];
          W[B[k]] += w; tw += w;
        }
        if (!(tw > 0)) continue;
        for (b = 0; b < NB; b++) W[b] /= tw;
        // surprise: standardised log score of the action under the model itself (mean 0 while the model is right); a run of
        // surprises = the player changed, and old evidence is dropped fast until the predictions fit again
        var pc = [0, 1, 2].map(function (ct) { if ((x.nb === 0 && ct === 0) || (ct === 2 && x.nb > 0 && !x.canRaise)) return 0; var cc = catCurve(rm, x, ct, null), t2 = 0; for (b = 0; b < NB; b++) t2 += W[b] * cc[b]; return t2; }), mu = 0, v2 = 0;
        pc.forEach(function (y) { if (y > 0) mu += y * Math.log(y); }); pc.forEach(function (y) { if (y > 0) v2 += y * Math.pow(Math.log(y) - mu, 2); });
        rm.sp = Math.round(1e4 * (0.9 * (rm.sp || 0) + 0.1 * Math.max(-3, Math.min(3, (Math.log(Math.max(1e-3, pc[x.cat])) - mu) / Math.sqrt(v2 + 0.05))))) / 1e4;
        var add = function (L, G, cell, lk) { var row = L[cell] || (L[cell] = G.map(function () { return 0; })), g, m = -1e9, v = []; for (g = 0; g < G.length; g++) { var s = 0, cv2 = lk(g); for (b = 0; b < NB; b++) if (W[b] > 0) s += W[b] * cv2(b); v.push(Math.log(Math.max(1e-4, s))); if (v[g] > m) m = v[g]; } for (g = 0; g < G.length; g++) row[g] = Math.round((row[g] + v[g] - m) * 1e3) / 1e3; };
        var bump = function (kk) { rm.nc[kk] = (rm.nc[kk] || 0) + 1; };
        if (x.nb === 0) { var cb = '' + x.st + x.cx; add(rm.LB, GB, cb, function (g) { var c = GB[g].c; return function (b2) { return tr(x.cat === 2 ? c[b2] : 1 - c[b2], 2); }; }); bump('B' + cb); }
        else {
          var cf = '' + x.st + Math.min(2, x.nb), F0 = contCurve(rm, cf, x.fx), R0 = x.canRaise ? raiseCurve(rm, cf) : null, n = R0 ? 3 : 2;
          if (x.cat !== 2) { add(rm.LF, GF, cf, function (g) { var c = contAt(GF[g], x.fx, cf); return function (b2) { return tr((1 - (R0 ? R0[b2] : 0)) * (x.cat === 1 ? c[b2] : 1 - c[b2]), n); }; }); }
          bump('F' + cf);
          if (R0) { add(rm.LR, GR, cf, function (g) { var r = GR[g].c; return function (b2) { return tr(x.cat === 2 ? r[b2] : (1 - r[b2]) * (x.cat === 1 ? F0[b2] : 1 - F0[b2]), n); }; }); bump('R' + cf); }
        }
        if (x.size > 0.05 && x.size < 6) { rm.sz[0] = rm.sz[0] * 0.95 + 1; rm.sz[1] = rm.sz[1] * 0.95 + Math.log(x.size); }
      }
    }
    rm.ver++;
  }
  P.RespModel = { CFG: CFG, NB: NB, FX: FX, GF: GF, GR: GR, setPrior: function (x) { PRI = x; }, GB: GB, get: get, fresh: fresh, bin: bin, catCurve: catCurve, contCurve: contCurve, raiseCurve: raiseCurve, betCurve: betCurve,
    lockFor: lockFor, score: score, spots: spots, endHand: endHand, post: post };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
