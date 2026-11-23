/* Stage 2.2: value of extra sizes for Elite's OWN root options. jsc sim/bench/diag/ownsizes.js -- n=5 depth=50 hands=400 spots=6 seed=1 streets=1,2,3
   Real Elite decision spots (heads-up, Elite's beliefs). Candidates, both with the shipped leaves (CONFIG.search.leaf) and the decision caps:
     base : the standard tree                      ext : the root also has OWN (probe / donk 0.25p, overbets 1.25p / 2p, raises 2.5x / 4x)
     ext_t: ext at the wall time of base (fewer iterations; extra root actions cost time)
   Each candidate's ROOT strategy for the hero (= Elite, the player to act) is locked into a reference game that contains every size
   (turn: + river betting over all rivers; flop: + turn and river betting on sampled cards; river: the river tree itself, exact), the
   rest is re-solved (refit iterations); G = hero's guaranteed value (pot - opponent best response). gainPct = G(cand) - G(base), % pot.
   Also: how often the hero uses the extra sizes. "OS {...}" lines. */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), S = P.Solver, SR = P.Elite.CONFIG.search;
var N = +(A.n || 5), DEPTH = +(A.depth || 50), HANDS = +(A.hands || 400), SPOTS = +(A.spots || 6), MH = +(A.mh || 120), REFIT = +(A.refit || 250);
var TN = +(A.tn || 5), RN = +(A.rn || 5), STREETS = (A.streets || '1,2,3').split(',').map(Number), LATER = { bet: [0.5, 1.0], raise: [3.0] };
var OWN = { 1: { bet: [0.25, 0.33, 0.75, 1.25], raise: [2.5, 3.0] }, 2: { bet: [0.25, 0.5, 1.0, 1.25, 2.0], raise: [2.5, 3.0, 4.0] }, 3: { bet: [0.25, 0.33, 0.75, 1.25, 2.0], raise: [2.5, 3.0, 4.0] } };
if (A.own) OWN = JSON.parse(A.own);
var caps = SR.iterCap.decide, spots = { 1: [], 2: [], 3: [] }, seen = {};
P.EliteDiag = { onSolve: function (s, spec, t) {
  if (t.kind !== 'decide' && t.kind !== 'decide-forced') return;
  var st = s.tree.street; if (STREETS.indexOf(st) < 0 || spots[st].length >= SPOTS) return;
  if (Math.min(spec.stacks[0], spec.stacks[1]) < 0.5 * spec.pot) return;
  var key = spec.board.join(',') + '|' + spec.pot + '|' + spec.bets.join(','); if (seen[key]) return; seen[key] = 1;
  var sp = {}; for (var k in spec) sp[k] = spec[k];
  sp.ranges = [Float32Array.from(spec.ranges[0]), Float32Array.from(spec.ranges[1])]; sp.lock = null; sp.must = null; sp.gadget = null; sp.rootSizes = null;
  spots[st].push(sp);
} };
var g = DX.makeGame(P, { seed: (+(A.seed || 1)) * 6007 + N * 11 + DEPTH, tiers: DX.mixedTiers(N, N <= 4 ? 1 : 2, +(A.rot || 0)), depth: DEPTH, scale: 0.35 });
for (var hn = 0; hn < HANDS && STREETS.some(function (s) { return spots[s].length < SPOTS; }); hn++) DX.playHand(P, g, DEPTH, null);
P.EliteDiag = null;
function mk(spec, o) { var sp = {}, k; for (k in spec) sp[k] = spec[k]; for (k in o) sp[k] = o[k]; sp.maxHands = MH; sp.resid = Math.round(MH / 10); sp.rng = new P.RNG(1); sp.msBudget = 0; return new S.Solver(sp); }
function refOpts(street) {
  var o = street === 3 ? { leaf: 'eq' } : street === 2 ? { depth: 1, leaf: 'eq', sizesBy: { 3: LATER } } : { depth: 2, leaf: 'eq', chanceN: { 2: TN, 3: RN }, sizesBy: { 2: LATER, 3: LATER } };
  o.rootSizes = OWN[street]; return o;
}
function mass(s) { var cm = s.compat(0, s.H[1].w), m = 0; for (var h = 0; h < s.H[0].n; h++) m += s.H[0].w[h] * cm[h]; return m; }
function guaranteed(s, hero) { var o = 1 - hero, b = s.br(s.tree.root, o, s.H[hero].w), v = 0; for (var h = 0; h < s.H[o].n; h++) v += s.H[o].w[h] * b[h]; var pot = s.potCommon + s.spec.bets[0] + s.spec.bets[1]; return (pot * mass(s) - v) / mass(s); }
/* lock the hero's root strategy of cand onto ref's root by action (kind, to); ref actions cand does not have get 0 */
function lockRoot(cand, ref) {
  var a = cand.tree.root, b = ref.tree.root, st = cand.strategy(a, true), A1 = a.acts.length, A2 = b.acts.length, n = cand.H[a.p].n, f = new Float64Array(n * A2), map = [];
  for (var x = 0; x < A1; x++) { var m = -1; for (var y = 0; y < A2; y++) if (b.acts[y].kind === a.acts[x].kind && b.acts[y].to === a.acts[x].to) m = y; if (m < 0) throw new Error('reference lacks ' + JSON.stringify(a.acts[x])); map.push(m); }
  for (var h = 0; h < n; h++) for (x = 0; x < A1; x++) f[h * A2 + map[x]] += st[h * A1 + x];
  b.fixed = f;
}
[1, 2, 3].forEach(function (street) {
  spots[street].forEach(function (spec, si) {
    var t0 = Date.now(), hero = spec.toAct, bb = spec.bb || 50, cap = caps[street], P0 = spec.pot, r = { street: street, depth: DEPTH, spot: si, potBB: +(P0 / bb).toFixed(1), facing: spec.bets[0] !== spec.bets[1] };
    function run(o, iters, ms) { var s = mk(spec, o); var t1 = Date.now(); s.run(iters, ms); s.wall = Date.now() - t1; return s; }
    var base = run({ leaf: SR.leaf }, cap, 0), ext = run({ leaf: SR.leaf, rootSizes: OWN[street] }, cap, 0), extT = run({ leaf: SR.leaf, rootSizes: OWN[street] }, 100000, Math.max(5, base.wall));
    var ro = refOpts(street), G = {};
    [['base', base], ['ext', ext], ['ext_t', extT]].forEach(function (c) { var z = mk(spec, ro); lockRoot(c[1], z); z.run(REFIT, 0); G[c[0]] = guaranteed(z, hero); });
    var free = mk(spec, ro); free.run(REFIT, 0); var Gf = guaranteed(free, hero);
    // how much of the hero's range the extra sizes get (ext candidate)
    var R0 = ext.tree.root, st = ext.strategy(R0, true), stdTos = S.buildTree(Object.assign({}, spec, { rootSizes: null, extraTo: null, leaf: 'eq' })).root.acts.map(function (x) { return x.kind + x.to; }), use = 0, w = 0;
    for (var h = 0; h < ext.H[hero].n; h++) { for (var a = 0; a < R0.acts.length; a++) if (stdTos.indexOf(R0.acts[a].kind + R0.acts[a].to) < 0) use += ext.H[hero].w[h] * st[h * R0.acts.length + a]; w += ext.H[hero].w[h]; }
    r.extActs = R0.acts.length; r.baseActs = base.tree.root.acts.length; r.extUse = +(use / w).toFixed(3);
    r.base = { it: base.t, ms: base.wall }; r.ext = { it: ext.t, ms: ext.wall, gainPct: +(100 * (G.ext - G.base) / P0).toFixed(3), gainBB: +((G.ext - G.base) / bb).toFixed(4) };
    r.ext_t = { it: extT.t, ms: extT.wall, gainPct: +(100 * (G.ext_t - G.base) / P0).toFixed(3), gainBB: +((G.ext_t - G.base) / bb).toFixed(4) };
    r.freeGainPct = +(100 * (Gf - G.base) / P0).toFixed(3); r.secs = Math.round((Date.now() - t0) / 1000);
    print('OS ' + JSON.stringify(r));
  });
});
print('DONE');
