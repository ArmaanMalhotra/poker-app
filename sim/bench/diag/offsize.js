/* v3-sizing: how Elite answers odd bet sizes. jsc sim/bench/diag/offsize.js -- in=spots.jsonl menus=menus.json ty=5o,5x xs=0.1,0.25,0.6,1.3,3 [off every max]
   Spots from menucap.js where a player may bet; that player is now the opponent and bets x pots. Elite's live pipeline: observation solve
   with x inserted -> posterior + safe gadget -> its answer, once per candidate root raise menu (time-equal, as menus.js).
     exp = what the bettor gains (% pot) in the full game with every size when Elite's answer to x is locked and the rest is re-solved,
           against the equilibrium value of that game: 0 = the size cannot be exploited
     ev  = Elite's value of the answer against the posterior betting range, minus the best answer with a rich raise menu (% of the pot before the bet)
   Output "OF {...}". */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), S = P.Solver, SR = P.Elite.CONFIG.search, CAP = SR.iterCap;
var MENUS = JSON.parse(read(A.menus)), TY = A.ty.split(','), OFF = +(A.off || 0), EV = +(A.every || 1), MAX = +(A.max || 1000), XS = (A.xs || '0.1,0.25,0.6,1.3,3').split(',').map(Number), REFIT = +(A.refit || 120), FREE = +(A.free || 250);
var MHS = { 4: 100, 5: 200 }, LATER = { bet: [0.4, 1.0], raiseP: [0.7] }, RICHR = [0.25, 0.45, 0.75, 1.2, 2.0];
function mk(o, x) {
  var sp = { board: o.board, pot: o.pot, bets: o.bets.slice(), stacks: o.stacks.slice(), toAct: o.toAct, lastRaise: o.lastRaise, raises: o.raises, checked: o.checked, bb: o.bb, jamMax: o.jamMax, ranges: o.ranges, rng: new P.RNG(7), flopRunouts: 49 };
  sp.maxHands = MHS[o.board.length]; sp.resid = Math.round(sp.maxHands / 10); for (var k in x) sp[k] = x[k]; return sp;
}
function cost(s) { var c = 0; S.eachNode(s.tree.root, function (n) { c += n.t === 'L' ? 2 : n.t === 's' ? 1 : n.t === 'f' ? 0.12 : 0.05; }); return c; }
function mass(s) { var cm = s.compat(0, s.H[1].w), m = 0; for (var h = 0; h < s.H[0].n; h++) m += s.H[0].w[h] * cm[h]; return m; }
function tot(s, i) { var b = s.br(s.tree.top, i, s.H[1 - i].w), v = 0; for (var h = 0; h < s.H[i].n; h++) v += s.H[i].w[h] * b[h]; return v; }
function value(s, q, m) { var pot = s.potCommon + s.spec.bets[0] + s.spec.bets[1], hi = tot(s, q) / m, lo = pot - tot(s, 1 - q) / m; return (lo + hi) / 2; }
function save(s) { var o = []; S.eachNode(s.tree.top, function (n) { if (n.reg) { var u = Float32Array.from(n.sum), i; for (i = 0; i < u.length; i++) u[i] *= 1e-4; o.push(Float32Array.from(n.reg), u); } }); return o; }
function restore(s, o) { var i = 0; S.eachNode(s.tree.top, function (n) { if (n.reg) { n.reg.set(o[i++]); n.sum.set(o[i++]); } }); s.t = 15; }
/* the candidate's root strategy on the reference node N (hands matched by combo; unmatched take their bucket's row) */
function rows(c, N, Hn) {
  var R = c.tree.root, st = c.strategy(R, true), Hc = c.H[R.p], A1 = R.acts.length, A2 = N.acts.length, f = new Float64Array(Hn.n * A2), map = R.acts.map(function (a) {
    var m = -1, d = 1e18, y; for (y = 0; y < A2; y++) { var b = N.acts[y]; if ((a.kind === 'fold' || a.kind === 'call') !== (b.kind === 'fold' || b.kind === 'call')) continue; if (a.kind === 'fold' || a.kind === 'call') { if (a.kind === b.kind) m = y; } else if (Math.abs(b.to - a.to) < d) { d = Math.abs(b.to - a.to); m = y; } } if (d < 1e17 && d > 0.02 * c.spec.pot + 5) throw new Error('no ref action for ' + JSON.stringify(a)); return m; });
  for (var h = 0; h < Hn.n; h++) { var q = Hc.map[Hn.combo[h]]; for (var x = 0; x < A1; x++) f[h * A2 + map[x]] += q >= 0 ? st[q * A1 + x] : x === 0 ? 1 : 0; }
  return f;
}
var lines = read(A['in']).split('\n'), k = -1, done = 0;
for (var li = 0; li < lines.length && done < MAX; li++) {
  if (lines[li][0] !== '{') continue; var o = JSON.parse(lines[li]); if (TY.indexOf(o.ty) < 0 || o.noRaise) continue;
  k++; if (k < OFF || (k - OFF) % EV) continue; done++;
  o.ranges = [Float32Array.from(o.r0, function (v) { return v / 1000; }), Float32Array.from(o.r1, function (v) { return v / 1000; })];
  var bl = o.board.length, bt = o.toAct, el = 1 - bt, leaf = bl === 5 ? 'eq' : 'k4', eff = Math.min(o.stacks[0], o.stacks[1]), names = Object.keys(MENUS), seen = {};
  XS.forEach(function (xf) {
    var x = Math.max(o.bb, Math.round(xf * o.pot / 5) * 5); if (x > 0.9 * eff || seen[x]) return; seen[x] = 1;
    var t0 = Date.now(), obs = new S.Solver(mk(o, { leaf: leaf, extraTo: [x] })); obs.run(CAP.obs[bl - 2], 0);
    var R = obs.tree.root, ax = -1; R.acts.forEach(function (a, i) { if (a.to === x && a.kind !== 'check') ax = i; }); if (ax < 0) return;
    var rr = obs.rootRangeStrategy(), Hh = rr.H, prior = o.ranges[bt], post = new Float32Array(1326), mx = 0, q, alt = new Float64Array(1326), E = obs.rootActionEVs(), freq = 0, tw = 0;
    for (q = 0; q < Hh.n; q++) { freq += Hh.w[q] * rr.st[q * rr.A + ax]; tw += Hh.w[q]; } freq /= tw;
    for (q = 0; q < 1326; q++) { var mq = Hh.map[q]; if (mq < 0) continue; post[q] = prior[q] * (0.93 * rr.st[mq * rr.A + ax] + 0.07 * freq); mx = Math.max(mx, post[q]); var b = -1e18; for (var a = 0; a < R.acts.length; a++) if (a !== ax && E[a][mq] > b) b = E[a][mq]; alt[q] = b + x; }
    for (q = 0; q < 1326; q++) post[q] = mx > 0 ? post[q] / mx : prior[q];
    // Elite's node after the bet
    var y = { board: o.board, pot: o.pot + x, bets: [bt === 0 ? x : 0, bt === 1 ? x : 0], stacks: [o.stacks[0] - (bt === 0 ? x : 0), o.stacks[1] - (bt === 1 ? x : 0)], toAct: el, lastRaise: Math.max(x, o.bb), raises: 1, checked: false, bb: o.bb, jamMax: o.jamMax, ranges: bt === 0 ? [prior, o.ranges[1]] : [o.ranges[0], prior] };
    var cands = [], c0 = 0, un = {};
    names.forEach(function (nm) {
      var s = new S.Solver(mk(y, Object.assign({ leaf: leaf, gadget: { p: bt, alt: alt } }, MENUS[nm]))), c = cost(s), cap = CAP.decide[bl - 2]; if (!c0) c0 = c;
      s.tree.root.acts.forEach(function (a2) { if (a2.kind !== 'fold' && a2.kind !== 'call') un[a2.to] = 1; }); var pr = s.spec.prune;
      if (pr) { s.run(pr.at, 0); s.run(Math.max(10, Math.round((cap * c0 - pr.at * c) / cost(s))), 0); } else s.run(Math.max(10, Math.round(cap * c0 / c)), 0);
      cands.push(s);
    });
    var tos = Object.keys(un).map(Number), deep = bl === 4 ? { depth: 1, chanceN: { 3: +(A.rn4 || 12) }, sizesBy: { 3: LATER } } : {}, base = { leaf: 'eq', sizes: { bet: [0.33, 0.75, 1.5], raiseP: [0.5, 1.1] } };
    // ev: Elite vs the posterior range
    var y2 = Object.assign({}, y, { ranges: bt === 0 ? [post, o.ranges[1]] : [o.ranges[0], post] }), r1 = new S.Solver(mk(y2, Object.assign({ extraTo: tos, rootSizes: { bet: [], raiseP: RICHR } }, base, deep)));
    r1.run(FREE, 0); var m1 = mass(r1), v1 = value(r1, el, m1), sn1 = save(r1), N1 = r1.tree.root;
    // exp: the whole game; Elite's node after x gets every candidate raise through a per-node size hook (extraAt)
    var r2 = new S.Solver(mk(o, Object.assign({ extraTo: [x], extraAt: { to: x, tos: tos } }, base, deep))), N2 = null; r2.tree.root.acts.forEach(function (a3, i) { if (a3.to === x && a3.kind !== 'check') N2 = r2.tree.root.kids[i]; });
    r2.run(FREE, 0); var m2 = mass(r2), v2 = value(r2, bt, m2), sn2 = save(r2);
    var out = { ty: o.ty, d: o.depth, li: li, x: xf, spr: +(eff / o.pot).toFixed(2), freq: +freq.toFixed(3), ev: {}, exp: {}, fold: {}, raise: {} };
    cands.forEach(function (c, i) {
      restore(r1, sn1); N1.fixed = rows(c, N1, r1.H[el]); r1.run(REFIT, 0); out.ev[names[i]] = +(100 * (value(r1, el, m1) - v1) / o.pot).toFixed(3); N1.fixed = null;
      restore(r2, sn2); N2.fixed = rows(c, N2, r2.H[el]); r2.run(REFIT, 0); out.exp[names[i]] = +(100 * (value(r2, bt, m2) - v2) / o.pot).toFixed(3); N2.fixed = null;
      var st = c.strategy(c.tree.root, true), A1 = c.tree.root.acts.length, f = 0, r = 0, w = 0, H = c.H[el]; for (var h = 0; h < H.n; h++) { w += H.w[h]; f += H.w[h] * st[h * A1]; r += H.w[h] * (1 - st[h * A1] - st[h * A1 + 1]); } out.fold[names[i]] = +(f / w).toFixed(3); out.raise[names[i]] = +(r / w).toFixed(3);
    });
    out.s = (Date.now() - t0) / 1000; print('OF ' + JSON.stringify(out));
  });
}
