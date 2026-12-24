/* Offline 5-handed preflop equilibrium solver for the Elite tier.
   External-sampling Monte Carlo CFR (Lanctot et al. 2009) with linear discounting (Brown & Sandholm 2019) over a
   5-max preflop action tree, information sets = (node, 169 hand class). Cards are actually dealt each iteration, so
   blockers and card removal between players are exact. Terminal values:
     - everyone else folds: win the pot;
     - all-in showdown: class-vs-class equity (2 players exact matrix, 3+ players a Bradley-Terry combination);
     - a flop is seen with chips behind: pot x equity, scaled by an equity-realisation factor that depends on
       position (in position realises more), hand type (suited/connected/pairs realise more) and the
       stack-to-pot ratio (shallow pots realise close to raw equity).
   Tree: UTG/CO/BTN open-raise or jam (no open limps), SB can also limp, BB can check/iso/jam vs a limp;
   facing an open: fold/call/3-bet/jam (squeezes size up per caller); facing a 3-bet: fold/call/4-bet/jam;
   facing a 4-bet: fold/call/jam; at most 3 players see a flop; non-all-in raises only while they are < 42% of
   the stack.  usage: jsc sim/solve_preflop.js -- stack=20 ante=0 iters=4000000 seed=1 > /tmp/pf_20_0.json
   Stage 2.1: n=<seats> (default 5; 2 = heads-up (M0 fixes: SB in position postflop); 6..10 = n-max tree: seats 0..n-3 open-raise/jam, n-2 = SB, n-1 = BB; n=5 output is
   bit-identical to the original 5-max solver) and br=<deals> (after solving, a sampled best response against the
   average strategy, per seat: in-sample and held-out gain in bb/hand; written to out.br). */
['js/core/rng.js', 'js/core/cards.js', 'js/ai/preflop_data.js'].forEach(function (f) { load(f); });
var P = globalThis.Poker, C = P.Cards, D = P.PreflopData;
var args = {};
(typeof arguments !== 'undefined' ? arguments : typeof scriptArgs !== 'undefined' ? scriptArgs : []).forEach(function (a) { var kv = a.split('='); args[kv[0]] = kv[1]; });
var NP = +(args.n || 5), S = +(args.stack || 20), ANTE = +(args.ante || 0), ITERS = +(args.iters || 2000000), rng = new P.RNG(+(args.seed || 1));

// ---- equity matrix
var M = new Float32Array(169 * 169);
(function () { var A = '0123456789abcdefghijklmnopqrstuvwxyz', s = D.matrix; for (var i = 0; i < 169 * 169; i++) M[i] = (A.indexOf(s[2 * i]) * 36 + A.indexOf(s[2 * i + 1])) / 1000; })();

// ---- sizes (in bb)
var OPEN = S <= 12 ? 2.0 : S <= 25 ? 2.1 : S <= 45 ? 2.3 : 2.5;
// Phase 2 (BB defence): open=<bb> overrides the open-raise size at depths > 45bb (default 2.5; Pluribus opens 2.0-2.25bb);
// oc=1 lets the BB overcall a single raise after one cold call (3-way flop; default 0 = at most 2 players in a single-raised
// pot); oop=<x> is the out-of-position realisation penalty at full SPR (default 0.12, i.e. factor 0.88)
var OC = +(args.oc || 0), OOP = args.oop !== undefined ? +args.oop : 0.12;
if (args.open && S > 45) OPEN = +args.open;
var SB_OPEN = S <= 15 ? 2.5 : 3.0, ISO = S <= 15 ? 3.0 : 3.5;
// M0 fixes: sbopen=<bb> / iso=<bb> override the SB open / BB iso-raise sizes (heads-up charts; default sizes unchanged)
if (args.sbopen) SB_OPEN = +args.sbopen;
if (args.iso) ISO = +args.iso;
var RAISE_CAP = 0.42;
// v3-preflop: ip= (in-position bonus at full SPR, default 0.07), kip= (realisation slope of the last player to act, default
// kappa), hf= (weight of the class playability term HF - 1, default 1), hv=<json file of 169 values replacing HF - 1>. See
// research/v3/preflop.md
// fit=1 = the model shipped with P.PreSolver (js/ai/solver.js FIT) incl. its multiway share correction, but WITHOUT its cold-caller and multiway realisation terms (cold, mwO, mwD): charts solved like this call far too much behind a raise. Port those terms before using it for shipped charts
var FITM = null; if (+args.fit) { load('js/ai/ranges.js'); load('js/ai/solver.js'); FITM = P.PreSolver.model(); ['ip', 'kappa', 'kip', 'sprd'].forEach(function (k) { args[k] = FITM[k]; }); OOP = FITM.oop; }
var IPB = args.ip !== undefined ? +args.ip : 0.07, HFW = +(args.hf || 1);
var KAPPA = +(args.kappa || 1.15), SPRD = +(args.sprd || 3.5); // how strongly realisation tracks equity // non-all-in raises allowed while raise-to < 42% of stack
var KIP = args.kip !== undefined ? +args.kip : KAPPA;
var SBi = NP - 2, BBi = NP - 1;
// postflop order: SB, BB, UTG, CO, BTN
var POST = []; for (var ps = 0; ps < NP; ps++) POST.push(ps < SBi ? ps + 2 : ps - SBi); // POST[seat] = postflop acting index (higher = later = more in position); n=5: [2,3,4,0,1]
// M0 fixes: heads-up (n=2) the SB is the button and acts last postflop (the n-max formula would put it first)
if (NP === 2) POST = [1, 0];

