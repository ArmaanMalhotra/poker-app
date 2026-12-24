/* Pure logic of the optional features (js/features.js): run with jsc sim/test_features.js. Each section is skipped
   when its feature module is not there (a feature commit reverted on its own). */
['js/features.js', 'js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/ai/preflop_data.js', 'js/ai/ranges.js'].forEach(function (f) { load(f); });
var P = globalThis.Poker, C = P.Cards, R = P.Ranges, fails = 0, checks = 0;
function ok(cond, msg) { checks++; if (!cond) { fails++; print('FAIL ' + msg); } }
function tryLoad(f) { try { load(f); return true; } catch (e) { print('skip ' + f + ' (' + e + ')'); return false; } }
var rng = new P.RNG(7), rnd = function () { return rng.next(); };

/* flags: defaults, saved overrides, toggles */
(function () {
  var F = P.FeatureFlags, set = { features: { rating: false } };
  F.apply(set); ok(P.Features.rating === false && P.Features.pushFold === true, 'override applied');
  F.set(set, 'rating', true); ok(P.Features.rating === true && set.features.rating === true, 'toggle saved');
  F.apply({}); ok(P.Features.rating === true && P.Features.historyTools === true, 'old saves (no settings.features) get the defaults');
})();

/* push/fold trainer: answers follow the app's charts / pot odds */
if (tryLoad('js/trainer.js')) (function () {
  var T = P.Trainer, L = C.LABEL_TO_CLASS, n = 0;
  ['hu', '5', '6', 'mix'].forEach(function (table) {
    ['shove', 'call', 'mix'].forEach(function (kind) {
      for (var i = 0; i < 150; i++) {
        var s = T.deal({ table: table, kind: kind }, rnd), r = T.solve(s); n++;
        ok(s.stack >= T.MIN_BB && s.stack <= T.MAX_BB && s.cards[0] !== s.cards[1] && s.cls === C.classOf(s.cards[0], s.cards[1]), 'spot ok ' + JSON.stringify(s));
        if (table !== 'mix') ok(s.table === table, 'table option');
        if (kind !== 'mix') ok(s.kind === kind, 'kind option');
        if (s.kind === 'shove') {
          ok(r.answer === (R.huPercentile[s.cls] <= R.jamPct(s.pb, s.stack) ? 'shove' : 'fold'), 'shove answer = chart ' + r.explain);
          ok(T.TABLES[s.table].pos.some(function (p) { return p[0] === s.pos && p[1] === s.pb; }), 'position / players behind');
        } else {
          ok(r.answer === (r.eq * (2 * s.stack + (s.jpb === 1 ? 0 : 0.5)) > s.stack - 1 ? 'call' : 'fold'), 'call answer = pot odds ' + r.explain);
          ok((r.answer === 'call') === (r.eq > r.need), 'call iff equity beats the price');
        }
        ok(r.grid[s.cls] === (r.answer === 'fold' ? 0 : 1), 'grid agrees with the answer');
        ok(r.explain.indexOf(r.label) >= 0 && r.explain.indexOf(s.stack + 'bb') >= 0, 'explanation names hand and stack');
      }
    });
  });
  function spot(o) { o.cls = L[o.hand]; o.cards = [0, 1]; return T.solve(o); }
  ok(spot({ table: '6', kind: 'shove', pos: 'UTG', pb: 5, stack: 15, hand: 'AA' }).answer === 'shove', 'AA shoves');
  ok(spot({ table: '6', kind: 'shove', pos: 'UTG', pb: 5, stack: 15, hand: '72o' }).answer === 'fold', '72o UTG 15bb folds');
  ok(spot({ table: 'hu', kind: 'shove', pos: 'SB', pb: 1, stack: 3, hand: 'K2o' }).answer === 'shove', 'HU 3bb K2o shoves');
  ok(spot({ table: '5', kind: 'call', pos: 'BB', vsPos: 'SB', jpb: 1, stack: 5, hand: 'Q7o' }).answer === 'call', 'BB 5bb vs SB calls Q7o');
  ok(spot({ table: '5', kind: 'call', pos: 'BB', vsPos: 'UTG', jpb: 4, stack: 15, hand: 'K9o' }).answer === 'fold', 'BB 15bb vs UTG folds K9o');
  // the call range widens as the stack gets shorter
  var w3 = spot({ table: '5', kind: 'call', pos: 'BB', vsPos: 'BTN', jpb: 2, stack: 3, hand: 'AA' }).rangePct, w15 = spot({ table: '5', kind: 'call', pos: 'BB', vsPos: 'BTN', jpb: 2, stack: 15, hand: 'AA' }).rangePct;
  ok(w3 > w15, 'call range wider at 3bb than 15bb');
  // grading
  var r = spot({ table: '5', kind: 'call', pos: 'BB', vsPos: 'BTN', jpb: 2, stack: 10, hand: '72o' });
  ok(T.grade(r, 'fold').verdict === 'right', 'right answer');
  var g = T.grade(r, 'call'); ok(g.verdict === 'wrong' && Math.abs(g.loss + r.ev) < 1e-9 && g.loss > 1, 'wrong answer costs its EV');
  ok(T.grade({ answer: 'shove', ev: 0.04 }, 'fold').verdict === 'close', 'within 0.1bb is close');
  var d = T.grade({ answer: 'shove', ev: -0.3 }, 'fold'); ok(d.verdict === 'close' && d.disagree && d.loss === 0, 'chart vs EV estimate disagree: close');
  ok(T.grade({ answer: 'fold', ev: 0.5 }, 'shove').verdict === 'close', 'fold chart but +EV shove: close');
  print('trainer: ' + n + ' spots');
})();

