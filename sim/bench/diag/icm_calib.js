/* How good is Malmuth-Harville in this app's tournaments? Plays bot-only tournaments and compares prizes won with the prize equity
   at the start of every hand. jsc sim/bench/diag/icm_calib.js -- n=200 seed=1 tier=advanced
   Prints one JSON line of sums per tournament-start state bucket (merge several seeds with icm_calib.py):
   share bucket x players left: [n, sum prize, sum ICM], seat distance to the big blind the same way, and the log-likelihood of
   the winner / runner-up under P(first) ~ stack^a for a grid of a (a = 1 is Malmuth-Harville). */
load('sim/bench/lib.js');
var P = BENCH.loadAll(), A = BENCH.args, N = +(A.n || 100), SEED = +(A.seed || 1), TIER = A.tier || 'advanced', NP = +(A.players || 5), I = P.IcmPf;
var AL = [0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5], bins = {}, pos = {}, short = {}, L1 = {}, L2 = {};
function add(o, k, p, e) { var b = o[k] || (o[k] = [0, 0, 0]); b[0]++; b[1] += p; b[2] += e; }
for (var d = 0; d < N; d++) {
  var g = new P.Game({ mode: 'sim', format: 'tourney', seed: SEED * 100003 + d, humanSeat: -1, tiers: Array(NP).fill(TIER), trialScale: 0.2, eliteBench: { iterCap: true, capScale: 0.05 } }), S = [], gd = 0;
  while (g.liveCount() > 1 && gd++ < 400) {
    if (!g.startHand()) break;
    var h = g.state.hand, live = []; h.startStacks.forEach(function (x, i) { if (x > 0) live.push(i); });
    if (live.length > 2) S.push({ s: h.startStacks.slice(), live: live, bb: h.bbSeat, bbc: g.state.bb });
    var q = 0; while (!h.done && q++ < 300) g.apply(g.decideBot().action); g.dayLog.length = 0;
  }
  var pr = []; for (var i = 0; i < NP; i++) pr.push(g.prizeOf(i)); var pl = []; for (i = 0; i < NP; i++) pl.push(g.placeOf(i));
  S.forEach(function (x) {
    var e = P.Tourney.icmEquity(x.s, g.tour.prizes), n = x.live.length, tot = NP * 1000;
    x.live.forEach(function (s) {
      var sh = x.s[s] / tot * n, k = n + ':' + (sh < 0.25 ? 'a<.25' : sh < 0.5 ? 'b<.5' : sh < 0.8 ? 'c<.8' : sh < 1.25 ? 'd<1.25' : sh < 1.8 ? 'e<1.8' : 'f>1.8'); add(bins, k, pr[s], e[s]);
      var dist = 0, z = s; while (z !== x.bb && dist < NP) { z = (z + 1) % NP; if (x.s[z] > 0) dist++; } // hands acted after me until the BB
      add(pos, n + ':' + (s === x.bb ? 'BB' : 'bb-' + dist), pr[s], e[s]);
      if (x.s[s] < 6 * x.bbc) add(short, n + ':' + (s === x.bb ? 'BB' : 'bb-' + dist), pr[s], e[s]);
    });
    var w = pl.indexOf(1), r = pl.indexOf(2);
    AL.forEach(function (a) { var t = 0, t2 = 0; x.live.forEach(function (s) { var y = Math.pow(x.s[s], a); t += y; if (s !== w) t2 += y; }); L1[a] = (L1[a] || 0) + Math.log(Math.pow(x.s[w], a) / t); L2[a] = (L2[a] || 0) + Math.log(Math.pow(x.s[r], a) / t2); });
  });
}
print('JSON ' + JSON.stringify({ n: N, bins: bins, pos: pos, short: short, L1: L1, L2: L2 }));