// ---- realisation factor per class
var HF = new Float32Array(169);
for (var c = 0; c < 169; c++) {
  var hi = C.CLASS_HI[c], lo = C.CLASS_LO[c], gap = hi - lo, f = 1;
  if (C.CLASS_PAIR[c]) f += 0.03;
  else {
    if (C.CLASS_SUITED[c]) f += 0.05;
    f += gap === 1 ? 0.03 : gap === 2 ? 0.018 : gap === 3 ? 0.008 : 0;
    if (!C.CLASS_SUITED[c] && gap >= 4 && hi < 11) f -= 0.05;
    if (hi >= 10 && lo >= 9) f += 0.02; // broadways make top pairs with good kickers
  }
  HF[c] = 1 + HFW * (f - 1);
}
if (FITM) FITM.hv.forEach(function (v, i) { HF[i] = 1 + v; });
else if (args.hv) JSON.parse(read(args.hv)).forEach(function (v, i) { HF[i] = 1 + v; });

// ---- tree
var nodes = [], NA = 4;
function State() {}
function clone(s) { return { c: s.c.slice(), fold: s.fold.slice(), allin: s.allin.slice(), acted: s.acted.slice(), vol: s.vol.slice(), cur: s.cur, level: s.level, p: s.p, hist: s.hist.slice() }; }
function nextToAct(s, from) {
  for (var k = 1; k <= NP; k++) {
    var q = (from + k) % NP;
    if (s.fold[q] || s.allin[q]) continue;
    if (!s.acted[q] || s.c[q] < s.cur) return q;
  }
  return -1;
}
function live(s) { var n = 0; for (var q = 0; q < NP; q++) if (!s.fold[q]) n++; return n; }
function matched(s, except) { var n = 0; for (var q = 0; q < NP; q++) if (q !== except && !s.fold[q] && s.c[q] === s.cur && s.cur > 0) n++; return n; }

