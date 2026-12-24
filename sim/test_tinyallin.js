/* Tiny all-ins (CONFIG.tinyAllIn): jsc sim/test_tinyallin.js
   Elite facing a small preflop all-in prices the call exactly (amount to call vs the real pot, the shover's push/fold range at
   its own depth, players behind, ICM) instead of reading the chart at the depth of the largest live stack, clamped to 6bb.
   1. The spots from the user's hands (5-player tournament, 20bb, antes, Elite last to act in the big blind) call; with
      tinyAllIn off the bug reproduces (95o / 64s fold).
   2. Clear folds still fold: 72o vs a 15bb shove with players behind on the bubble (not a small all-in: unchanged path),
      72o in the CO vs a 3bb shove with three players behind, 72o in the SB vs a 3bb shove with the BB behind on the
      bubble (AJo calls there).
   3. Scope: a 20bb heads-up jam and a 200bb heads-up jam never take the new path; the switch off restores the old path.
   Parts 1-3 run with the tournament solve off (CONFIG.icm.pf, v3-icm), which otherwise decides these spots first; part 4 repeats
   the tournament spots with it on: same calls and folds (AJo may also jam to isolate, so it is checked as never folding). */
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker, C = P.Cards, En = P.Engine, CFG = P.Elite.CONFIG, fails = 0;
P.EliteBench = { iterCap: true, capScale: 0.25 };
function ok(c, msg) { if (!c) { fails++; print('FAIL ' + msg); } else print('ok   ' + msg); }

/* o: { n (seats, default 5), level (0-based blind level), stacks: {POS: bb}, busted: [POS..], hero: POS, hole, line: [[POS, 'f'|'c'|'a'|raise-to bb]],
   conf: CONFIG overrides, cash: true for a day (cash) table, depth: start stack (bb) }. Positions are named from the big
   blind backwards over the live seats: BB, SB, BTN, CO, UTG (heads-up: SB, BB). */
