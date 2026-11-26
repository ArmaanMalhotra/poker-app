/* Slumbot action-string protocol (shared by bridge.js and test_proto.js; no game modules needed).
   Format (https://slumbot.com/sample_api.py, MIT): HU NLHE, blinds 50/100, 20,000-chip stacks reset every hand.
   'k' check, 'c' call, 'f' fold, 'bN' bet/raise to N = chips put in by the bettor on THAT street (preflop includes the
   blind). Streets are separated by '/'; after an all-in call the remaining streets may appear as empty ('b20000c///').
   pos 0 = big blind (acts second preflop, first postflop), pos 1 = small blind / button.

   parse(action) is a port of the sample's ParseAction: returns
     { tokens: [{ st, pos, t: 'k'|'c'|'f'|'b', to (street total after the action, for b and c), add (chips added) }],
       st, pos (next to act, -1 = hand over), streetTo, totalTo, lastBetSize, lastBettor, over, allin, fold,
       contrib: [chips pos0 put in, chips pos1 put in] }
   or { error }. Contributions are tracked so the final pot / net can be checked. */
var SLUMBOT = (function () {
  'use strict';
  var SB = 50, BB = 100, STACK = 20000, NST = 4;

  function parse(action) {
    var st = 0, streetTo = BB, totalTo = BB, lastBetSize = BB - SB, lastBettor = 0, pos = 1, i = 0, sz = action.length;
    var ends = false, toks = [], street = [BB, SB], contrib = [BB, SB]; // street / contrib by pos: pos0 = BB, pos1 = SB
    function done(extra) {
      var o = { tokens: toks, st: st, pos: pos, streetTo: streetTo, totalTo: totalTo, lastBetSize: lastBetSize, lastBettor: lastBettor, contrib: contrib.slice(), street: street.slice() };
      for (var k in extra || {}) o[k] = extra[k];
      o.over = pos === -1;
      return o;
    }
    function nextStreet() { street = [0, 0]; }
    while (i < sz) {
      if (st >= NST) return { error: 'Unexpected error' };
      var c = action[i++];
      if (c === 'k') {
        if (lastBetSize > 0) return { error: 'Illegal check' };
        toks.push({ st: st, pos: pos, t: 'k', to: street[pos], add: 0 });
        if (ends) {
          if (st < NST - 1 && i < sz) { if (action[i] !== '/') return { error: 'Missing slash' }; i++; }
          if (st === NST - 1) pos = -1; else { pos = 0; st++; nextStreet(); }
          streetTo = 0; ends = false;
        } else { pos = (pos + 1) % 2; ends = true; }
      } else if (c === 'c') {
        if (lastBetSize === 0) return { error: 'Illegal call' };
        var add = streetTo - street[pos];
        street[pos] += add; contrib[pos] += add;
        toks.push({ st: st, pos: pos, t: 'c', to: street[pos], add: add });
        if (totalTo === STACK) { // call of an all-in: optional slashes closing every street before the river
          if (i !== sz) {
            for (var s1 = st; s1 < NST - 1; s1++) {
              if (i === sz) return { error: 'Missing slash (end of string)' };
              if (action[i++] !== '/') return { error: 'Missing slash' };
            }
          }
          if (i !== sz) return { error: 'Extra characters at end of action' };
          var allSt = st;
          st = NST - 1; pos = -1; lastBetSize = 0;
          return done({ allin: true, allinStreet: allSt });
        }
        if (ends) {
          if (st < NST - 1 && i < sz) { if (action[i] !== '/') return { error: 'Missing slash' }; i++; }
          if (st === NST - 1) pos = -1; else { pos = 0; st++; nextStreet(); }
          streetTo = 0; ends = false;
        } else { pos = (pos + 1) % 2; ends = true; } // (only the SB limp preflop)
        lastBetSize = 0; lastBettor = -1;
      } else if (c === 'f') {
        if (lastBetSize === 0) return { error: 'Illegal fold' };
        if (i !== sz) return { error: 'Extra characters at end of action' };
        toks.push({ st: st, pos: pos, t: 'f', to: street[pos], add: 0 });
        var folder = pos;
        pos = -1;
        return done({ fold: true, folder: folder });
      } else if (c === 'b') {
        var j = i;
        while (i < sz && action[i] >= '0' && action[i] <= '9') i++;
        if (i === j) return { error: 'Missing bet size' };
        var to = parseInt(action.slice(j, i), 10), inc = to - streetTo, remaining = STACK - totalTo;
        var minInc = lastBetSize > 0 ? Math.max(lastBetSize, BB) : BB;
        if (minInc > remaining) minInc = remaining;
        if (inc < minInc) return { error: 'Bet too small' };
        if (inc > remaining) return { error: 'Bet too big' };
        var addB = to - street[pos];
        street[pos] = to; contrib[pos] += addB;
        toks.push({ st: st, pos: pos, t: 'b', to: to, add: addB, allIn: totalTo + inc === STACK });
        lastBetSize = inc; streetTo = to; totalTo += inc; lastBettor = pos;
        pos = (pos + 1) % 2; ends = true;
      } else return { error: 'Unexpected character in action' };
    }
    return done();
  }

  /* legal actions for the player to act after `action` (parse result p): { canCheck, toCall, minTo, maxTo, canRaise } */
  function legal(p) {
    if (p.error || p.over) return null;
    var streetTo = p.streetTo, remaining = STACK - p.totalTo, mine = p.street[p.pos];
    var minInc = p.lastBetSize > 0 ? Math.max(p.lastBetSize, BB) : BB;
    if (minInc > remaining) minInc = remaining;
    return { canCheck: p.lastBetSize === 0, toCall: streetTo - mine, minTo: streetTo + minInc, maxTo: streetTo + remaining, canRaise: remaining > 0, streetTo: streetTo, mine: mine };
  }

  /* number of board cards visible once the action string is in this state */
  function boardLen(st) { return st === 0 ? 0 : st === 1 ? 3 : st === 2 ? 4 : 5; }

  return { SB: SB, BB: BB, STACK: STACK, parse: parse, legal: legal, boardLen: boardLen };
})();
