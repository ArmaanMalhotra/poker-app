/* v3-sizing: what a bet-size menu costs. jsc sim/bench/diag/menus.js -- in=spots.jsonl menus=menus.json ty=3o,3x [off=0 every=1 max=20 mh=120 refit=120]
   Spots from menucap.js. For each candidate menu (a set of spec overrides) Elite's solve is run at the live leaf and iteration cap,
   scaled by tree cost so every candidate has the same time (iterations x tree cost = that of the first menu). Its ROOT strategy is
   locked into a richer reference game (every candidate size at the root, richer later sizes; turn: + river, flop: + turn and
   river on sampled cards), the rest is re-solved (Elite re-solves later nodes anyway) and the hero's value is read off (midpoint of the two
   best-response bounds). Output "MN {...}": value of each menu in % of the root pot relative to the first, and to the free solve. */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), S = P.Solver, SR = P.Elite.CONFIG.search, CAP = SR.iterCap.decide;
var MENUS = JSON.parse(read(A.menus)), TY = A.ty.split(','), OFF = +(A.off || 0), EV = +(A.every || 1), MAX = +(A.max || 1000), REFIT = +(A.refit || 120), FREE = +(A.free || 250);
var MHS = { 3: 100, 4: 120, 5: 250 }, LATER = { bet: [0.4, 1.0], raiseP: [0.7] }, LATEF = { bet: [0.66], raiseP: [0.7] };
var CH = { 3: { 2: +(A.tn || 6), 3: +(A.rn || 5) }, 4: { 3: +(A.rn4 || 14) } };
function mk(o, x) {
  var sp = { board: o.board, pot: o.pot, bets: o.bets.slice(), stacks: o.stacks.slice(), toAct: o.toAct, lastRaise: o.lastRaise, raises: o.raises, checked: o.checked, bb: o.bb, jamMax: o.jamMax,
    ranges: [Float32Array.from(o.r0, function (v) { return v / 1000; }), Float32Array.from(o.r1, function (v) { return v / 1000; })], rng: new P.RNG(7), flopRunouts: 49 };
  sp.maxHands = +(A.mh || MHS[o.board.length]); sp.resid = Math.round(sp.maxHands / 10);
  if (o.alt) sp.gadget = { p: 1 - o.toAct, alt: Float64Array.from(o.alt) };
  for (var k in x) sp[k] = x[k];
  return sp;
}
function cost(s) { var c = 0; S.eachNode(s.tree.root, function (n) { c += n.t === 'L' ? 2 : n.t === 's' ? 1 : n.t === 'f' ? 0.12 : 0.05; }); return c; }
function rootCost(s, acts) { return cost(s); }
function mass(s) { var cm = s.compat(0, s.H[1].w), m = 0; for (var h = 0; h < s.H[0].n; h++) m += s.H[0].w[h] * cm[h]; return m; }
function tot(s, i) { var b = s.br(s.tree.top, i, s.H[1 - i].w), v = 0; for (var h = 0; h < s.H[i].n; h++) v += s.H[i].w[h] * b[h]; return v; }
function value(s, hero, m) { var pot = s.potCommon + s.spec.bets[0] + s.spec.bets[1], hi = tot(s, hero) / m, lo = pot - tot(s, 1 - hero) / m; return [(lo + hi) / 2, hi - lo]; }
// warm start: regrets of the free solve; its averages stay with a tiny weight, so nodes the warm-started play never visits keep a sane strategy
function save(s) { var o = []; S.eachNode(s.tree.top, function (n) { if (n.reg) { var u = Float32Array.from(n.sum), i; for (i = 0; i < u.length; i++) u[i] *= 1e-4; o.push(Float32Array.from(n.reg), u); } }); return o; }
function restore(s, o) { var i = 0; S.eachNode(s.tree.top, function (n) { if (n.reg) { n.reg.set(o[i++]); n.sum.set(o[i++]); } }); s.t = 15; }
var lines = read(A['in']).split('\n'), k = -1, done = 0;
for (var li = 0; li < lines.length && done < MAX; li++) {
  if (lines[li][0] !== '{') continue; var o = JSON.parse(lines[li]); if (TY.indexOf(o.ty) < 0) continue;
  k++; if (k < OFF || (k - OFF) % EV) continue; done++;
  var t0 = Date.now(), bl = o.board.length, leaf = bl === 5 ? 'eq' : bl === 4 ? 'k4' : Math.min(o.stacks[0] + o.bets[0], o.stacks[1] + o.bets[1]) >= SR.k4FlopMinBB * o.bb ? 'k4' : 'eq';
  var names = Object.keys(MENUS), cands = [], c0 = 0, union = {}, cap = CAP[bl - 2] * +(A.capx || 1);
  names.forEach(function (nm) {
    var s = new S.Solver(mk(o, Object.assign({ leaf: leaf }, MENUS[nm]))), c = cost(s); if (!c0) c0 = c;
    s.tree.root.acts.forEach(function (a) { if (a.kind !== 'fold' && a.kind !== 'check' && a.kind !== 'call') union[a.to] = 1; });
    var pr = s.spec.prune;
    if (pr) { s.run(pr.at, 0); var left = cap * c0 - pr.at * c, c2 = cost(s); s.run(Math.max(10, Math.round(left / c2)), 0); } else s.run(Math.max(10, Math.round(cap * c0 / c)), 0);
    cands.push(s);
  });
  var ro = { leaf: 'eq', extraTo: Object.keys(union).map(Number), rootSizes: { bet: [], raise: [] }, sizes: bl === 5 ? { bet: [0.25, 0.5, 1.0, 2.0], raiseP: [0.45, 1.0] } : { bet: [0.3, 0.6, 1.2], raiseP: [0.7] } };
  if (A.refx) ro.sizes = { bet: ro.sizes.bet, raise: [2.5, 4] };
  if (bl === 4) { ro.depth = 1; ro.chanceN = CH[4]; ro.sizesBy = { 3: LATER }; } else if (bl === 3) { ro.depth = 2; ro.chanceN = CH[3]; ro.sizesBy = { 2: LATEF, 3: LATEF }; ro.sizes = { bet: [0.33, 0.8], raiseP: [0.7] }; }
  var ref = new S.Solver(mk(o, ro)); ref.run(FREE, 0); var m = mass(ref), hero = o.toAct, R = ref.tree.root, fv = value(ref, hero, m), n = ref.H[hero].n, A2 = R.acts.length;
  var stF = ref.strategy(R, true), wt = ref.H[hero].w, tw = 0, snap = save(ref), out = { ty: o.ty, d: o.depth, n: o.n, li: li, potBB: +(o.pot / o.bb).toFixed(1), spr: +(Math.min(o.stacks[0], o.stacks[1]) / o.pot).toFixed(2), use: {}, v: {}, it: {}, gap: +(100 * fv[1] / o.pot).toFixed(2) };
  function useOf(H, st, acts) { var u = {}, W = 0, h, a, L = acts.length; for (h = 0; h < H.n; h++) W += H.w[h]; for (a = 0; a < L; a++) { var x = 0; for (h = 0; h < H.n; h++) x += H.w[h] * st[h * L + a]; var fr = acts[a].kind === 'fold' || acts[a].kind === 'check' || acts[a].kind === 'call' ? acts[a].kind : ((acts[a].to - Math.max(o.bets[0], o.bets[1])) / (o.pot + Math.abs(o.bets[0] - o.bets[1]))).toFixed(2) + (acts[a].kind === 'allin' ? 'A' : ''); u[fr] = +(x / W).toFixed(3); } return u; }
  // strength features: equity of the hero's range, and nut share = P(top 10% of all hands by equity vs the other range)
  var e0 = ref.share(hero, ref.H[1 - hero].w), e1 = ref.share(1 - hero, ref.H[hero].w), cm = ref.compat(hero, ref.H[1 - hero].w), q0 = 0, q1 = 0, w0 = 0, w1 = 0, n0 = 0, n1 = 0, h;
  for (h = 0; h < n; h++) { q0 += wt[h] * e0[h]; w0 += wt[h]; if (e0[h] > 0.8) n0 += wt[h]; } var Ho = ref.H[1 - hero]; for (h = 0; h < Ho.n; h++) { q1 += Ho.w[h] * e1[h]; w1 += Ho.w[h]; if (e1[h] > 0.8) n1 += Ho.w[h]; }
  out.eq = +(q0 / w0).toFixed(3); out.nut = +(n0 / w0).toFixed(3); out.nutO = +(n1 / w1).toFixed(3);
  out.use.free = useOf(ref.H[hero], stF, R.acts);
  cands.forEach(function (c, ci) {
    var r = c.tree.root, st = c.strategy(r, true), A1 = r.acts.length, f = new Float64Array(n * A2);
    if (c.H[hero].n !== n) throw new Error('hand lists differ');
    for (var x = 0; x < A1; x++) { var mm = -1; for (var y = 0; y < A2; y++) if (R.acts[y].to === r.acts[x].to && (R.acts[y].kind === r.acts[x].kind)) mm = y; if (mm < 0) throw new Error('missing ' + JSON.stringify(r.acts[x]) + JSON.stringify(R.acts)); for (h = 0; h < n; h++) f[h * A2 + mm] += st[h * A1 + x]; }
    restore(ref, snap); R.fixed = f; ref.run(REFIT, 0); var v = value(ref, hero, m); R.fixed = null;
    out.v[names[ci]] = +(100 * (v[0] - fv[0]) / o.pot).toFixed(3); out.it[names[ci]] = c.t; out.use[names[ci]] = useOf(c.H[hero], st, r.acts);
  });
  out.s = Math.round((Date.now() - t0) / 100) / 10;
  print('MN ' + JSON.stringify(out));
}
