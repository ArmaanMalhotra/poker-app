/* Phase 2 checks: jsc sim/test_pfx.js
   1. Flat timing: Elite's think time is a function of its RNG and public counters only - the same decision state with a
      different hand, action or solve gives the same think time (thinkPlan, and decide() through its fallback path too),
      and over real play the think time is independent of action and hand strength (permutation test on mutual
      information); the weaker tiers still leak (their deliberate tells).
   2. Preflop exploitation (pfx): with no evidence the chart is untouched (exact zero deviation); the role gate stays shut
      for an equilibrium player; against a jam-any-two opponent the call-off widens and the steal vs a 92% BB folder widens;
      every exploit decision respects the budget; with CONFIG.noExploit nothing moves. */
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker, En = P.Engine, C = P.Cards, fails = 0, t0 = Date.now();
P.EliteBench = { iterCap: true, capScale: 0.25 };
function ok(c, msg) { if (!c) { fails++; print('FAIL ' + msg); } }
function game(tiers, archs, seed, depth) {
  return new P.Game({ mode: 'sim', seed: seed, humanSeat: -1, tiers: tiers, archs: archs, trialScale: 0.3, sb: 25, bb: 50, startStack: (depth || 20) * 50 });
}

/* ---- 1a. think time does not depend on the hand (same RNG state, different hole cards) */
(function () {
  var g = game(['elite', 'elite'], ['showman', 'ghost'], 5);
  g.startHand();
  var seat = g.toAct(), view = g.eliteView(seat), bot = g.bots[seat], h = g.state.hand;
  var s0 = g.aiRng.s, a = P.Elite.thinkPlan(bot, view);
  var keep = h.holes[seat], used = {}; h.holes.forEach(function (x) { if (x) { used[x[0]] = 1; used[x[1]] = 1; } });
  var fresh = []; for (var c = 0; c < 52 && fresh.length < 2; c++) if (!used[c]) fresh.push(c);
  h.holes[seat] = fresh;
  g.aiRng.s = s0; var b = P.Elite.thinkPlan(bot, g.eliteView(seat));
  h.holes[seat] = keep;
  ok(a.ms === b.ms && a.min === a.ms, 'thinkPlan independent of the hole cards (' + a.ms + ' vs ' + b.ms + ')');
  ok(a.ms >= 900 && a.ms <= 9000, 'think time in [900, 9000] ms');
})();

/* ---- 1b. over real play: think time vs action / strength (Elite independent, weaker tiers leak) */
(function () {
  var rows = { elite: [], other: [] }, archs = ['showman', 'beginner', 'predator', 'intermediate', 'pressurer', 'beginner'];
  var tiers = ['elite', 'beginner', 'elite', 'intermediate', 'elite', 'beginner'];
  var g = game(tiers, [archs[0], null, archs[2], null, archs[4], null], 11);
  for (var k = 0; k < 210; k++) { // (v3-bughunt: 70 hands were too few, the p-value of the unchanged tiers moved with the hands dealt)
    for (var s = 0; s < 6; s++) { g.state.seats[s].stack = 1000; g.state.seats[s].busted = false; }
    g.startHand();
    var h = g.state.hand, guard = 0;
    while (!h.done && guard++ < 300) {
      var seat = g.toAct(), d = g.decideBot(), ho = h.holes[seat];
      var str = h.board.length >= 3 ? P.Equity.comboStrengths(h.board).made[C.comboIndex(ho[0], ho[1])] : 1 - P.Ranges.classPercentile[C.classOf(ho[0], ho[1])];
      (g.bots[seat].tier === 'elite' ? rows.elite : rows.other).push({ t: Math.log(d.think), a: d.action.type, s: str });
      g.apply(d.action);
    }
  }
  function bins(x, nb) { var idx = x.map(function (v, i) { return i; }).sort(function (p, q) { return x[p] - x[q]; }), o = new Array(x.length); idx.forEach(function (i, r) { o[i] = Math.min(nb - 1, Math.floor(r / x.length * nb)); }); return o; }
  function mi(a, b) { var n = a.length, ca = {}, cb = {}, cab = {}, i, v = 0; for (i = 0; i < n; i++) { ca[a[i]] = (ca[a[i]] || 0) + 1; cb[b[i]] = (cb[b[i]] || 0) + 1; cab[a[i] + '|' + b[i]] = (cab[a[i] + '|' + b[i]] || 0) + 1; } for (var k in cab) { var p = cab[k] / n, q = k.split('|'); v += p * Math.log(p * n * n / (ca[q[0]] * cb[q[1]])); } return v; }
  var rng = new P.RNG(3);
  function pval(R, key) {
    var tb = bins(R.map(function (r) { return r.t; }), 6), y = key === 'a' ? R.map(function (r) { return r.a; }) : bins(R.map(function (r) { return r.s; }), 4), obs = mi(tb, y), ge = 0;
    for (var t = 0; t < 150; t++) { rng.shuffle(tb); if (mi(tb, y) >= obs - 1e-12) ge++; }
    return (ge + 1) / 151;
  }
  var pa = pval(rows.elite, 'a'), ps = pval(rows.elite, 's'), qa = pval(rows.other, 'a'), qs = pval(rows.other, 's');
  print('timing: elite n=' + rows.elite.length + ' p(action)=' + pa.toFixed(3) + ' p(strength)=' + ps.toFixed(3) + '; beginner/intermediate n=' + rows.other.length + ' p(action)=' + qa.toFixed(3) + ' p(strength)=' + qs.toFixed(3));
  ok(pa > 0.005 && ps > 0.005, 'Elite think time independent of action and strength');
  ok(qa < 0.05 || qs < 0.05, 'weaker tiers keep their timing tells');
})();

