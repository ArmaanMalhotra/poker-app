/* Random-but-legal hand generator for checking js/core/engine.js against PokerKit.
   Run from the poker/ directory:
     jsc sim/bench/rules/gen_hands.js -- hands=10000 seed=1 out=sim/bench/rules/hands.jsonl
   (jsc has no file writer, so the JSON lines go to stdout; redirect them.)
   Plays multi-hand "games" (consecutive hands at one table, so busts trigger the dead-button rule) with skewed
   edge-case settings: 2-10 seats, unequal stacks incl. sub-blind stacks, odd blinds, optional big-blind ante,
   heavy all-in frequency, and ~12% rigged boards that force multi-way ties (odd-chip splits).
   Each line is one hand: seats, stacks, blinds/ante, button/blinds, cards, every decision point's legal set and the
   chosen action, and final stacks. The engine is driven only through its public API; the test harness never edits
   js/ - it only rearranges the freshly shuffled deck in state.hand (before any card is seen) for the rigged boards. */
var ARGS = {};
(typeof arguments !== 'undefined' ? arguments : []).forEach(function (a) { var kv = a.split('='); ARGS[kv[0]] = kv[1]; });
['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/engine.js'].forEach(function (f) { load(f); });
var P = globalThis.Poker, En = P.Engine, C = P.Cards;
var TARGET = +(ARGS.hands || 10000), rng = new P.RNG(+(ARGS.seed || 1));
var RANKS = '23456789TJQKA', SUITS = 'cdhs';
function cs(c) { return RANKS[c >> 2] + SUITS[c & 3]; }
function card(s) { return RANKS.indexOf(s[0]) * 4 + SUITS.indexOf(s[1]); }

var BLINDS = [[1, 2], [5, 10], [25, 50], [2, 5], [3, 6], [50, 100], [1, 3], [7, 15]];
var RIGS = [ // rigged boards: everybody plays the board (royal) or the kicker decides among non-aces
  ['As', 'Ks', 'Qs', 'Js', 'Ts'], ['2c', '2d', '2h', '2s', 'Kd'], ['9h', 'Th', 'Jh', 'Qh', 'Kh']];

function makeStack(bb) {
  var r = rng.next();
  if (r < 0.12) return 1 + rng.int(Math.max(1, bb * 2));          // below / around the blind -> short blinds
  if (r < 0.45) return bb * (2 + rng.int(12)) + rng.int(bb);       // 2-14bb, odd amounts
  if (r < 0.8) return bb * (15 + rng.int(40)) + rng.int(bb);
  return bb * (60 + rng.int(150)) + rng.int(3);
}

function rigBoard(st) {
  var h = st.hand, nIn = 0, N = h.p.length, i, r, k;
  for (i = 0; i < N; i++) if (h.p[i].inHand) nIn++;
  var d = 2 * nIn, pos = [d + 1, d + 2, d + 3, d + 5, d + 7], want = rng.pick(RIGS).map(card);
  for (k = 0; k < 5; k++) { var j = h.deck.indexOf(want[k]); var t = h.deck[pos[k]]; h.deck[pos[k]] = want[k]; h.deck[j] = t; }
  // re-deal the holes from the (re-arranged) deck exactly as startHand does
  var dp = 0;
  for (i = 0; i < N; i++) h.holes[i] = h.p[i].inHand ? [] : null;
  for (r = 0; r < 2; r++) for (k = 1; k <= N; k++) { var s = (h.btn + k) % N; if (h.p[s].inHand) h.holes[s].push(h.deck[dp++]); }
}

function chooseAction(L, allinBias) {
  var r = rng.next();
  if (L.toCall > 0 && r < 0.18) return { type: 'fold' };
  if (!L.canRaise || r < 0.55) return { type: L.toCall > 0 ? 'call' : 'check' };
  var q = rng.next();
  if (q < allinBias) return { type: 'raise', to: L.maxTo };
  if (q < allinBias + 0.3) return { type: 'raise', to: L.minTo };
  return { type: 'raise', to: L.minTo + rng.int(Math.max(1, L.maxTo - L.minTo + 1)) };
}

