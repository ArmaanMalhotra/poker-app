/* Push/fold trainer (flag P.Features.pushFold): a quick drill of short-stack preflop spots, 3-15bb.
   Answers come from the app's own charts and equity tables (js/ai/ranges.js), the same ones the bots and Learn mode use:
   - Shove or fold, folded to you: the chip-EV Nash jam chart (R.jamPct by players behind, hands ranked by R.huPercentile).
     EV is estimated against the bots' calling ranges (R.callJamPct), each player behind calling in turn.
   - Call or fold, in the big blind facing a shove: plain pot odds against the shover's chart range (R.jamPct), the same
     method Learn mode's hand review uses for an all-in. The 13x13 grid is every hand that calls at a profit.
   Assumes equal stacks and no antes, like the charts. Everything above open() is pure (tested by sim/test_features.js). */
(function (P) {
  'use strict';
  var C = P.Cards, R = P.Ranges;

  /* positions first-in, with the players still to act behind */
  var TABLES = {
    hu: { label: 'Heads-up', short: 'HU', pos: [['SB', 1]] },
    5: { label: '5-max', short: '5-max', pos: [['UTG', 4], ['CO', 3], ['BTN', 2], ['SB', 1]] },
    6: { label: '6-max', short: '6-max', pos: [['UTG', 5], ['HJ', 4], ['CO', 3], ['BTN', 2], ['SB', 1]] }
  };
  var POS_TXT = { UTG: 'under the gun', HJ: 'in the hijack', CO: 'in the cutoff', BTN: 'on the button', SB: 'in the small blind', BB: 'in the big blind' };
  var VS_TXT = { UTG: 'under the gun', HJ: 'the hijack', CO: 'the cutoff', BTN: 'the button', SB: 'the small blind' };
  var POS_NAME = { UTG: 'Under the gun', HJ: 'Hijack', CO: 'Cutoff', BTN: 'Button', SB: 'Small blind', BB: 'Big blind' };
  var MIN_BB = 3, MAX_BB = 15, CLOSE_BB = 0.1;

  function pct(x) { return Math.round(x * 100) + '%'; }
  function posText(spot, pos) { return spot.table === 'hu' && pos === 'SB' ? 'on the button (small blind)' : POS_TXT[pos]; }
  function topRange(frac) { return R.topOf(R.uniform169(), frac, true); }

  /* the players behind a first-in shove, in order: [{blind, isBB}] */
  function behind(pb) {
    var out = [];
    for (var k = pb - 1; k >= 0; k--) out.push({ blind: k === 0 ? 1 : k === 1 ? 0.5 : 0, isBB: k === 0 });
    return out;
  }
  /* EV of shoving minus EV of folding, in bb, against callers who call with R.callJamPct (one caller at most) */
  function shoveEV(cls, pb, S) {
    var my = pb === 1 ? 0.5 : 0, ev = 0, pNone = 1, eqSum = 0, pCall = 0;
    behind(pb).forEach(function (o) {
      var c = R.callJamPct(pb, S, o.isBB), e = R.eqVsClassWeights(cls, topRange(c)), p = pNone * c;
      ev += p * (e * (2 * S + 1.5 - my - o.blind) - S);
      eqSum += p * e; pCall += p; pNone *= 1 - c;
    });
    ev += pNone * (1.5 - my);
    return { ev: ev + my, foldPct: pNone, eqCalled: pCall > 0 ? eqSum / pCall : 0 };
  }
  /* big blind facing a shove from a seat with jpb players behind it: EV(call) - EV(fold) in bb */
  function callEV(cls, jpb, S, jamRange) {
    var dead = jpb === 1 ? 0 : 0.5, pot = 2 * S + dead, e = R.eqVsClassWeights(cls, jamRange);
    return { ev: e * pot - S + 1, eq: e, need: (S - 1) / pot };
  }

  /* everything about one spot: the right answer, its EV and the full range for the grid */
  function solve(spot) {
    var S = spot.stack, cls = spot.cls, out = { spot: spot, label: C.CLASS_LABEL[cls] }, grid = new Uint8Array(169), j;
    if (spot.kind === 'shove') {
      var jp = R.jamPct(spot.pb, S);
      for (j = 0; j < 169; j++) grid[j] = R.huPercentile[j] <= jp ? 1 : 0;
      var m = shoveEV(cls, spot.pb, S);
      out.answer = grid[cls] ? 'shove' : 'fold';
      out.rangePct = jp; out.ev = m.ev; out.foldPct = m.foldPct; out.eqCalled = m.eqCalled;
    } else {
      var jr = topRange(R.jamPct(spot.jpb, S)), c = callEV(cls, spot.jpb, S, jr);
      for (j = 0; j < 169; j++) grid[j] = callEV(j, spot.jpb, S, jr).ev > 0 ? 1 : 0;
      out.answer = c.ev > 0 ? 'call' : 'fold';
      out.jamPct = R.jamPct(spot.jpb, S); out.ev = c.ev; out.eq = c.eq; out.need = c.need;
      var n = 0; for (j = 0; j < 169; j++) n += grid[j] * C.CLASS_COMBOS[j];
      out.rangePct = n / 1326;
    }
    out.grid = grid;
    out.explain = explain(out);
    return out;
  }
  function explain(r) {
    var s = r.spot, hand = r.label, S = s.stack;
    if (s.kind === 'shove') {
      var where = 'At ' + S + 'bb ' + posText(s, s.pos) + (s.pb === 1 ? ' with only the big blind left' : ' with ' + s.pb + ' players behind');
      return r.answer === 'shove'
        ? where + ', ' + hand + ' is a shove: everyone folds about ' + pct(r.foldPct) + ' of the time, and when called you still have about ' + pct(r.eqCalled) + '.'
        : where + ', ' + hand + ' is a fold: someone calls about ' + pct(1 - r.foldPct) + ' of the time, and then you have only about ' + pct(r.eqCalled) + '.';
    }
    var vs = 'Facing ' + (S === 8 || S === 11 ? 'an ' : 'a ') + S + 'bb shove from ' + (s.table === 'hu' ? 'the button' : VS_TXT[s.vsPos]) + ' (about the top ' + pct(r.jamPct) + ' of hands), ';
    return vs + hand + (r.answer === 'call' ? ' is a call: you need ' + pct(r.need) + ' and have about ' + pct(r.eq) + '.' : ' is a fold: you need ' + pct(r.need) + ' but have only about ' + pct(r.eq) + '.');
  }

  /* grade an answer: right | close | wrong. Close: the two choices are within CLOSE_BB, or (shoves) the chart and the EV
     estimate against the bots' calling ranges disagree (disagree: true). loss = EV given up in bb by the estimate. */
  function grade(r, choice) {
    if (choice === r.answer) return { verdict: 'right', loss: 0 };
    var gain = r.answer === 'fold' ? -r.ev : r.ev; // how much better the right answer is, by the EV estimate
    if (gain < CLOSE_BB) return { verdict: 'close', loss: Math.max(0, gain), disagree: gain < 0 };
    return { verdict: 'wrong', loss: gain };
  }

  /* a random spot. opts: { table: 'hu'|'5'|'6'|'mix', kind: 'shove'|'call'|'mix' }. Half the hands come from near the
     edge of the range, where the decision is actually hard. */
  function deal(opts, rnd) {
    rnd = rnd || Math.random;
    var tables = opts.table && opts.table !== 'mix' ? [String(opts.table)] : ['hu', '5', '6'];
    var tk = tables[Math.floor(rnd() * tables.length)], T = TABLES[tk];
    var kind = opts.kind === 'shove' || opts.kind === 'call' ? opts.kind : rnd() < 0.6 ? 'shove' : 'call';
    var p = T.pos[Math.floor(rnd() * T.pos.length)];
    var spot = { table: tk, kind: kind, stack: MIN_BB + Math.floor(rnd() * (MAX_BB - MIN_BB + 1)) };
    if (kind === 'shove') { spot.pos = p[0]; spot.pb = p[1]; } else { spot.pos = 'BB'; spot.vsPos = p[0]; spot.jpb = p[1]; }
    var cls = -1;
    if (rnd() < 0.5) {
      var edge = [], j;
      if (kind === 'shove') { var jp = R.jamPct(spot.pb, spot.stack); for (j = 0; j < 169; j++) if (Math.abs(R.huPercentile[j] - jp) < 0.1) edge.push(j); }
      else { var jr = topRange(R.jamPct(spot.jpb, spot.stack)); for (j = 0; j < 169; j++) if (Math.abs(callEV(j, spot.jpb, spot.stack, jr).ev) < 1.2) edge.push(j); }
      if (edge.length) cls = edge[Math.floor(rnd() * edge.length)];
    }
    var cards = cls >= 0 ? cardsOf(cls, rnd) : null;
    if (!cards) { var a = Math.floor(rnd() * 52), b; do { b = Math.floor(rnd() * 52); } while (b === a); cards = [a, b]; }
    spot.cards = cards; spot.cls = C.classOf(cards[0], cards[1]);
    return spot;
  }
  function cardsOf(cls, rnd) {
    var list = C.CLASS_COMBO_LIST[cls], k = list[Math.floor(rnd() * list.length)];
    return rnd() < 0.5 ? [C.COMBO_A[k], C.COMBO_B[k]] : [C.COMBO_B[k], C.COMBO_A[k]];
  }

  /* ---------------------------------------------------------------- UI (modal) */
  var KEY = 'pokerPractice.drill', st = null, cur = null, res = null, onClose = null;
  function store() { return P.Storage.getJSON(KEY, null) || { table: '5', kind: 'mix', best: 0, n: 0, right: 0 }; }
  function persist() { P.Storage.setJSON(KEY, st.saved); }

  function open(closeCb) {
    if (!P.Features.pushFold) return;
    onClose = closeCb || null;
    st = { saved: store(), n: 0, right: 0, streak: 0 };
    next();
  }
  function isOpen() { return !!document.getElementById('drill'); }
  function close() { P.UI.closeModal(); var cb = onClose; onClose = null; if (cb) cb(); }
  function next() { cur = deal({ table: st.saved.table, kind: st.saved.kind }); res = null; draw(); }
  function answer(choice) {
    if (res || !cur) return;
    var r = solve(cur), g = grade(r, choice);
    res = { r: r, g: g, choice: choice };
    st.n++; st.saved.n++;
    if (g.verdict !== 'wrong') { st.right++; st.saved.right++; st.streak++; } else st.streak = 0;
    res.record = st.streak > (st.saved.best || 0);
    if (res.record) st.saved.best = st.streak;
    persist();
    draw();
  }
  function seg(key, list, val) {
    return '<div class="seg">' + list.map(function (o) { return '<button data-dr="' + key + '" data-v="' + o[0] + '" class="' + (String(val) === o[0] ? 'on' : '') + '">' + o[1] + '</button>'; }).join('') + '</div>';
  }
  function gridHTML(r) {
    var yes = r.spot.kind === 'shove' ? 'Shove' : 'Call', out = '<div class="drgrid">';
    for (var i = 0; i < 169; i++) {
      var lab = C.CLASS_LABEL[i];
      out += '<div class="' + (r.grid[i] ? 'in' : '') + (i === r.spot.cls ? ' me' : '') + '" title="' + lab + ': ' + (r.grid[i] ? yes : 'Fold') + '">' + lab.replace(/[so]$/, '') + '</div>';
    }
    return out + '</div><div class="drlegend"><span class="in"></span>' + yes + ' (' + pct(r.rangePct) + ' of hands) <span></span>Fold <span class="me"></span>Your hand. Suited above the diagonal, offsuit below.</div>';
  }
  function draw() {
    var U = P.UI, s = cur, T = TABLES[s.table], sv = st.saved;
    var head = s.kind === 'shove'
      ? (s.table === 'hu' ? 'Button (small blind)' : POS_NAME[s.pos]) + ' · ' + s.stack + 'bb'
      : 'Big blind · ' + s.stack + 'bb';
    var sub = s.kind === 'shove'
      ? T.label + (s.pb === 1 ? ' · folded to you, only the big blind left' : ' · folded to you, ' + s.pb + ' players behind')
      : T.label + ' · ' + (s.table === 'hu' ? 'the button' : s.vsPos) + ' shoves ' + s.stack + 'bb, the rest fold';
    var yes = s.kind === 'shove' ? ['shove', 'Shove', 'S'] : ['call', 'Call', 'C'];
    var h = '<div id="drill"><div class="drhead"><h2>Push/fold drill</h2><span class="drscore">' +
      (st.n ? 'Score <b>' + st.right + '/' + st.n + '</b> · ' : '') + 'Streak <b>' + st.streak + '</b> · Best <b>' + (sv.best || 0) + '</b></span></div>' +
      '<div class="drbar">' + seg('table', [['hu', 'HU'], ['5', '5-max'], ['6', '6-max'], ['mix', 'Mix']], sv.table) +
      seg('kind', [['shove', 'Shove/fold'], ['call', 'Call/fold'], ['mix', 'Both']], sv.kind) + '</div>' +
      '<div class="drspot"><div class="drcards">' + s.cards.map(function (c) { return U.cardHTML(c); }).join('') + '</div>' +
      '<div class="drinfo"><b>' + head + '</b><span>' + sub + '</span><span class="muted">Effective stack ' + s.stack + 'bb, blinds 0.5/1bb, no ante.</span></div></div>';
    if (!res) {
      h += '<div class="dractions"><button class="act raise" data-ans="' + yes[0] + '">' + yes[1] + ' <kbd>' + yes[2] + '</kbd></button><button class="act fold" data-ans="fold">Fold <kbd>F</kbd></button></div>';
    } else {
      var r = res.r, g = res.g, best = r.answer === 'fold' ? 'Fold' : yes[1];
      var title = g.verdict === 'right' ? '✓ Right: ' + best.toLowerCase() : g.verdict === 'close' ? '≈ Close: ' + (g.disagree ? 'the chart says ' + best.toLowerCase() : best.toLowerCase() + ' is slightly better') : '✗ ' + best + ' was right';
      var ev = g.verdict === 'wrong' ? ' <span class="drev">−' + (g.loss >= 2.95 ? Math.round(g.loss) : g.loss.toFixed(1)) + 'bb</span>'
        : g.verdict === 'close' ? ' <span class="drev">' + (g.disagree ? 'yours is fine against these bots too' : g.loss >= 0.05 ? 'only ' + g.loss.toFixed(1) + 'bb' : 'about even') + '</span>' : '';
      h += '<div class="drres ' + g.verdict + '"><b>' + title + '</b>' + ev + (res.record && st.streak >= 3 ? ' <span class="drrec">New best streak: ' + st.streak + '</span>' : '') +
        '<div>' + U.esc(r.explain) + '</div></div>' + gridHTML(r);
    }
    h += '<div class="row-btns">' + (res ? '<button id="drNext">Next hand <kbd>N</kbd></button>' : '<button id="drSkip" class="ghost">Skip</button>') + '<button id="drClose" class="ghost">Close</button></div>' +
      '<p class="drnote">From the app\'s own charts: Nash push/fold ranges for shoving, pot odds against the shover\'s chart range for calling. Chip EV, equal stacks, no antes.</p></div>';
    U.openModal(h);
    var box = document.getElementById('drill');
    Array.prototype.forEach.call(box.querySelectorAll('[data-ans]'), function (b) { b.onclick = function () { answer(b.getAttribute('data-ans')); }; });
    Array.prototype.forEach.call(box.querySelectorAll('[data-dr]'), function (b) {
      b.onclick = function () { st.saved[b.getAttribute('data-dr')] = b.getAttribute('data-v'); persist(); next(); };
    });
    if (document.getElementById('drNext')) document.getElementById('drNext').onclick = next;
    if (document.getElementById('drSkip')) document.getElementById('drSkip').onclick = next;
    document.getElementById('drClose').onclick = close;
  }
  function onKey(e) {
    if (!cur || !isOpen() || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    var k = (e.key || '').toLowerCase();
    if (k === 'escape') { close(); return; }
    if (!res) {
      if (k === 'f') answer('fold');
      else if (k === 's' && cur.kind === 'shove') answer('shove');
      else if (k === 'c' && cur.kind === 'call') answer('call');
    } else if (k === 'n' || k === 'enter' || k === ' ') { e.preventDefault(); next(); }
  }

  /* entry point in Learn mode's header (the start screen has its own link) */
  function mount() {
    var head = document.querySelector('#learn .lhead');
    if (!head || head.querySelector('.ldrill')) return;
    var b = document.createElement('button');
    b.className = 'ldrill ghost'; b.title = 'Push/fold drill'; b.textContent = 'Push/fold drill';
    b.onclick = function () { open(); };
    head.insertBefore(b, head.querySelector('.lgear'));
    refresh();
    var t = /[?&]drill=(\d)/.exec(location.search); // screenshot helper: open the drill (2: and answer fold)
    if (t) { open(); if (t[1] === '2') answer('fold'); }
  }
  function refresh() { var b = document.querySelector('#learn .ldrill'); if (b) b.classList.toggle('hidden', !P.Features.pushFold); }
  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(mount, 0); }); // once ui.js has built the Learn panel
    document.addEventListener('keydown', onKey);
    if (P.FeatureFlags) P.FeatureFlags.onChange(function (id) { if (id === 'pushFold') refresh(); });
  }

  P.Trainer = { TABLES: TABLES, MIN_BB: MIN_BB, MAX_BB: MAX_BB, deal: deal, solve: solve, grade: grade, shoveEV: shoveEV, callEV: callEV, open: open };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
