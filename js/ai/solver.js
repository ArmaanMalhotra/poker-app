/* Real-time postflop subgame solver (used by the Elite tier, js/ai/elite.js).

   Vectorised Discounted CFR (Brown & Sandholm 2019, alpha 1.5 / beta 0 / gamma 2) over all players' whole
   ranges at once, the way commercial solvers and Libratus/Pluribus-style real-time search work:
   - the subgame starts at the *actual* decision point (real pot, real bet sizes), so an opponent's odd sizing
     never has to be "translated"; later nodes use an abstract set of bet sizes and are re-solved when reached;
   - showdowns are evaluated for all hand pairs in O(n) per board with the sorted-rank sweep (card removal
     handled with per-card running sums);
   - river spots are solved exactly. On the flop and turn the search is depth-limited (Stage 2.2):
       leaf 'eq' : the end of the street is valued by equity over the remaining run-outs (= check-down; the old leaf);
       leaf 'k4' : Pluribus / Modicum depth-limited leaves (Brown, Sandholm & Amos 2018; Brown & Sandholm 2019).
                   At every leaf where both players still have chips, each player picks one of k = 4 continuation
                   strategies for the rest of the hand - blueprint, fold-biased, call-biased, raise-biased (the
                   biased ones multiply those actions by 5 and renormalise) - as an extra simultaneous decision per
                   hand. The "blueprint" is a cheap fixed-strategy model of the remaining betting: one round of
                   bet (CONT.beta pot) / call / fold on each run-out, driven by the hand's strength on that run-out.
                   Its value is exact in O(n) per run-out (three-channel sorted sweep, see leafVals).
     and optionally `depth` extra streets are solved exactly: the street end becomes a chance node over the next
     card (all cards, or a stratified sample = coarse card abstraction) followed by that street's betting tree;
   - an all-in is valued by equity over the remaining run-outs.
   - safe re-solving (Brown & Sandholm 2017, "Safe and Nested Subgame Solving"; Burch et al. 2014 Resolve gadget):
     spec.gadget = {p, alt} puts an opt-out in front of player p's root range: each of p's hands can take its value
     from the earlier solve (alt, the best it could get with an in-abstraction action) instead of entering, so the
     re-solved strategy cannot be exploited by choosing which hands take an off-tree action.
   - anytime: run() can be called repeatedly (iterations accumulate) and stops on an iteration cap, a wall-clock
     budget or a cancel callback; the average strategy is always the best strategy so far.
   Players: 0 = out of position (acts first on the street), 1 = in position.

   solve(spec) -> { actions:[{kind,to}], strat(handIndexOrCombo) -> probs[], rootProbs(comboIdx), ev, iters, ms, ... }
   spec = { board:[cards], pot, bets:[b0,b1], stacks:[s0,s1], toAct:0|1, lastRaise, raises, checked,
            ranges:[Float32Array(1326), Float32Array(1326)], must:[combo0, combo1] (always kept), iters, maxHands,
            resid (residual buckets for the tail beyond maxHands, see buildHands), msBudget, cancel (fn -> true stops),
            sizes:{bet:[...], raise:[...]} (current street), sizesBy:{street:{...}} (later streets), rootSizes (root only),
            extraTo:[to] (exact root sizes), leaf:'eq'|'k4', depth (extra streets), chanceN:{street:n} (sampled cards),
            gadget:{p, alt:Float64Array(1326)}, flopRunouts, rng }

   Solver3 (below): the 3-player version (factorised showdown, round-start rooting, k = 4 leaves); see its header. */
