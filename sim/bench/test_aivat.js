/* Checks for the AIVAT-lite correction (lib.js aivatCorrections):
   1. zero-sum: the corrections of all seats add to 0 every hand
   2. unbiasedness: per seat, the mean correction is 0 within its 95% CI (it is a sum of zero-mean control variates)
   3. variance reduction: sd of net vs sd of net+correction
   jsc sim/bench/test_aivat.js -- [n=2] [hands=3000] [depth=20] [tiers=intermediate,advanced] */
load('sim/bench/lib.js');
(function () {
  var P = BENCH.loadAll(), A = BENCH.args, N = +(A.n || 2), H = +(A.hands || 3000), D = +(A.depth || 20);
  var tiers = (A.tiers || 'intermediate,advanced').split(','), seats = [];
  for (var i = 0; i < N; i++) seats.push({ tier: tiers[i % tiers.length] });
  var g = BENCH.makeGame({ seats: seats, seed: +(A.seed || 99), depth: D, scale: 0.35 }), rng = new P.RNG(4242);
  var maxSum = 0, corr = [], net = [], adj = [], fails = 0;
  for (i = 0; i < N; i++) { corr.push([]); net.push([]); adj.push([]); }
  for (var k = 0; k < H; k++) {
    BENCH.prepHand(g, k % N, D, BENCH.mix(77, k));
    var h = BENCH.playHand(g, null), c = BENCH.aivatCorrections(h, 1500, rng), s = 0;
    for (i = 0; i < N; i++) { s += c.all[i]; corr[i].push(c.all[i] / 50); net[i].push(h.result.net[i] / 50); adj[i].push((h.result.net[i] + c.all[i]) / 50); }
    maxSum = Math.max(maxSum, Math.abs(s));
  }
  print('max |sum of corrections| over ' + H + ' hands: ' + maxSum.toExponential(2) + ' chips');
  if (maxSum > 1e-6) { fails++; print('FAIL zero-sum'); }
  for (i = 0; i < N; i++) {
    var cc = BENCH.ci95(corr[i]), a = BENCH.ci95(net[i]), b = BENCH.ci95(adj[i]);
    var z = cc.mean / cc.se;
    print('seat ' + i + ' (' + seats[i].tier + '): mean corr ' + (100 * cc.mean).toFixed(2) + ' bb/100 (z=' + z.toFixed(2) + ')  sd/hand net ' + a.sd.toFixed(2) + 'bb -> corrected ' + b.sd.toFixed(2) + 'bb');
    if (Math.abs(z) > 3.3) { fails++; print('FAIL bias? |z| > 3.3'); }
  }
  print(fails ? fails + ' FAILURES' : 'ALL OK');
})();