function spot(o) {
  var n = o.n || 5, opts = { mode: 'sim', format: o.cash ? 'day' : 'tourney', seed: 11, humanSeat: -1, tiers: Array(n).fill('elite'), archs: Array(n).fill('machine'), trialScale: 0.3 };
  if (o.cash) { opts.sb = 50; opts.bb = 100; opts.startStack = (o.depth || 100) * 100; }
  function mk() { var g = new P.Game(opts); g.state.handNo = (o.level || 0) * 10; return g; }
  var NAMES = ['BB', 'SB', 'BTN', 'CO', 'UTG'];
  function posMap(g, h) { // seat by position name, from the BB backwards over the seats dealt in
    var m = {}, live = [], k, s;
    for (k = 1; k <= n; k++) { s = (h.bbSeat + k) % n; if (h.p[s].inHand) live.push(s); }
    if (live.length === 2) { m.SB = h.sbSeat; m.BB = h.bbSeat; return m; }
    for (k = 0; k < live.length; k++) m[NAMES[k]] = live[live.length - 1 - k];
    return m;
  }
  var bustN = (o.busted || []).length;
  // first pass: which seats get which position (busting seats changes the order; bust the seats right after the BB)
  var g0 = mk(), bust = [];
  if (bustN) { var b0 = mk(); b0.startHand(); for (var q = 1; q <= bustN; q++) bust.push((b0.state.hand.bbSeat + q) % n); }
  bust.forEach(function (s) { g0.state.seats[s].stack = 0; g0.state.seats[s].busted = true; });
  g0.startHand();
  var map = posMap(g0, g0.state.hand), g = mk(), bb = g.state.bb;
  bust.forEach(function (s) { g.state.seats[s].stack = 0; g.state.seats[s].busted = true; });
  var bbLv = g0.state.bb;
  for (var p in o.stacks) g.state.seats[map[p]].stack = Math.round(o.stacks[p] * bbLv);
  g.startHand();
  var h = g.state.hand; bb = g.state.bb;
  var map2 = posMap(g, h); for (var p2 in map) if (map2[p2] !== map[p2]) throw new Error('position map moved');
  var hero = map[o.hero], used = {};
  var mine = o.hole.match(/../g).map(function (c) { return C.parseCard(c); }); mine.forEach(function (c) { used[c] = 1; });
  for (var s2 = 0; s2 < n; s2++) { if (s2 === hero) { h.holes[s2] = mine; continue; } var ph = []; for (var c = 51; c >= 0 && ph.length < 2; c--) if (!used[c]) { ph.push(c); used[c] = 1; } h.holes[s2] = ph; }
  o.line.forEach(function (a) {
    if (h.toAct !== map[a[0]]) throw new Error('order: expected ' + a[0] + ' (seat ' + map[a[0]] + ') got seat ' + h.toAct);
    var L = En.legal(g.state);
    if (a[1] === 'f') g.apply({ type: 'fold' }); else if (a[1] === 'c') g.apply({ type: L.toCall ? 'call' : 'check' }); else if (a[1] === 'a') g.apply({ type: 'raise', to: L.maxTo }); else g.apply({ type: 'raise', to: Math.round(a[1] * bb) });
  });
  if (h.toAct !== hero) throw new Error('hero not to act');
  var save = {}, had = {}, k; for (k in o.conf || {}) { had[k] = k in CFG; save[k] = CFG[k]; CFG[k] = o.conf[k]; }
  var d, bfv = P.Tourney.bubbleFactor(g.state, hero, h.lastAggressor);
  try { P.EliteDiag = {}; d = P.Elite.decide(g.bots[hero], g.eliteView(hero)); d.path = P.EliteDiag.path; } finally { for (k in save) { if (had[k]) CFG[k] = save[k]; else delete CFG[k]; } P.EliteDiag = undefined; }
  var pc = d.probs && d.probs.call !== undefined ? d.probs.call : (d.meta && d.meta.probs && d.meta.probs.call !== undefined ? d.meta.probs.call : (d.action.type === 'call' ? 1 : 0));
  var pf = (d.probs || (d.meta && d.meta.probs) || {}).fold; if (pf === undefined) pf = d.action.type === 'fold' ? 1 : 0;
  return { pFold: pf, pCall: pc, act: d.action.type, path: d.path || (d.meta && d.meta.path), notes: (d.meta && d.meta.notes || []).join(' | '), bf: bfv };
}
var ICM = CFG.icm, NOICM = {}; for (var ik in ICM) NOICM[ik] = ICM[ik]; NOICM.pf = false; CFG.icm = NOICM;
var OFF = { tinyAllIn: { on: false } };
function show(r) { return 'pCall ' + r.pCall.toFixed(2) + ' [' + r.path + '] ' + r.notes; }

