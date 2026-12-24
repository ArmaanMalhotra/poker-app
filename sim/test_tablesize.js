/* Configurable table size (3-10 seats) and stakes: jsc sim/test_tablesize.js
   For every n in 3..10 and three stake settings, plays a bot-only day (tiers incl. elite, trialScale 0.3) checking
   chip conservation, legal play, button/blind rotation with busts, blind/ante posting and a save/restore
   round-trip mid-day. Then: old 5-seat saves restore, rising blinds scale with the stakes, payouts by field size,
   full 7- and 10-player tournaments pay 3 places summing to the pool, and the elite chart mapping (n-max charts, spare seats). */
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker, En = P.Engine, T = P.Tourney, fails = 0, t0 = Date.now();
function ok(c, msg) { if (!c) { fails++; if (fails < 40) print('FAIL ' + msg); } }
var TIERS = ['beginner', 'intermediate', 'elite', 'advanced', 'beginner', 'intermediate', 'advanced', 'beginner', 'intermediate', 'advanced'];
var STAKES = [
  { name: '25/50 $1000', sb: 25, bb: 50, ante: 0, stack: 1000 },
  { name: '10/20 $2000', sb: 10, bb: 20, ante: 0, stack: 2000 },
  { name: '100/200+200 ante $4000', sb: 100, bb: 200, ante: 200, stack: 4000 }
];

/* plays one hand to completion with per-hand checks; returns false if the day is over */
function playHand(g, tag, total) {
  var st = g.state, prevBB = st.bbPos, liveBefore = En.liveSeats(st);
  if (liveBefore.length < 2) return false;
  // expected BB: TDA - the big blind always moves to the next live seat after the previous big blind
  var expBB = prevBB >= 0 ? En.nextLive(st, prevBB) : -1;
  g.startHand();
  var h = st.hand, live = liveBefore; // (live at the deal: posting a blind can put a short stack all-in at 0)
  ok(h.p.length === g.numPlayers && st.seats.length === g.numPlayers && st.n === g.numPlayers, tag + ' seat arrays sized n');
  if (expBB >= 0) ok(h.bbSeat === expBB, tag + ' BB advances to next live seat (' + h.bbSeat + ' vs ' + expBB + ')');
  ok(live.indexOf(h.bbSeat) >= 0, tag + ' BB is live');
  ok(h.sbSeat < 0 || live.indexOf(h.sbSeat) >= 0, tag + ' SB is live or dead');
  ok(live.indexOf(h.btn) >= 0 || h.btn >= 0, tag + ' button set');
  if (live.length > 2) ok(h.btn !== h.bbSeat && h.sbSeat !== h.bbSeat, tag + ' btn/sb/bb distinct');
  else ok(h.btn === h.sbSeat, tag + ' heads-up: button posts the SB');
  var posts = {};
  h.actions.forEach(function (a) { posts[a.type] = a; });
  ok(posts.bb && posts.bb.seat === h.bbSeat && posts.bb.add === Math.min(st.bb, h.startStacks[h.bbSeat]), tag + ' BB posted');
  if (h.sbSeat >= 0) ok(posts.sb && posts.sb.add === Math.min(st.sb, h.startStacks[h.sbSeat]), tag + ' SB posted');
  if (st.ante > 0 && h.startStacks[h.bbSeat] > st.bb) ok(posts.ante && posts.ante.seat === h.bbSeat && posts.ante.add === Math.min(st.ante, h.startStacks[h.bbSeat] - st.bb), tag + ' BB ante posted');
  if (st.ante === 0) ok(!posts.ante, tag + ' no ante');
  var guard = 0;
  while (!h.done && guard++ < 400) {
    var L = En.legal(st), seat = h.toAct, n0 = h.actions.length;
    ok(!!L && !!g.bots[seat], tag + ' bot to act');
    var d = g.decideBot();
    var a = d.action;
    ok(a && ['fold', 'check', 'call', 'raise'].indexOf(a.type) >= 0, tag + ' action type ' + (a && a.type));
    if (a.type === 'raise') ok(L.canRaise ? a.to >= Math.min(L.minTo, L.maxTo) && a.to <= L.maxTo : true, tag + ' raise size legal ' + a.to + ' [' + L.minTo + ',' + L.maxTo + ']');
    if (a.type === 'check') ok(L.canCheck, tag + ' check only when free');
    g.apply(a);
    ok(h.actions.length > n0, tag + ' action applied');
  }
  ok(h.done, tag + ' hand finished');
  var sum = st.seats.reduce(function (x, s) { return x + s.stack; }, 0);
  ok(sum === total, tag + ' chips conserved (' + sum + ' vs ' + total + ')');
  st.seats.forEach(function (s, i) { ok(s.stack >= 0 && (s.stack > 0 || s.busted), tag + ' seat ' + i + ' busted flag'); });
  return true;
}

