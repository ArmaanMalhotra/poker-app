/* v3-compute: solver cost (ms per iteration) by street, leaf and hands per side, on wide ranges.
   jsc sim/bench/diag/hand_cost.js -- [bb=20] */
load('sim/bench/diag/common.js');
var P = DX.loadAll(), S = P.Solver, B = +(DX.args.bb || 20), C = P.Cards;
function rng(p) { var w = new Float32Array(1326); for (var k = 0; k < 1326; k++) w[k] = P.Ranges.classPercentile[C.classOf(C.COMBO_A[k], C.COMBO_B[k])] < p ? 1 : 0.015; return w; }
var BD = { 1: [3, 18, 44], 2: [3, 18, 44, 25], 3: [3, 18, 44, 25, 9] };
[[1, 'eq'], [1, 'k4'], [2, 'k4'], [3, 'k4']].forEach(function (x) { [300, 450, 600, 900, 1326].forEach(function (mh) {
  function mk() { return new S.Solver({ board: BD[x[0]], pot: 250, bets: [0, 0], stacks: [B * 50 - 125, B * 50 - 125], toAct: 0, lastRaise: 50, raises: 0, checked: false, ranges: [rng(0.4), rng(0.25)], must: [-1, -1],
    maxHands: mh, resid: mh >= 1326 ? 0 : 30, flopRunouts: 49, bb: 50, leaf: x[1], rng: new P.RNG(5) }); }
  mk().run(3, 0); var t0 = Date.now(), s = mk(), b = Date.now() - t0; t0 = Date.now(); var n = 0; while (Date.now() - t0 < 700) { s.run(5, 0); n += 5; }
  print('street ' + x[0] + ' ' + x[1] + ' hands ' + mh + ' ms/it ' + ((Date.now() - t0) / n).toFixed(2) + ' build ' + b);
}); });
