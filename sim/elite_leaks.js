/* Where does a tier win/lose? jsc sim/elite_leaks.js -- tiers=I,I,E,E,I days=30 scale=0.35 who=elite */
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker, args = {};
(typeof arguments !== 'undefined' ? arguments : typeof scriptArgs !== 'undefined' ? scriptArgs : []).forEach(function (a) { var kv = a.split('='); args[kv[0]] = kv[1]; });
if (args.gamma) P.Elite.CONFIG.gamma = +args.gamma;
var TM = { B: 'beginner', I: 'intermediate', A: 'advanced', E: 'elite' };
var LU = (args.tiers || 'I,I,E,E,I').split(',').map(function (t) { return TM[t]; }), WHO = args.who || 'elite';
var DAYS = +(args.days || 30), SCALE = +(args.scale || 0.35), CASH = args.cash !== '0';
var cat = {}, pos = {}, src = {}, hands = 0;
function add(o, k, v) { (o[k] = o[k] || { n: 0, net: 0 }); o[k].n++; o[k].net += v; }
var POS = ['UTG', 'CO', 'BTN', 'SB', 'BB'];
for (var d = 0; d < DAYS; d++) {
  var rot = d % 5, lu = []; for (var i = 0; i < 5; i++) lu.push(LU[(i + rot) % 5]);
  var g = new P.Game({ mode: 'sim', seed: (+(args.seed || 777)) + Math.floor(d / 5), humanSeat: -1, tiers: lu, trialScale: SCALE });
  for (var hn = 0; hn < 120; hn++) {
    if (CASH) for (var cs = 0; cs < 5; cs++) { g.state.seats[cs].stack = 1000; g.state.seats[cs].busted = false; }
    if (g.liveCount() < 2) break;
    g.startHand();
    var h = g.state.hand, srcBySeat = {};
    while (!h.done) {
      var s = g.toAct(), dec = g.decideBot();
      var nt = dec.meta.notes.join(' ');
      var k = /solved/.test(nt) ? 'solver' : /call-off/.test(nt) ? 'calloff' : /chart/.test(nt) ? 'chart' : /reads/.test(nt) ? 'fallback' : 'brain';
      (srcBySeat[s] = srcBySeat[s] || {})[k + (h.street ? '-post' : '-pre')] = 1;
      g.apply(dec.action);
    }
    hands++;
    var flopN = 0; for (i = 0; i < 5; i++) if (h.p[i].inHand && !foldedPre(h, i)) flopN++;
    var allinPre = h.board.length && h.actions.some(function (a) { return a.street === 0 && a.allIn; });
    for (i = 0; i < 5; i++) {
      if (g.bots[i].tier !== WHO) continue;
      var net = h.result.net[i] / g.state.bb;
      var sawFlop = h.p[i].inHand && !foldedPre(h, i) && h.board.length >= 3 && !allinPreBefore(h);
      var c = !sawFlop ? (allinPre && !foldedPre(h, i) ? 'preflop all-in' : 'preflop only') : flopN === 2 ? 'flop heads-up' : 'flop multiway';
      add(cat, c, net);
      var p = POS[(i - h.btn + 5 + 2) % 5];
      add(pos, POS[[2, 3, 4, 0, 1][(i - h.btn + 5) % 5]], net);
      for (var kk in (srcBySeat[i] || {})) add(src, kk, net);
    }
  }
}
function foldedPre(h, i) { return h.actions.some(function (a) { return a.seat === i && a.street === 0 && a.type === 'fold'; }); }
function allinPreBefore(h) { // flop seen but all-in before it -> treat as preflop all-in
  var sawFlopBet = false;
  for (var k = 0; k < h.actions.length; k++) { var a = h.actions[k]; if (a.street === 0 && a.allIn) return true; }
  return false;
}
function show(o, title) {
  print('--- ' + title);
  var tot = 0; for (var k in o) tot += o[k].net;
  Object.keys(o).sort().forEach(function (k) { print('  ' + (k + '                 ').slice(0, 18) + ' n=' + ('     ' + o[k].n).slice(-6) + '  net ' + ('       ' + o[k].net.toFixed(0)).slice(-7) + 'bb  per hand ' + (o[k].net / o[k].n).toFixed(2) + 'bb'); });
}
print(WHO + ' in ' + LU.join(',') + ', ' + hands + ' hands' + (CASH ? ' (stacks reset to 20bb each hand)' : ''));
show(cat, 'by pot type'); show(pos, 'by position'); show(src, 'hands where this decision source was used');
var T = 0, N = 0; for (var k in pos) { T += pos[k].net; N += pos[k].n; } print('overall ' + (100 * T / N).toFixed(1) + ' bb/100 over ' + N + ' seat-hands');