(function solverModule(P) {
  'use strict';
  // source kept for the browser's solve worker (js/ai/compute.js builds it from these module functions)
  if (!Object.prototype.hasOwnProperty.call(P, 'SRC')) P.SRC = {};
  P.SRC.solver = solverModule;
  var C = P.Cards, E = P.Eval, NC = C.NCOMBO, CA = C.COMBO_A, CB = C.COMBO_B;

  var SIZES = { // pot fractions per street; all-in is added when stacks allow and it is a sensible size (JAM_MAX)
    1: { bet: [0.33, 0.75], raise: [3.0] },
    2: { bet: [0.5, 1.0], raise: [3.0] },
    3: { bet: [0.33, 0.75, 1.5], raise: [3.0] }
  };
  var MAX_RAISES = 3;     // bets+raises per street before only call/fold/all-in remain
  /* M0 fixes: all-in is a bet/raise option only when it is a sensible size: the chips it adds beyond a call are at most
     JAM_MAX x the pot after that call (bet: x the pot), or a listed size already rounds up to it (>= 0.67 of the stack).
     Before, it was always offered, and at 200bb Elite shoved 50-100x the pot (199bb into 2bb). Calling an all-in is
     always possible. spec.jamMax overrides (Infinity = the old tree); threshold chosen by sim/bench/diag/allin_spr.js:
     8-12 match the old tree up to SPR 12 and beat it at SPR 40; 12 keeps every 20bb heads-up tree identical (SPR <= 9.5). */
  var JAM_MAX = 12;
  var ROUND = 5;
  /* continuation ("blueprint") model at k4 leaves: on each run-out, a hand's strength q is its equity on the final
     board against the other player's root range; the first player bets beta*pot with value hands (q above vThr) and
     some bluffs (q below bluffQ); facing a bet a hand calls when q is above callThr (pot odds / MDF at beta = 0.66).
     bias = the x5 multiplier of the biased continuations. Low SPR (stack behind <= jamSpr x pot): the continuation
     bet is all-in instead, called only above jamCallThr (pot odds of a ~1.5 pot shove). */
  var CONT = { k: 4, beta: 0.66, bias: 5, vThr: 0.72, vW: 0.045, betMax: 0.92, bluffQ: 0.2, bluffW: 0.035, bluffP: 0.38, callThr: 0.42, callW: 0.07,
    jamSpr: 2, jamCallThr: 0.6, jamVThr: 0.7, jamBluffP: 0.3 };
  var KL = 4;

  /* ------------------------------------------------------------------ hand lists
     When the range has more combos than maxHands, the heaviest (maxHands - resid) are kept as themselves and the
     rest (the low-weight tail: floor, bluffs, unlikely holdings) is not dropped: it is cut into `resid` buckets of
     equal mass by board strength (str = Equity.comboStrengths), and each bucket is played by one representative
     combo (its heaviest member) carrying the whole bucket's weight. So the solved root range keeps 100% of the
     belief mass at bucket resolution; card removal of a bucket is approximated by its representative's cards.
     H.map[k] = the solved hand that plays combo k (itself, or its bucket's representative; -1 = not in the range).
     H.pos[k] = the hand that is literally combo k (-1 if k is not itself in the list). */
  /* suit-twin key of a combo on a board: its class and, per card, how many board cards share its suit (0 and 1 merged where neither can
     make a flush any more: from the turn on; below 3 on the river). Same key = strategically the same hand but for blockers. */
  function twinKeys(board) {
    var ct = [0, 0, 0, 0], nb = board.length; board.forEach(function (c) { ct[c & 3]++; });
    function mg(n) { return nb === 5 ? (n < 3 ? 0 : n) : nb === 4 && n < 2 ? 0 : n; }
    return function (k) {
      var a = CA[k], b = CB[k], x = mg(ct[a & 3]), y = mg(ct[b & 3]), t;
      if (a >> 2 < b >> 2 || a >> 2 === b >> 2 && x < y) { t = x; x = y; y = t; }
      return P.Cards.COMBO_CLASS[k] * 64 + x * 8 + y;
    };
  }
  /* (v3 twin lists, spec.twin) the cut to maxHands merges suit-twins first. The old cut keeps the heaviest combos, and in a real range most
     combos tie at full weight, so which ones survived was decided by card number: low cards stayed, A-K went into a strength bucket.
     Here every key keeps a representative; spare places go to splitting the heaviest groups; only if there are more keys than places do
     the lightest groups share strength buckets as before. */
  function twinCut(idx, range, must, maxHands, resid, str, board) {
    var key = twinKeys(board), G = {}, L = [], k, i;
    idx.forEach(function (c) { var q = key(c), g = G[q]; if (!g) L.push(g = G[q] = { m: [], mass: 0 }); g.m.push(c); g.mass += range[c]; });
    var own = -1; if (must >= 0) L.forEach(function (g, j) { if (g.m.indexOf(must) >= 0) own = j; });
    if (own >= 0) { var go = L[own]; go.m.splice(go.m.indexOf(must), 1); go.mass -= range[must]; if (!go.m.length) L.splice(own, 1); L.push({ m: [must], mass: range[must], own: true }); }
    L.forEach(function (g) { g.m.sort(function (a, b) { return range[b] - range[a] || a - b; }); g.n = 1; });
    L.sort(function (a, b) { return (b.own ? 1 : 0) - (a.own ? 1 : 0) || b.mass - a.mass || a.m[0] - b.m[0]; });
    var R = L.length > maxHands ? Math.min(resid || 0, maxHands >> 1) : 0, tail = L.slice(maxHands - R), out = [];
    L.length = Math.min(L.length, maxHands - R);
    for (i = maxHands - R - L.length; i > 0; i--) { // the group whose representatives carry the most weight each gets another one
      var b = null; L.forEach(function (g) { if (g.n < g.m.length && (!b || g.mass / g.n > b.mass / b.n)) b = g; });
      if (!b) break; b.n++;
    }
    L.forEach(function (g) { for (i = 0; i < g.n; i++) out.push({ rep: g.m[i], mass: 0, members: [] }); var o = out.length - g.n; g.m.forEach(function (c, j) { var e = out[o + j % g.n]; e.members.push(c); e.mass += range[c]; }); });
    if (tail.length && R) {
      var T = []; tail.forEach(function (g) { g.m.forEach(function (c) { T.push(c); }); }); T.sort(function (a, b) { return str[a] - str[b] || a - b; });
      var tot = 0, cum = 0, g = null; T.forEach(function (c) { tot += range[c]; });
      T.forEach(function (c) { var gi = Math.min(R - 1, Math.floor(cum / tot * R)); if (!g || g.gi !== gi) out.push(g = { gi: gi, rep: c, mass: 0, members: [] }); g.mass += range[c]; g.members.push(c); if (range[c] > range[g.rep]) g.rep = c; cum += range[c]; });
    }
    return out;
  }
  function buildHands(range, dead, must, maxHands, resid, str, board) {
    var idx = [], k, i;
    for (k = 0; k < NC; k++) {
      if (dead[CA[k]] || dead[CB[k]]) continue;
      var w = range ? range[k] : 1;
      if (w > 1e-6 || k === must) idx.push(k);
    }
    var groups = null; // [{rep, mass, members}]
    if (maxHands && idx.length > maxHands && board && range) { groups = twinCut(idx, range, must, maxHands, resid, str, board); idx = groups.map(function (g) { return g.rep; }); }
    else if (maxHands && idx.length > maxHands) {
      idx.sort(function (a, b) { return (range[b] + (b === must ? 1e9 : 0)) - (range[a] + (a === must ? 1e9 : 0)) || a - b; });
      var R = resid && str ? Math.min(resid, maxHands >> 1) : 0, keepN = maxHands - R;
      var tail = idx.slice(keepN);
      idx.length = keepN;
      if (R > 0 && tail.length) {
        tail.sort(function (a, b) { return str[a] - str[b] || a - b; });
        var tot = 0; for (i = 0; i < tail.length; i++) tot += range[tail[i]];
        groups = [];
        var g = null, cum = 0;
        for (i = 0; i < tail.length; i++) {
          k = tail[i];
          var gi = Math.min(R - 1, Math.floor(cum / tot * R));
          if (!g || g.gi !== gi) { g = { gi: gi, rep: k, mass: 0, members: [] }; groups.push(g); }
          g.mass += range[k]; g.members.push(k);
          if (range[k] > range[g.rep]) g.rep = k;
          cum += range[k];
        }
        groups.forEach(function (gr) { idx.push(gr.rep); });
      }
    }
    idx.sort(function (a, b) { return a - b; });
    var n = idx.length, H = { n: n, combo: new Int16Array(n), c1: new Uint8Array(n), c2: new Uint8Array(n), w: new Float64Array(n), pos: new Int16Array(NC), map: new Int16Array(NC), nRep: groups ? groups.length : 0 };
    H.pos.fill(-1); H.map.fill(-1);
    for (i = 0; i < n; i++) {
      k = idx[i]; H.combo[i] = k; H.c1[i] = CA[k]; H.c2[i] = CB[k];
      H.w[i] = Math.max(range ? range[k] : 1, k === must ? 1e-4 : 0); H.pos[k] = i; H.map[k] = i;
    }
    if (groups) groups.forEach(function (gr) {
      var hi = H.pos[gr.rep];
      H.w[hi] = gr.mass;
      gr.members.forEach(function (m) { H.map[m] = hi; }); // (members other than the representative keep pos = -1)
    });
    return H;
  }

  /* ------------------------------------------------------------------ run-outs (boards completed to 5 cards)
     For every completion, each player's hands that do not touch the board are listed sorted by 7-card rank. Hands
     that touch a board card dealt inside the tree (chance nodes) are excluded like run-out cards. */
  function buildRunouts(board, Hs, nFlopSamples, rng, nRivers) {
    var dead = new Uint8Array(52), i, outs = [];
    board.forEach(function (c) { dead[c] = 1; });
    var deck = []; for (i = 0; i < 52; i++) if (!dead[i]) deck.push(i);
    var boards = [];
    if (board.length === 5) boards.push([]);
    else if (board.length === 4) {
      if (nRivers && nRivers < deck.length) { var stp = deck.length / nRivers; for (var ri = 0; ri < nRivers; ri++) boards.push([deck[Math.floor(ri * stp)]]); } // 3-way turn: a spread of rivers
      else deck.forEach(function (c) { boards.push([c]); });
    }
    else {
      // stratified: every turn card once, each with a random river (plus a second pass if more samples wanted)
      var passes = Math.max(1, Math.round(nFlopSamples / deck.length));
      for (var p = 0; p < passes; p++) deck.forEach(function (t) {
        var r; do { r = deck[rng ? rng.int(deck.length) : Math.floor(Math.random() * deck.length)]; } while (r === t);
        boards.push([t, r]);
      });
    }
    var buf = board.slice(); buf.length = 7;
    boards.forEach(function (extra) {
      var cards = board.concat(extra), ex = new Uint8Array(52);
      cards.forEach(function (c) { ex[c] = 1; });
      for (var e = 0; e < 5; e++) buf[e] = cards[e];
      var ro = { cards: cards, p: [], pol: null, polS: null, pl: null };
      Hs.forEach(function (H) {
        var v = [], r = [];
        for (var h = 0; h < H.n; h++) {
          if (ex[H.c1[h]] || ex[H.c2[h]]) continue;
          buf[5] = H.c1[h]; buf[6] = H.c2[h];
          v.push(h); r.push(E.evaluate(buf, 7));
        }
        var ord = v.map(function (x, j) { return j; }).sort(function (a, b) { return r[a] - r[b]; });
        ro.p.push({ h: Int16Array.from(ord.map(function (j) { return v[j]; })), r: Int32Array.from(ord.map(function (j) { return r[j]; })) });
      });
      outs.push(ro);
    });
    var cnt = Hs.map(function (H) { return new Float64Array(H.n); });
    outs.forEach(function (ro) { for (var q = 0; q < Hs.length; q++) { var hh = ro.p[q].h; for (var j = 0; j < hh.length; j++) cnt[q][hh[j]]++; } });
    return { list: outs, cnt: cnt, pol: false };
  }

  /* M2: precomputed sweep plan of run-out ro for traverser i against opponent o (built once, cached on the run-out):
     the hole cards of both sorted lists in sorted order (no double indirection in the hot loops), the opponent index
     (smO) and the B-list position (smB) of each A hand's same combo, and per rank group g of A (positions gs[g] ..
     gs[g+1]) the end of the strictly-lower opponent block lt[g] and of the tied block le[g]. The sweeps that use it
     perform exactly the same floating-point operations in the same order as the plain merge sweep. */
  function planOf(ro, i, o, Hi, Ho, sm) {
    var key = i * 3 + o, pl = ro.pl || (ro.pl = []);
    if (pl[key]) return pl[key];
    var A = ro.p[i], B = ro.p[o], ah = A.h, ar = A.r, bh = B.h, br = B.r, na = ah.length, nb = bh.length, q, j;
    var ac1 = new Uint8Array(na), ac2 = new Uint8Array(na), bc1 = new Uint8Array(nb), bc2 = new Uint8Array(nb), smO = new Int16Array(na), smB = new Int16Array(na);
    var posB = new Int16Array(Ho.n); posB.fill(-1);
    for (j = 0; j < nb; j++) { var oh = bh[j]; bc1[j] = Ho.c1[oh]; bc2[j] = Ho.c2[oh]; posB[oh] = j; }
    for (q = 0; q < na; q++) { var h = ah[q], s = sm[h]; ac1[q] = Hi.c1[h]; ac2[q] = Hi.c2[h]; smO[q] = s; smB[q] = s >= 0 ? posB[s] : -1; }
    var gs = [], lt = [], le = [], g = 0, jj = 0;
    while (g < na) {
      var R = ar[g], g2 = g + 1;
      while (g2 < na && ar[g2] === R) g2++;
      while (jj < nb && br[jj] < R) jj++;
      gs.push(g); lt.push(jj);
      while (jj < nb && br[jj] === R) jj++;
      le.push(jj);
      g = g2;
    }
    gs.push(na);
    return (pl[key] = { ah: ah, bh: bh, na: na, nb: nb, ac1: ac1, ac2: ac2, bc1: bc1, bc2: bc2, smO: smO, smB: smB, ng: lt.length,
      gs: Int32Array.from(gs), lt: Int32Array.from(lt), le: Int32Array.from(le) });
  }

  /* one-channel sweep: for every hand of list A, W = opponent mass it beats (+ half ties), C = compatible mass, against
     opponent weights x on one run-out (A, B = sorted lists of that run-out; sm = same-combo index, ci/co = cards) */
  function sweep1(A, B, x, ci1, ci2, co1, co2, sm, W, Cm, Sc) {
    var ah = A.h, ar = A.r, bh = B.h, br = B.r, na = ah.length, nb = bh.length, S = 0, j = 0, g = 0, q, h, o, v;
    Sc.fill(0);
    while (g < na) {
      var R = ar[g], g2 = g + 1;
      while (g2 < na && ar[g2] === R) g2++;
      while (j < nb && br[j] < R) { o = bh[j]; v = x[o]; if (v !== 0) { S += v; Sc[co1[o]] += v; Sc[co2[o]] += v; } j++; }
      for (q = g; q < g2; q++) { h = ah[q]; W[h] = S - Sc[ci1[h]] - Sc[ci2[h]]; }
      if (j < nb && br[j] === R) {
        while (j < nb && br[j] === R) { o = bh[j]; v = x[o]; if (v !== 0) { S += v; Sc[co1[o]] += v; Sc[co2[o]] += v; } j++; }
        for (q = g; q < g2; q++) { h = ah[q]; var le = S - Sc[ci1[h]] - Sc[ci2[h]] + (sm[h] >= 0 ? x[sm[h]] : 0); W[h] += 0.5 * (le - W[h]); }
      }
      g = g2;
    }
    while (j < nb) { o = bh[j]; v = x[o]; if (v !== 0) { S += v; Sc[co1[o]] += v; Sc[co2[o]] += v; } j++; }
    for (q = 0; q < na; q++) { h = ah[q]; Cm[h] = S - Sc[ci1[h]] - Sc[ci2[h]] + (sm[h] >= 0 ? x[sm[h]] : 0); }
  }

  /* continuation policy of a hand with strength q: [b, c] = P(bet when checked to / first in), P(call facing a bet);
     variants: 0 blueprint, 1 fold-biased, 2 call-biased (check and call x5), 3 raise-biased (bet x5) */
  function sig(x) { return 1 / (1 + Math.exp(-x)); }
  function contPolicy(q, out, off, jam) {
    var K = CONT, b = K.betMax * sig((q - (jam ? K.jamVThr : K.vThr)) / K.vW) + (jam ? K.jamBluffP : K.bluffP) * sig((K.bluffQ - q) / K.bluffW), c = sig((q - (jam ? K.jamCallThr : K.callThr)) / K.callW), m = K.bias;
    if (b > 0.995) b = 0.995; if (c > 0.995) c = 0.995; if (c < 0.005) c = 0.005; if (b < 0.002) b = 0.002;
    out[off] = b; out[off + 4] = c;
    out[off + 1] = b; out[off + 5] = c / (c + m * (1 - c));
    out[off + 2] = b / (b + m * (1 - b)); out[off + 6] = m * c / (m * c + 1 - c);
    out[off + 3] = m * b / (m * b + 1 - b); out[off + 7] = c;
  }
  /* per run-out policy tables for both players (lazily, only for run-out sets that have k4 leaves) */
  function ensurePol(roSet, Hs) {
    if (roSet.pol) return;
    roSet.pol = true;
    var n2 = Hs.length;
    var Sc = new Float64Array(52), Ws = Hs.map(function (H) { return new Float64Array(H.n); }), Cs = Hs.map(function (H) { return new Float64Array(H.n); });
    var same = Hs.map(function (H, q) { var o = Hs[1 - q], s = new Int16Array(H.n); for (var h = 0; h < H.n; h++) s[h] = o.pos[H.combo[h]]; return s; });
    roSet.list.forEach(function (ro) {
      ro.pol = []; ro.polS = [];
      for (var q = 0; q < n2; q++) {
        var o = 1 - q, Hq = Hs[q], Ho = Hs[o], A = ro.p[q], pol = new Float32Array(Hq.n * 16);
        sweep1(A, ro.p[o], Ho.w, Hq.c1, Hq.c2, Ho.c1, Ho.c2, same[q], Ws[q], Cs[q], Sc);
        for (var j = 0; j < A.h.length; j++) { var h = A.h[j], s = Cs[q][h] > 0 ? Ws[q][h] / Cs[q][h] : 0.5; contPolicy(s, pol, h * 16, false); contPolicy(s, pol, h * 16 + 8, true); }
        ro.pol.push(pol);
        // M2: the same table in the player's sorted-list order (position q of ro.p[player]), read sequentially by leafVals
        var ps = new Float32Array(A.h.length * 16);
        for (var jq = 0; jq < A.h.length; jq++) for (var z = 0; z < 16; z++) ps[jq * 16 + z] = pol[A.h[jq] * 16 + z];
        ro.polS.push(ps);
      }
    });
  }

  /* ------------------------------------------------------------------ tree */
  /* M2: every tree node (both trees, all kinds) is built by one constructor with every field present, so the hot loops
     see a single object shape (JS engines deoptimise property access that has seen many shapes; with one long-lived
     worker solving many different trees that had pushed share/leafVals/cfr back to unoptimised code) */
  function TN(t, p, b, s, pc, board) {
    this.t = t; this.p = p; this.b = b; this.s = s; this.pc = pc; this.board = board;
    this.acts = null; this.kids = null; this.st = 0; this.nb = 0; this.fx = 0; this.w = 0; this.cards = null;
    this.fo = 0; this.live = null; this.cur = false;
    this.ro = null; this.reg = null; this.sum = null; this.lreg = null; this.lsum = null; this._fx = null;
    this.bx = null; this.bv = null; this.bs = null; // (M2: per-node scratch of Solver.cfr: reach per action, value, strategy)
    this.lf = 0; this.fT = null; this.ff = null; // (v3-postflop: 1 = street end valued by the fitted leaf 'fit'; its table at this SPR)
    this.bm = null; this.bd = null; // (v3-exploit: scratch of mdlLocked, the board at an action node)
    this.bpT = null; // (M1: blueprint-leaf table of an 'L' node, solver leaf 'bp')
    this.wp = 0; this.wx = null; // (v3-solver: the node's address and hand context in the wasm engine while its solver is loaded)
  }
  var FIXV = { n: 0 }; // (v3-solver: counts writes of node.fixed, so a loaded wasm tree is re-read when a script fixes a node)
  Object.defineProperty(TN.prototype, 'fixed', { get: function () { return this._fx; }, set: function (v) { this._fx = v; if (v) FIXV.n++; } });
  function rnd(x) { return Math.round(x / ROUND) * ROUND; }
  function streetOf(len) { return len === 3 ? 1 : len === 4 ? 2 : 3; }
  /* node: {t:'a'|'f'|'s'|'L'|'c', p, acts:[{kind,to}], kids, b:[..], s:[..], pc, board}
     'f' = fold (w = winner), 's' = street over / showdown (equity over run-outs), 'L' = k4 continuation leaf,
     'c' = chance (next card), pc = chips in the middle from earlier streets of that node's street */
  function buildTree(spec) {
    var street0 = streetOf(spec.board.length), potCommon = spec.pot - spec.bets[0] - spec.bets[1];
    var bb = spec.bb || 50, nodes = 0, leafMode = spec.leaf || 'eq', depth = spec.depth || 0, counts = { eq: 0, L: 0, c: 0, f: 0 };
    function sizesOf(street, isRoot) {
      if (isRoot && spec.rootSizes) return spec.rootSizes;
      if (street === street0 && spec.sizes) return spec.sizes;
      return (spec.sizesBy && spec.sizesBy[street]) || SIZES[street];
    }
    function endStreet(X, b, s) {
      if (X.street === 3 || s[0] === 0 || s[1] === 0 || (X.d <= 0 && leafMode !== 'k4' && leafMode !== 'bp')) {
        counts.eq++; var sn = new TN('s', -1, b, s, X.pc, X.board);
        if (leafMode === 'fit' && X.street < 3 && s[0] > 0 && s[1] > 0 && FIT[X.street]) sn.lf = 1; // (v3-postflop)
        return sn;
      }
      if (X.d <= 0) { counts.L++; return new TN('L', -1, b, s, X.pc, X.board); }
      return chance(X, b, s);
    }
    function chance(X, b, s) {
      counts.c++;
      var dead = new Uint8Array(52); X.board.forEach(function (c) { dead[c] = 1; });
      var deck = []; for (var c = 0; c < 52; c++) if (!dead[c]) deck.push(c);
      var nst = X.street + 1, m = spec.chanceN && spec.chanceN[nst], cards = deck, K = deck.length - 4, w = 1 / K;
      if (m && m < deck.length) {
        // coarse card abstraction: a stratified sample over (rank, suit) order, each card weighted so that a hand pair
        // still gets total chance weight ~1 (pairs blocking sampled cards lose a little: a consistent zero-sum game)
        var srt = deck.slice().sort(function (x, y) { return (x >> 2) - (y >> 2) || (x & 3) - (y & 3); });
        var off = (X.board.reduce(function (a, x) { return a * 31 + x; }, 7) >>> 0) % srt.length, step = srt.length / m;
        cards = []; for (var i = 0; i < m; i++) cards.push(srt[Math.floor((off + i * step)) % srt.length]);
        w = deck.length / (m * K);
      }
      var pc = X.pc + b[0] + b[1], kids = cards.map(function (card) {
        var Y = { board: X.board.concat([card]), street: nst, pc: pc, d: X.d - 1 };
        return mk(Y, 0, [0, 0], s.slice(), 0, 0, false, false);
      });
      var cn = new TN('c', -1, b, s, X.pc, X.board); cn.cards = cards; cn.w = w; cn.kids = kids;
      return cn;
    }
    function mk(X, p, b, s, lastRaise, raises, checked, isRoot) {
      nodes++;
      var maxR = X.street !== street0 && spec.mrBy && spec.mrBy[X.street] !== undefined ? spec.mrBy[X.street] : X.street === street0 && spec.mr0 ? spec.mr0 : MAX_RAISES; // (v3-solver: coarser later streets; mr0, v3-turnfix: the current one)
      var node = new TN('a', p, b, s, X.pc, null), o = 1 - p, sz = sizesOf(X.street, isRoot); node.bd = X.board;
      node.acts = []; node.kids = [];
      var cur = Math.max(b[0], b[1]), toCall = cur - b[p], pot = X.pc + b[0] + b[1];
      node.st = X.street; node.nb = raises; node.fx = toCall > 0 ? toCall / Math.max(1, pot - toCall) : 0; // (Phase 2 per-node locks)
      var myMax = b[p] + s[p];                                  // most I can have in front of me
      var oppMax = b[o] + s[o];
      var capTo = Math.min(myMax, Math.max(oppMax, cur));       // no point betting more than the opponent can match
      var canRaise = s[p] > toCall && s[o] > 0 && raises < (isRoot ? 9 : maxR) + 1 && !(isRoot && spec.noRaise);
      function add(kind, to, child) { node.acts.push({ kind: kind, to: to }); node.kids.push(child); }
      if (toCall > 0) {
        var fn = new TN('f', -1, b, s, X.pc, null); fn.w = o;
        add('fold', 0, (counts.f++, fn));
        var callAmt = Math.min(toCall, s[p]), nb = b.slice(), ns = s.slice();
        nb[p] += callAmt; ns[p] -= callAmt;
        add('call', nb[p], endStreet(X, nb, ns));
      } else {
        if (checked) add('check', b[p], endStreet(X, b, s));
        else add('check', b[p], mk(X, o, b, s, lastRaise, raises, true, false));
      }
      if (canRaise) {
        var tos = [], minTo = cur === 0 ? Math.max(bb, ROUND) : cur + Math.max(lastRaise, bb);
        var byPot = cur > 0 && !!sz.raiseP, list = cur === 0 ? sz.bet : byPot ? sz.raiseP : sz.raise, jamMax = spec.jamMax !== undefined ? spec.jamMax : JAM_MAX;
        if (raises < maxR || isRoot) list.forEach(function (f) {
          var to = cur === 0 ? rnd(f * pot) : byPot ? rnd(cur + f * (pot + toCall)) : rnd(f * cur); // (v3-sizing raiseP: raise by f x the pot after the call)
          to = Math.max(to, minTo);
          if (to >= 0.67 * capTo) to = capTo;                   // big relative to the stack: just shove
          tos.push(to);
        });
        if (cur === 0 && spec.jamBet !== undefined ? capTo <= spec.jamBet * pot : capTo - cur <= jamMax * (pot + toCall)) tos.push(capTo); // all-in only at a sensible stack-to-pot ratio (v3-sizing jamBet: a separate limit for first bets)
        if (spec.extraAt && !isRoot && X.street === street0 && raises === (spec.raises || 0) + 1 && cur === spec.extraAt.to && checked === !!spec.checked) spec.extraAt.tos.forEach(function (t) { if (t > cur && t <= capTo) tos.push(t); }); // (bench only, sim/bench/diag/offsize.js)
        if (spec.extraTo && isRoot) spec.extraTo.forEach(function (t) { if (t > cur && t <= capTo) tos.push(t); });
        var seen = {};
        tos.forEach(function (to) {
          to = Math.min(to, capTo);
          if (to <= cur || seen[to]) return; seen[to] = 1;
          if (to < minTo && to < capTo) return;
          var nb2 = b.slice(), ns2 = s.slice(), add2 = to - b[p];
          nb2[p] = to; ns2[p] -= add2;
          var nl = Math.max(lastRaise, to - cur);
          add(to >= myMax ? 'allin' : (cur === 0 ? 'bet' : 'raise'), to, mk(X, o, nb2, ns2, nl, raises + 1, false, false));
        });
      }
      return node;
    }
    var X0 = { board: spec.board.slice(), street: street0, pc: potCommon, d: depth };
    var root = mk(X0, spec.toAct, spec.bets.slice(), spec.stacks.slice(), spec.lastRaise || 0, spec.raises || 0, !!spec.checked, true);
    return { root: root, top: root, potCommon: potCommon, nodes: nodes, street: street0, counts: counts };
  }

  function boardKey(b) { return b.join(','); }

  /* ------------------------------------------------------------------ fitted leaf (leaf 'fit', branch v3-postflop)
     A street that ends with chips behind is worth the check-down equity plus a betting correction D(a, b, spr) between the
     two hands, in pots, fitted by least squares to full turn + river solves of real 6-max heads-up pots at 14-38bb
     (sim/bench/post/refsolve.c, fitleaf.c). A hand enters D through two features that do not depend on the ranges: the mean x
     and the spread of its percentile among all hands over the run-outs (phi: hat functions of x, alone and times the spread).
     D is bilinear, so the leaf stays zero-sum, costs one small matrix product on top of the check-down leaf, and
     reacts to both ranges. FIT[street] = {xk: x knots, sk: SPR knots, th: 1000 x D[spr][OOP feature][IP feature]}. */
  // flop table: 262 solved flops, turn table: 1,572 solved turns (none of them flops of the test suite postspots.js)
  var FIT = {
    1: {"xk":[0.02,0.18,0.34,0.5,0.65,0.78,0.9,0.98],"sk":[0.25,0.6,1.2,2.2,3.8,7],"th":[-81,-41,23,37,64,59,-93,-247,-312,-317,-288,-184,-149,-173,-137,-87,-104,-51,25,-40,28,-29,-81,-274,-305,-340,-367,-143,-132,-150,-93,-14,-138,-145,-76,-69,-173,-126,65,-86,-249,-288,-309,0,-94,-180,-66,89,-93,85,-2,27,-117,-83,-86,-91,-137,-12,-26,63,102,77,9,306,-60,-7,4,150,-20,-208,-84,-19,-110,-116,-8,-63,185,-86,115,310,132,101,180,100,190,-33,-38,45,-45,-165,69,-58,-296,-38,530,400,226,168,234,126,148,240,-52,-194,38,-17,2,-113,-148,-170,146,156,279,236,91,158,217,-11,93,72,69,45,-22,1,-228,-67,-100,-90,284,289,269,162,50,-38,-106,-112,-140,-142,-138,-120,-115,-93,-65,-64,287,317,343,157,35,-113,-191,-131,-137,-144,-148,-108,-126,-70,-14,-38,261,254,323,61,142,86,-222,-62,-126,-143,-128,-65,-122,-70,55,-11,232,205,277,-117,68,-9,9,161,-98,-70,2,10,-130,17,-27,-88,247,222,359,-104,-75,273,-187,209,-91,-52,46,-84,-70,-124,-55,-202,312,365,390,86,35,-76,104,-4,-106,-44,-48,-154,-71,-146,-266,-195,317,309,409,143,184,-176,-324,-35,-149,-133,-45,-19,97,103,56,-91,324,314,393,66,-56,-184,-172,-72,-163,-152,-58,-54,39,12,-8,-69,-122,-50,98,129,23,-80,-271,-435,-349,-357,-314,-189,-160,-242,-224,-172,-196,-23,280,128,-46,-120,-237,-617,-356,-381,-376,-178,-145,-369,-348,-184,-332,-186,35,255,52,-342,-204,-569,-315,-303,-332,-375,-180,-565,-657,-279,-380,-209,-199,25,-54,-212,-463,-497,-225,-96,46,-551,170,-47,-564,-75,-199,45,2,110,-68,-383,-365,-392,-139,-181,23,57,51,-277,-150,278,113,124,144,38,350,49,-526,-234,69,78,80,284,-455,12,-146,-54,383,179,215,435,361,363,-174,-846,210,200,-50,-260,-493,-489,7,-32,538,563,335,62,524,422,592,65,190,134,57,382,-605,-433,-12,-169,296,321,301,147,3,-44,-84,-57,-154,-160,-163,-152,-151,-136,-117,-133,311,442,489,63,-112,-62,-116,-22,-154,-154,-175,-191,-208,-174,-126,-181,280,456,545,-33,-77,88,-329,-45,-144,-125,-106,-181,-226,-138,-26,-179,231,252,284,330,-73,129,102,174,-114,-42,86,142,33,227,-150,-264,263,219,350,-95,-15,482,317,351,-129,-91,82,-161,231,-333,-297,-356,405,592,664,255,79,3,553,-121,-169,-132,-117,-528,-218,-390,-388,-178,393,500,572,114,218,-125,-653,-56,-240,-280,-262,-174,27,196,45,-119,378,447,556,250,-246,40,58,23,-230,-212,-199,-365,-116,-93,-281,-195,-150,-105,65,31,-63,-135,-295,-202,-385,-435,-405,-169,-184,-196,-230,-311,-241,-268,202,-88,-88,61,-344,0,-418,-620,-714,3,-247,-162,-197,-396,-315,-123,60,132,121,-306,-809,-238,-345,-424,-741,-69,-183,-285,-808,-579,-295,-50,-350,30,57,-285,-842,-1184,-220,-89,282,-715,27,-231,-1170,-376,-211,75,-10,-27,-30,-410,-490,-708,-152,-306,26,-87,-320,-505,-644,-130,-261,-137,102,200,410,-165,-744,-662,93,388,160,228,-664,-5,-380,-299,170,271,515,921,518,762,-49,-1278,303,687,-49,-497,-652,-205,869,381,492,477,87,573,525,673,1554,426,208,36,-483,-281,-738,78,308,-31,266,276,253,109,-2,15,23,111,-168,-195,-206,-132,-134,-124,-148,-201,284,350,426,93,-128,60,69,276,-184,-266,-345,-87,-173,-106,-155,-279,301,551,544,31,-119,121,144,109,-168,-215,-373,-176,-127,-120,-390,-322,226,137,191,541,-288,51,398,238,-131,-76,197,153,-35,127,-657,-585,320,146,58,55,269,642,258,518,-157,-178,-27,-67,100,-431,-441,-675,586,782,776,851,871,-449,11,-217,-209,-288,-412,-1146,-653,-418,-372,-346,585,717,830,1146,1412,-53,-770,-234,-304,-517,-652,-792,-463,-219,-419,-348,496,586,718,491,-82,-101,-62,-103,-278,-284,-318,-610,-558,-602,-696,-446,-95,-13,193,142,-13,-117,-148,91,-295,-294,-235,-86,-191,-284,-436,-624,-135,-60,387,-206,-43,-17,-341,606,-290,-315,-328,68,-256,-260,-432,-939,-182,-56,54,274,153,-490,-1047,-1184,-229,-168,-702,-393,-147,-591,-1166,-939,-168,-38,-268,38,19,-191,-977,-1678,-178,-152,-18,-869,-297,-510,-1590,-1195,-165,-3,-36,-35,-13,-463,-537,-1228,-63,-78,16,-9,-489,-490,-1056,-734,-213,-95,216,-85,260,39,-887,-1079,153,430,20,603,-452,-290,-731,-464,203,341,710,1009,698,655,-263,-1649,322,677,327,-543,-284,-465,499,421,452,550,271,1586,656,906,1366,-228,227,142,-177,-111,-702,-92,83,251,207,210,219,112,26,86,79,188,-115,-119,-102,-50,-84,-129,-187,-267,203,192,285,-73,-120,276,56,425,-121,-145,-134,17,-81,-139,-191,-396,204,215,476,117,-143,75,-236,-415,-111,-117,-92,-167,145,-107,-342,-291,202,78,319,584,-62,25,314,-179,-104,-94,292,126,-220,52,-457,-474,357,231,53,180,281,652,132,658,-112,-126,69,505,47,-395,-304,-749,613,909,830,511,873,286,177,60,-147,-137,-144,-500,-632,-812,-504,-551,641,808,1162,1554,1283,27,-1105,-272,-238,-380,-393,-10,-342,-380,-436,-498,577,646,963,741,24,-357,-707,-247,-231,-248,-253,-390,-470,-568,-513,-562,-132,-108,46,70,26,-37,-203,-191,-250,-256,-214,-121,-223,-435,-635,-747,-190,-302,69,-123,-38,107,-392,-242,-251,-319,-273,21,-109,-505,-818,-940,-197,-244,-104,102,7,-136,-847,-1261,-203,-236,-531,-499,-213,-832,-1427,-1003,-116,183,-164,9,-13,-471,-954,-1989,-131,-73,-164,-743,-317,-583,-1266,-675,-174,-119,-61,-13,-86,-307,-754,-1331,-53,-38,25,-11,-498,-708,-1124,-576,-37,34,119,160,198,-21,-829,-821,81,162,168,340,-494,-331,-304,-114,356,606,951,1059,685,604,-6,-1480,209,338,203,-535,-484,-262,353,714,580,796,497,1340,1485,536,999,-140,204,183,-88,-62,-412,86,116,346,171,187,234,168,42,43,-20,-5,-53,-49,-29,-9,-44,-132,-205,-251,152,156,345,164,-121,84,-123,-28,-51,-53,-11,61,42,-149,-254,-315,122,128,606,354,-179,-259,-763,-495,-43,-26,69,-149,32,-160,-280,-278,94,-54,282,566,110,206,477,-61,-52,-69,302,89,-458,-235,-489,-373,217,130,257,198,343,794,467,598,-43,-6,394,782,182,-288,-356,-617,466,650,830,290,824,217,104,608,-49,27,191,184,-125,-400,-456,-796,540,658,1039,1405,1239,-107,-398,369,-117,-136,-70,190,-172,-305,-538,-803,510,522,864,616,-117,-549,-855,-221,-146,-161,-94,-220,-325,-385,-400,-590,-114,-85,18,-83,-3,45,-229,-360,-213,-219,-213,-215,-328,-541,-716,-786,-140,-150,194,-425,-44,380,-400,-596,-200,-224,-216,-181,-302,-659,-896,-913,-137,-38,-19,49,208,-579,-1099,-1477,-148,-86,-571,-312,-175,-541,-1300,-982,-77,133,-72,-121,-198,-175,-892,-1823,-119,-102,-180,-399,-427,-1055,-1522,-928,-36,-57,174,182,-101,-472,-635,-1873,-69,-133,-294,-191,-511,-679,-1434,-678,168,186,364,348,303,-50,-1100,-1262,47,37,-93,-20,-647,-191,-379,-216,534,803,795,1012,534,816,-142,-1042,174,240,131,-205,-286,-116,107,316,762,1124,1059,1558,2012,995,567,-196,229,309,209,134,-18,108,124,257,156,186,252,219,100,84,-61,-122,-11,-4,-3,-32,-84,-152,-202,-223,127,159,368,321,21,235,-170,-249,4,23,41,-29,-92,-189,-238,-242,61,70,352,403,-427,-141,-614,-595,26,117,173,-342,-288,-90,-288,-229,-6,-196,168,609,412,-95,-219,-340,-1,12,520,-141,-432,-71,-356,-288,106,-14,242,179,748,846,125,-33,-8,6,498,526,-77,-250,-298,-359,303,328,353,301,574,200,20,92,-9,60,274,223,-64,-299,-348,-473,409,454,806,1075,985,-19,-147,163,-61,-48,79,131,-145,-269,-435,-590,419,402,742,760,236,-44,-346,-107,-102,-128,-60,-117,-266,-366,-409,-526]},
    2: {"xk":[0.02,0.18,0.34,0.5,0.65,0.78,0.9,0.98],"sk":[0.25,0.6,1.2,2.2,3.8,7],"th":[-11,165,126,86,9,0,-92,-70,-268,-180,-201,-87,-30,-63,-105,-72,-97,-108,114,133,69,-83,-127,-92,-283,-252,-222,-28,-55,-34,-130,-8,-30,-152,12,90,61,-133,-164,-136,-344,-114,-351,-144,13,-224,-364,-50,-189,-149,-125,15,-64,-48,-113,-153,-215,35,94,-147,19,-5,45,-122,11,-7,-45,-14,-2,-128,-160,-133,-128,7,67,24,-111,-131,-152,-4,40,-49,41,34,121,-12,-154,-181,-115,34,-28,-63,-177,72,-107,73,6,-113,284,116,151,88,-29,-217,-164,-70,-163,-155,-180,-201,76,-253,14,125,195,153,160,50,389,63,-178,-35,-54,21,-143,446,-9,618,185,232,142,82,74,34,-65,-59,85,84,20,-57,-97,-55,7,19,192,269,55,-27,40,61,-20,61,92,119,77,-60,-106,0,34,-19,67,108,126,-41,-42,155,45,76,43,135,118,225,68,227,60,-22,123,-133,58,90,44,59,181,53,106,226,-80,-39,-33,120,-215,-126,83,-28,-73,-114,64,219,226,-15,138,215,82,16,31,124,-18,-82,27,-156,171,-44,150,-66,170,-213,93,67,-61,-315,-272,-70,-469,-62,-22,-49,315,123,181,-121,-146,341,43,-2,-120,-121,-48,426,-19,-121,0,0,283,198,81,-409,266,-531,9,-86,-147,-193,6,-9,-111,33,-232,-61,153,57,111,-16,-183,-251,-290,-256,-209,-146,-60,-54,-79,-63,-457,-423,85,19,-33,17,-94,-198,-302,-381,-37,-32,-10,-64,-136,-87,-398,-320,-57,195,11,-223,-413,-343,-211,0,-203,-255,-11,-396,-559,-125,-245,-18,-214,-37,54,-117,-220,-211,-258,-271,79,-483,-6,-158,-16,168,-165,-22,-25,-110,-90,-201,-175,-71,-134,-60,-19,105,-70,-154,-261,321,-34,-66,80,3,157,-74,-272,-217,-210,-81,37,197,-256,-87,-161,405,264,144,502,226,150,335,-59,-788,-132,147,-245,-393,-212,-82,182,-418,199,23,424,303,313,311,419,-79,-113,168,-326,-378,-336,420,-290,1253,285,332,220,156,67,-2,-167,-112,45,24,-27,-146,-184,-130,20,33,344,585,150,156,61,101,-183,-177,64,58,60,-277,-299,-249,53,89,155,212,314,61,54,119,125,-42,75,59,-89,25,-473,-22,-43,59,85,-151,163,461,7,133,228,65,146,238,42,-292,-330,-168,-316,-76,104,-22,115,-42,51,293,273,89,147,228,274,33,-59,15,-58,-8,80,-141,379,313,303,11,306,-478,114,107,-46,-197,-355,11,-638,140,-17,166,766,40,104,18,-135,323,3,-130,-123,49,-164,617,67,236,-35,109,432,87,56,-237,101,-1366,-64,-270,-103,-143,-24,-12,164,98,-238,-232,74,185,6,-461,-378,-236,-312,-365,-308,-178,-197,-73,-162,-270,-257,-405,228,38,4,-7,-568,-137,-293,-374,-237,-101,-195,-248,-325,-517,70,-144,30,98,21,-131,-674,-646,-117,8,-597,-211,-122,-408,-759,-594,58,2,-135,-34,-8,-101,-388,-764,-75,-74,-19,-446,-100,-370,-581,-440,-32,-56,-23,-29,-80,-153,-372,-318,-70,-65,-16,-56,-109,-340,-604,198,-38,54,67,72,160,-116,-450,-533,-190,27,-85,-68,-479,-111,-330,81,-56,27,446,379,347,410,-59,-977,-206,102,-168,-272,-309,110,63,-218,63,69,407,390,362,452,688,86,-165,-25,-211,-427,-456,748,121,1070,282,291,197,134,108,76,-108,-107,22,-8,-120,-221,-238,-160,16,56,306,469,105,175,-5,197,-233,-209,49,93,-161,-338,-359,-283,134,166,189,51,508,82,11,44,446,-226,61,1,-334,270,-438,30,53,346,93,-243,130,486,42,190,238,371,160,256,-50,9,-385,344,89,-3,118,67,153,10,106,399,442,295,151,248,255,151,-239,288,147,-8,136,136,304,303,516,-103,130,-376,101,58,-126,-277,-386,164,-216,288,134,266,510,436,451,365,-50,198,16,-123,-239,-180,-222,301,115,169,23,6,226,71,-138,-312,-323,-1101,-77,-235,-307,-186,28,-215,37,0,-149,-84,111,21,-50,24,-113,-220,-262,-269,-195,-144,-160,-174,-221,-267,-176,-244,86,60,38,-2,-625,-637,-259,-316,-156,66,-131,-145,-196,-190,-99,-163,4,112,13,-187,-584,-779,-162,-195,-379,-308,-96,-255,-613,-322,-137,-13,-87,-32,2,-143,-466,-833,-68,-66,-88,-565,-130,-434,-602,-268,-71,-75,-1,5,-35,-249,-549,-577,-37,54,44,-98,-330,-469,-863,253,-60,23,58,108,158,-112,-538,-318,-117,-3,-30,-78,-425,-225,-339,169,-34,234,452,275,266,428,186,-781,-148,-39,-416,-346,-192,35,300,639,59,303,290,494,387,454,835,487,-126,-23,-277,-147,-249,663,436,821,256,274,204,137,25,-25,-218,-202,16,1,-86,-146,-146,-60,63,93,255,378,120,109,-150,244,-452,-395,40,89,-120,-197,-234,-115,177,214,188,158,445,93,-35,215,223,-41,41,37,-163,64,-362,35,28,141,137,-19,283,442,49,190,244,507,69,62,-109,58,-320,68,-11,-141,105,37,182,109,150,476,200,346,63,71,66,125,-209,38,99,-127,129,202,293,260,375,-113,185,-12,30,-20,-156,-131,-268,-39,-148,-4,121,157,429,351,199,59,48,176,-19,-67,-29,-68,-204,-61,-209,-222,65,-30,121,-37,-204,-376,-546,-674,-87,-208,-194,-226,-47,-303,-175,-216,-78,-41,29,-46,-26,28,-109,-263,-225,-231,-189,-125,-146,-187,-233,-221,-98,-54,37,-20,23,3,-283,-542,-231,-298,-185,2,-131,-164,-239,-160,-51,17,-29,75,-93,-114,-505,-832,-191,-303,-352,-322,-165,-222,-266,-161,-18,10,-109,-8,-80,-115,-487,-1056,-99,-81,14,-338,-240,-419,-506,-160,7,-55,85,46,-84,-291,-429,-483,-53,-23,-119,-160,-323,-514,-609,-21,42,13,150,99,223,-74,-410,-377,-53,68,-250,-74,-186,-134,-23,249,85,100,400,466,332,362,155,-689,-90,48,-461,-174,-67,73,352,700,169,323,440,491,570,458,987,574,-156,-153,-280,42,17,545,336,464,227,240,207,118,23,18,-47,-54,-6,-22,-68,-98,-84,-35,18,40,217,290,285,146,-72,129,-58,-45,5,2,-63,-107,-100,-45,34,57,120,77,489,68,106,132,293,337,7,-15,16,-68,-126,74,-30,-79,66,-41,192,323,159,7,304,458,31,57,53,-14,-116,125,-27,-152,30,-5,119,167,283,245,27,80,21,35,82,52,-132,13,45,-36,36,89,207,191,299,-92,237,106,-18,-77,-107,-116,-163,-49,-194,-128,36,69,191,470,274,-1,116,319,-44,-115,-16,-64,-122,-132,-295,-367,-10,-97,-51,-49,-279,-340,-574,-477,-52,-96,-93,-184,-110,-291,-176,-174,-47,-40,19,26,25,-64,-146,-282,-184,-182,-168,-115,-109,-170,-237,-191,-41,-122,37,-66,41,-102,-81,-456,-174,-196,-163,-49,-20,-173,-367,-134,25,-37,-42,65,-125,-246,-522,-935,-128,-195,-219,-220,-112,-268,-337,46,-36,20,-5,-54,-93,-148,-649,-882,-73,-29,-39,-307,-309,-620,-407,-24,-43,-34,120,145,-59,-367,-419,-588,-57,41,-217,-316,-161,-316,-363,19,-7,33,251,137,325,-18,-486,-586,-121,-89,-415,-363,15,12,37,258,86,139,367,448,367,503,273,-522,-204,-227,-518,-448,36,122,191,546,205,306,588,642,675,579,880,386,-267,-349,-386,-306,-37,268,167,361,213,224,190,122,81,62,5,-10,-19,-38,-92,-109,-75,-20,21,37,206,265,224,103,92,126,-5,-4,-8,-15,-142,-169,-94,-1,47,53,132,55,279,106,251,40,228,227,3,-16,-106,-170,-115,102,0,-19,83,-22,206,346,320,86,448,390,15,17,24,-76,-81,71,-83,-111,3,-62,34,99,162,177,184,247,8,-4,35,-2,-108,-47,-58,-120,-6,-45,26,123,114,5,190,152,1,-23,21,13,-157,-129,-170,-160,17,36,72,246,164,-5,-19,189,6,-3,32,36,-160,-188,-215,-300,-23,-50,-145,-130,-192,-194,-394,-262,12,27,3,-3,-96,-217,-149,-195]}
  };
  var fitCache = {}, fitKeys = [];
  function fitFeats(board, xk) { // per combo: lower knot, its weight, spread term (cached per board: solves of a street share it)
    var key = boardKey(board), k, i, q; if (fitCache[key]) return fitCache[key];
    var dead = new Uint8Array(52), deck = [], outs = [], buf = board.slice(); board.forEach(function (c) { dead[c] = 1; }); for (i = 0; i < 52; i++) if (!dead[i]) deck.push(i);
    if (board.length === 4) deck.forEach(function (c) { outs.push([c]); });
    else for (q = 0; q < 3; q++) for (i = 0; i < deck.length; i++) outs.push([deck[i], deck[(i + 1 + (i * 7 + q * 17) % (deck.length - 1)) % deck.length]]);
    var m = new Float64Array(NC), m2 = new Float64Array(NC), ct = new Float64Array(NC), keys = new Float64Array(NC);
    var wc = wasmReady() ? WZ.pool[0] : null, top0, pc1, pc2, pb, po; // (the engine's evaluator is about 10x faster; scratch above its heap top)
    if (wc) { top0 = wc.top; pc1 = wc.u8(CA); pc2 = wc.u8(CB); pb = wc.al(16); po = wc.al(NC * 4); }
    outs.forEach(function (ex) {
      var n = 0, g = 0, B = board.concat(ex); buf = B.slice(); buf.length = 7; ex.forEach(function (c) { dead[c] = 1; });
      if (wc) { wc.U.set(B, pb); wc.x.evals(pb, pc1, pc2, NC, po); var I = wc.I, o4 = po >> 2; for (k = 0; k < NC; k++) if (I[o4 + k] >= 0) keys[n++] = I[o4 + k] * 2048 + k; }
      else for (k = 0; k < NC; k++) { if (dead[CA[k]] || dead[CB[k]]) continue; buf[5] = CA[k]; buf[6] = CB[k]; keys[n++] = E.evaluate(buf, 7) * 2048 + k; }
      ex.forEach(function (c) { dead[c] = 0; });
      var srt = keys.subarray(0, n).sort();
      while (g < n) { var r = Math.floor(srt[g] / 2048), g2 = g + 1; while (g2 < n && Math.floor(srt[g2] / 2048) === r) g2++; var pc = (g + g2) / 2 / n; for (q = g; q < g2; q++) { k = srt[q] - r * 2048; m[k] += pc; m2[k] += pc * pc; ct[k]++; } g = g2; }
    });
    if (wc) wc.top = top0;
    var lo = new Uint8Array(NC), w = new Float32Array(NC), sd = new Float32Array(NC), N = xk.length;
    for (k = 0; k < NC; k++) {
      if (!ct[k]) continue; var x = m[k] / ct[k], v = m2[k] / ct[k] - x * x, j = 0;
      sd[k] = Math.sqrt(Math.max(0, v)) * 4 - 0.6;
      if (x <= xk[0]) { lo[k] = 0; w[k] = 1; } else if (x >= xk[N - 1]) { lo[k] = N - 2; w[k] = 0; } else { while (x > xk[j + 1]) j++; lo[k] = j; w[k] = 1 - (x - xk[j]) / (xk[j + 1] - xk[j]); }
    }
    if (fitKeys.length >= 60) delete fitCache[fitKeys.shift()];
    fitKeys.push(key); return (fitCache[key] = { lo: lo, w: w, sd: sd });
  }
  function fitTable(F, spr) { // D at this SPR (linear in log SPR between knots)
    var N = 2 * F.xk.length, Z = N * N, sk = F.sk, j = 0, u = 0, D = new Float64Array(Z), l = Math.log(Math.max(1e-3, spr)), a;
    if (l >= Math.log(sk[sk.length - 1])) { j = sk.length - 2; u = 1; } else if (l > Math.log(sk[0])) { while (l > Math.log(sk[j + 1])) j++; u = (l - Math.log(sk[j])) / (Math.log(sk[j + 1]) - Math.log(sk[j])); }
    for (a = 0; a < Z; a++) D[a] = 0.001 * ((1 - u) * F.th[j * Z + a] + u * F.th[(j + 1) * Z + a]);
    return D;
  }
  function eachNode(node, fn) { fn(node); if (node.kids) node.kids.forEach(function (k) { eachNode(k, fn); }); }

  /* ------------------------------------------------------------------ the solver */
  function Solver(spec) {
    var dead = new Uint8Array(52);
    spec.board.forEach(function (c) { dead[c] = 1; });
    var must = spec.must || [-1, -1];
    var str = spec.resid ? P.Equity.comboStrengths(spec.board).str : null;
    this.H = [buildHands(spec.ranges[0], dead, must[0], spec.maxHands, spec.resid, str, spec.twin && spec.board), buildHands(spec.ranges[1], dead, must[1], spec.maxHands, spec.resid, str, spec.twin && spec.board)];
    var H = this.H, self = this;
    // (every instance field is created here, in this order, so all solvers share one object shape; see TN)
    this.lock = null; this.alt = null; this.gp = -1; this.gmix = null; this.ms = 0; this.cancelled = false; this.stage = 0;
    this.bufs = null; this.U = spec.util || null; // (v3-icm) spec.util: terminal chips -> prize equity
    this.same = [new Int16Array(H[0].n), new Int16Array(H[1].n)];
    for (var q = 0; q < 2; q++) for (var h = 0; h < H[q].n; h++) this.same[q][h] = H[1 - q].pos[H[q].combo[h]];
    this.tree = buildTree(spec);
    this.potCommon = this.tree.potCommon;
    this.s0 = spec.stacks.slice(); this.U = spec.util || null;
    this.we = spec.eng === 'wasm' && !spec.util && wasmReady(); // (v3-solver: WebAssembly engine, see below; it has no prize-equity payoffs, so spec.util keeps the JS engine)
    this.wc = null; this.wl = null; this.wf = 0; this.alg = ALGS[spec.alg] || ALGS.dcfr;
    this._ro = this.we ? null : buildRunouts(spec.board, H, spec.flopRunouts || 49, spec.rng);
    this.t = 0;
    this.spec = spec;
    // optional exploit lock: the modelled opponent folds more (shift > 0) or less (< 0) than equilibrium when
    // facing a bet, mostly with its weaker hands (restricted-Nash-response style mixing, Johanson et al. 2008)
    // Phase 2: spec.lock.sh = per-node shifts {street*10 + min(bets so far, 2): [shift per facing-size bucket]} (budgeted
    // spot locks from the per-opponent node model, js/ai/elite.js exploitPlan) instead of one global shift
    // Phase 3: spec.lock.fq = per-node fold-frequency targets {street*10 + min(bets so far, 2): [log-odds offset per
    // facing-size bucket, null = none]}: at such a node the opponent's reach-weighted fold frequency f is moved to
    // logistic(logit(f) + offset) (one weak-weighted shift found by bisection); other nodes keep the global shift.
    // Key street*10 (+0) = [offset]: the same for its check frequency at nodes where it is not facing a bet
    if (spec.lock && (spec.lock.shift || spec.lock.sh || spec.lock.fq || spec.lock.pq || spec.lock.mdl)) {
      var lp = spec.lock.player, Hl = H[lp], made = P.Equity.comboStrengths(spec.board).made, weak = new Float64Array(Hl.n);
      for (var hl = 0; hl < Hl.n; hl++) weak[hl] = Math.max(0, Math.min(1, 1.25 - 1.25 * made[Hl.combo[hl]]));
      this.lock = { p: lp, shift: Math.max(-0.6, Math.min(0.6, spec.lock.shift || 0)), weak: weak, sh: spec.lock.sh || null, fq: spec.lock.fq || null,
        pq: spec.lock.pq || null, // (ov-pop H4-lite: population fold offsets, see lockedPop)
        mdl: spec.lock.mdl || null, mst: null }; // (v3-exploit: response model, see mdlLocked)
    }
    // run-out sets of boards dealt inside the tree (depth > 0); root-board leaves use this.ro (node.ro = null)
    var rootKey = boardKey(spec.board), cache = {};
    // hands of each player containing each card (zeroed below a chance node)
    this.cardHands = H.map(function (Hq) { var lists = []; for (var c = 0; c < 52; c++) lists.push([]); for (var hh = 0; hh < Hq.n; hh++) { lists[Hq.c1[hh]].push(hh); lists[Hq.c2[hh]].push(hh); } return lists.map(function (l) { return Int16Array.from(l); }); });
    // M1 blueprint leaves (leaf 'bp', research/m1-blueprint-design.md §5): null unless a table is registered (P.BPLeaf);
    // then every 'L' node is valued by bpLeafVals instead of the CONT heuristic (no policy tables needed)
    this.bpl = spec.leaf === 'bp' ? bpInit(spec, H) : null;
    if (!this.we) eachNode(this.tree.root, function (node) {
      if ((node.t === 's' || node.t === 'L') && node.board && boardKey(node.board) !== rootKey) {
        var key = boardKey(node.board);
        node.ro = cache[key] || (cache[key] = buildRunouts(node.board, H, 0, null));
      }
      if (node.t === 'L' && !self.bpl) ensurePol(node.ro || self.ro, H);
    });
    // safe re-solving gadget in front of player gp's root range
    if (spec.gadget) {
      var gp = spec.gadget.p, Hg = H[gp], altC = spec.gadget.alt, num = new Float64Array(Hg.n), den = new Float64Array(Hg.n), rg = spec.ranges[gp];
      for (var k = 0; k < NC; k++) { var m = Hg.map[k]; if (m < 0) continue; var wk = Math.max(rg[k], 1e-9); num[m] += wk * altC[k]; den[m] += wk; }
      this.alt = new Float64Array(Hg.n);
      for (h = 0; h < Hg.n; h++) this.alt[h] = den[h] > 0 ? num[h] / den[h] : 0;
      this.gp = gp;
      // Phase 2 confidence-weighted gadget (DBR at the gadget, Johanson & Bowling 2009): with weight pg the entering
      // decision is the opponent model's (e = P(enter | hand) implied by the model posterior), with 1 - pg the free
      // worst case. pg = 0 (or absent) is exactly the Resolve gadget.
      if (spec.gadget.pg > 0 && spec.gadget.e) {
        var en = new Float64Array(Hg.n), ed = new Float64Array(Hg.n), eC = spec.gadget.e;
        for (k = 0; k < NC; k++) { var m2 = Hg.map[k]; if (m2 < 0) continue; var wk2 = Math.max(rg[k], 1e-9); en[m2] += wk2 * eC[k]; ed[m2] += wk2; }
        var ge = new Float64Array(Hg.n); for (h = 0; h < Hg.n; h++) ge[h] = ed[h] > 0 ? Math.max(0, Math.min(1, en[h] / ed[h])) : 1;
        this.gmix = { pg: Math.min(1, spec.gadget.pg), e: ge };
      }
      var top = new TN('g', gp, spec.bets.slice(), spec.stacks.slice(), undefined, null);
      top.acts = [{ kind: 'optout', to: 0 }, { kind: 'enter', to: 0 }]; top.kids = [new TN('o', -1, null, null, undefined, null), this.tree.root];
      this.tree.top = top;
    }
    if (!this.we) (function alloc(node) {
      if (node.t === 'L') { node.lreg = [new Float32Array(H[0].n * KL), new Float32Array(H[1].n * KL)]; node.lsum = [new Float32Array(H[0].n * KL), new Float32Array(H[1].n * KL)]; return; }
      if (node.t === 'c') { node.kids.forEach(alloc); return; }
      if (node.t !== 'a' && node.t !== 'g') return;
      var n = H[node.p].n, A = node.acts.length;
      node.reg = new Float32Array(n * A); node.sum = new Float32Array(n * A);
      node.kids.forEach(alloc);
    })(this.tree.top);
  }

  Object.defineProperty(Solver.prototype, 'ro', { get: function () { return this._ro || (this._ro = buildRunouts(this.spec.board, this.H, this.spec.flopRunouts || 49, this.spec.rng)); },
    set: function (v) { this._ro = v; this.wDrop(); } });

  /* compatible opponent mass for each traverser hand (card removal) */
  Solver.prototype.compat = function (i, r) {
    var Hi = this.H[i], Ho = this.H[1 - i], tot = 0, Tc = new Float64Array(52), o;
    for (o = 0; o < Ho.n; o++) { var x = r[o]; if (x === 0) continue; tot += x; Tc[Ho.c1[o]] += x; Tc[Ho.c2[o]] += x; }
    var out = new Float64Array(Hi.n), sm = this.same[i];
    for (var h = 0; h < Hi.n; h++) out[h] = tot - Tc[Hi.c1[h]] - Tc[Hi.c2[h]] + (sm[h] >= 0 ? r[sm[h]] : 0);
    return out;
  };
  /* Equity of each traverser hand against reach r over the run-outs, pooled over run-outs (sum of pot share /
     sum of compatible mass), which keeps the two players' leaf values summing to the pot. Ties split. */
  Solver.prototype.share = function (i, r, roSet) {
    var Hi = this.H[i], Ho = this.H[1 - i], n = Hi.n, list = (roSet || this.ro).list, sm = this.same[i];
    var win = new Float64Array(n), mass = new Float64Array(n), Sc = this.bufC(3), wq = this.bufW(0);
    for (var k = 0; k < list.length; k++) {
      var pl = planOf(list[k], i, 1 - i, Hi, Ho, sm), ah = pl.ah, bh = pl.bh, na = pl.na, nb = pl.nb, ac1 = pl.ac1, ac2 = pl.ac2, bc1 = pl.bc1, bc2 = pl.bc2;
      var smO = pl.smO, gs = pl.gs, lt = pl.lt, le = pl.le, ng = pl.ng;
      Sc.fill(0);
      var S = 0, j = 0, q, x, s, jl, g1, g2;
      for (var g = 0; g < ng; g++) {
        g1 = gs[g]; g2 = gs[g + 1]; jl = lt[g];
        for (; j < jl; j++) { x = r[bh[j]]; if (x !== 0) { S += x; Sc[bc1[j]] += x; Sc[bc2[j]] += x; } }
        for (q = g1; q < g2; q++) wq[q] = S - Sc[ac1[q]] - Sc[ac2[q]];
        jl = le[g];
        if (jl > j) {
          for (; j < jl; j++) { x = r[bh[j]]; if (x !== 0) { S += x; Sc[bc1[j]] += x; Sc[bc2[j]] += x; } }
          for (q = g1; q < g2; q++) { s = smO[q]; wq[q] += 0.5 * (S - Sc[ac1[q]] - Sc[ac2[q]] + (s >= 0 ? r[s] : 0) - wq[q]); }
        }
      }
      for (; j < nb; j++) { x = r[bh[j]]; if (x !== 0) { S += x; Sc[bc1[j]] += x; Sc[bc2[j]] += x; } }
      // S, Sc now hold the run-out's total valid opponent mass
      for (q = 0; q < na; q++) { var h = ah[q]; s = smO[q]; win[h] += wq[q]; mass[h] += S - Sc[ac1[q]] - Sc[ac2[q]] + (s >= 0 ? r[s] : 0); }
    }
    for (var h4 = 0; h4 < n; h4++) win[h4] = mass[h4] > 0 ? win[h4] / mass[h4] : 0.5;
    return win; // equity in [0,1]
  };
  /* scratch buffers (one solver runs one sweep at a time) */
  Solver.prototype.bufW = function (c) {
    var B = this.bufs || (this.bufs = []), n = Math.max(this.H[0].n, this.H[1].n);
    return B[c] || (B[c] = new Float64Array(n));
  };
  Solver.prototype.bufN = function (c, m) { var B = this.bufs || (this.bufs = []), n = m * Math.max(this.H[0].n, this.H[1].n); return B[8 + c] || (B[8 + c] = new Float64Array(n)); };
  Solver.prototype.bufC = function (c, m) { var B = this.bufs || (this.bufs = []); return B[16 + c] || (B[16 + c] = new Float64Array(m || 52)); };

  /* terminal values for traverser i (chips relative to the subgame root, weighted by compatible opponent reach) */
  Solver.prototype.terminal = function (node, i, r) {
    if (node.t === 'o') return this.optout(i, r);
    var pc = node.pc !== undefined ? node.pc : this.potCommon;
    var T = pc + node.b[0] + node.b[1], base = node.s[i] - this.s0[i];
    var cm = this.compat(i, r), n = cm.length, out = new Float64Array(n), h;
    if (this.U) { var hi0 = utilAt(this.U, i, base + T); base = utilAt(this.U, i, base); T = hi0 - base; }
    if (node.t === 'f') {
      var v = base + (node.w === i ? T : 0);
      for (h = 0; h < n; h++) out[h] = v * cm[h];
      return out;
    }
    var eq = this.share(i, r, node.ro);
    for (h = 0; h < n; h++) out[h] = cm[h] * (base + T * eq[h]);
    if (node.lf) this.fitAdd(node, i, r, cm, out, T);
    return out;
  };
  /* leaf 'fit': add the betting correction of a street-end node (see FIT) to player i's check-down values */
  Solver.prototype.fitAdd = function (node, i, r, cm, out, T) {
    var o = 1 - i, F = FIT[streetOf((node.board || this.spec.board).length)], X = F.xk.length, N = 2 * X, Hi = this.H[i], Ho = this.H[o], h, a, b, k, x, u, s, tot = 0;
    var ff = node.ff || (node.ff = fitFeats(node.board || this.spec.board, F.xk)), D = node.fT || (node.fT = fitTable(F, Math.min(node.s[0], node.s[1]) / T));
    var M = new Float64Array(N), G = new Float64Array(N);
    for (h = 0; h < Ho.n; h++) { x = r[h]; if (x === 0) continue; k = Ho.combo[h]; a = ff.lo[k]; u = ff.w[k] * x; s = ff.sd[k]; b = x - u; tot += x; M[a] += u; M[a + 1] += b; M[a + X] += u * s; M[a + 1 + X] += b * s; }
    if (!(tot > 0)) return;
    var g = T / tot;
    if (i === 0) for (a = 0; a < N; a++) { s = 0; for (b = 0; b < N; b++) s += D[a * N + b] * M[b]; G[a] = s * g; }
    else for (b = 0; b < N; b++) { s = 0; for (a = 0; a < N; a++) s -= D[a * N + b] * M[a]; G[b] = s * g; }
    for (h = 0; h < Hi.n; h++) { k = Hi.combo[h]; a = ff.lo[k]; u = ff.w[k]; s = ff.sd[k]; out[h] += cm[h] * (u * (G[a] + s * G[a + X]) + (1 - u) * (G[a + 1] + s * G[a + 1 + X])); }
  };
  /* gadget opt-out: the gadget player takes alt (its per-hand value from the earlier solve); the other player gets
     the rest of the root pot (zero-sum: the two values of a hand pair sum to the pot at the root) */
  Solver.prototype.optout = function (i, r) {
    var gp = this.gp, n = this.H[i].n, out;
    if (i === gp) { var cm = this.compat(i, r); out = new Float64Array(n); for (var h = 0; h < n; h++) out[h] = this.alt[h] * cm[h]; return out; }
    var pot = this.potCommon + this.spec.bets[0] + this.spec.bets[1], no = this.H[gp].n, r2 = new Float64Array(no);
    for (var o = 0; o < no; o++) r2[o] = r[o] * (pot - this.alt[o]);
    return this.compat(i, r2);
  };

  /* v3-icm: spec.util = { lo: [l0, l1(, l2)], dx: [..], v: [table, ..] } maps player i's chips after the hand, relative to the
     solve's root stack, to prize equity in chips-equivalents (concave: a lost chip weighs more than a won one), linearly
     interpolated. Every terminal and k4-leaf payoff goes through it; the solve is then no longer zero-sum. Absent = chips. */
  function utilAt(U, i, x) {
    var t = U.v[i], z = (x - U.lo[i]) / U.dx[i], k = Math.max(0, Math.min(t.length - 2, Math.floor(z))); z -= k;
    return t[k] * (1 - z) + t[k + 1] * z;
  }
  function regMatch(src, n, A) { return regMatchInto(src, n, A, new Float64Array(n * A)); }
  function regMatchInto(src, n, A, st) {
    for (var h = 0; h < n; h++) {
      var tot = 0, a, x;
      for (a = 0; a < A; a++) { x = src[h * A + a]; if (x > 0) tot += x; }
      for (a = 0; a < A; a++) { x = src[h * A + a]; st[h * A + a] = tot > 0 ? (x > 0 ? x / tot : 0) : 1 / A; }
    }
    return st;
  }
  Solver.prototype.strategy = function (node, avg) {
    if (node.fixed) return node.fixed;
    if (this.we) this.wPull(node);
    return regMatch(avg ? node.sum : node.reg, this.H[node.p].n, node.acts.length);
  };
  Solver.prototype.leafStrat = function (node, q, avg) { if (this.we) this.wPull(node); return regMatch(avg ? node.lsum[q] : node.lreg[q], this.H[q].n, KL); };

  /* ov-pop H4-lite: spec.lock.pq = population fold-frequency offsets {street*10 + 1: [log-odds offset per facing-size
     bucket]} for the human seat, applied on top of the other locks at nodes where the locked player faces a single bet
     (nb = 1): the reach-weighted fold frequency f -> logistic(logit(f) + offset), via fqLocked. pq.r (optional, < 1):
     every hand's raise share there x r, the removed share calls (the pool under-raises). pq.abs / pq.aw: an absolute
     population fold rate per bucket; the fold frequency moves aw of the way (in log-odds) toward it, upward only */
  /* v3-exploit: data-biased response (Johanson & Bowling 2009). spec.lock.mdl (P.RespModel.lockFor) is a complete policy of the
     locked player by hand strength; at each of its nodes on this street it plays that FIXED policy with probability p (p1 /
     p2 facing a first bet / a raise, pB not facing one) and its own regret-matched (best-responding) one with 1 - p. Unlike
     the offset locks the model part does not move while Elite adapts to it, and p bounds what a wrong model can cost. */
  var strMemo = new Map();
  function strOf(board) { // strengths of the last ~100 boards (a turn tree that plays the river out needs 48 rivers per solve)
    var k = boardKey(board), s = strMemo.get(k); if (s) return s;
    if (strMemo.size > 100) strMemo.clear();
    s = P.Equity.comboStrengths(board).str; strMemo.set(k, s); return s;
  }
  Solver.prototype.mdlStrat = function (node) {
    var L = this.lock, M = node.st > this.tree.street ? L.mdl.nx : L.mdl, o; if (!L.mst) L.mst = new Map();
    o = L.mst.get(node); if (o) return o;
    if (!M) { L.mst.set(node, o = { st: null, p: 0 }); return o; } // (a street the model was not given for)
    var str = strOf(node.bd);
    var H = this.H[node.p], n = H.n, A = node.acts.length, NB = M.NB, st = new Float64Array(n * A), a, h, b, agg = [], fc = node.acts[0].kind === 'fold', bets = fc ? 2 : 1;
    for (a = bets; a < A; a++) agg.push(a);
    var T = this.potCommon + node.b[0] + node.b[1], cur = Math.max(node.b[0], node.b[1]), tc = cur - node.b[node.p], share = [], mx = -1, md = 1e18;
    if (agg.length) { // its bets go mostly to the tree size nearest its usual size, raises to the smallest raise
      for (a = 0; a < agg.length; a++) { var d = fc ? a : Math.abs(Math.log(Math.max(1e-3, (node.acts[agg[a]].to - node.b[node.p]) / Math.max(1, T))) - Math.log(M.sz)); if (d < md) { md = d; mx = a; } }
      for (a = 0; a < agg.length; a++) share.push(agg.length === 1 ? 1 : a === mx ? 0.8 : 0.2 / (agg.length - 1));
    }
    var C = null, R = null, p = M.pB;
    if (fc) {
      var F = node.nb > 1 ? M.F2 : M.F1, fx = tc / Math.max(1, T - tc), X = M.FX, j = 0; R = node.nb > 1 ? M.R2 : M.R1; p = node.nb > 1 ? M.p2 : M.p1;
      while (j < X.length - 2 && X[j + 1] < fx) j++;
      var w = Math.max(0, Math.min(1, (fx - X[j]) / (X[j + 1] - X[j]))); C = F[j].map(function (x, i) { return (1 - w) * x + w * F[j + 1][i]; });
    }
    for (h = 0; h < n; h++) {
      b = Math.min(NB - 1, Math.max(0, Math.floor(str[H.combo[h]] * NB)));
      var r = agg.length ? (fc ? R[b] : M.B[b]) : 0;
      if (fc) { st[h * A] = (1 - r) * (1 - C[b]); st[h * A + 1] = (1 - r) * C[b]; } else st[h * A] = 1 - r;
      for (a = 0; a < agg.length; a++) st[h * A + agg[a]] = r * share[a];
      for (a = 0; a < A; a++) st[h * A + a] = (1 - M.tr) * st[h * A + a] + M.tr / A;
    }
    o = { st: st, p: Math.max(0, Math.min(0.98, p)) }; L.mst.set(node, o);
    return o;
  };
  Solver.prototype.mdlLocked = function (node, st) {
    var m = this.mdlStrat(node), q = m.p, s = m.st; if (!(q > 0)) return st; var n = s.length;
    if (!node.bm) node.bm = new Float64Array(n);
    for (var k = 0, o = node.bm; k < n; k++) o[k] = q * s[k] + (1 - q) * st[k];
    return node.bm;
  };
  Solver.prototype.locked = function (node, st, rO) {
    if (this.lock && this.lock.mdl) return node.p === this.lock.p && !node.fixed && node.t === 'a' ? this.mdlLocked(node, st) : st;
    var L = this.lock, out = this.locked0(node, st, rO);
    if (!L || !L.pq || !rO || node.p !== L.p || node.fixed || node.acts[0].kind !== 'fold') return out;
    var row = L.pq[node.st * 10 + Math.min(2, Math.max(1, node.nb))], fx = node.fx, bk = fx < 0.4 ? 0 : fx < 0.7 ? 1 : fx < 1.0 ? 2 : fx < 1.6 ? 3 : 4;
    var lor = row ? row[bk] : 0;
    if (lor) out = this.fqLocked(node, out, rO, lor);
    var ab = L.pq.abs && node.nb === 1 ? L.pq.abs[node.st * 10 + 1] : null, F = ab ? ab[bk] : 0;
    if (F > 0 && L.pq.aw > 0) { // pq.abs: absolute population fold rate F; target logit = (1 - aw) logit(f) + aw logit(F), only upward
      var B = node.acts.length, tw = 0, f0 = 0;
      for (var q = 0; q < this.H[node.p].n; q++) { tw += rO[q]; f0 += rO[q] * out[q * B]; }
      if (tw > 0) {
        f0 = Math.max(1e-4, Math.min(1 - 1e-4, f0 / tw));
        var l0 = Math.log(f0 / (1 - f0)), lF = Math.log(F / (1 - F)), d = L.pq.aw * (lF - l0);
        if (d > 0) out = this.fqLocked(node, out, rO, d);
      }
    }
    var m = L.pq.r, A = node.acts.length; // pq.r < 1: the raise share of every hand x r, the rest goes to call (under-raising)
    if (m === undefined || !(m < 1) || A < 3 || node.nb !== 1) return out;
    var n = this.H[node.p].n, o2 = out === st ? new Float64Array(st.length) : out;
    for (var h = 0; h < n; h++) {
      var rs = 0, a; for (a = 2; a < A; a++) rs += out[h * A + a];
      o2[h * A] = out[h * A]; o2[h * A + 1] = out[h * A + 1] + rs * (1 - m);
      for (a = 2; a < A; a++) o2[h * A + a] = out[h * A + a] * m;
    }
    return o2;
  };
  /* apply the exploit lock to an opponent strategy at a node where it faces a bet (fold is action 0) */
  Solver.prototype.locked0 = function (node, st, rO) {
    var L = this.lock;
    if (!L || node.p !== L.p || node.fixed) return st;
    if (node.acts[0].kind === 'check' && L.fq) { // Phase 3 check-frequency target where it is not facing a bet (key street*10)
      var rc = L.fq[node.st * 10], lc = rc ? rc[0] : null;
      return lc !== null && lc !== undefined && rO ? this.fqLocked(node, st, rO, lc) : st;
    }
    if (node.acts[0].kind !== 'fold') return st;
    var base = L.shift;
    if (L.fq) { // Phase 3 frequency target (needs the opponent's reach at the node)
      var rq = L.fq[node.st * 10 + Math.min(2, Math.max(1, node.nb))], fx0 = node.fx, bq = fx0 < 0.4 ? 0 : fx0 < 0.7 ? 1 : fx0 < 1.0 ? 2 : fx0 < 1.6 ? 3 : 4;
      var lor = rq ? rq[bq] : null;
      if (lor !== null && lor !== undefined && rO) return this.fqLocked(node, st, rO, lor);
    }
    if (L.sh) { // per-node shift: street, bets so far, facing-size bucket (Phase 2)
      var row = L.sh[node.st * 10 + Math.min(2, Math.max(1, node.nb))], fx = node.fx, bk = fx < 0.4 ? 0 : fx < 0.7 ? 1 : fx < 1.0 ? 2 : fx < 1.6 ? 3 : 4;
      base = row ? row[bk] || 0 : 0;
      if (!base) return st;
      base = Math.max(-0.6, Math.min(0.6, base));
    }
    var n = this.H[node.p].n, A = node.acts.length, out = new Float64Array(st.length);
    for (var h = 0; h < n; h++) {
      var f = st[h * A], sh = base * L.weak[h], nf = sh > 0 ? f + sh * (1 - f) : f * (1 + sh);
      var rest = 1 - f, scale = rest > 1e-9 ? (1 - nf) / rest : 0;
      out[h * A] = nf;
      for (var a = 1; a < A; a++) out[h * A + a] = rest > 1e-9 ? st[h * A + a] * scale : (1 - nf) / (A - 1);
    }
    return out;
  };

  /* Phase 3: move the reach-weighted fold frequency f of the locked player at this node to logistic(logit(f) + lor) with
     one weak-weighted shift sh in [-1, 1] (same per-hand form as the global shift), found by bisection */
  Solver.prototype.fqLocked = function (node, st, rO, lor) {
    var L = this.lock, n = this.H[node.p].n, A = node.acts.length, W = L.weak, tw = 0, f0 = 0, h;
    for (h = 0; h < n; h++) { tw += rO[h]; f0 += rO[h] * st[h * A]; }
    if (!(tw > 0) || !lor) return st;
    f0 /= tw;
    var fc = Math.max(1e-4, Math.min(1 - 1e-4, f0)), tgt = 1 / (1 + Math.exp(-(Math.log(fc / (1 - fc)) + lor)));
    var mean = function (sh) { var m = 0; for (var q = 0; q < n; q++) { if (!(rO[q] > 0)) continue; var f = st[q * A], s = sh * W[q]; m += rO[q] * (s > 0 ? f + s * (1 - f) : f * (1 + s)); } return m / tw; };
    var lo = -1, hi = 1, sh;
    if (mean(hi) <= tgt) sh = hi; else if (mean(lo) >= tgt) sh = lo;
    else { for (var it = 0; it < 18; it++) { var mid = 0.5 * (lo + hi); if (mean(mid) < tgt) lo = mid; else hi = mid; } sh = 0.5 * (lo + hi); }
    var out = new Float64Array(st.length);
    for (h = 0; h < n; h++) {
      var f1 = st[h * A], s1 = sh * W[h], nf = s1 > 0 ? f1 + s1 * (1 - f1) : f1 * (1 + s1), rest = 1 - f1, sc = rest > 1e-9 ? (1 - nf) / rest : 0;
      out[h * A] = nf;
      for (var a = 1; a < A; a++) out[h * A + a] = rest > 1e-9 ? st[h * A + a] * sc : (1 - nf) / (A - 1);
    }
    return out;
  };
  /* Phase 2 gadget mixing: P(enter) = pg * e_model(h) + (1 - pg) * the regret-matched choice (the average strategy then
     holds the mixture too, so rootReach / br / ev see the model's share) */
  Solver.prototype.gmixed = function (st) {
    var G = this.gmix, n = G.e.length, out = new Float64Array(st.length);
    for (var h = 0; h < n; h++) { var e = G.pg * G.e[h] + (1 - G.pg) * st[h * 2 + 1]; out[h * 2 + 1] = e; out[h * 2] = 1 - e; }
    return out;
  };
  /* discounted CFR update (spec.alg, default 'dcfr'): positive regrets * t^a/(t^a+1), negative * 0.5 (or floored at 0 with
     fl), strategy sum * (t/(t+1))^g. research/v3/solver.md compares them. */
  var ALGS = { dcfr: { a: 1.5, g: 2, fl: false }, dcfr4: { a: 1.5, g: 4, fl: false }, dcfrp: { a: 1.5, g: 4, fl: true } };
  Solver.prototype.update = function (reg, sum, st, vals, v, rI, n, A) {
    var t = this.t, X = this.alg || ALGS.dcfr, pd = Math.pow(t, X.a) / (Math.pow(t, X.a) + 1), sd = Math.pow(t / (t + 1), X.g);
    for (var h = 0; h < n; h++) for (var a = 0; a < A; a++) {
      var k = h * A + a, rg = reg[k];
      rg = (rg > 0 ? rg * pd : rg * 0.5) + vals[a][h] - v[h];
      reg[k] = X.fl && rg < 0 ? 0 : rg;
      sum[k] = sum[k] * sd + rI[h] * st[k];
    }
  };

  Solver.prototype.cfr = function (node, i, rI, rO) {
    var tt = node.t;
    if (tt === 'c') return this.chance(node, i, rI, rO, 0);
    if (tt === 'L') return this.leafCfr(node, i, rI, rO);
    if (tt !== 'a' && tt !== 'g') return this.terminal(node, i, rO);
    var p = node.p, A = node.acts.length, n = this.H[p].n, a, h, st;
    // M2: the node's own scratch arrays instead of fresh ones on every visit (a node is visited once per traversal and
    // its arrays are only read by its parent before the next traversal; same values, same order)
    if (!node.bx) { node.bx = []; for (a = 0; a < A; a++) node.bx.push(new Float64Array(n)); node.bv = new Float64Array(n); node.bs = new Float64Array(n * A); }
    st = node.fixed ? node.fixed : regMatchInto(node.reg, n, A, node.bs);
    if (p !== i && this.lock) st = this.locked(node, st, rO);
    if (tt === 'g' && this.gmix) st = this.gmixed(st);
    if (p === i) {
      var vals = [], v = node.bv;
      for (a = 0; a < A; a++) {
        var ri = node.bx[a];
        for (h = 0; h < n; h++) ri[h] = rI[h] * st[h * A + a];
        vals.push(this.cfr(node.kids[a], i, ri, rO));
      }
      for (h = 0; h < n; h++) { var s = 0; for (a = 0; a < A; a++) s += st[h * A + a] * vals[a][h]; v[h] = s; }
      if (!node.fixed) this.update(node.reg, node.sum, st, vals, v, rI, n, A);
      return v;
    }
    var out = null;
    for (a = 0; a < A; a++) {
      var ro = node.bx[a], any = false;
      for (h = 0; h < n; h++) { ro[h] = rO[h] * st[h * A + a]; if (ro[h] > 0) any = true; }
      if (!any) continue;
      var c = this.cfr(node.kids[a], i, rI, ro);
      if (!out) out = c; else for (h = 0; h < c.length; h++) out[h] += c[h];
    }
    return out || new Float64Array(this.H[i].n);
  };

  /* chance node: value = sum over dealt cards of (card weight x subtree value), with both players' hands holding the
     card removed from that subtree (exact expectation with weight 1/K: every disjoint hand pair sees K cards) */
  Solver.prototype.chance = function (node, i, rI, rO, mode) {
    var n = this.H[i].n, out = new Float64Array(n), CH = this.cardHands, w = node.w;
    for (var c = 0; c < node.cards.length; c++) {
      var card = node.cards[c], hi = CH[i][card], ho = CH[1 - i][card], k;
      var rO2 = Float64Array.from(rO); for (k = 0; k < ho.length; k++) rO2[ho[k]] = 0;
      var v;
      if (mode === 0) { var rI2 = Float64Array.from(rI); for (k = 0; k < hi.length; k++) rI2[hi[k]] = 0; v = this.cfr(node.kids[c], i, rI2, rO2); }
      else if (mode === 1) v = this.br(node.kids[c], i, rO2);
      else v = this.ev(node.kids[c], i, rO2);
      for (k = 0; k < hi.length; k++) v[hi[k]] = 0;
      for (var h = 0; h < n; h++) out[h] += w * v[h];
    }
    return out;
  };

  /* k4 leaf: values of the traverser's four continuation strategies against the opponent's leaf mix (current
     regret-matching strategy, or the average one when avg). One betting round per run-out (see CONT):
       OOP first: bets B = min(beta*T, stack) with b0 or checks; IP then bets with b1; facing a bet, call with c.
     For opponent weights x (its reach), channel 1 = x*bet-ish, channel 2 = x*call-ish (IP: b1, c1; OOP: b0,
     (1-b0)c0), one sorted sweep gives W (win mass, half ties) and C (compatible mass) of all three channels; the
     traverser's value is then linear in (W0..2, C0..2) with its own b, c as coefficients. Pooled over run-outs. */
  Solver.prototype.leafVals = function (node, i, rO, avgOpp) {
    if (this.bpl) return this.bpLeafVals(node, i, rO, avgOpp);
    var o = 1 - i, Hi = this.H[i], Ho = this.H[o], ni = Hi.n, K = KL, sm = this.same[i];
    var pc = node.pc !== undefined ? node.pc : this.potCommon;
    var T = pc + node.b[0] + node.b[1], E2 = Math.min(node.s[0], node.s[1]), jam = E2 <= CONT.jamSpr * T, cls = jam ? 8 : 0;
    var Bt = jam ? E2 : Math.min(CONT.beta * T, E2), P2 = T + 2 * Bt;
    var so = this.leafStrat(node, o, avgOpp), list = (node.ro || this.ro).list;
    var acc = new Float64Array(ni * K), msum = new Float64Array(ni), base = node.s[i] - this.s0[i];
    if (this.U) { // pot won at a check-down or fold, pot won / bet lost after a called bet, in prize equity
      var u0 = utilAt(this.U, i, base), uw = utilAt(this.U, i, base + T), uW = utilAt(this.U, i, base + T + Bt), uL = utilAt(this.U, i, base - Bt);
      base = u0; T = uw - u0; Bt = u0 - uL; P2 = uW - uL;
    }
    /* M2: the same arithmetic in the same order as the plain merge sweep, restructured for speed: the run-out's sweep plan
       (planOf), opponent channels X[3q + c] by B-list position and traverser W[3q + c] by A-list position (interleaved),
       per-card sums Sc[3 card + c], the K = 4 loops unrolled (left-to-right sums kept), the traverser branch hoisted */
    var X = this.bufN(0, 3), Wq = this.bufN(1, 3), Sc = this.bufC(0, 156), oIP = o === 1, i0 = i === 0;
    for (var k = 0; k < list.length; k++) {
      var ro = list[k], pl = planOf(ro, i, o, Hi, Ho, sm), ah = pl.ah, bh = pl.bh, na = pl.na, nb = pl.nb;
      var ac1 = pl.ac1, ac2 = pl.ac2, bc1 = pl.bc1, bc2 = pl.bc2, smB = pl.smB, gs = pl.gs, lt = pl.lt, le = pl.le, ng = pl.ng;
      var po = ro.polS[o], pi = ro.polS[i], q, oh, x, y, z, h, sh, q3, a1, a2;
      for (q = 0; q < nb; q++) {
        oh = bh[q]; x = rO[oh]; q3 = 3 * q; X[q3] = x;
        if (x === 0) { X[q3 + 1] = 0; X[q3 + 2] = 0; continue; }
        var b8 = q * 16 + cls, so4 = oh * K;
        var t0 = so[so4], t1 = so[so4 + 1], t2 = so[so4 + 2], t3 = so[so4 + 3];
        var p0 = po[b8], p1 = po[b8 + 1], p2 = po[b8 + 2], p3 = po[b8 + 3], c0 = po[b8 + 4], c1 = po[b8 + 5], c2 = po[b8 + 6], c3 = po[b8 + 7];
        X[q3 + 1] = x * (t0 * p0 + t1 * p1 + t2 * p2 + t3 * p3);
        X[q3 + 2] = x * (oIP ? t0 * c0 + t1 * c1 + t2 * c2 + t3 * c3 : t0 * ((1 - p0) * c0) + t1 * ((1 - p1) * c1) + t2 * ((1 - p2) * c2) + t3 * ((1 - p3) * c3));
      }
      Sc.fill(0);
      var S0 = 0, S1 = 0, S2 = 0, jj = 0, jl, g1, g2, j3;
      for (var g = 0; g < ng; g++) {
        g1 = gs[g]; g2 = gs[g + 1]; jl = lt[g];
        for (; jj < jl; jj++) {
          j3 = 3 * jj; x = X[j3];
          if (x !== 0) { a1 = 3 * bc1[jj]; a2 = 3 * bc2[jj]; y = X[j3 + 1]; z = X[j3 + 2]; S0 += x; Sc[a1] += x; Sc[a2] += x; S1 += y; Sc[a1 + 1] += y; Sc[a2 + 1] += y; S2 += z; Sc[a1 + 2] += z; Sc[a2 + 2] += z; }
        }
        for (q = g1; q < g2; q++) { a1 = 3 * ac1[q]; a2 = 3 * ac2[q]; q3 = 3 * q; Wq[q3] = S0 - Sc[a1] - Sc[a2]; Wq[q3 + 1] = S1 - Sc[a1 + 1] - Sc[a2 + 1]; Wq[q3 + 2] = S2 - Sc[a1 + 2] - Sc[a2 + 2]; }
        jl = le[g];
        if (jl > jj) {
          for (; jj < jl; jj++) {
            j3 = 3 * jj; x = X[j3];
            if (x !== 0) { a1 = 3 * bc1[jj]; a2 = 3 * bc2[jj]; y = X[j3 + 1]; z = X[j3 + 2]; S0 += x; Sc[a1] += x; Sc[a2] += x; S1 += y; Sc[a1 + 1] += y; Sc[a2 + 1] += y; S2 += z; Sc[a1 + 2] += z; Sc[a2 + 2] += z; }
          }
          for (q = g1; q < g2; q++) {
            a1 = 3 * ac1[q]; a2 = 3 * ac2[q]; sh = 3 * smB[q]; q3 = 3 * q;
            var e0 = S0 - Sc[a1] - Sc[a2] + (sh >= 0 ? X[sh] : 0), e1 = S1 - Sc[a1 + 1] - Sc[a2 + 1] + (sh >= 0 ? X[sh + 1] : 0), e2 = S2 - Sc[a1 + 2] - Sc[a2 + 2] + (sh >= 0 ? X[sh + 2] : 0);
            Wq[q3] += 0.5 * (e0 - Wq[q3]); Wq[q3 + 1] += 0.5 * (e1 - Wq[q3 + 1]); Wq[q3 + 2] += 0.5 * (e2 - Wq[q3 + 2]);
          }
        }
      }
      for (; jj < nb; jj++) {
        j3 = 3 * jj; x = X[j3];
        if (x !== 0) { a1 = 3 * bc1[jj]; a2 = 3 * bc2[jj]; y = X[j3 + 1]; z = X[j3 + 2]; S0 += x; Sc[a1] += x; Sc[a2] += x; S1 += y; Sc[a1 + 1] += y; Sc[a2 + 1] += y; S2 += z; Sc[a1 + 2] += z; Sc[a2 + 2] += z; }
      }
      for (q = 0; q < na; q++) {
        h = ah[q]; a1 = 3 * ac1[q]; a2 = 3 * ac2[q]; sh = 3 * smB[q]; q3 = 3 * q;
        var C0 = S0 - Sc[a1] - Sc[a2] + (sh >= 0 ? X[sh] : 0), C1 = S1 - Sc[a1 + 1] - Sc[a2 + 1] + (sh >= 0 ? X[sh + 1] : 0), C2 = S2 - Sc[a1 + 2] - Sc[a2 + 2] + (sh >= 0 ? X[sh + 2] : 0);
        var W0 = Wq[q3], W1 = Wq[q3 + 1], W2 = Wq[q3 + 2], hb = q * 16 + cls, hk = h * K;
        msum[h] += C0;
        var A0 = T * (W0 - W1), Ac1 = P2 * W1 - Bt * C1, Ac2 = P2 * W2 - Bt * C2;
        var b0 = pi[hb], b1 = pi[hb + 1], b2 = pi[hb + 2], b3 = pi[hb + 3], d0 = pi[hb + 4], d1 = pi[hb + 5], d2 = pi[hb + 6], d3 = pi[hb + 7];
        if (i0) {
          var Af0 = T * (C0 - C2), F0 = Af0 + Ac2;
          acc[hk] += (1 - b0) * (A0 + d0 * Ac1) + b0 * F0; acc[hk + 1] += (1 - b1) * (A0 + d1 * Ac1) + b1 * F0;
          acc[hk + 2] += (1 - b2) * (A0 + d2 * Ac1) + b2 * F0; acc[hk + 3] += (1 - b3) * (A0 + d3 * Ac1) + b3 * F0;
        } else {
          var F1 = T * (C0 - C1 - C2) + Ac2;
          acc[hk] += (1 - b0) * A0 + b0 * F1 + d0 * Ac1; acc[hk + 1] += (1 - b1) * A0 + b1 * F1 + d1 * Ac1;
          acc[hk + 2] += (1 - b2) * A0 + b2 * F1 + d2 * Ac1; acc[hk + 3] += (1 - b3) * A0 + b3 * F1 + d3 * Ac1;
        }
      }
    }
    var cm = this.compat(i, rO), out = [], j;
    for (j = 0; j < K; j++) {
      var arr = new Float64Array(ni);
      for (h = 0; h < ni; h++) arr[h] = cm[h] * (base + (msum[h] > 0 ? acc[h * K + j] / msum[h] : 0.5 * T));
      out.push(arr);
    }
    return out;
  };
  /* M1 blueprint leaf: value of the traverser's four continuations (blueprint, fold-, call-, raise-biased) against the
     opponent's leaf mix = exact check-down equity over the run-outs (as the 'eq' leaf) plus the blueprint's betting
     correction D[j][m][b_i][b_o] (pot units, by the two hands' street buckets; sim/blueprint/leafgen.js), linear in the
     opponent's reach per bucket and continuation (card removal of the correction term: scaled by compatible mass). */
  Solver.prototype.bpLeafVals = function (node, i, rO, avgOpp) {
    var o = 1 - i, Hi = this.H[i], ni = Hi.n, no = this.H[o].n, K = KL, BP = this.bpl, h, j, m, b;
    var pc = node.pc !== undefined ? node.pc : this.potCommon, T = pc + node.b[0] + node.b[1], E2 = Math.min(node.s[0], node.s[1]);
    var tab = node.bpT || (node.bpT = P.BPLeaf.table(BP.stack, streetOf(node.board.length), E2 / T));
    var bk = BP.bk(node.board), bi = bk[i], bo = bk[o], B = tab.B, D = tab.D, BB2 = B * B;
    var so = this.leafStrat(node, o, avgOpp), Mo = new Float64Array(K * B), tot = 0, x, ob;
    for (h = 0; h < no; h++) {
      x = rO[h]; if (x === 0) continue; ob = bo[h]; if (ob < 0) continue;
      tot += x; for (m = 0; m < K; m++) Mo[m * B + ob] += x * so[h * K + m];
    }
    var W = new Float64Array(K * B), seen = new Uint8Array(B);
    for (h = 0; h < ni; h++) {
      var bh = bi[h]; if (bh < 0 || seen[bh]) continue; seen[bh] = 1;
      for (j = 0; j < K; j++) {
        var acc = 0;
        for (m = 0; m < K; m++) {
          var mo = m * B;
          if (i === 0) { var r0 = (j * 4 + m) * BB2 + bh * B; for (b = 0; b < B; b++) acc += D[r0 + b] * Mo[mo + b]; }
          else { var r1 = (m * 4 + j) * BB2 + bh; for (b = 0; b < B; b++) acc -= D[r1 + b * B] * Mo[mo + b]; }
        }
        W[j * B + bh] = acc;
      }
    }
    var eq = this.share(i, rO, node.ro), cm = this.compat(i, rO), base = node.s[i] - this.s0[i], out = [];
    for (j = 0; j < K; j++) {
      var arr = new Float64Array(ni);
      for (h = 0; h < ni; h++) { var bb = bi[h], v = cm[h] * (base + T * eq[h]); if (bb >= 0 && tot > 0) v += T * cm[h] / tot * W[j * B + bb]; arr[h] = v; }
      out.push(arr);
    }
    return out;
  };
  /* blueprint-leaf state of a solve: the blueprint depth used (spec.bpStack, else the effective stack at the root in bb) and
     the hands' buckets per leaf board; null (k4 heuristic leaves) when no table is registered */
  function bpInit(spec, H) {
    var BL = P.BPLeaf, bb = spec.bb || 50;
    if (!BL || !BL.ready()) return null;
    var stack = spec.bpStack || (Math.min(spec.stacks[0] + spec.bets[0], spec.stacks[1] + spec.bets[1]) + spec.pot / 2) / bb, per = {};
    if (!BL.table(stack, streetOf(spec.board.length), 1)) return null;
    return { stack: stack, bk: function (board) {
      var key = boardKey(board);
      if (per[key]) return per[key];
      var all = BL.bucketsFor(board);
      return (per[key] = H.map(function (Hq) { var a = new Int16Array(Hq.n); for (var q = 0; q < Hq.n; q++) a[q] = all[Hq.combo[q]]; return a; }));
    } };
  }
  Solver.prototype.leafCfr = function (node, i, rI, rO) {
    var n = this.H[i].n, vals = this.leafVals(node, i, rO, false), st = this.leafStrat(node, i, false), v = new Float64Array(n);
    for (var h = 0; h < n; h++) { var s = 0; for (var j = 0; j < KL; j++) s += st[h * KL + j] * vals[j][h]; v[h] = s; }
    this.update(node.lreg[i], node.lsum[i], st, vals, v, rI, n, KL);
    return v;
  };

  /* anytime run: iterations accumulate across calls; stops at `iters`, after msBudget ms, or when spec.cancel() */
  Solver.prototype.run = function (iters, msBudget, cancel) {
    var t0 = Date.now(), H = this.H, top = this.tree.top, stop = cancel || this.spec.cancel;
    if (this.we && iters > 0) { try { this.wUp(); } catch (e) { if (this.t > 0) throw e; this.wFail(e); top = this.tree.top; H = this.H; } }
    for (var it = 0; it < iters; it++) {
      this.t++;
      if (this.we) this.wIter();
      else for (var i = 0; i < 2; i++) this.cfr(top, i, H[i].w, H[1 - i].w);
      if (msBudget && it >= 8 && Date.now() - t0 > msBudget) { it++; break; }
      if (stop && stop()) { it++; this.cancelled = true; break; }
    }
    this.ms = (this.ms || 0) + Date.now() - t0;
    return this;
  };

  /* best-response value for player i against the other's average strategy (for testing / exploitability).
     Nodes of player i with a fixed strategy (locks used by the measurement scripts) play that strategy. */
  Solver.prototype.br = function (node, i, rO) {
    if (this.we) return this.wCall(node, i, rO, 1);
    var tt = node.t, A, a, h, n;
    if (tt === 'c') return this.chance(node, i, null, rO, 1);
    if (tt === 'L') {
      var lv = this.leafVals(node, i, rO, true), bst = lv[0];
      for (var j = 1; j < KL; j++) for (h = 0; h < bst.length; h++) if (lv[j][h] > bst[h]) bst[h] = lv[j][h];
      return bst;
    }
    if (tt !== 'a' && tt !== 'g') return this.terminal(node, i, rO);
    A = node.acts.length;
    if (node.p === i) {
      if (node.fixed) { var fs = node.fixed, nn = this.H[i].n, acc = new Float64Array(nn); for (a = 0; a < A; a++) { var vv = this.br(node.kids[a], i, rO); for (h = 0; h < nn; h++) acc[h] += fs[h * A + a] * vv[h]; } return acc; }
      var best = null;
      for (a = 0; a < A; a++) { var v = this.br(node.kids[a], i, rO); if (!best) best = v; else for (h = 0; h < v.length; h++) if (v[h] > best[h]) best[h] = v[h]; }
      return best;
    }
    var st = this.locked(node, this.strategy(node, true), rO), out = null; n = this.H[node.p].n;
    for (a = 0; a < A; a++) {
      var ro = new Float64Array(n);
      for (h = 0; h < n; h++) ro[h] = rO[h] * st[h * A + a];
      var c = this.br(node.kids[a], i, ro);
      if (!out) out = c; else for (h = 0; h < c.length; h++) out[h] += c[h];
    }
    return out;
  };
  /* per-hand counterfactual values of player i when both play their average strategies */
  Solver.prototype.ev = function (node, i, rO) {
    if (this.we) return this.wCall(node, i, rO, 2);
    var tt = node.t, A, a, h, n, st;
    if (tt === 'c') return this.chance(node, i, null, rO, 2);
    if (tt === 'L') {
      var lv = this.leafVals(node, i, rO, true), ls = this.leafStrat(node, i, true), ni = this.H[i].n, o2 = new Float64Array(ni);
      for (h = 0; h < ni; h++) for (var j = 0; j < KL; j++) o2[h] += ls[h * KL + j] * lv[j][h];
      return o2;
    }
    if (tt !== 'a' && tt !== 'g') return this.terminal(node, i, rO);
    A = node.acts.length; st = this.strategy(node, true);
    if (node.p === i) {
      var nn = this.H[i].n, acc = new Float64Array(nn);
      for (a = 0; a < A; a++) { var vv = this.ev(node.kids[a], i, rO); for (h = 0; h < nn; h++) acc[h] += st[h * A + a] * vv[h]; }
      return acc;
    }
    st = this.locked(node, st, rO); n = this.H[node.p].n;
    var out = new Float64Array(this.H[i].n);
    for (a = 0; a < A; a++) {
      var ro = new Float64Array(n), any = false;
      for (h = 0; h < n; h++) { ro[h] = rO[h] * st[h * A + a]; if (ro[h] > 0) any = true; }
      if (!any) continue;
      var c = this.ev(node.kids[a], i, ro);
      for (h = 0; h < c.length; h++) out[h] += c[h];
    }
    return out;
  };
  /* value of the average-strategy profile for player i */
  Solver.prototype.val = function (node, i, rI, rO) {
    var v = this.ev(node, i, rO), s = 0;
    for (var h = 0; h < v.length; h++) s += rI[h] * v[h];
    return s;
  };
  /* exploitability as a fraction of the pot at the root */
  Solver.prototype.exploitability = function () {
    var H = this.H, R = this.tree.top, tot = 0, mass = 0;
    for (var i = 0; i < 2; i++) {
      var b = this.br(R, i, H[1 - i].w);
      for (var h = 0; h < H[i].n; h++) tot += H[i].w[h] * b[h];
    }
    var cm = this.compat(0, H[1].w);
    for (var h0 = 0; h0 < H[0].n; h0++) mass += H[0].w[h0] * cm[h0];
    var pot = this.potCommon + this.spec.bets[0] + this.spec.bets[1];
    return (tot / mass - pot) / 2 / pot;
  };
  /* best-response value of player i against the other's average strategy, chips per unit of compatible hand-pair mass
     (relative to the subgame root): one BR pass. Phase 2 budgeted locks price a lock as the change in the opponent's BR
     value between the locked and the plain solve. */
  Solver.prototype.brValue = function (i) {
    var H = this.H, b = this.br(this.tree.top, i, H[1 - i].w), tot = 0, mass = 0, h;
    for (h = 0; h < H[i].n; h++) tot += H[i].w[h] * b[h];
    var cm = this.compat(0, H[1].w);
    for (h = 0; h < H[0].n; h++) mass += H[0].w[h] * cm[h];
    return mass > 0 ? tot / mass : 0;
  };
  /* player q's reach at the real root (the prior times the average "enter" probability behind a gadget) */
  Solver.prototype.rootReach = function (q) {
    var w = this.H[q].w;
    if (!(this.tree.top.t === 'g' && this.gp === q)) return w;
    var st = this.strategy(this.tree.top, true), out = new Float64Array(w.length);
    for (var h = 0; h < w.length; h++) out[h] = w[h] * st[h * 2 + 1];
    return out;
  };

  /* root average strategy for a combo of the acting player */
  Solver.prototype.rootProbs = function (combo) {
    var R = this.tree.root, Hp = this.H[R.p], h = Hp.pos[combo];
    if (h < 0) return null;
    var st = this.strategy(R, true), A = R.acts.length, out = [];
    for (var a = 0; a < A; a++) out.push(st[h * A + a]);
    return out;
  };
  /* the acting player's whole-range root strategy, as per-combo probability arrays (for belief updates).
     H.map gives the solved hand (itself or its residual bucket's representative) for every combo of the range. */
  Solver.prototype.rootRangeStrategy = function () {
    var R = this.tree.root, Hp = this.H[R.p], st = this.strategy(R, true), A = R.acts.length;
    return { H: Hp, A: A, st: st, acts: R.acts };
  };
  /* expected value (chips, relative to root) of each root action for a combo, against the opponent's average strategy */
  Solver.prototype.rootActionValues = function (combo) {
    var R = this.tree.root, i = R.p, Hp = this.H[i], h = Hp.pos[combo];
    if (h < 0) return null;
    var rO = this.rootReach(1 - i), cm = this.compat(i, rO), out = [];
    for (var a = 0; a < R.acts.length; a++) {
      var v = this.br(R.kids[a], i, rO); // br below the root approximates our own continuation (we re-solve later anyway)
      out.push(cm[h] > 0 ? v[h] / cm[h] : 0);
    }
    return out;
  };
  /* per-hand value (chips relative to the root, per unit of compatible opponent mass) of each root action for the
     acting player under both average strategies: [action][hand]. Used for the safe re-solving gadget's alt values. */
  Solver.prototype.rootActionEVs = function () {
    var R = this.tree.root, i = R.p, rO = this.rootReach(1 - i), cm = this.compat(i, rO), out = [];
    for (var a = 0; a < R.acts.length; a++) {
      var v = this.ev(R.kids[a], i, rO), u = new Float64Array(v.length);
      for (var h = 0; h < v.length; h++) u[h] = cm[h] > 0 ? v[h] / cm[h] : 0;
      out.push(u);
    }
    return out;
  };

  /* ------------------------------------------------------------------ WebAssembly engine (v3-solver, research/v3/solver.md)
     spec.eng = 'wasm' (CONFIG.v3Wasm in elite.js): the same CFR iterations, best-response and value passes run by
     sim/wasm/cfr.c (SIMD, single precision; embedded in js/ai/solver_wasm.js) instead of the JS methods above, which stay as
     the fallback when WebAssembly SIMD is missing. A solver's tree, hands, run-outs and regrets are laid out in one of
     WZ.max small linear memories when it runs (wUp); if another solver needs the memory first, the regrets and strategy
     sums are copied back to the node arrays (lossless) and re-loaded later. Node arrays are only filled on demand (wPull).
     Two things differ from the JS engine by design:
     - a check-down / all-in leaf before the river uses the pooled equity matrix of the two hand lists (one matrix-vector
       product instead of one sweep per run-out), so its cost no longer depends on the number of run-outs;
     - spec.exactRo: on the flop that matrix counts all 1,176 run-outs instead of the 49 sampled ones. */
  var WZ = { st: 0, on: true, max: 3, mod: null, pool: [], tick: 0, why: '' };
  var W_STK = 1 << 19, W_HEAP = W_STK + (6 << 20); // (C data + shadow stack below 512 KB; then the engine's own array stack)
  function b64bytes(s) {
    var T = {}, A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', i, n = s.length, o = 0;
    for (i = 0; i < 64; i++) T[A.charCodeAt(i)] = i;
    while (n && s[n - 1] === '=') n--;
    var u = new Uint8Array(n * 3 >> 2);
    for (i = 0; i < n; i += 4) {
      var v = T[s.charCodeAt(i)] << 18 | T[s.charCodeAt(i + 1)] << 12 | (i + 2 < n ? T[s.charCodeAt(i + 2)] << 6 : 0) | (i + 3 < n ? T[s.charCodeAt(i + 3)] : 0);
      u[o++] = v >> 16; if (o < u.length) u[o++] = v >> 8 & 255; if (o < u.length) u[o++] = v & 255;
    }
    return u;
  }
  function wasmReady() {
    if (!WZ.on) return false;
    if (WZ.st) return WZ.st > 0;
    WZ.st = -1;
    try {
      if (typeof WebAssembly === 'undefined') { WZ.why = 'no WebAssembly'; return false; }
      if (!P.SolverWasm && typeof window === 'undefined' && typeof load === 'function') load('js/ai/solver_wasm.js'); // (jsc scripts)
      var code = P.SolverWasm || (globalThis.Poker && globalThis.Poker.SolverWasm);
      if (!code) { WZ.st = 0; return false; } // (not loaded yet: ask again next time)
      WZ.mod = new WebAssembly.Module(b64bytes(code)); // (throws without SIMD support)
      WZ.pool.push(new WCtx());
      WZ.st = 1;
    } catch (e) { WZ.why = String((e && e.message) || e); }
    return WZ.st > 0;
  }
  function WCtx() {
    this.mem = new WebAssembly.Memory({ initial: 160 });
    this.x = new WebAssembly.Instance(WZ.mod, { env: { memory: this.mem } }).exports;
    this.s = null; this.used = 0; this.top = W_HEAP; this.views();
  }
  WCtx.prototype.views = function () { var b = this.mem.buffer; this.F = new Float32Array(b); this.I = new Int32Array(b); this.H = new Int16Array(b); this.U = new Uint8Array(b); };
  WCtx.prototype.al = function (bytes) { // bump allocation, 16-byte aligned; grows the memory (views are refreshed)
    var p = this.top, e = p + ((bytes + 15) & ~15), have = this.mem.buffer.byteLength;
    if (e > have) { this.mem.grow(Math.ceil((e - have) * 1.3 / 65536) + 16); this.views(); }
    this.top = e; return p;
  };
  WCtx.prototype.i16 = function (a) { var p = this.al(a.length * 2 + 8); this.H.set(a, p >> 1); return p; };
  WCtx.prototype.u8 = function (a) { var p = this.al(a.length + 8); this.U.set(a, p); return p; };
  WCtx.prototype.i32 = function (a) { var p = this.al(a.length * 4 + 8); this.I.set(a, p >> 2); return p; };
  WCtx.prototype.f32 = function (a, m) { var L = Math.max(a.length, m || 0), p = this.al(L * 4 + 16); this.F.fill(0, p >> 2, (p >> 2) + L); this.F.set(a, p >> 2); return p; };
  function wCtx(s) { // the solver's memory: its own if still loaded, else a free one, else the least recently used
    var c = s.wc, i;
    if (c && c.s === s) { c.used = ++WZ.tick; return c; }
    c = null;
    for (i = 0; i < WZ.pool.length && !c; i++) if (!WZ.pool[i].s) c = WZ.pool[i];
    if (!c && WZ.pool.length < WZ.max) { try { c = new WCtx(); WZ.pool.push(c); } catch (e) { c = null; } }
    if (!c) { c = WZ.pool[0]; WZ.pool.forEach(function (q) { if (q.used < c.used) c = q; }); }
    if (c.s) c.s.wDrop();
    c.s = null; c.top = W_HEAP; c.used = ++WZ.tick;
    return c;
  }
  /* the tree does not fit (memory refused): become a plain JS solver before the first iteration */
  Solver.prototype.wFail = function (e) {
    var sp = {}, k, js; for (k in this.spec) sp[k] = this.spec[k];
    if (this.wc) { this.wc.s = null; this.wc.top = W_HEAP; } // (half loaded: nothing to save)
    WZ.why = String((e && e.message) || e); sp.eng = null; js = new Solver(sp);
    for (k in js) if (Object.prototype.hasOwnProperty.call(js, k)) this[k] = js[k];
  };
  /* the exploit lock of a node as a flat record (Solver.locked / locked0): [k1, base, lor, pq, lorp, abF, aw, rm] or null */
  function lockRec(L, node) {
    if (node.t !== 'a' || node.p !== L.p) return null;
    var kind = node.acts[0].kind, k1 = 0, base = 0, lor = 0, r;
    if (kind === 'check') { r = L.fq ? L.fq[node.st * 10] : null; r = r ? r[0] : null; return r !== null && r !== undefined && r !== 0 ? [2, 0, r, 0, 0, 0, 0, 1] : null; }
    if (kind !== 'fold') return null;
    var key = node.st * 10 + Math.min(2, Math.max(1, node.nb)), fx = node.fx, bk = fx < 0.4 ? 0 : fx < 0.7 ? 1 : fx < 1.0 ? 2 : fx < 1.6 ? 3 : 4;
    r = L.fq && L.fq[key] ? L.fq[key][bk] : null;
    if (r !== null && r !== undefined) { k1 = 2; lor = r; }
    else {
      base = L.shift;
      if (L.sh) base = L.sh[key] ? Math.max(-0.6, Math.min(0.6, L.sh[key][bk] || 0)) : 0;
      if (base) k1 = 1;
    }
    var pq = L.pq, lorp = 0, abF = 0, aw = 0, rm = 1;
    if (pq) {
      lorp = pq[key] ? pq[key][bk] || 0 : 0;
      var ab = pq.abs && node.nb === 1 ? pq.abs[node.st * 10 + 1] : null;
      abF = ab ? ab[bk] || 0 : 0; aw = pq.aw > 0 ? pq.aw : 0;
      if (pq.r !== undefined && pq.r < 1 && node.nb === 1) rm = pq.r;
    }
    return k1 || lorp || (abF && aw) || rm < 1 ? [k1, base, lor, pq ? 1 : 0, lorp, abF, aw, rm] : null;
  }
  /* load this solver into a wasm memory (no-op when it is there) */
  Solver.prototype.wUp = function () {
    var c = wCtx(this), self = this;
    if (c.s === this) {
      if (this.wf !== FIXV.n) { this.wf = FIXV.n; eachNode(this.tree.top, function (n) { self.wFix(c, n); }); }
      if (this.lock && this.lock !== this.wl) this.wLocks(c);
      c.I[(c.G >> 2) + 6] = this.lock ? 1 : 0;
      return c;
    }
    var H = this.H, spec = this.spec, q, sets = {}, cxs = {}, rootKey = boardKey(spec.board);
    this.wc = c; c.s = this;
    // the engine's globals (sim/wasm/cfr.c G): cx, gp, alt, ge, pg, pot, useLock, pd, nd, sd, fl, stk
    c.G = c.al(12 * 4); var Gi = c.G >> 2; c.x.ginit(c.G);
    var root = c.cx = cxs[rootKey] = this.wCx(c, spec.board, null), m = root.m;
    c.w = [this.wVec(c, root, 0, H[0].w), this.wVec(c, root, 1, H[1].w)]; c.io = [c.al(m[0] * 4), c.al(m[1] * 4)]; c.out = [c.al(m[0] * 4), c.al(m[1] * 4)];
    var g = [root.p, this.gp, 0, 0, 0, 0, 0, 0, 0, 0, 0, W_STK];
    if (this.gp >= 0) { g[2] = this.wVec(c, root, this.gp, this.alt); if (this.gmix) g[3] = this.wVec(c, root, this.gp, this.gmix.e); }
    c.I.set(g, Gi); c.F[Gi + 4] = this.gmix ? this.gmix.pg : 0; c.F[Gi + 5] = this.potCommon + spec.bets[0] + spec.bets[1];
    // which run-out sets need sweeps (k4 leaves, single boards) and which an equity matrix
    eachNode(this.tree.top, function (n) {
      if (n.t !== 's' && n.t !== 'L') return;
      var b = n.board || spec.board, key = boardKey(b), S = sets[key] || (sets[key] = { b: b, eq: false, k4: false, p: 0 });
      if (n.t === 's' || self.bpl) S.eq = true; else S.k4 = true;
    });
    (function lay(n, X) {
      var f = new Array(27), T, j, kp = 0, A = n.acts ? n.acts.length : 0, pn = X.m[n.p] || 0; for (j = 0; j < 27; j++) f[j] = 0;
      n.wp = c.al(27 * 4); n.wx = X;
      if (n.t === 'c') {
        n.kids.forEach(function (k, z) {
          var b = (n.board || spec.board).concat([n.cards[z]]), key = boardKey(b), Y = cxs[key] || (cxs[key] = self.wCx(c, b, X));
          lay(k, Y); c.I[(k.wp >> 2) + 26] = Y.p;
        });
      } else if (n.kids) n.kids.forEach(function (k) { lay(k, X); });
      if (n.kids) kp = c.i32(n.kids.map(function (k) { return k.wp; }));
      var F = [], pc = n.pc !== undefined ? n.pc : self.potCommon;
      f[0] = { a: 0, f: 1, s: 2, L: 3, c: 4, g: 5, o: 6 }[n.t]; f[1] = n.p; f[2] = A; f[3] = kp; f[14] = n.t === 'f' ? n.w : 0;
      if (n.t === 'f' || n.t === 's' || n.t === 'L') { T = pc + n.b[0] + n.b[1]; F = [[9, T], [10, n.s[0] - self.s0[0]], [11, n.s[1] - self.s0[1]]]; }
      if (n.t === 's' || n.t === 'L') { var R = sets[boardKey(n.board || spec.board)]; if (!R.p) R.p = self.wRunouts(c, R, X); f[6] = R.p; if (n.lf) f[6] = self.wFit(c, R, X, n, T); }
      if (n.t === 'L') {
        var E2 = Math.min(n.s[0], n.s[1]), jam = E2 <= CONT.jamSpr * T; F.push([12, jam ? E2 : Math.min(CONT.beta * T, E2)]); f[13] = jam ? 8 : 0;
        for (q = 0; q < 2; q++) { f[15 + q] = c.al(KL * X.m[q] * 4); f[17 + q] = c.al(KL * X.m[q] * 4); }
        if (self.bpl) {
          var tab = n.bpT || (n.bpT = P.BPLeaf.table(self.bpl.stack, streetOf((n.board || spec.board).length), E2 / T)), bk = self.bpl.bk(n.board || spec.board);
          f[22] = c.f32(tab.D); f[25] = tab.B;
          for (q = 0; q < 2; q++) f[23 + q] = c.i16(X.ix[q].map(function (h) { return bk[q][h]; }));
        }
      }
      if (n.t === 'c') { f[19] = n.cards.length; f[20] = c.i32(n.cards); F.push([21, n.w]); }
      if (A) { f[4] = c.al(A * pn * 4); f[5] = c.al(A * pn * 4); }
      c.I.set(f, n.wp >> 2); F.forEach(function (x) { c.F[(n.wp >> 2) + x[0]] = x[1]; });
      self.wMove(c, n, true);
      if (n.fixed) self.wFix(c, n);
    })(this.tree.top, root);
    this.wf = FIXV.n; this.wl = null;
    if (this.lock) this.wLocks(c);
    c.I[(c.G >> 2) + 6] = this.lock ? 1 : 0;
    return c;
  };
  /* a hand context (C struct Cx): the hands of both players that are live on board b, as indices ix into the solver's lists
     (in parent-context order; by strength when b is a complete board), with their cards and same-combo links */
  Solver.prototype.wCx = function (c, b, up) {
    var H = this.H, X = { b: b, n: [], m: [], ix: [], H: [], p: 0, up: up }, dead = new Uint8Array(52), i, rec, pix = [];
    b.forEach(function (x) { dead[x] = 1; });
    var bp = b.length === 5 ? c.u8(Uint8Array.from(b)) : 0;
    for (i = 0; i < 2; i++) {
      var Hq = H[i], src = up ? up.ix[i] : null, N = src ? src.length : Hq.n, keep = [], j, h;
      for (j = 0; j < N; j++) { h = src ? src[j] : j; if (!dead[Hq.c1[h]] && !dead[Hq.c2[h]]) keep.push(j); }
      if (bp) { // strength order: evaluate in wasm, sort (score, position) as one number
        var n0 = keep.length, a1 = new Uint8Array(n0), a2 = new Uint8Array(n0), ky = new Float64Array(n0), sv = c.top;
        for (j = 0; j < n0; j++) { h = src ? src[keep[j]] : keep[j]; a1[j] = Hq.c1[h]; a2[j] = Hq.c2[h]; }
        var p1 = c.u8(a1), p2 = c.u8(a2), po = c.al(n0 * 4 + 16); c.x.evals(bp, p1, p2, n0, po);
        for (j = 0; j < n0; j++) ky[j] = c.I[(po >> 2) + j] * 2048 + j;
        ky.sort(); c.top = sv;
        var k2 = new Array(n0), rk = new Int32Array(n0); for (j = 0; j < n0; j++) { k2[j] = keep[ky[j] % 2048]; rk[j] = Math.floor(ky[j] / 2048); }
        keep = k2; (X.rank = X.rank || [])[i] = rk;
      }
      var ix = new Int16Array(keep.length); for (j = 0; j < keep.length; j++) ix[j] = src ? src[keep[j]] : keep[j];
      pix.push(Int16Array.from(keep)); X.ix.push(ix); X.n.push(ix.length); X.m.push((ix.length + 3) & ~3);
      var h2 = { n: ix.length, combo: new Int16Array(ix.length), c1: new Uint8Array(ix.length), c2: new Uint8Array(ix.length), w: new Float64Array(ix.length), pos: new Int16Array(NC) };
      h2.pos.fill(-1);
      for (j = 0; j < ix.length; j++) { h = ix[j]; h2.combo[j] = Hq.combo[h]; h2.c1[j] = Hq.c1[h]; h2.c2[j] = Hq.c2[h]; h2.w[j] = Hq.w[h]; h2.pos[Hq.combo[h]] = j; }
      X.H.push(h2);
    }
    X.same = X.H.map(function (A, q) { var o = X.H[1 - q].pos, s2 = new Int16Array(A.n); for (var x = 0; x < A.n; x++) s2[x] = o[A.combo[x]]; return s2; });
    rec = [X.n[0], X.n[1], X.m[0], X.m[1], c.i16(X.same[0]), c.i16(X.same[1]), c.u8(X.H[0].c1), c.u8(X.H[1].c1), c.u8(X.H[0].c2), c.u8(X.H[1].c2), 0, c.i16(pix[0]), c.i16(pix[1])];
    X.p = c.i32(rec);
    return X;
  };
  /* a per-hand array of player q, in context order, padded */
  Solver.prototype.wVec = function (c, X, q, a) { var ix = X.ix[q], v = new Float32Array(ix.length); for (var j = 0; j < v.length; j++) v[j] = a[ix[j]]; return c.f32(v, X.m[q]); };
  Solver.prototype.wFix = function (c, n) {
    if (n.t !== 'a' || !n.fixed) { if (n.t === 'a' && n.wp) c.I[(n.wp >> 2) + 8] = 0; return; }
    var ix = n.wx.ix[n.p], m = n.wx.m[n.p], A = n.acts.length, p = c.al(A * m * 4) >> 2;
    c.F.fill(0, p, p + A * m);
    for (var h = 0; h < ix.length; h++) for (var a = 0; a < A; a++) c.F[p + a * m + h] = n.fixed[ix[h] * A + a];
    c.I[(n.wp >> 2) + 8] = p << 2;
  };
  Solver.prototype.wLocks = function (c) {
    var L = this.lock, self = this; this.wl = L;
    eachNode(this.tree.root, function (n) {
      if (n.wx.wl !== L) { n.wx.wl = L; c.I[(n.wx.p >> 2) + 10] = self.wVec(c, n.wx, L.p, L.weak); }
      var r = lockRec(L, n), p = 0;
      if (L.mdl) { // (v3-exploit) response model: the policy table of the node, mixed in with its probability
        r = null;
        if (n.t === 'a' && n.p === L.p) { var ms = self.mdlStrat(n), A = n.acts.length, mm = n.wx.m[L.p]; if (ms.p > 0) { var tb = c.al(A * mm * 4); p = c.al(40); c.I.fill(0, p >> 2, (p >> 2) + 10); c.I[p >> 2] = 3; c.I[(p >> 2) + 8] = tb; c.F[(p >> 2) + 9] = ms.p; wCopy(c, ms.st, tb, n.wx.ix[L.p], mm, A, true); } }
      }
      if (r) { p = c.al(32); c.F.set(r, p >> 2); c.I[p >> 2] = r[0]; c.I[(p >> 2) + 3] = r[3]; }
      c.I[(n.wp >> 2) + 7] = p;
    });
  };
  /* leaf 'fit' in the wasm engine (v3-postflop): the betting correction is one number per hand pair, so it is added to a copy
     of the run-out set's equity matrix (one copy per stack-to-pot ratio, in 3% steps); the engine itself is unchanged */
  Solver.prototype.wFit = function (c, S, X, n, T) {
    var b = S.b, F = FIT[streetOf(b.length)], q = Math.round(Math.log(Math.max(1e-3, Math.min(n.s[0], n.s[1]) / T)) / 0.03), by = S.fit || (S.fit = {});
    if (by[q]) return by[q];
    var ff = fitFeats(b, F.xk), D = fitTable(F, Math.exp(q * 0.03)), K = F.xk.length, N = 2 * K, A = X.H[0], B = X.H[1], m1 = X.m[1], h, o, k, a, u, s, z, G = new Float64Array(N);
    var R = S.p >> 2, E = c.I[R + 3] >> 2, M = c.I[R + 4] >> 2, cnt = c.F[R + 5], E2 = c.al(m1 * A.n * 4), e2 = E2 >> 2, V = c.F;
    for (h = 0; h < A.n; h++) {
      k = A.combo[h]; a = ff.lo[k]; u = ff.w[k]; s = ff.sd[k];
      for (z = 0; z < N; z++) G[z] = u * (D[a * N + z] + s * D[(a + K) * N + z]) + (1 - u) * (D[(a + 1) * N + z] + s * D[(a + 1 + K) * N + z]);
      for (o = 0; o < m1; o++) V[e2 + h * m1 + o] = 0;
      for (o = 0; o < B.n; o++) {
        if (A.c1[h] === B.c1[o] || A.c1[h] === B.c2[o] || A.c2[h] === B.c1[o] || A.c2[h] === B.c2[o]) continue;
        k = B.combo[o]; a = ff.lo[k]; u = ff.w[k]; s = ff.sd[k]; z = h * m1 + o;
        V[e2 + z] = V[E + z] + (M ? V[M + z] : cnt) * (u * (G[a] + s * G[a + K]) + (1 - u) * (G[a + 1] + s * G[a + 1 + K]));
      }
    }
    var p = c.i32([c.I[R], c.I[R + 1], c.I[R + 2], E2, c.I[R + 4], 0]); c.F[(p >> 2) + 5] = cnt;
    return (by[q] = p);
  };
  /* one run-out set in wasm memory (hands = context X) -> address of its Ro record */
  Solver.prototype.wRunouts = function (c, S, X) {
    var H = X.H, spec = this.spec, b = S.b, one = b.length === 5, isRoot = !X.up, ro = null, E = 0, M = 0, cnt = 0, pl = [0, 0], n = 0, z, k, i, j, q;
    if (one) { // both lists are in strength order: only the rank-group boundaries are needed
      n = 1;
      for (i = 0; i < 2; i++) {
        var ar = X.rank[i], br = X.rank[1 - i], gs = [], lt = [], le = []; j = 0; q = 0;
        while (q < ar.length) { var r = ar[q]; gs.push(q); while (q < ar.length && ar[q] === r) q++; while (j < br.length && br[j] < r) j++; lt.push(j); while (j < br.length && br[j] === r) j++; le.push(j); }
        gs.push(ar.length);
        pl[i] = c.i32([ar.length, br.length, lt.length, 0, 0, 0, 0, 0, 0, 0, c.i32(gs), c.i32(lt), c.i32(le), 0, 0]);
      }
    } else if (S.k4) {
      ro = isRoot ? this.ro : buildRunouts(b, H, 49, null); // (the root context lists the hands in the solver's own order)
      ensurePol(ro, H);
      n = ro.list.length;
      for (i = 0; i < 2; i++) {
        var recs = [];
        for (k = 0; k < n; k++) {
          var R0 = ro.list[k], P0 = planOf(R0, i, 1 - i, H[i], H[1 - i], X.same[i]);
          recs.push(P0.na, P0.nb, P0.ng, c.i16(P0.ah), c.i16(P0.bh), c.u8(P0.ac1), c.u8(P0.ac2), c.u8(P0.bc1), c.u8(P0.bc2), c.i16(P0.smB), c.i32(P0.gs), c.i32(P0.lt), c.i32(P0.le), c.f32(R0.polS[i]), c.f32(R0.polS[1 - i]));
        }
        pl[i] = c.i32(recs);
      }
    }
    if (S.eq && !one) {
      var bds = [], dead = new Uint8Array(52), deck = [], x, y; b.forEach(function (q) { dead[q] = 1; }); for (x = 0; x < 52; x++) if (!dead[x]) deck.push(x);
      if (b.length === 4) { deck.forEach(function (r) { bds.push(b.concat([r])); }); cnt = deck.length - 4; }
      else if (spec.exactRo) { for (x = 0; x < deck.length; x++) for (y = 0; y < x; y++) bds.push(b.concat([deck[y], deck[x]])); cnt = (deck.length - 4) * (deck.length - 5) / 2; }
      else (ro || this.ro).list.forEach(function (r) { bds.push(r.cards); });
      var flat = new Uint8Array(bds.length * 5); for (k = 0; k < bds.length; k++) for (z = 0; z < 5; z++) flat[k * 5 + z] = bds[k][z];
      var sz = X.m[1] * X.n[0] * 4, bp = c.u8(flat); E = c.al(sz); if (!cnt) M = c.al(sz);
      var save = c.top, tmp = c.al(32 * (X.n[0] + X.n[1]) + 4 * X.n[0] * (X.n[1] + 12) + 512);
      c.x.setcx(X.p); c.x.eqmat(bp, bds.length, E, M, tmp); c.x.setcx(c.cx.p); c.top = save;
    }
    var p = c.i32([n, pl[0], pl[1], E, M, 0]); c.F[(p >> 2) + 5] = cnt;
    return p;
  };
  /* node arrays <-> wasm ([h][a] <-> [a][h]) */
  function wCopy(c, js, p, ix, m, A, up) {
    var F = c.F, o = p >> 2, h, a, n = ix.length;
    if (up) { F.fill(0, o, o + A * m); if (js) for (a = 0; a < A; a++) for (h = 0; h < n; h++) F[o + a * m + h] = js[ix[h] * A + a]; return; }
    for (a = 0; a < A; a++) for (h = 0; h < n; h++) js[ix[h] * A + a] = F[o + a * m + h];
  }
  Solver.prototype.wMove = function (c, n, up) {
    var H = this.H, q, w = n.wp >> 2, X = n.wx;
    if (n.t === 'L') {
      if (!up && !n.lreg) { n.lreg = [0, 1].map(function (x) { return new Float32Array(H[x].n * KL); }); n.lsum = [0, 1].map(function (x) { return new Float32Array(H[x].n * KL); }); }
      for (q = 0; q < 2; q++) { wCopy(c, n.lreg && n.lreg[q], c.I[w + 15 + q], X.ix[q], X.m[q], KL, up); wCopy(c, n.lsum && n.lsum[q], c.I[w + 17 + q], X.ix[q], X.m[q], KL, up); }
    } else if (n.t === 'a' || n.t === 'g') {
      var A = n.acts.length, nn = H[n.p].n;
      if (!up && !n.reg) { n.reg = new Float32Array(nn * A); n.sum = new Float32Array(nn * A); }
      wCopy(c, n.reg, c.I[w + 4], X.ix[n.p], X.m[n.p], A, up); wCopy(c, n.sum, c.I[w + 5], X.ix[n.p], X.m[n.p], A, up);
    }
  };
  Solver.prototype.wPull = function (n) {
    var c = this.wc;
    if (c && c.s === this) this.wMove(c, n, false);
    else if (n.t === 'L' ? !n.lreg : !n.reg) { this.wUp(); this.wMove(this.wc, n, false); }
  };
  /* leave the wasm memory: every regret / strategy sum goes back to the node arrays */
  Solver.prototype.wDrop = function () {
    var c = this.wc, self = this;
    if (!c || c.s !== this) return;
    if (this.t > 0) eachNode(this.tree.top, function (n) { self.wMove(c, n, false); });
    c.s = null; this.wc = null;
  };
  Solver.prototype.wIter = function () {
    var c = this.wc, t = this.t, X = this.alg, G = c.G >> 2, ta = Math.pow(t, X.a), top = this.tree.top.wp;
    c.F[G + 7] = ta / (ta + 1); c.F[G + 8] = 0.5; c.F[G + 9] = Math.pow(t / (t + 1), X.g); c.I[G + 10] = X.fl ? 1 : 0; c.x.setcx(c.cx.p);
    c.x.run(top, 0, c.w[0], c.w[1], c.out[0], 0); c.x.run(top, 1, c.w[1], c.w[0], c.out[1], 0);
  };
  Solver.prototype.wCall = function (node, i, rO, mode) {
    var c = this.wUp(), o = 1 - i, X = node.wx, io = c.io[o] >> 2, ou = c.out[i] >> 2, xo = X.ix[o], xi = X.ix[i], k, r = new Float64Array(this.H[i].n);
    for (k = 0; k < X.m[o]; k++) c.F[io + k] = k < xo.length ? rO[xo[k]] : 0;
    c.x.setcx(X.p); c.x.run(node.wp, i, 0, c.io[o], c.out[i], mode);
    for (k = 0; k < xi.length; k++) r[xi[k]] = c.F[ou + k];
    return r;
  };

  /* Browser only (js/ai/compute.js): P.Solver.provider(spec, three) may return a solve computed elsewhere (a Web Worker or
     time-sliced on the main thread) with the same interface as far as elite.js uses it; null = solve here as usual.
     Never set under jsc / the sims, so they stay synchronous and deterministic. */
  function provided(spec, three) { var X = P.Solver && P.Solver.provider; return X ? X(spec, three) : null; }
  function solve(spec) {
    var X = provided(spec, false); if (X) return X;
    var D = P.EliteDiag, t0 = D ? Date.now() : 0;  // dev-only diagnostics hook (off by default; reads the clock only)
    var s = new Solver(spec);
    var t1 = D ? Date.now() : 0;
    s.run(spec.iters || 200, spec.msBudget);
    if (D && D.onSolve) D.onSolve(s, spec, { buildMs: t1 - t0, runMs: s.ms, kind: D.kind || '?' });
    return s;
  }

  /* ================================================================== three players (Solver3)
     Depth-limited 3-player vector CFR (DCFR updates, average strategy played; no equilibrium guarantee exists for 3
     players, so quality is measured as each player's local best-response gain, nashConv()).
     - Players 0, 1, 2 in postflop action order. Rooted at the START of the current betting round (Pluribus): the
       street's actual actions so far (spec.path, exact sizes inserted) are replayed as the path to the current node
       (tree.cur), so beliefs need not be updated within the street and every earlier choice is re-solved.
     - Stacks are equalised to the shortest live stack (no side pots inside the tree).
     - Abstraction: one bet size per street (SIZES3) + all-in, raises 3x / all-in, at most MAX_RAISES3 bets+raises.
     - Factorised showdown: opponents' hands are treated as independent given the traverser's hand (card removal
       between the traverser and each opponent is exact, between the two opponents ignored), so a showdown is a
       product of one O(n) sweep per opponent: P(win) = prod_j W_j / C_j per run-out.
     - k4 leaves at the end of a street with chips behind: each live player chooses one of the four continuation
       strategies. Two live (one folded): the heads-up kernel (bet / call / fold round). Three live: one bet round in
       order (first bettor, the others call or fold independently): 13 paths, each a product of per-opponent sums of
       4 channels (all, bet, call, bet*call) -> still O(n) per opponent and run-out. */
  var SIZES3 = { 1: { bet: [0.33], raise: [3.0] }, 2: { bet: [0.66], raise: [3.0] }, 3: { bet: [0.75], raise: [3.0] } };
  var MAX_RAISES3 = 2;
  var CONT3 = { beta: 0.6, bias: 5, vThr: 0.5, vW: 0.05, betMax: 0.9, bluffQ: 0.08, bluffW: 0.03, bluffP: 0.15, callThr: 0.32, callW: 0.07 };
  function contPolicyP(K, q, out, off) {
    var b = K.betMax * sig((q - K.vThr) / K.vW) + K.bluffP * sig((K.bluffQ - q) / K.bluffW), c = sig((q - K.callThr) / K.callW), m = K.bias;
    if (b > 0.995) b = 0.995; if (c > 0.995) c = 0.995; if (c < 0.005) c = 0.005; if (b < 0.002) b = 0.002;
    out[off] = b; out[off + 4] = c;
    out[off + 1] = b; out[off + 5] = c / (c + m * (1 - c));
    out[off + 2] = b / (b + m * (1 - b)); out[off + 6] = m * c / (m * c + 1 - c);
    out[off + 3] = m * b / (m * b + 1 - b); out[off + 7] = c;
  }
  // continuation paths with three live players: types 1 (1-b) 2 (1-b)c 3 (1-b)(1-c) 4 b 5 c 6 (1-c); S = in the showdown
  var PATHS3 = (function () {
    var out = [];
    for (var m = 0; m < 3; m++) for (var mask = 0; mask < 4; mask++) {
      var ty = [0, 0, 0], S = [0, 0, 0], bit = 0, n = 0;
      for (var p = 0; p < 3; p++) {
        if (p === m) { ty[p] = 4; S[p] = 1; n++; continue; }
        var call = (mask >> bit) & 1; bit++;
        ty[p] = p < m ? (call ? 2 : 3) : (call ? 5 : 6); S[p] = call; n += call;
      }
      out.push({ ty: ty, S: S, bet: 1, n: n });
    }
    out.push({ ty: [1, 1, 1], S: [1, 1, 1], bet: 0, n: 3 });
    return out;
  })();
  /* multi-channel sweep (nc channels of opponent weights xs[c]) -> W[c][h], Cm[c][h] for the hands of list A */
  function sweepN(A, B, xs, nc, ci1, ci2, co1, co2, sm, W, Cm, Sc, Sv) {
    var ah = A.h, ar = A.r, bh = B.h, br = B.r, na = ah.length, nb = bh.length, j = 0, g = 0, q, h, o, c, v, a1, a2, sh, Wc, Cc;
    Sc.fill(0); for (c = 0; c < nc; c++) Sv[c] = 0;
    while (g < na) {
      var R = ar[g], g2 = g + 1;
      while (g2 < na && ar[g2] === R) g2++;
      while (j < nb && br[j] < R) { o = bh[j]; if (xs[0][o] !== 0) { a1 = co1[o] * nc; a2 = co2[o] * nc; for (c = 0; c < nc; c++) { v = xs[c][o]; Sv[c] += v; Sc[a1 + c] += v; Sc[a2 + c] += v; } } j++; }
      for (q = g; q < g2; q++) { h = ah[q]; a1 = ci1[h] * nc; a2 = ci2[h] * nc; for (c = 0; c < nc; c++) W[c][h] = Sv[c] - Sc[a1 + c] - Sc[a2 + c]; }
      if (j < nb && br[j] === R) {
        while (j < nb && br[j] === R) { o = bh[j]; if (xs[0][o] !== 0) { a1 = co1[o] * nc; a2 = co2[o] * nc; for (c = 0; c < nc; c++) { v = xs[c][o]; Sv[c] += v; Sc[a1 + c] += v; Sc[a2 + c] += v; } } j++; }
        for (q = g; q < g2; q++) { h = ah[q]; a1 = ci1[h] * nc; a2 = ci2[h] * nc; sh = sm[h]; for (c = 0; c < nc; c++) { Wc = W[c]; Wc[h] += 0.5 * (Sv[c] - Sc[a1 + c] - Sc[a2 + c] + (sh >= 0 ? xs[c][sh] : 0) - Wc[h]); } }
      }
      g = g2;
    }
    while (j < nb) { o = bh[j]; if (xs[0][o] !== 0) { a1 = co1[o] * nc; a2 = co2[o] * nc; for (c = 0; c < nc; c++) { v = xs[c][o]; Sv[c] += v; Sc[a1 + c] += v; Sc[a2 + c] += v; } } j++; }
    for (q = 0; q < na; q++) { h = ah[q]; a1 = ci1[h] * nc; a2 = ci2[h] * nc; sh = sm[h]; for (c = 0; c < nc; c++) { Cc = Cm[c]; Cc[h] = Sv[c] - Sc[a1 + c] - Sc[a2 + c] + (sh >= 0 ? xs[c][sh] : 0); } }
  }

  function buildTree3(spec) {
    var street = streetOf(spec.board.length), bb = spec.bb || 50, nodes = 0, path = spec.path || [], leafMode = spec.leaf || 'eq';
    var pc = spec.pot - spec.bets[0] - spec.bets[1] - spec.bets[2], sz = spec.sizes || SIZES3[street], cur = null, bad = false, counts = { f: 0, s: 0, L: 0 };
    function tf3(w, b, s, fo) { var n = new TN('f', -1, b, s, pc, null); n.w = w; n.fo = fo; return n; }
    function liveList(fo) { var L = []; for (var q = 0; q < 3; q++) if (!(fo & (1 << q))) L.push(q); return L; }
    function endStreet(b, s, fo) {
      var L = liveList(fo), allin = L.some(function (q) { return s[q] === 0; });
      if (street === 3 || allin || leafMode !== 'k4') { counts.s++; var sn = new TN('s', -1, b, s, pc, null); sn.fo = fo; sn.live = L; return sn; }
      counts.L++; var ln = new TN('L', -1, b, s, pc, null); ln.fo = fo; ln.live = L; return ln;
    }
    function next(p, b, s, fo, pend, lastRaise, raises, pi) {
      if (pend === 0) { if (pi >= 0 && pi === path.length && !cur) bad = true; return endStreet(b, s, fo); }
      for (var k = 1; k <= 3; k++) { var q = (p + k) % 3; if (pend & (1 << q)) return mk(q, b, s, fo, pend, lastRaise, raises, pi); }
      return endStreet(b, s, fo);
    }
    function mk(p, b, s, fo, pend, lastRaise, raises, pi) {
      nodes++;
      var node = new TN('a', p, b, s, pc, null); node.fo = fo; node.acts = []; node.kids = [];
      if (pi >= 0 && pi === path.length) { cur = node; node.cur = true; }
      var want = pi >= 0 && pi < path.length ? path[pi] : null, matched = !want;
      var mx = Math.max(b[0], b[1], b[2]), toCall = mx - b[p], potNow = pc + b[0] + b[1] + b[2], oppMax = 0, others = false, q;
      for (q = 0; q < 3; q++) if (q !== p && !(fo & (1 << q))) { oppMax = Math.max(oppMax, b[q] + s[q]); if (s[q] > 0) others = true; }
      var myMax = b[p] + s[p], capTo = Math.min(myMax, Math.max(oppMax, mx));
      var canRaise = s[p] > toCall && others && (raises < MAX_RAISES3 || (want && (want.kind === 'bet' || want.kind === 'raise' || want.kind === 'allin')));
      function add(kind, to, child) { node.acts.push({ kind: kind, to: to }); node.kids.push(child); }
      function sub(isWant) { return isWant ? pi + 1 : -1; }
      if (toCall > 0) {
        var fo2 = fo | (1 << p), L2 = liveList(fo2);
        add('fold', 0, L2.length === 1 ? (counts.f++, tf3(L2[0], b, s, fo2)) : next(p, b, s, fo2, pend & ~(1 << p), lastRaise, raises, want && want.kind === 'fold' ? (matched = true, pi + 1) : -1));
        var callAmt = Math.min(toCall, s[p]), nb = b.slice(), ns = s.slice(); nb[p] += callAmt; ns[p] -= callAmt;
        var wc = want && (want.kind === 'call' || want.kind === 'check'); if (wc) matched = true;
        add('call', nb[p], next(p, nb, ns, fo, pend & ~(1 << p), lastRaise, raises, sub(wc)));
      } else {
        var wk = want && (want.kind === 'check' || want.kind === 'call'); if (wk) matched = true;
        add('check', b[p], next(p, b, s, fo, pend & ~(1 << p), lastRaise, raises, sub(wk)));
      }
      if (canRaise) {
        var tos = [], minTo = mx === 0 ? Math.max(bb, ROUND) : mx + Math.max(lastRaise, bb);
        if (raises < MAX_RAISES3) (mx === 0 ? sz.bet : sz.raise).forEach(function (f) {
          var to = mx === 0 ? rnd(f * potNow) : rnd(f * mx);
          to = Math.max(to, minTo); if (to >= 0.67 * capTo) to = capTo; tos.push(to);
        });
        if (raises < MAX_RAISES3 && (mx === 0 && spec.jamBet !== undefined ? capTo <= spec.jamBet * potNow : capTo - mx <= (spec.jamMax !== undefined ? spec.jamMax : JAM_MAX) * (potNow + toCall))) tos.push(capTo); // (M0 fixes: as buildTree)
        var wTo = -1;
        if (want && (want.kind === 'bet' || want.kind === 'raise' || want.kind === 'allin')) { wTo = Math.min(want.to, capTo); if (wTo > mx) tos.push(wTo); }
        if (node.cur && spec.extraTo) spec.extraTo.forEach(function (t) { if (t > mx && t <= capTo) tos.push(t); });
        var seen = {};
        tos.forEach(function (to) {
          to = Math.min(to, capTo);
          if (to <= mx || seen[to]) return; seen[to] = 1;
          if (to < minTo && to < capTo && to !== wTo) return;
          var nb2 = b.slice(), ns2 = s.slice(); nb2[p] = to; ns2[p] -= to - b[p];
          var pend2 = 0; for (var r = 0; r < 3; r++) if (r !== p && !(fo & (1 << r)) && ns2[r] > 0) pend2 |= 1 << r;
          var isW = to === wTo; if (isW) matched = true;
          add(to >= myMax ? 'allin' : (mx === 0 ? 'bet' : 'raise'), to, next(p, nb2, ns2, fo, pend2, Math.max(lastRaise, to - mx), raises + 1, sub(isW)));
        });
      }
      if (!matched) bad = true;
      return node;
    }
    var s0 = spec.stacks.slice(), b0 = spec.bets.slice(), pend0 = 0;
    for (var q0 = 0; q0 < 3; q0++) if (s0[q0] > 0) pend0 |= 1 << q0;
    var root = mk(spec.toAct || 0, b0, s0, 0, spec.pending !== undefined ? spec.pending : pend0, spec.lastRaise || 0, spec.raises || 0, 0);
    return { root: root, cur: bad ? null : cur, nodes: nodes, potCommon: pc, street: street, counts: counts };
  }

  function Solver3(spec) {
    if (spec.nway) return new SolverN(spec); // (overnight ov-multi: n players / side pots, see SolverN below)
    var dead = new Uint8Array(52), q, j, h, self = this;
    spec.board.forEach(function (c) { dead[c] = 1; });
    var must = spec.must || [-1, -1, -1], str = spec.resid ? P.Equity.comboStrengths(spec.board).str : null;
    this.H = [0, 1, 2].map(function (k) { return buildHands(spec.ranges[k], dead, must[k], spec.maxHands, spec.resid, str, spec.twin && spec.board); });
    var H = this.H;
    this.same = [0, 1, 2].map(function (i) { return [0, 1, 2].map(function (k) { if (k === i) return null; var s = new Int16Array(H[i].n); for (var hh = 0; hh < H[i].n; hh++) s[hh] = H[k].pos[H[i].combo[hh]]; return s; }); });
    this.tree = buildTree3(spec);
    this.potCommon = this.tree.potCommon;
    this.s0 = spec.stacks.slice(); this.U = spec.util || null;
    this.spec = spec; this.t = 0; this.ms = 0; this.cancelled = false; this.stage = 0;
    this.ro = buildRunouts(spec.board, H, spec.flopRunouts || 25, spec.rng, spec.rivers);
    if (spec.leaf === 'k4') {
      // continuation policy per run-out: strength vs each opponent (heads-up leaves) and P(best) vs both (3-way leaves)
      var Sc = new Float64Array(52), W = H.map(function (x) { return new Float64Array(x.n); }), Cm = H.map(function (x) { return new Float64Array(x.n); });
      this.ro.list.forEach(function (ro) {
        ro.pol = [];
        for (var i = 0; i < 3; i++) {
          var Hi = H[i], pol = new Float32Array(Hi.n * 24), qv = [new Float64Array(Hi.n), new Float64Array(Hi.n)], sl = 0, A = ro.p[i];
          for (var k = 0; k < 3; k++) {
            if (k === i) continue;
            sweep1(A, ro.p[k], H[k].w, Hi.c1, Hi.c2, H[k].c1, H[k].c2, self.same[i][k], W[i], Cm[i], Sc);
            for (var x = 0; x < A.h.length; x++) { var hh = A.h[x]; qv[sl][hh] = Cm[i][hh] > 0 ? W[i][hh] / Cm[i][hh] : 0.5; contPolicy(qv[sl][hh], pol, hh * 24 + sl * 8); }
            sl++;
          }
          for (x = 0; x < A.h.length; x++) { hh = A.h[x]; contPolicyP(CONT3, qv[0][hh] * qv[1][hh], pol, hh * 24 + 16); }
          ro.pol.push(pol);
        }
      });
    }
    (function alloc(node) {
      if (node.t === 'L') { node.lreg = []; node.lsum = []; node.live.forEach(function (p) { node.lreg[p] = new Float32Array(H[p].n * KL); node.lsum[p] = new Float32Array(H[p].n * KL); }); return; }
      if (node.t !== 'a') return;
      var n = H[node.p].n, A = node.acts.length;
      node.reg = new Float32Array(n * A); node.sum = new Float32Array(n * A);
      node.kids.forEach(alloc);
    })(this.tree.root);
  }
  Solver3.prototype.others = function (i) { return i === 0 ? [1, 2] : i === 1 ? [0, 2] : [0, 1]; };
  Solver3.prototype.compat = function (i, k, r) {
    var Hi = this.H[i], Hk = this.H[k], tot = 0, Tc = new Float64Array(52), o;
    for (o = 0; o < Hk.n; o++) { var x = r[o]; if (x === 0) continue; tot += x; Tc[Hk.c1[o]] += x; Tc[Hk.c2[o]] += x; }
    var out = new Float64Array(Hi.n), sm = this.same[i][k];
    for (var h = 0; h < Hi.n; h++) out[h] = tot - Tc[Hi.c1[h]] - Tc[Hi.c2[h]] + (sm[h] >= 0 ? r[sm[h]] : 0);
    return out;
  };
  Solver3.prototype.prodCm = function (i, R) { var ot = this.others(i), a = this.compat(i, ot[0], R[ot[0]]), b = this.compat(i, ot[1], R[ot[1]]); for (var h = 0; h < a.length; h++) a[h] *= b[h]; return a; };
  Solver3.prototype.terminal = function (node, i, R) {
    var T = node.pc + node.b[0] + node.b[1] + node.b[2], base = node.s[i] - this.s0[i], pm = this.prodCm(i, R), n = pm.length, out = new Float64Array(n), h;
    if (this.U) { var hi0 = utilAt(this.U, i, base + T); base = utilAt(this.U, i, base); T = hi0 - base; }
    if (node.t === 'f' || (node.fo & (1 << i))) { var v = base + (node.t === 'f' && node.w === i ? T : 0); for (h = 0; h < n; h++) out[h] = v * pm[h]; return out; }
    // showdown among the live players, factorised over opponents, pooled over run-outs
    var ot = this.others(i), Hi = this.H[i], list = this.ro.list, Sc = new Float64Array(52), num = new Float64Array(n), den = new Float64Array(n);
    var W = [new Float64Array(n), new Float64Array(n)], Cm = [new Float64Array(n), new Float64Array(n)], liveO = ot.map(function (k) { return !(node.fo & (1 << k)); });
    for (var r = 0; r < list.length; r++) {
      var ro = list[r], A = ro.p[i];
      for (var z = 0; z < 2; z++) { var k = ot[z]; sweep1(A, ro.p[k], R[k], Hi.c1, Hi.c2, this.H[k].c1, this.H[k].c2, this.same[i][k], W[z], Cm[z], Sc); }
      for (var q = 0; q < A.h.length; q++) {
        h = A.h[q];
        num[h] += (liveO[0] ? W[0][h] : Cm[0][h]) * (liveO[1] ? W[1][h] : Cm[1][h]);
        den[h] += Cm[0][h] * Cm[1][h];
      }
    }
    for (h = 0; h < n; h++) out[h] = pm[h] * (base + T * (den[h] > 0 ? num[h] / den[h] : 0.5));
    return out;
  };
  Solver3.prototype.leafStrat = function (node, q, avg) { return regMatch(avg ? node.lsum[q] : node.lreg[q], this.H[q].n, KL); };
  /* k4 leaf values for traverser i: [choice][hand] */
  Solver3.prototype.leafVals = function (node, i, R, avg) {
    if (!(node.fo & (1 << i))) return node.live.length === 2 ? this.leafVals2(node, i, R, avg) : this.leafVals3(node, i, R, avg);
    var Hi = this.H[i], ni = Hi.n, K = KL, T = node.pc + node.b[0] + node.b[1] + node.b[2], base = node.s[i] - this.s0[i], out = [], h, j, q;
    var pm = this.prodCm(i, R);
    if (this.U) base = utilAt(this.U, i, base);
    if (node.fo & (1 << i)) { for (j = 0; j < K; j++) { var a0 = new Float64Array(ni); for (h = 0; h < ni; h++) a0[h] = pm[h] * base; out.push(a0); } return out; }
    return out;
  };
  Solver3.prototype.leafVals2 = function (node, i, R, avg) {
    var Hi = this.H[i], ni = Hi.n, K = KL, T = node.pc + node.b[0] + node.b[1] + node.b[2], base = node.s[i] - this.s0[i], out = [], h, j, q;
    var Bt = Math.min(node.s[node.live[0]], node.s[node.live[1]]), list = this.ro.list, ot = this.others(i);
    var acc = new Float64Array(ni * K), msum = new Float64Array(ni);
      var k = node.live[0] === i ? node.live[1] : node.live[0], f = ot[0] === k ? ot[1] : ot[0], Hk = this.H[k], iFirst = i < k;
      var slI = ot.indexOf(k), slK = this.others(k).indexOf(i), so = this.leafStrat(node, k, avg), sm = this.same[i][k];
      Bt = Math.min(CONT.beta * T, Bt);
      var P2 = T + 2 * Bt;
      if (this.U) { var u0 = utilAt(this.U, i, base), uw = utilAt(this.U, i, base + T), uW = utilAt(this.U, i, base + T + Bt), uL = utilAt(this.U, i, base - Bt); base = u0; T = uw - u0; Bt = u0 - uL; P2 = uW - uL; }
      var xs = [R[k], new Float64Array(Hk.n), new Float64Array(Hk.n)], W = [0, 1, 2].map(function () { return new Float64Array(ni); }), Cm = [0, 1, 2].map(function () { return new Float64Array(ni); }), Sc = new Float64Array(52 * 3), Sv = new Float64Array(3);
      for (var r = 0; r < list.length; r++) {
        var ro = list[r], A = ro.p[i], Bl = ro.p[k], pk = ro.pol[k], pI = ro.pol[i];
        for (q = 0; q < Bl.h.length; q++) {
          var oh = Bl.h[q], x = R[k][oh]; if (x === 0) { xs[1][oh] = 0; xs[2][oh] = 0; continue; }
          var s1 = 0, s2 = 0, o8 = oh * 24 + slK * 8;
          for (j = 0; j < K; j++) { var sj = so[oh * K + j], bj = pk[o8 + j], cj = pk[o8 + 4 + j]; s1 += sj * bj; s2 += sj * (iFirst ? cj : (1 - bj) * cj); }
          xs[1][oh] = x * s1; xs[2][oh] = x * s2;
        }
        sweepN(A, Bl, xs, 3, Hi.c1, Hi.c2, Hk.c1, Hk.c2, sm, W, Cm, Sc, Sv);
        for (q = 0; q < A.h.length; q++) {
          h = A.h[q];
          var W0 = W[0][h], W1 = W[1][h], W2 = W[2][h], C0 = Cm[0][h], C1 = Cm[1][h], C2 = Cm[2][h], hb = h * 24 + slI * 8, hk = h * K, bb, cc;
          msum[h] += C0;
          var A0 = T * (W0 - W1), Ac1 = P2 * W1 - Bt * C1, Ac2 = P2 * W2 - Bt * C2;
          if (iFirst) { var Af0 = T * (C0 - C2); for (j = 0; j < K; j++) { bb = pI[hb + j]; cc = pI[hb + 4 + j]; acc[hk + j] += (1 - bb) * (A0 + cc * Ac1) + bb * (Af0 + Ac2); } }
          else { var Af1 = T * (C0 - C1 - C2); for (j = 0; j < K; j++) { bb = pI[hb + j]; cc = pI[hb + 4 + j]; acc[hk + j] += (1 - bb) * A0 + bb * (Af1 + Ac2) + cc * Ac1; } }
        }
      }
      var cmK = this.compat(i, k, R[k]), cmF = this.compat(i, f, R[f]);
      for (j = 0; j < K; j++) { var arr = new Float64Array(ni); for (h = 0; h < ni; h++) arr[h] = cmF[h] * cmK[h] * (base + (msum[h] > 0 ? acc[h * K + j] / msum[h] : 0.5 * T)); out.push(arr); }
      return out;
  };
  Solver3.prototype.leafVals3 = function (node, i, R, avg) {
    var Hi = this.H[i], ni = Hi.n, K = KL, T = node.pc + node.b[0] + node.b[1] + node.b[2], base = node.s[i] - this.s0[i], out = [], h, j, q;
    var pm = this.prodCm(i, R), Bt = Math.min(node.s[0], node.s[1], node.s[2]), list = this.ro.list, ot = this.others(i);
    var acc = new Float64Array(ni * K), msum = new Float64Array(ni);
    // three live players
    Bt = Math.min(CONT3.beta * T, Bt);
    var sos = ot.map(function (k2) { return this.leafStrat(node, k2, avg); }, this), nc = 4;
    var XS = ot.map(function (k2) { return [R[k2], new Float64Array(this.H[k2].n), new Float64Array(this.H[k2].n), new Float64Array(this.H[k2].n)]; }, this);
    var WW = ot.map(function () { return [0, 1, 2, 3].map(function () { return new Float64Array(ni); }); }), CC = ot.map(function () { return [0, 1, 2, 3].map(function () { return new Float64Array(ni); }); });
    var Sc4 = new Float64Array(52 * 4), Sv4 = new Float64Array(4), Wf = [new Float64Array(7), new Float64Array(7)], Cf = [new Float64Array(7), new Float64Array(7)], own = new Float64Array(7 * K);
    var G = new Float64Array(7), PIl = PATHS3.filter(function (pt) { return pt.S[i]; }), NP = PIl.length;
    var PTi = new Int8Array(NP), PT0 = new Int8Array(NP), PT1 = new Int8Array(NP), PS0 = new Int8Array(NP), PS1 = new Int8Array(NP), PPOT = new Float64Array(NP), PB = new Float64Array(NP);
    PIl.forEach(function (pt, x) { PTi[x] = pt.ty[i]; PT0[x] = pt.ty[ot[0]]; PT1[x] = pt.ty[ot[1]]; PS0[x] = pt.S[ot[0]]; PS1[x] = pt.S[ot[1]]; PPOT[x] = T + (pt.bet ? pt.n * Bt : 0); PB[x] = pt.bet ? Bt : 0; });
    if (this.U) {
      var U3 = this.U, ub3 = utilAt(U3, i, base);
      for (var pu = 0; pu < NP; pu++) { var ul3 = utilAt(U3, i, base - PB[pu]); PPOT[pu] = utilAt(U3, i, base - PB[pu] + PPOT[pu]) - ul3; PB[pu] = ub3 - ul3; }
      T = utilAt(U3, i, base + T) - ub3; base = ub3;
    }
    var Wf0 = new Float64Array(7), Wf1 = new Float64Array(7), Cf0 = new Float64Array(7), Cf1 = new Float64Array(7);
    var W00 = WW[0][0], W01 = WW[0][1], W02 = WW[0][2], W03 = WW[0][3], C00 = CC[0][0], C01 = CC[0][1], C02 = CC[0][2], C03 = CC[0][3];
    var W10 = WW[1][0], W11 = WW[1][1], W12 = WW[1][2], W13 = WW[1][3], C10 = CC[1][0], C11 = CC[1][1], C12 = CC[1][2], C13 = CC[1][3];
    for (var r3 = 0; r3 < list.length; r3++) {
      var ro3 = list[r3], A3 = ro3.p[i], pI3 = ro3.pol[i];
      for (var z = 0; z < 2; z++) {
        var k3 = ot[z], Bk = ro3.p[k3], pk3 = ro3.pol[k3], xk = XS[z], sok = sos[z];
        for (q = 0; q < Bk.h.length; q++) {
          var o3 = Bk.h[q], x3 = R[k3][o3]; if (x3 === 0) { xk[1][o3] = 0; xk[2][o3] = 0; xk[3][o3] = 0; continue; }
          var sb = 0, sc = 0, sbc = 0, ob = o3 * 24 + 16;
          for (j = 0; j < K; j++) { var w3 = sok[o3 * K + j], b3 = pk3[ob + j], c3 = pk3[ob + 4 + j]; sb += w3 * b3; sc += w3 * c3; sbc += w3 * b3 * c3; }
          xk[1][o3] = x3 * sb; xk[2][o3] = x3 * sc; xk[3][o3] = x3 * sbc;
        }
        sweepN(A3, Bk, xk, nc, Hi.c1, Hi.c2, this.H[k3].c1, this.H[k3].c2, this.same[i][k3], WW[z], CC[z], Sc4, Sv4);
      }
      for (q = 0; q < A3.h.length; q++) {
        h = A3.h[q];
        var Wt = W00[h], Wb = W01[h], Wc = W02[h], Wbc = W03[h], Ct = C00[h], Cb = C01[h], Cc = C02[h], Cbc = C03[h];
        Wf0[1] = Wt - Wb; Wf0[2] = Wc - Wbc; Wf0[3] = Wt - Wb - Wc + Wbc; Wf0[4] = Wb; Wf0[5] = Wc; Wf0[6] = Wt - Wc;
        Cf0[1] = Ct - Cb; Cf0[2] = Cc - Cbc; Cf0[3] = Ct - Cb - Cc + Cbc; Cf0[4] = Cb; Cf0[5] = Cc; Cf0[6] = Ct - Cc;
        var mA = Ct;
        Wt = W10[h]; Wb = W11[h]; Wc = W12[h]; Wbc = W13[h]; Ct = C10[h]; Cb = C11[h]; Cc = C12[h]; Cbc = C13[h];
        Wf1[1] = Wt - Wb; Wf1[2] = Wc - Wbc; Wf1[3] = Wt - Wb - Wc + Wbc; Wf1[4] = Wb; Wf1[5] = Wc; Wf1[6] = Wt - Wc;
        Cf1[1] = Ct - Cb; Cf1[2] = Cc - Cbc; Cf1[3] = Ct - Cb - Cc + Cbc; Cf1[4] = Cb; Cf1[5] = Cc; Cf1[6] = Ct - Cc;
        msum[h] += mA * Ct;
        var hb3 = h * 24 + 16;
        for (j = 0; j < K; j++) { var bo = pI3[hb3 + j], co = pI3[hb3 + 4 + j]; own[j * 7 + 1] = 1 - bo; own[j * 7 + 2] = (1 - bo) * co; own[j * 7 + 3] = (1 - bo) * (1 - co); own[j * 7 + 4] = bo; own[j * 7 + 5] = co; own[j * 7 + 6] = 1 - co; }
        // brackets of the paths where i is in the showdown, summed by i's own factor type; then 6 x 4 multiply-adds
        G[1] = G[2] = G[3] = G[4] = G[5] = G[6] = 0;
        for (var pth = 0; pth < NP; pth++) {
          var t0 = PT0[pth], t1 = PT1[pth], c0v = Cf0[t0], c1v = Cf1[t1];
          G[PTi[pth]] += PPOT[pth] * (PS0[pth] ? Wf0[t0] : c0v) * (PS1[pth] ? Wf1[t1] : c1v) - PB[pth] * c0v * c1v;
        }
        for (j = 0; j < K; j++) { var o7 = j * 7; acc[h * K + j] += own[o7 + 1] * G[1] + own[o7 + 2] * G[2] + own[o7 + 3] * G[3] + own[o7 + 4] * G[4] + own[o7 + 5] * G[5] + own[o7 + 6] * G[6]; }
      }
    }
    for (j = 0; j < K; j++) { var ar3 = new Float64Array(ni); for (h = 0; h < ni; h++) ar3[h] = pm[h] * (base + (msum[h] > 0 ? acc[h * K + j] / msum[h] : T / 3)); out.push(ar3); }
    return out;
  };
  /* mode 0 = CFR (current strategies, updates), 1 = best response for i (average opponents), 2 = average profile */
  Solver3.prototype.walk = function (node, i, rI, R, mode) {
    var tt = node.t, h, a, j;
    if (tt === 'f' || tt === 's') return this.terminal(node, i, R);
    if (tt === 'L') {
      var lv = this.leafVals(node, i, R, mode !== 0), n0 = this.H[i].n, out0 = new Float64Array(n0);
      if (node.fo & (1 << i)) return lv[0];
      if (mode === 1) { for (h = 0; h < n0; h++) { var mxv = lv[0][h]; for (j = 1; j < KL; j++) if (lv[j][h] > mxv) mxv = lv[j][h]; out0[h] = mxv; } return out0; }
      var ls = this.leafStrat(node, i, mode === 2);
      for (h = 0; h < n0; h++) for (j = 0; j < KL; j++) out0[h] += ls[h * KL + j] * lv[j][h];
      if (mode === 0) Solver.prototype.update.call(this, node.lreg[i], node.lsum[i], ls, lv, out0, rI, n0, KL);
      return out0;
    }
    var p = node.p, A = node.acts.length, n = this.H[p].n, st = regMatch(mode === 0 ? node.reg : node.sum, n, A);
    if (p === i) {
      var vals = [], v = new Float64Array(n);
      for (a = 0; a < A; a++) {
        var ri = null;
        if (mode === 0) { ri = new Float64Array(n); for (h = 0; h < n; h++) ri[h] = rI[h] * st[h * A + a]; }
        vals.push(this.walk(node.kids[a], i, ri, R, mode));
      }
      if (mode === 1) { for (h = 0; h < n; h++) { var bv = vals[0][h]; for (a = 1; a < A; a++) if (vals[a][h] > bv) bv = vals[a][h]; v[h] = bv; } return v; }
      for (h = 0; h < n; h++) { var s = 0; for (a = 0; a < A; a++) s += st[h * A + a] * vals[a][h]; v[h] = s; }
      if (mode === 0) Solver.prototype.update.call(this, node.reg, node.sum, st, vals, v, rI, n, A);
      return v;
    }
    var out = null, ni = this.H[i].n;
    for (a = 0; a < A; a++) {
      var rp = new Float64Array(n), any = false;
      for (h = 0; h < n; h++) { rp[h] = R[p][h] * st[h * A + a]; if (rp[h] > 0) any = true; }
      if (!any) continue;
      var R2 = R.slice(); R2[p] = rp;
      var c = this.walk(node.kids[a], i, rI, R2, mode);
      if (!out) out = c; else for (h = 0; h < ni; h++) out[h] += c[h];
    }
    return out || new Float64Array(ni);
  };
  Solver3.prototype.run = function (iters, msBudget, cancel) {
    var t0 = Date.now(), H = this.H, W = [H[0].w, H[1].w, H[2].w], stop = cancel || this.spec.cancel;
    for (var it = 0; it < iters; it++) {
      this.t++;
      for (var i = 0; i < 3; i++) this.walk(this.tree.root, i, H[i].w, W, 0);
      if (msBudget && it >= 6 && Date.now() - t0 > msBudget) { it++; break; }
      if (stop && stop()) { it++; this.cancelled = true; break; }
    }
    this.ms = (this.ms || 0) + Date.now() - t0;
    return this;
  };
  Solver3.prototype.mass = function (i) { var W = [this.H[0].w, this.H[1].w, this.H[2].w], pm = this.prodCm(i, W), m = 0; for (var h = 0; h < pm.length; h++) m += this.H[i].w[h] * pm[h]; return m; };
  Solver3.prototype.value = function (i, mode) { var W = [this.H[0].w, this.H[1].w, this.H[2].w], v = this.walk(this.tree.root, i, null, W, mode), s = 0; for (var h = 0; h < v.length; h++) s += this.H[i].w[h] * v[h]; return s / this.mass(i); };
  Solver3.prototype.pot = function () { return this.potCommon + this.spec.bets[0] + this.spec.bets[1] + this.spec.bets[2]; };
  /* sum over players of the local best-response gain (BR value - profile value), as a fraction of the root pot */
  Solver3.prototype.nashConv = function () { var g = 0; for (var i = 0; i < 3; i++) g += this.value(i, 1) - this.value(i, 2); return g / this.pot(); };
  Solver3.prototype.gains = function () { var o = []; for (var i = 0; i < 3; i++) o.push((this.value(i, 1) - this.value(i, 2)) / this.pot()); return o; };
  Solver3.prototype.zeroSumErr = function () { var s = 0; for (var i = 0; i < 3; i++) s += this.value(i, 2); return Math.abs(s - this.pot()) / this.pot(); };
  /* average strategy of the player to act at the current node (end of the replayed path) for a combo */
  Solver3.prototype.curProbs = function (combo) {
    var N = this.tree.cur; if (!N) return null;
    var Hp = this.H[N.p], h = Hp.pos[combo]; if (h < 0) return null;
    var st = regMatch(N.sum, Hp.n, N.acts.length), out = [];
    for (var a = 0; a < N.acts.length; a++) out.push(st[h * N.acts.length + a]);
    return out;
  };
  /* value of each action at the current node for the player to act there, per hand (chips relative to the street root,
     per unit of compatible opponent mass), both opponents playing their average strategies along the replayed path and
     below it: [action][hand]. Learn-mode review only (js/coach.js); the bots never call it. */
  Solver3.prototype.curActionEVs = function () {
    var N = this.tree.cur; if (!N) return null;
    var me = N.p, H = this.H, R = [H[0].w, H[1].w, H[2].w], trail = [];
    (function find(node) {
      if (node === N) return true;
      if (node.t !== 'a') return false;
      for (var a = 0; a < node.kids.length; a++) { trail.push([node, a]); if (find(node.kids[a])) return true; trail.pop(); }
      return false;
    })(this.tree.root);
    for (var k = 0; k < trail.length; k++) {
      var nd = trail[k][0], ac = trail[k][1], p = nd.p;
      if (p === me) continue; // our own earlier actions: counterfactual values do not depend on our reach
      var n = H[p].n, A = nd.acts.length, st = regMatch(nd.sum, n, A), rp = new Float64Array(n);
      for (var h = 0; h < n; h++) rp[h] = R[p][h] * st[h * A + ac];
      R = R.slice(); R[p] = rp;
    }
    var pm = this.prodCm(me, R), out = [];
    for (var a2 = 0; a2 < N.acts.length; a2++) {
      var v = this.walk(N.kids[a2], me, null, R, 2), u = new Float64Array(v.length);
      for (var h2 = 0; h2 < v.length; h2++) u[h2] = pm[h2] > 0 ? v[h2] / pm[h2] : 0;
      out.push(u);
    }
    return out;
  };
  function solve3(spec) {
    var X = provided(spec, true); if (X) return X;
    var D = P.EliteDiag, s = new Solver3(spec);
    if (s.tree.cur) s.run(spec.iters || 200, spec.msBudget);
    if (D && D.onSolve3) D.onSolve3(s, spec);
    return s;
  }

  /* ================================================================== n players with side pots (SolverN)
     Overnight ov-multi (research/overnight/multi.md). The multiway pots Solver3 cannot take: 4+ live players, and
     3-way pots where a player is all-in (Solver3 equalises stacks, so a short all-in made every stack 0). Same design
     as Solver3 (vector CFR with DCFR updates, average strategy played, rooted at the START of the betting round with
     the street's actions replayed as spec.path, factorised showdown over opponents: card removal between the traverser
     and each opponent exact, between opponents ignored), plus:
     - real stacks per player (no equalising); a player with no chips behind (all-in) never acts but stays in every
       showdown it is eligible for;
     - exact layered side pots at every showdown: spec.contrib[q] = player q's chips in the pot before this street,
       spec.dead = hand totals of players already out (dead money), spec.pot = the common pot at the street start;
       each pot layer goes to the best hand among the live players who reach it (P = product over the eligible
       opponents of W/C, the others contribute C);
     - check-down leaves at the end of the street (the river is exact); no k4 continuation leaves.
     Built through Solver3 (new P.Solver.Solver3(spec) with spec.nway returns a SolverN), so the browser's compute layer
     (js/ai/compute.js, solve3 provider: worker / time slices) runs it unchanged. Interface as Solver3: tree.cur, H, t,
     ms, run, curProbs. */
  function buildTreeN(spec) {
    var N = spec.ranges.length, street = streetOf(spec.board.length), bb = spec.bb || 50, nodes = 0, path = spec.path || [];
    var pc = spec.pot, sz = spec.sizes || SIZES3[street], cur = null, bad = false, maxR = spec.maxRaises || 2;
    var contrib = spec.contrib || [], dead = spec.dead || [], extra = spec.extraDead || 0, counts = { f: 0, s: 0 };
    function seg(x, a, b) { return Math.max(0, Math.min(x, b) - a); }
    function layers(b, fo) { // [{amt, mask}] pot layers at a showdown with bets b, folded mask fo
      var tot = [], lv = [], q, j, out = [], prev = 0;
      for (q = 0; q < N; q++) tot.push((contrib[q] || 0) + b[q]);
      for (q = 0; q < N; q++) if (!(fo & (1 << q)) && lv.indexOf(tot[q]) < 0) lv.push(tot[q]);
      lv.sort(function (x, y) { return x - y; });
      for (var k = 0; k < lv.length; k++) {
        var Lv = lv[k], amt = k === 0 ? extra : 0, mask = 0;
        for (q = 0; q < N; q++) { amt += seg(tot[q], prev, Lv); if (!(fo & (1 << q)) && tot[q] >= Lv) mask |= 1 << q; }
        for (j = 0; j < dead.length; j++) amt += seg(dead[j], prev, Lv);
        out.push({ amt: amt, mask: mask }); prev = Lv;
      }
      var rem = 0; for (q = 0; q < N; q++) rem += Math.max(0, tot[q] - prev); for (j = 0; j < dead.length; j++) rem += Math.max(0, dead[j] - prev);
      if (out.length) out[out.length - 1].amt += rem;
      return out;
    }
    function term(t, w, b, s, fo) { var n = new TN(t, -1, b, s, pc, null); n.fo = fo; n.w = w; if (t === 's') { counts.s++; n.live = layers(b, fo); } else counts.f++; return n; }
    function liveList(fo) { var L = []; for (var q = 0; q < N; q++) if (!(fo & (1 << q))) L.push(q); return L; }
    function next(p, b, s, fo, pend, lastRaise, raises, pi) {
      if (pend === 0) { if (pi >= 0 && pi === path.length && !cur) bad = true; return term('s', -1, b, s, fo); }
      for (var k = 1; k <= N; k++) { var q = (p + k) % N; if (pend & (1 << q)) return mk(q, b, s, fo, pend, lastRaise, raises, pi); }
      return term('s', -1, b, s, fo);
    }
    function mk(p, b, s, fo, pend, lastRaise, raises, pi) {
      nodes++;
      if (nodes > (spec.maxNodes || 20000)) { bad = true; return term('s', -1, b, s, fo); }
      var node = new TN('a', p, b, s, pc, null); node.fo = fo; node.acts = []; node.kids = [];
      if (pi >= 0 && pi === path.length) { cur = node; node.cur = true; }
      var want = pi >= 0 && pi < path.length ? path[pi] : null, matched = !want, q;
      var mx = 0; for (q = 0; q < N; q++) if (b[q] > mx) mx = b[q];
      var toCall = mx - b[p], potNow = pc, oppMax = 0, others = false;
      for (q = 0; q < N; q++) potNow += b[q];
      for (q = 0; q < N; q++) if (q !== p && !(fo & (1 << q))) { oppMax = Math.max(oppMax, b[q] + s[q]); if (s[q] > 0) others = true; }
      var myMax = b[p] + s[p], capTo = Math.min(myMax, Math.max(oppMax, mx));
      var wantR = want && (want.kind === 'bet' || want.kind === 'raise' || want.kind === 'allin');
      var jamOnly = spec.jamRaise && raises === maxR; // spec.jamRaise: one more raise level, all-in only
      var canRaise = s[p] > toCall && others && (raises < maxR || jamOnly || wantR);
      function add(kind, to, child) { node.acts.push({ kind: kind, to: to }); node.kids.push(child); }
      function sub(isWant) { return isWant ? pi + 1 : -1; }
      if (toCall > 0) {
        var fo2 = fo | (1 << p), L2 = liveList(fo2);
        add('fold', 0, L2.length === 1 ? term('f', L2[0], b, s, fo2) : next(p, b, s, fo2, pend & ~(1 << p), lastRaise, raises, want && want.kind === 'fold' ? (matched = true, pi + 1) : -1));
        var callAmt = Math.min(toCall, s[p]), nb = b.slice(), ns = s.slice(); nb[p] += callAmt; ns[p] -= callAmt;
        var wc = want && (want.kind === 'call' || want.kind === 'check'); if (wc) matched = true;
        add('call', nb[p], next(p, nb, ns, fo, pend & ~(1 << p), lastRaise, raises, sub(wc)));
      } else {
        var wk = want && (want.kind === 'check' || want.kind === 'call'); if (wk) matched = true;
        add('check', b[p], next(p, b, s, fo, pend & ~(1 << p), lastRaise, raises, sub(wk)));
      }
      if (canRaise) {
        var tos = [], minTo = mx === 0 ? Math.max(bb, ROUND) : mx + Math.max(lastRaise, bb);
        if (raises < maxR) (mx === 0 ? sz.bet : sz.raise).forEach(function (f) {
          var to = mx === 0 ? rnd(f * potNow) : rnd(f * mx);
          to = Math.max(to, minTo); if (to >= 0.67 * capTo) to = capTo; tos.push(to);
        });
        if ((raises < maxR || jamOnly) && (mx === 0 && spec.jamBet !== undefined ? capTo <= spec.jamBet * potNow : capTo - mx <= (spec.jamMax !== undefined ? spec.jamMax : JAM_MAX) * (potNow + toCall))) tos.push(capTo);
        var wTo = -1;
        if (wantR) { wTo = Math.min(want.to, capTo); if (wTo > mx) tos.push(wTo); }
        var seen = {};
        tos.forEach(function (to) {
          to = Math.min(to, capTo);
          if (to <= mx || seen[to]) return; seen[to] = 1;
          if (to < minTo && to < capTo && to !== wTo) return;
          var nb2 = b.slice(), ns2 = s.slice(); nb2[p] = to; ns2[p] -= to - b[p];
          var pend2 = 0; for (var r = 0; r < N; r++) if (r !== p && !(fo & (1 << r)) && ns2[r] > 0) pend2 |= 1 << r;
          var isW = to === wTo; if (isW) matched = true;
          add(to >= myMax ? 'allin' : (mx === 0 ? 'bet' : 'raise'), to, next(p, nb2, ns2, fo, pend2, Math.max(lastRaise, to - mx), raises + 1, sub(isW)));
        });
      }
      if (!matched) bad = true;
      return node;
    }
    var s0 = spec.stacks.slice(), b0 = spec.bets ? spec.bets.slice() : s0.map(function () { return 0; }), pend0 = 0;
    for (var q0 = 0; q0 < N; q0++) if (s0[q0] > 0) pend0 |= 1 << q0;
    var first = -1; // the first player in order (from spec.toAct) who has chips behind
    for (var k0 = 0; k0 < N && first < 0; k0++) { var q1 = ((spec.toAct || 0) + k0) % N; if (pend0 & (1 << q1)) first = q1; }
    var root = first >= 0 ? mk(first, b0, s0, 0, pend0, spec.lastRaise || 0, spec.raises || 0, 0) : term('s', -1, b0, s0, 0);
    return { root: root, cur: bad ? null : cur, nodes: nodes, potCommon: pc, street: street, counts: counts, n: N };
  }

  function SolverN(spec) {
    var N = spec.ranges.length, dead = new Uint8Array(52), k, i;
    spec.board.forEach(function (c) { dead[c] = 1; });
    var must = spec.must || [], str = spec.resid ? P.Equity.comboStrengths(spec.board).str : null;
    this.N = N; this.nway = true;
    var H = this.H = [];
    for (k = 0; k < N; k++) H.push(buildHands(spec.ranges[k], dead, must[k] >= 0 ? must[k] : -1, spec.maxHands, spec.resid, str, spec.twin && spec.board));
    this.same = [];
    for (i = 0; i < N; i++) { var row = []; for (k = 0; k < N; k++) { if (k === i) { row.push(null); continue; } var sm = new Int16Array(H[i].n); for (var hh = 0; hh < H[i].n; hh++) sm[hh] = H[k].pos[H[i].combo[hh]]; row.push(sm); } this.same.push(row); }
    this.tree = buildTreeN(spec);
    this.potCommon = this.tree.potCommon;
    this.s0 = spec.stacks.slice(); this.U = spec.util || null;
    this.spec = spec; this.t = 0; this.ms = 0; this.cancelled = false; this.stage = 0;
    this.ro = this.tree.cur ? buildRunouts(spec.board, H, spec.flopRunouts || 25, spec.rng, spec.rivers) : { list: [] };
    if (spec.maxRunouts && this.ro.list.length > spec.maxRunouts) { // flop: an evenly spaced subset of the (turn, river) samples
      var L0 = this.ro.list, stp = L0.length / spec.maxRunouts, sub = [];
      for (k = 0; k < spec.maxRunouts; k++) sub.push(L0[Math.floor(k * stp)]);
      this.ro = { list: sub, cnt: null, pol: false };
    }
    this.Sc = new Float64Array(52);
    var W = this.Wb = [], Cm = this.Cb = [];
    for (k = 0; k < N; k++) { W.push(null); Cm.push(null); }
    (function alloc(node) {
      if (node.t !== 'a') return;
      var n = H[node.p].n, A = node.acts.length;
      node.reg = new Float32Array(n * A); node.sum = new Float32Array(n * A);
      node.kids.forEach(alloc);
    })(this.tree.root);
  }
  SolverN.prototype.compat = Solver3.prototype.compat;
  SolverN.prototype.prodCm = function (i, R) {
    var out = null;
    for (var k = 0; k < this.N; k++) { if (k === i) continue; var c = this.compat(i, k, R[k]); if (!out) out = c; else for (var h = 0; h < out.length; h++) out[h] *= c[h]; }
    return out || new Float64Array(this.H[i].n).fill(1);
  };
  SolverN.prototype.terminal = function (node, i, R) {
    var N = this.N, T = node.pc, q, h, k, z;
    for (q = 0; q < N; q++) T += node.b[q];
    var base = node.s[i] - this.s0[i], pm = this.prodCm(i, R), n = pm.length, out = new Float64Array(n);
    if (node.t === 'f' || (node.fo & (1 << i))) { var v = base + (node.t === 'f' && node.w === i ? T : 0); for (h = 0; h < n; h++) out[h] = v * pm[h]; return out; }
    // the pot layers i is eligible for: amount and the eligible opponents (bit mask)
    var lay = node.live, amt = [], om = [];
    for (z = 0; z < lay.length; z++) if (lay[z].mask & (1 << i)) { amt.push(lay[z].amt); om.push(lay[z].mask & ~(1 << i)); }
    var nl = amt.length, ot = [];
    for (k = 0; k < N; k++) if (k !== i) ot.push(k);
    var no = ot.length, Hi = this.H[i], list = this.ro.list, Sc = this.Sc, den = new Float64Array(n), num = [];
    for (z = 0; z < nl; z++) num.push(new Float64Array(n));
    var W = [], Cm = [];
    for (z = 0; z < no; z++) { W.push(new Float64Array(n)); Cm.push(new Float64Array(n)); }
    for (var r = 0; r < list.length; r++) {
      var ro = list[r], A = ro.p[i];
      for (z = 0; z < no; z++) { k = ot[z]; sweep1(A, ro.p[k], R[k], Hi.c1, Hi.c2, this.H[k].c1, this.H[k].c2, this.same[i][k], W[z], Cm[z], Sc); }
      for (var x = 0; x < A.h.length; x++) {
        h = A.h[x];
        var d = 1; for (z = 0; z < no; z++) d *= Cm[z][h];
        den[h] += d;
        for (var l = 0; l < nl; l++) { var p = 1, m = om[l]; for (z = 0; z < no; z++) p *= (m & (1 << ot[z])) ? W[z][h] : Cm[z][h]; num[l][h] += p; }
      }
    }
    for (h = 0; h < n; h++) {
      var win = 0;
      for (z = 0; z < nl; z++) { var eq = den[h] > 0 ? num[z][h] / den[h] : 1 / (1 + popc(om[z])); win += amt[z] * eq; }
      out[h] = pm[h] * (base + win);
    }
    return out;
  };
  function popc(m) { var c = 0; while (m) { c += m & 1; m >>= 1; } return c; }
  /* mode 0 = CFR (current strategies, updates), 1 = best response for i (average opponents), 2 = average profile */
  SolverN.prototype.walk = function (node, i, rI, R, mode) {
    var tt = node.t, h, a;
    if (tt === 'f' || tt === 's') return this.terminal(node, i, R);
    var p = node.p, A = node.acts.length, n = this.H[p].n, st = regMatch(mode === 0 ? node.reg : node.sum, n, A);
    if (p === i) {
      var vals = [], v = new Float64Array(n);
      for (a = 0; a < A; a++) {
        var ri = null;
        if (mode === 0) { ri = new Float64Array(n); for (h = 0; h < n; h++) ri[h] = rI[h] * st[h * A + a]; }
        vals.push(this.walk(node.kids[a], i, ri, R, mode));
      }
      if (mode === 1) { for (h = 0; h < n; h++) { var bv = vals[0][h]; for (a = 1; a < A; a++) if (vals[a][h] > bv) bv = vals[a][h]; v[h] = bv; } return v; }
      for (h = 0; h < n; h++) { var s = 0; for (a = 0; a < A; a++) s += st[h * A + a] * vals[a][h]; v[h] = s; }
      if (mode === 0) Solver.prototype.update.call(this, node.reg, node.sum, st, vals, v, rI, n, A);
      return v;
    }
    var out = null, ni = this.H[i].n;
    for (a = 0; a < A; a++) {
      var rp = new Float64Array(n), any = false;
      for (h = 0; h < n; h++) { rp[h] = R[p][h] * st[h * A + a]; if (rp[h] > 0) any = true; }
      if (!any) continue;
      var R2 = R.slice(); R2[p] = rp;
      var c = this.walk(node.kids[a], i, rI, R2, mode);
      if (!out) out = c; else for (h = 0; h < ni; h++) out[h] += c[h];
    }
    return out || new Float64Array(ni);
  };
  SolverN.prototype.run = function (iters, msBudget, cancel) {
    var t0 = Date.now(), H = this.H, N = this.N, W = H.map(function (x) { return x.w; }), stop = cancel || this.spec.cancel;
    if (!this.tree.cur) return this;
    for (var it = 0; it < iters; it++) {
      this.t++;
      for (var i = 0; i < N; i++) if (this.s0[i] > 0) this.walk(this.tree.root, i, H[i].w, W, 0); // (all-in players never act)
      if (msBudget && it >= 4 && Date.now() - t0 > msBudget) { it++; break; }
      if (stop && stop()) { it++; this.cancelled = true; break; }
    }
    this.ms = (this.ms || 0) + Date.now() - t0;
    return this;
  };
  SolverN.prototype.mass = function (i) { var W = this.H.map(function (x) { return x.w; }), pm = this.prodCm(i, W), m = 0; for (var h = 0; h < pm.length; h++) m += this.H[i].w[h] * pm[h]; return m; };
  SolverN.prototype.value = function (i, mode) { var W = this.H.map(function (x) { return x.w; }), v = this.walk(this.tree.root, i, null, W, mode), s = 0; for (var h = 0; h < v.length; h++) s += this.H[i].w[h] * v[h]; return s / this.mass(i); };
  SolverN.prototype.pot = function () { var t = this.potCommon; (this.spec.bets || []).forEach(function (x) { t += x; }); return t; };
  /* local best-response gain of each player (fraction of the root pot) and the zero-sum check (values sum to the pot) */
  SolverN.prototype.gains = function () { var o = []; for (var i = 0; i < this.N; i++) o.push((this.value(i, 1) - this.value(i, 2)) / this.pot()); return o; };
  SolverN.prototype.zeroSumErr = function () { var s = 0; for (var i = 0; i < this.N; i++) s += this.value(i, 2); return Math.abs(s - this.pot()) / this.pot(); };
  SolverN.prototype.curProbs = Solver3.prototype.curProbs;

  /* ------------------------------------------------------------------ anytime / cancellable search (Web Worker ready)
     search(spec, stages) runs a list of solves of increasing depth (iterative deepening). Each stage = spec overrides plus
       iters   iteration cap of the stage (deterministic bench mode uses only caps),
       frac    share of the remaining wall-clock budget it may use,
       min     iterations a deeper stage needs before its strategy replaces the shallower one.
     h.step(ms) advances the current stage by at most ms (and moves on when a stage hits its cap); h.best() is always the best
     strategy so far (the deepest stage that has reached `min`, else the first); h.cancel() stops at the next iteration.
     run(ms) = step until done / out of time, then best(). solve(spec) = search(spec, [{}]).run(spec.msBudget). */
  function search(spec, stages, three) {
    stages = stages && stages.length ? stages : [{}];
    var k = 0, list = [], cancelled = false, D = P.EliteDiag;
    function mkStage(i) {
      var sp = {}, q; for (q in spec) sp[q] = spec[q]; for (q in stages[i]) if (q !== 'iters' && q !== 'frac' && q !== 'min') sp[q] = stages[i][q];
      sp.cancel = function () { return cancelled || (spec.cancel && spec.cancel()); };
      var s = three ? new Solver3(sp) : new Solver(sp); s.stage = i; return s;
    }
    var h = {
      stages: stages, solvers: list,
      done: function () { return cancelled || k >= stages.length; },
      step: function (ms) {
        if (h.done()) return h;
        if (!list[k]) list[k] = mkStage(k);
        var s = list[k], cap = stages[k].iters || spec.iters || 200;
        if (three && !s.tree.cur) { k = stages.length; return h; }
        s.run(Math.max(0, cap - s.t), ms);
        if (s.t >= cap || s.cancelled) k++;
        return h;
      },
      best: function () {
        for (var i = list.length - 1; i > 0; i--) if (list[i] && list[i].t >= (stages[i].min || 1)) return list[i];
        return list[0] || null;
      },
      cancel: function () { cancelled = true; },
      run: function (ms) {
        var t0 = Date.now();
        while (!h.done()) {
          var left = ms ? ms - (Date.now() - t0) : 0;
          if (ms && left <= 0) break;
          h.step(ms ? Math.max(1, left * (stages[k].frac || 1)) : 0);
          if (ms && list[k - 1] && list[k - 1].t < (stages[k - 1].iters || spec.iters || 200) && !h.done()) { /* stage cut by the clock */ }
        }
        return h.best();
      }
    };
    return h;
  }

  /* A hand that is not in a solve's list almost always has a suit-twin there: the same two ranks, each card's suit with the same number
     of board cards in it (Ad Kc for Ac Kd). twinPos returns the closest one's position in H, or -1. level 0 = the same board ranks in
     those suits too (a true isomorphism but for what the ranges block), 1 = the same counts, 2 = counts that no longer matter merged
     (offsuit hands with 0 / 1 suited board cards; on the turn also suited ones; on the river anything below a 3-flush).
     Playing the twin's strategy from a finished solve is much closer than a second, unfinished solve (research/v3/twin.md). */
  function twinPos(H, combo, board, maxLevel) {
    if (!H || !H.pos || combo < 0) return -1;
    if (H.pos[combo] >= 0) return H.pos[combo];
    var C = P.Cards, cls = C.COMBO_CLASS[combo], nb = board.length, sg = [0, 0, 0, 0], ct = [0, 0, 0, 0], i, best = -1, bs = -1, S = C.CLASS_SUITED[cls];
    for (i = 0; i < nb; i++) { sg[board[i] & 3] |= 1 << (board[i] >> 2); ct[board[i] & 3]++; }
    function mg(n) { return nb === 5 ? (n < 3 ? 0 : n) : n < 2 && (nb === 4 || !S) ? 0 : n; }
    function hl(k) { var a = C.COMBO_A[k], b = C.COMBO_B[k]; return a >> 2 > b >> 2 || a >> 2 === b >> 2 && ct[a & 3] * 8192 + sg[a & 3] >= ct[b & 3] * 8192 + sg[b & 3] ? [a & 3, b & 3] : [b & 3, a & 3]; }
    var me = hl(combo), ml = maxLevel === undefined ? 2 : maxLevel;
    for (i = 0; i < H.n; i++) {
      var k = H.combo[i]; if (C.COMBO_CLASS[k] !== cls) continue;
      var o = hl(k), L = sg[o[0]] === sg[me[0]] && sg[o[1]] === sg[me[1]] ? 0 : ct[o[0]] === ct[me[0]] && ct[o[1]] === ct[me[1]] ? 1 : mg(ct[o[0]]) === mg(ct[me[0]]) && mg(ct[o[1]]) === mg(ct[me[1]]) ? 2 : 3;
      if (L > ml || L > 2) continue;
      var sc = (3 - L) * 1e6 + Math.min(1e5, H.w[i]); if (sc > bs) { bs = sc; best = i; }
    }
    return best;
  }

  /* will elite.js need a second solve for this hand? (compute.js leaves it a share of the time) */
  function noOwn(s, own, spec) { var H = s.H[s.tree.root.p]; return H.pos[own] < 0 && !(spec.twin && twinPos(H, own, spec.board) >= 0); }

  P.Solver = { noOwn: noOwn, twinPos: twinPos, solve: solve, Solver: Solver, utilAt: utilAt, regMatch: regMatch, SIZES: SIZES, CONT: CONT, JAM_MAX: JAM_MAX, buildTree: buildTree, buildRunouts: buildRunouts, eachNode: eachNode, search: search, FIT: FIT,
    wasmReady: wasmReady, WASM: WZ, solve3: solve3, Solver3: Solver3, SIZES3: SIZES3, CONT3: CONT3, buildTree3: buildTree3,
    SolverN: SolverN, buildTreeN: buildTreeN };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));

