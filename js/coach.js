/* Learn-mode hand review engine ("coach"): grades the player's decisions with the Elite tier's own machinery.

   What it may use: only what the player could see when acting, i.e. their own two cards plus public information. During
   the hand (only while the review is switched on) each action is recorded with a deep copy of the player's seat view
   just before it (Game.seatView: no deck, no other hole cards). After the hand the record is replayed through a coach
   view built exactly like an Elite bot's (Game.eliteView): a copy of the public HUD stats as they were when the hand
   started, its own range tracker and its own Elite store. Every postflop action of a heads-up pot runs Elite's
   observation hooks (P.Elite.preAct / postAct: observation solves over the actor's whole belief range), so the ranges at
   each of the player's decisions are the same public-information beliefs an Elite bot in that seat would hold. At each
   decision P.Elite.coachSpot gives the engine's answer:
     preflop      the Elite chart's mix for that hand (P.Elite pfStrategyAt, the 5/6/9/10-max and heads-up charts) and the
                  exact chart-tree EVs of fold / call / raise / all-in (pfxQ, everyone else playing the chart), at the
                  chart's raise size and at the player's own size; facing an all-in the exact all-in equity, with the
                  tournament bubble factor;
     heads-up     a realtime DCFR solve from that node (Elite's decision solve: k4 / blueprint leaves, safe re-solving,
     postflop     the fold-frequency read of the opponent), the player's own hand forced in and the player's exact bet
                  size added to the root, so each root action (every size) has its EV for that hand;
     3-way        Elite's 3-player solve (mix only, no per-action EVs);
     4+ way       no engine answer: the quick estimate (learn.js grade) is kept.
   Hidden cards are never read: the record holds the player's view only. Hands shown down are only used afterwards, in
   the separate "what they had" note (learn.js), and in the coach store's end-of-hand profile update (as for any bot).

   Where it runs: in the browser every solve goes to a separate low-priority worker (js/ai/compute.js coachSolve) that
   pauses while any bot is solving, with per-solve budgets and a per-hand cap (CFG); under jsc the same code runs
   synchronously with fixed iteration caps (deterministic tests). Off = nothing is recorded and nothing runs. */
