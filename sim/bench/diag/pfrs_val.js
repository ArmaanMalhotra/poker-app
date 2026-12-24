/* v3-preflop: P.PreSolver against the offline MCCFR charts at nodes the charts do have (same ranges, same sizes): action
   frequencies, mean |difference| per hand and the EV lost by the chart's mix / gained by the solver's under the solver's EVs. */
var PFS_LIB = 1; load('sim/bench/diag/pfspots.js');
var P = PFS.P, C = P.Cards, E = P.Elite;
function rangeAfter(K, S, ante, key, seatIdx, w) { return w; }
/* replay a chart key: chart seats 0..K-1; returns the solver spec at the end of the key */
function specOf(K, S, ante, key) {
  var c = [], fold = [], acted = [], vol = [], w = [], q; for (q = 0; q < K; q++) { c.push(0); fold.push(0); acted.push(0); vol.push(0); w.push(null); } c[K - 2] = 0.5; c[K - 1] = 1;
  var cur = 1, inc = 1, level = 0, p = K - 1, hist = '', sizes = null;
  function nxt() { for (var k = 1; k <= K; k++) { var z = (p + k) % K; if (fold[z] || c[z] >= S) continue; if (!acted[z] || c[z] < cur) return z; } return -1; }
  for (var i = 0; i < key.length; i++) {
    p = nxt(); var ch = E.chart(ante > 0, S, hist, K), t = key[i], ww = w[p] || new Float64Array(169).fill(1);
    for (var x = 0; x < 169; x++) ww[x] *= ch.probs(x)[t]; w[p] = ww;
    var to = 0; ch.near.acts.forEach(function (a) { if (a.t === t) to = a.to; }); if (t === 'a') to = S;
    if (t === 'f') fold[p] = 1; else if (t === 'c') { c[p] = cur; vol[p] = 1; } else { inc = Math.max(inc, to - cur); c[p] = to; cur = to; level++; vol[p] = 1; for (q = 0; q < K; q++) acted[q] = 0; }
    acted[p] = 1; hist += t;
  }
  p = nxt();
  var sp = { p: [], dead: ante, cur: cur, level: level, lastInc: inc, oop: E.chart(ante > 0, S, key, K).near.oop }, map = [];
  for (q = 0; q < K; q++) { if (fold[q]) { sp.dead += c[q]; continue; } if (q === p) sp.me = sp.p.length; map.push(q); sp.p.push({ c: c[q], S: S, acted: !!acted[q], vol: !!vol[q], bb: q === K - 1, blind: q >= K - 2, pos: K === 2 ? 1 - q : q < K - 2 ? q + 2 : q - (K - 2), w: w[q] }); }
  return { sp: sp, w: w[p] };
}
function cmp(K, S, ante, key) {
  var ch = E.chart(ante > 0, S, key, K); if (!ch) { print(K + '-max ' + S + ' ' + key + ': not on the chart'); return; }
  var X = specOf(K, S, ante, key), rt = null; ch.near.acts.forEach(function (a) { if (a.t === 'r') rt = a.to; }); if (rt) X.sp.raiseTo = rt;
  if (DX.args.iters) X.sp.iters = +DX.args.iters;
  var t0 = Date.now(), r = P.PreSolver.solve(X.sp), ms = Date.now() - t0, L = 'fcra', A = r.acts.length, fc = [0, 0, 0, 0], fr = [0, 0, 0, 0], T = 0, tv = 0, evC = 0, evR = 0, evB = 0;
  for (var c = 0; c < 169; c++) {
    var wt = C.CLASS_COMBOS[c] * (X.w ? X.w[c] : 1); if (!wt) continue; T += wt; var o = ch.probs(c), d = 0, b = -1e9, m = 0, k = 0;
    for (var a = 0; a < A; a++) { var t = r.acts[a].t, pc = o[t], pr = r.pr[c * A + a], e = r.ev[c * A + a]; fc[L.indexOf(t)] += wt * pc; fr[L.indexOf(t)] += wt * pr; d += Math.abs(pc - pr) / 2; m += pc * e; k += pr * e; if (e > b) b = e; }
    tv += wt * d; evC += wt * m; evR += wt * k; evB += wt * b;
  }
  function f(v) { return v.map(function (x, i) { return L[i].toUpperCase() + (100 * x / T).toFixed(0); }).join(' '); }
  print(DX.pad(K + '-max ' + S + 'bb ' + key, 20) + ' chart ' + DX.pad(f(fc), 20) + ' solver ' + DX.pad(f(fr), 20) + ' TV ' + (tv / T).toFixed(2) + '  EV lost: chart ' + ((evB - evC) / T).toFixed(3) + ' solver ' + ((evB - evR) / T).toFixed(3) + ' bb  | ' + r.nodes + ' nodes ' + r.iters + ' it ' + ms + ' ms');
}
[[6,20,0,'fffrf'],[6,20,0,'frffff'.slice(0,5)],[6,20,0,'fffr'],[6,20,0,'ffr'],[6,20,0,'frcff'],[6,20,0,'ffff'],[6,20,0,'ffffr'],[6,20,0,'ffffc'],[6,40,0,'fffrf'],[6,40,0,'fffrfr'],[6,40,0,'ffrffr'],[6,100,0,'fffrf'],[6,100,0,'fffrfr'],[6,100,0,'ffrr'],[6,100,0,'frcff'],[5,20,0,'ffrf'],[2,100,0,''],[2,100,0,'r'],[2,200,0,'rr'],[2,200,0,'rrr'],[6,20,1,'fffrf']].forEach(function (x) { cmp.apply(null, x); });
