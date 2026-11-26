/* Slumbot run report. From the poker/ directory:
     jsc sim/bench/ext/report.js -- sim/bench/ext/out/slumbot/baseline.jsonl [mc=3000] [json=1]

   Headline: raw chips, Elite's bb/100 with a 95% CI over hands (hands treated as iid; Slumbot gives no AIVAT).
   Also:
   - all-in adjusted: after an all-in that is called before the river, the realised run-out is replaced by Elite's
     equity share of the pot (both hands are public then: an all-in always reaches a showdown);
   - AIVAT-lite (chance-only, evaluator side): lib.js aivatCorrections on the hand rebuilt in the engine with both hole
     cards. It uses Slumbot's cards as the API returns them at the end of every hand (folds included), which only the
     evaluator sees; Elite never does. The terms are control variates at chance nodes (deal, flop, turn, river) with
     conditional mean zero, so the estimate stays unbiased whatever Slumbot's strategy; no action-node terms;
   - Slumbot's own server-side baseline (winnings - baseline_winnings), if the API sent it: server-computed, its exact
     definition is Slumbot's (reported for reference only);
   - errors, size-mapping events (Elite size illegal for Slumbot -> nearest legal), decision paths, think time, hands/h.
   Every hand is also replayed through the engine as an independent check that its net equals Slumbot's winnings. */
