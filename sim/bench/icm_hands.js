/* Low-variance tournament A/B: prize equity gained per tournament, hand by hand (v3-icm; research/v3/icm.md).
   jsc sim/bench/icm_hands.js -- n=4 seed=1 players=5 tgtconf='{"icm":{"pf":true,"post":true}}' base='{"icm":{"pf":false,"post":false}}' [opp=elite] [caps=0.3]

   A control tournament is played with every Elite seat on the base configuration; the table before every hand (stacks, level,
   button) is recorded. Then each hero seat replays every one of those hands, from the recorded table and with the same deck
   and decision streams, on the target configuration. Per hand the score is the hero's Malmuth-Harville prize equity after
   the hand, all-ins before the river averaged over run-outs (`runs`), so neither the later course of the tournament nor the
   luck of a run-out adds noise. Summed over the hands of a tournament, target - base estimates the prize money per
   tournament the change is worth (the performance-difference identity with ICM as the value of a position). Limits:
   ICM is a model, and the hands are those the base configuration reaches.
   opp=elite: every seat is Elite and every seat takes its turn as hero (one control serves all). opp=<tier>[,<tier>...]:
   one Elite hero (seat = seed mod players) against those tiers; the control is the base hero in the same seat.
   format=day: a rising-blind day instead (no rebuys, `hands` hands), scored in chips.
   CIs are over tournaments. Results are split by players left and by the hero's effective stack. */
