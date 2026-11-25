/* Checks for the bench's per-hand RNG streams (lib.js seedHand, dup.js rs=1; research/phase0/bench.md "Pairing fix").
   jsc sim/bench/test_pairing.js -- [hands=150] [opp=maniac]
   Two runs of the same HU table (Intermediate vs a scripted bot) on the same deal seeds; run B consumes one extra
   controller-RNG draw and one scripted-bot draw between two actions of hand `at` (a stand-in for any difference between paired runs that
   changes how many random draws are made). Checks:
   1. the deck of every deal is identical in both runs (with and without reseeding)
   2. rs=1: two identical runs are bit-identical, and the extra draw changes nothing (every hand's actions and net equal)
   3. rs=0 (old behaviour): the extra draw desynchronises the rest of the session (reported, expected to differ) */
load('sim/bench/lib.js');
load('sim/bench/scripted.js');
(function () {
  var P = BENCH.loadAll(), A = BENCH.args, H = +(A.hands || 150), OPP = A.opp || 'maniac', AT = 5, fails = 0;
  function run(rs, extra) {
    var seats = [{ tier: 'intermediate', arch: P.Archetypes.BY_TIER.intermediate[0] },
      { factory: function (P, seat, g) { return SCRIPTED.make(OPP, P, seat, g, 12345); }, name: 's:' + OPP }];
    var g = BENCH.makeGame({ seats: seats, seed: 4321, depth: 20, scale: 0.35, reseed: rs }), out = [];
    for (var k = 0; k < H; k++) {
      BENCH.prepHand(g, k % 2, 20, BENCH.mix(777, k + 1));
      var nAct = 0;
      var h = BENCH.playHand(g, { beforeApply: function () { if (extra && k === AT && nAct++ === 1) { g.aiRng.next(); g.bots[1].bench.rng.next(); } } });
      out.push({ deck: JSON.stringify(h.deck), acts: JSON.stringify(h.actions.map(function (x) { return [x.seat, x.type, x.to || 0, x.add || 0]; })), net: JSON.stringify(h.result.net) });
    }
    return out;
  }
  function cmp(a, b, field) { var d = 0; for (var i = 0; i < a.length; i++) if (a[i][field] !== b[i][field]) d++; return d; }
  var r1 = run(true, false), r1b = run(true, false), r2 = run(true, true), o1 = run(false, false), o2 = run(false, true);
  var dk = cmp(r1, r2, 'deck') + cmp(o1, o2, 'deck') + cmp(r1, o1, 'deck');
  print('deck differs in ' + dk + ' of ' + 3 * H + ' deal comparisons (expect 0)'); if (dk) fails++;
  var rep = cmp(r1, r1b, 'acts') + cmp(r1, r1b, 'net');
  print('rs=1 identical runs: ' + rep + ' differing hands (expect 0)'); if (rep) fails++;
  var dr = cmp(r1, r2, 'acts');
  print('rs=1 with an extra draw in hand ' + AT + ': ' + dr + ' of ' + H + ' hands play differently (expect 0)'); if (dr) fails++;
  var dold = cmp(o1, o2, 'acts');
  print('rs=0 with the same extra draw: ' + dold + ' of ' + H + ' hands play differently (old behaviour: sessions desynchronise)');
  print(fails ? fails + ' FAILURES' : 'ALL OK');
})();
