/* Targeted engine scenarios for rules.md (jsc sim/bench/rules/targeted.js). Prints the engine's legal set at the
   interesting decision; check_pokerkit.py's targeted() replays the same lines in PokerKit. */
['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/engine.js'].forEach(function (f) { load(f); });
var En = Poker.Engine;
function table(stacks, sb, bb, ante) {
  var names = stacks.map(function (_, i) { return 'p' + i; });
  var st = En.newGame(names, -1, 7, { n: stacks.length, sb: sb, bb: bb, ante: ante || 0 });
  stacks.forEach(function (s, i) { st.seats[i].stack = s; });
  // force button on the last seat: seat0 SB, seat1 BB
  st.btnPos = stacks.length - 1; st.sbPos = stacks.length - 1; st.bbPos = 0; // next hand: btn=last, sb=0, bb=1
  En.startHand(st); return st;
}
function L(st) { var l = En.legal(st); return 'seat ' + l.seat + ' toCall ' + l.toCall + ' canRaise ' + l.canRaise + ' minTo ' + l.minTo; }
// 1. cumulative short all-ins: 6 seats (0 SB,1 BB,2 UTG,3 X=150,4 Y,5 Z=190), bb 20
var st = table([1000, 1000, 1000, 150, 1000, 190], 10, 20);
En.act(st, { type: 'raise', to: 100 }); En.act(st, { type: 'raise', to: 150 }); En.act(st, { type: 'call' });
En.act(st, { type: 'raise', to: 190 }); En.act(st, { type: 'fold' }); En.act(st, { type: 'fold' }); En.act(st, { type: 'call' });
print('cumulative-short: Y (called 150, now faces +40 only):', L(st));
// 2. preflop short all-in over the BB: 4 seats (0 SB,1 BB,2 UTG,3 BTN=30), bb 20
st = table([1000, 1000, 1000, 30], 10, 20);
En.act(st, { type: 'call' }); En.act(st, { type: 'raise', to: 30 }); En.act(st, { type: 'call' }); En.act(st, { type: 'call' });
print('preflop-short-over-BB: UTG (limped, faces +10):', L(st));
// 3. BB ante dead money with a short all-in: 3 seats (0 SB, 1 BB, 2 BTN=30), 25/50 + 50 BB ante; BTN all-in 30, SB folds, BB checks... (BB must call nothing more)
st = table([1000, 1000, 30], 25, 50, 50);
En.act(st, { type: 'call' }); En.act(st, { type: 'fold' });
while (!st.hand.done) En.act(st, { type: 'call' });
print('ante-layering: holes', JSON.stringify(st.hand.holes), 'board', JSON.stringify(st.hand.board), 'pots', JSON.stringify(st.hand.result.pots), 'stacks', JSON.stringify(st.seats.map(function (s) { return s.stack; })));