/* decision rating: Elo-style update from decision quality */
if (tryLoad('js/rating.js')) (function () {
  var Rt = P.Rating, st = Rt.blank();
  var good = { street: 1, did: 'call', best: 'call', ok: true, sev: 0 }, junkFold = { street: 0, did: 'fold', best: 'fold', ok: true, sev: 0 };
  var bad = { street: 2, did: 'call', best: 'fold', ok: false, sev: 3 }, small = { street: 0, did: 'call', best: 'fold', ok: false, sev: 0.7 };
  ok(Rt.update(st, 'elite', [junkFold]) === null && !st.tiers.elite, 'easy folds do not move the rating');
  var hb = Rt.handOutcome([good, bad]), hs = Rt.handOutcome([good, small]);
  ok(Rt.handOutcome([good, good]).S === 1 && hb.S === 0 && hs.S === 0 && hb.w > hs.w && Rt.handOutcome([junkFold]) === null, 'hand outcome and mistake weight');
  var r1 = Rt.update(st, 'elite', [good]); ok(r1.delta > 0 && st.tiers.elite.r > Rt.START, 'good hand raises the rating');
  var r2 = Rt.update(st, 'elite', [small]); ok(r2.delta < 0, 'any mistake lowers it, even against Elite');
  var r3 = Rt.update(Rt.blank(), 'beginner', [bad]); ok(r3.delta < r2.delta, 'a costly mistake vs Beginner costs more');
  ok(Math.abs(Rt.expected(1200, 'intermediate') - 0.5) < 1e-9 && Rt.expected(1200, 'elite') < Rt.expected(1200, 'beginner'), 'expectation by difficulty');
  // per tier: elite is separate from beginner
  ok(!st.tiers.beginner, 'ratings are per tier');
  // a steady player converges: always perfect -> climbs, but by less each time; K drops after 30 hands
  var s2 = Rt.blank(), prev = Rt.START, steps = [];
  for (var i = 0; i < 200; i++) { var x = Rt.update(s2, 'beginner', [good]); steps.push(x.delta); }
  ok(s2.tiers.beginner.r > 1400 && steps[0] > steps[10] && steps[31] < steps[29] / 1.5, 'perfect play climbs with shrinking steps ' + s2.tiers.beginner.r.toFixed(0));
  // equilibrium: 80% clean hands, 20% with a 3bb mistake, vs intermediate -> D + 400 log10(p_clean / (w p_mistake))
  var s3 = Rt.blank();
  for (i = 0; i < 4000; i++) Rt.update(s3, 'intermediate', [i % 5 ? good : bad]);
  var eq = 1200 + 400 * Math.log(0.8 / (Rt.handOutcome([bad]).w * 0.2)) / Math.LN10;
  ok(Math.abs(s3.tiers.intermediate.r - eq) < 40, 'converges near the equilibrium ' + s3.tiers.intermediate.r.toFixed(0) + ' vs ' + eq.toFixed(0));
  // streaks: easy folds neither extend nor break; a mistake resets; record flagged from 5
  var s4 = Rt.blank(), rec = [];
  for (i = 0; i < 6; i++) rec.push(Rt.update(s4, 'mixed', [good, junkFold]).record);
  ok(s4.streak.cur === 6 && s4.streak.best === 6 && !rec[3] && rec[4] && rec[5], 'streak counts and record toast from 5');
  Rt.update(s4, 'mixed', [good, bad]); ok(s4.streak.cur === 0 && s4.streak.best === 7, 'mistake resets the streak, best kept');
  // the real grader feeds it: play hands with Learn's quick grade on every human decision
  ['js/core/engine.js', 'js/tourney.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
    'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js', 'js/learn.js'].forEach(function (f) { load(f); });
  P.Learn._setApi({ HUMAN: 0, settings: function () { return {}; } });
  var s5 = Rt.blank(), rated = 0, hands = 0, skipped = 0;
  for (var seed = 11; seed < 14; seed++) {
    var g = new P.Game({ mode: 'intermediate', seed: seed, humanSeat: 0 });
    while (g.liveCount() > 1 && g.state.handNo < 30 && !g.state.seats[0].busted) {
      g.startHand(); hands++; var ds = [];
      while (!g.state.hand.done) {
        if (g.isHumanTurn()) {
          var Lg = P.Engine.legal(g.state), a = Lg.toCall > 0.3 * Lg.stack ? { type: 'fold' } : rnd() < 0.2 && Lg.canRaise ? { type: 'raise', to: Lg.minTo } : { type: Lg.toCall > 0 && rnd() < 0.4 ? 'fold' : 'call' };
          var d = P.Learn._grade(g, a); ds.push({ street: d.street, did: d.did, best: d.best, ok: d.ok, sev: d.sev }); g.apply(a);
        } else g.apply(g.decideBot().action);
      }
      if (Rt.update(s5, g.mode, ds)) rated++; else if (ds.length) skipped++;
    }
  }
  ok(rated > 0 && isFinite(s5.tiers.intermediate.r), 'live hands rated: ' + rated + ' of ' + hands + ', rating ' + Math.round(s5.tiers.intermediate.r));
  print('rating: ' + hands + ' hands, ' + skipped + ' easy-only, random-ish play vs intermediate after ' + rated + ' rated hands: ' + Math.round(s5.tiers.intermediate.r));
})();

