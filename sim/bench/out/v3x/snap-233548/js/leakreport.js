/* Session leak report (flag P.Features.leakReport): every decision of yours graded Perfect / OK / Mistake / Blunder by
   the bb it gave up, today's totals and error rate, and your three biggest leaks by category with a tip each, plus a
   short trend of the last 7 days.
   - The grade comes from the same per-decision hook as the rating (P.Rating.onGrade: Learn's quick grade, made before
     the action from what you could see). When Learn mode's engine review analyses the hand, its price replaces the
     quick estimate (P.Learn._review); otherwise the quick estimate's severity is used.
   - Easy decisions (folding junk preflop, the free check in the big blind) are not counted, as in the rating.
   - The category comes from the spot as you saw it: street, position, whether you were facing a bet, a 3-bet or an
     all-in, your stack, and whether you were the preflop raiser (js/review.js facts: your own cards and public info only).
   The collector here also hands every finished decision to the mistakes deck (js/deck.js), when that flag is on.
   Saved under its own localStorage key. Everything above the UI part is pure (tested by sim/test_features.js). */
(function (P) {
  'use strict';
  var GRADES = [['perfect', 'Perfect'], ['ok', 'OK'], ['mistake', 'Mistake'], ['blunder', 'Blunder']];
  var PERFECT_BB = 0.05, OK_BB = 0.5, BLUNDER_BB = 2, DAYS = 7, CLOSE_MAX = 0.45;
  var CATS = {
    open: ['Preflop opens', 'Open-raise the hands on your position\'s chart and fold the rest: opening too wide from early seats, or limping, leaks a little every hand.'],
    vsopen: ['Facing opens', 'Against a raise, 3-bet your best hands, call with hands that play well after the flop (pairs, suited connectors, good suited aces) and fold the rest.'],
    bbdef: ['BB defence', 'In the big blind you already have 1bb in, so defend wide against small late-position opens, but fold weak offsuit hands against early or large raises.'],
    vs3bet: ['Facing 3-bets', 'A 3-bet range is strong: continue with premium pairs, big aces and good suited hands, and let go of the light hands you opened with.'],
    shove: ['Short-stack shoves', 'At 15bb or less play jam-or-fold: shove the chart\'s range (wider the fewer players behind) and avoid small raises you would have to fold to a shove.'],
    allin: ['Calling all-ins', 'Before calling an all-in, compare your equity against their shoving range with the price: call when you win more often than the pot odds need, never on hope.'],
    cbet: ['Flop c-bets', 'As the preflop raiser, c-bet small on dry boards where your range is stronger, and check more on wet, connected boards and into several players.'],
    bets: ['Flop and turn bets', 'Bet when worse hands call or better hands fold; with medium hands check to keep the pot small, and keep barrelling only with value or real equity.'],
    facebet: ['Facing flop and turn bets', 'Facing a bet, weigh your hand and your outs against the price: continue with pairs and good draws, fold weak hands that rarely improve.'],
    rivcall: ['River calls', 'On the river your hand cannot improve: call when you beat enough of their bluffs to pay the pot odds, and fold bluff-catchers against players who rarely bluff.'],
    rivbet: ['River bets', 'On the river bet for value with hands worse ones will call, bluff with hands that cannot win at showdown, and check the hands in between.']
  };

  /* bb given up -> grade index 0..3 */
  function gradeOf(cost) { return cost < PERFECT_BB ? 0 : cost < OK_BB ? 1 : cost < BLUNDER_BB ? 2 : 3; }
  /* the cost of a decision in bb: the engine's price when it has one (e), else the quick grade's severity (q) */
  function costOf(q, e) {
    if (e) {
      if (e.verdict === 'good') return 0;
      if (e.verdict === 'close') return typeof e.loss === 'number' && isFinite(e.loss) ? Math.max(0, Math.min(CLOSE_MAX, e.loss)) : 0.2;
      if (typeof e.cost === 'number' && isFinite(e.cost)) return Math.max(0, e.cost);
      return q && !q.ok && q.sev >= OK_BB ? q.sev : 1; // an unpriced engine mistake
    }
    return !q || q.ok ? 0 : Math.max(0, q.sev || 0);
  }
  /* x = { street, toCall, facingAllIn, isBB, raises, effBB, pfr } -> category id */
  function catOf(x) {
    if (x.toCall > 0 && x.facingAllIn) return 'allin';
    if (x.street === 0) {
      if (x.effBB <= 15 && x.raises <= 1) return 'shove';
      if (x.raises >= 2) return 'vs3bet';
      if (x.raises === 1) return x.isBB ? 'bbdef' : 'vsopen';
      return 'open';
    }
    if (x.street === 3) return x.toCall > 0 ? 'rivcall' : 'rivbet';
    if (x.toCall > 0) return 'facebet';
    return x.street === 1 && x.pfr ? 'cbet' : 'bets';
  }
  function blankDay(date) { return { date: date, n: 0, g: [0, 0, 0, 0], lost: 0, badLost: 0, cats: {} }; }
  function blank() { return { v: 1, days: [] }; }
  /* add one graded decision { cost, cat } to the store's day */
  function add(store, date, item) {
    var days = store.days, d = days[days.length - 1];
    if (!d || d.date !== date) { d = blankDay(date); days.push(d); while (days.length > DAYS) days.shift(); }
    var gi = gradeOf(item.cost), c = d.cats[item.cat] || (d.cats[item.cat] = { n: 0, bad: 0, lost: 0 });
    d.n++; d.g[gi]++; d.lost += item.cost; c.n++; c.lost += item.cost;
    if (gi >= 2) { d.badLost += item.cost; c.bad++; }
    return gi;
  }
  /* a day's report: counts, error rate, bb lost and the top 3 leaks (categories by bb lost) */
  function report(d) {
    d = d || blankDay('');
    var leaks = Object.keys(d.cats).map(function (k) { var c = d.cats[k]; return { id: k, name: (CATS[k] || [k])[0], tip: (CATS[k] || ['', ''])[1], n: c.n, bad: c.bad, lost: c.lost }; })
      .filter(function (c) { return c.lost >= PERFECT_BB; })
      .sort(function (a, b) { return b.lost - a.lost || b.bad - a.bad; }).slice(0, 3);
    return { n: d.n, g: d.g.slice(), lost: d.lost, badLost: d.badLost, errRate: d.n ? (d.g[2] + d.g[3]) / d.n : 0, leaks: leaks };
  }

  /* ---------------------------------------------------------------- collector (shared with the mistakes deck) */
  var KEY = 'pokerPractice.leaks', WAIT_MS = 120000, store = null, pend = [];
  function load() { if (!store) { store = P.Storage.getJSON(KEY, null); if (!store || !Array.isArray(store.days)) store = blank(); } return store; }
  function deckOn() { return !!(P.Features.mistakesDeck && P.Deck); }
  function collecting() { return !!(P.Features.leakReport || deckOn()) && !!P.Review; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  /* one decision, before it is applied: your seat view only (others' cards are hidden in it) */
  function note(g, act, d) {
    var h = g.state.hand, me = h.toAct;
    var rec = { id: h.id, seat: me, names: g.state.seats.map(function (s, i) { return i === me ? 'You' : g.bots[i] ? g.bots[i].name : s.name; }), steps: [] };
    rec.steps.push({ v: clone(g.seatView(me)), a: { type: act.type, to: act.to }, me: true });
    var F = P.Review.facts(rec, rec.steps[0]), pfr = false;
    F.h.actions.forEach(function (a) { if (a.street === 0 && a.type === 'raise') pfr = a.seat === me; });
    var cat = catOf({ street: F.street, toCall: F.L.toCall, facingAllIn: F.facingAllIn, isBB: F.isBB, raises: F.raises, effBB: F.effBB, pfr: pfr });
    var e = pend[pend.length - 1];
    if (!e || e.g !== g || e.hid !== h.id) { e = { g: g, hid: h.id, items: [], ended: 0, mode: g.mode }; pend.push(e); while (pend.length > 8) finish(pend.shift(), null); }
    e.items.push({ ai: d.ai, rec: rec, q: { street: d.street, did: d.did, best: d.best, ok: d.ok, sev: d.sev, allIn: d.allIn, what: d.what, why: d.why, eq: d.eq, ai: d.ai, n: d.n, board: d.board, evShown: d.evShown },
      cat: cat, counted: !P.Rating || P.Rating.counts(d) });
  }
  /* a finished hand: grade each decision (engine price if the review has one), add to today, feed the deck */
  function finish(e, R) {
    var date = P.Storage.today(), changed = false;
    e.items.forEach(function (it) {
      var ed = null;
      if (R && R.engine) R.quick.forEach(function (q, i) { if (q.ai === it.ai && R.engine[i]) ed = R.engine[i]; });
      var cost = costOf(it.q, ed), gi = gradeOf(cost);
      if (P.Features.leakReport && it.counted) { add(load(), date, { cost: cost, cat: it.cat }); changed = true; }
      if (gi >= 2 && deckOn() && it.counted) {
        try {
          var row = P.Review.build(it.rec, [ed || P.Learn._quickD(it.q)]).rows[0];
          if (row) P.Deck.add(P.Deck.snapshot(it.rec, row, { cost: cost, grade: gi, src: ed ? 'engine' : 'quick', cat: it.cat, date: date, mode: e.mode }));
        } catch (x) { console.warn('deck snapshot', x); }
      }
    });
    if (changed) P.Storage.setJSON(KEY, store);
  }
  function settle(g, ui) {
    if (!pend.length) return;
    var h = g && g.state.hand, now = Date.now(), learnOn = !!(P.UI && P.UI.settings() && P.UI.settings().learn);
    pend = pend.filter(function (e) {
      var over = e.g !== g || !h || h.id !== e.hid || (h.done && !(ui && ui.hideResult));
      if (!over) return true;
      if (!e.ended) e.ended = now;
      var R = e.g === g && P.Learn && P.Learn._review ? P.Learn._review(e.hid) : null;
      if (R && learnOn && (!R.started || R.pending) && now - e.ended < WAIT_MS) return true; // the engine is still on it
      finish(e, R);
      return false;
    });
  }

  /* ---------------------------------------------------------------- UI */
  function today() { var s = load(), d = s.days[s.days.length - 1]; return d && d.date === P.Storage.today() ? d : null; }
  function bbTxt(x) { return (x >= 9.95 ? Math.round(x) : x.toFixed(1)) + 'bb'; }
  var lineKey = '';
  function render(g, ui) {
    if (collecting() && g) settle(g, ui);
    var el = document.getElementById('leakLine');
    if (!P.Features.leakReport || !g) { if (el) el.remove(); lineKey = ''; return; }
    var r = report(today()), key = [r.n, r.g.join(','), r.badLost.toFixed(1)].join('|');
    if (el && key === lineKey && el.parentNode) return;
    lineKey = key;
    if (!el) {
      var panel = document.getElementById('chipPanel'); if (!panel) return;
      el = document.createElement('button'); el.id = 'leakLine'; el.type = 'button'; el.className = 'optlink leakline';
      el.title = 'Today\'s decisions graded Perfect / OK / Mistake / Blunder, with your biggest leaks';
      el.onclick = function () { open(); };
      panel.appendChild(el);
    }
    el.innerHTML = 'Leak report' + (r.n ? ': ' + (r.g[2] + r.g[3]) + ' mistake' + (r.g[2] + r.g[3] === 1 ? '' : 's') + ' in ' + r.n + ' decisions' : '') + ' &#9656;';
  }
  function trendHTML() {
    var days = load().days.slice(-DAYS);
    if (!days.length) return '';
    var mx = 0; days.forEach(function (d) { mx = Math.max(mx, d.n ? (d.g[2] + d.g[3]) / d.n : 0); });
    return '<h3>Trend: last 7 days</h3><div class="lktrend">' + days.map(function (d) {
      var er = d.n ? (d.g[2] + d.g[3]) / d.n : 0;
      return '<div class="lkday"><span class="lkdate">' + P.UI.esc(d.date.slice(5)) + '</span><span class="lkbar"><i style="width:' + Math.round(100 * er / Math.max(0.05, mx)) + '%"></i></span>' +
        '<span class="lknum">' + Math.round(100 * er) + '%</span><span class="lknum muted">' + d.n + ' dec · −' + bbTxt(d.badLost) + '</span></div>';
    }).join('') + '</div><p class="drnote">Error rate (mistakes and blunders per graded decision) by day; bb lost to mistakes and blunders.</p>';
  }
  var back = null;
  function open(backCb) {
    if (!P.Features.leakReport || !P.UI) return;
    back = backCb || null;
    var r = report(today()), U = P.UI, h = '<div id="leakReport"><div class="drhead"><h2>Leak report · today</h2><span class="drscore">' + r.n + ' graded decisions</span></div>';
    if (!r.n) h += '<p>No graded decisions yet today. Play a few hands: every decision you make is graded by the bb it gives up.</p>';
    else {
      h += '<div class="lkgrades">' + GRADES.map(function (gr, i) { return '<div class="lkg ' + gr[0] + '"><b>' + r.g[i] + '</b><span>' + gr[1] + '</span></div>'; }).join('') + '</div>' +
        '<div class="lkstats"><div><b>' + Math.round(100 * r.errRate) + '%</b><span>error rate</span></div><div><b>−' + bbTxt(r.badLost) + '</b><span>lost to mistakes</span></div><div><b>−' + bbTxt(r.lost) + '</b><span>lost in all</span></div></div>';
      h += '<h3>Biggest leaks</h3>' + (r.leaks.length ? '<ol class="lkleaks">' + r.leaks.map(function (c) {
        return '<li><div class="lkhead"><b>' + U.esc(c.name) + '</b><span class="drev">−' + bbTxt(c.lost) + ' over ' + c.n + ' decision' + (c.n === 1 ? '' : 's') + (c.bad ? ', ' + c.bad + ' mistake' + (c.bad === 1 ? '' : 's') : '') + '</span></div><div class="lktip">' + U.esc(c.tip) + '</div></li>';
      }).join('') + '</ol>' : '<p>No leaks today: every graded decision was within a few hundredths of a big blind of the best play.</p>');
    }
    h += trendHTML();
    var nDeck = P.Deck && P.Features.mistakesDeck ? P.Deck.count() : 0;
    h += '<div class="row-btns">' + (nDeck ? '<button id="lkDeck" class="ghost">Review my mistakes (' + nDeck + ')</button>' : '') + (back ? '<button id="lkBack" class="ghost">Back</button>' : '') + '<button id="lkClose">Close</button></div>' +
      '<p class="drnote">Perfect: about the best play. OK: under 0.5bb given up. Mistake: under 2bb. Blunder: 2bb or more. Priced by Learn mode\'s engine review when it analysed the hand, otherwise by the quick estimate (charts preflop, your equity against their likely hands vs the price after the flop). Easy folds and free checks are not counted.</p></div>';
    U.openModal(h);
    document.getElementById('lkClose').onclick = close;
    if (document.getElementById('lkBack')) document.getElementById('lkBack').onclick = function () { var b = back; back = null; b(); };
    if (document.getElementById('lkDeck')) document.getElementById('lkDeck').onclick = function () { var b = back; P.Deck.open(function () { open(b); }); };
  }
  function close() { back = null; P.UI.closeModal(); }
  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && document.getElementById('leakReport') && !document.getElementById('modal').classList.contains('hidden')) close(); });
    var t = /[?&]leaks=1/.exec(location.search); // screenshot helper: open the report after a few hands
    if (t) setInterval(function () { var g = P.UI && P.UI.game(); if (g && g.state.handNo >= (+((/[?&]leakhands=(\d+)/.exec(location.search) || [])[1]) || 12) && !document.getElementById('leakReport') && !window.__leakShot) { window.__leakShot = true; window.__shotHold = true; open(); } }, 300);
  }
  if (P.Rating && P.Rating.onGrade) P.Rating.onGrade({ on: collecting, note: note });

  P.LeakReport = { GRADES: GRADES, CATS: CATS, gradeOf: gradeOf, costOf: costOf, catOf: catOf, add: add, report: report, blank: blank, render: render, open: open, _settle: settle, _store: function () { return load(); } };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
