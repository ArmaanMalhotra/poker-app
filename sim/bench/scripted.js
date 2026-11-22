/* Scripted weak-human bots for the Phase 0 adversary benchmark.
   SCRIPTED.make(kind, P, seat, game, seed) -> { act(game, seat) -> action, handEnd(game, seat), diag(), ... }

   Information: a scripted bot reads only its own hole cards (h.holes[seat]) and public information (board, pot,
   legal actions, the action history, stacks, positions). It never looks at another seat's cards or at bot internals.

   All kinds share one sensible "solid regular" baseline (below) and differ only in their leak:
     station        calling station: calls bets postflop with almost anything, calls raises preflop wide, rarely raises
     overfold       folds to flop continuation bets unless strong (the preflop raiser's first flop bet)
     minraise       every bet/raise is the minimum, and it raises much more often (value and bluffs)
     jammer         preflop: every time it enters the pot it moves all-in (open-jam top 30%, re-jam top 14%)
     riverbluff     river over-bluffer: bets pot with ~70% of its missed/weak hands when checked to
     riverhonest    river under-bluffer: never bluffs the river, and checks medium hands there (bets river = strong)
     sizetell       bets big (1.1 pot) only when strong; medium value and bluffs are 1/3 pot
     tilter         baseline until it loses 20bb+ in one hand; then for the next 15 hands (timer restarts on every
                    new 20bb+ loss) it plays looser and more aggressive. bench.tilted / bench.tiltLog expose the true
                    internal state (tiltLog: one {hand, tilted} per hand it played, tilt state *during* that hand).
     baseline       the shared baseline with no leak (control)

   Baseline: preflop by hand percentile (Ranges.classPercentile, 0 = best) with position-dependent open/call/3-bet
   thresholds; postflop by Monte-Carlo equity against random hands (one per live opponent, normalised to a
   heads-up-equivalent e = eq^(1/nOpp)): bet strong (e >= .75) for value at 2/3 pot, bet medium (e >= .58) half the
   time as the aggressor, c-bet bluff 45% heads-up on the flop, bluff 12% otherwise; facing a bet call when
   e > pot odds + 0.14, raise (3x) when e >= .88. */
