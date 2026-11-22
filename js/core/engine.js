/* No-Limit Hold'em rules engine. Pure JSON state so it can be saved/restored exactly.
   Rules implemented: blinds (short blinds post all-in), min-raise = last full raise, short all-in raises do not
   re-open action (cumulative short raises do), uncalled bets returned, layered side pots, odd chips to first
   winner left of button, TDA dead-button (BB always advances one live player), heads-up button posts SB.
   Tournament option (opts.tour = {handsPerLevel, levels:[[sb,bb,ante],...]}): blinds rise by hand count and the
   big blind posts a big-blind ante (dead money: blind first, then ante; the ante goes into the main pot, not into the
   BB's live bet, and is never returned to the BB). A player who already covers every all-in bet with nobody else able
   to act gets no decision, and no raise is offered when no opponent could call more.
   Day-mode rising blinds (opts.sched, same shape, no payout) use the same level clock.
   Finishing places are recorded for both formats (seat.place; same-hand busts: bigger starting stack places higher).
   Table size: any number of seats (the game uses 3..10). There is no global seat count: every function derives it from
   state.seats.length (or h.p.length for hand-only helpers). state.n mirrors it for convenience. */
(function (P) {
  'use strict';
  var DEFAULT_N = 5; // only the default table size; never assume it (use state.seats.length)

  function newGame(names, humanSeat, seed, opts) {
    opts = opts || {};
    var N = opts.n || names.length || DEFAULT_N;
    var rng = new P.RNG(seed);
    var seats = [];
    for (var i = 0; i < N; i++) seats.push({ name: names[i], stack: opts.stack || 1000, busted: false, isHuman: i === humanSeat, bustHand: -1 });
    return {
      sb: opts.sb || 25, bb: opts.bb || 50, ante: opts.ante || 0, level: 1, n: N, tour: opts.tour || null, sched: opts.sched || null, seats: seats, handNo: 0,
      btnPos: -1, sbPos: -1, bbPos: -1, rng: rng.s, hand: null, seed: seed
    };
  }

  function live(state, i) { return !state.seats[i].busted && state.seats[i].stack > 0; }
  function liveSeats(state) { var N = state.seats.length, o = []; for (var i = 0; i < N; i++) if (live(state, i)) o.push(i); return o; }
  function nextLive(state, from) {
    var N = state.seats.length;
    for (var k = 1; k <= N; k++) { var j = (from + k) % N; if (live(state, j)) return j; }
    return -1;
  }

  function startHand(state) {
    var N = state.seats.length, L = liveSeats(state);
    if (L.length < 2) return false;
    var rng = new P.RNG(state.rng);
    state.handNo++;
    if (state.tour || state.sched) setLevel(state);
    // ---- positions
    if (state.bbPos < 0) {
      var b = L[rng.int(L.length)];
      state.btnPos = b;
      if (L.length === 2) { state.sbPos = b; state.bbPos = nextLive(state, b); }
      else { state.sbPos = nextLive(state, b); state.bbPos = nextLive(state, state.sbPos); }
    } else if (L.length === 2) {
      var nbb = nextLive(state, state.bbPos);
      state.bbPos = nbb;
      state.sbPos = state.btnPos = nextLive(state, nbb);
    } else {
      var prevBB = state.bbPos, prevSB = state.sbPos;
      state.btnPos = prevSB;
      state.sbPos = prevBB;
      state.bbPos = nextLive(state, prevBB);
      if (state.btnPos === state.bbPos || state.sbPos === state.bbPos) { // safety
        state.sbPos = prevBB; state.btnPos = prevSB;
      }
    }
    var deck = rng.shuffle(P.Cards.freshDeck());
    state.rng = rng.s;
    var h = {
      id: state.handNo, btn: state.btnPos, bbSeat: state.bbPos,
      sbSeat: live(state, state.sbPos) && state.sbPos !== state.bbPos ? state.sbPos : -1,
      deck: deck, dp: 0, holes: [], board: [], street: 0,
      p: [], currentBet: 0, lastRaise: state.bb, toAct: -1, actions: [], raises: 0,
      startStacks: state.seats.map(function (s) { return s.stack; }),
      preflopAggressor: -1, streetAggressor: -1, lastAggressor: -1,
      done: false, result: null, allinSnapshot: null, heads: L.length === 2
    };
    for (var i = 0; i < N; i++) {
      var inH = live(state, i);
      h.p.push({ inHand: inH, folded: !inH, allIn: false, bet: 0, total: 0, acted: false, betFaced: 0 });
      h.holes.push(null);
    }
    // deal two cards each starting left of button
    for (var r = 0; r < 2; r++) for (var k = 1; k <= N; k++) {
      var s = (h.btn + k) % N;
      if (!h.p[s].inHand) continue;
      if (!h.holes[s]) h.holes[s] = [];
      h.holes[s].push(deck[h.dp++]);
    }
    state.hand = h;
    if (h.sbSeat >= 0) post(state, h.sbSeat, state.sb, 'sb');
    post(state, h.bbSeat, state.bb, 'bb');
    if (state.ante > 0 && state.seats[h.bbSeat].stack > 0) postAnte(state, h.bbSeat, state.ante);
    h.currentBet = state.bb; // even if BB is short, the bet to call is a full BB (standard rule)
    h.lastRaise = state.bb;
    // first to act preflop
    h.toAct = h.heads ? (h.sbSeat >= 0 ? h.sbSeat : nextToAct(state, h.bbSeat)) : nextToAct(state, h.bbSeat);
    if (h.toAct < 0 || !needsAction(h, h.toAct)) { h.toAct = findNext(state, h.bbSeat); }
    if (h.toAct < 0) endRound(state);
    return true;
  }

  function post(state, seat, amt, kind) {
    var h = state.hand, s = state.seats[seat], p = h.p[seat];
    var a = Math.min(amt, s.stack);
    s.stack -= a; p.bet += a; p.total += a;
    if (s.stack === 0) p.allIn = true;
    h.actions.push({ seat: seat, street: 0, type: kind, to: p.bet, add: a, allIn: p.allIn, pot: 0, raiseNum: 0 });
  }

  /* big-blind ante: posted after the blind (TDA), dead money */
  function postAnte(state, seat, amt) {
    var h = state.hand, s = state.seats[seat], p = h.p[seat];
    var a = Math.min(amt, s.stack);
    s.stack -= a; p.total += a;
    if (s.stack === 0) p.allIn = true;
    h.actions.push({ seat: seat, street: 0, type: 'ante', to: p.bet, add: a, allIn: p.allIn, pot: 0, raiseNum: 0 });
  }
  function levelIndex(state, handNo) {
    var t = state.tour || state.sched;
    return Math.min(Math.floor((handNo - 1) / t.handsPerLevel), t.levels.length - 1);
  }
  function setLevel(state) {
    var i = levelIndex(state, state.handNo), L = (state.tour || state.sched).levels[i];
    state.level = i + 1; state.sb = L[0]; state.bb = L[1]; state.ante = L[2] || 0;
  }

  function needsAction(h, i) {
    var p = h.p[i];
    if (!p.inHand || p.folded || p.allIn) return false;
    if (p.bet < h.currentBet && coversAllIns(h, i)) return false;
    return !p.acted || p.bet < h.currentBet;
  }
  /* true when every other live player is all-in and none has a bigger bet than seat i. Then a "call" up to
     currentBet is phantom: e.g. the SB over a short all-in BB (currentBet stays a full BB under TDA 56-B). The
     extra chips would come straight back as uncalled and a fold would concede a pot already matched, so no
     decision is offered (as in PokerKit). The full-BB rule still binds anyone who has a real decision. */
  function coversAllIns(h, i) {
    var N = h.p.length, mine = h.p[i].bet;
    for (var j = 0; j < N; j++) {
      var q = h.p[j];
      if (j === i || !q.inHand || q.folded) continue;
      if (!q.allIn || q.bet > mine) return false;
    }
    return true;
  }
  function nextToAct(state, from) {
    var h = state.hand, N = h.p.length;
    for (var k = 1; k <= N; k++) { var j = (from + k) % N; if (needsAction(h, j)) return j; }
    return -1;
  }
  var findNext = nextToAct;

  function potTotal(h) { var N = h.p.length, s = 0; for (var i = 0; i < N; i++) s += h.p[i].total; return s; }
  function potBeforeStreet(h) { var N = h.p.length, s = 0; for (var i = 0; i < N; i++) s += h.p[i].total - h.p[i].bet; return s; }

  function legal(state) {
    var h = state.hand;
    if (!h || h.done || h.toAct < 0) return null;
    var i = h.toAct, p = h.p[i], s = state.seats[i], N = h.p.length;
    var toCall = Math.min(h.currentBet - p.bet, s.stack);
    var maxTo = p.bet + s.stack;
    var canRaiseRule = !p.acted || (h.currentBet - p.betFaced) >= h.lastRaise || (p.betFaced === 0 && h.currentBet > 0 && h.street > 0);
    // can any opponent still put in more than the current bet? if not, a raise could never be called
    var othersCanCall = 0;
    for (var j = 0; j < N; j++) {
      var q = h.p[j];
      if (j !== i && q.inHand && !q.folded && !q.allIn && q.bet + state.seats[j].stack > h.currentBet) othersCanCall++;
    }
    var canRaise = canRaiseRule && maxTo > h.currentBet && othersCanCall > 0;
    var minTo = Math.min(h.currentBet + h.lastRaise, maxTo);
    if (h.currentBet === 0) minTo = Math.min(state.bb, maxTo);
    return {
      seat: i, toCall: toCall, canCheck: toCall === 0, canRaise: canRaise, minTo: minTo, maxTo: maxTo,
      currentBet: h.currentBet, myBet: p.bet, stack: s.stack, pot: potTotal(h), isBet: h.currentBet === 0
    };
  }

  /* action: {type:'fold'|'check'|'call'|'raise', to} ; returns true if applied */
  function act(state, action) {
    var h = state.hand, L = legal(state);
    if (!L) return false;
    var i = L.seat, p = h.p[i], s = state.seats[i], N = h.p.length;
    var type = action.type, potBefore = potTotal(h);
    if (type === 'check' && !L.canCheck) type = 'call';
    if (type === 'call' && L.toCall === 0) type = 'check';
    if (type === 'raise' && !L.canRaise) type = L.toCall > 0 ? 'call' : 'check';
    var rec = { seat: i, street: h.street, type: type, to: p.bet, add: 0, allIn: false, pot: potBefore, raiseNum: h.raises, facing: h.currentBet - p.bet };
    if (type === 'fold') {
      p.folded = true; p.acted = true;
    } else if (type === 'check') {
      p.acted = true; p.betFaced = h.currentBet;
    } else if (type === 'call') {
      var a = Math.min(h.currentBet - p.bet, s.stack);
      s.stack -= a; p.bet += a; p.total += a; rec.add = a; rec.to = p.bet;
      if (s.stack === 0) p.allIn = true;
      p.acted = true; p.betFaced = h.currentBet;
    } else if (type === 'raise') {
      var to = Math.round(action.to || L.minTo);
      if (to < L.minTo) to = L.minTo;
      if (to > L.maxTo) to = L.maxTo;
      if (to <= h.currentBet) { // degenerate -> call
        return act(state, { type: 'call' });
      }
      var add = to - p.bet;
      s.stack -= add; p.bet = to; p.total += add; rec.add = add; rec.to = to;
      if (s.stack === 0) p.allIn = true;
      var inc = to - h.currentBet;
      if (inc >= h.lastRaise) h.lastRaise = inc;
      rec.type = h.currentBet === 0 ? 'bet' : 'raise';
      h.currentBet = to;
      h.raises++;
      p.acted = true; p.betFaced = to;
      h.streetAggressor = i; h.lastAggressor = i;
      if (h.street === 0) h.preflopAggressor = i;
    }
    rec.allIn = p.allIn;
    h.actions.push(rec);
    // only one player left?
    var remaining = 0, last = -1;
    for (var j = 0; j < N; j++) if (h.p[j].inHand && !h.p[j].folded) { remaining++; last = j; }
    if (remaining === 1) { finishUncontested(state, last); return true; }
    var nx = nextToAct(state, i);
    if (nx < 0) endRound(state); else h.toAct = nx;
    return true;
  }

  function returnUncalled(state) {
    var h = state.hand, max = -1, maxI = -1, second = 0, N = h.p.length;
    for (var i = 0; i < N; i++) {
      var b = h.p[i].bet;
      if (b > max) { second = Math.max(second, max); max = b; maxI = i; }
      else if (b > second) second = b;
    }
    if (maxI >= 0 && max > second) {
      var r = max - second;
      h.p[maxI].bet -= r; h.p[maxI].total -= r; state.seats[maxI].stack += r;
      if (r > 0) { h.p[maxI].allIn = false; if (state.seats[maxI].stack === 0) h.p[maxI].allIn = true; }
      h.actions.push({ seat: maxI, street: h.street, type: 'return', to: h.p[maxI].bet, add: -r, allIn: false, pot: potTotal(h), raiseNum: h.raises });
    }
  }

  function endRound(state) {
    var h = state.hand, N = h.p.length;
    returnUncalled(state);
    for (var i = 0; i < N; i++) { h.p[i].bet = 0; h.p[i].acted = false; h.p[i].betFaced = 0; }
    h.currentBet = 0; h.lastRaise = state.bb; h.raises = 0; h.streetAggressor = -1;
    var liveIn = 0, canAct = 0;
    for (i = 0; i < N; i++) if (h.p[i].inHand && !h.p[i].folded) { liveIn++; if (!h.p[i].allIn) canAct++; }
    if (h.street === 3) { showdown(state); return; }
    if (canAct <= 1) {
      if (!h.allinSnapshot) {
        h.allinSnapshot = { street: h.street, board: h.board.slice(), seats: [] };
        for (i = 0; i < N; i++) if (h.p[i].inHand && !h.p[i].folded) h.allinSnapshot.seats.push(i);
      }
      while (h.board.length < 5) dealStreet(state);
      h.street = 3;
      showdown(state);
      return;
    }
    dealStreet(state);
    h.toAct = nextToAct(state, h.btn);
    if (h.toAct < 0) endRound(state);
  }

  function dealStreet(state) {
    var h = state.hand;
    h.dp++; // burn
    if (h.board.length === 0) { h.board.push(h.deck[h.dp++], h.deck[h.dp++], h.deck[h.dp++]); h.street = 1; }
    else { h.board.push(h.deck[h.dp++]); h.street = h.board.length === 4 ? 2 : 3; }
    h.actions.push({ seat: -1, street: h.street, type: 'deal', board: h.board.slice() });
  }

  function finishUncontested(state, winner) {
    var h = state.hand, N = h.p.length;
    returnUncalled(state);
    var pot = potTotal(h);
    state.seats[winner].stack += pot;
    for (var i = 0; i < N; i++) h.p[i].bet = 0;
    h.result = { uncontested: true, pots: [{ amount: pot, winners: [winner], eligible: [winner] }], winners: [{ seat: winner, amount: pot }], shown: [], scores: {} };
    finalize(state);
  }

  /* Layered pots. The big-blind ante is dead money (TDA/BARGE big-blind ante): it is taken out of the BB's
     contribution before layering and added to the main pot, which every live player is eligible for, so it is
     never returned to the BB as an unmatched layer. Read from the 'ante' action so restored states work too. */
  function buildPots(h) {
    var lives = [], i, N = h.p.length, c = [], dead = 0;
    for (i = 0; i < N; i++) c.push(h.p[i].total);
    for (i = 0; i < h.actions.length; i++) {
      var a = h.actions[i];
      if (a.type === 'ante' && a.add > 0) { c[a.seat] -= a.add; dead += a.add; }
    }
    for (i = 0; i < N; i++) if (h.p[i].inHand && !h.p[i].folded) lives.push(i);
    var levels = lives.map(function (s) { return c[s]; }).filter(function (v, k, a) { return a.indexOf(v) === k; }).sort(function (a, b) { return a - b; });
    var pots = [], prev = 0;
    for (var l = 0; l < levels.length; l++) {
      var L = levels[l], amt = 0;
      for (i = 0; i < N; i++) amt += Math.max(0, Math.min(c[i], L) - Math.min(c[i], prev));
      var elig = lives.filter(function (s) { return c[s] >= L; });
      if (amt > 0) pots.push({ amount: amt, eligible: elig });
      prev = L;
    }
    var extra = 0;
    for (i = 0; i < N; i++) extra += Math.max(0, c[i] - prev);
    if (extra > 0 && pots.length) pots[pots.length - 1].amount += extra;
    if (dead > 0) {
      if (pots.length) pots[0].amount += dead; else pots.push({ amount: dead, eligible: lives.slice() });
    }
    return pots;
  }

  function showdown(state) {
    var h = state.hand, E = P.Eval, scores = {}, i, N = h.p.length;
    var pots = buildPots(h);
    var shown = [];
    for (i = 0; i < N; i++) if (h.p[i].inHand && !h.p[i].folded) {
      scores[i] = E.evaluate(h.holes[i].concat(h.board), 7);
      shown.push(i);
    }
    var winnersAgg = {};
    for (var k = 0; k < pots.length; k++) {
      var pot = pots[k], best = -1, ws = [];
      for (var e = 0; e < pot.eligible.length; e++) {
        var s = pot.eligible[e];
        if (scores[s] > best) { best = scores[s]; ws = [s]; } else if (scores[s] === best) ws.push(s);
      }
      // order winners clockwise from button for odd chips
      ws.sort(function (a, b) { return ((a - h.btn + N - 1) % N) - ((b - h.btn + N - 1) % N); });
      var share = Math.floor(pot.amount / ws.length), rem = pot.amount - share * ws.length;
      for (var w = 0; w < ws.length; w++) {
        var amt = share + (w < rem ? 1 : 0);
        state.seats[ws[w]].stack += amt;
        winnersAgg[ws[w]] = (winnersAgg[ws[w]] || 0) + amt;
      }
      pot.winners = ws;
    }
    // showdown order: last aggressor first (river), else first left of button
    var first = h.lastAggressor >= 0 && shown.indexOf(h.lastAggressor) >= 0 ? h.lastAggressor : -1;
    shown.sort(function (a, b) {
      if (a === first) return -1; if (b === first) return 1;
      return ((a - h.btn + N - 1) % N) - ((b - h.btn + N - 1) % N);
    });
    h.result = {
      uncontested: false, pots: pots, scores: scores, shown: shown,
      winners: Object.keys(winnersAgg).map(function (s) { return { seat: +s, amount: winnersAgg[s] }; })
    };
    finalize(state);
  }

  function finalize(state) {
    var h = state.hand, N = h.p.length;
    h.done = true; h.toAct = -1; h.street = Math.max(h.street, h.result.uncontested ? h.street : 3);
    h.result.net = state.seats.map(function (s, i) { return s.stack - h.startStacks[i]; });
    var out = [];
    for (var i = 0; i < N; i++) {
      if (!state.seats[i].busted && state.seats[i].stack <= 0 && h.p[i].inHand) {
        state.seats[i].busted = true; state.seats[i].bustHand = state.handNo; out.push(i);
      }
    }
    // finishing places: players busting in the same hand are ranked by their stack at the start of it
    var left = liveSeats(state).length;
    out.sort(function (a, b) { return h.startStacks[b] - h.startStacks[a] || a - b; });
    out.forEach(function (s, k) { state.seats[s].place = left + 1 + k; });
    if (left === 1) state.seats[liveSeats(state)[0]].place = 1;
  }

  /* helpers for AI / UI */
  function positionInfo(state, seat) {
    var h = state.hand, N = h.p.length;
    // order of action preflop among players in hand: compute seats from SB position clockwise
    var order = [], k, s;
    for (k = 1; k <= N; k++) { s = (h.btn + k) % N; if (h.p[s].inHand) order.push(s); }
    // order now starts left of button: SB, BB, UTG..., BTN last
    var n = order.length, idx = order.indexOf(seat);
    var name;
    if (n === 2) name = seat === h.btn || seat === h.sbSeat ? 'BTN/SB' : 'BB';
    else {
      if (seat === h.bbSeat) name = 'BB';
      else if (seat === h.sbSeat) name = 'SB';
      else if (seat === h.btn) name = 'BTN';
      else {
        var afterBB = []; var bbI = order.indexOf(h.bbSeat);
        for (k = 1; k < n; k++) { s = order[(bbI + k) % n]; if (s === h.btn || s === h.sbSeat) break; afterBB.push(s); }
        var j = afterBB.indexOf(seat), m = afterBB.length;
        // 5-max (m <= 2): UTG, CO exactly as before. Bigger tables: ... LJ, HJ, CO counted back from the button,
        // UTG first, UTG+1.. in between (6-max: UTG HJ CO; 9-max: UTG UTG+1 UTG+2 LJ HJ CO).
        var back = m - j;
        name = back === 1 ? 'CO' : m <= 2 || j === 0 ? 'UTG' : back === 2 ? 'HJ' : back === 3 ? 'LJ' : 'UTG+' + j;
      }
    }
    // postflop "position rank": 1 = acts last
    var post = [];
    for (k = 1; k <= N; k++) { s = (h.btn + k) % N; if (h.p[s].inHand) post.push(s); }
    var pr = n > 1 ? post.indexOf(seat) / (n - 1) : 1;
    return { name: name, postRank: pr, nPlayers: n };
  }

  P.Engine = {
    N: DEFAULT_N, /* default only - kept for old callers; real seat count is state.seats.length */ newGame: newGame, levelIndex: levelIndex, startHand: startHand, legal: legal, act: act, liveSeats: liveSeats,
    potTotal: potTotal, potBeforeStreet: potBeforeStreet, positionInfo: positionInfo, buildPots: buildPots, nextLive: nextLive
  };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