var written = 0, gameNo = 0;
while (written < TARGET) {
  gameNo++;
  var nr = rng.next(), N = nr < 0.15 ? 2 : nr < 0.3 ? 3 : 3 + rng.int(8); // 2..10
  var bl = rng.pick(BLINDS), ante = rng.chance(0.4) ? bl[1] : 0;
  var names = []; for (var i = 0; i < N; i++) names.push('p' + i);
  var st = En.newGame(names, -1, 1 + rng.int(1e9), { n: N, sb: bl[0], bb: bl[1], ante: ante, stack: 1000 });
  for (i = 0; i < N; i++) st.seats[i].stack = makeStack(bl[1]);
  var total = st.seats.reduce(function (a, s) { return a + s.stack; }, 0);
  var allinBias = 0.25 + 0.5 * rng.next(), maxHands = 10 + rng.int(40), huHands = N === 2 || rng.chance(0.35) ? 1e9 : 2, hu = 0;
  while (En.liveSeats(st).length > 1 && st.handNo < maxHands && written < TARGET) {
    if (En.liveSeats(st).length === 2 && ++hu > huHands) break; // most games stop shortly after reaching heads-up
    var liveBefore = En.liveSeats(st), prev = { btn: st.btnPos, sb: st.sbPos, bb: st.bbPos };
    var stacksBefore = st.seats.map(function (s) { return s.stack; });
    En.startHand(st);
    var h = st.hand, rigged = false;
    // rigging must happen before any action (the board is only read from h.deck later; holes re-dealt)
    if (!h.done && rng.chance(0.12)) { rigBoard(st); rigged = true; }
    var nIn = 0; for (i = 0; i < N; i++) if (h.p[i].inHand) nIn++;
    var d = 2 * nIn;
    var rec = {
      game: gameNo, hand: st.handNo, n: N, sb: st.sb, bb: st.bb, ante: st.ante,
      live: liveBefore, startStacks: stacksBefore, prev: prev,
      btn: h.btn, sbSeat: h.sbSeat, bbSeat: h.bbSeat, sbPos: st.sbPos, heads: h.heads, rigged: rigged,
      holes: h.holes.map(function (x) { return x ? x.map(cs) : null; }),
      board5: [d + 1, d + 2, d + 3, d + 5, d + 7].map(function (p) { return cs(h.deck[p]); }),
      burns: [d, d + 4, d + 6].map(function (p) { return cs(h.deck[p]); }),
      posts: h.actions.filter(function (a) { return a.type === 'sb' || a.type === 'bb' || a.type === 'ante'; })
        .map(function (a) { return { seat: a.seat, type: a.type, add: a.add }; }),
      decisions: []
    };
    var guard = 0;
    while (!h.done && guard++ < 500) {
      var L = En.legal(st), a = chooseAction(L, allinBias);
      var dec = { seat: L.seat, street: h.street, toCall: L.toCall, canCheck: L.canCheck, canRaise: L.canRaise,
        minTo: L.minTo, maxTo: L.maxTo, currentBet: L.currentBet, myBet: L.myBet, stack: L.stack,
        acted: h.p[L.seat].acted, betFaced: h.p[L.seat].betFaced, lastRaise: h.lastRaise };
      // diagnostics: the largest live bet of anyone else, and whether anyone else could still call a raise
      var mo = 0, cover = false;
      for (var q = 0; q < N; q++) if (q !== L.seat && h.p[q].inHand && !h.p[q].folded) {
        mo = Math.max(mo, h.p[q].bet);
        if (!h.p[q].allIn && h.p[q].bet + st.seats[q].stack > L.currentBet) cover = true;
      }
      dec.maxOtherBet = mo; dec.othersCanCover = cover;
      var nA = h.actions.length;
      En.act(st, a);
      var ar = h.actions[nA];
      dec.act = { type: ar.type, to: ar.to, add: ar.add, allIn: ar.allIn };
      rec.decisions.push(dec);
    }
    rec.finalStacks = st.seats.map(function (s) { return s.stack; });
    rec.contrib = h.p.map(function (p) { return p.total; }); // chips each seat put in (after uncalled returns), ante included
    rec.folded = h.p.map(function (p) { return !p.inHand || p.folded; });
    rec.boardDealt = h.board.map(cs);
    rec.pots = h.result.pots.map(function (p) { return { amount: p.amount, winners: p.winners, eligible: p.eligible }; });
    rec.uncontested = !!h.result.uncontested;
    var tot = st.seats.reduce(function (x, s) { return x + s.stack; }, 0);
    if (tot !== total || !h.done) rec.engineError = 'chips ' + tot + ' vs ' + total + ' done=' + h.done;
    print(JSON.stringify(rec));
    written++;
  }
}
