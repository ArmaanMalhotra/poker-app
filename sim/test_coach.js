/* Learn-mode hand review (js/coach.js): spots where the right answer is clear, graded by the engine.
   jsc sim/test_coach.js [-- only=<name>]. Each spot is a scripted heads-up hand (both seats' actions given, cards set),
   recorded exactly as the UI records it (P.Coach.note before each action) and analysed synchronously with the
   deterministic bench caps. Also checks that the grade never depends on the opponent's hidden cards. */
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/bpabs.js', 'js/ai/bpleaf.js', 'js/ai/elite_preflop.js', 'js/ai/elite.js', 'js/game.js', 'js/learn.js', 'js/coach.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker, C = P.Cards, En = P.Engine;
var args = {}; (typeof arguments !== "undefined" ? arguments : []).forEach(function (a) { var kv = a.split('='); args[kv[0]] = kv.slice(1).join('='); });
function cs(s) { return s.split(' ').map(C.parseCard); }

/* play a scripted hand. o: {stackBB, hero, vill, board, line: ['h:x', 'v:b 0.75p', ...], heroBtn, n, seed}
   tokens: f fold, x check, c call, j all-in, 'r <bb>' raise/bet to <bb>, 'b <f>p' bet f x pot (raise: to cur + f x (pot+call)) */
