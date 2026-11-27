/* M1 blueprint trainer: heads-up NLHE, full game from the blinds, external-sampling MCCFR (sim/blueprint/mccfr.js) on the
   BPGame tree (sim/blueprint/game.js) with the bucket tables of sim/blueprint/abs_build.js.
   jsc sim/blueprint/train.js -- stack=20 abs=sim/blueprint/data/a50 out=sim/blueprint/runs/r20 secs=600 [iters=] seed=1
        [in=<ckpt prefix to resume / base for a worker>] [worker=1 stride=<N workers>: data-parallel worker, linear CFR by global-iteration weights (linW), merge.js sums workers] [linW=1: the same weight form in a single run] [stats=60]
        [disc=<iterations per linear-CFR interval> linEnd=<iterations>] [prune=<start iteration> pruneC=<chips>]
   Checkpoint = <out>.R.bin / <out>.S.bin (Float32) + <out>.json (t, sizes, timings, cfg). Prints "TR {...}" progress lines:
   iterations, it/s, nodes/iteration, the mean max positive regret / t over visited rows (convergence proxy), and the
   strategy drift of a fixed probe set (L1 change of the average strategy since the previous line). */
['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/ai/bpabs.js'].forEach(function (f) { load(f); });
load('sim/blueprint/game.js'); load('sim/blueprint/mccfr.js'); load('sim/blueprint/tables.js');
var P = Poker, C = P.Cards, E = P.Eval, NC = C.NCOMBO;
var args = {}; arguments.forEach(function (a) { var kv = a.split('='); args[kv[0]] = kv.slice(1).join('='); });
var STACK = +(args.stack || 20), ABS = args.abs || 'sim/blueprint/data/a50', OUT = args.out || 'sim/blueprint/runs/r' + STACK;
var CKE = +(args.ck || 0), lastCk = Date.now(), SECS = +(args.secs || 0), ITERS = +(args.iters || 0), STATS = +(args.stats || 60), rng = new P.RNG(+(args.seed || 1) * 7919 + 17);
var TB = BPTables.load(ABS), nb = TB.nb;
var G = BPGame.full({ stack: STACK * 50 }, nb);
var WORKER = args.worker === '1';
var LINW = args.linW === '1' || WORKER; // workers always use the weight form (merge-safe); single runs with linW=1
var M = new BPMC(G, { rng: rng, linW: LINW, stride: +(args.stride || 1), discEvery: (WORKER && !LINW) ? 0 : +(args.disc || 0), linEnd: (WORKER && !LINW) ? 0 : +(args.linEnd || 0),
  pruneStart: args.prune !== undefined ? +args.prune : Infinity, pruneC: args.pruneC !== undefined ? +args.pruneC : -300 * STACK * 50, rFloor: args.pruneC !== undefined ? 1.03 * +args.pruneC : -309 * STACK * 50 });
// data-parallel workers do not clip at the regret floor: near the floor a regret is a random walk reflected at the floor,
// and N independently reflected walks summed by the merge rise ~N sqrt(I) instead of ~sqrt(N I) (a positive bias on bad
// actions every round: measured -14.5 bb/100 at 3 workers x 16 rounds). The merge clamps the summed regrets at the floor.
if (args.nofloor === '1') M.rFloor = -1e300; // (diagnostics: no regret floor at all)
var FLOOR = M.rFloor; if (WORKER) M.rFloor = -Infinity;
if (args['in']) { var ck = BPTables.loadCkpt(args['in']); if (ck.R.length !== G.size) throw new Error('checkpoint size mismatch'); M.R = ck.R; M.S = ck.S; M.t = ck.meta.t; }
var t0Iter = M.t;
print('tree nodes ' + G.N + ', action nodes ' + G.nAct + ', rows x actions ' + G.size + ' (' + (G.size * 8 / 1e6).toFixed(1) + ' MB R+S), buckets ' + nb.join('/') + ', start t=' + M.t);

var deck = new Int32Array(52), cards = new Int32Array(9), b7 = [0, 0, 0, 0, 0, 0, 0];
for (var i = 0; i < 52; i++) deck[i] = i;
function deal(m) {
  for (var j = 0; j < 9; j++) { var r = j + Math.floor(rng.next() * (52 - j)), x = deck[j]; deck[j] = deck[r]; deck[r] = x; cards[j] = deck[j]; }
  var k0 = C.comboIndex(cards[0], cards[1]), k1 = C.comboIndex(cards[2], cards[3]);
  TB.bucketsInto(cards, 4, k0, k1, m.bk);
  for (j = 0; j < 5; j++) b7[j] = cards[4 + j];
  b7[5] = cards[0]; b7[6] = cards[1]; var r0 = E.evaluate(b7, 7);
  b7[5] = cards[2]; b7[6] = cards[3]; var r1 = E.evaluate(b7, 7);
  m.res = r0 > r1 ? 1 : r0 < r1 ? -1 : 0;
}
// probe rows for strategy drift: every action node of the first two streets plus a sample of later ones, all buckets
var probe = []; for (var n = 0; n < G.N; n++) if (G.kind[n] === 0 && (G.st[n] <= 1 || n % 7 === 0)) probe.push(n);
function snapshot() { var out = []; probe.forEach(function (nn) { for (var b = 0; b < nb[G.st[nn]]; b++) out.push(M.avg(nn, b)); }); return out; }
function drift(a, b) { var s = 0, c = 0; for (var q = 0; q < a.length; q++) { var d = 0; for (var x = 0; x < a[q].length; x++) d += Math.abs(a[q][x] - b[q][x]); s += d; c++; } return s / c; }
var T0 = Date.now(), lastStat = T0, prev = snapshot(), lastIt = M.t, lastNodes = 0;
function stat(final) {
  var now = Date.now(), cur = snapshot(), rs = M.regretStats();
  var o = { t: M.t, secs: +((now - T0) / 1000).toFixed(1), itPerSec: Math.round((M.t - lastIt) / Math.max(1e-3, (now - lastStat) / 1000)), nodesPerIter: +((M.nodesVisited - lastNodes) / Math.max(1, M.t - lastIt)).toFixed(1),
    visitedRows: rs.visited, rows: rs.rows, avgRegret: +(rs.meanMaxPosRegret / 50).toFixed(5), drift: +drift(prev, cur).toFixed(5), final: !!final };
  print('TR ' + JSON.stringify(o));
  prev = cur; lastStat = now; lastIt = M.t; lastNodes = M.nodesVisited;
}
var it = 0;
while (true) {
  M.iter(deal); it++;
  if ((it & 1023) === 0) {
    var el = (Date.now() - T0) / 1000;
    if ((SECS && el >= SECS) || (ITERS && it >= ITERS)) break;
    if ((Date.now() - lastStat) / 1000 >= STATS) stat(false);
    if (CKE && (Date.now() - lastCk) / 1000 >= CKE) { // periodic checkpoint <out>_<minutes>m
      lastCk = Date.now(); var lab = OUT + '_' + Math.round(el / 60) + 'm';
      BPTables.saveCkpt(lab, M, { t: M.t, iters: M.t - t0Iter, stack: STACK, abs: ABS, nb: nb, size: G.size, secs: el, args: args }); print('saved ' + lab);
    }
  } else if (ITERS && it >= ITERS) break;
}
stat(true);
BPTables.saveCkpt(OUT, M, { t: M.t, local: it, rFloor: FLOOR, iters: M.t - t0Iter, stack: STACK, abs: ABS, nb: nb, size: G.size, secs: (Date.now() - T0) / 1000, args: args });
print('saved ' + OUT);
