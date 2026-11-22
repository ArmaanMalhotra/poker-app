/* Solver quality per real-time solve. jsc sim/bench/diag/solver_quality.js -- n=5 depth=20 hands=60 scale=1 seed=1 conv=0.12 ref=0.12 refIters=1500
   Every solve: iterations done vs requested, run/build ms, budget, tree nodes, hands per side, run-outs, range mass pruned by maxHands,
   lock shift, and the profile exploitability with the exploit lock removed (pot fraction).
   For a fraction `ref` of decision solves: Elite-side exploitability = BR(opponent vs Elite's actual strategy, lock included) minus the
   subgame value (from a `refIters` reference solve; reported with the reference's own gap).
   For a fraction `conv`: re-solve without lock or time budget at 10..800 iterations, exploitability + ms at each.
   Output: one "REC {...}" JSON line per solve. */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), S = P.Solver;
var N = +(A.n || 5), DEPTH = +(A.depth || 20), HANDS = +(A.hands || 60), SCALE = +(A.scale || 1);
var CONV = +(A.conv || 0), REF = +(A.ref || 0), REFIT = +(A.refIters || 1500), ITS = (A.its || '10,25,50,100,200,400,800').split(',').map(Number);
var pick = new P.RNG((+(A.seed || 1) * 7919) >>> 0); // diagnostics' own RNG (never the game's)

function cloneSolver(s, spec, lock) {
  var sp = {}; for (var k in spec) sp[k] = spec[k];
  sp.lock = lock ? spec.lock : null; sp.rng = new P.RNG(1);
  // build on the river (no run-out sampling cost) is irrelevant: we overwrite run-outs with the original sample
  var c = new S.Solver(sp); c.ro = s.ro; return c;
}
function profileExpl(s) { var L = s.lock; s.lock = null; var e = s.exploitability(); s.lock = L; return e; }
/* value (chips, relative to root stacks, per unit joint mass) of player i best-responding to the other's average strategy */
function brVal(s, i, withLock) {
  var L = s.lock; if (!withLock) s.lock = null;
  var H = s.H, b = s.br(s.tree.root, i, H[1 - i].w), tot = 0, mass = 0, h;
  for (h = 0; h < H[i].n; h++) tot += H[i].w[h] * b[h];
  var cm = s.compat(0, H[1].w); for (h = 0; h < H[0].n; h++) mass += H[0].w[h] * cm[h];
  s.lock = L; return tot / mass;
}
/* share of a range's mass the maxHands cap drops from the solve; floor > 0 measures only weight above that level
   (Elite mixes a 1.5% uniform floor into every belief, so most dropped combos are floor-only) */
function massPruned(range, H, board, floor) {
  var dead = {}; board.forEach(function (c) { dead[c] = 1; });
  var tot = 0, kept = 0, k, f = floor || 0;
  for (k = 0; k < 1326; k++) if (!dead[P.Cards.COMBO_A[k]] && !dead[P.Cards.COMBO_B[k]]) tot += Math.max(0, range[k] - f);
  for (k = 0; k < H.n; k++) kept += Math.max(0, range[H.combo[k]] - f);
  return tot > 0 ? 1 - kept / tot : 0;
}
function liveCombos(range, board, thr) { var dead = {}; board.forEach(function (c) { dead[c] = 1; }); var n = 0;
  for (var k = 0; k < 1326; k++) if (!dead[P.Cards.COMBO_A[k]] && !dead[P.Cards.COMBO_B[k]] && range[k] > thr) n++; return n; }
var busy = false;
P.EliteDiag = {
  onSolve: function (s, spec, t) {
    if (busy) return; busy = true;
    var pot = s.potCommon + spec.bets[0] + spec.bets[1], bb = spec.bb || 50;
    var rec = { kind: t.kind, street: s.tree.street, itReq: spec.iters, it: s.t, runMs: t.runMs, buildMs: t.buildMs, budget: spec.msBudget,
      nodes: s.tree.nodes, h0: s.H[0].n, h1: s.H[1].n, ro: s.ro.list.length, potBB: pot / bb,
      spr: Math.min(spec.stacks[0], spec.stacks[1]) / pot, prune0: massPruned(spec.ranges[0], s.H[0], spec.board), prune1: massPruned(spec.ranges[1], s.H[1], spec.board),
      pruneNF0: massPruned(spec.ranges[0], s.H[0], spec.board, 0.03), pruneNF1: massPruned(spec.ranges[1], s.H[1], spec.board, 0.03),
      live0: liveCombos(spec.ranges[0], spec.board, 0.03), live1: liveCombos(spec.ranges[1], spec.board, 0.03),
      shift: spec.lock ? spec.lock.shift : 0, toAct: spec.toAct, rootActs: s.tree.root.acts.length };
    var e0 = Date.now();
    rec.expl = profileExpl(s); rec.explMs = Date.now() - e0;
    if (t.kind === 'decide' && pick.next() < REF) {
      var me = spec.toAct, opp = 1 - me, r = cloneSolver(s, spec, false), r0 = Date.now();
      r.run(REFIT, 0);
      var lo = pot - brVal(r, me, false), hi = brVal(r, opp, false); // bounds on the opponent's game value
      var vOpp = (lo + hi) / 2, br = brVal(s, opp, false);           // opponent best-responds to Elite's (locked-solve) strategy
      rec.ref = { it: REFIT, ms: Date.now() - r0, gapPot: (hi - lo) / pot, eliteLossPot: (br - vOpp) / pot, eliteLossBB: (br - vOpp) / bb,
        oppLossPot: (pot - brVal(s, me, false) - vOpp) / pot };
    }
    if (t.kind === 'decide' && pick.next() < CONV) {
      rec.conv = [];
      var c = cloneSolver(s, spec, false), done = 0, c0 = Date.now();
      ITS.forEach(function (it) { c.run(it - done, 0); done = it; rec.conv.push([it, profileExpl(c), Date.now() - c0]); });
    }
    print('REC ' + JSON.stringify(rec));
    busy = false;
  }
};
var tiers = DX.mixedTiers(N, N <= 4 ? 1 : 2, +(A.rot || 0));
var g = DX.makeGame(P, { seed: (+(A.seed || 1)) * 101 + N * 7 + DEPTH, tiers: tiers, depth: DEPTH, scale: SCALE });
var t0 = Date.now(), hands = 0;
for (var k = 0; k < HANDS; k++) { if (DX.playHand(P, g, DEPTH, null) === false) break; hands++; }
print('DONE hands ' + hands + ' ms ' + (Date.now() - t0) + ' tiers ' + tiers.join(','));