function play(o) {
  var n = o.n || 2, tiers = []; for (var i = 1; i < n; i++) tiers.push('beginner');
  var g = new P.Game({ mode: 'sim', seed: o.seed || 3, humanSeat: 0, tiers: tiers, startStack: (o.stackBB || 100) * 50, format: o.format || 'day' });
  for (var guard = 0; guard < 12; guard++) {
    g.state.seats.forEach(function (s) { s.stack = g.startStack; s.busted = false; });
    g.startHand();
    var hh = g.state.hand;
    if (n === 2 ? (o.heroBtn ? hh.btn === 0 : hh.btn !== 0) : o.heroUTG ? hh.btn === (n - 3 + n) % n : true) break;
    while (!hh.done) g.apply({ type: 'fold' }); // wrong seat order: next hand
  }
  var h = g.state.hand, used = {};
  var hero = cs(o.hero), vill = cs(o.vill), board = cs(o.board);
  hero.concat(vill).concat(board).forEach(function (c) { if (used[c]) throw new Error('duplicate card ' + C.cardStr(c)); used[c] = 1; });
  h.holes[0] = hero; h.holes[1] = vill;
  for (var s2 = 2; s2 < n; s2++) { var free = []; for (var c2 = 0; c2 < 52 && free.length < 2; c2++) if (!used[c2]) { free.push(c2); used[c2] = 1; } h.holes[s2] = free; }
  var d = h.dp, pos = [d + 1, d + 2, d + 3, d + 5, d + 7];
  board.forEach(function (c, k) { h.deck[pos[k]] = c; });
  var rec = null, decisions = [];
  while (n > 2 && h.toAct !== 0 && o.line[0][0] === 'h') { var fa = { type: 'fold' }; rec = P.Coach.note(g, 0, fa, rec); g.apply(fa); } // folds to the hero
  o.line.forEach(function (tok) {
    if (h.done) throw new Error('hand over before ' + tok);
    var who = tok[0], t = tok.slice(2).split(' '), L = En.legal(g.state), a;
    if ((who === 'h') !== (h.toAct === 0)) throw new Error('script: ' + tok + ' but seat ' + h.toAct + ' to act');
    if (t[0] === 'f') a = { type: 'fold' };
    else if (t[0] === 'x' || t[0] === 'c') a = { type: L.toCall > 0 ? 'call' : 'check' };
    else if (t[0] === 'j') a = { type: 'raise', to: L.maxTo };
    else {
      var v = t[1], to;
      if (/p$/.test(v)) to = Math.round((L.currentBet + parseFloat(v) * (L.pot + L.toCall)) / 5) * 5;
      else to = Math.round(parseFloat(v) * 50);
      a = { type: 'raise', to: Math.max(L.minTo, Math.min(L.maxTo, to)) };
    }
    rec = P.Coach.note(g, 0, a, rec);
    if (who === 'h') decisions.push(a);
    g.apply(a);
  });
  P.Coach.end(g, rec);
  return { g: g, rec: rec };
}
function grade(o) {
  var r = play(o), t0 = Date.now(), res = P.Coach.analyseSync(r.rec, {});
  return { res: res, ms: Date.now() - t0, head: P.Coach.headline(res).text, rec: r.rec };
}
var SPOTS = [
  // --- preflop, clear
  { name: 'pf-72o-utg-open', stackBB: 100, n: 6, heroUTG: true, hero: '7c 2d', vill: 'Kd Qd', board: '3s 4s 5s 6h 8h', line: ['h:r 2.5'], expect: { d: 0, verdict: ['mistake'], best: ['fold'] } },
  { name: 'pf-72o-utg-fold', stackBB: 100, n: 6, heroUTG: true, hero: '7c 2d', vill: 'Kd Qd', board: '3s 4s 5s 6h 8h', line: ['h:f'], expect: { d: 0, verdict: ['good'] } },
  { name: 'pf-AA-fold-vs-open', stackBB: 100, heroBtn: false, hero: 'Ac Ad', vill: 'Kd Qd', board: '3s 4s 5s 6h 8h', line: ['v:r 2.5', 'h:f'], expect: { d: 0, verdict: ['mistake'], best: ['raise', 'allin', 'call'], minCost: 1 } },
  { name: 'pf-AA-3bet-vs-open', stackBB: 100, heroBtn: false, hero: 'Ac Ad', vill: 'Kd Qd', board: '3s 4s 5s 6h 8h', line: ['v:r 2.5', 'h:r 11'], expect: { d: 0, verdict: ['good', 'close'] } },
  { name: 'pf-72o-call-20bb-jam', stackBB: 20, heroBtn: false, hero: '7c 2d', vill: 'Kd Qd', board: '3s 4s 5s 6h 8h', line: ['v:j', 'h:c'], expect: { d: 0, verdict: ['mistake'], best: ['fold'], minCost: 3 } },
  { name: 'pf-AKs-call-20bb-jam', stackBB: 20, heroBtn: false, hero: 'Ac Kc', vill: 'Qd Jd', board: '3s 4s 5s 6h 8h', line: ['v:j', 'h:c'], expect: { d: 0, verdict: ['good'] } },
  { name: 'pf-open-size-12bb', stackBB: 100, n: 6, heroUTG: true, hero: 'Ac Kc', vill: 'Qd Jd', board: '3s 4s 5s 6h 8h', line: ['h:r 12'], expect: { d: 0, verdict: ['size', 'mistake'], sizeTag: ['too big'] } },
  // --- postflop, heads-up, 100bb: river value with the nuts (villain checks to us in position)
  { name: 'river-nuts-check-back', stackBB: 100, heroBtn: true, hero: 'Js Ts', vill: 'Ah 9d', board: 'As Ks Qs 7d 2c',
    line: ['h:r 2.5', 'v:c', 'v:x', 'h:b 0.33p', 'v:c', 'v:x', 'h:x', 'v:x', 'h:x'], expect: { d: 3, verdict: ['mistake'], best: ['bet', 'allin'], minCost: 1 } },
  { name: 'river-nuts-bet-big', stackBB: 100, heroBtn: true, hero: 'Js Ts', vill: 'Ah 9d', board: 'As Ks Qs 7d 2c',
    line: ['h:r 2.5', 'v:c', 'v:x', 'h:b 0.33p', 'v:c', 'v:x', 'h:x', 'v:x', 'h:b 1.5p'], expect: { d: 3, verdict: ['good', 'close', 'size'], maxCost: 1.5 } },
  // (2026-11-29: with the deep jam cap (bench-fixes fix 2) the engine prefers a 33% bet into this capped check-check range;
  //  a 1.5-pot bet with the nuts must still never be graded a real mistake, i.e. cost <= 1.5bb)
  // --- sizing: quads in position on the river against a range of strong second-best hands (villain check-called the flop
  // and the turn, then checks): a 10% pot "value" bet is far too small
  { name: 'river-quads-bet-tiny', stackBB: 100, heroBtn: true, hero: '7d 7s', vill: 'Ah Kh', board: 'Ks Qd 7h 7c 2s',
    line: ['h:r 2.5', 'v:c', 'v:x', 'h:b 0.5p', 'v:c', 'v:x', 'h:b 0.66p', 'v:c', 'v:x', 'h:b 0.1p'], expect: { d: -1, verdict: ['size', 'mistake'], sizeTag: ['too small'], minCost: 1 } },
  // --- sizing: top pair, weak kicker shoving 100bb into a 5bb flop pot: far too big
  { name: 'flop-tp-overjam', stackBB: 100, heroBtn: true, hero: 'Kc 4d', vill: 'Ah Qh', board: 'Ks 8d 3c 2h 6s',
    line: ['h:r 2.5', 'v:c', 'v:x', 'h:j'], expect: { d: 1, verdict: ['size', 'mistake'], sizeTag: ['too big'], minCost: 1 } },
  // --- clear fold: queen high, no showdown value, facing a pot-sized river bet after the villain barrelled
  { name: 'river-air-call-pot', stackBB: 100, heroBtn: true, hero: 'Qh Jh', vill: 'Ac Ah', board: 'Ks Kd 8c 4c 2s',
    line: ['h:r 2.5', 'v:c', 'v:b 0.5p', 'h:c', 'v:b 0.75p', 'h:c', 'v:b 1p', 'h:c'], expect: { d: 3, verdict: ['mistake'], best: ['fold'], minCost: 3 } },
  { name: 'river-air-fold-pot', stackBB: 100, heroBtn: true, hero: 'Qh Jh', vill: 'Ac Ah', board: 'Ks Kd 8c 4c 2s',
    line: ['h:r 2.5', 'v:c', 'v:b 0.5p', 'h:c', 'v:b 0.75p', 'h:c', 'v:b 1p', 'h:f'], expect: { d: 3, verdict: ['good', 'close'] } },
  // --- clear call: top pair, top kicker facing a tiny river bet (needs ~8%)
  { name: 'river-tptk-fold-tiny', stackBB: 100, heroBtn: true, hero: 'Ah Qd', vill: '9c 8c', board: 'Qs 7h 3d 2c 5s',
    line: ['h:r 2.5', 'v:c', 'v:x', 'h:b 0.33p', 'v:c', 'v:x', 'h:x', 'v:b 0.1p', 'h:f'], expect: { d: 3, verdict: ['mistake'], best: ['call', 'raise', 'allin'], minCost: 0.5 } },
  { name: 'river-tptk-call-tiny', stackBB: 100, heroBtn: true, hero: 'Ah Qd', vill: '9c 8c', board: 'Qs 7h 3d 2c 5s',
    line: ['h:r 2.5', 'v:c', 'v:x', 'h:b 0.33p', 'v:c', 'v:x', 'h:x', 'v:b 0.1p', 'h:c'], expect: { d: 3, verdict: ['good', 'close', 'mistake'], best: ['raise', 'allin'] } },
  // --- flop: a set on a dry board facing a check: never fold (folding when you can check is the worst)
  { name: 'flop-set-fold-free', stackBB: 100, heroBtn: false, hero: '7h 7d', vill: 'Ac Kd', board: 'Ks 7c 2d 9h 4s',
    line: ['v:r 2.5', 'h:c', 'h:f'], expect: { d: 1, verdict: ['mistake'], best: ['check', 'bet', 'allin'] } },
  // --- 20bb heads-up (blueprint leaves on the flop): jamming the river with the nuts into a check is fine
  { name: '20bb-river-nuts-jam', stackBB: 20, heroBtn: true, hero: 'Js Ts', vill: 'Ah 9d', board: 'As Ks Qs 7d 2c',
    line: ['h:r 2', 'v:c', 'v:x', 'h:x', 'v:x', 'h:x', 'v:x', 'h:j'], expect: { d: 3, verdict: ['good', 'close'] } }
];
var fails = 0, n = 0, tot = 0;
SPOTS.forEach(function (S) {
  if (args.only && S.name !== args.only) return;
  var r;
  try { r = grade(S); } catch (e) { fails++; print('FAIL ' + S.name + ': ' + e + '\n' + e.stack); return; }
  n++; tot += r.ms;
  var D = r.res[S.expect.d < 0 ? r.res.length - 1 : S.expect.d], X = S.expect, bad = [];
  if (!D) bad.push('no engine verdict');
  else {
    if (X.verdict && X.verdict.indexOf(D.verdict) < 0) bad.push('verdict ' + D.verdict + ' not in ' + X.verdict.join('/'));
    if (X.best && D.verdict === 'mistake' && X.best.indexOf(D.bestKind) < 0) bad.push('best ' + D.bestKind + ' not in ' + X.best.join('/'));
    if (X.minCost && !(D.cost >= X.minCost)) bad.push('cost ' + D.cost + ' < ' + X.minCost);
    if (X.notSize && D.size && D.size.tag === X.notSize) bad.push('size ' + D.size.tag);
    if (X.maxCost !== undefined && !(D.cost <= X.maxCost)) bad.push('cost ' + D.cost + ' > ' + X.maxCost);
    if (X.sizeTag && (!D.size || X.sizeTag.indexOf(D.size.tag) < 0)) bad.push('size ' + (D.size ? D.size.tag : '-') + ' not ' + X.sizeTag.join('/'));
  }
  if (bad.length) fails++;
  print((bad.length ? 'FAIL ' : 'ok   ') + S.name + ' (' + r.ms + ' ms) :: ' + r.head + (D ? ' | ' + D.verdict + ' ' + (D.cost !== null && D.cost !== undefined ? D.cost.toFixed(2) + 'bb' : '-') + ' best=' + D.best + (D.size ? ' size=' + D.size.tag + ' (' + D.size.best + ')' : '') + ' | mix ' + D.mix.map(function (x) { return x.label + ' ' + Math.round(x.p * 100) + '%'; }).join(', ') : '') + (bad.length ? '  <-- ' + bad.join('; ') : ''));
  if (D && args.v) print('      ' + D.what + ' | ' + D.reason);
});
// hidden cards: the same public hand with different villain cards must grade identically (the record never holds them)
if (!args.only) {
  var IDX = SPOTS.map(function (x) { return x.name; }).indexOf('river-air-call-pot'), A0 = grade(SPOTS[IDX]), S2 = JSON.parse(JSON.stringify(SPOTS[IDX])); S2.vill = '9s 3h';
  var A1 = grade(S2), same = JSON.stringify(A0.res) === JSON.stringify(A1.res);
  var leak = JSON.stringify(A0.rec).indexOf('"holes":[[') >= 0 && A0.rec.steps.every(function (s) { return s.v.hand.holes[1] === null; });
  print((same ? 'ok   ' : 'FAIL ') + 'verdicts independent of the opponent\'s hidden cards');
  print((leak ? 'ok   ' : 'FAIL ') + 'record holds no opponent hole cards');
  if (!same) fails++; if (!leak) fails++;
}
print(fails ? 'FAILED ' + fails : 'all ' + n + ' coach spots pass (' + tot + ' ms)');
