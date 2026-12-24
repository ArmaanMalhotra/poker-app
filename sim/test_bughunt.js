/* v3 bug hunt regressions (research/v3/bughunt.md): jsc sim/test_bughunt.js
   Each check shows the old behaviour with its CONFIG switch off and the fixed one with it on. */
load('sim/bench/diag/bh_lib.js');
var P = BH.P, CFG = P.Elite.CONFIG, fails = 0;
P.EliteBench = { iterCap: true, capScale: 0.25 };
function ok(c, msg) { if (!c) { fails++; print('FAIL ' + msg); } else print('ok   ' + msg); }
function run(o, conf) { var q = {}; for (var k in o) q[k] = o[k]; q.conf = conf || {}; return BH.spot(q); }
function p(r, k) { return +(r.probs[k] || 0); }
function pct(x) { return Math.round(100 * x) + '%'; }
function rz(r) { return p(r, 'raise') + p(r, 'allin'); }
function all(d) { return { LJ: d, HJ: d, CO: d, BTN: d, SB: d, BB: d }; }
var o, a, b, n;
// the bh* preflop fixes are the fallback of v3-preflop's on-the-fly solve: they are tested with it off, and its own answer (n) beside them
function off(x) { x = x || {}; x.pfRS = false; return x; }

// bhExcess: a 14bb player facing a covering 100bb river jam plays as against a 15bb jam
o = { n: 3, stacks: { BTN: 14, SB: 100, BB: 100 }, hero: 'BTN', hole: 'ThTd', board: 'Ks8d4c3s2h', line: [['BTN', 2.2], ['SB', 'f'], ['BB', 'c'], ['BB', 'c'], ['BTN', 'c'], ['BB', 'c'], ['BTN', 'c'], ['BB', 'a']] };
P.EliteBench.capScale = 1; CFG.rm.on = false; a = run(o, { bhExcess: false }); CFG.rm.on = true; b = run(o); // (the response model hides the old bug here)
// // (at 65 iterations TT is still mixing; the real budget is 260+)
ok(p(b, 'call') > 0.9 && p(a, 'call') < 0.9, 'bhExcess: TT calls the covering river jam (' + pct(p(a, 'call')) + ' -> ' + pct(p(b, 'call')) + ')');
o.hole = 'QhJh'; b = run(o); ok(b.pFold > 0.95, 'bhExcess: QJ high folds to it (' + pct(b.pFold) + ')'); P.EliteBench.capScale = 0.25;

// bhJamDepth: a 20bb jam is a 20bb spot even with a 100bb player behind
o = { n: 6, stacks: { BTN: 20 }, hero: 'SB', hole: 'AhJh', line: [['LJ', 'f'], ['HJ', 'f'], ['CO', 'f'], ['BTN', 'a']] };
a = run(o, { bhJamDepth: false }); b = run(o); o.stacks = all(20); var c = run(o);
ok(Math.abs(p(b, 'call') - p(c, 'call')) < 0.1 && p(a, 'call') < p(b, 'call'), 'bhJamDepth: AJs vs a 20bb jam ' + pct(p(a, 'call')) + ' -> ' + pct(p(b, 'call')) + ', all 20bb deep ' + pct(p(c, 'call')));

// bhEffRaise: 100bb raising to 20bb into two 20bb blinds is an all-in, not an open
o = { n: 6, stacks: { SB: 20, BB: 20 }, hero: 'BB', hole: 'KhTd', line: [['LJ', 'f'], ['HJ', 'f'], ['CO', 'f'], ['BTN', 20], ['SB', 'f']] };
a = run(o, { bhEffRaise: false }); b = run(o); o.line[3][1] = 'a'; c = run(o);
ok(p(a, 'call') > 0.9 && Math.abs(p(b, 'call') - p(c, 'call')) < 0.05, 'bhEffRaise: KTo vs a raise for its whole stack ' + pct(p(a, 'call')) + ' -> ' + pct(p(b, 'call')) + ' (vs the jam ' + pct(p(c, 'call')) + ')');

// bhLimpFold: a limper folding to the 3-bet leaves the line on the chart
o = { n: 6, stacks: all(30), hero: 'CO', hole: 'QhQd', line: [['LJ', 'c'], ['HJ', 'f'], ['CO', 4.5], ['BTN', 'f'], ['SB', 'f'], ['BB', 13], ['LJ', 'f']] };
a = run(o, off({ bhLimpFold: false, bhCallers: false })); b = run(o, off()); n = run(o);
ok(/fallback/.test(a.path) && !/fallback/.test(b.path), 'bhLimpFold: ' + a.path + ' -> ' + b.path);
ok(/solve/.test(n.path) && n.pFold < 0.05, '... with pfRS: ' + n.path + ', QQ folds ' + pct(n.pFold));

