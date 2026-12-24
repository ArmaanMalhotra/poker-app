/* Tournament checks: jsc sim/test_tourney.js */
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js', 'js/learn.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker, T = P.Tourney, fails = 0;
function ok(c, msg) { if (!c) { fails++; print('FAIL ' + msg); } }
function near(a, b, tol, msg) { ok(Math.abs(a - b) <= tol, msg + ' (' + a.toFixed(4) + ' vs ' + b + ')'); }

// ICM
var e = T.icmEquity([4000, 2500, 2500, 1000], [0.5, 0.3, 0.2]);
near(e[0], 0.335, 0.002, 'ICM 4000'); near(e[3], 0.131, 0.002, 'ICM 1000');
near(e.reduce(function (a, b) { return a + b; }, 0), 1, 1e-9, 'ICM sums to 1');
var eq5 = T.icmEquity([1, 1, 1, 1, 1], [4000, 1000]); near(eq5[2], 1000, 1e-6, 'equal stacks equal equity');

// full tournaments: chip conservation, levels, antes, places, prizes, save/restore
var tours = 0, anteSeen = 0, maxLevel = 0;
for (var t = 0; t < 40; t++) {
  var g = new P.Game({ mode: ['beginner', 'intermediate', 'advanced', 'mixed'][t % 4], format: 'tourney', seed: 777 + t, humanSeat: -1, tiers: ['beginner', 'intermediate', 'advanced', 'beginner', 'intermediate'], trialScale: 0.4 });
  var total = 5 * g.tour.stack, guardH = 0;
  while (g.liveCount() > 1 && guardH++ < 500) {
    g.startHand();
    var st = g.state, h = st.hand;
    var lv = g.tour.levels[P.Engine.levelIndex(st, st.handNo)];
    ok(st.bb === lv[1] && st.ante === lv[2], 'blinds follow the schedule at hand ' + st.handNo);
    maxLevel = Math.max(maxLevel, st.level);
    h.actions.forEach(function (a) { if (a.type === 'ante') { anteSeen++; ok(a.seat === h.bbSeat, 'ante posted by the big blind'); } });
    if (st.handNo === 15 && t === 0) { // save / restore mid-tournament
      var j = JSON.parse(JSON.stringify(g.toJSON())); var g2 = P.Game.fromJSON(j);
      ok(g2.isTourney() && g2.tour.prizes[0] === 4000 && g2.state.tour.handsPerLevel === g.tour.handsPerLevel, 'restore keeps the tournament');
    }
    var guard = 0;
    while (!h.done && guard++ < 300) g.apply(g.decideBot().action);
    var sum = st.seats.reduce(function (a, s) { return a + s.stack; }, 0);
    ok(sum === total, 'chips conserved (hand ' + st.handNo + ': ' + sum + ')');
  }
  tours++;
  var places = g.state.seats.map(function (s) { return s.place; }).sort();
  ok(places.join() === '1,2,3,4,5', 'places 1-5 assigned once each: ' + places.join());
  var prizes = 0; for (var s = 0; s < 5; s++) prizes += g.prizeOf(s);
  ok(prizes === 5000, 'prizes paid = pool');
  var win = g.finishOrder()[0]; ok(g.state.seats[win.seat].stack === total, 'winner holds every chip');
  for (s = 0; s < 5; s++) ok(!!g.bots[s].t, 'dials created');
}
ok(anteSeen > 0, 'antes were posted'); ok(maxLevel >= 4, 'reached ante levels');
// felt bubble factor: heads-up = 1, advanced = true value
var g3 = new P.Game({ mode: 'mixed', format: 'tourney', seed: 5, humanSeat: -1, tiers: ['advanced', 'beginner', 'beginner', 'beginner', 'beginner'] });
g3.state.seats.forEach(function (x, i) { if (i > 2) { x.busted = true; x.stack = 0; } });
g3.state.seats[0].stack = g3.state.seats[1].stack = g3.state.seats[2].stack = 1000;
var bf = T.bubbleFactor(g3.state, 0, 1); near(bf, 1.25, 0.02, 'BF 3-left 80/20');
// learner situation renders for tournaments
ok(typeof P.Learn.render === 'function', 'learn loaded');
print('tournaments ' + tours + ', antes ' + anteSeen + ', max level ' + maxLevel + ', ' + (fails ? fails + ' FAILURES' : 'all OK'));
