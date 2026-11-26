/* M0 fixes, issue 3: heads-up "SB limps, BB iso-raises, SB jams" (LBR fcpa+j at 100bb: Elite folded 26 of 27 jams).
   jsc sim/bench/diag/isojam.js -- depth=100 [chart=hu|5] [k=2]
   Uses Elite's own chart lookup (heads-up hand, Elite in the BB) for the BB's iso range and its call probability at the
   vs-jam node (chart = hu: the heads-up chart, 5: the 5-max chart with three folds in front), then:
     1. LBR's jam set: LBR limps everything (fcpa+j has no preflop raise but the jam), and facing the iso picks the
        largest of fold (0), call (check-down: eq x pot after call - call) and jam (exact: Elite folds with the chart's
        per-class probability, else an all-in showdown) - the LBR rule of sim/bench/lbr.js on the class equity table.
     2. Elite's best response to that jam set (call iff all-in EV > 0) and the bb gained per jam by switching to it.
     3. The chart's own equilibrium jam range (limp x jam probabilities) and the best response to it.
     4. k rounds of alternating best responses (LBR re-picks its jams, the BB re-picks its calls) to show the fixed point.
   All in bb, combo-weighted, class-vs-class equities (Ranges.eqVsClassWeights). Diagnostic only. */
load('sim/bench/lib.js');
(function () {
  var P = BENCH.loadAll(), A = BENCH.args, C = P.Cards, R = P.Ranges;
  var S = +(A.depth || 100), K = +(A.k || 2), CH = A.chart || 'hu';
  var W = C.CLASS_COMBOS;
  // Elite's chart at the three nodes, read through the real lookup on a synthetic heads-up hand
  function probe(d, n, k) { return CH === 'hu' ? P.Elite.chart(false, d, k, 2) : P.Elite.chart(false, d, 'fff' + k, 5); }
  var limpSB = probe(S, 2, ''), isoBB = probe(S, 2, 'c'), jamSB = probe(S, 2, 'cr'), call = probe(S, 2, 'cra');
  if (!call) { print('vs-jam node not on the chart at ' + S + 'bb (' + CH + ')'); return; }
  var iso = new Float64Array(169), fE = new Float64Array(169), c, x;
  for (c = 0; c < 169; c++) { iso[c] = isoBB.probs(c).r; var o = call.probs(c); fE[c] = o.f / Math.max(1e-9, o.f + o.c + (o.r || 0) + (o.a || 0)); }
  function share(w, pol) { var t = 0, s = 0; for (var i = 0; i < 169; i++) { t += W[i] * w[i]; s += W[i] * w[i] * pol[i]; } return s / t; }
  var potB = 4.5, callAmt = 2.5;
  function eqv(cls, w) { return R.eqVsClassWeights(cls, w); }
  function lbrJams(fold) { // LBR's choice per class given the BB's per-class fold probability `fold`
    var J = new Float64Array(169), cw = new Float64Array(169), tw = 0, ev = 0;
    for (c = 0; c < 169; c++) { cw[c] = iso[c] * (1 - fold[c]); }
    for (x = 0; x < 169; x++) {
      var eIso = eqv(x, iso), evCall = eIso * (potB + callAmt) - callAmt;
      var fTot = 0, m = 0; for (c = 0; c < 169; c++) { fTot += W[c] * iso[c] * fold[c]; m += W[c] * iso[c]; }
      var pf = fTot / m, eC = eqv(x, cw), evJam = pf * potB + (1 - pf) * (eC * 2 * S - (S - 1));
      J[x] = evJam > Math.max(0, evCall) ? 1 : 0;
      tw += W[x]; ev += W[x] * (J[x] ? evJam - Math.max(0, evCall) : 0);
    }
    return { J: J, gain: ev / tw };
  }
  function brCall(jr) { var pol = new Float64Array(169); for (c = 0; c < 169; c++) pol[c] = eqv(c, jr) * 2 * S - (S - 3.5) > 0 ? 1 : 0; return pol; }
  function evPer(pol, jr) { var t = 0, s = 0; for (c = 0; c < 169; c++) { var m = W[c] * iso[c]; t += m; s += m * pol[c] * (eqv(c, jr) * 2 * S - (S - 3.5)); } return s / t; } // vs folding, per iso hand facing the jam
  var callE = new Float64Array(169); for (c = 0; c < 169; c++) callE[c] = 1 - fE[c];
  var L0 = lbrJams(fE), jamShare = 0; for (x = 0; x < 169; x++) jamShare += W[x] * L0.J[x]; jamShare /= 1326;
  print('== ' + S + 'bb, chart ' + CH + ': BB iso share of limps ' + share(new Float64Array(169).fill(1), iso).toFixed(3) + ', Elite calls ' + share(iso, callE).toFixed(3) + ' of its iso range vs a jam');
  print('  LBR (limps 100%) jams ' + (100 * jamShare).toFixed(1) + '% of hands after the iso; its gain over its best other option ' + L0.gain.toFixed(3) + ' bb per limped hand facing the iso');
  var br = brCall(L0.J);
  print('  BR to that jam set calls ' + share(iso, br).toFixed(3) + ' of the iso range; EV vs folding per jam faced: chart ' + evPer(callE, L0.J).toFixed(2) + ' bb, BR ' + evPer(br, L0.J).toFixed(2) + ' bb');
  var eqJ = new Float64Array(169); for (x = 0; x < 169; x++) eqJ[x] = limpSB.probs(x).c * jamSB.probs(x).a;
  var brE = brCall(eqJ);
  print('  chart equilibrium jam range: ' + (100 * share(new Float64Array(169).fill(1), eqJ)).toFixed(2) + '% of hands; BR to it calls ' + share(iso, brE).toFixed(3) + ' (chart ' + share(iso, callE).toFixed(3) + ')');
  var pol = callE;
  for (var it = 1; it <= K; it++) {
    var f2 = new Float64Array(169); for (c = 0; c < 169; c++) f2[c] = 1 - pol[c];
    var Li = lbrJams(f2), b2 = brCall(Li.J), js = 0; for (x = 0; x < 169; x++) js += W[x] * Li.J[x];
    print('  round ' + it + ': LBR jams ' + (100 * js / 1326).toFixed(1) + '% (gain ' + Li.gain.toFixed(3) + '), BR calls ' + share(iso, b2).toFixed(3));
    pol = b2;
  }
})();
