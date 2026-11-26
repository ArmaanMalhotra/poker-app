/* Claude-vs-Elite host (research/roadmap-world-class.md M0, "optional, for fun").
   Run from the poker/ directory by sim/bench/ext/claude/run.py (not by hand):
     jsc sim/bench/ext/claude/host.js -- depth=100 seed=1 arch=machine caps=1 mc=1500 [replay=<file>] [maxdeals=N]

   The local engine deals heads-up NLHE. One seat is Elite (deterministic, det mode: iteration caps, per-hand RNG streams,
   exactly as sim/bench/dup.js det=1 caps=1), the other is an "external" bench seat whose decisions come from the Python
   driver over stdin/stdout (one JSON object per line; host -> driver lines start with "@@", anything else on stdout is noise).

   Duplicate format: two long-lived sessions (Games) A and B with the same seed. In A Elite sits in seat 0, in B in seat 1.
   Deal k is played in A then in B; the button for deal k is seat k % 2 in both and the deck depends only on (seed, k), so
   each seat gets the same cards in A and B and Elite / the external player swap cards and positions. Each session keeps
   its own Elite opponent model and its own hand summary for the external player (the external player never sees the
   other session, so it never sees the cards it will face).

   Protocol (host -> driver):
     {"t":"ready", cfg}                                   once
     {"t":"deal_begin","deal":k}                          driver answers {"cmd":"go"} or {"cmd":"stop"}
     {"t":"decide","deal":k,"game":"A"|"B", ...view}      driver answers {"cmd":"act","type":"fold|check|call|raise","to":chips}
                                                           or {"cmd":"abort"} (cap hit mid-deal: the host exits, the deal is dropped)
     {"t":"hand", ...}                                    after every hand (result, actions, ext decisions, checks)
     {"t":"deal", ...}                                    after both hands of a deal (Elite's duplicate value, AIVAT-lite)
     {"t":"end", stats}                                   on stop / abort / maxdeals / replay error
   Resume: replay=<file> holds {"deals":[{"A":[actions],"B":[actions]}, ...]} with the external seat's logged engine actions
   for already-completed deals 0..K-1. Those deals are replayed without asking the driver (Elite recomputes its own moves
   deterministically, rebuilding its opponent model and the session summaries); the host verifies that every replayed hand
   reproduces the logged action sequence (sig) and stops with an error if not. */
