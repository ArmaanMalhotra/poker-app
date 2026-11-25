/* Scripted weak-human bots for the adversary benchmark (Phase 0, extended for Phase 2).
   SCRIPTED.make(kind, P, seat, game, seed[, opts]) -> { act(game, seat) -> action, observe(game, seat, action), handEnd(game, seat), diag(), ... }

   Information: a scripted bot reads only its own hole cards (h.holes[seat]) and public information (board, pot,
   legal actions, the action history, stacks, positions). It never looks at another seat's cards or at bot internals.
   A bench object is created per Game, so in the long-memory bench every replay (seat rotation) starts it fresh.

   All kinds share one sensible "solid regular" baseline (below) and differ only in their leak:
     station        calling station: calls bets postflop with almost anything, calls raises preflop wide, rarely raises
     overfold       folds to flop continuation bets unless strong (the preflop raiser's first flop bet)
     minraise       every bet/raise is the minimum, and it raises much more often (value and bluffs)
     jammer         preflop: every time it enters the pot it moves all-in (open-jam top 30%, re-jam top 14%)
     riverbluff     river over-bluffer: bets pot with ~70% of its missed/weak hands when checked to
     riverhonest    river under-bluffer: never bluffs the river, and checks medium hands there (bets river = strong)
     sizetell       bets big (1.1 pot) only when strong; medium value and bluffs are 1/3 pot
     tilter         baseline until a tilt trigger; then for the next `tiltLen` (12) hands it plays ×1.8 looser preflop,
                    3-bets ×2.5, bluffs ×3, calls with a 0.1 lower margin and raises lighter (timer restarts on every
                    new trigger). Phase 2 trigger (relative to its stack, so the base rate is about 10-15% of hands at
                    any depth and table size): its net over the last `tiltWin` (5) pots it played (hands with |net| > 1.5bb) <=
                    -`tiltLoss` (1.5) starting stacks.
                    opts.tiltold=1 restores the Phase 0 rule (any single-hand loss of 20bb+, 15 hands; ~41% tilted at 20bb).
                    bench.tilted / bench.tiltLog expose the true internal state (tiltLog: one {hand, tilted} per hand it
                    played, tilt state *during* that hand).
     baseline       the shared baseline with no leak (control)
   Phase 2 kinds:
     stabber        limps (HU SB: every hand; 6-max: about twice its open range, never raises first in, checks its BB),
                    and bets 1/2 pot with `stab` (85%) of all hands whenever it is checked to in a limped or single-raised
                    pot (any street). Otherwise baseline.
     nit            opens ~0.55x the baseline range, calls/3-bets half as often, bets only strong hands (e >= .8),
                    bluffs 4%, folds unless e > pot odds + 0.22
     maniac         opens 2.2x wider to 3bb, 3-bets 4x as often, jams 12% vs 3-bets; postflop bets 65% of air, 85% of medium
                    hands at 0.9 pot, raise-bluffs 22% of the time, calls with only a 0.02 margin
     counter        counter-exploiter (gate 4a). Hands 1..`switch` (300) of a session: plays exactly like `station`.
                    Then it plays the baseline while tracking, per opponent seat and from public actions only, that
                    opponent's fold-to-bet (facing its postflop bets) and river call-down frequencies, each against the
                    minimum-defence reference fold = bet/(pot incl. bet) (decayed counts, memory ~70 opportunities).
                    It attacks whichever moved: excess fold >= 0.10 (z >= 1) -> 'bluff' mode (bets 75% of air and 60% of
                    medium hands at 3/4 pot, barrels, raise-bluffs 15%); excess river call >= 0.12 (z >= 1) -> 'value'
                    mode (no bluffs, bets every e >= .6 hand, pot-sized with e >= .8). Neither -> 'probe' (baseline).
                    Re-evaluated every hand, so it follows the opponent's re-adjustment. Multiway pots use the baseline.

   Baseline: preflop by hand percentile (Ranges.classPercentile, 0 = best) with position-dependent open/call/3-bet
   thresholds; postflop by Monte-Carlo equity against random hands (one per live opponent, normalised to a
   heads-up-equivalent e = eq^(1/nOpp)): bet strong (e >= .75) for value at 2/3 pot, bet medium (e >= .58) half the
   time as the aggressor, c-bet bluff 45% heads-up on the flop, bluff 12% otherwise; facing a bet call when
   e > pot odds + 0.14, raise (3x) when e >= .88.
   The Phase 0 kinds play exactly as before (same code paths and RNG draws); only the tilter's trigger changed. */