// bhJamCallers: aces do not fold to a jam and two callers; trash does
o = { n: 6, stacks: all(12), hero: 'BB', hole: 'AhAd', line: [['LJ', 'f'], ['HJ', 'f'], ['CO', 'a'], ['BTN', 'c'], ['SB', 'c']] };
a = run(o, { bhJamCallers: false }); b = run(o);
ok(a.pFold > 0.99 && p(b, 'call') > 0.98, 'bhJamCallers: AA over a jam and two calls ' + pct(p(a, 'call')) + ' -> ' + pct(p(b, 'call')));
o.hole = '7h2d'; b = run(o); ok(b.pFold > 0.95, 'bhJamCallers: 72o folds (' + pct(b.pFold) + ')');

// bhMwEq: equity against three calling ranges (55: 24.2% by Monte Carlo, the shared approximation says 14.7%)
var R = P.Ranges, w3 = [R.topOf(R.uniform169(), 0.28, false), R.topOf(R.uniform169(), 0.15, false), R.topOf(R.uniform169(), 0.2, false)];
[['5h5d', 0.242], ['7h6h', 0.235], ['AhAd', 0.655], ['Kh7d', 0.157]].forEach(function (x) {
  var c = BH.cards(x[0]), e = P.Elite.mwEq(P.Cards.classOf(c[0], c[1]), w3), old = R.multiwayEq(P.Cards.classOf(c[0], c[1]), w3);
  ok(Math.abs(e - x[1]) < 0.045, 'bhMwEq: ' + x[0] + ' vs three ranges ' + pct(old) + ' -> ' + pct(e) + ' (Monte Carlo ' + pct(x[1]) + ')');
});

// bhCallers, on-tree but no overcall: 55 on the button behind an open and a cold call
o = { n: 6, stacks: all(100), hero: 'BTN', hole: '5h5d', line: [['LJ', 'f'], ['HJ', 2.2], ['CO', 'c']] };
a = run(o, off({ bhCallers: false })); b = run(o, off()); n = run(o);
ok(a.pFold > 0.9 && p(b, 'call') > 0.8, 'bhCallers: 55 on the button behind an open and a call folds ' + pct(a.pFold) + ' -> ' + pct(b.pFold));
ok(/solve/.test(n.path) && n.pFold < 0.6 && rz(n) < 0.3, '... with pfRS: folds ' + pct(n.pFold) + ', calls ' + pct(p(n, 'call')) + ', raises ' + pct(rz(n)));

// bhEarlySeat: first in from the 10th seat
[['QhQd', 25], ['AhAd', 25], ['QhQd', 50]].forEach(function (x) {
  function first(conf, hole) {
    return BH.withConf(conf, function () {
      var g = new P.Game({ mode: 'sim', seed: 11, humanSeat: -1, tiers: Array(10).fill('elite'), archs: Array(10).fill('machine'), sb: 25, bb: 50, startStack: x[1] * 50 });
      g.startHand(); var s = g.toAct(); g.state.hand.holes[s] = BH.cards(hole); return g.decideBot().meta;
    });
  }
  a = first({ bhEarlySeat: false }, x[0]); b = first({}, x[0]);
  ok((a.probs.fold || 0) > 0.5 && (b.probs.fold || 0) < 0.02, 'bhEarlySeat: 10-handed first in ' + x[0] + ' ' + x[1] + 'bb folds ' + pct(a.probs.fold || 0) + ' -> ' + pct(b.probs.fold || 0));
  b = first({}, '9h4d'); ok((b.probs.fold || 0) > 0.95, 'bhEarlySeat: 94o folds');
});

// bhCallers: raise + two cold callers / 3-bet + cold call
o = { n: 6, stacks: all(100), hero: 'CO', hole: '7h6h', line: [['LJ', 'f'], ['HJ', 'f'], ['CO', 2.2], ['BTN', 7], ['SB', 'c'], ['BB', 'f']] };
a = run(o, off({ bhCallers: false })); b = run(o, off()); n = run(o);
ok(rz(a) > 0.9 && rz(b) < 0.3, 'bhCallers: 76s re-raises a 3-bet and a cold call ' + pct(rz(a)) + ' -> ' + pct(rz(b)));
ok(/solve/.test(n.path) && rz(n) < 0.3, '... with pfRS: calls ' + pct(p(n, 'call')) + ', re-raises ' + pct(rz(n)));
o.hole = 'AhAd'; b = run(o, off()); n = run(o); ok(rz(b) > 0.8 && rz(n) > 0.8, 'bhCallers: AA still re-raises (' + pct(rz(b)) + ', with pfRS ' + pct(rz(n)) + ')');
o = { n: 6, stacks: all(100), hero: 'BB', hole: '5h5d', line: [['LJ', 'f'], ['HJ', 'f'], ['CO', 2.2], ['BTN', 'c'], ['SB', 'c']] };
a = run(o, off({ bhCallers: false })); b = run(o, off()); n = run(o);
ok(rz(a) > 0.9 && p(b, 'call') > 0.6 && b.pFold < 0.05, 'bhCallers: 55 in the BB vs an open and two callers raises ' + pct(rz(a)) + ' -> ' + pct(rz(b)) + ', calls ' + pct(p(b, 'call')));
ok(/solve/.test(n.path) && p(n, 'call') > 0.6 && n.pFold < 0.05, '... with pfRS: calls ' + pct(p(n, 'call')) + ', raises ' + pct(rz(n)));
o.hole = '7h2d'; b = run(o, off()); n = run(o); ok(b.pFold > 0.6 && n.pFold > 0.6, 'bhCallers: 72o folds (' + pct(b.pFold) + ', with pfRS ' + pct(n.pFold) + ')');

