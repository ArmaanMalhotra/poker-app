/* Stage 2.2: depth-limited leaves vs a deeper reference game.
   jsc sim/bench/diag/leafref.js -- n=5 depth=20 hands=300 spots=8 seed=1 mh=120 refit=300 tn=5 rn=5
   Collects real Elite decision spots (flop + turn, heads-up, Elite's beliefs at the time) from mixed-table play, then for each spot
   the hero (the player to act = Elite) gets its whole current-street strategy from a candidate solve:
     eq_cap  old leaf (check-down equity), CONFIG.iterCap iterations           (the shipped Stage 1 Elite)
     k4_cap  k4 continuation leaves, same iterations
     k4_t    k4 leaves, same wall time as eq_cap (fewer iterations)
     dl_t    depth-limited one street deeper (turn: + river betting on `rn` sampled rivers; flop: + turn betting on `tn`
             sampled turns, k4 leaves at the turn end), same wall time as k4_cap
     eq_conv / k4_conv  600 iterations (convergence removed)
   and is scored in a REFERENCE game one street deeper than any candidate, not the same abstraction:
     turn spots: turn + river betting, all 44-46 rivers exact;  flop spots: flop + turn + river betting, `tn` x `rn` sampled cards.
     (later streets: bet 0.5 / 1.0 pot + all-in, raise 3x; check-down only at the river)
   Metrics per candidate (bb and % of the root pot, hero's view):
     G loss  = G(free reference) - G(candidate): G = hero's guaranteed value, pot - opponent's best response, after the reference is
               re-solved (refit iterations) with the hero's current-street nodes locked to the candidate strategy (hero plays the later
               streets of the reference optimally, as the real bot re-solves there)  -> exploitability cost of the street strategy.
     EV loss = EV(free) - EV(candidate) against the reference opponent's equilibrium strategy (hero best-responds on later streets).
   Output: "LR {...}" lines. */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), S = P.Solver;
// M1: bp=<leafgen json> [bpabs=<abstraction dir>] adds candidate bp_cap (blueprint continuation leaves, same iterations)
if (A.bp) {
  load('js/ai/bpabs.js'); load('js/ai/bpleaf.js'); load('sim/blueprint/tables.js');
  var BPT = BPTables.load(A.bpabs || 'sim/blueprint/data/a50', true);
  P.BPAbs.data = BPT.data; P.BPLeaf.lookup = function (b) { return b.length === 5 ? P.BPAbs.bucketsOf(b, BPT.data) : BPT.bucketsOf(b); };
  P.BPLeaf.register(JSON.parse(read(A.bp)));
}
var N = +(A.n || 5), DEPTH = +(A.depth || 20), HANDS = +(A.hands || 300), SPOTS = +(A.spots || 8), MH = +(A.mh || 120), REFIT = +(A.refit || 300);
var TN = +(A.tn || 5), RN = +(A.rn || 5), SCALE = +(A.scale || 0.35), STREETS = (A.streets || '1,2').split(',').map(Number), CAND = (A.cand || 'eq_cap,k4_cap,k4_t,dl_t').split(',');
var CAPS = P.Elite.CONFIG.iterCap.decide, LATER = { bet: [0.5, 1.0], raise: [3.0] };
var spots = { 1: [], 2: [] }, busy = false, seenKey = {};
P.EliteDiag = { onSolve: function (s, spec, t) {
  if (busy || (t.kind !== 'decide' && t.kind !== 'decide-forced')) return;
  var st = s.tree.street; if (STREETS.indexOf(st) < 0 || spots[st].length >= SPOTS) return;
  if (Math.min(spec.stacks[0], spec.stacks[1]) < 0.3 * spec.pot) return; // nothing behind: leaves are all-in, nothing to compare
  var key = spec.board.join(',') + '|' + spec.pot + '|' + spec.bets.join(',') + '|' + spec.toAct;
  if (seenKey[key]) return; seenKey[key] = 1;              // the forced re-solve of the same decision is the same spot
  var sp = {}; for (var k in spec) sp[k] = spec[k];
  sp.ranges = [Float32Array.from(spec.ranges[0]), Float32Array.from(spec.ranges[1])]; sp.lock = null; sp.must = null; sp.gadget = null; sp.cancel = null;
  spots[st].push(sp);
} };
var g = DX.makeGame(P, { seed: (+(A.seed || 1)) * 7919 + N * 13 + DEPTH, tiers: DX.mixedTiers(N, N <= 4 ? 1 : 2, +(A.rot || 0)), depth: DEPTH, scale: SCALE });
for (var hn = 0; hn < HANDS && STREETS.some(function (s) { return spots[s].length < SPOTS; }); hn++) DX.playHand(P, g, DEPTH, null);
P.EliteDiag = null;