/* ---------------------------------------------------------------------------------------------------------------------
   v3-preflop: P.PreSolver, a small on-the-fly preflop solver for spots the offline charts do not have (big opens, cold
   callers in front, limpers, squeezes, odd 3-bet sizes, uneven stacks). It solves the rest of the preflop betting from the
   actual decision, with the real bets, stacks and dead money, and every player's entering range given as 169 class weights.
   Vector CFR+ over hand classes (alternating updates, linear averaging); payoffs are those of sim/solve_preflop.js: exact
   class-vs-class equities, 3+ way pots a Bradley-Terry combination of range equities, flops through the same equity-
   realisation model; side pots are layered. Iterations are fixed, so results do not depend on the machine.
   spec: { me: index of the player to act, dead: bb already in the pot from folded seats and antes, cur, level (raises so far),
           lastInc, oop, iters, p: [ { c: bb in front, S: total stack incl. c, acted, vol, bb: is the big blind, blind: is a blind, pos: postflop
           order (higher acts later), w: 169 class weights or null (any two) }, ... in table order ],
           optional: kappa, kip (slope of the in-position player), ip, sprd, hf (weight of the class playability term), hv (that term per class; .tag names it) (realisation model), noLimp, jamX, sizes: {history: raise-to}, full: also return the tree }
   solve(spec) -> { acts: [{t:'f|c|r|a', to}], pr: Float64Array(169 x acts), ev: Float64Array(169 x acts) (bb, relative to
           folding), nodes, iters } ------------------------------------------------------------------------------------ */