/* ---- 1. the user's spots: Elite last to act in the big blind, 5 players, 20bb, antes */
var S20 = function (short, pos) { var s = { UTG: 20, CO: 20, BTN: 20, SB: 20, BB: 20 }; s[pos] = short; return s; };
var userSpots = [
  { name: '95o vs a 1.35bb UTG shove (12:1)', stacks: S20(1.35, 'UTG'), hole: '9h5d', line: [['UTG', 'a'], ['CO', 'f'], ['BTN', 'f'], ['SB', 'f']] },
  { name: '64s vs a 1.95bb UTG shove (needs 18%)', stacks: S20(1.95, 'UTG'), hole: '6h4h', line: [['UTG', 'a'], ['CO', 'f'], ['BTN', 'f'], ['SB', 'f']] },
  { name: '22 vs a 1.95bb CO shove', stacks: S20(1.95, 'CO'), hole: '2h2d', line: [['UTG', 'f'], ['CO', 'a'], ['BTN', 'f'], ['SB', 'f']] },
  { name: 'A9o vs a 1.95bb BTN shove', stacks: S20(1.95, 'BTN'), hole: 'Ah9d', line: [['UTG', 'f'], ['CO', 'f'], ['BTN', 'a'], ['SB', 'f']] },
  // the same with Elite deep and a bigger stack at the table (the chart then read the 20bb+ vs-jam node)
  { name: '95o vs a 1.35bb UTG shove, Elite 45bb', stacks: { UTG: 1.35, CO: 12, BTN: 60, SB: 20, BB: 45 }, hole: '9h5d', line: [['UTG', 'a'], ['CO', 'f'], ['BTN', 'f'], ['SB', 'f']] },
  { name: '22 vs a 1.95bb UTG shove, Elite 45bb', stacks: { UTG: 1.95, CO: 12, BTN: 60, SB: 20, BB: 45 }, hole: '2h2d', line: [['UTG', 'a'], ['CO', 'f'], ['BTN', 'f'], ['SB', 'f']] }
];
userSpots.forEach(function (u) {
  var o = { level: 4, stacks: u.stacks, hero: 'BB', hole: u.hole, line: u.line }, r = spot(o);
  ok(r.pCall > 0.95 && r.path === 'pre:allin-tiny', u.name + ': calls (' + show(r) + ')');
});
var bug = spot({ level: 4, stacks: S20(1.35, 'UTG'), hero: 'BB', hole: '9h5d', line: userSpots[0].line, conf: OFF });
ok(bug.pCall < 0.05, '95o vs 1.35bb with tinyAllIn off: the old fold reproduces (' + show(bug) + ')');
var bug2 = spot({ level: 4, stacks: S20(1.95, 'UTG'), hero: 'BB', hole: '6h4h', line: userSpots[1].line, conf: OFF });
ok(bug2.pCall < 0.05, '64s vs 1.95bb with tinyAllIn off: the old fold reproduces (' + show(bug2) + ')');
// heads-up in a tournament: the big blind posted all-in for 1bb, the SB completes with any hand
var hu = spot({ n: 5, level: 4, busted: ['x', 'x', 'x'], stacks: { SB: 48, BB: 1 }, hero: 'SB', hole: '7h2d', line: [] });
ok(hu.pCall > 0.95, 'heads-up, BB all-in for 1bb: 72o completes (' + show(hu) + ')');
// Elite short: 3bb in the big blind (1bb after the ante and blind) vs a 20bb UTG shove: K8o calls
var shortMe = spot({ level: 4, stacks: S20(3, 'BB'), hero: 'BB', hole: 'Kh8d', line: [['UTG', 'a'], ['CO', 'f'], ['BTN', 'f'], ['SB', 'f']] });
ok(shortMe.pCall > 0.9 && shortMe.path === 'pre:allin-tiny', 'Elite 3bb in the BB vs a 20bb shove: K8o calls (' + show(shortMe) + ')');

/* ---- 2. clear folds */
// bubble: 3 left, 2 paid
var bub15 = spot({ level: 4, busted: ['x', 'x'], stacks: { BTN: 15, SB: 20, BB: 15 }, hero: 'SB', hole: '7h2d', line: [['BTN', 'a']] });
ok(bub15.pCall < 0.05 && bub15.path !== 'pre:allin-tiny', '72o in the SB vs a 15bb BTN shove, BB behind, bubble: folds on the old path (' + show(bub15) + ', bf ' + bub15.bf.toFixed(2) + ')');
var co3 = spot({ level: 4, stacks: S20(3, 'UTG'), hero: 'CO', hole: '7h2d', line: [['UTG', 'a']] });
ok(co3.pCall < 0.05 && co3.path === 'pre:allin-tiny', '72o in the CO vs a 3bb UTG shove, 3 behind: folds (' + show(co3) + ')');
var bub3 = spot({ level: 4, busted: ['x', 'x'], stacks: { BTN: 3, SB: 15, BB: 30 }, hero: 'SB', hole: '7h2d', line: [['BTN', 'a']] });
ok(bub3.pCall < 0.05 && bub3.path === 'pre:allin-tiny', '72o in the SB vs a 3bb BTN shove, BB behind, bubble: folds (' + show(bub3) + ', bf ' + bub3.bf.toFixed(2) + ')');
var bub3a = spot({ level: 4, busted: ['x', 'x'], stacks: { BTN: 3, SB: 15, BB: 30 }, hero: 'SB', hole: 'AhJd', line: [['BTN', 'a']] });
ok(bub3a.pCall > 0.95, 'AJo in the same spot: calls (' + show(bub3a) + ')');
// not a clear fold, for the record: 1bb more into 5.5bb vs a 31% jam range is a call even for 72o on the bubble (bf 1.14)
var bubBB = spot({ level: 4, busted: ['x', 'x'], stacks: { BTN: 30, SB: 15, BB: 3 }, hero: 'BB', hole: '7h2d', line: [['BTN', 'a'], ['SB', 'f']] });
ok(bubBB.pCall > 0.9, '72o in the BB, 1bb behind after the blind, vs a 30bb BTN shove on the bubble: calls at 15% needed (' + show(bubBB) + ')');

