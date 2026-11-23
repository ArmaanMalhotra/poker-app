/* Stage 2.2: can an off-tree bet size exploit Elite's re-solve? jsc sim/bench/diag/safe.js -- n=5 depth=50 hands=300 spots=10 seed=1
   Collects real heads-up spots where an opponent of an Elite bot is to act (the observation solves Elite runs in preAct), with Elite's
   beliefs at the time. For each spot and each bet size x just off the tree (each tree size x 0.85 / x 1.2, and the midpoint between
   neighbouring sizes), Elite's pipeline is replayed exactly:
     obs solve with x inserted -> Bayes posterior of the bettor (likelihood of x, as postAct) -> Elite's response solve at the node after x
       unsafe : ranges [Elite, posterior]                         (Stage 1)
       safe   : Resolve gadget over the bettor's PRIOR range, opt-out = its best in-tree alternative (safeInfo in elite.js)
   Metrics (per unit of the root pot, %):
     gain   = how much the bettor wins by adding x to its strategy with the best subset of hands: sum over its prior range of
              max(0, value of betting x against Elite's fixed response - value of its best in-tree action), pot-normalised.
              0 = the size cannot be exploited; this is the exploitability that safe re-solving bounds.
     evPost = Elite's value of the response against a bettor that really has the posterior range and best-responds after x
              (what safety costs when the model is right).
   Also: Elite's fold frequency facing x (prior-weighted over its range). Output "SF {...}" lines. */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), S = P.Solver, E = P.Elite, SR = E.CONFIG.search;
var N = +(A.n || 5), DEPTH = +(A.depth || 50), HANDS = +(A.hands || 300), SPOTS = +(A.spots || 10), IT = +(A.iters || 0), OBSIT = +(A.obsit || 0), LEAF = A.leaf || SR.leaf;
var caps = SR.iterCap, spots = [], busy = false, seen = {};
P.EliteDiag = { onSolve: function (s, spec, t) {
  if (busy || t.kind !== 'obs' || spots.length >= SPOTS) return;
  var R = s.tree.root;
  if (R.acts[0].kind === 'fold') return;  // the actor is not facing a bet: it chooses a bet size (where off-tree sizes matter)
  if (Math.min(spec.stacks[0], spec.stacks[1]) < 0.6 * spec.pot) return;
  var key = spec.board.join(',') + '|' + spec.pot + '|' + spec.toAct; if (seen[key]) return; seen[key] = 1;
  var sp = {}; for (var k in spec) sp[k] = spec[k];
  sp.ranges = [Float32Array.from(spec.ranges[0]), Float32Array.from(spec.ranges[1])]; sp.extraTo = null; sp.rng = null; sp.msBudget = 0;
  spots.push(sp);
} };
var g = DX.makeGame(P, { seed: (+(A.seed || 1)) * 4441 + N * 7 + DEPTH, tiers: DX.mixedTiers(N, N <= 4 ? 1 : 2, +(A.rot || 0)), depth: DEPTH, scale: 0.35 });
for (var hn = 0; hn < HANDS && spots.length < SPOTS; hn++) DX.playHand(P, g, DEPTH, null);
P.EliteDiag = null;

