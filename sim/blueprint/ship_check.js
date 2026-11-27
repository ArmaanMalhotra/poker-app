/* M1 shipping check: does quantising the blueprint leaf table change Elite's solves? (research/elite-diagnosis.md,
   "M1 blueprint leaves shipped").
   jsc sim/blueprint/ship_check.js -- f32=<bp20 file, exact D> alt=<label:file,...> <dup.js args>
   Plays dup.js as given (Elite loads the shipped js/ai/bp/bp20.js itself). At every solve that uses the 'bp' leaf the spot
   is solved again, at the same iterations and with one fixed run-out seed, with each table (the exact Float32 one, the
   shipped one and the alt ones), plus once more with the exact table and ANOTHER run-out seed (the solver's own sampling
   noise, as a yardstick). Reported per table vs exact: the root player's strategy distance per hand (total variation,
   range-weighted mean and max over hands), averaged / maxed over the spots. Prints one JSON line after dup.js's output. */
(function () {
  var args = {};
  Array.prototype.slice.call(globalThis.arguments).forEach(function (a) { var kv = String(a).split('='); args[kv[0]] = kv.slice(1).join('='); });
  var P = globalThis.Poker = globalThis.Poker || {};
  var W = {}, label = null, ready = false, busy = false, maxSpots = +(args.spots || 1e9);
  var alts = (args.alt || '').split(',').filter(Boolean).map(function (x) { var p = x.split(':'); return { l: p[0], f: p.slice(1).join(':') }; });
  var R = { spots: 0 }, rows = {};
  function capture() {
    label = 'ship'; // (the shipped table, already registered: listen replays it)
    P.BPLeaf.listen(function (w) { if (label) W[label] = w; });
    label = 'f32'; load(args.f32);
    alts.forEach(function (a) { label = a.l; load(a.f); });
    label = null; P.BPLeaf.register(W.ship); ready = true;
  }
  function solveWith(spec, w, seed) {
    P.BPLeaf.register(w);
    var sp = {}, k; for (k in spec) sp[k] = spec[k];
    sp.rng = new P.RNG(seed);
    var s = new P.Solver.Solver(sp); s.run(spec.iters || 200, 0);
    if (!s.bpl) throw new Error('bp leaf not active in the check solve');
    return s.rootRangeStrategy();
  }
  function dist(a, b) {
    var n = a.H.n, A = a.A, sw = 0, m = 0, mx = 0;
    for (var h = 0; h < n; h++) {
      var tv = 0; for (var x = 0; x < A; x++) tv += Math.abs(a.st[h * A + x] - b.st[h * A + x]);
      tv *= 0.5; sw += a.H.w[h]; m += a.H.w[h] * tv; if (tv > mx) mx = tv;
    }
    return { mean: sw > 0 ? m / sw : 0, max: mx };
  }
  function add(l, d) {
    var r = rows[l] || (rows[l] = { n: 0, mean: 0, max: 0, spotMeanMax: 0 });
    r.n++; r.mean += d.mean; r.max = Math.max(r.max, d.max); r.spotMeanMax = Math.max(r.spotMeanMax, d.mean);
  }
  P.EliteDiag = P.EliteDiag || {};
  P.EliteDiag.onSolve = function (s, spec) {
    if (busy || spec.leaf !== 'bp' || !s.bpl || R.spots >= maxSpots) return;
    busy = true;
    try {
      if (!ready) capture();
      var seed = 12345 + R.spots, ref = solveWith(spec, W.f32, seed);
      add('ship', dist(ref, solveWith(spec, W.ship, seed)));
      alts.forEach(function (a) { add(a.l, dist(ref, solveWith(spec, W[a.l], seed))); });
      add('f32_otherSeed', dist(ref, solveWith(spec, W.f32, seed + 7777777)));
      R.spots++;
    } finally { P.BPLeaf.register(W.ship); busy = false; }
  };
  load('sim/bench/dup.js');
  Object.keys(rows).forEach(function (l) { var r = rows[l]; r.mean /= Math.max(1, r.n); });
  print(JSON.stringify({ shipCheck: { spots: R.spots, vsExactF32: rows } }));
})();
