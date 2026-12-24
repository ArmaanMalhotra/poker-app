/* Why does Elite over-fold the turn as the big blind? (research/v3/turnfix.md)
   Replays logged GTO Wizard hands (as gtowspots.js) up to Elite's decision facing the first bet of a street, captures the
   observation solve of that bet and the decision solve, and prints per spot one 'T {...}' line:
     PIT of the opponent's REAL hand (logged after the hand, never seen by Elite) in Elite's belief, by equity vs Elite's
     belief range on the current board: pitPrior (before the bet), pitPost (after); believed vs real equity;
     the observation solve's frequency / likelihood of the bet; fold of the decision solve and of the observation solve;
     and with ref=1 the same node re-solved with the river solved exactly (depth 1, all rivers) from the same ranges.
   jsc sim/bench/diag/turnref.js -- in=<log> snap=<snap> [pos=BB] [st=2] [every=3] [off=0] [max=40] [ref=1] [rh=120] [rit=150] [econf=..] */
globalThis.__BRIDGE_LIB = true;
load('sim/bench/lib.js'); load('sim/bench/ext/slumbot_proto.js'); load('sim/bench/ext/bridge.js');
(function () {
  var A = BENCH.args, P = BENCH.loadAll(), C = P.Cards, NC = C.NCOMBO, CA = C.COMBO_A, CB = C.COMBO_B, B = BRIDGE, S = P.Solver;
  if (A.econf) A.econf.split(',').forEach(function (kv) { var p = kv.split(':'), v = p.slice(1).join(':').replace(/;/g, ','); try { v = JSON.parse(v); } catch (e) { } P.Elite.CONFIG[p[0]] = v; });
  var lines = read(A['in']).split('\n'), EVERY = +(A.every || 3), MAX = +(A.max || 40), POS = A.pos || 'BB', ST = +(A.st || 2), OFF = +(A.off || 0), REF = A.ref === '1';
  var snap = A.snap ? JSON.parse(read(A.snap)) : null, r0 = B.handle({ cmd: 'init', restore: snap && (snap.snap || snap) });
  if (!r0.ok) throw new Error('init ' + r0.error);
  function seedOf(i) { return ((((1 * 1000003) ^ (i * 2654435761)) >>> 0) || 1); }
  function r3(x) { return x === undefined || x === null ? null : +(+x).toFixed(3); }
  var cap = null;
  P.EliteDiag = { onSolve: function (s, spec, t) { if (cap) { var c = {}; for (var q in spec) c[q] = spec[q]; c.ranges = spec.ranges.map(function (w) { return Float32Array.from(w); }); cap.push({ s: s, spec: c, kind: t.kind }); } } }; // (beliefs are updated in place later: copy the ranges)
  /* equity of every combo vs weights w on the board */
  function eqAll(board, w) {
    var u = new Float32Array(NC).fill(1), sp = { board: board, pot: 100, bets: [0, 0], stacks: [0, 0], toAct: 0, ranges: [u, w], maxHands: 0, bb: 50, leaf: 'eq', flopRunouts: 49, rng: new P.RNG(1), lastRaise: 0, raises: 0 };
    var s = new S.Solver(sp), e = s.share(0, s.H[1].w), out = new Float64Array(NC).fill(-1);
    for (var h = 0; h < s.H[0].n; h++) out[s.H[0].combo[h]] = e[h];
    return out;
  }
  function pit(eq, w, c, own) { var lo = 0, tot = 0, m = 0; for (var k = 0; k < NC; k++) { if (eq[k] < 0 || CA[k] === own[0] || CA[k] === own[1] || CB[k] === own[0] || CB[k] === own[1]) continue; tot += w[k]; m += w[k] * eq[k]; if (eq[k] < eq[c] - 1e-9) lo += w[k]; else if (Math.abs(eq[k] - eq[c]) < 1e-9) lo += w[k] / 2; } return [r3(lo / tot), r3(m / tot)]; }
  function freqOf(s, node, a, w) { var st = s.strategy(node, true), H = s.H[node.p], n = node.acts.length, f = 0, t = 0; w = w || H.w; for (var h = 0; h < H.n; h++) { f += w[h] * st[h * n + a]; t += w[h]; } return t ? f / t : 0; }
  function nearAct(R, to) { var b = -1, bd = 1e9; R.acts.forEach(function (a, j) { if (a.kind === 'fold' || a.kind === 'check' || a.kind === 'call') return; var d = Math.abs(a.to - to); if (d < bd) { bd = d; b = j; } }); return b; }
  var n = 0;
  for (var li = OFF; li < lines.length && n < MAX; li += EVERY) {
    if (!lines[li]) continue;
    var r = JSON.parse(lines[li]); if (r.positions[0] !== POS || !r.api_bot_cards) continue;
    var pre = r.action.split('/')[0]; if (!/^b\d+c$/.test(pre)) continue;
    var p = SLUMBOT.parse(r.action); if (p.error) continue;
    var toks = p.tokens, str = r.action, cuts = [], i = 0, k;
    while (i < str.length) { if (str[i] === '/') { i++; continue; } var j = i + 1; if (str[i] === 'b') while (j < str.length && /\d/.test(str[j])) j++; cuts.push(j); i = j; }
    var kk = -1;
    for (k = 1; k < toks.length; k++) if (toks[k].st === ST && toks[k].pos === r.client_pos && toks[k - 1].t === 'b' && toks[k - 1].st === ST) { kk = k; break; }
    if (kk < 0) continue;
    var nb = 0; for (k = 0; k < kk; k++) if (toks[k].st === ST && toks[k].t === 'b') nb++; if (nb !== 1) continue;
    cap = [];
    var res = B.handle({ cmd: 'act', hand: r.i, seed: seedOf(r.i), client_pos: r.client_pos, hole: r.hole, board: r.board.slice(0, [0, 3, 4, 5][ST]), action: str.slice(0, cuts[kk - 1]), replay: true });
    var cur = B.cur(); if (cur) cur.sent = {};
    if (!res.ok) { print('ERR ' + r.i + ' ' + res.error); continue; }
    var g = B.game(), h = g.state.hand, L = P.Engine.legal(g.state), hb = g.eliteStores[0].hand, obs = null, dec = null;
    cap.forEach(function (c) { if (c.spec.board.length === ST + 2) { if (c.kind === 'obs' && c.spec.checked === (POS === 'BB') && c.spec.bets[0] + c.spec.bets[1] === 0) obs = c; if (c.kind === 'decide' && c.spec.toAct === (POS === 'BB' ? 0 : 1)) dec = c; } });
    cap = null;
    if (!obs || !dec) { print('SKIP ' + r.i); continue; }
    n++;
    var me = dec.spec.toAct, opp = 1 - me, to = L.toCall, gc = r.api_bot_cards.map(C.parse || C.fromStr || C.parseCard), oc = C.comboIndex(gc[0], gc[1]), my = r.hole.map(C.parse || C.fromStr || C.parseCard), mc = C.comboIndex(my[0], my[1]);
    var eB = eqAll(dec.spec.board, dec.spec.ranges[me]), post = hb.b[1 - h.toAct];
    var pr = pit(eB, dec.spec.ranges[opp], oc, my), po = pit(eB, post, oc, my), eM = eqAll(dec.spec.board, post), one = new Float32Array(NC); one[oc] = 1; var e1 = eqAll(dec.spec.board, one);
    var myPit = pit(eM, dec.spec.ranges[me], mc, gc);
    var R = obs.s.tree.root, a = nearAct(R, to), lik = P.Elite._lik ? P.Elite._lik(obs.s, a, dec.spec.board) : null;
    var o = { hand: r.i, frac: r3(to / (L.pot - to)), alpha: r3(to / L.pot), potBB: r3(L.pot / 100), act: toks[kk].t, eqR: r3(e1[mc]), eqB: r3(eM[mc]), pitPrior: pr[0], pitPost: po[0], eqPrior: pr[1], eqPost: po[1], myPit: myPit[0], myEq: myPit[1],
      betFreq: r3(freqOf(obs.s, R, a)), anyBet: r3(1 - freqOf(obs.s, R, 0)), fObs: r3(freqOf(obs.s, R.kids[a], 0)), fDec: r3(freqOf(dec.s, dec.s.tree.root, 0)) };
    var Ho = obs.s.H[R.p], m0 = Ho.map[oc], st0 = obs.s.strategy(R, true); o.likR = m0 >= 0 ? r3(st0[m0 * R.acts.length + a]) : null; o.anyR = m0 >= 0 ? r3(1 - st0[m0 * R.acts.length]) : null;
    // log-likelihood ratio of the real hand under tempered entering models (lik^tau) vs the plain one (tau 1), own cards removed
    o.sd = r.showdown ? 1 : 0; o.llr = [0.75, 0.5, 0.25, 0].map(function (tau) { return r3(lp(tau) - lp(1)); });
    function lp(tau) { var t = 0, x = 0; for (var k9 = 0; k9 < NC; k9++) { if (eB[k9] < 0 || CA[k9] === my[0] || CA[k9] === my[1] || CB[k9] === my[0] || CB[k9] === my[1]) continue; var m9 = Ho.map[k9], l9 = m9 >= 0 ? st0[m9 * R.acts.length + a] : o.betFreq, v9 = dec.spec.ranges[opp][k9] * (tau ? Math.pow(Math.max(l9, 1e-4), tau) : 1); t += v9; if (k9 === oc) x = v9; } return Math.log(x / t); }
    // the same score for models that share the size choice between hands: lik of the size = any-bet frequency x a smoothed size share
    var AN = R.acts.length; function sc(fn) { var t = 0, x = 0; for (var k9 = 0; k9 < NC; k9++) { if (eB[k9] < 0 || CA[k9] === my[0] || CA[k9] === my[1] || CB[k9] === my[0] || CB[k9] === my[1]) continue; var m9 = Ho.map[k9], l9 = m9 >= 0 ? st0[m9 * AN + a] : o.betFreq, y9 = m9 >= 0 ? 1 - st0[m9 * AN] : o.anyBet, v9 = dec.spec.ranges[opp][k9] * Math.max(1e-4, fn(l9, y9)); t += v9; if (k9 === oc) x = v9; } return Math.log(x / t); }
    var s0 = sc(function (l) { return l; }), sh = o.betFreq / Math.max(1e-3, o.anyBet);
    o.mrg = [sc(function (l, y) { return y; }), sc(function (l, y) { return 0.7 * l + 0.3 * y * sh; }), sc(function (l, y) { return 0.5 * l + 0.5 * y * sh; }), sc(function (l, y) { return Math.sqrt(y); }), sc(function (l, y) { return Math.sqrt(0.5 * l + 0.5 * y * sh); }), sc(function (l, y) { return 0.9 * y + 0.1; }), sc(function (l, y) { return 0.9 * l + 0.1 * sh; })].map(function (x) { return r3(x - s0); });
    if (REF) { // REF variants: 'name:hands:depth:leaf:iters:rivers' (hands 0 = every combo)
      (A.vars || 'k4f:0:0:k4:150,ex:0:1:eq:120:16').split(',').forEach(function (vs) {
        var v = vs.split(':'), sp = {}, nm = v[0]; for (var q in obs.spec) sp[q] = obs.spec[q];
        sp.maxHands = +v[1] || 2000; sp.resid = v[1] === '0' ? 0 : Math.round(sp.maxHands / 8.5); sp.depth = +v[2]; sp.leaf = v[3]; sp.rng = new P.RNG(1); sp.msBudget = 0; sp.cancel = null; sp.must = [-1, -1];
        if (+v[5]) sp.chanceN = { 3: +v[5] };
        if (sp.depth) sp.sizesBy = { 3: { bet: [0.5, 1.0], raise: [3.0] } };
        var t0 = Date.now(), rs = new S.Solver(sp); rs.run(+v[4], 0);
        var Rr = rs.tree.root, ar = nearAct(Rr, to), str2 = rs.strategy(Rr, true), Hr = rs.H[Rr.p], mr = Hr.map[oc];
        o[nm] = { ms: Date.now() - t0, n: [rs.H[0].n, rs.H[1].n], bet: r3(freqOf(rs, Rr, ar)), any: r3(1 - freqOf(rs, Rr, 0)), fold: r3(freqOf(rs, Rr.kids[ar], 0)), lik: mr >= 0 ? r3(str2[mr * Rr.acts.length + ar]) : null };
        var mm = rs.H[me].map[mc], sk = rs.strategy(Rr.kids[ar], true), nk = Rr.kids[ar].acts.length; o[nm].my = mm >= 0 ? r3(sk[mm * nk]) : null; // P(fold) of Elite's own hand
      });
    }
    print('T ' + JSON.stringify(o));
  }
  print('DONE ' + n);
})();
