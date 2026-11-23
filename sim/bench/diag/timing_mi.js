/* Flat timing check (Phase 2): is a bot's think time statistically independent of its hand strength, its action and
   the difficulty of the decision? Plays bot-only hands and records, per decision, the think time the bot returned,
   the action class, the hand strength (evaluator side: preflop 1 - class percentile, postflop made-hand strength on
   the board) and, for Elite, the solve that produced it (iterations, forced re-solve, decision path).
   Per tier / timing style it prints Pearson and Spearman correlations of log(think) with strength and with "aggressive"
   (bet/raise/all-in), and the mutual information (bits) between think-time deciles and action class / strength
   quintile / street / path, each with a permutation p-value (think times shuffled within the group, 200 permutations).
   Independence passes when every |r| is small and no MI is significant; the weaker tiers keep their deliberate tells.
   jsc sim/bench/diag/timing_mi.js -- hands=600 n=6 depth=20 seed=1 det=1 caps=0.35 [elite=1] [json=1]
     elite=1   all seats Elite (archetypes cycle through machine/predator/pressurer/ghost/showman); default: mixed table */
load('sim/bench/lib.js');
(function () {
  var P = BENCH.loadAll(), A = BENCH.args, C = P.Cards;
  var HANDS = +(A.hands || 600), N = +(A.n || 6), DEPTH = +(A.depth || 20), SEED = +(A.seed || 1);
  var EB = A.det !== '0' ? { iterCap: true, capScale: +(A.caps || 0.35) } : null;
  var EA = ['machine', 'predator', 'pressurer', 'ghost', 'showman'];
  var rows = [];
  var g = null;
  function newGame(k) {
    var seats = [];
    for (var s = 0; s < N; s++) {
      if (A.elite === '1' || s % 2 === 0) seats.push({ tier: 'elite', arch: EA[(s + k) % EA.length] });
      else seats.push({ tier: ['beginner', 'intermediate', 'advanced'][(s + k) % 3] });
    }
    return BENCH.makeGame({ seats: seats, seed: BENCH.mix(SEED, k + 1), depth: DEPTH, scale: 0.35, eliteBench: EB });
  }
  var t0 = Date.now();
  for (var k = 0; k < HANDS; k++) {
    if (k % 150 === 0) g = newGame(k / 150);
    for (var s = 0; s < N; s++) { g.state.seats[s].stack = DEPTH * g.state.bb; g.state.seats[s].busted = false; }
    g.startHand();
    var h = g.state.hand, guard = 0;
    while (!h.done && guard++ < 400) {
      var seat = g.toAct(), b = g.bots[seat], L = P.Engine.legal(g.state);
      var d = g.decideBot(), ho = h.holes[seat], str;
      if (h.board.length >= 3) str = P.Equity.comboStrengths(h.board).made[C.comboIndex(ho[0], ho[1])];
      else str = 1 - P.Ranges.classPercentile[C.classOf(ho[0], ho[1])];
      var a = d.action, cls = a.type === 'fold' ? 'fold' : a.type === 'check' ? 'check' : a.type === 'call' ? 'call' : (a.to >= L.maxTo ? 'allin' : 'raise');
      var m = d.meta || {};
      rows.push({ tier: b.tier, style: b.tier === 'elite' ? (b.p.timing || 'flat') : b.tier, think: d.think, cls: cls, str: str, street: h.street,
        path: (m.path || '-').split(':').slice(0, 2).join(':'), it: m.solver ? m.solver.it : 0, forced: m.solver ? (m.solver.forced ? 1 : 0) : -1, facing: L.toCall > 0 ? 1 : 0 });
      g.apply(a);
    }
  }
  var secs = (Date.now() - t0) / 1000;

  function pearson(x, y) {
    var n = x.length, mx = 0, my = 0, i; for (i = 0; i < n; i++) { mx += x[i]; my += y[i]; } mx /= n; my /= n;
    var sxy = 0, sxx = 0, syy = 0; for (i = 0; i < n; i++) { var dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
    return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
  }
  function ranks(x) { var idx = x.map(function (v, i) { return i; }).sort(function (a, b) { return x[a] - x[b]; }), r = new Array(x.length); for (var i = 0; i < idx.length;) { var j = i; while (j + 1 < idx.length && x[idx[j + 1]] === x[idx[i]]) j++; for (var q = i; q <= j; q++) r[idx[q]] = (i + j) / 2; i = j + 1; } return r; }
  function bins(x, nb) { var r = ranks(x), n = x.length; return r.map(function (v) { return Math.min(nb - 1, Math.floor(v / n * nb)); }); }
  function mi(a, b) { // plug-in MI (bits) of two discrete label arrays (its bias is handled by the permutation test)
    var n = a.length, ca = {}, cb = {}, cab = {}, i;
    for (i = 0; i < n; i++) { ca[a[i]] = (ca[a[i]] || 0) + 1; cb[b[i]] = (cb[b[i]] || 0) + 1; var k = a[i] + '|' + b[i]; cab[k] = (cab[k] || 0) + 1; }
    var v = 0; for (var k2 in cab) { var p = cab[k2] / n, pp = k2.split('|'); v += p * Math.log(p / ((ca[pp[0]] / n) * (cb[pp[1]] / n))); }
    return v / Math.LN2;
  }
  var prng = new P.RNG(12345);
  function permP(a, b, obs) { // p-value of MI(a, b) >= obs under shuffles of a
    var c = a.slice(), ge = 0, NP = 200;
    for (var t = 0; t < NP; t++) { prng.shuffle(c); if (mi(c, b) >= obs - 1e-12) ge++; }
    return (ge + 1) / (NP + 1);
  }
  var out = {};
  var groups = {};
  rows.forEach(function (r) { (groups[r.style] = groups[r.style] || []).push(r); if (r.tier === 'elite') (groups['elite(all)'] = groups['elite(all)'] || []).push(r); });
  Object.keys(groups).forEach(function (gk) {
    var R = groups[gk]; if (R.length < 50) return;
    var lt = R.map(function (r) { return Math.log(r.think); }), tb = bins(lt, 10);
    var strv = R.map(function (r) { return r.str; }), agg = R.map(function (r) { return r.cls === 'raise' || r.cls === 'allin' ? 1 : 0; });
    var sb = bins(strv, 5), cl = R.map(function (r) { return r.cls; }), stv = R.map(function (r) { return r.street; }), pa = R.map(function (r) { return r.path; });
    var o = { n: R.length, medianMs: lt.slice().sort(function (a, b) { return a - b; })[R.length >> 1] };
    o.medianMs = Math.round(Math.exp(o.medianMs));
    o.r_str = +pearson(lt, strv).toFixed(3); o.rho_str = +pearson(ranks(lt), ranks(strv)).toFixed(3); o.r_agg = +pearson(lt, agg).toFixed(3);
    var tests = { action: cl, strength: sb, street: stv, path: pa };
    if (gk.indexOf('elite') === 0 || ['flat', 'fast', 'ghost', 'showman'].indexOf(gk) >= 0) {
      var E = R.filter(function (r) { return r.it > 0; });
      if (E.length > 50) { var ltE = E.map(function (r) { return Math.log(r.think); }); o.r_iters = +pearson(ltE, E.map(function (r) { return r.it; })).toFixed(3); o.r_forced = +pearson(ltE, E.map(function (r) { return r.forced; })).toFixed(3); }
    }
    for (var tk in tests) { var v = mi(tb, tests[tk]); o['MI_' + tk] = +v.toFixed(4); o['p_' + tk] = +permP(tb, tests[tk], v).toFixed(3); }
    // within street (conditional independence): action and strength
    var ca = 0, cs = 0, wsum = 0;
    [0, 1, 2, 3].forEach(function (st) {
      var I = []; R.forEach(function (r, i) { if (r.street === st) I.push(i); }); if (I.length < 40) return;
      var t2 = bins(I.map(function (i) { return lt[i]; }), 5);
      ca += I.length * mi(t2, I.map(function (i) { return cl[i]; })); cs += I.length * mi(t2, bins(I.map(function (i) { return strv[i]; }), 5)); wsum += I.length;
    });
    o.MI_action_given_street = +(ca / wsum).toFixed(4); o.MI_strength_given_street = +(cs / wsum).toFixed(4);
    out[gk] = o;
  });
  print(JSON.stringify({ hands: HANDS, n: N, depth: DEPTH, decisions: rows.length, secs: +secs.toFixed(1), groups: out }, null, A.json === '1' ? 0 : 1));
})();
