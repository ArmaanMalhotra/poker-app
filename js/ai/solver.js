/* Real-time heads-up postflop subgame solver (used by the Elite tier, js/ai/elite.js).

   Vectorised Discounted CFR (Brown & Sandholm 2019, alpha 1.5 / beta 0 / gamma 2) over both players' whole
   ranges at once, the way commercial solvers and Libratus/Pluribus-style real-time search work:
   - the subgame starts at the *actual* decision point (real pot, real bet sizes), so an opponent's odd sizing
     never has to be "translated"; later nodes use an abstract set of bet sizes and are re-solved when reached;
   - showdowns are evaluated for all hand pairs in O(n) per board with the sorted-rank sweep (card removal
     handled with per-card running sums);
   - river spots are solved exactly; on the flop and turn the current street is solved and the end of the
     street is valued by equity over the remaining run-outs (all 44-46 rivers on the turn, a stratified sample
     of turn+river cards on the flop), i.e. a depth-limited search;
   - an all-in is valued by equity over the remaining run-outs.
   Players: 0 = out of position (acts first on the street), 1 = in position.

   solve(spec) -> { actions:[{kind,to}], strat(handIndexOrCombo) -> probs[], rootProbs(comboIdx), ev, iters, ms, ... }
   spec = { board:[cards], pot, bets:[b0,b1], stacks:[s0,s1], toAct:0|1, lastRaise, raises, checked,
            ranges:[Float32Array(1326), Float32Array(1326)], must:[combo0, combo1] (always kept), iters, maxHands,
            resid (residual buckets for the tail beyond maxHands, see buildHands), iterCap (deterministic stop),
            sizes:{bet:[...], raise:[...]}, flopRunouts, rng } */
