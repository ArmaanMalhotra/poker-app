/* Elite tier smoke + sanity checks: jsc sim/test_elite.js -- [hands=60] [scale=0.35] */
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker, fails = 0, args = {};
(typeof arguments !== 'undefined' ? arguments : typeof scriptArgs !== 'undefined' ? scriptArgs : []).forEach(function (a) { var kv = a.split('='); args[kv[0]] = kv[1]; });
function ok(c, m) { if (!c) { fails++; if (fails < 15) print('FAIL ' + m); } }
var HANDS = +(args.hands || 60), SCALE = +(args.scale || 0.35);
var g = new P.Game({ mode: 'sim', seed: +(args.seed || 4242), humanSeat: -1, tiers: ['elite', 'advanced', 'elite', 'advanced', 'elite'], trialScale: SCALE });
var t0 = Date.now(), dec = 0, eliteDec = 0, solverDec = 0, chartDec = 0, fb = 0, maxMs = 0, sumMs = 0, applyMax = 0;
for (var n = 0; n < HANDS && g.liveCount() > 1; n++) {
  g.startHand();
  var guard = 0;
  while (!g.state.hand.done && guard++ < 300) {
    var seat = g.toAct(), tA = Date.now();
    var d = g.decideBot(), ms = Date.now() - tA; dec++;
    if (g.bots[seat].tier === 'elite') {
      eliteDec++; maxMs = Math.max(maxMs, ms); sumMs += ms;
      var nt = d.meta.notes.join(' ');
      if (/solved/.test(nt)) solverDec++; else if (/chart|call-off/.test(nt)) chartDec++; else fb++;
    }
    var tB = Date.now();
    g.apply(d.action);
    applyMax = Math.max(applyMax, Date.now() - tB);
  }
  var sum = g.state.seats.reduce(function (a, s) { return a + s.stack; }, 0);
  ok(sum === 5000, 'chips conserved hand ' + g.state.handNo + ' (' + sum + ')');
}
print('hands ' + g.state.handNo + ' decisions ' + dec + ' elite ' + eliteDec + ' (solver ' + solverDec + ', chart ' + chartDec + ', fallback ' + fb + ') avg ' + (sumMs / Math.max(1, eliteDec)).toFixed(0) + 'ms max ' + maxMs + 'ms, max apply ' + applyMax + 'ms, total ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
print('stacks ' + g.state.seats.map(function (s, i) { return g.bots[i].arch + ':' + s.stack; }).join(' '));
// save/restore keeps elite bots and profiles
var j = JSON.parse(JSON.stringify(g.toJSON())), g2 = P.Game.fromJSON(j);
ok(g2.bots[0].tier === 'elite' && g2.bots[0].p.exploitWeight >= 0, 'restore keeps elite bots');
// chart sanity at 20bb: AA never folds UTG, 72o always folds UTG
var C = P.Cards, ch = P.Elite.chart(false, 20, '');
ok(ch && ch.probs(C.LABEL_TO_CLASS['AA']).f < 0.05, 'AA never folds UTG');
ok(ch && ch.probs(C.LABEL_TO_CLASS['72o']).f > 0.95, '72o folds UTG');
// pseudo-harmonic mapping: endpoints and midpoint behaviour
ok(P.Elite.harmonic(0.5, 1, 0.5) === 1 && P.Elite.harmonic(0.5, 1, 1) === 0, 'harmonic endpoints');
print(fails ? fails + ' FAILURES' : 'ALL OK');
