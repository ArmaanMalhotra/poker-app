/* v3-solver: harvest real heads-up solve specs from Elite's own play, one JSON object per line ("SPEC {...}").
   jsc sim/bench/diag/sv3_corpus.js -- n=2 depth=20 hands=200 seed=1 every=5 > corpus.txt   (read back by sv3_bench.js)
   Play is iteration-capped (det) with the caps scaled by cs=0.3, so harvesting is quick; the specs hold the beliefs only. */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), N = +(A.n || 2), DEPTH = +(A.depth || 20), HANDS = +(A.hands || 100), EV = +(A.every || 5), seed = +(A.seed || 1);
P.EliteBench = { iterCap: true, capScale: +(A.cs || 0.3) };
var c = 0;
function r5(a) { return a ? Array.prototype.map.call(a, function (x) { return +x.toPrecision(5); }) : a; }
P.EliteDiag = { onSolve: function (s, spec, t) {
  if (c++ % EV) return;
  var o = {}; for (var k in spec) if (k !== 'rng' && k !== 'cancel' && k !== 'iters' && k !== 'msBudget' && k !== 'ranges' && k !== 'gadget') o[k] = spec[k];
  o.ranges = spec.ranges.map(r5);
  if (spec.gadget) o.gadget = { p: spec.gadget.p, alt: r5(spec.gadget.alt), pg: spec.gadget.pg, e: r5(spec.gadget.e) };
  o.kind = t.kind; o.fmt = N + 'max' + DEPTH; o.seed = c * 7919 + seed;
  print('SPEC ' + JSON.stringify(o));
} };
var g = DX.makeGame(P, { seed: seed * 101 + N * 7 + DEPTH, tiers: N === 2 ? ['elite', A.opp || 'elite'] : DX.mixedTiers(N, 2, seed % 3), depth: DEPTH });
for (var k = 0; k < HANDS; k++) if (DX.playHand(P, g, DEPTH, null) === false) break;