(function (P) {
  'use strict';
  var C = P.Cards, E = P.Eval, NC = C.NCOMBO, CA = C.COMBO_A, CB = C.COMBO_B;

  var SIZES = { // pot fractions per street; all-in is always added when stacks allow
    1: { bet: [0.33, 0.75], raise: [3.0] },
    2: { bet: [0.5, 1.0], raise: [3.0] },
    3: { bet: [0.33, 0.75, 1.5], raise: [3.0] }
  };
  var MAX_RAISES = 3;     // bets+raises per street before only call/fold/all-in remain
  var ROUND = 5;

  /* ------------------------------------------------------------------ hand lists
     When the range has more combos than maxHands, the heaviest (maxHands - resid) are kept as themselves and the
     rest (the low-weight tail: floor, bluffs, unlikely holdings) is not dropped: it is cut into `resid` buckets of
     equal mass by board strength (str = Equity.comboStrengths), and each bucket is played by one representative
     combo (its heaviest member) carrying the whole bucket's weight. So the solved root range keeps 100% of the
     belief mass at bucket resolution; card removal of a bucket is approximated by its representative's cards.
     H.map[k] = the solved hand that plays combo k (itself, or its bucket's representative; -1 = not in the range).
     H.pos[k] = the hand that is literally combo k (-1 if k is not itself in the list). */
  function buildHands(range, dead, must, maxHands, resid, str) {
    var idx = [], k, i;
    for (k = 0; k < NC; k++) {
      if (dead[CA[k]] || dead[CB[k]]) continue;
      var w = range ? range[k] : 1;
      if (w > 1e-6 || k === must) idx.push(k);
    }
    var groups = null; // [{rep, mass, members}]
    if (maxHands && idx.length > maxHands) {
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

  /* ------------------------------------------------------------------ run-outs (boards completed to 5 cards) */
  function buildRunouts(board, H0, H1, nFlopSamples, rng) {
    var dead = new Uint8Array(52), i, outs = [];
    board.forEach(function (c) { dead[c] = 1; });
    var deck = []; for (i = 0; i < 52; i++) if (!dead[i]) deck.push(i);
    var boards = [];
    if (board.length === 5) boards.push([]);
    else if (board.length === 4) deck.forEach(function (c) { boards.push([c]); });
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
      extra.forEach(function (c) { ex[c] = 1; });
      for (var e = 0; e < 5; e++) buf[e] = cards[e];
      var ro = { cards: cards, p: [] };
      [H0, H1].forEach(function (H) {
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
    // number of run-outs each hand can see (for averaging)
    var cnt = [new Float64Array(H0.n), new Float64Array(H1.n)];
    outs.forEach(function (ro) { for (var q = 0; q < 2; q++) { var hh = ro.p[q].h; for (var j = 0; j < hh.length; j++) cnt[q][hh[j]]++; } });
    return { list: outs, cnt: cnt };
  }

  /* ------------------------------------------------------------------ tree */
  function rnd(x) { return Math.round(x / ROUND) * ROUND; }
  /* node: {t:'a'|'f'|'s', p, acts:[{kind,to}], kids, b:[..], s:[..]} ; 'f' = fold (w = winner), 's' = street over */
  function buildTree(spec) {
    var street = spec.board.length === 3 ? 1 : spec.board.length === 4 ? 2 : 3;
    var sz = spec.sizes || SIZES[street], potCommon = spec.pot - spec.bets[0] - spec.bets[1];
    var bb = spec.bb || 50, nodes = 0;
    function mk(p, b, s, lastRaise, raises, checked, isRoot) {
      nodes++;
      var node = { t: 'a', p: p, b: b, s: s, acts: [], kids: [] }, o = 1 - p;
      var cur = Math.max(b[0], b[1]), toCall = cur - b[p], pot = potCommon + b[0] + b[1];
      var myMax = b[p] + s[p];                                  // most I can have in front of me
      var oppMax = b[o] + s[o];
      var capTo = Math.min(myMax, Math.max(oppMax, cur));       // no point betting more than the opponent can match
      var canRaise = s[p] > toCall && s[o] > 0 && raises < (isRoot ? 9 : MAX_RAISES) + 1 && !(isRoot && spec.noRaise);
      function add(kind, to, child) { node.acts.push({ kind: kind, to: to }); node.kids.push(child); }
      if (toCall > 0) {
        add('fold', 0, { t: 'f', w: o, b: b, s: s });
        var callAmt = Math.min(toCall, s[p]), nb = b.slice(), ns = s.slice();
        nb[p] += callAmt; ns[p] -= callAmt;
        add('call', nb[p], { t: 's', b: nb, s: ns });
      } else {
        if (checked) add('check', b[p], { t: 's', b: b, s: s });
        else add('check', b[p], mk(o, b, s, lastRaise, raises, true, false));
      }
      if (canRaise) {
        var tos = [], minTo = cur === 0 ? Math.max(bb, ROUND) : cur + Math.max(lastRaise, bb);
        var list = cur === 0 ? sz.bet : sz.raise;
        if (raises < MAX_RAISES || isRoot) list.forEach(function (f) {
          var to = cur === 0 ? rnd(f * pot) : rnd(f * cur + (isRoot && spec.rootRaiseExtra ? 0 : 0));
          to = Math.max(to, minTo);
          if (to >= 0.67 * capTo) to = capTo;                   // big relative to the stack: just shove
          tos.push(to);
        });
        tos.push(capTo);
        if (spec.extraTo && isRoot) spec.extraTo.forEach(function (t) { if (t > cur && t <= capTo) tos.push(t); });
        var seen = {};
        tos.forEach(function (to) {
          to = Math.min(to, capTo);
          if (to <= cur || seen[to]) return; seen[to] = 1;
          if (to < minTo && to < capTo) return;
          var nb2 = b.slice(), ns2 = s.slice(), add2 = to - b[p];
          nb2[p] = to; ns2[p] -= add2;
          var nl = Math.max(lastRaise, to - cur);
          add(to >= myMax ? 'allin' : (cur === 0 ? 'bet' : 'raise'), to, mk(o, nb2, ns2, nl, raises + 1, false, false));
        });
      }
      return node;
    }
    var root = mk(spec.toAct, spec.bets.slice(), spec.stacks.slice(), spec.lastRaise || 0, spec.raises || 0, !!spec.checked, true);
    return { root: root, potCommon: potCommon, nodes: nodes, street: street };
  }

  /* ------------------------------------------------------------------ the solver */
  function Solver(spec) {
    var dead = new Uint8Array(52);
    spec.board.forEach(function (c) { dead[c] = 1; });
    var must = spec.must || [-1, -1];
    var str = spec.resid ? P.Equity.comboStrengths(spec.board).str : null;
    this.H = [buildHands(spec.ranges[0], dead, must[0], spec.maxHands, spec.resid, str), buildHands(spec.ranges[1], dead, must[1], spec.maxHands, spec.resid, str)];
    var H = this.H;
    this.same = [new Int16Array(H[0].n), new Int16Array(H[1].n)];
    for (var q = 0; q < 2; q++) for (var h = 0; h < H[q].n; h++) this.same[q][h] = H[1 - q].pos[H[q].combo[h]];
    this.tree = buildTree(spec);
    this.potCommon = this.tree.potCommon;
    this.s0 = spec.stacks.slice();
    this.ro = buildRunouts(spec.board, H[0], H[1], spec.flopRunouts || 49, spec.rng);
    this.t = 0;
    this.spec = spec;
    // optional exploit lock: the modelled opponent folds more (shift > 0) or less (< 0) than equilibrium when
    // facing a bet, mostly with its weaker hands (restricted-Nash-response style mixing, Johanson et al. 2008)
    if (spec.lock && spec.lock.shift) {
      var lp = spec.lock.player, Hl = H[lp], made = P.Equity.comboStrengths(spec.board).made, weak = new Float64Array(Hl.n);
      for (var hl = 0; hl < Hl.n; hl++) weak[hl] = Math.max(0, Math.min(1, 1.25 - 1.25 * made[Hl.combo[hl]]));
      this.lock = { p: lp, shift: Math.max(-0.6, Math.min(0.6, spec.lock.shift)), weak: weak };
    }
    var self = this;
    (function alloc(node) {
      if (node.t !== 'a') return;
      var n = H[node.p].n, A = node.acts.length;
      node.reg = new Float32Array(n * A); node.sum = new Float32Array(n * A);
      node.kids.forEach(alloc);
    })(this.tree.root);
  }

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
  Solver.prototype.share = function (i, r) {
    var Hi = this.H[i], Ho = this.H[1 - i], n = Hi.n, list = this.ro.list, sm = this.same[i];
    var win = new Float64Array(n), mass = new Float64Array(n), Sc = new Float64Array(52), wbuf = new Float64Array(n);
    for (var k = 0; k < list.length; k++) {
      var A = list[k].p[i], B = list[k].p[1 - i], ah = A.h, ar = A.r, bh = B.h, br = B.r;
      Sc.fill(0);
      var S = 0, j = 0, na = ah.length, nb = bh.length, g = 0, q, h, o, x;
      while (g < na) {
        var R = ar[g], g2 = g + 1;
        while (g2 < na && ar[g2] === R) g2++;
        while (j < nb && br[j] < R) { o = bh[j]; x = r[o]; if (x !== 0) { S += x; Sc[Ho.c1[o]] += x; Sc[Ho.c2[o]] += x; } j++; }
        for (q = g; q < g2; q++) { h = ah[q]; wbuf[h] = S - Sc[Hi.c1[h]] - Sc[Hi.c2[h]]; }
        if (j < nb && br[j] === R) {
          while (j < nb && br[j] === R) { o = bh[j]; x = r[o]; if (x !== 0) { S += x; Sc[Ho.c1[o]] += x; Sc[Ho.c2[o]] += x; } j++; }
          for (q = g; q < g2; q++) {
            h = ah[q];
            var le = S - Sc[Hi.c1[h]] - Sc[Hi.c2[h]] + (sm[h] >= 0 ? r[sm[h]] : 0);
            wbuf[h] += 0.5 * (le - wbuf[h]);
          }
        }
        g = g2;
      }
      while (j < nb) { o = bh[j]; x = r[o]; if (x !== 0) { S += x; Sc[Ho.c1[o]] += x; Sc[Ho.c2[o]] += x; } j++; }
      // S, Sc now hold the run-out's total valid opponent mass
      for (q = 0; q < na; q++) {
        h = ah[q];
        win[h] += wbuf[h];
        mass[h] += S - Sc[Hi.c1[h]] - Sc[Hi.c2[h]] + (sm[h] >= 0 ? r[sm[h]] : 0);
      }
    }
    for (var h4 = 0; h4 < n; h4++) win[h4] = mass[h4] > 0 ? win[h4] / mass[h4] : 0.5;
    return win; // equity in [0,1]
  };

  /* terminal values for traverser i (chips relative to the subgame root, weighted by compatible opponent reach) */
  Solver.prototype.terminal = function (node, i, r) {
    var T = this.potCommon + node.b[0] + node.b[1], base = node.s[i] - this.s0[i];
    var cm = this.compat(i, r), n = cm.length, out = new Float64Array(n), h;
    if (node.t === 'f') {
      var v = base + (node.w === i ? T : 0);
      for (h = 0; h < n; h++) out[h] = v * cm[h];
      return out;
    }
    var eq = this.share(i, r);
    for (h = 0; h < n; h++) out[h] = cm[h] * (base + T * eq[h]);
    return out;
  };

  Solver.prototype.strategy = function (node, avg) {
    var n = this.H[node.p].n, A = node.acts.length, src = avg ? node.sum : node.reg, st = new Float64Array(n * A);
    for (var h = 0; h < n; h++) {
      var tot = 0, a, x;
      for (a = 0; a < A; a++) { x = src[h * A + a]; if (x > 0) tot += x; }
      for (a = 0; a < A; a++) { x = src[h * A + a]; st[h * A + a] = tot > 0 ? (x > 0 ? x / tot : 0) : 1 / A; }
    }
    return st;
  };

  /* apply the exploit lock to an opponent strategy at a node where it faces a bet (fold is action 0) */
  Solver.prototype.locked = function (node, st) {
    var L = this.lock;
    if (!L || node.p !== L.p || node.acts[0].kind !== 'fold') return st;
    var n = this.H[node.p].n, A = node.acts.length, out = new Float64Array(st.length);
    for (var h = 0; h < n; h++) {
      var f = st[h * A], sh = L.shift * L.weak[h], nf = sh > 0 ? f + sh * (1 - f) : f * (1 + sh);
      var rest = 1 - f, scale = rest > 1e-9 ? (1 - nf) / rest : 0;
      out[h * A] = nf;
      for (var a = 1; a < A; a++) out[h * A + a] = rest > 1e-9 ? st[h * A + a] * scale : (1 - nf) / (A - 1);
    }
    return out;
  };

  Solver.prototype.cfr = function (node, i, rI, rO) {
    if (node.t !== 'a') return this.terminal(node, i, rO);
    var p = node.p, A = node.acts.length, n = this.H[p].n, st = this.strategy(node, false), a, h;
    if (p !== i && this.lock) st = this.locked(node, st);
    if (p === i) {
      var vals = [], v = new Float64Array(n);
      for (a = 0; a < A; a++) {
        var ri = new Float64Array(n);
        for (h = 0; h < n; h++) ri[h] = rI[h] * st[h * A + a];
        vals.push(this.cfr(node.kids[a], i, ri, rO));
      }
      for (h = 0; h < n; h++) { var s = 0; for (a = 0; a < A; a++) s += st[h * A + a] * vals[a][h]; v[h] = s; }
      // discounted CFR: positive regrets * t^1.5/(t^1.5+1), negative * 0.5, strategy sum * (t/(t+1))^2
      var t = this.t, pd = Math.pow(t, 1.5) / (Math.pow(t, 1.5) + 1), sd = Math.pow(t / (t + 1), 2);
      var reg = node.reg, sum = node.sum;
      for (h = 0; h < n; h++) for (a = 0; a < A; a++) {
        var k = h * A + a, rg = reg[k];
        reg[k] = (rg > 0 ? rg * pd : rg * 0.5) + vals[a][h] - v[h];
        sum[k] = sum[k] * sd + rI[h] * st[k];
      }
      return v;
    }
    var out = null;
    for (a = 0; a < A; a++) {
      var ro = new Float64Array(n), any = false;
      for (h = 0; h < n; h++) { ro[h] = rO[h] * st[h * A + a]; if (ro[h] > 0) any = true; }
      if (!any) continue;
      var c = this.cfr(node.kids[a], i, rI, ro);
      if (!out) out = c; else for (h = 0; h < c.length; h++) out[h] += c[h];
    }
    return out || new Float64Array(this.H[i].n);
  };

  Solver.prototype.run = function (iters, msBudget) {
    var t0 = Date.now(), H = this.H;
    for (var it = 0; it < iters; it++) {
      this.t++;
      for (var i = 0; i < 2; i++) this.cfr(this.tree.root, i, H[i].w, H[1 - i].w);
      if (msBudget && it >= 8 && Date.now() - t0 > msBudget) { it++; break; }
    }
    this.ms = Date.now() - t0;
    return this;
  };

  /* best-response value for player i against the other's average strategy (for testing / exploitability) */
  Solver.prototype.br = function (node, i, rO) {
    if (node.t !== 'a') return this.terminal(node, i, rO);
    var A = node.acts.length, a, h, n;
    if (node.p === i) {
      var best = null;
      for (a = 0; a < A; a++) { var v = this.br(node.kids[a], i, rO); if (!best) best = v; else for (h = 0; h < v.length; h++) if (v[h] > best[h]) best[h] = v[h]; }
      return best;
    }
    var st = this.locked(node, this.strategy(node, true)), out = null; n = this.H[node.p].n;
    for (a = 0; a < A; a++) {
      var ro = new Float64Array(n);
      for (h = 0; h < n; h++) ro[h] = rO[h] * st[h * A + a];
      var c = this.br(node.kids[a], i, ro);
      if (!out) out = c; else for (h = 0; h < c.length; h++) out[h] += c[h];
    }
    return out;
  };
  /* value of the average-strategy profile for player i */
  Solver.prototype.val = function (node, i, rI, rO) {
    if (node.t !== 'a') { var tv = this.terminal(node, i, rO), s = 0; for (var q = 0; q < tv.length; q++) s += rI[q] * tv[q]; return s; }
    var A = node.acts.length, st = this.strategy(node, true), n = this.H[node.p].n, tot = 0, a, h;
    for (a = 0; a < A; a++) {
      var r2 = new Float64Array(n);
      for (h = 0; h < n; h++) r2[h] = (node.p === i ? rI : rO)[h] * st[h * A + a];
      tot += node.p === i ? this.val(node.kids[a], i, r2, rO) : this.val(node.kids[a], i, rI, r2);
    }
    return tot;
  };
  /* exploitability as a fraction of the pot at the root */
  Solver.prototype.exploitability = function () {
    var H = this.H, R = this.tree.root, tot = 0, mass = 0;
    for (var i = 0; i < 2; i++) {
      var b = this.br(R, i, H[1 - i].w);
      for (var h = 0; h < H[i].n; h++) tot += H[i].w[h] * b[h];
    }
    var cm = this.compat(0, H[1].w);
    for (var h0 = 0; h0 < H[0].n; h0++) mass += H[0].w[h0] * cm[h0];
    var pot = this.potCommon + this.spec.bets[0] + this.spec.bets[1];
    return (tot / mass - pot) / 2 / pot;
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
    var rO = this.H[1 - i].w, cm = this.compat(i, rO), out = [];
    for (var a = 0; a < R.acts.length; a++) {
      var v = this.br(R.kids[a], i, rO); // br below the root approximates our own continuation (we re-solve later anyway)
      out.push(cm[h] > 0 ? v[h] / cm[h] : 0);
    }
    return out;
  };

  function solve(spec) {
    var D = P.EliteDiag, t0 = D ? Date.now() : 0;  // dev-only diagnostics hook (off by default; reads the clock only)
    var s = new Solver(spec);
    var t1 = D ? Date.now() : 0;
    s.run(spec.iters || 200, spec.msBudget);
    if (D && D.onSolve) D.onSolve(s, spec, { buildMs: t1 - t0, runMs: s.ms, kind: D.kind || '?' });
    return s;
  }

  P.Solver = { solve: solve, Solver: Solver, SIZES: SIZES, buildTree: buildTree };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
