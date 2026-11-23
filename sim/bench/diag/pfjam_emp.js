/* Empirical jam ranges from tagged LBR runs (dup.js tags=1): for each HU jam line, the opponent's jammed classes as
   dealt (evaluator side), the target's actual call share, and what a best-responding caller to that empirical range
   would gain (bb per jam). jsc sim/bench/diag/pfjam_emp.js -- files=a.json,b.json depth=20 */
load('sim/bench/lib.js');
(function () {
  var P = BENCH.loadAll(), C = P.Cards, R = P.Ranges, A = BENCH.args, S = +(A.depth || 20);
  var rows = [];
  A.files.split(',').forEach(function (f) { var t = read(f).trim().split('\n'); var r = JSON.parse(t[t.length - 1]); rows = rows.concat(r.tagRows || []); });
  var lines = { 'Oa': { inv: 1 }, 'Ec Oa': { inv: 1 }, 'Er Oa': { inv: 3 }, 'Oc Er Oa': { inv: 3.5 } };
  Object.keys(lines).forEach(function (pre) {
    var jw = new Float64Array(169), n = 0, calls = 0, rs = [];
    rows.forEach(function (x) { var l = x[4]; if (l.indexOf(pre + ' E') !== 0 || l.split(' ').length !== pre.split(' ').length + 1) return; jw[x[8]] += 1 / C.CLASS_COMBOS[x[8]]; n++; if (/Ec$/.test(l)) calls++; rs.push(x); });
    if (!n) return;
    // caller's EV of calling with class c vs the empirical range, relative to folding: eq*2S - S + inv
    var gainBR = 0, gainAct = 0;
    rs.forEach(function (x) { var c = x[7], ev = R.eqVsClassWeights(c, jw) * 2 * S - S + lines[pre].inv; gainBR += Math.max(0, ev); gainAct += (/Ec$/.test(x[4]) ? 1 : 0) * ev; });
    var mass = 0; for (var c = 0; c < 169; c++) mass += jw[c] * C.CLASS_COMBOS[c];
    var top = []; for (c = 0; c < 169; c++) top.push([c, jw[c]]); top.sort(function (a, b) { return b[1] - a[1]; });
    print(pre + ' -> E: jams ' + n + ', E calls ' + (calls / n).toFixed(3) + '; per jam (bb): BR caller gains ' + (gainBR / n).toFixed(3) + ' over folding, actual ' + (gainAct / n).toFixed(3) + ', gap ' + ((gainBR - gainAct) / n).toFixed(3));
  });
})();
