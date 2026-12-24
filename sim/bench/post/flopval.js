/* What is a hand really worth on the flop after a heads-up preflop line? Writes flop spots for refsolve.c (evh=1) with the ranges of
   a P.PreSolver chart solve, and (model=1) the share of the pot the chart's realisation model gives every class in the same line.
   jsc sim/bench/post/flopval.js -- depth=45 open=2.5 line=rc|rrc|cc flops=4 seed=1 [mh=300] [jamX=12,6.5]   > spots.txt
   sim/bench/post/flopval.py compares the two. Line letters: c call / check, r raise; the big blind is player 0 (out of position). */
['js/core/rng.js', 'js/core/cards.js', 'js/ai/preflop_data.js', 'js/ai/ranges.js', 'js/ai/solver.js'].forEach(function (f) { load(f); });
var P = globalThis.Poker, C = P.Cards, A = {}; Array.prototype.slice.call(globalThis.arguments || []).forEach(function (a) { var i = a.indexOf('='); A[a.slice(0, i)] = a.slice(i + 1); });
var S = +(A.depth || 45), o = +(A.open || 2.5), LINE = A.line || 'rc', MH = +(A.mh || 300), BB = 50, rng = new P.RNG(1000 + +(A.seed || 1) * 77);
var iso = S <= 12 ? 2.5 : S <= 25 ? 3 : 3.5, sp = Object.assign({ me: 0, dead: 0, cur: 1, level: 0, lastInc: 1, raiseTo: o, full: true, iters: 400, sizes: { c: iso, r: S <= 25 ? 2.6 * o : S <= 45 ? 3.2 * o : 3.8 * o },
  p: [{ c: 0.5, S: S, acted: false, vol: false, blind: true, bb: false, pos: 1, w: null }, { c: 1, S: S, acted: false, vol: false, blind: true, bb: true, pos: 0, w: null }] }, P.PreSolver.model({}));
if (A.jamX) sp.jamX = A.jamX.split(',').map(Number);
var r = P.PreSolver.solve(sp), T = {}; r.tree.forEach(function (n) { T[n.hist] = n; });
var W = [null, null], put = [0.5, 1], cur = 1, h = ''; // walk the line: sequence vectors of both players at its end
for (var i = 0; i < LINE.length; i++) { var nd = T[h], a = nd.acts.map(function (x) { return x.t; }).indexOf(LINE[i]); if (a < 0) throw new Error('no ' + LINE[i] + ' at ' + h); W[nd.p] = r.V[nd.sq[a]]; put[nd.p] = nd.acts[a].to; h += LINE[i]; }
var pot = put[0] + put[1], st = S - put[0], rg = [W[1], W[0]]; // player 0 = big blind
if (A.model === '1') { // the model's share: read from the pot-share matrix the solver used
  var m = P.PreSolver.lineShare(sp, st / pot); [0, 1].forEach(function (p) { print('M ' + LINE + ' ' + p + ' ' + Array.from(m(p === 0 ? rg[1] : rg[0], p === 0)).map(function (x, c) { return x.toFixed(4) + ':' + (1326 * rg[p][c] / C.CLASS_COMBOS[c]).toFixed(4); }).join(' ')); });
} else for (var f = 0; f < +(A.flops || 4); f++) {
  var deck = rng.shuffle(C.freshDeck()), bd = deck.slice(0, 3), out = ['SPOT ' + [LINE, S, o, bd.map(C.cardStr).join('')].join('_'), 'B 3 ' + bd.join(' '), 'P ' + [pot * BB, st * BB, st * BB, BB].join(' ')];
  rg.forEach(function (w) { var tot = 0, l = []; for (var c = 0; c < 169; c++) tot += w[c];
    for (c = 0; c < 169; c++) { var L = C.CLASS_COMBO_LIST[c].filter(function (k) { return bd.indexOf(C.COMBO_A[k]) < 0 && bd.indexOf(C.COMBO_B[k]) < 0; }); if (!L.length) continue; var n = Math.max(1, Math.min(L.length, Math.round(w[c] / tot * MH))), pick = rng.shuffle(L.slice()).slice(0, n); pick.forEach(function (k) { l.push([k, C.COMBO_A[k], C.COMBO_B[k], Math.max(1e-5, 1326 * w[c] / C.CLASS_COMBOS[c] * L.length / n).toPrecision(5)].join(' ')); }); }
    out.push('H ' + l.length + ' ' + l.join(' ')); });
  var P0 = pot * BB, S0 = st * BB;
  (function node(p, b, acted, raises) { // flop street: bet 1/3 or 3/4, raise 60% of the pot after calling, all-in when it is at most 1.5 pots
    var o2 = 1 - p, call = b[o2] - b[p], cur = b[o2], potNow = P0 + b[0] + b[1] + call, acts = [], tos = [], cap = S0;
    if (call > 0) acts.push(['f', 0]); acts.push(['c', cur]);
    if (raises < 3 && cur < cap) { (cur === 0 ? [0.33, 0.75] : [0.6]).forEach(function (z) { var t = cur + z * potNow; if (t < 0.67 * cap) tos.push(Math.round(t)); }); if (!tos.length || cap - cur <= 1.5 * potNow) tos.push(cap); }
    tos.forEach(function (t) { acts.push(['r', t]); });
    function nl(t, pl, na, bb, fw, l) { out.push('N ' + [t, pl, na, bb[0], bb[1], S0 - bb[0], S0 - bb[1], P0, fw].join(' ') + (l ? ' ' + l : '')); }
    nl('a', p, acts.length, b, 0, acts.map(function (x) { return x[1]; }).join(' '));
    acts.forEach(function (x) { var nb = b.slice(); if (x[0] === 'f') { nl('f', -1, 0, b, o2); return; } nb[p] = x[1]; if (x[0] === 'c' && (call > 0 || acted)) { nl('s', -1, 0, nb, 0); return; } node(o2, nb, true, raises + (x[0] === 'r' ? 1 : 0)); });
  })(0, [0, 0], false, 0);
  out.push('END'); print(out.join('\n'));
}
