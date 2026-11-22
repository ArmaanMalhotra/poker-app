/* Coverage of Elite decision paths. jsc sim/bench/diag/coverage.js -- ns=3,4,5 depths=10,20,50,100,200 hands=150 scale=0.35 seed=1 [ante=0]
   Mixed tables: 1 Elite at 3-4 seats, 2 Elites at 5+, other seats cycle Advanced/Intermediate/Beginner. Stacks reset every hand.
   Prints one JSON object (counts keyed by dimension) on the last line, prefixed "JSON ". */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll();
var NS = (A.ns || '5').split(',').map(Number), DEPTHS = (A.depths || '20').split(',').map(Number), HANDS = +(A.hands || 100), SCALE = +(A.scale || 0.35);
var out = { meta: { ns: NS, depths: DEPTHS, hands: HANDS, scale: SCALE, ante: +(A.ante || 0) }, rows: {}, thr: {}, pfmap: [], solves: { n: 0, ms: 0 } };
function inc(k, path) { var r = out.rows[k] || (out.rows[k] = {}); r[path] = (r[path] || 0) + 1; }
var cur = null;
P.EliteDiag = {
  onDecision: function (o) {
    var g = o.game, h = g.state.hand, live = 0, vol = 0, i;
    for (i = 0; i < h.p.length; i++) if (h.p[i].inHand && !h.p[i].folded) live++;
    // preflop: players who have voluntarily put chips in (beyond blinds) plus the actor
    var volS = {}; h.actions.forEach(function (a) { if (a.street === 0 && (a.type === 'call' || a.type === 'raise' || a.type === 'bet')) volS[a.seat] = 1; });
    volS[o.bot.seat] = 1; vol = Object.keys(volS).length;
    var st = h.street, inPot = st === 0 ? vol : live;
    var key = [cur.n, cur.depth, st, Math.min(inPot, 5)].join('|');
    inc(key, o.path);
    cur.dec++;
  },
  onSolve: function (s, spec, t) { out.solves.n++; out.solves.ms += t.buildMs + t.runMs; }
};
NS.forEach(function (n) {
  DEPTHS.forEach(function (depth) {
    var tiers = DX.mixedTiers(n, n <= 4 ? 1 : 2, depth);
    var seed = (+(A.seed || 1)) * 1000 + n * 37 + depth;
    var g = DX.makeGame(P, { seed: seed, tiers: tiers, depth: depth, scale: SCALE, ante: +(A.ante || 0) * 50 });
    cur = { n: n, depth: depth, dec: 0 };
    var t0 = Date.now(), all = 0, hands = 0;
    for (var k = 0; k < HANDS; k++) { var d = DX.playHand(P, g, depth, null); if (d === false) break; all += d; hands++; }
    var ms = Date.now() - t0;
    out.thr[n + '|' + depth] = { hands: hands, ms: ms, dec: all, eliteDec: cur.dec, tiers: tiers.join(',') };
    print('n=' + n + ' depth=' + depth + ' hands ' + hands + ' ' + (hands / ms * 1000).toFixed(2) + ' h/s, elite dec ' + cur.dec + ' (' + (cur.dec / ms * 1000).toFixed(1) + '/s), all dec ' + all);
  });
});
(P.EliteDiag.pfmap || []).forEach(function (m) { out.pfmap.push([m.x, m.A, m.B, m.wR, m.t, m.effBB]); });
print('JSON ' + JSON.stringify(out));