/* hand history tools: filter, sort, starring */
if (tryLoad('js/handtools.js')) (function () {
  var H = P.HandTools;
  function rec(hand, net, pot, bb) {
    return { hand: hand, blinds: [bb / 2, bb, 0], players: [{ seat: 0, human: true, net: net, hole: ['As', 'Kd'], folded: net === 0 }, { seat: 1, net: -net }],
      board: [], result: { winners: [{ seat: net > 0 ? 0 : 1, name: 'x', amount: pot }], pots: [{ amount: pot }] } };
  }
  var items = [rec(1, 100, 200, 50), rec(2, -500, 1200, 50), rec(3, 0, 75, 50), rec(4, 900, 1000, 50), rec(5, -50, 100, 50)].map(function (r, i) { return { key: 's:' + r.hand, rec: r, t: i }; });
  var keys = function (l) { return l.map(function (it) { return it.rec.hand; }).join(','); };
  ok(keys(H.filterHands(items, 'all', {})) === '1,2,3,4,5', 'all');
  ok(keys(H.filterHands(items, 'won', {})) === '1,4', 'won');
  ok(keys(H.filterHands(items, 'lost', {})) === '2,5', 'lost');
  ok(keys(H.filterHands(items, 'big', {})) === '2,4', 'big pots (>= 20bb)');
  ok(keys(H.filterHands(items, 'starred', { 's:3': true, 's:5': true })) === '3,5', 'starred');
  ok(keys(H.sortHands(items, 'recent')) === '5,4,3,2,1', 'sort recent');
  ok(keys(H.sortHands(items, 'pot')) === '2,4,1,5,3', 'sort by pot');
  ok(H.potOf({ result: { winners: [{ amount: 30 }, { amount: 20 }] } }) === 50, 'pot falls back to the winners');
  var list = [];
  list = H.toggleStar(list, 'a', items[0].rec, '2026-11-30'); list = H.toggleStar(list, 'b', items[1].rec, '2026-11-30');
  ok(list.length === 2 && list[0].key === 'b' && list[1].rec.hand === 1, 'star keeps a copy, newest first');
  list = H.toggleStar(list, 'a'); ok(list.length === 1 && list[0].key === 'b', 'unstar');
  for (var i = 0; i < 80; i++) list = H.toggleStar(list, 'k' + i, items[0].rec, 'd');
  ok(list.length === H.MAX_STARRED && list[0].key === 'k79', 'starred list capped at ' + H.MAX_STARRED + ', oldest dropped');
})();