/* ---- 2. preflop exploitation */
var X = P.Elite.pfx;
(function () {
  // a 13-number role stat [n, O f/c/r/a, E f/c/r/a, V f/c/r/a] with observed = expected: the gate stays shut
  ok(X.delta([40, 10, 20, 6, 4, 10, 20, 6, 4, 7.5, 10, 5.1, 3.6]) === null, 'gate shut for an equilibrium player');
  ok(X.delta([3, 3, 0, 0, 0, 1, 1, 0.5, 0.5, 0.2, 0.2, 0.2, 0.2]) === null, 'gate shut below the minimum sample');
  var d = X.delta([40, 36, 2, 1, 1, 20, 10, 6, 4, 10, 7.5, 5.1, 3.6]);
  ok(d && d.d[0] > 0.5, 'over-folder: positive fold shift (' + (d && d.d[0].toFixed(2)) + ')');
})();
function play(tiers, archs, opp, hands, depth, cfg) {
  // seat 0 = Elite predator; seat 1 = a fixed preflop policy
  var g = game(tiers, archs, 21, depth), D = P.EliteDiag = {}, recs = [];
  D.onDecision = function (o) { if (o.bot.seat === 0 && o.game.state.hand.street === 0) { recs.push({ pfx: D.pfx, probs: o.res && o.res.probs, toCall: En.legal(o.game.state).toCall, path: o.path }); } D.pfx = null; };
  for (var k = 0; k < hands; k++) {
    for (var s = 0; s < 2; s++) { g.state.seats[s].stack = depth * 50; g.state.seats[s].busted = false; }
    g.startHand();
    var h = g.state.hand, guard = 0;
    while (!h.done && guard++ < 300) {
      var seat = g.toAct(), a;
      if (seat === 1) a = opp(g, seat); else a = g.decideBot().action;
      g.apply(a);
    }
  }
  P.EliteDiag = undefined;
  return { g: g, recs: recs };
}
function jamAny(g, seat) { var L = En.legal(g.state), h = g.state.hand; if (h.street > 0) return L.toCall ? { type: 'fold' } : { type: 'check' }; if (L.canRaise) return { type: 'raise', to: L.maxTo }; return L.toCall ? { type: 'fold' } : { type: 'check' }; }
function foldBB(g, seat) { var L = En.legal(g.state), h = g.state.hand, ho = h.holes[seat], pc = P.Ranges.huPercentile[C.classOf(ho[0], ho[1])];
  if (h.street > 0 || L.toCall === 0) return L.toCall ? { type: 'fold' } : { type: 'check' };
  if (seat === h.bbSeat) return pc < 0.08 ? { type: 'call' } : { type: 'fold' };
  return pc < 0.3 ? { type: 'raise', to: Math.min(L.maxTo, 125) } : { type: 'fold' }; }
(function () {
  var r = play(['elite', 'intermediate'], ['predator', null], jamAny, 120, 20);
  var vj = r.recs.filter(function (x) { return x.path === 'pre:allin-chart'; }), late = vj.slice(vj.length >> 1), p0 = 0, p1 = 0, nb = 0;
  late.forEach(function (x) { if (x.pfx && x.pfx.callOff) { p0 += x.pfx.s0.c; p1 += x.pfx.pi.c; nb++; } });
  print('vs jam-any-two: ' + vj.length + ' all-ins faced; late call-off chart ' + (nb ? (p0 / nb * 100).toFixed(1) : '-') + '% -> ' + (nb ? (p1 / nb * 100).toFixed(1) : '-') + '%');
  // (margin 0.15 -> 0.12 with CONFIG.pfxStepN: capped steps bank exploit budget a little slower, 43.6% -> 42.5% here)
  ok(nb > 10 && p1 / nb > p0 / nb + 0.12, 'call-off widens against a jam-any-two opponent');
  var B = r.g.eliteView(0).world().elite.pfxB;
  ok(B && B.spent <= B.loan0 + B.credited + 1e-6, 'total exposure within loan + credited gains');
})();
(function () {
  var r = play(['elite', 'intermediate'], ['predator', null], foldBB, 160, 20);
  var fi = r.recs.filter(function (x) { return x.toCall > 0 && x.toCall <= 25 && x.pfx; }), late = fi.slice(fi.length >> 1), s0 = 0, s1 = 0;
  late.forEach(function (x) { s0 += (x.pfx.s0.r || 0) + (x.pfx.s0.a || 0); s1 += (x.pfx.pi.r || 0) + (x.pfx.pi.a || 0); });
  print('vs 92% BB folder: SB first-in decisions with a read ' + fi.length + '; late raise+jam ' + (late.length ? (s0 / late.length * 100).toFixed(1) : '-') + '% -> ' + (late.length ? (s1 / late.length * 100).toFixed(1) : '-') + '%');
  ok(late.length > 10 && s1 > s0 * 1.2, 'steals widen against an over-folding big blind');
})();
(function () {
  P.Elite.CONFIG.noExploit = true;
  var r = play(['elite', 'intermediate'], ['predator', null], jamAny, 40, 20);
  P.Elite.CONFIG.noExploit = false;
  ok(r.recs.every(function (x) { return !x.pfx; }), 'noExploit: no preflop deviation');
})();
print((fails ? fails + ' FAILED' : 'ALL OK') + ' (' + ((Date.now() - t0) / 1000).toFixed(1) + 's)');
