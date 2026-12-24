/* v3-preflop: the solve's multiway model against real decisions of strong players: facing one raise and 0 to 2 cold callers,
   100bb 6-max without antes. Data (not committed): {"P|BB|UTG|CO": [["K9o","F"],..]} (P = Pluribus, H = the human pros).
   jsc sim/bench/diag/pfmw_fit.js -- data=<json> models='[{},{"mwH":0.5}]' */
PFS_LIB = 1; load('sim/bench/diag/pfspots.js');
var P = PFS.P, D = JSON.parse(read(PFS.A.data)), MS = JSON.parse(PFS.A.models || '[{}]'), POS = ['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB'], G = {};
Object.keys(D).forEach(function (k) { var w = k.split('|'), cl = w[3] ? w[3].split('+') : []; if (cl.length > 2) return; var key = w[1] + '|' + w[2] + '|' + w[3], g = G[key] || (G[key] = { hero: w[1], op: w[2], cl: cl, d: [] }); D[k].forEach(function (x) { g.d.push([PFS.CLS[x[0]], x[1], w[0]]); }); });
function line(g) { var a = [], i, r = false; for (i = 0; POS[i] !== g.hero; i++) { if (POS[i] === g.op) { a.push(g.op === 'BTN' ? 'r2.35' : g.op === 'SB' ? 'r2.85' : 'r2.2'); r = true; } else a.push(g.cl.indexOf(POS[i]) >= 0 ? 'c' : 'f'); } return '6 100 ' + g.hero + ' ' + a.join(','); }
var ONLY = PFS.A.only ? PFS.A.only.split(',') : null;
MS.forEach(function (m) {
  var old = m === 'charts'; if (old) P.Elite.CONFIG.pfRS = false; else P.Elite.CONFIG.pfRSOpt.model = m; /* 'charts' = what Elite did before pfRS */ var out = {}, tot = {};
  Object.keys(G).forEach(function (k) {
    if (ONLY && ONLY.indexOf(G[k].hero + '+' + G[k].cl.length) < 0) return;
    var g = G[k], X = PFS.setup(line(g), 0), st = X.st, q0 = old ? PFS.run(line(g), 0).p : null, r = old ? { probs: function (c) { return { f: q0[c][0], c: q0[c][1], r: q0[c][2], a: q0[c][3] }; } } : P.Elite.rsAt(st, null, -1, false, st.hand.actions.length, X.seat); if (!r) { print('no solve ' + line(g)); return; }
    var lab = g.hero + '+' + g.cl.length + (g.hero === 'BB' && !g.cl.length ? ' v ' + g.op : ''), o = out[lab] || (out[lab] = { n: 0, m: [0, 0, 0], h: [0, 0, 0], ll: 0 });
    g.d.forEach(function (x) { var p = r.probs(x[0]), q = [p.f, p.c, p.r + p.a], j = 'FCR'.indexOf(x[1]); o.n++; for (var i = 0; i < 3; i++) o.m[i] += q[i]; o.h[j]++; o.ll += Math.log(0.97 * q[j] + 0.01); });
  });
  print(JSON.stringify(m)); var L1 = 0, L2 = 0, n1 = 0, n2 = 0;
  Object.keys(out).sort().forEach(function (l) { var o = out[l], f = function (v) { return v.map(function (x) { return (100 * x / o.n).toFixed(0); }).join('/'); }; if (/\+0/.test(l)) { L1 += o.ll; n1 += o.n; } else { L2 += o.ll; n2 += o.n; }
    print('  ' + (l + '            ').slice(0, 14) + ' n ' + o.n + '  real ' + f(o.h) + '  model ' + f(o.m) + '  ll ' + (o.ll / o.n).toFixed(3)); });
  print('  heads-up ll ' + (L1 / n1).toFixed(4) + '  with callers ll ' + (L2 / n2).toFixed(4));
});
