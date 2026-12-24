/* Paired tournament A/B of two Elite configurations at the same table (deterministic bench mode).
   jsc sim/bench/tourney_pair.js -- n=20 seed=1 players=5 tgtconf=tinyAllIn:{"on":true} base=tinyAllIn:{"on":false} [caps=0.3] [chipsAt=40]

   For every seed: one control tournament with every seat on the base configuration, then one tournament per seat k with
   seat k alone on the target configuration (tgtconf) and the others on base. Same deal sequence in every run of a seed
   (the deck is reseeded per hand number) and per-decision random streams keyed by (seed, hand, seat, decision ordinal),
   so the runs share everything up to the first decision the target changes. Per (seed, k) the paired difference
   target - control of seat k's prize, finishing place and chips after `chipsAt` hands (0 if busted) is a draw of the
   effect of the target config on one seat in a field of base players; seats rotate, so position effects cancel.
   Bot-only, all Elite (archetypes as dealt by the game seed). Reports means with 95% CIs (t over seeds' mean differences,
   so the shared control within a seed is accounted for). `out` = optional per-pair JSON lines file prefix (printed). */
load('sim/bench/lib.js');
(function () {
  var P = BENCH.loadAll(), A = BENCH.args, CFG = P.Elite.CONFIG;
  var N = +(A.n || 10), SEED = +(A.seed || 1), NP = +(A.players || 5), CAPS = +(A.caps || 0.3), CHIPS_AT = +(A.chipsAt || 40);
  function parse(x) { return x[0] === '{' ? JSON.parse(x) : BENCH.parseKV(x); } // (JSON when an object has more than one key)
  var TGT = parse(A.tgtconf || 'tinyAllIn:{"on":true}'), BASE = parse(A.base || 'tinyAllIn:{"on":false}');
  if (P.IcmPf) P.IcmPf.CFG.cacheN = 60;
  // object-valued keys (tinyAllIn: {...}) are merged into the default object, so tinyAllIn:{"on":false} keeps maxBB etc.
  function merged(c) { var o = {}, k, q; for (k in c) { var v = c[k], d = CFG[k]; if (v && typeof v === 'object' && !Array.isArray(v) && d && typeof d === 'object') { o[k] = {}; for (q in d) o[k][q] = d[q]; for (q in v) o[k][q] = v[q]; } else o[k] = v; } return o; }
  TGT = merged(TGT); BASE = merged(BASE);
  // base config globally; the target seat swaps its keys in around each Elite call (lib.js installSeatConf)
  var k0; for (k0 in BASE) CFG[k0] = BASE[k0];
  BENCH.installSeatConf();
  var mix = BENCH.mix;
  function run(seed, tgtSeat, stats) {
    var g = new P.Game({ mode: 'sim', format: 'tourney', seed: seed, humanSeat: -1, tiers: Array(NP).fill('elite'), trialScale: 0.3, eliteBench: { iterCap: true, capScale: CAPS } });
    if (tgtSeat >= 0) g.bots[tgtSeat].eliteConf = TGT;
    var chips = null, guardH = 0, tiny = 0;
    while (g.liveCount() > 1 && guardH++ < 500) {
      var st = g.state;
      st.rng = mix(seed >>> 0, 0x7d1 + st.handNo) || 1; // the deck of hand number handNo+1, the same in every run of this seed
      g.startHand();
      var h = st.hand, guard = 0, ord = {};
      while (!h.done && guard++ < 400) {
        var seat = h.toAct; ord[seat] = (ord[seat] || 0) + 1;
        g.aiRng = new P.RNG(mix(mix(mix(seed >>> 0, st.handNo), 0x5ea7 + seat), ord[seat]) || 7);
        var d = g.decideBot();
        if (seat === tgtSeat && d.meta && d.meta.path === 'pre:allin-tiny') tiny++;
        if (stats && d.meta && d.meta.path) stats[d.meta.path] = (stats[d.meta.path] || 0) + 1;
        g.apply(d.action);
      }
      g.dayLog.length = 0;
      if (st.handNo === CHIPS_AT) chips = st.seats.map(function (s) { return s.busted ? 0 : s.stack; });
    }
    if (!chips) chips = g.state.seats.map(function (s) { return s.busted ? 0 : s.stack; });
    var place = [], prize = [];
    for (var s = 0; s < NP; s++) { place.push(g.placeOf(s)); prize.push(g.prizeOf(s)); }
    return { place: place, prize: prize, chips: chips, hands: g.state.handNo, tiny: tiny };
  }
  var t0 = Date.now(), rows = [], perSeed = [], hands = 0, tinyTot = 0, diverged = 0;
  for (var d = 0; d < N; d++) {
    var seed = SEED * 100003 + d, ctl = run(seed, -1), sm = { prize: 0, place: 0, chips: 0 };
    hands += ctl.hands;
    for (var k = 0; k < NP; k++) {
      var t = run(seed, k);
      hands += t.hands; tinyTot += t.tiny;
      var r = { seed: seed, k: k, dPrize: t.prize[k] - ctl.prize[k], dPlace: t.place[k] - ctl.place[k], dChips: t.chips[k] - ctl.chips[k], tiny: t.tiny, prizeT: t.prize[k], prizeC: ctl.prize[k] };
      if (r.dPrize || r.dPlace || r.dChips) diverged++;
      rows.push(r); sm.prize += r.dPrize / NP; sm.place += r.dPlace / NP; sm.chips += r.dChips / NP;
      if (A.verbose) print(JSON.stringify(r));
    }
    perSeed.push(sm);
    if (A.progress) print('# seed ' + (d + 1) + '/' + N + ' ' + ((Date.now() - t0) / 1000).toFixed(0) + 's');
  }
  function ci(xs) { var m = BENCH.meanSd(xs); return { mean: m.mean, hw: 1.96 * m.sd / Math.sqrt(Math.max(1, xs.length)) }; }
  function fmt(c, dp) { return (c.mean >= 0 ? '+' : '') + c.mean.toFixed(dp) + ' +- ' + c.hw.toFixed(dp); }
  var buyIn = P.Tourney.CONFIG.buyIn, cp = ci(perSeed.map(function (x) { return x.prize; })), cpl = ci(perSeed.map(function (x) { return x.place; })), cc = ci(perSeed.map(function (x) { return x.chips; }));
  print('paired tournaments: seeds ' + N + ' x ' + NP + ' seats (+ ' + N + ' controls), ' + hands + ' hands, ' + ((Date.now() - t0) / 1000).toFixed(0) + 's');
  print('target ' + JSON.stringify(TGT) + ' vs base ' + JSON.stringify(BASE));
  print('target-seat decisions on the changed path: ' + tinyTot + ' (' + (tinyTot / (N * NP)).toFixed(2) + ' per tournament); pairs with any difference ' + diverged + '/' + rows.length);
  print('prize diff per tournament: ' + fmt(cp, 1) + ' (ROI ' + fmt({ mean: 100 * cp.mean / buyIn, hw: 100 * cp.hw / buyIn }, 2) + ' %-points of the buy-in)');
  print('place diff (lower = better): ' + fmt(cpl, 3));
  print('chips after hand ' + CHIPS_AT + ' diff: ' + fmt(cc, 1) + ' chips');
  print('JSON ' + JSON.stringify({ n: N, seed: SEED, prize: cp, place: cpl, chips: cc, tiny: tinyTot, diverged: diverged, pairs: rows.length }));
})();
