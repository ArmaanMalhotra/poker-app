/* Slumbot bridge: one long-running jsc process holding ONE Elite bot, driven line by line over stdin/stdout.
   Run from the poker/ directory:
     jsc sim/bench/ext/bridge.js -- [arch=machine] [caps=1] [det=1] [seed=1]
   (slumbot.py starts it; nothing here touches the network.)

   The bridge mirrors every Slumbot hand into the app's own engine (P.Game, heads-up, blinds 50/100, 20,000 chips =
   200bb, the same units as Slumbot so no chip ever needs rounding). Elite sits at seat 0; seat 1 is Slumbot, a
   placeholder Intermediate bot that the bridge never asks to decide (every seat-1 action comes from Slumbot's action
   string). Elite therefore sees exactly a normal seat view: its own hole cards, the board as it is dealt and Slumbot's
   actions as they happen, through g.apply(), so its range tracking, HUD stats and its own opponent model (which persists
   across hands, like a human's reads) all update normally.

   Information rule (hard): the engine's deck holds only cards Slumbot has already revealed to the client. Board cards
   are written into the deck slots just before the engine deals them; Slumbot's seat holds two placeholder cards (never
   visible to Elite: seatView hides other seats' cards and Elite never reads the deck) until a showdown, when the real
   cards shown by Slumbot are put in before the final action is applied (and only then: on a fold the bridge ignores
   them even if sent). Nothing about future cards exists in the process before Slumbot reveals it.

   Sync model: Slumbot's action string is authoritative. Every request carries the full current action string; the bridge
   applies the tokens it has not applied yet. Elite's own decision is NOT applied when it is made: it is sent to
   Slumbot as `incr`, and applied when it comes back inside the next action string (so the board for a street Elite's
   call closes is known by then).

   Requests (one JSON object per line) -> one JSON reply per line:
     {cmd:'init', restore?: snapshot}                         -> {ok, arch, hands}
     {cmd:'act', hand, seed, client_pos, hole, board, action} -> {ok, incr, dec: {type, to, eliteTo, map, path, ms, iters}}
     {cmd:'end', hand, seed, client_pos, hole, board, action, shown?: [c1, c2], winnings}
                                                             -> {ok, net, match, showdown, enginePot}
     {cmd:'snapshot'}                                         -> {ok, snap}   (Game.toJSON(): opponent model, HUD, psyche)
     {cmd:'quit'}
   Errors: {ok:false, error}. The current hand is then dropped (the client abandons it too).

   Size mapping (Elite -> Slumbot): Elite's raise target is rounded to a whole chip and clamped to Slumbot's legal
   [minTo, maxTo] (min-raise = max(last bet increment, BB), all-in always allowed); a fold when a check is free becomes
   a check; a raise when no raise is possible becomes a call. Each such event is reported in dec.map. */