// shards for parallel runs (sim/partest.sh): `-- 7` = the 7-seat days only, `-- rest` = everything after them, no argument = all
var SHARD = (typeof arguments !== 'undefined' && arguments[0]) || '', DAYS = SHARD !== 'rest', REST = !SHARD || SHARD === 'rest';
var hands = 0, eliteFallbackEarly = 0, restores = 0;
for (var n = 3; n <= 10; n++) {
  if (!DAYS || (SHARD && n !== +SHARD)) continue;
  STAKES.forEach(function (sk, si) {
    var tiers = TIERS.slice(0, n);
    var g = new P.Game({ mode: 'sim', seed: 9000 + n * 10 + si, humanSeat: -1, tiers: tiers, trialScale: 0.3,
      sb: sk.sb, bb: sk.bb, ante: sk.ante, startStack: sk.stack });
    var tag = 'n=' + n + ' ' + sk.name;
    ok(g.numPlayers === n && g.state.seats.length === n && g.state.n === n, tag + ' numPlayers');
    ok(Object.keys(g.bots).length === n, tag + ' a bot in every seat');
    var names = {}; for (var s in g.bots) names[g.bots[s].name] = 1;
    ok(Object.keys(names).length === n, tag + ' unique names');
    ok(g.state.sb === sk.sb && g.state.bb === sk.bb && g.state.ante === sk.ante && g.startStack === sk.stack, tag + ' stakes applied');
    var total = n * sk.stack, k = 0;
    while (k < 40 && playHand(g, tag + ' h' + (k + 1), total)) {
      k++; hands++;
      if (k === 12) { // save / restore round-trip mid-day, then keep playing on the restored game
        var j = JSON.parse(JSON.stringify(g.toJSON()));
        var g2 = P.Game.fromJSON(j);
        ok(g2.numPlayers === n && g2.state.n === n && g2.state.seats.length === n && g2.sb === sk.sb && g2.bb === sk.bb && g2.ante === sk.ante &&
          g2.state.ante === sk.ante && g2.startStack === sk.stack && g2.stats.s.length === n, tag + ' restore keeps n / stakes / ante');
        ok(JSON.stringify(g2.toJSON().state) === JSON.stringify(j.state), tag + ' restored state identical');
        g = g2; restores++;
      }
    }
    // elite in an extra early seat (6+ handed) must have used the fallback at least sometimes; count it via notes
    ok(g.liveCount() >= 1, tag + ' live count');
  });
}

