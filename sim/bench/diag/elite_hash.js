/* action hash of seeded tables WITH Elite bots (deterministic bench mode: Elite solves stop at fixed iteration caps).
   jsc elite_hash.js -- root=<dir containing js/> [hands=40]. Used to check a change leaves Elite's decisions untouched. */
var args = {}; arguments.forEach(function (a) { var kv = a.split('='); args[kv[0]] = kv.slice(1).join('='); });
var ROOT = args.root || '.';
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/bpabs.js', 'js/ai/bpleaf.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js'];
FILES.forEach(function (f) { load(ROOT + '/' + f); });
var P = globalThis.Poker;
P.EliteBench = { iterCap: { decide: { 1: 40, 2: 50, 3: 60 }, obs: { 1: 25, 2: 30, 3: 40 }, decide3: { 1: 8, 2: 12, 3: 30 } } };
var hsh = 2166136261 >>> 0, nAct = 0;
function feed(s) { for (var i = 0; i < s.length; i++) { hsh ^= s.charCodeAt(i); hsh = Math.imul(hsh, 16777619) >>> 0; } }
var cfgs = [{ tiers: ['elite', 'elite'], stack: 1000 }, { tiers: ['elite', 'advanced'], stack: 2500 }, { tiers: ['elite', 'intermediate', 'elite'], stack: 1000 },
  { tiers: ['elite', 'beginner', 'advanced', 'elite', 'intermediate'], stack: 1000, fmt: 'tourney' }];
cfgs.forEach(function (c, ci) {
  var g = new P.Game({ mode: 'sim', seed: 777 + ci * 31, humanSeat: -1, tiers: c.tiers, trialScale: 0.3, format: c.fmt || 'day', startStack: c.stack });
  for (var k = 0; k < (+args.hands || 40) && g.liveCount() > 1; k++) {
    if (!c.fmt && k % 2 === 0) g.state.seats.forEach(function (s) { s.stack = g.startStack; s.busted = false; s.place = 0; });
    g.startHand();
    var guard = 0;
    while (!g.state.hand.done && guard++ < 400) { var d = g.decideBot(); feed(JSON.stringify(d.action) + d.think); nAct++; g.apply(d.action); }
    feed(JSON.stringify(g.state.hand.result.net));
  }
});
print('elite actions ' + nAct + ' hash ' + hsh.toString(16));