function clone(spec, o) { var sp = {}, k; for (k in spec) sp[k] = spec[k]; for (k in o) sp[k] = o[k]; sp.rng = new P.RNG(1); return sp; }
function normMax(w) { var m = 0, k; for (k = 0; k < w.length; k++) if (w[k] > m) m = w[k]; if (m > 0) for (k = 0; k < w.length; k++) w[k] /= m; return w; }
function copyStrat(src, dst, q) { // player q's average strategy, action and leaf nodes, identical trees and identical H[q]
  (function w(a, b) {
    if (!a || !b) return;
    if ((a.t === 'a') && a.p === q) b.fixed = Float64Array.from(src.strategy(a, true));
    if (a.t === 'L') { b.lsum[q] = Float32Array.from(a.lsum[q]); }
    if (a.kids) for (var i = 0; i < a.kids.length; i++) w(a.kids[i], b.kids[i]);
  })(src.tree.root, dst.tree.root);
}
spots.forEach(function (spec, si) {
  var bettor = spec.toAct, el = 1 - bettor, bb = spec.bb || 50;
  var base = S.buildTree(clone(spec, { leaf: 'eq' })).root, tos = base.acts.filter(function (x) { return x.kind === 'bet' || x.kind === 'raise'; }).map(function (x) { return x.to; });
  var cap = base.acts[base.acts.length - 1].to, xs = [];
  tos.forEach(function (t) { xs.push(Math.round(t * 0.85 / 5) * 5, Math.round(t * 1.2 / 5) * 5); });
  for (var q = 0; q + 1 < tos.length; q++) xs.push(Math.round((tos[q] + tos[q + 1]) / 10) * 5);
  xs = xs.filter(function (x, i) { return x > 0 && x < 0.9 * cap && xs.indexOf(x) === i && tos.indexOf(x) < 0; });
  xs.forEach(function (x) {
    var t0 = Date.now(), street = spec.board.length === 3 ? 1 : spec.board.length === 4 ? 2 : 3;
    var obs = S.solve(clone(spec, { extraTo: [x], leaf: SR.obsLeaf, iters: OBSIT || caps.obs[street] }));
    var R = obs.tree.root, ax = -1; R.acts.forEach(function (a, i) { if (a.to === x && a.kind !== 'call' && a.kind !== 'check') ax = i; });
    if (ax < 0) return;
    // posterior (postAct with alpha = 0) and the safe-resolve alt values (elite.js safeInfo, same formula)
    var rr = obs.rootRangeStrategy(), Hh = rr.H, prior = spec.ranges[bettor], post = new Float32Array(1326), k;
    for (k = 0; k < 1326; k++) { var m = Hh.map[k]; post[k] = prior[k] * (m >= 0 ? rr.st[m * rr.A + ax] : 0); }
    normMax(post); for (k = 0; k < 1326; k++) post[k] = (1 - 0.0075) * post[k] + 0.0075;
    var ev = obs.rootActionEVs(), bestH = new Float64Array(Hh.n), alt = new Float64Array(1326), added = x - spec.bets[bettor];
    for (var hh = 0; hh < Hh.n; hh++) { var b = -1e18; for (var a = 0; a < R.acts.length; a++) if (a !== ax && ev[a][hh] > b) b = ev[a][hh]; bestH[hh] = b; }
    for (k = 0; k < 1326; k++) alt[k] = (Hh.map[k] >= 0 ? bestH[Hh.map[k]] : 0) + added;
    var useX = 0, tw = 0; for (hh = 0; hh < Hh.n; hh++) { useX += Hh.w[hh] * rr.st[hh * rr.A + ax]; tw += Hh.w[hh]; }
    // the node after x: Elite to act facing the bet
    var nb = spec.bets.slice(), ns = spec.stacks.slice(); nb[bettor] = x; ns[bettor] -= added;
    var cur = Math.max(spec.bets[0], spec.bets[1]);
    var after = clone(spec, { pot: spec.pot + added, bets: nb, stacks: ns, toAct: el, checked: false, raises: (spec.raises || 0) + 1, lastRaise: Math.max(spec.lastRaise || 0, x - cur), leaf: LEAF, iters: IT || caps.decide[street], extraTo: null, noRaise: false });
    var rU = after.ranges.slice(); rU[bettor] = post;
    var unsafe = S.solve(clone(after, { ranges: rU }));
    var rS = after.ranges.slice(); rS[bettor] = prior;
    var safe = S.solve(clone(after, { ranges: rS, gadget: { p: bettor, alt: alt } }));
    function metrics(resp, isSafe) {
      // bettor's best response against Elite's fixed response strategy, with its whole prior range present
      var ev1 = new S.Solver(clone(after, { ranges: rS })); copyStrat(resp, ev1, el);
      var brv = ev1.br(ev1.tree.root, bettor, ev1.H[el].w), cm = ev1.compat(bettor, ev1.H[el].w), Hb = ev1.H[bettor];
      var gnum = 0, gden = 0, pot = ev1.potCommon + nb[0] + nb[1];
      var altH = new Float64Array(Hb.n), den = new Float64Array(Hb.n);
      for (k = 0; k < 1326; k++) { var mm = Hb.map[k]; if (mm < 0) continue; altH[mm] += prior[k] * alt[k]; den[mm] += prior[k]; }
      for (var h = 0; h < Hb.n; h++) { if (!(cm[h] > 0)) continue; var vx = brv[h] / cm[h], av = den[h] > 0 ? altH[h] / den[h] : 0; gnum += Hb.w[h] * cm[h] * Math.max(0, vx - av); gden += Hb.w[h] * cm[h]; }
      // value against the posterior bettor that best-responds below
      var ev2 = new S.Solver(clone(after, { ranges: rU })); copyStrat(resp, ev2, el);
      var br2 = ev2.br(ev2.tree.root, bettor, ev2.H[el].w), cm2 = ev2.compat(bettor, ev2.H[el].w), vb = 0, ms = 0;
      for (h = 0; h < ev2.H[bettor].n; h++) { vb += ev2.H[bettor].w[h] * br2[h]; ms += ev2.H[bettor].w[h] * cm2[h]; }
      var rs = resp.rootRangeStrategy(), fold = 0, fw = 0;
      for (h = 0; h < rs.H.n; h++) { fold += rs.H.w[h] * rs.st[h * rs.A]; fw += rs.H.w[h]; }
      return { gainPct: +(100 * gnum / gden / pot).toFixed(3), gainBB: +(gnum / gden / bb).toFixed(4), evPostPct: +(100 * (pot - vb / ms) / pot).toFixed(3), fold: +(fold / fw).toFixed(3) };
    }
    var o = { spot: si, street: street, potBB: +(spec.pot / bb).toFixed(1), x: x, xPot: +((x - cur) / (spec.pot)).toFixed(3), tree: tos.map(function (t) { return +((t - cur) / spec.pot).toFixed(2); }), useX: +(useX / tw).toFixed(4),
      unsafe: metrics(unsafe, false), safe: metrics(safe, true), ms: Date.now() - t0 };
    var gst = safe.strategy(safe.tree.top, true), enter = 0, ew = 0; for (hh = 0; hh < safe.H[bettor].n; hh++) { enter += safe.H[bettor].w[hh] * gst[hh * 2 + 1]; ew += safe.H[bettor].w[hh]; }
    o.safeEnter = +(enter / ew).toFixed(3);
    print('SF ' + JSON.stringify(o));
  });
});
print('DONE');