/* leak report: grades, costs, categories, the day store */
if (tryLoad('js/leakreport.js')) (function () {
  var LR = P.LeakReport;
  ok(LR.gradeOf(0) === 0 && LR.gradeOf(0.04) === 0 && LR.gradeOf(0.3) === 1 && LR.gradeOf(0.5) === 2 && LR.gradeOf(1.99) === 2 && LR.gradeOf(2) === 3 && LR.gradeOf(9) === 3, 'grade thresholds');
  var qOk = { ok: true, sev: 0 }, qBad = { ok: false, sev: 1.2 };
  ok(LR.costOf(qOk, null) === 0 && LR.costOf(qBad, null) === 1.2, 'quick grade: severity');
  ok(LR.costOf(qBad, { verdict: 'good', cost: 0 }) === 0, 'engine overrides the quick grade');
  ok(LR.costOf(qOk, { verdict: 'mistake', cost: 3.4 }) === 3.4, 'engine price');
  ok(LR.costOf(qOk, { verdict: 'close', cost: 0, loss: 2 }) <= 0.45 && LR.gradeOf(LR.costOf(qOk, { verdict: 'close', loss: 0.01 })) === 0, 'close calls are at worst OK');
  ok(LR.costOf(qOk, { verdict: 'mistake', cost: null }) === 1 && LR.costOf(qBad, { verdict: 'mistake', cost: null }) === 1.2, 'unpriced engine mistake');
  ok(LR.costOf(qOk, { verdict: 'size', cost: 0.7 }) === 0.7, 'wrong size priced');
  function c(o) { var x = { street: 0, toCall: 0, facingAllIn: false, isBB: false, raises: 0, effBB: 50, pfr: false }; for (var k in o) x[k] = o[k]; return LR.catOf(x); }
  ok(c({}) === 'open', 'first in: preflop opens');
  ok(c({ raises: 1, toCall: 2, isBB: true }) === 'bbdef', 'BB vs an open: BB defence');
  ok(c({ raises: 1, toCall: 2 }) === 'vsopen', 'facing an open');
  ok(c({ raises: 2, toCall: 6 }) === 'vs3bet' && c({ raises: 3, toCall: 15 }) === 'vs3bet', 'facing 3-bets and 4-bets');
  ok(c({ effBB: 12 }) === 'shove' && c({ effBB: 12, raises: 1, toCall: 2 }) === 'shove', 'short stack: shove decisions');
  ok(c({ effBB: 12, raises: 1, toCall: 11, facingAllIn: true }) === 'allin' && c({ street: 2, toCall: 30, facingAllIn: true }) === 'allin', 'calling all-ins');
  ok(c({ street: 1, pfr: true }) === 'cbet' && c({ street: 1 }) === 'bets' && c({ street: 2, pfr: true }) === 'bets', 'c-bets only on the flop as the raiser');
  ok(c({ street: 1, toCall: 3 }) === 'facebet' && c({ street: 2, toCall: 3 }) === 'facebet', 'facing flop / turn bets');
  ok(c({ street: 3, toCall: 5 }) === 'rivcall' && c({ street: 3 }) === 'rivbet', 'river calls and bets');
  Object.keys(LR.CATS).forEach(function (k) { ok(LR.CATS[k][0] && LR.CATS[k][1].length > 40, 'category has a name and a tip: ' + k); });
  // the day store: counts, lost, top 3 leaks, 7 days kept
  var st = LR.blank();
  [[0, 'open'], [0.3, 'open'], [1.5, 'rivcall'], [2.5, 'rivcall'], [0.8, 'bbdef'], [0.6, 'cbet'], [0.2, 'allin']].forEach(function (x) { LR.add(st, '2026-12-01', { cost: x[0], cat: x[1] }); });
  var r = LR.report(st.days[0]);
  ok(r.n === 7 && r.g.join() === '1,2,3,1', 'grade counts ' + r.g.join());
  ok(Math.abs(r.badLost - 5.4) < 1e-9 && Math.abs(r.lost - 5.9) < 1e-9 && Math.abs(r.errRate - 4 / 7) < 1e-9, 'bb lost and error rate');
  ok(r.leaks.length === 3 && r.leaks[0].id === 'rivcall' && r.leaks[0].bad === 2 && r.leaks[1].id === 'bbdef' && r.leaks[2].id === 'cbet', 'top 3 leaks by bb lost');
  ok(LR.report(null).n === 0 && LR.report(null).leaks.length === 0, 'empty day');
  for (var i = 2; i <= 12; i++) LR.add(st, '2026-12-' + (i < 10 ? '0' : '') + i, { cost: 1, cat: 'open' });
  ok(st.days.length === 7 && st.days[6].date === '2026-12-12' && st.days[0].date === '2026-12-06', 'last 7 days kept');
  LR.add(st, '2026-12-12', { cost: 0, cat: 'open' }); ok(st.days.length === 7 && st.days[6].n === 2, 'same day accumulates');
  // live: the shared grade hook feeds the collector on real hands (needs the game, loaded by the rating section)
  if (P.Game && P.Rating && P.Rating.onGrade) {
    var mem = {}; globalThis.localStorage = { getItem: function (k) { return k in mem ? mem[k] : null; }, setItem: function (k, v) { mem[k] = String(v); }, removeItem: function (k) { delete mem[k]; } };
    load('js/storage.js'); load('js/review.js');
    var leak = false, cats = {}, nDec = 0, rf = P.Features.rating;
    P.Features.rating = false; P.Features.leakReport = true;
    var g = new P.Game({ mode: 'intermediate', seed: 21, humanSeat: 0 });
    while (g.liveCount() > 1 && g.state.handNo < 25 && !g.state.seats[0].busted) {
      g.startHand();
      while (!g.state.hand.done) {
        if (g.isHumanTurn()) {
          var Lg = P.Engine.legal(g.state), a = rnd() < 0.25 && Lg.canRaise ? { type: 'raise', to: Lg.minTo } : { type: Lg.toCall > 0 && rnd() < 0.3 ? 'fold' : 'call' };
          P.Rating.noteAction(g, a); nDec++; g.apply(a);
        } else g.apply(g.decideBot().action);
      }
      LR._settle(g, null);
    }
    var d = LR._store().days[0];
    ok(d && d.n > 0 && d.n <= nDec && d.g.reduce(function (x, y) { return x + y; }, 0) === d.n, 'live decisions graded: ' + (d && d.n) + ' of ' + nDec);
    ok(mem['pokerPractice.leaks'] && JSON.parse(mem['pokerPractice.leaks']).days[0].n === d.n, 'saved to its own key');
    print('leak report live: ' + JSON.stringify(LR.report(d).leaks.map(function (x) { return x.id + ' ' + x.lost.toFixed(1); })) + ' g=' + d.g.join(','));
    P.Features.leakReport = false; var before = d.n;
    g.startHand(); while (!g.state.hand.done) { if (g.isHumanTurn()) { var a2 = { type: 'call' }; P.Rating.noteAction(g, a2); g.apply(a2); } else g.apply(g.decideBot().action); }
    LR._settle(g, null); ok(LR._store().days[0].n === before, 'flag off: nothing recorded');
    P.Features.rating = rf; P.Features.leakReport = true;
  }
})();

