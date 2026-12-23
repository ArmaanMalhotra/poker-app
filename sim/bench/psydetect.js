/* Detection test for the psychology reads (P.PsyRead, research/v3/psyche.md) without any solving, so it is fast:
   jsc sim/bench/psydetect.js -- kinds=none,steam:0.6,... n=6 hands=300 sessions=40 seed=1 [at=100,300]
   One psy:<kind> bot plays n-1 scripted regulars; every regular's seat keeps its own reads of the psy bot (public view only).
   Prints per kind and signal, at each checkpoint: mean read, share of observers whose read is active (|mean| >= gate x sd) with
   the sign +, and with the sign -. On 'none' both shares are false positives. */
load('sim/bench/lib.js'); load('sim/bench/scripted.js'); load('sim/bench/psybots.js');
(function () {
  var P = BENCH.loadAll(), A = BENCH.args, N = +(A.n || 6), H = +(A.hands || 300), SS = +(A.sessions || 30), SEED = +(A.seed || 1), DEPTH = +(A.depth || 20);
  var KINDS = (A.kinds || 'none,steam:0.6,stuck:0.6,spite:0.6,vshot:0.6,timer:0.6,sizer:0.6').split(','), AT = (A.at || H + '').split(',').map(Number), REG = (A.regs || 'baseline,riverbluff').split(','), t0 = Date.now();
  if (A.conf) A.conf.split('+').forEach(function (kv) { var q = kv.split('='); P.PsyRead.CFG[q[0]] = +q[1]; });
  var cbi = function (h) { return function (q) { return P.Cards.comboIndex(h.holes[q][0], h.holes[q][1]); }; }, strs = P.Equity.comboStrengths;
  KINDS.forEach(function (kind) {
    var R = {};
    for (var s = 0; s < SS; s++) {
      var seats = []; for (var i = 0; i < N; i++) seats.push(i === 0 ? { factory: function (P, seat, g) { return PSYBOTS.make(kind, P, seat, g, BENCH.mix(SEED, s * 7 + 1)); }, name: kind }
        : (function (i) { return { factory: function (P, seat, g) { return SCRIPTED.make(REG[i % REG.length], P, seat, g, BENCH.mix(SEED, s * 7 + 1 + i)); }, name: 'reg' }; })(i));
      var g = BENCH.makeGame({ seats: seats, seed: BENCH.mix(SEED, s), depth: DEPTH }), pr = {}, T = {};
      for (var k = 0; k < H; k++) {
        BENCH.prepHand(g, k % N, DEPTH, BENCH.mix(BENCH.mix(SEED, s), k + 1));
        var h = BENCH.playHand(g), res = h.result, sh = res.uncontested ? [] : res.shown, hn = g.state.handNo;
        P.PsyRead.endHand(P.PsyRead.get(pr), h, 0, hn, T, sh.indexOf(0) >= 0 ? cbi(h)(0) : -1, strs);
        P.PsyRead.table(T, h, hn, sh, cbi(h), strs);
        if (AT.indexOf(k + 1) >= 0) ['F', 'G', 'C'].forEach(function (f) { var X = P.PsyRead.CFG[f].x, n = X.length; X.forEach(function (nm, j) {
          var key = f + '.' + nm + '@' + (k + 1), c = R[key] || (R[key] = [0, 0, 0, 0, 0, 0]), m = pr.psy[f].m[j], sd = Math.sqrt(pr.psy[f].V[j * n + j]), on = Math.abs(m) >= P.PsyRead.CFG.gate * sd;
          c[0]++; c[1] += m; c[2] += sd; if (on) c[m > 0 ? 3 : 4]++; c[5] += pr.psy[f].n; }); });
      }
    }
    var out = kind + ' (' + SS + ' x ' + H + ' hands)';
    for (var q in R) if (!/base/.test(q)) out += '\n   ' + (q + '            ').slice(0, 14) + ' mean ' + (R[q][1] / R[q][0]).toFixed(2) + '  sd ' + (R[q][2] / R[q][0]).toFixed(2) + '  on+ ' + (100 * R[q][3] / R[q][0]).toFixed(0) + '%  on- ' + (100 * R[q][4] / R[q][0]).toFixed(0) + '%  (n obs ' + (R[q][5] / R[q][0]).toFixed(0) + ')';
    print(out);
  });
  print('secs ' + ((Date.now() - t0) / 1000).toFixed(1));
})();