var SCRIPTED = (function () {
  'use strict';
  var KINDS = ['station', 'overfold', 'minraise', 'jammer', 'riverbluff', 'riverhonest', 'sizetell', 'tilter', 'baseline'];

  function make(kind, P, seat, game, seed) {
    if (KINDS.indexOf(kind) < 0) throw new Error('unknown scripted kind ' + kind);
    var En = P.Engine, C = P.Cards, R = P.Ranges, Eq = P.Equity;
    var rng = new P.RNG(seed >>> 0 || 7);
    var me = { kind: kind, tilted: false, tiltLeft: 0, tiltLog: [], tiltEpisodes: 0, counts: {} };
    function bump(k) { me.counts[k] = (me.counts[k] || 0) + 1; }

    function liveOpps(h, s) { var n = 0; for (var i = 0; i < h.p.length; i++) if (i !== s && h.p[i].inHand && !h.p[i].folded) n++; return n; }
    function posClass(st, h, s) { // 'hu-sb' 'hu-bb' or 6-max style 'ep' 'mp' 'co' 'btn' 'sb' 'bb'
      var nm = En.positionInfo(st, s).name;
      if (nm === 'BTN/SB') return 'hu-sb';
      if (h.heads && nm === 'BB') return 'hu-bb';
      return { UTG: 'ep', HJ: 'mp', LJ: 'mp', CO: 'co', BTN: 'btn', SB: 'sb', BB: 'bb' }[nm] || 'ep';
    }
    var OPEN = { 'hu-sb': 0.62, 'hu-bb': 0.30, ep: 0.15, mp: 0.19, co: 0.27, btn: 0.42, sb: 0.34, bb: 0.15 };
    function raiseTo(L, to) { to = Math.round(to); if (to < L.minTo) to = L.minTo; if (to >= 0.85 * L.maxTo) to = L.maxTo; return { type: 'raise', to: Math.min(to, L.maxTo) }; }
    function minRaise(L) { return { type: 'raise', to: L.minTo }; }
    function call(L) { return { type: L.toCall > 0 ? 'call' : 'check' }; }
    function foldOr(L) { return L.toCall > 0 ? { type: 'fold' } : { type: 'check' }; }
    function voluntaryRaises(h) { var n = 0; h.actions.forEach(function (a) { if (a.street === 0 && (a.type === 'raise' || a.type === 'bet')) n++; }); return n; }

    function preflop(st, h, L) {
      var hole = h.holes[seat], pct = R.classPercentile[C.classOf(hole[0], hole[1])], bb = st.bb;
      var pos = posClass(st, h, seat), nr = voluntaryRaises(h), stackBB = (L.stack + L.myBet) / bb;
      var T = me.tilted ? 1.8 : 1;
      var facingAllIn = L.toCall > 0 && (L.toCall >= L.stack || lastAggAllIn(h));
      if (kind === 'jammer') {
        if (facingAllIn) return pct <= 0.12 ? call(L) : foldOr(L);
        var thr = nr === 0 ? 0.30 : 0.14;
        if (pct <= thr && L.canRaise) { bump('jam'); return { type: 'raise', to: L.maxTo }; }
        return L.toCall === 0 ? { type: 'check' } : { type: 'fold' };
      }
      if (facingAllIn) {
        var cj = stackBB <= 25 ? 0.14 : stackBB <= 50 ? 0.07 : 0.035;
        if (kind === 'station') cj *= 1.8;
        return pct <= cj * T ? call(L) : foldOr(L);
      }
      var mr = kind === 'minraise';
      if (nr === 0) { // unopened (or limped)
        var open = Math.min(0.9, OPEN[pos] * T * (kind === 'station' ? 1.3 : 1));
        if (pos === 'bb' || pos === 'hu-bb') { // limped to the big blind
          if (pct <= (mr ? 0.35 : 0.15) * T && L.canRaise) return mr ? minRaise(L) : raiseTo(L, L.currentBet + 3 * bb);
          return { type: 'check' };
        }
        if (kind === 'station' && pct <= open * 1.4 && pct > open * 0.6) return call(L); // limps a lot
        if (pct <= open && L.canRaise) return mr ? minRaise(L) : raiseTo(L, 2.5 * bb);
        return foldOr(L);
      }
      if (nr === 1) { // facing one raise
        var t3 = (pos === 'bb' || pos === 'hu-bb' ? 0.06 : 0.045) * (me.tilted ? 2.5 : 1) * (mr ? 2.5 : 1);
        var cl = (pos === 'hu-bb' ? 0.45 : pos === 'bb' ? 0.24 : pos === 'btn' || pos === 'co' ? 0.15 : 0.11) * T;
        if (kind === 'station') cl = Math.min(0.8, cl * 2.2);
        if (pct <= t3 && L.canRaise) {
          var to3 = L.currentBet * (pos === 'bb' || pos === 'sb' || pos === 'hu-bb' ? 3.6 : 3);
          if (mr) return minRaise(L);
          if (to3 >= 0.4 * (L.stack + L.myBet)) return { type: 'raise', to: L.maxTo };
          return raiseTo(L, to3);
        }
        // price: calling a small raise from the blind is cheap
        if (pct <= cl) return call(L);
        return foldOr(L);
      }
      // facing a 3-bet or more
      var t4 = 0.03 * T, c4 = (kind === 'station' ? 0.16 : 0.075) * T;
      if (pct <= t4 && L.canRaise) return { type: 'raise', to: L.maxTo };
      if (pct <= c4) return call(L);
      return foldOr(L);
    }
    function lastAggAllIn(h) {
      for (var k = h.actions.length - 1; k >= 0; k--) { var a = h.actions[k]; if (a.street !== h.street) return false; if (a.type === 'raise' || a.type === 'bet') return !!a.allIn; }
      return false;
    }
    function strength(st, h) {
      var n = liveOpps(h, seat), opps = []; for (var i = 0; i < n; i++) opps.push(null);
      var r = Eq.monteCarlo(h.holes[seat], h.board, opps, 260, rng);
      return Math.pow(r.eq, 1 / Math.max(1, n));
    }
    function lastBettor(h) {
      for (var k = h.actions.length - 1; k >= 0; k--) { var a = h.actions[k]; if (a.street !== h.street || a.type === 'deal') return -1; if (a.type === 'bet' || a.type === 'raise') return a.seat; }
      return -1;
    }
    function betsThisStreet(h) { var n = 0; for (var k = h.actions.length - 1; k >= 0; k--) { var a = h.actions[k]; if (a.type === 'deal') break; if (a.type === 'bet' || a.type === 'raise') n++; } return n; }

    function postflop(st, h, L) {
      var e = strength(st, h), pot = L.pot, n = liveOpps(h, seat), street = h.street;
      var aggr = h.preflopAggressor === seat || h.lastAggressor === seat;
      var T = me.tilted;
      if (L.toCall === 0) { // checked to us / first to act
        var size = 0.66, bet = false, cls = 'check';
        if (e >= 0.75) { bet = true; cls = 'value'; }
        else if (e >= 0.58) { bet = (aggr || T) && rng.chance(0.5); cls = 'medium'; }
        else {
          var bluff = street === 1 && h.preflopAggressor === seat && n === 1 ? 0.45 : 0.12;
          if (T) bluff = Math.min(0.75, bluff * 3);
          bet = rng.chance(bluff); cls = 'bluff';
        }
        if (street === 3) {
          if (kind === 'riverbluff' && cls === 'bluff') { bet = rng.chance(0.7); size = 1.0; if (bet) bump('riverBluff'); }
          if (kind === 'riverhonest') { if (cls === 'bluff' || cls === 'medium') bet = false; }
        }
        if (kind === 'station') { if (cls !== 'value' || e < 0.82) bet = false; size = 0.4; }
        if (kind === 'sizetell') size = cls === 'value' ? 1.1 : 0.33;
        if (!bet || !L.canRaise) return { type: 'check' };
        bump('bet-' + cls);
        if (kind === 'minraise') return minRaise(L);
        return raiseTo(L, L.currentBet + Math.max(st.bb, size * pot));
      }
      // facing a bet
      var odds = L.toCall / (pot + L.toCall), nb = betsThisStreet(h);
      var margin = 0.14 + 0.06 * (nb - 1) - (T ? 0.1 : 0);
      var raiseThr = T ? 0.78 : 0.88;
      if (kind === 'minraise') raiseThr = 0.64;
      if (kind === 'station') { margin = -0.05; raiseThr = 0.95; }
      if (kind === 'overfold' && street === 1 && nb === 1 && lastBettor(h) === h.preflopAggressor && h.preflopAggressor !== seat) {
        bump('cbetFaced');
        if (e < 0.8) { bump('cbetFold'); return { type: 'fold' }; }
      }
      if (e >= raiseThr && L.canRaise && nb < 3) {
        if (kind === 'minraise') { bump('minraise'); return minRaise(L); }
        return raiseTo(L, L.currentBet * 3);
      }
      if (kind === 'minraise' && L.canRaise && nb === 1 && rng.chance(0.15)) { bump('minraiseBluff'); return minRaise(L); }
      if (T && L.canRaise && nb === 1 && rng.chance(0.12)) return raiseTo(L, L.currentBet * 3);
      if (e > odds + margin || (kind === 'station' && e > 0.3)) return call(L);
      return { type: 'fold' };
    }

    me.act = function (game, s) {
      var st = game.state, h = st.hand, L = En.legal(st);
      if (!me._logged || me._logged !== h.id) { me._logged = h.id; me.tiltLog.push({ hand: st.handNo, tilted: me.tilted }); }
      var a = h.street === 0 ? preflop(st, h, L) : postflop(st, h, L);
      if (a.type === 'fold' && L.toCall === 0) a = { type: 'check' };
      return a;
    };
    me.handEnd = function (game, s) {
      var h = game.state.hand;
      if (!me._logged || me._logged !== h.id) { me._logged = h.id; me.tiltLog.push({ hand: game.state.handNo, tilted: me.tilted }); }
      if (kind !== 'tilter') return;
      if (me.tilted) { me.tiltLeft--; if (me.tiltLeft <= 0) me.tilted = false; }
      if (h.result.net[seat] <= -20 * game.state.bb) { if (!me.tilted) me.tiltEpisodes++; me.tilted = true; me.tiltLeft = 15; }
    };
    me.diag = function () {
      var o = {}; for (var k in me.counts) o[kind + '.' + k] = me.counts[k];
      if (kind === 'tilter') { o['tilter.handsTilted'] = me.tiltLog.filter(function (x) { return x.tilted; }).length; o['tilter.hands'] = me.tiltLog.length; o['tilter.episodes'] = me.tiltEpisodes; }
      return o;
    };
    return me;
  }
  return { make: make, KINDS: KINDS };
})();
