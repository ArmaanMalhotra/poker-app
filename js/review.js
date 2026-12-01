/* Learn-mode "Review last hand": the expert line for the player's last hand, in plain English.

   Input: the coach record of the hand (js/coach.js: the player's seat view just before each action, i.e. their own two
   cards plus public information, never anyone else's hole cards) and one decision per action of the player: the engine's
   verdict (coach.js judge) or, where the engine has no answer (pots of 4+ players, spots off the chart, analysis not
   finished), the quick estimate (learn.js grade). Output: one row per decision with
     sit      the situation as the player saw it: position, stacks, blinds / M / bubble, what the others did, pot, price
     you      what the player did, with the size;  play  the expert play, always with a size ("3-bet to 9bb", "Bet 2.8bb
              (33% of the pot)", "Go all-in (11bb)"), plus how the engine mixes;  verdict, cost (bb, when priced)
     why      1-3 sentences;  theory  one idea behind it (pot odds, position, fold equity, ICM, SPR, ...)
   and a one-line takeaway (the biggest lesson, with the corrected play). Quick estimates get a sized play from standard
   sizing rules (multiway / board texture / stack depth) and are labelled as estimates. Pure text: no DOM. */
(function (P) {
  'use strict';
  var C = P.Cards, En = P.Engine, Eq = P.Equity;
  var STREET_T = ['Preflop', 'Flop', 'Turn', 'River'], STREET_IN = ['preflop', 'on the flop', 'on the turn', 'on the river'];
  // seat names in plain English: [name, what it means preflop]
  var POSW = { UTG: ['under the gun (UTG)', 'first to act'], 'UTG+1': ['early position (UTG+1)'], 'UTG+2': ['early position (UTG+2)'], 'UTG+3': ['early-middle position (UTG+3)'],
    LJ: ['lojack (LJ)', 'middle position'], HJ: ['hijack (HJ)', 'two seats before the button'], CO: ['cutoff (CO)', 'one seat before the button'], BTN: ['on the button (BTN)', 'last to act after the flop'],
    SB: ['small blind (SB)'], BB: ['big blind (BB)'], 'BTN/SB': ['on the button (heads-up)', 'you post the small blind'] };
  var GER = { fold: 'folding', check: 'checking', call: 'calling', bet: 'betting', raise: 'raising', allin: 'going all-in' };

  function bbn(x) { var r = Math.round(x * 10) / 10; return Math.abs(r - Math.round(r)) < 0.05 ? String(Math.round(r)) : r.toFixed(1); }
  function bbs(chips, bb) { return bbn(chips / bb) + 'bb'; }
  function pct(x) { return Math.round(x * 100) + '%'; }
  function cap(x) { return x ? x.charAt(0).toUpperCase() + x.slice(1) : x; }
  function low(x) { return x ? x.charAt(0).toLowerCase() + x.slice(1) : x; }
  function vol(a) { return a.seat >= 0 && a.type !== 'sb' && a.type !== 'bb' && a.type !== 'ante' && a.type !== 'return' && a.type !== 'deal'; }
  function strip(html) { return String(html || '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim(); }
  function firstSentence(t) { var m = /^(.{25,}?[.!?])(\s|$)/.exec(t || ''); return m ? m[1] : t || ''; }
  function positions(v) { try { return P.Learn && P.Learn.handPositions ? P.Learn.handPositions(v, v.hand) : {}; } catch (e) { return {}; } }

  /* ------------------------------------------------------------------ the situation (public information only) */
  function facts(rec, s) {
    var v = s.v, h = v.hand, me = rec.seat, bb = v.bb, L = En.legal(v), POS = positions(v), N = h.p.length, i;
    var opps = [];
    for (i = 0; i < N; i++) if (i !== me && h.p[i].inHand && !h.p[i].folded) opps.push(i);
    function stk(i) { return v.seats[i].stack + h.p[i].bet; }
    function nm(i) { return i === me ? 'you' : (rec.names[i] || 'Seat ' + i) + (POS[i] ? ' (' + POS[i] + ')' : ''); }
    var mx = 0; opps.forEach(function (o) { mx = Math.max(mx, stk(o)); });
    var eff = Math.min(stk(me), mx || stk(me));
    var ip = null;
    if (h.street > 0) { var mine = (me - h.btn - 1 + 2 * N) % N; ip = opps.every(function (o) { return (o - h.btn - 1 + 2 * N) % N < mine; }); }
    var acts = h.actions.filter(function (a) { return a.street === h.street && vol(a); }), parts = [];
    var actedPf = {}; acts.forEach(function (a) { actedPf[a.seat] = true; });
    acts.forEach(function (a) {
      var w = nm(a.seat);
      if (a.type === 'fold') return;
      if (a.type === 'check') parts.push(w + ' checked');
      else if (a.type === 'call') parts.push(w + (h.street === 0 && a.raiseNum === 0 ? ' limped (called 1bb)' : ' called') + (a.allIn ? ' all-in (' + bbs(a.to, bb) + ')' : ''));
      else if (a.allIn) parts.push(w + ' went all-in for ' + bbs(a.to, bb));
      else if (h.street === 0) parts.push(w + ' ' + (a.raiseNum === 0 ? 'raised to' : a.raiseNum === 1 ? '3-bet (re-raised) to' : a.raiseNum === 2 ? '4-bet to' : 're-raised to') + ' ' + bbs(a.to, bb));
      else if (a.type === 'bet') parts.push(w + ' bet ' + bbs(a.to, bb) + ' (' + pct(a.add / Math.max(1, a.pot)) + ' of the pot)');
      else parts.push(w + ' raised to ' + bbs(a.to, bb));
    });
    var prior = parts.length > 4 ? '… ' + parts.slice(-4).join(', ') : parts.join(', ');
    if (!parts.length) prior = acts.length && h.street === 0 ? 'everyone folded to you' : '';
    // players yet to act preflop (no voluntary action yet), callers of the last raise, limpers
    var behind = h.street === 0 ? opps.filter(function (o) { return !actedPf[o] && !h.p[o].allIn; }) : [];
    var callers = acts.filter(function (a) { return a.type === 'call' && a.raiseNum === h.raises && h.raises > 0 && a.seat !== me; }).length;
    var limpers = h.street === 0 ? acts.filter(function (a) { return a.type === 'call' && a.raiseNum === 0 && a.seat !== h.bbSeat; }).length : 0;
    var shortS = opps.filter(function (o) { return stk(o) <= 15 * bb || h.p[o].allIn; }).map(function (o) { return { seat: o, name: rec.names[o], pos: POS[o] || '', bb: stk(o) / bb, allIn: h.p[o].allIn, behind: behind.indexOf(o) >= 0 }; });
    var T = v.tour && P.Tourney ? P.Tourney.situation(v, me) : null, bf = 1, bfVs = -1;
    if (T && T.paid > 0 && T.nLeft > 2) opps.forEach(function (o) { var b = 1; try { b = P.Tourney.bubbleFactor(v, me, o); } catch (e) { b = 1; } if (b > bf) { bf = b; bfVs = o; } });
    var M = T ? T.M : v.sched ? stk(me) / Math.max(1, v.sb + v.bb + (v.ante || 0)) : null;
    var lastAgg = -1; for (i = h.actions.length - 1; i >= 0; i--) { var x = h.actions[i]; if (x.seat >= 0 && x.seat !== me && (x.type === 'raise' || x.type === 'bet')) { lastAgg = x.seat; break; } }
    var facingAllIn = L.toCall > 0 && (L.toCall >= L.stack || (!L.canRaise && opps.some(function (o) { return h.p[o].allIn; })) || acts.some(function (a) { return a.allIn && a.seat !== me && (a.type === 'raise' || a.type === 'bet'); }));
    return { v: v, h: h, L: L, bb: bb, me: me, POS: POS, pos: POS[me] || '', street: h.street, board: h.board.slice(), effBB: eff / bb, myBB: stk(me) / bb,
      potBB: L.pot / bb, callBB: Math.min(L.toCall, L.stack) / bb, need: P.Coach && P.Coach.needOf ? P.Coach.needOf(v, me) : L.toCall > 0 ? L.toCall / (L.pot + L.toCall) : 0, prior: prior, opps: opps, nOpp: opps.length, ip: ip,
      spr: h.street > 0 ? (eff - h.p[me].bet) / Math.max(1, L.pot) : null, short: shortS, behind: behind, callers: callers, limpers: limpers, raises: h.raises,
      T: T, M: M, bf: bf, bfVs: bfVs, lastAgg: lastAgg, aggName: lastAgg >= 0 ? rec.names[lastAgg] : null, facingAllIn: facingAllIn, names: rec.names, stk: stk, nm: nm,
      tex: h.board.length >= 3 ? Eq.texture(h.board) : null, isBB: me === h.bbSeat, isSB: me === h.sbSeat };
  }
  function zone(M) { return M >= 20 ? 'green: normal poker' : M >= 10 ? 'yellow: steal more' : M >= 6 ? 'orange: raise or fold' : 'red: shove or fold'; }
  function sitParts(F) {
    var out = [], h = F.h, bb = F.bb, n = F.nOpp + 1;
    var PW = POSW[F.pos], pw = PW ? PW[0] + (F.street === 0 && PW[1] ? ', ' + PW[1] : '') : F.pos;
    out.push('You: ' + (pw || 'seat ' + F.me) + (F.street > 0 && F.ip !== null ? ', ' + (F.ip ? 'in position (you act last)' : 'out of position (you act first)') : ''));
    out.push(bbn(F.myBB) + 'bb stack' + (Math.abs(F.effBB - F.myBB) > 0.5 ? ', ' + bbn(F.effBB) + 'bb effective (the most you can win or lose)' : ''));
    if (F.T) out.push('Level ' + F.T.level + ' (blinds ' + F.v.sb + '/' + F.v.bb + (F.v.ante ? ' + ante' : '') + '), M ' + bbn(F.M) + ' (' + zone(F.M) + '), ' + F.T.nLeft + ' left, ' + F.T.paid + ' paid' +
      (F.T.bubble ? ': the bubble' : F.T.inMoney ? ': in the money' : '') + (F.bf >= 1.1 ? ', bubble factor ' + F.bf.toFixed(2) + ' vs ' + F.names[F.bfVs] : ''));
    else if (F.M !== null && F.M < 20) out.push('M ' + bbn(F.M) + ' (' + zone(F.M) + ')');
    if (F.prior) out.push(cap(F.prior));
    if (F.street > 0 && n > 2) out.push(n + '-way pot');
    // the relevant opponents' stacks: heads-up the opponent, else the short / all-in ones (they change what works)
    var shown = F.nOpp <= 2 ? F.opps.map(function (o) { return { seat: o }; }) : F.short;
    if (shown.length) out.push('Stacks: ' + shown.map(function (x) {
      var o = x.seat, b = F.stk(o) / bb, al = F.h.p[o].allIn;
      return F.names[o] + (F.POS[o] ? ' (' + F.POS[o] + ')' : '') + ' ' + (al ? 'all-in' : bbn(b) + 'bb' + (b <= 12 ? ', short' : '') + (F.behind.indexOf(o) >= 0 ? ', still to act' : ''));
    }).join('; ') + (F.nOpp > 2 && F.short.length < F.nOpp ? ' (others deeper)' : ''));
    if (F.street === 0 && F.raises === 0 && !F.limpers && !F.isBB) out.push('Pot ' + bbn(F.potBB) + 'bb (the blinds)');
    else out.push('Pot ' + bbn(F.potBB) + 'bb' + (F.callBB > 0 ? ', ' + bbn(F.callBB) + 'bb to call (you need ' + pct(F.need) + ' to break even)' : F.street === 0 && F.isBB ? ', no raise: you can check' : ', no bet to you'));
    return out;
  }

  /* ------------------------------------------------------------------ plays, with sizes */
  function playText(kind, to, F) {
    var L = F.L, bb = F.bb, h = F.h;
    if (kind === 'fold') return 'Fold';
    if (kind === 'check' && L.toCall > 0) kind = 'call';
    if (kind === 'check') return 'Check';
    if (kind === 'call' && L.toCall > 0 && h.street === 0 && h.raises === 0) return 'Limp (call ' + bbs(L.toCall, bb) + ')';
    if (kind === 'call') return L.toCall > 0 ? 'Call ' + bbs(L.toCall, bb) + (L.toCall >= L.stack ? ' (all-in)' : '') : 'Check';
    if (kind === 'allin' || (to && to >= L.maxTo)) return L.toCall >= L.stack ? 'Call all-in (' + bbs(L.toCall, bb) + ')' : 'Go all-in (' + bbs(L.maxTo, bb) + ')';
    if (!to) to = stdTo(kind, F);
    if (to >= L.maxTo) return 'Go all-in (' + bbs(L.maxTo, bb) + ')';
    if (h.street === 0) return (h.raises === 0 ? 'Raise to' : h.raises === 1 ? '3-bet (re-raise) to' : h.raises === 2 ? '4-bet to' : 'Re-raise to') + ' ' + bbs(to, bb);
    if (L.currentBet === 0) return 'Bet ' + bbs(to - L.myBet, bb) + ' (' + pct((to - L.myBet) / Math.max(1, L.pot)) + ' of the pot)';
    return 'Raise to ' + bbs(to, bb);
  }
  function didKind(a, L, street) { return a.type === 'raise' ? (a.to >= L.maxTo ? 'allin' : L.currentBet === 0 && street > 0 ? 'bet' : 'raise') : a.type === 'call' && L.toCall === 0 ? 'check' : a.type; }
  /* standard sizes for the quick estimate (the engine gives its own): preflop 2-2.3bb opens (3bb from the small blind,
     +1bb per limper), 3-bets 3x in position / 4x out of position (+1 raise per caller), 4-bets 2.2x, jam-or-fold at 12bb
     or less; postflop a third of the pot on dry boards, half (heads-up wet: two thirds) otherwise, raises to 3x the bet;
     anything that would commit about 40% of the stack goes all-in instead */
  function stdTo(kind, F) {
    var L = F.L, h = F.h, bb = F.bb, to, stack = L.stack + L.myBet;
    if (kind === 'allin') return L.maxTo;
    if (h.street === 0) {
      if (F.effBB <= 12) return L.maxTo;
      if (h.raises === 0) to = (F.isBB ? 4 + F.limpers : F.isSB ? 3 + F.limpers : (F.effBB < 25 ? 2 : 2.3) + F.limpers) * bb;
      else {
        var oop = F.isBB || F.isSB;
        to = h.currentBet * (h.raises === 1 ? (oop ? 4 : 3) : 2.2) + F.callers * h.currentBet;
      }
      if (to - L.myBet >= 0.4 * stack) return L.maxTo;
    } else if (L.currentBet === 0) {
      var t = F.tex, dry = t && (t.dry || t.paired), multi = F.nOpp >= 2;
      var frac = dry ? 0.33 : multi ? 0.5 : 0.66;
      to = L.myBet + frac * L.pot;
      if (to - L.myBet >= 0.5 * L.stack) return L.maxTo;
    } else {
      to = 3 * L.currentBet + F.callers * L.currentBet;
      if (to - L.myBet >= 0.45 * stack) return L.maxTo;
    }
    var step = bb / 10;
    to = Math.round(to / step) * step;
    return Math.max(L.minTo, Math.min(L.maxTo, to));
  }
  function mixNote(D, F, main) {
    if (!D.mix || !D.mix.length) return '';
    var m = null, others = [];
    D.mix.forEach(function (x) { var t = playText(x.kind, x.to, F); if (t === main) m = (m || 0) + x.p; else if (x.p >= 0.12) others.push(low(t).replace(/^go all-in \((.*)\)$/, 'go all-in for $1') + ' ' + pct(x.p) + ' of the time'); });
    if (!others.length) return '';
    if ((m === null || m < 0.3) && D.verdict === 'size') return 'is the best size for this, but more often the right play is to ' + others.slice(0, 2).join(', or ');
    if (m === null || m < 0.3) return 'is fine, but more often the right play is to ' + others.slice(0, 2).join(', or ');
    return (m >= 0.6 ? 'usually (' + pct(m) + ' of the time); sometimes ' : 'about ' + pct(m) + ' of the time; otherwise ') + others.slice(0, 2).join(', or ');
  }

  /* ------------------------------------------------------------------ one idea behind the play */
  function theory(F, k, did, verdict, eq, size) {
    var h = F.h, need = pct(F.need), win = bbn(F.need > 0 ? F.callBB / F.need : 0), call = bbn(F.callBB);
    var potOdds = 'Pot odds: you put in ' + call + 'bb for a chance at a ' + win + 'bb pot (everything in the middle once you call). Do that 100 times and you break even if you win ' + need + ' of them, because the pots you win pay for the calls you lose. So the question is never "am I ahead?" but "do I win at least ' + need + ' of the time against the hands they play like this?" If yes, call; if not, fold, even with a decent-looking hand.';
    if (did === 'fold' && F.L.toCall === 0) return 'Free cards: when nobody has bet, checking costs nothing and keeps you in the hand. Folding instead throws away every chance to win the pot, whether by improving on later cards or by everyone else checking too. Never fold when you can check for free.';
    var icm = F.T && F.T.paid > 0 && !F.T.inMoney && (F.T.bubble || F.bf >= 1.15);
    if (icm && (F.facingAllIn || k === 'allin' || did === 'allin' || (did === 'call' && F.callBB >= 0.3 * F.myBB)))
      return 'Bubble pressure (ICM): in a tournament your chips stand for prize money, and they are not all worth the same. Busting just before the paid places costs you your whole shot at a prize, while doubling up only adds a little to it. Here losing an all-in hurts about ' + F.bf.toFixed(1) + 'x as much as winning one helps, so you need a clearly stronger hand to call an all-in than in a cash game. The flip side: when you are the one going all-in, the others feel the same pressure and fold more.';
    if (h.street === 0) {
      if (F.facingAllIn) return potOdds;
      if (F.myBB <= 12 && h.raises === 0) return k === 'allin' ? 'Jam or fold: with about ' + bbn(F.myBB) + 'bb, a normal raise to 2-2.5bb already uses a fifth of your stack, and if someone goes all-in over it you are stuck. Going all-in yourself wins the blinds and antes whenever everyone folds (that is "fold equity"), and when you are called you still win a good share of the time. It also means you never have to fold after putting chips in.'
        : k === 'fold' ? 'Short-stack patience: with about ' + bbn(F.myBB) + 'bb every chip matters. Weak hands lose the most when they get called, so it is better to wait a few hands for one that does well all-in. The blinds cost you only about 1.5bb per round, so you can afford to be picky.'
          : 'Short-stack raising: even with about ' + bbn(F.myBB) + 'bb, a small raise can beat going all-in. It risks less to win the same blinds, and if someone goes all-in over the top you usually still have a good enough hand to call.';
      var shortBehind = F.short.filter(function (x) { return x.behind && x.bb <= 12; });
      if (h.raises === 0 && shortBehind.length && k !== 'fold') return 'Short stacks behind: ' + shortBehind[0].name + ' has only ' + bbn(shortBehind[0].bb) + 'bb, so they are looking for a spot to go all-in, and a raise from you is exactly that spot. Raise hands you would be happy to call an all-in with, and steal less often with the weakest ones, because their all-in takes away your chance to see a flop.';
      if (h.raises === 1 && F.callers >= 1) return k === 'raise' || k === 'allin' ? 'Squeeze: after one player raises and another just calls, a big re-raise puts both of them in a tough spot. The caller rarely has a great hand (with one they would usually have re-raised), and the raiser has to worry about two players, so the pot is often yours right away. Make it bigger than a normal re-raise: about 3x the raise, 4x if you act first after the flop, plus one more raise for each caller.'
        : 'More players, stronger hands: with a raise and a call in front of you, the chance that someone holds a strong hand goes up. The price to call looks cheaper because the pot is bigger, but you will often be up against two decent hands. Continue only with hands that can make something strong, like pairs and suited connected cards, and fold the rest.';
      if (h.raises === 0 && F.limpers && F.L.toCall > 0) return k === 'raise' || k === 'allin' ? 'Isolation raise: players who limp (just call the big blind) usually have weak or so-so hands; with a strong one they would have raised. A raise to about 3-4bb plus 1bb for each limper often wins the pot right away, and otherwise gets you heads-up against one weaker hand with the lead in the betting.'
        : 'Limped pots: when others just call the big blind, calling behind them is cheap, but you end up in a pot with several players and a weak hand, where someone usually has something better. Strong players raise their good hands to thin the field and fold most of the rest.';
      if (h.raises === 0 && F.pos === 'BTN/SB') return 'Heads-up button: you post the small blind, but after the flop you act last on every round of betting. Acting last means you see what your opponent does before you decide, which wins you more pots and saves you money. That edge is big enough that you should play most hands, and raising wins the blinds right away whenever the big blind folds.';
      if (h.raises === 0 && F.isSB && F.nOpp === 1) return 'Small blind vs big blind: only one player is left to beat, so you can play lots of hands. The catch is that you act first after the flop, which makes your hand harder to play, so raising to win the blinds right away (rather than just calling) is usually best.';
      if (h.raises === 0 && F.L.toCall === 0) return 'Free flop: when everyone just calls, the big blind can see the flop without adding anything. Raise only with hands that are clearly better than what callers usually hold, otherwise take the free look and decide after the flop.';
      if (h.raises === 0) return 'Position: every player still to act after you might hold a strong hand, so the more of them there are, the stronger your hand needs to be to raise. From early seats a good player raises only about the top 15% of hands; from the button, with only the blinds left, it is closer to 45%. Acting last after the flop is a further advantage: you see what the others do before you decide.';
      if (F.isBB && (k === 'call' || k === 'fold' || did === 'call' || did === 'fold')) return 'Big-blind discount: you already have 1bb in the pot, so calling costs you less than anyone else and you only need to win ' + need + ' of the time. That is why the big blind can defend with many more hands than other seats, especially against small raises. The exceptions are weak hands that rarely make a good pair, which lose money even at a discount.';
      if (k === 'raise' || k === 'allin') return 'Re-raising for value: when your hand is ahead of most hands they would raise with, re-raising builds a bigger pot while you are the favourite. It also forces weaker hands to fold or pay more. Standard size: about 3x their raise if you act last after the flop, 4x if you act first.';
      return 'Calling a raise: the raiser usually has a better-than-average hand, so to call you need one that can win after the flop: pairs that can make three of a kind, and suited or connected cards that make flushes and straights. Weak unsuited hands like K4 or Q6 make second-best pairs that cost you money.';
    }
    if (size) return size === 'bigger' ? 'Bet sizing: when worse hands will still call, a bigger bet makes them pay more each time. Big bets suit very strong hands, and the bluffs you mix in with them; small bets suit medium hands that want a cheap call from something worse.'
      : 'Bet sizing: a small bet often gets the same folds from weak hands and the same calls from slightly worse ones as a big bet, and it loses less when a better hand calls. Small bets work best on boards where few hands improved, because there is less to protect against.';
    if (F.L.toCall > 0 && (k === 'fold' || k === 'call' || did === 'fold' || did === 'call')) return potOdds;
    if (F.spr !== null && F.spr < 1.5 && (k === 'bet' || k === 'raise' || k === 'allin')) return 'Little left behind: you have only about ' + F.spr.toFixed(1) + 'x the pot left in your stack. With so little left you will not fold a good hand later anyway, so get the chips in now while worse hands still pay, rather than checking and letting them see the next card for free.';
    if (F.nOpp >= 2) return 'Multiway pots: with ' + F.nOpp + ' opponents, someone usually has a piece of the board, so bluffs work far less often. Bet your strong hands to get paid, check most medium ones, and save bluffs for heads-up pots.';
    var wet = F.tex && !F.tex.dry && !F.tex.paired;
    if ((k === 'bet' || k === 'raise' || k === 'allin') && (eq === null || eq >= 0.5)) return 'Value betting: when you are likely ahead, bet so that worse hands pay you; if you check, they pay nothing. Ask "which worse hands will call?" If there are enough of them, bet.' + (wet && F.street < 3 ? ' On a board with flush or straight draws the bet also protects you: draws have to pay to see the next card instead of getting it free.' : '');
    if (k === 'bet' || k === 'raise' || k === 'allin') return 'Bluffing and fold equity: a bet wins in two ways, when they fold right away or when you improve on a later card. The best bluffs are hands that cannot win by checking but can still improve, like draws. A bet with nothing and no draw needs them to fold a lot to pay off.';
    if (k === 'check') return 'Pot control: medium hands, like a weak pair, win often when the pot stays small but lose a lot when it gets big, because only better hands keep calling big bets. Check those, and save your bets for strong hands and good bluffs.';
    return '';
  }

  /* ------------------------------------------------------------------ rows */
  var TAG = { good: 'Good', close: 'Close call', mistake: 'Mistake', size: 'Wrong size' };
  function row(rec, s, d, pending) {
    var F = facts(rec, s), L = F.L, did = didKind(s.a, L, F.street), you = playText(did, s.a.type === 'raise' ? Math.min(s.a.to, L.maxTo) : 0, F);
    var r = { street: F.street, board: F.board, sit: sitParts(F), you: you, did: did, verdict: d ? d.verdict : 'good', cost: d && d.cost !== null && d.cost !== undefined ? d.cost : null, est: !d || d.src !== 'engine' };
    var k, play, why, eq = d && d.eq !== undefined ? d.eq : null, size = null;
    if (d && d.src === 'engine') {
      k = d.bestKind === 'check' && L.toCall > 0 ? 'call' : d.bestKind;
      play = playText(k, d.bestTo, F);
      r.mix = mixNote(d, F, play);
      why = d.reason || '';
      if (d.verdict === 'size' && d.size) size = d.size.bigger ? 'bigger' : 'smaller';
    } else {
      // quick estimate: its action, sized by the standard rules
      k = !d ? did : d.bestKind === 'jam' ? 'allin' : d.bestKind === 'raise' && L.currentBet === 0 && F.street > 0 ? 'bet' : d.bestKind;
      if ((k === 'bet' || k === 'raise') && !L.canRaise) k = L.toCall > 0 ? 'call' : 'check';
      var same = d && d.verdict === 'good' && fam(k) === fam(did);
      play = playText(k, 0, F);
      if (same && fam(did) === 'aggr') { // their size against the standard one
        var std = stdTo(k, F), mine = Math.min(s.a.to, L.maxTo);
        if (std >= L.maxTo && mine < L.maxTo) r.verdict = 'close';
        else if (std < L.maxTo && (mine > 2.5 * std || (mine - L.myBet) < 0.4 * (std - L.myBet))) { r.verdict = 'size'; size = mine > std ? 'smaller' : 'bigger'; }
        else play = you;
      }
      if (d && r.verdict === 'good' && fam(k) !== fam(did)) r.verdict = 'close'; // fine, but the expert line is another play
      why = d ? strip(d.whyHtml) : '';
      r.estNote = pending ? 'Quick estimate: the full analysis of this hand is still running.' : F.street > 0 && F.nOpp >= 3 ? 'Estimate: pots with 4 or more players are not fully solved, so this uses your chance of winning and standard bet sizes.' : 'Estimate: this spot is not fully solved, so this uses a quick check and standard bet sizes.';
    }
    r.play = play; r.kind = k; r.why = why;
    r.theory = theory(F, k, did, r.verdict, eq, size);
    r.same = play === you || (fam(k) === fam(did) && fam(k) !== 'aggr');
    return r;
  }
  function fam(k) { return k === 'fold' ? 'fold' : k === 'check' || k === 'call' ? 'pass' : 'aggr'; }

  /* build(rec, ds, opts): ds = one decision per action of the player (engine verdicts or quick estimates, each with
     .ai = the hand's action count when it was made). Returns { rows, takeaway, ok } */
  function build(rec, ds, opts) {
    opts = opts || {};
    var mine = rec ? rec.steps.filter(function (s) { return s.me; }) : [], rows = [];
    ds.forEach(function (d, i) {
      var s = null;
      if (d && d.ai !== undefined) mine.forEach(function (x) { if (x.v.hand.actions.length === d.ai) s = x; });
      if (!s && mine.length === ds.length) s = mine[i];
      if (!s) return;
      try { rows.push(row(rec, s, d, opts.pending)); } catch (e) { if (typeof console !== 'undefined') console.warn('review row', e); }
    });
    return { rows: rows, takeaway: takeaway(rows), ok: !rows.some(function (r) { return r.verdict === 'mistake' || r.verdict === 'size'; }) };
  }
  function takeaway(rows) {
    var worst = null;
    rows.forEach(function (r) {
      if (r.verdict !== 'mistake' && r.verdict !== 'size') return;
      var c = r.cost === null ? 0.01 : r.cost;
      if (!worst || c > worst.c) worst = { r: r, c: c };
    });
    if (!worst) {
      var cl = null; rows.forEach(function (r) { if (r.verdict === 'close' && !r.same && !cl) cl = r; });
      return 'Well played: your decisions match the correct play.' + (cl ? ' Closest spot: ' + STREET_IN[cl.street] + ', where it is slightly better to ' + low(cl.play) + '.' : '');
    }
    var r = worst.r, gain = r.cost !== null && r.cost >= 0.05 ? ' (worth about ' + bbn(r.cost) + 'bb on average)' : '';
    var rest = r.you.replace(/^(Call all-in|Go all-in|3-bet \(re-raise\)|4-bet|Re-raise|Raise|Call|Bet|Check|Fold)\s*/, '');
    var instead = r.verdict === 'size' ? ' rather than your ' + low(r.you) : ' instead of ' + (/^Limp/.test(r.you) ? 'limping' : (GER[r.did] || r.did) + (rest ? ' ' + rest : ''));
    return 'Biggest lesson: ' + STREET_IN[r.street] + ', ' + low(r.play) + instead + gain + '. ' + firstSentence(r.why);
  }

  P.Review = { build: build, facts: facts, playText: playText, stdTo: stdTo, theory: theory };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
