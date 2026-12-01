/* localStorage persistence: all-time net, day history and the in-progress day (full game state, saved after
   every action so refreshing can't undo a hand). A "day" is the local calendar day. */
(function (P) {
  'use strict';
  var KEY = 'pokerPractice.v1';

  function today() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) { console.warn('could not read save', e); }
    return { netTotal: 0, history: [], current: null, settings: { speed: 1, showMucked: false, sound: false } };
  }
  function save(db) {
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { console.warn('could not save', e); }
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
  var LOG_KEY = 'pokerPractice.dayLog', ARCH_KEY = 'pokerPractice.logArchive', ARCH_DAYS = 5;
  function saveDayLog(seed, hands) {
    try { localStorage.setItem(LOG_KEY, JSON.stringify({ seed: seed, hands: hands })); }
    catch (e) { // storage full: keep the most recent half
      try { localStorage.setItem(LOG_KEY, JSON.stringify({ seed: seed, hands: hands.slice(-Math.floor(hands.length / 2)) })); } catch (e2) {}
    }
  }
  function loadDayLog(seed) {
    try { var o = JSON.parse(localStorage.getItem(LOG_KEY) || 'null'); if (o && o.seed === seed) return o.hands || []; } catch (e) {}
    return [];
  }
  function clearDayLog() { try { localStorage.removeItem(LOG_KEY); } catch (e) {} }
  function archivedLogs() { try { return JSON.parse(localStorage.getItem(ARCH_KEY) || '[]'); } catch (e) { return []; } }
  function archiveDayLog(rec) {
    var arr = archivedLogs();
    arr.push(rec);
    while (arr.length > ARCH_DAYS) arr.shift();
    while (arr.length) {
      try { localStorage.setItem(ARCH_KEY, JSON.stringify(arr)); return; } catch (e) { arr.shift(); }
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
    try { var raw = localStorage.getItem(key); if (raw) return JSON.parse(raw); } catch (e) { console.warn('could not read', key, e); }
    return dflt;
  }
  function setJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { console.warn('could not save', key, e); return false; }
  }

  /* lifetime tournament record from the history */
  function tourneyRecord(db) {
    var r = { n: 0, wins: 0, top2: 0, placeSum: 0, net: 0 };
    db.history.forEach(function (e) { if (e.format !== 'tourney') return; r.n++; r.wins += e.place === 1 ? 1 : 0; r.top2 += e.place <= 2 ? 1 : 0; r.placeSum += e.place || 5; r.net += e.result; });
    return r;
  }

  P.Storage = { tourneyRecord: tourneyRecord, saveDayLog: saveDayLog, loadDayLog: loadDayLog, clearDayLog: clearDayLog, archivedLogs: archivedLogs,
    archiveDayLog: archiveDayLog, downloadJSON: downloadJSON, getJSON: getJSON, setJSON: setJSON, KEY: KEY, today: today, load: load, save: save, settle: settle, humanSettleStack: humanSettleStack };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
