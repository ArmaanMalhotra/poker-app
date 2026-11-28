/* Over-fold diagnosis (research/elite-diagnosis.md "Over-folding: gadget and leaves"). For facing-bet/raise spots
   dumped by limp.js (dump=1) where Elite re-solved behind the safe gadget:
   jsc sim/bench/diag/foldgad.js -- in=<dump> [max=30] [st=1] [hi=600] [line=Ob] [bp=1] [margin=...]
   Per spot, Elite's range-level fold frequency under:
     game     the in-game solve (from the dump)
     cap      the dumped decision spec re-solved at the same iterations (shipped alt values)
     enter    no opt-out (every prior hand of the bettor enters)
     post     no gadget, plain re-solve over the Bayesian posterior (prior x obs-solve bet probability)
     eqObs    the bettor's node rebuilt (the observation solve) at the game's obs iterations: Elite's equilibrium
              response to the size, believed ranges
     eqHi     the same at hi iterations, full ranges
     eqUni    eqHi with the bettor's range uniform (a 100% limper)
     gHi      gadget re-solve with alt recomputed from the eqHi observation solve
     gChk     gadget re-solve with alt = the check/call value only (eqHi), i.e. no other bet sizes as alternatives
   plus where alt comes from (prior share whose best alternative is check/call vs another bet size) and mean alt/pot
   in strength terciles of the bettor's prior. */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), S = P.Solver, C = P.Cards, NC = C.NCOMBO;
