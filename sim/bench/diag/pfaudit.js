/* v3-preflop: Elite's chart frequencies by table size, position and depth (fold / call-or-limp / raise / jam % of all hands).
   jsc sim/bench/diag/pfaudit.js -- ns=6 depths=12,15,20,25,30,40 [ante=0] */
var PFS_LIB = 1; load('sim/bench/diag/pfspots.js');
var A = DX.args, P = PFS.P, NS = (A.ns || '6').split(',').map(Number), DS = (A.depths || '12,15,20,25,30,40').split(',').map(Number), AN = +(A.ante || 0);
function rep(n, s) { var o = []; for (var i = 0; i < n; i++) o.push(s); return o; }
NS.forEach(function (n) {
  var nm = PFS.names(n), rows = [];
  nm.slice(0, -1).forEach(function (p, i) { rows.push(['RFI ' + p, p, rep(i, 'f')]); });
  if (n > 2) nm.slice(0, -1).forEach(function (p, i) { rows.push(['BB vs ' + p, 'BB', rep(i, 'f').concat(['R']).concat(rep(n - 2 - i, 'f'))]); });
  if (n > 3) { rows.push(['BTN vs CO', 'BTN', rep(n - 4, 'f').concat(['R'])]); rows.push(['SB vs BTN', 'SB', rep(n - 3, 'f').concat(['R'])]); rows.push(['SB vs ' + nm[0], 'SB', ['R'].concat(rep(n - 3, 'f'))]); }
  rows.push(['BB vs limp', 'BB', rep(n - 2, 'f').concat(['c'])]);
  print(n + '-handed' + (AN ? ', ante' : '') + '   ' + DS.map(function (d) { return DX.pad(d + 'bb F/C/R/J', 18); }).join(''));
  rows.forEach(function (r) {
    print('  ' + DX.pad(r[0], 12) + DS.map(function (d) {
      var ch = P.Elite.chart(!!AN, d, '', n <= 5 ? (n === 2 && d >= 80 ? 2 : 5) : n === 6 ? 6 : 9), sb = r[2].length === n - 1 && r[2][n - 2] === 'R', o = (sb ? ch.near.sbOpen : ch.near.open);
      if (n === 2) o = d >= 80 ? 2.5 : 2.1;
      try { var x = PFS.run(n + ' ' + d + ' ' + r[1] + ' ' + (r[2].map(function (a) { return a === 'R' ? 'r' + o : a; }).join(',') || '-'), AN ? 50 : 0), f = PFS.freq(x.p); return DX.pad(f.map(function (v) { return Math.round(100 * v); }).join('/'), 18); } catch (e) { return DX.pad('err', 18); }
    }).join(''));
  });
});
