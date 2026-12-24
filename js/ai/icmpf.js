/* Tournament preflop solver (v3-icm; used by js/ai/elite.js, CONFIG.icm.pf). research/v3/icm.md.

   The offline preflop charts (js/ai/elite_preflop.js, js/ai/pf/) assume equal stacks and chip EV. In a tournament neither
   holds: stacks differ from the first pot on, the last seats can be 3bb short, and a chip lost costs more prize money than
   a chip won earns. This module solves the preflop game of the hand that is actually being played:
     - the real stacks, blinds, big-blind ante and seats still in the tournament (public information only);
     - terminal values are prize equity: Malmuth-Harville ICM of the stacks after the hand, exact, for EVERY player,
       including the ones who folded and gain when two others clash (opts.prizes null = chip EV, for tests);
     - tree: first in fold / raise / jam (small blind also limps), against a raise fold / call / re-raise / jam, against a jam
       fold / call; at most 3 players see a showdown. Exact side pots; short players call all-in for less;
     - a flop seen with chips behind is priced as in sim/solve_preflop.js (equity x realisation: position, hand type, SPR);
     - vectorised simultaneous discounted CFR over the 169 classes, with card removal between hands (class-pair compatible
       combos). A fixed number of iterations, no clock and no randomness: every seat computes the same public equilibrium.
   When the real action leaves the tree (another raise size, a limp) the rest of the hand is solved again from that point with
   the ranges reached so far. Values are in chips-equivalents: each player's prize equity divided by the prize money one
   chip is worth to him at the start of the hand, so thresholds in chips or big blinds keep their meaning. */
