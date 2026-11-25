/* Local Best Response (Lisy & Bowling 2017, arXiv:1612.07547) against the Elite tier, heads-up.
   LBR.make(set, P, seat, game, seed) -> bench object (see lib.js).

   Range: LBR keeps a belief over the opponent's 1326 combos (uniform minus its own cards at the start of the hand,
   board cards removed as they come). Before each opponent action is applied, the belief is multiplied by the
   opponent policy's probability of that action with every combo (Bayes):
     - preflop: P.Elite.decide is re-run with the opponent's hole cards replaced by one representative combo of
       each of the 169 classes (Elite's chart/exploit/call-off code returns its action probabilities in
       meta.probs, so no sampling is needed; the main game RNG and Elite's caches are saved and restored).
       Probabilities are pooled into fold / passive (check, call) / aggressive (any bet or raise) - sizes are
       not distinguished.
     - postflop: Elite's real-time solve for the decision it just made is read back (store.lastSolve:
       rootRangeStrategy = probability of every root action for every combo the solve contains), with Elite's
       aggression lean re-applied. The observed action is matched to the root action of the same kind / nearest
       size. Since Stage 1 that solve (lastSolve.sol) never contains Elite's real hand unless the range itself
       does (Elite re-solves with its hand forced in separately when needed, lastSolve.decSol), so every combo is
       read honestly: tail combos take their residual bucket's strategy (solver H.map), anything unmapped the
       range-weighted average.
     - if Elite fell back to the reads engine postflop, the 169-class probe is used instead.
   Decision: for every action in the action set LBR computes its EV assuming that after a call/check the hand
   is checked down, and that after a bet/raise Elite folds with the probability its policy gives at that node
   (any non-fold counts as a call, then checked down) - exactly the LBR assumption of the paper:
       EV(fold) = 0, EV(call) = sum_c w_c (eq_c (pot + toCall) - toCall),
       EV(raise to X) = sum_c w_c [ f_c pot + (1 - f_c)(eq_c (pot + add + oppCall) - add) ].
   f_c comes from a hypothetical: the game is cloned (state, range tracker, Elite's hand beliefs), LBR's raise is
   applied there through the same Elite observation hooks the real game uses (Elite.preAct/postAct, including its
   observation solve), then Elite decides in the clone (one real solve postflop, 169-class probe preflop) and its
   fold probability per combo is read. The clone's Elite hole cards are set to LBR's most likely combo, not the real ones.
   eq_c: exact on the river and turn, 150 shared random turn+river run-outs on the flop, the precomputed class-vs-class
   preflop equity table preflop.
   Action sets (postflop letters; preflop is {fold, call} as in the paper's cheaper variants, add '+j' to also allow
   a preflop all-in): f fold, c check/call, h half-pot, p pot, a all-in.  e.g. 'fcpa', 'fchpa', 'fcpa+j'. */