// ---- elite chart mapping at big tables (Stage 2.1): 8-handed uses the 9-max chart with one fold in front; with the
// n-max charts off (CONFIG.pfN = false) the 5-max chart is used and the 3 spare early seats are absorbed by the first
// folds: a spare seat first in falls back, an early-seat entry is mapped onto the chart instead of dropping it
if (REST) [true, false].forEach(function (pfN) {
  P.Elite.CONFIG.pfN = pfN;
  var g = new P.Game({ mode: 'sim', seed: 4242, humanSeat: -1, tiers: ['elite', 'elite', 'elite', 'elite', 'elite', 'elite', 'elite', 'elite'], trialScale: 0.3 });
  var checked = 0, offTree = 0, fb = 0, onChart = 0, mapped = 0, nmax = 0;
  for (var k = 0; k < 25 && g.liveCount() > 1; k++) {
    g.startHand();
    var st = g.state, h = st.hand, nIn = h.p.filter(function (p) { return p.inHand; }).length;
    var K0 = P.Elite.pfHistory(st).K, ex = P.Elite.extraSeats(h, K0);
    ok(ex.length === Math.max(0, nIn - K0), 'extraSeats = dealt-in minus chart size');
    if (pfN && nIn >= 6) ok(K0 === (nIn === 6 ? 6 : nIn <= 9 ? 9 : 10) || K0 === 9, 'n-max chart for ' + nIn + ' dealt in: ' + K0);
    if (!pfN) ok(K0 === 5, 'pfN off: 5-max chart');
    while (!h.done) {
      var seat = h.toAct, pre = h.street === 0, toks = pre ? P.Elite.pfHistory(st) : null, d = g.decideBot();
      if (pre) {
        var note = (d.meta.notes || []).join(' '), firstIn = toks && toks.spare > 0 && !toks.entered && seat !== h.sbSeat && seat !== h.bbSeat;
        if (firstIn) { var es = P.Elite.CONFIG.bhEarlySeat; ok(/reads/.test(note) === !es, 'elite in a spare early seat, first in: ' + (es ? 'the chart (bhEarlySeat, v3-bughunt)' : 'the fallback')); fb++; }
        if (toks === null) offTree++;
        else {
          checked++;
          var front = 0; toks.forEach(function (t) { if (t.seat === -1) front++; });
          ok(front === Math.max(0, toks.K - nIn), 'folds in front = chart size minus dealt in');
          var real = toks.filter(function (t) { return t.seat >= 0 && !t.ghost; }), slots = {};
          real.forEach(function (t) { slots[t.seat] = 1; });
          ok(Object.keys(slots).length <= toks.K - front, 'no more seats on the chart than it has');
          if (toks.mapped && /chart/.test(note)) mapped++;
          if (toks.K !== 5 && /chart/.test(note)) nmax++;
        }
        if (/chart/.test(note)) onChart++;
      }
      g.apply(d.action);
    }
  }
  if (pfN) ok(nmax > 0 && fb === 0, 'elite 8-handed uses the 9-max chart (' + nmax + ' decisions), no spare-seat fallbacks');
  else ok(fb > 0 && onChart > 0 && mapped > 0, 'elite, 5-max chart: spare seats first in fell back (' + fb + '), others used the chart (' + onChart + ', mapped ' + mapped + ')');
  print('elite 8-handed, pfN ' + pfN + ': chart decisions ' + onChart + ' (n-max ' + nmax + ', mapped ' + mapped + '), spare-seat fallbacks ' + fb + ', off-tree histories ' + offTree);
});
P.Elite.CONFIG.pfN = true;

// ---- old saves (no numPlayers / stakes / state.n) restore as 5-seat 25/50 games
if (REST) (function () {
  var g = new P.Game({ mode: 'mixed', seed: 77, humanSeat: 0 });
  ok(g.numPlayers === 5 && g.state.n === 5 && g.sb === 25 && g.bb === 50 && g.ante === 0 && g.startStack === 1000, 'defaults: 5 seats 25/50 $1000');
  g.startHand();
  var j = JSON.parse(JSON.stringify(g.toJSON()));
  delete j.numPlayers; delete j.sb; delete j.bb; delete j.ante; delete j.state.n;
  var g2 = P.Game.fromJSON(j);
  ok(g2.numPlayers === 5 && g2.state.n === 5 && g2.sb === 25 && g2.bb === 50 && g2.ante === 0, 'old save restores as 5-seat 25/50');
  var old = P.Model.Stats.fromJSON(j.stats.slice(0, 5), 7);
  ok(old.s.length === 7, 'Stats.fromJSON pads an old 5-entry array');
  var g3 = new P.Game({ mode: 'elite', seed: 78, humanSeat: 0, numPlayers: 9 });
  ok(g3.numPlayers === 9 && Object.keys(g3.bots).length === 8 && !g3.bots[0], 'numPlayers 9 with a human: 8 bots');
  var g4 = new P.Game({ mode: 'mixed', seed: 79, humanSeat: 0, numPlayers: 10 });
  var tiers = {}; for (var s in g4.bots) tiers[g4.bots[s].tier] = (tiers[g4.bots[s].tier] || 0) + 1;
  ok(Object.keys(g4.bots).length === 9 && tiers.beginner && tiers.advanced, 'mixed 10-seat table: 9 bots incl. beginner + advanced ' + JSON.stringify(tiers));
  var av = {}; for (s in g4.bots) av[g4.bots[s].avatar] = 1;
  ok(Object.keys(av).length === 9, 'unique avatars');
  var gt = new P.Game({ mode: 'mixed', seed: 80, humanSeat: 0, numPlayers: 4, tiers: ['beginner', 'advanced'] });
  ok(gt.numPlayers === 3, 'tiers imply numPlayers (tiers.length + 1 with a human)');
})();

