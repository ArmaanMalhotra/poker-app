/* The on-the-fly preflop solver in slices (P.PreSolver.job, P.Elite.rsJob): jsc sim/test_presolver.js [hands per table]
   1. PreSolver.job in 0 ms slices gives the bit-identical result of solve().
   2. Hands played with every solve warmed through rsJob are the hands played without it, and with it no decision or range lookup
      is left to solve synchronously. Prints the longest slice. */
load('sim/bench/diag/common.js');
var P = DX.loadAll(), PS = P.PreSolver, E = P.Elite, fails = 0, HANDS = +((typeof arguments !== 'undefined' && arguments[0]) || 14), specs = [], big = 0, bigDesc = '';
P.EliteBench = { iterCap: true, capScale: 0.1 };
function ok(c, m) { if (!c) { fails++; print('FAIL ' + m); } else print('ok   ' + m); }
function play(n, depth, seed, warm) {
  var out = [], g = new P.Game({ mode: 'sim', seed: seed, humanSeat: -1, tiers: Array(n).fill('elite'), archs: Array(n).fill('machine'), trialScale: 0.3, sb: 50, bb: 100, startStack: depth * 100 });
  var rng = new P.RNG(seed * 7 + 1);
  for (var k = 0; k < HANDS; k++) {
    for (var s = 0; s < n; s++) { g.state.seats[s].stack = depth * 100; g.state.seats[s].busted = false; }
    g.startHand(); var h = g.state.hand, guard = 0;
    while (!h.done && guard++ < 200) {
      if (warm) Object.keys(g.bots).forEach(function (b) { for (var j; (j = E.rsJob(g.eliteView(+b)));) for (var fin = false; !fin;) { var t = Date.now(); fin = j.step(24); t = Date.now() - t; if (t > big) { big = t; bigDesc = n + '-handed ' + depth + 'bb'; } } });
      var d = g.decideBot(), a = d.action, L = P.Engine.legal(g.state);
      if (h.street === 0 && rng.next() < 0.5) { // odd lines: limps, cold calls, big raises, some all-ins
        var u = rng.next(); a = u < 0.55 ? { type: L.toCall > 0 ? 'call' : 'check' } : u < 0.93 && L.canRaise ? { type: 'raise', to: Math.min(L.maxTo, Math.max(L.minTo, Math.round(L.currentBet * (2 + 3 * rng.next())))) } : L.canRaise ? { type: 'raise', to: L.maxTo } : { type: 'fold' };
      }
      out.push(JSON.stringify([d.action, d.meta && d.meta.path, d.meta && d.meta.probs])); g.apply(a);
    }
  }
  return out;
}
var solve0 = PS.solve, job0 = PS.job;
PS.job = function (sp) { specs.push(sp); return job0(sp); };
[[6, 100], [7, 20], [3, 40]].forEach(function (x, i) {
  E.rsStats.sync = E.rsStats.jobs = 0; E.rsClear(); if (x[0] === 3) { play(x[0], x[1], 50 + i, false); E.rsStats.sync = 0; E.rsClear(); } // (the first postflop solves of a process can differ in the third digit from later ones, sliced or not)
  var a = play(x[0], x[1], 50 + i, false), s0 = E.rsStats.sync;
  E.rsStats.sync = E.rsStats.jobs = 0; E.rsClear(); var b = play(x[0], x[1], 50 + i, true);
  for (var q = 0; q < Math.max(a.length, b.length); q++) if (a[q] !== b[q]) { print('first difference at ' + q + ': ' + a[q] + ' | ' + b[q]); break; }
  ok(s0 > 0 && a.length === b.length && a.every(function (y, k) { return y === b[k]; }), x[0] + '-handed ' + x[1] + 'bb: ' + a.length + ' decisions identical with and without slices (' + s0 + ' solves)');
  ok(E.rsStats.sync === 0 && E.rsStats.jobs > 0, '... every solve was warmed (' + E.rsStats.jobs + ' in slices, ' + E.rsStats.sync + ' left)');
});
PS.job = job0;
specs.sort(function (a, b) { return b.p.length - a.p.length; });
var same = 0, tot = 0, worst = 0, slow = 0; specs.slice(0, 12).concat(specs.slice(-6)).forEach(function (sp) {
  var t = Date.now(), a = PS.solve(sp); slow = Math.max(slow, Date.now() - t); t = Date.now(); var j = PS.job(sp); worst = Math.max(worst, Date.now() - t);
  for (var fin = false; !fin;) { t = Date.now(); fin = j.step(0); worst = Math.max(worst, Date.now() - t); }
  tot++; var b = j.res; if (!a && !b || a && b && a.pr.every(function (v, i) { return v === b.pr[i]; }) && a.ev.every(function (v, i) { return v === b.ev[i]; })) same++;
});
ok(same === tot, 'job() in single steps = solve(), bit for bit (' + same + '/' + tot + ' specs, up to ' + specs[0].p.length + ' players)');
print('longest slice at 24 ms: ' + big + ' ms (' + bigDesc + '); longest single step ' + worst + ' ms; longest whole solve ' + slow + ' ms');
print(fails ? fails + ' FAILURES' : 'presolver: all ok');
