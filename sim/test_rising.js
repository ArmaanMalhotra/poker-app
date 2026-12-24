/* Day mode with rising blinds: jsc sim/test_rising.js */
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js', 'js/learn.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker, fails = 0, handsTot = 0, maxLv = 0, days = 30, plainHands = 0;
function ok(c, msg) { if (!c) { fails++; if (fails < 20) print('FAIL ' + msg); } }
function play(rising, seed) {
  var g = new P.Game({ mode: 'mixed', format: 'day', risingBlinds: rising, seed: seed, humanSeat: -1, tiers: ['beginner', 'intermediate', 'advanced', 'beginner', 'intermediate'], trialScale: 0.4 });
  var n = 0;
  while (g.liveCount() > 1 && n++ < 400) {
    g.startHand();
    var st = g.state, h = st.hand;
    if (rising) {
      var lv = g.sched.levels[P.Engine.levelIndex(st, st.handNo)];
      ok(st.bb === lv[1] && st.ante === 0, 'blinds follow the day schedule at hand ' + st.handNo);
      ok(!st.tour && !g.isTourney(), 'still a day, not a tournament');
      maxLv = Math.max(maxLv, st.level);
      if (st.handNo === 25 && seed === 100) {
        var g2 = P.Game.fromJSON(JSON.parse(JSON.stringify(g.toJSON())));
        ok(g2.sched && g2.state.sched && g2.state.bb === g.state.bb && g2.sched.handsPerLevel === g.sched.handsPerLevel, 'restore keeps rising blinds (bb ' + g2.state.bb + ')');
      }
    } else ok(st.bb === 50 && !st.sched, 'plain day keeps 25/50');
    var guard = 0;
    while (!h.done && guard++ < 300) g.apply(g.decideBot().action);
    ok(st.seats.reduce(function (a, s) { return a + s.stack; }, 0) === 5000, 'chips conserved');
  }
  return n;
}
for (var d = 0; d < days; d++) handsTot += play(true, 100 + d);
for (d = 0; d < 10; d++) plainHands += play(false, 100 + d);
print('rising: avg ' + (handsTot / days).toFixed(0) + ' hands to one player left, max level ' + maxLv + '; plain (400-hand cap): avg ' + (plainHands / 10).toFixed(0));
print(fails ? fails + ' FAILURES' : 'ALL OK');
