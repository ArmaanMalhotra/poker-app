/* v3-sizing checks (research/v3/sizing.md): jsc sim/test_sizing.js
   raisePot: raises by a share of the pot after the call at every node of the tree; jamBet: separate limit for first-bet all-ins;
   both null: Elite's solve specs carry the old trees; the odd-size case (a 10% pot bet) gets a real raise. */
load('sim/bench/diag/common.js');
var P = DX.loadAll(), En = P.Engine, CFG = P.Elite.CONFIG, S = P.Solver, fails = 0;
P.EliteBench = { iterCap: true, capScale: 0.1 };
function ok(c, msg) { if (!c) fails++; print((c ? 'ok   ' : 'FAIL ') + msg); }
function acts(x) { var s = { board: [0, 5, 18, 30, 47], pot: 1000, bets: [0, 0], stacks: [6000, 6000], toAct: 0, raises: 0, lastRaise: 50, bb: 50 }; for (var k in x) s[k] = x[k]; return S.buildTree(s).root; }
function tos(n) { return n.acts.filter(function (a) { return a.kind !== 'fold' && a.kind !== 'call' && a.kind !== 'check'; }).map(function (a) { return a.to; }).join(); }
/* heads-up cash hand; the line, then Elite's root solves (their specs and trees) */
function spot(line, who, conf) {
  var save = {}, k, S0 = S.solve, out = []; for (k in conf) { save[k] = CFG[k]; CFG[k] = conf[k]; }
  try {
    var g = new P.Game({ mode: 'sim', seed: 91, humanSeat: -1, tiers: ['elite', 'elite'], archs: ['machine', 'machine'], trialScale: 0.3, sb: 50, bb: 100, startStack: 4000 }); g.startHand();
    var h = g.state.hand; line.forEach(function (x) { var L = En.legal(g.state); g.apply(x === 'c' ? { type: L.toCall ? 'call' : 'check' } : { type: 'raise', to: Math.round(x * 100) }); });
    var E = who === 'bb' ? h.bbSeat : h.sbSeat; if (h.toAct !== E) throw new Error('not Elite to act');
    S.solve = function (spec) { var s = S0.apply(this, arguments); out.push({ spec: spec, tos: tos(s.tree.root), pot: spec.pot }); return s; };
    var d = P.Elite.decide(g.bots[E], g.eliteView(E)); return { o: out[0], d: d };
  } finally { S.solve = S0; for (k in save) CFG[k] = save[k]; }
}
(function () {
  var by = { sizesBy: { 3: { bet: [0.33, 0.75, 1.5], raise: [3], raiseP: [0.6] } } }, f = { pot: 1100, bets: [100, 0], stacks: [5900, 6000], toAct: 1, raises: 1, lastRaise: 100 };
  ok(tos(acts(f)).split(',')[0] === '300', 'facing a 10% bet, old tree: raise to 3x (' + tos(acts(f)) + ')');
  ok(tos(acts(Object.assign({}, f, by))).split(',')[0] === '820', '... raiseP 0.6: to 100 + 0.6 x 1200 = 820 (' + tos(acts(Object.assign({}, f, by))) + ')');
  ok(tos(acts(by).kids[1]).split(',')[0] === '1325', '... also below the root (330 bet: ' + tos(acts(by).kids[1]) + ')');
  ok(tos(acts({})) === '330,750,1500,6000' && tos(acts({ jamBet: 2.5 })) === '330,750,1500', 'jamBet 2.5: no first-bet all-in at SPR 6');
  ok(tos(acts(Object.assign({ jamBet: 2.5 }, f))).indexOf('6000') > 0, '... all-in raises stay');
  ok(tos(acts({ jamBet: 2.5, stacks: [2400, 2400] })).indexOf('2400') > 0, '... and first-bet all-ins at SPR 2.4');
  var L = [2.5, 'c', 'c', 1]; // BB checks... SRP flop, the SB bets 1bb into 5: the BB to act
  L = [2.5, 'c', 'c', 1];
  var on = spot(L, 'bb', { raisePot: 0.6 }), off = spot(L, 'bb', { raisePot: null });
  ok(/^520\b/.test(on.o.tos) && /^300\b/.test(off.o.tos), 'Elite facing 1bb into 5bb: raises to ' + on.o.tos + ' (before ' + off.o.tos + ')');
  ok(!off.o.spec.sizesBy || !off.o.spec.sizesBy[1] || !off.o.spec.sizesBy[1].raiseP, '... raisePot null: the old spec');
  var m = spot([2.5, 'c', 'c'], 'sb', { sizeMenu: { 1: { x: [0.25] } } });
  ok(m.o.spec.rootSizes && m.o.tos.split(',')[0] === '125', 'sizeMenu: root bet sizes replaced (' + m.o.tos + ')');
})();
print(fails ? fails + ' FAILURES' : 'all passed'); if (fails) throw new Error(fails + ' failures');