if (A.bp !== '0') { load('js/ai/bpabs.js'); load('js/ai/bpleaf.js'); load('js/ai/bp/bp20.js'); }
var lines = readFile(A['in']).split('\n'), MAX = +(A.max || 30), HI = +(A.hi || 600), ST = A.st ? +A.st : 0, LINE = A.line || '';
var OBSCAP = { 1: 110, 2: 140, 3: 150 }, CAPS = +(A.caps || 0.35);
function W(lst) { var w = new Float32Array(NC); lst.forEach(function (p) { w[p[0]] = p[1]; }); return w; }
function base(o) {
  var sp = {}; for (var k in o) if (k !== 'gadget' && k !== 'lock' && k !== 'eliteP' && k !== 'hole') sp[k] = o[k];
  sp.ranges = o.ranges.map(W); sp.rng = new P.RNG(1); sp.msBudget = 0; sp.cancel = null; sp.must = [-1, -1];
  return sp;
}
function foldOf(s, node) {
  var st = s.strategy(node, true), Ho = s.H[node.p], A2 = node.acts.length, f = 0, t = 0;
  var w = s.rootReach ? (node === s.tree.root ? s.rootReach(node.p) : Ho.w) : Ho.w;
  for (var h = 0; h < Ho.n; h++) { f += w[h] * st[h * A2]; t += w[h]; }
  return t > 0 ? f / t : NaN;
}
function r3(x) { return Math.round(x * 1000) / 1000; }
// observation solve at the bettor's node before its bet/raise
function obsSolve(rec, iters, full, uni, leafv) {
  var o = rec.spec, gp = o.gadget.p, added = Math.round(rec.toCallBB * 50 * 0) || 0;
  var bets = o.bets.slice(), stacks = o.stacks.slice(), add = o.bets[gp] - o.bets[1 - gp]; // what the bet/raise put in beyond a call ... (recomputed below)
  // the chips the bettor added with this action: its bet now minus its bet before. Before: 0 when it bet into Elite's
  // check, otherwise (raise over Elite's bet) its earlier bet on this street is unknown here -> assume 0 (first action)
  var prev = 0; add = o.bets[gp] - prev;
  bets[gp] = prev; stacks[gp] += add;
  var sp = base(o);
  sp.pot = o.pot - add; sp.bets = bets; sp.stacks = stacks; sp.toAct = gp; sp.extraTo = [o.bets[gp]];
  sp.raises = Math.max(0, o.raises - 1); sp.lastRaise = bets[1 - gp] > 0 ? bets[1 - gp] : 0;
  sp.checked = gp === 1 && bets[1 - gp] === 0; sp.noRaise = false;
  sp.iters = iters; if (full) { sp.maxHands = 0; }
  if (leafv === 'eq') sp.leaf = 'eq';
  if (leafv === 'deep') { sp.depth = 1; sp.leaf = 'k4'; sp.chanceN = {}; sp.chanceN[rec.st + 1] = +(A.deepN || 10); sp.sizesBy = {}; sp.sizesBy[rec.st + 1] = S.SIZES[rec.st + 1]; sp.maxHands = +(A.deepH || 200); sp.resid = 20; }
  if (uni) { var u = new Float32Array(NC); for (var k = 0; k < NC; k++) u[k] = 1; sp.ranges[gp] = u; }
  var s = new S.Solver(sp); s.run(iters, 0);
  var R = s.tree.root, ai = -1;
  for (var a = 0; a < R.acts.length; a++) if (R.acts[a].to === o.bets[gp] && R.acts[a].kind !== 'call' && R.acts[a].kind !== 'check') ai = a;
  return { s: s, a: ai, add: add, kid: ai >= 0 ? R.kids[ai] : null };
}
function altFrom(ob, chkOnly) {
  var s = ob.s, ev = s.rootActionEVs(), R = s.tree.root, Hh = s.H[R.p], alt = new Float64Array(NC), src = new Int8Array(Hh.n);
  for (var x = 0; x < Hh.n; x++) {
    var best = -1e18, bk = -1;
    for (var k = 0; k < R.acts.length; k++) {
      if (k === ob.a) continue;
      var kd = R.acts[k].kind; if (chkOnly && kd !== 'check' && kd !== 'call') continue;
      if (ev[k][x] > best) { best = ev[k][x]; bk = k; }
    }
    alt[x] = best; src[x] = (R.acts[bk].kind === 'check' || R.acts[bk].kind === 'call') ? 0 : 1;
  }
  var out = new Float64Array(NC);
  for (var c = 0; c < NC; c++) out[c] = Hh.map[c] >= 0 ? alt[Hh.map[c]] + ob.add : 0;
  return { alt: out, src: src, Hh: Hh, ev: ev };
}
function gsolve(rec, alt, iters, post) {
  var o = rec.spec, sp = base(o), gp = o.gadget.p;
  if (post) sp.ranges[gp] = post; else sp.gadget = { p: gp, alt: alt };
  var s = new S.Solver(sp); s.run(iters, 0);
  return foldOf(s, s.tree.root);
}
// calib=<log.jsonl>: belief calibration against the opponent's real cards (gtowspots.js dumps; the log's api_bot_cards):
// PIT of the real hand's board strength under Elite's posterior (prior x observation-solve bet probability). 0.5 = calibrated
// on average; lower = the real hands are weaker than Elite believes.
var TRUE = null;
if (A.calib) { TRUE = {}; read(A.calib).split('\n').forEach(function (l) { if (!l) return; var r = JSON.parse(l); if (r.api_bot_cards) TRUE[r.i] = r.api_bot_cards.map(C.parseCard); }); }
function pit(w, str, k0, dead) {
  var lo = 0, eq = 0, tot = 0, s0 = str[k0];
  for (var k = 0; k < NC; k++) { if (!(w[k] > 0) || dead[C.COMBO_A[k]] || dead[C.COMBO_B[k]]) continue; tot += w[k]; if (str[k] < s0) lo += w[k]; else if (str[k] === s0) eq += w[k]; }
  return tot > 0 ? (lo + 0.5 * eq) / tot : NaN;
}
var n = 0, agg = {};
function add(k, v) { if (!isFinite(v)) return; (agg[k] = agg[k] || [0, 0]); agg[k][0] += v; agg[k][1]++; }
for (var li = 0; li < lines.length && n < MAX; li++) {
  if (lines[li].indexOf('E ') !== 0) continue;
  var rec = JSON.parse(lines[li].slice(2));
  if (!rec.spec || !rec.spec.gadget || !(rec.toCallBB > 0)) continue;
  if (ST && rec.st !== ST) continue;
  if (LINE && rec.line.slice(-LINE.length) !== LINE) continue;
  if (rec.spec.stacks[rec.spec.gadget.p] === 0) continue; // all-in: no decision tree behind, skip
  n++;
  if (TRUE) {
    var tc = TRUE[rec.hand]; if (!tc) { n--; continue; }
    var o1 = rec.spec, gp1 = o1.gadget.p, k0 = C.comboIndex(tc[0], tc[1]), dead = new Uint8Array(52);
    o1.board.forEach(function (c) { dead[c] = 1; });
    var hole = o1.ranges[1 - gp1].length ? null : null;
    var ob = obsSolve(rec, Math.round(OBSCAP[rec.st] * CAPS), false, false), rr1 = ob.s.rootRangeStrategy(), pr1 = W(o1.ranges[gp1]), po1 = new Float32Array(NC);
    for (var c1 = 0; c1 < NC; c1++) { var m1 = rr1.H.map[c1]; po1[c1] = m1 >= 0 && ob.a >= 0 ? pr1[c1] * rr1.st[m1 * rr1.A + ob.a] : 0; }
    var str1 = P.Equity.comboStrengths(o1.board).str;
    var o2 = { hand: rec.hand, st: rec.st, line: rec.line, alpha: rec.alpha, fold: rec.freq.fold, pitPost: r3(pit(po1, str1, k0, dead)), pitPrior: r3(pit(pr1, str1, k0, dead)), wPost: r3(po1[k0]), lik: r3(ob.a >= 0 && rr1.H.map[k0] >= 0 ? rr1.st[rr1.H.map[k0] * rr1.A + ob.a] : NaN) };
    // calibration of the prior (belief before this bet): mass the belief puts on combos with weight below x of its max vs
    // whether the real hand is one of them (equal on average when calibrated)
    var mxp = 0, tp = 0; for (c1 = 0; c1 < NC; c1++) if (!dead[C.COMBO_A[c1]] && !dead[C.COMBO_B[c1]]) { mxp = Math.max(mxp, pr1[c1]); }
    [0.03, 0.1, 0.3].forEach(function (x) { var mlow = 0, tot = 0; for (var c2 = 0; c2 < NC; c2++) { if (dead[C.COMBO_A[c2]] || dead[C.COMBO_B[c2]]) continue; tot += pr1[c2]; if (pr1[c2] < x * mxp) mlow += pr1[c2]; } o2['m' + x] = r3(mlow / tot); o2['h' + x] = pr1[k0] < x * mxp ? 1 : 0; });
    o2.wPrior = r3(pr1[k0] / mxp);
    // log score of the real hand under the posterior with the bet likelihood trembled by eps (prior fixed)
    var agg1 = 0, tw1 = 0; for (c1 = 0; c1 < NC; c1++) { if (dead[C.COMBO_A[c1]] || dead[C.COMBO_B[c1]]) continue; tw1 += pr1[c1]; agg1 += po1[c1]; } agg1 = tw1 > 0 ? agg1 / tw1 : 0;
    [0, 0.05, 0.1, 0.2, 0.3, 0.5].forEach(function (eps) {
      var tot = 0; for (var c3 = 0; c3 < NC; c3++) { if (dead[C.COMBO_A[c3]] || dead[C.COMBO_B[c3]] || !(pr1[c3] > 0)) continue; var l3 = rr1.H.map[c3] >= 0 && ob.a >= 0 ? rr1.st[rr1.H.map[c3] * rr1.A + ob.a] : agg1; tot += pr1[c3] * ((1 - eps) * l3 + eps * agg1); }
      var lr = rr1.H.map[k0] >= 0 && ob.a >= 0 ? rr1.st[rr1.H.map[k0] * rr1.A + ob.a] : agg1;
      o2['ls' + eps] = r3(Math.log(pr1[k0] * ((1 - eps) * lr + eps * agg1) / tot));
    });
    add('pitPost', o2.pitPost); add('pitPrior', o2.pitPrior); add('fold', o2.fold); add('alpha', o2.alpha);
    print('C ' + JSON.stringify(o2));
    continue;
  }
  var o = rec.spec, gp = o.gadget.p, t0 = Date.now(), out = { hand: rec.hand, pl: rec.pl, st: rec.st, line: rec.line, potBB: rec.potBB, toCallBB: rec.toCallBB, leaf: o.leaf };
  out.game = rec.freq.fold;
  var altG = Float64Array.from(o.gadget.alt);
  out.cap = gsolve(rec, altG, rec.it);
  out.enter = gsolve(rec, altG.map(function () { return -1e9; }), rec.it);
  var obsIt = Math.round(OBSCAP[rec.st] * CAPS);
  var ob0 = obsSolve(rec, obsIt, false, false);
  out.eqObs = ob0.kid ? foldOf(ob0.s, ob0.kid) : NaN;
  // posterior from the observation solve's bet probability
  var rr = ob0.s.rootRangeStrategy(), post = new Float32Array(NC), pr = W(o.ranges[gp]);
  for (var c = 0; c < NC; c++) { var m = rr.H.map[c]; post[c] = m >= 0 && ob0.a >= 0 ? pr[c] * rr.st[m * rr.A + ob0.a] : 0; }
  out.post = gsolve(rec, null, rec.it, post);
  var a0 = altFrom(ob0, false);
  out.gObs = gsolve(rec, a0.alt, rec.it);
  var obH = obsSolve(rec, HI, true, false);
  out.eqHi = obH.kid ? foldOf(obH.s, obH.kid) : NaN;
  var aH = altFrom(obH, false), aC = altFrom(obH, true);
  out.gHi = gsolve(rec, aH.alt, rec.it);
  out.gChk = gsolve(rec, aC.alt, rec.it);
  if (A.leaves !== '0') {
    var obE = obsSolve(rec, HI, true, false, 'eq'); out.eqEq = obE.kid ? foldOf(obE.s, obE.kid) : NaN;
    if (rec.st < 3) { var obD = obsSolve(rec, Math.round(HI / 3), false, false, 'deep'); out.eqDeep = obD.kid ? foldOf(obD.s, obD.kid) : NaN; }
  }
  if (A.uni !== '0') { var obU = obsSolve(rec, HI, true, true); out.eqUni = obU.kid ? foldOf(obU.s, obU.kid) : NaN; }
  // alt sources and terciles (shipped alt, prior-weighted; strength from comboStrengths)
  var str = P.Equity.comboStrengths(o.board).str, rows = [], pot0 = o.pot - ob0.add, sh = 0, sw = 0;
  for (c = 0; c < NC; c++) if (pr[c] > 1e-6 && a0.Hh.map[c] >= 0) { rows.push([str[c], (altG[c] - ob0.add) / pot0, pr[c]]); sw += pr[c]; if (a0.src[a0.Hh.map[c]]) sh += pr[c]; }
  rows.sort(function (p, q) { return p[0] - q[0]; });
  var tw = 0, acc = [0, 0, 0], accw = [0, 0, 0];
  rows.forEach(function (r) { var q = Math.min(2, Math.floor(3 * tw / sw)); acc[q] += r[1] * r[2]; accw[q] += r[2]; tw += r[2]; });
  out.altBet = sh / sw; out.altT = acc.map(function (x, i) { return r3(x / accw[i]); });
  ['game', 'cap', 'enter', 'post', 'eqObs', 'gObs', 'eqHi', 'gHi', 'gChk', 'eqUni', 'eqEq', 'eqDeep', 'altBet'].forEach(function (k) { if (out[k] !== undefined) { out[k] = r3(out[k]); add(k, out[k]); } });
  out.ms = Date.now() - t0;
  print('R ' + JSON.stringify(out));
}
var sm = {}; for (var k in agg) sm[k] = r3(agg[k][0] / agg[k][1]);
print('MEAN n=' + n + ' ' + JSON.stringify(sm));
