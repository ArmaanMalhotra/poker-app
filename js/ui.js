/* Browser UI: rendering, controls, async game loop, day lifecycle. */
(function (P) {
  'use strict';
  var C = P.Cards, E = P.Eval, En = P.Engine, S = P.Storage;
  var HUMAN = 0;
  /* Seat geometry (percent of the table box). 5 seats keep the original hand-tuned layout; other sizes put the
     seats evenly around an ellipse, the human at bottom-centre and the others clockwise (left, top, right). */
  var LAYOUT5 = { seat: [[50, 90], [9, 62], [23, 8], [77, 8], [91, 62]], bet: [[50, 71], [27, 56], [33, 30], [67, 30], [73, 56]],
    chip: [[61, 82], [21, 50], [33, 17], [67, 17], [79, 50]] };
  function computeLayout(n) {
    if (n === 5) return LAYOUT5;
    var L = { seat: [], bet: [], chip: [] }, many = n >= 8;
    var rx = many ? 44 : 43, ry = 41, cy = 49;
    for (var i = 0; i < n; i++) {
      var a = Math.PI / 2 + i * 2 * Math.PI / n, x = 50 + rx * Math.cos(a), y = cy + ry * Math.sin(a);
      if (Math.abs(x - 50) < 0.01) x = 50;
      L.seat.push([x, y]);
      var t = many ? 0.5 : 0.47;
      L.bet.push([x + (50 - x) * t, y + (48 - y) * t]);
      // chip stack: beside the seat, on the felt side (bottom seat: to the right of the cards)
      var dx = (x < 49 ? 1 : x > 51 ? -1 : 1) * (many ? 8.5 : 11);
      var dy = y > 65 ? -3 : y < 35 ? (many ? 10 : 9) : -6;
      L.chip.push([x + dx, y + dy]);
    }
    return L;
  }
  var layout = LAYOUT5, layoutN = 0;
  var $ = function (id) { return document.getElementById(id); };

  var db, game = null, runId = 0, humanResolve = null, endAfterHand = null, spectating = false;
  var bubbles = {}, thinkingSeat = -1, lastLogged = 0, lastHandId = -1, showdownView = null;
  /* presentation state: what the player has been *shown* so far (lags the engine during animations) */
  var ui = { boardShown: 0, hideResult: false, revealSeats: null, frozenBets: null };
  function resetUi(h) { ui = { boardShown: h ? h.board.length : 0, hideResult: false, revealSeats: null, frozenBets: null }; }
  /* table pacing in ms at Normal speed (scaled by the speed setting) */
  var PACE = { lastAction: 700, collect: 450, allInReveal: 1600, street: 850, runoutStreet: 1500, showdown: 3600,
    uncontested: 1900, betweenHands: 600, deal: 1100 };

  function fmt(n) { return (n < 0 ? '-$' : '$') + Math.abs(Math.round(n)).toLocaleString(); }
  function fmtSigned(n) { return (n > 0 ? '+' : '') + fmt(n); }
  function bbTxt(v) { return (v >= 100 ? Math.round(v) : v.toFixed(1)) + 'bb'; }
  function startStack() { return (game && game.startStack) || 1000; }
  function stakesText(st) { return fmt(st.sb) + '/' + fmt(st.bb) + (st.ante ? ' + ' + fmt(st.ante) + ' ante' : ''); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function speed() { return (db.settings && db.settings.speed) || 1; }
  var TIMINGLOG = /[?&]timinglog=1\b/.test(location.search);                // test only: one TIMING console line per bot decision
  var THINK_SCALE = null;                                                // test only (?thinkscale=): bots' think time at this speed, pacing unchanged
  function thinkScale() { return THINK_SCALE || speed(); }
  var CP = P.Compute && P.Compute.active() ? P.Compute : null;           // browser compute layer for Elite solves
  var paused = false, TFMT = 'day', TRISE = false, TOPTS = null;
  async function gate() { while (paused) await sleep(150); }          // the table waits here while paused
  async function pace(key) { await sleep(PACE[key] * Math.max(0.25, speed())); await gate(); }
  var pausedMs = 0, pauseStart = 0;                                      // total time spent paused (think-time logging)
  function pausedTotal() { return pausedMs + (paused ? Date.now() - pauseStart : 0); }
  function togglePause() {
    paused = !paused;
    if (paused) pauseStart = Date.now(); else pausedMs += Date.now() - pauseStart;
    $('btnPause').classList.toggle('on', paused);
    $('btnPause').innerHTML = paused ? '&#9654; Resume' : '&#10074;&#10074; Pause';
    var b = document.getElementById('pauseBanner');
    if (paused && !b) { b = document.createElement('div'); b.id = 'pauseBanner'; b.className = 'pausebanner'; b.textContent = 'PAUSED'; $('table').appendChild(b); }
    if (!paused && b) b.remove();
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  /* ---------------------------------------------------------------- cards */
  function cardHTML(c, extra) {
    if (c === null || c === undefined) return '<div class="card back ' + (extra || '') + '"></div>';
    var red = (c & 3) === 1 || (c & 3) === 2;
    return '<div class="card ' + (red ? 'red ' : '') + (extra || '') + '"><span class="r">' + C.RANKS[c >> 2].replace('T', '10') + '</span><span class="s">' + C.SUIT_SYM[c & 3] + '</span></div>';
  }
  function cardText(c) { return C.RANKS[c >> 2].replace('T', '10') + C.SUIT_SYM[c & 3]; }
  function preflopName(h) {
    var a = h[0] >> 2, b = h[1] >> 2, hi = Math.max(a, b), lo = Math.min(a, b);
    if (a === b) return 'Pocket ' + C.RANK_PLURAL[a];
    return C.RANK_NAMES[hi] + '-' + C.RANK_NAMES[lo] + ((h[0] & 3) === (h[1] & 3) ? ' suited' : ' offsuit');
  }

  /* ---------------------------------------------------------------- seats */
  function nSeats() { return game ? game.state.seats.length : 5; }
  function buildSeats() {
    var t = $('table'), n = nSeats();
    Array.prototype.slice.call(t.querySelectorAll('.seat, .seat-bet, .chipstack')).forEach(function (el) { el.remove(); });
    layout = computeLayout(n); layoutN = n;
    t.className = 'table seats' + n + (n >= 8 ? ' many' : n >= 6 ? ' mid' : '');
    for (var i = 0; i < n; i++) {
      var d = document.createElement('div');
      d.className = 'seat' + (i === HUMAN ? ' human' : '');
      d.id = 'seat' + i;
      d.style.left = layout.seat[i][0].toFixed(2) + '%'; d.style.top = layout.seat[i][1].toFixed(2) + '%';
      d.innerHTML = '<div class="cards"></div><div class="plate"><div class="avatar"></div><div><div class="nm"></div><div class="stk"></div><div class="status"></div></div></div>';
      t.appendChild(d);
      var b = document.createElement('div');
      b.className = 'seat-bet'; b.id = 'bet' + i;
      b.style.position = 'absolute'; b.style.left = layout.bet[i][0].toFixed(2) + '%'; b.style.top = layout.bet[i][1].toFixed(2) + '%'; b.style.transform = 'translate(-50%,-50%)';
      t.appendChild(b);
    }
    fitSeats();
  }
  /* seat boxes scale with the table width; crowded tables (8+) also start smaller */
  function fitSeats() {
    var t = $('table'), w = t.clientWidth || 980, n = layoutN || 5;
    var ss = n >= 8 ? Math.min(0.86, 0.93 * w / 980) : n >= 6 ? Math.min(1, Math.max(0.8, 0.95 * w / 900)) : Math.min(1, Math.max(0.85, w / 900));
    if (w < 600) ss = Math.min(ss, Math.max(0.68, w / 560)); // phones: smaller seats so the side seats fit
    t.style.setProperty('--ss', ss.toFixed(3));
    t.style.setProperty('--ssh', Math.min(1, n >= 8 ? ss * 1.2 : ss).toFixed(3)); // your own seat has room to stay larger
    // keep every seat plate inside the table box (on narrow screens the side seats used to hang off the edge)
    var half = 100 * (n >= 8 ? 156 : 170) * ss / 2 / w;
    for (var i = 0; i < n; i++) {
      var el = document.getElementById('seat' + i);
      if (el && layout.seat[i]) el.style.left = Math.max(half, Math.min(100 - half, layout.seat[i][0])).toFixed(2) + '%';
    }
  }

  function render() {
    if (!game) return;
    var st = game.state, h = st.hand;
    $('modeBadge').textContent = modeLabel(game.mode);
    if (layoutN !== st.seats.length) buildSeats();
    var n = st.seats.length;
    var inLive = h && (!h.done || ui.hideResult) && !(h.p[HUMAN].folded && !h.done);
    var pl = (inLive ? h.startStacks[HUMAN] : st.seats[HUMAN].stack) - startStack();
    var settled = db.current && db.current.settled;
    if (settled) pl = db.current.result.result;
    var T = game.isTourney() ? P.Tourney.situation(st, -1) : null;
    if (T && !settled) { // tournament in progress: there's no running P/L, only players left
      $('todayLbl').textContent = 'Players left'; $('todayPL').textContent = T.nLeft + ' of ' + n; $('todayPL').className = 'val';
    } else {
      $('todayLbl').textContent = T ? 'Result' : 'Today';
      $('todayPL').textContent = fmtSigned(pl); $('todayPL').className = 'val ' + (pl > 0 ? 'pos' : pl < 0 ? 'neg' : '');
    }
    $('brandSub').textContent = T ? 'Tournament · Level ' + T.level + ' · ' + fmt(st.sb) + '/' + fmt(st.bb) + (st.ante ? ' + ante ' + fmt(st.ante) : '') +
      (T.next ? ' · next ' + fmt(T.next[0]) + '/' + fmt(T.next[1]) + ' in ' + T.handsLeft + (T.handsLeft === 1 ? ' hand' : ' hands') : ' · final level')
      : st.sched ? 'Rising blinds · Level ' + st.level + ' · ' + fmt(st.sb) + '/' + fmt(st.bb) + (function () {
          var i = st.level - 1, nx = st.sched.levels[i + 1], left = st.sched.handsPerLevel - ((Math.max(1, st.handNo) - 1) - i * st.sched.handsPerLevel);
          return nx ? ' · next ' + fmt(nx[0]) + '/' + fmt(nx[1]) + ' in ' + left + (left === 1 ? ' hand' : ' hands') : ' · final level';
        })()
      : n + '-handed No-Limit Hold\'em · ' + stakesText(st);
    $('btnEndDay').textContent = spectating ? 'Stop watching' : T ? 'Leave' : 'End day';
    renderTour(st, T);
    $('netTotal').textContent = fmtSigned(db.netTotal); $('netTotal').className = 'val ' + (db.netTotal > 0 ? 'pos' : db.netTotal < 0 ? 'neg' : '');
    $('handNo').textContent = st.handNo;
    var sv = showdownView && h && showdownView.hand === h.id && !ui.hideResult ? showdownView : null;
    for (var i = 0; i < n; i++) renderSeat(i, st, h, sv);
    // board
    var board = h ? h.board.slice(0, ui.boardShown) : [];
    var winCards = sv ? sv.winCards : {};
    var bh = '';
    for (var k = 0; k < 5; k++) bh += k < board.length ? cardHTML(board[k], winCards['b' + k] ? 'win' : (sv && sv.hasWin ? 'dim' : '')) : '';
    setCards($('board'), bh);
    var pot = h ? En.potTotal(h) : 0;
    $('pot').textContent = pot > 0 ? 'Pot ' + fmt(pot) : '';
    $('centerMsg').innerHTML = sv ? sv.msg : (spectating ? 'Spectating: your day is settled' : '');
    renderControls();
    renderChips(st, h);
    $('btnLearn').classList.toggle('on', !!db.settings.learn);
    if (P.Learn) P.Learn.render();
    if (P.Rating) P.Rating.render(game, ui);
    if (P.LeakReport) P.LeakReport.render(game, ui);
    traceRender();
  }

  function renderSeat(i, st, h, sv) {
    var el = $('seat' + i), s = st.seats[i];
    var bot = game.bots[i];
    el.querySelector('.avatar').textContent = i === HUMAN ? '🙂' : bot.avatar;
    el.querySelector('.nm').textContent = i === HUMAN ? 'You' : bot.name;
    var p = h ? h.p[i] : null;
    var hiding = h && h.done && ui.hideResult;
    var stack = s.stack;
    if (hiding && h.result) h.result.winners.forEach(function (w) { if (w.seat === i) stack -= w.amount; });
    var bustedNow = s.busted && !(hiding && s.bustHand === st.handNo); // only hide busts from the hand being shown
    el.querySelector('.stk').textContent = bustedNow ? 'busted' : fmt(stack) + ' · ' + bbTxt(stack / st.bb);
    var cls = 'seat' + (i === HUMAN ? ' human' : '');
    if (bustedNow && !(p && p.inHand && !h.done)) cls += ' busted';
    else if (p && p.folded && p.inHand) cls += ' folded';
    if (h && !h.done && h.toAct === i) cls += ' active';
    el.className = cls;
    // cards
    var ch = '';
    if (h && p && p.inHand && h.holes[i]) {
      var reveal = i === HUMAN && !spectating || (sv && sv.shown[i]) || (sv && db.settings.showMucked && h.done) ||
        (ui.revealSeats && ui.revealSeats.indexOf(i) >= 0);
      if (spectating && i === HUMAN) reveal = true;
      if (!p.folded || (sv && db.settings.showMucked) || i === HUMAN) {
        for (var k = 0; k < 2; k++) {
          var extra = 'small';
          if (sv && sv.winCards['s' + i + '_' + k]) extra += ' win';
          else if (sv && sv.hasWin && reveal) extra += ' dim';
          if (p.folded) extra += ' ghost';
          ch += reveal ? cardHTML(h.holes[i][k], extra) : cardHTML(null, 'small');
        }
      }
    }
    setCards(el.querySelector('.cards'), ch);
    // status
    var status = '';
    if (thinkingSeat === i) status = '<span class="thinking">thinking</span>';
    else if (p && p.inHand && (!h.done || hiding)) {
      if (p.allIn) status = '<span class="act-badge allin">ALL-IN</span>';
      else if (p.folded) status = '<span class="act-badge fld">Fold</span>';
      else {
        var last = lastActionOf(h, i);
        if (last) status = last;
      }
    }
    if (ui.revealSeats && h && h.result && h.result.allinEq && h.result.allinEq[i] !== undefined) status = '<span class="eqtag">' + Math.round(h.result.allinEq[i] * 100) + '% to win</span>';
    if (sv && sv.eq[i] !== undefined) status = '<span class="eqtag">' + Math.round(sv.eq[i] * 100) + '% at all-in</span>';
    if (sv && sv.won[i]) status = '<span style="color:var(--green)">wins ' + fmt(sv.won[i]) + '</span>';
    var stEl = el.querySelector('.status'); if (stEl._sig !== status) { stEl.innerHTML = status; stEl._sig = status; }
    // markers
    var old = el.querySelector('.marker'); if (old) old.remove();
    if (h) {
      var mk = null;
      if (i === h.btn) mk = ['d', 'D'];
      else if (i === h.sbSeat) mk = ['sbm', 'SB'];
      else if (i === h.bbSeat) mk = ['bbm', 'BB'];
      if (i === h.btn && h.heads) mk = ['d', 'D'];
      if (mk) { var m = document.createElement('div'); m.className = 'marker ' + mk[0]; m.textContent = mk[1]; el.querySelector('.plate').appendChild(m); }
    }
    // bet chip
    var betEl = $('bet' + i);
    var shownBet = ui.frozenBets ? ui.frozenBets[i] : (p && !h.done ? p.bet : 0);
    betEl.innerHTML = shownBet > 0 ? '<span class="bet" style="position:static">' + fmt(shownBet) + '</span>' : '';
    // chat bubble
    var bub = el.querySelector('.bubble');
    if (bubbles[i] && bubbles[i].until > Date.now()) {
      if (!bub) { bub = document.createElement('div'); bub.className = 'bubble'; el.appendChild(bub); }
      bub.textContent = bubbles[i].text;
    } else if (bub) bub.remove();
  }

  /* ---------------------------------------------------------------- chip graphics */
  function shownStack(i, st, h) {
    var s = st.seats[i].stack;
    if (h && h.done && ui.hideResult && h.result) h.result.winners.forEach(function (w) { if (w.seat === i) s -= w.amount; });
    return s;
  }
  function chipStackHTML(amount) {
    // one disc = a tenth of the starting stack, columns of 10; colour by column for a casino-ish look
    var discs = Math.min(60, Math.round(amount / Math.max(1, startStack() / 10))), html = '', col = 0;
    while (discs > 0) {
      var n = Math.min(10, discs); discs -= n;
      html += '<div class="chipcol">';
      for (var k = 0; k < n; k++) html += '<div class="chip c' + ((col % 5) + 1) + '"></div>';
      html += '</div>'; col++;
    }
    return html;
  }
  /* side panel for tournaments: payouts, blind level, finishing order */
  function renderTour(st, T) {
    $('tourPanel').classList.toggle('hidden', !T);
    if (!T) return;
    var h = st.hand, hiding = h && h.done && ui.hideResult;
    var nT = st.seats.length, paid = T.prizes.length;
    var html = '<div class="prizes">' + T.prizes.map(function (p, i) { return '<span><b>' + ordinal(i + 1) + '</b> ' + fmt(p) + '</span>'; }).join('') +
      (paid < nT ? '<span class="muted">' + ordinal(paid + 1) + (paid + 1 < nT ? '–' + ordinal(nT) : '') + ': nothing</span>' : '') + '</div>';
    html += '<div class="muted">Blinds go up every ' + game.tour.handsPerLevel + ' hands' + (T.next ? '; next level in ' + T.handsLeft + '.' : '.') + ' Average stack ' + fmt(T.avg) + ' (' + (T.avg / st.bb).toFixed(0) + 'bb).</div>';
    var out = game.finishOrder().filter(function (f) { return !(hiding && st.seats[f.seat].bustHand === st.handNo); });
    if (out.length) html += '<div class="finish">' + out.map(function (f) {
      var nm = f.seat === HUMAN ? 'You' : esc(game.bots[f.seat].name), pr = P.Tourney.prizeFor(game.tour, f.place);
      return '<div><span class="pl">' + ordinal(f.place) + '</span> ' + nm + (pr ? ' <span class="pos">' + fmt(pr) + '</span>' : '') + (st.seats[f.seat].bustHand > 0 ? ' <span class="muted">· out hand ' + st.seats[f.seat].bustHand + '</span>' : '') + '</div>';
    }).join('') + '</div>';
    if ($('tourInfo').innerHTML !== html) $('tourInfo').innerHTML = html;
  }
  function ordinal(n) { return n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'); }
  function renderChips(st, h) {
    var on = true, n = st.seats.length;   // chip stacks are always shown
    for (var i = 0; i < n; i++) {
      var el = document.getElementById('chips' + i);
      if (!on) { if (el) el.remove(); continue; }
      if (!el) {
        el = document.createElement('div'); el.id = 'chips' + i; el.className = 'chipstack';
        el.style.left = layout.chip[i][0].toFixed(2) + '%'; el.style.top = layout.chip[i][1].toFixed(2) + '%';
        $('table').appendChild(el);
      }
      var amt = st.seats[i].busted && !(h && h.done && ui.hideResult && st.seats[i].bustHand === st.handNo) ? 0 : shownStack(i, st, h);
      if (el.getAttribute('data-amt') !== String(amt)) { el.innerHTML = chipStackHTML(amt); el.setAttribute('data-amt', amt); }
    }
    if (!on) return;
    var total = 0, rows = [];
    for (i = 0; i < n; i++) { var a = shownStack(i, st, h) + (h && !h.done ? h.p[i].total : 0); total += a; rows.push({ i: i, a: a }); }
    total = Math.max(total, 1);
    var html = '';
    rows.sort(function (x, y) { return y.a - x.a; }).forEach(function (r) {
      var nm = r.i === HUMAN ? 'You' : esc(game.bots[r.i].name);
      var pct = 100 * r.a / total, start = 100 * startStack() / total;
      html += '<div class="bar"><span>' + nm + '</span><div class="track"><div class="fill' + (r.i === HUMAN ? ' me' : '') + '" style="width:' + pct.toFixed(1) + '%"></div><div class="start" style="left:' + start.toFixed(1) + '%"></div></div><span>' + (st.seats[r.i].busted && !(h && h.done && ui.hideResult && st.seats[r.i].bustHand === st.handNo) ? 'out' : fmt(r.a)) + '</span></div>';
    });
    html += '<div style="font-size:11px;color:var(--muted);margin-top:4px">Includes chips in the current pot. The white line marks the ' + fmt(startStack()) + ' starting stack.</div>';
    $('chipBars').innerHTML = html;
  }

  /* replace a card container's HTML only when it changed; when cards are only added, append them so just the
     new cards play the deal animation */
  function setCards(el, html) {
    var old = el._sig || '';
    if (old === html) return;
    if (old && html.indexOf(old) === 0) el.insertAdjacentHTML('beforeend', html.slice(old.length));
    else el.innerHTML = html;
    el._sig = html;
  }
  /* the seat's latest action this street, as a coloured badge ("Raise to $300") */
  function lastActionOf(h, i) {
    for (var k = h.actions.length - 1; k >= 0; k--) {
      var a = h.actions[k];
      if (a.type === 'deal') return '';
      if (a.seat !== i) continue;
      if (a.type === 'sb' || a.type === 'bb' || a.type === 'ante') return '';
      if (a.type === 'check') return '<span class="act-badge chk">Check</span>';
      if (a.type === 'call') return '<span class="act-badge cal">Call ' + fmt(a.add) + '</span>';
      if (a.type === 'bet') return '<span class="act-badge rai">Bet ' + fmt(a.to) + '</span>';
      if (a.type === 'raise') return '<span class="act-badge rai">Raise to ' + fmt(a.to) + '</span>';
      return '';
    }
    return '';
  }

  /* ---------------------------------------------------------------- controls */
  var raiseTo = 0;
  function renderControls() {
    var st = game.state, h = st.hand, L = En.legal(st);
    var my = h && h.holes[HUMAN] && h.p[HUMAN].inHand && !h.p[HUMAN].folded ? h.holes[HUMAN] : null;
    var str = '';
    if (my && !spectating) {
      var shownBoard = h.board.slice(0, ui.boardShown);
      if (shownBoard.length >= 3) str = E.describe(E.evaluate(my.concat(shownBoard)));
      else str = preflopName(my);
    }
    $('handStrength').textContent = str;
    var myTurn = L && L.seat === HUMAN && !spectating && !!humanResolve;
    $('controls').className = 'controls' + (myTurn ? ' myturn' : ' disabled');
    var title = (myTurn ? '\u25CF Your turn \u2013 ' : '') + 'Practice Table';
    if (document.title !== title) document.title = title;
    if (!myTurn) {
      $('btnCall').innerHTML = 'Check / Call <kbd>C</kbd>'; $('btnRaise').innerHTML = 'Bet / Raise <kbd>R</kbd>';
      $('toCallInfo').textContent = h && !h.done && h.toAct >= 0 && h.toAct !== HUMAN ? 'Waiting for ' + game.bots[h.toAct].name + '...' : ''; return; }
    $('btnFold').disabled = L.toCall === 0;
    $('btnCall').textContent = L.toCall === 0 ? 'Check' : (L.toCall >= L.stack ? 'Call all-in ' + fmt(L.toCall) : 'Call ' + fmt(L.toCall));
    $('btnCall').innerHTML += ' <kbd>C</kbd>';
    $('btnRaise').disabled = !L.canRaise;
    var sl = $('raiseSlider'), inp = $('raiseInput');
    sl.min = L.minTo; sl.max = L.maxTo; inp.min = L.minTo; inp.max = L.maxTo; inp.step = raiseStep();
    if (raiseTo < L.minTo || raiseTo > L.maxTo) raiseTo = L.minTo;
    sl.value = raiseTo;
    if (document.activeElement !== inp) inp.value = raiseTo; // don't fight the player while they type
    updateRaiseLabel(L);
    $('toCallInfo').textContent = 'Pot ' + fmt(L.pot) + (L.toCall > 0 ? ' · pot odds ' + Math.round(100 * L.toCall / (L.pot + L.toCall)) + '%' : '');
  }
  function updateRaiseLabel(L) {
    L = L || En.legal(game.state);
    if (!L) return;
    var allin = raiseTo >= L.maxTo;
    $('btnRaise').innerHTML = (allin ? 'All-in ' + fmt(L.maxTo) : (L.isBet ? 'Bet ' : 'Raise to ') + fmt(raiseTo)) + ' <kbd>R</kbd>';
    $('raiseBB').textContent = (raiseTo / game.state.bb).toFixed(1) + 'bb';
  }
  /* raise amounts snap to a round grid of about half a big blind: $25 at $25/$50, $10 at $10/$20, $5 at $5/$10,
     $50 at $50/$100 (largest of 1, 2, 2.5, 5 x 10^k that is <= bb/2; at least $1) */
  function raiseStep() {
    var half = game ? game.state.bb / 2 : 25, best = 1;
    for (var p = 1; p <= half; p *= 10) [1, 2, 2.5, 5].forEach(function (m) { var v = m * p; if (v <= half && v === Math.round(v) && v > best) best = v; });
    return best;
  }
  function snapRaise(v, L) {
    if (!isFinite(v)) return L.minTo;
    var RS = raiseStep(); v = Math.round(v / RS) * RS;
    if (v >= L.maxTo) return L.maxTo;
    if (v <= L.minTo) return L.minTo;
    return v;
  }
  function setRaise(v, keepInput) {
    var L = En.legal(game.state); if (!L) return;
    raiseTo = snapRaise(v, L);
    $('raiseInput').step = raiseStep();
    $('raiseSlider').value = raiseTo;
    if (!keepInput) $('raiseInput').value = raiseTo;
    updateRaiseLabel(L);
  }
  function nudgeRaise(dir) {
    var L = En.legal(game.state); if (!L) return;
    var base = raiseTo;
    var RS = raiseStep();
    if (dir > 0 && base === L.minTo && base % RS) base = Math.floor(base / RS) * RS; // align to grid
    setRaise(base + dir * RS);
  }
  function preset(p) {
    var L = En.legal(game.state); if (!L) return;
    if (p === 'min') return setRaise(L.minTo);
    if (p === 'allin') return setRaise(L.maxTo);
    var f = parseFloat(p);
    // pot-sized raise: call first, then raise by f * (pot after calling)
    var potAfterCall = L.pot + L.toCall;
    setRaise(L.currentBet + f * potAfterCall + (L.isBet ? 0 : 0));
  }
  function humanAct(type) {
    if (!humanResolve || !game) return;
    var L = En.legal(game.state);
    if (!L || L.seat !== HUMAN) return;
    var a;
    if (type === 'fold') a = L.toCall === 0 ? { type: 'check' } : { type: 'fold' };
    else if (type === 'call') a = { type: L.toCall === 0 ? 'check' : 'call' };
    else { if (!L.canRaise) return; a = { type: 'raise', to: raiseTo }; }
    var r = humanResolve; humanResolve = null; r(a);
    renderControls(); // buttons go idle at once (an Elite table can take a moment before the action shows)
  }

  /* ---------------------------------------------------------------- log */
  function logLine(html, cls) {
    var d = document.createElement('div');
    if (cls) d.className = cls;
    d.innerHTML = html;
    var lg = $('log');
    lg.appendChild(d);
    while (lg.childNodes.length > 400) lg.removeChild(lg.firstChild);
    lg.scrollTop = lg.scrollHeight;
  }
  function vb(i, third, base) { return i === HUMAN ? base : third; }
  function nameOf(i) { return i === HUMAN ? '<b>You</b>' : '<b>' + esc(game.bots[i].name) + '</b>'; }
  function flushLog() {
    var h = game.state.hand;
    if (!h) return;
    if (h.id !== lastHandId) {
      lastHandId = h.id; lastLogged = 0;
      logLine('Hand #' + h.id + ' · button: ' + (h.btn === HUMAN ? 'you' : esc(game.bots[h.btn] ? game.bots[h.btn].name : 'empty seat')), 'hand');
    }
    for (; lastLogged < h.actions.length; lastLogged++) {
      var a = h.actions[lastLogged], t = '';
      if (a.type === 'deal' && a.board.length > ui.boardShown) break; // wait until that street is shown
      switch (a.type) {
        case 'sb': t = nameOf(a.seat) + vb(a.seat, ' posts', ' post') + ' SB ' + fmt(a.add); break;
        case 'bb': t = nameOf(a.seat) + vb(a.seat, ' posts', ' post') + ' BB ' + fmt(a.add); break;
        case 'ante': t = nameOf(a.seat) + vb(a.seat, ' posts', ' post') + ' the ante ' + fmt(a.add); break;
        case 'fold': t = nameOf(a.seat) + vb(a.seat, ' folds', ' fold'); break;
        case 'check': t = nameOf(a.seat) + vb(a.seat, ' checks', ' check'); break;
        case 'call': t = nameOf(a.seat) + vb(a.seat, ' calls ', ' call ') + fmt(a.add) + (a.allIn ? ' (all-in)' : ''); break;
        case 'bet': t = nameOf(a.seat) + vb(a.seat, ' bets ', ' bet ') + fmt(a.to) + (a.allIn ? ' (all-in)' : ''); break;
        case 'raise': t = nameOf(a.seat) + vb(a.seat, ' raises to ', ' raise to ') + fmt(a.to) + (a.allIn ? ' (all-in)' : ''); break;
        case 'return': t = 'Uncalled ' + fmt(-a.add) + ' returned to ' + nameOf(a.seat); break;
        case 'deal':
          var nm = a.street === 1 ? 'Flop' : a.street === 2 ? 'Turn' : 'River';
          logLine(nm + ': ' + a.board.map(cardText).join(' '), 'street'); continue;
      }
      if (t) logLine(t);
    }
  }

  /* ---------------------------------------------------------------- showdown */
  function buildShowdown(summary) {
    var h = game.state.hand, res = summary.result;
    var v = { hand: h.id, shown: {}, winCards: {}, hasWin: false, eq: {}, won: {}, msg: '' };
    res.winners.forEach(function (w) { v.won[w.seat] = w.amount; });
    if (!res.uncontested) {
      res.shown.forEach(function (s) { v.shown[s] = true; });
      var top = res.pots[0];
      // highlight best five of main-pot winners
      top.winners.forEach(function (w) {
        var cards = h.holes[w].concat(h.board), idx = E.best5(cards);
        idx.forEach(function (j) { if (j < 2) v.winCards['s' + w + '_' + j] = true; else v.winCards['b' + (j - 2)] = true; });
      });
      v.hasWin = true;
      var parts = res.winners.map(function (w) { return (w.seat === HUMAN ? 'You win ' : esc(game.bots[w.seat].name) + ' wins ') + fmt(w.amount) + ' with ' + E.describe(res.scores[w.seat]); });
      v.msg = parts.join('<br>');
      for (var s in res.allinEq) v.eq[s] = res.allinEq[s];
    } else {
      var w = res.winners[0];
      v.msg = (w.seat === HUMAN ? 'You win ' : esc(game.bots[w.seat].name) + ' wins ') + fmt(w.amount);
    }
    return v;
  }
  function logResult(summary) {
    var h = game.state.hand, res = summary.result;
    if (!res.uncontested) {
      res.shown.forEach(function (s) {
        logLine(nameOf(s) + vb(s, ' shows ', ' show ') + h.holes[s].map(cardText).join(' ') + ' (' + E.describe(res.scores[s]) + ')');
      });
    }
    res.winners.forEach(function (w) { logLine(nameOf(w.seat) + vb(w.seat, ' wins ', ' win ') + fmt(w.amount) + (res.uncontested ? '' : ' with ' + E.describe(res.scores[w.seat])), 'win'); });
    summary.chats.forEach(function (c) {
      bubbles[c.seat] = { text: c.text, until: Date.now() + 3500 };
      logLine(esc(game.bots[c.seat].name) + ': “' + esc(c.text) + '”', 'chat');
    });
    summary.busted.forEach(function (s) {
      var pl = game.isTourney() && game.state.seats[s].place ? ', finishing ' + ordinal(game.state.seats[s].place) : '';
      logLine(nameOf(s) + (s === HUMAN ? ' are' : ' is') + ' out of chips' + pl, 'street');
    });
    if (game.isTourney() && game.liveCount() === 1) { var w = En.liveSeats(game.state)[0]; logLine(nameOf(w) + (w === HUMAN ? ' win' : ' wins') + ' the tournament!', 'win'); }
    // last-hand panel
    var html = '';
    if (!res.uncontested) {
      res.shown.forEach(function (s) {
        html += '<div class="row">' + h.holes[s].map(function (c) { return cardHTML(c); }).join('') + ' ' + (s === HUMAN ? 'You' : esc(game.bots[s].name)) + ': ' + E.describe(res.scores[s]) + '</div>';
      });
    } else html = (res.winners[0].seat === HUMAN ? 'You' : esc(game.bots[res.winners[0].seat].name)) + ' won ' + fmt(res.winners[0].amount) + ' uncontested.';
    if (db.settings.showMucked) {
      for (var i = 0; i < h.p.length; i++) if (i !== HUMAN && h.p[i].inHand && h.p[i].folded) html += '<div class="row" style="opacity:.6">' + h.holes[i].map(function (c) { return cardHTML(c); }).join('') + ' ' + esc(game.bots[i].name) + ' (folded)</div>';
    }
    $('lastHand').innerHTML = html;
    renderPrevHands();
  }

  /* ---------------------------------------------------------------- loop */
  function persist() { if (db.current && game) { db.current.game = game.toJSON(); S.save(db); } }
  function persistDayLog() {
    if (!game || !db.current) return;
    S.saveDayLog(game.seed, game.dayLog);
    if (P.Tracker) P.Tracker.syncHands(game); // hand tracker: finished hands go to the owner's sheet (js/tracker.js)
  }
  /* end of day: archive the full training log (all hole cards, every decision) and download it as a file */
  var lastDayRecord = null;
  function exportDay(entry) {
    if (!game || !entry) return;
    var rec = game.dayRecord(entry);
    lastDayRecord = rec;
    S.archiveDayLog(rec);
    S.clearDayLog();
    if (P.Tracker) P.Tracker.noteDay(game, rec); // hand tracker: one Sessions row (js/tracker.js)
  }
  async function loop(myRun) {
    while (myRun === runId) {
      await gate(); if (myRun !== runId) return;
      var st = game.state, h = st.hand;
      if (!h || h.done) {
        // day-ending conditions
        if (!spectating && db.current && !db.current.settled) {
          if (st.seats[HUMAN].busted) { finishDay('busted'); return; }
          if (game.liveCount() < 2) { finishDay(game.isTourney() ? 'won the tournament' : 'won the table'); return; }
          if (endAfterHand) { finishDay(endAfterHand); return; }
        }
        if (game.liveCount() < 2) { if (spectating) { spectating = false; render(); showSummary(db.current.result); } return; }
        showdownView = null;
        await pace('betweenHands');
        if (myRun !== runId) return;
        var lvBefore = game.state.level;
        game.startHand();
        resetUi(game.state.hand);
        if ((game.state.tour || game.state.sched) && game.state.level !== lvBefore && game.state.handNo > 1)
          logLine('Blinds up: level ' + game.state.level + ' is ' + fmt(game.state.sb) + '/' + fmt(game.state.bb) + (game.state.ante ? ' with a ' + fmt(game.state.ante) + ' ante' : '') + '.', 'street');
        $('preCheckFold').checked = false; $('preCallAny').checked = false;
        persist(); flushLog(); render();
        await pace('deal'); // cards hit the table before anyone acts
        continue;
      }
      var seat = game.toAct();
      if (seat === HUMAN && !spectating) {
        var L = En.legal(st);
        var pre = null, preBox = null;
        if ($('preCheckFold').checked) { pre = L.toCall === 0 ? { type: 'check' } : { type: 'fold' }; preBox = 'checkFold'; }
        else if ($('preCallAny').checked) { pre = { type: L.toCall === 0 ? 'check' : 'call' }; preBox = 'callAny'; }
        $('preCheckFold').checked = false; $('preCallAny').checked = false; // a pre-action fires once
        var action = pre, thinkMs = 0;
        if (!action) {
          // the buttons go live only now that a click can be taken (render() shows "your turn" only while humanResolve is
          // set): during the deal/collect animations before this point a click used to be dropped silently
          raiseTo = L.minTo;
          var actP = new Promise(function (r) { humanResolve = r; });
          render();
          // think time: from the moment the action buttons are live to the action, minus any time spent paused
          var t0 = Date.now(), p0 = pausedTotal();
          if (CP && CP.ponder) CP.ponder(game, HUMAN); // M2: the Elite opponent pre-solves its likely next decision meanwhile
          action = await actP;
          if (CP && CP.ponderStop) CP.ponderStop();
          if (myRun !== runId) return;
          thinkMs = Math.max(0, Date.now() - t0 - (pausedTotal() - p0));
        }
        if (P.Learn && P.Learn.noteAction) P.Learn.noteAction(game, action); // Learn mode hand review: graded / recorded before the action is applied
        if (P.Rating) P.Rating.noteAction(game, action); // decision rating (js/rating.js): graded before the action is applied
        var snap = betSnapshot();
        // Elite observation solves of this action run off the main thread first (js/ai/compute.js)
        if (CP) { await CP.prefetchApply(game, action, { alive: function () { return myRun === runId; } }); if (myRun !== runId) return; }
        // logged only (dayLog / exports); no bot can read it
        var sumH = CP ? CP.apply(game, action, { thinkMs: thinkMs, pre: preBox }) : game.apply(action, { thinkMs: thinkMs, pre: preBox });
        if (CP && CP.ponder) CP.ponder(game, game.toAct(), true); // the next player's solve starts while this action is still being shown
        persist(); if (sumH) persistDayLog(); // the finished hand's record is saved with the state (a reload mid-showdown kept the hand but lost its log)
        await present(snap, sumH, myRun);
        continue;
      }
      // bot: Elite postflop solves run in a worker (or in slices) during the bot's think time (js/ai/compute.js)
      var tb = Date.now(), dec;
      thinkingSeat = seat; render();
      if (CP) {
        CP.thinking(true);
        if (CP.ponder) CP.ponder(game, seat); // M2: an Elite opponent of this bot ponders while it thinks
        dec = await CP.decideBot(game, { scale: thinkScale(), alive: function () { return myRun === runId; } });
        if (myRun !== runId || !dec) { CP.thinking(false); return; }
        // flat timing: an Elite acts at max(think time, minWait), both fixed when its turn started (js/ai/compute.js)
        var waitTo = Math.max(dec.think * thinkScale(), dec.minWait || 0);
        var obsP = CP.prefetchApply(game, dec.action, { hard: tb + (dec.minWait ? waitTo : CP.CFG.hardMs), t0: tb, alive: function () { return myRun === runId; } });
        await sleep(Math.max(0, waitTo - (Date.now() - tb)));
        await obsP;
        if (CP.ponderStop) CP.ponderStop();
        CP.thinking(false);
      } else {
        dec = game.decideBot();
        await sleep(Math.max(0, dec.think * thinkScale() - (Date.now() - tb))); // the decision's own compute time is part of the think time
      }
      if (TIMINGLOG && game.bots[seat]) timingLog(seat, dec, Date.now() - tb);
      await gate();
      if (myRun !== runId) return;
      thinkingSeat = -1;
      var snapB = betSnapshot();
      if (P.Learn && P.Learn.noteAction) P.Learn.noteAction(game, dec.action); // Learn mode hand review records the public action (nothing when off)
      var summary = CP ? CP.apply(game, dec.action) : game.apply(dec.action);
      if (CP && CP.ponder) CP.ponder(game, game.toAct(), true);
      persist(); if (summary) persistDayLog();
      await present(snapB, summary, myRun);
    }
  }
  /* test only (?timinglog=1): realised bot delay vs what it did and held, for sim/bench/diag/timing_mi.py. The hole cards
     are read here from the page's own engine for the log line only; no bot sees this. */
  function timingLog(seat, dec, ms) {
    try {
      var b = game.bots[seat], h = game.state.hand, ho = h.holes[seat], m = dec.meta || {}, str = null;
      if (ho) {
        if (h.board.length >= 3) str = +P.Equity.comboStrengths(h.board).made[C.comboIndex(ho[0], ho[1])].toFixed(3);
        else str = +(1 - P.Ranges.classPercentile[C.classOf(ho[0], ho[1])]).toFixed(3);
      }
      console.log('TIMING ' + JSON.stringify({ tier: b.tier, style: b.p && b.p.timing || null, street: h.street, ms: ms, scale: thinkScale(), think: dec.think,
        minWait: dec.minWait || 0, act: dec.action.type + (dec.action.to && dec.action.to >= En.legal(game.state).maxTo ? '-allin' : ''), str: str,
        path: m.path || null, it: m.solver ? m.solver.it : null, forced: m.solver ? !!m.solver.forced : null }));
    } catch (e) { console.log('TIMING error ' + e.message); }
  }
  /* bets on the table just before an action (so we can show the final bet before chips are collected) */
  function betSnapshot() {
    var h = game.state.hand;
    return { hand: h.id, street: h.street, seat: h.toAct, bets: h.p.map(function (p) { return p.bet; }), n: h.actions.length };
  }
  /* Show what just happened at a human pace: the action, chips collected, streets dealt one at a time
     (all-in runouts with cards face up and odds), then the result. The engine has already resolved everything. */
  async function present(snap, summary, myRun) {
    var h = game.state.hand;
    var roundEnded = h.done || h.street !== snap.street || h.board.length > ui.boardShown;
    if (!roundEnded) { flushLog(); render(); return; }
    // the final bet of the round stays visible for a moment
    var bets = snap.bets.slice();
    for (var k = snap.n; k < h.actions.length; k++) {
      var a = h.actions[k];
      if (a.seat === snap.seat && a.street === snap.street && a.type !== 'deal' && a.type !== 'return') bets[a.seat] = a.to;
    }
    ui.frozenBets = bets; ui.hideResult = !!summary;
    flushLog(); render();
    await pace('lastAction'); if (myRun !== runId) return;
    ui.frozenBets = null; render();
    await pace('collect'); if (myRun !== runId) return;
    if (h.done && h.allinSnapshot && h.board.length > ui.boardShown) {
      ui.revealSeats = h.allinSnapshot.seats.slice();
      logLine('All-in: cards are turned face up', 'street');
      render();
      await pace('allInReveal'); if (myRun !== runId) return;
    }
    while (ui.boardShown < h.board.length) {
      ui.boardShown = ui.boardShown < 3 ? 3 : ui.boardShown + 1;
      flushLog(); render();
      await pace(h.done ? 'runoutStreet' : 'street'); if (myRun !== runId) return;
    }
    if (summary) {
      ui.hideResult = false; ui.revealSeats = null;
      showdownView = buildShowdown(summary); flushLog(); logResult(summary); render();
      persistDayLog();
      await pace(summary.result.uncontested ? 'uncontested' : 'showdown');
    }
  }

  /* ---------------------------------------------------------------- day lifecycle */
  function modeLabel(m) { return { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced', elite: 'Elite', mixed: 'Mixed' }[m] || m; }

  /* ---------------------------------------------------------------- table options (start screen) */
  var TABLE_DEFAULT = { players: 5, bb: 50, stackBB: 20, ante: false };
  var OPT_PLAYERS = [3, 4, 5, 6, 7, 8, 9, 10], OPT_BB = [10, 20, 50, 100, 200], OPT_STACK = [10, 20, 30, 50, 100, 200];
  function sbOf(bb) { return Math.max(1, Math.floor(bb / 2)); }
  function clampOpt(v, list, d) { v = +v; return list.indexOf(v) >= 0 ? v : d; }
  function tableOpts() {
    var t = (db && db.settings && db.settings.table) || {};
    return { players: clampOpt(t.players, OPT_PLAYERS, TABLE_DEFAULT.players), bb: clampOpt(t.bb, OPT_BB, TABLE_DEFAULT.bb),
      stackBB: clampOpt(t.stackBB, OPT_STACK, TABLE_DEFAULT.stackBB), ante: !!t.ante };
  }
  function optsDefault(o) { return o.players === TABLE_DEFAULT.players && o.bb === TABLE_DEFAULT.bb && o.stackBB === TABLE_DEFAULT.stackBB && o.ante === TABLE_DEFAULT.ante; }
  function optsSummary(o, tourney) {
    if (tourney) return o.players === TABLE_DEFAULT.players ? '' : o.players + ' players';
    return o.players + ' players · ' + fmt(sbOf(o.bb)) + '/' + fmt(o.bb) + ' · ' + o.stackBB + 'bb' + (o.ante ? ' · ante' : '');
  }
  /* rising blinds for a day at non-default stakes: the standard schedule scaled to the chosen big blind */
  function daySched(o) {
    var DR = P.Tourney.DAY_RISING, f = o.bb / DR.blinds[0][1];
    if (P.Tourney.dayStructure.length >= 2) return P.Tourney.dayStructure(sbOf(o.bb), o.bb, o.ante ? o.bb : 0);
    return { handsPerLevel: DR.handsPerLevel, levels: DR.blinds.map(function (b) { var bb = Math.round(b[1] * f); return [Math.round(b[0] * f), bb, o.ante ? bb : 0]; }) };
  }
  function tourStructure(n) { try { return typeof P.Tourney.structure === 'function' ? P.Tourney.structure(n) : null; } catch (e) { return null; } }

  function startDay(mode, format, rising, topts) {
    format = format === 'tourney' ? 'tourney' : 'day';
    var o = topts || tableOpts();
    var seed = P.hashSeed(S.today() + ':' + Date.now() + ':' + Math.random());
    var gopts = { mode: mode, format: format, risingBlinds: format === 'day' && !!rising, seed: seed, humanSeat: HUMAN, humanName: 'You', numPlayers: o.players };
    if (format === 'day') {
      var stk = o.bb * o.stackBB;
      gopts.startStack = stk; gopts.stack = stk; gopts.sb = sbOf(o.bb); gopts.bb = o.bb; gopts.ante = o.ante ? o.bb : 0;
      if (rising && P.Tourney.dayStructure.length < 2) gopts.sched = daySched(o); // older engine: scale the schedule here
    }
    game = new P.Game(gopts);
    db.current = { date: S.today(), mode: mode, format: format, game: game.toJSON(), settled: false };
    S.save(db);
    spectating = false; endAfterHand = null; showdownView = null; lastHandId = -1; resetUi(null);
    thinkingSeat = -1; bubbles = {}; humanResolve = null;
    $('log').innerHTML = ''; $('lastHand').textContent = '–'; $('prevHands').innerHTML = '<span class="muted">No completed hands yet.</span>'; $('prevCount').textContent = '';
    if (format === 'tourney') {
      var lv = game.tour.levels[0];
      logLine('New tournament: ' + modeLabel(mode) + ' table. Buy-in ' + fmt(game.tour.buyIn) + ', everyone starts with ' + fmt(game.tour.stack) + ' in chips. Blinds start at ' + fmt(lv[0]) + '/' + fmt(lv[1]) + ' and go up every ' + game.tour.handsPerLevel + ' hands. 1st wins ' + fmt(game.tour.prizes[0]) + ', 2nd gets ' + fmt(game.tour.prizes[1] || 0) + '.', 'street');
    } else {
      var st0 = game.state, lv0 = game.sched ? game.sched.levels[0] : null;
      var bl = lv0 ? fmt(lv0[0]) + '/' + fmt(lv0[1]) + (lv0[2] ? ' + ' + fmt(lv0[2]) + ' ante' : '') : stakesText(st0);
      var bbNow = lv0 ? lv0[1] : st0.bb;
      logLine('New day: ' + modeLabel(mode) + ' table, ' + st0.seats.length + ' players' + (game.sched ? ' with rising blinds' : '') + '. Everyone starts with ' + fmt(startStack()) + ' (' + Math.round(startStack() / bbNow) + 'bb); blinds ' +
        (game.sched ? 'start at ' + bl + ' and go up every ' + game.sched.handsPerLevel + ' hands.' : 'are ' + bl + '.'), 'street');
    }
    closeModal(); buildSeats(); render();
    runLoop();
  }
  /* start (or restart) the table loop; an exception inside it would otherwise leave the table frozen with no way out
     (and a reload would resume into the same state), so the day is ended cleanly instead */
  function runLoop() {
    var my = ++runId;
    loop(my).catch(function (e) {
      console.error('JSERROR table loop: ' + (e && e.stack || e));
      if (my !== runId) return;
      runId++; humanResolve = null; thinkingSeat = -1; spectating = false;
      try { if (game && db.current && !db.current.settled) finishDay('table error'); else showSummary(db.current && db.current.result); }
      catch (e2) { console.error('JSERROR recovery: ' + (e2 && e2.stack || e2)); db.current = null; S.save(db); game = null; showStart('Something went wrong with the last table, so it was closed.'); }
    });
  }

  function finishDay(reason) {
    var stack = game.state.seats[HUMAN].stack, tour = null;
    if (game.isTourney()) {
      // leaving early counts as finishing last of the players still in
      var place = game.state.seats[HUMAN].place || game.liveCount();
      tour = { place: place, prize: P.Tourney.prizeFor(game.tour, place), buyIn: game.tour.buyIn };
    }
    var entry = S.settle(db, reason, stack, tour);
    endAfterHand = null; thinkingSeat = -1; humanResolve = null;
    exportDay(entry);
    render();
    showSummary(entry, true);
  }

  function requestEndDay() {
    if (spectating) { runId++; spectating = false; thinkingSeat = -1; render(); showSummary(db.current.result); return; }
    if (!db.current || db.current.settled) return;
    var h = game.state.hand;
    if (h && !h.done && h.p[HUMAN].inHand && !h.p[HUMAN].folded) {
      endAfterHand = 'ended early';
      logLine('The day will end after this hand.', 'street');
      return;
    }
    runId++;
    finishDay('ended early');
  }

  /* ---------------------------------------------------------------- modals */
  function openModal(html) { $('modalBox').innerHTML = html; $('modal').classList.remove('hidden'); }
  function closeModal() { $('modal').classList.add('hidden'); }

  function modeCard(mode, title, level, line) {
    var pips = '';
    for (var i = 1; i <= 4; i++) pips += '<i class="' + (i <= level ? 'on' : '') + '"></i>';
    return '<button class="modecard m-' + mode + '" data-mode="' + mode + '"><b>' + title + '</b>' + (level ? '<span class="pips" title="Difficulty ' + level + ' of 4">' + pips + '</span>' : '') + '<span class="line">' + line + '</span></button>';
  }

  var optsOpen = false;
  function segHTML(key, list, cur, label, dis) {
    return '<div class="optrow' + (dis ? ' dis' : '') + '"><span class="optlbl">' + label + '</span><div class="seg">' + list.map(function (v) {
      return '<button data-opt="' + key + '" data-v="' + v[0] + '" class="' + (String(v[0]) === String(cur) ? 'on' : '') + '"' + (dis ? ' disabled' : '') + '>' + v[1] + '</button>';
    }).join('') + '</div></div>';
  }
  function optionsHTML(o, fmtSel) {
    var isT = fmtSel === 'tourney', sum = optsSummary(o, isT), changed = isT ? o.players !== TABLE_DEFAULT.players : !optsDefault(o);
    var h = '<div class="tableopts"><div class="optbar"><button class="optlink" id="optToggle" aria-expanded="' + optsOpen + '">&#9881; Table options ' + (optsOpen ? '&#9662;' : '&#9656;') + '</button>' +
      (changed ? '<span class="optsum">' + sum + '</span><a href="#" class="optreset" id="optReset">Reset to default</a>' : '') + '</div>';
    if (optsOpen) {
      h += '<div class="optpanel">' +
        segHTML('players', OPT_PLAYERS.map(function (v) { return [v, v]; }), o.players, 'Players') +
        segHTML('bb', OPT_BB.map(function (v) { return [v, fmt(sbOf(v)) + '/' + fmt(v)]; }), o.bb, 'Blinds', isT) +
        segHTML('stackBB', OPT_STACK.map(function (v) { return [v, v + 'bb']; }), o.stackBB, 'Starting stack', isT) +
        segHTML('ante', [['0', 'None'], ['1', 'Big-blind ante']], o.ante ? '1' : '0', 'Ante', isT) +
        '<div class="optnote">' + (isT ? 'Tournaments keep their own blinds, stack and payout; only the number of players applies.' :
          'Starting stack ' + fmt(o.bb * o.stackBB) + '. ') + ' Changes apply to the next ' + (isT ? 'tournament' : 'day') + ' you start.</div></div>';
    }
    return h + '</div>';
  }
  function showStart(note) {
    var fmtSel = db.settings.format === 'tourney' ? 'tourney' : 'day', TC = P.Tourney.CONFIG, DR = P.Tourney.DAY_RISING;
    var o = tableOpts(), TS = fmtSel === 'tourney' ? tourStructure(o.players) : null;
    var net = '<b class="' + (db.netTotal >= 0 ? 'pos' : 'neg') + '">' + fmtSigned(db.netTotal) + '</b>';
    var rec = S.tourneyRecord(db);
    var tBuy = (TS && TS.buyIn) || TC.buyIn, tStack = (TS && TS.stack) || TC.stack, tLv = TS ? TS.levels[0] : TC.blinds[0], tHpl = (TS && TS.handsPerLevel) || TC.handsPerLevel;
    var tPrizes = (TS && TS.prizes) || TC.prizes, tAnte = TC.anteFromLevel;
    if (TS) for (var li = 0; li < TS.levels.length; li++) if (TS.levels[li][2]) { tAnte = li + 1; break; }
    var prizeTxt = '<b>Win it and take ' + fmt(tPrizes[0]) + '.' + (tPrizes.length > 1 ? ' ' + tPrizes.slice(1).map(function (z, k) { return ordinal(k + 2) + (z === tBuy ? ' gets your buy-in back' : ' wins ' + fmt(z)); }).join(', ') + '.' : '') + '</b>';
    var dayStk = fmt(o.bb * o.stackBB), daySch = daySched(o);
    var h = '<h2>' + (fmtSel === 'tourney' ? 'Start a tournament' : 'Start a new day') + '</h2>' + (note ? '<p>' + note + '</p>' : '') +
      (!S.demo ? '<p><a style="color:inherit" href="?demo=learn">Try a three-player table with Learn on →</a> &nbsp; No saved stats.</p>' : '') +
      '<div class="fmttoggle"><button data-fmt="day" class="' + (fmtSel === 'day' ? 'on' : '') + '">Day</button><button data-fmt="tourney" class="' + (fmtSel === 'tourney' ? 'on' : '') + '">Tournament</button></div>' +
      (fmtSel === 'tourney'
        ? '<p>' + o.players + ' players, buy-in <b>' + fmt(tBuy) + '</b>. Everyone starts with ' + fmt(tStack) + ' in chips, blinds start at ' + fmt(tLv[0]) + '/' + fmt(tLv[1]) + ' and go up every ' + tHpl + ' hands, with an ante from level ' + tAnte + '. Play until one player has every chip. ' + prizeTxt + ' Prize minus buy-in goes into your all-time net (currently ' + net + ').</p>' +
          (rec.n ? '<p style="font-size:12px">Your record: ' + rec.n + ' tournament' + (rec.n === 1 ? '' : 's') + ', ' + rec.wins + ' win' + (rec.wins === 1 ? '' : 's') + ', ' + rec.top2 + ' in the money, average finish ' + (rec.placeSum / rec.n).toFixed(1) + ', net ' + fmtSigned(rec.net) + '.</p>' : '')
        : '<p>' + o.players + ' players. Everyone starts with <b>' + dayStk + '</b> (' + o.stackBB + 'bb) and the blinds are <b>' + fmt(sbOf(o.bb)) + '/' + fmt(o.bb) + '</b>' + (o.ante ? ' with a <b>' + fmt(o.bb) + ' big-blind ante</b>' : '') + (db.settings.risingBlinds ? ', <b>going up every ' + DR.handsPerLevel + ' hands</b> (' + daySch.levels.slice(1, 4).map(function (b) { return fmt(b[0]) + '/' + fmt(b[1]); }).join(', ') + '…)' : '') + '. Busted players stay out until tomorrow. Whatever you\'re up or down at the end of the day is added to your all-time net (currently ' + net + ').</p>' +
          '<label class="risetoggle"><input type="checkbox" id="optRising"' + (db.settings.risingBlinds ? ' checked' : '') + '> Raise blinds: they go up every ' + DR.handsPerLevel + ' hands, so the day speeds up and short stacks have to act</label>') +
      '<div class="modes">' +
      modeCard('beginner', 'Beginner', 1, 'Players a few weeks into poker.') +
      modeCard('intermediate', 'Intermediate', 2, 'Solid regulars who know the theory.') +
      modeCard('advanced', 'Advanced', 3, 'Near-optimal players.') +
      modeCard('elite', 'Elite', 4, 'Real-time solver players. They beat every other tier heads-up.') +
      modeCard('mixed', 'Mixed', 0, 'A realistic table that seats different skill levels together.') +
      '</div>' + optionsHTML(o, fmtSel) + (P.Trainer && P.Features.pushFold ? '<button class="optlink" id="btnDrill">&#9824; Push/fold drill: practise short-stack shoves &#9656;</button>' : '') + '<p style="font-size:12px">Each bot gets a different hidden personality and emotional state. They are revealed at the end of the day.</p>' +
      (P.Tracker && P.Tracker.ENDPOINT() ? '<p class="privacy">Hands you play are shared anonymously (no names or personal data) to help improve the bots. You can turn this off in Settings.</p>' : '');
    openModal(h);
    Array.prototype.forEach.call(document.querySelectorAll('.modecard'), function (b) { b.onclick = function () { startDay(b.getAttribute('data-mode'), fmtSel, fmtSel === 'day' && db.settings.risingBlinds, tableOpts()); }; });
    if ($('optRising')) $('optRising').onchange = function () { db.settings.risingBlinds = this.checked; S.save(db); showStart(note); };
    Array.prototype.forEach.call(document.querySelectorAll('.fmttoggle button'), function (b) { b.onclick = function () { db.settings.format = b.getAttribute('data-fmt'); S.save(db); showStart(note); }; });
    var keepScroll = function () { var sc = $('modalBox').scrollTop; showStart(note); $('modalBox').scrollTop = sc; };
    $('optToggle').onclick = function () { optsOpen = !optsOpen; keepScroll(); };
    if ($('optReset')) $('optReset').onclick = function (e) { e.preventDefault(); db.settings.table = {}; S.save(db); keepScroll(); };
    if ($('btnDrill')) $('btnDrill').onclick = function () { P.Trainer.open(function () { showStart(note); }); };
    Array.prototype.forEach.call(document.querySelectorAll('.seg button'), function (b) {
      b.onclick = function () {
        var t = db.settings.table = tableOpts(), k = b.getAttribute('data-opt'), v = b.getAttribute('data-v');
        t[k] = k === 'ante' ? v === '1' : +v; S.save(db); keepScroll();
      };
    });
  }

  function userStats() {
    if (!game) return '';
    var s = game.stats.s[HUMAN];
    function pc(a, b) { return b ? Math.round(100 * a / b) + '%' : '–'; }
    var af = s.pass ? (s.agg / s.pass).toFixed(1) : (s.agg ? '∞' : '–');
    return '<div class="mystats"><div><b>' + s.hands + '</b><span>hands dealt</span></div><div><b>' + pc(s.vpip, s.hands) + '</b><span>VPIP</span></div><div><b>' + pc(s.pfr, s.hands) + '</b><span>PFR</span></div><div><b>' + af + '</b><span>Aggression</span></div>' +
      '<div><b>' + pc(s.threeBet, s.threeBetOpp) + '</b><span>3-bet</span></div><div><b>' + pc(s.cbet, s.cbetOpp) + '</b><span>C-bet</span></div><div><b>' + pc(s.wtsd, s.sawFlop) + '</b><span>WTSD</span></div><div><b>' + pc(s.wsd, s.wtsd) + '</b><span>W$SD</span></div></div>';
  }

  function showSummary(entry, live) {
    if (!entry) { showStart(); return; }
    var reasons = { 'busted': 'You busted.', 'won the table': 'You won every chip at the table!', 'ended early': 'You ended the day.', 'day ended': 'The day ended at midnight.', 'midnight': 'The day ended at midnight.', 'table error': 'Something went wrong at the table, so the day was ended at your current stack.' };
    var bots = game && db.current && db.current.result === entry ? Object.keys(game.bots).map(function (s) { return game.bots[s]; }) : null;
    var isT = entry.format === 'tourney', h;
    if (isT) {
      var tr = { 'busted': 'You were knocked out in ' + ordinal(entry.place) + ' place.', 'won the tournament': 'You won the tournament!', 'ended early': 'You left the tournament (' + ordinal(entry.place) + ' place).', 'table error': 'Something went wrong at the table, so the tournament was ended (' + ordinal(entry.place) + ' place).' };
      h = '<h2>Tournament over · ' + modeLabel(entry.mode) + '</h2><p>' + (tr[entry.reason] || entry.reason) + ' ' + entry.hands + (entry.hands === 1 ? ' hand' : ' hands') + ' played.</p>' +
        '<div class="big ' + (entry.result > 0 ? 'pos' : entry.result < 0 ? 'neg' : '') + '">' + ordinal(entry.place) + ' · ' + fmtSigned(entry.result) + '</div>' +
        '<p>Prize ' + fmt(entry.prize || 0) + ' minus the ' + fmt(entry.buyIn || (game && game.tour && game.tour.buyIn) || P.Tourney.CONFIG.buyIn) + ' buy-in. All-time net: <b class="' + (db.netTotal >= 0 ? 'pos' : 'neg') + '">' + fmtSigned(db.netTotal) + '</b></p>';
      var rec = S.tourneyRecord(db);
      h += '<p style="font-size:12px">Tournament record: ' + rec.n + ' played, ' + rec.wins + ' won, ' + rec.top2 + ' in the money, average finish ' + (rec.placeSum / Math.max(1, rec.n)).toFixed(1) + ', net ' + fmtSigned(rec.net) + '.</p>';
    } else {
      h = '<h2>Day over: ' + esc(entry.date) + ' · ' + modeLabel(entry.mode) + '</h2><p>' + (reasons[entry.reason] || entry.reason) + ' ' + entry.hands + (entry.hands === 1 ? ' hand' : ' hands') + ' played.</p>' +
        '<div class="big ' + (entry.result >= 0 ? 'pos' : 'neg') + '">' + fmtSigned(entry.result) + '</div>' +
        '<p>All-time net: <b class="' + (db.netTotal >= 0 ? 'pos' : 'neg') + '">' + fmtSigned(db.netTotal) + '</b></p>';
    }
    if (live) h += '<h3>' + (isT ? 'Your stats' : 'Your stats today') + '</h3>' + userStats();
    h += '<h3>Who you were playing</h3><div class="recap">';
    var list = bots || entry.bots;
    list.forEach(function (b) {
      var stack = bots ? game.state.seats[b.seat].stack : b.stack, busted = bots ? game.state.seats[b.seat].busted : b.busted;
      var bPlace = isT && bots ? game.state.seats[b.seat].place : 0;
      var evs = bots ? b.psyche.events.filter(function (e) { return e.text; }).slice(-3).map(function (e) { return (e.hand !== undefined ? 'hand ' + e.hand + ': ' : '') + esc(e.text); }).join(' · ') : '';
      var tilts = bots ? b.psyche.tiltEpisodes : b.tiltEpisodes;
      h += '<div class="bot"><div class="av">' + b.avatar + '</div><div><div class="ttl">' + esc(b.name) + ' – ' + esc(b.label) + '<span class="tier">' + b.tier + '</span></div>' +
        (b.blurb ? '<div class="desc">' + esc(b.blurb) + '</div>' : '') +
        (isT && bots && b.t ? '<div class="desc">In the tournament it ' + esc(P.TourneyPsyche.describe(b)) + '.</div>' : '') +
        '<div class="ev">' + (tilts ? 'Tilted ' + tilts + 'x. ' : '') + evs + '</div></div><div>' + (bPlace ? ordinal(bPlace) : busted ? '<span class="neg">busted</span>' : fmt(stack)) + '</div></div>';
    });
    h += '</div><div class="row-btns">';
    if (live && game && game.liveCount() > 1 && game.state.seats[HUMAN].busted) h += '<button id="btnWatch" class="ghost">Watch the bots finish</button>';
    if (P.LeakReport && P.Features.leakReport) h += '<button id="btnLeaks" class="ghost">Leak report</button>';
    h += '<button id="btnDlDay" class="ghost">Download today\'s hands</button><button id="btnDlHist" class="ghost">Download all history</button>';
    h += '<button id="btnNewDay">Start a new day</button></div>';
    openModal(h);
    $('btnDlDay').onclick = function () { downloadDayLog(entry); };
    if ($('btnLeaks')) $('btnLeaks').onclick = function () { P.LeakReport.open(function () { showSummary(entry, live); }); };
    $('btnDlHist').onclick = downloadHistory;
    $('btnNewDay').onclick = function () { runId++; showStart(); };
    if (isT) $('btnNewDay').textContent = 'Play again';
    if ($('btnWatch')) $('btnWatch').onclick = function () { closeModal(); spectating = true; render(); runLoop(); };
  }

  /* Today's hands, showing only what a player at the table could have seen: your cards, the board, every
     action, and the cards that were shown down. Folded/mucked hands stay hidden. */
  function showHands(openId) {
    if (!game) return;
    var hands = game.dayLog.slice().reverse();
    var h = '<h2>Previous hands</h2>';
    if (!hands.length) h += '<p>No completed hands yet.</p>';
    if (openId !== undefined) {
      var r = game.dayLog.filter(function (x) { return x.hand === openId; })[0];
      if (r) h = '<h2>Hand #' + r.hand + '</h2>' + handDetail(r) + '<div class="row-btns"><button id="btnBackHands" class="ghost">Back to list</button><button id="btnClose">Close</button></div>';
    } else {
      h += '<table class="hist"><tr><th>#</th><th>Your cards</th><th>Board</th><th>Winner</th><th>You</th></tr>';
      hands.forEach(function (r) {
        var me = r.players.filter(function (p) { return p.human; })[0];
        var win = r.result.winners.map(function (w) { return esc(w.name) + (w.hand ? ' (' + esc(w.hand) + ')' : ''); }).join(', ');
        h += '<tr class="clickrow" data-hand="' + r.hand + '"><td>' + r.hand + '</td><td>' + (me ? me.hole.map(prettyCard).join(' ') : '\u2013') + '</td><td>' + r.board.map(prettyCard).join(' ') +
          '</td><td>' + win + '</td><td class="' + (me && me.net > 0 ? 'pos' : me && me.net < 0 ? 'neg' : '') + '">' + (me ? fmtSigned(me.net) : '') + '</td></tr>';
      });
      h += '</table><div class="row-btns"><button id="btnClose">Close</button></div>';
    }
    openModal(h);
    $('btnClose').onclick = closeModal;
    if ($('btnBackHands')) $('btnBackHands').onclick = function () { showHands(); };
    Array.prototype.forEach.call(document.querySelectorAll('.clickrow'), function (tr) { tr.onclick = function () { showHands(+tr.getAttribute('data-hand')); }; });
  }
  /* compact "Previous hands" list in the side panel: only hands whose result has been presented */
  function renderPrevHands() {
    if (!game || !$('prevHands')) return;
    if (P.HandTools && P.Features.historyTools) return P.HandTools.renderPanel(); // star / filter / sort (js/handtools.js)
    var cur = game.state.hand, hide = cur && ui.hideResult;
    var hands = game.dayLog.filter(function (r) { return !(hide && r.hand === cur.id); }).slice(-8).reverse();
    $('prevCount').textContent = game.dayLog.length ? '(' + game.dayLog.length + ')' : '';
    if (!hands.length) { $('prevHands').innerHTML = '<span class="muted">No completed hands yet.</span>'; return; }
    var h = '';
    hands.forEach(function (r) {
      var me = r.players.filter(function (p) { return p.human; })[0];
      h += '<div class="prow" data-hand="' + r.hand + '"><span class="muted">#' + r.hand + '</span><span>' + (me ? me.hole.map(prettyCard).join(' ') : '<span class="muted">out</span>') +
        '</span><span class="' + (me && me.net > 0 ? 'pos' : me && me.net < 0 ? 'neg' : 'muted') + '">' + (me ? (me.net ? fmtSigned(me.net) : (me.folded ? 'fold' : '0')) : '') + '</span></div>';
    });
    if (game.dayLog.length > hands.length) h += '<a href="#" id="prevAll" class="prevall">All ' + game.dayLog.length + ' hands →</a>';
    $('prevHands').innerHTML = h;
    Array.prototype.forEach.call(document.querySelectorAll('#prevHands .prow'), function (el) { el.onclick = function () { showHands(+el.getAttribute('data-hand')); }; });
    if ($('prevAll')) $('prevAll').onclick = function (e) { e.preventDefault(); showHands(); };
  }
  function prettyCard(cs) { var c = C.parseCard(cs); return '<span class="' + (((c & 3) === 1 || (c & 3) === 2) ? 'redtxt' : '') + '">' + cardText(c) + '</span>'; }
  function handDetail(r) {
    var shown = {}, pos = null;
    (r.result.shown || []).forEach(function (s) { shown[s] = true; });
    try { pos = P.Learn && P.Learn.recordPositions ? P.Learn.recordPositions(r) : null; } catch (e) { pos = null; }
    var bl = r.blinds ? '<div class="muted" style="margin-bottom:6px">Blinds ' + fmt(r.blinds[0]) + '/' + fmt(r.blinds[1]) + (r.blinds[2] ? ' + ' + fmt(r.blinds[2]) + ' ante' : '') + '</div>' : '';
    var out = '<div class="handdetail"><div class="hdplayers">' + bl;
    r.players.forEach(function (p) {
      var vis = p.human || shown[p.seat];
      out += '<div><b>' + esc(p.name) + '</b> <span class="muted">' + ((pos && pos[p.seat]) || p.position) + ' \u00b7 ' + fmt(p.startStack) + '</span><br>' +
        (vis ? p.hole.map(prettyCard).join(' ') : '<span class="muted">' + (p.folded ? 'folded' : 'mucked') + '</span>') +
        ' <span class="' + (p.net > 0 ? 'pos' : p.net < 0 ? 'neg' : 'muted') + '">' + fmtSigned(p.net) + '</span></div>';
    });
    out += '</div><div class="hdactions">';
    var streets = ['Preflop', 'Flop', 'Turn', 'River'];
    out += '<div class="street">Preflop</div>';
    r.actions.forEach(function (a) {
      if (a.deal) { out += '<div class="street">' + streets[a.street] + ': ' + a.deal.map(prettyCard).join(' ') + '</div>'; return; }
      var t = { sb: 'posts SB ' + fmt(a.add), bb: 'posts BB ' + fmt(a.add), ante: 'posts the ante ' + fmt(a.add), fold: 'folds', check: 'checks', call: 'calls ' + fmt(a.add),
        bet: 'bets ' + fmt(a.to), raise: 'raises to ' + fmt(a.to), 'return': 'gets ' + fmt(-a.add) + ' back (uncalled)' }[a.type] || a.type;
      if (a.name === 'You') t = t.replace(/^(posts|folds|checks|calls|bets|raises|gets)/, function (w) { return { posts: 'post', folds: 'fold', checks: 'check', calls: 'call', bets: 'bet', raises: 'raise', gets: 'get' }[w]; });
      var potTxt = a.type === 'sb' || a.type === 'bb' || a.type === 'ante' ? '' : '<span class="muted"> \u00b7 pot ' + fmt(a.potBefore || 0) + '</span>';
      out += '<div>' + esc(a.name) + ' ' + t + (a.allIn ? ' <b>(all-in)</b>' : '') + potTxt + '</div>';
    });
    out += '<div class="street">Result</div>' + r.result.winners.map(function (w) { return '<div class="pos">' + esc(w.name) + ' wins ' + fmt(w.amount) + (w.hand ? ' with ' + esc(w.hand) : '') + '</div>'; }).join('');
    return out + '</div></div>';
  }

  /* downloads offered on the day-over screen (no in-app history view) */
  function downloadDayLog(entry) {
    var rec = lastDayRecord && lastDayRecord.date === entry.date ? lastDayRecord : S.archivedLogs().filter(function (r) { return r.date === entry.date; }).pop();
    if (!rec && game) rec = game.dayRecord(entry);
    if (rec) S.downloadJSON(rec, 'poker-log-' + entry.date + '.json');
  }
  function downloadHistory() {
    S.downloadJSON({ format: 'practice-table-history-v1', netTotal: db.netTotal, days: db.history, logs: S.archivedLogs() }, 'poker-history-' + S.today() + '.json');
  }

  /* Settings → New features: one switch per optional feature (js/features.js) */
  function featureRows() {
    var list = P.FeatureFlags ? P.FeatureFlags.list() : [];
    if (!list.length) return '';
    return '<h3 class="sethead">New features</h3>' + list.map(function (f) {
      return '<div class="setrow"><span>' + esc(f.label) + '</span><input type="checkbox" data-feature="' + f.id + '"' + (P.Features[f.id] ? ' checked' : '') + '></div>';
    }).join('');
  }
  function showSettings() {
    var sp = speed();
    var h = '<h2>Settings</h2>' +
      '<div class="setrow"><span>Bot speed</span><select id="setSpeed">' +
      [[1.4, 'Relaxed'], [1, 'Normal'], [0.45, 'Fast'], [0.12, 'Turbo']].map(function (o) { return '<option value="' + o[0] + '"' + (Math.abs(o[0] - sp) < 0.01 ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></div>' +
      '<div class="setrow"><span>Training: show folded/mucked bot hands after each hand</span><input type="checkbox" id="setMucked"' + (db.settings.showMucked ? ' checked' : '') + '></div>' +
      '<div class="setrow"><span>Share hand histories to help improve the bots (anonymous unless you add a name below)</span><input type="checkbox" id="setShare"' + (db.settings.shareLogs !== false ? ' checked' : '') + '></div>' +
      '<div class="setrow"><span>Name on shared hands (optional)</span><input type="text" id="setTrackName" maxlength="40" placeholder="anonymous" value="' + esc(db.settings.trackerName || '') + '"></div>' +
      '<div class="setrow"><span>Erase all history and all-time net</span><button id="setReset" class="warn">Reset</button></div>' +
      featureRows() +
      '<div class="row-btns"><button id="btnClose">Done</button></div>';
    openModal(h);
    $('setSpeed').onchange = function () { db.settings.speed = parseFloat(this.value); S.save(db); };
    $('setMucked').onchange = function () { db.settings.showMucked = this.checked; S.save(db); render(); };
    $('setShare').onchange = function () { db.settings.shareLogs = this.checked; S.save(db); };
    $('setTrackName').onchange = function () { db.settings.trackerName = this.value.trim().slice(0, 40); S.save(db); };
    Array.prototype.forEach.call(document.querySelectorAll('[data-feature]'), function (el) {
      el.onchange = function () { P.FeatureFlags.set(db.settings, el.getAttribute('data-feature'), el.checked); S.save(db); render(); renderPrevHands(); };
    });
    $('setReset').onclick = function () {
      if (!confirm('Erase all history, the all-time net and the current day?')) return;
      runId++; humanResolve = null; thinkingSeat = -1; S.clearSave(); db = S.load(); game = null;
      if (P.FeatureFlags) P.FeatureFlags.apply(db.settings);
      showStart();
    };
    $('btnClose').onclick = function () {
      closeModal();
      if (!game || !db.current || db.current.settled) { if (!game) showStart(); }
    };
  }

  /* ---------------------------------------------------------------- init */
  function bind() {
    $('btnFold').onclick = function () { humanAct('fold'); };
    $('btnCall').onclick = function () { humanAct('call'); };
    $('btnRaise').onclick = function () { humanAct('raise'); };
    $('raiseSlider').oninput = function () { setRaise(+this.value); };
    $('raiseInput').oninput = function () { setRaise(+this.value, true); };   // label shows the snapped amount while typing
    $('raiseInput').onchange = function () { setRaise(+this.value); };
    $('raiseInput').onblur = function () { setRaise(+this.value); };
    ['raiseSlider', 'raiseInput'].forEach(function (id) {
      $(id).addEventListener('wheel', function (e) { e.preventDefault(); nudgeRaise(e.deltaY < 0 ? 1 : -1); }, { passive: false });
      $(id).addEventListener('keydown', function (e) {
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); nudgeRaise(1); }
        if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); nudgeRaise(-1); }
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.presets button'), function (b) { b.onclick = function () { preset(b.getAttribute('data-p')); }; });
    $('btnEndDay').onclick = function () {
      if (spectating) return requestEndDay(); // just stop watching
      var msg = game && game.isTourney() ? 'Leave the tournament? Leaving counts as finishing last of the ' + game.liveCount() + ' players still in (' + ordinal(game.liveCount()) + ' place).' : 'End the day now? Your result will be added to your all-time net.';
      if (confirm(msg)) requestEndDay();
    };
    $('btnPause').onclick = togglePause;
    $('btnLearn').onclick = function () { db.settings.learn = !db.settings.learn; S.save(db); P.Learn.invalidate(); render(); };
    P.Learn.init({ getGame: function () { return game; }, getUi: function () { return ui; }, settings: function () { return db.settings; },
      save: function () { S.save(db); }, rerender: function () { render(); }, HUMAN: HUMAN });
    $('btnSettings').onclick = showSettings;
    document.addEventListener('keydown', function (e) {
      if (!e.key || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (!$('modal').classList.contains('hidden')) return;
      if (e.target.tagName === 'INPUT' && e.target.type === 'number') { if (e.key === 'Enter') { setRaise(+e.target.value); humanAct('raise'); } return; }
      if (e.target.tagName === 'SELECT') return;
      var k = e.key.toLowerCase();
      if (k === 'f') humanAct('fold'); else if (k === 'c') humanAct('call'); else if (k === 'r') humanAct('raise');
      else if (k === 'p') togglePause();
      else if (k === 'l') $('btnLearn').onclick();
    });
    // midnight rollover while the page is open
    setInterval(function () {
      if (db.current && !db.current.settled && db.current.format !== 'tourney' && db.current.date !== S.today() && !endAfterHand) {
        endAfterHand = 'midnight';
        logLine('It\'s past midnight: the day ends after this hand.', 'street');
        if (game && (!game.state.hand || game.state.hand.done || game.state.hand.p[HUMAN].folded)) { runId++; finishDay('midnight'); }
      }
      // refresh chat bubbles
      if (game) render();
    }, 1500);
  }

  /* Test hooks (only active with a query string):
     ?autotest[=mode]   fast smoke test, auto-plays the human seat at turbo speed
     ?humantest[=mode]  plays like a person at Normal speed (1-4 s per decision, uses slider/presets) and logs
                        a TRACE of what is visible on screen after every render, for sim/check_ui_trace.py */
  var TRACE = false, traceLast = '';
  function traceRender() {
    if (!TRACE || !game) return;
    var h = game.state.hand, seatIdx = game.state.seats.map(function (x, i) { return i; });
    var vis = {
      t: Math.round(performance.now()), hand: h ? h.id : 0, done: !!(h && h.done),
      board: Array.prototype.map.call(document.querySelectorAll('#board .card'), function (c) { return c.textContent; }).join(' '),
      engineBoard: h ? h.board.length : 0,
      stacks: seatIdx.map(function (i) { return $('seat' + i).querySelector('.stk').textContent.split(' ')[0]; }),
      bets: seatIdx.map(function (i) { return $('bet' + i).textContent; }),
      pot: $('pot').textContent, msg: $('centerMsg').textContent, think: thinkingSeat,
      faceUp: seatIdx.filter(function (i) { return i !== HUMAN; }).filter(function (i) { return $('seat' + i).querySelectorAll('.cards .card:not(.back)').length > 0; }),
      myTurn: !$('controls').classList.contains('disabled'), raiseBtn: $('btnRaise').textContent, raiseTo: raiseTo
    };
    var key = JSON.stringify(vis, function (k, v) { return k === 't' ? undefined : v; });
    if (key !== traceLast) { traceLast = key; console.log('TRACE ' + JSON.stringify(vis)); }
  }
  function autotest() {
    var m = /(autotest|humantest)(?:=(\w+))?/.exec(location.search);
    if (!m) return false;
    var human = m[1] === 'humantest';
    var mode = m[2] || 'mixed';
    TFMT = /tourney=1/.test(location.search) ? 'tourney' : 'day';
    TRISE = /rising=1/.test(location.search);
    var hpl = /hpl=(\d+)/.exec(location.search); if (hpl) P.Tourney.DAY_RISING.handsPerLevel = +hpl[1]; // test: shorter levels
    // test: table options (&players=8&bb=20&stack=50&ante=1); stored like the start-screen options
    var qp = function (k) { var r = new RegExp('[?&]' + k + '=(\\d+)').exec(location.search); return r ? +r[1] : null; };
    var to = tableOpts();
    if (qp('players') !== null) to.players = Math.max(2, Math.min(10, qp('players'))); // (2: test only, heads-up Elite / M1 blueprint leaves)
    if (qp('bb') !== null) to.bb = Math.max(2, qp('bb'));
    if (qp('stack') !== null) to.stackBB = Math.max(1, qp('stack'));
    if (qp('ante') !== null) to.ante = qp('ante') > 0;
    TOPTS = to;
    TRACE = human;
    db.settings.speed = human ? 1 : 0.02;
    var spq = /[?&]speed=([\d.]+)/.exec(location.search); if (spq) db.settings.speed = +spq[1]; // test: the real table pace (1 = Normal)
    var tsc = /[?&]thinkscale=([\d.]+)/.exec(location.search); if (tsc) THINK_SCALE = +tsc[1]; // test: realistic think (= search) time
    if (/shot=hands/.test(location.search)) { // screenshot helper: open the detail of a showdown hand
      var shotDone = false; window.__days = 99; // no automatic new days in screenshot mode
      setInterval(function () {
        var sd = game && game.dayLog.filter(function (r) { return !r.result.uncontested; });
        if (!shotDone && sd && sd.length && document.getElementById('btnNewDay')) { shotDone = true; showHands(sd[sd.length - 1].hand); }
      }, 300);
    }
    if (/learn=1/.test(location.search)) db.settings.learn = true;
    if (/review=0/.test(location.search)) { db.settings.learnSecs = db.settings.learnSecs || {}; db.settings.learnSecs.review = false; } // test: Learn mode with the hand review off
    if (/stop=1/.test(location.search)) window.__days = 99; // screenshot helper: stay on the first summary
    if (human) {
      db.settings.showChips = true;
      var pausedOnce = false;
      setInterval(function () { // pause once for 20s mid-session to verify nothing moves while paused
        if (!pausedOnce && game && game.state.handNo >= 4 && !paused) {
          pausedOnce = true; togglePause(); console.log('PAUSE_ON ' + Math.round(performance.now()));
          setTimeout(function () { console.log('PAUSE_OFF ' + Math.round(performance.now())); togglePause(); }, 20000);
        }
      }, 500);
    }
    var waiting = false, hth = /[?&]hthink=(\d+)-(\d+)/.exec(location.search); // test: the auto-human thinks lo..hi ms (M2 pondering)
    var HTHINK = hth ? [+hth[1], +hth[2]] : null;
    setInterval(function () {
      if (window.__shotHold) return; // screenshot helper (?shot=review): stop acting once the review to capture is up
      if (humanResolve && !waiting) {
        waiting = true;
        setTimeout(function () {
          waiting = false;
          if (!humanResolve) return;
          var L = En.legal(game.state), r = Math.random(), hh = game.state.hand;
          if (/freeze=1/.test(location.search) && hh.street > 0 && L.toCall > 0) { waiting = true; return; } // screenshot: hold a decision
          if (/freeze=1/.test(location.search) && hh.street === 0) { humanAct('call'); return; }
          var q = P.Ranges.classPercentile[C.classOf(hh.holes[HUMAN][0], hh.holes[HUMAN][1])];
          if (hh.street === 0 && L.toCall > 0 && q > 0.3 && r < 0.9) { humanAct('fold'); return; } // play tight-ish preflop
          if (L.canRaise && r < (q < 0.12 ? 0.6 : 0.2)) {
            // use the controls like a person: a preset, then nudge with the wheel/arrow logic
            preset(['0.5', '0.75', '1', 'min'][Math.floor(Math.random() * 4)]);
            if (Math.random() < 0.5) nudgeRaise(Math.random() < 0.5 ? 1 : -1);
            if (Math.random() < 0.3) { $('raiseInput').value = String(L.minTo + 37); $('raiseInput').oninput(); }
            console.log('HUMANRAISE label=' + $('btnRaise').textContent + ' raiseTo=' + raiseTo + ' min=' + L.minTo + ' step=' + raiseStep());
            humanAct('raise');
          } else if (L.toCall > 0 && L.toCall > 0.25 * L.stack && r < 0.55) humanAct('fold');
          else humanAct('call');
        }, human ? 1000 + Math.random() * 3000 : HTHINK ? HTHINK[0] + Math.random() * (HTHINK[1] - HTHINK[0]) : 0);
      }
      var nd = document.getElementById('btnNewDay');
      if (nd && !$('modal').classList.contains('hidden') && !window.__dayDone) {
        window.__days = (window.__days || 0) + 1; window.__dayDone = true;
        console.log('AUTOTEST day finished #' + window.__days + ' net ' + db.netTotal);
        if (window.__days < (qp('days') || 3)) setTimeout(function () { window.__dayDone = false; runId++; startDay(mode, TFMT, TRISE, TOPTS); }, human ? 2000 : 0);
      }
    }, 30);
    startDay(mode, TFMT, TRISE, TOPTS);
    return true;
  }

  function init() {
    db = S.load();
    if (!db.settings) db.settings = { speed: 1, showMucked: false };
    if (P.FeatureFlags) P.FeatureFlags.apply(db.settings);
    if (!S.demo && P.Tracker) P.Tracker.init({ settings: function () { return db.settings; }, save: function () { S.save(db); } });
    bind(); buildSeats();
    if (window.ResizeObserver) new ResizeObserver(function () { fitSeats(); }).observe($('table'));
    window.onerror = function (msg, src, line) { console.log('JSERROR ' + msg + ' @' + src + ':' + line); };
    if (/[?&]tableopts=1/.test(location.search)) optsOpen = true; // screenshot helper: start screen with the options open
    if (S.demo) {
      db.settings.learn = true;
      db.settings.shareLogs = false;
      var link = document.createElement('a');
      link.href = './index.html';
      link.textContent = 'Practice only · Exit demo →';
      link.style.color = 'inherit';
      link.className = 'demo-exit';
      document.querySelector('.topbtns').prepend(link);
      startDay('beginner', 'day', false, { players: 3, bb: 50, stackBB: 20, ante: false });
      return;
    }
    if (autotest()) return;
    try { resume(); } catch (e) { // a damaged or incompatible saved table: drop it rather than fail on every load
      console.error('JSERROR could not restore the saved table: ' + (e && e.stack || e));
      runId++; game = null; db.current = null; S.save(db); resetUi(null); showStart('Your last table could not be restored, so it was closed. Your all-time net and history are kept.');
    }
  }
  function resume() {
    var cur = db.current;
    if (cur && !cur.settled && cur.game) {
      if (cur.date !== S.today() && cur.format !== 'tourney') {
        // yesterday's day was left unfinished: settle it at the last saved stack (start of any unfinished hand)
        game = P.Game.fromJSON(cur.game);
        game.dayLog = S.loadDayLog(game.seed);
        resetUi(game.state.hand);
        var entry = S.settle(db, 'day ended');
        exportDay(entry);
        render();
        showSummary(entry, false);
        return;
      }
      game = P.Game.fromJSON(cur.game);
      game.dayLog = S.loadDayLog(game.seed);
      logLine(cur.format === 'tourney' ? 'Welcome back. Resuming your ' + modeLabel(cur.mode) + ' tournament.' : 'Welcome back. Resuming today\'s ' + modeLabel(cur.mode) + ' table.', 'street');
      lastHandId = game.state.hand ? game.state.hand.id : -1;
      resetUi(game.state.hand);
      lastLogged = game.state.hand ? game.state.hand.actions.length : 0;
      render();
      renderPrevHands();
      runLoop();
      return;
    }
    if (cur && cur.settled && cur.game) { game = P.Game.fromJSON(cur.game); resetUi(game.state.hand); render(); }
    showStart();
  }

  /* for the optional feature modules (js/features.js): shared helpers and read-only access to the current game */
  P.UI = { esc: esc, fmt: fmt, fmtSigned: fmtSigned, cardHTML: cardHTML, prettyCard: prettyCard, handDetail: handDetail,
    openModal: openModal, closeModal: closeModal, showHands: showHands,
    game: function () { return game; }, ui: function () { return ui; }, settings: function () { return db.settings; }, save: function () { S.save(db); } };

  document.addEventListener('DOMContentLoaded', init);
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
