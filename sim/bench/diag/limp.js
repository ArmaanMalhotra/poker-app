/* Limped-pot leak diagnostics (HU, Elite vs LBR). jsc sim/bench/diag/limp.js -- set=fcpa blocks=2 hands=25 seed=31 caps=0.35 [depth=20] [pl=Ec Ok;Oc Ek] [econf=..] [dump=1]
   Same deals / seating as dup.js (block b, replay r). For every postflop decision in a limped pot (preflop line SB call, BB check):
     E lines: Elite's range-level root frequencies from its public solve (weights = solve hand weights), its real action, path
     L lines: LBR's options (EV in bb, Elite's average fold probability under LBR's posterior), its pick
   dump=1 also prints Elite's public-solve spec (ranges as sparse arrays) for reference solves (limpref.js). */
load('sim/bench/lib.js');
load('sim/bench/scripted.js');
load('sim/bench/lbr.js');
(function () {
  var P = BENCH.loadAll(), A = BENCH.args, C = P.Cards;
  if (A.econf) A.econf.split(',').forEach(function (kv) { var p = kv.split(':'), v = p.slice(1).join(':'); try { v = JSON.parse(v); } catch (e) { } P.Elite.CONFIG[p[0]] = v; });
  if (A.cfg) A.cfg.split(',').forEach(function (kv) { var p = kv.split(':'), v = p.slice(1).join(':'); try { v = JSON.parse(v); } catch (e) { } P.Elite.CONFIG.search[p[0]] = v; });
  if (A.obsmul) { var oc = P.Elite.CONFIG.search.iterCap.obs; for (var q0 in oc) oc[q0] *= +A.obsmul; }
  if (A.decmul) { var dc = P.Elite.CONFIG.search.iterCap.decide; for (var q1 in dc) dc[q1] *= +A.decmul; }
  var SET = A.set || 'fcpa', BLOCKS = +(A.blocks || 2), H = +(A.hands || 25), SEED = +(A.seed || 31), CAPS = +(A.caps || 0.35), DEPTH = +(A.depth || 20);
  var EB = { iterCap: true, capScale: CAPS }, ELITE = P.Archetypes.BY_TIER.elite;
  // M0 fixes: pl=<preflop lines, ';'-separated> (default the two limped lines; e.g. pl=Oc Ek;Ec Ok;Oc Er Oc;Er Oc)
  var PLS = (A.pl || 'Ec Ok;Oc Ek').split(';');
  function want(pl) { return PLS[0] === '*' || PLS.indexOf(pl) >= 0; }
  // leak-fold: opp=<lbr set (default) | s:<scripted kind> | elite[:arch] | advanced | ...>; pl=* takes every preflop line
  var OPP = A.opp || ('lbr:' + SET);
  globalThis.LBR_DEBUG = [];
  function pfLine(h, r) {
    var line = [];
    h.actions.forEach(function (x) { if (x.street !== 0 || x.seat < 0 || x.type === 'sb' || x.type === 'bb' || x.type === 'ante' || x.type === 'deal' || x.type === 'return') return; line.push((x.seat === r ? 'E' : 'O') + (x.type === 'fold' ? 'f' : x.type === 'call' ? 'c' : x.type === 'check' ? 'k' : x.allIn ? 'a' : 'r')); });
    return line.join(' ');
  }
  function stLine(h, r) {
    var o = []; for (var k = h.actions.length - 1; k >= 0; k--) { var x = h.actions[k]; if (x.type === 'deal') break; if (x.seat < 0 || x.type === 'return') continue; o.unshift((x.seat === r ? 'E' : 'O') + (x.type === 'fold' ? 'f' : x.type === 'call' ? 'c' : x.type === 'check' ? 'k' : x.allIn ? 'a' : x.type === 'bet' ? 'b' : 'r')); }
    return o.join(' ');
  }
  var tgt = -1, cur = null;
  var hooks = {
    onDecide: function (seat, d, g) {
      var h = g.state.hand; if (seat !== tgt || h.street === 0) return;
      var pl = pfLine(h, tgt); if (!want(pl)) return;
      var L = P.Engine.legal(g.state), S = g.eliteStores[seat], ls = S && S.lastSolve, rec = { k: 'E', hand: h.id, pl: pl, st: h.street, line: stLine(h, tgt), potBB: L.pot / g.state.bb, toCallBB: L.toCall / g.state.bb, path: d.meta.path, act: d.action.type + (d.action.to ? ' ' + d.action.to : ''), probs: d.meta.probs };
      if (ls && ls.handId === h.id && ls.actionIndex === h.actions.length && ls.sol) {
        var sol = ls.sol, rr = sol.rootRangeStrategy(), Hh = rr.H, fr = {}, tw = 0;
        for (var i = 0; i < Hh.n; i++) tw += Hh.w[i];
        rr.acts.forEach(function (a, j) { var s = 0; for (var i2 = 0; i2 < Hh.n; i2++) s += Hh.w[i2] * rr.st[i2 * rr.A + j]; fr[a.kind + (a.to ? ' ' + a.to : '')] = +(s / tw).toFixed(3); });
        rec.freq = fr; rec.safe = !!sol.safe; rec.nH = [sol.H[0].n, sol.H[1].n]; rec.it = sol.t; rec.leaf = sol.spec && sol.spec.leaf;
        if (A.dump === '1' && (A.face !== '1' || L.toCall > 0)) {
          var sp = sol.spec, o = {}; for (var q in sp) if (q !== 'rng' && q !== 'ranges' && q !== 'gadget' && q !== 'lock' && q !== 'cancel') o[q] = sp[q];
          o.ranges = sp.ranges.map(function (w) { var a = []; for (var c = 0; c < w.length; c++) if (w[c] > 1e-6) a.push([c, +w[c].toPrecision(4)]); return a; });
          if (sp.gadget) { o.gadget = { p: sp.gadget.p, alt: Array.prototype.map.call(sp.gadget.alt, function (x) { return +x.toFixed(2); }) }; }
          if (sp.lock) o.lock = sp.lock;
          o.eliteP = sol.me; o.hole = C.comboIndex(h.holes[seat][0], h.holes[seat][1]);
          rec.spec = o;
        }
      }
      print('E ' + JSON.stringify(rec));
    },
    beforeApply: function (seat, action, g) {
      var h = g.state.hand; if (seat === tgt || h.street === 0) { if (seat !== tgt) LBR_DEBUG.length = 0; return; }
      var pl = pfLine(h, tgt), dbg = LBR_DEBUG.pop(); LBR_DEBUG.length = 0;
      if (!want(pl) || !dbg) return;
      print('L ' + JSON.stringify({ k: 'L', hand: h.id, pl: pl, st: h.street, line: stLine(h, tgt), potBB: dbg.potBB, toCallBB: dbg.toCallBB, opts: dbg.opts, evs: dbg.evs, fav: dbg.fav, pick: dbg.pick, pickTo: dbg.pickTo, eqTrue: +dbg.eqTrue.toFixed(3), eqRange: +dbg.eqRange.toFixed(3) }));
    }
  };
  for (var b = 0; b < BLOCKS; b++) {
    var gseed = BENCH.mix(SEED, b + 1);
    var op = OPP.indexOf('lbr:') === 0 ? { factory: function (P2, seat, g) { return LBR.make(OPP.slice(4), P2, seat, g, BENCH.mix(SEED, b * 37 + 1)); }, name: OPP, label: 'lbr' }
      : OPP.indexOf('s:') === 0 ? { factory: function (P2, seat, g) { return SCRIPTED.make(OPP.slice(2), P2, seat, g, BENCH.mix(SEED, b * 31 + 1), {}); }, name: OPP, label: OPP }
      : { tier: OPP.split(':')[0], arch: OPP.split(':')[1] || (OPP === 'elite' ? ELITE[(b + 1) % ELITE.length] : undefined), label: 'opp' };
    var pols = [{ tier: 'elite', arch: ELITE[b % ELITE.length], label: 'elite' }, op];
    for (var r = 0; r < 2; r++) {
      var seats = []; for (var s = 0; s < 2; s++) seats.push(pols[((s - r) % 2 + 2) % 2]);
      var g = BENCH.makeGame({ seats: seats, seed: gseed, depth: DEPTH, scale: 0.35, eliteBench: EB });
      tgt = r;
      for (var k = 0; k < H; k++) {
        BENCH.prepHand(g, k % 2, DEPTH, BENCH.mix(gseed, k + 1));
        var hd = BENCH.playHand(g, hooks);
        print('H ' + JSON.stringify({ hand: hd.id, b: b, r: r, k: k, pl: pfLine(hd, tgt), net: hd.result.net[tgt] / g.state.bb }));
      }
    }
  }
})();
