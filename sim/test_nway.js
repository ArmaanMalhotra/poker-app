/* Overnight ov-multi: n-player solver with side pots (Solver.SolverN). jsc sim/test_nway.js
   1. with equal stacks and 3 players it plays the same game as Solver3 with check-down leaves: values near zero-sum,
      local best-response gain falls with iterations
   2. side pots: every showdown's pot layers add up to the pot; exact payoffs with single-combo ranges on the river
      (short all-in with the best hand wins only the main pot; the side pot goes to the best of the others)
   3. 4 and 5 players on the flop: zero-sum, convergence, tree size and time per iteration
   4. spec.nway through Solver3 / solve3 returns a SolverN; the street's actions replay to tree.cur */
['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/ai/preflop_data.js', 'js/ai/ranges.js', 'js/ai/solver.js'].forEach(function (f) { load(f); });
var P = globalThis.Poker, C = P.Cards, S = P.Solver, rng = new P.RNG(5), fails = 0;
function ok(c, m) { if (!c) { fails++; print('FAIL ' + m); } }
function cards(s) { return s.split(' ').map(C.parseCard); }
function randRange(p) { var w = new Float32Array(1326); for (var k = 0; k < 1326; k++) w[k] = rng.next() < (p || 0.4) ? rng.next() : 0; return w; }
function one(s) { var w = new Float32Array(1326), c = cards(s); w[C.comboIndex(c[0], c[1])] = 1; return w; }
function eachNode(n, f) { f(n); if (n.kids) n.kids.forEach(function (k) { eachNode(k, f); }); }

/* 1. three players, equal stacks */
(function () {
  var R = [randRange(0.25), randRange(0.25), randRange(0.25)];
  [cards('As 8c 3d 9h 2s'), cards('As 8c 3d')].forEach(function (board) {
    var sv = new S.SolverN({ board: board, pot: 300, contrib: [100, 100, 100], stacks: [900, 900, 900], toAct: 0, ranges: R, maxHands: 90, flopRunouts: 20, rng: new P.RNG(3) });
    var e = [];
    [10, 60, 200].forEach(function (it) { sv.run(it - sv.t, 0); e.push(sv.gains().reduce(function (a, b) { return a + b; }, 0)); });
    var s3 = new S.Solver3({ board: board, pot: 300, bets: [0, 0, 0], stacks: [900, 900, 900], toAct: 0, ranges: R, maxHands: 90, leaf: 'eq', flopRunouts: 20, rng: new P.RNG(3) });
    print('N=3 ' + board.length + ' cards nodes ' + sv.tree.nodes + ' (Solver3 ' + s3.tree.nodes + ') ' + sv.ms + 'ms local-BR gain % pot ' + e.map(function (x) { return (100 * x).toFixed(2); }).join(' / ') + ' zero-sum err ' + sv.zeroSumErr().toExponential(1));
    ok(sv.tree.nodes === s3.tree.nodes, 'N=3 equal stacks: same tree size as Solver3');
    ok(e[2] < e[0], 'N=3 local BR gain falls');
    ok(sv.zeroSumErr() < 0.02, 'N=3 near zero-sum');
  });
})();

