/* Tilt-detector design data (Phase 3): scripted s:tilter seats vs a scripted baseline (fast, no Elite), one row per
   (hand, tilter seat) with the tilter's PUBLIC per-hand features and its true tilt state during that hand.
   jsc sim/bench/diag/tilt_rows.js -- n=2|6 hands=4000 seed=1 depth=20 > rows.json
   row = [handNo, seat, truth, vol, pfr, threebet, aggActs, acts, net/startStack, |net|>1.5bb, showdown]
   Scores built from these rows must only use rows of hands < the scored hand (sim/bench/diag/tilt_eval.py). */
load('sim/bench/lib.js'); load('sim/bench/scripted.js');
(function () {
  var P = BENCH.loadAll(), A = BENCH.args, N = +(A.n || 2), H = +(A.hands || 4000), SEED = +(A.seed || 1), D = +(A.depth || 20);
  var seats = [];
  for (var i = 0; i < N; i++) (function (i) {
    var kd = i === 0 ? 'baseline' : 'tilter';
    seats.push({ factory: function (P, s, g) { return SCRIPTED.make(kd, P, s, g, BENCH.mix(SEED * 7 + 9, i), {}); }, name: kd });
  })(i);
  var g = BENCH.makeGame({ seats: seats, seed: SEED, depth: D, scale: 0.35 }), rows = [];
  for (var k = 0; k < H; k++) {
    BENCH.prepHand(g, k % N, D, BENCH.mix(SEED * 3 + 1, k));
    var truth = {};
    for (var s0 = 1; s0 < N; s0++) truth[s0] = !!g.bots[s0].bench.tilted; // state during the hand (handEnd updates it after)
    var h = BENCH.playHand(g, null), bb = g.state.bb;
    for (var s = 1; s < N; s++) {
      var vol = 0, pfr = 0, tb = 0, agg = 0, acts = 0, raisesBefore = 0;
      h.actions.forEach(function (a) {
        if (a.street === 0 && a.seat >= 0 && (a.type === 'raise' || a.type === 'bet')) { if (a.seat === s) { pfr = 1; if (raisesBefore >= 1) tb = 1; } raisesBefore++; }
        if (a.seat !== s) return;
        if (a.street === 0 && (a.type === 'call' || a.type === 'raise' || a.type === 'bet')) vol = 1;
        if (a.type === 'call' || a.type === 'raise' || a.type === 'bet' || a.type === 'check' || a.type === 'fold') acts++;
        if (a.type === 'raise' || a.type === 'bet') agg++;
      });
      var net = h.result.net[s] || 0, sd = !h.result.uncontested && h.result.shown.indexOf(s) >= 0 ? 1 : 0;
      rows.push([k, s, truth[s] ? 1 : 0, vol, pfr, tb, agg, acts, +(net / Math.max(1, h.startStacks[s])).toFixed(4), Math.abs(net) > 1.5 * bb ? 1 : 0, sd]);
    }
  }
  print(JSON.stringify({ n: N, hands: H, seed: SEED, depth: D, rows: rows }));
})();
