/* What is the after-loss read worth, and what does a wrong one cost? (v3-psyche, research/v3/psyche.md). Direct and paired:
   deal real hands against psy:<kind> bots, stop at Elite's first preflop decision, ask Elite for its action probabilities with
   the read off and on (CONFIG.psyBench wl = read size), and if they differ roll out every action R times (same cards for all
   players, reshuffled rest of the deck, the scripted baseline plays Elite's later decisions). Per deal: sum_a (p_on - p_off) EV(a), in bb.
   jsc sim/bench/psyvalue.js -- kind=steamall:0.6 n=6 depth=20 wl=0.6 seed=1 deals=5000 maxsecs=1200 R=60 */
load('sim/bench/lib.js'); load('sim/bench/scripted.js'); load('sim/bench/psybots.js');
(function () {
  var P = BENCH.loadAll(), A = BENCH.args, En = P.Engine, N = +(A.n || 6), DEPTH = +(A.depth || 20), SEED = +(A.seed || 1), R = +(A.R || 60), KIND = A.kind || 'steamall:0.6', WL = A.wl || '0.6', t0 = Date.now(), lastP = t0;
  P.EliteBench = { iterCap: true };
  var seats = [{ tier: 'elite' }]; for (var i = 1; i < N; i++) seats.push((function (i) { return { factory: function (P, s, g) { return PSYBOTS.make(KIND, P, s, g, BENCH.mix(SEED, i)); }, name: 'psy' }; })(i));
  var g = BENCH.makeGame({ seats: seats, seed: SEED, depth: DEPTH }), hero = SCRIPTED.make('baseline', P, 0, g, BENCH.mix(SEED, 99)), D = [], nz = 0, dec = 0, mv = {};
  function ask(on) {
    P.Elite.CONFIG.psyBench = on ? 'tilt=1/who=all/wl=' + WL : ''; g.aiRng = new P.RNG(7);
    var d = P.Elite.decide(g.bots[0], g.eliteView(0)), p = d.meta.probs, L = En.legal(g.state), q = {};
    if (p && !Array.isArray(p)) ['fold', 'check', 'call', 'raise', 'allin'].forEach(function (k) { if (p[k] > 0) q[k] = p[k]; });
    var t = 0, k; for (k in q) t += q[k]; if (!(t > 0)) { q = {}; q[d.action.type === 'raise' && d.action.to >= L.maxTo ? 'allin' : d.action.type] = 1; t = 1; } for (k in q) q[k] /= t;
    return { q: q, to: d.action.type === 'raise' && d.action.to < L.maxTo ? d.action.to : 0 };
  }
  function roll(snap, act, r) {
    g.state = JSON.parse(snap); var st = g.state, h = st.hand, rng = new P.RNG(BENCH.mix(SEED * 31 + dec, r)), used = {}, q, guard = 0;
    for (q = 0; q < N; q++) if (h.holes[q]) h.holes[q].forEach(function (c) { used[c] = 1; });
    var ix = []; h.deck.forEach(function (c, j) { if (!used[c]) ix.push(j); });
    for (q = ix.length - 1; q > 0; q--) { var j = Math.floor(rng.next() * (q + 1)), t = h.deck[ix[q]]; h.deck[ix[q]] = h.deck[ix[j]]; h.deck[ix[j]] = t; }
    En.act(st, act);
    while (!h.done && guard++ < 300) { var s = h.toAct, b = s === 0 ? hero : g.bots[s].bench; b.rng.s = BENCH.mix(BENCH.mix(SEED + dec, r), guard); g.aiRng = new P.RNG(b.rng.s); En.act(st, b.act(g, s)); }
    if (!h.done || !h.result) throw new Error('rollout did not finish');
    return h.result.net[0] / st.bb;
  }
  function out(last) {
    var n = D.length, m = 0, v = 0; D.forEach(function (x) { m += x; }); m /= n; D.forEach(function (x) { v += (x - m) * (x - m); }); var h = 1.96 * Math.sqrt(v / Math.max(1, n - 1) / n);
    print(KIND + ' wl=' + WL + ' depth ' + DEPTH + ' seed ' + SEED + ': deals ' + n + ', first decisions ' + dec + ', changed ' + nz + '; value ' + (100 * m).toFixed(2) + ' +- ' + (100 * h).toFixed(2) + ' bb/100 hands; prob. moved ' + JSON.stringify(mv) + '; secs ' + ((Date.now() - t0) / 1000).toFixed(0) + (last ? ' END' : ''));
  }
  for (var k = 0; k < +(A.deals || 5000) && Date.now() - t0 < 1000 * +(A.maxsecs || 1200); k++) {
    BENCH.prepHand(g, k % N, DEPTH, BENCH.mix(SEED, k + 1)); g.startHand();
    var h = g.state.hand, val = 0, c = 0;
    while (!h.done && h.street === 0 && h.toAct !== 0 && c++ < 40) { var b = g.bots[h.toAct].bench; b.rng.s = BENCH.mix(BENCH.mix(SEED, k), c); En.act(g.state, b.act(g, h.toAct)); }
    if (!h.done && h.street === 0 && h.toAct === 0) {
      dec++; var off = ask(false), on = ask(true), dp = {}, a, tot = 0;
      ['fold', 'check', 'call', 'raise', 'allin'].forEach(function (x) { var d = (on.q[x] || 0) - (off.q[x] || 0); if (Math.abs(d) > 0.005) { dp[x] = d; tot += Math.abs(d); } });
      if (tot > 0.02) {
        nz++; var real = g.state, snap = JSON.stringify(real), L = En.legal(real);
        for (a in dp) {
          mv[a] = +((mv[a] || 0) + dp[a]).toFixed(2);
          var to = on.to || off.to || Math.min(L.maxTo, Math.max(L.minTo, Math.round(L.currentBet > real.bb ? 3 * L.currentBet : 2.2 * real.bb))), act = a === 'allin' ? (L.canRaise ? { type: 'raise', to: L.maxTo } : { type: 'call' }) : a === 'raise' ? { type: 'raise', to: to } : { type: a }, e = 0;
          for (var r = 0; r < R; r++) e += roll(snap, act, r);
          val += dp[a] * e / R;
        }
        g.state = real;
      }
    }
    D.push(val);
    if (Date.now() - lastP > 60000) { lastP = Date.now(); out(); }
  }
  out(true);
})();
