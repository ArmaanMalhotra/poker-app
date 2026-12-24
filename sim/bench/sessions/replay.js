/* Re-play a saved Elite day exactly, recovering the human's actions by search.
   The save keeps the seed, the bots and every hand's net-chip vector (game.history) but not the actions. The game is
   deterministic given the seed and the human's actions (deal RNG, bot RNG, solver RNG are all seeded), so we
   replay hand by hand and depth-first search over the human's choices until every seat's net for the hand matches
   the history exactly. The bots are never forced: each bot action is the one the real code samples.
   Caveats: (1) the solver has a 420 ms time budget, so if it stopped on time rather than on its iteration cap in the
   browser the replay can diverge; we log solver iterations to check; (2) a page reload in the real session resets
   in-hand Elite beliefs (eliteStore.hand), which we cannot see; (3) when several human lines give identical nets
   (e.g. any raise size that gets folded to) the first one found is used.
   usage: jsc sim/bench/sessions/replay.js -- <saved_v1.json> <out.json> [maxNodesPerHand=600]   (run from poker/) */
var FILES = ['js/core/rng.js','js/core/cards.js','js/core/evaluator.js','js/core/equity.js','js/core/engine.js','js/tourney.js','js/ai/preflop_data.js','js/ai/ranges.js','js/ai/opponentModel.js','js/ai/psyche.js','js/ai/tourneyPsyche.js','js/ai/archetypes.js','js/ai/leaks.js','js/ai/timing.js','js/ai/chat.js','js/ai/brain.js','js/ai/solver.js','js/ai/elite_preflop.js','js/ai/icmpf.js','js/ai/elite.js','js/game.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker, C = P.Cards, En = P.Engine;
var db = JSON.parse(readFile(arguments[0])), sv = db.current.game, outPath = arguments[1], MAXN = +(arguments[2] || 600);
var HS = sv.humanSeat;
var g0 = new P.Game({ mode: sv.mode, seed: sv.seed, humanSeat: HS, numPlayers: sv.numPlayers || sv.state.seats.length, startStack: sv.startStack, sb: sv.sb, bb: sv.bb, ante: sv.ante, risingBlinds: !!sv.sched, sched: sv.sched });
var namesOk = Object.keys(sv.bots).every(function (k) { return g0.bots[k] && g0.bots[k].name === sv.bots[k].name && g0.bots[k].arch === sv.bots[k].arch; });
print('bots rebuilt identically: ' + namesOk);

// solver iteration accounting (time budget vs cap)
var solveLog = [], origSolve = P.Solver.solve;
P.Solver.solve = function (spec) { var s = origSolve(spec); solveLog.push({ it: s.t, ms: s.ms, cap: spec.iters }); return s; };

function snap(g) { var S = g.eliteStore || {}; return { j: JSON.stringify(g.toJSON()), e: JSON.stringify({ prof: S.prof, lastShowBluff: S.lastShowBluff }) }; }
function unsnap(s) { var g = P.Game.fromJSON(JSON.parse(s.j)); var e = JSON.parse(s.e); g.eliteStore = {}; if (e.prof) g.eliteStore.prof = e.prof; if (e.lastShowBluff) g.eliteStore.lastShowBluff = e.lastShowBluff; return g; }

function candidates(g, target) {
  var st = g.state, h = st.hand, L = En.legal(st), p = h.p[HS], out = [], seen = {};
  function add(a) { var k = a.type + (a.to || ''); if (!seen[k]) { seen[k] = 1; out.push(a); } }
  if (L.toCall > 0) add({ type: 'fold' }); else add({ type: 'check' });
  if (L.toCall > 0) add({ type: 'call' });
  if (!L.canRaise) return out;
  var half = st.bb / 2, RS = 1;
  for (var q = 1; q <= half; q *= 10) [1, 2, 2.5, 5].forEach(function (m) { var v = m * q; if (v <= half && v === Math.round(v) && v > RS) RS = v; });
  function snapTo(v) { v = Math.round(v / RS) * RS; if (v >= L.maxTo) return L.maxTo; if (v <= L.minTo) return L.minTo; return v; }
  function addTo(v) { if (v >= L.minTo && v <= L.maxTo) add({ type: 'raise', to: v === L.maxTo ? L.maxTo : v }); }
  // sizes deduced from the hand's net vector: totals that make some losing seat's contribution exact
  target.forEach(function (n, s) { if (n < 0) addTo(p.bet + (-n - p.total)); });
  addTo(L.minTo); addTo(L.maxTo);
  [0.5, 0.75, 1].forEach(function (f) { addTo(snapTo(L.currentBet + f * (L.pot + L.toCall))); });
  if (h.street === 0) {
    (h.currentBet <= st.bb ? [2, 2.2, 2.5, 3, 3.5, 4, 5] : []).forEach(function (k) { addTo(snapTo(k * st.bb)); });
    if (h.currentBet > st.bb) [2.5, 3, 3.5, 4].forEach(function (k) { addTo(snapTo(k * h.currentBet)); });
  }
  [0.33, 0.25, 0.66, 1.25, 1.5, 2].forEach(function (f) { addTo(snapTo(L.currentBet + f * (L.pot + L.toCall))); });
  return out;
}

var nodes = 0, STRICT = true;
function run(base, choices, target) { // replay one hand with a prefix of human choices
  nodes++;
  var g = unsnap(base), dec = [], k = 0;
  g.startHand();
  var h = g.state.hand;
  while (!h.done) {
    var seat = g.toAct();
    if (seat === HS) {
      var c = candidates(g, target);
      if (k >= choices.length) return { need: c.length };
      var a = c[choices[k++]];
      dec.push({ seat: seat, human: true, action: a, street: h.street, n: h.actions.length });
      g.apply(a);
    } else {
      var d = g.decideBot();
      dec.push({ seat: seat, human: false, action: d.action, street: h.street, n: h.actions.length, meta: { notes: d.meta.notes, probs: d.meta.probs, cls: d.meta.cls, eq: d.meta.eq, eqTrue: d.meta.eqTrue, opts: d.meta.opts, think: d.think } });
      g.apply(d.action);
    }
    // a folded seat's final net is exactly minus what it put in
    for (var s = 0; s < h.p.length; s++) {
      if (!h.p[s].inHand) continue;
      if (h.p[s].folded && -h.p[s].total !== target[s]) return { dead: true };
      // strict mode: a losing seat ends having put in exactly -net, so it can never have put in more
      // (false only if a net loser won a side pot back; the search retries without this rule)
      if (STRICT && target[s] < 0 && h.p[s].total > -target[s]) return { dead: true };
    }
  }
  var net = h.result.net, ok = net.every(function (x, i) { return (x || 0) === (target[i] || 0); });
  return { done: true, ok: ok, g: g, dec: dec };
}
function search(base, target, choices) {
  if (nodes > MAXN) return null;
  var r = run(base, choices, target);
  if (r.done) return r.ok ? r : null;
  if (r.dead) return null;
  for (var i = 0; i < r.need; i++) { var x = search(base, target, choices.concat([i])); if (x) return x; if (nodes > MAXN) return null; }
  return null;
}

var g = g0, out = [], t0 = Date.now(), failedAt = -1;
for (var hi = 0; hi < sv.history.length; hi++) {
  var target = sv.history[hi].net, base = snap(g);
  nodes = 0; var sl0 = solveLog.length;
  STRICT = true; var r = search(base, target, []);
  if (!r) { print('hand ' + sv.history[hi].hand + ': strict search failed after ' + nodes + ' replays, retrying without the loser-total rule'); nodes = 0; STRICT = false; r = search(base, target, []); }
  if (!r) { failedAt = sv.history[hi].hand; print('hand ' + sv.history[hi].hand + ': no human line reproduces the nets (' + nodes + ' replays); stopping'); break; }
  g = r.g;
  var h = g.state.hand;
  out.push({ hand: h.id, btn: h.btn, sbSeat: h.sbSeat, bbSeat: h.bbSeat, blinds: [g.state.sb, g.state.bb, g.state.ante || 0], startStacks: h.startStacks, holes: h.holes.map(function (x) { return x ? x.map(C.cardStr) : null; }),
    board: h.board.map(C.cardStr), actions: h.actions.map(function (a) { return a.type === 'deal' ? { street: a.street, deal: a.board.map(C.cardStr) } : { street: a.street, seat: a.seat, type: a.type, to: a.to, add: a.add, allIn: !!a.allIn, pot: a.pot }; }),
    decisions: r.dec, net: h.result.net, allinSnapshot: h.allinSnapshot ? { street: h.allinSnapshot.street, board: h.allinSnapshot.board.map(C.cardStr), seats: h.allinSnapshot.seats } : null,
    pots: h.result.pots, replays: nodes, solves: solveLog.slice(sl0) });
  print('hand ' + h.id + ' ok (' + nodes + ' replays, ' + Math.round((Date.now() - t0) / 1000) + 's)');
}
// validation: the save keeps the last hand's full action list
var val = null;
if (failedAt < 0 && sv.state.hand) {
  var mine = g.state.hand.actions, theirs = sv.state.hand.actions;
  val = mine.length === theirs.length && mine.every(function (a, i) { return a.type === theirs[i].type && a.seat === theirs[i].seat && (a.to || 0) === (theirs[i].to || 0); });
  print('last hand action list identical to the save: ' + val);
}
var capHit = solveLog.filter(function (s) { return s.it >= s.cap; }).length;
print('solves: ' + solveLog.length + ', reached iteration cap: ' + capHit);
writeFile(outPath, JSON.stringify({ seed: sv.seed, mode: sv.mode, humanSeat: HS, bots: Object.keys(g.bots).map(function (k) { var b = g.bots[k]; return { seat: +k, name: b.name, tier: b.tier, arch: b.arch, label: b.label }; }),
  botsRebuilt: namesOk, failedAt: failedAt, lastHandMatches: val, solveStats: { n: solveLog.length, capHit: capHit }, hands: out }, null, 1));