var LBR = (function () {
  'use strict';
  function make(set, P, seat, game, seed) {
    var TABMODE = (globalThis.BENCH && BENCH.args.lbrtab) || 'map';
    var En = P.Engine, C = P.Cards, R = P.Ranges, E = P.Eval, NC = C.NCOMBO, CA = C.COMBO_A, CB = C.COMBO_B;
    var parts = set.split('+'), post = parts[0], pfJam = parts.indexOf('j') > 0;
    var rng = new P.RNG(seed >>> 0 || 11);
    var me = { set: set, w: null, handId: -1, rng: rng, stats: { decisions: 0, probes: 0, hypo: 0, fallbackObs: 0, ms: 0, raises: 0, calls: 0, folds: 0 } };
    function opp(h) { for (var i = 0; i < h.p.length; i++) if (i !== seat && h.p[i].inHand) return i; return -1; }
    function initHand(h) {
      me.handId = h.id; me.w = new Float64Array(NC);
      var a = h.holes[seat][0], b = h.holes[seat][1];
      for (var k = 0; k < NC; k++) me.w[k] = (CA[k] === a || CA[k] === b || CB[k] === a || CB[k] === b) ? 0 : 1;
    }
    function deadMask(h) { var d = new Uint8Array(52); d[h.holes[seat][0]] = 1; d[h.holes[seat][1]] = 1; h.board.forEach(function (c) { d[c] = 1; }); return d; }
    function normW(h) {
      var d = deadMask(h), w = new Float64Array(NC), t = 0, k;
      for (k = 0; k < NC; k++) if (!d[CA[k]] && !d[CB[k]]) { w[k] = me.w[k]; t += w[k]; }
      if (t <= 0) { for (k = 0; k < NC; k++) if (!d[CA[k]] && !d[CB[k]]) { w[k] = 1; t++; } }
      for (k = 0; k < NC; k++) w[k] /= t;
      return w;
    }
    function catOf(action, L) {
      if (action.type === 'fold') return 'f';
      if (action.type === 'check' || action.type === 'call' || !L.canRaise || (action.to || 0) <= L.currentBet) return 'p';
      return 'a';
    }
    function catProbs(probs) { // meta.probs (Elite chart / call-off / Brain classes) -> {f, p, a}
      var o = { f: 0, p: 0, a: 0 };
      for (var k in probs) {
        var v = +probs[k] || 0;
        if (k === 'fold') o.f += v; else if (k === 'check' || k === 'call' || k.indexOf('check') === 0 || k.indexOf('call') === 0) o.p += v; else o.a += v;
      }
      var t = o.f + o.p + o.a; if (t > 0) { o.f /= t; o.p /= t; o.a /= t; }
      return o;
    }
    function storeOf(g, eSeat) { return g.eliteStores[eSeat] || (g.eliteStores[eSeat] = {}); } // Elite's own store
    /* run Elite.decide on game-like g for each of the 169 classes; returns Float64Array(169*3) of f/p/a */
    function probeClasses(g, eSeat) {
      var h = g.state.hand, bot = g.bots[eSeat], dead = deadMask(h), out = new Float64Array(169 * 3).fill(-1);
      for (var q = 0; q < h.p.length; q++) if (q !== seat && q !== eSeat && h.p[q].inHand) { /* HU only */ }
      var save = h.holes[eSeat], rs = g.aiRng.s, S = storeOf(g, eSeat), ls = S.lastSolve;
      for (var c = 0; c < 169; c++) {
        var list = C.CLASS_COMBO_LIST[c], combo = -1;
        for (var j = 0; j < list.length; j++) if (!dead[CA[list[j]]] && !dead[CB[list[j]]]) { combo = list[j]; break; }
        if (combo < 0) continue;
        h.holes[eSeat] = [CA[combo], CB[combo]];
        g.aiRng.s = rs;
        var d = P.Elite.decide(bot, g.eliteView(eSeat)); me.stats.probes++;
        var cp = catProbs(d.meta.probs || {});
        out[c * 3] = cp.f; out[c * 3 + 1] = cp.p; out[c * 3 + 2] = cp.a;
      }
      h.holes[eSeat] = save; g.aiRng.s = rs; S.lastSolve = ls;
      return out;
    }
    function classLik(out, cat) { // per-combo likelihood from class probe
      var ci = cat === 'f' ? 0 : cat === 'p' ? 1 : 2, lik = new Float64Array(NC);
      for (var k = 0; k < NC; k++) { var v = out[C.COMBO_CLASS[k] * 3 + ci]; lik[k] = v < 0 ? 1 : v; }
      return lik;
    }
    /* per-combo probability of each root action from a solve, honest about Elite's own hand (see header) */
    function solveTable(g, sol, eSeat) {
      var rr = sol.rootRangeStrategy(), Hh = rr.H, A = rr.A, bot = g.bots[eSeat];
      var acts = rr.acts, gear = bot.psyche.eliteGear, lean = (bot.p.aggTilt || 0) + ((gear ? gear.aggr : 1) - 1);
      var tab = new Float64Array(NC * A).fill(-1), avg = new Float64Array(A), tw = 0, map = Hh.map || Hh.pos, prs = [];
      for (var hh = 0; hh < Hh.n; hh++) {
        var pr = [], t = 0, a;
        for (a = 0; a < A; a++) { var p = rr.st[hh * A + a]; var k = acts[a].kind; if (lean && (k === 'bet' || k === 'raise' || k === 'allin')) p *= 1 + lean; pr.push(p); t += p; }
        for (a = 0; a < A; a++) pr[a] = t > 0 ? pr[a] / t : 1 / A;
        var wgt = Hh.w[hh];
        for (a = 0; a < A; a++) avg[a] += wgt * pr[a];
        tw += wgt; prs.push(pr);
      }
      for (var a2 = 0; a2 < A; a2++) avg[a2] = tw > 0 ? avg[a2] / tw : 1 / A;
      if (TABMODE === 'pos' || TABMODE === 'near') { // investigation: Phase 0 style belief (literal kept combos only, everything else the average)
        var cnt = new Int32Array(Hh.n); for (k = 0; k < NC; k++) if (map[k] >= 0) cnt[map[k]]++;
        for (k = 0; k < NC; k++) if (Hh.pos[k] >= 0 && cnt[Hh.pos[k]] <= 1) for (a = 0; a < A; a++) tab[k * A + a] = prs[Hh.pos[k]][a];
      } else for (var k = 0; k < NC; k++) if (map[k] >= 0) for (a = 0; a < A; a++) tab[k * A + a] = prs[map[k]][a];
      if (TABMODE === 'near') { // investigation: combos without their own entry take the nearest-strength entry (a proxy for residual buckets)
        var strN = P.Equity.comboStrengths(g.state.hand.board).str, have = [];
        for (var kq = 0; kq < NC; kq++) if (tab[kq * A] >= 0) have.push(kq);
        have.sort(function (p1, p2) { return strN[p1] - strN[p2]; });
        if (have.length) for (kq = 0; kq < NC; kq++) if (tab[kq * A] < 0) {
          var lo = 0, hi = have.length - 1, v = strN[kq];
          while (lo < hi) { var mid = (lo + hi) >> 1; if (strN[have[mid]] < v) lo = mid + 1; else hi = mid; }
          if (lo > 0 && Math.abs(strN[have[lo - 1]] - v) < Math.abs(strN[have[lo]] - v)) lo--;
          for (var aq = 0; aq < A; aq++) tab[kq * A + aq] = tab[have[lo] * A + aq];
        }
      }
      return { tab: tab, avg: avg, A: A, acts: acts };
    }
    function matchAct(acts, action) {
      var best = -1, bd = 1e18;
      for (var a = 0; a < acts.length; a++) {
        var k = acts[a].kind;
        if (action.type === 'fold') { if (k === 'fold') return a; continue; }
        if (action.type === 'check' || action.type === 'call') { if (k === 'check' || k === 'call') return a; continue; }
        if (k === 'fold' || k === 'check' || k === 'call') continue;
        var d = Math.abs(acts[a].to - action.to); if (d < bd) { bd = d; best = a; }
      }
      return best;
    }
    function tableLik(T, ai) {
      var lik = new Float64Array(NC);
      for (var k = 0; k < NC; k++) { var v = T.tab[k * T.A + ai]; lik[k] = v < 0 ? T.avg[ai] : v; }
      return lik;
    }
    /* likelihood of the opponent's (about to be applied) action for every combo */
    function actionLik(g, eSeat, action) {
      var st = g.state, h = st.hand, L = En.legal(st);
      if (h.street > 0) {
        var S = storeOf(g, eSeat), last = S.lastSolve;
        if (last && last.handId === h.id && last.actionIndex === h.actions.length && last.actor === eSeat && last.sol && !last.sol.forced) {
          var T = solveTable(g, globalThis.LBR_LEAK_CTRL ? last.decSol : (last.xsol || last.sol), eSeat), ai = matchAct(T.acts, action); // (LBR_LEAK_CTRL: deliberate leak, negative control for lbr_leak.js only)
          if (ai >= 0) return tableLik(T, ai);
        }
        me.stats.fallbackObs++;
      }
      return classLik(probeClasses(g, eSeat), catOf(action, L));
    }
    me.observe = function (g, actor, action) {
      var h = g.state.hand;
      if (me.handId !== h.id) initHand(h);
      if (actor === seat) return;
      var t0 = Date.now();
      var lik = actionLik(g, actor, action);
      if (globalThis.LBR_TRACE) globalThis.LBR_TRACE.push({ k: 'obs', i: h.actions.length, v: Array.prototype.slice.call(lik) }); // leak test (lbr_leak.js)
      for (var k = 0; k < NC; k++) me.w[k] *= lik[k];
      var t = 0; for (k = 0; k < NC; k++) t += me.w[k];
      if (t < 1e-12) initHand(h); // belief collapsed (should not happen): restart from uniform
      me.stats.ms += Date.now() - t0;
    };

    /* ---------- hypothetical: clone the game, apply LBR's action, ask Elite for its fold probability per combo */
    function shadowOf(g, eSeat, w) {
      var sh = Object.create(g);
      sh.state = JSON.parse(JSON.stringify(g.state));
      // Elite's own (per-bot) tracker and store are copied; its stats are only read during a hand
      g.worldFor(eSeat); // make sure its tracker exists and is synced
      var t0 = g.botTrackers[eSeat], tr = Object.create(Object.getPrototypeOf(t0));
      tr.stats = t0.stats; tr.w = t0.w.map(function (a) { return Float32Array.from(a); }); tr.handId = t0.handId; tr.processed = t0.processed;
      sh.botTrackers = {}; sh.botTrackers[eSeat] = tr;
      var S = storeOf(g, eSeat), S2 = {};
      for (var k in S) S2[k] = S[k];
      if (S.hand) S2.hand = { id: S.hand.id, init: S.hand.init, b: S.hand.b ? S.hand.b.map(function (a) { return a ? Float32Array.from(a) : a; }) : S.hand.b };
      sh.eliteStores = {}; sh.eliteStores[eSeat] = S2;
      sh.aiRng = new P.RNG(g.aiRng.s);
      // the clone's Elite holds LBR's most likely combo, never the real one
      var best = -1, bw = -1; for (var c = 0; c < NC; c++) if (w[c] > bw) { bw = w[c]; best = c; }
      sh.state.hand.holes[eSeat] = [CA[best], CB[best]];
      return sh;
    }
    function foldProbs(g, eSeat, action, w) {
      var sh = shadowOf(g, eSeat, w), st = sh.state;
      var pend = P.Elite.preAct(sh.eliteView(eSeat), action);
      En.act(st, action);
      if (pend) P.Elite.postAct(sh.eliteView(eSeat), pend);
      me.stats.hypo++;
      var h = st.hand, f = new Float64Array(NC);
      if (h.done || h.toAct !== eSeat) return f; // opponent cannot respond (all-in etc.): never folds
      if (h.street > 0) {
        var d = P.Elite.decide(sh.bots[eSeat], sh.eliteView(eSeat)), S = storeOf(sh, eSeat), last = S.lastSolve;
        if (last && last.handId === h.id && last.actionIndex === h.actions.length && last.actor === eSeat && last.sol && !last.sol.forced) {
          var T = solveTable(sh, last.xsol || last.sol, eSeat), fi = -1;
          for (var a = 0; a < T.acts.length; a++) if (T.acts[a].kind === 'fold') fi = a;
          if (fi < 0) return f;
          return tableLik(T, fi);
        }
      }
      return classLik(probeClasses(sh, eSeat), 'f');
    }

    /* ---------- equities of LBR's hand vs every combo (check-down) */
    function equities(h, w) {
      var eq = new Float64Array(NC), hole = h.holes[seat], bd = h.board, k;
      if (bd.length === 0) {
        var my = C.classOf(hole[0], hole[1]), one = new Float32Array(169), row = new Float64Array(169);
        for (var j = 0; j < 169; j++) { one[j] = 1; row[j] = R.eqVsClassWeights(my, one); one[j] = 0; }
        for (k = 0; k < NC; k++) if (w[k] > 0) eq[k] = row[C.COMBO_CLASS[k]];
        return eq;
      }
      var dead = deadMask(h), deck = []; for (var c = 0; c < 52; c++) if (!dead[c]) deck.push(c);
      var need = 5 - bd.length, runs = [];
      if (need === 0) runs.push([]);
      else if (need === 1) deck.forEach(function (x) { runs.push([x]); });
      else { for (var t = 0; t < 150; t++) { var a = deck[rng.int(deck.length)], b; do { b = deck[rng.int(deck.length)]; } while (b === a); runs.push([a, b]); } }
      var mine = runs.map(function (r) { return E.evaluate([hole[0], hole[1]].concat(bd, r), 7); });
      var cards = [0, 0].concat(bd, need ? new Array(need) : []);
      for (k = 0; k < NC; k++) {
        if (w[k] <= 0) continue;
        var x = CA[k], y = CB[k], s = 0, n = 0;
        cards[0] = x; cards[1] = y;
        for (var ri = 0; ri < runs.length; ri++) {
          var r = runs[ri];
          if (need >= 1 && (r[0] === x || r[0] === y)) continue;
          if (need === 2 && (r[1] === x || r[1] === y)) continue;
          for (var q = 0; q < need; q++) cards[2 + bd.length + q] = r[q];
          var o = E.evaluate(cards, 7);
          s += mine[ri] > o ? 1 : mine[ri] === o ? 0.5 : 0; n++;
        }
        eq[k] = n ? s / n : 0.5;
      }
      return eq;
    }

    me.act = function (g, s) {
      var t0 = Date.now(), st = g.state, h = st.hand, L = En.legal(st), e = opp(h);
      if (me.handId !== h.id) initHand(h);
      me.stats.decisions++;
      var w = normW(h), eq = equities(h, w), pot = L.pot, k;
      var EQ = 0; for (k = 0; k < NC; k++) EQ += w[k] * eq[k];
      var opts = [];
      if (L.toCall > 0) opts.push({ a: { type: 'fold' }, ev: 0 });
      opts.push({ a: { type: L.toCall > 0 ? 'call' : 'check' }, ev: EQ * (pot + L.toCall) - L.toCall });
      var letters = h.street === 0 ? (pfJam ? 'a' : '') : post.replace(/[fc]/g, '');
      if (L.canRaise) {
        var tos = {};
        letters.split('').forEach(function (ch) {
          var to = ch === 'a' ? L.maxTo : L.currentBet + (ch === 'h' ? 0.5 : 1) * (pot + L.toCall);
          to = Math.round(Math.max(L.minTo, Math.min(L.maxTo, to)));
          if (to >= 0.9 * L.maxTo) to = L.maxTo;
          if (to > L.currentBet) tos[to] = 1;
        });
        var eTot = st.seats[e].stack + h.p[e].bet;
        Object.keys(tos).map(Number).forEach(function (to) {
          var act = { type: 'raise', to: to }, f = foldProbs(g, e, act, w);
          if (globalThis.LBR_TRACE) globalThis.LBR_TRACE.push({ k: 'fold', i: h.actions.length, to: to, v: Array.prototype.slice.call(f) });
          var X = Math.min(to, eTot), add = X - L.myBet, oc = X - h.p[e].bet, ev = 0, fav = 0;
          for (var c = 0; c < NC; c++) if (w[c] > 0) { ev += w[c] * (f[c] * pot + (1 - f[c]) * (eq[c] * (pot + add + oc) - add)); fav += w[c] * f[c]; }
          opts.push({ a: act, ev: ev, fav: fav });
        });
      }
      var best = opts[0]; opts.forEach(function (o) { if (o.ev > best.ev + 1e-9) best = o; });
      if (globalThis.LBR_DEBUG) { // evaluator-side diagnostics only (reads the real hole cards AFTER the decision is made)
        var hc = h.holes[e], rc = C.comboIndex(hc[0], hc[1]), nv = 0; for (k = 0; k < NC; k++) if (w[k] > 0) nv++;
        globalThis.LBR_DEBUG.push({ street: h.street, relMass: w[rc] * nv, eqTrue: eq[rc], eqRange: EQ, opts: opts.map(function (o) { return o.a.type + (o.a.to ? o.a.to : '') + ':' + Math.round(o.ev); }), pick: best.a.type, pickTo: best.a.to || 0, fav: opts.map(function (o) { return o.fav === undefined ? -1 : +o.fav.toFixed(3); }), evs: opts.map(function (o) { return +(o.ev / g.state.bb).toFixed(3); }), potBB: pot / g.state.bb, toCallBB: L.toCall / g.state.bb });
      }
      if (best.a.type === 'raise') me.stats.raises++; else if (best.a.type === 'fold') me.stats.folds++; else me.stats.calls++;
      me.stats.ms += Date.now() - t0;
      if (globalThis.LBR_TRACE) globalThis.LBR_TRACE.push({ k: 'act', i: h.actions.length, v: opts.map(function (o) { return o.ev; }), a: best.a });
      return best.a;
    };
    me.handEnd = function () { };
    me.diag = function () { var o = {}; for (var k in me.stats) o['lbr.' + k] = me.stats[k]; return o; };
    return me;
  }
  return { make: make };
})();
