/* Test opponents with one psychological habit each (research/v3/psyche.md). opp=psy:<kind>[:<strength>]
   PSYBOTS.make(kind, P, seat, game, seed, opts) -> bench object (same interface as SCRIPTED.make)
   Base = the scripted 'baseline' regular (sim/bench/scripted.js). On top, postflop and only while its trigger holds:
     none     no habit; think times carry no information (control)
     steam    preflop, <= 10 hands after losing half a stack or more: enters with a hand it would fold with prob. s (top 60% of hands),
              re-raising a third of the time. steampost: postflop version, same window after losing half a stack or more: turns a fold to a single bet into a call with prob. s (if e > .22) and
              a check with a weak hand into a 2/3-pot bet with prob. 0.8 s
     spite    <= 20 hands after THIS bettor showed down a river bluff: folds to its bets become calls with prob. s
     vshot    while this bettor has been betting clearly more than usual (last ~10 hands): the same
     stuck    session down >= 1.5 stacks: the same as steam
     honest   gives up its river bluffs with prob. s; spew: bluffs the river with prob. s when it holds nothing and could check
     timer    honest think times: snap bets are weak, slow bets strong, snap checks are give-ups (each true with prob. (1 + s) / 2)
     sizer    bets 1.1 pot with strong hands, 1/3 pot with the rest, with prob. s (else the baseline's 2/3)
     human    all of the above at s / 2
   s = strength (default 0.6). Information: own cards + public information only. bench.active = its true state (evaluation only). */
