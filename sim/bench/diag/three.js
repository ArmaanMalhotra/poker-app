/* Stage 2.2: 3-way postflop coverage and solve quality. jsc sim/bench/diag/three.js -- n=6 depth=20 hands=200 seed=1 [three=0] [nc=0.2] [det=1]
   Plays mixed tables (DX.mixedTiers) and records, for every Elite postflop decision: players in the pot, the path tag, and for 3-way
   solves the iterations / ms and (for a sample `nc` of them) the local best-response gain of each player (Solver3.gains, % pot).
   Prints "TH {...}" summary lines. three=0 turns the 3-way solver off (Stage 1 behaviour: brain.js fallback). */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll();
var N = +(A.n || 6), DEPTH = +(A.depth || 20), HANDS = +(A.hands || 200), SCALE = +(A.scale || 1), NCF = +(A.nc || 0.2);
if (A.three === '0') P.Elite.CONFIG.search.three = false;
if (A.leaf3) P.Elite.CONFIG.search.threeLeaf = A.leaf3;
var pick = new P.RNG(17), rec = { byLive: {}, paths: {}, s3: [] };
P.EliteDiag = {
  onDecision: function (d) {
    var h = d.game.state.hand; if (h.street === 0) return;
    var live = 0; for (var i = 0; i < h.p.length; i++) if (h.p[i].inHand && !h.p[i].folded) live++;
    var k = live >= 4 ? '4+' : String(live);
    rec.byLive[k] = (rec.byLive[k] || 0) + 1;
    rec.paths[d.path] = (rec.paths[d.path] || 0) + 1;
  },
  onSolve3: function (s, spec) {
    var o = { street: s.tree.street, it: s.t, ms: s.ms, nodes: s.tree.nodes, hands: s.H.map(function (x) { return x.n; }), cur: !!s.tree.cur, pathLen: (spec.path || []).length, potBB: +(spec.pot / (spec.bb || 50)).toFixed(1) };
    if (s.tree.cur && pick.next() < NCF) { var t0 = Date.now(); o.gains = s.gains().map(function (x) { return +(100 * x).toFixed(3); }); o.evalMs = Date.now() - t0; }
    rec.s3.push(o);
  }
};
var g = DX.makeGame(P, { seed: (+(A.seed || 1)) * 337 + N * 3 + DEPTH, tiers: DX.mixedTiers(N, +(A.ne || 2), +(A.rot || 0)), depth: DEPTH, scale: SCALE });
if (A.det === '1') g.eliteBench = { iterCap: true };
var t0 = Date.now();
for (var hn = 0; hn < HANDS; hn++) DX.playHand(P, g, DEPTH, null);
var ms = rec.s3.map(function (x) { return x.ms; }), it = rec.s3.map(function (x) { return x.it; }), gs = [];
rec.s3.forEach(function (x) { if (x.gains) gs.push(x.gains[0] + x.gains[1] + x.gains[2]); });
var byStreet = {}; rec.s3.forEach(function (x) { var b = byStreet[x.street] || (byStreet[x.street] = { n: 0, it: [], ms: [], g: [] }); b.n++; b.it.push(x.it); b.ms.push(x.ms); if (x.gains) b.g.push(x.gains[0] + x.gains[1] + x.gains[2]); });
for (var st in byStreet) { var b = byStreet[st]; byStreet[st] = { n: b.n, itMed: DX.quant(b.it, 0.5), msMed: DX.quant(b.ms, 0.5), msP95: DX.quant(b.ms, 0.95), gainMed: DX.quant(b.g, 0.5), gainP90: DX.quant(b.g, 0.9), nGain: b.g.length }; }
print('TH ' + JSON.stringify({ n: N, depth: DEPTH, hands: HANDS, secs: Math.round((Date.now() - t0) / 1000), byLive: rec.byLive, paths: rec.paths, solves3: rec.s3.length, msMed: DX.quant(ms, 0.5), msP95: DX.quant(ms, 0.95), itMed: DX.quant(it, 0.5), gainSumMedPct: DX.quant(gs, 0.5), gainSumP90Pct: DX.quant(gs, 0.9), byStreet: byStreet }));
