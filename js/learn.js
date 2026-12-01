/* Learner mode: a slide-out study panel. Everything here is computed only from information the player is
   entitled to see (own cards, board as shown, public actions, statistical range estimates). The optional
   "X-ray" toggle is the only thing that uses hidden cards, and it is off by default.
   Sections can each be turned on/off; details are tucked into nested <details> so you can dig further. */
(function (P) {
  'use strict';
  var C = P.Cards, E = P.Eval, Eq = P.Equity, En = P.Engine, R = P.Ranges, M = P.Model;
  var api = null, cacheKey = '', openSet = {}, lastHtml = '';

  var SECTIONS = [
    { id: 'review', title: 'Hand review' },
    { id: 'situation', title: 'Situation' },
    { id: 'odds', title: 'Your hand odds' },
    { id: 'equity', title: 'Equity & pot odds' },
    { id: 'table', title: 'Table equity' },
    { id: 'coach', title: 'Coach' },
    { id: 'ranges', title: 'Opponent ranges' },
    { id: 'glossary', title: 'Glossary' }
  ];
  // probability of finishing with each hand using 7 random cards (for comparison)
  var BASE7 = { 9: 0.000032, 8: 0.000279, 7: 0.00168, 6: 0.026, 5: 0.0303, 4: 0.0462, 3: 0.0483, 2: 0.235, 1: 0.438, 0: 0.174 };
  var HANDS = [
    { k: 9, name: 'Royal Flush', ex: 'A K Q J 10, all one suit' },
    { k: 8, name: 'Straight Flush', ex: 'five in a row, all one suit' },
    { k: 7, name: 'Four of a Kind', ex: 'four cards of one rank' },
    { k: 6, name: 'Full House', ex: 'three of a kind plus a pair' },
    { k: 5, name: 'Flush', ex: 'five cards of one suit' },
    { k: 4, name: 'Straight', ex: 'five ranks in a row (A can be low)' },
    { k: 3, name: 'Three of a Kind', ex: 'three cards of one rank' },
    { k: 2, name: 'Two Pair', ex: 'two different pairs' },
    { k: 1, name: 'One Pair', ex: 'two cards of one rank' },
    { k: 0, name: 'High Card', ex: 'nothing connects' }
  ];
  var GLOSSARY = [
    ['RFI', 'Raise First In: everyone folds to you and you open with a raise.'],
    ['3-bet / 4-bet', 'A re-raise of an opening raise is a 3-bet; re-raising that is a 4-bet.'],
    ['Limp', 'Just calling the big blind preflop instead of raising. Usually a weak, passive play.'],
    ['Cold call', 'Calling a raise when you have not yet put money in the pot.'],
    ['C-bet', 'Continuation bet: the preflop raiser bets again on the flop.'],
    ['Donk bet', 'Leading into the preflop raiser out of position, before they can c-bet.'],
    ['Check-raise', 'Checking, then raising after someone bets. A strong, aggressive line.'],
    ['Pot odds', 'The price you are getting: equity needed = Bet / (Pot + 2×Bet).'],
    ['Implied odds', 'Extra money you expect to win later if you hit: Bet / (Pot + 2×Bet + Future winnings).'],
    ['Equity', 'Your share of the pot if all cards were dealt out right now (your chance to win, ties split).'],
    ['Outs', 'Cards that improve you to the likely best hand. Rule of 4 and 2: outs × 4 with two cards to come, × 2 with one.'],
    ['EV', 'Expected value: the average amount a decision wins or loses over time.'],
    ['Range', 'All the hands a player could have given their actions. 1,326 combos in total, shown on a 13×13 grid.'],
    ['Combo', 'One specific two-card holding. A pair has 6 combos, a suited hand 4, an offsuit hand 12.'],
    ['Effective stack', 'The smaller of your stack and your opponent’s; it is the most you can win or lose.'],
    ['SPR', 'Stack-to-pot ratio on the flop. Low SPR (<3): top pair is happy to go all-in. High SPR: you need a stronger hand.'],
    ['Dry / wet board', 'Dry boards are uncoordinated (few draws); wet boards are connected or suited and change a lot on later cards.'],
    ['Nuts', 'The best possible hand on that board.'],
    ['Dead money', 'Chips in the pot from players who have already folded.'],
    ['Jam / shove', 'All-in.'],
    ['Position', 'Acting after your opponent. In position (IP) you see their action first; a big advantage.'],
    ['Heads up (HU)', 'Only two players in the pot.']
  ];

  function pct(x, d) { return (x * 100).toFixed(d === undefined ? 0 : d) + '%'; }
  function money(n) { return '$' + Math.round(n).toLocaleString(); }
  function bbs(n, bb) { var v = n / bb; return (Math.abs(v - Math.round(v)) < 0.05 ? Math.round(v) : v.toFixed(1)) + 'bb'; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function card(c) { var red = (c & 3) === 1 || (c & 3) === 2; return '<span class="lc' + (red ? ' red' : '') + '">' + C.RANKS[c >> 2].replace('T', '10') + C.SUIT_SYM[c & 3] + '</span>'; }
  function det(id, summary, body) { return '<details data-id="' + id + '"' + (openSet[id] ? ' open' : '') + '><summary>' + summary + '</summary><div class="ldet">' + body + '</div></details>'; }
  function cat(score) { var c = score >> 20; return c === 8 && ((score >> 16) & 15) === 12 ? 9 : c; }

  /* ---------------- calculations ---------------- */
  // distribution of your final hand category, enumerating every remaining runout (exact on flop/turn)
  function handOdds(hole, board) {
    var dead = {}, deck = [], i, j, counts = new Float64Array(10), n = 0, cards = hole.concat(board);
    cards.forEach(function (c) { dead[c] = 1; });
    for (i = 0; i < 52; i++) if (!dead[i]) deck.push(i);
    var need = 5 - board.length, buf = cards.slice();
    if (need === 0) { counts[cat(E.evaluate(buf, 7))] = 1; return { p: counts, n: 1, exact: true }; }
    if (need === 1) {
      for (i = 0; i < deck.length; i++) { buf[6] = deck[i]; counts[cat(E.evaluate(buf, 7))]++; n++; }
    } else if (need === 2) {
      for (i = 0; i < deck.length; i++) for (j = i + 1; j < deck.length; j++) { buf[5] = deck[i]; buf[6] = deck[j]; counts[cat(E.evaluate(buf, 7))]++; n++; }
    } else {
      var rng = new P.RNG(hole[0] * 53 + hole[1] + 7);
      for (var t = 0; t < 30000; t++) {
        for (var k = 0; k < need; k++) { var r = k + rng.int(deck.length - k); var tmp = deck[k]; deck[k] = deck[r]; deck[r] = tmp; buf[2 + k] = deck[k]; }
        counts[cat(E.evaluate(buf, 7))]++; n++;
      }
    }
    for (i = 0; i < 10; i++) counts[i] /= n;
    return { p: counts, n: n, exact: need <= 2 };
  }
  // per-player equity shares from a Monte Carlo result (you first, then each opponent)
  function shares(mc) {
    var n = mc.n, k = mc.nOpp, out = new Float64Array(k + 1);
    for (var t = 0; t < n; t++) {
      var best = mc.myScore[t], j;
      for (j = 0; j < k; j++) if (mc.oppScore[t * k + j] > best) best = mc.oppScore[t * k + j];
      var w = [], c = 0;
      if (mc.myScore[t] === best) { w.push(-1); c++; }
      for (j = 0; j < k; j++) if (mc.oppScore[t * k + j] === best) { w.push(j); c++; }
      w.forEach(function (x) { out[x + 1] += 1 / c; });
    }
    for (var q = 0; q <= k; q++) out[q] /= n;
    return out;
  }

  /* ---------------- commentary (what an experienced player would tell you) ---------------- */
  /* Position names for any table size (2-10 live players), matching Engine.positionInfo. seats = the live seats
     in the hand, btn/sb/bb = seat numbers (sb may be -1 with a dead small blind), N = table size (only used to
     order seats clockwise). Seats between the big blind and the button: UTG first, then counted back from the
     button CO, HJ, LJ, with UTG+1, UTG+2.. in between. 5 players: UTG CO BTN SB BB; 6: UTG HJ CO ...;
     9: UTG UTG+1 UTG+2 LJ HJ CO BTN SB BB. */
  function midName(j, m) { var back = m - j; return back === 1 ? 'CO' : m <= 2 || j === 0 ? 'UTG' : back === 2 ? 'HJ' : back === 3 ? 'LJ' : 'UTG+' + j; }
  function positionNames(seats, btn, sb, bb, N) {
    N = Math.max(N || 0, Math.max.apply(null, seats.concat([btn, bb, 0])) + 1);
    var order = seats.slice().sort(function (a, b) { return ((a - btn - 1 + N) % N) - ((b - btn - 1 + N) % N); }); // left of button first
    var out = {}, n = order.length;
    if (n < 2) { order.forEach(function (s) { out[s] = ''; }); return out; }
    if (n === 2) { order.forEach(function (s) { out[s] = s === bb ? 'BB' : 'BTN/SB'; }); return out; }
    var bi = order.indexOf(bb), mid = [];
    for (var k = 1; k < n; k++) { var s = order[(bi + k) % n]; if (s === btn || s === sb || s === bb) continue; mid.push(s); }
    mid.forEach(function (s, j) { out[s] = midName(j, mid.length); });
    order.forEach(function (s) { if (s === bb) out[s] = 'BB'; else if (s === sb) out[s] = 'SB'; else if (s === btn) out[s] = 'BTN'; });
    return out;
  }
  function handPositions(st, h) {
    var seats = [];
    for (var i = 0; i < h.p.length; i++) if (h.p[i].inHand) seats.push(i);
    return positionNames(seats, h.btn, h.heads ? -1 : h.sbSeat, h.bbSeat, st.seats.length);
  }
  /* the same from a saved hand record (game.handRecord): players[].seat, button, sb, bb */
  function recordPositions(r) {
    if (!r || !r.players || r.button === undefined) return null;
    return positionNames(r.players.map(function (p) { return p.seat; }), r.button, r.players.length === 2 ? -1 : r.sb, r.bb, 0);
  }
  function posName(st, seat) { try { return st.hand ? handPositions(st, st.hand)[seat] || '' : ''; } catch (e) { return ''; } }
  function streetSummary(g, st, h, street, actions, potBefore, boardAt) {
    var bb = st.bb, name = function (s) { return s === api.HUMAN ? 'You' : g.bots[s].name; };
    var acts = actions.filter(function (a) { return a.type !== 'sb' && a.type !== 'bb' && a.type !== 'ante' && a.type !== 'return'; });
    var lines = [], detail = [];
    if (street === 0) {
      var raises = acts.filter(function (a) { return a.type === 'raise' || a.type === 'bet'; });
      var limpers = acts.filter(function (a) { return a.type === 'call' && a.raiseNum === 0; });
      if (!raises.length) {
        if (!limpers.length && acts.every(function (a) { return a.type === 'fold'; })) lines.push('Everyone folded to the big blind, who wins the blinds. A "walk".');
        else if (limpers.length) {
          lines.push(limpers.map(function (a) { return name(a.seat); }).join(', ') + ' limped' + (limpers.length > 1 ? ' and nobody raised.' : '.') + ' Limping is passive: strong players usually raise or fold preflop.');
          detail.push('Limped pots are small and multiway. Whoever bets first after the flop often takes them down, because nobody has shown strength.');
        }
      } else {
        var o = raises[0], oPos = posName(st, o.seat), oBB = o.to / bb;
        var opener = name(o.seat), pb = M.playersBehindAt(h, o.seat, h.actions.indexOf(o));
        if (o.allIn) {
          lines.push(opener + ' moved all-in for ' + bbs(o.to, bb) + ' from ' + oPos + '. Under ~12bb, jam-or-fold is standard strategy.');
          detail.push('A Nash-equilibrium jamming range from ' + oPos + ' at this depth is roughly the top ' + pct(R.jamPct(Math.max(1, pb), oBB)) + ' of hands. Call with hands that do well against that range.');
        } else {
          var openRange = R.openPct(Math.max(1, pb), Math.max(5, Math.min(h.startStacks[o.seat], Math.max.apply(null, h.startStacks.filter(function (x, i) { return i !== o.seat && h.p[i].inHand; }).concat([0]))) / bb));
          if (limpers.length) {
            lines.push(opener + ' raised to ' + bbs(o.to, bb) + ' over ' + limpers.length + ' limper' + (limpers.length > 1 ? 's' : '') + ' from ' + oPos + ': an "iso-raise", punishing weak limps to play heads-up with the initiative.');
            detail.push('Standard iso-raise size is about 3bb plus 1bb per limper. Limpers usually have weak or speculative hands, so the raiser can do this with a wide range.');
          } else {
            var big = oBB >= 3.5;
            lines.push(opener + ' opened to ' + bbs(o.to, bb) + ' from ' + oPos + '. ' +
              (big ? 'That is a large open; inexperienced players often size up with strong hands.' : 'From ' + oPos + ' a good player opens about ' + pct(openRange) + ' of hands.'));
            detail.push('Standard open size is 2–2.5bb. Late positions (HJ/CO/BTN) open wider because fewer players are left to act behind them.');
          }
        }
        if (raises.length >= 2) {
          var t3 = raises[1];
          lines.push(name(t3.seat) + (t3.allIn ? ' re-shoved' : ' 3-bet to ' + bbs(t3.to, bb)) + '. ' + (t3.allIn ? 'Re-shoves over an open are strong at this depth: big pairs, AK/AQ, sometimes suited aces.' : '3-bets represent a strong range (around the top 5–10%) or a bluff with blockers such as A5s.'));
          detail.push('Facing a 3-bet, calling out of position is difficult. Continue with hands that play well against a strong range, and fold the rest.');
        }
        if (raises.length >= 3) { var dep = Math.round(h.startStacks[raises[2].seat] / bb); lines.push('A 4-bet and beyond ' + (dep <= 40 ? 'at ' + dep + 'bb stacks is almost always for stacks: premium hands.' : 'is a very strong range (QQ+, AK) with the odd bluff holding an ace blocker.')); }
        var calls = acts.filter(function (a) { return a.type === 'call' && a.raiseNum > 0; });
        if (calls.length && lines.length < 3) {
          var c = calls[calls.length - 1];
          var limpedFirst = limpers.some(function (l) { return l.seat === c.seat; });
          lines.push(name(c.seat) + (limpedFirst ? ' limped and then called the raise: a classic passive line, usually a speculative hand (small pair, suited cards).' :
            ' called from ' + posName(st, c.seat) + (c.seat === h.bbSeat ? ': the big blind gets a discount, so it defends widely.' : ': a cold call usually means a medium-strength hand that did not want to 3-bet.')));
        }
        var folded = acts.filter(function (a) { return a.type === 'fold'; }).length;
        if (!calls.length && raises.length === 1 && folded && acts[acts.length - 1].type === 'fold') detail.push('Everyone folded: ' + opener + ' wins the blinds. Stealing blinds from late position is a key source of profit.');
      }
      return { lines: lines.slice(0, 2), detail: detail.concat(lines.slice(2)) };
    }
    // postflop
    var tex = Eq.texture(boardAt), stName = ['', 'flop', 'turn', 'river'][street];
    var texTxt = tex.monotone ? 'monotone (one suit)' : tex.paired ? 'paired' : tex.dry ? 'dry' : tex.wetness > 0.55 ? 'very wet' : 'fairly wet';
    var hiTxt = C.RANK_NAMES[tex.highRank].toLowerCase() + '-high';
    var pfa = h.preflopAggressor;
    var bets = acts.filter(function (a) { return a.type === 'bet' || a.type === 'raise'; });
    if (!acts.length) return { lines: [], detail: [] };
    if (!bets.length) {
      lines.push(street === 3 ? 'Checked down on the river: neither player wanted to bet, so the best hand at showdown takes it.' : 'Checked through on the ' + stName + '. Nobody showed strength, so the next card comes for free.');
      if (street === 1 && pfa >= 0 && acts.some(function (a) { return a.seat === pfa; })) detail.push('The preflop raiser (' + name(pfa) + ') skipping a c-bet often means a hand that missed but has showdown value, or a deliberate trap on a ' + texTxt + ' board.');
    } else {
      var b = bets[0], size = b.add / Math.max(1, b.pot);
      var who = name(b.seat), sizeTxt = size < 0.2 ? 'a tiny "blocker"' : size < 0.4 ? 'a small' : size < 0.8 ? 'a medium' : size <= 1.1 ? 'a pot-sized' : 'an overbet';
      if (street === 1 && b.seat === pfa) lines.push(who + ' c-bet ' + sizeTxt + ' ' + pct(Math.min(size, 9)) + '-pot on a ' + texTxt + ', ' + hiTxt + ' board. ' + (tex.paired ? 'Paired boards are hard for anyone to hit, so the raiser can c-bet small and often.' : tex.monotone ? 'On monotone boards flushes are already possible: bet small, and be careful without a card of that suit.' : tex.dry ? 'Dry high boards favour the preflop raiser, so small frequent c-bets are standard.' : 'On wet boards good players c-bet less often but bigger.'));
      else if (pfa >= 0 && b.seat !== pfa && b.raiseNum === 0 && street === 1) lines.push(who + ' led into the preflop raiser (a "donk bet"). At low stakes this is usually a medium hand or a draw testing the water.');
      else lines.push(who + ' bet ' + sizeTxt + ' ' + pct(Math.min(size, 9)) + '-pot on the ' + stName + (size > 1.1 ? ': overbets are polarised, meaning very strong or a bluff.' : '.'));
      var raise = bets[1];
      if (raise) {
        var cr = acts.some(function (a) { return a.seat === raise.seat && a.type === 'check'; });
        lines.push(name(raise.seat) + (cr ? ' check-raised' : ' raised') + (raise.allIn ? ' all-in' : ' to ' + money(raise.to)) + '. ' + (cr ? 'A check-raise is one of the strongest lines: usually two pair or better, or a big draw.' : 'A raise on the ' + stName + ' is strong; at low stakes it is rarely a bluff.'));
      } else {
        var last = acts[acts.length - 1];
        if (last.type === 'fold' && acts.filter(function (a) { return a.type === 'call'; }).length === 0) detail.push('Everyone folded to the bet: ' + who + ' wins without showdown. Bets that win immediately are worth a lot even with weak hands.');
        var callers = acts.filter(function (a) { return a.type === 'call'; });
        var others = callers.filter(function (a) { return a.seat !== api.HUMAN; }), youCalled = callers.length > others.length;
        if (others.length && lines.length < 2) lines.push(others.map(function (a) { return name(a.seat); }).join(', ') + ' called. A call usually means a pair, a draw, or a float planning to take the pot away later.');
        else if (youCalled && lines.length < 2) lines.push(street === 3 ? 'You called the river bet: compare your hand to the hands they would bet for value, not just to bluffs.' : 'You called: have a plan for the next card, knowing which cards you will bet and which mean giving up.');
      }
      detail.push('Bet size as % of pot = bet / pot before the bet. Here ' + money(b.add) + ' into ' + money(b.pot) + ' = ' + pct(size) + '. Calling needs ' + pct(b.add / (b.pot + 2 * b.add)) + ' equity (Bet / (Pot + 2×Bet)).');
    }
    detail.push('Board: ' + boardAt.map(card).join(' ') + '. It is ' + texTxt + (tex.flushPossible ? ', and a flush is possible' : '') + (tex.straightPossible ? ', with straights possible' : '') + '.');
    return { lines: lines.slice(0, 2), detail: detail.concat(lines.slice(2)) };
  }

  /* ---------------- section builders ---------------- */
  function sectionSituation(x) {
    var st = x.st, h = x.h, bb = st.bb, me = api.HUMAN;
    var pos = posName(st, me);
    var myStack = st.seats[me].stack + h.p[me].bet;
    var opps = x.opps, maxOpp = 0;
    opps.forEach(function (o) { maxOpp = Math.max(maxOpp, st.seats[o].stack + h.p[o].bet); });
    var eff = Math.min(myStack, maxOpp || myStack);
    var pot = En.potTotal(h);
    var POSINFO = { UTG: 'Under the gun: first to act preflop, with the most players behind you. Play your tightest range.',
      'UTG+1': 'Early position: one seat after UTG. Still very tight; most of the table acts after you.', 'UTG+2': 'Early position at a full table: tight, though a little wider than UTG.',
      'UTG+3': 'Early-middle position at a full table: still fairly tight.', LJ: 'Lojack: three seats right of the button. Middle position; open a moderate range.',
      HJ: 'Hijack: two seats right of the button. A good stealing seat; open a fairly wide range.',
      CO: 'Cutoff: second-best seat; open fairly wide.', BTN: 'Button: best seat. You act last on every postflop street.',
      SB: 'Small blind: worst postflop position; raise or fold rather than limp.', BB: 'Big blind: you already have 1bb in, so you can defend widely against raises.', 'BTN/SB': 'Heads-up: the button posts the small blind and acts first preflop, last afterwards.' };
    var out = '<div class="lgrid"><span>Position</span><b>' + pos + '</b><span>Effective stack</span><b>' + bbs(eff, bb) + '</b><span>Pot</span><b>' + money(pot) + ' (' + bbs(pot, bb) + ')</b><span>Players in hand</span><b>' + (opps.length + 1) + '</b>';
    if (x.board.length >= 3) {
      var spr = (eff - h.p[me].bet) / Math.max(1, pot);
      out += '<span>SPR</span><b>' + spr.toFixed(1) + '</b>';
    }
    var T = st.tour && P.Tourney ? P.Tourney.situation(st, me) : null;
    if (T) out += '<span>Level</span><b>' + T.level + ' · ' + money(st.sb) + '/' + money(st.bb) + (st.ante ? ' + ante ' + money(st.ante) : '') + '</b><span>M (blind pressure)</span><b>' + T.M.toFixed(1) + '</b><span>Players left</span><b>' + T.nLeft + ' of ' + st.seats.length + '</b>';
    out += '</div>';
    if (T) {
      var zone = T.M >= 20 ? 'green zone: play normal poker' : T.M >= 10 ? 'yellow zone: steal more, avoid marginal calls' : T.M >= 6 ? 'orange zone: raise-or-fold, start thinking about shoving' : T.M >= 1 ? 'red zone: shove or fold, every orbit hurts' : 'dead zone: shove any two cards soon';
      out += det('sit-m', 'M = ' + T.M.toFixed(1) + ' (' + zone.split(':')[0] + ')', 'M is your stack divided by what one orbit costs (small blind + big blind' + (st.ante ? ' + ante' : '') + ' = ' + money(st.sb + st.bb + st.ante) + '). It counts how many orbits you could survive by folding. Harrington\'s zones: 20+ green, 10–20 yellow, 6–10 orange, 1–6 red. You are in the ' + zone + '. ' +
        (T.handsLeft === Infinity ? 'Blinds are at their final level.' : 'Blinds rise to ' + money(T.next[0]) + '/' + money(T.next[1]) + ' in ' + T.handsLeft + ' hand' + (T.handsLeft === 1 ? '' : 's') + '.'));
      if (st.ante) out += det('sit-ante', 'Why antes mean steal more', 'The big blind also posts an ante of ' + money(st.ante) + ' for the whole table, so ' + money(st.sb + st.bb + st.ante) + ' is sitting in the pot before anyone acts. Winning it uncontested is worth more, so open-raising and shoving ranges widen (about 15–25% more hands than without antes), and folding while you wait costs more.');
      var paid = T.prizes.length, pzTxt = T.prizes.map(function (z, k) { return (k + 1) + (k === 0 ? 'st' : k === 1 ? 'nd' : k === 2 ? 'rd' : 'th') + ' (' + money(z) + ')'; });
      pzTxt = pzTxt.length > 1 ? pzTxt.slice(0, -1).join(', ') + ' and ' + pzTxt[pzTxt.length - 1] : pzTxt[0];
      out += det('sit-pay', 'The payout and what it does to strategy', 'Only ' + pzTxt + (paid === 1 ? ' is' : ' are') + ' paid. Because the prize is top-heavy, chips are worth close to face value, so taking good gambles is right. ' +
        (T.nLeft <= paid ? 'You are in the money now, ' + (T.nLeft <= 2 ? 'so the remaining jump is all that matters: calling an all-in needs about 50% equity.' : 'but each pay jump still makes losing an all-in hurt a little more than winning one helps: calls need about 53% equity.')
          : 'Near the money (' + (paid + 1) + ' left is the bubble) the jump into the prizes makes losing an all-in hurt more than winning one helps: calling an all-in needs about ' + (T.nLeft === paid + 1 ? '56%' : '53%') + ' equity instead of 50%.') +
        ' Many players over-react to that and tighten up too much, which is exactly when the big stack should attack.');
    }
    out += det('sit-pos', 'What does ' + pos + ' mean?', POSINFO[pos] || 'Your seat relative to the button determines when you act.');
    out += det('sit-eff', 'Effective stack, and why it matters', 'Effective stack is the smaller of your stack (' + bbs(myStack, bb) + ') and the biggest opponent stack in the hand (' + bbs(maxOpp, bb) + '). You can never win or lose more than that in one hand. ' +
      (eff / bb < 10 ? 'Under 10bb: jam or fold is standard.' : eff / bb < 20 ? 'Around 10–20bb: open-raise small (about 2bb) and be ready to get it in.' : 'Deeper stacks: more postflop play, and position matters more.'));
    if (x.board.length >= 3) {
      var tex = Eq.texture(x.board);
      out += det('sit-spr', 'SPR and commitment', 'Stack-to-pot ratio = remaining effective stack / pot. Under 3: one pair is usually happy to get all-in. 3–6: top pair is worth one or two bets. Over 6: you want two pair or better to stack off.');
      out += det('sit-tex', 'Board texture: ' + (tex.dry ? 'dry' : 'wet'), 'Suits: max ' + tex.maxSuit + ' of one suit' + (tex.flushPossible ? ' (flush possible)' : '') + '. Connectedness: ' + tex.conn + ' cards within a 5-rank window' + (tex.straightPossible ? ' (straight possible)' : '') + '.' + (tex.paired ? ' The board is paired, so full houses are possible.' : '') + ' Wetness score ' + tex.wetness.toFixed(2) + ' (0 = bone dry, 1 = soaking wet).');
    }
    return out;
  }

  function sectionOdds(x) {
    var ho = handOdds(x.hole, x.board), nowCat = x.board.length >= 3 ? cat(E.evaluate(x.hole.concat(x.board), x.hole.length + x.board.length)) : (x.hole[0] >> 2 === x.hole[1] >> 2 ? 1 : 0);
    var left = 5 - x.board.length;
    var out = '<div class="lsub">Chance you finish with each hand by the river' + (left ? ' (' + (ho.exact ? 'exact over ' + ho.n.toLocaleString() + ' runouts' : 'simulated') + ')' : '') + '. Grey bar = typical chance for any 7 cards.</div><table class="lodds">';
    HANDS.forEach(function (H) {
      var p = ho.p[H.k], base = BASE7[H.k], now = H.k === nowCat;
      var have = p >= 0.9999;
      var w = Math.min(100, p * 100), wb = Math.min(100, base * 100);
      var dispP = p === 0 ? '–' : p < 0.001 ? '<0.1%' : pct(p, p < 0.1 ? 1 : 0);
      var body = H.ex + '. A random 7-card hand makes this ' + pct(base, base < 0.01 ? 3 : 1) + ' of the time.';
      if (left && p > 0 && !have) body += ' For you it is ' + pct(p, 2) + ', meaning ' + Math.round(p * ho.n).toLocaleString() + ' of ' + ho.n.toLocaleString() + (ho.exact ? ' possible runouts' : ' simulated runouts') + ' end with this as your best five-card hand.';
      if (have) body += ' You already have this, or better parts of it are locked in.';
      out += '<tr class="' + (now ? 'now' : '') + '"><td>' + det('odds-' + H.k, H.name + (now ? ' <span class="nowtag">now</span>' : ''), body) + '</td><td class="lbarcell"><div class="lbar"><div class="lbarb" style="width:' + wb + '%"></div><div class="lbarf" style="width:' + w + '%"></div></div></td><td class="lnum">' + dispP + '</td></tr>';
    });
    return out + '</table>';
  }

  function eqCalcs(x) {
    var g = api.getGame(), rng = new P.RNG(P.hashSeed(cacheKey));
    var mcRand = Eq.monteCarlo(x.hole, x.board, x.opps.map(function () { return null; }), 2500, rng, null);
    var ranges = x.opps.map(function (o) { return M.perceivedRange(g.tracker, o, 1); });
    var mcRange = Eq.monteCarlo(x.hole, x.board, ranges, 2500, rng, null);
    return { rand: mcRand, range: mcRange, randShares: shares(mcRand), rangeShares: shares(mcRange), ranges: ranges };
  }

  /* the pot you can actually win when calling: chips other players bet this street beyond what you can match (facing an
     all-in bigger than your stack) go to a side pot or back to them */
  function winPot(st, L) {
    var h = st.hand, me = L.seat, cap = h.p[me].bet + L.toCall, x = 0;
    for (var i = 0; i < h.p.length; i++) if (i !== me) x += Math.max(0, h.p[i].bet - cap);
    return L.pot - x;
  }
  function sectionEquity(x, ec) {
    var st = x.st, h = x.h, bb = st.bb, L = En.legal(st), me = api.HUMAN;
    var eqR = ec.range.eq, eqRand = ec.rand.eq;
    var out = '<div class="lgrid"><span>vs their likely hands</span><b>' + pct(eqR) + '</b><span>vs random hands</span><b>' + pct(eqRand) + '</b></div>';
    out += det('eq-what', 'Where do these numbers come from?', 'Equity is your share of the pot if all remaining cards were dealt now. "Likely hands" uses the same Bayesian range estimates the advanced bots use, built from each opponent’s actions this hand and their tendencies today (' + ec.range.n.toLocaleString() + ' simulated deals). "Random" assumes they could hold any two cards, which is what beginners implicitly assume.');
    var facing = L && L.seat === me && L.toCall > 0;
    var d = x.board.length >= 3 && x.board.length < 5 ? Eq.draws(x.hole, x.board) : null;
    if (facing) {
      var need = L.toCall / (winPot(st, L) + L.toCall);
      var verdict = eqR >= need + 0.04 ? 'Calling is profitable on pot odds alone.' : eqR >= need - 0.03 ? 'Close spot: implied odds, position and reads decide it.' : 'You are not getting the right price; fold unless you expect to win a lot more later.';
      out += '<div class="lcallout">Facing ' + money(L.toCall) + ': you need <b>' + pct(need) + '</b> equity. ' + verdict + '</div>';
      var betSize = L.toCall, potBefore = L.pot - L.toCall;
      out += det('eq-potodds', 'How is the ' + pct(need) + ' worked out?', 'Pot odds: equity required = Call / (Pot after you call) = ' + money(L.toCall) + ' / (' + money(L.pot) + ' + ' + money(L.toCall) + ') = ' + pct(need, 1) + '.<br>Same thing as Bet / (Pot + 2×Bet) with Pot = ' + money(potBefore) + ' before the bet and Bet = ' + money(betSize) + '.<br>Compare it to your equity of ' + pct(eqR, 1) + ': ' + (eqR >= need ? 'surplus ' : 'shortfall ') + pct(Math.abs(eqR - need), 1) + '.');
      if (d && d.outs) {
        var future = Math.min(L.stack - L.toCall, x.maxOppBehind) * 0.35;
        var needImpl = L.toCall / (L.pot + L.toCall + future);
        out += det('eq-implied', 'Implied odds', 'If you hit, you can expect to win more later. Estimating about 35% of the remaining effective stack (' + money(future) + ') gives Bet / (Pot + 2×Bet + Future) = ' + pct(needImpl, 1) + ' required. Better and better-hidden draws gain the most from implied odds.');
      }
      out += det('eq-ev', 'EV of calling right now', 'EV(call) ≈ equity × final pot − call = ' + pct(eqR, 1) + ' × ' + money(L.pot + L.toCall) + ' − ' + money(L.toCall) + ' = <b>' + (eqR * (L.pot + L.toCall) - L.toCall >= 0 ? '+' : '') + money(eqR * (L.pot + L.toCall) - L.toCall).replace('$-', '-$') + '</b>. This ignores future betting, so treat it as a guide.');
    }
    if (d) {
      var cards = 5 - x.board.length, rule = d.outs * (cards === 2 ? 4 : 2);
      var drawsTxt = [d.flushDraw ? (d.nutFlushDraw ? 'nut flush draw' : 'flush draw') : '', d.oesd ? 'open-ended straight draw' : d.gutshot ? 'gutshot' : '', d.overcards ? d.overcards + ' overcard' + (d.overcards > 1 ? 's' : '') : ''].filter(Boolean).join(', ');
      if (d.outs) out += det('eq-outs', 'Outs: about ' + d.outs + ' (' + drawsTxt + ')', 'Rule of 4 and 2: with ' + cards + ' card' + (cards > 1 ? 's' : '') + ' to come, ' + d.outs + ' outs × ' + (cards === 2 ? 4 : 2) + ' ≈ ' + rule + '% to hit. The exact simulation above also counts the times you win without improving, and the times you hit but still lose.');
    } else if (x.board.length === 0) {
      out += preflopAdvice(x);
    }
    return out;
  }

  function preflopAdvice(x) {
    var st = x.st, h = x.h, me = api.HUMAN, bb = st.bb;
    var cls = C.classOf(x.hole[0], x.hole[1]), q = R.classPercentile[cls], label = C.CLASS_LABEL[cls];
    var pb = M.playersBehindAt(h, me, h.actions.length), pos = posName(st, me);
    var eff = Math.min(st.seats[me].stack + h.p[me].bet, Math.max.apply(null, x.opps.map(function (o) { return st.seats[o].stack + h.p[o].bet; }).concat([0]))) / bb;
    var raised = h.raises > 0, out = '';
    var txt;
    if (!raised) {
      if (me === h.bbSeat) txt = 'Nobody raised: you can check your option, or raise to punish limpers with a strong hand.';
      else if (eff <= 10) { var jp = R.jamPct(Math.max(1, pb), eff); txt = 'At ' + eff.toFixed(0) + 'bb the chart is jam or fold. From ' + pos + ', jam about the top ' + pct(jp) + '. ' + label + ' is ' + (R.huPercentile[cls] <= jp ? '<b>a jam</b>.' : '<b>a fold</b>.'); }
      else { var op = R.openPct(Math.max(1, pb), eff); txt = 'Raise-first-in from ' + pos + ': open about the top ' + pct(op) + ' to ~' + (eff <= 22 ? '2' : '2.5') + 'bb (+1bb per limper). ' + label + ' (top ' + pct(q) + ') is ' + (q <= op ? '<b>an open</b>.' : q <= op * 1.25 ? '<b>borderline</b>: fine on the button or against tight blinds.' : '<b>a fold</b>.'); }
    } else {
      var dp = R.defendPct(me === h.bbSeat, me === h.sbSeat, 2, h.currentBet / bb), tp = R.threeBetPct(me === h.bbSeat, 2);
      txt = 'Facing a raise: 3-bet roughly the top ' + pct(tp) + ' and continue with about ' + pct(dp) + (me === h.bbSeat ? ' (wider in the BB because you already have 1bb in)' : '') + '. ' + label + ' (top ' + pct(q) + ') is ' + (q <= tp ? '<b>a 3-bet</b>.' : q <= dp ? '<b>a call</b>.' : '<b>a fold</b>.');
    }
    out += '<div class="lcallout">' + txt + '</div>';
    out += det('pf-why', 'Why these charts?', 'Ranges come from standard opening charts for a ' + st.seats.length + '-handed table (scaled by how many players are left to act behind you) and chip-EV push/fold (Nash) solutions for this stack depth. Hand ranking: ' + label + ' is better than ' + pct(1 - q) + ' of starting hands. Suited hands beat offsuit, and position matters: the later you act, the wider you can play. Don’t overvalue hands multiway.');
    return out;
  }

  function sectionTable(x, ec, xray) {
    var g = api.getGame(), st = x.st, h = x.h, me = api.HUMAN;
    var seats = [me].concat(x.opps), names = seats.map(function (s) { return s === me ? 'You' : g.bots[s].name; });
    var revealed = x.revealed, rows, note;
    if (xray || revealed) {
      var holes = seats.map(function (s) { return h.holes[s]; });
      var te = Eq.handsEquity(holes, x.board, 3000, new P.RNG(P.hashSeed(cacheKey + 'x')));
      rows = te; note = revealed ? 'True equity, with cards face up.' : 'X-ray: true equity using everyone’s actual cards (study only).';
    } else { rows = Array.prototype.slice.call(ec.rangeShares); note = 'Estimated from your cards versus each opponent’s likely range. Opponents’ numbers are their share of the pot against you.'; }
    var out = '<div class="lsub">' + note + '</div>';
    seats.forEach(function (s, i) {
      var v = rows[i] || 0;
      out += '<div class="lteq"><span>' + esc(names[i]) + '</span><div class="lbar"><div class="lbarf' + (s === me ? ' me' : '') + '" style="width:' + (v * 100).toFixed(1) + '%"></div></div><b>' + pct(v) + '</b></div>';
    });
    out += '<label class="ltoggle"><input type="checkbox" data-xray' + (xray ? ' checked' : '') + '> X-ray: show true equities (uses hidden cards)</label>';
    out += det('teq-how', 'How is this calculated?', 'Monte Carlo: deal the opponents hands from their estimated ranges and the board out to the river thousands of times, then count who wins (ties split). With ' + seats.length + ' players the equities add up to 100%. Multiway, every hand’s equity drops, which is why strong hands like overpairs get worse with more callers.');
    return out;
  }

  function sectionCoach(x) {
    var g = api.getGame(), st = x.st, h = x.h, out = '';
    // walk the actions that have been shown, street by street
    var streets = [[], [], [], []], potAt = [0, 0, 0, 0], boards = [[], [], [], []], cur = 0, k;
    for (k = 0; k < h.actions.length; k++) {
      var a = h.actions[k];
      if (a.type === 'deal') { if (a.board.length > x.board.length) break; cur = a.street; boards[cur] = a.board; continue; }
      streets[a.street].push(a);
    }
    var any = false;
    for (var s = 0; s <= cur; s++) {
      if (!streets[s].length) continue;
      var sum = streetSummary(g, st, h, s, streets[s], potAt[s], boards[s]);
      if (!sum.lines.length) continue;
      any = true;
      var title = ['Preflop', 'Flop', 'Turn', 'River'][s] + (s === cur && !h.done ? ' (so far)' : '');
      out += '<div class="lcoach"><div class="lst">' + title + (s > 0 ? ' ' + boards[s].map(card).join('') : '') + '</div>' + sum.lines.map(function (l) { return '<div>' + esc(l) + '</div>'; }).join('') +
        (sum.detail.length ? det('coach-' + h.id + '-' + s, 'More', sum.detail.map(function (l) { return '<div>' + l + '</div>'; }).join('')) : '') + '</div>';
    }
    if (!any) out += '<div class="lsub">Commentary appears as the betting unfolds.</div>';
    return out;
  }

  function rangeGrid(w169) {
    var mx = 0, i;
    for (i = 0; i < 169; i++) if (w169[i] > mx) mx = w169[i];
    var out = '<div class="lgridr">';
    for (i = 0; i < 169; i++) {
      var v = mx > 0 ? w169[i] / mx : 0;
      out += '<div title="' + C.CLASS_LABEL[i] + ' ' + pct(v) + '" style="background:rgba(240,193,75,' + (0.08 + 0.92 * v).toFixed(2) + ')">' + C.CLASS_LABEL[i].replace(/[so]$/, '') + '</div>';
    }
    return out + '</div><div class="lsub">Rows/columns go A→2. Suited hands sit above the diagonal, offsuit below, pairs on the diagonal. Brighter = more likely.</div>';
  }
  function sectionRanges(x, ec) {
    var g = api.getGame(), out = '';
    if (!x.opps.length) return '<div class="lsub">No opponents left in the hand.</div>';
    var dead = new Uint8Array(52); x.hole.concat(x.board).forEach(function (c) { dead[c] = 1; });
    x.opps.forEach(function (o, i) {
      var w = ec.ranges[i], w169 = w ? R.classWeights(w, dead) : R.uniform169();
      var tot = 0, k;
      for (k = 0; k < 169; k++) tot += w169[k] * C.CLASS_COMBOS[k];
      var mx = 0; for (k = 0; k < 169; k++) if (w169[k] > mx) mx = w169[k];
      var share = mx > 0 ? tot / mx / 1326 : 1;
      var st = g.world().stats, vp = st.get(o, 'vpip'), pf = st.get(o, 'pfr');
      out += det('rng-' + o, esc(g.bots[o].name) + ' – range ≈ ' + pct(Math.min(1, share)) + ' of hands', rangeGrid(w169) +
        '<div class="lsub">Today ' + esc(g.bots[o].name) + ' plays ' + pct(vp) + ' of hands and raises ' + pct(pf) + ' (blended with typical values until there are enough hands). Each action this hand narrows the range: raises keep strong hands, calls remove the very weakest and strongest, checks make big hands less likely.</div>');
    });
    return out;
  }
  function sectionGlossary() {
    return GLOSSARY.map(function (t, i) { return det('gl-' + i, t[0], t[1]); }).join('');
  }

  /* ---------------- hand review: "what you should have done" ----------------
     Each of your decisions is graded when you make it, from what you could see then: your cards, the board and
     the betting, plus the same range estimates the panel shows. How the cards ran out afterwards plays no part.
     Preflop uses the panel's charts; postflop compares your equity against their likely hands with the price. */
  var reviews = {}, reviewOrder = [], lastReviewId = -1, revHtml = '', revKey = '';
  var STREET = ['preflop', 'the flop', 'the turn', 'the river'], STREET_T = ['Preflop', 'Flop', 'Turn', 'River'];
  var PAST = { fold: 'folded', call: 'called', raise: 'raised', bet: 'bet', check: 'checked', jam: 'gone all-in', allin: 'gone all-in' };
  function reviewOn() { var set = api && api.settings(); return !!(set && set.learn && (set.learnSecs || {}).review !== false); }
  function pfChart(st, h, me, hole, opps) {
    var bb = st.bb, cls = C.classOf(hole[0], hole[1]), q = R.classPercentile[cls], label = C.CLASS_LABEL[cls];
    var pb = M.playersBehindAt(h, me, h.actions.length), pos = posName(st, me);
    var eff = Math.min(st.seats[me].stack + h.p[me].bet, Math.max.apply(null, opps.map(function (o) { return st.seats[o].stack + h.p[o].bet; }).concat([0]))) / bb;
    if (h.raises === 0) {
      if (me === h.bbSeat) return { rec: q <= 0.12 ? 'raise-ok' : 'check', label: label, q: q, txt: 'Nobody raised, so in the big blind you can check for free. Raising is for strong hands (' + label + ' is top ' + pct(q) + ').' };
      if (eff <= 10) { var jp = R.jamPct(Math.max(1, pb), eff), jam = R.huPercentile[cls] <= jp; return { rec: jam ? 'jam' : 'fold', label: label, q: q, txt: 'At ' + eff.toFixed(0) + 'bb the chart is jam or fold. From ' + pos + ' jam about the top ' + pct(jp) + ' of hands; ' + label + ' is ' + (jam ? 'a jam.' : 'a fold.') }; }
      var op = R.openPct(Math.max(1, pb), eff), rec = q <= op ? 'open' : q <= op * 1.25 ? 'borderline' : 'fold';
      return { rec: rec, label: label, q: q, txt: 'With nobody in yet, from ' + pos + ' a good player opens about the top ' + pct(op) + ' of hands with a raise. ' + label + ' is top ' + pct(q) + ', so it is ' + (rec === 'open' ? 'an open.' : rec === 'borderline' ? 'borderline: raising or folding are both fine.' : 'a fold.') + ' Limping (just calling) is rarely best.' };
    }
    var dp = R.defendPct(me === h.bbSeat, me === h.sbSeat, 2, h.currentBet / bb), tp = R.threeBetPct(me === h.bbSeat, 2);
    var r2 = q <= tp ? '3bet' : q <= dp ? 'call' : q <= dp * 1.15 ? 'close' : 'fold';
    return { rec: r2, label: label, q: q, tp: tp, dp: dp, txt: 'Facing a raise' + (pos ? ' in the ' + pos : '') + ': 3-bet roughly the top ' + pct(tp) + ' and continue with about the top ' + pct(dp) + (me === h.bbSeat ? ' (wider in the big blind, since you already have 1bb in)' : '') + '. ' + label + ' is top ' + pct(q) + ', so it is ' + (r2 === '3bet' ? 'a 3-bet.' : r2 === 'call' ? 'a call.' : r2 === 'close' ? 'a close call or fold.' : 'a fold.') };
  }
  function grade(g, act) {
    var st = g.state, h = st.hand, me = api.HUMAN, L = En.legal(st), bb = st.bb;
    var hole = h.holes[me], board = h.board.slice(), street = h.street;
    var opps = [];
    for (var i = 0; i < h.p.length; i++) if (i !== me && h.p[i].inHand && !h.p[i].folded) opps.push(i);
    var did = act.type === 'raise' ? (L.currentBet === 0 && street > 0 ? 'bet' : 'raise') : act.type;
    var allIn = act.type === 'raise' && act.to >= L.maxTo;
    var D = { street: street, did: did, allIn: allIn, toCall: L.toCall, pot: L.pot, bb: bb, to: act.to, board: board, n: opps.length, ai: h.actions.length };
    var ranges = opps.map(function (o) { return M.perceivedRange(g.tracker, o, 1); });
    var eq = opps.length ? Eq.monteCarlo(hole, board, ranges, 1500, new P.RNG(P.hashSeed('rev' + h.id + '|' + h.actions.length)), null).eq : 1;
    D.eq = eq;
    var facingAllIn = L.toCall > 0 && (L.toCall >= L.stack || h.actions.some(function (a) { return a.street === street && a.allIn && a.seat !== me && (a.type === 'raise' || a.type === 'bet' || a.type === 'call'); }) && L.toCall >= 0.5 * L.stack);
    var what = did === 'fold' ? 'folded' : did === 'check' ? 'checked' : did === 'call' ? 'called ' + money(L.toCall) : (did === 'bet' ? 'bet ' : 'raised to ') + money(act.to) + (allIn ? ' (all-in)' : '');
    D.what = 'You ' + what + (L.toCall > 0 && did !== 'call' ? ' facing ' + money(L.toCall) : '') + ' with ' + money(L.pot) + ' in the pot.';
    function verdict(best, ok, sev, why) { D.best = best; D.ok = ok; D.sev = Math.max(0, sev || 0); D.why = why; return D; }
    function priced(v) { v.evShown = true; return v; } // sev is a real EV estimate here (pot odds), not just a ranking weight
    var wp = winPot(st, L), need = L.toCall > 0 ? L.toCall / (wp + L.toCall) : 0, evCall = (eq * (wp + L.toCall) - L.toCall) / bb;
    var eqTxt = 'Your equity against their likely hands was <b>' + pct(eq) + '</b>';
    if (street === 0 && !facingAllIn) {
      var c = pfChart(st, h, me, hole, opps), rec = c.rec, aggr = did === 'raise';
      if (rec === 'check' || rec === 'raise-ok') return verdict(rec === 'check' ? 'check' : 'raise', did !== 'fold', did === 'fold' ? 0.5 : 0, c.txt + (did === 'fold' ? ' Folding when you can check for free is never right.' : ''));
      if (rec === 'borderline' || rec === 'close') return verdict(did, true, 0, c.txt);
      if (rec === 'fold') return verdict('fold', did === 'fold', did === 'fold' ? 0 : aggr ? 1.2 : 0.7, c.txt + (did === 'fold' ? '' : ' Playing hands outside the chart costs a little every time, and it adds up.'));
      if (rec === 'open' || rec === 'jam') return verdict(rec === 'jam' ? 'jam' : 'raise', aggr, did === 'fold' ? 1 : aggr ? 0 : 0.4, c.txt + (did === 'call' ? ' Limping lets the big blind in cheaply and gives up the initiative; raise instead.' : ''));
      if (rec === '3bet') return verdict('raise', did !== 'fold', did === 'fold' ? 1.5 : 0, c.txt + (did === 'call' ? ' Calling is fine too, but a 3-bet wins more with a hand this strong.' : ''));
      return verdict('call', did !== 'fold', did === 'fold' ? 0.8 : 0, c.txt + (did === 'raise' ? ' A 3-bet with it is a mix-up some good players use; calling is the standard play.' : '')); // rec === 'call'
    }
    var d = street >= 1 && street <= 2 ? Eq.draws(hole, board) : null, bigDraw = d && d.outs >= 8;
    if (L.toCall > 0) {
      var needI = need;
      if (bigDraw && !facingAllIn) { var behind = 0; opps.forEach(function (o) { behind = Math.max(behind, st.seats[o].stack); }); needI = L.toCall / (L.pot + L.toCall + Math.min(L.stack - L.toCall, behind) * 0.35); }
      var priceTxt = eqTxt + '; calling needed <b>' + pct(need) + '</b> (' + money(L.toCall) + ' to win ' + money(L.pot + L.toCall) + ')' + (needI < need - 0.005 ? ', or about ' + pct(needI) + ' counting what your draw can win later (implied odds)' : '') + '.';
      var evTxt = ' On average calling ' + (evCall >= 0 ? 'wins' : 'loses') + ' about ' + Math.abs(evCall).toFixed(1) + 'bb.';
      if (eq >= needI + 0.03) {
        var value = eq >= (opps.length > 1 ? 0.55 : 0.72) && L.canRaise;
        if (did === 'fold') return priced(verdict(value ? 'raise' : 'call', false, evCall, priceTxt + evTxt + ' You had the right price, so folding gave up money.'));
        return verdict(value ? 'raise' : 'call', true, 0, priceTxt + evTxt + (value && did === 'call' ? ' With a hand this strong, raising for value would have been even better.' : ''));
      }
      if (eq < needI - 0.05) {
        if (did === 'fold') return verdict('fold', true, 0, priceTxt + evTxt + ' You were not getting the right price, so folding was right.');
        if ((did === 'raise' || did === 'bet') && bigDraw && opps.length === 1) return verdict(did, true, 0, priceTxt + ' Calling would not pay, but raising with a strong draw (a semi-bluff) can win the pot now or hit later. Reasonable.');
        return did === 'call' ? priced(verdict('fold', false, -evCall, priceTxt + evTxt + ' The price was too high for your hand.')) : verdict('fold', false, Math.max(-evCall, L.toCall / bb * 0.5), priceTxt + evTxt + ' Raising with a weak hand against a bet rarely gets better hands to fold.');
      }
      return verdict(did, true, 0, priceTxt + ' That is close: position, reads and how the opponent plays decide it, so either choice is fine.');
    }
    // nobody had bet: check or bet?
    var valueT = opps.length <= 1 ? 0.65 : opps.length === 2 ? 0.5 : 0.42;
    var betT = eqTxt + ' with ' + opps.length + ' opponent' + (opps.length === 1 ? '' : 's') + '.';
    if (eq >= valueT) {
      if (did === 'check') { var trap = street < 3 && eq >= 0.9; return verdict('bet', trap, trap ? 0 : 0.2 * L.pot / bb, betT + (trap ? ' Checking a monster to let them catch up or bluff (slow-playing) is fine sometimes.' : ' That is strong enough to bet for value: weaker hands would have called, and checking gives free cards.')); }
      return verdict('bet', true, 0, betT + ' Strong enough to bet for value. Good.');
    }
    if ((did === 'bet' || did === 'raise') && eq < 0.25) {
      if (opps.length >= 2) return verdict('check', false, 0.3 * (act.to || 0) / bb, betT + ' Bluffing into two or more players rarely works: someone usually has something. Checking was better.');
      return verdict(did, true, 0, betT + ' This was a bluff. Against one opponent that can work, especially if your bets have told a believable story; just don\'t do it too often.');
    }
    return verdict(did, true, 0, betT + ' Not strong enough to bet for value, not weak enough that betting is a pure bluff. Checking and betting are both reasonable.');
  }
  /* Engine review (js/coach.js): while the review is on, every action is recorded with your seat view just before it;
     after the hand the record is replayed through the Elite engine in a low-priority worker. Until that answer arrives
     (or if it cannot be had: multiway 4+, no time) each decision keeps the quick estimate above. */
  var coachStore = {}, coachRec = null, coachBusy = false, revVer = 0, coachJobs = [];
  /* hand ids restart with every game (a new day / tournament): the reviews belong to one game */
  var revGame = null;
  function sameGame(g) {
    if (g === revGame) return;
    revGame = g; reviews = {}; reviewOrder = []; lastReviewId = -1; coachRec = null; dataKey = ''; revVer++; coachStore = {}; // new players too
    coachJobs.forEach(function (j) { j.run = false; });
    if (typeof document !== 'undefined' && modalOpen()) closeReview();
  }
  function noteAction(g, act) {
    if (!reviewOn() || !g || !g.state.hand) return;
    sameGame(g);
    var h = g.state.hand, me = api.HUMAN;
    if (h.toAct === me) noteDecision(g, act);
    if (!P.Coach || !h.p[me] || !h.p[me].inHand || h.p[me].folded) return;
    try { coachRec = P.Coach.note(g, me, act, coachRec); } catch (e) { console.warn('review record', e); coachRec = null; }
  }
  function noteDecision(g, act) {
    if (!reviewOn() || !g || !g.state.hand) return;
    var h = g.state.hand;
    try {
      var D = grade(g, act);
      if (!reviews[h.id]) { reviews[h.id] = { quick: [], engine: null, pending: false }; reviewOrder.push(h.id); while (reviewOrder.length > 6) delete reviews[reviewOrder.shift()]; }
      reviews[h.id].quick.push(D);
    } catch (e) { console.warn('review', e); }
  }
  /* the hand is over: queue the engine review. One hand is analysed at a time; when hands finish faster than they can be
     analysed only the newest waiting one is analysed (the others keep the quick estimate), but every hand's end-of-hand
     profile update still runs, in order */
  function handOver(g) {
    var h = g.state.hand, R = reviews[h.id];
    if (!R || R.started) return;
    R.started = true;
    R.shown = shownHands(g, h);
    R.handNo = g.state.handNo; R.hole = h.holes[api.HUMAN] ? h.holes[api.HUMAN].slice() : null;
    var rec = coachRec && coachRec.id === h.id ? coachRec : null;
    coachRec = null;
    if (!rec || !P.Coach) return;
    P.Coach.end(g, rec);
    R.rec = rec; // the player's own views only (the review text reads rec.steps; rec.show is never used for it)
    var run = rec.complete && rec.steps.some(function (x) { return x.me; });
    coachJobs.forEach(function (j) { if (j.run) { j.run = false; var Rj = reviews[j.id]; if (Rj) { Rj.pending = false; Rj.skipped = true; } } });
    coachJobs.push({ id: h.id, R: R, rec: rec, run: run, t0: Date.now() });
    if (run) R.pending = true;
    revVer++;
    if (!coachBusy) pumpCoach();
  }
  async function pumpCoach() {
    coachBusy = true;
    while (coachJobs.length) {
      var job = coachJobs.shift(), R = job.R || reviews[job.id], out = null;
      if (job.run && R && reviewOn()) {
        try { out = await P.Coach.analyseAsync(job.rec, coachStore, { alive: function () { return reviewOn() && reviews[job.id] === R; } }); } catch (e) { console.warn('review engine', e); }
      }
      if (reviews[job.id] === R) try { P.Coach.afterHand(job.rec, coachStore); } catch (e2) { console.warn('review afterHand', e2); }
      if (R && job.run) {
        R.pending = false;
        if (out) { R.engine = out.res; R.stats = out.stats; R.ms = Date.now() - job.t0; }
        revVer++;
        if (/autotest|humantest|perf=1/.test(location.search)) console.log('REVIEWENGINE #' + job.id + ' ms=' + R.ms + ' ' + JSON.stringify(out ? out.stats : null) + ' :: ' + (out ? out.res.map(function (d) { return d ? STREET_T[d.street] + ':' + d.did + '->' + d.verdict + (d.cost ? ' ' + d.cost.toFixed(2) : '') : 'quick'; }).join(' ; ') : 'none'));
        if (reviews[job.id] !== R) continue; // a new game started meanwhile
        if (/shot=review/.test(location.search) && out && out.res.some(function (d) { return d && d.street > 0; }) && !window.__shotHold) { lastReviewId = job.id; openSet['rev-' + job.id] = true; window.__shotHold = true; if (/modal=1/.test(location.search)) setTimeout(openReview.bind(null, job.id), 50); }
        if (api) { cacheKey = ''; renderReview(); render(); }
      }
    }
    coachBusy = false;
  }
  function shownHands(g, h) {
    var res = h.result, out = [];
    if (!res || res.uncontested) return out;
    res.shown.forEach(function (s) { if (s !== api.HUMAN && h.holes[s]) out.push({ name: g.bots[s] ? g.bots[s].name : 'Seat ' + s, cards: h.holes[s].slice(), what: h.board.length === 5 ? E.describe(E.evaluate(h.holes[s].concat(h.board), 7)) : '' }); });
    return out;
  }
  /* the quick estimate in the engine's shape */
  function quickD(d) {
    var best = d.best === 'jam' ? 'allin' : d.best;
    return { src: 'quick', street: d.street, board: d.board, did: d.did === 'raise' && d.allIn ? 'allin' : d.did, what: d.what, verdict: d.ok ? 'good' : 'mistake', cost: d.ok ? 0 : (d.evShown ? d.sev : null),
      bestKind: best, best: best === 'allin' ? 'all-in' : best, whyHtml: d.why, eq: d.eq, ai: d.ai, n: d.n };
  }
  function decisionsOf(R) {
    return R.quick.map(function (q, i) { var e = R.engine && R.engine[i]; return e || quickD(q); });
  }
  /* the review of one hand: P.Review rows (situation, your play vs the expert play with sizes, why, theory) */
  var dataKey = '', dataVal = null;
  function reviewData(id) {
    var R = reviews[id];
    if (!R || !R.quick.length) return null;
    var key = id + '|' + revVer + '|' + (R.pending ? 1 : 0) + '|' + R.quick.length + '|' + (R.engine ? 1 : 0);
    if (key === dataKey) return dataVal;
    dataKey = key; dataVal = buildData(R);
    return dataVal;
  }
  function buildData(R) {
    var ds = decisionsOf(R), B = null;
    try { B = R.rec && P.Review ? P.Review.build(R.rec, ds, { pending: R.pending }) : null; } catch (e) { console.warn('review build', e); B = null; }
    if (!B || !B.rows.length) { // no record (should not happen): the decisions on their own
      B = { rows: ds.map(function (d) { return { street: d.street, board: d.board, sit: [], you: d.what, play: cap(d.best || ''), verdict: d.verdict, cost: d.cost, why: d.reason || String(d.whyHtml || '').replace(/<[^>]+>/g, ''), theory: '', est: d.src !== 'engine' }; }) };
      B.ok = !B.rows.some(function (r) { return r.verdict === 'mistake' || r.verdict === 'size'; });
      B.takeaway = B.ok ? 'Well played.' : 'See the decisions below.';
    }
    return { R: R, B: B, pending: R.pending, ok: R.pending ? true : B.ok };
  }
  function cap(x) { return x ? x.charAt(0).toUpperCase() + x.slice(1) : x; }
  var VTAG = { good: ['ok', '✓', 'Good'], close: ['close', '≈', 'Close call'], mistake: ['bad', '✗', 'Mistake'], size: ['bad', '↕', 'Wrong size'] };
  function costTxt(c) { return c !== null && c !== undefined && c >= 0.05 ? ' · −' + (c >= 2.95 ? Math.round(c) : c.toFixed(1)) + 'bb' : ''; }
  function rowHtml(r, full) {
    var V = VTAG[r.verdict] || VTAG.good, bad = V[0] === 'bad';
    var head = '<div class="rvh"><span class="rvmark ' + V[0] + '">' + V[1] + '</span><b>' + STREET_T[r.street] + '</b>' + (r.street > 0 ? ' <span class="rvboard">' + r.board.map(card).join('') + '</span>' : '') +
      ' <span class="rvtag ' + V[0] + '">' + V[2] + (bad ? costTxt(r.cost) : '') + (r.est ? ' · estimate' : '') + '</span></div>';
    var cmp = '<div class="rvcmp"><div><span class="rvl">You</span>' + esc(r.you) + '</div><div class="rvexp' + (r.same ? ' same' : '') + '"><span class="rvl">Expert</span><b>' + esc(r.play) + '</b>' + (r.mix ? ' <span class="rvmixn">' + esc(r.mix) + '</span>' : '') + '</div></div>';
    if (!full) return '<div class="rvitem">' + head + cmp + '<div class="rvwhy">' + esc(r.why) + '</div></div>';
    return '<div class="rvrow ' + V[0] + '">' + head + (r.sit.length ? '<div class="rvsit">' + r.sit.map(esc).join(' <i>·</i> ') + '</div>' : '') + cmp +
      (r.why ? '<div class="rvwhy">' + esc(r.why) + '</div>' : '') + (r.theory ? '<div class="rvtheory"><span>Theory</span>' + esc(r.theory) + '</div>' : '') +
      (r.est && r.estNote ? '<div class="rvsrc">' + esc(r.estNote) + '</div>' : '') + '</div>';
  }
  function hadHtml(R) {
    return R.shown && R.shown.length ? '<div class="rvhad"><b>What they had</b> ' + R.shown.map(function (x) { return esc(x.name) + ' ' + x.cards.map(card).join('') + (x.what ? ' (' + esc(x.what.toLowerCase()) + ')' : ''); }).join(', ') + '. <span class="rvsrc">Shown after the hand; never used for the advice above.</span></div>' : '';
  }
  /* the full review (modal) */
  function reviewModalHtml(id) {
    var X = reviewData(id);
    if (!X) return '<div class="rvmodal"><div class="rvmtop"><h2>Hand review</h2><button class="ghost rvclose" data-close-review title="Close (Esc)">×</button></div><p>No decisions of yours to review in that hand.</p></div>';
    var R = X.R;
    return '<div class="rvmodal" data-rev="' + id + '"><div class="rvmtop"><h2>Hand #' + (R.handNo || '') + ' review' + (R.hole ? ' <span class="rvhole">' + R.hole.map(card).join('') + '</span>' : '') + '</h2><button class="ghost rvclose" data-close-review title="Close (Esc)">×</button></div>' +
      '<div class="rvtake ' + (X.pending ? 'wait' : X.ok ? 'ok' : 'bad') + '">' + (X.pending ? '<span class="rvspin"></span>The engine is analysing this hand; quick estimates for now. ' : '') + esc(X.B.takeaway) + '</div>' +
      '<div class="rvrows">' + X.B.rows.map(function (r) { return rowHtml(r, true); }).join('') + '</div>' + hadHtml(R) +
      '<div class="rvfoot">The expert line is the Elite engine’s play from what you could see when you acted: your cards, the board, the betting and the stacks. Nobody’s hidden cards and none of the later cards are used. Costs are average bb given up against the engine’s best play; differences under about 0.25bb + 3% of the pot count as close.</div></div>';
  }
  var modalRev = -1, modalHtml = '';
  function openReview(id) {
    if (id === undefined) id = lastReviewId;
    if (id < 0 || !reviews[id]) return;
    reviews[id].seen = true;
    modalRev = id; modalHtml = reviewModalHtml(id);
    document.getElementById('modalBox').innerHTML = modalHtml;
    document.getElementById('modalBox').scrollTop = 0;
    document.getElementById('modal').classList.remove('hidden');
    renderButton();
  }
  function modalOpen() { var m = document.getElementById('modal'), b = document.querySelector('#modalBox .rvmodal'); return !!(m && b && !m.classList.contains('hidden')); }
  function closeReview() { if (modalOpen()) document.getElementById('modal').classList.add('hidden'); modalRev = -1; }
  function refreshModal() {
    if (modalRev < 0 || !modalOpen()) { modalRev = -1; return; }
    var html = reviewModalHtml(modalRev);
    if (html === modalHtml) return;
    var box = document.getElementById('modalBox'), sc = box.scrollTop;
    modalHtml = html; box.innerHTML = html; box.scrollTop = sc;
  }
  /* the floating "Review last hand" button (top right of the table): Learn mode only, once a hand of yours is reviewed */
  function renderButton() {
    var b = document.getElementById('btnReview');
    if (!b) return;
    var R = lastReviewId >= 0 ? reviews[lastReviewId] : null, show = reviewOn() && !!R && R.quick.length > 0;
    b.classList.toggle('hidden', !show);
    if (!show) return;
    var X = reviewData(lastReviewId), st = R.pending ? 'pending' : X && !X.ok ? 'bad' : 'ok';
    var cls = 'revbtn ' + st + (!R.pending && !R.seen ? ' fresh' : '');
    if (b.className !== cls) b.className = cls;
    var lbl = R.pending ? 'Analysing last hand…' : 'Review last hand';
    var l = b.querySelector('.rbl'); if (l && l.textContent !== lbl) l.textContent = lbl;
    b.title = R.pending ? 'The engine is reviewing your last hand (quick estimates are ready)' : (X && !X.ok ? 'Your last hand has a lesson in it: see the expert line' : 'See the expert line for your last hand');
  }
  /* the sidebar / narrow-screen summary: the takeaway and a button for the full review */
  function reviewHtml() {
    if (lastReviewId < 0) return '<div class="rvempty">After each hand, press <b>Review last hand</b> (top right of the table) for the expert line.</div>';
    var X = reviewData(lastReviewId);
    if (!X) return '<div class="rvempty">You were not dealt in last hand.</div>';
    return '<details class="rv ' + (X.pending ? 'wait' : X.ok ? 'good' : 'bad') + '" data-id="rev-' + lastReviewId + '"' + (openSet['rev-' + lastReviewId] ? ' open' : '') + '><summary><span class="rvic">' + (X.pending ? '…' : X.ok ? '✓' : '!') + '</span>' + esc(X.pending ? 'Reviewing your decisions…' : X.B.takeaway.split('. ')[0].replace(/\.$/, '') + '.') + '</summary><div class="rvbody">' +
      X.B.rows.map(function (r) { return rowHtml(r, false); }).join('') + '<button class="rvopen" data-open-review>Open full review</button></div></details>';
  }
  function renderReview() {
    var panel = document.getElementById('reviewPanel'), on = reviewOn();
    if (!panel) return;
    panel.classList.toggle('hidden', !on);
    if (!on) { renderButton(); if (modalOpen()) closeReview(); return; }
    var g = api.getGame(), h = g && g.state.hand, ui = api.getUi();
    if (h && h.done && reviews[h.id] && !reviews[h.id].started) handOver(g);
    if (h && h.done && !(ui && ui.hideResult) && reviews[h.id] && lastReviewId !== h.id && !window.__shotHold) {
      lastReviewId = h.id;
      if (/autotest/.test(location.search)) { var sm = reviewData(h.id); console.log('REVIEW #' + h.id + ' ' + (sm ? sm.B.takeaway : '-') + ' || ' + reviews[h.id].quick.map(function (d) { return STREET_T[d.street] + ':' + d.did + '->' + d.best + (d.ok ? ' ok' : ' X ' + d.sev.toFixed(1)) + ' eq' + pct(d.eq); }).join(' ; ')); }
    }
    renderButton(); refreshModal();
    var html = reviewHtml();
    if (html === revHtml) return;
    revHtml = html;
    document.getElementById('reviewBody').innerHTML = html;
  }

  /* ---------------- render ---------------- */
  function render() {
    renderReview();
    var root = document.getElementById('learn');
    var g = api.getGame(), set = api.settings();
    if (!root) return;
    root.classList.toggle('hidden', !set.learn);
    document.body.classList.toggle('learning', !!set.learn);
    if (!set.learn || !g) return;
    var st = g.state, h = st.hand, me = api.HUMAN, ui = api.getUi();
    var secs = set.learnSecs || {};
    if (!h || !h.p[me].inHand || !h.holes[me]) { setBody(root, '<div class="lsub">Learner info appears when you are dealt in.</div>', 'none'); return; }
    var board = h.board.slice(0, ui.boardShown);
    var key = [h.id, h.actions.length, board.length, h.done, JSON.stringify(secs), set.xray ? 1 : 0, ui.revealSeats ? 1 : 0, lastReviewId, openSet['rev-' + lastReviewId] ? 1 : 0, revVer].join('|');
    if (key === cacheKey) return;
    cacheKey = key;
    var opps = [];
    for (var i = 0; i < h.p.length; i++) if (i !== me && h.p[i].inHand && !h.p[i].folded) opps.push(i);
    var maxOppBehind = 0;
    opps.forEach(function (o) { maxOppBehind = Math.max(maxOppBehind, st.seats[o].stack); });
    var revealed = !!ui.revealSeats || (h.done && h.result && !h.result.uncontested);
    var x = { st: st, h: h, hole: h.holes[me], board: board, opps: opps, maxOppBehind: maxOppBehind, revealed: revealed };
    var folded = h.p[me].folded;
    var html = '', ec = null;
    SECTIONS.forEach(function (S) {
      if (secs[S.id] === false) return;
      if (S.id === 'review') { html += '<div class="lrev-narrow">' + reviewHtml() + '</div>'; return; } // the right sidebar is hidden on narrow screens
      var body;
      try {
        if (folded && S.id !== 'coach' && S.id !== 'glossary' && S.id !== 'odds') body = '<div class="lsub">You folded this hand.</div>';
        else if (S.id === 'situation') body = sectionSituation(x);
        else if (S.id === 'odds') body = sectionOdds(x);
        else if (S.id === 'coach') body = sectionCoach(x);
        else if (S.id === 'glossary') body = sectionGlossary();
        else {
          if (!opps.length) body = '<div class="lsub">Everyone else has folded.</div>';
          else {
            if (!ec) ec = eqCalcs(x);
            body = S.id === 'equity' ? sectionEquity(x, ec) : S.id === 'table' ? sectionTable(x, ec, set.xray) : sectionRanges(x, ec);
          }
        }
      } catch (e) { body = '<div class="lsub">(unavailable)</div>'; console.warn('learn', S.id, e); }
      html += '<section class="lsec">' + det('sec-' + S.id, '<span class="lsectitle">' + S.title + '</span>', body).replace('<details data-id="sec-' + S.id + '"', '<details data-id="sec-' + S.id + '"' + (openSet['sec-' + S.id] === undefined ? ' open' : '')) + '</section>';
    });
    setBody(root, html, key);
  }
  function setBody(root, html) {
    var body = root.querySelector('.lbody');
    if (html === lastHtml) return;
    lastHtml = html;
    var sc = body.scrollTop;
    body.innerHTML = html;
    body.scrollTop = sc;
  }
  function settingsMenu() {
    var set = api.settings(), secs = set.learnSecs || {};
    return SECTIONS.map(function (S) { return '<label><input type="checkbox" data-sec="' + S.id + '"' + (secs[S.id] === false ? '' : ' checked') + '> ' + S.title + '</label>'; }).join('');
  }

  function init(a) {
    api = a;
    var root = document.getElementById('learn');
    root.innerHTML = '<div class="lhead"><b>Learner mode</b><button class="lgear ghost" title="Choose sections">⚙</button><button class="lclose ghost" title="Hide learner mode">×</button></div>' +
      '<div class="lmenu hidden"></div><div class="lbody"></div>';
    var menu = root.querySelector('.lmenu');
    root.querySelector('.lgear').onclick = function () { menu.innerHTML = settingsMenu(); menu.classList.toggle('hidden'); };
    root.querySelector('.lclose').onclick = function () { api.settings().learn = false; api.save(); cacheKey = ''; api.rerender(); };
    menu.addEventListener('change', function (e) {
      var s = e.target.getAttribute('data-sec'); if (!s) return;
      var set = api.settings(); set.learnSecs = set.learnSecs || {}; set.learnSecs[s] = e.target.checked; api.save(); cacheKey = ''; render();
    });
    root.addEventListener('toggle', function (e) {
      var id = e.target.getAttribute && e.target.getAttribute('data-id');
      if (id) openSet[id] = e.target.open;
    }, true);
    var rb = document.getElementById('btnReview');
    if (rb) rb.onclick = function () { openReview(lastReviewId); };
    document.addEventListener('click', function (e) {
      var t = e.target;
      if (t.closest && t.closest('[data-open-review]')) { openReview(lastReviewId); return; }
      if (t.closest && t.closest('[data-close-review]')) { closeReview(); return; }
      if (t.id === 'modal' && modalOpen()) closeReview(); // click outside the box
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && modalOpen()) closeReview(); });
    var rp = document.getElementById('reviewPanel');
    if (rp) rp.addEventListener('toggle', function (e) {
      var id = e.target.getAttribute && e.target.getAttribute('data-id');
      if (id) openSet[id] = e.target.open;
    }, true);
    root.addEventListener('change', function (e) {
      if (e.target.hasAttribute && e.target.hasAttribute('data-xray')) { api.settings().xray = e.target.checked; api.save(); cacheKey = ''; render(); }
    });
  }
  function invalidate() { cacheKey = ''; }

  P.Learn = { init: init, render: render, invalidate: invalidate, noteDecision: noteDecision, noteAction: noteAction, _grade: grade, _quickD: quickD, _reviewData: reviewData, _review: function (id) { return reviews[id] || null; }, openReview: openReview,
    _setApi: function (a) { api = a; }, handOdds: handOdds, streetSummary: streetSummary,
    positionNames: positionNames, handPositions: handPositions, recordPositions: recordPositions, posName: posName,
    _summ: function () { if (!api) api = { HUMAN: 0, getGame: function () { return arguments[0]; } }; return streetSummary.apply(null, arguments); } };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
