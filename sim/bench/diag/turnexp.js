/* How exploitable is Elite's turn defence? (research/v3/turnfix.md)
   At logged heads-up turn spots (gtowspots.js replay: big blind, single-raised pots, first turn bet after a check) the bet is replaced
   by every size in sizes= (x pot, 'j' = all-in) and Elite answers through its real decision code (observation solve, gadget, decision
   solve), under any econf=. A player who knows Elite's whole strategy then best-responds with every hand as LBR does (check down after a
   call, a raise counts as a call). Per size: Elite's range fold, and the player's gain over checking in % of the pot (mean over its belief
   range); best = every hand picks its best size. Lower = harder to exploit.
   jsc sim/bench/diag/turnexp.js -- in=<log> snap=<snap> [max=8] [every=11] [off=1] [sizes=0.33,0.75,1.5,j] [econf=..] (lists with ';')
   (The first version rebuilt the solves by hand on the old engine; its table is in turnfix.md section 3.) */
globalThis.__BRIDGE_LIB = true;
load('sim/bench/lib.js'); load('sim/bench/ext/slumbot_proto.js'); load('sim/bench/ext/bridge.js');
(function () {
  var A = BENCH.args, P = BENCH.loadAll(), B = BRIDGE, lines = read(A['in']).split('\n'), EVERY = +(A.every || 11), MAX = +(A.max || 8), SZ = (A.sizes || '0.33,0.75,1.5,j').split(',');
  if (A.econf) A.econf.split(',').forEach(function (kv) { var p = kv.split(':'), v = p.slice(1).join(':').replace(/;/g, ','); try { v = JSON.parse(v); } catch (e) { } P.Elite.CONFIG[p[0]] = v; });
  var snap = A.snap ? JSON.parse(read(A.snap)) : null, r0 = B.handle({ cmd: 'init', restore: snap && (snap.snap || snap) }); if (!r0.ok) throw new Error(r0.error);
  function r3(x) { return +(+x).toFixed(3); }
  var n = 0, id = 900000;
  function ask(r, at) {
    var res = B.handle({ cmd: 'act', hand: ++id, seed: ((((1 * 1000003) ^ (r.i * 2654435761)) >>> 0) || 1), client_pos: r.client_pos, hole: r.hole, board: r.board.slice(0, 4), action: at, replay: true }), cur = B.cur(); if (cur) cur.sent = {};
    if (!res.ok) return null;
    var g = B.game(), h = g.state.hand, L = P.Engine.legal(g.state), ls = g.eliteStores[0].lastSolve;
    return ls && ls.handId === h.id && ls.actionIndex === h.actions.length && ls.sol ? { s: ls.sol, pot: L.pot - L.toCall, to: L.toCall } : null;
  }
  for (var li = +(A.off || 1); li < lines.length && n < MAX; li += EVERY) {
    if (!lines[li]) continue;
    var r = JSON.parse(lines[li]), m = /^(b\d+c\/[^\/]*\/k)b(\d+)/.exec(r.action); if (r.positions[0] !== 'BB' || !m) continue;
    var a0 = ask(r, m[1] + 'b' + m[2]); if (!a0) continue;
    var one = SZ.map(function (z) {
      var to = z === 'j' ? Math.round(20000 - a0.pot / 2) : Math.round(+z * a0.pot), q = ask(r, m[1] + 'b' + to); if (!q) return null;
      var d = q.s, me = d.tree.root.p, op = 1 - me, sd = d.strategy(d.tree.root, true), H = d.H[me], nA = d.tree.root.acts.length, f = new Float64Array(H.n), c = new Float64Array(H.n), F = 0, W = 0, x;
      for (x = 0; x < H.n; x++) { f[x] = H.w[x] * sd[x * nA]; c[x] = H.w[x] - f[x]; F += f[x]; W += H.w[x]; }
      var mf = d.compat(op, f), mc = d.compat(op, c), ec = d.share(op, c).slice(), ea = d.share(op, H.w).slice(), G = {}, ws = 0, gs = 0;
      for (x = 0; x < d.H[op].n; x++) { var t = mf[x] + mc[x], v = t > 0 ? ((mf[x] * q.pot + mc[x] * (ec[x] * (q.pot + 2 * q.to) - q.to)) / t - ea[x] * q.pot) / q.pot : 0; G[d.H[op].combo[x]] = [d.H[op].w[x], v]; ws += d.H[op].w[x]; gs += d.H[op].w[x] * Math.max(0, v); }
      return { f: r3(F / W), x: r3(100 * gs / ws), G: G };
    });
    if (one.some(function (z) { return !z; })) continue;
    var su = 0, wu = 0; for (var k in one[0].G) { var b = 0; one.forEach(function (z) { if (z.G[k] && z.G[k][1] > b) b = z.G[k][1]; }); su += one[0].G[k][0] * b; wu += one[0].G[k][0]; }
    n++; print('X ' + JSON.stringify({ hand: r.i, f: one.map(function (z) { return z.f; }), x: one.map(function (z) { return z.x; }), best: r3(100 * su / wu) }));
  }
  print('DONE ' + n);
})();
