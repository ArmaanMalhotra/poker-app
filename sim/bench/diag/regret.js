/* Per-decision regret of Elite's actual root action mix, decomposed. (Stage 1: Elite's combo comes from P.EliteDiag.combo;
   unforced decision solves that do not contain it are skipped, the forced re-solve is used instead.) jsc sim/bench/diag/regret.js -- n=5 depth=100 hands=200 scale=1 p=0.25 iters=600
   For sampled decision solves, with Elite's real combo c, and action values v(a) for c from a FULL-RANGE (no maxHands cap), no-lock, `iters`
   reference solve (opponent plays the reference average strategy; below the root Elite best-responds):
     regret(X) = max_a v(a) - sum_a pX(a) v(a)   (bb)   for
       X = actual  : the solve Elite really used (maxHands cap, time budget, exploit lock)
       X = noLock  : same cap and same iteration count as actual, lock removed
       X = capConv : cap, no lock, `iters` iterations (converged)
       X = full    : the reference itself (noise floor)
   prune cost ~ capConv - full, time-budget cost ~ noLock - capConv, lock ~ actual - noLock (the lock is deliberate exploitation: its
   "regret" here is measured against an equilibrium opponent, not the real one). "RG {...}" lines. */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), S = P.Solver;
var N = +(A.n || 5), DEPTH = +(A.depth || 100), HANDS = +(A.hands || 200), SCALE = +(A.scale || 1), PS = +(A.p || 0.25), IT = +(A.iters || 600);
var pick = new P.RNG((+(A.seed || 1) * 4111) >>> 0), busy = false;
function mk(spec, o) { var sp = {}; for (var k in spec) sp[k] = spec[k]; for (k in o) sp[k] = o[k]; sp.rng = new P.RNG(1); return new S.Solver(sp); }
function reg(v, p) { var mx = -1e18, e = 0; for (var a = 0; a < v.length; a++) { mx = Math.max(mx, v[a]); e += p[a] * v[a]; } return mx - e; }
P.EliteDiag = { onSolve: function (s, spec, t) {
  if (busy || (t.kind !== 'decide' && t.kind !== 'decide-forced')) return;
  var me = spec.toAct, c = P.EliteDiag.combo, bb = spec.bb, t0 = Date.now();
  var pAct = s.rootProbs(c);
  if (!pAct) return; // Elite's hand is not in this (unforced) solve: the forced re-solve that follows is the one it decides from
  if (pick.next() > PS) return; busy = true;
  var full = mk(spec, { maxHands: 0, lock: null }); full.run(IT, 0);
  if (full.ro.list.length !== s.ro.list.length) { /* flop: different run-out sample (stratified, same size) */ }
  var v = full.rootActionValues(c).map(function (x) { return x / bb; }), pFull = full.rootProbs(c);
  var noLock = mk(spec, { lock: null }); noLock.ro = s.ro; noLock.run(s.t, 0);
  var cap = mk(spec, { lock: null }); cap.ro = s.ro; cap.run(IT, 0);
  // map probabilities by action (the root acts are identical across the four solves: same spec)
  var r = { street: s.tree.street, kind: t.kind, nH: [s.H[0].n, s.H[1].n], nRep: [s.H[0].nRep || 0, s.H[1].nRep || 0], potBB: +((s.potCommon + spec.bets[0] + spec.bets[1]) / bb).toFixed(1), it: s.t, shift: spec.lock ? +spec.lock.shift.toFixed(3) : 0,
    hFull: [full.H[0].n, full.H[1].n], acts: s.tree.root.acts.map(function (x) { return x.kind + (x.to ? ' ' + x.to : ''); }),
    rActual: reg(v, pAct), rNoLock: reg(v, noLock.rootProbs(c)), rCapConv: reg(v, cap.rootProbs(c)), rFull: reg(v, pFull), ms: Date.now() - t0,
    pAct: pAct.map(function (x) { return +x.toFixed(3); }), pCap: cap.rootProbs(c).map(function (x) { return +x.toFixed(3); }), pFull: pFull.map(function (x) { return +x.toFixed(3); }), v: v.map(function (x) { return +x.toFixed(3); }) };
  for (var k in r) if (typeof r[k] === 'number') r[k] = +r[k].toFixed(4);
  print('RG ' + JSON.stringify(r));
  busy = false;
} };
var tiers = DX.mixedTiers(N, N <= 4 ? 1 : 2, +(A.rot || 0));
var g = DX.makeGame(P, { seed: (+(A.seed || 1)) * 211 + N * 5 + DEPTH, tiers: tiers, depth: DEPTH, scale: SCALE });
for (var k2 = 0; k2 < HANDS; k2++) DX.playHand(P, g, DEPTH, null);
print('DONE');
