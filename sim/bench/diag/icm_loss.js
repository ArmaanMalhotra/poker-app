/* What do Elite's preflop decisions cost in tournaments, priced on the hand's own ICM equilibrium (js/ai/icmpf.js)?
   jsc sim/bench/diag/icm_loss.js -- n=6 seed=1 [base='{"icm":{"pf":false,"post":false}}'] [caps=0.05] [maxbb=26]
   Plays all-Elite tournaments with the base configuration. At every preflop decision (effective stack <= maxbb) the hand's equilibrium
   is solved and the base's action mix for its actual hand is priced against the equilibrium's mix: loss = sum (eq - base) x value,
   in prize money ($, buy-in 1000), everyone else playing the equilibrium. No sampling noise from run-outs; model values.
   Prints the loss per tournament (one seat) and by kind of decision, players left and depth. */
load('sim/bench/lib.js');
(function () {
  var P = BENCH.loadAll(), A = BENCH.args, I = P.IcmPf, C = P.Cards, N = +(A.n || 4), SEED = +(A.seed || 1), NP = +(A.players || 5), MB = +(A.maxbb || 26), CFG = P.Elite.CONFIG, k;
  var B = A.base ? (A.base[0] === '{' ? JSON.parse(A.base) : BENCH.parseKV(A.base)) : { icm: { pf: false, post: false } };
  for (k in B) if (B[k] && typeof B[k] === 'object' && CFG[k]) for (var q in B[k]) CFG[k][q] = B[k][q]; else CFG[k] = B[k];
  var per = [], cells = {}, worst = [], dec = 0;
  function add(k, x) { var c = cells[k] || (cells[k] = [0, 0]); c[0]++; c[1] += x; }
  for (var d = 0; d < N; d++) {
    var g = new P.Game({ mode: 'sim', format: 'tourney', seed: SEED * 100003 + d, humanSeat: -1, tiers: Array(NP).fill('elite'), trialScale: 0.3, eliteBench: { iterCap: true, capScale: +(A.caps || 0.05) } }), sum = 0, gd = 0;
    I.clear();
    while (g.liveCount() > 1 && gd++ < 400) {
      g.startHand(); var st = g.state, h = st.hand, x = 0;
      while (!h.done && x++ < 300) {
        var s = h.toAct, dc = g.decideBot();
        if (h.street === 0) {
          var mx = 0; h.startStacks.forEach(function (y, i) { if (i !== s) mx = Math.max(mx, y); }); var eff = Math.min(mx, h.startStacks[s]) / st.bb;
          var D = eff <= MB ? I.at(st, { open: CFG.icm.open }) : null, Nd = D && D.node;
          if (Nd && !Nd.T && D.order[Nd.p] === s && Nd.acts.length > 1 && dc.meta && dc.meta.probs) {
            var cl = C.classOf(h.holes[s][0], h.holes[s][1]), Q = I.actionValues(D), av = I.average(Nd), a = {}, m = {}, pb = dc.meta.probs, tot = 0, v = 0, w = 0, ac = Nd.acts.map(function (z) { return z.t; });
            Nd.acts.forEach(function (z, i) { a[z.t] = Q[i][cl]; v += av[cl * ac.length + i] * Q[i][cl]; });
            for (var pk in pb) { var t = pk === 'fold' ? 'f' : pk === 'call' || pk === 'check' ? 'c' : pk === 'raise' ? 'r' : 'a'; if (a[t] === undefined) t = t === 'r' ? 'a' : t === 'a' ? 'r' : t === 'f' ? 'c' : 'f'; if (a[t] === undefined) t = ac[0]; w += pb[pk] * a[t]; tot += pb[pk]; }
            if (tot > 0) {
              var loss = (v - w / tot) / (D.G.unit ? D.G.unit[Nd.p] : 5000 / 3000), kind = Nd.role === 'vj' ? 'vs jam' : Nd.role === 'fi' || Nd.role === 'sf' ? 'first in' : Nd.role === 'bl' ? 'BB vs limp' : 'vs raise';
              dec++; sum += loss; add('kind ' + kind, loss); add('left ' + D.G.n, loss); add('eff ' + (eff < 6 ? '00-06' : eff < 12 ? '06-12' : eff < 18 ? '12-18' : '18-26'), loss); add('all', loss);
              worst.push([loss, D.G.n + ' left ' + C.CLASS_LABEL[cl] + ' ' + kind + ' seat ' + s + ' stacks ' + h.startStacks.map(function (y) { return (y / st.bb).toFixed(1); }).join('/') + ' btn ' + h.btn + ' base ' + JSON.stringify(pb).replace(/(\.\d\d)\d+/g, '$1') + ' eq ' + ac.map(function (t, i) { return t + ' ' + (100 * av[cl * ac.length + i]).toFixed(0) + '%(' + (Q[i][cl] / st.bb).toFixed(2) + ')'; }).join(' ') + ' ' + dc.meta.path]);
            }
          }
        }
        g.apply(dc.action);
      }
      g.dayLog.length = 0;
    }
    per.push(sum / NP);
    if (A.progress) print('# ' + (d + 1) + ' ' + (sum / NP).toFixed(1));
  }
  var ms = BENCH.meanSd(per);
  print('icm_loss: ' + N + ' tournaments, ' + dec + ' decisions; prize money lost preflop per tournament and seat: ' + ms.mean.toFixed(2) + ' +- ' + (1.96 * ms.sd / Math.sqrt(N)).toFixed(2) + ' (buy-in 1000)');
  Object.keys(cells).sort().forEach(function (k) { print('  ' + (k + '              ').slice(0, 18) + ' n=' + cells[k][0] + '  per decision ' + (cells[k][1] / cells[k][0]).toFixed(2) + '  per tournament ' + (cells[k][1] / N / NP).toFixed(2)); });
  worst.sort(function (a, b) { return b[0] - a[0]; }).slice(0, +(A.show || 12)).forEach(function (x) { print('  $' + x[0].toFixed(1) + '  ' + x[1]); });
  print('JSON ' + JSON.stringify({ per: per, cells: cells }));
})();
