/* Stage 2.2: Elite decision time at browser settings (trialScale 1, wall-clock budgets). jsc sim/bench/diag/decms.js -- n=6 depth=20 hands=150 seed=1
   Times every Elite decideBot() call (the decision solve plus a forced re-solve when needed; preflop decisions included) and every
   observation hook (Elite.preAct for each Elite at the table: the delay after any action). Prints "DM {...}": p50 / p95 / max ms of
   postflop decisions by path family and of the per-action observation cost. Multiply by ~1.1 for Chrome (sim/bench/diag/out/stage2). */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll();
var N = +(A.n || 6), DEPTH = +(A.depth || 20), HANDS = +(A.hands || 150);
var dec = { all: [], hu: [], three: [], pre: [] }, obs = [];
var origPre = P.Elite.preAct, obsAcc = 0;
P.Elite.preAct = function (V, a) { var t0 = Date.now(), r = origPre(V, a); obsAcc += Date.now() - t0; return r; };
var g = DX.makeGame(P, { seed: (+(A.seed || 1)) * 991 + N * 3 + DEPTH, tiers: DX.mixedTiers(N, +(A.ne || 2), +(A.rot || 0)), depth: DEPTH, scale: 1 });
var t0 = 0;
for (var hn = 0; hn < HANDS; hn++) DX.playHand(P, g, DEPTH, {
  before: function (seat, gg) { t0 = Date.now(); obsAcc = 0; },
  onDecide: function (seat, d, gg) {
    var ms = Date.now() - t0;
    if (gg.bots[seat].tier !== 'elite') return;
    var p = d.meta.path || '';
    if (/^pre/.test(p)) dec.pre.push(ms); else { dec.all.push(ms); (/solver3/.test(p) ? dec.three : dec.hu).push(ms); }
  }
});
// observation cost per applied action (all Elite observers together): re-run hands timing apply()
var g2 = DX.makeGame(P, { seed: (+(A.seed || 1)) * 977 + 1, tiers: DX.mixedTiers(N, +(A.ne || 2), +(A.rot || 0)), depth: DEPTH, scale: 1 });
for (hn = 0; hn < Math.round(HANDS / 3); hn++) {
  for (var s = 0; s < g2.numPlayers; s++) { g2.state.seats[s].stack = DEPTH * g2.state.bb; g2.state.seats[s].busted = false; }
  g2.startHand();
  while (!g2.state.hand.done) { var d = g2.decideBot(); obsAcc = 0; g2.apply(d.action); if (g2.state.hand.street > 0 || obsAcc) obs.push(obsAcc); }
}
function q(a) { return { n: a.length, p50: DX.quant(a, 0.5), p95: DX.quant(a, 0.95), max: a.length ? Math.max.apply(null, a) : null }; }
print('DM ' + JSON.stringify({ n: N, depth: DEPTH, hands: HANDS, postflop: q(dec.all), hu: q(dec.hu), three: q(dec.three), preflop: q(dec.pre), obsPerAction: q(obs) }));