(function (P) {
  'use strict';
  var C = P.Cards, En = P.Engine, Eq = P.Equity, E = P.Eval;

  var CFG = {
    // browser budgets: active worker time and iterations per solve (whichever comes first)
    obs: { iters: 150, ms: 400 },
    dec: { iters: 600, ms: 1200 },
    dec3: { iters: 160, ms: 1400 },
    handMs: 20000,      // wall-clock cap for one hand's analysis: decisions not reached keep the quick estimate
    // jsc / tests: deterministic iteration caps (Elite's bench-mode budget format)
    bench: { iterCap: { decide: { 1: 300, 2: 320, 3: 400 }, obs: { 1: 110, 2: 140, 3: 150 }, decide3: { 1: 40, 2: 60, 3: 200 } } },
    // exploitation settings of the engine's "player": a typical Elite bot (archetypes.js elite: exploitWeight 0.15-0.65)
    persona: { exploitWeight: 0.3, adaptHands: 60 },
    // EV differences up to tol bb are "close / either is fine": base + potFrac x pot, at most cap
    tol: { base: 0.25, potFrac: 0.03, cap: 1.25 },
    mixed: 0.25          // an action family the engine plays at least this often is never called a mistake
  };
  var STREET = ['preflop', 'on the flop', 'on the turn', 'on the river'];
  var PAST = { fold: 'folded', check: 'checked', call: 'called', bet: 'bet', raise: 'raised', allin: 'gone all-in' };

  /* the share of the pot a call must win: the call against what it can win (an all-in from a bigger stack only wins
     what the caller matches) */
  function needOf(v, me) {
    var h = v.hand, L = En.legal(v);
    if (!L || L.toCall <= 0) return 0;
    var call = Math.min(L.toCall, L.stack), fin = h.p[me].total + call, win = 0;
    for (var j = 0; j < h.p.length; j++) win += j === me ? fin : Math.min(h.p[j].total, fin);
    return call / Math.max(1, win);
  }
  function clone(o) { return typeof structuredClone === 'function' ? structuredClone(o) : JSON.parse(JSON.stringify(o)); }
  function pct(x) { return Math.round(x * 100) + '%'; }
  function bbs(chips, bb) { var v = chips / bb; return (Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1)) + 'bb'; }
  function bbn(x) { return x >= 2.95 ? String(Math.round(x)) : x.toFixed(1); }
  function fam(kind) { return kind === 'fold' ? 'fold' : kind === 'check' || kind === 'call' ? 'pass' : 'aggr'; }

  /* ------------------------------------------------------------------ recording (during the hand) */
  /* note(game, seat, action): before `action` is applied (any seat). Starts the hand's record on its first call. */
  function note(game, seat, action, rec) {
    var h = game.state.hand;
    if (!h || h.done) return rec;
    if (!rec || rec.id !== h.id) {
      var vol = h.actions.some(function (a) { return a.seat >= 0 && a.type !== 'sb' && a.type !== 'bb' && a.type !== 'ante' && a.type !== 'deal' && a.type !== 'return'; });
      rec = { id: h.id, seat: seat, n: game.state.seats.length, steps: [], complete: !vol, stats: clone(game.stats.toJSON()),
        names: game.state.seats.map(function (s, i) { return i === seat ? 'You' : (game.bots[i] ? game.bots[i].name : s.name); }),
        startStack: game.startStack, format: game.format };
    }
    rec.steps.push({ v: clone(game.seatView(seat)), a: { type: action.type, to: action.to }, me: h.toAct === seat });
    return rec;
  }
  /* the hand is over: the final view (and the showdown view, cards tabled at showdown only) */
  function end(game, rec) {
    var h = game.state.hand;
    if (!rec || !h || rec.id !== h.id) return rec;
    rec.final = clone(game.seatView(rec.seat));
    rec.show = clone(game.seatView(rec.seat, true));
    return rec;
  }

  /* ------------------------------------------------------------------ the coach view (as Game.eliteView) */
  function persona(seat) {
    return { seat: seat, tier: 'elite', name: 'coach', p: { exploitWeight: CFG.persona.exploitWeight, adaptHands: CFG.persona.adaptHands, aggTilt: 0, timing: 'flat', gearStyle: null },
      psyche: { tilt: 0, eliteGear: null } };
  }
  function View(rec, store, bench) {
    this.seat = rec.seat; this.bot = persona(rec.seat); this.state = null; this.tracker = null;
    this.stats = P.Model.Stats.fromJSON(clone(rec.stats), rec.n);
    this.W = { tracker: null, stats: this.stats, startStack: rec.startStack, trialScale: 1, format: rec.format, elite: store, handNo: 0 };
    this.aiRng = new P.RNG((0x2545f491 ^ Math.imul(rec.id + 1, 0x9e3779b1)) >>> 0); // never the game's RNG
    this.trialScale = 1; this.botSeed = (0x6c078965 ^ Math.imul(rec.id + 7, 0x85ebca6b)) >>> 0; this.bench = bench || null;
  }
  View.prototype.world = function () { return this.W; };
  View.prototype.at = function (state) {
    this.state = state;
    if (!this.tracker) this.tracker = new P.Model.RangeTracker(state, this.stats);
    this.tracker.sync(state);
    this.W.tracker = this.tracker; this.W.handNo = state.handNo;
  };

  /* ------------------------------------------------------------------ replay */
  /* the work for one record: an observation step per postflop action and a decision step per decision of the player,
     in table order, up to the player's last decision */
  function plan(rec) {
    var out = [], last = -1;
    rec.steps.forEach(function (s, i) { if (s.me) last = i; });
    rec.steps.forEach(function (s, i) {
      if (i > last) return;
      if (s.me) out.push({ k: 'dec', i: i });
      if (s.v.hand.street > 0 && i < last) out.push({ k: 'obs', i: i });
    });
    return out;
  }
  function Analysis(rec, store, bench) {
    this.rec = rec; this.view = new View(rec, store, bench); this.steps = plan(rec); this.pos = 0; this.out = {};
  }
  /* one step; may throw (browser: a solve that is not computed yet). Everything before the solve call is idempotent. */
  Analysis.prototype.step = function (st) {
    var s = this.rec.steps[st.i], V = this.view;
    if (st.k === 'obs') {
      V.at(s.v);
      var pend = P.Elite.preAct(V, s.a);
      V.at(this.rec.steps[st.i + 1].v);
      P.Elite.postAct(V, pend);
      return;
    }
    V.at(s.v);
    var spot = P.Elite.coachSpot(V, V.bot, s.a);
    var D = null;
    try { D = spot ? judge(this, s, spot) : null; } catch (e) { if (typeof console !== 'undefined') console.warn('coach judge', e); D = null; }
    this.out[st.i] = D;
  };
  /* results: one entry per decision of the player (null = no engine answer: keep the quick estimate) */
  Analysis.prototype.results = function () {
    var self = this, o = [];
    this.rec.steps.forEach(function (s, i) { if (s.me) o.push(self.out[i] || null); });
    return o;
  };
  /* synchronous (jsc, tests): every solve runs in place with the bench iteration caps */
  function analyseSync(rec, store, bench) {
    if (!rec) return [];
    var A = new Analysis(rec, store || {}, bench || CFG.bench);
    if (rec.complete) for (; A.pos < A.steps.length; A.pos++) A.step(A.steps[A.pos]);
    return A.results();
  }
  /* asynchronous (browser): solves go to the coach worker. opts.alive() false = stop; returns the results so far */
  async function analyseAsync(rec, store, opts) {
    if (!rec) return { res: [], stats: {} };
    var A = new Analysis(rec, store, null), CP = P.Compute, ctx = { byFp: {} }, t0 = Date.now(), stats = { solves: 0, ms: 0, it: 0 };
    opts = opts || {};
    if (!rec.complete || !CP || !CP.coachTry) return { res: A.results(), stats: stats };
    while (A.pos < A.steps.length) {
      if (opts.alive && !opts.alive()) break;
      var st = A.steps[A.pos], r = CP.coachTry(ctx, function () { A.step(st); });
      if (r.ok) { A.pos++; continue; }
      if (Date.now() - t0 > CFG.handMs) { stats.timeout = true; break; }
      var m = r.need, B = m.three ? CFG.dec3 : st.k === 'obs' ? CFG.obs : CFG.dec, ts = Date.now();
      var sol = await CP.coachSolve(m.spec, m.three, { iters: B.iters, ms: B.ms });
      stats.solves++; stats.ms += Date.now() - ts; stats.it += sol ? sol.t : 0;
      ctx.byFp[m.fp] = sol || CP.emptySolve(m.three);
    }
    stats.wall = Date.now() - t0;
    return { res: A.results(), stats: stats };
  }
  /* the coach store's end-of-hand profile update (tilt, jam counts, preflop role stats): same as any Elite bot, from the
     player's showdown view. Run once per hand, after the analysis. */
  function afterHand(rec, store) {
    if (!rec || !rec.show || !P.Elite) return;
    var V = new View(rec, store, null);
    V.at(rec.show);
    try { P.Elite.afterHand(V); } catch (e) { if (typeof console !== 'undefined') console.warn('coach afterHand', e); }
  }

  /* ------------------------------------------------------------------ verdicts */
  function didOf(a, L, street) { return a.type === 'raise' ? (a.to >= L.maxTo ? 'allin' : L.currentBet === 0 && street > 0 ? 'bet' : 'raise') : a.type; }
  function kindWord(A, L, street) { return A.kind === 'raise' && L.currentBet === 0 && street > 0 ? 'bet' : A.kind; }
  function actLabel(A, L, bb, street) {
    var k = kindWord(A, L, street);
    if (k === 'fold' || k === 'check') return k;
    if (k === 'call') return 'call';
    if (k === 'allin') return 'all-in (' + bbs(A.to, bb) + ')';
    if (k === 'bet') return 'bet ' + bbs(A.to, bb) + ' (' + pct((A.to - L.myBet) / Math.max(1, L.pot)) + ' pot)';
    return 'raise to ' + bbs(A.to, bb);
  }
  function sizeLabel(A, L, bb, street) { return A.kind === 'allin' ? 'all-in (' + bbs(A.to, bb) + ')' : kindWord(A, L, street) === 'bet' ? pct((A.to - L.myBet) / Math.max(1, L.pot)) + ' pot (' + bbs(A.to, bb) + ')' : bbs(A.to, bb); }
  function mixOf(acts, pr, L, bb, street) {
    var o = acts.map(function (A, i) { return { label: actLabel(A, L, bb, street), p: pr[i], kind: kindWord(A, L, street), to: A.to, i: i }; }).filter(function (x) { return x.p >= 0.04; });
    o.sort(function (a, b) { return b.p - a.p; });
    var shown = o.slice(0, 4), tot = 0;
    shown.forEach(function (x) { tot += x.p; });
    shown.forEach(function (x) { x.p = x.p / (tot || 1); });
    return shown;
  }
  function mixText(mix) { return mix.map(function (x) { return x.label + ' ' + pct(x.p); }).join(' · '); }
  function whatOf(a, L, bb, street, raised) {
    var d = didOf(a, L, street), pot = ' with ' + bbs(L.pot, bb) + ' in the pot', facing = L.toCall > 0 && (street > 0 || raised);
    if (d === 'fold') return facing ? 'You folded to a ' + bbs(L.toCall, bb) + ' bet' + pot + '.' : 'You folded' + (L.toCall === 0 ? ' when you could check' : '') + pot + '.';
    if (d === 'check') return 'You checked' + pot + '.';
    if (d === 'call') return (facing ? 'You called ' + bbs(L.toCall, bb) : 'You limped (called ' + bbs(L.toCall, bb) + ')') + pot + '.';
    if (d === 'allin') return 'You went all-in for ' + bbs(a.to, bb) + (facing ? ' facing ' + bbs(L.toCall, bb) : '') + pot + '.';
    if (d === 'bet') return 'You bet ' + bbs(a.to, bb) + ' (' + pct((a.to - L.myBet) / Math.max(1, L.pot)) + ' of the pot)' + pot + '.';
    return 'You raised to ' + bbs(a.to, bb) + (facing ? ' facing ' + bbs(L.toCall, bb) : '') + pot + '.';
  }

  /* a verdict from the engine's answer. D = { src, street, board, did, what, mix, ev (per act, bb), verdict 'good' | 'close'
     | 'mistake' | 'size', cost (bb, the EV given up; 0 when fine), best (label), bestKind, size {tag, best, diff}, reason } */
  function judge(A, s, spot) {
    var v = s.v, h = v.hand, L = En.legal(v), bb = v.bb, a = s.a, acts = spot.acts, pr = spot.probs, u = spot.user;
    if (u < 0 && a.type === 'fold' && L.toCall === 0) { // folding when checking is free: the pot given up for nothing
      var me0 = h.toAct, fv = spot.street === 0 ? -h.p[me0].total : spot.three ? -h.p[me0].bet : 0;
      acts = acts.concat([{ kind: 'fold', to: 0, free: true }]); pr = pr.concat([0]);
      spot = Object.assign({}, spot, { acts: acts, probs: pr, ev: spot.ev ? spot.ev.concat([fv]) : null, user: acts.length - 1 });
      u = spot.user;
    }
    if (u < 0 || u >= acts.length) return null;
    var D = { src: 'engine', ai: h.actions.length, street: h.street, board: h.board.slice(), did: didOf(a, L, h.street), what: whatOf(a, L, bb, h.street, h.raises > 0), facing: L.toCall > 0 && (h.street > 0 || h.raises > 0), potBB: L.pot / bb,
      mix: mixOf(acts, pr, L, bb, h.street), three: !!spot.three, it: spot.it || 0 };
    var evb = spot.ev ? spot.ev.map(function (x) { return x === null || x === undefined ? null : x / bb; }) : null;
    var pfSize = null;
    if (evb && spot.street === 0) {
      // preflop prices come from the chart's own tree, which has no answer to lines the chart never takes (pruned
      // subtrees read as everyone folding) and only rescales its raise subtree for other sizes: an all-in this hand never
      // makes is left unpriced, and a raise of another size is priced as the chart's raise with the size judged apart
      acts.forEach(function (X, i) { if (X.kind === 'allin' && pr[i] < 0.02 && !spot.facingAllIn) evb[i] = null; });
      if (acts[u].extra) {
        var ri = -1; acts.forEach(function (X, i) { if (X.kind === 'raise' && !X.extra) ri = i; });
        var ratio = spot.myTo ? acts[u].to / spot.myTo : 1;
        pfSize = ratio >= 1.6 ? 'too big' : ratio <= 0.8 && acts[u].to > L.minTo * 1.05 ? 'too small' : ratio <= 0.8 ? 'too small' : null;
        evb[u] = ri >= 0 ? evb[ri] : null;
        if (ri >= 0) pr = pr.map(function (p, i) { return i === u ? 0 : p; });
        D.pfSizeOf = ri;
      }
    }
    if (evb && evb[u] === null) evb = null;
    var famP = { fold: 0, pass: 0, aggr: 0 }, uf = fam(acts[u].kind);
    acts.forEach(function (X, i) { famP[fam(X.kind)] += pr[i]; });
    var tol = Math.min(CFG.tol.cap, CFG.tol.base + CFG.tol.potFrac * L.pot / bb);
    D.tol = tol; D.famP = famP; D.userP = pr[u];
    var best = -1, fb = {};
    if (evb) {
      acts.forEach(function (X, i) {
        if (evb[i] === null) return;
        var f = fam(X.kind);
        if (best < 0 || evb[i] > evb[best] + 1e-9 || (Math.abs(evb[i] - evb[best]) <= 1e-9 && pr[i] > pr[best])) best = i;
        if (fb[f] === undefined || evb[i] > evb[fb[f]] + 1e-9 || (Math.abs(evb[i] - evb[fb[f]]) <= 1e-9 && pr[i] > pr[fb[f]])) fb[f] = i;
      });
      D.ev = evb;
      // the line to recommend: the best-priced action the engine actually plays (in equilibrium every played action is
      // worth about the same; an unplayed one that prices a hair higher is noise), unless an unplayed one is clearly better
      var played = -1;
      acts.forEach(function (X, i) { if (evb[i] !== null && pr[i] >= 0.1 && (played < 0 || evb[i] > evb[played])) played = i; });
      // among the played actions worth about the same (within tol), the one the engine plays most is its main line
      if (played >= 0) { var pv = evb[played]; acts.forEach(function (X, i) { if (evb[i] !== null && pr[i] >= 0.1 && evb[i] >= pv - tol && pr[i] > pr[played]) played = i; }); }
      if (played >= 0 && (evb[best] - evb[played] <= tol || spot.street === 0)) best = played; // preflop: the chart decides the line, its tree prices it
      var loss = evb[best] - evb[u], famLoss = evb[best] - evb[fb[uf]], sizeLoss = uf === 'aggr' ? evb[fb.aggr] - evb[u] : 0;
      D.loss = loss;
      // "good" = the engine plays this (or, for a bet / raise, a size near it) at least sometimes; otherwise a small EV gap is "close"
      var near = pr[u];
      if (uf === 'aggr') { near = 0; acts.forEach(function (X, i) { if (fam(X.kind) === 'aggr' && X.to >= 0.67 * acts[u].to && X.to <= 1.5 * acts[u].to) near += pr[i]; }); }
      else near = famP[uf];
      if (loss <= tol) D.verdict = near >= 0.25 || pr[u] >= 0.25 ? 'good' : 'close';
      else if (famLoss > tol) D.verdict = famP[uf] >= CFG.mixed ? 'close' : 'mistake';
      else D.verdict = pr[u] >= 0.2 ? 'close' : famP.aggr >= 0.1 ? 'size' : 'mistake'; // the engine barely bets here at all: the bet itself is the mistake
      D.cost = D.verdict === 'mistake' ? loss : D.verdict === 'size' ? sizeLoss : 0;
    } else {
      acts.forEach(function (X, i) { if (best < 0 || pr[i] > pr[best]) best = i; var f = fam(X.kind); if (fb[f] === undefined || pr[i] > pr[fb[f]]) fb[f] = i; });
      D.verdict = famP[uf] >= 0.5 ? 'good' : famP[uf] >= 0.12 ? 'close' : 'mistake';
      D.cost = D.verdict === 'mistake' ? null : 0; // no price: ranked after the priced mistakes
    }
    var bestA = D.verdict === 'size' ? acts[fb.aggr] : acts[best];
    D.bestKind = kindWord(bestA, L, h.street); D.best = actLabel(bestA, L, bb, h.street); D.bestTo = bestA.to;
    if (uf === 'aggr' && fb.aggr !== undefined) {
      var ai = fb.aggr, sd = evb ? evb[ai] - evb[u] : null, tag;
      if (ai === u || (sd !== null && sd <= tol)) tag = 'about right';
      else if (sd === null) tag = pr[u] >= 0.15 ? 'about right' : acts[u].to < acts[ai].to ? 'too small' : 'too big';
      else tag = acts[u].to < acts[ai].to ? 'too small' : 'too big';
      var dist = acts.map(function (X, i) { return { X: X, p: pr[i] }; }).filter(function (x) { return fam(x.X.kind) === 'aggr' && x.p >= 0.04; })
        .sort(function (p, q) { return q.p - p.p; }).map(function (x) { return sizeLabel(x.X, L, bb, h.street) + ' ' + pct(x.p / Math.max(1e-9, famP.aggr)); });
      D.size = { tag: tag, best: sizeLabel(acts[ai], L, bb, h.street), diff: sd, dist: dist, bigger: acts[u].to < acts[ai].to, show: famP.aggr >= 0.1 || D.verdict === 'size' };
    }
    if (spot.street === 0 && acts[u].extra && D.size) { // preflop size against the chart's size (see above)
      D.size.tag = pfSize || 'about right'; D.size.best = bbs(spot.myTo, bb); D.size.bigger = acts[u].to < spot.myTo; D.size.diff = null; D.size.show = true;
      if (pfSize && (D.verdict === 'good' || D.verdict === 'close')) { D.verdict = 'size'; D.cost = null; D.bestKind = 'raise'; D.best = 'raise to ' + bbs(spot.myTo, bb); D.bestTo = spot.myTo; }
    }
    D.reason = reason(A, s, spot, D, L, acts, pr, evb, best, fb);
    return D;
  }

  /* ------------------------------------------------------------------ plain-English reasons */
  function handDesc(hole, board) {
    if (board.length < 3) return C.CLASS_LABEL[C.classOf(hole[0], hole[1])];
    var all = hole.concat(board), sc = E.evaluate(all, all.length), cat = sc >> 20, pr = hole[0] >> 2 === hole[1] >> 2;
    var bs = board.map(function (c) { return c >> 2; }).sort(function (x, y) { return y - x; }), bcat = board.length >= 5 ? E.evaluate(board, board.length) >> 20 : -1;
    var d = board.length < 5 ? Eq.draws(hole, board) : null, draw = d ? (d.flushDraw ? (d.oesd || d.gutshot ? 'a straight and flush draw' : d.nutFlushDraw ? 'the nut flush draw' : 'a flush draw') : d.oesd ? 'an open-ended straight draw' : d.gutshot ? 'a gutshot' : '') : '';
    if (cat >= 4 && bcat === cat) return 'the board (' + E.CAT_NAMES[cat].toLowerCase() + ' on the table)';
    if (cat === 8) return 'a straight flush';
    if (cat === 7) return 'four of a kind';
    if (cat === 6) return 'a full house';
    if (cat === 5) return 'a flush';
    if (cat === 4) return 'a straight';
    if (cat === 3) return pr ? 'a set' : 'three of a kind';
    if (cat === 2) { var hp = (hole[0] >> 2 === bs[0] || hole[1] >> 2 === bs[0] || hole[0] >> 2 === bs[1] || hole[1] >> 2 === bs[1]); return pr && !hp ? ((hole[0] >> 2) > bs[0] ? 'an overpair' : 'a pocket pair on a paired board') : 'two pair'; }
    if (cat === 1) {
      var r = pr ? hole[0] >> 2 : (bs.indexOf(hole[0] >> 2) >= 0 ? hole[0] >> 2 : bs.indexOf(hole[1] >> 2) >= 0 ? hole[1] >> 2 : -1);
      var txt;
      if (r < 0) txt = 'just the pair on the board';
      else if (pr) txt = r > bs[0] ? 'an overpair' : r > bs[bs.length - 1] ? 'a middle pocket pair' : 'an underpair';
      else txt = r === bs[0] ? 'top pair' : r === bs[1] ? 'second pair' : 'a weak pair';
      return txt + (draw ? ' with ' + draw : '');
    }
    if (draw) return draw;
    var hi = Math.max(hole[0] >> 2, hole[1] >> 2);
    return C.RANK_NAMES[hi].toLowerCase() + ' high';
  }
  function texWord(board) {
    if (board.length < 3) return '';
    var t = Eq.texture(board);
    var oneSuit = board.every(function (c) { return (c & 3) === (board[0] & 3); });
    return t.monotone ? (oneSuit ? 'monotone' : 'flush-possible') : t.paired ? 'paired' : t.dry ? 'dry' : t.wetness > 0.55 ? 'very wet' : 'wet';
  }
  /* what the public HUD says about a player (shrunk to the population until there is a sample) */
  function tendency(stats, seat, name) {
    var S = stats.s[seat]; if (!S || S.hands < 12) return '';
    var M = P.Model.PRIOR, fvb = stats.get(seat, 'foldVsBet'), afq = stats.get(seat, 'afq'), vp = stats.get(seat, 'vpip');
    if (S.facedBet >= 6 && fvb >= M.foldVsBet + 0.1) return name + ' folds to bets a lot (' + pct(fvb) + ')';
    if (S.facedBet >= 6 && fvb <= M.foldVsBet - 0.12) return name + ' rarely folds to a bet (' + pct(fvb) + ')';
    if (afq >= M.afq + 0.12) return name + ' bets and raises a lot';
    if (afq <= M.afq - 0.12) return name + ' is passive: bets mostly with good hands';
    if (vp >= M.vpip + 0.15) return name + ' plays a lot of hands';
    return '';
  }
  function context(A, s, spot) {
    var v = s.v, h = v.hand, me = A.rec.seat, bb = v.bb, L = En.legal(v), opps = [], i;
    for (i = 0; i < h.p.length; i++) if (i !== me && h.p[i].inHand && !h.p[i].folded) opps.push(i);
    var mx = 0; opps.forEach(function (o) { mx = Math.max(mx, v.seats[o].stack + h.p[o].bet); });
    var eff = Math.min(v.seats[me].stack + h.p[me].bet, mx || 0);
    var pos = '';
    try { pos = P.Learn && P.Learn.handPositions ? P.Learn.handPositions(v, h)[me] || '' : ''; } catch (e) { pos = ''; }
    var N = h.p.length, ip = null;
    if (h.street > 0) { var mine = (me - h.btn + N - 1) % N; ip = opps.every(function (o) { return (o - h.btn + N - 1) % N < mine; }); }
    var eq = null;
    if (spot.ranges && spot.ranges.length) {
      try { eq = Eq.monteCarlo(h.holes[me], h.board, spot.ranges.map(function (r) { return r.w; }), 900, new P.RNG(P.hashSeed('coach' + h.id + '|' + s.v.hand.actions.length)), null).eq; } catch (e) { eq = null; }
    }
    var name = opps.length === 1 ? A.rec.names[opps[0]] : null;
    var agg = -1; for (i = h.actions.length - 1; i >= 0; i--) { var x = h.actions[i]; if (x.seat >= 0 && x.seat !== me && (x.type === 'raise' || x.type === 'bet')) { agg = x.seat; break; } }
    var tseat = opps.length === 1 ? opps[0] : agg >= 0 && opps.indexOf(agg) >= 0 ? agg : -1;
    var T = v.tour && P.Tourney ? P.Tourney.situation(v, me) : null;
    return { L: L, bb: bb, opps: opps, n: opps.length, name: name, who: name || (opps.length + ' opponents'), effBB: eff / bb, spr: h.street > 0 ? (eff - h.p[me].bet) / Math.max(1, L.pot) : null,
      pos: pos, ip: ip, eq: eq, need: needOf(v, me), hand: handDesc(h.holes[me], h.board), tex: texWord(h.board),
      tend: tseat >= 0 ? tendency(A.view.stats, tseat, A.rec.names[tseat]) : '', T: T, aggName: agg >= 0 ? A.rec.names[agg] : null };
  }
  function cap(x) { return x.charAt(0).toUpperCase() + x.slice(1); }
  function where(F, street) {
    var parts = [];
    if (F.pos) parts.push(F.pos);
    if (street > 0 && F.ip !== null) parts.push(F.ip ? 'in position' : 'out of position');
    parts.push(bbn(F.effBB) + 'bb deep');
    if (street > 0 && F.n > 1) parts.push(F.n + '-way');
    if (F.T && (F.T.M < 10 || F.T.bubble)) parts.push(F.T.bubble ? 'on the bubble' : 'M ' + F.T.M.toFixed(0));
    return parts.join(', ');
  }
  function reason(A, s, spot, D, L, acts, pr, evb, best, fb) {
    var F = context(A, s, spot), h = s.v.hand, st = h.street, out = '';
    if (st === 0) out = reasonPre(F, s, spot, D, L);
    else out = reasonPost(F, s, spot, D, L, acts, pr, evb, best, fb);
    D.where = cap(where(F, st)); D.eq = F.eq; D.handTxt = F.hand;
    if (D.did === 'fold' && L.toCall === 0) out = 'Never fold when you can check for free: checking costs nothing and keeps your chance to win the pot. ' + out;
    return out;
  }
  function reasonPre(F, s, spot, D, L) {
    var h = s.v.hand, bb = F.bb, me = h.toAct, label = C.CLASS_LABEL[spot.cls], raised = h.raises > 0, sub = '', bk = D.bestKind, ok = D.verdict === 'good' || D.verdict === 'close';
    var pb = 0; try { pb = P.Model.playersBehindAt(h, me, h.actions.length); } catch (e) { pb = 0; }
    var behind = pb > 0 ? ' with ' + pb + ' player' + (pb > 1 ? 's' : '') + ' still to act behind you' : '';
    var who = F.aggName || 'the raiser', pfam = D.famP;
    if (D.verdict === 'close' && D.bestKind && D.bestKind !== D.did && !(D.bestKind === 'call' && D.did === 'check')) {
      sub = 'Close: the best play is usually to ' + ({ fold: 'fold', check: 'check', call: 'call', raise: 'raise', allin: 'go all-in' })[D.bestKind] + ' with ' + label + ', but ' + (D.loss !== undefined && D.loss > 0.05 ? 'your play gives up only about ' + D.loss.toFixed(1) + 'bb' : 'by its own numbers your play does about as well') + ', so either is fine.';
      if (spot.facingAllIn) sub += ' Calling ' + bbs(L.toCall, bb) + ' all-in only pays if you win at least ' + pct(F.need) + ' of the time' + (spot.bf > 1.02 ? ' (more with these payouts: bubble factor ' + spot.bf.toFixed(2) + ')' : '') + '.';
    } else if (spot.facingAllIn) {
      sub = 'Calling ' + bbs(L.toCall, bb) + ' all-in only pays if you win at least ' + pct(F.need) + ' of the time against the hands ' + who + ' goes all-in with' + (spot.bf > 1.02 ? ', more with these payouts: a lost all-in costs ' + spot.bf.toFixed(2) + 'x what a won one gains' : '') + '. ' +
        (ok ? (D.did === 'fold' ? label + ' does not have that often enough: folding is fine.' : label + ' does well enough against it: calling is fine.') : bk === 'fold' ? label + ' is not strong enough against that range.' : label + ' is strong enough to call.');
    } else if (!raised && L.toCall === 0) { // the big blind's option after limps
      sub = ok ? (D.did === 'check' ? 'Nobody raised, so you see the flop for free; ' + label + ' is not strong enough to raise the limpers.' : label + ' is strong enough to raise the limpers.') : bk === 'check' ? 'Raising ' + label + ' here mostly gets called by better hands or folds out worse ones: take the free flop.' : label + ' is strong enough to raise the limpers and play a bigger pot.';
    } else if (!raised) {
      if (ok && D.did === 'fold') sub = label + ' is too weak to play from ' + (F.pos || 'here') + behind + '.';
      else if (ok && D.did === 'call') sub = pfam.pass >= 0.1 ? (me === h.sbSeat || /SB/.test(F.pos) ? 'Completing the small blind (calling the extra half blind) with ' + label + ' is a fine play here: the big blind still has to act, but you get a cheap look at the flop.' : 'Limping with ' + label + ' is a reasonable play here.') : 'Close: ' + D.best + ' is slightly better, but limping costs little here.';
      else if (ok) sub = label + ' is a profitable ' + (D.did === 'allin' ? 'shove' : 'open') + ' from ' + (F.pos || 'here') + behind + '.';
      else if (bk === 'fold') sub = label + ' loses money played from ' + (F.pos || 'here') + behind + '; folding costs nothing.';
      else if (D.did === 'call' && pfam.pass < 0.1) sub = 'Limping (just calling) is a weak play here: ' + label + ' is a raise.';
      else if (D.verdict === 'size') sub = 'Raising is right, and the best size is ' + bbs(spot.myTo, bb) + (D.size && D.size.bigger ? ': a bigger raise wins the blinds more often and builds a pot with a good hand' : ': a smaller raise risks less and still wins the blinds as often') + '.';
      else sub = label + ' wins more than it costs to play from ' + (F.pos || 'here') + ': ' + (D.did === 'fold' ? 'folding gives that up' : 'the right play is to ' + D.best) + '.';
      if (F.effBB <= 12) sub += ' At ' + bbn(F.effBB) + 'bb deep it is close to jam-or-fold.';
    } else {
      var lvl = h.raises === 1 ? 'raise' : h.raises === 2 ? '3-bet' : '4-bet';
      var isBB = me === h.bbSeat;
      if (ok) sub = D.did === 'fold' ? label + ' does not do well enough against ' + who + '\'s ' + lvl + ': folding is fine.' : D.did === 'call' ? label + ' is good enough to call ' + who + '\'s ' + lvl + (isBB ? ', helped by the big blind discount' : '') + '.' : label + ' is strong enough to re-raise ' + who + '\'s ' + lvl + '.';
      else if (bk === 'fold') sub = 'Against ' + who + '\'s ' + lvl + ' ' + label + ' does not do well enough to continue' + (isBB ? ', even with the big blind discount' : '') + '.';
      else if (bk === 'raise' || bk === 'allin') sub = label + ' is strong enough to re-raise ' + who + '\'s ' + lvl + (bk === 'allin' ? ' all-in' : '') + ' for value.';
      else if (D.verdict === 'size') sub = 'Re-raising is right, and the best size is ' + bbs(spot.myTo, bb) + '.';
      else sub = label + ' is good enough to continue against the hands ' + who + ' raises with, but ' + (D.did === 'fold' ? 'not to fold' : 'as a call, not a re-raise') + '.';
    }
    if (spot.model && D.ev && bk) {
      var bestM = null; Object.keys(spot.model).forEach(function (t) { if (bestM === null || spot.model[t] > spot.model[bestM]) bestM = t; });
      if (bestM && bestM !== bk.charAt(0) && !(bestM === 'c' && bk === 'check')) sub += ' Against how these players have been playing, ' + ({ f: 'folding', c: 'calling', r: 'raising', a: 'going all-in' })[bestM] + ' does even better.';
    }
    if (F.tend && raised) sub += ' ' + cap(F.tend) + '.';
    return sub.trim();
  }
  function yours(hd) { return /^(just|only)/.test(hd) ? 'your hand (' + hd + ')' : 'your ' + hd.replace(/^(a|an|the) /, ''); }
  /* why an action is right here, from the engine's point of view (k: fold | check | call | bet | raise | allin) */
  function explain(F, k, L, D) {
    var eqs = F.eq !== null ? 'about a ' + pct(F.eq) + ' chance to win' : 'an unknown chance to win', vs = F.n === 1 ? F.name + '\'s likely hands' : 'their likely hands';
    var price = L.toCall > 0 ? 'calling ' + bbs(L.toCall, F.bb) + ' only pays if you win at least ' + pct(F.need) + ' of the time' : '', tend = F.tend ? '; ' + F.tend : '';
    var tex = F.tex ? 'this ' + F.tex + ' board' : 'this board', wet = F.tex === 'wet' || F.tex === 'very wet' || F.tex === 'monotone' || F.tex === 'flush-possible', draw = /draw|gutshot/.test(F.hand);
    var eq = F.eq === null ? 0.45 : F.eq;
    var later = F.street < 3 ? (F.ip ? 'in position, with cards to come' : 'with cards to come') : '';
    if (k === 'fold') return F.eq !== null && F.eq >= F.need ? cap(price) + ' and ' + yours(F.hand) + ' has ' + eqs + ' against ' + vs + ' right now, but ' + (F.ip === false ? 'out of position ' : '') + 'it rarely gets to the end of the hand: bets on later cards usually force you to fold' + tend + '.'
      : cap(price) + ', but against ' + vs + ' ' + yours(F.hand) + ' has only ' + eqs + tend + '.';
    if (k === 'call') return (F.eq !== null && F.eq < F.need && later ? cap(price) + ' on pot odds alone and ' + yours(F.hand) + ' has ' + eqs + ' now, but ' + later + ' it wins enough later (improving, or catching bluffs) to call'
      : F.eq !== null && F.eq < F.need ? cap(price) + '; ' + yours(F.hand) + ' has ' + eqs + ', but ' + (F.n === 1 ? F.name + ' bluffs' : 'they bluff') + ' often enough here for the call to pay'
      : 'The price is right: ' + price + ', and ' + yours(F.hand) + ' has ' + eqs + ' against ' + vs) + tend + '.' +
      (eq >= 0.6 && L.canRaise ? ' Calling keeps ' + (F.n === 1 ? F.name + '\'s' : 'their') + ' bluffs and weaker hands in.' : '');
    if (k === 'check') {
      if (eq >= 0.62) return wet ? 'Strong hand (' + F.hand + ', ' + eqs + '), but a bet here mostly folds out the hands you beat and gets called by the few that beat you or draw well; checking keeps ' + (F.n === 1 ? F.name + '\'s' : 'their') + ' bluffs and weaker hands in' + tend + '.'
        : 'Strong hand (' + F.hand + ', ' + eqs + '), but on ' + tex + ' few of ' + vs + ' can call a bet; checking lets them bluff or catch up (slow-playing)' + tend + '.';
      if (eq >= 0.33) return 'Medium strength (' + F.hand + ', ' + eqs + '): a bet mostly gets called by better hands and folds out worse ones, so checking keeps the pot small while your hand can still win at the end.';
      return 'Not much to bet with (' + F.hand + ', ' + eqs + ')' + (F.n > 1 ? ' and ' + F.n + ' opponents: someone usually has something' : F.tend && /rarely folds/.test(F.tend) ? ', and ' + F.tend : ': ' + vs + ' hold enough to call') + '. Check and give up unless you improve.';
    }
    var verb = k === 'allin' ? 'go all-in' : L.toCall > 0 ? 'raise' : 'bet';
    if (eq >= 0.55) return cap(yours(F.hand)) + ' is ahead of most of ' + vs + ' (' + eqs + '): ' + verb + ' so worse hands pay you' + (wet && F.street < 3 ? ' and draws pay to see the next card' : '') + (F.spr !== null && F.spr < 1.5 ? '; with so little behind, get the chips in now' : '') + '.';
    if (eq < 0.38) return cap(yours(F.hand)) + ' rarely wins if the hand is played to the end (' + eqs + '), so it does best as a ' + (draw && F.street < 3 ? 'semi-bluff: the bet can win the pot now and you can still improve' : 'bluff: it wins when ' + (F.n === 1 ? F.name + ' folds' : 'they fold')) + (F.tend && /folds to bets/.test(F.tend) ? ', and ' + F.tend : '') + '.';
    if (F.street >= 3) return 'With ' + F.hand + ' (' + eqs + ') a ' + (L.toCall > 0 ? 'raise' : 'bet') + (k === 'allin' ? ' all-in' : '') + ' gets paid: enough of ' + vs + ' are worse hands that will call, and checking lets them see the end of the hand for free.';
    return 'With ' + F.hand + ' (' + eqs + ') a ' + (L.toCall > 0 ? 'raise' : 'bet') + (k === 'allin' ? ' all-in' : '') + ' protects your hand: on ' + tex + ' many of ' + vs + ' can still outdraw you, and some worse hands call.';
  }
  function reasonPost(F, s, spot, D, L, acts, pr, evb, best, fb) {
    F.street = s.v.hand.street;
    var uk = kindWord(acts[spot.user], L, F.street), out;
    if (D.verdict === 'size') {
      out = (L.toCall > 0 ? 'Raising' : 'Betting') + ' was right, but ' + (D.size.bigger ? 'bigger is better here: the hands that call a small bet mostly call a bigger one too' + ((F.tex === 'wet' || F.tex === 'very wet') && F.street < 3 ? ', and it charges the draws' : '') + (F.spr !== null && F.spr < 4 && !/^all-in/.test(D.size.best) ? '; with ' + bbn(F.spr) + 'x the pot behind it also sets up an all-in' : '')
        : 'a smaller bet does the same job for less: what folds to the big bet folds to a small one too, and you lose less when a better hand calls') + '. The best size was ' + D.size.best + '.';
    } else if (D.verdict === 'good') out = explain(F, uk === 'check' || uk === 'call' || uk === 'fold' ? uk : uk, L, D);
    else if (D.verdict === 'close') out = 'Close spot: ' + (D.userP >= 0.05 ? 'both ' + D.best + ' and ' + (uk === 'allin' ? 'all-in' : uk) + ' are reasonable' : D.best + ' is slightly better') + (D.loss !== undefined && D.loss > 0.05 ? ', but your play gives up only about ' + D.loss.toFixed(1) + 'bb' : ', and your play does about as well') + ', so either is fine. ' + explain(F, D.bestKind, L, D);
    else out = explain(F, D.bestKind, L, D);
    if (D.size && D.size.show && D.verdict !== 'size' && D.size.tag !== 'about right' && D.verdict !== 'mistake') out += ' Your size was ' + D.size.tag + ': the best size was ' + D.size.best + '.';
    return out;
  }

  /* ------------------------------------------------------------------ the hand's headline */
  /* ds: one entry per decision (engine or quick). The single most costly mistake by EV, else "played well". */
  function headline(ds) {
    var worst = null;
    ds.forEach(function (d) {
      if (!d || (d.verdict !== 'mistake' && d.verdict !== 'size')) return;
      var c = d.cost === null || d.cost === undefined ? 0.01 : d.cost;
      if (!worst || c > worst.c) worst = { d: d, c: c };
    });
    if (!worst) return { ok: true, text: 'You played this hand well' };
    var d = worst.d, amt = d.cost !== null && d.cost !== undefined ? ': about ' + bbn(d.cost) + 'bb' : '';
    // always the concrete play with its size (d.best is sized for engine answers; P.Review sizes quick estimates)
    var best = d.bestText || d.best || d.bestKind;
    if (d.verdict === 'size') return { ok: false, text: cap(STREET[d.street]) + ': ' + best + ' (' + (d.size && d.size.bigger ? 'bigger' : 'smaller') + ' than yours)' + amt, d: d };
    return { ok: false, text: cap(STREET[d.street]) + ': ' + best + ' (you ' + (PAST[d.did] || d.did) + ')' + amt, d: d };
  }

  P.Coach = { CFG: CFG, needOf: needOf, note: note, end: end, plan: plan, analyseSync: analyseSync, analyseAsync: analyseAsync, afterHand: afterHand, headline: headline,
    judge: judge, handDesc: handDesc, _View: View };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
