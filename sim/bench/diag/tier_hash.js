/* action hash of seeded non-Elite tables. jsc hash.js -- root=<dir containing js/> [engine=<path>] [elite=1] */
var args = {}; arguments.forEach(function (a) { var kv = a.split('='); args[kv[0]] = kv.slice(1).join('='); });
var ROOT = args.root || '.';
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js'];
FILES.forEach(function (f) { load(f === 'js/core/engine.js' && args.engine ? args.engine : ROOT + '/' + f); });
var P = globalThis.Poker;
var hsh = 2166136261 >>> 0, nAct = 0;
function feed(s) { for (var i = 0; i < s.length; i++) { hsh ^= s.charCodeAt(i); hsh = Math.imul(hsh, 16777619) >>> 0; } }
var T = ['beginner', 'intermediate', 'advanced'];
var cfgs = [];
for (var n = 3; n <= 10; n++) cfgs.push({ n: n, fmt: 'day' });
cfgs.push({ n: 5, fmt: 'tourney' }); cfgs.push({ n: 9, fmt: 'tourney' }); cfgs.push({ n: 6, fmt: 'day', rising: true, ante: 1 });
cfgs.forEach(function (c, ci) {
  var tiers = []; for (var i = 0; i < c.n; i++) tiers.push(T[(i + ci) % 3]);
  var opts = { mode: 'sim', seed: 1000 + ci * 17, humanSeat: -1, tiers: tiers, trialScale: 0.3, format: c.fmt };
  if (c.rising) { opts.risingBlinds = true; opts.ante = 10; }
  var g = new P.Game(opts);
  for (var k = 0; k < (+args.hands || 120) && g.liveCount() > 1; k++) {
    if (c.fmt === 'day' && !c.rising && k % 2 === 0) g.state.seats.forEach(function (s) { s.stack = g.startStack; s.busted = false; s.place = 0; });
    g.startHand();
    if (k === 40) { g = P.Game.fromJSON(JSON.parse(JSON.stringify(g.toJSON()))); } // restore mid-hand
    var guard = 0;
    while (!g.state.hand.done && guard++ < 400) {
      var d = g.decideBot(); feed(JSON.stringify(d.action) + d.think); nAct++;
      g.apply(d.action);
    }
    feed(JSON.stringify(g.state.hand.result.net));
    if (g.dayLog.length) feed(String(g.dayLog.length));
  }
  feed(JSON.stringify(g.state.seats.map(function (s) { return s.stack; })));
});
print('actions ' + nAct + ' hash ' + hsh.toString(16));
