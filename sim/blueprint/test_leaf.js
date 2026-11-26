/* M1 smoke test: the solver with blueprint leaves (leaf 'bp') next to the check-down ('eq') and heuristic k=4 ('k4') leaves
   on a few synthetic flop and turn spots: build / run time, exploitability of the solve in its own abstraction, the root
   strategy. jsc sim/blueprint/test_leaf.js -- leaf=sim/blueprint/runs/r20.leaf.json [abs=sim/blueprint/data/a50 iters=180] */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll();
load('js/ai/bpabs.js'); load('js/ai/bpleaf.js'); load('sim/blueprint/tables.js');
var BPT = BPTables.load(A.abs || 'sim/blueprint/data/a50', true);
P.BPAbs.data = BPT.data; P.BPLeaf.lookup = function (b) { return b.length === 5 ? P.BPAbs.bucketsOf(b, BPT.data) : BPT.bucketsOf(b); };
P.BPLeaf.register(JSON.parse(read(A.leaf || 'sim/blueprint/runs/r20.leaf.json')));
var C = P.Cards, IT = +(A.iters || 180);
function rangeOf(seed) { var r = new P.RNG(seed), w = new Float32Array(1326); for (var k = 0; k < 1326; k++) w[k] = r.next() < 0.6 ? 0 : 0.2 + 0.8 * r.next(); return w; }
var spots = [['Ks,9h,5d', 300, 1000], ['Ks,9h,5d', 100, 1000], ['7c,8c,Td', 200, 1000], ['Ks,9h,5d,2c', 400, 1000], ['Ah,Qd,4s,4h', 200, 1000]];
var bad = 0;
spots.forEach(function (ps) {
  var board = ps[0].split(',').map(C.parseCard);
  ['eq', 'k4', 'bp'].forEach(function (leaf) {
    var spec = { board: board, pot: ps[1], bets: [0, 0], stacks: [ps[2] - ps[1] / 2, ps[2] - ps[1] / 2], toAct: 0, lastRaise: 0, raises: 0, checked: false,
      ranges: [rangeOf(1), rangeOf(2)], maxHands: 200, resid: 20, bb: 50, leaf: leaf, rng: new P.RNG(1), bpStack: 20 };
    var t0 = Date.now(), s = new P.Solver.Solver(spec), t1 = Date.now(); s.run(IT, 0); var t2 = Date.now();
    var rr = s.rootRangeStrategy(), agg = new Float64Array(rr.A), tw = 0;
    for (var h = 0; h < rr.H.n; h++) { tw += rr.H.w[h]; for (var a = 0; a < rr.A; a++) agg[a] += rr.H.w[h] * rr.st[h * rr.A + a]; }
    var ex = s.exploitability();
    if (!(ex === ex) || (leaf === 'bp' && !s.bpl)) bad++;
    print(ps[0] + ' pot ' + ps[1] + ' ' + leaf + ': build ' + (t1 - t0) + ' ms, run ' + (t2 - t1) + ' ms, expl ' + (100 * ex).toFixed(3) + '% pot, root ' +
      rr.acts.map(function (x, i) { return x.kind + x.to + ':' + (agg[i] / tw).toFixed(3); }).join(' '));
  });
});
print(bad ? 'FAIL ' + bad : 'PASS bp leaves build, run and give finite exploitability');
