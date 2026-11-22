/* Rebuild every hand's cards from a saved game (pokerPractice.v1 -> current.game).
   The engine's deal RNG (state.rng) is seeded from the game seed and is only consumed by startHand, so the
   button, blinds, hole cards and the 5-card runout of every hand follow from the seed plus who was still live
   (which follows from the per-hand net vectors in game.history). Bot decisions are NOT replayed.
   usage: jsc sim/bench/sessions/reconstruct.js -- <saved_v1.json> <out.json>     (run from poker/) */
var FILES = ['js/core/rng.js','js/core/cards.js','js/core/evaluator.js','js/core/equity.js','js/core/engine.js','js/tourney.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker, C = P.Cards, En = P.Engine;
var db = JSON.parse(readFile(arguments[0])), g = db.current.game, out = arguments[1];
var n = g.numPlayers || g.state.seats.length, start = g.startStack || 1000;
var names = g.state.seats.map(function (s) { return s.name; });
var lv0 = g.sched ? g.sched.levels[0] : [g.sb || 25, g.bb || 50, g.ante || 0];
var st = En.newGame(names, g.humanSeat, g.seed, { n: n, stack: start, sb: lv0[0], bb: lv0[1], ante: lv0[2] || 0, tour: g.tour ? { handsPerLevel: g.tour.handsPerLevel, levels: g.tour.levels, prizes: g.tour.prizes } : null, sched: g.sched });
var stacks = []; for (var i = 0; i < n; i++) stacks.push(start);
var hands = [];
g.history.forEach(function (rec) {
  for (var i = 0; i < n; i++) st.seats[i].stack = stacks[i], st.seats[i].busted = stacks[i] <= 0;
  En.startHand(st);
  var h = st.hand;
  if (h.id !== rec.hand) throw new Error('hand number mismatch ' + h.id + ' vs ' + rec.hand);
  var d0 = h.dp, board = [h.deck[d0 + 1], h.deck[d0 + 2], h.deck[d0 + 3], h.deck[d0 + 5], h.deck[d0 + 7]]; // burn before each street
  hands.push({ hand: h.id, blinds: [st.sb, st.bb, st.ante || 0], btn: h.btn, sbSeat: h.sbSeat, bbSeat: h.bbSeat,
    startStacks: stacks.slice(), holes: h.holes.map(function (x) { return x ? x.map(C.cardStr) : null; }),
    board: board.map(C.cardStr), net: rec.net, holesRaw: h.holes, boardRaw: board });
  for (i = 0; i < n; i++) stacks[i] += rec.net[i] || 0;
});
// validation against the last hand the save still holds in full
var last = g.state.hand, mine = hands[hands.length - 1], ok = !!last;
if (last) for (var s = 0; s < n; s++) if (last.holes[s] && JSON.stringify(last.holes[s]) !== JSON.stringify(mine.holesRaw[s])) ok = false;
if (last && JSON.stringify(last.board) !== JSON.stringify(mine.boardRaw.slice(0, last.board.length))) ok = false;
var finalOk = stacks.every(function (x, i) { return x === g.state.seats[i].stack; });
print('hands ' + hands.length + ', last-hand cards match save: ' + ok + ', final stacks match: ' + finalOk);
var res = { seed: g.seed, mode: g.mode, humanSeat: g.humanSeat, names: names, bots: Object.keys(g.bots).map(function (k) { var b = g.bots[k]; return { seat: +k, name: b.name, tier: b.tier, arch: b.arch, label: b.label }; }),
  validation: { lastHandCards: ok, finalStacks: finalOk }, lastHand: last ? { actions: last.actions, result: last.result, holes: last.holes.map(function (x) { return x ? x.map(C.cardStr) : null; }), board: last.board.map(C.cardStr) } : null, hands: hands };
writeFile(out, JSON.stringify(res, null, 1));
