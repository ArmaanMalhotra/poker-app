/* Headless tournament simulator: jsc sim/tourney_sim.js -- n=200 tiers=B,B,I,I,A seed=1
   Plays bot-only tournaments (duplicate seating: each seed rotated through all seats (table size = number of tiers, e.g. tiers=B,B,I,I,A,E,B for 7-handed)) and reports finish
   positions, ROI and how often each tier finishes above another, plus how play changes by stage. */
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker;
var ARGS0 = 0;
var args = {};
(typeof arguments !== 'undefined' ? arguments : scriptArgs).forEach(function (a) { var kv = a.split('='); args[kv[0]] = kv[1]; });
if (args.nopsy === '1') P.TourneyPsyche.CONFIG.psyche = false;
var N = +(args.n || 100), SEED = +(args.seed || 1), SCALE = +(args.scale || 0.6);
var TMAP = { B: 'beginner', I: 'intermediate', A: 'advanced', E: 'elite' };
var LINEUP = (args.tiers || 'B,B,I,I,A').split(',').map(function (t) { return TMAP[t] || t; });
var NP = LINEUP.length; // table size
var tiers = ['beginner', 'intermediate', 'advanced', 'elite'];
var agg = {}, pair = {}, handsTot = 0, stageAgg = {}, archAgg = {};
tiers.forEach(function (t) { agg[t] = { n: 0, place: 0, prize: 0, wins: 0, cash: 0 }; });
var t0 = Date.now();
for (var d = 0; d < N; d++) {
  var seed = SEED * 100003 + Math.floor(d / NP), rot = d % NP, lineup = [];
  for (var i = 0; i < NP; i++) lineup.push(LINEUP[(i + rot) % NP]);
  var g = new P.Game({ mode: 'sim', format: 'tourney', seed: seed, humanSeat: -1, tiers: lineup, trialScale: SCALE });
  var guardH = 0;
  while (g.liveCount() > 1 && guardH++ < 400) {
    g.startHand();
    var st = g.state, h = st.hand;
    var guard = 0;
    while (!h.done && guard++ < 300) {
      var seat = h.toAct, tour = P.Tourney.situation(st, seat);
      var dec = g.decideBot();
      if (h.street === 0) { // preflop aggression by stage
        var key = tour.stage + ':' + (args.byarch ? g.bots[seat].arch : g.bots[seat].tier), S = stageAgg[key] || (stageAgg[key] = { dec: 0, vol: 0, jam: 0 });
        S.dec++; if (dec.action.type !== 'fold' && dec.action.type !== 'check') S.vol++;
        if (dec.action.type === 'raise' && dec.action.to >= st.seats[seat].stack + h.p[seat].bet) S.jam++;
      }
      g.apply(dec.action);
    }
  }
  handsTot += g.state.handNo;
  for (i = 0; i < NP; i++) {
    var b = g.bots[i], t = b.tier, pl = g.placeOf(i), A = agg[t];
    A.n++; A.place += pl; A.prize += g.prizeOf(i); if (pl === 1) A.wins++; if (pl <= 2) A.cash++;
    var R = archAgg[b.arch] || (archAgg[b.arch] = { n: 0, place: 0, prize: 0 }); R.n++; R.place += pl; R.prize += g.prizeOf(i);
    for (var j = 0; j < NP; j++) {
      var tj = g.bots[j].tier; if (j === i || tj === t) continue;
      pair[t + '|' + tj] = (pair[t + '|' + tj] || 0) + 1;
      if (pl < g.placeOf(j)) pair[t + '>' + tj] = (pair[t + '>' + tj] || 0) + 1;
    }
  }
}
print('=== ' + N + ' tournaments, lineup ' + LINEUP.join(',') + ', avg hands ' + (handsTot / N).toFixed(0) + ', ' + ((Date.now() - t0) / 1000).toFixed(0) + 's');
tiers.forEach(function (t) { var A = agg[t]; if (A.n) print(t + ': avg place ' + (A.place / A.n).toFixed(2) + ', win ' + (100 * A.wins / A.n).toFixed(0) + '%, top-2 ' + (100 * A.cash / A.n).toFixed(0) + '%, ROI ' + (100 * (A.prize / A.n - 1000) / 1000).toFixed(0) + '%'); });
tiers.forEach(function (a) { tiers.forEach(function (b) { if (tiers.indexOf(a) > tiers.indexOf(b) && pair[a + '|' + b]) print('P(' + a + ' finishes above ' + b + ') = ' + (100 * (pair[a + '>' + b] || 0) / pair[a + '|' + b]).toFixed(1) + '%'); }); });
Object.keys(stageAgg).sort().forEach(function (k) { var S = stageAgg[k]; if (S) print('stage ' + k + ': preflop decisions ' + S.dec + ', voluntary ' + (100 * S.vol / S.dec).toFixed(0) + '%, jams ' + (100 * S.jam / S.dec).toFixed(0) + '%'); });
for (var k in archAgg) { var R = archAgg[k]; print('  ' + (k + '            ').slice(0, 12) + ' n=' + R.n + ' avg place ' + (R.place / R.n).toFixed(2) + ' ROI ' + (100 * (R.prize / R.n - 1000) / 1000).toFixed(0) + '%'); }
