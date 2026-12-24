/* Fixes from the nine Claude day sessions (research/v3/day.md). jsc sim/test_day.js  (or: node sim/node.js sim/test_day.js)
   1. no all-in raise over a small flop bet above CONFIG.jamRaise pots; 2. a short stack's squeeze is read as wide as the solver
   makes it, and sevens call it; 3. a preflop read of a few hands cannot swing Elite to a shove; 4. heads-up at 40-60bb the big
   blind answers a small raise with calls and normal 3-bets, not shoves. */
load('sim/bench/lib.js');
(function () {
  var P = BENCH.loadAll(), C = P.Cards, S = P.Solver, E = P.Elite, CF = E.CONFIG, bad = 0;
  function ok(c, m) { print((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; }
  function cls(n) { var R = '23456789TJQKA', a = R.indexOf(n[0]), b = R.indexOf(n[1]); return C.classOf(a * 4, n.length === 2 ? b * 4 + 1 : n[2] === 's' ? b * 4 : b * 4 + 1); }
  /* 1 */
  ok(CF.jamRaise && CF.jamRaise[1] === 1.5, 'flop all-in raises are limited to 1.5 pots');
  (function () {
    var g = new P.Game({ mode: 'sim', seed: 3, humanSeat: -1, tiers: ['elite', 'elite'], archs: ['machine', 'machine'], trialScale: 0.3, sb: 25, bb: 50, startStack: 1000, eliteBench: { iterCap: true, capScale: 0.2 } });
    g.startHand(); var h = g.state.hand; h.holes[0] = [C.parseCard('Qd'), C.parseCard('Jh')]; h.holes[1] = [C.parseCard('Kd'), C.parseCard('9h')]; h.deck = h.deck.slice();
    ['7c', 'Js', '9d', '2h', '3s'].forEach(function (x, i) { h.deck[h.dp + i] = C.parseCard(x); });
    g.apply({ type: 'raise', to: 110 }); g.apply({ type: 'call' }); g.apply({ type: 'check' }); g.apply({ type: 'raise', to: 70 }); g.decideBot();
    var L = g.eliteStores[g.toAct()].lastSolve, tos = L && L.sol ? L.sol.tree.root.acts.filter(function (a) { return a.to > 70; }).map(function (a) { return a.to; }) : [];
    ok(tos.length > 0 && Math.max.apply(null, tos) < 700, 'check-raise menu over a 1.4bb bet, 18bb behind: ' + tos.join(', ') + ' (no 890 shove)');
  })();
  /* 2 */
  function squeeze(sb, hole) {
    var g = new P.Game({ mode: 'sim', seed: 5, humanSeat: -1, tiers: ['elite', 'elite', 'elite', 'elite', 'elite', 'advanced'], trialScale: 1, sb: 25, bb: 50, startStack: 1000, eliteBench: { iterCap: true } }), st = g.state, m = 0, r = {};
    st.seats[3].stack = 1200; st.seats[5].stack = Math.round(sb * 50); st.sbPos = 4; st.bbPos = 5; g.startHand(); var h = g.state.hand; h.holes[3] = hole.map(C.parseCard);
    g.apply({ type: 'raise', to: 105 }); g.apply({ type: 'fold' }); g.apply({ type: 'call' }); g.apply({ type: 'fold' }); g.apply({ type: 'raise', to: Math.round(sb * 50) }); g.apply({ type: 'fold' }); g.apply({ type: 'fold' });
    var w = E.pfRangeOf(st, 5, sb, false); for (var c = 0; c < 169; c++) m += w[c] * C.CLASS_COMBOS[c] / 13.26;
    P.EliteDiag = { onDecision: function (o) { r = (o.res && o.res.probs) || {}; } }; g.decideBot(); P.EliteDiag = undefined;
    return { m: m, call: r.call };
  }
  var q4 = squeeze(4, ['7h', '7c']), q7 = squeeze(7.3, ['7h', '7c']), q14 = squeeze(14, ['7h', '7c']);
  ok(q4.m > 20 && q7.m > 7.5 && q7.m < 14 && q14.m > 6 && q14.m < 10, 'squeeze over a raise and a call: 4bb ' + q4.m.toFixed(0) + '%, 7.3bb ' + q7.m.toFixed(1) + '%, 14bb ' + q14.m.toFixed(1) + '% (solver 31 / 9 / 8; was 5 / 5 / 5)');
  ok(q7.call > 0.9, 'sevens call a 7.3bb squeeze for 5.2bb into 12.5bb (' + (100 * q7.call).toFixed(0) + '%, was folded)');
  /* 3 */
  ok(CF.pfxStepN === 20 && CF.pfxDeepJamBB === 22, 'preflop reads: step limit n / (n + 20), no extra shoves above 22bb');
  /* 4 */
  (function () {
    [40, 50].forEach(function (d) {
      var l = E.chart(false, d, 'r', 2), t = 0, a = 0, k = 0; for (var c = 0; c < 169; c++) { var o = l.probs(c), w = C.CLASS_COMBOS[c], s = o.f + o.c + (o.r || 0) + (o.a || 0); t += w; a += w * (o.a || 0) / s; }
      var kq = l.probs(cls('KQo')), p3 = l.probs(cls('33'));
      ok(a / t < (d === 40 ? 0.09 : 0.05) && (kq.a || 0) < 0.3 && (p3.a || 0) < 0.6, d + 'bb heads-up, big blind facing a raise: all-in ' + (100 * a / t).toFixed(1) + '% of hands (published 40bb solution 6%), KQo ' + (100 * (kq.a || 0)).toFixed(0) + '%, 33 ' + (100 * (p3.a || 0)).toFixed(0) + '%');
    });
  })();
  (function () { // the charts still answer an opponent's deep shoves (the capped tree has no such lines)
    var miss = []; [40, 45, 50].forEach(function (d) { [0, 2, 2.25, 3].forEach(function (oz) { [false, true].forEach(function (an) { ['a', 'ra', 'ca', 'cra'].forEach(function (k) { var l = E.chart(an, d, k, 2, oz), aa = l && l.probs(cls('AA')), t2 = l && l.probs(cls('72o')); if (!l || !(aa.c > 0.95) || !(t2.f > 0.95)) miss.push(k + '@' + d + '/' + oz + (an ? 'a' : '')); }); }); }); });
    ok(!miss.length, 'heads-up at 40-50bb: an answer to every shove (open, over a raise, over a limp, limp-raise): aces call, 7-2 folds' + (miss.length ? '; missing ' + miss.join(' ') : ''));
  })();
  print(bad ? bad + ' FAILED' : 'all passed'); if (bad) throw new Error('test_day failed');
})();
