/* rebuild the observation solve at the bettor's node (before its bet) from a dumped limp.js facing-bet spot; Elite's
   (player to respond) fold frequency vs every bettor size, at several iteration counts / leaves */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), S = P.Solver, C = P.Cards, NC = C.NCOMBO;
var lines = readFile(A['in']).split('\n'), n = 0, MAX = +(A.max || 4);
function W(lst) { var w = new Float32Array(NC); lst.forEach(function (p) { w[p[0]] = p[1]; }); return w; }
for (var li = 0; li < lines.length && n < MAX; li++) {
  if (lines[li].indexOf('E ') !== 0) continue;
  var rec = JSON.parse(lines[li].slice(2)); if (!rec.spec || !rec.spec.gadget || rec.line.slice(-2) !== 'Ob' || rec.line.indexOf('Ek') !== 0 && rec.line !== 'Ok Ob') continue; n++;
  var sp = rec.spec, gp = sp.gadget.p, added = rec.toCallBB * 50, pot0 = rec.potBB * 50 - added;
  var res = [];
  [[38, 'eq', 255], [600, 'eq', 0], [600, 'k4', 0]].forEach(function (cf) {
    var s2 = { board: sp.board, pot: pot0, bets: [0, 0], stacks: [sp.stacks[0] + sp.bets[0], sp.stacks[1] + sp.bets[1]], toAct: gp, lastRaise: 0, raises: 0, checked: gp === 1,
      ranges: [A.uni && gp === 0 ? W([]).fill(1) : W(sp.ranges[0]), A.uni && gp === 1 ? W([]).fill(1) : W(sp.ranges[1])], extraTo: [added], maxHands: cf[2], resid: cf[2] ? 30 : 0, flopRunouts: 49, bb: 50, leaf: cf[1], rng: new P.RNG(1) };
    var s = new S.Solver(s2); s.run(cf[0], 0);
    var R = s.tree.root, rr = s.rootRangeStrategy(), Hh = rr.H, o = { it: cf[0], leaf: cf[1], mh: cf[2], betFreq: {}, foldVs: {} };
    R.acts.forEach(function (a, j) {
      var x = 0, t = 0; for (var h = 0; h < Hh.n; h++) { x += Hh.w[h] * rr.st[h * rr.A + j]; t += Hh.w[h]; }
      o.betFreq[a.kind + ' ' + a.to] = +(x / t).toFixed(3);
      var kid = R.kids[j]; if (!kid || kid.t !== 'a' || kid.acts[0].kind !== 'fold') return;
      // responder's fold freq, weighted by its range
      var st = s.strategy(kid, true), Ho = s.H[kid.p], f = 0, tt = 0; for (var h2 = 0; h2 < Ho.n; h2++) { f += Ho.w[h2] * st[h2 * kid.acts.length]; tt += Ho.w[h2]; }
      o.foldVs[a.to] = +(f / tt).toFixed(3);
    });
    res.push(o);
  });
  print(rec.pl, rec.st, rec.line, 'pot0', pot0, JSON.stringify(res));
}
