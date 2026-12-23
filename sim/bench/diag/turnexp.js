/* How exploitable is Elite's turn defence, by entering model? (research/v3/turnfix.md)
   Reuses the logged heads-up hands (as turnref.js): at each captured turn node where the in-position player may bet after a
   check, every bet size in sizes= (fractions of the pot, 'j' = all-in) is put to Elite's re-solve (obs solve -> safe gadget,
   exactly as elite.js solveFor builds it) under each entering model in vars=. The attacker then best-responds with every hand
   as LBR does (check down after a call, a raise counts as a call): X = mean over its hands (uniform / belief-weighted) of
   max(check-down value of checking, best bet) - value of checking, in % of the pot. Lower = harder to exploit.
   vars = name:pg:tau[:cap]  (cap = tempering only for bets up to cap x pot). Also prints Elite's range fold per size.
   jsc sim/bench/diag/turnexp.js -- in=<log> snap=<snap> [max=20] [every=7] [off=0] [sizes=0.5,1,j] [vars=..] */
globalThis.__BRIDGE_LIB = true;
load('sim/bench/lib.js'); load('sim/bench/ext/slumbot_proto.js'); load('sim/bench/ext/bridge.js');
(function () {
  var A = BENCH.args, P = BENCH.loadAll(), C = P.Cards, NC = C.NCOMBO, B = BRIDGE, S = P.Solver;
  var lines = read(A['in']).split('\n'), EVERY = +(A.every || 7), MAX = +(A.max || 20), OFF = +(A.off || 0);
  var SZ = (A.sizes || '0.5,1,j').split(','), VARS = (A.vars || 'base:0:1,t1:1:1,t05:1:0.5').split(',').map(function (v) { v = v.split(':'); return { n: v[0], pg: +v[1], tau: +v[2], mode: v[3] || '' }; });
  var snap = A.snap ? JSON.parse(read(A.snap)) : null, r0 = B.handle({ cmd: 'init', restore: snap && (snap.snap || snap) }); if (!r0.ok) throw new Error(r0.error);
  function seedOf(i) { return ((((1 * 1000003) ^ (i * 2654435761)) >>> 0) || 1); }
  function r3(x) { return +(+x).toFixed(3); }
  var cap = null;
  P.EliteDiag = { onSolve: function (s, spec, t) { if (!cap || t.kind !== 'obs' || spec.board.length !== 4) return; var c = {}; for (var q in spec) c[q] = spec[q]; c.ranges = spec.ranges.map(function (w) { return Float32Array.from(w); }); cap.push(c); } };
  var n = 0;
  for (var li = OFF; li < lines.length && n < MAX; li += EVERY) {
    if (!lines[li]) continue;
    var r = JSON.parse(lines[li]); if (r.positions[0] !== 'BB') continue;
    if (!/^b\d+c$/.test(r.action.split('/')[0])) continue;
    var p = SLUMBOT.parse(r.action); if (p.error) continue;
    var toks = p.tokens, str = r.action, cuts = [], i = 0, k, kk = -1;
    while (i < str.length) { if (str[i] === '/') { i++; continue; } var j = i + 1; if (str[i] === 'b') while (j < str.length && /\d/.test(str[j])) j++; cuts.push(j); i = j; }
    for (k = 1; k < toks.length; k++) if (toks[k].st === 2 && toks[k].pos === r.client_pos && toks[k - 1].t === 'b' && toks[k - 1].st === 2) { kk = k; break; }
    if (kk < 0) continue; var nb = 0; for (k = 0; k < kk; k++) if (toks[k].st === 2 && toks[k].t === 'b') nb++; if (nb !== 1) continue;
    cap = [];
    var res = B.handle({ cmd: 'act', hand: r.i, seed: seedOf(r.i), client_pos: r.client_pos, hole: r.hole, board: r.board.slice(0, 4), action: str.slice(0, cuts[kk - 1]), replay: true }), cur = B.cur(); if (cur) cur.sent = {};
    var ob = cap.filter(function (c) { return c.toAct === 1 && c.checked && c.bets[0] + c.bets[1] === 0; })[0]; cap = null;
    if (!res.ok || !ob) continue;
    n++;
    var pot = ob.pot, stk = Math.min(ob.stacks[0], ob.stacks[1]), out = { hand: r.i, spr: r3(stk / pot), prevBet: /b/.test(str.split('/')[1]) ? 1 : 0, v: {} };
    // attacker's equity rows: eq of every attacker hand vs Elite's solved hands is taken from the per-hand fold split below
    var bets = SZ.map(function (z) { return z === 'j' ? stk : Math.min(stk, Math.round(+z * pot / 5) * 5); });
    var one = VARS.map(function () { return []; });
    bets.forEach(function (to, si) {
      var os = {}; for (var q in ob) os[q] = ob[q]; os.extraTo = [to]; os.rng = new P.RNG(3); os.msBudget = 0; os.iters = 140; os.cancel = null;
      var o = new S.Solver(os); o.run(140, 0);
      var R = o.tree.root, ev = o.rootActionEVs(), Ho = o.H[1], st = o.strategy(R, true), AN = R.acts.length, a = -1, x;
      R.acts.forEach(function (y, ix) { if (y.kind !== 'check' && y.to === to) a = ix; });
      if (a < 0) { VARS.forEach(function (V, vi) { one[vi].push(null); }); return; }
      var alt = new Float64Array(NC), lik = new Float32Array(NC), any = new Float32Array(NC), share = 0, tw = 0, bf = 0;
      for (x = 0; x < Ho.n; x++) { tw += Ho.w[x]; bf += Ho.w[x] * st[x * AN + a]; share += Ho.w[x] * (1 - st[x * AN]); } share = bf / Math.max(1e-6, share); bf /= tw;
      for (k = 0; k < NC; k++) { var m = Ho.map[k]; if (m < 0) { lik[k] = bf; continue; } var b = -1e18; for (var q2 = 0; q2 < AN; q2++) if (q2 !== a && ev[q2][m] > b) b = ev[q2][m]; alt[k] = b + to; lik[k] = st[m * AN + a]; any[k] = 1 - st[m * AN]; }
      VARS.forEach(function (V, vi) {
        var ds = {}; for (var q in ob) ds[q] = ob[q];
        ds.pot = pot + to; ds.bets = [0, to]; ds.stacks = [ob.stacks[0], ob.stacks[1] - to]; ds.toAct = 0; ds.lastRaise = to; ds.raises = 1; ds.checked = false; ds.extraTo = null; ds.maxHands = 300; ds.resid = 30; ds.rng = new P.RNG(5); ds.msBudget = 0; ds.cancel = null;
        ds.gadget = { p: 1, alt: alt };
        if (V.pg > 0) { var e = new Float32Array(NC), mx = 0; for (k = 0; k < NC; k++) { var l = V.mode === 'any' ? any[k] : V.mode === 'mix' ? 0.5 * lik[k] + 0.5 * any[k] * share : lik[k]; e[k] = Math.pow(Math.max(l, 0), V.tau); if (e[k] > mx) mx = e[k]; } for (k = 0; k < NC; k++) e[k] /= mx || 1; ds.gadget.pg = V.pg; ds.gadget.e = e; }
        var d = new S.Solver(ds); d.run(220, 0);
        var RD = d.tree.root, sd = d.strategy(RD, true), H0 = d.H[0], nA = RD.acts.length, f = new Float64Array(H0.n), c = new Float64Array(H0.n), F = 0, W = 0;
        for (x = 0; x < H0.n; x++) { f[x] = H0.w[x] * sd[x * nA]; c[x] = H0.w[x] - f[x]; F += f[x]; W += H0.w[x]; }
        // per attacker hand: compatible fold mass, call mass, equity vs the calling range and vs all
        var mf = d.compat(1, f), mc = d.compat(1, c), ec = d.share(1, c).slice(), ea = d.share(1, H0.w).slice(), gain = new Float64Array(d.H[1].n);
        for (x = 0; x < d.H[1].n; x++) { var t = mf[x] + mc[x]; gain[x] = t > 0 ? ((mf[x] * pot + mc[x] * (ec[x] * (pot + 2 * to) - to)) / t - ea[x] * pot) / pot : 0; }
        one[vi].push({ f: F / W, g: gain, H: d.H[1] });
      });
    });
    VARS.forEach(function (V, vi) {
      var H = null, o = { f: [], x: [], xp: 0 }; one[vi].forEach(function (z) { if (z) H = z.H; });
      var wu = 0, su = 0; o.x = one[vi].map(function (z) { if (!z) return null; var s = 0, t = 0; for (var x = 0; x < z.H.n; x++) { s += z.H.w[x] * Math.max(0, z.g[x]); t += z.H.w[x]; } return r3(100 * s / t); });
      for (var x = 0; x < H.n; x++) { var m = 0; one[vi].forEach(function (z) { if (z && z.g[x] > m) m = z.g[x]; }); su += H.w[x] * m; wu += H.w[x]; }
      o.f = one[vi].map(function (z) { return z ? r3(z.f) : null; }); o.xp = r3(100 * su / wu); out.v[V.n] = o;
    });
    // caps=c1,c2: the last variant for bets up to c x pot, the first one above (every hand best-responds over all sizes)
    if (A.caps) A.caps.split(',').forEach(function (c) {
      var pick = SZ.map(function (z, i) { return one[z !== 'j' && +z <= +c ? VARS.length - 1 : 0][i]; }), H = null, su = 0, wu = 0; pick.forEach(function (z) { if (z) H = z.H; });
      for (var x = 0; x < H.n; x++) { var m = 0; pick.forEach(function (z) { if (z && z.g[x] > m) m = z.g[x]; }); su += H.w[x] * m; wu += H.w[x]; }
      out.v['cap' + c] = { xp: r3(100 * su / wu) };
    });
    print('X ' + JSON.stringify(out));
  }
  print('DONE ' + n);
})();