load('sim/bench/lib.js');
load('sim/bench/ext/slumbot_proto.js');
(function () {
  'use strict';
  var P = BENCH.loadAll(), En = P.Engine, C = P.Cards, S = SLUMBOT, A = BENCH.args;
  var file = null; for (var k in A) if (/\.jsonl$/.test(k)) file = k;
  if (!file) throw new Error('usage: report.js -- <run>.jsonl');
  var MC = +(A.mc || 3000);
  var lines = read(file).split('\n').filter(function (l) { return l.trim(); });
  var recs = lines.map(function (l) { return JSON.parse(l); });
  var raw = [], adj = [], aiv = [], base = [], errs = {}, nErr = 0, maps = {}, nMap = 0, paths = {}, pos = { 0: [], 1: [] };
  var replayBad = 0, noCards = 0, nAllin = 0, thinkMs = 0, nDec = 0, ts = [], showdowns = 0, maxDecMs = 0;
  recs.forEach(function (r) {
    if (r.error) { nErr++; var key = String(r.error).replace(/[0-9]+/g, 'N').slice(0, 80); errs[key] = (errs[key] || 0) + 1; return; }
    if (r.t) ts.push(r.t);
    var bb = S.BB, net = r.winnings / bb;
    raw.push(net); pos[r.client_pos].push(net);
    if (r.showdown) showdowns++;
    (r.decs || []).forEach(function (d) {
      nDec++; thinkMs += d.ms || 0; if ((d.ms || 0) > maxDecMs) maxDecMs = d.ms;
      paths[d.path] = (paths[d.path] || 0) + 1;
      if (d.map) { nMap++; maps[d.map] = (maps[d.map] || 0) + 1; }
    });
    if (typeof r.baseline_winnings === 'number') base.push((r.winnings - r.baseline_winnings) / bb);
    // rebuild in the engine with both hands
    var bot = r.api_bot_cards || r.slumbot_shown;
    var h = replay(r, bot);
    if (!h) { replayBad++; adj.push(net); return; }
    if (h.result.net[0] !== r.winnings) { replayBad++; print('replay net mismatch hand ' + r.i + ': engine ' + h.result.net[0] + ' slumbot ' + r.winnings); }
    var c = BENCH.aivatCorrections(h, MC, new P.RNG(BENCH.mix(r.i >>> 0, 0xa17a7) || 3));
    if (r.allin && h.allinSnapshot && h.allinSnapshot.board.length < 5) nAllin++;
    adj.push(net + c.allin[0] / bb);
    if (r.api_bot_cards) aiv.push(net + c.all[0] / bb); else noCards++;
  });
  function replay(r, bot) {
    try {
      var st = En.newGame(['Elite', 'Slumbot'], -1, 1, { n: 2, stack: S.STACK, sb: S.SB, bb: S.BB });
      var btn = r.client_pos === 1 ? 0 : 1;
      st.bbPos = btn; // engine HU: bb = next(bbPos), button = SB = the other seat
      st.rng = (r.i >>> 0) || 1;
      En.startHand(st);
      var h = st.hand;
      if (h.btn !== btn) throw new Error('button');
      h.holes[0] = r.hole.map(C.parseCard);
      var known = bot ? bot.map(C.parseCard) : null;
      var used = {}; h.holes[0].forEach(function (x) { used[x] = 1; }); r.board.forEach(function (s) { used[C.parseCard(s)] = 1; });
      if (known) h.holes[1] = known;
      else { var ph = []; for (var q = 51; ph.length < 2; q--) if (!used[q]) ph.push(q); h.holes[1] = ph; }
      [5, 6, 7, 9, 11].forEach(function (slot, i) { if (i < r.board.length) h.deck[slot] = C.parseCard(r.board[i]); });
      var p = S.parse(r.action);
      p.tokens.forEach(function (t) {
        var seat = (t.pos === r.client_pos) ? 0 : 1;
        if (h.toAct !== seat) throw new Error('turn');
        En.act(st, t.t === 'k' ? { type: 'check' } : t.t === 'c' ? { type: 'call' } : t.t === 'f' ? { type: 'fold' } : { type: 'raise', to: t.to });
      });
      if (!h.done) throw new Error('not done');
      if (!known && !p.fold) return null;
      return h;
    } catch (e) { print('replay failed hand ' + r.i + ': ' + e); return null; }
  }
  function fmt(xs) {
    if (xs.length < 2) return { n: xs.length };
    var c = BENCH.ci95(xs);
    return { n: c.n, bb100: +(100 * c.mean).toFixed(2), ci95: +(196 * c.se).toFixed(2), lo: +(100 * c.lo).toFixed(2), hi: +(100 * c.hi).toFixed(2), sdBB: +c.sd.toFixed(2) };
  }
  var hoursSpan = ts.length > 1 ? (ts[ts.length - 1] - ts[0]) / 3600 : 0;
  var out = {
    file: file, hands: recs.length, scored: raw.length, errors: nErr, errorKinds: errs,
    raw: fmt(raw), allinAdjusted: fmt(adj), aivatLite: fmt(aiv), slumbotBaselineAdj: base.length ? fmt(base) : null,
    bySeat: { BB: fmt(pos[0]), SB: fmt(pos[1]) },
    showdowns: showdowns, allinsBeforeRiver: nAllin, replayProblems: replayBad, handsWithoutApiCards: noCards,
    decisions: nDec, sizeMaps: nMap, sizeMapKinds: maps, paths: paths,
    meanDecisionMs: nDec ? Math.round(thinkMs / nDec) : null, maxDecisionMs: maxDecMs,
    handsPerHour: hoursSpan > 0 ? Math.round((ts.length - 1) / hoursSpan) : null
  };
  if (A.json) { print(JSON.stringify(out, null, 1)); return; }
  function line(name, o) { return o && o.n > 1 ? name + ': ' + (o.bb100 >= 0 ? '+' : '') + o.bb100 + ' +/- ' + o.ci95 + ' bb/100  [' + o.lo + ', ' + o.hi + ']  (n=' + o.n + ', sd ' + o.sdBB + ' bb/hand)' : name + ': n=' + (o ? o.n : 0); }
  print('Slumbot run ' + file + ': ' + out.hands + ' hands logged, ' + out.scored + ' scored, ' + out.errors + ' errors');
  print(line('RAW chips (headline)        ', out.raw));
  print(line('all-in adjusted             ', out.allinAdjusted));
  print(line('AIVAT-lite chance-only (eval)', out.aivatLite));
  if (out.slumbotBaselineAdj) print(line('Slumbot server baseline-adj ', out.slumbotBaselineAdj));
  print(line('  Elite in BB               ', out.bySeat.BB));
  print(line('  Elite in SB               ', out.bySeat.SB));
  print('showdowns ' + showdowns + ', all-ins before the river ' + nAllin + ', replay problems ' + replayBad + ', hands without API cards ' + noCards);
  print('Elite decisions ' + nDec + ', size mappings ' + nMap + ' ' + JSON.stringify(maps) + ', mean ' + out.meanDecisionMs + ' ms, max ' + maxDecMs + ' ms, ' + out.handsPerHour + ' hands/h');
  print('paths ' + JSON.stringify(paths));
  if (nErr) print('errors ' + JSON.stringify(errs));
})();
