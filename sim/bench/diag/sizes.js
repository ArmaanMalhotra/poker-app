/* Opponent bet sizes vs the Elite solver's tree. jsc sim/bench/diag/sizes.js -- n=5 depth=20 hands=300 scale=0.35 seed=1
   Logs every non-Elite postflop bet/raise in a heads-up pot against an Elite, plus every preflop raise (all pots with an Elite).
   For postflop actions: the tree sizes the solver would have had at that node (P.Solver.buildTree at the actor's decision point;
   only all-in once 3 bets/raises are in), nearest tree size, and whether the node was inside the most recent Elite solve's tree
   (same street) or beyond its depth limit (Elite last solved on an earlier street / never solved this hand).
   Output: "SZ {...}" lines. */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), En = P.Engine;
var N = +(A.n || 5), DEPTH = +(A.depth || 20), HANDS = +(A.hands || 300), SCALE = +(A.scale || 0.35);
var lastSolve = {}; // hand id -> {street, actionIndex}
P.EliteDiag = { onSolve: function (s, spec, t) { if (t.kind === 'decide') lastSolve.cur = { street: s.tree.street, hand: curHand }; } };
var curHand = -1;
function liveSeats(h) { var o = []; for (var i = 0; i < h.p.length; i++) if (h.p[i].inHand && !h.p[i].folded) o.push(i); return o; }
function oopIp(h, two) { var N = h.p.length, a = two[0], b = two[1], da = (a - h.btn + N - 1) % N, db = (b - h.btn + N - 1) % N; return da < db ? [a, b] : [b, a]; }
function streetChecked(h, seat) { for (var k = h.actions.length - 1; k >= 0; k--) { var a = h.actions[k]; if (a.type === 'deal') return false; if (a.seat === seat && a.type === 'check') return true; } return false; }
function prevAggressor(h, street) { var ag = -1; h.actions.forEach(function (a) { if (a.street === street && (a.type === 'bet' || a.type === 'raise')) ag = a.seat; }); return ag; }
function actedThisStreet(h, seat) { return h.actions.some(function (a) { return a.street === h.street && a.seat === seat && ['check', 'call', 'bet', 'raise', 'fold'].indexOf(a.type) >= 0; }); }
var tiers = DX.mixedTiers(N, N <= 4 ? 1 : 2, +(A.rot || 0));
var g = DX.makeGame(P, { seed: (+(A.seed || 1)) * 53 + N * 11 + DEPTH, tiers: tiers, depth: DEPTH, scale: SCALE });
function hook(seat, gm) {
  var st = gm.state, h = st.hand, bot = gm.bots[seat];
  curHand = h.id;
  if (bot.tier === 'elite') return;
  var two = liveSeats(h); if (two.length !== 2 || h.street === 0) return;
  var other = two[0] === seat ? two[1] : two[0];
  if (!gm.bots[other] || gm.bots[other].tier !== 'elite') return;
  this_pending = { seat: seat, two: two, L: En.legal(st), street: h.street, spec: null };
  var oi = oopIp(h, two), me = oi[0] === seat ? 0 : 1, L = this_pending.L;
  this_pending.spec = { board: h.board.slice(), pot: L.pot, bets: [h.p[oi[0]].bet, h.p[oi[1]].bet], stacks: [st.seats[oi[0]].stack, st.seats[oi[1]].stack], toAct: me,
    lastRaise: h.lastRaise, raises: h.raises, checked: me === 1 && L.toCall === 0 && streetChecked(h, oi[0]), bb: st.bb, noRaise: !L.canRaise };
  this_pending.oop = me === 0;
  this_pending.donk = me === 0 && h.street > 0 && L.toCall === 0 && prevAggressor(h, h.street - 1) === other;
  this_pending.probe = me === 0 && h.street >= 2 && L.toCall === 0 && prevAggressor(h, h.street - 1) === -1;
  var ls = lastSolve.cur; this_pending.inTree = !!(ls && ls.hand === h.id && ls.street === h.street);
}
var this_pending = null;
var t0 = Date.now(), hands = 0;
for (var k = 0; k < HANDS; k++) {
  var r = DX.playHand(P, g, DEPTH, {
    before: function (seat, gm) { this_pending = null; hook(seat, gm); },
    onDecide: function (seat, d, gm) {
      var st = gm.state, h = st.hand, bot = gm.bots[seat];
      if (h.street === 0 && d.action.type === 'raise' && bot.tier !== 'elite') {
        var L0 = En.legal(st), pot0 = L0.pot, cur0 = h.currentBet;
        print('SZ ' + JSON.stringify({ pre: 1, tier: bot.tier, lvl: h.raises - 1, /* raises before this one, minus 1: -1 = open */ toBB: d.action.to / st.bb, curBB: cur0 / st.bb, potBB: pot0 / st.bb, jam: d.action.to >= L0.maxTo, depth: DEPTH }));
      }
      if (!this_pending || d.action.type !== 'raise') return;
      var p = this_pending, L = p.L, to = Math.min(d.action.to, L.maxTo);
      if (!L.canRaise) return;
      var tr = P.Solver.buildTree(p.spec), tos = [];
      tr.root.acts.forEach(function (a) { if (a.kind === 'bet' || a.kind === 'raise' || a.kind === 'allin') tos.push(a.to); });
      if (p.spec.raises >= 3) tos = tos.filter(function (x) { return x === Math.max.apply(null, tos); });
      var potB = L.pot, cur = L.currentBet, isBet = cur === 0;
      var frac = (to - L.myBet - L.toCall) / (potB + L.toCall);            // raise increment over pot-after-call (bet: add/pot)
      var nearest = null, nd = 1e18; tos.forEach(function (x) { var dd = Math.abs(x - to); if (dd < nd) { nd = dd; nearest = x; } });
      var tf = tos.map(function (x) { return +((x - L.myBet - L.toCall) / (potB + L.toCall)).toFixed(3); });
      print('SZ ' + JSON.stringify({ tier: bot.tier, street: p.street, bet: isBet, jam: to >= L.maxTo, frac: +frac.toFixed(3), mult: isBet ? 0 : +(to / cur).toFixed(2),
        treeFracs: tf, nearestFrac: nearest === null ? null : +((nearest - L.myBet - L.toCall) / (potB + L.toCall)).toFixed(3), offPot: nearest === null ? null : +(nd / potB).toFixed(3),
        donk: p.donk, probe: p.probe, oop: p.oop, inTree: p.inTree, raises: p.spec.raises, spr: +(Math.min(p.spec.stacks[0], p.spec.stacks[1]) / potB).toFixed(2), depth: DEPTH }));
    }
  });
  if (r === false) break; hands++;
}
print('DONE hands ' + hands + ' ms ' + (Date.now() - t0));
