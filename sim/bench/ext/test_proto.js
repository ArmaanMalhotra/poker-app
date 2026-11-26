/* Protocol tests for the Slumbot connector (no network). From the poker/ directory:
     jsc sim/bench/ext/test_proto.js
   1. SLUMBOT.parse / legal on scripted action strings (blinds, min-raises, all-ins with and without slashes, errors).
   2. bridge.js mirroring: whole recorded hands replayed through the engine (`end` with replay), checking the engine's
      net for Elite, pots, the board, SB/BB on each street for both client positions, and the information rule
      (Slumbot's cards reach the engine only at a showdown).
   3. Elite decisions through `act`: the incr it returns must be legal for Slumbot (parse(action + incr) has no error),
      and a Slumbot echo different from what was sent is caught. */
globalThis.__BRIDGE_LIB = true;
load('sim/bench/ext/bridge.js');
(function () {
  'use strict';
  var S = SLUMBOT, B = BRIDGE, pass = 0, fail = 0;
  function ok(cond, msg) { if (cond) pass++; else { fail++; print('FAIL: ' + msg); } }
  function eq(a, b, msg) { ok(JSON.stringify(a) === JSON.stringify(b), msg + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')'); }

  /* ---- 1. parser */
  var p = S.parse('');
  eq([p.st, p.pos, p.over, S.legal(p).toCall, S.legal(p).minTo, S.legal(p).maxTo], [0, 1, false, 50, 200, 20000], 'empty: SB to act, call 50, min raise to 200');
  p = S.parse('b200');
  eq([p.pos, S.legal(p).toCall, S.legal(p).minTo], [0, 100, 300], 'b200: BB faces 100 more, min re-raise to 300');
  p = S.parse('b200b300b400');
  eq([p.pos, S.legal(p).minTo, p.lastBetSize], [0, 500, 100], 'min-raise chain');
  p = S.parse('b300b900');
  eq(S.legal(p).minTo, 1500, 'raise increment 600 -> min to 1500');
  p = S.parse('c');
  eq([p.pos, S.legal(p).canCheck, S.legal(p).minTo], [0, true, 200], 'SB limp: BB may check, min raise to 200');
  p = S.parse('ck');
  eq([p.st, p.pos, S.legal(p).minTo, S.legal(p).toCall], [1, 0, 100, 0], 'limp-check: flop, BB first, min bet 100');
  p = S.parse('ck/k');
  eq([p.st, p.pos], [1, 1], 'flop BB checks: SB to act');
  p = S.parse('b200c/kb100');
  eq([p.pos, S.legal(p).toCall, S.legal(p).minTo, S.legal(p).maxTo], [0, 100, 200, 19800], 'flop bet 100: min raise 200, max 19800');
  p = S.parse('b200c/kk/kk/kk');
  eq([p.over, p.fold, p.contrib], [true, undefined, [200, 200]], 'check-down to showdown');
  p = S.parse('b20000c///');
  eq([p.over, p.allin, p.contrib, p.allinStreet], [true, true, [20000, 20000], 0], 'preflop all-in with slashes');
  p = S.parse('b20000c');
  eq([p.over, p.allin], [true, true], 'preflop all-in without slashes');
  p = S.parse('b250c/b500b19750c//');
  eq([p.over, p.allin, p.contrib, p.allinStreet], [true, true, [20000, 20000], 1], 'flop all-in');
  p = S.parse('b250c/b500b19750');
  eq([p.pos, S.legal(p).canRaise, S.legal(p).toCall], [0, false, 19250], 'facing flop all-in: no raise');
  p = S.parse('b300c/b200c/kk/b400b19500c');
  eq([p.over, p.allin, p.allinStreet], [true, true, 3], 'river all-in raise called');
  p = S.parse('b200f');
  eq([p.over, p.fold, p.folder, p.contrib], [true, true, 0, [100, 200]], 'BB folds to a raise (contrib before the uncalled return)');
  ['b150', 'b200b250', 'k', 'b200k', 'ckf', 'b20001', 'b200c/kk/kk/kk/kk', 'x', 'b200c/b', 'b200ck'].forEach(function (a) { ok(!!S.parse(a).error, 'error expected for "' + a + '": ' + JSON.stringify(S.parse(a))); });

  /* ---- 2. whole hands through the bridge */
  eq(B.handle({ cmd: 'init' }).ok, true, 'init');
  var hand = 0;
  function play(cp, hole, board, action, shown, want, msg) {
    hand++;
    var r = B.handle({ cmd: 'end', replay: true, hand: hand, seed: 1000 + hand, client_pos: cp, hole: hole, board: board, action: action, shown: shown, winnings: want });
    if (!r.ok) { ok(false, msg + ': ' + r.error); return r; }
    eq([r.net, r.match], [want, true], msg);
    var g = B.game(), h = g.state.hand;
    eq(h.board.map(Poker.Cards.cardStr), board, msg + ': engine board');
    var p2 = S.parse(action), pot = p2.contrib[0] + p2.contrib[1];
    if (!p2.fold) eq(r.enginePot, pot, msg + ': pot');
    // information rule: on a fold the engine never holds Slumbot's real cards, at a showdown it does
    var real = shown ? shown.map(Poker.Cards.parseCard) : null, held = h.holes[1];
    if (p2.fold && real) ok(held.indexOf(real[0]) < 0 && held.indexOf(real[1]) < 0, msg + ': Slumbot cards must not enter the engine on a fold');
    if (!p2.fold) eq(held, real, msg + ': shown cards at showdown');
    var v = g.seatView(0, true).hand.holes;
    eq(v[1], p2.fold ? null : real, msg + ': what Elite sees of Slumbot after the hand');
    eq(g.seatView(0).hand.holes[0], hole.map(Poker.Cards.parseCard), msg + ': Elite holds its own cards');
    return r;
  }
  var AA = ['Ah', 'Ad'], X72 = ['7c', '2d'], BD = ['Ks', '8h', '4d', '3c', '2h'];
  play(0, ['4s', '4c'], [], 'f', ['9d', '2h'], 50, 'Slumbot SB folds preflop');
  play(1, ['4s', '4c'], [], 'f', ['9d', '2h'], -50, 'Elite SB folds preflop');
  play(0, ['4s', '4c'], [], 'cb300f', ['9d', '2h'], 100, 'SB limps, BB raises, SB folds (Elite BB)');
  play(1, ['4s', '4c'], [], 'cb300f', ['9d', '2h'], -100, 'Elite SB limps, folds to a raise');
  play(1, AA, BD, 'b200c/kk/kk/kk', X72, 200, 'check-down, Elite SB wins');
  play(0, X72, BD, 'b200c/kk/kk/kk', AA, -200, 'check-down, Elite BB loses');
  play(1, AA, BD, 'b20000c///', X72, 20000, 'preflop all-in with slashes, Elite SB jams and wins');
  play(0, X72, BD, 'b20000c', AA, -20000, 'preflop all-in without slashes, Elite BB calls and loses');
  play(1, AA, BD, 'b200b300b400b500c/kb100b200b300c/kk/b100c', X72, 900, 'min-raise wars preflop and flop, SB/BB order each street');
  play(0, AA, BD, 'b250c/b500b19750c//', X72, 20000, 'flop all-in, Elite BB bets first and calls the jam');
  play(0, X72, BD, 'b250c/b500b19750c', AA, -20000, 'flop all-in, no trailing slashes');
  play(0, ['9c', '9d'], ['As', 'Ks', 'Qs', 'Js', 'Ts'], 'ck/kk/kk/kk', ['8c', '8d'], 0, 'limp, check around, board plays (split)');
  play(1, ['2c', '3c'], ['As', 'Ah', 'Kd', '4c', '9h'], 'b200c/kk/kk/b500f', ['Kc', 'Kh'], -200, 'river fold; board takes the placeholder cards (re-picked)');
  play(1, AA, BD, 'b300c/b200c/kk/b400b19500c', X72, 20000, 'river all-in raise called');
  play(0, ['Qc', 'Jc'], ['Tc', '9c', '2s', '5d'], 'b300c/kb600c/kb1500f', ['Kd', 'Kh'], -900, 'turn fold by Elite BB facing a bet');
  play(1, ['Qc', 'Jc'], ['Tc', '9c', '2s'], 'b300c/b300b900f', ['Kd', 'Kh'], 600, 'flop check-raise fold (Slumbot BB folds)');
  // errors are caught
  hand++;
  var r = B.handle({ cmd: 'end', replay: true, hand: hand, seed: 7, client_pos: 1, hole: AA, board: ['Ah', '8h', '4d'], action: 'b200c/kk', winnings: 0 });
  ok(!r.ok, 'board card equal to a hole card / unfinished line is rejected');
  hand++;
  r = B.handle({ cmd: 'end', replay: true, hand: hand, seed: 7, client_pos: 1, hole: AA, board: BD, action: 'b200c/kk/kk/kk', winnings: 200 });
  ok(!r.ok && /showdown without shown/.test(r.error), 'showdown without Slumbot cards is rejected');
  play(1, AA, BD, 'b200c/kk/kk/kk', X72, 200, 'bridge recovers after errors');

  /* ---- 3. Elite decisions */
  function legalIncr(action, cp, hole, board, msg) {
    hand++;
    var r = B.handle({ cmd: 'act', replay: true, hand: hand, seed: 50 + hand, client_pos: cp, hole: hole, board: board, action: action });
    if (!r.ok) { ok(false, msg + ': ' + r.error); return null; }
    var p2 = S.parse(action + r.incr);
    ok(!p2.error, msg + ': incr ' + r.incr + ' legal (' + (p2.error || 'ok') + ') path ' + r.dec.path + (r.dec.map ? ' map ' + r.dec.map : ''));
    return r;
  }
  legalIncr('', 1, ['Ks', 'Qs'], [], 'Elite SB first in');
  legalIncr('b300', 0, ['9h', '9d'], [], 'Elite BB vs open');
  legalIncr('b20000', 0, ['Ac', 'Kc'], [], 'Elite BB vs preflop jam');
  legalIncr('b250b20000', 1, ['Ac', 'Ks'], [], 'Elite SB vs 3-bet jam');
  var rr = legalIncr('b250c/', 0, ['Td', '9d'], ['8d', '7c', '2h'], 'Elite BB first to act on the flop');
  if (rr) { // Slumbot echoing something other than what Elite sent is an error
    var echoBad = rr.incr === 'k' ? 'b100' : 'k';
    var r2 = B.handle({ cmd: 'act', hand: hand, seed: 50 + hand, client_pos: 0, hole: ['Td', '9d'], board: ['8d', '7c', '2h'], action: 'b250c/' + echoBad + 'b' + (echoBad === 'k' ? 100 : 300) });
    ok(!r2.ok && /echoed/.test(r2.error), 'echo mismatch detected: ' + JSON.stringify(r2.error));
  }
  legalIncr('b250c/b500b19750', 0, ['Ah', 'Ad'], ['Ks', '8h', '4d'], 'Elite BB vs flop jam');
  // a full hand driven through act/end the way slumbot.py does it (Slumbot here = always call/check)
  hand++;
  var cp = 1, hole = ['Jh', 'Td'], fullBoard = ['9s', '8c', '2d', 'Kh', '3s'], act = '', guard = 0, res;
  while (guard++ < 20) {
    var ps = S.parse(act), bl = ps.over ? 5 : S.boardLen(ps.st);
    if (ps.over) { res = B.handle({ cmd: 'end', hand: hand, seed: 999, client_pos: cp, hole: hole, board: fullBoard.slice(0, ps.fold ? S.boardLen(ps.st) : 5), action: act, shown: ps.fold ? null : ['4h', '4c'], winnings: undefined }); break; }
    if (ps.pos === cp) {
      var rq = B.handle({ cmd: 'act', hand: hand, seed: 999, client_pos: cp, hole: hole, board: fullBoard.slice(0, bl), action: act });
      if (!rq.ok) { ok(false, 'driven hand: ' + rq.error); break; }
      act += rq.incr;
    } else {
      var Lg = S.legal(ps); act += Lg.toCall > 0 ? 'c' : 'k';
    }
    var p3 = S.parse(act);
    if (!p3.over && p3.st > ps.st && act[act.length - 1] !== '/') act += '/';
  }
  ok(res && res.ok, 'driven hand finished: ' + act + ' ' + JSON.stringify(res && (res.error || res.net)));
  print('slumbot protocol tests: ' + pass + ' passed, ' + fail + ' failed');
  if (fail) throw new Error(fail + ' failures');
})();
