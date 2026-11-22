/* EV cost of the postflop action abstraction. jsc sim/bench/diag/translate.js -- n=5 depth=100 hands=200 spots=12 iters=500 seed=1
   Collects real Elite decision spots (turn + river, heads-up, beliefs as Elite had them) from mixed-table play, then for each spot and
   each off-tree opponent size x:
     tree A = the solver's own tree; tree B = tree A plus size x for the OPPONENT at every opponent node of the street.
     G_B   = Elite's guaranteed value (pot - opponent's best response) when Elite solves tree B (knows x exists);
     G_B|A = same, but Elite's ROOT strategy is fixed to the tree-A solution (what Elite actually plays now), below the root it
             re-solves knowing x (as the real bot re-solves after seeing x).
   cost = G_B - G_B|A (bb and % pot): the value Elite gives up at its root by not having x in its tree. Also reports how often the
   opponent's equilibrium in tree B uses x, and the gap (exploitability) of the reference solves as the noise floor.
   Output: "TR {...}" lines. */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), S = P.Solver, SIZES = S.SIZES;
var N = +(A.n || 5), DEPTH = +(A.depth || 100), HANDS = +(A.hands || 200), SPOTS = +(A.spots || 12), IT = +(A.iters || 500), SCALE = +(A.scale || 0.35);
var BETX = { 2: (A.turnx || '0.33,0.75,1.5,2').split(',').map(Number), 3: (A.riverx || '0.5,1,2,3').split(',').map(Number) };
var RAISEX = (A.raisex || '2.2,4').split(',').map(Number);
var spots = { 2: [], 3: [] }, busy = false;
P.EliteDiag = { onSolve: function (s, spec, t) {
  if (busy || t.kind !== 'decide') return;
  var st = s.tree.street; if (st < 2 || spots[st].length >= SPOTS) return;
  var sp = {}; for (var k in spec) sp[k] = spec[k];
  sp.ranges = [Float32Array.from(spec.ranges[0]), Float32Array.from(spec.ranges[1])]; sp.lock = null; sp.rng = null; sp.must = spec.must.slice();
  spots[st].push(sp);
} };
var tiers = DX.mixedTiers(N, N <= 4 ? 1 : 2, +(A.rot || 0));
var g = DX.makeGame(P, { seed: (+(A.seed || 1)) * 977 + N * 13 + DEPTH, tiers: tiers, depth: DEPTH, scale: SCALE });
for (var hn = 0; hn < HANDS && (spots[2].length < SPOTS || spots[3].length < SPOTS); hn++) DX.playHand(P, g, DEPTH, null);
P.EliteDiag = null;

/* buildTree from solver.js, plus extra sizes for one player at non-root nodes */
function rnd(x) { return Math.round(x / 5) * 5; }
function buildTreeX(spec, extra) {
  var street = spec.board.length === 3 ? 1 : spec.board.length === 4 ? 2 : 3, sz = SIZES[street], potCommon = spec.pot - spec.bets[0] - spec.bets[1], bb = spec.bb || 50, nodes = 0;
  function mk(p, b, s, lastRaise, raises, checked, isRoot) {
    nodes++;
    var node = { t: 'a', p: p, b: b, s: s, acts: [], kids: [] }, o = 1 - p;
    var cur = Math.max(b[0], b[1]), toCall = cur - b[p], pot = potCommon + b[0] + b[1], myMax = b[p] + s[p], oppMax = b[o] + s[o];
    var capTo = Math.min(myMax, Math.max(oppMax, cur));
    var canRaise = s[p] > toCall && s[o] > 0 && raises < (isRoot ? 9 : 3) + 1 && !(isRoot && spec.noRaise);
    function add(kind, to, child) { node.acts.push({ kind: kind, to: to }); node.kids.push(child); }
    if (toCall > 0) {
      add('fold', 0, { t: 'f', w: o, b: b, s: s });
      var callAmt = Math.min(toCall, s[p]), nb = b.slice(), ns = s.slice(); nb[p] += callAmt; ns[p] -= callAmt;
      add('call', nb[p], { t: 's', b: nb, s: ns });
    } else {
      if (checked) add('check', b[p], { t: 's', b: b, s: s }); else add('check', b[p], mk(o, b, s, lastRaise, raises, true, false));
    }
    if (canRaise) {
      var tos = [], minTo = cur === 0 ? Math.max(bb, 5) : cur + Math.max(lastRaise, bb);
      var list = (cur === 0 ? sz.bet : sz.raise).slice();
      var ex = extra && !isRoot && p === extra.p;
      if (ex) list = list.concat(cur === 0 ? extra.bet : extra.raise);
      if (raises < 3 || isRoot) list.forEach(function (f) {
        var to = cur === 0 ? rnd(f * pot) : rnd(f * cur);
        to = Math.max(to, minTo);
        if (to >= 0.67 * capTo) to = capTo;
        tos.push(to);
      });
      tos.push(capTo);
      var seen = {};
      tos.forEach(function (to) {
        to = Math.min(to, capTo);
        if (to <= cur || seen[to]) return; seen[to] = 1;
        if (to < minTo && to < capTo) return;
        var nb2 = b.slice(), ns2 = s.slice(), add2 = to - b[p]; nb2[p] = to; ns2[p] -= add2;
        add(to >= myMax ? 'allin' : (cur === 0 ? 'bet' : 'raise'), to, mk(o, nb2, ns2, Math.max(lastRaise, to - cur), raises + 1, false, false));
      });
    }
    return node;
  }
  var root = mk(spec.toAct, spec.bets.slice(), spec.stacks.slice(), spec.lastRaise || 0, spec.raises || 0, !!spec.checked, true);
  return { root: root, potCommon: potCommon, nodes: nodes, street: street };
}
function alloc(s) { var H = s.H; (function al(node) { if (node.t !== 'a') return; var n = H[node.p].n, A = node.acts.length; node.reg = new Float32Array(n * A); node.sum = new Float32Array(n * A); node.kids.forEach(al); })(s.tree.root); }
function mkSolver(spec, extra, ro) {
  var sp = {}; for (var k in spec) sp[k] = spec[k]; sp.rng = new P.RNG(1);
  var s = new S.Solver(sp); if (ro) s.ro = ro;
  if (extra) { s.tree = buildTreeX(sp, extra); s.potCommon = s.tree.potCommon; alloc(s); }
  return s;
}
function fixRoot(s, st) { var base = S.Solver.prototype.strategy; s.strategy = function (node, avg) { return node === this.tree.root ? st : base.call(this, node, avg); }; }
function brVal(s, i) { var H = s.H, b = s.br(s.tree.root, i, H[1 - i].w), tot = 0, mass = 0, h; for (h = 0; h < H[i].n; h++) tot += H[i].w[h] * b[h];
  var cm = s.compat(0, H[1].w); for (h = 0; h < H[0].n; h++) mass += H[0].w[h] * cm[h]; return tot / mass; }