var SCRIPTED = (function () {
  'use strict';
  var KINDS = ['station', 'overfold', 'minraise', 'jammer', 'riverbluff', 'riverhonest', 'sizetell', 'tilter', 'baseline',
    'stabber', 'nit', 'maniac', 'counter'];
  var NEWPOST = { stabber: 1, nit: 1, maniac: 1, counter: 1 };

  function make(kind, P, seat, game, seed, opts) {
    if (KINDS.indexOf(kind) < 0) throw new Error('unknown scripted kind ' + kind);
    var O = opts || {};
    var En = P.Engine, C = P.Cards, R = P.Ranges, Eq = P.Equity;
    var rng = new P.RNG(seed >>> 0 || 7);
    var TILT_WIN = +(O.tiltWin || 5), TILT_LOSS = +(O.tiltLoss || 1.5), TILT_LEN = +(O.tiltLen || (O.tiltold ? 15 : 12));
    var STAB = O.stab !== undefined ? +O.stab : 0.85, SWITCH = +(O.switch || 300);
    var me = { kind: kind, tilted: false, tiltLeft: 0, tiltLog: [], tiltEpisodes: 0, counts: {}, recent: [], handsPlayed: 0,
      mode: kind === 'counter' ? 'station' : null, opp: {}, modeHands: {} };
    me.rng = rng; // the bench's per-hand reseeding (lib.js, rs=1) sets rng.s before each decision
    function bump(k) { me.counts[k] = (me.counts[k] || 0) + 1; }
    function ek() { return kind === 'counter' && me.mode === 'station' ? 'station' : kind; } // effective kind

    function liveOpps(h, s) { var n = 0; for (var i = 0; i < h.p.length; i++) if (i !== s && h.p[i].inHand && !h.p[i].folded) n++; return n; }
    function posClass(st, h, s) { // 'hu-sb' 'hu-bb' or 6-max style 'ep' 'mp' 'co' 'btn' 'sb' 'bb'
      var nm = En.positionInfo(st, s).name;
      if (nm === 'BTN/SB') return 'hu-sb';
      if (h.heads && nm === 'BB') return 'hu-bb';
      return { UTG: 'ep', HJ: 'mp', LJ: 'mp', CO: 'co', BTN: 'btn', SB: 'sb', BB: 'bb' }[nm] || 'ep';
    }
    var OPEN = { 'hu-sb': 0.62, 'hu-bb': 0.30, ep: 0.15, mp: 0.19, co: 0.27, btn: 0.42, sb: 0.34, bb: 0.15 };
    // preflop multipliers of the Phase 2 kinds (Phase 0 kinds: all 1, i.e. unchanged)
    var PF = { nit: { open: 0.55, call: 0.5, t3: 0.6, t4: 0.67, c4: 0.53, jam: 0.6, bbIso: 0.08 },
      maniac: { open: 2.2, call: 1.6, t3: 4, t4: 4, c4: 3.3, jam: 2.2, bbIso: 0.45, size: 3 } };
    function raiseTo(L, to) { to = Math.round(to); if (to < L.minTo) to = L.minTo; if (to >= 0.85 * L.maxTo) to = L.maxTo; return { type: 'raise', to: Math.min(to, L.maxTo) }; }
    function minRaise(L) { return { type: 'raise', to: L.minTo }; }
    function call(L) { return { type: L.toCall > 0 ? 'call' : 'check' }; }
    function foldOr(L) { return L.toCall > 0 ? { type: 'fold' } : { type: 'check' }; }
    function voluntaryRaises(h) { var n = 0; h.actions.forEach(function (a) { if (a.street === 0 && (a.type === 'raise' || a.type === 'bet')) n++; }); return n; }

    function preflop(st, h, L) {
      var hole = h.holes[seat], pct = R.classPercentile[C.classOf(hole[0], hole[1])], bb = st.bb;
      var pos = posClass(st, h, seat), nr = voluntaryRaises(h), stackBB = (L.stack + L.myBet) / bb;
      var T = me.tilted ? 1.8 : 1, K = ek(), M = PF[K];
      var facingAllIn = L.toCall > 0 && (L.toCall >= L.stack || lastAggAllIn(h));
      if (K === 'jammer') {
        if (facingAllIn) return pct <= 0.12 ? call(L) : foldOr(L);
        var thr = nr === 0 ? 0.30 : 0.14;
        if (pct <= thr && L.canRaise) { bump('jam'); return { type: 'raise', to: L.maxTo }; }
        return L.toCall === 0 ? { type: 'check' } : { type: 'fold' };
      }
      if (facingAllIn) {
        var cj = stackBB <= 25 ? 0.14 : stackBB <= 50 ? 0.07 : 0.035;
        if (K === 'station') cj *= 1.8;
        if (M) cj *= M.jam;
        return pct <= cj * T ? call(L) : foldOr(L);
      }
      var mr = K === 'minraise';
      if (nr === 0) { // unopened (or limped)
        if (K === 'stabber') { // limper: never raises first in, never raises its big blind
          if (pos === 'bb' || pos === 'hu-bb') return { type: 'check' };
          var lim = pos === 'hu-sb' ? 1 : Math.min(0.9, OPEN[pos] * 2);
          if (pct <= lim) { bump('limp'); return call(L); }
          return foldOr(L);
        }
        var open = Math.min(0.9, OPEN[pos] * T * (K === 'station' ? 1.3 : 1) * (M ? M.open : 1));
        if (pos === 'bb' || pos === 'hu-bb') { // limped to the big blind
          if (pct <= (M ? M.bbIso : (mr ? 0.35 : 0.15) * T) && L.canRaise) return mr ? minRaise(L) : raiseTo(L, L.currentBet + 3 * bb);
          return { type: 'check' };
        }
        if (K === 'station' && pct <= open * 1.4 && pct > open * 0.6) return call(L); // limps a lot
        if (pct <= open && L.canRaise) return mr ? minRaise(L) : raiseTo(L, (M && M.size ? M.size : 2.5) * bb);
        return foldOr(L);
      }
      if (nr === 1) { // facing one raise
        var t3 = (pos === 'bb' || pos === 'hu-bb' ? 0.06 : 0.045) * (me.tilted ? 2.5 : 1) * (mr ? 2.5 : 1) * (M ? M.t3 : 1);
        var cl = (pos === 'hu-bb' ? 0.45 : pos === 'bb' ? 0.24 : pos === 'btn' || pos === 'co' ? 0.15 : 0.11) * T;
        if (K === 'station') cl = Math.min(0.8, cl * 2.2);
        if (M) cl = Math.min(0.8, cl * M.call);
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
      var t4 = 0.03 * T * (M ? M.t4 : 1), c4 = (K === 'station' ? 0.16 : 0.075) * T * (M ? M.c4 : 1);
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
    function checkedTo(h) { // someone else checked on this street before us
      for (var k = h.actions.length - 1; k >= 0; k--) { var a = h.actions[k]; if (a.type === 'deal') return false; if (a.seat !== seat && a.type === 'check') return true; }
      return false;
    }
    function soleOpp(h) { var o = -1; for (var i = 0; i < h.p.length; i++) if (i !== seat && h.p[i].inHand && !h.p[i].folded) { if (o >= 0) return -1; o = i; } return o; }

    function postflop(st, h, L) {
      var e = strength(st, h), pot = L.pot, n = liveOpps(h, seat), street = h.street;
      var aggr = h.preflopAggressor === seat || h.lastAggressor === seat;
      var T = me.tilted, K = ek();
      if (NEWPOST[K]) return postNew(st, h, L, e, K);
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
          if (K === 'riverbluff' && cls === 'bluff') { bet = rng.chance(0.7); size = 1.0; if (bet) bump('riverBluff'); }
          if (K === 'riverhonest') { if (cls === 'bluff' || cls === 'medium') bet = false; }
        }
        if (K === 'station') { if (cls !== 'value' || e < 0.82) bet = false; size = 0.4; }
        if (K === 'sizetell') size = cls === 'value' ? 1.1 : 0.33;
        if (!bet || !L.canRaise) return { type: 'check' };
        bump('bet-' + cls);
        if (K === 'minraise') return minRaise(L);
        return raiseTo(L, L.currentBet + Math.max(st.bb, size * pot));
      }
      // facing a bet
      var odds = L.toCall / (pot + L.toCall), nb = betsThisStreet(h);
      var margin = 0.14 + 0.06 * (nb - 1) - (T ? 0.1 : 0);
      var raiseThr = T ? 0.78 : 0.88;
      if (K === 'minraise') raiseThr = 0.64;
      if (K === 'station') { margin = -0.05; raiseThr = 0.95; }
      if (K === 'overfold' && street === 1 && nb === 1 && lastBettor(h) === h.preflopAggressor && h.preflopAggressor !== seat) {
        bump('cbetFaced');
        if (e < 0.8) { bump('cbetFold'); return { type: 'fold' }; }
      }
      if (e >= raiseThr && L.canRaise && nb < 3) {
        if (K === 'minraise') { bump('minraise'); return minRaise(L); }
        return raiseTo(L, L.currentBet * 3);
      }
      if (K === 'minraise' && L.canRaise && nb === 1 && rng.chance(0.15)) { bump('minraiseBluff'); return minRaise(L); }
      if (T && L.canRaise && nb === 1 && rng.chance(0.12)) return raiseTo(L, L.currentBet * 3);
      if (e > odds + margin || (K === 'station' && e > 0.3)) return call(L);
      return { type: 'fold' };
    }

    /* Phase 2 kinds postflop (stabber, nit, maniac, counter after its switch) */
    function postNew(st, h, L, e, K) {
      var pot = L.pot, n = liveOpps(h, seat), street = h.street, nb = betsThisStreet(h);
      var aggr = h.preflopAggressor === seat || h.lastAggressor === seat;
      var cls = e >= 0.75 ? 'value' : e >= 0.58 ? 'medium' : 'bluff';
      var mode = K === 'counter' ? counterMode(h) : null;
      if (L.toCall === 0) {
        var size = 0.66, p = 0;
        if (K === 'stabber' && voluntaryRaises(h) <= 1 && checkedTo(h)) {
          if (cls === 'value' || rng.chance(STAB)) { bump('stab'); return L.canRaise ? raiseTo(L, L.currentBet + Math.max(st.bb, 0.5 * pot)) : { type: 'check' }; }
          return { type: 'check' };
        }
        if (K === 'nit') { p = cls === 'value' ? (e >= 0.8 ? 1 : 0) : cls === 'medium' ? 0 : 0.04; }
        else if (K === 'maniac') { p = cls === 'value' ? 1 : cls === 'medium' ? 0.85 : 0.65; size = 0.9; }
        else if (mode === 'bluff') { p = cls === 'value' ? 1 : cls === 'medium' ? 0.6 : 0.75; size = 0.75; }
        else if (mode === 'value') { p = e >= 0.6 ? 1 : 0; size = e >= 0.8 ? 1.0 : 0.5; }
        else { // baseline (stabber when not checked to, counter 'probe')
          p = cls === 'value' ? 1 : cls === 'medium' ? (aggr ? 0.5 : 0) : (street === 1 && h.preflopAggressor === seat && n === 1 ? 0.45 : 0.12);
        }
        if (p > 0 && (p >= 1 || rng.chance(p)) && L.canRaise) { bump('bet-' + cls); return raiseTo(L, L.currentBet + Math.max(st.bb, size * pot)); }
        return { type: 'check' };
      }
      var odds = L.toCall / (pot + L.toCall);
      var margin = 0.14 + 0.06 * (nb - 1), raiseThr = 0.88, rbl = 0;
      if (K === 'nit') { margin = 0.22 + 0.06 * (nb - 1); raiseThr = 0.92; }
      if (K === 'maniac') { margin = 0.02; raiseThr = 0.75; rbl = nb <= 2 ? 0.22 : 0; }
      if (mode === 'bluff') rbl = nb === 1 && street < 3 ? 0.15 : 0;
      if (mode === 'value') margin = 0.10 + 0.06 * (nb - 1);
      if (e >= raiseThr && L.canRaise && nb < 3) return raiseTo(L, L.currentBet * 3);
      if (rbl > 0 && L.canRaise && cls === 'bluff' && rng.chance(rbl)) { bump('raiseBluff'); return raiseTo(L, L.currentBet * 3); }
      if (e > odds + margin) return call(L);
      return { type: 'fold' };
    }

    /* counter-exploiter: per-opponent public stats, decayed; reference = minimum-defence fold frequency */
    var DEC = 0.985;
    function oppStat(s) { return me.opp[s] || (me.opp[s] = { fo: 0, f: 0, rf: 0, vf: 0, co: 0, c: 0, rc: 0, vc: 0 }); }
    function counterMode(h) {
      if (me.mode === 'station') return null;
      var o = soleOpp(h);
      if (o < 0) return 'probe';
      var S = oppStat(o), zf = -9, zc = -9, xf = 0, xc = 0;
      if (S.fo >= 12) { xf = (S.f - S.rf) / S.fo; zf = (S.f - S.rf) / Math.sqrt(Math.max(1e-9, S.vf)); }
      if (S.co >= 8) { xc = (S.c - S.rc) / S.co; zc = (S.c - S.rc) / Math.sqrt(Math.max(1e-9, S.vc)); }
      var bl = xf >= 0.10 && zf >= 1, vl = xc >= 0.12 && zc >= 1;
      if (bl && (!vl || zf >= zc)) return 'bluff';
      if (vl) return 'value';
      return 'probe';
    }
    me.observe = function (game, s, action) {
      if (kind !== 'counter' || s === seat || me.mode === 'station') return;
      var st = game.state, h = st.hand;
      if (!h || h.street === 0 || lastBettor(h) !== seat) return; // only spots where `s` faces our postflop bet/raise
      var L = En.legal(st);
      if (!L || L.toCall <= 0) return;
      var ref = Math.min(0.75, Math.max(0.05, L.toCall / Math.max(1, L.pot))), S = oppStat(s), fold = action.type === 'fold' ? 1 : 0;
      S.fo = S.fo * DEC + 1; S.f = S.f * DEC + fold; S.rf = S.rf * DEC + ref; S.vf = S.vf * DEC + ref * (1 - ref);
      if (h.street === 3) { S.co = S.co * DEC + 1; S.c = S.c * DEC + (1 - fold); S.rc = S.rc * DEC + (1 - ref); S.vc = S.vc * DEC + ref * (1 - ref); }
    };

    me.act = function (game, s) {
      var st = game.state, h = st.hand, L = En.legal(st);
      if (!me._logged || me._logged !== h.id) {
        me._logged = h.id; me.tiltLog.push({ hand: st.handNo, tilted: me.tilted });
        if (kind === 'counter') { var md = me.mode === 'station' ? 'station' : counterMode(h) || 'probe'; me.modeHands[md] = (me.modeHands[md] || 0) + 1; }
      }
      var a = h.street === 0 ? preflop(st, h, L) : postflop(st, h, L);
      if (a.type === 'fold' && L.toCall === 0) a = { type: 'check' };
      return a;
    };
    me.handEnd = function (game, s) {
      var h = game.state.hand;
      if (!me._logged || me._logged !== h.id) { me._logged = h.id; me.tiltLog.push({ hand: game.state.handNo, tilted: me.tilted }); }
      me.handsPlayed++;
      if (kind === 'counter' && me.mode === 'station' && me.handsPlayed >= SWITCH) { me.mode = 'adapt'; me.switchHand = game.state.handNo; }
      if (kind !== 'tilter') return;
      if (me.tilted) { me.tiltLeft--; if (me.tiltLeft <= 0) me.tilted = false; }
      var net = h.result.net[seat] || 0, trig;
      if (O.tiltold) trig = net <= -20 * game.state.bb;
      else {
        // the window counts pots it actually played (|net| > 1.5bb), so the base rate does not collapse at 6-max,
        // where it folds most hands preflop
        if (Math.abs(net) > 1.5 * game.state.bb) me.recent.push(net / Math.max(1, h.startStacks[seat]));
        if (me.recent.length > TILT_WIN) me.recent.shift();
        var sum = 0; me.recent.forEach(function (x) { sum += x; });
        trig = sum <= -TILT_LOSS;
        if (trig) me.recent = [];
      }
      if (trig) { if (!me.tilted) me.tiltEpisodes++; me.tilted = true; me.tiltLeft = TILT_LEN; }
    };
    me.diag = function () {
      var o = {}; for (var k in me.counts) o[kind + '.' + k] = me.counts[k];
      if (kind === 'tilter') { o['tilter.handsTilted'] = me.tiltLog.filter(function (x) { return x.tilted; }).length; o['tilter.hands'] = me.tiltLog.length; o['tilter.episodes'] = me.tiltEpisodes; }
      if (kind === 'counter') for (var m in me.modeHands) o['counter.hands.' + m] = me.modeHands[m];
      return o;
    };
    return me;
  }
  return { make: make, KINDS: KINDS };
})();
