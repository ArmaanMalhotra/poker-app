/* v3 bug hunt: which shown-down hands had Elite's belief all but ruled out? Replays logged heads-up hands (sim/archive/.../bbfix.jsonl) through the
   bridge up to Elite's last postflop decision and follows the belief weight of the opponent's real hand after every opponent action.
   jsc sim/bench/diag/bh_mine.js -- in=<log.jsonl> every=40 off=0 max=60 caps=0.5
   M lines: hand, line, per action [street, type, percentile of belief mass at or below the real hand's weight, weight / range max]. */
globalThis.__BRIDGE_LIB = true;
load('sim/bench/lib.js'); load('sim/bench/ext/slumbot_proto.js'); load('sim/bench/ext/bridge.js');
(function () {
  var A = BENCH.args, P = BENCH.loadAll(), C = P.Cards, B = BRIDGE, lines = read(A['in']).split('\n'), n = 0, all = [], low = 0;
  var r0 = B.handle({ cmd: 'init' }); if (!r0.ok) throw new Error(r0.error);
  var truth = null, tr = [], real = P.Elite.postAct;
  function pos(w, combo) { var mx = 0, t = 0, b = 0, k; for (k = 0; k < w.length; k++) { if (w[k] > mx) mx = w[k]; t += w[k]; if (w[k] < w[combo]) b += w[k]; else if (w[k] === w[combo]) b += w[k] / 2; } return [+(b / t).toFixed(4), +(w[combo] / mx).toFixed(4)]; }
  P.Elite.postAct = function (g, pend) {
    var out = real.apply(this, arguments), hb = g.world().elite && g.world().elite.hand;
    if (pend && truth !== null && pend.actor !== g.seat && hb && hb.b && hb.b[pend.actor]) { var h = g.state.hand, a = h.actions[h.actions.length - 1]; for (var q = h.actions.length - 1; q >= 0 && (h.actions[q].type === 'deal' || h.actions[q].seat !== pend.actor); q--); a = h.actions[q]; tr.push([a.street, a.type, a.pot > 0 ? +((a.add || 0) / a.pot).toFixed(2) : 0].concat(pos(hb.b[pend.actor], truth))); }
    return out;
  };
  for (var i = +(A.off || 0); i < lines.length && n < +(A.max || 60); i += +(A.every || 40)) {
    if (!lines[i]) continue; var r = JSON.parse(lines[i]), sh = r.api_bot_cards || r.slumbot_shown;
    if (!r.showdown || !sh || sh.length < 2 || r.action.indexOf('/') < 0) continue;
    var d = r.decs.filter(function (x) { return x.street > 0; }); if (!d.length) continue; d = d[d.length - 1];
    truth = C.comboIndex(C.parseCard(sh[0]), C.parseCard(sh[1])); tr = [];
    var res = B.handle({ cmd: 'act', hand: r.i, seed: r.i * 7919 % 1000003 + 1, client_pos: r.client_pos, hole: r.hole, board: r.board.slice(0, [0, 3, 4, 5][d.street]), action: d.at, replay: true });
    var cur = B.cur(); if (cur) cur.sent = {};
    if (!res.ok) { print('ERR ' + r.i + ' ' + res.error); continue; }
    n++; if (tr.length) { var L = tr[tr.length - 1]; all.push(L); }
    print('M ' + JSON.stringify({ hand: r.i, line: d.at, board: r.board.join(''), opp: sh.join(''), tr: tr }));
  }
  var c = [0.01, 0.02, 0.05, 0.1, 0.25, 0.5].map(function (x) { return x + ': ' + all.filter(function (L) { return L[3] <= x; }).length; });
  print('SUM n ' + all.length + ' share of hands with final percentile at or below x -> ' + c.join(', '));
})();
