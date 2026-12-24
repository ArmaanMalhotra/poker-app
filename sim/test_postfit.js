/* v3-postflop: the fitted leaf of heads-up pots (solver.js FIT, elite.js fitOn / fitDeep). jsc sim/test_postfit.js */
load('sim/bench/diag/common.js');
var P = DX.loadAll(), S = P.Solver, C = P.Cards, CF = P.Elite.CONFIG, bad = 0;
function ok(c, m) { print((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; }
P.EliteBench = { iterCap: true, capScale: 1 };
// 1. the correction is zero-sum and the two engines agree (turn board: both use every river; on flops js samples run-outs)
var bd = ['8c', '3d', 'Kc', '7h'].map(C.parseCard), R = [0, 1].map(function (p) { var w = new Float32Array(1326); for (var k = 0; k < 1326; k++) w[k] = ((k * (p ? 7919 : 6421) % 101) / 101); return w; }), ev = {};
['js', 'wasm'].forEach(function (e) {
  var s = new S.Solver({ board: bd, pot: 800, bets: [0, 0], stacks: [1000, 1000], toAct: 0, lastRaise: 0, raises: 0, checked: false, ranges: R, maxHands: 150, resid: 20, leaf: 'fit', bb: 50, eng: e, exactRo: true, rng: new P.RNG(3), flopRunouts: 49 });
  s.run(300, 0);
  var v0 = s.val(s.tree.root, 0, s.H[0].w, s.H[1].w), v1 = s.val(s.tree.root, 1, s.H[1].w, s.H[0].w), cm = s.compat(0, s.H[1].w), m = 0;
  for (var h = 0; h < cm.length; h++) m += s.H[0].w[h] * cm[h];
  ev[e] = v0 / m / 800; ok(Math.abs((v0 + v1) / m / 800 - 1) < 0.002, e + ': the two values add up to the pot (' + ((v0 + v1) / m / 800).toFixed(4) + ')');
});
ok(Math.abs(ev.js - ev.wasm) < 0.004, 'js and wasm agree (' + ev.js.toFixed(4) + ' / ' + ev.wasm.toFixed(4) + ')');
// 2. a button open called by the big blind, flop checked to the button: which leaf, and what it does with a big hand
function spot(n, depth, hole, flop) {
  var tiers = []; for (var i = 0; i < n; i++) tiers.push('elite');
  var g = new P.Game({ mode: 'sim', seed: 777, humanSeat: -1, tiers: tiers, trialScale: 1, sb: 25, bb: 50, ante: 0, startStack: depth * 50 });
  g.startHand(); var h = g.state.hand, bbs = (h.btn + 2) % n;
  h.holes[h.btn] = hole.map(C.parseCard); h.holes[bbs] = ['6h', '5h'].map(C.parseCard);
  h.deck = h.deck.slice(); flop.concat(['2h', '4d']).forEach(function (c, q) { h.deck[h.dp + q] = C.parseCard(c); });
  for (i = 0; i < 20 && h.street === 0; i++) g.apply(h.toAct === h.btn ? { type: 'raise', to: 110 } : h.toAct === bbs ? { type: 'call' } : { type: 'fold' });
  g.apply({ type: 'check' });
  var seat = g.toAct(), d = g.decideBot(), L = g.eliteStores[seat].lastSolve, rr = L.sol.rootRangeStrategy(), H = rr.H, a, x, tw = 0, jam = 0;
  for (x = 0; x < H.n; x++) { tw += H.w[x]; for (a = 0; a < rr.A; a++) { var ac = L.sol.tree.root.acts[a]; if (ac.to >= 0.95 * (depth * 50 - 110)) jam += H.w[x] * rr.st[x * rr.A + a]; } }
  var mine = H.map[C.comboIndex ? C.comboIndex(h.holes[seat][0], h.holes[seat][1]) : -1], own = 0;
  if (mine >= 0) for (a = 0; a < rr.A; a++) if (L.sol.tree.root.acts[a].to >= 0.95 * (depth * 50 - 110)) own += rr.st[mine * rr.A + a];
  return { key: Array.prototype.map.call(rr.st, function (v) { return v.toFixed(3); }).join(), jam: jam / tw, own: mine >= 0 ? own : -1, d: d };
}
var a6 = spot(6, 20, ['Ac', 'Ad'], ['Ks', '9s', '3d']);
ok(a6.jam < 0.08, '6-max 20bb Ks9s3d: the button range jams 4x pot ' + (100 * a6.jam).toFixed(1) + '% (< 8%)');
ok(a6.own < 0.2, '  and AA jams ' + (100 * a6.own).toFixed(1) + '% (-100 = not in the list)');
CF.v3Post = false; var o6 = spot(6, 20, ['Ac', 'Ad'], ['Ks', '9s', '3d']); CF.v3Post = true;
print('     (before: range ' + (100 * o6.jam).toFixed(1) + '%, AA ' + (100 * o6.own).toFixed(1) + '%)');
ok(o6.key !== a6.key, 'v3Post changes the 20bb solve');
var b1 = spot(6, 60, ['Ac', 'Ad'], ['Ks', '9s', '3d']); CF.v3Post = false; var b0 = spot(6, 60, ['Ac', 'Ad'], ['Ks', '9s', '3d']); CF.v3Post = true;
ok(b1.key === b0.key, '60bb hands are untouched');
print(bad ? bad + ' FAILURES' : 'all passed');
