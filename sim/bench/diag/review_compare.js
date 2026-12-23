/* Old (learn.js heuristic) vs new (js/coach.js, Elite engine) hand-review verdicts on simulated hands.
   jsc review_compare.js -- root=. [hands=60] [seed=1] [ex=12]. The reviewed seat is played by a beginner / intermediate
   bot (so there are mistakes to find), the others by advanced bots; table size and depth vary by table. For every
   decision of the reviewed seat: the old grade (made before the action, as in the UI) and the engine grade (after the
   hand, from the recorded seat views). "ok" = good or close / either is fine. */
var args = {}; arguments.forEach(function (a) { var kv = a.split('='); args[kv[0]] = kv.slice(1).join('='); });
var ROOT = args.root || '.';
['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/bpabs.js', 'js/ai/bpleaf.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js', 'js/learn.js', 'js/coach.js'
].forEach(function (f) { load(ROOT + '/' + f); });
var P = globalThis.Poker, C = P.Cards, En = P.Engine;
if (args.caps) P.Coach.CFG.bench = JSON.parse(args.caps);
P.Learn._setApi({ HUMAN: 0, getGame: function () { return null; } });
var TABLES = [{ n: 2, bb: 20 }, { n: 3, bb: 20 }, { n: 5, bb: 20 }, { n: 2, bb: 100 }, { n: 4, bb: 40 }, { n: 6, bb: 100 }];
var HANDS = +args.hands || 60, seed = +args.seed || 1, nEx = +args.ex || 12;
var tally = { n: 0, engine: 0, agree: 0, oldOkNewBad: 0, oldBadNewOk: 0, bothBadSame: 0, bothBadDiff: 0, byStreet: [[0, 0], [0, 0], [0, 0], [0, 0]], quick: 0, ms: 0 };
var ex = [];
function strip(s) { return String(s).replace(/<[^>]+>/g, ''); }
function oldOk(d) { return !!d.ok; }
function newOk(d) { return d.verdict === 'good' || d.verdict === 'close'; }
var played = 0;
for (var t = 0; played < HANDS; t++) {
  var T = TABLES[t % TABLES.length], tiers = [];
  for (var i = 1; i < T.n; i++) tiers.push('advanced');
  var g = new P.Game({ mode: 'sim', seed: seed * 1000 + t, humanSeat: 0, tiers: tiers, startStack: T.bb * 50, trialScale: 0.3 });
  var rng = new P.RNG(seed * 77 + t), arch = rng.pick(P.Archetypes.BY_TIER[rng.next() < 0.5 ? 'beginner' : 'intermediate']);
  var me = P.Archetypes.makeBot(rng, arch, 0, 'Hero', '');
  for (var k = 0; k < 8 && played < HANDS && g.liveCount() > 1; k++) {
    g.state.seats.forEach(function (s) { s.stack = g.startStack; s.busted = false; });
    g.startHand();
    var h = g.state.hand, rec = null, olds = [], guard = 0;
    while (!h.done && guard++ < 300) {
      var a;
      if (h.toAct === 0) {
        a = P.Brain.decide(me, g.state, g.world(), g.aiRng).action;
        try { olds.push(P.Learn._grade(g, a)); } catch (e) { olds.push(null); }
      } else a = g.decideBot().action;
      if (!h.p[0].folded) rec = P.Coach.note(g, 0, a, rec);
      g.apply(a);
    }
    if (!olds.length) continue;
    played++;
    P.Coach.end(g, rec);
    var t0 = Date.now(), res = rec ? P.Coach.analyseSync(rec, {}) : [];
    tally.ms += Date.now() - t0;
    olds.forEach(function (o, j) {
      if (!o) return;
      tally.n++;
      var d = res[j];
      if (!d) { tally.quick++; return; }
      tally.engine++;
      var a1 = oldOk(o), a2 = newOk(d), agree = a1 === a2 && (a1 || o.best === d.bestKind || (o.best === 'jam' && d.bestKind === 'allin') || (o.best === 'raise' && d.bestKind === 'bet') || (o.best === 'bet' && d.bestKind === 'raise'));
      tally.byStreet[d.street][0]++; if (agree) tally.byStreet[d.street][1]++;
      if (agree) tally.agree++;
      else if (a1 && !a2) tally.oldOkNewBad++;
      else if (!a1 && a2) tally.oldBadNewOk++;
      else tally.bothBadDiff++;
      if (!a1 && !a2 && agree) tally.bothBadSame++;
      if (!agree && ex.length < nEx) ex.push({ hand: C.CLASS_LABEL[C.classOf(h.holes[0][0], h.holes[0][1])] + ' ' + T.n + '-handed ' + T.bb + 'bb', street: d.street,
        board: d.board.map(C.cardStr).join(' '), what: d.what, old: (o.ok ? 'ok' : 'should have ' + o.best + (o.sev ? ' (' + o.sev.toFixed(1) + ')' : '')) + ' :: ' + strip(o.why),
        neu: d.verdict + (d.cost ? ' ' + d.cost.toFixed(2) + 'bb' : '') + ' best=' + d.best + ' | engine ' + d.mix.map(function (x) { return x.label + ' ' + Math.round(x.p * 100) + '%'; }).join(', ') + (d.size ? ' | size ' + d.size.tag + ' (' + d.size.best + ')' : '') + ' :: ' + d.reason });
    });
  }
}
print('hands ' + played + ' decisions ' + tally.n + ' engine-graded ' + tally.engine + ' (quick only ' + tally.quick + ') engine ms ' + tally.ms);
print('agree ' + tally.agree + ' (' + (100 * tally.agree / Math.max(1, tally.engine)).toFixed(1) + '%), disagree ' + (tally.engine - tally.agree) + ' (' + (100 * (tally.engine - tally.agree) / Math.max(1, tally.engine)).toFixed(1) + '%): old ok / new mistake ' + tally.oldOkNewBad +
  ', old mistake / new ok ' + tally.oldBadNewOk + ', both mistake but different fix ' + tally.bothBadDiff);
print('agreement by street: ' + tally.byStreet.map(function (x, s) { return ['PF', 'F', 'T', 'R'][s] + ' ' + x[1] + '/' + x[0]; }).join(', '));
ex.forEach(function (e, i) { print('\n#' + (i + 1) + ' ' + e.hand + ' ' + ['preflop', 'flop', 'turn', 'river'][e.street] + (e.board ? ' [' + e.board + ']' : '') + '\n  ' + e.what + '\n  OLD: ' + e.old + '\n  NEW: ' + e.neu); });
