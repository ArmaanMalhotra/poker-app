/* Ring-game host for sim/play/play.py (6max20 and other n-max formats). Run by play.py with the working directory =
   the code root:
     jsc <this file> -- n=6 depth=20 seed=1 caps=1 pseat=5 [opps=elite | tier,tier,...]

   Table: BENCH.makeGame exactly as sim/bench/dup.js builds it (blinds 25/50, stacks reset to `depth` bb before every
   hand, det mode: Elite solves stop at the fixed iteration caps, per-hand RNG streams keyed by (deal seed, seat,
   decision ordinal)). The player sits at seat `pseat` as a bench-driven seat (an Intermediate 'tag' placeholder that
   never decides; every player action goes through game.apply(), so the bots see it exactly like any action). Default
   opponents: every other seat an Elite bot, archetypes drawn the way the app builds an all-Elite table
   (Archetypes.buildTable('elite', ...)).

   Information rule: the engine deals every card (as in the dup.js benchmarks); a bot only ever reads game.seatView /
   eliteView, which hide the deck and every other seat's hole cards. This host's replies separate what the player may
   see (`pub`: own cards, board, public actions, cards tabled at a showdown) from the rest (`hid`: every hole card,
   the bots' decision details), which play.py stores apart.

   Requests (one JSON line) -> one JSON line:
     {cmd:'init'}                                -> {ok, seats:[{seat, tier, arch, name}], pseat, depth}
     {cmd:'start', hand, btn, seed}              -> {ok, pub, hid}   (bots play up to the player's turn or the end)
     {cmd:'act', action:{type, to}}              -> {ok, pub, hid}   (to = chips, street total; illegal -> ok:false)
     {cmd:'snapshot'}                            -> {ok, snap}
     {cmd:'quit'} */