/* 2. side pots */
(function () {
  var board = cards('Ah Kd 7c 4s 2h');
  // contributions before the river: 0 and 1 put in 400 each, 2 is all-in for 150; 3 folded earlier after 100 (dead)
  var spec = { board: board, pot: 400 + 400 + 150 + 100, contrib: [400, 400, 150], dead: [100], stacks: [600, 600, 0], toAct: 0, maxHands: 0, flopRunouts: 1, rng: new P.RNG(1) };
  // layers add up to the pot at every showdown
  spec.ranges = [randRange(0.3), randRange(0.3), randRange(0.3)];
  var sv = new S.SolverN(spec), bad = 0, ns = 0;
  eachNode(sv.tree.root, function (n) {
    if (n.t !== 's') return; ns++;
    var T = n.pc + n.b[0] + n.b[1] + n.b[2], tot = 0; n.live.forEach(function (l) { tot += l.amt; });
    if (Math.abs(tot - T) > 1e-9) bad++;
  });
  ok(ns > 0 && bad === 0, 'pot layers add up to the pot (' + ns + ' showdowns, ' + bad + ' bad)');
  ok(sv.tree.root.p === 0 && sv.tree.root.acts.every(function (a) { return a.kind !== 'fold'; }), 'all-in player skipped, root is player 0');
  // exact payoffs: 2 (short, all-in) holds the nuts, 0 second best, 1 worst; check-check showdown
  var cases = [{ h: ['Kh Ks', '3c 3d', 'Ad Ac'] }, { h: ['Ad Ac', '3c 3d', 'Kh Ks'] }];
  cases.forEach(function (cs, ci) {
    var sp = {}; for (var k in spec) sp[k] = spec[k];
    sp.ranges = cs.h.map(one);
    var s2 = new S.SolverN(sp), R = s2.H.map(function (x) { return x.w; });
    var cc = s2.tree.root.kids[0]; // 0 checks
    ok(s2.tree.root.acts[0].kind === 'check', 'root first action is check');
    var sd = cc.kids[0]; // 1 checks -> showdown
    ok(sd.t === 's', 'check-check reaches a showdown');
    var v = [0, 1, 2].map(function (i) { return s2.terminal(sd, i, R)[0]; });
    // main pot = 150 x 3 + 100 dead = 550 (dead 100 <= 150 level), side pot = 250 x 2 = 500; total 1050
    if (ci === 0) { ok(Math.abs(v[2] - 550) < 1e-6, 'short all-in with the nuts wins the main pot only (' + v[2] + ')'); ok(Math.abs(v[0] - 500) < 1e-6, 'second best wins the side pot (' + v[0] + ')'); ok(Math.abs(v[1]) < 1e-6, 'worst wins nothing (' + v[1] + ')'); }
    else { ok(Math.abs(v[0] - 1050) < 1e-6, 'best hand among the deep players wins both pots (' + v[0] + ')'); ok(Math.abs(v[2]) < 1e-6, 'short all-in loses (' + v[2] + ')'); }
    // 0 bets, 1 folds -> showdown 0 vs 2 for the main pot, 0 gets the side pot uncontested
    var bet = s2.tree.root.kids[1], fold = bet.kids[0];
    ok(bet.acts[0].kind === 'fold' && fold.t === 's', 'bet-fold with an all-in player left ends in a showdown');
    var vb = [0, 2].map(function (i) { return s2.terminal(fold, i, R)[0]; }), b0 = bet.b[0];
    if (ci === 0) ok(Math.abs(vb[1] - 550) < 1e-6 && Math.abs(vb[0] - (500 + b0 - b0)) < 1e-6, 'bet-fold: main pot to the short nuts, side pot (+ own bet back) to the bettor (' + vb.join(',') + ')');
  });
})();

/* 3. four and five players on the flop */
[4, 5].forEach(function (N) {
  var board = cards('Qs 9h 4d'), R = [], st = [], ct = [];
  for (var k = 0; k < N; k++) { R.push(randRange(0.2)); st.push(k === 1 ? 0 : 800); ct.push(k === 1 ? 300 : 300); }
  var sv = new S.SolverN({ board: board, pot: 300 * N, contrib: ct, stacks: st, toAct: 0, ranges: R, maxHands: 60, resid: 8, flopRunouts: 10, rng: new P.RNG(4), maxRaises: N >= 5 ? 1 : 2 });
  var e = [], t0 = Date.now();
  sv.run(5, 0); var ms5 = Date.now() - t0;
  [5, 40, 120].forEach(function (it) { sv.run(it - sv.t, 0); e.push(sv.gains().reduce(function (a, b) { return a + b; }, 0)); });
  print('N=' + N + ' (one all-in) flop nodes ' + sv.tree.nodes + ' showdowns ' + sv.tree.counts.s + ' ms/iter ' + (ms5 / 5).toFixed(1) + ' local-BR gain % pot ' + e.map(function (x) { return (100 * x).toFixed(2); }).join(' / ') + ' zero-sum err ' + sv.zeroSumErr().toExponential(1));
  ok(e[2] < e[0], 'N=' + N + ' local BR gain falls');
  ok(sv.zeroSumErr() < 0.08, 'N=' + N + ' near zero-sum (card removal between opponents is ignored)');
});

/* 4. through Solver3 / solve3, with a replayed path */
(function () {
  var board = cards('Jc 8d 3h'), R = [randRange(0.2), randRange(0.2), randRange(0.2), randRange(0.2)];
  var spec = { nway: true, board: board, pot: 800, contrib: [200, 200, 200, 200], stacks: [800, 800, 800, 800], toAct: 0, ranges: R, maxHands: 50, flopRunouts: 8, rng: new P.RNG(2), iters: 10,
    path: [{ kind: 'check' }, { kind: 'raise', to: 265 }, { kind: 'call', to: 265 }], must: [-1, -1, -1, -1] };
  var sv = S.solve3(spec);
  ok(sv.nway === true, 'solve3 with spec.nway gives a SolverN');
  ok(sv.tree.cur && sv.tree.cur.p === 3, 'path replays to player 3 (' + (sv.tree.cur && sv.tree.cur.p) + ')');
  ok(sv.t === 10, 'solve3 ran the iterations');
  var combo = sv.H[3].combo[0], pr = sv.curProbs(combo);
  ok(pr && Math.abs(pr.reduce(function (a, b) { return a + b; }, 0) - 1) < 1e-6, 'curProbs is a distribution');
})();
print(fails ? fails + ' FAILURES' : 'ALL OK');
