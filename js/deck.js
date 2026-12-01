/* Mistakes deck (flag P.Features.mistakesDeck): a spaced-repetition quiz of your own errors.
   - Every Mistake or Blunder (js/leakreport.js grades: 0.5bb or more given up) whose best play is a different action
     (fold / check-call / bet-raise; wrong sizes alone are left out) is saved as a frozen snapshot of what you saw then:
     your two cards, the board, positions, stacks, the action so far, the pot and the price, plus the expert play with
     its size and the explanation (js/review.js row: the engine's when Learn mode analysed the hand, else the quick
     estimate). Built from your seat view only, so nobody else's hidden cards are ever in it.
   - Simple Leitner boxes counted in answers: a new or missed card is in box 0 and comes back after GAP[0] other
     answers; right once moves it to box 1 (back after GAP[1]); right again (twice in a row) and it leaves the deck.
   - At most MAX cards (the cheapest mistake goes first when full). Its own localStorage key.
   Everything above the UI part is pure (tested by sim/test_features.js). */
(function (P) {
  'use strict';
  var MAX = 100, GAP = [2, 6], STREET_T = ['Preflop', 'Flop', 'Turn', 'River'];

  function fam(k) { return k === 'fold' ? 'fold' : k === 'check' || k === 'call' ? 'pass' : 'aggr'; }
  function blank() { return { v: 1, t: 0, cards: [], mastered: 0, n: 0 }; }
  function add(deck, card) {
    if (!card || deck.cards.some(function (c) { return c.key === card.key; })) return false;
    card.box = 0; card.due = deck.t; card.seq = deck.n = (deck.n || 0) + 1;
    deck.cards.push(card);
    while (deck.cards.length > MAX) { // drop the cheapest (oldest first among equals)
      var lo = 0;
      deck.cards.forEach(function (c, i) { if (c.cost < deck.cards[lo].cost - 1e-9) lo = i; });
      deck.cards.splice(lo, 1);
    }
    return deck.cards.indexOf(card) >= 0;
  }
  /* the next card: the most overdue one due now (oldest first), else the one due soonest */
  function next(deck, skipKey) {
    var best = null;
    deck.cards.forEach(function (c) {
      if (c.key === skipKey && deck.cards.length > 1) return;
      if (!best || c.due < best.due || (c.due === best.due && c.seq < best.seq)) best = c;
    });
    return best;
  }
  /* returns 'mastered' | 'up' | 'again' */
  function answer(deck, key, right) {
    var c = null; deck.cards.forEach(function (x) { if (x.key === key) c = x; });
    if (!c) return null;
    deck.t++; c.tries = (c.tries || 0) + 1;
    if (right) {
      c.box++;
      if (c.box >= GAP.length) { deck.cards.splice(deck.cards.indexOf(c), 1); deck.mastered++; return 'mastered'; }
      c.due = deck.t + GAP[c.box];
      return 'up';
    }
    c.box = 0; c.due = deck.t + GAP[0];
    return 'again';
  }

  /* the frozen snapshot of one decision: rec = { seat, names, steps: [{ v: the player's seat view, a }] } (js/leakreport.js),
     row = its P.Review row, meta = { cost, grade, src, cat, date, mode }. null if the right answer is the same action. */
  function snapshot(rec, row, meta) {
    var s = rec.steps[0], v = s.v, h = v.hand, me = rec.seat, L = P.Engine.legal(v);
    if (!row || fam(row.kind) === fam(row.did)) return null;
    var POS = {}; try { POS = P.Learn && P.Learn.handPositions ? P.Learn.handPositions(v, h) : {}; } catch (e) { POS = {}; }
    var bb = v.bb, hist = [];
    function nm(i) { return i === me ? 'you' : (rec.names[i] || 'Seat ' + i) + (POS[i] ? ' (' + POS[i] + ')' : ''); }
    function bbs(x) { var r = Math.round(x / bb * 10) / 10; return (Math.abs(r - Math.round(r)) < 0.05 ? Math.round(r) : r.toFixed(1)) + 'bb'; }
    for (var st = 0; st < h.street; st++) {
      var parts = [];
      h.actions.forEach(function (a) {
        if (a.street !== st || a.seat < 0 || ['sb', 'bb', 'ante', 'return', 'deal', 'fold'].indexOf(a.type) >= 0) return;
        parts.push(nm(a.seat) + ' ' + (a.type === 'check' ? 'checked' : a.type === 'call' ? 'called' : a.allIn ? 'went all-in (' + bbs(a.to) + ')' : (a.type === 'bet' ? 'bet ' + bbs(a.add || a.to) : 'raised to ' + bbs(a.to))));
      });
      if (parts.length) hist.push(STREET_T[st] + ': ' + parts.join(', '));
    }
    return { key: [meta.date, rec.id, h.actions.length, h.holes[me].join('.')].join('|'), date: meta.date, mode: meta.mode, cat: meta.cat,
      hole: h.holes[me].slice(), board: h.board.slice(), street: h.street, pos: POS[me] || '', toCall: L.toCall > 0, canRaise: !!L.canRaise,
      callBB: Math.min(L.toCall, L.stack) / bb, sit: row.sit.slice(), hist: hist,
      you: row.you, did: fam(row.did), play: row.play, ans: fam(row.kind), mix: row.mix || '', why: row.why || '', theory: row.theory || '',
      cost: Math.round(meta.cost * 100) / 100, grade: meta.grade, src: meta.src };
  }

  /* ---------------------------------------------------------------- UI (modal, in the push/fold drill's style) */
  var KEY = 'pokerPractice.deck', deck = null, cur = null, res = null, onClose = null, session = null;
  function load() { if (!deck) { deck = P.Storage.getJSON(KEY, null); if (!deck || !Array.isArray(deck.cards)) deck = blank(); } return deck; }
  function persist() { P.Storage.setJSON(KEY, deck); }
  function addCard(card) { if (!P.Features.mistakesDeck || !card) return; if (add(load(), card)) { persist(); refresh(); } }
  function count() { return load().cards.length; }

  function open(closeCb) {
    if (!P.Features.mistakesDeck || !P.UI) return;
    onClose = closeCb || null; session = { n: 0, right: 0, mastered: 0 };
    cur = next(load()); res = null; draw();
  }
  function isOpen() { return !!document.getElementById('deckQuiz'); }
  function close() { P.UI.closeModal(); var cb = onClose; onClose = null; cur = null; refresh(); if (cb) cb(); }
  function choose(c) {
    if (res || !cur) return;
    var right = c === cur.ans, key = cur.key;
    session.n++; if (right) session.right++;
    res = { choice: c, right: right, out: answer(load(), key, right) };
    if (res.out === 'mastered') session.mastered++;
    persist(); draw();
  }
  function goNext() { var k = cur && cur.key; cur = next(load(), k); res = null; draw(); }
  var GRADE_T = ['Perfect', 'OK', 'Mistake', 'Blunder'];
  function labels(c) { return { fold: 'Fold', pass: c.toCall ? 'Call' + (c.callBB ? ' ' + (Math.round(c.callBB * 10) / 10) + 'bb' : '') : 'Check', aggr: !c.canRaise ? '' : c.toCall || c.street === 0 ? 'Raise' : 'Bet' }; }
  function draw() {
    var U = P.UI, d = load(), c = cur;
    var h = '<div id="deckQuiz"><div class="drhead"><h2>Review my mistakes</h2><span class="drscore">' +
      (session.n ? 'Score <b>' + session.right + '/' + session.n + '</b> · ' : '') + '<b>' + d.cards.length + '</b> in the deck' + (d.mastered ? ' · <b>' + d.mastered + '</b> mastered' : '') + '</span></div>';
    if (!c) {
      h += '<p>' + (session.mastered ? 'Deck cleared: every mistake answered right twice. ' : 'No mistakes saved yet. ') + 'Every Mistake or Blunder you make at the table (0.5bb or more given up) is saved here as a quiz card. Answer a card right twice in a row and it leaves the deck; miss it and it comes back sooner.</p>' +
        '<div class="row-btns"><button id="dkClose">Close</button></div></div>';
      U.openModal(h); document.getElementById('dkClose').onclick = close; return;
    }
    var lb = labels(c);
    h += '<div class="drspot dkspot"><div class="dkcol"><div class="drcards">' + c.hole.map(function (x) { return U.cardHTML(x); }).join('') + '</div>' +
      (c.board.length ? '<div class="drcards dkboard">' + c.board.map(function (x) { return U.cardHTML(x); }).join('') + '</div>' : '') + '</div>' +
      '<div class="drinfo"><b>' + STREET_T[c.street] + (c.pos ? ' · ' + U.esc(c.pos) : '') + '</b>' + c.sit.map(function (t) { return '<span>' + U.esc(t) + '</span>'; }).join('') +
      (c.hist.length ? '<span class="muted">Earlier: ' + U.esc(c.hist.join('; ')) + '</span>' : '') + '</div></div>' +
      '<div class="dkmeta muted">From ' + U.esc(c.date) + (c.mode ? ' · ' + U.esc(c.mode) : '') + (c.tries ? ' · seen ' + c.tries + 'x' : ' · new') + ' · box ' + (c.box + 1) + ' of ' + GAP.length + '</div>';
    if (!res) {
      h += '<div class="dractions dk3"><button class="act fold" data-dk="fold">Fold <kbd>F</kbd></button><button class="act call" data-dk="pass">' + lb.pass + ' <kbd>C</kbd></button>' +
        (lb.aggr ? '<button class="act raise" data-dk="aggr">' + lb.aggr + ' <kbd>R</kbd></button>' : '') + '</div>';
    } else {
      var title = res.right ? '✓ Right: ' + c.play : '✗ Correct play: ' + c.play;
      var after = res.out === 'mastered' ? ' <span class="drrec">Right twice: it leaves the deck</span>' : res.out === 'up' ? ' <span class="drev">one more right and it leaves the deck</span>' : ' <span class="drev">it comes back soon</span>';
      h += '<div class="drres ' + (res.right ? 'right' : 'wrong') + '"><b>' + U.esc(title) + '</b>' + after +
        (c.mix ? '<div class="muted">' + U.esc(c.mix) + '</div>' : '') +
        '<div>In the hand you chose: ' + U.esc(c.you) + ' <span class="drev">(' + GRADE_T[c.grade] + ', about −' + (c.cost >= 2.95 ? Math.round(c.cost) : c.cost.toFixed(1)) + 'bb' + (c.src === 'engine' ? '' : ', estimate') + ')</span></div>' +
        (c.why ? '<div>' + U.esc(c.why) + '</div>' : '') + (c.theory ? '<div class="rvtheory"><span>Theory</span>' + U.esc(c.theory) + '</div>' : '') + '</div>';
    }
    h += '<div class="row-btns">' + (res ? '<button id="dkNext">' + (d.cards.length ? 'Next card' : 'Done') + ' <kbd>N</kbd></button>' : '<button id="dkSkip" class="ghost">Skip</button>') + '<button id="dkClose" class="ghost">' + (onClose ? 'Back' : 'Close') + '</button></div>' +
      '<p class="drnote">Your own decisions, frozen as you saw them: your cards, the board, the betting and the stacks (nobody\'s hidden cards). The answer is ' + (c.src === 'engine' ? 'the Elite engine\'s play' : 'the quick estimate (charts preflop, equity against their likely hands vs the price after the flop)') + '.</p></div>';
    U.openModal(h);
    var box = document.getElementById('deckQuiz');
    Array.prototype.forEach.call(box.querySelectorAll('[data-dk]'), function (b) { b.onclick = function () { choose(b.getAttribute('data-dk')); }; });
    if (document.getElementById('dkNext')) document.getElementById('dkNext').onclick = goNext;
    if (document.getElementById('dkSkip')) document.getElementById('dkSkip').onclick = goNext;
    document.getElementById('dkClose').onclick = close;
  }
  function onKey(e) {
    if (!isOpen() || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    var k = (e.key || '').toLowerCase();
    if (k === 'escape') { close(); return; }
    if (!cur) return;
    if (!res) { if (k === 'f') choose('fold'); else if (k === 'c') choose('pass'); else if (k === 'r' && labels(cur).aggr) choose('aggr'); }
    else if (k === 'n' || k === 'enter' || k === ' ') { e.preventDefault(); goNext(); }
  }

  /* entry point in Learn mode's header, next to the push/fold drill */
  function mount() {
    var head = document.querySelector('#learn .lhead');
    if (!head || head.querySelector('.ldeck')) return;
    var b = document.createElement('button');
    b.className = 'ldeck ghost'; b.title = 'Review my mistakes: a quiz of your own mistakes (right twice and a card leaves the deck)';
    b.onclick = function () { open(); };
    head.insertBefore(b, head.querySelector('.lgear'));
    refresh();
    var t = /[?&]deck=(\d)/.exec(location.search); // screenshot helper: open the quiz once it has cards (2: and answer fold)
    if (t) var iv = setInterval(function () { if (count() && !isOpen() && document.getElementById('modal').classList.contains('hidden')) { clearInterval(iv); window.__shotHold = true; open(); if (t[1] === '2') choose('fold'); } }, 300);
  }
  function refresh() {
    if (typeof document === 'undefined') return;
    var b = document.querySelector('#learn .ldeck'); if (!b) return;
    b.classList.toggle('hidden', !P.Features.mistakesDeck);
    if (P.Features.mistakesDeck) b.textContent = 'Mistakes (' + count() + ')';
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(mount, 0); });
    document.addEventListener('keydown', onKey);
    if (P.FeatureFlags) P.FeatureFlags.onChange(function (id) { if (id === 'mistakesDeck') refresh(); });
  }

  P.Deck = { MAX: MAX, GAP: GAP, blank: blank, add: addCard, snapshot: snapshot, count: count, open: open,
    _add: add, _next: next, _answer: answer, fam: fam };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