load('sim/bench/lib.js');
load('sim/bench/ext/slumbot_proto.js');
(function () {
  'use strict';
  var P = BENCH.loadAll(), A = BENCH.args, S = SLUMBOT, C = P.Cards, En = P.Engine;
  var ARCH = A.arch || 'machine', CAPS = +(A.caps || 1), DET = A.det !== '0', SEED = +(A.seed || 1);
  var EB = DET ? { iterCap: true, capScale: CAPS } : null;
  var E = 0, V = 1; // engine seats: Elite, Slumbot
  var g = null, cur = null; // cur = { id, cp, applied, holeE, done }

  function out(o) { print(JSON.stringify(o)); }
  function mkGame(restore) {
    var opts = { mode: 'sim', seed: SEED >>> 0, humanSeat: -1, tiers: ['elite', 'intermediate'], archs: [ARCH, 'tag'], trialScale: 1,
      sb: S.SB, bb: S.BB, startStack: S.STACK, eliteBench: EB };
    if (restore) { opts.restore = restore; opts.mode = restore.mode; opts.seed = restore.seed; }
    var gm = new P.Game(opts);
    if (gm.bots[E].tier !== 'elite' || gm.bots[V].tier === 'elite') throw new Error('seat set-up');
    gm.__benchRs = { on: true };
    return gm;
  }
  function pc(s) { var c = C.parseCard(s); if (!(c >= 0 && c < 52) || C.cardStr(c) !== s[0].toUpperCase() + s[1].toLowerCase()) throw new Error('bad card ' + s); return c; }
  function seatOf(pos) { return pos === cur.cp ? E : V; }

  /* ---- hand start: button, stacks, per-hand RNG streams, Elite's real hole cards, placeholder cards for Slumbot */
  function startHand(req) {
    var cp = req.client_pos; if (cp !== 0 && cp !== 1) throw new Error('client_pos ' + cp);
    // HU engine: button = SB. prepHand(g, btn) makes `btn` the button; client_pos 1 = client is SB.
    var btn = cp === 1 ? E : V, hs = req.seed >>> 0 || 1;
    BENCH.prepHand(g, btn, S.STACK / S.BB, hs);
    if (!g.startHand()) throw new Error('startHand failed');
    var h = g.state.hand;
    if (h.btn !== btn || h.sbSeat !== btn) throw new Error('button mapping');
    var hole = req.hole.map(pc);
    cur = { id: req.hand, cp: cp, applied: 0, hole: hole, done: false, ph: null, sent: {}, replay: !!req.replay }; // replay: tests feed whole lines
    h.holes[E] = hole.slice();
    cur.ph = []; setPlaceholders(h, req.board || []);
    // deck: only Elite's cards are real; the rest are re-written as Slumbot reveals them (seat 1's placeholders and
    // the unrevealed board slots are not real cards, and Elite never reads h.deck)
    syncDeck(h, req.board || []);
  }
  function setPlaceholders(h, board) {
    var used = {}; cur.hole.forEach(function (c) { used[c] = 1; }); board.forEach(function (s) { used[pc(s)] = 1; });
    var ph = h.holes[V] || [];
    if (ph.length === 2 && !used[ph[0]] && !used[ph[1]] && ph[0] !== ph[1] && cur.ph.length) return;
    var p = []; for (var c = 51; c >= 0 && p.length < 2; c--) if (!used[c]) p.push(c);
    h.holes[V] = p; cur.ph = p;
  }
  var SLOT = [5, 6, 7, 9, 11]; // HU deck layout after 4 hole cards: burn, flop x3, burn, turn, burn, river
  function syncDeck(h, board) {
    var seen = {}; cur.hole.forEach(function (c) { seen[c] = 1; });
    for (var i = 0; i < board.length; i++) {
      var c = pc(board[i]);
      if (seen[c]) throw new Error('duplicate card ' + board[i]);
      seen[c] = 1;
      if (i < h.board.length) { if (h.board[i] !== c) throw new Error('board mismatch at ' + i + ': engine ' + C.cardStr(h.board[i]) + ' slumbot ' + board[i]); }
      else h.deck[SLOT[i]] = c;
    }
  }

  /* ---- apply Slumbot's action string tokens not yet applied */
  function engineAction(tok) {
    if (tok.t === 'k') return { type: 'check' };
    if (tok.t === 'c') return { type: 'call' };
    if (tok.t === 'f') return { type: 'fold' };
    return { type: 'raise', to: tok.to };
  }
  function syncActions(req, final) {
    var p = S.parse(req.action || '');
    if (p.error) throw new Error('parse "' + req.action + '": ' + p.error);
    var h = g.state.hand, board = req.board || [];
    var need = p.over && !p.fold ? 5 : S.boardLen(p.st); // Slumbot shows the board up to the street reached (all 5 at a showdown)
    if (board.length !== need) throw new Error('board has ' + board.length + ' cards, expected ' + need + ' for action ' + req.action);
    setPlaceholders(h, board);
    syncDeck(h, board);
    if (final && !p.fold) { // showdown: Slumbot's shown cards go in before the final action (public at showdown)
      if (!req.shown || req.shown.length !== 2) throw new Error('showdown without shown cards');
      var sh = req.shown.map(pc);
      if (sh[0] === sh[1] || cur.hole.indexOf(sh[0]) >= 0 || cur.hole.indexOf(sh[1]) >= 0) throw new Error('shown cards collide');
      board.forEach(function (s) { if (sh.indexOf(pc(s)) >= 0) throw new Error('shown cards collide with board'); });
      h.holes[V] = sh;
    }
    for (var k = cur.applied; k < p.tokens.length; k++) {
      var tok = p.tokens[k], seat = seatOf(tok.pos);
      if (h.done) throw new Error('engine hand over before token ' + k);
      if (g.toAct() !== seat) throw new Error('turn mismatch at token ' + k + ' (' + tok.t + '): engine ' + g.toAct() + ' slumbot seat ' + seat);
      if (h.street !== tok.st) throw new Error('street mismatch at token ' + k + ': engine ' + h.street + ' slumbot ' + tok.st);
      var L = En.legal(g.state);
      if (tok.t === 'k' && !L.canCheck) throw new Error('check not legal in engine');
      if (tok.t === 'f' && L.canCheck) throw new Error('fold when check is free');
      if (tok.t === 'b' && (!L.canRaise || tok.to < L.minTo || tok.to > L.maxTo)) throw new Error('raise to ' + tok.to + ' outside engine [' + L.minTo + ',' + L.maxTo + '] canRaise=' + L.canRaise);
      var nAct = h.actions.length;
      g.apply(engineAction(tok));
      var rec = null; for (var q = nAct; q < h.actions.length; q++) if (h.actions[q].seat === seat && h.actions[q].type !== 'return') { rec = h.actions[q]; break; }
      if (!rec) throw new Error('no engine record for token ' + k);
      var tmap = { k: 'check', c: 'call', f: 'fold', b: rec.type === 'bet' ? 'bet' : 'raise' };
      if (rec.type !== tmap[tok.t]) throw new Error('engine applied ' + rec.type + ' for ' + tok.t);
      if (rec.add !== tok.add) throw new Error('chips mismatch at token ' + k + ': engine +' + rec.add + ' slumbot +' + tok.add);
      if (seat === E) { // Elite's own action as echoed by Slumbot must be what the bridge sent
        var sent = cur.sent && cur.sent[k];
        var echo = tok.t === 'b' ? 'b' + tok.to : tok.t;
        if (sent === undefined) { if (!cur.replay) throw new Error('Elite token ' + k + ' (' + echo + ') was never sent'); }
        else if (sent !== echo) throw new Error('Slumbot echoed ' + echo + ' for Elite token ' + k + ', sent ' + sent);
      }
    }
    cur.applied = p.tokens.length;
    if (!h.done) { // the board the engine has dealt must be what Slumbot has shown
      if (h.board.length !== S.boardLen(p.st)) throw new Error('engine board ' + h.board.length + ' vs slumbot street ' + p.st);
    }
    return p;
  }

  /* ---- Elite decides; map to Slumbot's incr */
  var R = null;
  function decSeed(seat) { R.n[seat] = (R.n[seat] || 0) + 1; return BENCH.mix(BENCH.mix(R.base, 0x5ea7 + seat), R.n[seat]) || 7; }
  function decide(p) {
    var h = g.state.hand, L = En.legal(g.state), SL = S.legal(p);
    if (L.toCall !== SL.toCall) throw new Error('toCall engine ' + L.toCall + ' slumbot ' + SL.toCall);
    R = g.__benchRs;
    g.aiRng = new P.RNG(decSeed(E));
    var t0 = Date.now(), d;
    try { d = g.decideBot(); } finally { g.aiRng = R.misc; }
    var ms = Date.now() - t0, a = d.action, map = null, incr, to = null;
    var type = a.type;
    if (type === 'fold' && L.canCheck) { type = 'check'; map = 'fold->check'; }
    if (type === 'check' && !L.canCheck) { type = 'call'; map = 'check->call'; }
    if (type === 'call' && L.toCall === 0) { type = 'check'; map = 'call->check'; }
    if (type === 'raise' && !(L.canRaise && SL.canRaise)) { type = L.toCall > 0 ? 'call' : 'check'; map = 'raise->' + type; }
    if (type === 'raise') {
      to = Math.round(a.to || L.minTo);
      var lo = Math.max(L.minTo, SL.minTo), hi = Math.min(L.maxTo, SL.maxTo);
      if (L.minTo !== SL.minTo || L.maxTo !== SL.maxTo) map = (map ? map + ',' : '') + 'bounds-differ';
      if (to < lo) { to = lo; map = (map ? map + ',' : '') + 'clamp-min'; }
      if (to > hi) { to = hi; map = (map ? map + ',' : '') + 'clamp-max'; }
      if (to !== a.to && !map) map = 'round';
      incr = 'b' + to;
    } else incr = type === 'fold' ? 'f' : type === 'check' ? 'k' : 'c';
    var m = d.meta || {}, notes = (m.notes || []).join('; '), it = /solved (\d+) it/.exec(notes);
    var path = m.path || null;
    // elite.js tags its preflop chart path only when P.EliteDiag is installed; otherwise the label reads
    // 'pre:fallback:other' although the chart decided (its notes say 'chart Nbb'). Relabel from the notes.
    if (path === 'pre:fallback:other' && /(^|; )chart /.test(notes)) path = 'pre:chart';
    return { incr: incr, dec: { type: type, to: to, eliteType: a.type, eliteTo: a.to === undefined ? null : a.to, map: map, path: path, ms: ms, iters: it ? +it[1] : null, street: h.street, think: d.think, notes: notes.slice(0, 160) } };
  }

  function handle(req) {
    if (req.cmd === 'init') {
      g = mkGame(req.restore || null); cur = null;
      return { ok: true, arch: g.bots[E].arch, hands: g.state.handNo, caps: CAPS, det: DET };
    }
    if (!g) throw new Error('not initialised');
    if (req.cmd === 'snapshot') {
      if (cur && !cur.done) throw new Error('snapshot mid-hand');
      return { ok: true, snap: JSON.parse(JSON.stringify(g.toJSON())) };
    }
    if (req.cmd === 'act' || req.cmd === 'end') {
      if (!cur || cur.id !== req.hand) startHand(req);
      else if (cur.done) throw new Error('hand ' + req.hand + ' already finished');
      if (req.cmd === 'act') {
        var p = syncActions(req, false);
        if (p.over || g.state.hand.done) throw new Error('act on a finished hand');
        if (g.toAct() !== E || seatOf(p.pos) !== E) throw new Error('not Elite to act (engine ' + g.toAct() + ', slumbot pos ' + p.pos + ')');
        var r = decide(p); r.ok = true;
        (cur.sent || (cur.sent = {}))[p.tokens.length] = r.incr;
        return r;
      }
      var showdown = !S.parse(req.action || '').fold;
      if (!showdown) delete req.shown; // never used on a fold
      var pe = syncActions(req, true), h = g.state.hand;
      if (!pe.over) throw new Error('end on an unfinished action string');
      if (!h.done) throw new Error('engine hand not finished');
      cur.done = true;
      var net = h.result.net[E];
      var pot = 0; h.result.pots.forEach(function (x) { pot += x.amount; });
      var slNet = pe.fold ? (pe.folder === cur.cp ? -pe.contrib[cur.cp] : pe.contrib[1 - cur.cp]) : null;
      g.dayLog.length = 0;
      return { ok: true, net: net, match: req.winnings === undefined ? null : net === req.winnings, showdown: showdown, enginePot: pot, contrib: pe.contrib, parseNet: slNet,
        board: h.board.map(C.cardStr) };
    }
    if (req.cmd === 'quit') return { ok: true, bye: true };
    throw new Error('unknown cmd ' + req.cmd);
  }

  function safe(req) {
    try { return handle(req); }
    catch (e) { if (cur) cur.done = true; return { ok: false, error: String(e && e.message || e), stack: e && e.stack ? String(e.stack).split('\n').slice(0, 4).join(' | ') : null }; }
  }
  if (globalThis.__BRIDGE_LIB) { globalThis.BRIDGE = { handle: safe, game: function () { return g; }, cur: function () { return cur; } }; return; } // test_proto.js
  var line;
  while (true) {
    line = readline();
    if (line === null || line === undefined || line === '') break; // EOF (jsc's readline gives '' there; the client never sends blank lines)
    if (!line.trim()) continue;
    var req = null, res;
    try { req = JSON.parse(line); } catch (e) { req = null; }
    res = req ? safe(req) : { ok: false, error: 'bad JSON' };
    out(res);
    if (req && req.cmd === 'quit') break;
  }
})();