load('sim/bench/lib.js');
(function () {
  var P = BENCH.loadAll(), A = BENCH.args, CFG = P.Elite.CONFIG, I = P.IcmPf, mix = BENCH.mix;
  var N = +(A.n || 4), SEED = +(A.seed || 1), NP = +(A.players || 5), CAPS = +(A.caps || 0.3), RUNS = +(A.runs || 300), OPP = A.opp || 'elite', DAY = A.format === 'day', HMAX = +(A.hands || (DAY ? 60 : 500)), MAXBB = +(A.maxbb || 1e9);
  function merged(c) { var o = {}, k, q; for (k in c) { var v = c[k], d = CFG[k]; if (v && typeof v === 'object' && !Array.isArray(v) && d && typeof d === 'object') { o[k] = {}; for (q in d) o[k][q] = d[q]; for (q in v) o[k][q] = v[q]; } else o[k] = v; } return o; }
  function parse(x) { return x[0] === '{' ? JSON.parse(x) : BENCH.parseKV(x); } // (JSON when more than one key changes)
  var TGT = merged(parse(A.tgtconf || '{"icm":{"pf":true,"post":true}}')), BASE = merged(parse(A.base || '{"icm":{"pf":false,"post":false}}')), k0;
  for (k0 in BASE) CFG[k0] = BASE[k0];
  if (I) I.CFG.cacheN = 400; // the hero seats replay the same hands: share their solves
  BENCH.installSeatConf();
  function lineup(hero) { if (OPP === 'elite') return Array(NP).fill('elite'); var t = OPP.split(','), o = [], j = 0; for (var s = 0; s < NP; s++) o.push(s === hero ? 'elite' : t[j++ % t.length]); return o; }
  function game(seed, hero, tgt) {
    var g = new P.Game({ mode: 'sim', format: DAY ? 'day' : 'tourney', risingBlinds: DAY, seed: seed, humanSeat: -1, tiers: lineup(hero), trialScale: 0.3, eliteBench: { iterCap: true, capScale: CAPS } });
    if (tgt) g.bots[hero].eliteConf = TGT;
    return g;
  }
  /* prize equity of every seat after the finished hand, run-outs averaged when the money went in early */
  function value(g, seed) {
    var st = g.state, h = st.hand, n = NP, start = h.startStacks, pz = st.tour ? st.tour.prizes : null, snap = h.allinSnapshot, q, fin = st.seats.map(function (s) { return s.stack; });
    if (!snap || snap.board.length >= 5 || snap.seats.length < 2) return I.equity(fin, start, pz);
    var tot = h.p.map(function (p) { return p.total; }), ante = h.p.map(function () { return 0; }), dead = 0;
    h.actions.forEach(function (a) { if (a.type === 'ante') { ante[a.seat] += a.add; dead += a.add; } });
    var bets = tot.map(function (t, i) { return t - ante[i]; }), used = {}, deck = [], rng = new P.RNG(mix(seed >>> 0, 0x51d + st.handNo) || 3), out = new Array(n).fill(0), memo = {};
    snap.board.forEach(function (c) { used[c] = 1; }); snap.seats.forEach(function (s) { h.holes[s].forEach(function (c) { used[c] = 1; }); });
    for (q = 0; q < 52; q++) if (!used[q]) deck.push(q);
    for (var r = 0; r < RUNS; r++) {
      var bd = snap.board.slice(), m = deck.length;
      for (var z = 0; bd.length < 5; z++) { var j = z + rng.int(m - z), x = deck[j]; deck[j] = deck[z]; deck[z] = x; bd.push(x); }
      var ord = snap.seats.map(function (s) { return { s: s, v: P.Eval.evaluate(h.holes[s].concat(bd), 7) + rng.next() * 0.5 }; }).sort(function (a, b) { return b.v - a.v; }).map(function (x) { return x.s; }), key = ord.join();
      memo[key] = (memo[key] || 0) + 1;
    }
    for (var kk in memo) { var o = kk.split(',').map(Number), f = I.settle(start, tot, bets, dead, o, o), e = I.equity(f, start, pz); for (q = 0; q < n; q++) out[q] += e[q] * memo[kk] / RUNS; }
    return out;
  }
  function playHand(g, seed, paths, hero, log) {
    var st = g.state; st.rng = mix(seed >>> 0, 0x7d1 + st.handNo) || 1;
    g.startHand();
    var h = st.hand, guard = 0, ord = {};
    while (!h.done && guard++ < 400) {
      var seat = h.toAct; ord[seat] = (ord[seat] || 0) + 1;
      g.aiRng = new P.RNG(mix(mix(mix(seed >>> 0, st.handNo), 0x5ea7 + seat), ord[seat]) || 7);
      var d = g.decideBot();
      if (paths && seat === hero && d.meta && d.meta.path) paths[d.meta.path] = (paths[d.meta.path] || 0) + 1;
      if (log) log.push((seat === hero ? '*' : '') + seat + (h.street ? 'abcd'[h.street] : '') + ' ' + d.action.type[0] + (d.action.to || ''));
      g.apply(d.action);
    }
    if (log) log.hole = h.holes.map(function (x) { return x ? P.Cards.CLASS_LABEL[P.Cards.classOf(x[0], x[1])] : '-'; });
    g.dayLog.length = 0;
    return value(g, seed);
  }
  function snapOf(st) { var o = JSON.parse(JSON.stringify(st, function (k, v) { return k === 'hand' ? undefined : v; })); return o; }
  function restore(g, s) { var c = JSON.parse(JSON.stringify(s)), k; for (k in c) g.state[k] = c[k]; }
  var t0 = Date.now(), per = [], cells = {}, hands = 0, diff = 0, pathsT = {}, pathsB = {}, realB = 0, big = [];
  function cell(k, d) { var c = cells[k] || (cells[k] = []); c.push(d); }
  for (var d = 0; d < N; d++) {
    var seed = SEED * 100003 + d, heroes = [], q;
    if (OPP === 'elite') for (q = 0; q < NP; q++) heroes.push(q); else heroes.push(d % NP);
    var ctl = game(seed, heroes[0], false), snaps = [], guardH = 0;
    while (ctl.liveCount() > 1 && guardH++ < HMAX) {
      var sn = snapOf(ctl.state), lb = [], v = playHand(ctl, seed, OPP === 'elite' ? null : pathsB, heroes[0], lb);
      snaps.push({ s: sn, v: v, start: ctl.state.hand.startStacks.slice(), bb: ctl.state.bb, log: lb });
    }
    if (OPP !== 'elite') realB += ctl.prizeOf(heroes[0]);
    var sum = 0; if (I) I.clear();
    heroes.forEach(function (hs) {
      var g = game(seed, hs, true);
      snaps.forEach(function (x) {
        if (!(x.start[hs] > 0)) return;
        var nl = x.start.filter(function (y) { return y > 0; }).length, mx = 0; x.start.forEach(function (y, i) { if (i !== hs) mx = Math.max(mx, y); });
        var eff = Math.min(mx, x.start[hs]) / x.bb; if (eff > MAXBB) return;
        restore(g, x.s);
        var lt = [], val = playHand(g, seed, pathsT, hs, lt)[hs], dv = val - x.v[hs];
        big.push([dv, 'seat ' + hs + ' stacks ' + x.start.map(function (y) { return (y / x.bb).toFixed(1); }).join('/') + ' ' + lt.hole.join(' ') + ' | new: ' + lt.join(', ') + ' | old: ' + x.log.join(', ')]);
        hands++; if (Math.abs(dv) > 1e-6) diff++;
        sum += dv; cell('left ' + nl, dv); cell('eff ' + (eff < 6 ? '00-06' : eff < 12 ? '06-12' : eff < 20 ? '12-20' : eff < 26 ? '20-26' : '26+  '), dv);
      });
    });
    per.push(sum / heroes.length);
    if (A.progress) print('# ' + (d + 1) + '/' + N + ' ' + ((Date.now() - t0) / 1000).toFixed(0) + 's ' + (sum / heroes.length).toFixed(1));
  }
  function ci(xs) { var m = BENCH.meanSd(xs); return { mean: m.mean, hw: 1.96 * m.sd / Math.sqrt(Math.max(1, xs.length)), n: xs.length }; }
  function fmt(c, dp) { return (c.mean >= 0 ? '+' : '') + c.mean.toFixed(dp) + ' +- ' + c.hw.toFixed(dp); }
  var c = ci(per);
  print('icm_hands: ' + N + ' tournaments, ' + NP + ' players vs ' + OPP + ', ' + hands + ' hero hands (' + (100 * diff / Math.max(1, hands)).toFixed(1) + '% differ), ' + ((Date.now() - t0) / 1000).toFixed(0) + 's');
  print('target ' + (A.tgtconf || '') + '  vs base ' + (A.base || ''));
  print('prize equity per tournament: ' + fmt(c, 1) + '  (' + fmt({ mean: c.mean / 10, hw: c.hw / 10 }, 2) + ' % of the buy-in)');
  Object.keys(cells).sort().forEach(function (k) { var x = ci(cells[k]); print('  ' + k + '  n=' + x.n + '  per hand ' + fmt(x, 2)); });
  if (A.show) big.sort(function (a, b) { return Math.abs(b[0]) - Math.abs(a[0]); }).slice(0, +A.show).forEach(function (x) { print('  $' + x[0].toFixed(0) + ' ' + x[1]); });
  if (A.paths) { print('hero paths (target): ' + JSON.stringify(pathsT)); print('hero paths (base): ' + JSON.stringify(pathsB)); }
  print('JSON ' + JSON.stringify({ per: per.map(function (x) { return +x.toFixed(2); }), hands: hands, cells: Object.keys(cells).reduce(function (o, k) { var x = ci(cells[k]); o[k] = [x.n, +x.mean.toFixed(3), +x.hw.toFixed(3)]; return o; }, {}) }));
})();
