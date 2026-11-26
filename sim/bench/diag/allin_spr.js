/* M0 fixes: should all-in be a bet/raise option of the real-time solver at every stack-to-pot ratio? (js/ai/solver.js JAM_MAX)
   jsc sim/bench/diag/allin_spr.js -- depth=200 hands=200 spots=6 seed=1 sprs=1.5,3,6,12,30,80 jm=1.5,2,3,4,6 refit=500 caps=1 streets=1,2,3
   Collects real heads-up Elite decision spots (Elite vs Advanced, det mode, no bet facing at the root) at `depth`, then for
   each spot and each stack-to-pot ratio (both stacks behind set to spr x pot) solves the subgame with
     old      all-in always offered (jamMax = Infinity, the tree before the fix), Elite's det-mode iteration cap
     jm<x>    all-in only when it adds <= x times the pot after a call (bet: x pot), same iterations
   and scores every candidate in the FULL tree (all-in everywhere): each player p's nodes are fixed to the candidate's
   strategy wherever the candidate has the same action (all-ins it lacks get probability 0; nodes behind an opponent
   all-in it never modelled are left free, as the real bot re-solves when that happens), the full tree is re-solved
   (`refit` iterations) and p's guaranteed value G (pot share minus the opponent's best response) is compared with a
   free full-tree solve:  gLoss = G(free) - G(candidate), % of the root pot, per player (0 = OOP, 1 = IP).
   Also: each candidate's root all-in frequency, its own exploitability (% pot) and solve time.
   Output: "AS {...}" lines, then "SUM" lines (mean gLoss per candidate and spr band). */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), S = P.Solver;
var DEPTH = +(A.depth || 200), HANDS = +(A.hands || 200), SPOTS = +(A.spots || 6), REFIT = +(A.refit || 500), CAPM = +(A.caps || 1);
var SPRS = (A.sprs || '1.5,3,6,12,30,80').split(',').map(Number), JM = (A.jm || '1.5,2,3,4,6').split(',').map(Number);
var CAPS = P.Elite.CONFIG.search.iterCap.decide, STREETS = (A.streets || '1,2,3').split(',').map(Number);
var spots = { 1: [], 2: [], 3: [] }, busy = false, seen = {};
P.EliteBench = { iterCap: true, capScale: 0.35 };
P.EliteDiag = { onSolve: function (s, spec, t) {
  if (busy || t.kind !== 'decide') return;
  var st = s.tree.street; if (spots[st].length >= SPOTS) return;
  if (spec.bets[0] || spec.bets[1]) return; // no bet facing: the stacks can be rescaled freely
  var key = spec.board.join(',') + '|' + spec.pot + '|' + spec.toAct; if (seen[key]) return; seen[key] = 1;
  var sp = {}, k; for (k in spec) sp[k] = spec[k];
  sp.ranges = [Float32Array.from(spec.ranges[0]), Float32Array.from(spec.ranges[1])]; sp.lock = null; sp.must = null; sp.gadget = null; sp.cancel = null;
  sp.extraTo = null; sp.msBudget = 0; sp.wantBR = undefined; sp.wantEV = undefined;
  spots[st].push(sp);
} };
var g = DX.makeGame(P, { seed: (+(A.seed || 1)) * 7919 + DEPTH, tiers: ['elite', 'advanced'], depth: DEPTH, scale: 0.35 });
for (var hn = 0; hn < HANDS && STREETS.some(function (s) { return spots[s].length < SPOTS; }); hn++) DX.playHand(P, g, DEPTH, null);
P.EliteDiag = null; P.EliteBench = null;

