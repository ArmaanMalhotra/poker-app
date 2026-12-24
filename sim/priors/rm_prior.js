/* v3-exploit: prior of the response model (P.RespModel, js/ai/opponentModel.js) from hands with every card known.
   gunzip -c sim/data/parsed/pluribus.jsonl.gz > /tmp/plu.jsonl; jsc sim/priors/rm_prior.js -- in=/tmp/plu.jsonl
   Every heads-up postflop action of the 13 human pros is scored under every grid point of its cell with the hand it really held;
   prints per cell the mean log likelihood per action (max = 0), i.e. the PRI literal. Aggregates only: no hands, no names. */
load('sim/bench/lib.js');
(function () {
  var P = BENCH.loadAll(), RM = P.RespModel, C = P.Cards, all = RM.fresh(), w0 = new Float32Array(C.NCOMBO), dead = new Uint8Array(52), pots = 0;
  w0.fill(1); RM.setPrior(null); RM.CFG.decay = RM.CFG.decayFast = 1; RM.CFG.spGain = 0;
  function cards(s) { var o = []; for (var i = 0; i < s.length; i += 2) o.push(C.parse ? C.parse(s.substr(i, 2)) : '23456789TJQKA'.indexOf(s[i]) * 4 + 'cdhs'.indexOf(s[i + 1])); return o; }
  read(BENCH.args.in).split('\n').forEach(function (l) {
    if (!l) return; var h = JSON.parse(l); if (!h.board || !h.board.length) return; pots++;
    var bd = cards(h.board.join('')), acts = [], st = 0;
    h.acts.forEach(function (a) { while (a[1] > st) { st++; acts.push({ type: 'deal', street: st, seat: -1, board: bd.slice(0, 2 + st) }); }
      acts.push({ seat: a[0], street: a[1], type: { f: 'fold', c: 'call', x: 'check', b: 'bet', r: 'raise' }[a[2]], add: a[4], facing: a[6], pot: a[5], allIn: a[4] >= a[7] - 1e-6 }); });
    var H = { p: h.pl.map(function () { return { inHand: true }; }), actions: acts };
    for (var s = 0; s < h.n; s++) if (h.pl[s] !== 'Pluribus') { var ho = cards(h.hole[s]); RM.endHand(all, H, s, w0, C.comboIndex(ho[0], ho[1]), dead); }
  });
  var pri = {};
  [['F', 'LF'], ['R', 'LR'], ['B', 'LB']].forEach(function (q) { for (var c in all[q[1]]) { var n = all.nc[q[0] + c], r = all[q[1]][c], m = Math.max.apply(null, r); pri[q[0] + c] = r.map(function (x) { return Math.round((x - m) / n * 100) / 100; }); } });
  print('// ' + pots + ' pots, actions per cell ' + JSON.stringify(all.nc)); print(JSON.stringify(pri));
})();
