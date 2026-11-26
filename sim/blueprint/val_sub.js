/* M1 validation 1: the MCCFR engine (sim/blueprint/mccfr.js) on an exact river subgame, scored by exact exploitability.
   jsc sim/blueprint/val_sub.js -- iters=2000000 seed=3 mh=120 checks=12 [prune=1 lin=1]
   The subgame is a solver.js tree (real-time abstraction: bet 33/75/150% + all-in, raise 3x) on a fixed river with two
   ranges (top-HS halves of random weights); buckets = solver hand indices (lossless). MCCFR's average strategy is written
   into the solver's nodes (node.fixed) and the solver's exact best response gives exploitability (% of the pot), next to the
   real-time vector DCFR on the same tree. Prints one "VS {...}" JSON line per checkpoint. */
['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/ai/solver.js'].forEach(function (f) { load(f); });
load('sim/blueprint/game.js'); load('sim/blueprint/mccfr.js');
var P = Poker, C = P.Cards, E = P.Eval;
var args = {}; arguments.forEach(function (a) { var kv = a.split('='); args[kv[0]] = kv.slice(1).join('='); });
var ITERS = +(args.iters || 2000000), CHECKS = +(args.checks || 12), MH = +(args.mh || 120), rng = new P.RNG(+(args.seed || 3));
var board = [P.Cards.parseCard('Ks'), P.Cards.parseCard('9h'), P.Cards.parseCard('5d'), P.Cards.parseCard('2c'), P.Cards.parseCard('Jd')];
if (args.board) board = args.board.split(',').map(function (x) { return P.Cards.parseCard(x); });
function rangeOf(seed) { var r = new P.RNG(seed), w = new Float32Array(1326); for (var k = 0; k < 1326; k++) w[k] = r.next() < 0.5 ? 0 : 0.2 + 0.8 * r.next(); return w; }
var spec = { board: board, pot: 400, bets: [0, 0], stacks: [900, 900], toAct: 0, lastRaise: 0, raises: 0, checked: false,
  ranges: [rangeOf(11), rangeOf(12)], maxHands: MH, bb: 50, leaf: 'eq', rng: new P.RNG(1) };
var S = new P.Solver.Solver(spec), H = S.H;
print('hands ' + H[0].n + ' / ' + H[1].n + ', solver nodes ' + S.tree.nodes);
var G = BPGame.fromSolver(S.tree.root, spec.stacks, S.potCommon, Math.max(H[0].n, H[1].n));
var useLin = args.lin !== '0', usePrune = args.prune === '1';
var M = new BPMC(G, { rng: rng, discEvery: useLin ? 2000 : 0, linEnd: useLin ? ITERS * 0.2 : 0, pruneStart: usePrune ? ITERS * 0.05 : Infinity, pruneC: -2e5, rFloor: -2.06e5 });
// samplers: hand index by weight (alias-free cumulative), showdown ranks
function cum(w) { var c = new Float64Array(w.length), s = 0; for (var i = 0; i < w.length; i++) { s += w[i]; c[i] = s; } return c; }
var C0 = cum(H[0].w), C1 = cum(H[1].w), rk = [new Int32Array(H[0].n), new Int32Array(H[1].n)], buf = board.slice(); buf.length = 7;
[0, 1].forEach(function (q) { for (var h = 0; h < H[q].n; h++) { buf[5] = H[q].c1[h]; buf[6] = H[q].c2[h]; rk[q][h] = E.evaluate(buf, 7); } });
function pick(cw) { var u = rng.next() * cw[cw.length - 1], lo = 0, hi = cw.length - 1; while (lo < hi) { var m = (lo + hi) >> 1; if (cw[m] < u) lo = m + 1; else hi = m; } return lo; }
function deal(m) {
  var a, b;
  do { a = pick(C0); b = pick(C1); } while (H[0].c1[a] === H[1].c1[b] || H[0].c1[a] === H[1].c2[b] || H[0].c2[a] === H[1].c1[b] || H[0].c2[a] === H[1].c2[b]);
  m.bk[0][3] = a; m.bk[1][3] = b; m.res = rk[0][a] > rk[1][b] ? 1 : rk[0][a] < rk[1][b] ? -1 : 0;
}
// exact exploitability of a strategy profile given as getter(solverNode) -> Float64Array(n*A)
function nodes(fn) { P.Solver.eachNode(S.tree.root, function (nd) { if (nd.t === 'a') fn(nd); }); }
function expl(getter) {
  var tot = 0, mass = 0;
  for (var i = 0; i < 2; i++) {
    nodes(function (nd) { nd.fixed = nd.p === i ? null : getter(nd); });
    var b = S.br(S.tree.root, i, H[1 - i].w);
    for (var h = 0; h < H[i].n; h++) tot += H[i].w[h] * b[h];
  }
  nodes(function (nd) { nd.fixed = null; });
  var cm = S.compat(0, H[1].w); for (var h0 = 0; h0 < H[0].n; h0++) mass += H[0].w[h0] * cm[h0];
  var pot = S.potCommon + spec.bets[0] + spec.bets[1];
  return (tot / mass - pot) / 2 / pot;
}
function mcStrat(nd) { var n = H[nd.p].n, A = nd.acts.length, out = new Float64Array(n * A), row = new Float64Array(A); for (var h = 0; h < n; h++) { M.avg(nd._g, h, row); for (var a = 0; a < A; a++) out[h * A + a] = row[a]; } return out; }
// DCFR reference
var t0 = Date.now(); S.run(1000, 0); var dcfrMs = Date.now() - t0;
var dcfr = expl(function (nd) { return S.strategy(nd, true); });
print('VS ' + JSON.stringify({ ref: 'dcfr', iters: 1000, ms: dcfrMs, explPct: +(100 * dcfr).toFixed(4) }));
var next = 1000, t1 = Date.now();
for (var it = 1; it <= ITERS; it++) {
  M.iter(deal);
  if (it === next || it === ITERS) {
    var e = expl(mcStrat), rs = M.regretStats();
    print('VS ' + JSON.stringify({ iters: it, sec: +((Date.now() - t1) / 1000).toFixed(2), explPct: +(100 * e).toFixed(4), itPerSec: Math.round(it / ((Date.now() - t1) / 1000)), nodesPerIter: +(M.nodesVisited / it).toFixed(1), avgRegret: +rs.meanMaxPosRegret.toFixed(3) }));
    next = Math.min(ITERS, Math.round(next * Math.pow(ITERS / 1000, 1 / (CHECKS - 1))));
  }
}
