/* Checks for the AIVAT-lite correction (lib.js aivatCorrections):
   1. zero-sum: the corrections of all seats add to 0 every hand
   2. unbiasedness: per seat, the mean correction is 0 within its 95% CI (it is a sum of zero-mean control variates)
   3. variance reduction: sd of net vs sd of net+correction
   jsc sim/bench/test_aivat.js -- [n=2] [hands=3000] [depth=20] [tiers=intermediate,advanced] [scripted=maniac,stabber,...] [dseed=77 (deal seed)]
   scripted=: seat the given scripted bots (sim/bench/scripted.js) instead of tiers, cycling through the list (Phase 2:
   all-in-heavy and long-session bots); the game's module copy can be switched with jsroot= (lib.js).
   rs=1: per-hand RNG streams and a per-deal AIVAT Monte-Carlo seed, exactly as dup.js rs=1 (the pairing fix). */
load('sim/bench/lib.js');
load('sim/bench/scripted.js');
(function () {
  var P = BENCH.loadAll(), A = BENCH.args, N = +(A.n || 2), H = +(A.hands || 3000), D = +(A.depth || 20);
  var tiers = (A.tiers || 'intermediate,advanced').split(','), seats = [];
  var kinds = A.scripted ? A.scripted.split(',') : null;
  for (var i = 0; i < N; i++) seats.push(kinds ? (function (kd, i) { return { factory: function (P, seat, g) { return SCRIPTED.make(kd, P, seat, g, BENCH.mix(5, i)); }, name: 's:' + kd, tier: 's:' + kd }; })(kinds[i % kinds.length], i) : { tier: tiers[i % tiers.length] });
  var RS = A.rs === '1';
  var g = BENCH.makeGame({ seats: seats, seed: +(A.seed || 99), depth: D, scale: 0.35, reseed: RS }), rng = new P.RNG(4242);
  var maxSum = 0, corr = [], net = [], adj = [], fails = 0;
  for (i = 0; i < N; i++) { corr.push([]); net.push([]); adj.push([]); }
  for (var k = 0; k < H; k++) {
    var dealSeed = BENCH.mix(+(A.dseed || 77), k);
    BENCH.prepHand(g, k % N, D, dealSeed);
    var h = BENCH.playHand(g, null), c = BENCH.aivatCorrections(h, 1500, RS ? new P.RNG(BENCH.mix(dealSeed, 0xa17a7) || 3) : rng), s = 0;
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
