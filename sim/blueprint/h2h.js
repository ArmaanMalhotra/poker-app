/* M1: head-to-head of two blueprint checkpoints inside the abstract game (same abstraction and tree).
   jsc sim/blueprint/h2h.js -- a=<ckpt prefix|uniform> b=<ckpt prefix|uniform> stack=20 deals=200000 [abs=... seed=5 cur=0]
   Each sampled deal is valued exactly over both players' average strategies (a walk of the whole tree with the dealt
   buckets: no action-sampling noise) in both seat assignments (duplicate), so only card luck remains, and most of it
   cancels. Prints A's mean in bb/100 with a 95% CI. cur=1 uses the current (regret-matching) strategies instead. */
['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/ai/bpabs.js'].forEach(function (f) { load(f); });
load('sim/blueprint/game.js'); load('sim/blueprint/mccfr.js'); load('sim/blueprint/tables.js');
var P = Poker, C = P.Cards, E = P.Eval;
var args = {}; arguments.forEach(function (a) { var kv = a.split('='); args[kv[0]] = kv.slice(1).join('='); });
var STACK = +(args.stack || 20), ND = +(args.deals || 200000), rng = new P.RNG(+(args.seed || 5)), CUR = args.cur === '1';
var TB = BPTables.load(args.abs || 'sim/blueprint/data/a50'), nb = TB.nb, G = BPGame.full({ stack: STACK * 50 }, nb);
function mk(pref) { var M = new BPMC(G, { rng: rng }); if (pref && pref !== 'uniform') { var c = BPTables.loadCkpt(pref); M.R = c.R; M.S = c.S; M.t = c.meta.t; } return M; }
var MA = mk(args.a), MB = mk(args.b);
var deck = new Int32Array(52), cards = new Int32Array(9), b7 = [0, 0, 0, 0, 0, 0, 0], bk = [new Int32Array(4), new Int32Array(4)], res = 0;
for (var i = 0; i < 52; i++) deck[i] = i;
function deal() {
  for (var j = 0; j < 9; j++) { var r = j + Math.floor(rng.next() * (52 - j)), x = deck[j]; deck[j] = deck[r]; deck[r] = x; cards[j] = deck[j]; }
  TB.bucketsInto(cards, 4, C.comboIndex(cards[0], cards[1]), C.comboIndex(cards[2], cards[3]), bk);
  for (j = 0; j < 5; j++) b7[j] = cards[4 + j];
  b7[5] = cards[0]; b7[6] = cards[1]; var r0 = E.evaluate(b7, 7); b7[5] = cards[2]; b7[6] = cards[3]; var r1 = E.evaluate(b7, 7);
  res = r0 > r1 ? 1 : r0 < r1 ? -1 : 0;
}
var rows = []; for (var d = 0; d < 64; d++) rows.push(new Float64Array(8));
/* value for player 0 when player q is played by Ms[q] */
function val(n, Ms, d) {
  var k = G.kind[n];
  if (k === 1) return G.base0[n] + (G.w[n] === 0 ? G.T[n] : 0);
  if (k === 2) return G.base0[n] + (res === 0 ? 0.5 : res > 0 ? 1 : 0) * G.T[n];
  if (k === 3) return val(G.kid[G.ka[n]], Ms, d);
  var p = G.p[n], A = G.nA[n], row = rows[d], v = 0;
  if (CUR) Ms[p].cur(n, bk[p][G.st[n]], row); else Ms[p].avg(n, bk[p][G.st[n]], row);
  for (var a = 0; a < A; a++) if (row[a] > 0) { var pa = row[a]; v += pa * val(G.kid[G.ka[n] + a], Ms, d + 1); }
  return v;
}
var s1 = 0, s2 = 0, T0 = Date.now();
for (var q = 0; q < ND; q++) {
  deal();
  var v1 = val(G.root, [MA, MB], 0);          // A in seat 0 (SB)
  var v2 = -val(G.root, [MB, MA], 0);         // A in seat 1 (BB): A's value = -(player 0's)
  var x = (v1 + v2) / 2 / 50 * 100;           // bb/100 per deal (both seats)
  s1 += x; s2 += x * x;
}
var m = s1 / ND, sd = Math.sqrt(s2 / ND - m * m), h = 1.96 * sd / Math.sqrt(ND);
print('H2H ' + JSON.stringify({ a: args.a, b: args.b, deals: ND, bb100: +m.toFixed(2), ci: +h.toFixed(2), secs: +((Date.now() - T0) / 1000).toFixed(1), cur: CUR }));
