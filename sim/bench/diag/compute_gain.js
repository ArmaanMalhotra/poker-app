/* v3-compute: what more solver time buys, and what to spend it on (iterations, hands per side, run-outs).
   jsc sim/bench/diag/compute_gain.js -- n=6 depth=20 hands=40 seed=1 frac=0.4 [kinds=decide,obs,decide3] [max=12]
   Elite tables are played with cheap deterministic solves; a sample of the real solve specs is re-solved under several
   settings and each ROOT policy is scored inside a much bigger reference solve (all hands, 4x run-outs, many iterations):
     loss  = EV the acting range gives up with this root policy at the reference's action values (bb per decision)
     dbr   = how much more a best-responding opponent earns when the reference's root is replaced by it (bb; heads-up only)
     own   = the same loss for the bot's real hand only (decision solves)
   One "CG {json}" line per spec and setting; summarise with compute_gain.py. */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), S = P.Solver, NC = 1326;
P.EliteBench = { iterCap: true, capScale: 0.25 };
var N = +(A.n || 6), DEPTH = +(A.depth || 20), HANDS = +(A.hands || 40), FR = +(A.frac || 0.4), MAX = +(A.max || 12), KINDS = (A.kinds || 'decide,obs,decide3').split(',');
var STS = (A.streets || '1,2,3').split(',').map(Number), QUICK = A.quick === '1'; // quick=1: 0.5x/1x/2x/4x of 120 iterations, hand counts only (about 2 minutes a job)
var REFIT = +(A.refit || 1500), REF3 = +(A.refit3 || 500), pick = new P.RNG((+(A.seed || 1) * 7919) >>> 0), specs = [], seen = {};
function take(k, spec, own) { if (KINDS.indexOf(k) < 0 || STS.indexOf(spec.board.length - 2) < 0 || pick.next() > FR) return; var key = k + spec.board.length; seen[key] = (seen[key] || 0) + 1; if (seen[key] > MAX / 3) return;
  var c = {}; for (var q in spec) c[q] = spec[q]; c.ranges = spec.ranges.map(function (r) { return Float32Array.from(r); }); delete c.rng; c.lock = null; specs.push({ k: k, spec: c, own: own }); }
S.provider = function (spec, three) {
  var D = P.EliteDiag; if (spec.nway) return null;
  var forced = (spec.must || []).some(function (m) { return m >= 0; });
  if (three) take('decide3', spec, D.combo); else if (!forced) take(D.kind === 'obs' ? 'obs' : 'decide', spec, D.kind === 'obs' ? -1 : D.combo);
  return null;
};
P.EliteDiag = {};
var g = DX.makeGame(P, { seed: (+(A.seed || 1)) * 131 + N * 7 + DEPTH, tiers: A.mixed ? DX.mixedTiers(N, 2, 0) : new Array(N).fill(0).map(function (_, i) { return i % 2 ? (i % 3 ? 'advanced' : 'beginner') : 'elite'; }), depth: DEPTH });
for (var i = 0; i < HANDS && specs.length < MAX; i++) DX.playHand(P, g, DEPTH, null);
S.provider = null; P.EliteDiag = null;

function mk(x, o, seed) { var sp = {}; for (var q in x.spec) sp[q] = x.spec[q]; for (q in o) if (q !== 'it') sp[q] = o[q]; sp.rng = new P.RNG(seed); return x.k === 'decide3' ? new S.Solver3(sp) : new S.Solver(sp); }
function node(s) { return s.tree.cur || s.tree.root; }
function pol(s) { var R = node(s), H = s.H[R.p], a = R.acts.length, st = s.strategy ? s.strategy(R, true) : S.regMatch(R.sum, H.n, a); return { map: H.map, st: st, A: a }; }
function onRef(ref, p) { // policy over the reference's hands
  var H = ref.H[node(ref).p], A = p.A, o = new Float64Array(H.n * A);
  for (var h = 0; h < H.n; h++) { var m = p.map[H.combo[h]]; for (var a = 0; a < A; a++) o[h * A + a] = m >= 0 ? p.st[m * A + a] : 1 / A; } return o; }
