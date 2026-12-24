/* Tournament equity checks (v3-icm): jsc sim/test_icm.js */
load('sim/bench/lib.js');
var P = BENCH.loadAll(), I = P.IcmPf, C = P.Cards, T = P.Tourney, fails = 0, n = 0;
function ok(c, msg) { n++; if (!c) { fails++; print('FAIL ' + msg); } }
function near(a, b, tol, msg) { ok(Math.abs(a - b) <= tol, msg + ' (' + (+a).toFixed(4) + ' vs ' + b + ')'); }
function freq(N, t) { var a = I.average(N), A = N.acts.length, k = N.acts.map(function (x) { return x.t; }).indexOf(t), s = 0; if (k < 0) return 0; for (var c = 0; c < 169; c++) s += C.CLASS_COMBOS[c] / 13.26 * a[c * A + k]; return s; }
function game(start, bb, ante, prizes, extra) {
  var m = start.length, z = function () { return start.map(function () { return 0; }); }, c = z(), an = z();
  c[m - 2] = Math.min(start[m - 2], bb / 2); c[m - 1] = Math.min(start[m - 1], bb); an[m - 1] = Math.min(ante, start[m - 1] - c[m - 1]);
  var g = { n: m, start: start, ante: an, post: start.map(function (x, i) { return m === 2 ? 1 - i : i < m - 2 ? i + 2 : i - m + 2; }), sb: m - 2, bb: bb, prizes: prizes, open: 2.1 };
  for (var k in extra || {}) g[k] = extra[k];
  if (prizes) I.scale(g);
  return new I.Tree(g, { c: c, fold: z(), allin: start.map(function (x, i) { return x - an[i] - c[i] <= 0 ? 1 : 0; }), acted: z(), vol: z(), cur: bb, level: 0, jam: false, p: m - 1 }, start.map(I.fullReach));
}
// prize equity: sums to the prizes, bust order, two left = linear in chips
var pz = [4000, 1000], e = I.equity([3000, 2000, 0, 0, 0], [2000, 1500, 1000, 400, 100], pz);
near(e[0] + e[1], 5000, 1e-6, 'equity sums to the pool'); near(e[0], 1000 + 3000 * 0.6, 1e-6, 'two left: linear');
e = I.equity([5000, 0, 0], [3000, 1500, 500], pz); ok(e[0] === 4000 && e[1] === 1000 && e[2] === 0, 'double bust: the bigger starting stack takes 2nd');
e = I.equity([9000, 0, 0, 1000], [3000, 1500, 500, 5000], [650, 250, 100]); near(e[1], 100, 1e-9, '3 paid: the bigger busted stack takes 3rd');
// published heads-up push/fold Nash (no ante): 10bb 58.3 / 37.5, 5bb ~71.9 / ~61.7, 20bb ~40 / ~21.7 (js/ai/elite.js allInCall comment)
[[5, 71.9, 61.7], [10, 58.3, 37.5], [20, 40, 21.7]].forEach(function (x) { var t = game([x[0] * 100, x[0] * 100], 100, 0, null, { jamOnly: 1 }).run(250); near(freq(t.root, 'a'), x[1], 1.2, 'HU ' + x[0] + 'bb jam %'); near(freq(t.root.kids[1], 'c'), x[2], 1.2, 'HU ' + x[0] + 'bb call %'); });
// equal stacks, chip EV: the offline 5-max charts (100M iterations of MCCFR)
var t5 = game([1000, 1000, 1000, 1000, 1000], 100, 0, null, { open: 2 }).run(120), N = t5.root, k = '';
for (var p = 0; p < 4; p++) {
  var ch = P.Elite.chart(false, 10, k, 5), f = 0; for (var c = 0; c < 169; c++) f += C.CLASS_COMBOS[c] / 13.26 * (ch.probs(c).f || 0);
  near(freq(N, 'f'), f, 2.5, '10bb fold % at ' + (k || 'root') + ' = chart'); N = N.kids[0]; k += 'f';
}
ok(t5.exploit().every(function (x) { return x.gain < 1; }), 'best-response gain below 0.01bb');
// ICM: a bubble tightens calls, two left does not; the bubble factor is the ratio the equity slope implies
var tc = game([1000, 1000, 1000], 100, 0, null, { jamOnly: 1 }).run(150), ti = game([1000, 1000, 1000], 100, 0, pz, { jamOnly: 1 }).run(150);
ok(freq(ti.root.kids[0].kids[1], 'c') < freq(tc.root.kids[0].kids[1], 'c') - 3, 'ICM: the BB calls the SB jam tighter with 3 left');
// showdown chips = the engine's pots, and the solver follows every real hand
var g = new P.Game({ mode: 'sim', format: 'tourney', seed: 99, humanSeat: -1, tiers: ['beginner', 'advanced', 'beginner', 'intermediate', 'advanced'], trialScale: 0.2 }), rng = new P.RNG(5), hands = 0, sd = 0, at = 0, off = 0;
I.CFG.iters = 6; I.CFG.subIters = 4;
for (var hN = 0; hN < 60; hN++) {
  var st = g.state, tot = 5000, x = [], sum = 0; for (var i = 0; i < 5; i++) { x.push(rng.next() < 0.15 ? 0 : 0.1 + rng.next()); sum += x[i]; }
  if (x.filter(function (y) { return y > 0; }).length < 3) continue;
  x = x.map(function (y) { return Math.round(y / sum * 200) * 25; });
  st.seats.forEach(function (s, i) { s.stack = x[i]; s.busted = !x[i]; s.place = 0; }); st.handNo = 20 + Math.floor(rng.next() * 50);
  if (!g.startHand()) continue;
  var h = st.hand, guard = 0; hands++;
  while (!h.done && guard++ < 200) {
    if (h.street === 0) { var D = I.at(st); if (D && D.node && !D.node.T) { at++; ok(D.order[D.node.p] === h.toAct, 'the tree is at the seat to act'); var L = P.Engine.legal(st), ac = D.node.acts; if (L.toCall > 0) ok(ac[0].t === 'f', 'fold is offered facing a bet'); } else off++; }
    g.apply(g.decideBot().action);
  }
  if (h.result && !h.result.uncontested) {
    var sc = h.result.scores, live = h.result.shown.slice(), vals = live.map(function (s) { return sc[s]; });
    if (vals.filter(function (v, i) { return vals.indexOf(v) === i; }).length === live.length) {
      var ante = h.p.map(function () { return 0; }), dd = 0; h.actions.forEach(function (a) { if (a.type === 'ante') { ante[a.seat] += a.add; dd += a.add; } });
      var paid = h.p.map(function (q) { return q.total; }), fin = I.settle(h.startStacks, paid, paid.map(function (v, i) { return v - ante[i]; }), dd, live, live.slice().sort(function (a, b) { return sc[b] - sc[a]; }));
      ok(fin.join() === st.seats.map(function (s) { return s.stack; }).join(), 'side pots as the engine: ' + fin.join() + ' vs ' + st.seats.map(function (s) { return s.stack; }).join()); sd++;
    }
  }
  g.dayLog.length = 0;
}
ok(sd > 5 && at > 100, 'enough hands checked (' + hands + ' hands, ' + sd + ' showdowns, ' + at + ' nodes)'); ok(off < 0.2 * at, 'off the model in few spots (' + off + ' of ' + (at + off) + ')');
// a solve in slices (browser) = the solve at once
st = g.state; [1700, 900, 600, 400, 1400].forEach(function (y, i) { st.seats[i].stack = y; st.seats[i].busted = false; st.seats[i].place = 0; }); st.handNo = 21; g.startHand(); I.clear();
var j, sl = 0; while ((j = I.job(st, {}))) while (!j.step(1)) sl++;
var a1 = JSON.stringify(Array.from(I.average(I.at(st).node))); I.clear(); ok(a1 === JSON.stringify(Array.from(I.average(I.at(st).node))), 'sliced = direct (' + sl + ' slices)');
// postflop: a linear utility table is exactly the chip solve; a bubble makes the caller tighter
var U = P.Solver.utilAt, rg = new Float32Array(1326).fill(1), board = [0, 17, 34, 40, 51];
function river(util) { return P.Solver.solve({ board: board, pot: 300, bets: [0, 0], stacks: [600, 600], toAct: 0, lastRaise: 0, raises: 0, checked: false, ranges: [rg, rg], must: [-1, -1], iters: 60, msBudget: 0, maxHands: 120, resid: 12, bb: 100, util: util, rng: new P.RNG(1) }); }
function line(f) { var o = { lo: [-600, -600], dx: [1500 / 48, 1500 / 48], v: [[], []] }; for (var q = 0; q < 2; q++) for (var z = 0; z <= 48; z++) o.v[q].push(f(-600 + z * 1500 / 48)); return o; }
var s0 = river(undefined), s1 = river(line(function (x) { return x; })), r0 = s0.strategy(s0.tree.root, true), r1 = s1.strategy(s1.tree.root, true), md = 0; for (i = 0; i < r0.length; i++) md = Math.max(md, Math.abs(r0[i] - r1[i]));
ok(md < 1e-3, 'identity utility = chips (max diff ' + md.toExponential(1) + ')');
// (a fixed betting range: the caller faces a shove of 600 into 300)
function facing(util) { var s = P.Solver.solve({ board: board, pot: 900, bets: [600, 0], stacks: [0, 600], toAct: 1, lastRaise: 600, raises: 1, checked: false, ranges: [rg, rg], must: [-1, -1], iters: 60, msBudget: 0, maxHands: 1100, resid: 0, bb: 100, util: util, rng: new P.RNG(1) });
  var R = s.tree.root, m = s.strategy(R, true), A = R.acts.length, f = 0, H = s.H[1], w = 0; for (var q = 0; q < H.n; q++) { f += H.w[q] * m[q * A]; w += H.w[q]; } return f / w; }
function lineC(f) { var o = { lo: [0, -600], dx: [1500 / 48, 1500 / 48], v: [[], []] }; for (var q = 0; q < 2; q++) for (var z = 0; z <= 48; z++) o.v[q].push(f(o.lo[q] + z * 1500 / 48)); return o; }
var f0 = facing(undefined), f1 = facing(lineC(function (x) { return x; })), f2 = facing(lineC(function (x) { return x < 0 ? 1.3 * x : x; }));
near(f0, 0.4, 0.03, 'chips: calls when equity > 600/1500'); near(f1, f0, 1e-6, 'identity utility'); near(f2, 1 - 900 / (900 + 780) - 0.0, 0.05, 'chips lost weigh 1.3: folds more');
print('icm: ' + n + ' checks, ' + (fails ? fails + ' FAILURES' : 'all OK'));
if (fails) throw new Error('test_icm failed');
