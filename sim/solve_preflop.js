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
   the stack.  usage: jsc sim/solve_preflop.js -- stack=20 ante=0 iters=4000000 seed=1 > /tmp/pf_20_0.json */
['js/core/rng.js', 'js/core/cards.js', 'js/ai/preflop_data.js'].forEach(function (f) { load(f); });
var P = globalThis.Poker, C = P.Cards, D = P.PreflopData;
var args = {};
(typeof arguments !== 'undefined' ? arguments : typeof scriptArgs !== 'undefined' ? scriptArgs : []).forEach(function (a) { var kv = a.split('='); args[kv[0]] = kv[1]; });
var S = +(args.stack || 20), ANTE = +(args.ante || 0), ITERS = +(args.iters || 2000000), rng = new P.RNG(+(args.seed || 1));

// ---- equity matrix
var M = new Float32Array(169 * 169);
(function () { var A = '0123456789abcdefghijklmnopqrstuvwxyz', s = D.matrix; for (var i = 0; i < 169 * 169; i++) M[i] = (A.indexOf(s[2 * i]) * 36 + A.indexOf(s[2 * i + 1])) / 1000; })();

// ---- sizes (in bb)
var OPEN = S <= 12 ? 2.0 : S <= 25 ? 2.1 : S <= 45 ? 2.3 : 2.5;
var SB_OPEN = S <= 15 ? 2.5 : 3.0, ISO = S <= 15 ? 3.0 : 3.5;
var RAISE_CAP = 0.42;
var KAPPA = +(args.kappa || 1.15), SPRD = +(args.sprd || 3.5); // how strongly realisation tracks equity // non-all-in raises allowed while raise-to < 42% of stack
var SBi = 3, BBi = 4;
// postflop order: SB, BB, UTG, CO, BTN
var POST = [2, 3, 4, 0, 1]; // POST[seat] = postflop acting index (higher = later = more in position)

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
  HF[c] = f;
}

// ---- tree
var nodes = [], NA = 4;
function State() {}
function clone(s) { return { c: s.c.slice(), fold: s.fold.slice(), allin: s.allin.slice(), acted: s.acted.slice(), vol: s.vol.slice(), cur: s.cur, level: s.level, p: s.p, hist: s.hist.slice() }; }
function nextToAct(s, from) {
  for (var k = 1; k <= 5; k++) {
    var q = (from + k) % 5;
    if (s.fold[q] || s.allin[q]) continue;
    if (!s.acted[q] || s.c[q] < s.cur) return q;
  }
  return -1;
}
function live(s) { var n = 0; for (var q = 0; q < 5; q++) if (!s.fold[q]) n++; return n; }
function matched(s, except) { var n = 0; for (var q = 0; q < 5; q++) if (q !== except && !s.fold[q] && s.c[q] === s.cur && s.cur > 0) n++; return n; }

function build(s) {
  // terminal?
  if (live(s) === 1) return { term: 'win', c: s.c.slice(), fold: s.fold.slice() };
  var p = nextToAct(s, s.p);
  if (p < 0) {
    var anyAllin = false, withChips = 0;
    for (var q = 0; q < 5; q++) if (!s.fold[q]) { if (s.allin[q]) anyAllin = true; else withChips++; }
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
    var canCall = s.cur >= S ? nm <= 2 : (s.level === 1 ? nm <= 1 : s.vol[p] && nm <= 2);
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
      for (var q = 0; q < 5; q++) n.acted[q] = false;
      n.acted[p] = true;
      if (a.to >= S) n.allin[p] = true;
    }
    node.kids.push(build(n));
  });
  return node;
}
var root = build({ c: [0, 0, 0, 0.5, 1], fold: [false, false, false, false, false], allin: [false, false, false, false, false], acted: [false, false, false, false, false], vol: [false, false, false, false, false], cur: 1, level: 0, p: 4, hist: [] });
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
  return out;
}
function util(t, i, cl) {
  var pot = ANTE, q;
  for (q = 0; q < 5; q++) pot += t.c[q];
  var cost = t.c[i] + (i === BBi ? ANTE : 0);
  if (t.fold[i]) return -cost;
  if (t.term === 'win') return pot - cost;
  var pl = [];
  for (q = 0; q < 5; q++) if (!t.fold[q]) pl.push(q);
  var sh = eqShares(pl, cl);
  if (t.term === 'flop') {
    // equity realisation: in position realises more, weak hands realise much less (they get bluffed off /
    // can't continue), suited/connected hands more; the effect fades as the stack-to-pot ratio shrinks
    var spr = (S - t.cur) / pot, d = Math.min(1, spr / SPRD), mw = pl.length > 2 ? 0.92 : 1, eAvg = 1 / pl.length;
    var lastPos = -1; pl.forEach(function (x) { if (POST[x] > lastPos) lastPos = POST[x]; });
    var w = 0, mine = 0;
    pl.forEach(function (x, k) {
      var pos = POST[x] === lastPos ? 1 + 0.07 * d : (1 - 0.12 * d) * mw;
      var R = pos * Math.max(0.3, 1 + d * (KAPPA * (sh[k] - eAvg) + (HF[cl[x]] - 1)));
      var v = sh[k] * R; w += v; if (x === i) mine = v;
    });
    return pot * mine / w - cost;
  }
  return pot * sh[pl.indexOf(i)] - cost;
}

// ---- MCCFR
var cl = [0, 0, 0, 0, 0], used = new Uint8Array(52);
function deal() {
  used.fill(0);
  for (var q = 0; q < 5; q++) {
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
  walk(root, it % 5);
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
var out = { stack: S, ante: ANTE, open: OPEN, sbOpen: SB_OPEN, iso: ISO, iters: ITERS, secs: Math.round(secs), nodes: {} };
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
print(JSON.stringify(out));
