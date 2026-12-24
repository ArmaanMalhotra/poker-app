/* v3-sizing: collect real heads-up Elite decision spots (its beliefs, pot, stacks) for sim/bench/diag/menus.js.
   jsc sim/bench/diag/menucap.js -- n=6 depth=20 hands=400 seed=1 per=40 [tiers=EAIBAE] > spots.jsonl
   One JSON line per spot; at most `per` per street and type (first to act / checked to / facing a bet). */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), N = +(A.n || 6), DEPTH = +(A.depth || 20), HANDS = +(A.hands || 400), PER = +(A.per || 40), cnt = {}, seen = {};
P.EliteBench = { iterCap: true, capScale: +(A.caps || 0.35) };
P.EliteDiag = { onSolve: function (s, spec, t) {
  if (t.kind !== 'decide' || spec.board.length < 3 || (A.len && +A.len !== spec.board.length) || spec.lock && spec.lock.fq) return;
  var bl = spec.board.length, face = spec.bets[0] !== spec.bets[1], ty = face ? 'f' : spec.toAct ? 'x' : 'o', k = bl + ty;
  var e = Math.min(spec.stacks[0] + spec.bets[0], spec.stacks[1] + spec.bets[1]), toCall = Math.abs(spec.bets[0] - spec.bets[1]);
  if (spec.stacks[0] === 0 || spec.stacks[1] === 0 || e - Math.max(spec.bets[0], spec.bets[1]) < 0.15 * spec.pot) return; // nothing to size
  var key = spec.board.join() + spec.pot + k; if (seen[key]) return; seen[key] = 1;
  if ((cnt[k] = (cnt[k] || 0) + 1) > PER) return;
  function R(r) { return Array.prototype.map.call(r, function (x) { return Math.round(x * 1000); }); }
  print(JSON.stringify({ ty: k, n: N, depth: DEPTH, board: spec.board, pot: spec.pot, bets: spec.bets, stacks: spec.stacks, toAct: spec.toAct, lastRaise: spec.lastRaise, raises: spec.raises, checked: spec.checked, bb: spec.bb,
    noRaise: !!spec.noRaise, jamMax: spec.jamMax, r0: R(spec.ranges[0]), r1: R(spec.ranges[1]), alt: spec.gadget ? Array.prototype.map.call(spec.gadget.alt, function (x) { return Math.round(x * 10) / 10; }) : null }));
} };
var TL = A.tiers ? A.tiers.split('').map(function (c) { return DX.TM[c]; }) : DX.mixedTiers(N, N <= 4 ? 1 : 2, 0);
var g = DX.makeGame(P, { seed: (+(A.seed || 1)) * 7411 + N * 13 + DEPTH, tiers: TL, depth: DEPTH, scale: 0.35 });
for (var i = 0; i < HANDS; i++) DX.playHand(P, g, DEPTH, null);
