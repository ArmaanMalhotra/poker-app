/* Does Elite's belief about the opponent contain the opponent's real hand? jsc sim/bench/diag/beliefs.js -- n=5 depth=20 hands=300 scale=0.35
   At every Elite decision solve (heads-up postflop): the opponent's actual combo -> is it among the solve's hands (maxHands cap)?
   its belief weight relative to the range max, and the share of the belief's mass above the floor level that the true hand's
   weight is at least (a calibration-style percentile: uniform in [0,1] if beliefs were calibrated).
   Also simulates the intended preAct rule (pruned combos keep their weight) offline: not possible without changing elite.js, so we
   report how much of the opponent's prior mass was outside each observation solve (= zeroed by preAct's lik = 0 default). "BL {...}" lines. */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), C = P.Cards;
var N = +(A.n || 5), DEPTH = +(A.depth || 20), HANDS = +(A.hands || 300), SCALE = +(A.scale || 0.35);
var game = null, busy = false;
function oopIp(h, two) { var N = h.p.length, a = two[0], b = two[1], da = (a - h.btn + N - 1) % N, db = (b - h.btn + N - 1) % N; return da < db ? [a, b] : [b, a]; }
P.EliteDiag = { onSolve: function (s, spec, t) {
  var h = game.state.hand, two = []; for (var i = 0; i < h.p.length; i++) if (h.p[i].inHand && !h.p[i].folded) two.push(i);
  if (two.length !== 2) return;
  var oi = oopIp(h, two), me = spec.toAct, actor = oi[me];
  // decision solve: opponent = the other player; observation solve: "me" = the observed actor, check the actor's own range
  var tgt = t.kind === 'decide' ? 1 - me : me, seat = oi[tgt], hole = h.holes[seat], combo = C.comboIndex(hole[0], hole[1]);
  var w = spec.ranges[tgt], mx = 0, k, dead = {}; spec.board.forEach(function (c) { dead[c] = 1; });
  for (k = 0; k < 1326; k++) if (w[k] > mx) mx = w[k];
  var wt = w[combo] / mx, below = 0, tot = 0;
  for (k = 0; k < 1326; k++) { if (dead[C.COMBO_A[k]] || dead[C.COMBO_B[k]]) continue; tot += w[k]; if (w[k] < w[combo]) below += w[k]; else if (w[k] === w[combo]) below += w[k] / 2; }
  if (t.kind === 'decide-forced') return; // same opponent list as the unforced decision solve just logged
  var inH = s.H[tgt].pos[combo] >= 0, inMap = s.H[tgt].map ? s.H[tgt].map[combo] >= 0 : inH;
  print('BL ' + JSON.stringify({ kind: t.kind, street: s.tree.street, inSolve: inH, inMap: inMap, nRep: s.H[tgt].nRep || 0, wRel: +wt.toFixed(4), pct: +(below / tot).toFixed(4), floorish: wt < 0.03,
    tier: game.bots[seat].tier, nH: s.H[tgt].n }));
} };
var tiers = DX.mixedTiers(N, N <= 4 ? 1 : 2, +(A.rot || 0));
game = DX.makeGame(P, { seed: (+(A.seed || 1)) * 313 + N * 3 + DEPTH, tiers: tiers, depth: DEPTH, scale: SCALE });
for (var k2 = 0; k2 < HANDS; k2++) DX.playHand(P, game, DEPTH, null);
print('DONE');
