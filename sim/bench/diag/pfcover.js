/* v3-preflop: which preflop path decides for Elite, by table size and opponent mix, and how each path splits fold/call/raise/jam.
   jsc sim/bench/diag/pfcover.js -- ns=5,6,7 hands=400 depth=20 [opp=h:hhq|beginner|advanced|elite] [scale=0.05] [on=0|1] */
var PFS_LIB = 1; load('sim/bench/diag/pfspots.js');
var P = PFS.P, A = DX.args, N0 = (A.ns || '5,6,7').split(',').map(Number), HANDS = +(A.hands || 400), DEP = +(A.depth || 20), OPP = (A.opp || 'beginner').split('+');
if (A.on !== undefined && P.Elite.CONFIG.pfRS) P.Elite.CONFIG.pfRS.on = A.on === '1';
N0.forEach(function (n) {
  var tiers = []; for (var i = 0; i < n; i++) tiers.push(i === 0 ? 'elite' : OPP[(i - 1) % OPP.length]);
  var g = DX.makeGame(P, { seed: 900 + n + +(A.seed || 0), tiers: tiers, depth: DEP, scale: +(A.scale || 0.05) }), cnt = {}, tot = 0, t0 = Date.now(), mx = 0;
  for (var k = 0; k < HANDS; k++) {
    for (var s = 0; s < n; s++) { g.state.seats[s].stack = DEP * g.state.bb; g.state.seats[s].busted = false; }
    g.startHand(); var h = g.state.hand, guard = 0;
    while (!h.done && guard++ < 300) {
      var q = g.toAct(), pre = h.street === 0; if (!pre) break; // preflop only: the hand is dropped at the flop
      var t1 = Date.now(), d = g.decideBot(), ms = Date.now() - t1;
      if (q === 0) { if (ms > mx) mx = ms; tot++; var p = d.meta.path, a = d.action, L = P.Engine.legal(g.state), t = a.type === 'raise' ? (a.to >= L.maxTo ? 'J' : 'R') : a.type === 'fold' ? 'F' : 'C'; var c = cnt[p] || (cnt[p] = { n: 0, F: 0, C: 0, R: 0, J: 0 }); c.n++; c[t]++; }
      g.apply(d.action);
    }
  }
  print(n + '-handed ' + DEP + 'bb vs ' + OPP.join('+') + ': ' + tot + ' preflop decisions, max ' + mx + 'ms, ' + (Date.now() - t0) + 'ms total');
  Object.keys(cnt).sort(function (a, b) { return cnt[b].n - cnt[a].n; }).forEach(function (p) { var c = cnt[p]; print('   ' + DX.pad(p, 34) + DX.lpad((100 * c.n / tot).toFixed(1), 5) + '%  F ' + Math.round(100 * c.F / c.n) + ' C ' + Math.round(100 * c.C / c.n) + ' R ' + Math.round(100 * c.R / c.n) + ' J ' + Math.round(100 * c.J / c.n)); });
});
