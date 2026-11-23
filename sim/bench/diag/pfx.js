/* Phase 2 preflop exploitation, decision level: what the pfx layer of js/ai/elite.js does against one opponent type.
   jsc sim/bench/diag/pfx.js -- opp=s:jammer n=2 depth=20 hands=300 seed=1 [arch=predator] [caps=0.35] [noexploit=1]
   Plays one long session (models kept), Elite in seat 0. Prints per Elite decision situation (its role at the node):
   how often the read moved the chart (pi vs sigma, total variation), the mean model gain and exposure (bb), the budget,
   evaluator time; then the opponent's gated role shifts as Elite's model sees them at the end (n, log-odds shift per
   f/c/r/a), and Elite's own preflop frequencies (VPIP, raise-first-in, call vs jam). */
load('sim/bench/lib.js');
load('sim/bench/scripted.js');
load('sim/bench/lbr.js');
(function () {
  var P = BENCH.loadAll(), A = BENCH.args;
  var N = +(A.n || 2), DEPTH = +(A.depth || 20), H = +(A.hands || 300), SEED = +(A.seed || 1), OPP = A.opp || 's:jammer';
  if (A.noexploit === '1') P.Elite.CONFIG.noExploit = true;
  var EB = { iterCap: true, capScale: +(A.caps || 0.35) };
  /* synthetic preflop leaks (this diag only): x:jamany jams any two whenever it can raise preflop and calls all-ins with
     its top 50%; x:limpall limps / completes every hand and calls any raise up to 30% of its stack (check/call postflop);
     x:foldbb opens its top 45% as SB, as BB folds 92% to a raise (defends its top 8%); postflop all check/call or fold */
  function synth(kind) {
    return { act: function (g, seat) {
      var st = g.state, h = st.hand, L = P.Engine.legal(st), ho = h.holes[seat], pct = P.Ranges.huPercentile[P.Cards.classOf(ho[0], ho[1])];
      if (h.street > 0) return L.toCall === 0 ? { type: 'check' } : (kind === 'x:limpall' || pct < 0.3 ? { type: 'call' } : { type: 'fold' });
      if (kind === 'x:jamany') { if (L.canRaise) return { type: 'raise', to: L.maxTo }; return L.toCall === 0 ? { type: 'check' } : pct < 0.5 ? { type: 'call' } : { type: 'fold' }; }
      if (kind === 'x:limpall') { if (L.toCall === 0) return { type: 'check' }; return L.toCall <= 0.3 * (L.stack + L.myBet) || pct < 0.15 ? { type: 'call' } : { type: 'fold' }; }
      // x:foldbb
      if (L.toCall === 0) return { type: 'check' };
      if (seat === h.bbSeat && h.raises > 0) return pct < 0.08 ? { type: 'call' } : { type: 'fold' };
      if (h.raises === 0 && L.canRaise) return pct < 0.45 ? { type: 'raise', to: Math.min(L.maxTo, Math.max(L.minTo, 2.5 * st.bb)) } : { type: 'fold' };
      return pct < 0.1 ? { type: 'call' } : { type: 'fold' };
    } };
  }
  function pol(spec, s) {
    if (spec.indexOf('x:') === 0) return { factory: function () { return synth(spec); }, name: spec };
    if (spec.indexOf('s:') === 0) return { factory: function (P2, seat, g) { return SCRIPTED.make(spec.slice(2), P2, seat, g, BENCH.mix(SEED, 31 + s)); }, name: spec };
    if (spec.indexOf('lbr:') === 0) return { factory: function (P2, seat, g) { return LBR.make(spec.slice(4), P2, seat, g, BENCH.mix(SEED, 37 + s)); }, name: spec };
    var p = spec.split(':'); return { tier: p[0], arch: p[1] || null };
  }
  var seats = [{ tier: 'elite', arch: A.arch || 'predator' }];
  for (var i = 1; i < N; i++) seats.push(pol(OPP, i));
  var g = BENCH.makeGame({ seats: seats, seed: BENCH.mix(SEED, 1), depth: DEPTH, scale: 0.35, eliteBench: EB });
  var D = P.EliteDiag = {}, by = {}, nDec = 0, net = 0, vpip = 0, rfiO = 0, rfi = 0, vjO = 0, vj = 0;
  D.onDecision = function (o) {
    if (o.bot.seat !== 0 || o.game.state.hand.street !== 0) return;
    nDec++;
    var x = D.pfx; D.pfx = null;
    var h = o.game.state.hand, L = P.Engine.legal(o.game.state), role = h.raises === 0 ? (L.toCall <= o.game.state.bb && o.bot.seat === h.bbSeat ? 'bb-unraised' : 'first-in/limped') : (L.toCall >= L.stack ? 'vs-allin' : 'vs-raise' + h.raises);
    var b = by[role] || (by[role] = { dec: 0, fired: 0, tv: 0, gain: 0, expo: 0, ms: 0, capped: 0 });
    b.dec++;
    if (x) { var tv = 0; for (var t in x.pi) tv += Math.abs(x.pi[t] - x.s0[t]) / 2; b.fired++; b.tv += tv; b.gain += x.g; b.expo += x.e; b.ms += x.ms; if (x.sc < 1) b.capped++; }
  };
  var t0 = Date.now();
  for (var k = 0; k < H; k++) {
    BENCH.prepHand(g, k % N, DEPTH, BENCH.mix(SEED, k + 101));
    var hh = BENCH.playHand(g, {});
    net += hh.result.net[0] / g.state.bb;
    var first = true, faced = false;
    hh.actions.forEach(function (a) {
      if (a.street !== 0 || a.seat < 0 || a.type === 'sb' || a.type === 'bb' || a.type === 'ante' || a.type === 'deal' || a.type === 'return') return;
      if (a.seat === 0) { if (a.type === 'call' || a.type === 'raise' || a.type === 'bet') vpip++; }
    });
  }
  var W = g.eliteView(0).world(), S = W.elite || {}, out = { opp: OPP, n: N, depth: DEPTH, hands: H, secs: (Date.now() - t0) / 1000, eliteNetBB100: +(100 * net / H).toFixed(1), vpip: +(vpip / H).toFixed(3), decisions: nDec, bySituation: {}, budget: S.pfxB || null, oppRoles: {} };
  for (var r in by) { var b = by[r]; out.bySituation[r] = { dec: b.dec, fired: b.fired, meanTV: b.fired ? +(b.tv / b.fired).toFixed(3) : 0, meanGain: b.fired ? +(b.gain / b.fired).toFixed(3) : 0, meanExpo: b.fired ? +(b.expo / b.fired).toFixed(3) : 0, capped: b.capped, ms: b.fired ? +(b.ms / b.fired).toFixed(1) : 0 }; }
  for (var s = 1; s < N; s++) {
    var pj = S.prof && S.prof[s], pc = pj && pj.pc || {};
    for (var rk in pc) {
      var e = pc[rk], d = P.Elite.pfx.delta(e);
      out.oppRoles[s + ':' + rk] = { n: +e[0].toFixed(1), O: e.slice(1, 5).map(function (x) { return +x.toFixed(1); }), E: e.slice(5, 9).map(function (x) { return +x.toFixed(1); }), d: d ? d.d.map(function (x) { return +x.toFixed(2); }) : null };
    }
  }
  print(JSON.stringify(out, null, 1));
})();
