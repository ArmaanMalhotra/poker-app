/* Decision rating and streaks (flag P.Features.rating). A local Elo-style rating per difficulty (start 1200) that moves
   after each of your hands on the quality of your decisions, never on the chips won or lost.
   - Every decision you make is graded with Learn mode's quick grade (P.Learn._grade: charts preflop, equity against
     their likely hands vs the price postflop), whether or not Learn mode is open. Its severity is roughly the bb given up.
   - Easy decisions (folding a hand the chart folds, checking the big blind for free) don't count.
   - Each hand is one game against par: S = 1 if none of its counted decisions was a mistake, else 0. The expectation is
     E = 1 / (1 + 10^((D - R) / 400)), D being the table's difficulty, and R += K w (S - E), where w = 1 for a clean hand
     and 1 + min(2, total severity / 1.5) for a hand with mistakes (a punt costs more than a slip). K = 16 for the first
     30 rated hands at a difficulty, 8 after. So the rating settles where your clean-hand odds, against the cost of
     your mistakes, match the difficulty: D + 400 log10(p_clean / (w p_mistake)).
   - The streak counts counted decisions in a row without a mistake; a new best (5+) gets a small toast.
   Saved in localStorage under its own key (Storage.getJSON/setJSON). Everything above the UI part is pure. */
(function (P) {
  'use strict';
  var START = 1200, SEV_SCALE = 1.5, K_NEW = 16, K = 8, NEW_HANDS = 30, TOAST_MIN = 5;
  var DIFFICULTY = { beginner: 1000, intermediate: 1200, advanced: 1400, elite: 1600, mixed: 1300 };
  var TIER_NAME = { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced', elite: 'Elite', mixed: 'Mixed' };

  /* a quick-grade decision: does it count */
  function counts(d) {
    if (d.street === 0 && d.ok && d.did === 'fold' && d.best === 'fold') return false; // folding junk preflop
    if (d.street === 0 && d.ok && d.did === 'check' && d.best === 'check') return false; // free check in the big blind
    return true;
  }
  /* a finished hand as one game against par: S = 1 with no mistakes, else 0, weighted by how costly the mistakes were */
  function handOutcome(ds) {
    var n = 0, sev = 0, bad = 0;
    ds.forEach(function (d) { if (!counts(d)) return; n++; if (!d.ok) { bad++; sev += Math.max(0, d.sev || 0); } });
    if (!n) return null; // nothing in this hand counts
    return bad ? { S: 0, w: 1 + Math.min(2, sev / SEV_SCALE) } : { S: 1, w: 1 };
  }
  function expected(r, tier) { return 1 / (1 + Math.pow(10, ((DIFFICULTY[tier] || START) - r) / 400)); }
  function blank() { return { v: 1, tiers: {}, streak: { cur: 0, best: 0 } }; }

  /* apply one finished hand's decisions; returns { delta, rating, record } or null if the hand doesn't count */
  function update(state, tier, ds) {
    var record = false;
    ds.forEach(function (d) {
      if (!counts(d)) return;
      if (!d.ok) { state.streak.cur = 0; return; }
      state.streak.cur++;
      if (state.streak.cur > state.streak.best) { state.streak.best = state.streak.cur; record = true; }
    });
    var o = handOutcome(ds);
    if (!o) return null;
    var t = state.tiers[tier] || (state.tiers[tier] = { r: START, n: 0 });
    var k = t.n < NEW_HANDS ? K_NEW : K, delta = k * o.w * (o.S - expected(t.r, tier));
    t.r = Math.max(100, Math.min(3000, t.r + delta)); t.n++; t.last = delta;
    return { delta: delta, rating: t.r, record: record && state.streak.best >= TOAST_MIN };
  }

  /* ---------------------------------------------------------------- UI */
  var KEY = 'pokerPractice.rating', state = null, pending = null, doneId = null, lineKey = '';
  function load() {
    if (!state) { state = P.Storage.getJSON(KEY, null); if (!state || !state.tiers || !state.streak) state = blank(); }
    return state;
  }
  /* before each of your actions is applied (ui.js loop) */
  /* other features that want the same per-decision grade (leak report, mistakes deck): { on: fn() -> bool, note: fn(g, act, d) }.
     The grade is computed once and shared; with none of them on (and the rating off) nothing is graded. */
  var listeners = [];
  function onGrade(l) { listeners.push(l); }
  function noteAction(g, act) {
    var others = listeners.filter(function (l) { try { return l.on(); } catch (e) { return false; } });
    if ((!P.Features.rating && !others.length) || !P.Learn || !P.Learn._grade) return;
    var h = g.state.hand, d;
    try { d = P.Learn._grade(g, act); } catch (e) { console.warn('rating grade', e); return; }
    if (P.Features.rating) {
      if (!pending || pending.id !== h.id) pending = { id: h.id, tier: g.mode, ds: [] };
      pending.ds.push({ street: d.street, did: d.did, best: d.best, ok: d.ok, sev: d.sev });
    }
    others.forEach(function (l) { try { l.note(g, act, d); } catch (e) { console.warn('grade listener', e); } });
  }
  /* every render: rate the hand once its result has been shown, keep the panel line current */
  function render(g, ui) {
    var el = document.getElementById('ratingLine');
    if (!P.Features.rating || !g) { if (el) el.remove(); lineKey = ''; return; }
    var h = g.state.hand;
    if (pending && h && h.id === pending.id && h.done && !(ui && ui.hideResult) && doneId !== h.id) {
      doneId = h.id;
      var res = update(load(), pending.tier, pending.ds);
      pending = null;
      P.Storage.setJSON(KEY, state);
      if (res && res.record) toast('New best streak: ' + state.streak.best + ' good decisions in a row');
    }
    var s = load(), t = s.tiers[g.mode] || { r: START, n: 0 };
    var key = [g.mode, Math.round(t.r), t.n, s.streak.best, s.streak.cur].join('|');
    if (el && key === lineKey) return;
    lineKey = key;
    if (!el) {
      var panel = document.getElementById('chipPanel'); if (!panel) return;
      el = document.createElement('div'); el.id = 'ratingLine'; el.className = 'ratingline';
      el.title = 'Moves after each hand on the quality of your decisions (Learn mode\'s quick grade), not on chips won or lost. Easy folds don\'t count.';
      panel.appendChild(el);
    }
    var d = t.n && t.last ? Math.round(t.last) : 0;
    el.innerHTML = 'Your rating vs ' + TIER_NAME[g.mode] + ': <b>' + Math.round(t.r) + '</b>' +
      (d ? ' <span class="' + (d > 0 ? 'pos' : 'neg') + '">' + (d > 0 ? '▲' : '▼') + Math.abs(d) + '</span>' : t.n ? '' : ' <span class="muted">(new)</span>') +
      '<span class="rstreak" title="Good decisions in a row: ' + s.streak.cur + ' now">Best streak ' + s.streak.best + '</span>';
  }
  var toastTimer = null;
  function toast(text) {
    var el = document.getElementById('featToast');
    if (!el) { el = document.createElement('div'); el.id = 'featToast'; el.className = 'ftoast'; document.body.appendChild(el); }
    el.textContent = text; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.classList.remove('show'); }, 3500);
  }

  P.Rating = { START: START, DIFFICULTY: DIFFICULTY, counts: counts, handOutcome: handOutcome, expected: expected, update: update, blank: blank,
    noteAction: noteAction, onGrade: onGrade, render: render };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
