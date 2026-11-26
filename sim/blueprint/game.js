/* M1 blueprint: abstract heads-up NLHE game trees as flat typed arrays (research/m1-blueprint-design.md §3).
   load('sim/blueprint/game.js') -> BPGame.full(cfg) | BPGame.fromSolver(solverTree, s0)

   Players: 0 = SB / button (acts first preflop, last postflop), 1 = BB (out of position postflop).
   Node kinds: 0 ACT (player p, street st, kids), 1 FOLD, 2 SHOW (showdown at the river or all-in before it: the whole
   board is dealt by the sampler anyway), 3 NEXT (street change; one kid). Terminal utility of player i:
     u_i = base_i + share_i * T   (fold: share = 1 for the winner; show: 1 / 0.5 / 0 by the 7-card comparison)
   with base_i = -(chips i put in), T = everything in the middle (full game: T = c0 + c1, no dead money).
   Action abstraction (cfg.sizes), mirroring solver.js's rules so blueprint and real-time trees agree:
     postflop bet = round5(f * pot), raise to = round5(f * current bet); a size >= 0.67 x the cap becomes all-in;
     all-in offered preflop always, postflop only when it adds <= jamMax x (pot after calling) (solver.js JAM_MAX); at most maxR bets+raises per street, after which only fold / call.
     preflop: SB opens to open[] x bb (or limps), raise level 1 (vs a limp or an open) to l1[] x current, level 2 to l2[] x current,
     level 3+ all-in only; at most preMaxR raises. */