function build(s) {
  // terminal?
  if (live(s) === 1) return { term: 'win', c: s.c.slice(), fold: s.fold.slice() };
  var p = nextToAct(s, s.p);
  if (p < 0) {
    var anyAllin = false, withChips = 0;
    for (var q = 0; q < NP; q++) if (!s.fold[q]) { if (s.allin[q]) anyAllin = true; else withChips++; }
    return { term: anyAllin || withChips <= 1 ? 'allin' : 'flop', c: s.c.slice(), fold: s.fold.slice(), cur: s.cur };
  }
  var node = { id: nodes.length, p: p, acts: [], kids: [], key: s.hist.join('') };
  nodes.push(node);
  var toCall = s.cur - s.c[p], acts = [];
  function push(t, to) { acts.push({ t: t, to: to }); }
  if (s.level === 0) {
    if (p < SBi) { push('f'); push('r', OPEN); push('a', S); }
    else if (p === SBi) { push('f'); push('c', 1); push('r', SB_OPEN); push('a', S); }
    else { push('c', 1); push('r', ISO); push('a', S); } // BB vs limp
  } else {
    push('f');
    var nm = matched(s, p);
    var canCall = s.cur >= S ? nm <= 2 : (s.level === 1 ? nm <= 1 || (OC && p === BBi && nm <= 2) : s.vol[p] && nm <= 2);
    if (canCall) push('c', s.cur);
    if (s.cur < S) {
      var to = 0;
      if (s.level === 1) to = (p < SBi ? 3.0 : 3.7) * s.cur + (nm - 1) * s.cur;  // nm-1 = callers besides opener
      else if (s.level === 2) to = 2.2 * s.cur;
      if (to > 0 && to < RAISE_CAP * S) push('r', Math.round(to * 10) / 10);
      push('a', S);
    }
  }
  node.acts = acts;
  acts.forEach(function (a) {
    var n = clone(s);
    n.p = p;
    n.hist.push(a.t);
    if (a.t === 'f') { n.fold[p] = true; n.acted[p] = true; }
    else if (a.t === 'c') { n.c[p] = Math.min(S, a.to); n.acted[p] = true; if (a.to > 1 || p !== BBi) n.vol[p] = true; if (n.c[p] >= S) n.allin[p] = true; }
    else {
      n.c[p] = a.to; n.cur = a.to; n.level++; n.vol[p] = true;
      for (var q = 0; q < NP; q++) n.acted[q] = false;
      n.acted[p] = true;
      if (a.to >= S) n.allin[p] = true;
    }
    node.kids.push(build(n));
  });
  return node;
}
function fill(v) { var a = []; for (var q = 0; q < NP; q++) a.push(v); return a; }
var c0 = fill(0); c0[SBi] = 0.5; c0[BBi] = 1;
var root = build({ c: c0, fold: fill(false), allin: fill(false), acted: fill(false), vol: fill(false), cur: 1, level: 0, p: BBi, hist: [] });
var NN = nodes.length;
var REG = new Float64Array(NN * 169 * NA), SUM = new Float64Array(NN * 169 * NA);

// ---- terminal utility for seat i given classes cl
function eqShares(players, cl) {
  var k = players.length, out = new Array(k);
  if (k === 2) { var e = M[cl[players[0]] * 169 + cl[players[1]]]; out[0] = e; out[1] = 1 - e; return out; }
  // Bradley-Terry: log-strength = mean pairwise logit
  var ls = [], tot = 0;
  for (var a = 0; a < k; a++) {
    var s = 0;
    for (var b = 0; b < k; b++) if (b !== a) { var m = Math.min(0.995, Math.max(0.005, M[cl[players[a]] * 169 + cl[players[b]]])); s += Math.log(m / (1 - m)); }
    ls.push(Math.exp(s / (k - 1) * 0.9)); tot += ls[a];
  }
  for (a = 0; a < k; a++) out[a] = ls[a] / tot;
  if (FITM) { tot = 0; for (a = 0; a < k; a++) { out[a] = P.PreSolver.mwShare(out[a], k); tot += out[a]; } for (a = 0; a < k; a++) out[a] /= tot; }
  return out;
}
function util(t, i, cl) {
  var pot = ANTE, q;
  for (q = 0; q < NP; q++) pot += t.c[q];
  var cost = t.c[i] + (i === BBi ? ANTE : 0);
  if (t.fold[i]) return -cost;
  if (t.term === 'win') return pot - cost;
  var pl = [];
  for (q = 0; q < NP; q++) if (!t.fold[q]) pl.push(q);
  var sh = eqShares(pl, cl);
  if (t.term === 'flop') {
    // equity realisation: in position realises more, weak hands realise much less (they get bluffed off /
    // can't continue), suited/connected hands more; the effect fades as the stack-to-pot ratio shrinks
    var spr = (S - t.cur) / pot, d = Math.min(1, spr / SPRD), mw = pl.length > 2 ? 0.92 : 1, eAvg = 1 / pl.length;
    var lastPos = -1; pl.forEach(function (x) { if (POST[x] > lastPos) lastPos = POST[x]; });
    var w = 0, mine = 0;
    pl.forEach(function (x, k) {
      var pos = POST[x] === lastPos ? 1 + IPB * d : (1 - OOP * d) * mw;
      var R = pos * Math.max(0.3, 1 + d * ((POST[x] === lastPos ? KIP : KAPPA) * (sh[k] - eAvg) + (HF[cl[x]] - 1)));
      var v = sh[k] * R; w += v; if (x === i) mine = v;
    });
    return pot * mine / w - cost;
  }
  return pot * sh[pl.indexOf(i)] - cost;
}

