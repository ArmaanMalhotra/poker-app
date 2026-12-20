/* Hand tracker: every finished hand becomes one row of the owner's Google Sheet (tracker/Code.gs, a Google Apps Script
   web app; set-up steps in tracker/README.md).
   - Tabs: "Hands" (one readable row per hand: cards, position, every street's actions in bb, result, grades of your
     decisions), "Sessions" (one row per finished day or tournament) and "Raw" (the full hand record as JSON, for
     analysis scripts).
   - Rows are built here (pure functions, tested by sim/test_tracker.js); the script only appends them under the
     matching column headers, so new columns can be added here without touching the sheet.
   - Sending: finished hands wait in a small localStorage queue and go out in batches (fetch, no-cors, text/plain, which
     Apps Script accepts without a CORS preflight); whatever is left goes with sendBeacon when the page is hidden. A send
     that fails stays queued for the next try. Nothing is sent from localhost, file://, test URLs, or when the player
     unticks "Share hand histories" in Settings.
   - No personal data: the player is "You" plus a random install id, and an optional name they type in Settings. */
(function (P) {
  'use strict';
  // The Apps Script web app URL ("Deploy > New deployment > Web app", ending in /exec). Empty = tracker off.
  var ENDPOINT = '';
  var VERSION = '2026-12-20';
  var QUEUE_KEY = 'pokerPractice.trackerQueue', SENT_KEY = 'pokerPractice.trackerSent', QUEUE_MAX = 400, BATCH = 25, RAW_MAX = 45000;
  var STREETS = ['Preflop', 'Flop', 'Turn', 'River'];
  var SUIT = { s: '\u2660', h: '\u2665', d: '\u2666', c: '\u2663' };
  var TIER = { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced', elite: 'Elite', mixed: 'Mixed' };

  /* ---------- pure: hand record (Game.handRecord) -> rows ---------- */
  function card(c) { return c ? c.slice(0, -1).replace('T', '10') + (SUIT[c.slice(-1)] || c.slice(-1)) : ''; }
  function cards(a) { return (a || []).map(card).join(' '); }
  function num(x) { return Math.round(x * 100) / 100; }
  function utc(iso) { return (iso || new Date().toISOString()).replace('T', ' ').slice(0, 19); } // Sheets reads this as a date-time
  function tierName(t) { return TIER[t] || t || ''; }

  function handRow(rec, ctx) {
    ctx = ctx || {};
    var bb = rec.blinds[1] || 1, hero = null, pos = {};
    rec.players.forEach(function (p) { pos[p.seat] = p.position; if (p.human) hero = p; });
    if (!hero) return null; // a hand dealt after you busted (spectating)
    var who = function (seat) { return (pos[seat] ? pos[seat] + ' ' : '') + (seat === hero.seat ? 'You' : nameOf(rec, seat)); };
    var streets = ['', '', '', ''], b = rec.board || [], think = [], showdown = false;
    rec.actions.forEach(function (a) {
      if (a.type === 'deal') return;
      var t = null;
      if (a.type === 'fold' || a.type === 'check') t = a.type;
      else if (a.type === 'call') t = 'call ' + num(a.add / bb);
      else if (a.type === 'bet') t = 'bet ' + num(a.to / bb);
      else if (a.type === 'raise') t = 'raise to ' + num(a.to / bb);
      else if (a.type === 'straddle') t = 'straddle ' + num(a.to / bb);
      if (!t) return; // blinds, antes, uncalled bets returned
      if (a.allIn && a.type !== 'fold' && a.type !== 'check') t += ' (all-in)';
      var s = Math.max(0, Math.min(3, a.street));
      streets[s] += (streets[s] ? ', ' : '') + who(a.seat) + ' ' + t;
      if (a.human && typeof a.human.thinkMs === 'number') think.push(a.human.thinkMs);
    });
    var res = rec.result || {}, pot = 0;
    (res.pots || []).forEach(function (p) { pot += p.amount; });
    showdown = !res.uncontested && (res.shown || []).length > 0;
    var heroNet = typeof hero.net === 'number' ? hero.net : (rec.nets || [])[hero.seat] || 0;
    var winners = (res.winners || []).map(function (w) { return (w.seat === hero.seat ? 'You' : w.name) + (w.hand ? ' (' + w.hand + ')' : ''); });
    var shown = rec.players.filter(function (p) { return !p.human && (res.shown || []).indexOf(p.seat) >= 0; })
      .map(function (p) { return nameOf(rec, p.seat) + ' ' + cards(p.hole); });
    var gr = gradeSummary(ctx.grades || []);
    var opp = rec.players.filter(function (p) { return !p.human; })
      .map(function (p) { return p.name + ' (' + [tierName(p.tier), p.archetype].filter(Boolean).join(', ') + ')'; });
    return {
      'Time (UTC)': utc(rec.time), 'Player': ctx.player || '', 'Name': ctx.name || '', 'Session': ctx.session || '',
      'Game': ctx.game || '', 'Table': tierName(ctx.mode), 'Players': rec.players.length, 'Hand #': rec.hand, 'Level': rec.level || '',
      'Blinds': rec.blinds[0] + '/' + rec.blinds[1] + (rec.blinds[2] ? ' ante ' + rec.blinds[2] : ''),
      'Position': hero.position, 'Cards': cards(hero.hole), 'Stack (bb)': num(hero.startStack / bb),
      'Board': [cards(b.slice(0, 3)), cards(b.slice(3, 4)), cards(b.slice(4, 5))].filter(Boolean).join(' | '), 'Preflop': streets[0], 'Flop': streets[1], 'Turn': streets[2], 'River': streets[3],
      'Pot (bb)': num(pot / bb), 'Result (bb)': num(heroNet / bb), 'Result ($)': heroNet,
      'Folded': hero.folded ? 'Yes' : 'No', 'Showdown': showdown ? 'Yes' : 'No', 'Winner': winners.join(', '), 'Shown cards': shown.join(', '),
      'Decisions graded': gr.n, 'Mistakes': gr.bad, 'bb lost to mistakes': gr.sev, 'Worst mistake': gr.worst,
      'Avg think (s)': think.length ? num(think.reduce(function (a, b) { return a + b; }, 0) / think.length / 1000) : '',
      'Learn mode': ctx.learn ? 'On' : 'Off', 'Opponents': opp.join(', '), 'App version': VERSION
    };
  }
  function nameOf(rec, seat) { for (var i = 0; i < rec.players.length; i++) if (rec.players[i].seat === seat) return rec.players[i].name; return 'Seat ' + seat; }

  /* the decisions Learn's quick grade made for this hand (P.Rating.onGrade): count, mistakes, bb given up, the worst one */
  function gradeSummary(ds) {
    var n = 0, bad = 0, sev = 0, worst = null;
    ds.forEach(function (d) {
      if (P.Rating && P.Rating.counts && !P.Rating.counts(d)) return; // easy folds / free checks don't count, as in the rating
      n++;
      if (d.ok) return;
      bad++; sev += d.sev || 0;
      if (!worst || (d.sev || 0) > (worst.sev || 0)) worst = d;
    });
    return {
      n: n, bad: bad, sev: n ? num(sev) : '',
      worst: worst ? STREETS[Math.max(0, Math.min(3, worst.street))] + ': you ' + worst.did + (worst.best ? ', better ' + worst.best : '') + ' (~' + num(worst.sev || 0) + ' bb)' : ''
    };
  }

  /* a finished day / tournament (Game.dayRecord) -> one Sessions row */
  function sessionRow(day, ctx) {
    ctx = ctx || {};
    var e = day.result || {}, bb = (day.stakes && day.stakes.bb) || (day.blinds && day.blinds[1]) || 1, s = day.humanStats || {};
    var pct = function (a, b) { return b ? Math.round(100 * a / b) : ''; };
    return {
      'Time (UTC)': utc(day.exportedAt), 'Player': ctx.player || '', 'Name': ctx.name || '', 'Session': day.seed || '', 'Date': e.date || day.date || '',
      'Game': gameName(day.tableFormat, day.tournament), 'Table': tierName(day.mode), 'Players': day.numPlayers || '', 'Hands': e.hands || (day.hands || []).length,
      'Result ($)': typeof e.result === 'number' ? e.result : '', 'Result (bb)': typeof e.result === 'number' && gameName(day.tableFormat, day.tournament) === 'Day' ? num(e.result / bb) : '', // tournaments: the result is prize minus buy-in
      'Finish': e.reason || '', 'Place': e.place || '', 'Prize': e.prize || '',
      'VPIP %': pct(s.vpip, s.hands), 'PFR %': pct(s.pfr, s.hands), '3-bet %': pct(s.threeBet, s.threeBetOpp), 'Went to showdown %': pct(s.wtsd, s.sawFlop),
      'Opponents': (e.bots || day.bots || []).map(function (b) { return b.name + ' (' + [tierName(b.tier), b.label].filter(Boolean).join(', ') + ')'; }).join(', '),
      'App version': VERSION
    };
  }
  function gameName(format, tour) { return tour || format === 'tourney' ? 'Tournament' : 'Day'; }

  /* the full record for the Raw tab: one Sheets cell holds at most 50,000 characters, so the bots' option lists, notes
     and solver details are dropped first if needed */
  function rawJSON(rec, ctx) {
    var o = { player: ctx && ctx.player, session: ctx && ctx.session, mode: ctx && ctx.mode, game: ctx && ctx.game, grades: ctx && ctx.grades, hand: rec };
    var s = JSON.stringify(o);
    if (s.length <= RAW_MAX) return s;
    var c = JSON.parse(s);
    ['options', 'notes', 'solver', 'probs'].some(function (f) {
      c.hand.actions.forEach(function (a) { if (a.bot) delete a.bot[f]; });
      s = JSON.stringify(c); return s.length <= RAW_MAX;
    });
    return s.length <= RAW_MAX ? s : s.slice(0, RAW_MAX); // still too big: truncated (the Hands row is complete anyway)
  }

  /* ---------- browser: queue and send ---------- */
  var env = null, grades = {}, inFlight = false;
  function store() { try { return window.localStorage; } catch (e) { return null; } }
  function readJSON(k, d) { var ls = store(); try { var v = ls && ls.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function writeJSON(k, v) { var ls = store(); try { if (ls) ls.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full: the tracker is best-effort */ } }

  function enabled() {
    if (!ENDPOINT || !env || typeof location === 'undefined') return false;
    var st = env.settings();
    if (!st || st.shareLogs === false) return false;
    if (!/^https?:$/.test(location.protocol) || /humantest|autotest|notrack/.test(location.search)) return false;
    return !/^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/.test(location.hostname);
  }
  function context(g) {
    var st = env.settings();
    if (!st.installId) { st.installId = Math.random().toString(36).slice(2, 12); env.save(); }
    return { player: st.installId, name: (st.trackerName || '').slice(0, 40), session: g.seed, mode: g.mode, game: gameName(g.format, g.tour), learn: !!st.learn };
  }

  /* called after every finished hand (ui.js persistDayLog): queues any hands of this session not sent yet */
  function syncHands(g) {
    if (!enabled() || !g || !g.dayLog || !g.dayLog.length) return;
    var sent = readJSON(SENT_KEY, {}), last = sent[g.seed] || 0, ctx = context(g), q = readJSON(QUEUE_KEY, []), added = false;
    g.dayLog.forEach(function (rec) {
      if (rec.hand <= last) return;
      last = rec.hand;
      var c = { player: ctx.player, name: ctx.name, session: ctx.session, mode: ctx.mode, game: ctx.game, learn: ctx.learn, grades: grades[rec.hand] || [] };
      delete grades[rec.hand];
      var row = handRow(rec, c);
      if (row) { q.push({ k: 'h', row: row, raw: rawJSON(rec, c) }); added = true; }
    });
    var keep = {}; keep[g.seed] = last; // only the current session needs remembering
    writeJSON(SENT_KEY, keep);
    if (added) { writeJSON(QUEUE_KEY, q.slice(-QUEUE_MAX)); flush(); }
  }
  /* called when a day or tournament ends (ui.js exportDay) */
  function noteDay(g, day) {
    if (!enabled() || !day) return;
    syncHands(g);
    var q = readJSON(QUEUE_KEY, []);
    q.push({ k: 's', row: sessionRow(day, context(g)) });
    writeJSON(QUEUE_KEY, q.slice(-QUEUE_MAX));
    flush();
  }
  function payload(items) {
    return JSON.stringify({ format: 'poker-tracker-v1', hands: items.filter(function (i) { return i.k === 'h'; }).map(function (i) { return { row: i.row, raw: i.raw }; }),
      sessions: items.filter(function (i) { return i.k === 's'; }).map(function (i) { return i.row; }) });
  }
  function flush() {
    if (inFlight || !enabled() || typeof fetch !== 'function') return;
    var q = readJSON(QUEUE_KEY, []);
    if (!q.length) return;
    var batch = q.slice(0, BATCH);
    inFlight = true;
    fetch(ENDPOINT, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: payload(batch) })
      .then(function () {
        var now = readJSON(QUEUE_KEY, []);
        writeJSON(QUEUE_KEY, now.slice(batch.length)); // only this tab appends, and always at the end
        inFlight = false;
        if (now.length > batch.length) setTimeout(flush, 1500);
      }, function () { inFlight = false; }); // offline: stays queued
  }
  function beaconRest() {
    if (!enabled() || !navigator.sendBeacon) return;
    var q = readJSON(QUEUE_KEY, []);
    if (!q.length || inFlight) return;
    var batch = q.slice(0, BATCH);
    if (navigator.sendBeacon(ENDPOINT, new Blob([payload(batch)], { type: 'text/plain;charset=utf-8' }))) writeJSON(QUEUE_KEY, q.slice(batch.length));
  }

  function init(e) {
    env = e;
    if (P.Rating && P.Rating.onGrade) P.Rating.onGrade({
      on: enabled,
      note: function (g, act, d) { var id = g.state.hand.id; (grades[id] = grades[id] || []).push({ street: d.street, did: d.did, best: d.best, ok: d.ok, sev: d.sev }); }
    });
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') beaconRest(); });
    setTimeout(flush, 3000); // hands left over from last visit
  }

  P.Tracker = { ENDPOINT: function () { return ENDPOINT; }, VERSION: VERSION, handRow: handRow, sessionRow: sessionRow, rawJSON: rawJSON, gradeSummary: gradeSummary, card: card,
    init: init, syncHands: syncHands, noteDay: noteDay, flush: flush, _payload: payload };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