function mk(spec, o) { var sp = {}, k; for (k in spec) sp[k] = spec[k]; for (k in o) sp[k] = o[k]; sp.rng = new P.RNG(1); return new S.Solver(sp); }
function mass(s) { var cm = s.compat(0, s.H[1].w), m = 0; for (var h = 0; h < s.H[0].n; h++) m += s.H[0].w[h] * cm[h]; return m; }
function pot(s) { return s.potCommon + s.spec.bets[0] + s.spec.bets[1]; }
function guaranteed(s, p) { var o = 1 - p, b = s.br(s.tree.root, o, s.H[p].w), v = 0; for (var h = 0; h < s.H[o].n; h++) v += s.H[o].w[h] * b[h]; return (pot(s) * mass(s) - v) / mass(s); }
/* fix player p's nodes of the full tree `ref` to the candidate's strategy (actions matched by kind and size) */
function lockTo(cand, ref, p) {
  (function w(a, b) {
    if (!a || !b || a.t !== b.t) return;
    if (a.t === 'c') { for (var i = 0; i < b.kids.length; i++) w(a.kids[i], b.kids[i]); return; }
    if (a.t !== 'a') return;
    var map = b.acts.map(function (x) { for (var j = 0; j < a.acts.length; j++) if (a.acts[j].kind === x.kind && a.acts[j].to === x.to) return j; return -1; });
    if (b.p === p) {
      var st = cand.strategy(a, true), Aa = a.acts.length, Ab = b.acts.length, n = cand.H[p].n, f = new Float64Array(n * Ab);
      for (var h = 0; h < n; h++) { var tot = 0; for (var k = 0; k < Ab; k++) if (map[k] >= 0) { f[h * Ab + k] = st[h * Aa + map[k]]; tot += f[h * Ab + k]; } if (tot > 0) for (k = 0; k < Ab; k++) f[h * Ab + k] /= tot; else for (k = 0; k < Ab; k++) f[h * Ab + k] = 1 / Ab; }
      b.fixed = f;
    }
    for (var k2 = 0; k2 < b.kids.length; k2++) if (map[k2] >= 0) w(a.kids[map[k2]], b.kids[k2]);
  })(cand.tree.root, ref.tree.root);
}
function rootJam(s) { var R = s.tree.root, st = s.strategy(R, true), A2 = R.acts.length, H = s.H[R.p], j = -1, v = 0, m = 0;
  R.acts.forEach(function (x, i) { if (x.kind === 'allin') j = i; }); if (j < 0) return 0;
  for (var h = 0; h < H.n; h++) { v += H.w[h] * st[h * A2 + j]; m += H.w[h]; } return v / m; }

var names = ['old'].concat(JM.map(function (x) { return 'jm' + x; })), acc = {};
STREETS.forEach(function (street) {
  spots[street].forEach(function (spec0, si) {
    SPRS.forEach(function (spr) {
      var t0 = Date.now(), spec = {}, k; for (k in spec0) spec[k] = spec0[k];
      var st = Math.round(spr * spec.pot); spec.stacks = [st, st];
      var cap = Math.round(CAPS[street] * CAPM), r = { street: street, spot: si, spr: spr, potBB: +(spec.pot / 50).toFixed(1) };
      var free = mk(spec, { jamMax: Infinity }); free.run(REFIT, 0);
      var Gf = [guaranteed(free, 0), guaranteed(free, 1)], P0 = pot(free);
      r.freeJam = +rootJam(free).toFixed(3); r.freeExplPct = +(100 * free.exploitability()).toFixed(2);
      names.forEach(function (nm) {
        var jm = nm === 'old' ? Infinity : +nm.slice(2), c = mk(spec, { jamMax: jm }), t1 = Date.now(); c.run(cap, 0);
        var o = { ms: Date.now() - t1, nodes: c.tree.nodes, jam: +rootJam(c).toFixed(3), explPct: +(100 * c.exploitability()).toFixed(2), gLoss: [] };
        for (var p = 0; p < 2; p++) { var z = mk(spec, { jamMax: Infinity }); lockTo(c, z, p); z.run(REFIT, 0); o.gLoss.push(+(100 * (Gf[p] - guaranteed(z, p)) / P0).toFixed(3)); }
        r[nm] = o;
        var band = spr <= 2 ? 'spr<=2' : spr <= 4 ? 'spr3-4' : spr <= 8 ? 'spr6-8' : spr <= 15 ? 'spr12' : 'spr30+', key = nm + '|' + band;
        var a = acc[key] || (acc[key] = { n: 0, g: 0, g2: 0, e: 0, ms: 0 }), gl = (o.gLoss[0] + o.gLoss[1]) / 2; a.n++; a.g += gl; a.g2 += gl * gl; a.e += o.explPct; a.ms += o.ms;
      });
      r.secs = Math.round((Date.now() - t0) / 1000);
      print('AS ' + JSON.stringify(r));
    });
  });
});
Object.keys(acc).sort().forEach(function (key) { var a = acc[key], m = a.g / a.n, sd = Math.sqrt(Math.max(0, a.g2 / a.n - m * m)); print('SUM ' + key + ' n=' + a.n + ' gLoss%pot=' + m.toFixed(3) + ' +-' + (1.96 * sd / Math.sqrt(a.n)).toFixed(3) + ' expl%=' + (a.e / a.n).toFixed(2) + ' ms=' + Math.round(a.ms / a.n)); });
print('DONE');
