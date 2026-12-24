/* Suit-twin lists in 3-way pots: EV loss of the acting player's strategy, scored in a solve that holds every hand.
   jsc sim/bench/diag/twin3.js -- seed=1 [n=6] [depth=20] [spots=4] [combos=8] [secs=100]   (research/v3/twin.md)
   Both lists are cut from the same real spot; the bot's own hand is always forced in, as in play. Prints one T3 line per spot. */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), N = +(A.n || 6), DEPTH = +(A.depth || 20), WANT = +(A.spots || 4), NC = +(A.combos || 8), SECS = +(A.secs || 100);
var specs = [], busy = false, S = P.Solver, r = new P.RNG(+(A.seed || 1) * 7 + 3), last = '';
P.EliteDiag = { onSolve3: function (s, spec) {
  if (busy || !s.tree.cur || spec.ranges.length !== 3 || s.tree.street === 3 || specs.length >= WANT) return;
  if (!(spec.must || []).some(function (m) { return m >= 0; })) return;
  var key = spec.board.join() + (spec.path || []).length; if (key === last) return; last = key;
  var c = {}; for (var k in spec) c[k] = spec[k]; c.ranges = spec.ranges.map(function (x) { return new Float32Array(x); }); c.board = spec.board.slice(); c.rng = null; c.msBudget = 0; c.cancel = null; c.it = s.t; c.nw = !!s.nway; specs.push(c);
} };
var g = DX.makeGame(P, { seed: +(A.seed || 1) * 911 + 5, tiers: DX.mixedTiers(N, 3, 0), depth: DEPTH, scale: 0.5 }); g.eliteBench = { iterCap: true };
for (var hn = 0; hn < 400 && specs.length < WANT; hn++) DX.playHand(P, g, DEPTH, null);
busy = true; var t0 = Date.now();
function mk(c, o) { var q = {}; for (var k in c) q[k] = c[k]; for (k in o) q[k] = o[k]; q.rng = new P.RNG(o.rs || 5); var s = c.nw ? new S.SolverN(q) : new S.Solver3(q); s.run(o.iters); return s; }
specs.forEach(function (c) {
  if (Date.now() - t0 > SECS * 1000) return;
  var ref = mk(c, { twin: false, maxHands: 1326, resid: 0, must: [-1, -1, -1], iters: 100, rs: 99 }), me = ref.tree.cur.p, ev = S.Solver3.prototype.curActionEVs.call(ref), H = ref.H[me], pot = ref.pot(), i, tot = 0;
  for (i = 0; i < H.n; i++) tot += H.w[i];
  var L = [0, 0];
  for (var z = 0; z < NC; z++) {
    var u = (z + r.next()) / NC * tot; for (i = 0; i < H.n - 1 && (u -= H.w[i]) > 0; i++); var k = H.combo[i], must = [-1, -1, -1]; must[me] = k;
    var best = Math.max.apply(null, ev.map(function (e) { return e[i]; }));
    [false, true].forEach(function (tw, j) { var p = mk(c, { twin: tw, must: must, iters: c.it, rs: 5 + z }).curProbs(k), v = 0; p.forEach(function (x, a) { v += x * ev[a][i]; }); L[j] += 100 * (best - v) / pot / NC; });
  }
  print('T3 ' + JSON.stringify({ seed: +(A.seed || 1), street: ref.tree.street, nway: c.nw, facing: (c.path || []).length, n: H.n, it: c.it, off: +L[0].toFixed(3), on: +L[1].toFixed(3), d: +(L[1] - L[0]).toFixed(3), s: Math.round((Date.now() - t0) / 1000) }));
});
