/* Tournament format: same table, same bots, three differences (see TOURNAMENT_PLAN.md):
   rising blinds, a big-blind ante, and a top-heavy payout. Everything tunable lives in CONFIG.
   A started tournament stores a copy of its structure in its engine state, so changing CONFIG later
   never changes a tournament that is already in progress. */
(function (P) {
  'use strict';

  var CONFIG = {
    buyIn: 1000,
    stack: 1000,
    handsPerLevel: 10,
    anteFromLevel: 4,          // big-blind ante (posted by the big blind for the whole table) from this level on
    anteFrac: 1,               // ante = this fraction of the big blind
    // [small blind, big blind]: starts deeper than a cash day (50bb) so the early levels are real poker
    blinds: [[10, 20], [15, 30], [25, 50], [50, 100], [75, 150], [100, 200], [150, 300], [200, 400], [300, 600],
      [400, 800], [500, 1000], [750, 1500], [1000, 2000], [1500, 3000], [2500, 5000]],
    prizes: [4000, 1000]       // 1st, 2nd, ... (everyone else gets nothing)
  };

  /* Optional rising blinds for a normal (cash) day: toggled on the start screen. Same level clock as the
     tournament, but slower, no ante, and no payout: you still keep whatever you have at the end of the day. */
  var DAY_RISING = {
    handsPerLevel: 10,
    blinds: [[25, 50], [50, 100], [75, 150], [100, 200], [150, 300], [200, 400], [300, 600], [400, 800],
      [500, 1000], [750, 1500], [1000, 2000]]
  };
  /* Configurable stakes: the schedule is multiplied by bb/50 (so the default 25/50 is unchanged) and level 1 is
     exactly the chosen sb/bb. A big-blind ante (day option) scales with the big blind of each level. */
  function dayStructure(sb, bb, ante) {
    bb = bb || 50; sb = sb || bb / 2; ante = ante || 0;
    var f = bb / 50;
    var levels = DAY_RISING.blinds.map(function (b, i) {
      var lsb = i === 0 ? sb : Math.round(b[0] * f), lbb = i === 0 ? bb : Math.round(b[1] * f);
      return [lsb, lbb, ante ? Math.round(ante * lbb / bb) : 0];
    });
    return { handsPerLevel: DAY_RISING.handsPerLevel, levels: levels };
  }

  /* Prize split by field size: CONFIG.prizes is the 5-player table (80/20 of 5 buy-ins). 3-6 players: 80/20 of
     the pool; 7-10 players: 3 places, 65/25/10. Rounded to whole chips/dollars with any remainder going to 1st,
     so the prizes always sum to exactly numPlayers x buyIn. */
  function prizesFor(numPlayers) {
    numPlayers = numPlayers || 5;
    if (numPlayers === 5) return CONFIG.prizes.slice();
    var pool = numPlayers * CONFIG.buyIn, split = numPlayers >= 7 ? [0.65, 0.25, 0.10] : [0.8, 0.2];
    var pr = split.map(function (x) { return Math.round(pool * x); });
    pr[0] += pool - pr.reduce(function (a, b) { return a + b; }, 0);
    return pr;
  }

  /* the structure stored in a new tournament's engine state (numPlayers defaults to 5 = CONFIG) */
  function structure(numPlayers) {
    var levels = CONFIG.blinds.map(function (b, i) {
      return [b[0], b[1], i + 1 >= CONFIG.anteFromLevel ? Math.round(b[1] * CONFIG.anteFrac) : 0];
    });
    return { handsPerLevel: CONFIG.handsPerLevel, levels: levels, prizes: prizesFor(numPlayers), buyIn: CONFIG.buyIn, stack: CONFIG.stack,
      players: numPlayers || 5 };
  }

  function prizeFor(tour, place) { return (tour.prizes && tour.prizes[place - 1]) || 0; }

  /* Everything about "where are we in the tournament" from one seat's point of view (used by the AI,
     learner mode and the UI). seat may be -1 for a table-level view. */
  function situation(state, seat) {
    var t = state.tour;
    if (!t) return null;
    var hn = Math.max(1, state.handNo), idx = P.Engine.levelIndex(state, hn);
    var into = (hn - 1) - idx * t.handsPerLevel;                         // hands already played at this level (0 = first hand)
    var last = idx >= t.levels.length - 1;
    var live = [], total = 0, i;
    for (i = 0; i < state.seats.length; i++) if (!state.seats[i].busted && stackOf(state, i) > 0) { live.push(i); total += stackOf(state, i); }
    var me = seat >= 0 ? stackOf(state, seat) : 0;
    var orbitCost = state.sb + state.bb + state.ante;
    var rank = 1;
    live.forEach(function (o) { if (o !== seat && stackOf(state, o) > me) rank++; });
    var bigOther = 0;
    live.forEach(function (o) { if (o !== seat) bigOther = Math.max(bigOther, stackOf(state, o)); });
    var nLeft = live.length;
    var sBB = me / state.bb;
    // 'late' = on/near the bubble: 3 left with 2 paid (5-max default), or paid+1 left with bigger payouts
    var bubbleN = Math.max(3, t.prizes.length + 1);
    var stage = nLeft <= 2 ? 'hu' : nLeft <= bubbleN || sBB < 10 ? 'late' : state.ante > 0 ? 'middle' : 'early';
    return {
      level: idx + 1, sb: state.sb, bb: state.bb, ante: state.ante, handsIntoLevel: into,
      handsLeft: last ? Infinity : t.handsPerLevel - into, next: last ? null : t.levels[idx + 1],
      myChips: me, nLeft: nLeft, avg: nLeft ? total / nLeft : 0, total: total, M: orbitCost ? me / orbitCost : 0,
      rank: rank, leader: rank === 1 && me > bigOther, bigOther: bigOther, stage: stage, prizes: t.prizes,
      paid: t.prizes.length, inMoney: nLeft <= t.prizes.length, bubble: nLeft === t.prizes.length + 1
    };
  }
  /* chips a seat owns right now (stack plus anything already in the pot this hand) */
  function stackOf(state, i) {
    var h = state.hand;
    return state.seats[i].stack + (h && !h.done && h.p[i] ? h.p[i].total : 0);
  }

  /* Bubble factor for the top-heavy payout: how much more losing an all-in hurts than winning one helps.
     Computed with the Independent Chip Model (Malmuth-Harville) on the current stacks: for 80/20 it is only
     about 1.1 with 5 left and 1.25 with 3 left, and 1 heads-up. */
  function icmEquity(stacks, prizes) {
    var n = stacks.length, eq = new Array(n).fill(0), s = stacks.slice();
    var tot = s.reduce(function (a, b) { return a + Math.max(0, b); }, 0);
    (function rec(place, prob, rest) {
      if (place >= prizes.length || rest <= 0) return;
      for (var j = 0; j < n; j++) {
        var c = s[j]; if (c <= 0) continue;
        var q = prob * c / rest; eq[j] += q * prizes[place];
        s[j] = 0; rec(place + 1, q, rest - c); s[j] = c;
      }
    })(0, 1, tot);
    return eq;
  }
  function bubbleFactor(state, seat, vs) {
    var t = state.tour;
    if (!t || vs < 0) return 1;
    var live = [], i;
    for (i = 0; i < state.seats.length; i++) if (!state.seats[i].busted && stackOf(state, i) > 0) live.push(i);
    if (live.length <= 2) return 1;
    var st = live.map(function (s) { return stackOf(state, s); });
    var a = live.indexOf(seat), b = live.indexOf(vs);
    if (a < 0 || b < 0) return 1;
    var x = Math.min(st[a], st[b]), e0 = icmEquity(st, t.prizes)[a];
    var w = st.slice(), l = st.slice();
    w[a] += x; w[b] -= x; l[a] -= x; l[b] += x;
    var eW = icmEquity(w, t.prizes)[a];
    var eL = l[a] <= 0 ? (t.prizes[live.length - 1] || 0) : icmEquity(l, t.prizes)[a];
    var gain = eW - e0;
    return gain > 1e-9 ? Math.max(1, (e0 - eL) / gain) : 1;
  }

  P.Tourney = { prizesFor: prizesFor, CONFIG: CONFIG, DAY_RISING: DAY_RISING, dayStructure: dayStructure, structure: structure, situation: situation, prizeFor: prizeFor, icmEquity: icmEquity, bubbleFactor: bubbleFactor, stackOf: stackOf };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
