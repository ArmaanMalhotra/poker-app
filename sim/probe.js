/* Exploit probes: scripted opponents that attack a single hole, to test how exploitable a tier is.
   jsc sim/probe.js -- probe=bluffer|station tier=advanced|elite days=10 scale=0.4 seed=1
   One probe seat vs four bots of the tier; stacks reset to 20bb every hand. Reports the probe's bb/100. */
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker, En = P.Engine, C = P.Cards, args = {};
(typeof arguments !== 'undefined' ? arguments : typeof scriptArgs !== 'undefined' ? scriptArgs : []).forEach(function (a) { var kv = a.split('='); args[kv[0]] = kv[1]; });
var PROBE = args.probe || 'bluffer', TIER = args.tier || 'advanced', DAYS = +(args.days || 10), SCALE = +(args.scale || 0.4);
var net = 0, n = 0;
function probeAction(g, seat, rng) {
  var st = g.state, h = st.hand, L = En.legal(st);
  // preflop: a sensible reg (advanced engine) so the probe only differs postflop
  if (h.street === 0) { var proxy = Object.create(g.bots[seat]); return P.Brain.decide(proxy, st, g.world(), g.aiRng).action; }
  var S = P.Equity.comboStrengths(h.board), ci = C.comboIndex(h.holes[seat][0], h.holes[seat][1]), made = S.made[ci];
  if (PROBE === 'bluffer') {
    if (L.toCall === 0) return rng.next() < 0.8 && L.canRaise ? { type: 'raise', to: Math.min(L.maxTo, Math.max(L.minTo, Math.round(0.75 * L.pot))) } : { type: 'check' };
    if (L.canRaise && rng.next() < 0.33) return { type: 'raise', to: Math.min(L.maxTo, Math.max(L.minTo, Math.round(L.currentBet * 3))) };
    return made >= 0.55 || rng.next() < 0.3 ? { type: 'call' } : { type: 'fold' };
  }
  // station: never folds a pair or better, calls draws, checks back, bets only strong hands
  if (L.toCall === 0) return made > 0.85 && L.canRaise ? { type: 'raise', to: Math.min(L.maxTo, Math.max(L.minTo, Math.round(0.6 * L.pot))) } : { type: 'check' };
  var pair = P.Eval.category(P.Eval.evaluate(h.holes[seat].concat(h.board))) >= 1;
  return pair || made > 0.5 ? { type: 'call' } : { type: 'fold' };
}
for (var d = 0; d < DAYS; d++) {
  var g = new P.Game({ mode: 'sim', seed: (+(args.seed || 1)) * 1000 + d, humanSeat: -1, tiers: ['advanced', TIER, TIER, TIER, TIER], trialScale: SCALE });
  var probeSeat = d % 5, rng = new P.RNG(99 + d);
  // the probe occupies a rotating seat; give it a neutral bot object for the preflop engine
  if (probeSeat !== 0) { var tmp = g.bots[0]; g.bots[0] = g.bots[probeSeat]; g.bots[probeSeat] = tmp; g.bots[0].seat = 0; g.bots[probeSeat].seat = probeSeat; }
  for (var hn = 0; hn < 150; hn++) {
    for (var cs = 0; cs < 5; cs++) { g.state.seats[cs].stack = 1000; g.state.seats[cs].busted = false; }
    g.startHand();
    var h = g.state.hand;
    while (!h.done) {
      var s = g.toAct();
      var a = s === probeSeat ? probeAction(g, s, rng) : g.decideBot().action;
      if (s === probeSeat) g._lastDecision = null;
      g.apply(a);
    }
    net += h.result.net[probeSeat] / 50; n++;
  }
}
print(PROBE + ' vs ' + TIER + ': ' + (100 * net / n).toFixed(1) + ' bb/100 over ' + n + ' hands');