// bhTinyRaise: QQ behind a 1.4bb all-in with 7 players to act
function nine(conf, hole) { // the first seat to act jams 1.4bb, the next one is ours
  return BH.withConf(conf, function () {
    var g = new P.Game({ mode: 'sim', seed: 11, humanSeat: -1, tiers: Array(9).fill('elite'), archs: Array(9).fill('machine'), sb: 25, bb: 50, startStack: 2500 });
    g.startHand(); var j = g.toAct(); g.state.seats[j].stack = 70; g.state.hand.startStacks[j] = 70; g.apply({ type: 'raise', to: P.Engine.legal(g.state).maxTo });
    g.state.hand.holes[g.toAct()] = BH.cards(hole); return g.decideBot().meta.probs;
  });
}
a = nine({ bhTinyRaise: false }, 'QhQd'); b = nine({}, 'QhQd');
ok(a.fold > 0.5 && b.fold < 0.1, 'bhTinyRaise: QQ folds to a 1.4bb jam with players behind ' + pct(a.fold) + ' -> ' + pct(b.fold));
ok(nine({}, '7h2d').fold > 0.8, 'bhTinyRaise: 72o still folds');

// bhBfRatio: near the bubble a call-off keeps the hand order (55 may not call where 88 folds)
(function () { // (the chart path of a tournament call-off; the tournament solve has its own tests)
  function call(hole, conf) {
    conf.icm = {}; for (var k in CFG.icm) conf.icm[k] = CFG.icm[k]; conf.icm.pf = false;
    return BH.withConf(conf, function () {
      var g = new P.Game({ mode: 'sim', format: 'tourney', seed: 11, humanSeat: -1, tiers: Array(3).fill('elite'), archs: Array(3).fill('machine') }), bb = 100;
      g.state.handNo = 30; g.state.seats.forEach(function (s) { s.stack = 1000; }); g.startHand(); bb = g.state.bb;
      var h = g.state.hand, btn = g.toAct(), S = {}; S[btn] = 37.8; S[h.sbSeat] = 4.4; S[h.bbSeat] = 7.7;
      var h2; g = new P.Game({ mode: 'sim', format: 'tourney', seed: 11, humanSeat: -1, tiers: Array(3).fill('elite'), archs: Array(3).fill('machine') });
      g.state.handNo = 30; g.state.seats.forEach(function (s, i) { s.stack = Math.round(S[i] * bb); }); g.startHand(); h2 = g.state.hand;
      g.apply({ type: 'raise', to: P.Engine.legal(g.state).maxTo }); g.apply({ type: 'call' });
      h2.holes[g.toAct()] = BH.cards(hole); return g.decideBot().meta.probs.call || 0;
    });
  }
  var o5 = call('5h5d', { bhBfRatio: false }), o8 = call('8h8d', { bhBfRatio: false }), n5 = call('5h5d', {}), n8 = call('8h8d', {});
  ok(n5 <= n8 + 0.02, 'bhBfRatio: 55 / 88 call ' + pct(o5) + ' / ' + pct(o8) + ' -> ' + pct(n5) + ' / ' + pct(n8));
})();

// bhUneven3: a 12bb bet with a 5bb player in the pot is a 12bb call
o = { n: 6, stacks: { SB: 7.5, BB: 42.5, BTN: 42.5, CO: 42.5, HJ: 42.5, LJ: 42.5 }, hero: 'BTN', hole: 'ThTd', board: 'Ks8d4c', line: [['LJ', 'f'], ['HJ', 'f'], ['CO', 'f'], ['BTN', 2.5], ['SB', 'c'], ['BB', 'c'], ['SB', 'c'], ['BB', 12]] };
a = run(o, { bhUneven3: 0 }); b = run(o);
ok(a.path === 'post:solver3' && b.path === 'post:solverN' && b.pFold > a.pFold + 0.2, 'bhUneven3: TT facing 12bb with a 5bb player in folds ' + pct(a.pFold) + ' -> ' + pct(b.pFold));
o.stacks.SB = 42.5; b = run(o); ok(b.path === 'post:solver3', 'bhUneven3: even stacks keep the 3-way solver');

print(fails ? fails + ' FAILURES' : 'bughunt: all ok');
if (fails) throw new Error(fails + ' failures');