function avg(ps, ref) { var o = null; ps.forEach(function (p) { var q = onRef(ref, p); if (!o) o = q; else for (var i = 0; i < q.length; i++) o[i] += q[i]; }); for (var i = 0; i < o.length; i++) o[i] /= ps.length; return o; }
var bb = 50;
specs.forEach(function (x, si) {
  var three = x.k === 'decide3', refo = three ? { maxHands: 220, resid: 20, flopRunouts: 49, rivers: 0 } : { maxHands: 1326, resid: 0, flopRunouts: 196 };
  var t0 = Date.now(), ref = mk(x, refo, 99); if (three && !ref.tree.cur) return;
  ref.run(three ? REF3 : REFIT, 0); var refms = Date.now() - t0;
  var R = node(ref), H = ref.H[R.p], An = R.acts.length, Q = three ? ref.curActionEVs() : ref.rootActionEVs(), rp = pol(ref), rs = onRef(ref, rp), W = 0, h, a;
  if (!Q) return;
  for (h = 0; h < H.n; h++) W += H.w[h];
  var opp = 1 - R.p, br0 = three ? 0 : ref.brValue(opp), sum0 = R.sum;
  function score(s) {
    var L = 0, d = 0, own = null; for (h = 0; h < H.n; h++) { var l = 0, dd = 0; for (a = 0; a < An; a++) { l += (rs[h * An + a] - s[h * An + a]) * Q[a][h]; dd += Math.abs(rs[h * An + a] - s[h * An + a]); } L += H.w[h] * l; d += H.w[h] * dd / 2; if (H.combo[h] === x.own) own = l; }
    var r = { loss: +(L / W / bb).toFixed(5), l1: +(d / W).toFixed(4), own: own === null ? null : +(own / bb).toFixed(5) };
    if (!three) { R.sum = Float32Array.from(s); r.dbr = +((ref.brValue(opp) - br0) / bb).toFixed(5); R.sum = sum0; }
    return r; }
  var pot = (x.spec.pot + (three ? 0 : 0)) / bb, st = x.spec.board.length - 2;
  function out(name, it, ms, s, ex) { var r = score(s); r.name = name; r.it = it; r.ms = ms; r.k = x.k; r.st = st; r.pot = +pot.toFixed(1); r.sp = (A.seed || 1) + ':' + si; r.leaf = x.spec.leaf; r.gad = !!x.spec.gadget; r.refms = refms; r.na = An; if (ex !== undefined) r.ex = ex; print('CG ' + JSON.stringify(r)); }
  function curve(name, o, its) { var s = mk(x, o, 7), prev = 0, ms = 0; if (node(s).acts.length !== An) return; its.forEach(function (n) { var t = Date.now(); s.run(n - prev, 0); ms += Date.now() - t; prev = n; out(name, n, ms, onRef(ref, pol(s)), three ? undefined : +(s.exploitability() * pot).toFixed(4)); }); }
  if (QUICK) {
    curve('base', {}, [60, 120, 240, 480]);
    if (three) curve('mh180', { maxHands: 180, resid: 18 }, [30, 60, 120, 240]);
    else { curve('mh450', { maxHands: 450, resid: 32 }, [30, 60, 120, 240]); curve('mh600', { maxHands: 600, resid: 40 }, [30, 60, 120, 240]); curve('all', { maxHands: 1326, resid: 0 }, [15, 30, 60, 120]); }
    return;
  }
  if (three) {
    curve('base', {}, [30, 60, 120, 240, 480, 960]);
    curve('ro25', { flopRunouts: 49, rivers: 24 }, [30, 60, 120, 240]);
    curve('mh180', { maxHands: 180, resid: 18 }, [15, 30, 60, 120, 240]);
    curve('big', { maxHands: 180, resid: 18, flopRunouts: 49, rivers: 24 }, [15, 30, 60, 120]);
  } else {
    curve('base', {}, [60, 120, 240, 480, 960, 1920]);
    curve('mh450', { maxHands: 450, resid: 32 }, [30, 60, 120, 240, 480, 960]);
    curve('mh600', { maxHands: 600, resid: 40 }, [30, 60, 120, 240, 480, 960]);
    curve('all', { maxHands: 1326, resid: 0 }, [15, 30, 60, 120, 240, 480]);
    if (st === 1) curve('ro98', { flopRunouts: 98 }, [60, 120, 240, 480, 960]);
  }
  if (st === 1 || three) [[60, 3], [240, 3]].forEach(function (c) { var ps = [], t = Date.now(); for (var q = 0; q < c[1]; q++) { var s = mk(x, {}, 100 + q); s.run(c[0], 0); ps.push(pol(s)); } out('ens' + c[1], c[0], Math.round((Date.now() - t) / c[1]), avg(ps, ref)); });
});