// ---- MCCFR
var cl = fill(0), used = new Uint8Array(52);
function deal() {
  used.fill(0);
  for (var q = 0; q < NP; q++) {
    var a, b;
    do { a = rng.int(52); } while (used[a]); used[a] = 1;
    do { b = rng.int(52); } while (used[b]); used[b] = 1;
    cl[q] = C.classOf(a, b);
  }
}
var sig = new Float64Array(NA);
function strat(base, A, out) {
  var tot = 0, a;
  for (a = 0; a < A; a++) { var r = REG[base + a]; out[a] = r > 0 ? r : 0; tot += out[a]; }
  for (a = 0; a < A; a++) out[a] = tot > 0 ? out[a] / tot : 1 / A;
}
function walk(node, i) {
  if (node.term) return util(node, i, cl);
  var A = node.acts.length, base = (node.id * 169 + cl[node.p]) * NA, st = new Float64Array(A);
  strat(base, A, st);
  if (node.p === i) {
    var v = new Float64Array(A), ev = 0, a;
    for (a = 0; a < A; a++) { v[a] = walk(node.kids[a], i); ev += st[a] * v[a]; }
    for (a = 0; a < A; a++) REG[base + a] += v[a] - ev;
    return ev;
  }
  for (var b = 0; b < A; b++) SUM[base + b] += st[b];
  var u = rng.next(), k = 0;
  while (k < A - 1 && (u -= st[k]) > 0) k++;
  return walk(node.kids[k], i);
}
var t0 = Date.now(), DISC = 100000;
for (var it = 1; it <= ITERS; it++) {
  deal();
  walk(root, it % NP);
  if (it % DISC === 0) { var kk = it / DISC, df = kk / (kk + 1); for (var z = 0; z < REG.length; z++) { REG[z] *= df; SUM[z] *= df; } }
}
var secs = (Date.now() - t0) / 1000;

// ---- extract: average strategy and reach (to prune rarely reached nodes)
function avg(node, c, out) {
  var A = node.acts.length, base = (node.id * 169 + c) * NA, tot = 0, a;
  for (a = 0; a < A; a++) tot += SUM[base + a];
  for (a = 0; a < A; a++) out[a] = tot > 0 ? SUM[base + a] / tot : 1 / A;
}
var reach = new Float64Array(NN);
(function rr(node, pr) {
  if (node.term) return;
  reach[node.id] += pr;
  var A = node.acts.length, tmp = new Float64Array(A), ws = new Float64Array(A), tw = 0;
  for (var c2 = 0; c2 < 169; c2++) {
    avg(node, c2, tmp); var w = C.CLASS_COMBOS[c2] / 1326;
    for (var a = 0; a < A; a++) ws[a] += w * tmp[a];
  }
  for (var a2 = 0; a2 < A; a2++) rr(node.kids[a2], pr * ws[a2]);
})(root, 1);
var DIG = '0123456789abcdefghijklmnopqrstuvwxyz';
var out = { n: NP, stack: S, ante: ANTE, open: OPEN, sbOpen: SB_OPEN, iso: ISO, iters: ITERS, secs: Math.round(secs), nodes: {} };
if (OC || OOP !== 0.12) { out.oc = OC; out.oop = OOP; }
if (IPB !== 0.07 || KIP !== 1.15 || HFW !== 1 || args.hv) { out.oc = OC; out.oop = OOP; out.ip = IPB; out.kappa = KAPPA; out.kip = KIP; out.sprd = SPRD; out.hf = HFW; }
var kept = 0;
nodes.forEach(function (node) {
  if (reach[node.id] < 0.0004) return;
  kept++;
  var A = node.acts.length, s = '', tmp = new Float64Array(A);
  for (var c3 = 0; c3 < 169; c3++) {
    avg(node, c3, tmp);
    // quantise to 35ths, last action implied
    var left = 35;
    for (var a = 0; a < A - 1; a++) { var qv = Math.min(left, Math.round(tmp[a] * 35)); s += DIG[qv]; left -= qv; }
  }
  out.nodes[node.key] = [node.acts.map(function (a) { return a.t + (a.t === 'r' ? a.to : ''); }).join(' '), s, +reach[node.id].toFixed(4)];
});
out.kept = kept; out.total = NN;
if (NP === 5) delete out.n; // keep 5-max output byte-identical to the original solver

