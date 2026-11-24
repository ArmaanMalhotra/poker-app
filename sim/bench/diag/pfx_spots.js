/* Where does the Phase 2 preflop exploitation (pfx) win or lose? Runs sim/bench/dup.js unchanged (pass tags=1 and the
   usual dup.js options) with a P.EliteDiag hook that records, for every hand, the pfx deviations of the Elite target
   (P.EliteDiag.pfx: chart s0 -> played pi, model/eq EVs, exposure, confidence). The extra last output line is
   {"pfxRows": [...]} aligned with dup.js's tagRows (one entry per target seat-hand, same order), so a pfx-on run can be
   paired row by row with a pfx-off run on the same seed (sim/bench/diag/pfx_spots.py).
   Requires exactly one Elite seat at the table (opponent = a non-Elite tier or a scripted bot).
   jsc sim/bench/diag/pfx_spots.js -- opp=beginner n=2 depth=20 blocks=2 hands=500 seed=301 caps=0.35 perdeal=1 tags=1 */
load('sim/bench/lib.js');
(function () {
  var P = BENCH.loadAll(), cur = null, rows = [];
  P.EliteDiag = { onDecision: function (x) {
    var D = P.EliteDiag, h = x && x.game && x.game.state.hand;
    if (!h || !x.bot || x.bot.tier !== 'elite' || !D.pfx || h.street !== 0) return;
    var p = D.pfx, mv = 0, up = null, dn = null;
    for (var t in p.pi) { var dd = p.pi[t] - (p.s0[t] || 0); if (Math.abs(dd) > mv) mv = Math.abs(dd); if (!up || dd > p.pi[up] - (p.s0[up] || 0)) up = t; if (!dn || dd < p.pi[dn] - (p.s0[dn] || 0)) dn = t; }
    var r = function (o) { var q = {}; for (var k in o) q[k] = Math.round(o[k] * 1000) / 1000; return q; };
    (h.__pfx = h.__pfx || []).push({ n: h.actions.filter(function (a) { return a.street === 0 && a.seat >= 0 && a.type !== 'sb' && a.type !== 'bb' && a.type !== 'ante'; }).length,
      mv: +mv.toFixed(3), up: up, dn: dn, s0: r(p.s0), pi: r(p.pi), eq: r(p.eq || {}), model: r(p.model || {}), e: +(p.e || 0).toFixed(3), g: +(p.g || 0).toFixed(3), conf: p.conf !== undefined ? +p.conf.toFixed(3) : null, nObs: p.n, callOff: !!p.callOff,
      act: (x.res && x.res.action && x.res.action.type) || null });
    D.pfx = null;
  } };
  var aiv = BENCH.aivatCorrections;
  BENCH.aivatCorrections = function (h, mc, rng) { rows.push(h.__pfx || null); return aiv(h, mc, rng); };
  load('sim/bench/dup.js');
  print(JSON.stringify({ pfxRows: rows }));
})();
