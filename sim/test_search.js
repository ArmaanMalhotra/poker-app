/* Stage 2.2 search checks: jsc sim/test_search.js
   - k4 continuation leaves: brute-force check of the leaf value kernel, zero-sum, convergence
   - depth (chance nodes): turn+river solve is zero-sum and converges; sampled chance weights are consistent
   - safe re-solving gadget: opt-out values steer the gadget player's entry
   - 3-player solver (Solver3): zero-sum of the factorised values (approximately), convergence of the local best response */
['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/ai/preflop_data.js', 'js/ai/ranges.js', 'js/ai/solver.js'].forEach(function (f) { load(f); });
var P = globalThis.Poker, C = P.Cards, E = P.Eval, S = P.Solver, rng = new P.RNG(11), fails = 0;
function ok(c, m) { if (!c) { fails++; print('FAIL ' + m); } }
function cards(s) { return s.split(' ').map(C.parseCard); }
function randRange(p) { var w = new Float32Array(1326); for (var k = 0; k < 1326; k++) w[k] = rng.next() < (p || 0.4) ? rng.next() : 0; return w; }
function dot(a, b) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }
function zeroSum(sv) {
  var H = sv.H, top = sv.tree.top, v0 = sv.val(top, 0, H[0].w, H[1].w), v1 = sv.val(top, 1, H[1].w, H[0].w);
  var mass = dot(H[0].w, sv.compat(0, H[1].w)), pot = sv.potCommon + sv.spec.bets[0] + sv.spec.bets[1];
  return Math.abs((v0 + v1) / mass - pot) / pot;
}

/* 1. k4 leaf kernel vs brute force (turn board: one leaf after check-check, random leaf strategies) */
[600, 300].forEach(function (STK) {
  var board = cards('Ks 7d 2c 9h');
  var sv = new S.Solver({ board: board, pot: 200, bets: [0, 0], stacks: [STK, STK], toAct: 0, checked: false, ranges: [randRange(0.08), randRange(0.08)], maxHands: 0, iters: 1, leaf: 'k4', sizes: { bet: [], raise: [] }, noRaise: true });
  var leaf = sv.tree.root.kids[0].kids[0]; // check, check
  ok(leaf.t === 'L', 'check-check is a k4 leaf');
  [0, 1].forEach(function (q) { for (var x = 0; x < leaf.lreg[q].length; x++) leaf.lreg[q][x] = rng.next(); for (x = 0; x < leaf.lsum[q].length; x++) leaf.lsum[q][x] = rng.next(); });
  var H = sv.H, i = 0, o = 1, rO = new Float64Array(H[o].n); for (var t = 0; t < rO.length; t++) rO[t] = rng.next();
  var vals = sv.leafVals(leaf, i, rO, false), so = sv.leafStrat(leaf, o, false), T = 200, jam = STK <= 2 * T, B = jam ? STK : Math.min(0.66 * T, STK), maxErr = 0, CL = jam ? 8 : 0; // low SPR: the jam class
  for (var h = 0; h < Math.min(25, H[i].n); h++) for (var j = 0; j < 4; j++) {
    var num = 0, den = 0;
    sv.ro.list.forEach(function (ro, k) {
      var ex = {}; ro.cards.forEach(function (c) { ex[c] = 1; });
      if (ex[H[i].c1[h]] || ex[H[i].c2[h]]) return;
      var my = E.evaluate([H[i].c1[h], H[i].c2[h]].concat(ro.cards), 7), pi = ro.pol[i], po = ro.pol[o];
      var b0 = pi[h * 16 + CL + j], c0 = pi[h * 16 + CL + 4 + j];
      for (var oh = 0; oh < H[o].n; oh++) {
        var a = H[o].c1[oh], bb = H[o].c2[oh];
        if (ex[a] || ex[bb] || a === H[i].c1[h] || a === H[i].c2[h] || bb === H[i].c1[h] || bb === H[i].c2[h]) continue;
        var os = E.evaluate([a, bb].concat(ro.cards), 7), w = my > os ? 1 : my === os ? 0.5 : 0, v = 0;
        for (var jo = 0; jo < 4; jo++) {
          var b1 = po[oh * 16 + CL + jo], c1 = po[oh * 16 + CL + 4 + jo], sj = so[oh * 4 + jo];
          // OOP: check (1-b0): IP checks (1-b1) -> T*w ; IP bets b1 -> fold (1-c0) 0, call c0 -> (T+2B)w - B
          // OOP bets b0: IP folds (1-c1) -> T ; IP calls c1 -> (T+2B)w - B
          v += sj * ((1 - b0) * ((1 - b1) * T * w + b1 * c0 * ((T + 2 * B) * w - B)) + b0 * ((1 - c1) * T + c1 * ((T + 2 * B) * w - B)));
        }
        num += rO[oh] * v; den += rO[oh];
      }
    });
    var cm = sv.compat(i, rO)[h], bf = cm * (num / den), err = Math.abs(bf - vals[j][h]) / (1 + Math.abs(bf));
    if (err > maxErr) maxErr = err;
  }
  ok(maxErr < 1e-6, 'k4 leaf kernel matches brute force, stack ' + STK + ' (err ' + maxErr.toExponential(1) + ')');
  print('k4 brute-force stack ' + STK + ' maxErr ' + maxErr.toExponential(1));
});