(function (P) {
  'use strict';
  var C = P.Cards, R = P.Ranges, CR = null, CM = null, HF = null;
  function init() {
    CR = new Float64Array(169 * 169); CM = new Float64Array(169 * 169); HF = new Float64Array(169);
    var rep = [], k, c, d;
    for (k = 0; k < C.NCOMBO; k++) if (!rep[C.COMBO_CLASS[k]]) rep[C.COMBO_CLASS[k]] = [C.COMBO_A[k], C.COMBO_B[k]];
    for (c = 0; c < 169; c++) {
      var a = rep[c][0], b = rep[c][1];
      for (k = 0; k < C.NCOMBO; k++) { var x = C.COMBO_A[k], y = C.COMBO_B[k]; if (x !== a && x !== b && y !== a && y !== b) CR[c * 169 + C.COMBO_CLASS[k]] += 1; }
      for (d = 0; d < 169; d++) { CR[c * 169 + d] /= C.CLASS_COMBOS[d]; CM[c * 169 + d] = CR[c * 169 + d] * R.M[c * 169 + d]; }
      var hi = C.CLASS_HI[c], lo = C.CLASS_LO[c], gap = hi - lo, f = 0; // realisation factor per class (sim/solve_preflop.js HF - 1)
      if (C.CLASS_PAIR[c]) f = 0.03;
      else {
        if (C.CLASS_SUITED[c]) f += 0.05;
        f += gap === 1 ? 0.03 : gap === 2 ? 0.018 : gap === 3 ? 0.008 : 0;
        if (!C.CLASS_SUITED[c] && gap >= 4 && hi < 11) f -= 0.05;
        if (hi >= 10 && lo >= 9) f += 0.02;
      }
      HF[c] = f;
    }
  }
  var shareCache = {}, shareN = 0;
  function shareMat(d, pi, pj, KA, KB, hs, HV) { // CR x (share of a heads-up flop pot), depth factor d, positional factors pi (row player), pj
    var key = d.toFixed(2) + '|' + pi.toFixed(3) + '|' + pj.toFixed(3) + '|' + KA + '|' + KB + '|' + hs + (HV.tag || ''), m = shareCache[key];
    if (m) return m;
    if (++shareN > 160) { shareCache = {}; shareN = 1; }
    m = new Float64Array(169 * 169);
    for (var a = 0; a < 169; a++) for (var b = 0; b < 169; b++) {
      var e = R.M[a * 169 + b], x = e * pi * Math.max(0.3, 1 + d * (KA * (e - 0.5) + hs * HV[a])), y = (1 - e) * pj * Math.max(0.3, 1 + d * (KB * (0.5 - e) + hs * HV[b]));
      m[a * 169 + b] = CR[a * 169 + b] * x / (x + y + 1e-12);
    }
    return shareCache[key] = m;
  }
  /* The Bradley-Terry share of a K-way pot is far too steep: against an open, a cold call and Monte Carlo with real cards
     (sim/bench/diag/pfmw_eq.js) it gave 72o 12% for a true 20%, K9o 17% for 25%, AA 87% for 74%. The correction is linear in log-odds. */
  function mwShare(x, K, sl, sh) { x = x < 0.002 ? 0.002 : x > 0.998 ? 0.998 : x; var f = -Math.log(K - 1), l = f + (sl || 0.64) * (Math.log(x / (1 - x)) - f) + (sh === undefined ? 0.12 : sh); return 1 / (1 + Math.exp(-l)); }
  /* class playability term (spec.hv) from a few features of the hand; FIT = fitted on half of GTO Wizard's real heads-up 200bb
     decisions, checked on the other half (sim/bench/diag/pfhu_hv.js), with the realisation parameters found together with it */
  var FIT = { q: { pr: 0.044, s: 0.4352, g1: 0.316, g2: 0.2465, g3: 0.0859, g4: -0.0766, g6: -0.1563, low: 0.2352, bw: -0.06 }, oop: 0.0716, ip: 0.25, kappa: 1.4853, kip: 1.0207, sprd: 3.8219,
    // 6-max terms, fitted to what strong players do at 100bb facing a raise and 0 or 1 callers (sim/bench/diag/pfmw_fit.js): cold /
    // coldB = pot share a cold caller / a small blind that calls gives up; mwO = the same for everyone out of position in a
    // multiway pot; mwD = log-odds a hand loses in a multiway pot with chips behind (on top of its corrected all-in equity)
    cold: 0.35, coldB: 0.13, mwO: 0.86, mwD: -0.33 };
  function playability(q) {
    var v = new Float64Array(169);
    for (var c = 0; c < 169; c++) {
      var hi = C.CLASS_HI[c], lo = C.CLASS_LO[c], g = Math.min(hi - lo, hi === 12 ? lo + 1 : 99), s = C.CLASS_SUITED[c];
      v[c] = C.CLASS_PAIR[c] ? q.pr + (q.prH || 0) * Math.max(0, hi - 5) / 7 : (hi === 12 && lo < 8 ? q.ace || 0 : 0) + (s ? q.s : 0) + (g <= 1 ? q.g1 : g === 2 ? q.g2 : g === 3 ? q.g3 : g === 4 ? q.g4 : g >= 6 ? q.g6 : 0) * (s ? 0.7 : 1) + q.low * Math.max(0, 8 - hi) / 6 + (lo >= 8 ? q.bw : 0);
    }
    v.tag = JSON.stringify(q); return v;
  }
  function model(o) { o = o || {}; var m = { oop: FIT.oop, ip: FIT.ip, kappa: FIT.kappa, kip: FIT.kip, sprd: FIT.sprd, cold: FIT.cold, coldB: FIT.coldB, mwO: FIT.mwO, mwD: FIT.mwD, hf: 1, hv: model.hv || (model.hv = playability(FIT.q)) }; for (var k in o) m[k] = o[k]; return m; }
  /* job(spec) -> { step(ms): run for about ms (whole units: one root action of one player's update in one iteration), true when finished; res: the result }.
     The iteration count is fixed and nothing depends on the clock, so any slicing gives the bit-identical result of solve(). */
  function solve(spec) { var J = job(spec); J.step(Infinity); return J.res; }
  function job(spec) {
    if (!CR) init();
    var CL = spec.cold || 0, CB = spec.coldB === undefined ? 0.6 * CL : spec.coldB, MD = spec.mwD || 0, MO = spec.mwO === undefined ? 0.92 : spec.mwO, MH = spec.mwH === undefined ? 1 : spec.mwH, MK = spec.mwK === undefined ? 1 : spec.mwK, pl = spec.p, n = pl.length, i, j, c, OOP = spec.oop === undefined ? 0.1 : spec.oop, MAXN = spec.maxNodes || 160, KA = spec.kappa || 1.15, KI = spec.kip === undefined ? KA : spec.kip, HS = spec.hf === undefined ? 1 : spec.hf, HV = spec.hv || HF, IPB = spec.ip === undefined ? 0.07 : spec.ip, SPRD = spec.sprd || 3.5, SZ = spec.sizes || {};
    var nodes, terms, nseq, seqP;
    /* ---- tree (public state: committed chips, folded, all-in, acted since the last raise) */
    function build(trim) {
      nodes = []; terms = []; nseq = n; seqP = []; for (var q0 = 0; q0 < n; q0++) seqP.push(q0); // sequence ids 0..n-1 = the entering ranges
      var s0 = { c: [], fold: [], allin: [], acted: [], vol: [], cold: [], seq: [], hist: '', cur: spec.cur, inc: spec.lastInc || 1, level: spec.level, p: (spec.me + n - 1) % n };
      pl.forEach(function (x, k) { s0.c.push(x.c); s0.fold.push(false); s0.allin.push(x.S - x.c < 1e-6); s0.acted.push(!!x.acted); s0.vol.push(!!x.vol); s0.cold.push(!!x.cold); s0.seq.push(k); });
      return rec(s0, trim);
    }
    function next(s) {
      for (var k = 1; k <= n; k++) { var q = (s.p + k) % n; if (s.fold[q] || s.allin[q]) continue; if (!s.acted[q] || s.c[q] < s.cur - 1e-6) return q; }
      return -1;
    }
    function potIf(s, p, call) { var t = spec.dead + call; for (var k = 0; k < n; k++) t += s.c[k]; return t; }
    function rec(s, trim) {
      var liveN = 0, q; for (q = 0; q < n; q++) if (!s.fold[q]) liveN++;
      var p = liveN > 1 ? next(s) : -1;
      if (p < 0) return term(s);
      var other = 0; for (q = 0; q < n; q++) if (q !== p && !s.fold[q] && !s.allin[q]) other = Math.max(other, pl[q].S);
      if (!other) other = s.cur;
      var eff = Math.min(pl[p].S, other), toCall = Math.min(s.cur, pl[p].S) - s.c[p], root = nodes.length === 0, acts = [];
      // alone against all-in players: nothing to raise for
      var canAct = 0; for (q = 0; q < n; q++) if (q !== p && !s.fold[q] && !s.allin[q]) canAct++;
      if (toCall > 1e-6) acts.push({ t: 'f' });
      var noC = spec.noLimp && s.level === 0 && toCall > 1e-6;
      var nm = 0; for (q = 0; q < n; q++) if (q !== p && !s.fold[q] && s.c[q] >= s.cur - 1e-6) nm++;
      var allinCall = s.cur >= eff - 1e-6, behind = !s.vol[p] && !root;
      // cold calls behind: only the big blind (or anyone facing a single small bet); re-raised pots: only players already in
      if (!noC && (root || s.vol[p] || (nm <= 2 && (allinCall || (s.level <= 1 && (pl[p].bb || !trim)))))) acts.push({ t: 'c', to: Math.min(s.cur, pl[p].S) });
      if (canAct > 0 && s.cur < eff - 1e-6) {
        var to = 0;
        if (root && spec.raiseTo) to = spec.raiseTo;
        else if (SZ[s.hist]) to = SZ[s.hist];
        else if (s.level === 0) to = 3.5 + (nm - 1);
        else if (s.level === 1) to = (pl[p].blind ? 3.7 : 3.0) * s.cur + (nm - 1) * s.cur;
        else if (s.level === 2) to = 2.2 * s.cur;
        else if (s.level === 3 && n === 2) to = 2.1 * s.cur;
        if (to > 0) to = Math.max(to, s.cur + s.inc);
        var allowR = to > 0 && to < 0.42 * eff && !(trim && behind);
        if (allowR) acts.push({ t: 'r', to: to });
        // spec.jamX [over limps, over a raise]: an all-in only up to that many pots (the pot after a call) while a normal raise is possible
        var jx = spec.jamX && s.level < 2 && allowR ? spec.jamX[s.level] : 0, far = jx > 0 && eff - s.cur > jx * (jx > 0 ? potIf(s, p, toCall) : 1);
        if ((eff <= 60 && !far) || (s.level >= 2 && !(s.level === 3 && allowR && eff > 80)) || !allowR) acts.push({ t: 'a', to: eff });
      }
      var nd = { p: p, acts: acts, kids: [], sq: [], seq: s.seq[p], reg: null, sum: null, sig: null, hist: s.hist };
      nodes.push(nd);
      if (nodes.length > 4000) return nd;
      acts.forEach(function (a) {
        var m = { c: s.c.slice(), fold: s.fold.slice(), allin: s.allin.slice(), acted: s.acted.slice(), vol: s.vol.slice(), cold: s.cold.slice(), seq: s.seq.slice(), cur: s.cur, inc: s.inc, level: s.level, p: p, hist: s.hist + a.t };
        var id = nseq++; seqP.push(p); nd.sq.push(id); m.seq[p] = id; m.acted[p] = true;
        if (a.t === 'f') m.fold[p] = true;
        else if (a.t === 'c') { m.cold[p] = s.cold[p] || (s.level > 0 && !s.vol[p] && !pl[p].bb); m.c[p] = a.to === undefined ? s.c[p] : Math.max(s.c[p], a.to); m.vol[p] = true; }
        else { m.inc = Math.max(s.inc, a.to - s.cur); m.cold[p] = false; m.c[p] = a.to; m.cur = a.to; m.level++; m.vol[p] = true; for (var z = 0; z < n; z++) if (z !== p) m.acted[z] = false; }
        if (m.c[p] >= pl[p].S - 1e-6) m.allin[p] = true;
        nd.kids.push(rec(m, trim));
      });
      return nd;
    }
    function term(s) {
      var q, live = [], c = s.c.slice(), dead = spec.dead;
      for (q = 0; q < n; q++) if (!s.fold[q]) live.push(q);
      var T = { term: true, id: terms.length, live: live, fold: s.fold.slice(), seq: s.seq.slice(), pots: [], d: 0, pos: null };
      // an uncalled excess goes back to the bettor
      var top = live[0]; live.forEach(function (x) { if (c[x] > c[top]) top = x; });
      var sec = 0; for (q = 0; q < n; q++) if (q !== top) sec = Math.max(sec, c[q]);
      if (c[top] > sec) c[top] = sec;
      T.c = c;
      if (live.length === 1) { T.win = dead; for (q = 0; q < n; q++) T.win += c[q]; terms.push(T); return T; }
      var lv = live.map(function (x) { return c[x]; }).sort(function (a, b) { return a - b; }).filter(function (x, k, a) { return k === 0 || x > a[k - 1] + 1e-6; }), prev = 0, tot = dead;
      lv.forEach(function (x, k) {
        var amt = k === 0 ? dead : 0, el = [];
        for (var q2 = 0; q2 < n; q2++) amt += Math.max(0, Math.min(c[q2], k === lv.length - 1 ? 1e9 : x) - prev);
        live.forEach(function (y) { if (c[y] >= x - 1e-6) el.push(y); });
        T.pots.push({ amt: amt, el: el }); prev = x;
      });
      for (q = 0; q < n; q++) tot += c[q];
      var rem = live.filter(function (x) { return pl[x].S - c[x] > 1e-6; }).map(function (x) { return pl[x].S - c[x]; }).sort(function (a, b) { return b - a; });
      if (rem.length >= 2) { // a flop with chips behind: the realisation model on the players who can still bet
        T.d = Math.round(20 * Math.min(1, rem[1] / tot / SPRD)) / 20;
        var last = -1; live.forEach(function (x) { if (pl[x].S - c[x] > 1e-6 && (last < 0 || pl[x].pos > pl[last].pos)) last = x; });
        T.last = last; T.pos = []; live.forEach(function (x) { T.pos[x] = pl[x].S - c[x] <= 1e-6 ? 1 : x === last ? 1 + IPB * T.d : (1 - OOP * T.d) * (live.length > 2 ? MO : 1); }); if (CL) live.forEach(function (x) { if (s.cold[x] && T.pos[x] !== 1) T.pos[x] *= 1 - (pl[x].blind ? CB : CL) * T.d; });
      }
      terms.push(T); return T;
    }
    var root = build(false);
    if (nodes.length > MAXN) root = build(true);
    if (nodes.length > 4000) return NONE;
    /* ---- ranges, strategies */
    var act = [], W0 = [];
    for (i = 0; i < n; i++) {
      var w = new Float64Array(169), t = 0, ix = [];
      for (c = 0; c < 169; c++) { w[c] = C.CLASS_COMBOS[c] * (pl[i].w ? pl[i].w[c] : 1); t += w[c]; }
      if (!(t > 0)) return NONE;
      for (c = 0; c < 169; c++) { w[c] /= t; if (w[c] > 1e-6 || i === spec.me) ix.push(c); }
      W0.push(w); act.push(ix);
    }
    nodes.forEach(function (nd) { var A = nd.acts.length; nd.reg = new Float64Array(169 * A); nd.sum = new Float64Array(169 * A); nd.sig = new Float64Array(169 * A).fill(1 / A); });
    var rowsOf = [], foldOf = new Array(nseq);
    for (i = 0; i < n; i++) { var un = new Uint8Array(169); for (j = 0; j < n; j++) if (j !== i) act[j].forEach(function (x) { un[x] = 1; }); rowsOf.push([]); for (c = 0; c < 169; c++) if (un[c]) rowsOf[i].push(c); }
    nodes.forEach(function (nd) { if (nd.acts[0].t === 'f') foldOf[nd.sq[0]] = nd; });
    var V = new Array(nseq), A0 = new Array(nseq), A1 = new Array(nseq), GV = new Array(nseq);
    for (i = 0; i < n; i++) V[i] = W0[i];
    function spread(who) { // class vectors of every sequence of one player (parents are created before their children)
      nodes.forEach(function (nd) {
        if (nd.p !== who) return;
        var A = nd.acts.length, v = V[nd.seq];
        for (var a = 0; a < A; a++) { var id = nd.sq[a], o = V[id] || (V[id] = new Float64Array(169)); for (var k = 0; k < 169; k++) o[k] = v[k] * nd.sig[k * A + a]; A0[id] = A1[id] = GV[id] = null; }
      });
    }
    var JX = new Int32Array(169), VX = new Float64Array(169);
    function mul(M, v, jx, rows) { // only the classes the range still holds, only the rows somebody else can hold
      var o = new Float64Array(169), m = 0, k, q, s, R1 = rows.length;
      for (k = 0; k < jx.length; k++) if (v[jx[k]] > 1e-9) { JX[m] = jx[k]; VX[m++] = v[jx[k]]; }
      for (q = 0; q < R1; q++) { var r = rows[q], b = r * 169; s = 0; for (k = 0; k < m; k++) s += M[b + JX[k]] * VX[k]; o[r] = s; }
      return o;
    }
    function mass(id) {
      if (A0[id]) return A0[id];
      var F = foldOf[id];
      if (F) { // a fold: what is left of the parent's mass after the other actions
        var o = Float64Array.from(mass(F.seq)); for (var a = 1; a < F.sq.length; a++) { var z = mass(F.sq[a]); for (var k = 0; k < 169; k++) o[k] -= z[k]; }
        for (k = 0; k < 169; k++) if (o[k] < 0) o[k] = 0;
        return A0[id] = o;
      }
      return A0[id] = mul(CR, V[id], act[seqP[id]], rowsOf[seqP[id]]);
    }
    function emass(id) { return A1[id] || (A1[id] = mul(CM, V[id], act[seqP[id]], rowsOf[seqP[id]])); }
    function smass(id, T, a, b) { var g = GV[id] || (GV[id] = {}), k = T.d + '|' + T.pos[a] + '|' + T.pos[b] + (a === T.last ? 'i' : 'o'); return g[k] || (g[k] = mul(shareMat(T.d, T.pos[a], T.pos[b], a === T.last ? KI : KA, b === T.last ? KI : KA, HS, HV), V[id], act[seqP[id]], rowsOf[seqP[id]])); }
    function lg(x) { x = x < 0.005 ? 0.005 : x > 0.995 ? 0.995 : x; return Math.log(x / (1 - x)); }
    var EB = {};
    function eqBar(T, a, b) { // mean equity of player a's range vs b's
      var ia = T.seq[a], ib = T.seq[b], k = ia + '|' + ib; if (EB[k] !== undefined) return EB[k];
      var va = V[ia], m0 = mass(ib), m1 = emass(ib), x = 0, y = 0; for (var q = 0; q < 169; q++) { x += va[q] * m1[q]; y += va[q] * m0[q]; }
      return EB[k] = y > 1e-12 ? x / y : 0.5;
    }
    function value(T, me) {
      var o = new Float64Array(169), q, k, x, ix = act[me], m = ix.length, cost = T.c[me];
      var ms = new Float64Array(169).fill(1), opp = [];
      for (q = 0; q < n; q++) { if (q === me) continue; if (!T.fold[q] && !T.fold[me]) opp.push(q); if (T.live.length === 2 && !T.fold[q] && !T.fold[me]) continue; var mq = mass(T.seq[q]); for (k = 0; k < m; k++) ms[ix[k]] *= mq[ix[k]]; }
      if (T.fold[me]) { for (k = 0; k < m; k++) o[ix[k]] = -cost * ms[ix[k]]; return o; }
      if (T.win !== undefined) { for (k = 0; k < m; k++) o[ix[k]] = (T.win - cost) * ms[ix[k]]; return o; }
      if (T.live.length === 2) {
        q = opp[0]; var id = T.seq[q], a0 = mass(id), sh = T.d > 0 ? smass(id, T, me, q) : emass(id), pot = 0, solo = 0; T.pots.forEach(function (z) { if (z.el.length > 1) pot += z.amt; else if (z.el[0] === me) solo += z.amt; });
        for (k = 0; k < m; k++) { x = ix[k]; o[x] = ms[x] * (pot * sh[x] + (solo - cost) * a0[x]); }
        return o;
      }
      for (k = 0; k < m; k++) o[ix[k]] = -cost;
      T.pots.forEach(function (pt) {
        if (pt.el.indexOf(me) < 0) return;
        var ot = pt.el.filter(function (y) { return y !== me; }), K = ot.length + 1, r, z;
        if (K === 1) { for (k = 0; k < m; k++) o[ix[k]] += pt.amt; return; }
        var cross = ot.map(function (y) { var s = 0; ot.forEach(function (u) { if (u !== y) s += lg(eqBar(T, y, u)); }); return s; });
        for (k = 0; k < m; k++) {
          x = ix[k]; var mine = 0, tot = 0, ls = [];
          for (r = 0; r < K - 1; r++) { var i2 = T.seq[ot[r]], b0 = mass(i2)[x], e = b0 > 1e-12 ? emass(i2)[x] / b0 : 0.5, l = lg(e); mine += l; ls.push(Math.exp((cross[r] - l) / (K - 1) * 0.9)); }
          mine = Math.exp(mine / (K - 1) * 0.9); tot = mine; for (r = 0; r < K - 1; r++) tot += ls[r];
          var sm = mwShare(mine / tot, K, spec.mwS, (spec.mwT === undefined ? 0.12 : spec.mwT) + MD * T.d), sc = (1 - sm) / Math.max(1e-9, 1 - mine / tot);
          if (T.d > 0) { // realisation, against the average holding of the others
            var y0 = sm * T.pos[me] * Math.max(0.3, 1 + T.d * (MK * (me === T.last ? KI : KA) * (sm - 1 / K) + HS * MH * HV[x])), yt = y0;
            for (r = 0; r < K - 1; r++) { z = sc * ls[r] / tot; yt += z * T.pos[ot[r]] * Math.max(0.3, 1 + T.d * MK * (ot[r] === T.last ? KI : KA) * (z - 1 / K)); }
            sm = y0 / yt;
          }
          o[x] += pt.amt * sm;
        }
      });
      for (k = 0; k < m; k++) o[ix[k]] *= ms[ix[k]];
      return o;
    }
    // spec.full (charts): a class that never takes the line to a node still gets its answer there (its regrets are valid), not an even split
    var it = 0, evRoot = null, EPS = spec.full ? 1e-3 : 0;
    function walk(nd, me, upd) {
      if (nd.term) return value(nd, me);
      for (var v = [], b = 0; b < nd.acts.length; b++) v.push(walk(nd.kids[b], me, upd));
      return combine(nd, me, upd, v);
    }
    function combine(nd, me, upd, v) { // values of a node's actions -> its value (and the regrets of its player)
      var A = nd.acts.length, ix = act[me], m = ix.length, o = new Float64Array(169), a, k, x;
      if (nd.p !== me) { for (a = 0; a < A; a++) for (k = 0; k < m; k++) o[ix[k]] += v[a][ix[k]]; return o; }
      for (k = 0; k < m; k++) { x = ix[k]; var s = 0; for (a = 0; a < A; a++) s += nd.sig[x * A + a] * v[a][x]; o[x] = s; if (upd) for (a = 0; a < A; a++) { var r = nd.reg[x * A + a] + v[a][x] - s; nd.reg[x * A + a] = r > 0 ? r : 0; } }
      if (nd === root) evRoot = v;
      return o;
    }
    for (i = 0; i < n; i++) spread(i);
    var IT = spec.iters || Math.max(40, Math.min(120, Math.round(6000 / (terms.length + 20)))), hasN = []; for (i = 0; i < n; i++) hasN.push(nodes.some(function (nd) { return nd.p === i; }));
    var part = [];
    function update(i) { // one iteration of one player, a root action per call; true when it is complete
      if (!hasN[i]) return true;
      if (!part.length) EB = {};
      if (part.length < root.acts.length) { part.push(walk(root.kids[part.length], i, true)); return false; }
      combine(root, i, true, part); part = [];
      nodes.forEach(function (nd) {
        if (nd.p !== i) return;
        var A = nd.acts.length, ix = act[i], v = V[nd.seq];
        for (var k = 0; k < ix.length; k++) {
          var x = ix[k], t = 0, a; for (a = 0; a < A; a++) t += nd.reg[x * A + a];
          for (a = 0; a < A; a++) nd.sig[x * A + a] = t > 0 ? nd.reg[x * A + a] / t : 1 / A;
        }
      });
      spread(i); // new sequence vectors, then the average (own reach x iteration number)
      nodes.forEach(function (nd) { if (nd.p !== i) return; var A = nd.acts.length, v = V[nd.seq], root0 = nd === root; for (var x = 0; x < 169; x++) { var w = it * (root0 ? 1 : v[x] + EPS * W0[i][x]); if (w > 0) for (var a = 0; a < A; a++) nd.sum[x * A + a] += w * nd.sig[x * A + a]; } });
      return true;
    }
    function average() { nodes.forEach(function (nd) { var A = nd.acts.length; for (var x = 0; x < 169; x++) { var t = 0, a; for (a = 0; a < A; a++) t += nd.sum[x * A + a]; for (a = 0; a < A; a++) nd.sig[x * A + a] = t > 0 ? nd.sum[x * A + a] / t : 1 / A; } }); for (var q = 0; q < n; q++) spread(q); EB = {}; }
    function finish() {
    average(); walk(root, spec.me, false);
    var A = root.acts.length, ev = new Float64Array(169 * A), base = -pl[spec.me].c, M0 = new Float64Array(169).fill(1);
    for (i = 0; i < n; i++) if (i !== spec.me) { var mm = mass(i); for (c = 0; c < 169; c++) M0[c] *= mm[c]; }
    for (c = 0; c < 169; c++) for (j = 0; j < A; j++) ev[c * A + j] = M0[c] > 1e-12 ? evRoot[j][c] / M0[c] - base : 0;
    return { acts: root.acts, pr: root.sig, ev: ev, nodes: nodes.length, terms: terms.length, iters: IT, tree: spec.full ? nodes : null, V: spec.full ? V : null };
    }
    it = 1; var up = 0, J = { res: null, done: false, step: function (ms) {
      for (var t0 = Date.now(); !J.done;) {
        if (it > IT) { J.res = finish(); J.done = true; break; }
        if (update(up) && ++up === n) { up = 0; it++; }
        if (Date.now() - t0 >= ms) break;
      }
      return J.done;
    } };
    return J;
  }
  var NONE = { res: null, done: true, step: function () { return true; } }; // no solution (tree too big, an empty range)
  /* research tool (sim/bench/post/flopval.js): (w = the other player's class weights, out of position?) -> every class's share of a heads-up pot with spr = stack / pot */
  function lineShare(m, spr) {
    if (!CR) init();
    var d = Math.round(20 * Math.min(1, spr / m.sprd)) / 20;
    return function (w, oop) { var M = shareMat(d, oop ? 1 - m.oop * d : 1 + m.ip * d, oop ? 1 + m.ip * d : 1 - m.oop * d, oop ? m.kappa : m.kip, oop ? m.kip : m.kappa, m.hf, m.hv), o = new Float64Array(169); for (var a = 0; a < 169; a++) { var x = 0, y = 0; for (var b = 0; b < 169; b++) { x += M[a * 169 + b] * w[b]; y += CR[a * 169 + b] * w[b]; } o[a] = y > 0 ? x / y : 0; } return o; };
  }
  P.PreSolver = { solve: solve, job: job, model: model, playability: playability, mwShare: mwShare, lineShare: lineShare };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