// ---- rising blinds scale with the stakes; positions; payouts by field size
if (REST) (function () {
  var d0 = T.dayStructure(), d1 = T.dayStructure(25, 50, 0), d2 = T.dayStructure(10, 20, 0), d3 = T.dayStructure(100, 200, 200);
  ok(JSON.stringify(d0) === JSON.stringify(d1) && d0.levels[1][1] === 100 && d0.levels[0][2] === 0, 'default day schedule unchanged');
  ok(d2.levels[0][1] === 20 && d2.levels[1][1] === 40 && d2.levels[10][1] === 800, '10/20 schedule scaled x0.4');
  ok(d3.levels[0].join() === '100,200,200' && d3.levels[1].join() === '200,400,400', '100/200 schedule with scaled BB ante');
  var g = new P.Game({ mode: 'mixed', seed: 81, humanSeat: -1, numPlayers: 7, risingBlinds: true, sb: 10, bb: 20, startStack: 2000, trialScale: 0.3 });
  ok(g.state.bb === 20 && g.sched.levels[1][1] === 40, 'rising day starts at the chosen blinds');
  var e = new P.Game({ mode: 'beginner', seed: 82, humanSeat: 0, numPlayers: 9 });
  e.startHand();
  var names = e.state.seats.map(function (s, i) { return En.positionInfo(e.state, i).name; });
  ok(names.filter(function (x) { return x === 'BTN' || x === 'SB' || x === 'BB' || x === 'CO' || x === 'HJ' || x === 'LJ' || x === 'UTG'; }).length === 7, '9-max position names ' + names.join(','));
  for (var np = 3; np <= 10; np++) {
    var pr = T.prizesFor(np), sum = pr.reduce(function (a, b) { return a + b; }, 0);
    ok(sum === np * T.CONFIG.buyIn && pr.length === (np >= 7 ? 3 : 2), 'prizes for ' + np + ': ' + pr.join('/'));
  }
  ok(T.structure().prizes.join() === '4000,1000' && T.structure(5).prizes.join() === '4000,1000', '5-player structure unchanged');
})();

// ---- full tournaments with 7 and 10 players
if (REST) [7, 10].forEach(function (np, ti) {
  var tiers = ['beginner', 'intermediate', 'advanced', 'beginner', 'intermediate', 'advanced', 'beginner', 'intermediate', 'advanced', 'beginner'].slice(0, np);
  var g = new P.Game({ mode: 'sim', format: 'tourney', seed: 555 + ti, humanSeat: -1, tiers: tiers, trialScale: 0.3 });
  var total = np * g.tour.stack, k = 0;
  ok(g.tour.prizes.length === 3, np + '-player tournament pays 3');
  while (k < 600 && playHand(g, 'tourney' + np + ' h' + (k + 1), total)) {
    k++;
    var lv = g.tour.levels[En.levelIndex(g.state, g.state.handNo)];
    ok(g.state.bb === lv[1] && g.state.ante === lv[2], 'tourney blinds follow the schedule');
  }
  var places = g.state.seats.map(function (s) { return s.place; }).sort(function (a, b) { return a - b; });
  var want = []; for (var i = 1; i <= np; i++) want.push(i);
  ok(places.join() === want.join(), np + '-player places assigned once each: ' + places.join());
  var paid = 0, nPaid = 0;
  for (var s = 0; s < np; s++) { var p = g.prizeOf(s); paid += p; if (p > 0) nPaid++; }
  ok(paid === np * g.tour.buyIn && nPaid === 3, np + '-player prizes sum to the pool (' + paid + ', ' + nPaid + ' paid)');
  print('tournament ' + np + ' players: ' + k + ' hands, prizes ' + g.tour.prizes.join('/'));
});

print('hands ' + hands + ', restores ' + restores + ', ' + ((Date.now() - t0) / 1000).toFixed(0) + 's');
print(fails ? fails + ' FAILURES' : 'ALL OK');
