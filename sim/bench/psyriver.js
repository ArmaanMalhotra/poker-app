/* What is the river-honesty read worth? (v3-psyche, research/v3/psyche.md). Paired and nearly luck-free: heads-up hands with Elite as
   it ships until Elite first faces a river bet; the same hand is then replayed once per arm with that read on, and every arm's
   action probabilities are valued with both hands known (fold / call exact, a raise by R rollouts of the opponent's reply).
   Value of an arm = sum_a (p_arm - p_off) EV(a), in bb. Every hand is a new game, so only the read itself is tested.
   jsc sim/bench/psyriver.js -- opp=elite|h:<pool>|psy:<kind>|s:<kind> depth=20 seed=1 maxsecs=600 caps=0.35 arms=pop+pop_wb-0.8 */
load('sim/bench/lib.js'); load('sim/bench/scripted.js'); load('sim/bench/humanbots.js'); load('sim/bench/psybots.js');
(function () {
  var P = BENCH.loadAll(), A = BENCH.args, En = P.Engine, OPP = A.opp || 'elite', DEPTH = +(A.depth || 20), SEED = +(A.seed || 1), R = +(A.R || 12), t0 = Date.now(), lastP = t0;
  var ARMS = (A.arms || 'pop').split('+'), CONF = { pop: 'river=pop', bal: 'river=1' };
  P.EliteBench = { iterCap: true, capScale: +(A.caps || 0.35) };
  function mk(P, s, g, sd) { var k = OPP.slice(OPP.indexOf(':') + 1); return OPP[0] === 'h' ? HUMANBOTS.make(k, P, s, g, sd) : OPP[0] === 'p' ? PSYBOTS.make(k, P, s, g, sd) : SCRIPTED.make(k, P, s, g, sd); }
  function run(k, arm) { // play deal k up to Elite's first river decision facing a bet; null if there is none
    var c = arm ? arm.split('_wb') : null; P.Elite.CONFIG.psyBench = arm ? CONF[c[0]] + (c[1] ? '/wb=' + c[1] : '') : '';
    var g = BENCH.makeGame({ seats: [{ tier: 'elite' }, OPP === 'elite' ? { tier: 'elite' } : { factory: function (P, s, g) { return mk(P, s, g, BENCH.mix(SEED, k)); }, name: 'opp' }], seed: BENCH.mix(SEED, k), depth: DEPTH });
    g.__benchRs = {}; g.state.seats[1].isHuman = true; BENCH.prepHand(g, k % 2, DEPTH, BENCH.mix(SEED, k + 1)); g.startHand();
    var h = g.state.hand, gd = 0;
    while (!h.done && gd++ < 200) {
      var s = g.toAct(), b = g.bots[s], L = En.legal(g.state), at = s === 0 && h.street === 3 && L.toCall > 0, sd = BENCH.decisionSeed ? BENCH.decisionSeed(g.__benchRs, s) : BENCH.mix(BENCH.mix(SEED, k), gd), a, d = null;
      g.aiRng = new P.RNG(sd);
      if (b.bench) { b.bench.rng.s = sd; a = b.bench.act(g, s); } else { d = g.decideBot(); a = d.action; }
      if (at) {
        var p = d.meta.probs, q = {}, t = 0, x;
        if (p && !Array.isArray(p)) ['fold', 'call', 'raise', 'allin'].forEach(function (z) { if (p[z] > 0) { q[z] = p[z]; t += p[z]; } });
        if (!(t > 0)) { q = {}; q[a.type === 'raise' && a.to >= L.maxTo ? 'allin' : a.type] = 1; t = 1; } for (x in q) q[x] /= t;
        return { g: g, q: q, L: L, to: a.type === 'raise' ? a.to : 0, key: h.actions.length + ':' + h.pot };
      }
      if (h.street === 3 && h.toAct === 0 && L.toCall > 0) return null;
      g.apply(a);
    }
    return null;
  }
  function ev(X, act) {
    var g = X.g, real = g.state, snap = JSON.stringify(real), o = g.bots[1].bench || SCRIPTED.make('baseline', P, 1, g, 5), me = SCRIPTED.make('baseline', P, 0, g, 6), e = 0, n = act.type === 'raise' ? R : 1;
    for (var r = 0; r < n; r++) {
      g.state = JSON.parse(snap); var h = g.state.hand, gd = 0; En.act(g.state, act);
      while (!h.done && gd++ < 50) { var b = h.toAct === 0 ? me : o; b.rng.s = BENCH.mix(BENCH.mix(SEED, r), gd + h.actions.length); En.act(g.state, b.act(g, h.toAct)); }
      e += h.result.net[0] / g.state.bb;
    }
    g.state = real; return e / n;
  }
  var D = {}, ch = {}, mv = {}, n = 0, spots = 0, bl = 0, bad = 0, bal = 0; ARMS.forEach(function (a) { D[a] = []; ch[a] = 0; mv[a] = {}; });
  function out(end) {
    var s = OPP + ' depth ' + DEPTH + ' seed ' + SEED + ': hands ' + n + ', river bets faced ' + spots + ', of them bluffs ' + (100 * bl / Math.max(1, spots)).toFixed(0) + '% (balanced ' + (100 * bal / Math.max(1, spots)).toFixed(0) + '%)' + (bad ? ', MISMATCH ' + bad : '');
    ARMS.forEach(function (a) { var x = D[a], m = 0, v = 0; x.forEach(function (y) { m += y; }); x.forEach(function (y) { v += y * y; }); // per hand; hands without a spot are exact zeros
      var mu = m / n, h = 1.96 * Math.sqrt(Math.max(0, v / n - mu * mu) / n); s += '\n   ' + a + ': ' + (100 * mu).toFixed(2) + ' +- ' + (100 * h).toFixed(2) + ' bb/100, changed ' + ch[a] + ', per river bet ' + (m / Math.max(1, spots)).toFixed(3) + ' bb, moved ' + JSON.stringify(mv[a]) + ' sum ' + m.toFixed(3) + ' sq ' + v.toFixed(3); });
    print(s + '\n   secs ' + ((Date.now() - t0) / 1000).toFixed(0) + (end ? ' END' : ''));
  }
  while (Date.now() - t0 < 1000 * +(A.maxsecs || 600) && n < +(A.hands || 1e9)) {
    var X = run(n, null); n++;
    if (X) {
      spots++; var h = X.g.state.hand, L = X.L, b = L.toCall / Math.max(1, L.pot - L.toCall), E = {}; bal += b / (1 + 2 * b);
      if (P.Equity.comboStrengths(h.board).made[P.Cards.comboIndex(h.holes[1][0], h.holes[1][1])] < 0.45) bl++;
      ARMS.forEach(function (arm) {
        var Y = run(n - 1, arm), v = 0, tot = 0; if (!Y || Y.key !== X.key) { bad++; return; }
        ['fold', 'call', 'raise', 'allin'].forEach(function (z) {
          var dp = (Y.q[z] || 0) - (X.q[z] || 0); if (Math.abs(dp) < 1e-3) return; tot += Math.abs(dp); mv[arm][z] = +((mv[arm][z] || 0) + dp).toFixed(3);
          if (E[z] === undefined) E[z] = ev(X, z === 'fold' || z === 'call' ? { type: z } : { type: 'raise', to: z === 'allin' ? L.maxTo : Math.max(L.minTo, Math.min(L.maxTo, X.to || Y.to || Math.round(L.currentBet + 0.75 * (L.pot + L.toCall)))) });
          v += dp * E[z];
        });
        if (tot > 0.01) ch[arm]++; D[arm].push(v);
      });
    }
    if (Date.now() - lastP > 60000) { lastP = Date.now(); out(); }
  }
  out(true);
})();
