/* What is the river-honesty read worth? (v3-psyche, research/v3/psyche.md). Paired and nearly luck-free: heads-up hands with Elite as
   it ships until Elite first faces a river bet; the same hand is then replayed once per arm with that read on. Elite's river strategy
   for its WHOLE range is valued against the hand the opponent really holds: sum over Elite's hands of w x (continue_arm - continue_off)
   x (EV of a call - EV of a fold), exact. A raise is valued as a call, so changes in raising alone do not show.
   Every hand is a new game, so only the read itself is tested. Also prints how the opponent's bets split into bluffs and value.
   jsc sim/bench/psyriver.js -- opp=elite|h:<pool>|psy:<kind>|s:<kind> depth=20 seed=1 maxsecs=600 caps=0.35 arms=pop+pop_wb-0.8 */
load('sim/bench/lib.js'); load('sim/bench/scripted.js'); load('sim/bench/humanbots.js'); load('sim/bench/psybots.js');
(function () {
  var P = BENCH.loadAll(), A = BENCH.args, En = P.Engine, OPP = A.opp || 'elite', DEPTH = +(A.depth || 20), SEED = +(A.seed || 1), t0 = Date.now(), lastP = t0;
  var ARMS = (A.arms || 'pop').split('+'), CONF = { pop: 'river=pop/pmax=0.6', pop2: 'river=pop/pmax=1.2', bal: 'river=1' };
  P.EliteBench = { iterCap: true, capScale: +(A.caps || 0.35) };
  function mk(P, s, g, sd) { var k = OPP.slice(OPP.indexOf(':') + 1); return OPP[0] === 'h' ? HUMANBOTS.make(k, P, s, g, sd) : OPP[0] === 'p' ? PSYBOTS.make(k, P, s, g, sd) : SCRIPTED.make(k, P, s, g, sd); }
  function run(k, arm) { // play deal k up to Elite's first river decision facing a bet; null if there is none
    var c = arm ? arm.split('_wb') : null; P.EliteDiag = {}; P.Elite.CONFIG.psyBench = arm ? CONF[c[0]] + (c[1] ? '/wb=' + c[1] : '') : 'river=0';
    var g = BENCH.makeGame({ seats: [{ tier: 'elite' }, OPP === 'elite' ? { tier: 'elite' } : { factory: function (P, s, g) { return mk(P, s, g, BENCH.mix(SEED, k)); }, name: 'opp' }], seed: BENCH.mix(SEED, k), depth: DEPTH });
    g.__benchRs = {}; g.state.seats[1].isHuman = true; BENCH.prepHand(g, k % 2, DEPTH, BENCH.mix(SEED, k + 1)); g.startHand();
    var h = g.state.hand, gd = 0;
    while (!h.done && gd++ < 200) {
      var s = g.toAct(), b = g.bots[s], L = En.legal(g.state), at = s === 0 && h.street === 3 && L.toCall > 0, sd = BENCH.decisionSeed ? BENCH.decisionSeed(g.__benchRs, s) : BENCH.mix(BENCH.mix(SEED, k), gd), a, d = null;
      g.aiRng = new P.RNG(sd);
      if (b.bench) { b.bench.rng.s = sd; a = b.bench.act(g, s); } else { d = g.decideBot(); a = d.action; }
      if (at) {
        var W = STORE(g), LS = W && W.lastSolve; if (!LS || LS.handId !== h.id || !LS.decSol) { if (A.dbg) print("no solve: " + (W ? Object.keys(W).join() : "no store") + " " + (d.meta.path || "")); return null; }
        var rr = LS.decSol.rootRangeStrategy(), H = rr.H, fi = -1, c0 = {}, x, y; for (x = 0; x < rr.A; x++) if (rr.acts[x].kind === 'fold') fi = x; if (fi < 0) { if (A.dbg) print("no fold node: " + rr.acts.map(function (z) { return z.kind; })); return null; }
        for (x = 0; x < H.n; x++) c0[COMBO(H, x)] = [H.w[x], 1 - rr.st[x * rr.A + fi]];
        return { h: h, c: c0, L: L, key: h.actions.length + ':' + h.pot, psy: (P.EliteDiag.psyR || []).slice(-1)[0] || null };
      }
      if (h.street === 3 && h.toAct === 0 && L.toCall > 0) return null;
      g.apply(a);
    }
    return null;
  }
  function STORE(g) { return g.bots[0] && P.Elite.store ? P.Elite.store(g.eliteView(0).world()) : null; }
  function COMBO(H, x) { return H.combo ? H.combo[x] : H.idx[x]; }
  function value(X, Y) { // -> [value in bb, mean |change|, mean change of continuing]
    var h = X.h, str = P.Equity.comboStrengths(h.board).made, v = h.holes[1], vs = str[P.Cards.comboIndex(v[0], v[1])], t = 0, e = 0, m = 0, n = 0, L = X.L, bb = 50;
    for (var k in X.c) {
      var a = P.Cards.COMBO_A[k], b = P.Cards.COMBO_B[k], w = X.c[k][0]; if (!(w > 0) || a === v[0] || a === v[1] || b === v[0] || b === v[1]) continue;
      var d = (Y.c[k] ? Y.c[k][1] : X.c[k][1]) - X.c[k][1]; t += w; m += w * Math.abs(d); n += w * d; e += w * d * (str[k] > vs ? L.pot : str[k] < vs ? -L.toCall : (L.pot - L.toCall) / 2);
    }
    return t > 0 ? [e / t / bb, m / t, n / t] : [0, 0, 0];
  }
  var D = {}, ch = {}, mv = {}, n = 0, spots = 0, bl = 0, bad = 0, bal = 0; ARMS.forEach(function (a) { D[a] = []; ch[a] = 0; mv[a] = 0; });
  function out(end) {
    var s = OPP + ' depth ' + DEPTH + ' seed ' + SEED + ': hands ' + n + ', river bets faced ' + spots + ', of them bluffs ' + (100 * bl / Math.max(1, spots)).toFixed(0) + '% (balanced ' + (100 * bal / Math.max(1, spots)).toFixed(0) + '%)' + (bad ? ', MISMATCH ' + bad : '');
    ARMS.forEach(function (a) { var x = D[a], m = 0, v = 0; x.forEach(function (y) { m += y; }); x.forEach(function (y) { v += y * y; }); // per hand; hands without a spot are exact zeros
      var mu = m / n, h = 1.96 * Math.sqrt(Math.max(0, v / n - mu * mu) / n); s += '\n   ' + a + ': ' + (100 * mu).toFixed(2) + ' +- ' + (100 * h).toFixed(2) + ' bb/100, changed ' + ch[a] + ', per river bet ' + (m / Math.max(1, spots)).toFixed(3) + ' bb, continues ' + (100 * mv[a] / Math.max(1, spots)).toFixed(1) + ' pts' + ' sum ' + m.toFixed(3) + ' sq ' + v.toFixed(3); });
    print(s + '\n   secs ' + ((Date.now() - t0) / 1000).toFixed(0) + (end ? ' END' : ''));
  }
  while (Date.now() - t0 < 1000 * +(A.maxsecs || 600) && n < +(A.hands || 1e9)) {
    var X = run(n, null); n++;
    if (X) {
      spots++; var h = X.h, L = X.L, b = L.toCall / Math.max(1, L.pot - L.toCall); bal += b / (1 + 2 * b);
      if (P.Equity.comboStrengths(h.board).made[P.Cards.comboIndex(h.holes[1][0], h.holes[1][1])] < 0.45) bl++;
      ARMS.forEach(function (arm) {
        var Y = run(n - 1, arm); if (!Y || Y.key !== X.key) { bad++; return; }
        var v = value(X, Y); if (v[1] > 0.005) ch[arm]++; mv[arm] = (mv[arm] || 0) + v[2]; D[arm].push(v[0]);
        if (A.dbg) print('  bet ' + b.toFixed(2) + ' ' + arm + ' value ' + v[0].toFixed(3) + ' moved ' + v[1].toFixed(3) + ' continue ' + v[2].toFixed(3) + ' ' + JSON.stringify(Y.psy));
      });
    }
    if (Date.now() - lastP > 60000) { lastP = Date.now(); out(); }
  }
  out(true);
})();