load('sim/bench/lib.js');
(function () {
  'use strict';
  var P = BENCH.loadAll(), A = BENCH.args, C = P.Cards, En = P.Engine;
  var N = +(A.n || 6), DEPTH = +(A.depth || 20), SEED = +(A.seed || 1), CAPS = +(A.caps || 1), PS = A.pseat === undefined ? N - 1 : +A.pseat;
  var EB = { iterCap: true, capScale: CAPS };
  /* day=1 (format day6): the app's own cash day. A real P.Game with the player in the human seat, chips carry over, no
     rebuys, the day ends when the player busts or has every chip; whole-range hand lists as on a desktop browser. */
  var DAY = A.day === '1', dayNo = 1; if (DAY) P.Elite.CONFIG.v3cHands = 'fast';
  var ST = ['preflop', 'flop', 'turn', 'river'];
  var g = null, decs = [], hno = 0;

  function cs(c) { return C.cardStr(c); }
  function mkDay(seed) {
    var gm = new P.Game({ mode: 'elite', format: 'day', seed: seed >>> 0 || 1, humanSeat: PS, humanName: 'You', numPlayers: N, startStack: DEPTH * 50, stack: DEPTH * 50, sb: 25, bb: 50, ante: 0, eliteBench: EB });
    gm.__benchRs = { on: true }; return gm;
  }
  function mkGame() {
    if (DAY) return mkDay(BENCH.mix(SEED, 1));
    var botSeats = []; for (var s = 0; s < N; s++) if (s !== PS) botSeats.push(s);
    var tiers = A.opps && A.opps !== 'elite' ? A.opps.split(',') : null, pols = [], k = 0;
    var archs = !tiers ? P.Archetypes.buildTable('elite', SEED, botSeats).map(function (b) { return b.arch; }) : null;
    for (s = 0; s < N; s++) {
      if (s === PS) pols.push({ name: 'player', factory: function () { return { act: function () { throw new Error('the player seat never decides'); } }; } });
      else { pols.push(tiers ? { tier: tiers[k % tiers.length] } : { tier: 'elite', arch: archs[k] }); k++; }
    }
    var gm = BENCH.makeGame({ seats: pols, seed: BENCH.mix(SEED, 1), depth: DEPTH, scale: 1, eliteBench: EB, reseed: true });
    return gm;
  }
  function decisionSeed(R, seat) { R.n[seat] = (R.n[seat] || 0) + 1; return BENCH.mix(BENCH.mix(R.base, 0x5ea7 + seat), R.n[seat]) || 7; }
  function bb(x) { return Math.round(x / g.state.bb * 100) / 100; }

  function runBots() {
    var h = g.state.hand, guard = 0;
    while (!h.done && g.toAct() !== PS && guard++ < 400) {
      var seat = g.toAct(), RS = g.__benchRs, bot = g.bots[seat];
      g.aiRng = new P.RNG(decisionSeed(RS, seat));
      var t0 = Date.now(), d, L = En.legal(g.state), nAct = h.actions.length;
      try { d = g.decideBot(); } finally { g.aiRng = RS.misc; }
      var ms = Date.now() - t0, m = d.meta || {}, notes = m.notes || [], it = /solved (\d+) it/.exec(notes.join('; '));
      var path = m.path || null;
      if (path === 'pre:fallback:other' && /(^|; )chart /.test(notes.join('; '))) path = 'pre:chart';
      decs.push({ seat: seat, tier: bot.tier, arch: bot.arch, street: h.street, at: nAct, type: d.action.type, to: d.action.to === undefined ? null : d.action.to,
        toCallBB: bb(L.toCall), potBB: bb(L.pot), path: path, ms: ms, iters: it ? +it[1] : null, probs: m.probs || null, notes: notes, solver: m.solver || null, cls: m.cls || null });
      g.apply(d.action);
    }
  }
  function legalView(L) {
    return { fold: L.toCall > 0, check: L.canCheck, call: L.toCall > 0 ? bb(L.toCall) : null, canRaise: L.canRaise, isBet: L.isBet,
      minTo: bb(L.minTo), maxTo: bb(L.maxTo), toCall: bb(L.toCall), myBet: bb(L.myBet) };
  }
  function pubView() {
    var st = g.state, h = st.hand, res = h.done ? h.result : null, shown = {};
    if (res && !res.uncontested) res.shown.forEach(function (s) { shown[s] = 1; });
    var seats = [];
    for (var s = 0; s < N; s++) {
      if (!h.p[s].inHand) continue; // (busted earlier in the day)
      seats.push({ seat: s, you: s === PS, name: s === PS ? 'You' : g.bots[s].name, arch: s === PS ? null : g.bots[s].arch, tier: s === PS ? null : g.bots[s].tier,
        pos: En.positionInfo(st, s).name, startBB: bb(h.startStacks[s]), stackBB: bb(st.seats[s].stack), betBB: bb(h.p[s].bet),
        folded: !!h.p[s].folded, allIn: !!h.p[s].allIn, shown: shown[s] && s !== PS ? h.holes[s].map(cs) : null });
    }
    var acts = [];
    h.actions.forEach(function (a) {
      if (a.type === 'deal') { acts.push({ deal: a.street, board: a.board.map(cs) }); return; }
      if (a.seat < 0 || a.type === 'ante' || a.type === 'return') return;
      acts.push({ seat: a.seat, street: a.street, type: a.type, toBB: bb(a.to), addBB: bb(a.add), allIn: !!a.allIn });
    });
    var v = { hand: hno, n: N, pseat: PS, btn: h.btn, sb: h.sbSeat, bbSeat: h.bbSeat, street: ST[h.street] || 'river', board: h.board.map(cs),
      hole: h.holes[PS].map(cs), potBB: bb(En.potTotal(h)), seats: seats, actions: acts, done: !!h.done, toAct: h.done ? -1 : h.toAct };
    if (!h.done && h.toAct === PS) v.legal = legalView(En.legal(st));
    if (h.done) {
      v.net = res.net.map(bb); v.uncontested = !!res.uncontested;
      v.winners = res.winners.map(function (w) { return { seat: w.seat, amountBB: bb(w.amount), hand: res.scores && res.scores[w.seat] !== undefined ? P.Eval.describe(res.scores[w.seat]) : null }; });
      if (DAY) {
        var liv = g.liveCount(), out = !!st.seats[PS].busted, my = st.seats[PS].stack, ahead = 0;
        for (s = 0; s < N; s++) if (s !== PS && !st.seats[s].busted && st.seats[s].stack > my) ahead++;
        v.day = { no: dayNo, over: out ? 'busted' : liv < 2 ? 'won' : null, place: out ? liv + 1 : ahead + 1, left: liv, stackBB: bb(my), handNo: st.handNo };
      }
    }
    if (DAY) v.dayNo = dayNo;
    return v;
  }
  function hidView() {
    var h = g.state.hand, o = { decs: decs };
    if (h.done) o.holes = h.holes.map(function (x) { return (x || []).map(cs); });
    return o;
  }
  function reply() { var r = { ok: true, pub: pubView(), hid: hidView() }; if (g.state.hand.done) g.dayLog.length = 0; return r; }

  function handle(req) {
    if (req.cmd === 'init') {
      g = mkGame();
      var seats = []; for (var s = 0; s < N; s++) seats.push(s === PS ? { seat: s, you: true } : { seat: s, tier: g.bots[s].tier, arch: g.bots[s].arch, name: g.bots[s].name });
      return { ok: true, seats: seats, pseat: PS, depth: DEPTH, n: N };
    }
    if (!g) throw new Error('not initialised');
    if (req.cmd === 'snapshot') return { ok: true, snap: JSON.parse(JSON.stringify(g.toJSON())) };
    if (req.cmd === 'start') {
      if (g.state.hand && !g.state.hand.done) throw new Error('previous hand not finished');
      var btn = +req.btn; if (!(btn >= 0 && btn < N)) throw new Error('btn ' + req.btn);
      if (DAY) {
        if (req.newday) { g = mkDay(req.newday); dayNo++; }
        g.state.rng = req.seed >>> 0 || 1; BENCH.seedHand(g, BENCH.mix(req.seed >>> 0, 0x5eed1));
      } else BENCH.prepHand(g, btn, DEPTH, req.seed >>> 0 || 1);
      if (!g.startHand()) throw new Error('startHand failed');
      if (!DAY && g.state.hand.btn !== btn) throw new Error('button mapping');
      hno = req.hand; decs = [];
      runBots();
      return reply();
    }
    if (req.cmd === 'act') {
      var h = g.state.hand;
      if (!h || h.done) throw new Error('no hand in progress');
      if (g.toAct() !== PS) throw new Error('not the player to act');
      var L = En.legal(g.state), a = req.action || {}, t = a.type, act;
      if (t === 'fold') { if (!(L.toCall > 0)) throw new Error('fold when check is free'); act = { type: 'fold' }; }
      else if (t === 'check') { if (!L.canCheck) throw new Error('check is not legal (to call ' + bb(L.toCall) + ' bb)'); act = { type: 'check' }; }
      else if (t === 'call') { if (!(L.toCall > 0)) throw new Error('nothing to call'); act = { type: 'call' }; }
      else if (t === 'raise') {
        var to = Math.round(+a.to);
        if (!L.canRaise) throw new Error('no raise possible');
        if (!(to >= L.minTo && to <= L.maxTo)) throw new Error('raise to ' + bb(to) + ' bb outside [' + bb(L.minTo) + ', ' + bb(L.maxTo) + ']');
        act = { type: 'raise', to: to };
      } else throw new Error('bad action ' + JSON.stringify(a));
      var RS = g.__benchRs; decisionSeed(RS, PS); // same stream bookkeeping as BENCH.playHand for a bench seat
      g.aiRng = RS.misc;
      var nA = h.actions.length;
      g.apply(act);
      if (h.actions.length === nA) throw new Error('engine rejected the action');
      decs = []; // replies carry the bot decisions made since the last request
      runBots();
      return reply();
    }
    if (req.cmd === 'quit') return { ok: true, bye: true };
    throw new Error('unknown cmd ' + req.cmd);
  }
  while (true) {
    var line = readline();
    if (line === null || line === undefined || line === '') break;
    if (!line.trim()) continue;
    var req = null, res;
    try { req = JSON.parse(line); } catch (e) { req = null; }
    if (!req) res = { ok: false, error: 'bad JSON' };
    else { try { res = handle(req); } catch (e) { res = { ok: false, error: String(e && e.message || e) }; } }
    print(JSON.stringify(res));
    if (req && req.cmd === 'quit') break;
  }
})();