load('sim/bench/lib.js');
(function () {
  'use strict';
  var P = BENCH.loadAll(), A = BENCH.args, C = P.Cards, En = P.Engine;
  var DEPTH = +(A.depth || 100), SEED = +(A.seed || 1), ARCH = A.arch || 'machine', CAPS = +(A.caps || 1), MC = +(A.mc || 1500);
  var MAXDEALS = +(A.maxdeals || 0), HIST = +(A.hist || 6);
  var EB = { iterCap: true, capScale: CAPS };
  var REPLAY = A.replay ? JSON.parse(read(A.replay)).deals : [];
  var SIGS = A.replay ? (JSON.parse(read(A.replay)).sigs || []) : [];
  var stats = { protocolErrors: 0, illegalFromDriver: 0, chipErrors: 0, hands: 0, deals: 0, replayedDeals: 0, extDecisions: 0,
    extSeat: { 0: 0, 1: 0 }, extPos: { 'BTN/SB': 0, BB: 0 }, errors: [] };
  function emit(o) { print('@@' + JSON.stringify(o)); }
  function err(m) { if (stats.errors.length < 30) stats.errors.push(m); }
  function recv() {
    var l = readline();
    if (l === null || l === undefined || l === '') return { cmd: 'eof' };
    try { return JSON.parse(l); } catch (e) { stats.protocolErrors++; err('bad json from driver: ' + String(l).slice(0, 80)); return { cmd: 'bad' }; }
  }
  var BB = 50;
  function bb(x) { return Math.round(x / BB * 100) / 100; }
  function cs(c) { return C.cardStr(c); }

  /* ------------------------------------------------------------- the external seat */
  function sessionOf(name) { return { name: name, hist: [], net: 0, hands: 0 }; }
  var cur = null; // { deal, game, sess, replay: [actions] | null, rp: index, decisions: [] }
  function extFactory(P, seat, g) {
    return {
      act: function (g, seat) {
        var st = g.state, h = st.hand, L = En.legal(st);
        stats.extDecisions++;
        var action;
        if (cur.replay) {
          action = cur.replay[cur.rp++];
          if (!action) { err('replay ran out of actions deal ' + cur.deal + cur.game); throw new Error('REPLAY_MISMATCH'); }
        } else {
          emit(view(g, seat, L));
          var r = recv();
          if (r.cmd === 'abort' || r.cmd === 'eof') throw new Error('ABORT');
          if (r.cmd !== 'act') { stats.protocolErrors++; err('expected act, got ' + JSON.stringify(r).slice(0, 80)); r = { type: 'fold' }; }
          action = { type: r.type };
          if (r.type === 'raise') action.to = Math.round(+r.to);
          if (!legalCheck(action, L)) {
            stats.illegalFromDriver++; err('illegal from driver ' + JSON.stringify(r) + ' legal ' + JSON.stringify(L));
            action = { type: L.canCheck ? 'check' : 'fold' };
          }
        }
        cur.decisions.push(action);
        return action;
      }
    };
  }
  function legalCheck(a, L) {
    if (a.type === 'fold') return L.toCall > 0;
    if (a.type === 'check') return L.canCheck;
    if (a.type === 'call') return L.toCall > 0;
    if (a.type === 'raise') return L.canRaise && isFinite(a.to) && a.to >= L.minTo && a.to <= L.maxTo;
    return false;
  }
  var STREETS = ['preflop', 'flop', 'turn', 'river'];
  /* everything a human in that seat sees: own cards, board, positions, stacks, pot, legal options, this hand's actions,
     a short summary of this session's previous hands (never the other session, never Elite's cards unless shown down) */
  function view(g, seat, L) {
    var st = g.state, h = st.hand, opp = 1 - seat;
    return {
      t: 'decide', deal: cur.deal, game: cur.game, handNo: cur.sess.hands + 1,
      bb: BB, depthBB: DEPTH,
      street: STREETS[h.street], hole: h.holes[seat].map(cs), board: h.board.map(cs),
      position: En.positionInfo(st, seat).name, oppPosition: En.positionInfo(st, opp).name,
      startStackBB: bb(h.startStacks[seat]), oppStartStackBB: bb(h.startStacks[opp]),
      stackBB: bb(st.seats[seat].stack), oppStackBB: bb(st.seats[opp].stack),
      potBB: bb(L.pot), myBetBB: bb(L.myBet), oppBetBB: bb(h.p[opp].bet), toCallBB: bb(L.toCall),
      legal: {
        fold: L.toCall > 0, check: L.canCheck, call: L.toCall > 0 ? bb(L.toCall) : null,
        bet: L.canRaise && L.isBet ? { min: bb(L.minTo), max: bb(L.maxTo) } : null,
        raise: L.canRaise && !L.isBet ? { min: bb(L.minTo), max: bb(L.maxTo) } : null,
        allinBB: bb(L.maxTo)
      },
      chips: { minTo: L.minTo, maxTo: L.maxTo, toCall: L.toCall, canRaise: L.canRaise, isBet: L.isBet, canCheck: L.canCheck },
      history: actionLines(h, seat),
      session: { handsPlayed: cur.sess.hands, netBB: Math.round(cur.sess.net * 100) / 100, recent: cur.sess.hist.slice(-HIST) }
    };
  }
  function who(s, seat) { return s === seat ? 'You' : 'Opp'; }
  function actionLines(h, seat) {
    var out = [], street = -1, line = null;
    h.actions.forEach(function (a) {
      if (a.type === 'deal') { street = a.street; line = { street: STREETS[a.street], board: a.board.map(cs), acts: [] }; out.push(line); return; }
      if (a.seat < 0 || a.type === 'return' || a.type === 'ante') return;
      if (!line) { line = { street: 'preflop', board: [], acts: [] }; out.push(line); }
      var w = who(a.seat, seat), t;
      if (a.type === 'sb') t = w + ' post SB ' + bb(a.add);
      else if (a.type === 'bb') t = w + ' post BB ' + bb(a.add);
      else if (a.type === 'fold') t = w + ' fold';
      else if (a.type === 'check') t = w + ' check';
      else if (a.type === 'call') t = w + ' call ' + bb(a.add) + (a.allIn ? ' (all-in)' : '');
      else if (a.type === 'bet') t = w + ' bet ' + bb(a.to) + (a.allIn ? ' (all-in)' : '');
      else if (a.type === 'raise') t = w + ' raise to ' + bb(a.to) + (a.allIn ? ' (all-in)' : '');
      else t = w + ' ' + a.type;
      line.acts.push(t);
    });
    return out;
  }
  function summary(h, seat, sess) {
    var net = h.result.net[seat] / BB, opp = 1 - seat;
    var lines = actionLines(h, seat).map(function (l) { return l.street + (l.board.length ? ' [' + l.board.join(' ') + ']' : '') + ': ' + l.acts.join(', '); });
    var shown = !h.result.uncontested && h.result.shown && h.result.shown.indexOf(opp) >= 0;
    return { hand: sess.hands, pos: (h.btn === seat || h.sbSeat === seat) ? 'BTN/SB' : 'BB', hole: h.holes[seat].map(cs), board: h.board.map(cs),
      line: lines.join(' | '), showdown: shown ? { oppHole: h.holes[opp].map(cs) } : null, netBB: Math.round(net * 100) / 100 };
  }
  function sigOf(h) { return h.actions.filter(function (a) { return a.seat >= 0 && a.type !== 'sb' && a.type !== 'bb'; }).map(function (a) { return a.seat + ({ fold: 'f', check: 'k', call: 'c', bet: 'b', raise: 'r', 'return': 'u', ante: 'a' }[a.type] || a.type) + (a.type === 'raise' || a.type === 'bet' ? a.to : ''); }).join(','); }

  /* ------------------------------------------------------------- sessions */
  var gseed = BENCH.mix(SEED, 1);
  var elitePol = { tier: 'elite', arch: ARCH }, extPol = { factory: extFactory, name: 'ext' };
  var games = {
    A: { g: BENCH.makeGame({ seats: [elitePol, extPol], seed: gseed, depth: DEPTH, scale: 1, eliteBench: EB, reseed: true }), eSeat: 0, sess: sessionOf('A') },
    B: { g: BENCH.makeGame({ seats: [extPol, elitePol], seed: gseed, depth: DEPTH, scale: 1, eliteBench: EB, reseed: true }), eSeat: 1, sess: sessionOf('B') }
  };
  emit({ t: 'ready', depth: DEPTH, seed: SEED, arch: ARCH, caps: CAPS, mc: MC, replayDeals: REPLAY.length, bb: BB });

  function playOne(k, name, replay) {
    var G = games[name], g = G.g, eS = G.eSeat, xS = 1 - eS;
    var dealSeed = BENCH.mix(gseed, k + 1);
    BENCH.prepHand(g, k % 2, DEPTH, dealSeed);
    cur = { deal: k, game: name, sess: G.sess, replay: replay, rp: 0, decisions: [] };
    var h = BENCH.playHand(g, null);
    stats.hands++;
    // chip checks: nets sum to zero, stacks conserved, nets match stacks
    var st = g.state, tot = st.seats[0].stack + st.seats[1].stack, nsum = h.result.net[0] + h.result.net[1];
    if (nsum !== 0 || tot !== 2 * DEPTH * BB || st.seats[0].stack - h.startStacks[0] !== h.result.net[0]) { stats.chipErrors++; err('chips deal ' + k + name + ' net ' + h.result.net + ' tot ' + tot); }
    if (replay && cur.rp !== replay.length) { err('replay left ' + (replay.length - cur.rp) + ' actions deal ' + k + name); throw new Error('REPLAY_MISMATCH'); }
    var sig = sigOf(h);
    if (replay && SIGS[k] && SIGS[k][name] && SIGS[k][name] !== sig) { err('replay diverged deal ' + k + name + ': ' + sig + ' vs logged ' + SIGS[k][name]); throw new Error('REPLAY_MISMATCH'); }
    var c = BENCH.aivatCorrections(h, MC, new P.RNG(BENCH.mix(dealSeed, 0xa17a7) || 3));
    var pos = h.btn === xS || h.sbSeat === xS ? 'BTN/SB' : 'BB';
    stats.extSeat[xS]++; stats.extPos[pos]++;
    var sm = summary(h, xS, G.sess);
    G.sess.hist.push(sm); if (G.sess.hist.length > 50) G.sess.hist.shift();
    G.sess.hands++; G.sess.net += h.result.net[xS] / BB;
    var rec = { t: 'hand', deal: k, game: name, replayed: !!replay, eliteSeat: eS, extSeat: xS, extPos: pos, btn: h.btn,
      holes: h.holes.map(function (x) { return x.map(cs); }), board: h.board.map(cs),
      eliteNetBB: h.result.net[eS] / BB, eliteAivatBB: (h.result.net[eS] + c.all[eS]) / BB, eliteAllinBB: (h.result.net[eS] + c.allin[eS]) / BB,
      showdown: !h.result.uncontested, sig: sig, ext: cur.decisions, summary: sm.line };
    emit(rec);
    return rec;
  }

  var k = 0, why = 'maxdeals';
  try {
    for (; ; k++) {
      if (MAXDEALS && k >= MAXDEALS) { why = 'maxdeals'; break; }
      var rp = k < REPLAY.length ? REPLAY[k] : null;
      if (!rp) {
        emit({ t: 'deal_begin', deal: k });
        var r = recv();
        if (r.cmd !== 'go') { why = r.cmd === 'stop' ? 'stop' : r.cmd; break; }
      }
      var ra = playOne(k, 'A', rp ? rp.A : null), rb = playOne(k, 'B', rp ? rp.B : null);
      stats.deals++; if (rp) stats.replayedDeals++;
      emit({ t: 'deal', deal: k, replayed: !!rp, eliteNetA: ra.eliteNetBB, eliteNetB: rb.eliteNetBB,
        dupBB: (ra.eliteNetBB + rb.eliteNetBB) / 2, dupAivatBB: (ra.eliteAivatBB + rb.eliteAivatBB) / 2, dupAllinBB: (ra.eliteAllinBB + rb.eliteAllinBB) / 2 });
    }
  } catch (e) {
    var m = String(e && e.message || e);
    if (m === 'ABORT') why = 'abort';
    else if (m === 'REPLAY_MISMATCH') why = 'replay_mismatch';
    else { why = 'error'; err(m + ' ' + (e && e.stack ? String(e.stack).slice(0, 400) : '')); }
  }
  stats.why = why; stats.nextDeal = k;
  emit({ t: 'end', stats: stats });
})();