/* ---- convergence: sampled best response (Stage 2.1). For seat i, every infoset is (public node, i's class), so given
   sampled deals the best response is a tree DP per class: W[t][c] = sum over deals with i holding c of
   (opponents' average-strategy reach to terminal t) x u_i(t); BR(c) = max at i's nodes, sum elsewhere. In-sample the
   max over noisy estimates is biased up; the held-out number picks the BR policy on sample A and evaluates it on an
   independent sample B (a lower bound on the true gain, up to noise). gain = BR value - value of the average strategy. */
if (+(args.br || 0) > 0) {
  var BRN = +args.br, BRMIN = +(args.brmin || 0.005), brRng = new P.RNG(+(args.seed || 1) * 7919 + 17), avgCache = {};
  var terms = []; (function tt(node) { if (node.term) { node.tid = terms.length; terms.push(node); return; } node.kids.forEach(tt); })(root);
  function avgOf(node, c) { var k = node.id * 169 + c; if (avgCache[k]) return avgCache[k]; var o = new Float64Array(node.acts.length); avg(node, c, o); avgCache[k] = o; return o; }
  function dealBR() {
    used.fill(0);
    for (var q = 0; q < NP; q++) { var a, b; do { a = brRng.int(52); } while (used[a]); used[a] = 1; do { b = brRng.int(52); } while (used[b]); used[b] = 1; cl[q] = C.classOf(a, b); }
  }
  function accum(i, W, stat) { // one sampled deal: W[t*169+c] += pi_-i * u; stat.v += pi_i * pi_-i * u
    var ci = cl[i];
    (function go(node, po, pm) {
      if (node.term) { var u = util(node, i, cl); W[node.tid * 169 + ci] += po * u; stat.v += po * pm * u; return; }
      var st = avgOf(node, cl[node.p]), A = node.acts.length;
      for (var a = 0; a < A; a++) {
        if (node.p === i) go(node.kids[a], po, pm * st[a]);
        else if (st[a] > BRMIN) go(node.kids[a], po * st[a], pm); // opponent branches below BRMIN are skipped (same truncation for BR and average strategy)
      }
    })(root, 1, 1);
  }
  function dp(i, W, c, pol, usePol) { // BR value for class c (pol records / applies argmax per node)
    return (function go(node) {
      if (node.term) return W[node.tid * 169 + c];
      var A = node.acts.length, a;
      if (node.p === i) {
        if (usePol) return go(node.kids[pol[node.id * 169 + c]]);
        var best = -1e18, ba = 0; for (a = 0; a < A; a++) { var v = go(node.kids[a]); if (v > best) { best = v; ba = a; } }
        pol[node.id * 169 + c] = ba; return best;
      }
      var s2 = 0; for (a = 0; a < A; a++) s2 += go(node.kids[a]); return s2;
    })(root);
  }
  var tb0 = Date.now(), brOut = { deals: BRN, seats: [] }, gIn = 0, gOut = 0;
  for (var bi = 0; bi < NP; bi++) {
    var WA = new Float64Array(terms.length * 169), WB = new Float64Array(terms.length * 169), sA = { v: 0 }, sB = { v: 0 }, pol = new Uint8Array(NN * 169);
    for (var d1 = 0; d1 < BRN; d1++) { dealBR(); accum(bi, WA, sA); }
    for (var d2 = 0; d2 < BRN; d2++) { dealBR(); accum(bi, WB, sB); }
    var brA = 0, brB = 0;
    for (var c4 = 0; c4 < 169; c4++) { brA += dp(bi, WA, c4, pol, false); brB += dp(bi, WB, c4, pol, true); }
    var eqA = sA.v / BRN, inS = brA / BRN - eqA, held = brB / BRN - sB.v / BRN;
    gIn += inS; gOut += held;
    brOut.seats.push({ seat: bi, ev: +eqA.toFixed(4), gainIn: +inS.toFixed(4), gainHeld: +held.toFixed(4) });
  }
  brOut.nashConvIn = +gIn.toFixed(4); brOut.nashConvHeld = +gOut.toFixed(4); brOut.secs = Math.round((Date.now() - tb0) / 1000);
  out.br = brOut;
}
print(JSON.stringify(out));
