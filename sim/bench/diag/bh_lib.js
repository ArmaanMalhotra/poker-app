/* Spot builder for the v3 bug hunt (sim/test_bughunt.js, sim/bench/diag/bh_*.js). load() from the poker/ directory.
   BH.spot({ n, bb, ante, stacks: {POS: bb}, hero: POS, hole: 'AhKd', board: 'AsKd2c..', line: [[POS, 'f'|'c'|'a'|raise-to bb]], conf })
   positions are named from the big blind backwards (heads-up: SB, BB): BB SB BTN CO HJ LJ U2 U1 U0. */
var BH = (function () {
  var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
    'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
    'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js'];
  var root = globalThis.BH_ROOT || '';
  FILES.forEach(function (f) { load(root + f); });
  var P = globalThis.Poker, C = P.Cards, En = P.Engine, CFG = P.Elite.CONFIG;
  P.EliteBench = { iterCap: true, capScale: 0.5 };
  var NAMES = ['BB', 'SB', 'BTN', 'CO', 'HJ', 'LJ', 'U2', 'U1', 'U0'];
  function cards(s) { return (s.match(/../g) || []).map(function (c) { return C.parseCard(c); }); }
  function build(o) {
    var n = o.n || 6, bb = o.bb || 50;
    var g = new P.Game({ mode: 'sim', seed: o.seed || 11, humanSeat: -1, tiers: Array(n).fill('elite'), archs: Array(n).fill(o.arch || 'machine'), trialScale: 0.3, sb: bb / 2, bb: bb, ante: (o.ante || 0) * bb, startStack: (o.depth || 100) * bb });
    var g0 = new P.Game({ mode: 'sim', seed: o.seed || 11, humanSeat: -1, tiers: Array(n).fill('elite'), archs: Array(n).fill(o.arch || 'machine'), sb: bb / 2, bb: bb, startStack: 100 * bb });
    g0.startHand();
    var map = {}, h0 = g0.state.hand, k, s;
    if (n === 2) { map.SB = h0.sbSeat; map.BB = h0.bbSeat; } else for (k = 0; k < n; k++) map[NAMES[k]] = (h0.bbSeat - k + n) % n;
    for (var p in o.stacks || {}) g.state.seats[map[p]].stack = Math.round(o.stacks[p] * bb);
    g.startHand();
    var h = g.state.hand, used = {}, hero = map[o.hero], hole = cards(o.hole), board = cards(o.board || '');
    if (h.bbSeat !== map.BB) throw new Error('positions moved');
    hole.concat(board).forEach(function (c) { used[c] = 1; });
    var rest = []; h.deck.forEach(function (c) { if (!used[c]) rest.push(c); });
    for (s = 0; s < n; s++) h.holes[s] = s === hero ? hole : [rest.pop(), rest.pop()];
    var i = h.dp; [0, 3, 4].forEach(function (b0, z) { h.deck[i++] = rest.pop(); var m = z === 0 ? 3 : 1; for (var q = 0; q < m; q++) h.deck[i++] = board[b0 + q] !== undefined ? board[b0 + q] : rest.pop(); });
    (o.line || []).forEach(function (a) {
      if (h.toAct !== map[a[0]]) throw new Error('order: expected ' + a[0] + ' got ' + Object.keys(map).filter(function (x) { return map[x] === h.toAct; })[0]);
      var L = En.legal(g.state);
      if (a[1] === 'f') g.apply({ type: 'fold' }); else if (a[1] === 'c') g.apply({ type: L.toCall ? 'call' : 'check' }); else if (a[1] === 'a') g.apply({ type: 'raise', to: L.maxTo }); else g.apply({ type: 'raise', to: Math.round(a[1] * bb) });
    });
    if (h.toAct !== hero) throw new Error('hero not to act');
    return { g: g, h: h, map: map, hero: hero };
  }
  function withConf(conf, f) {
    var save = {}, had = {}, k; for (k in conf || {}) { had[k] = k in CFG; save[k] = CFG[k]; CFG[k] = conf[k]; }
    try { return f(); } finally { for (k in save) { if (had[k]) CFG[k] = save[k]; else delete CFG[k]; } }
  }
  function spot(o) {
    return withConf(o.conf, function () {
      var S = build(o), d;
      P.EliteDiag = {}; try { d = P.Elite.decide(S.g.bots[S.hero], S.g.eliteView(S.hero)); d.path = P.EliteDiag.path; } finally { P.EliteDiag = undefined; }
      var pr = d.meta.probs || {}, L = En.legal(S.g.state);
      return { probs: pr, act: d.action, path: d.path, notes: (d.meta.notes || []).join(' | '), S: S, L: L, pFold: pr.fold || 0, solver: d.meta.solver };
    });
  }
  function fmt(r) { return r.path + ' ' + JSON.stringify(r.probs, function (k, v) { return typeof v === 'number' ? +v.toFixed(3) : v; }) + '  [' + r.notes + ']'; }
  return { P: P, spot: spot, build: build, withConf: withConf, cards: cards, fmt: fmt };
})();