(function (P) {
  'use strict';
  var C = P.Cards, R = P.Ranges, NCL = 169;
  var CFG = {
    iters: 90, subIters: 60,       // CFR iterations of the whole-hand solve / of a re-solve from an off-tree action
    raiseCap: 0.42,                // no non-all-in raise beyond this share of the effective stack (as the offline solver)
    kappa: 1.15, sprd: 3.5, oop: 0.12, mw: 0.92, // equity realisation, as sim/solve_preflop.js
    sizeTol: 0.12,                 // a real raise within this relative distance of the tree's size uses the tree
    cacheN: 24
  };

  /* ------------------------------------------------------------------ class matrices (column-major: X[d * 169 + c] = value for
     class c against class d, times the share of d's combos that c leaves available, normalised so uniform ranges sum to 1) */
  var X = null;
  function hf(c) {
    var hi = C.CLASS_HI[c], lo = C.CLASS_LO[c], gap = hi - lo, f = 1;
    if (C.CLASS_PAIR[c]) return 1.03;
    if (C.CLASS_SUITED[c]) f += 0.05;
    f += gap === 1 ? 0.03 : gap === 2 ? 0.018 : gap === 3 ? 0.008 : 0;
    if (!C.CLASS_SUITED[c] && gap >= 4 && hi < 11) f -= 0.05;
    if (hi >= 10 && lo >= 9) f += 0.02;
    return f;
  }
  function matrices() {
    if (X) return X;
    var M = R.M, B = new Float64Array(NCL * NCL), E = new Float64Array(NCL * NCL), FI = new Float64Array(NCL * NCL), FO = new Float64Array(NCL * NCL);
    var HF = new Float64Array(NCL), c, d, k, rep = [], norm = 1326 / 1225;
    for (c = 0; c < NCL; c++) HF[c] = hf(c);
    for (k = 0; k < C.NCOMBO; k++) { c = C.COMBO_CLASS[k]; if (rep[c] === undefined) rep[c] = k; }
    for (c = 0; c < NCL; c++) {
      var a = C.COMBO_A[rep[c]], b = C.COMBO_B[rep[c]], cnt = new Float64Array(NCL);
      for (k = 0; k < C.NCOMBO; k++) { var x = C.COMBO_A[k], y = C.COMBO_B[k]; if (x !== a && x !== b && y !== a && y !== b) cnt[C.COMBO_CLASS[k]]++; }
      for (d = 0; d < NCL; d++) B[d * NCL + c] = cnt[d] / C.CLASS_COMBOS[d] * norm;
    }
    var K = CFG.kappa;
    function share(e, i, j, pi, pj) { var ri = pi * Math.max(0.3, 1 + K * (e - 0.5) + HF[i] - 1), rj = pj * Math.max(0.3, 1 + K * (0.5 - e) + HF[j] - 1); return e * ri / (e * ri + (1 - e) * rj + 1e-12); }
    for (d = 0; d < NCL; d++) for (c = 0; c < NCL; c++) {
      var q = d * NCL + c, e = M[c * NCL + d], w = B[q];
      E[q] = e * w;
      FI[q] = share(e, c, d, 1.07, 1 - CFG.oop) * w;
      FO[q] = share(e, c, d, 1 - CFG.oop, 1.07) * w;
    }
    var U = new Float64Array(NCL); for (c = 0; c < NCL; c++) U[c] = C.CLASS_COMBOS[c] / 1326;
    var B3 = new Float64Array(NCL); for (c = 0; c < NCL; c++) B3[c] = Math.sqrt(R.EQ1[c] * R.EQ3[c]) * 1.02;
    X = { B: B, E: E, FI: FI, FO: FO, HF: HF, U: U, B3: B3 };
    return X;
  }
  var IDX = new Int32Array(NCL + 4);
  function mul(A, v, out) { // out = A v, four columns at a time, empty classes skipped
    var n = 0, d, c, k;
    for (d = 0; d < NCL; d++) if (v[d] >= 1e-9) IDX[n++] = d;
    out.fill(0);
    for (k = 0; k + 3 < n; k += 4) {
      var o0 = IDX[k] * NCL, o1 = IDX[k + 1] * NCL, o2 = IDX[k + 2] * NCL, o3 = IDX[k + 3] * NCL, w0 = v[IDX[k]], w1 = v[IDX[k + 1]], w2 = v[IDX[k + 2]], w3 = v[IDX[k + 3]];
      for (c = 0; c < NCL; c++) out[c] += w0 * A[o0 + c] + w1 * A[o1 + c] + w2 * A[o2 + c] + w3 * A[o3 + c];
    }
    for (; k < n; k++) { var o = IDX[k] * NCL, w = v[IDX[k]]; for (c = 0; c < NCL; c++) out[c] += w * A[o + c]; }
    return out;
  }
  /* out = B v (mass of the classes compatible with a hand of class c) by rank sums: a card of rank x removes 1/4 of an unpaired
     class with an x and 1/2 of the pair xx; `corr` puts back what the class itself loses twice */
  var QR = new Float64Array(13), NORM = 1326 / 1225;
  function compat(v, out) {
    var T = 0, c, w, hi = C.CLASS_HI, lo = C.CLASS_LO, pr = C.CLASS_PAIR, su = C.CLASS_SUITED;
    QR.fill(0);
    for (c = 0; c < NCL; c++) { w = v[c]; if (w === 0) continue; T += w; if (pr[c]) QR[hi[c]] += 0.5 * w; else { QR[hi[c]] += 0.25 * w; QR[lo[c]] += 0.25 * w; } }
    for (c = 0; c < NCL; c++) out[c] = NORM * Math.max(0, T - QR[hi[c]] - QR[lo[c]] + v[c] * (pr[c] ? 1 / 6 : su[c] ? 0.25 : 1 / 12));
    return out;
  }
  /* a player's reach: v = combo share x strategy so far, m its mass; b / e / fi / fo = lazily computed products with the
     matrices (compatible mass, all-in equity, flop share in / out of position) */
  function Reach() { this.v = new Float64Array(NCL); this.m = 0; this.k = 0; this.B = null; this.Ev = null; this.I = null; this.O = null; }
  Reach.prototype.set = function () { var m = 0, v = this.v; for (var c = 0; c < NCL; c++) m += v[c]; this.m = m; this.k = 0; };
  Reach.prototype.b = function () { if (!(this.k & 1)) { compat(this.v, this.B || (this.B = new Float64Array(NCL))); this.k |= 1; } return this.B; };
  Reach.prototype.e = function () { if (!(this.k & 2)) { mul(X.E, this.v, this.Ev || (this.Ev = new Float64Array(NCL))); this.k |= 2; } return this.Ev; };
  Reach.prototype.fi = function () { if (!(this.k & 4)) { mul(X.FI, this.v, this.I || (this.I = new Float64Array(NCL))); this.k |= 4; } return this.I; };
  Reach.prototype.fo = function () { if (!(this.k & 8)) { mul(X.FO, this.v, this.O || (this.O = new Float64Array(NCL))); this.k |= 8; } return this.O; };
  function fullReach() { matrices(); var r = new Reach(); r.v.set(X.U); r.set(); return r; }

  /* ------------------------------------------------------------------ prize equity */
  /* prize equity of every seat for the stacks after a hand; players at 0 take the next places, the bigger starting stack
     first (engine rule) */
  function equity(fin, start, prizes) {
    if (!prizes) return fin.slice();
    var n = fin.length, eq = P.Tourney.icmEquity(fin, prizes), out = [], i, alive = 0;
    for (i = 0; i < n; i++) if (fin[i] > 0) alive++; else out.push(i);
    out.sort(function (a, b) { return start[b] - start[a]; });
    out.forEach(function (q, k) { eq[q] = prizes[alive + k] || 0; });
    return eq;
  }
  /* chips after a showdown: tot = chips each player put in as bets, dead = antes, live = seats in it, ord = best hand first */
  function settle(start, paid, tot, dead, live, ord) {
    var fin = start.map(function (s, q) { return s - paid[q]; }), lv = live.map(function (q) { return tot[q]; }).sort(function (a, b) { return a - b; }), prev = 0, first = true, last = -1;
    for (var l = 0; l < lv.length; l++) {
      if (lv[l] <= prev && !(first && l === 0)) continue;
      var amt = 0, q; for (q = 0; q < tot.length; q++) amt += Math.max(0, Math.min(tot[q], lv[l]) - Math.min(tot[q], prev));
      if (first) { amt += dead; first = false; }
      for (q = 0; q < ord.length; q++) if (tot[ord[q]] >= lv[l]) break;
      fin[ord[q]] += amt; prev = lv[l]; last = ord[q];
    }
    for (q = 0, amt = 0; q < tot.length; q++) amt += Math.max(0, tot[q] - prev); // folded chips above the largest live bet
    if (amt > 0 && last >= 0) fin[last] += amt;
    return fin;
  }

  /* ------------------------------------------------------------------ tree
     G (game): { n, start[], ante[] (dead chips paid), post[] (postflop order), sb (index or -1), bb: chips, prizes, unit[] }.
     State: c bets, fold, allin, acted, vol, cur, level, jam (last raise all-in), limps, p (last actor). Seats 0..n-1 in preflop order. */
  function clone(s) { return { c: s.c.slice(), fold: s.fold.slice(), allin: s.allin.slice(), acted: s.acted.slice(), vol: s.vol.slice(), cur: s.cur, level: s.level, jam: s.jam, p: s.p }; }
  function cap(G, q) { return G.start[q] - G.ante[q]; }
  function covers(G, s, i) { for (var j = 0; j < G.n; j++) { if (j === i || s.fold[j]) continue; if (!s.allin[j] || s.c[j] > s.c[i]) return false; } return true; }
  function next(G, s) {
    for (var k = 1; k <= G.n; k++) {
      var q = (s.p + k) % G.n;
      if (s.fold[q] || s.allin[q]) continue;
      if (s.c[q] < s.cur && covers(G, s, q)) continue;
      if (!s.acted[q] || s.c[q] < s.cur) return q;
    }
    return -1;
  }
  function apply(G, s, p, t, to) {
    var n = clone(s), full = cap(G, p); n.p = p;
    if (t === 'f') { n.fold[p] = 1; n.acted[p] = 1; return n; }
    if (t === 'c') { n.c[p] = Math.min(full, Math.max(s.c[p], s.cur)); n.acted[p] = 1; if (s.level > 0 || p !== G.n - 1) n.vol[p] = 1; if (n.c[p] >= full) n.allin[p] = 1; return n; }
    to = Math.min(full, t === 'a' ? full : to);
    n.c[p] = to; n.cur = Math.max(s.cur, to); n.level++; n.vol[p] = 1;
    for (var q = 0; q < G.n; q++) n.acted[q] = 0;
    n.acted[p] = 1; n.jam = to >= full; if (n.jam) n.allin[p] = 1;
    return n;
  }
  function effOf(G, s, p) { var mx = 0; for (var q = 0; q < G.n; q++) if (q !== p && !s.fold[q]) mx = Math.max(mx, cap(G, q)); return Math.min(cap(G, p), mx); }
  function roleOf(G, s, p) {
    if (s.jam) return 'vj';
    if (s.level === 0) return p === G.n - 1 ? 'bl' : p === G.sb ? 'sf' : 'fi';
    if (s.level === 1) return s.vol[p] ? 'li' : p === G.n - 1 ? 'bo' : 'vo';
    return s.level === 2 ? 'v3' : 'v4';
  }
  function actionsAt(G, s, p) {
    var acts = [], bb = G.bb, full = cap(G, p), eff = effOf(G, s, p), S = eff / bb, q, others = 0, nm = 0, limp = 0;
    for (q = 0; q < G.n; q++) if (q !== p && !s.fold[q]) {
      if (!s.allin[q] && cap(G, q) > s.cur) others++;
      if (s.allin[q] || (s.vol[q] && s.c[q] >= s.cur)) nm++;
      if (s.level === 0 && s.vol[q]) limp++;
    }
    if (G.jamOnly) return s.level === 0 ? (p === G.n - 1 ? [{ t: 'c', to: s.cur }] : [{ t: 'f', to: 0 }, { t: 'a', to: full }]) : nm <= 1 ? [{ t: 'f', to: 0 }, { t: 'c', to: s.cur }] : [{ t: 'f', to: 0 }]; // (tests: push/fold, one caller)
    var facing = s.c[p] < s.cur, canRaise = full > s.cur && others > 0, isBB = p === G.n - 1, isSB = p === G.sb;
    if (facing) acts.push({ t: 'f', to: 0 });
    if (s.level === 0) { if (!facing || isSB || isBB || full <= s.cur) acts.push({ t: 'c', to: s.cur }); }
    else if (s.jam || full <= s.cur ? nm <= 2 : s.level === 1 ? nm <= 1 || (isBB && nm <= 2) || s.vol[p] : s.vol[p] && nm <= 2) acts.push({ t: 'c', to: s.cur });
    if (canRaise) {
      var to = 0;
      if (s.level === 0) to = (isBB ? (S <= 15 ? 3 : 3.5) : isSB ? (G.n === 2 ? 2.2 : S <= 15 ? 2.5 : 3) : G.open) * bb + limp * bb;
      else if (s.level === 1) to = (p < G.n - 2 ? 3.0 : 3.7) * s.cur + Math.max(0, nm - 1) * s.cur;
      else if (s.level === 2) to = 2.2 * s.cur;
      to = Math.round(to / 5) * 5;
      if (!s.jam && to > 0 && to < CFG.raiseCap * eff) acts.push({ t: 'r', to: to });
      acts.push({ t: 'a', to: full });
    }
    return acts;
  }
  function norm(G, eq) { return G.unit ? eq.map(function (v, q) { return (v - G.ref[q]) * G.unit[q]; }) : eq.map(function (v, q) { return v - G.start[q]; }); }
  function build(G, s, nodes) {
    var q, live = [];
    for (q = 0; q < G.n; q++) if (!s.fold[q]) live.push(q);
    var paid = s.c.map(function (c, i) { return c + G.ante[i]; }), dead = 0; G.ante.forEach(function (a) { dead += a; });
    function U(ord) { return norm(G, equity(settle(G.start, paid, s.c, dead, live, ord), G.start, G.prizes)); }
    if (live.length === 1) return { T: 'w', live: live, u: U(live) };
    var p = next(G, s);
    if (p < 0) {
      var T = { T: 's', live: live, d: 0, ip: -1 }, withChips = 0, anyAll = false, pot = dead, behind = Infinity;
      for (q = 0; q < G.n; q++) pot += s.c[q];
      live.forEach(function (x) { if (s.allin[x]) anyAll = true; else { withChips++; behind = Math.min(behind, cap(G, x) - s.c[x]); } });
      if (!anyAll || withChips >= 2) { T.d = Math.min(1, behind / pot / CFG.sprd); live.forEach(function (x) { if (T.ip < 0 || G.post[x] > G.post[T.ip]) T.ip = x; }); }
      if (live.length === 2) T.u = [U([live[0], live[1]]), U([live[1], live[0]])];
      else if (live.length === 3) { // u[first][second], indices into live
        T.u = [0, 1, 2].map(function (a) { return [0, 1, 2].map(function (b) { return a === b ? null : U([live[a], live[b], live[3 - a - b]]); }); });
      } else T.u = live.map(function (x) { return U([x].concat(live.filter(function (y) { return y !== x; }))); });
      return T;
    }
    var acts = actionsAt(G, s, p), node = { p: p, acts: acts, kids: [], st: s, id: nodes.length, role: roleOf(G, s, p) };
    nodes.push(node);
    if (nodes.length > 6000) throw new Error('icmpf: tree too large');
    acts.forEach(function (a) { node.kids.push(build(G, apply(G, s, p, a.t, a.to), nodes)); });
    return node;
  }

  /* ------------------------------------------------------------------ solve */
  function Tree(G, s, reach) {
    matrices();
    this.G = G; this.nodes = []; this.root = build(G, s, this.nodes); this.t = 0;
    this.R0 = reach; this.F0 = new Float64Array(NCL).fill(1);
    for (var q = 0; q < G.n; q++) if (s.fold[q]) { var b = reach[q].b(); for (var c = 0; c < NCL; c++) this.F0[c] *= b[c]; }
    this.nodes.forEach(function (N) {
      var A = N.acts.length; N.reg = new Float64Array(NCL * A); N.sum = new Float64Array(NCL * A); N.sg = new Float64Array(NCL * A);
      N.re = N.acts.map(function () { return new Reach(); }); N.val = []; N.F = null;
    });
  }
  /* values at a terminal: out[q] = vector (live q) or number (folded q); `only` >= 0: just that player */
  function term(G, T, Rs, F, only) {
    var n = G.n, out = new Array(n), L = T.live, q, c, k, i, v;
    function massBut(b) { var m = 1; for (var x = 0; x < n; x++) if (x !== b && L.indexOf(x) < 0) m *= Rs[x].m; return m; } // folded players other than b
    var buf = T.buf || (T.buf = L.map(function () { return new Float64Array(NCL); }));
    if (T.T === 'w') {
      v = buf[0]; var w = L[0], uw = T.u[w];
      for (c = 0; c < NCL; c++) v[c] = F[c] * uw;
      out[w] = v;
      for (q = 0; q < n; q++) if (q !== w && (only < 0 || only === q)) out[q] = massBut(q) * Rs[w].m * T.u[q];
      return out;
    }
    if (L.length === 2) {
      var pw = 0, m2 = Rs[L[0]].m * Rs[L[1]].m;
      for (k = 0; k < 2; k++) {
        i = L[k]; if (only >= 0 && only !== i && (k === 1 || L.indexOf(only) >= 0)) continue;
        var ro = Rs[L[1 - k]], b = ro.b(), e = ro.e(), d = T.d, f = d > 0 ? (T.ip === i ? ro.fi() : ro.fo()) : null, uW = T.u[k][i], uL = T.u[1 - k][i], g = uW - uL, ri = Rs[i].v;
        v = buf[k];
        for (c = 0; c < NCL; c++) { var sh = f ? (1 - d) * e[c] + d * f[c] : e[c]; v[c] = F[c] * (sh * g + b[c] * uL); if (k === 0) pw += ri[c] * sh; }
        out[i] = v;
      }
      for (q = 0; q < n; q++) if (q !== L[0] && q !== L[1] && (only < 0 || only === q)) out[q] = massBut(q) * (pw * T.u[0][q] + (m2 - pw) * T.u[1][q]);
      return out;
    }
    // three or more: each player's share from its pairwise equities (R.multiwayEq's curve), then realisation
    var K = L.length, sh3 = [], avg = [], tot = 0, HF = X.HF, E1 = R.EQ1, E3 = R.EQ3;
    for (k = 0; k < K; k++) {
      i = L[k]; var s3 = T['s' + k] || (T['s' + k] = new Float64Array(NCL)), acc = 0, rv = Rs[i].v, dd = T.d, pos = T.ip === i ? 1 + 0.07 * dd : (1 - CFG.oop * dd) * CFG.mw, po = 0;
      if (dd > 0) { for (q = 0; q < K; q++) if (q !== k) po += T.ip === L[q] ? 1 + 0.07 * dd : (1 - CFG.oop * dd) * CFG.mw; po /= K - 1; }
      for (c = 0; c < NCL; c++) {
        var ratio = 1;
        for (q = 0; q < K; q++) if (q !== k) { var bq = Rs[L[q]].b()[c]; ratio *= bq > 0 ? Rs[L[q]].e()[c] / bq / E1[c] : 0.5 / E1[c]; }
        var x = Math.max(0.005, Math.min(0.99, (K === 3 ? X.B3[c] : K === 4 ? E3[c] : E3[c] * 0.78) * Math.pow(ratio, 0.8)));
        if (dd > 0) { var ri3 = pos * Math.max(0.3, 1 + dd * (CFG.kappa * (x - 1 / K) + HF[c] - 1)), ro3 = po * Math.max(0.3, 1 + dd * CFG.kappa * ((1 - x) / (K - 1) - 1 / K)); x = x * ri3 / (x * ri3 + (1 - x) * ro3 + 1e-12); }
        s3[c] = x; acc += rv[c] * x;
      }
      sh3.push(s3); avg.push(Rs[i].m > 0 ? acc / Rs[i].m : 1 / K); tot += avg[k];
    }
    var pr = avg.map(function (a) { return a / tot; }), mL = 1; L.forEach(function (x) { mL *= Rs[x].m; });
    var pc = [];
    function pair(a, b) { var k9 = a * K + b; return pc[k9] !== undefined ? pc[k9] : (pc[k9] = pair0(a, b)); }
    function pair0(a, b) { var ra = Rs[L[a]], rb = Rs[L[b]], z = 0, m = 0, eb = rb.e(), bb = rb.b(); for (var y = 0; y < NCL; y++) { z += ra.v[y] * eb[y]; m += ra.v[y] * bb[y]; } return m > 0 ? z / m : 0.5; }
    var uAvg = function (a, who) { // expected value for `who` when live[a] has the best hand
      if (K !== 3) return T.u[a][who];
      var b = a === 0 ? 1 : 0, c2 = 3 - a - b, p = pair(b, c2); return p * T.u[a][b][who] + (1 - p) * T.u[a][c2][who];
    };
    for (k = 0; k < K; k++) {
      i = L[k]; if (only >= 0 && only !== i) continue;
      v = buf[k];
      var uf = uAvg(k, i), oth = [], ow = 0; for (q = 0; q < K; q++) if (q !== k) { oth.push(q); ow += pr[q]; }
      if (K === 3) {
        var j0 = oth[0], j1 = oth[1], w0 = ow > 0 ? pr[j0] / ow : 0.5, b0 = Rs[L[j0]].b(), b1 = Rs[L[j1]].b(), e0 = Rs[L[j0]].e(), e1 = Rs[L[j1]].e();
        var u01 = T.u[j0][k][i], u02 = T.u[j0][j1][i], u10 = T.u[j1][k][i], u12 = T.u[j1][j0][i]; // (first, second) with i second / last
        for (c = 0; c < NCL; c++) {
          var h1 = b1[c] > 0 ? e1[c] / b1[c] : 0.5, h0 = b0[c] > 0 ? e0[c] / b0[c] : 0.5, xs = sh3[k][c];
          v[c] = F[c] * b0[c] * b1[c] * (xs * uf + (1 - xs) * (w0 * (h1 * u01 + (1 - h1) * u02) + (1 - w0) * (h0 * u10 + (1 - h0) * u12)));
        }
      } else {
        var uo = 0; oth.forEach(function (z) { uo += (ow > 0 ? pr[z] / ow : 1 / (K - 1)) * T.u[z][i]; });
        for (c = 0; c < NCL; c++) { var bm = F[c]; oth.forEach(function (z) { bm *= Rs[L[z]].b()[c]; }); v[c] = bm * (sh3[k][c] * uf + (1 - sh3[k][c]) * uo); }
      }
      out[i] = v;
    }
    for (q = 0; q < n; q++) if (L.indexOf(q) < 0 && (only < 0 || only === q)) { var su = 0; for (k = 0; k < K; k++) su += pr[k] * uAvg(k, q); out[q] = massBut(q) * mL * su; }
    return out;
  }
  function regMatch(N) {
    var A = N.acts.length, g = N.reg, s = N.sg;
    for (var c = 0; c < NCL; c++) { var t = 0, a, o = c * A; for (a = 0; a < A; a++) if (g[o + a] > 0) t += g[o + a]; for (a = 0; a < A; a++) s[o + a] = t > 0 ? (g[o + a] > 0 ? g[o + a] / t : 0) : 1 / A; }
    return s;
  }
  function average(N) {
    if (!N.sum) return N.av;
    if (N.av && N.avT === N.tree.t) return N.av;
    var A = N.acts.length, s = N.av || (N.av = new Float64Array(NCL * A)), g = N.sum;
    for (var c = 0; c < NCL; c++) { var t = 0, a, o = c * A; for (a = 0; a < A; a++) t += g[o + a]; for (a = 0; a < A; a++) s[o + a] = t > 1e-12 ? g[o + a] / t : N.sg[o + a]; }
    N.avT = N.tree.t;
    return s;
  }
  var EPS = 1e-7;
  function childState(G, N, a, Rs, F, sg) { // reaches and folded-mass vector after action a
    var A = N.acts.length, p = N.p, r = N.re[a] || (N.re[a] = new Reach()), v = r.v, v0 = Rs[p].v, c;
    for (c = 0; c < NCL; c++) v[c] = v0[c] * sg[c * A + a];
    r.set();
    var R2 = Rs.slice(), F2 = F; R2[p] = r;
    if (N.acts[a].t === 'f') { F2 = N.F || (N.F = new Float64Array(NCL)); var b = r.b(); for (c = 0; c < NCL; c++) F2[c] = F[c] * b[c]; }
    return { R: R2, F: F2 };
  }
  /* true when nobody's decision can matter below: for every player the others get here together with probability < 1e-6 */
  function dead(Rs) { var t = 1, mn = 1e9; for (var q = 0; q < Rs.length; q++) { var m = Rs[q].m; if (m < mn) { t *= mn > 1e8 ? 1 : mn; mn = m; } else t *= m; } return t < 1e-6; }
  /* a folded player's value is a number (his hand no longer matters); before it is compared with his other actions it is spread
     over his classes by the compatible mass of the others, W[c] / mass, so card removal weighs every action alike */
  function foldScale(G, N, Rs, F) {
    var p = N.p, w = N.W || (N.W = new Float64Array(NCL)), m = 1, q, c;
    w.set(F);
    for (q = 0; q < G.n; q++) if (q !== p) { m *= Rs[q].m; if (!N.st.fold[q]) { var b = Rs[q].b(); for (c = 0; c < NCL; c++) w[c] *= b[c]; } }
    if (m > 0) for (c = 0; c < NCL; c++) w[c] /= m; else w.fill(0);
    return w;
  }
  Tree.prototype.walk = function (N, Rs, F) {
    var G = this.G, n = G.n;
    if (N.T) return term(G, N, Rs, F, -1);
    var p = N.p, A = N.acts.length, sg = regMatch(N), a, q, c, kids = [], out = N.val, fd = N.st.fold, skip = N.skip || (N.skip = new Uint8Array(A));
    for (a = 0; a < A; a++) {
      var S = childState(G, N, a, Rs, F, sg);
      // an action no hand takes any more is looked at again only every 4th iteration (regrets kept)
      skip[a] = S.R[p].m < EPS && this.t > 12 && ((this.t + N.id + a) & 3) !== 0 ? 1 : 0;
      if (skip[a]) { kids.push(null); continue; }
      kids.push(dead(S.R) ? null : this.walk(N.kids[a], S.R, S.F));
    }
    var W = N.acts[0].t === 'f' && kids[0] ? foldScale(G, N, Rs, F) : null;
    for (q = 0; q < n; q++) {
      if (q === p) continue;
      if (fd[q]) { var t = 0; for (a = 0; a < A; a++) if (kids[a]) t += kids[a][q]; out[q] = t; continue; }
      var o = out[q] || (out[q] = new Float64Array(NCL)); o.fill(0);
      for (a = 0; a < A; a++) { if (!kids[a]) continue; var x = kids[a][q]; for (c = 0; c < NCL; c++) o[c] += x[c]; }
    }
    var v = out[p] || (out[p] = new Float64Array(NCL)), reg = N.reg, sum = N.sum, rv = Rs[p].v, T = this.t, pd = Math.pow(T, 1.5) / (Math.pow(T, 1.5) + 1), sd = Math.pow(T / (T + 1), 2);
    for (c = 0; c < NCL; c++) {
      var ev = 0, o2 = c * A;
      for (a = 0; a < A; a++) { if (!kids[a]) continue; var kv = kids[a][p]; ev += sg[o2 + a] * (typeof kv === 'number' ? kv * W[c] : kv[c]); }
      v[c] = ev;
      for (a = 0; a < A; a++) {
        if (skip[a]) continue;
        var kv2 = kids[a] ? kids[a][p] : 0, g = reg[o2 + a];
        reg[o2 + a] = (g > 0 ? g * pd : g * 0.5) + (typeof kv2 === 'number' ? (kids[a] ? kv2 * W[c] : 0) : kv2[c]) - ev;
        sum[o2 + a] = sum[o2 + a] * sd + rv[c] * sg[o2 + a];
      }
    }
    return out;
  };
  Tree.prototype.run = function (iters) {
    if (!this.root.T) for (var i = 0; i < iters; i++) { this.t++; this.walk(this.root, this.R0, this.F0); }
    var me = this; this.nodes.forEach(function (N) { N.tree = me; });
    return this;
  };
  Tree.prototype.compact = function () { // keep only the average strategy (a solved hand stays in the cache for its whole duration)
    this.nodes.forEach(function (N) { average(N); N.reg = N.sum = N.sg = N.F = N.W = null; N.val = []; N.re = []; });
    return this;
  };
  /* value vector of player `who` below N when everyone plays strat(N, reach) (default the average strategy); who itself plays
     a best response per class if br, else its own strategy. Weighted by the compatible reach of the others. */
  function evalFor(G, N, Rs, F, who, br, strat) {
    if (N.T) { var r = term(G, N, Rs, F, who)[who]; if (typeof r === 'number') { var f = new Float64Array(NCL); f.fill(r); return f; } return Float64Array.from(r); }
    var A = N.acts.length, p = N.p, sg = strat && !(p === who) ? strat(N, Rs[p]) || average(N) : average(N), out = new Float64Array(NCL), a, c;
    if (p === who && br) out.fill(-1e18);
    for (a = 0; a < A; a++) {
      var S = p === who ? { R: Rs, F: F } : childState(G, N, a, Rs, F, sg);
      if (p === who) { if (N.acts[a].t === 'f') { S = childState(G, N, a, Rs, F, sg); } else { S.R = Rs.slice(); } }
      if (p !== who && S.R[p].m < EPS) continue;
      var v = evalFor(G, N.kids[a], S.R, S.F, who, br, strat);
      if (p === who && N.acts[a].t === 'f') { var Wf = foldScale(G, N, Rs, F); for (c = 0; c < NCL; c++) v[c] *= Wf[c]; }
      for (c = 0; c < NCL; c++) { if (p !== who) out[c] += v[c]; else if (br) { if (v[c] > out[c]) out[c] = v[c]; } else out[c] += sg[c * A + a] * v[c]; }
    }
    return out;
  }
  /* per seat: value of the average profile and of a best response to it, in chips-equivalents per hand (tests, audits) */
  Tree.prototype.exploit = function () {
    var G = this.G, o = [], U = X.U;
    for (var q = 0; q < G.n; q++) {
      var v = evalFor(G, this.root, this.R0, this.F0, q, false), b = evalFor(G, this.root, this.R0, this.F0, q, true), sv = 0, sb = 0;
      for (var c = 0; c < NCL; c++) { sv += U[c] * v[c]; sb += U[c] * b[c]; }
      o.push({ ev: sv, br: sb, gain: sb - sv });
    }
    return o;
  };

  /* ------------------------------------------------------------------ the hand being played */
  function seatOrder(h) { var N = h.p.length, o = [], k, s; for (k = 1; k <= N; k++) { s = (h.bbSeat + k) % N; if (h.p[s].inHand) o.push(s); } return o; }
  /* the preflop game of a hand from public information: { G, s0, order } (order[index] = seat) */
  function gameOf(state, opts) {
    opts = opts || {};
    var h = state.hand, order = seatOrder(h), n = order.length, N = h.p.length, c0 = [], ante = [], allin = [], q;
    for (q = 0; q < n; q++) { c0.push(0); ante.push(0); allin.push(0); }
    h.actions.forEach(function (a) { if (a.street !== 0 || a.seat < 0) return; var i = order.indexOf(a.seat); if (i < 0) return; if (a.type === 'sb' || a.type === 'bb') c0[i] += a.add; else if (a.type === 'ante') ante[i] += a.add; });
    var start = order.map(function (s) { return h.startStacks[s]; }), prizes = opts.chips ? null : state.tour && state.tour.prizes;
    for (q = 0; q < n; q++) if (start[q] - ante[q] - c0[q] <= 0) allin[q] = 1;
    var G = { n: n, start: start, ante: ante, post: order.map(function (s) { return (s - h.btn + N - 1) % N; }), sb: order.indexOf(h.sbSeat), bb: state.bb, prizes: prizes, open: opts.open || 2.1 };
    if (n === 2) prizes = G.prizes = null; // two left: prize equity is linear in chips
    if (prizes) scale(G);
    var z = function () { return order.map(function () { return 0; }); };
    return { G: G, order: order, s0: { c: c0, fold: z(), allin: allin, acted: z(), vol: z(), cur: state.bb, level: 0, jam: false, p: n - 1 } };
  }
  function scale(G) { // prize money -> chips: 1 / (value of a chip at the start of the hand), by a symmetric 1bb trade with the table
    G.ref = equity(G.start, G.start, G.prizes); var tot = G.start.reduce(function (a, b) { return a + b; }, 0);
    G.unit = G.start.map(function (s, q) {
      var x = Math.min(G.bb, 0.5 * s, 0.25 * (tot - s)), up = G.start.map(function (y, i) { return i === q ? y + x : y - x * y / (tot - s); }), dn = G.start.map(function (y, i) { return i === q ? y - x : y + x * y / (tot - s); });
      return 2 * x / Math.max(1e-9, equity(up, G.start, G.prizes)[q] - equity(dn, G.start, G.prizes)[q]);
    });
  }
  var cache = {}, cacheK = [];
  function put(k, v) { if (cache[k] === undefined) { cacheK.push(k); if (cacheK.length > CFG.cacheN) delete cache[cacheK.shift()]; } cache[k] = v; }
  function handKey(gm, opts) { var G = gm.G; return [G.start, G.ante, gm.s0.c, G.post, G.sb, G.bb, G.prizes, G.open, opts && opts.chips ? 1 : 0, CFG.iters, CFG.subIters].join('|'); }
  function solved(key, G, s, Rs, iters, defer) { // the solve cached under key, else made now (or handed out as a job: see job())
    var t = cache[key];
    if (t) return t;
    t = new Tree(G, s, Rs);
    if (defer && !t.root.T) throw { icmJob: { tree: t, key: key, iters: iters } };
    put(key, t.run(iters).compact());
    return t;
  }
  function rootTree(gm, opts) { return solved(handKey(gm, opts), gm.G, gm.s0, gm.order.map(fullReach), CFG.iters, opts && opts.defer); }
  /* follow the hand's preflop actions. Returns { G, order, tree, node, R (reach per index), F, steps: [{i, node, R, a, wr}] } at the
     point after `upto` voluntary actions (default all), or null (outside the model). */
  function at(state, opts, upto) {
    var h = state.hand, gm = gameOf(state, opts), G = gm.G, key = handKey(gm, opts), tree, node, Rs, F, s = gm.s0, steps = [], n = 0;
    try {
      tree = rootTree(gm, opts); node = tree.root; Rs = tree.R0; F = tree.F0;
      for (var k = 0; k < h.actions.length; k++) {
        var a = h.actions[k];
        if (a.street !== 0) break;
        if (a.seat < 0 || a.type === 'sb' || a.type === 'bb' || a.type === 'ante' || a.type === 'return' || a.type === 'deal') continue;
        if (upto !== undefined && n >= upto) break;
        n++;
        var p = gm.order.indexOf(a.seat);
        if (!node || node.T || node.p !== p) return null;
        var t = a.type === 'fold' ? 'f' : a.type === 'call' || a.type === 'check' ? 'c' : a.allIn ? 'a' : 'r', j = -1, x, sg = average(node), A = node.acts.length, near = -1;
        for (x = 0; x < A; x++) { if (node.acts[x].t === t) j = x; if (node.acts[x].t === 'r') near = x; }
        var exact = j >= 0 && (t !== 'r' || Math.abs(node.acts[j].to - a.to) <= CFG.sizeTol * node.acts[j].to), w = new Float64Array(NCL), c;
        if (j >= 0 && (exact || t !== 'r')) for (c = 0; c < NCL; c++) w[c] = sg[c * A + j];
        else if (t === 'r' || t === 'a') { // another size: the tree's raises, sliding to its jams as the size grows
          var jam = -1; for (x = 0; x < A; x++) if (node.acts[x].t === 'a') jam = x;
          var lo = near >= 0 ? node.acts[near].to : s.cur, hi = effOf(G, s, p), f = jam < 0 ? 0 : near < 0 ? 1 : Math.max(0, Math.min(1, (a.to - lo) / Math.max(1, hi - lo)));
          if (jam < 0 && near < 0) return null;
          for (c = 0; c < NCL; c++) w[c] = (near >= 0 ? (1 - f) * sg[c * A + near] : 0) + (jam >= 0 ? f * sg[c * A + jam] : 0);
        } else for (c = 0; c < NCL; c++) { // a limp or cold call the tree has not: playable hands short of the raising range
          var rs = 0; for (x = 0; x < A; x++) if (node.acts[x].t === 'r' || node.acts[x].t === 'a') rs += sg[c * A + x];
          w[c] = Math.max(0, 1 - R.PLAY.pct[c] / 0.75) * (1 - 0.6 * rs);
        }
        var r = new Reach(), tot = 0; for (c = 0; c < NCL; c++) { r.v[c] = Rs[p].v[c] * w[c]; tot += r.v[c]; }
        if (!(tot > 1e-5)) for (c = 0; c < NCL; c++) r.v[c] = Rs[p].v[c] * Math.max(0.001, 1 - R.HU.pct[c] / 0.3); // an action the equilibrium never takes: strong hands
        for (c = 0, tot = 0; c < NCL; c++) tot += r.v[c];
        if (!(tot > 0)) return null;
        for (c = 0; c < NCL; c++) r.v[c] /= tot; // conditional on the action (public): keeps the numbers away from the pruning threshold
        r.set();
        steps.push({ i: p, t: t, j: exact || t !== 'r' ? j : -1, node: node, reach: Rs[p], after: r, s: s });
        s = apply(G, s, p, t, a.to); Rs = Rs.slice(); Rs[p] = r;
        if (t === 'f') { var F2 = new Float64Array(NCL), b = r.b(); for (c = 0; c < NCL; c++) F2[c] = F[c] * b[c]; F = F2; }
        key += '/' + p + t + (t === 'r' ? a.to : '');
        if (j >= 0 && exact) node = node.kids[j];
        else {
          var sub = solved(key, G, s, Rs, CFG.subIters, opts && opts.defer);
          tree = sub; node = sub.root; Rs = sub.R0; F = sub.F0;
        }
      }
    } catch (e) { if (/icmpf/.test(e && e.message)) return null; throw e; }
    return { G: G, order: gm.order, tree: tree, node: node, R: Rs, F: F, steps: steps };
  }
  /* browser (js/ai/compute.js): the next solve this position still needs, to be run in slices; null when everything is cached.
     { step(ms) -> true when finished (and cached) } gives the same result as solving at once */
  function job(state, opts) {
    var o = {}; for (var k in opts) o[k] = opts[k]; o.defer = true;
    try { at(state, o); } catch (e) {
      if (!e || !e.icmJob) throw e;
      var J = e.icmJob;
      return { step: function (ms) { var t0 = Date.now(); while (J.tree.t < J.iters && Date.now() - t0 < ms) J.tree.run(1); if (J.tree.t < J.iters) return false; put(J.key, J.tree.compact()); return true; } };
    }
    return null;
  }
  /* value (chips-equivalents) of each action of the player to act at D = at(...), per class: [action][class], everyone else playing
     strat (default: the equilibrium), the player itself best-responding later on */
  function actionValues(D, strat, Rs, F) {
    var N = D.node, G = D.G, p = N.p, c, q, out = [], w = new Float64Array(NCL).fill(1);
    Rs = Rs || D.R; F = F || D.F;
    for (q = 0; q < G.n; q++) if (q !== p && !N.st.fold[q]) { var b = Rs[q].b(); for (c = 0; c < NCL; c++) w[c] *= b[c]; }
    for (c = 0; c < NCL; c++) w[c] *= F[c];
    for (var a = 0; a < N.acts.length; a++) {
      var S = N.acts[a].t === 'f' ? childState(G, N, a, Rs, F, average(N)) : { R: Rs, F: F }, v;
      if (N.acts[a].t === 'f') { // folding: valued on the player's whole range (a constant), compatible masses ignored as in the solve
        v = new Float64Array(NCL); var one = new Reach(), m = 1; one.v.set(Rs[p].v); one.set(); S.R = Rs.slice(); S.R[p] = one;
        v = evalFor(G, N.kids[a], S.R, S.F, p, true, strat); for (q = 0; q < G.n; q++) if (q !== p) m *= Rs[q].m;
        for (c = 0; c < NCL; c++) v[c] /= m || 1;
      } else { v = evalFor(G, N.kids[a], S.R, S.F, p, true, strat); for (c = 0; c < NCL; c++) v[c] /= w[c] || 1; }
      out.push(v);
    }
    return out;
  }

  P.IcmPf = { CFG: CFG, Tree: Tree, Reach: Reach, gameOf: gameOf, rootTree: rootTree, at: at, job: job, average: average, evalFor: evalFor, actionValues: actionValues, equity: equity, settle: settle, scale: scale, fullReach: fullReach,
    matrices: matrices, compat: compat, mul: mul, clear: function () { cache = {}; cacheK = []; } };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