var BPGame = (function () {
  var DEF = {
    stack: 1000, sb: 25, bb: 50,
    pre: { open: [2.0, 3.0], l1: [3.0], l2: [2.2], maxR: 4 },
    post: { 1: { bet: [0.33, 0.75], raise: [3.0] }, 2: { bet: [0.5, 1.0, 1.75], raise: [3.0] }, 3: { bet: [0.33, 0.75, 1.5], raise: [3.0] } },
    maxR: 3, jamMax: 12 // = solver.js JAM_MAX
  };
  function rnd(x) { return Math.round(x / 5) * 5; }

  function Builder() { this.kind = []; this.p = []; this.st = []; this.kids = []; this.base0 = []; this.base1 = []; this.T = []; this.w = []; this.acts = []; this.line = []; }
  Builder.prototype.add = function (o) {
    var id = this.kind.length;
    this.kind.push(o.kind); this.p.push(o.p || 0); this.st.push(o.st || 0); this.kids.push(o.kids || []);
    this.base0.push(o.base0 || 0); this.base1.push(o.base1 || 0); this.T.push(o.T || 0); this.w.push(o.w === undefined ? -1 : o.w);
    this.acts.push(o.acts || []); this.line.push(o.line || '');
    return id;
  };
  /* flatten: CSR kids, infoset offsets given bucket counts per street nb[st] */
  Builder.prototype.finish = function (nb, meta) {
    var N = this.kind.length, G = { N: N, kind: new Uint8Array(N), p: new Uint8Array(N), st: new Uint8Array(N), ka: new Int32Array(N + 1), base0: new Float64Array(N), base1: new Float64Array(N),
      T: new Float64Array(N), w: new Int8Array(N), off: new Float64Array(N), nA: new Uint8Array(N), acts: this.acts, line: this.line, nb: nb, meta: meta || {} };
    var kl = [], tot = 0, i, nAct = 0;
    for (i = 0; i < N; i++) {
      G.kind[i] = this.kind[i]; G.p[i] = this.p[i]; G.st[i] = this.st[i]; G.base0[i] = this.base0[i]; G.base1[i] = this.base1[i]; G.T[i] = this.T[i]; G.w[i] = this.w[i];
      G.ka[i] = kl.length; this.kids[i].forEach(function (k) { kl.push(k); }); G.nA[i] = this.kids[i].length;
      if (this.kind[i] === 0) { G.off[i] = tot; tot += G.nA[i] * nb[this.st[i]]; nAct++; }
    }
    G.ka[N] = kl.length; G.kid = Int32Array.from(kl); G.size = tot; G.nAct = nAct;
    // terminal-child flags (no pruning into terminals, Pluribus)
    G.termKid = new Uint8Array(kl.length);
    for (i = 0; i < kl.length; i++) G.termKid[i] = (G.kind[kl[i]] === 1 || G.kind[kl[i]] === 2) ? 1 : 0;
    return G;
  };

  /* full heads-up game from the preflop blinds */
  function full(cfg, nb) {
    cfg = cfg || {}; var c = {}, k; for (k in DEF) c[k] = DEF[k]; for (k in cfg) c[k] = cfg[k];
    var B = new Builder(), S = c.stack, BB = c.bb;
    function term(kind, s, w, line) { var c0 = S - s[0], c1 = S - s[1]; return B.add({ kind: kind, base0: -c0, base1: -c1, T: c0 + c1, w: w, line: line }); }
    function endStreet(st, b, s, line) {
      if (st === 3 || s[0] === 0 || s[1] === 0) return term(2, s, -1, line);
      var nxt = mk(st + 1, 1, [0, 0], s, 0, 0, false, false, line + '/');
      var c0 = S - s[0], c1 = S - s[1];
      return B.add({ kind: 3, st: st, kids: [nxt], line: line, base0: -c0, base1: -c1, T: c0 + c1 });
    }
    function mk(st, p, b, s, lastRaise, raises, checked, bbOption, line) {
      var o = 1 - p, cur = Math.max(b[0], b[1]), toCall = cur - b[p], pot0 = (2 * S - s[0] - s[1]); // chips in the middle (incl. bets)
      var myMax = b[p] + s[p], oppMax = b[o] + s[o], capTo = Math.min(myMax, Math.max(oppMax, cur));
      var kids = [], acts = [];
      var maxR = st === 0 ? c.pre.maxR : c.maxR;
      if (toCall > 0) {
        kids.push(term(1, s, o, line + 'f')); acts.push('f');
        var amt = Math.min(toCall, s[p]), nb2 = b.slice(), ns = s.slice(); nb2[p] += amt; ns[p] -= amt;
        // preflop limp: the BB still has its option
        if (st === 0 && raises === 0 && p === 0) kids.push(mk(0, 1, nb2, ns, lastRaise, 0, false, true, line + 'c'));
        else kids.push(endStreet(st, nb2, ns, line + 'c'));
        acts.push('c');
      } else {
        if (checked || bbOption) kids.push(endStreet(st, b, s, line + 'k'));
        else kids.push(mk(st, o, b, s, lastRaise, raises, true, false, line + 'k'));
        acts.push('k');
      }
      var canRaise = s[p] > toCall && s[o] > 0 && raises < maxR + 1;
      if (canRaise) {
        var tos = [], minTo = cur + Math.max(lastRaise, BB), list;
        if (st === 0) {
          list = raises === 0 && !bbOption ? c.pre.open.map(function (f) { return f * BB; }) : raises <= 1 ? c.pre.l1.map(function (f) { return f * cur; }) : raises === 2 ? c.pre.l2.map(function (f) { return f * cur; }) : [];
        } else {
          var sz = c.post[st];
          list = cur === 0 ? sz.bet.map(function (f) { return f * pot0; }) : sz.raise.map(function (f) { return f * cur; });
          minTo = cur === 0 ? BB : minTo;
        }
        if (raises < maxR) list.forEach(function (x) { var to = Math.max(rnd(x), minTo); if (to >= 0.67 * capTo) to = capTo; tos.push(to); });
        if (st === 0 || capTo - cur <= c.jamMax * (pot0 + toCall)) tos.push(capTo); // postflop all-in only at a sensible SPR (solver.js JAM_MAX, M0 fixes)
        var seen = {};
        tos.forEach(function (to) {
          to = Math.min(to, capTo);
          if (to <= cur || seen[to]) return; seen[to] = 1;
          if (to < minTo && to < capTo) return;
          var nb3 = b.slice(), ns3 = s.slice(); ns3[p] -= to - b[p]; nb3[p] = to;
          var tag = (to >= myMax ? 'a' : (cur === 0 && st > 0 ? 'b' : 'r') + to);
          kids.push(mk(st, o, nb3, ns3, Math.max(lastRaise, to - cur), raises + 1, false, false, line + tag)); acts.push(tag);
        });
      }
      return B.add({ kind: 0, p: p, st: st, kids: kids, acts: acts, line: line });
    }
    var root = mk(0, 0, [c.sb, BB], [S - c.sb, S - BB], BB - c.sb, 0, false, false, '');
    var G = B.finish(nb || [169, 50, 50, 50], { cfg: c });
    G.root = root;
    return G;
  }

  /* a solver.js tree (P.Solver.buildTree(spec).root, players 0 = OOP / 1 = IP) for validation on exact subgames;
     buckets = solver hand indices (lossless), so nb = [n, n, n, n] with n = the larger hand count */
  function fromSolver(root, s0, potCommon, nHands) {
    var B = new Builder();
    function rec(node) {
      if (node.t === 'a') { var kids = node.kids.map(rec); return node._g = B.add({ kind: 0, p: node.p, st: 3, kids: kids, acts: node.acts.map(function (a) { return a.kind + a.to; }) }); }
      var pc = node.pc !== undefined ? node.pc : potCommon, T = pc + node.b[0] + node.b[1];
      var o = { base0: node.s[0] - s0[0], base1: node.s[1] - s0[1], T: T };
      if (node.t === 'f') { o.kind = 1; o.w = node.w; } else if (node.t === 's') { o.kind = 2; o.w = -1; } else throw new Error('fromSolver: unsupported node ' + node.t);
      return B.add(o);
    }
    var r = rec(root), G = B.finish([nHands, nHands, nHands, nHands], {});
    G.root = r;
    return G;
  }
  return { DEF: DEF, full: full, fromSolver: fromSolver };
})();
