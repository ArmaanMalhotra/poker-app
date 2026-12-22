/* localStorage persistence: all-time net, day history and the in-progress day (full game state, saved after
   every action so refreshing can't undo a hand). A "day" is the local calendar day. */
(function (P) {
  'use strict';
  var KEY = 'pokerPractice.v1';
  // A quick table has its own disposable history, rating and drills. The regular
  // table may be open in another tab, so never touch its keys in this mode.
  var demo = typeof location !== 'undefined' && new URLSearchParams(location.search).get('demo') === 'learn';
  var memory = new Map();
  var temporary = {
    getItem: function (k) { return memory.has(k) ? memory.get(k) : null; },
    setItem: function (k, v) { memory.set(k, v); },
    removeItem: function (k) { memory.delete(k); }
  };
  function storage() { return demo ? temporary : localStorage; }
  function clearSave() { storage().removeItem(KEY); }

  function today() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function fresh() { return { netTotal: 0, history: [], current: null, settings: { speed: 1, showMucked: false, sound: false } }; }
  /* a save from an older version or a damaged one must never brick the app: keep what is usable, default the rest */
  function load() {
    var db = null;
    try {
      var raw = storage().getItem(KEY);
      if (raw) db = JSON.parse(raw);
    } catch (e) { console.warn('could not read save', e); }
    if (!db || typeof db !== 'object' || Array.isArray(db)) return fresh();
    if (typeof db.netTotal !== 'number' || !isFinite(db.netTotal)) db.netTotal = 0;
    db.history = Array.isArray(db.history) ? db.history.filter(function (e) { return e && typeof e === 'object' && typeof e.result === 'number' && isFinite(e.result); }) : [];
    if (!db.settings || typeof db.settings !== 'object' || Array.isArray(db.settings)) db.settings = fresh().settings;
    var sp = db.settings.speed; if (typeof sp !== 'number' || !(sp > 0 && sp <= 5)) db.settings.speed = 1;
    if (!db.current || typeof db.current !== 'object') db.current = null;
    return db;
  }
  /* storage full (mostly old day logs): drop the log archive, then the current day's log, so the game itself is
     always saved (otherwise a reload would resume from a stale position) */
  function save(db) {
    var s = JSON.stringify(db);
    for (var k = 0; k < 3; k++) {
      try { storage().setItem(KEY, s); return true; } catch (e) {
        if (k === 0) { try { storage().removeItem(ARCH_KEY); } catch (e2) {} } else if (k === 1) { try { storage().removeItem(LOG_KEY); } catch (e3) {} } else console.warn('could not save', e);
      }
    }
    return false;
  }
  /* stack to settle at */
  function humanSettleStack(gameJSON) {
    // chips already committed to an unfinished hand are lost (closing the tab can't undo a hand)
    return gameJSON.state.seats[gameJSON.humanSeat].stack;
  }
  /* tour (tournaments only): {place, prize, buyIn}. A tournament's result is prize - buy-in, not chips. */
  function settle(db, reason, stackOverride, tour) {
    var cur = db.current;
    if (!cur || cur.settled) return null;
    var stack = stackOverride !== undefined ? stackOverride : humanSettleStack(cur.game);
    // day result is measured against this game's own starting stack (configurable; 1000 for old saves)
    var result = tour ? tour.prize - tour.buyIn : stack - (cur.game.startStack || 1000);
    var st = cur.game.state;
    var entry = {
      date: cur.date, mode: cur.mode, format: tour ? 'tourney' : 'day', result: result, hands: st.handNo, reason: reason, finalStack: stack,
      risingBlinds: !tour && cur.game.sched ? true : undefined, maxBlinds: [st.sb, st.bb],
      // table size and starting stakes (configurable tables; old saves = 5 seats, 25/50, no ante)
      players: st.seats.length, startStack: cur.game.startStack || 1000,
      stakes: [cur.game.sb || 25, cur.game.bb || 50, cur.game.ante || 0],
      place: tour ? tour.place : undefined, prize: tour ? tour.prize : undefined,
      bots: Object.keys(cur.game.bots).map(function (s) {
        var b = cur.game.bots[s];
        return { name: b.name, avatar: b.avatar, label: b.label, tier: b.tier, stack: st.seats[+s].stack, busted: st.seats[+s].busted, tiltEpisodes: b.psyche.tiltEpisodes };
      })
    };
    db.netTotal += result;
    db.history.unshift(entry);
    if (db.history.length > 365) db.history.length = 365;
    cur.settled = true;
    cur.result = entry;
    save(db);
    return entry;
  }

  /* ---- activity logs (training data). Current day: one key, rewritten after each hand. Archive: last few days. */
  var LOG_KEY = 'pokerPractice.dayLog', ARCH_KEY = 'pokerPractice.logArchive', ARCH_DAYS = 5, ARCH_MAX_CHARS = 1500000;
  function saveDayLog(seed, hands) {
    try { storage().setItem(LOG_KEY, JSON.stringify({ seed: seed, hands: hands })); }
    catch (e) { // storage full: keep the most recent half
      try { storage().setItem(LOG_KEY, JSON.stringify({ seed: seed, hands: hands.slice(-Math.floor(hands.length / 2)) })); } catch (e2) {}
    }
  }
  function loadDayLog(seed) {
    try { var o = JSON.parse(storage().getItem(LOG_KEY) || 'null'); if (o && o.seed === seed && Array.isArray(o.hands)) return o.hands; } catch (e) {}
    return [];
  }
  function clearDayLog() { try { storage().removeItem(LOG_KEY); } catch (e) {} }
  function archivedLogs() { try { var a = JSON.parse(storage().getItem(ARCH_KEY) || '[]'); return Array.isArray(a) ? a.filter(function (r) { return r && typeof r === 'object'; }) : []; } catch (e) { return []; } }
  function archiveDayLog(rec) {
    var arr = archivedLogs();
    arr.push(rec);
    while (arr.length > ARCH_DAYS) arr.shift();
    // keep the archive well under the ~5M-character localStorage quota so the game save always fits
    while (arr.length > 1 && JSON.stringify(arr).length > ARCH_MAX_CHARS) arr.shift();
    if (JSON.stringify(arr).length > ARCH_MAX_CHARS) { try { storage().removeItem(ARCH_KEY); } catch (e) {} return; }
    while (arr.length) {
      try { storage().setItem(ARCH_KEY, JSON.stringify(arr)); return; } catch (e) { arr.shift(); }
    }
  }
  function downloadJSON(obj, filename) {
    try {
      var blob = new Blob([JSON.stringify(obj, null, 1)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = filename;
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    } catch (e) { console.warn('download failed', e); }
  }

  /* small side stores of their own (feature data: rating, starred hands, drill), kept out of the main save */
  function getJSON(key, dflt) {
    try { var raw = storage().getItem(key); if (raw) return JSON.parse(raw); } catch (e) { console.warn('could not read', key, e); }
    return dflt;
  }
  function setJSON(key, val) {
    try { storage().setItem(key, JSON.stringify(val)); return true; } catch (e) { console.warn('could not save', key, e); return false; }
  }

  /* lifetime tournament record from the history */
  function tourneyRecord(db) {
    var r = { n: 0, wins: 0, top2: 0, placeSum: 0, net: 0 };
    db.history.forEach(function (e) { if (e.format !== 'tourney') return; r.n++; r.wins += e.place === 1 ? 1 : 0; r.top2 += e.place <= 2 ? 1 : 0; r.placeSum += e.place || 5; r.net += e.result; });
    return r;
  }

  P.Storage = { demo: demo, clearSave: clearSave, tourneyRecord: tourneyRecord, saveDayLog: saveDayLog, loadDayLog: loadDayLog, clearDayLog: clearDayLog, archivedLogs: archivedLogs,
    archiveDayLog: archiveDayLog, downloadJSON: downloadJSON, getJSON: getJSON, setJSON: setJSON, KEY: KEY, today: today, load: load, save: save, settle: settle, humanSettleStack: humanSettleStack };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