/* mistakes deck: Leitner scheduling, cap, snapshots (own cards and public info only) */
if (tryLoad('js/deck.js')) (function () {
  if (typeof console === 'undefined') globalThis.console = { warn: function () { print('WARN ' + Array.prototype.map.call(arguments, function (x) { return x && x.stack ? x + ' ' + x.stack : x; }).join(' ')); }, log: print };
  var D = P.Deck, dk = D.blank();
  function card(k, cost) { return { key: k, cost: cost === undefined ? 1 : cost }; }
  D._add(dk, card('a')); D._add(dk, card('b')); D._add(dk, card('c'));
  ok(!D._add(dk, card('a')) && dk.cards.length === 3, 'no duplicates');
  ok(D._next(dk).key === 'a', 'oldest due card first');
  ok(D._answer(dk, 'a', true) === 'up' && D._next(dk).key === 'b', 'right once: box 2, later');
  ok(D._answer(dk, 'b', false) === 'again', 'wrong: back to box 1');
  var order = [];
  for (var i = 0; i < 8; i++) { var c = D._next(dk); order.push(c.key); D._answer(dk, c.key, c.key !== 'c'); }
  ok(order[0] === 'c' && dk.cards.every(function (x) { return x.key === 'c'; }) && dk.mastered === 2, 'right twice leaves the deck; a missed card keeps coming back: ' + order.join(''));
  // the missed card comes back sooner than a card answered right once
  var d2 = D.blank(); ['x', 'y', 'z', 'w'].forEach(function (k) { D._add(d2, card(k)); });
  D._answer(d2, 'x', true); D._answer(d2, 'y', false);
  var y = d2.cards.filter(function (q) { return q.key === 'y'; })[0], x = d2.cards.filter(function (q) { return q.key === 'x'; })[0];
  ok(y.due < x.due && y.box === 0 && x.box === 1, 'wrong comes back sooner than right');
  ok(D._next(d2, 'z').key !== 'z', 'skip the card just shown');
  // two rights must be in a row
  var d3 = D.blank(); D._add(d3, card('q')); D._answer(d3, 'q', true); D._answer(d3, 'q', false); ok(D._answer(d3, 'q', true) === 'up' && d3.cards.length === 1, 'a miss resets the boxes');
  // cap: the cheapest mistake goes when full
  var d4 = D.blank();
  for (i = 0; i < D.MAX + 5; i++) D._add(d4, card('k' + i, i === 50 ? 0.6 : 1 + i / 1000));
  ok(d4.cards.length === D.MAX && !d4.cards.some(function (q) { return q.key === 'k50'; }) && d4.cards.some(function (q) { return q.key === 'k' + (D.MAX + 4); }), 'capped at ' + D.MAX + ', cheapest dropped');
  // live: real hands through the shared grade hook -> snapshots with no hidden cards
  if (P.Game && P.LeakReport && P.LeakReport._settle && globalThis.localStorage) {
    var rf = P.Features.rating, lf = P.Features.leakReport; P.Features.rating = false; P.Features.leakReport = false; P.Features.mistakesDeck = true;
    var leaked = 0, nSnap = 0, bad = 0;
    var g = new P.Game({ mode: 'intermediate', seed: 33, humanSeat: 0 });
    while (g.liveCount() > 1 && g.state.handNo < 30 && !g.state.seats[0].busted) {
      g.startHand();
      var others = []; g.state.hand.holes.forEach(function (hc, i) { if (i !== 0 && hc) others.push(hc[0] + '.' + hc[1], hc[1] + '.' + hc[0]); });
      while (!g.state.hand.done) {
        if (g.isHumanTurn()) {
          var Lg = P.Engine.legal(g.state), a = rnd() < 0.3 && Lg.canRaise ? { type: 'raise', to: Lg.maxTo } : { type: Lg.toCall > 0 && rnd() < 0.5 ? 'fold' : 'call' };
          P.Rating.noteAction(g, a); g.apply(a);
        } else g.apply(g.decideBot().action);
      }
      var before = D.count();
      P.LeakReport._settle(g, null);
      var raw = globalThis.localStorage.getItem('pokerPractice.deck') || '';
      others.forEach(function (x) { if (D.count() > before && raw.indexOf('[' + x.replace('.', ',') + ']') >= 0) leaked++; });
    }
    var saved = JSON.parse(globalThis.localStorage.getItem('pokerPractice.deck') || '{"cards":[]}').cards;
    saved.forEach(function (c) {
      nSnap++;
      if (!(c.hole.length === 2 && c.sit.length && c.play && c.ans !== c.did && c.grade >= 2 && c.cost >= 0.5 && ['fold', 'pass', 'aggr'].indexOf(c.ans) >= 0)) bad++;
      if (JSON.stringify(c).indexOf('holes') >= 0) leaked++;
    });
    ok(nSnap > 0 && !bad, 'deck snapshots: ' + nSnap + ' cards, ' + bad + ' malformed');
    ok(!leaked, 'no opponent hole cards in the snapshots');
    if (saved[0]) print('deck sample: ' + saved[0].sit.join(' · ') + ' | you: ' + saved[0].you + ' | expert: ' + saved[0].play);
    P.Features.rating = rf; P.Features.leakReport = lf;
  }
})();

print(fails ? fails + ' of ' + checks + ' checks FAILED' : 'all ' + checks + ' checks passed');