function countActs(node) { var n = 0; (function c(x) { if (x.t !== 'a') return; n++; x.kids.forEach(c); })(node); return n; }
/* opponent's reach-weighted frequency of using the inserted size(s) (actions whose `to` is not in tree A at the same node) */
function extraUse(sB, treeA) {
  var used = 0, tot = 0, opp = 1 - sB.tree.root.p;
  function walk(nb, na, rO) {
    if (nb.t !== 'a') return;
    var st = sB.strategy(nb, true), A = nb.acts.length, n = sB.H[nb.p].n;
    var aTos = na ? na.acts.map(function (x) { return x.kind + x.to; }) : [];
    for (var a = 0; a < A; a++) {
      var r2 = new Float64Array(n), m = 0;
      for (var h = 0; h < n; h++) { r2[h] = nb.p === opp ? rO[nb.p][h] * st[h * A + a] : rO[nb.p][h] * st[h * A + a]; m += r2[h]; }
      if (nb.p === opp && nb.acts[a].kind !== 'fold' && nb.acts[a].kind !== 'check' && nb.acts[a].kind !== 'call') {
        if (aTos.indexOf(nb.acts[a].kind + nb.acts[a].to) < 0) used += m;
      }
      if (nb.p === opp) tot += m;
      var ka = null; if (na) for (var q = 0; q < na.acts.length; q++) if (na.acts[q].kind === nb.acts[a].kind && na.acts[q].to === nb.acts[a].to) ka = na.kids[q];
      var nr = [rO[0], rO[1]]; nr[nb.p] = r2; walk(nb.kids[a], ka, nr);
    }
  }
  walk(sB.tree.root, treeA.root, [sB.H[0].w, sB.H[1].w]);
  return tot > 0 ? used / tot : 0;
}
[2, 3].forEach(function (street) {
  spots[street].forEach(function (spec, si) {
    var me = spec.toAct, opp = 1 - me, pot = spec.pot, bb = spec.bb;
    var sA = mkSolver(spec, null, null); sA.run(IT, 0);
    var stA = sA.strategy(sA.tree.root, true), gA = pot - brVal(sA, opp), gapA = (brVal(sA, me) + brVal(sA, opp) - pot) / pot;
    var cand = [];
    BETX[street].forEach(function (x) { if (SIZES[street].bet.indexOf(x) < 0) cand.push({ bet: [x], raise: [], name: 'bet ' + x + 'p' }); });
    RAISEX.forEach(function (m) { cand.push({ bet: [], raise: [m], name: 'raise ' + m + 'x' }); });
    cand.forEach(function (ex) {
      ex.p = opp;
      var tB = buildTreeX(spec, ex);
      if (tB.nodes === sA.tree.nodes) return; // size collapses onto an existing one (e.g. all-in at low SPR)
      var sB = mkSolver(spec, ex, sA.ro); sB.run(IT, 0);
      var gB = pot - brVal(sB, opp), gapB = (brVal(sB, me) + brVal(sB, opp) - pot) / pot;
      var sBA = mkSolver(spec, ex, sA.ro); fixRoot(sBA, stA); sBA.run(IT, 0);
      var gBA = pot - brVal(sBA, opp);
      // also: Elite's tree-A root vs tree-A value (how much x is worth to the opponent at all)
      print('TR ' + JSON.stringify({ street: street, spot: si, x: ex.name, potBB: +(pot / bb).toFixed(1), spr: +(Math.min(spec.stacks[0], spec.stacks[1]) / pot).toFixed(2),
        eliteOOP: me === 0, facing: spec.bets[opp] > spec.bets[me], nodesA: sA.tree.nodes, nodesB: tB.nodes,
        costBB: +((gB - gBA) / bb).toFixed(4), costPot: +((gB - gBA) / pot).toFixed(5), shiftA_B: +((gA - gB) / pot).toFixed(5),
        gapA: +gapA.toFixed(5), gapB: +gapB.toFixed(5), useX: +extraUse(sB, sA.tree).toFixed(4) }));
    });
  });
});
print('DONE spots turn ' + spots[2].length + ' river ' + spots[3].length);
