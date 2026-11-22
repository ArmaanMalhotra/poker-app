/* Preflop off-tree raise sizes and the pseudo-harmonic mapping, as implemented vs as intended.
   jsc sim/bench/diag/pfmap.js -- ns=5,6,8 depths=20,50,100 hands=200 scale=0.15
   Logs each distinct (hand, raise) that pfStrategyAt mapped, with the raiser's size and the tree size at that node.
   Intended: x = raise increment over the pot before the raise, A = tree raise's increment, B = jam's increment (all pot fractions),
   wR = harmonic(A, B, x). Implemented (elite.js): curBefore uses tk.add, which tokens never carry, so x == 0. Output "PF {...}". */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll();
var NS = (A.ns || '5').split(',').map(Number), DEPTHS = (A.depths || '20').split(',').map(Number), HANDS = +(A.hands || 200), SCALE = +(A.scale || 0.15);
var seen = {};
P.EliteDiag = { onDecision: function () {
  var m = P.EliteDiag.pfmap || []; P.EliteDiag.pfmap = [];
  m.forEach(function (r) {
    var k = r.hand + ':' + r.key + ':' + r.seat; if (seen[k]) return; seen[k] = 1;
    var x = (r.to - r.cur) / r.pot, Aa = r.rTo === null ? null : (r.rTo - r.cur) / r.pot, B = (r.jamTo - r.cur) / r.pot;
    var wFix = Aa === null || Aa >= B ? null : P.Elite.harmonic(Aa, B, x);
    print('PF ' + JSON.stringify({ n: cur.n, depth: cur.depth, key: r.key, t: r.t, toBB: +r.to.toFixed(2), treeToBB: r.rTo, jamBB: +r.jamTo.toFixed(1), xFix: +x.toFixed(3), AFix: Aa === null ? null : +Aa.toFixed(3), BFix: +B.toFixed(3), wImpl: +r.wR.toFixed(3), wFix: wFix === null ? null : +wFix.toFixed(3), tier: cur.g.bots[r.seat] ? cur.g.bots[r.seat].tier : 'h' }));
  });
} };
var cur = null;
NS.forEach(function (n) { DEPTHS.forEach(function (depth) {
  var g = DX.makeGame(P, { seed: 555 + n * 37 + depth, tiers: DX.mixedTiers(n, n <= 4 ? 1 : 2, depth), depth: depth, scale: SCALE });
  cur = { n: n, depth: depth, g: g };
  for (var k = 0; k < HANDS; k++) DX.playHand(P, g, depth, null);
}); });
