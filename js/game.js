/* UI-agnostic game controller: owns engine state, bots, opponent stats, range tracker and the hand lifecycle.
   Used identically by the browser UI (with delays) and the headless simulator (synchronously).

   Table options (all optional; defaults reproduce the original 5-handed $1000 / 25-50 / no-ante day):
     numPlayers  3..10 seats (default 5). With opts.tiers (simulator) the seat count is implied instead:
                 tiers.length + 1 when humanSeat >= 0, tiers.length when humanSeat < 0 (bots only).
     startStack  chips each player starts with (default 1000; alias opts.stack). Tournaments use tour.stack
                 unless startStack is given explicitly.
     sb, bb      blinds (default 25/50). Ignored by tournaments (they use their own structure). With risingBlinds
                 the day schedule is scaled by bb/50 (Tourney.dayStructure).
     ante        big-blind ante posted by the BB every hand in day mode (default 0); scales with rising blinds.
   Exposed: game.numPlayers, game.sb/bb/ante (starting stakes), state.n === state.seats.length === numPlayers. */
(function (P) {
  'use strict';
  var En = P.Engine, M = P.Model, C = P.Cards, Eq = P.Equity;

  function Game(opts) {
    this.mode = opts.mode;
    this.seed = opts.seed >>> 0;
    this.humanSeat = opts.humanSeat === undefined ? 0 : opts.humanSeat;
    this.format = opts.format || 'day';                       // 'day' (fixed blinds) | 'tourney' (rising blinds + payout)
    this.trialScale = opts.trialScale || 1;
    this.eliteBench = opts.eliteBench || null;                // bench only: {iterCap: true | {...}} = deterministic Elite solves
    if (opts.restore) { this._restore(opts.restore); return; }
    var n = opts.tiers ? opts.tiers.length + (this.humanSeat >= 0 ? 1 : 0) : (opts.numPlayers || 5);
    n = Math.max(2, Math.min(10, n | 0));
    this.numPlayers = n;
    this.sb = opts.sb || (opts.bb ? Math.round(opts.bb / 2) : 25); this.bb = opts.bb || 50; this.ante = opts.ante || 0;
    this.tour = this.format === 'tourney' ? (opts.tour || P.Tourney.structure(n)) : null;
    this.sched = !this.tour && opts.risingBlinds ? (opts.sched || P.Tourney.dayStructure(this.sb, this.bb, this.ante)) : null; // day mode: optional rising blinds
    this.startStack = opts.startStack || (this.tour ? this.tour.stack : (opts.stack || 1000));
    var botSeats = [];
    for (var i = 0; i < n; i++) if (i !== this.humanSeat) botSeats.push(i);
    var bots;
    if (opts.tiers) { // simulator: explicit tiers per bot seat
      var rng = new P.RNG(this.seed ^ 0x1234);
      var names = rng.shuffle(P.Archetypes.NAMES.slice());
      bots = botSeats.map(function (s, k) {
        var t = opts.tiers[k];
        var arch = opts.archs && opts.archs[k] ? opts.archs[k] : rng.pick(P.Archetypes.BY_TIER[t]);
        return P.Archetypes.makeBot(rng, arch, s, names[k], '');
      });
    } else bots = P.Archetypes.buildTable(this.mode, this.seed, botSeats);
    this.bots = {};
    var self = this;
    bots.forEach(function (b) { self.bots[b.seat] = b; });
    var nm = [];
    for (i = 0; i < n; i++) nm.push(i === this.humanSeat ? (opts.humanName || 'You') : this.bots[i].name);
    var lv0 = this.tour ? this.tour.levels[0] : this.sched ? this.sched.levels[0] : [this.sb, this.bb, this.ante];
    this.state = En.newGame(nm, this.humanSeat, this.seed, { n: n, stack: this.startStack, sb: lv0[0], bb: lv0[1], ante: this.tour ? 0 : lv0[2] || 0,
      tour: this.tour ? { handsPerLevel: this.tour.handsPerLevel, levels: this.tour.levels, prizes: this.tour.prizes } : null, sched: this.sched });
    this.stats = new M.Stats(n);           // public copy (UI, learner mode, exports): no bot reads it
    this.aiRng = new P.RNG(this.seed ^ 0x5bd1e995);
    this.tracker = new M.RangeTracker(this.state, this.stats); // public copy (learner X-ray)
    this._initBotModels(null);
    this.history = [];
    this.lastSummary = null;
    this.dayLog = [];      // full per-hand training records (kept out of toJSON; persisted separately by the UI)
    this._decisions = [];  // bot decision metadata for the current hand
    this._lastDecision = null;
  }

  /* Public world: the shared copy of the HUD stats and range tracker, for the UI and learner mode only.
     (eliteStore here is only used by bench-loaded external Elite implementations, see bot.impl.) */
  Game.prototype.world = function () {
    return { tracker: this.tracker, stats: this.stats, startStack: this.startStack, trialScale: this.trialScale, format: this.format,
      elite: this.eliteStore || (this.eliteStore = {}), handNo: this.state.handNo };
  };

  /* ---------- per-bot private models and seat views (no bot shares a model with another, none sees hidden data)
     Every bot has its own Stats (HUD counters), its own RangeTracker and (Elite) its own store of profiles and
     in-hand beliefs. All are built only from public information, so for the same code they hold the same numbers
     as the public copy; they are separate objects so that no model is ever shared. The trackers are synced lazily
     (only when the bot looks at them), which keeps 10-seat tables cheap: a bot that has folded never syncs again. */
  Game.prototype._initBotModels = function (saved) {
    var n = this.numPlayers, self = this;
    this.botStats = {}; this.botTrackers = {}; this.eliteStores = {}; this._seeds = {};
    var shared = saved && saved.stats ? JSON.stringify(saved.stats) : null;
    var sharedProf = saved && saved.eliteProf ? JSON.stringify(saved.eliteProf) : null;
    Object.keys(this.bots).forEach(function (s) {
      var own = saved && saved.botStats && saved.botStats[s];
      // old saves (one shared table): every bot starts from its own copy of it
      self.botStats[s] = own ? M.Stats.fromJSON(own, n) : shared ? M.Stats.fromJSON(JSON.parse(shared), n) : new M.Stats(n);
      var ep = saved && saved.eliteProfs && saved.eliteProfs[s];
      if (ep) self.eliteStores[s] = { prof: ep };
      else if (sharedProf && self.bots[s].tier === 'elite') self.eliteStores[s] = { prof: JSON.parse(sharedProf) };
    });
  };
  /* what `seat` can see of the table: no deck, no deal pointer, no RNG state or seed, no other hole cards
     (except hands tabled at showdown when `showdown` is set). Shallow copy: the bot code never writes to state. */
  Game.prototype.seatView = function (seat, showdown) {
    var st = this.state, v = {}, k;
    for (k in st) if (k !== 'rng' && k !== 'seed' && k !== 'hand') v[k] = st[k];
    var h = st.hand;
    if (!h) { v.hand = null; return v; }
    var hv = {};
    for (k in h) if (k !== 'deck' && k !== 'dp' && k !== 'holes') hv[k] = h[k];
    var shown = {};
    if (showdown && h.result && !h.result.uncontested) h.result.shown.forEach(function (s) { shown[s] = true; });
    hv.holes = h.holes.map(function (x, i) { return x && (i === seat || shown[i]) ? x.slice() : null; });
    v.hand = hv;
    return v;
  };
  /* the bot's own (private) world: its own stats, tracker and store */
  Game.prototype.worldFor = function (seat, view) {
    view = view || this.seatView(seat);
    var tr = this.botTrackers[seat];
    if (!tr) tr = this.botTrackers[seat] = new M.RangeTracker(view, this.botStats[seat]);
    tr.sync(view);
    return { tracker: tr, stats: this.botStats[seat], startStack: this.startStack, trialScale: this.trialScale, format: this.format,
      elite: this.bots[seat].tier === 'elite' ? this.eliteStores[seat] || (this.eliteStores[seat] = {}) : undefined, handNo: this.state.handNo };
  };
  /* a private RNG seed per bot (the game seed itself never reaches a bot) */
  Game.prototype._botSeed = function (seat) {
    if (this._seeds[seat] === undefined) {
      var r = new P.RNG((this.seed ^ 0x27d4eb2f ^ Math.imul(seat + 1, 0x165667b1)) >>> 0);
      r.next(); this._seeds[seat] = (r.next() * 4294967296) >>> 0;
    }
    return this._seeds[seat];
  };
  /* everything an Elite bot's code may use: its seat view, its own world, the controller RNG, settings */
  Game.prototype.eliteView = function (seat, showdown) {
    var view = this.seatView(seat, showdown), W = this.worldFor(seat, view);
    return { seat: seat, bot: this.bots[seat], state: view, world: function () { return W; }, tracker: W.tracker, aiRng: this.aiRng,
      trialScale: this.trialScale, botSeed: this._botSeed(seat), bench: this.eliteBench || P.EliteBench || null };
  };
  /* bench hook: a bot carrying `impl` (an older Elite module with the shared-store API) is driven by it; it sees the
     table through a proxy that lists only the impl bots (so it cannot tell which other seats are bots) */
  Game.prototype._implGame = function () {
    if (!this.__implG) { var g = Object.create(this), b = {}; for (var s in this.bots) if (this.bots[s].impl) b[s] = this.bots[s]; g.bots = b; this.__implG = g; }
    return this.__implG;
  };
  Game.prototype._impls = function () {
    var o = []; for (var s in this.bots) { var m = this.bots[s].impl; if (m && o.indexOf(m) < 0) o.push(m); }
    return o;
  };
  /* Elite observation hooks: every Elite bot still in the hand updates its own beliefs from the public action */
  Game.prototype._elitePre = function (action) {
    var h = this.state.hand, out = [];
    if (!P.Elite || !h || h.done || h.street === 0) return out;
    for (var s in this.bots) {
      var b = this.bots[s]; s = +s;
      if (b.tier !== 'elite' || b.impl || b.bench || !h.p[s].inHand || h.p[s].folded) continue;
      var pend = P.Elite.preAct(this.eliteView(s), action);
      if (pend) out.push({ seat: s, pend: pend });
    }
    var self = this;
    this._impls().forEach(function (m) { var pd = m.preAct(self._implGame(), action); if (pd) out.push({ impl: m, pend: pd }); });
    return out;
  };
  Game.prototype._elitePost = function (pends) {
    var self = this;
    pends.forEach(function (x) {
      if (x.impl) x.impl.postAct(self._implGame(), x.pend);
      else P.Elite.postAct(self.eliteView(x.seat), x.pend);
    });
  };
  /* tournament helpers */
  Game.prototype.isTourney = function () { return this.format === 'tourney'; };
  Game.prototype.placeOf = function (seat) { return this.state.seats[seat].place || 0; };
  Game.prototype.prizeOf = function (seat) { return this.tour ? P.Tourney.prizeFor(this.tour, this.placeOf(seat)) : 0; };
  Game.prototype.finishOrder = function () { // [{seat, place}] best first, for players who have finished
    var o = [];
    this.state.seats.forEach(function (s, i) { if (s.place) o.push({ seat: i, place: s.place }); });
    return o.sort(function (a, b) { return a.place - b.place; });
  };
  Game.prototype.liveCount = function () { return En.liveSeats(this.state).length; };
  Game.prototype.startHand = function () {
    if (this.liveCount() < 2) return false;
    var ok = En.startHand(this.state);
    if (ok) { this.tracker = new M.RangeTracker(this.state, this.stats); this.tracker.sync(this.state); this._decisions = []; }
    return ok;
  };
  Game.prototype.toAct = function () { var h = this.state.hand; return h && !h.done ? h.toAct : -1; };
  Game.prototype.isHumanTurn = function () { return this.toAct() === this.humanSeat && this.humanSeat >= 0; };
  Game.prototype.decideBot = function () {
    var seat = this.toAct();
    if (seat < 0 || !this.bots[seat]) return null;
    this.tracker.sync(this.state);
    var bot = this.bots[seat], d;
    if (bot.impl) d = bot.impl.decide(bot, this._implGame());
    else if (bot.tier === 'elite' && P.Elite) d = P.Elite.decide(bot, this.eliteView(seat));
    else { var view = this.seatView(seat); d = P.Brain.decide(bot, view, this.worldFor(seat, view), this.aiRng); }
    if (d && d.meta && !d.meta.path) d.meta.path = bot.impl ? 'impl' : 'brain:' + bot.tier;
    this._lastDecision = { seat: seat, dec: d };
    return d;
  };
  /* humanInfo (UI only): {thinkMs, pre} = the human's think time and the pre-action box that produced the action, if
     any. It goes into the training log only; no bot view contains it. */
  Game.prototype.apply = function (action, humanInfo) {
    var h = this.state.hand, seat = h ? h.toAct : -1, idx = h ? h.actions.length : 0;
    var elitePend = this._elitePre(action); // elite range tracking sees the action first
    var ok = En.act(this.state, action);
    if (ok && seat >= 0) {
      var ld = this._lastDecision && this._lastDecision.seat === seat ? this._lastDecision.dec : null;
      this._decisions.push({ i: idx, seat: seat, human: seat === this.humanSeat, dec: ld, hinfo: seat === this.humanSeat && humanInfo ? humanInfo : null });
      // public elapsed time of the action (what any online opponent sees: hand.el[action index] = ms). The human's think
      // time (an action from a pre-action box shows as instant, 0 ms; which box it was is never recorded here), a bot's
      // drawn think time; none for bench-driven seats. Only Elite's Phase 2 timing model reads it.
      var ems = seat === this.humanSeat ? (humanInfo && typeof humanInfo.thinkMs === 'number' ? humanInfo.thinkMs : null) : ld && typeof ld.think === 'number' ? ld.think : null;
      if (ems !== null && isFinite(ems)) (h.el || (h.el = {}))[idx] = Math.max(0, Math.round(ems));
      this._lastDecision = null;
    }
    if (!ok) return null;
    this.tracker.sync(this.state);
    if (elitePend.length) this._elitePost(elitePend);
    if (this.state.hand.done) return this.endHand();
    return null;
  };

  /* bookkeeping at hand end: stats, all-in equities, psychology, chat. Returns a summary for UI. */
  Game.prototype.endHand = function () {
    var st = this.state, h = st.hand, res = h.result, self = this, bb = st.bb;
    var nLeftBefore = h.startStacks.filter(function (x, i) { return h.p[i].inHand; }).length;
    var bustedNow = st.seats.map(function (s, i) { return s.bustHand === st.handNo ? i : -1; }).filter(function (i) { return i >= 0; });
    this.stats.recordHand(st);
    for (var bs in this.bots) this.botStats[bs].recordHand(this.seatView(+bs, true)); // each bot's own HUD (shown cards only)
    // equity at the moment of all-in (for UI + bad-beat detection)
    var allinEq = {};
    if (h.allinSnapshot && h.allinSnapshot.seats.length >= 2 && h.allinSnapshot.board.length < 5) {
      var holes = h.allinSnapshot.seats.map(function (s) { return h.holes[s]; });
      var eqs = Eq.handsEquity(holes, h.allinSnapshot.board, 600, this.aiRng);
      h.allinSnapshot.seats.forEach(function (s, k) { allinEq[s] = eqs[k]; });
    }
    res.allinEq = allinEq;
    // elite opponent profiling (tilt, image) and deliberate gears, each bot in its own store
    for (var es in this.bots) if (this.bots[es].tier === 'elite' && !this.bots[es].impl && P.Elite) P.Elite.afterHand(this.eliteView(+es, true));
    this._impls().forEach(function (m) { m.afterHand(self._implGame()); });
    var winners = res.winners.slice().sort(function (a, b) { return b.amount - a.amount; }).map(function (w) { return w.seat; });
    var winSet = {};
    winners.forEach(function (w) { winSet[w] = true; });
    var bestScore = -1;
    if (!res.uncontested) res.shown.forEach(function (s) { if (res.scores[s] > bestScore) bestScore = res.scores[s]; });
    var potSize = res.pots.reduce(function (a, p) { return a + p.amount; }, 0);
    var oppPct = {};
    if (!res.uncontested) res.shown.forEach(function (s) { oppPct[s] = P.Ranges.classPercentile[C.classOf(h.holes[s][0], h.holes[s][1])]; });
    var strs = h.board.length === 5 ? Eq.comboStrengths(h.board) : null;
    var flop = h.board.slice(0, 3);
    var chats = [];
    for (var seat in this.bots) {
      seat = +seat;
      var bot = this.bots[seat];
      if (!h.p[seat].inHand) continue;
      var shown = !res.uncontested && res.shown.indexOf(seat) >= 0;
      var folded = h.p[seat].folded;
      var foldedWouldWin = false;
      if (folded && h.board.length === 5 && bestScore >= 0) {
        foldedWouldWin = P.Eval.evaluate(h.holes[seat].concat(h.board), 7) > bestScore;
      }
      var hadDraw = false;
      if (flop.length === 3) { var d = Eq.draws(h.holes[seat], flop); hadDraw = d.flushDraw || d.oesd; }
      var raisedBy = [];
      var iRaised = false;
      h.actions.forEach(function (a) {
        if (a.seat === seat && (a.type === 'raise' || a.type === 'bet')) iRaised = true;
        else if (iRaised && a.seat !== seat && a.seat >= 0 && a.type === 'raise') { raisedBy.push(a.seat); iRaised = false; }
      });
      var info = {
        net: res.net[seat], startStack: h.startStacks[seat], bb: bb, handNo: st.handNo,
        allinEq: allinEq[seat] !== undefined ? allinEq[seat] : 0, wentAllIn: allinEq[seat] !== undefined,
        lostShowdown: shown && !winSet[seat], wonShowdown: shown && !!winSet[seat], winners: winners,
        myMadeStrength: shown && strs ? strs.made[C.comboIndex(h.holes[seat][0], h.holes[seat][1])] : 0,
        opponentPreflopPct: oppPct, foldedWouldWin: foldedWouldWin, potSize: potSize,
        hadDrawMissed: hadDraw && res.net[seat] < 0, raisedBy: raisedBy
      };
      var tiltBefore = bot.psyche.tilt;
      P.Psyche.afterHand(bot, info);
      if (this.tour && P.TourneyPsyche) {
        info.nLeftBefore = nLeftBefore; info.tiltBefore = tiltBefore;
        info.bustedOthers = bustedNow.filter(function (b) { return b !== seat; });
        P.TourneyPsyche.afterHand(bot, info);
      }
      var line = null;
      if (st.seats[seat].busted && st.seats[seat].bustHand === st.handNo) line = P.Chat.say(bot, 'bust', this.aiRng);
      else if (info.wentAllIn && info.lostShowdown && info.allinEq >= 0.68) line = P.Chat.say(bot, 'badBeat', this.aiRng);
      else if (bot.psyche.tilt - tiltBefore > 0.15) line = P.Chat.say(bot, 'tilt', this.aiRng);
      else if (res.net[seat] >= 15 * bb) line = P.Chat.say(bot, 'bigWin', this.aiRng);
      else if (foldedWouldWin && potSize >= 12 * bb && bot.tier === 'beginner') line = P.Chat.say(bot, 'folded', this.aiRng);
      if (line) chats.push({ seat: seat, text: line });
    }
    var summary = {
      hand: st.handNo, result: res, board: h.board.slice(), holes: h.holes.slice(), chats: chats,
      busted: st.seats.map(function (s, i) { return s.bustHand === st.handNo ? i : -1; }).filter(function (i) { return i >= 0; })
    };
    this.lastSummary = summary;
    try { this.dayLog.push(this.handRecord(summary)); } catch (e) { // logging must never break play, but must not fail silently either
      this.logErrors = (this.logErrors || 0) + 1;
      if (typeof console !== 'undefined' && console.warn) console.warn('hand log failed', e);
    }
    this.history.push({ hand: st.handNo, net: res.net.slice() });
    if (this.history.length > 400) this.history.shift();
    return summary;
  };

  /* ---------- training log: everything about a finished hand, including every hole card ---------- */
  Game.prototype.handRecord = function (summary) {
    var st = this.state, h = st.hand, res = h.result, self = this, cs = C.cardStr;
    function nm(i) { return i === self.humanSeat ? 'You' : self.bots[i].name; }
    var players = [];
    for (var i = 0; i < st.seats.length; i++) {
      if (!h.p[i].inHand) continue;
      var b = this.bots[i];
      players.push({
        seat: i, name: nm(i), human: i === this.humanSeat, archetype: b ? b.arch : null, tier: b ? b.tier : null,
        position: En.positionInfo(st, i).name, startStack: h.startStacks[i], endStack: st.seats[i].stack, net: res.net[i],
        hole: h.holes[i].map(cs), folded: h.p[i].folded,
        psyche: b ? { tilt: n3(b.psyche.tilt), tiltType: b.psyche.tiltType, mood: b.psyche.mood, gear: b.psyche.gear ? b.psyche.gear.name : null,
          fear: n3(b.psyche.fear), regret: n3(b.psyche.regret) } : null
      });
    }
    function n3(x) { return typeof x === 'number' && isFinite(x) ? +x.toFixed(3) : null; } // null-safe (Elite leaves eq / eqTrue null)
    var decByIdx = {};
    this._decisions.forEach(function (d) { decByIdx[d.i] = d; });
    var actions = h.actions.map(function (a, k) {
      if (a.type === 'deal') return { street: a.street, deal: a.board.map(cs) };
      var r = { street: a.street, seat: a.seat, name: nm(a.seat), type: a.type, to: a.to, add: a.add, allIn: !!a.allIn, potBefore: a.pot };
      var d = decByIdx[k];
      if (d && d.dec) {
        var m = d.dec.meta || {};
        // path: which part of the bot decided (Elite: chart / call-off / solver / fallback reason; others: their tier's engine)
        r.bot = { think: d.dec.think, path: m.path || null, eq: n3(m.eq), eqTrue: n3(m.eqTrue), probs: m.probs, notes: m.notes, forced: m.forced, tilt: n3(m.tilt), options: m.opts };
        if (m.solver) r.bot.solver = m.solver; // Elite: root strategy of its solve (before the archetype lean), iterations, ms, list sizes
      }
      if (d && d.hinfo) r.human = { thinkMs: d.hinfo.thinkMs, pre: d.hinfo.pre || null };
      return r;
    });
    return {
      hand: h.id, time: new Date().toISOString(), level: st.level, blinds: [st.sb, st.bb, st.ante || 0], button: h.btn, sb: h.sbSeat, bb: h.bbSeat, players: players,
      board: h.board.map(cs), actions: actions, nets: res.net.slice(), // chip result of every seat this hand
      result: {
        uncontested: res.uncontested, winners: res.winners.map(function (w) { return { seat: w.seat, name: nm(w.seat), amount: w.amount, hand: res.scores[w.seat] !== undefined ? P.Eval.describe(res.scores[w.seat]) : null }; }),
        shown: res.shown, allinEquity: res.allinEq, pots: res.pots.map(function (pt) { return { amount: pt.amount, eligible: pt.eligible, winners: pt.winners }; })
      },
      chat: summary.chats.map(function (c) { return { seat: c.seat, name: nm(c.seat), text: c.text }; }),
      busted: summary.busted.map(nm)
    };
  };
  Game.prototype.dayRecord = function (entry) {
    var self = this;
    return {
      format: 'practice-table-daylog-v1', exportedAt: new Date().toISOString(), date: entry.date, mode: this.mode, seed: this.seed,
      tableFormat: this.format, risingBlinds: this.sched || undefined, tournament: this.tour, places: this.tour ? this.finishOrder() : undefined,
      result: entry, startStack: this.startStack, blinds: [this.state.sb, this.state.bb], numPlayers: this.numPlayers,
      stakes: { sb: this.sb, bb: this.bb, ante: this.ante },
      bots: Object.keys(this.bots).map(function (s) { var b = self.bots[s]; return { seat: +s, name: b.name, archetype: b.arch, label: b.label, tier: b.tier, params: b.p, tourneyDials: b.t, events: b.psyche.events, tiltEpisodes: b.psyche.tiltEpisodes }; }),
      humanStats: this.stats.s[this.humanSeat], logErrors: this.logErrors || 0,
      handNets: this.dayLog.map(function (r) { return [r.hand].concat(r.nets || []); }), // [hand, net seat 0, net seat 1, ...]
      hands: this.dayLog
    };
  };

  /* Fit a day record under maxBytes (the Netlify log function rejects bodies over 1.5 MB): first drop the Brain
     option lists, then the free-text notes, then the oldest hands (handNets always keeps every hand). Returns a copy
     with `trimmed` describing what was removed; the original (downloaded / archived) record is untouched. */
  Game.compactDayRecord = function (rec, maxBytes) {
    var out = JSON.parse(JSON.stringify(rec)), size = function () { return JSON.stringify(out).length; };
    if (size() <= maxBytes) return out;
    out.trimmed = [];
    function strip(field) { out.hands.forEach(function (r) { r.actions.forEach(function (a) { if (a.bot) delete a.bot[field]; }); }); out.trimmed.push(field); }
    strip('options'); if (size() <= maxBytes) return out;
    strip('notes'); if (size() <= maxBytes) return out;
    var dropped = 0;
    while (out.hands.length > 1 && size() > maxBytes) { var k = Math.max(1, Math.ceil(out.hands.length * 0.1)); out.hands.splice(0, k); dropped += k; }
    out.trimmed.push('oldest ' + dropped + ' hands');
    return out;
  };

  /* ---------- persistence ---------- */
  Game.prototype.toJSON = function () {
    var bots = {};
    for (var s in this.bots) bots[s] = this.bots[s];
    return {
      v: 2, numPlayers: this.numPlayers, sb: this.sb, bb: this.bb, ante: this.ante, mode: this.mode, format: this.format, tour: this.tour, sched: this.sched, seed: this.seed, humanSeat: this.humanSeat, startStack: this.startStack,
      state: this.state, bots: bots, stats: this.stats.toJSON(), aiRng: this.aiRng.s, history: this.history,
      botStats: this._botStatsJSON(), eliteProfs: this._eliteProfsJSON()
    };
  };
  Game.prototype._botStatsJSON = function () { var o = {}; for (var s in this.botStats) o[s] = this.botStats[s].toJSON(); return o; };
  Game.prototype._eliteProfsJSON = function () {
    var o = {}, any = false;
    for (var s in this.eliteStores) if (this.eliteStores[s].prof) { o[s] = this.eliteStores[s].prof; any = true; }
    return any ? o : undefined;
  };
  Game.prototype._restore = function (o) {
    this.mode = o.mode; this.seed = o.seed; this.humanSeat = o.humanSeat; this.startStack = o.startStack || 1000;
    this.format = o.format || 'day'; this.tour = o.tour || null; this.sched = o.sched || null;
    this.state = o.state; this.bots = {};
    // table size / stakes: saves from before configurable tables have none of these -> 5 seats, 25/50, no ante
    this.numPlayers = o.numPlayers || o.state.seats.length;
    if (!this.state.n) this.state.n = this.state.seats.length;
    this.sb = o.sb || 25; this.bb = o.bb || 50; this.ante = o.ante || 0;
    if (this.state.ante === undefined) this.state.ante = 0;
    for (var s in o.bots) this.bots[+s] = o.bots[s];
    this.stats = M.Stats.fromJSON(o.stats, this.numPlayers);
    this.eliteStore = {};
    this._initBotModels(o); // v2 saves without per-bot models: each bot gets its own copy of the shared stats / profiles
    this.aiRng = new P.RNG(o.aiRng);
    this.history = o.history || [];
    this.tracker = new M.RangeTracker(this.state, this.stats);
    if (this.state.hand) this.tracker.sync(this.state); // rebuild in-hand ranges by replaying actions
    this.lastSummary = null;
    this.dayLog = []; this._decisions = []; this._lastDecision = null; // (UI reloads dayLog from storage)
  };
  Game.fromJSON = function (o) { return new Game({ restore: o, mode: o.mode, seed: o.seed, humanSeat: o.humanSeat }); };

  P.Game = Game;
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