/* 2. zero-sum and convergence: k4 flop/turn, depth-1 turn (all rivers), depth-1 flop with sampled turns */
[['As 8c 3d', 'k4', 0, null], ['Qh Jh 4c 8s', 'k4', 0, null], ['Qh Jh 4c 8s', 'eq', 1, { 3: 8 }], ['As 8c 3d', 'k4', 1, { 2: 6 }]].forEach(function (c) {
  var R = [randRange(), randRange()], spec = { board: cards(c[0]), pot: 200, bets: [0, 0], stacks: [700, 700], toAct: 0, ranges: R, maxHands: 120, leaf: c[1], depth: c[2], chanceN: c[3], rng: new P.RNG(5) };
  var t0 = Date.now(), sv = new S.Solver(spec), msB = Date.now() - t0, ex = [];
  [20, 80, 200].forEach(function (it) { sv.run(it - sv.t, 0); ex.push(sv.exploitability()); });
  var zs = zeroSum(sv);
  print(c[0] + ' leaf ' + c[1] + ' depth ' + c[2] + ' nodes ' + sv.tree.nodes + ' counts ' + JSON.stringify(sv.tree.counts) + ' build ' + msB + 'ms run ' + sv.ms + 'ms expl ' + ex.map(function (x) { return (100 * x).toFixed(2); }).join(' / ') + '% zero-sum err ' + zs.toExponential(1));
  // exact on the turn (every disjoint pair sees the same rivers); sampled flop run-outs / sampled chance cards reweight pairs slightly
  ok(zs < (c[0].split(' ').length === 4 && !c[3] ? 1e-6 : 0.03), 'zero-sum ' + c.join(' '));
  ok(ex[2] < ex[0] && ex[2] < 0.01, 'converges ' + c.join(' '));
});

/* 3. gadget: huge alt values -> the gadget player opts out; very low -> enters */
(function () {
  var board = cards('Ks 7d 2c 9h 4s'), R = [randRange(), randRange()];
  [[1e6, 0], [-1e6, 1]].forEach(function (cs) {
    var alt = new Float64Array(1326); alt.fill(cs[0]);
    var sv = S.solve({ board: board, pot: 200, bets: [0, 100], stacks: [500, 400], toAct: 0, ranges: R, maxHands: 100, iters: 60, gadget: { p: 1, alt: alt } });
    var st = sv.strategy(sv.tree.top, true), ent = 0; for (var h = 0; h < sv.H[1].n; h++) ent += st[h * 2 + 1] / sv.H[1].n;
    ok(Math.abs(ent - cs[1]) < 0.05, 'gadget entry ' + ent.toFixed(3) + ' for alt ' + cs[0]);
    ok(sv.tree.root.acts[0].kind === 'fold', 'real root kept behind the gadget');
  });
})();

/* 3b. anytime search: iterative deepening, best-so-far, cancel */
(function () {
  var spec = { board: cards('Qh Jh 4c 8s'), pot: 200, bets: [0, 0], stacks: [700, 700], toAct: 0, ranges: [randRange(), randRange()], maxHands: 80, leaf: 'k4', rng: new P.RNG(5), iters: 30 };
  var h = S.search(spec, [{ iters: 30 }, { depth: 1, leaf: 'eq', chanceN: { 3: 4 }, iters: 12, min: 10 }]);
  h.step(0); ok(h.best() === h.solvers[0] && h.solvers[0].t === 30, 'stage 1 runs to its cap and is the best so far');
  h.step(0); ok(h.best() === h.solvers[1] && h.done(), 'the deeper stage takes over once it reaches min');
  var n = 0, h2 = S.search(spec, [{ iters: 1000 }]); spec.cancel = function () { return ++n >= 5; };
  h2.run(0); ok(h2.best().t === 5 && h2.best().cancelled, 'cancel stops at the next iteration (' + h2.best().t + ')');
  spec.cancel = null;
})();

/* 4. three players */
if (S.Solver3) (function () {
  var board = cards('As 8c 3d'), R = [randRange(0.25), randRange(0.25), randRange(0.25)];
  [{ leaf: 'eq', board: cards('As 8c 3d 9h 2s') }, { leaf: 'eq', board: board }, { leaf: 'k4', board: board }].forEach(function (cfg) {
    var sv = new S.Solver3({ board: cfg.board, pot: 300, bets: [0, 0, 0], stacks: [900, 900, 900], toAct: 0, ranges: R, maxHands: 90, leaf: cfg.leaf, flopRunouts: 20, rng: new P.RNG(3) });
    var e = [];
    [20, 100, 300].forEach(function (it) { sv.run(it - sv.t, 0); e.push(sv.nashConv()); });
    print('3-way ' + cfg.board.length + ' cards leaf ' + cfg.leaf + ' nodes ' + sv.tree.nodes + ' ' + sv.ms + 'ms  local-BR gain (% pot, sum over players) ' + e.map(function (x) { return (100 * x).toFixed(2); }).join(' / ') + '  zero-sum err ' + sv.zeroSumErr().toExponential(1));
    ok(e[2] < e[0], '3-way local best response gain falls with iterations (' + cfg.leaf + ')');
    ok(sv.zeroSumErr() < 0.02, '3-way values near zero-sum');
  });
})();
print(fails ? fails + ' FAILURES' : 'ALL OK');
