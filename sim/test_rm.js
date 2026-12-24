/* v3-exploit: response model (P.RespModel) + data-biased response lock. jsc sim/test_rm.js   (no output files; exits non-zero on failure) */
load('sim/bench/lib.js');
(function () {
  var P = BENCH.loadAll(), RM = P.RespModel, C = P.Cards, NC = C.NCOMBO, bad = 0;
  function ok(c, m) { print((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; }
  // simulated heads-up pots: seat 1 plays thresholds, seat 0 bets / checks at random; cards seen only at showdown
  var KIND = { station: { cut: 0.28, bv: 0.82, air: 0 }, nit: { cut: 0.68, bv: 0.8, air: 0.02 }, maniac: { cut: 0.3, bv: 0.6, air: 0.65 } };
  function feed(rm, kind, hands, seed) {
    var t = KIND[kind], r = new P.RNG(seed), w0 = new Float32Array(NC); w0.fill(1);
    for (var q = 0; q < hands; q++) {
      var d = [], i, j, x; for (i = 0; i < 52; i++) d.push(i); for (i = 51; i > 0; i--) { j = r.int(i + 1); x = d[i]; d[i] = d[j]; d[j] = x; }
      var co = C.comboIndex(d[10], d[11]), pot = 250, live = true, bd, acts = [{ seat: 0, street: 0, type: 'raise', add: 100, facing: 50, pot: 75 }, { seat: 1, street: 0, type: 'call', add: 50, facing: 50, pot: 200 }];
      for (var st = 1; st < 4 && live; st++) {
        bd = d.slice(0, 2 + st); var s = P.Equity.comboStrengths(bd).str[co]; acts.push({ type: 'deal', street: st, seat: -1, board: bd });
        if (r.chance(s >= t.bv ? 0.95 : t.air)) { acts.push({ seat: 1, street: st, type: 'bet', add: pot / 2, facing: 0, pot: pot }); acts.push({ seat: 0, street: st, type: 'call', add: pot / 2, facing: pot / 2, pot: 1.5 * pot }); pot *= 2; continue; }
        acts.push({ seat: 1, street: st, type: 'check', add: 0, facing: 0, pot: pot });
        if (r.chance(0.4)) { acts.push({ seat: 0, street: st, type: 'check', add: 0, facing: 0, pot: pot }); continue; }
        acts.push({ seat: 0, street: st, type: 'bet', add: 0.7 * pot, facing: 0, pot: pot });
        live = s >= t.cut; acts.push({ seat: 1, street: st, type: live ? 'call' : 'fold', add: live ? 0.7 * pot : 0, facing: 0.7 * pot, pot: 1.7 * pot }); if (live) pot *= 2.4;
      }
      var dd = new Uint8Array(52); bd.forEach(function (c) { dd[c] = 1; });
      RM.endHand(rm, { p: [{ inHand: true }, { inHand: true }], actions: acts }, 1, w0, live ? co : -1, dd);
    }
    return rm;
  }
  function mean(c) { var s = 0; c.forEach(function (x) { s += x; }); return s / c.length; }
  var f0 = mean(RM.contCurve(RM.fresh(), '11', 0.7)), a = feed(RM.fresh(), 'station', 40, 5), b = feed(RM.fresh(), 'nit', 40, 6), m = feed(RM.fresh(), 'maniac', 60, 7);
  var fa = mean(RM.contCurve(a, '11', 0.7)), fb = mean(RM.contCurve(b, '11', 0.7)), ba = RM.betCurve(m, '12')[8], bn = RM.betCurve(b, '12')[8];
  ok(fa > f0 + 0.05 && fb < f0 - 0.05, 'fold read after 40 pots: continue ' + fa.toFixed(2) + ' station > ' + f0.toFixed(2) + ' prior > ' + fb.toFixed(2) + ' nit');
  ok(ba > bn + 0.15, 'bluff read: air bets ' + ba.toFixed(2) + ' maniac > ' + bn.toFixed(2) + ' nit');
  // style switch: the old read fades
  var sw = feed(feed(RM.fresh(), 'station', 150, 8), 'nit', 60, 9), fs = mean(RM.contCurve(sw, '11', 0.7));
  print('     (switch station -> nit, 60 pots later: ' + fs.toFixed(2) + ')'); ok(fs < (fa + fb) / 2 + 0.05, 'the read follows a style switch');
  var js = JSON.parse(JSON.stringify(a)); ok(Math.abs(mean(RM.contCurve(js, '11', 0.7)) - fa) < 1e-6, 'JSON round trip'); print('     (state size ' + JSON.stringify(a).length + ' bytes)');
  // q: predictions worse than the equilibrium's switch the exploit off, better ones restore it
  var z = RM.fresh(), cf = { pmax: 0.6, n0: 15 }, p0, i; for (i = 0; i < 20; i++) RM.score(z, true, 0.6, 0.4); p0 = RM.lockFor(z, 2, 1, cf, null).p1;
  for (i = 0; i < 20; i++) RM.score(z, true, 0.25, 0.55); var p1 = RM.lockFor(z, 2, 1, cf, null).p1; ok(p1 < 0.35 * p0, 'a baiting switch cuts p: ' + p0.toFixed(3) + ' -> ' + p1.toFixed(3) + ' in 20 actions');
  // hook
  ok(mean(RM.contCurve(a, '11', 0.7, { call: -0.1 })) > fa && RM.lockFor(a, 1, 1, cf, { conf: 0.5 }).p1 < RM.lockFor(a, 1, 1, cf, null).p1, 'rmAdj hook moves the read and its weight');
  // solver: p = 0 is the plain solve, p > 0 is not; the lock survives a structured clone (worker)
  var u = new Float32Array(NC); for (i = 0; i < NC; i++) u[i] = P.Ranges.classPercentile[C.COMBO_CLASS[i]] < 0.5 ? 1 : 0.01;
  function run(lock) { return P.Solver.solve({ board: [0, 17, 34, 23, 9], pot: 400, bets: [0, 0], stacks: [800, 800], toAct: 0, lastRaise: 0, raises: 0, checked: false, ranges: [u, u], iters: 40, maxHands: 120, resid: 12, bb: 50, leaf: 'k4', lock: lock, rng: new P.RNG(3) }); }
  function sm(s) { var r = s.rootRangeStrategy(), t = 0; for (var k = 0; k < r.st.length; k++) t += r.st[k] * (k % 97 + 1); return t; }
  var L = RM.lockFor(a, 3, 1, { pmax: 0.6, n0: 15 }, null), L0 = JSON.parse(JSON.stringify(L)); L0.p1 = L0.p2 = L0.pB = 0;
  var s0 = sm(run(null)); ok(sm(run({ player: 1, shift: 0, mdl: L0 })) === s0, 'lock with p = 0 is bit-identical to no lock'); ok(Math.abs(sm(run({ player: 1, shift: 0, mdl: JSON.parse(JSON.stringify(L)) })) - s0) > 1e-3, 'lock with p > 0 changes the strategy');
  // both engines, on a turn tree that plays the river out (the model has its own river curves, mdl.nx)
  function turn(eng, lock) { return P.Solver.solve({ board: [0, 17, 34, 23], pot: 400, bets: [0, 0], stacks: [800, 800], toAct: 0, lastRaise: 0, raises: 0, checked: false, ranges: [u, u], iters: 20, maxHands: 80, resid: 8, bb: 50, leaf: 'eq', depth: 1, chanceN: { 3: 6 }, sizesBy: { 3: { bet: [0.75], raise: [3] } }, mrBy: { 3: 2 }, eng: eng, alg: 'dcfr4', exactRo: true, lock: lock, rng: new P.RNG(3) }); }
  function first(s) { return Array.prototype.slice.call(s.rootRangeStrategy().st); }
  function gap(x, y) { var g = 0; for (var k = 0; k < x.length; k++) g = Math.max(g, Math.abs(x[k] - y[k])); return g; }
  var T = RM.lockFor(a, 2, 1, { pmax: 0.6, n0: 15 }, null); T.nx = RM.lockFor(a, 3, 1, { pmax: 0.6, n0: 15 }, null);
  var LT = { player: 1, shift: 0, mdl: T }, js1 = turn(null, LT), wa1 = turn('wasm', LT), w1 = first(wa1), w0 = first(turn('wasm', null)), T2 = JSON.parse(JSON.stringify(T)); T2.nx = null; var w2 = first(turn('wasm', { player: 1, shift: 0, mdl: T2 }));
  // (single hands near indifference differ between the engines with or without a lock: compare the value, not each hand)
  var vj = js1.brValue(1), vw = wa1.brValue(1); ok(Math.abs(vj - vw) < 0.003 * 400, 'JS and wasm engines agree under the lock (best-response value ' + vj.toFixed(2) + ' / ' + vw.toFixed(2) + ' of a 400 pot)');
  ok(gap(first(turn(null, { player: 1, shift: 0, mdl: T2 })), w2) < 0.05, 'a street without a model is a plain node in both engines');
  ok(gap(w1, w0) > 0.05, 'the wasm engine applies it (max change ' + gap(w1, w0).toFixed(2) + ')'); ok(gap(w1, w2) > 1e-3, 'river curves matter on the turn');
  if (bad) { print(bad + ' FAILED'); quit(1); } print('test_rm: all passed');
})();
