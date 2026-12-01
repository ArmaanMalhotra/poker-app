/* Hand history tools (flag P.Features.historyTools): star hands, filter (All / Starred / Won / Lost / Big pots) and sort
   (recent / pot size) in the "Previous hands" panel and the full list. Starred hands are copied into their own
   localStorage key, so they outlive the day's log (the newest 50 are kept). Everything above the UI part is pure. */
(function (P) {
  'use strict';
  var MAX_STARRED = 50, BIG_POT_BB = 20, PANEL_ROWS = 8;
  var FILTERS = [['all', 'All'], ['starred', '★'], ['won', 'Won'], ['lost', 'Lost'], ['big', 'Big pots']];

  function me(r) { return r.players.filter(function (p) { return p.human; })[0] || null; }
  function potOf(r) {
    var pots = r.result && r.result.pots, s = 0;
    if (pots && pots.length) pots.forEach(function (p) { s += p.amount; });
    else (r.result.winners || []).forEach(function (w) { s += w.amount; });
    return s;
  }
  function bigPot(r) { return potOf(r) >= BIG_POT_BB * ((r.blinds && r.blinds[1]) || 50); }
  /* items: [{ key, rec, date? }] */
  function filterHands(items, f, starred) {
    return items.filter(function (it) {
      var m = me(it.rec);
      if (f === 'starred') return !!starred[it.key];
      if (f === 'won') return !!m && m.net > 0;
      if (f === 'lost') return !!m && m.net < 0;
      if (f === 'big') return bigPot(it.rec);
      return true;
    });
  }
  /* newest first, or biggest pot first (newest first among equal pots) */
  function sortHands(items, how) {
    var out = items.slice();
    out.sort(function (a, b) { return (how === 'pot' ? potOf(b.rec) - potOf(a.rec) : 0) || (b.t || 0) - (a.t || 0); });
    return out;
  }
  /* star or unstar: returns the new list (newest star first, at most MAX_STARRED) */
  function toggleStar(list, key, rec, date) {
    var had = list.some(function (s) { return s.key === key; });
    if (had) return list.filter(function (s) { return s.key !== key; });
    return [{ key: key, date: date, rec: rec }].concat(list).slice(0, MAX_STARRED);
  }

  /* ---------------------------------------------------------------- UI */
  var KEY = 'pokerPractice.starred', store = null;
  function load() {
    if (!store) { store = P.Storage.getJSON(KEY, null); if (!store || !Array.isArray(store.hands)) store = { v: 1, filter: 'all', sort: 'recent', hands: [] }; }
    return store;
  }
  function save() { while (!P.Storage.setJSON(KEY, store) && store.hands.length > 1) store.hands.pop(); } // storage full: drop the oldest stars
  function starredSet() { var o = {}; load().hands.forEach(function (s) { o[s.key] = true; }); return o; }
  function dayKey(g, r) { return g.seed + ':' + r.hand; }

  /* today's presented hands plus (Starred filter) starred hands from earlier days */
  function items(g, f) {
    var cur = g.state.hand, hide = cur && P.UI.ui().hideResult, out = [];
    g.dayLog.forEach(function (r, i) { if (!(hide && r.hand === cur.id)) out.push({ key: dayKey(g, r), rec: r, t: 1e9 + i }); });
    if (f === 'starred') {
      var today = {}; out.forEach(function (it) { today[it.key] = true; });
      load().hands.forEach(function (s, i) { if (!today[s.key]) out.push({ key: s.key, rec: s.rec, date: s.date, t: -i }); });
    }
    return out;
  }
  function view(g) {
    var s = load(), st = starredSet();
    return { s: s, st: st, list: sortHands(filterHands(items(g, s.filter), s.filter, st), s.sort) };
  }
  function toolbar(s, id) {
    return '<div class="httools" id="' + id + '"><div class="seg">' + FILTERS.map(function (f) {
      return '<button data-htf="' + f[0] + '" class="' + (s.filter === f[0] ? 'on' : '') + '"' + (f[0] === 'starred' ? ' title="Starred"' : '') + '>' + f[1] + '</button>';
    }).join('') + '</div><select data-hts title="Sort"><option value="recent"' + (s.sort === 'recent' ? ' selected' : '') + '>Recent</option><option value="pot"' + (s.sort === 'pot' ? ' selected' : '') + '>Biggest pot</option></select></div>';
  }
  function starBtn(it, st) { return '<button class="htstar' + (st[it.key] ? ' on' : '') + '" data-star="' + it.key + '" title="' + (st[it.key] ? 'Unstar' : 'Star this hand') + '">' + (st[it.key] ? '★' : '☆') + '</button>'; }
  function emptyText(f) { return f === 'starred' ? 'No starred hands yet. Tap ☆ on a hand to keep it.' : f === 'all' ? 'No completed hands yet.' : 'No hands match.'; }

  /* side panel (replaces the plain list while the flag is on) */
  function renderPanel() {
    var U = P.UI, g = U.game(), box = document.getElementById('prevHands');
    if (!g || !box) return;
    var v = view(g), rows = v.list.slice(0, PANEL_ROWS);
    document.getElementById('prevCount').textContent = g.dayLog.length ? '(' + g.dayLog.length + ')' : '';
    var h = toolbar(v.s, 'htPanelTools');
    if (!rows.length) h += '<span class="muted">' + emptyText(v.s.filter) + '</span>';
    rows.forEach(function (it) {
      var m = me(it.rec);
      h += '<div class="prow htrow" data-key="' + it.key + '">' + starBtn(it, v.st) + '<span class="muted">' + (it.date ? it.date.slice(5) : '#' + it.rec.hand) + '</span><span>' +
        (m ? m.hole.map(U.prettyCard).join(' ') : '<span class="muted">out</span>') + '</span><span class="' + (m && m.net > 0 ? 'pos' : m && m.net < 0 ? 'neg' : 'muted') + '">' +
        (m ? (m.net ? U.fmtSigned(m.net) : (m.folded ? 'fold' : '0')) : '') + '</span></div>';
    });
    if (v.list.length > rows.length) h += '<a href="#" id="prevAll" class="prevall">All ' + v.list.length + ' hands →</a>';
    box.innerHTML = h;
    bind(box, v, renderPanel);
    var all = document.getElementById('prevAll');
    if (all) all.onclick = function (e) { e.preventDefault(); showList(); };
  }
  /* full list (modal) */
  function showList() {
    var U = P.UI, g = U.game();
    if (!g) return;
    var v = view(g), h = '<h2>Previous hands</h2>' + toolbar(v.s, 'htListTools');
    if (!v.list.length) h += '<p>' + emptyText(v.s.filter) + '</p>';
    else {
      h += '<table class="hist"><tr><th></th><th>#</th><th>Your cards</th><th>Board</th><th>Pot</th><th>Winner</th><th>You</th></tr>';
      v.list.forEach(function (it) {
        var r = it.rec, m = me(r), win = r.result.winners.map(function (w) { return U.esc(w.name) + (w.hand ? ' (' + U.esc(w.hand) + ')' : ''); }).join(', ');
        h += '<tr class="clickrow htrow" data-key="' + it.key + '"><td>' + starBtn(it, v.st) + '</td><td>' + (it.date ? '<span class="muted">' + it.date + '</span> ' : '') + r.hand + '</td><td>' + (m ? m.hole.map(U.prettyCard).join(' ') : '–') +
          '</td><td>' + r.board.map(U.prettyCard).join(' ') + '</td><td>' + U.fmt(potOf(r)) + '</td><td>' + win + '</td><td class="' + (m && m.net > 0 ? 'pos' : m && m.net < 0 ? 'neg' : '') + '">' + (m ? U.fmtSigned(m.net) : '') + '</td></tr>';
      });
      h += '</table>';
    }
    U.openModal(h + '<div class="row-btns"><button id="btnClose">Close</button></div>');
    document.getElementById('btnClose').onclick = U.closeModal;
    bind(document.getElementById('modalBox'), v, showList);
  }
  function showDetail(it) {
    var U = P.UI;
    U.openModal('<h2>Hand #' + it.rec.hand + (it.date ? ' <span class="muted">' + it.date + '</span>' : '') + '</h2>' + U.handDetail(it.rec) +
      '<div class="row-btns"><button id="htStarOne" class="ghost">' + (starredSet()[it.key] ? '★ Starred' : '☆ Star') + '</button><button id="btnBackHands" class="ghost">Back to list</button><button id="btnClose">Close</button></div>');
    document.getElementById('htStarOne').onclick = function () { star(it); renderPanel(); showDetail(it); };
    document.getElementById('btnBackHands').onclick = showList;
    document.getElementById('btnClose').onclick = U.closeModal;
  }
  function star(it) {
    var s = load();
    s.hands = toggleStar(s.hands, it.key, it.rec, it.date || P.Storage.today());
    save();
    renderPanel();
  }
  function bind(root, v, redraw) {
    var byKey = {};
    v.list.forEach(function (it) { byKey[it.key] = it; });
    Array.prototype.forEach.call(root.querySelectorAll('[data-htf]'), function (b) {
      b.onclick = function () { v.s.filter = b.getAttribute('data-htf'); save(); renderPanel(); if (redraw !== renderPanel) redraw(); };
    });
    var sel = root.querySelector('[data-hts]');
    if (sel) sel.onchange = function () { v.s.sort = sel.value; save(); renderPanel(); if (redraw !== renderPanel) redraw(); };
    Array.prototype.forEach.call(root.querySelectorAll('[data-star]'), function (b) {
      b.onclick = function (e) { e.stopPropagation(); var it = byKey[b.getAttribute('data-star')]; if (it) { star(it); if (redraw !== renderPanel) redraw(); } };
    });
    Array.prototype.forEach.call(root.querySelectorAll('.htrow'), function (row) {
      row.onclick = function () { var it = byKey[row.getAttribute('data-key')]; if (it) showDetail(it); };
    });
  }

  P.HandTools = { MAX_STARRED: MAX_STARRED, BIG_POT_BB: BIG_POT_BB, potOf: potOf, bigPot: bigPot, filterHands: filterHands, sortHands: sortHands,
    toggleStar: toggleStar, renderPanel: renderPanel, showList: showList };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