/* ---- 3. scope: deep / full-size jams keep the old path */
var hu20 = spot({ n: 2, cash: true, depth: 20, hero: 'BB', hole: '9h5d', line: [['SB', 'a']] }), hu20o = spot({ n: 2, cash: true, depth: 20, hero: 'BB', hole: '9h5d', line: [['SB', 'a']], conf: OFF });
ok(hu20.path !== 'pre:allin-tiny' && hu20.pCall === hu20o.pCall, 'heads-up 20bb cash, SB jam: old path, same call probability (' + show(hu20) + ')');
var hu200 = spot({ n: 2, cash: true, depth: 200, hero: 'BB', hole: 'AhKd', line: [['SB', 'a']] }), hu200o = spot({ n: 2, cash: true, depth: 200, hero: 'BB', hole: 'AhKd', line: [['SB', 'a']], conf: OFF });
ok(hu200.path !== 'pre:allin-tiny' && hu200.pCall === hu200o.pCall, 'heads-up 200bb cash, SB jam: old path, same call probability (' + show(hu200) + ')');
var full = spot({ level: 4, stacks: S20(15, 'UTG'), hero: 'BB', hole: '7h2d', line: [['UTG', 'a'], ['CO', 'f'], ['BTN', 'f'], ['SB', 'f']] });
ok(full.path !== 'pre:allin-tiny' && full.pCall < 0.05, '72o in the BB vs a 15bb shove: old path, folds (' + show(full) + ')');

/* ---- 4. the tournament solve (default) agrees on every spot above */
CFG.icm = ICM;
function icmSpot(name, fold, o) { var r = spot(o); ok(fold ? r.pFold > 0.95 : r.pFold < 0.05, 'tournament solve on: ' + name + (fold ? ' folds' : ' does not fold') + ' (pFold ' + r.pFold.toFixed(2) + ', ' + show(r) + ')'); return r; }
userSpots.forEach(function (u) { icmSpot(u.name, false, { level: 4, stacks: u.stacks, hero: 'BB', hole: u.hole, line: u.line }); });
var i1 = icmSpot('Elite 3bb in the BB vs a 20bb shove, K8o', false, { level: 4, stacks: S20(3, 'BB'), hero: 'BB', hole: 'Kh8d', line: [['UTG', 'a'], ['CO', 'f'], ['BTN', 'f'], ['SB', 'f']] });
ok(i1.path === 'pre:icm', 'and the solve is what decided it');
icmSpot('72o in the CO vs a 3bb UTG shove', true, { level: 4, stacks: S20(3, 'UTG'), hero: 'CO', hole: '7h2d', line: [['UTG', 'a']] });
var B3 = { BTN: 3, SB: 15, BB: 30 };
icmSpot('72o in the SB vs a 3bb BTN shove, bubble', true, { level: 4, busted: ['x', 'x'], stacks: B3, hero: 'SB', hole: '7h2d', line: [['BTN', 'a']] });
icmSpot('AJo in the same spot', false, { level: 4, busted: ['x', 'x'], stacks: B3, hero: 'SB', hole: 'AhJd', line: [['BTN', 'a']] });
print(fails ? fails + ' FAILURES' : 'ALL OK');