function mk(spec, o) {
  var sp = {}, k; for (k in spec) sp[k] = spec[k]; for (k in o) sp[k] = o[k];
  sp.maxHands = MH; sp.resid = Math.round(MH / 10); sp.rng = new P.RNG(1); sp.msBudget = 0;
  return new S.Solver(sp);
}
function refOpts(street) {
  return street === 2 ? { depth: 1, leaf: 'eq', sizesBy: { 3: LATER } } : { depth: 2, leaf: 'eq', chanceN: { 2: TN, 3: RN }, sizesBy: { 2: LATER, 3: LATER } };
}
/* walk two trees with the same current-street structure; fn(candNode, refNode) at every action node of the root street */
function pairWalk(a, b, fn) {
  if (!a || !b || a.t !== 'a' || b.t !== 'a') return;
  if (a.acts.length !== b.acts.length) throw new Error('tree mismatch');
  fn(a, b);
  for (var i = 0; i < a.kids.length; i++) pairWalk(a.kids[i], b.kids[i], fn);
}
function lockHero(cand, ref, hero) { pairWalk(cand.tree.root, ref.tree.root, function (x, y) { if (x.p === hero) y.fixed = Float64Array.from(cand.strategy(x, true)); }); }
/* fix every opponent node (all streets) of `dst` to the average strategy of `src` (identical trees) */
function copyOpp(src, dst, opp) {
  (function w(a, b) { if (!a || !b) return; if (a.t === 'a' && a.p === opp) b.fixed = Float64Array.from(src.strategy(a, true)); if (a.kids) for (var i = 0; i < a.kids.length; i++) w(a.kids[i], b.kids[i]); })(src.tree.root, dst.tree.root);
}
function mass(s) { var cm = s.compat(0, s.H[1].w), m = 0; for (var h = 0; h < s.H[0].n; h++) m += s.H[0].w[h] * cm[h]; return m; }
function pot(s) { return s.potCommon + s.spec.bets[0] + s.spec.bets[1]; }
function guaranteed(s, hero) { var o = 1 - hero, b = s.br(s.tree.root, o, s.H[hero].w), v = 0; for (var h = 0; h < s.H[o].n; h++) v += s.H[o].w[h] * b[h]; return (pot(s) * mass(s) - v) / mass(s); }
function heroBR(s, hero) { var b = s.br(s.tree.root, hero, s.H[1 - hero].w), v = 0; for (var h = 0; h < s.H[hero].n; h++) v += s.H[hero].w[h] * b[h]; return v / mass(s); }

[1, 2].forEach(function (street) {
  spots[street].forEach(function (spec, si) {
    var t0 = Date.now(), hero = spec.toAct, bb = spec.bb || 50, cap = CAPS[street], ro = refOpts(street), r = { street: street, depth: DEPTH, spot: si, potBB: +(spec.pot / bb).toFixed(1), sprBB: +(Math.min(spec.stacks[0], spec.stacks[1]) / bb).toFixed(1) };
    var cands = {};
    function run(name, o, iters, ms) { var s = mk(spec, o); var t1 = Date.now(); s.run(iters, ms); s.wall = Date.now() - t1; cands[name] = s; return s; }
    var eqc = run('eq_cap', { leaf: 'eq' }, cap, 0);
    if (CAND.indexOf('k4_cap') >= 0 || CAND.indexOf('dl_t') >= 0) run('k4_cap', { leaf: 'k4' }, cap, 0);
    if (CAND.indexOf('bp_cap') >= 0) run('bp_cap', { leaf: 'bp', bpStack: DEPTH }, cap, 0);
    if (CAND.indexOf('k4_t') >= 0) run('k4_t', { leaf: 'k4' }, 100000, Math.max(5, eqc.wall));
    if (CAND.indexOf('dl_t') >= 0) run('dl_t', street === 2 ? { leaf: 'eq', depth: 1, chanceN: { 3: RN }, sizesBy: { 3: LATER } } : { leaf: 'k4', depth: 1, chanceN: { 2: TN }, sizesBy: { 2: LATER } }, 100000, Math.max(5, cands.k4_cap.wall));
    if (A.conv === '1') { run('eq_conv', { leaf: 'eq' }, 600, 0); run('k4_conv', { leaf: 'k4' }, 600, 0); }
    var free = mk(spec, ro); free.run(REFIT, 0);
    var Gf = guaranteed(free, hero), freeExpl = free.exploitability();
    // EV vs the reference opponent: hero's street nodes fixed (to the free reference's own or a candidate's), opponent fixed to free
    function evWith(lockFrom) { var z = mk(spec, ro); copyOpp(free, z, 1 - hero); if (lockFrom) lockHero(lockFrom, z, hero); else pairWalk(free.tree.root, z.tree.root, function (x, y) { if (x.p === hero) y.fixed = Float64Array.from(free.strategy(x, true)); }); return heroBR(z, hero); }
    var EVf = evWith(null), P0 = pot(free);
    r.refNodes = free.tree.nodes; r.refExplPct = +(100 * freeExpl).toFixed(3);
    for (var name in cands) {
      var c = cands[name], o = { it: c.t, ms: c.wall };
      var ev = evWith(c); o.evLossBB = +((EVf - ev) / bb).toFixed(4); o.evLossPct = +(100 * (EVf - ev) / P0).toFixed(3);
      if (CAND.indexOf(name) >= 0) { var z = mk(spec, ro); lockHero(c, z, hero); z.run(REFIT, 0); var G = guaranteed(z, hero); o.gLossBB = +((Gf - G) / bb).toFixed(4); o.gLossPct = +(100 * (Gf - G) / P0).toFixed(3); }
      r[name] = o;
    }
    r.secs = Math.round((Date.now() - t0) / 1000);
    print('LR ' + JSON.stringify(r));
  });
});
print('DONE');
