/* v3-psyche: the psychology reads (P.PsyRead, CONFIG.psy; research/v3/psyche.md). jsc sim/test_psyread.js   (exits non-zero on failure) */
load('sim/bench/lib.js'); load('sim/bench/scripted.js'); load('sim/bench/psybots.js');
(function () {
  var P = BENCH.loadAll(), R = P.PsyRead, bad = 0, C = P.Cards;
  function ok(c, m) { print((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; }
  // 1. neutral start
  var y = R.fresh(), bet = function (b, f) { return { seat: 1, street: 3, type: f ? 'raise' : 'bet', to: 100 * b + 2 * (f || 0), add: 100 * b + 2 * (f || 0), facing: f || 0, pot: 100 - (f || 0) }; };
  y.sl = 1; ok(R.entry(y, null).d === 0 && R.riverShare(y, bet(1), undefined, null, false, true) === null, 'a new opponent gives no after-loss read and no river read of its own');
  // 2. the population table: bluffs less than balance on big bets and raises
  var sh = function (a) { return 1 / (1 + Math.exp(-R.riverShare(R.fresh(), a, undefined, null, true, true).t)); };
  ok(sh(bet(1.2)) < 1.2 / 3.4 && sh(bet(2.5)) < 0.2 && sh(bet(1, 40)) < 0.2, 'people under-bluff big river bets and raises: ' + [sh(bet(1.2)), sh(bet(2.5)), sh(bet(1, 40))].map(function (x) { return x.toFixed(2); }));
  // 3. learning: 40 shown bets of one kind move the share, both ways, within the cap
  function feed(isBluff) {
    var p = R.fresh(), bd = [0, 5, 22, 35, 49], st = P.Equity.comboStrengths(bd).made, k, lo = -1, hi = -1;
    for (k = 0; k < C.NCOMBO; k++) { if (st[k] >= 0 && st[k] < 0.3 && bd.indexOf(C.COMBO_A[k]) < 0 && bd.indexOf(C.COMBO_B[k]) < 0) lo = k; if (st[k] > 0.9 && bd.indexOf(C.COMBO_A[k]) < 0 && bd.indexOf(C.COMBO_B[k]) < 0) hi = k; }
    for (k = 0; k < 40; k++) R.endHand(p, { p: [{ inHand: true }, { inHand: true }], actions: [bet(0.8)], board: bd, startStacks: [1000, 1000], result: { net: [0, 0] } }, 1, isBluff ? lo : hi, P.Equity.comboStrengths);
    return p;
  }
  var h = R.riverShare(feed(false), bet(0.8), undefined, null, false, true), s = R.riverShare(feed(true), bet(0.8), undefined, null, false, true), cap = R.CFG.capB;
  ok(h && s && h.own < -0.4 && s.own > 0.4 && h.own >= -cap && s.own <= cap, 'river honesty learned both ways, capped: ' + (h && h.own.toFixed(2)) + ' / ' + (s && s.own.toFixed(2)));
  ok(R.riverShare(feed(true), bet(0.8), undefined, null, true, false).own === 0, 'own = false leaves the player\'s showdowns to the response model');
  // 4. detection of after-loss loosening, 6-max, and silence on a player without it
  function det(kind) {
    var on = 0; for (var q = 0; q < 6; q++) {
      var seats = []; for (var i = 0; i < 6; i++) seats.push((function (i) { return { factory: function (P, seat, g) { return i ? SCRIPTED.make(i % 2 ? 'baseline' : 'riverbluff', P, seat, g, 100 * q + i) : PSYBOTS.make(kind, P, seat, g, 100 * q); }, name: 'x' }; })(i));
      var g = BENCH.makeGame({ seats: seats, seed: 50 + q, depth: 20 }), p = R.fresh();
      for (var k = 0; k < 300; k++) { BENCH.prepHand(g, k % 6, 20, BENCH.mix(50 + q, k + 1)); R.endHand(p, BENCH.playHand(g), 0, -1, P.Equity.comboStrengths); }
      p.sl = 1; p.sw = 999; if (R.entry(p, null).d > 0.2) on++;
    } return on;
  }
  var a = det('steam:0.6'), b = det('none'); ok(a >= 5 && b <= 1, 'after-loss loosening found in ' + a + ' of 6 sessions of 300 hands, false alarms ' + b + ' of 6');
  // 5. switches: Elite's decisions do not depend on the reads for a seat that is not marked human, and the record survives JSON
  var c = P.Elite.CONFIG.psy; ok(c.who === 'human' && c.timing === false && c.tilt === false, 'human seat only; timing and tilt are off (river: ' + c.river + ')');
  ok(JSON.stringify(R.get({ psy: JSON.parse(JSON.stringify(feed(true))) })) === JSON.stringify(feed(true)), 'the record survives saving and loading');
  print(bad ? bad + ' FAILURES' : 'all ok'); if (bad) throw new Error(bad + ' FAILURES');
})();