var PSYBOTS = (function () {
  'use strict';
  function make(spec, P, seat, game, seed, opts) {
    var q0 = spec.split(':'), kind = q0[0], s = +(q0[1] || 0.6), En = P.Engine, Eq = P.Equity;
    var KS = kind === 'human' ? { steam: s / 2, spite: s / 2, vshot: s / 2, stuck: s / 2, timer: s / 2, sizer: s / 2 } : {}; if (kind !== 'human') KS[kind] = s;
    if (kind === 'steamall') { KS = { steam: s }; opts = { always: 1 }; } // permanently in the after-loss state: what is the read worth?
    var base = SCRIPTED.make('baseline', P, seat, game, seed, opts), me = { kind: 'psy:' + spec, rng: base.rng, counts: {}, handsPlayed: 0, active: {}, log: [] };
    var sl = 999, tl = 0, bl = {}, ag = {};
    function bump(k) { me.counts[k] = (me.counts[k] || 0) + 1; }
    function acts(h) { return h.actions; }
    function strength(h) { var o = []; for (var i = 0; i < h.p.length; i++) if (i !== seat && h.p[i].inHand && !h.p[i].folded) o.push(null); return Math.pow(Eq.monteCarlo(h.holes[seat], h.board, o, 200, me.rng).eq, 1 / Math.max(1, o.length)); }
    function heat(q) { var A = ag[q]; return A && A[2] >= 30 ? (A[0] - A[1]) / 0.15 : 0; }
    function states(q, hn) { return { steampost: sl <= 10, steam: sl <= 10, stuck: tl >= 1.5, spite: q >= 0 && bl[q] !== undefined && hn - bl[q] <= 20, vshot: q >= 0 && heat(q) >= 0.5 }; }
    function toBet(L, st, f) { var to = Math.round(L.currentBet + Math.max(st.bb, f * L.pot)); if (to < L.minTo) to = L.minTo; if (to >= 0.85 * L.maxTo) to = L.maxTo; return { type: 'raise', to: Math.min(to, L.maxTo) }; }
    me.act = function (g, s0) {
      var st = g.state, h = st.hand, L = En.legal(st), a = base.act(g, s0), r = me.rng, k, nb = 0, last = -1, e = null;
      if (h.street > 0) {
        for (k = h.actions.length - 1; k >= 0 && h.actions[k].type !== 'deal'; k--) { var x = h.actions[k]; if (x.type === 'bet' || x.type === 'raise') { nb++; if (last < 0) last = x.seat; } }
        var S = states(last, st.handNo), p = 1; me.active = S;
        for (k in S) if (k !== 'steam' && S[k] && KS[k]) p *= 1 - KS[k];
        p = 1 - p; // chance that some active habit takes over
        if (L.toCall > 0 && nb === 1) { bump('faced'); if (a.type === 'fold') { bump('basefold'); if (p > 0 && r.chance(p) && strength(h) > 0.22) { a = { type: 'call' }; bump('sticky'); } } }
        if (L.toCall === 0 && a.type === 'check' && L.canRaise) {
          var pb = 1 - (S.steampost && KS.steampost ? 1 - 0.8 * KS.steampost : 1) * (S.stuck && KS.stuck ? 1 - 0.8 * KS.stuck : 1);
          if (pb > 0 && r.chance(pb) && strength(h) < 0.58) { a = toBet(L, st, 0.66); bump('spew'); }
        }
        if (h.street === 3 && L.toCall === 0 && (KS.honest || KS.spew)) {
          var es = P.Equity.comboStrengths(h.board).made[P.Cards.comboIndex(h.holes[seat][0], h.holes[seat][1])] < 0.45;
          if (es && a.type === 'raise' && KS.honest && r.chance(KS.honest)) { a = { type: 'check' }; bump('gaveUp'); }
          else if (es && a.type === 'check' && L.canRaise && KS.spew && r.chance(KS.spew)) { a = toBet(L, st, 0.8); bump('riverSpew'); }
        }
        if (KS.sizer && a.type === 'raise' && L.toCall === 0 && r.chance(KS.sizer)) { e = strength(h); a = toBet(L, st, e >= 0.72 ? 1.1 : 0.33); }
      }
      else if (KS.steam && (sl <= 10 || opts && opts.always) && a.type === 'fold' && P.Ranges.classPercentile[P.Cards.classOf(h.holes[seat][0], h.holes[seat][1])] < 0.6 && r.chance(KS.steam)) { // tilted preflop
        bump('tiltEntry'); a = L.canRaise && r.chance(0.33) ? { type: 'raise', to: Math.min(L.maxTo, Math.max(L.minTo, Math.round(Math.max(2.5 * st.bb, 3 * L.currentBet)))) } : { type: 'call' };
      }
      // think time (public): lognormal around 3 s; 'timer' ties it to strength on postflop bets and checks
      var m = 0;
      if (KS.timer && h.street > 0 && (a.type === 'raise' || a.type === 'check') && r.chance(KS.timer)) { e = e === null ? strength(h) : e; m = a.type === 'raise' ? (e >= 0.7 ? 1.1 : -1.1) : (e < 0.5 ? -1.1 : 0.5); }
      a.ms = Math.round(3000 * Math.exp(m + 0.45 * r.gauss()));
      return a;
    };
    me.handEnd = function (g) {
      var h = g.state.hand, net = h.result.net[seat] || 0, st0 = Math.max(1, h.startStacks[seat]), cn = {}, riv = {}, hn = g.state.handNo;
      me.log.push({ hand: hn, steam: sl <= 10, stuck: tl >= 1.5 });
      sl++; if (net <= -0.5 * st0) sl = 1; tl = Math.max(0, Math.min(5, tl * 0.99 - net / st0));
      h.actions.forEach(function (a) { if (a.seat < 0 || !/^(fold|check|call|bet|raise)$/.test(a.type)) return; var c = cn[a.seat] || (cn[a.seat] = [0, 0]); c[1]++; if (a.type === 'bet' || a.type === 'raise') { c[0]++; if (a.street === 3) riv[a.seat] = 1; } });
      for (var q in cn) { var x = cn[q][0] / cn[q][1], A = ag[q] || (ag[q] = [x, x, 0]); A[2]++; A[0] += (x - A[0]) * 2 / 11; A[1] += (x - A[1]) / Math.min(A[2] + 4, 200); }
      if (!h.result.uncontested && h.board.length === 5) h.result.shown.forEach(function (q) { if (q !== seat && riv[q] && Eq.comboStrengths(h.board).made[P.Cards.comboIndex(h.holes[q][0], h.holes[q][1])] < 0.45) bl[q] = hn; });
      me.handsPlayed++; if (base.handEnd) base.handEnd(g, seat);
    };
    me.observe = function () {};
    me.diag = function () { var o = {}, k; for (k in me.counts) o['psy.' + k] = me.counts[k]; o['psy.steamHands'] = me.log.filter(function (x) { return x.steam; }).length; o['psy.stuckHands'] = me.log.filter(function (x) { return x.stuck; }).length; o['psy.hands'] = me.log.length; return o; };
    Object.defineProperty(me, 'tilted', { get: function () { return sl <= 10; } });
    return me;
  }
  return { make: make };
})();
