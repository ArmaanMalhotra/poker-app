/* Phase 2 exploitation trace: one long HU session, Elite (target) vs an opponent, P.EliteDiag on; prints the leak sheet,
   the exploit decisions (gadget weight, locks, t = budget mix, eps, EV gain vs equilibrium) and the model state.
   jsc sim/bench/diag/p2log.js -- opp=s:riverbluff hands=300 seed=3 caps=0.35 arch=predator [cfg=key:val,..] [every=50] */
load('sim/bench/lib.js'); load('sim/bench/scripted.js'); load('sim/bench/lbr.js');
(function () {
  var P = BENCH.loadAll(), A = BENCH.args, H = +(A.hands || 200), SEED = +(A.seed || 3), OPP = A.opp || 's:riverbluff', DEPTH = +(A.depth || 20);
  if (A.cfg) A.cfg.split(',').forEach(function (kv) { var p = kv.split(':'), v = p.slice(1).join(':'); try { v = JSON.parse(v); } catch (e) { } P.Elite.CONFIG.p2[p[0]] = v; });
  var D = P.EliteDiag = { p2: [] };
  var opp = OPP.indexOf('s:') === 0 ? { factory: function (P, seat, g) { return SCRIPTED.make(OPP.slice(2), P, seat, g, BENCH.mix(SEED, 9)); }, name: OPP }
    : OPP.indexOf('lbr:') === 0 ? { factory: function (P, seat, g) { return LBR.make(OPP.slice(4), P, seat, g, BENCH.mix(SEED, 9)); }, name: OPP }
    : { tier: OPP.split(':')[0], arch: OPP.split(':')[1] || null };
  var g = BENCH.makeGame({ seats: [{ tier: 'elite', arch: A.arch || 'predator' }, opp], seed: BENCH.mix(SEED, 1), depth: DEPTH, scale: 0.35, eliteBench: { iterCap: true, capScale: +(A.caps || 0.35) } });
  var net = 0, every = +(A.every || 50), t0 = Date.now(), xs = 0, agg = { n: 0, x: 0, t: 0, eps: 0, gain: 0, pg: 0 };
  for (var k = 0; k < H; k++) {
    BENCH.prepHand(g, k % 2, DEPTH, BENCH.mix(SEED, k + 101));
    var h = BENCH.playHand(g); net += h.result.net[0] / g.state.bb;
    if ((k + 1) % every === 0 || k === H - 1) {
      var recs = D.p2.splice(0), W = g.eliteStores[0], om = W.prof && W.prof[1] && W.prof[1].om;
      recs.forEach(function (r) { agg.n++; if (r.t !== undefined) { agg.x++; agg.t += r.t; agg.eps += r.epsBB; agg.gain += r.evGainBB; } agg.pg += r.pg; });
      print('--- hands ' + (k + 1) + ' net ' + net.toFixed(1) + 'bb (' + (Date.now() - t0) / 1000 + 's) decisions ' + agg.n + ' exploit ' + agg.x + ' mean t ' + (agg.t / Math.max(1, agg.x)).toFixed(2) +
        ' eps ' + (agg.eps / Math.max(1, agg.x)).toFixed(3) + 'bb gain/dec ' + (agg.gain / Math.max(1, agg.x)).toFixed(4) + 'bb mean pg ' + (agg.pg / Math.max(1, agg.n)).toFixed(3));
      agg = { n: 0, x: 0, t: 0, eps: 0, gain: 0, pg: 0 };
      if (om) {
        print('  budget k ' + (om.bud.k / 50).toFixed(2) + 'bb gifts ' + (om.bud.g / 50).toFixed(2) + ' spent ' + (om.bud.s / 50).toFixed(2) + ' n ' + om.bud.n + ' tilt ' + om.cp.score + ' keys ' + Object.keys(om.k).length + ' locks ' + Object.keys(om.lk).join(' '));
        if (A.dump === '1') Object.keys(om.k).sort().forEach(function (kk) { var R = om.k[kk], n = R.c.reduce(function (x, y) { return x + y; }, 0); if (n >= 2 && kk.split('|').length === 2 && kk.indexOf('|x') < 0) print('  key ' + kk + ' n ' + n.toFixed(1) + ' obs ' + R.c.map(function (x) { return (x / n).toFixed(2); }).join(',') + ' eq ' + (R.e ? R.e.map(function (x) { return x.toFixed(2); }).join(',') : '-')); });
        P.OppModel.leaks(om, P.OppModel.archMix(g.botStats[0].s[1]), 6).forEach(function (l) { print('  leak ' + JSON.stringify(l)); });
        var ex = recs.filter(function (r) { return r.t !== undefined; }).slice(-3);
        ex.forEach(function (r) { print('  ex ' + JSON.stringify({ st: r.street, plan: r.plan, t: r.t, eps: r.epsBB, allow: r.allowBB, gain: r.evGainBB, fin: r.final })); });
      }
    }
  }
})();
