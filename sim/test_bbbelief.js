/* bb-belief checks (research/elite-diagnosis.md "BB beliefs"): jsc sim/test_bbbelief.js
   CONFIG.bbLikTemper / bbLikPassive / bbPfTemper (tempered opponent beliefs) and bbGadPg (the tempered likelihood as the
   safe gadget's entering model) act only when the Elite viewer is the big blind of a heads-up hand deeper than deepBB and
   the actor is the other player:
   1. 200bb, Elite BB, SB bets the flop: the BB's belief about the SB changes with each switch (and is flatter with tau < 1).
   2. The SB Elite's belief about the BB (same hand) is bit-identical with every switch on.
   3. 20bb: the BB's belief is bit-identical with every switch on.
   4. bbGadPg changes the BB's facing-bet decision solve at 200bb only, and every switch at its default value is the old code. */
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker, C = P.Cards, CFG = P.Elite.CONFIG, fails = 0, t0 = Date.now(); CFG.pfV3 = false; CFG.rm.on = false; // (its gadget model takes the place of bbGadPg)
// // (v3-preflop) these checks pin decisions of the old heads-up charts
P.EliteBench = { iterCap: true, capScale: 0.25 };
function ok(c, msg) { if (!c) { fails++; print('FAIL ' + msg); } else print('ok   ' + msg); }
var OFF = { bbLikTemper: 1, bbLikTremble: 0, bbGadPg: 0, bbLikPassive: 1, bbPfTemper: 1 };
function withConf(conf, fn) {
  var save = {}, k; for (k in OFF) { save[k] = CFG[k]; CFG[k] = OFF[k]; } for (k in conf || {}) CFG[k] = conf[k];
  try { return fn(); } finally { for (k in save) CFG[k] = save[k]; }
}
/* HU hand: SB opens 2.5bb, BB calls; line 'bet': flop BB checks, SB bets 1/3 pot; 'xx': flop checks through, turn BB checks,
   SB bets 1/3 pot (the SB's flop check is a passive action); 'pre': stop at the flop (the BB decides first, so its beliefs
   are only the preflop ones). Returns both seats' beliefs about the other and, with decide, the BB's next decision. */
function spot(depth, conf, decide, line) {
  return withConf(conf, function () {
    var g = new P.Game({ mode: 'sim', seed: 91, humanSeat: -1, tiers: ['elite', 'elite'], archs: ['machine', 'machine'], trialScale: 0.3, sb: 50, bb: 100, startStack: depth * 100 });
    g.startHand();
    var h = g.state.hand, SB = h.sbSeat, BB = h.bbSeat;
    h.holes[SB] = [C.parseCard('Ah'), C.parseCard('7c')]; h.holes[BB] = [C.parseCard('Kd'), C.parseCard('9s')];
    g.apply({ type: 'raise', to: 250 }); g.apply({ type: 'call' });
    h = g.state.hand;
    if (h.street !== 1 || h.toAct !== BB) throw new Error('unexpected line');
    if (line === 'xx') { g.apply({ type: 'check' }); g.apply({ type: 'check' }); g.apply({ type: 'check' }); g.apply({ type: 'raise', to: 165 }); }
    else if (line !== 'pre') { g.apply({ type: 'check' }); g.apply({ type: 'raise', to: 165 }); }
    var out = {};
    if (decide || line === 'pre') { var d = g.decideBot(); var si = d.meta && d.meta.solver; out.raw = JSON.stringify(si && si.raw); out.safe = si && si.safe; }
    var bel = function (me, opp) { var S = g.eliteView(me).world().elite; return Float32Array.from(S.hand.b[opp]); };
    out.bb = bel(BB, SB); out.sb = line === 'pre' ? null : bel(SB, BB);
    return out;
  });
}
function same(a, b) { if (a.length !== b.length) return false; for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
function ent(w) { var t = 0, e = 0, i; for (i = 0; i < w.length; i++) t += w[i]; for (i = 0; i < w.length; i++) if (w[i] > 0) e -= w[i] / t * Math.log(w[i] / t); return e; }

[['bbLikTemper', 0.5, 'bet'], ['bbLikPassive', 0.5, 'xx'], ['bbPfTemper', 0.5, 'pre']].forEach(function (kv) {
  var c = {}; c[kv[0]] = kv[1];
  var base = spot(200, {}, false, kv[2]), base20 = spot(20, {}, false, kv[2]), x = spot(200, c, false, kv[2]), y = spot(20, c, false, kv[2]);
  ok(!same(x.bb, base.bb), '200bb ' + kv[0] + ' ' + kv[1] + ': the BB\'s belief about the SB changes');
  ok(ent(x.bb) > ent(base.bb), '200bb ' + kv[0] + ': the belief is flatter (entropy ' + ent(base.bb).toFixed(3) + ' -> ' + ent(x.bb).toFixed(3) + ')');
  if (base.sb) ok(same(x.sb, base.sb), '200bb ' + kv[0] + ': the SB Elite\'s belief about the BB is identical');
  ok(same(y.bb, base20.bb) && (!base20.sb || same(y.sb, base20.sb)), '20bb ' + kv[0] + ': beliefs identical');
});
var all = { bbLikTemper: 0.5, bbLikPassive: 0.5, bbPfTemper: 0.5, bbLikTremble: 0.1, bbGadPg: 1 };
ok(same(spot(200, all, false, 'xx').sb, spot(200, {}, false, 'xx').sb), '200bb all switches: the SB\'s belief identical');
var d0 = spot(200, {}, true), d1 = spot(200, { bbGadPg: 1 }, true), d2 = spot(200, { bbLikTemper: 0.5, bbGadPg: 1 }, true);
ok(d0.safe === true, '200bb BB facing the bet: a safe (gadget) re-solve');
ok(d1.raw !== d0.raw && d2.raw !== d0.raw, '200bb bbGadPg 1: the BB\'s decision solve changes (' + d0.raw + ' -> ' + d1.raw + ')');
var e0 = spot(20, {}, true), e1 = spot(20, all, true);
ok(e0.raw === e1.raw, '20bb all switches: the BB\'s decision solve identical');
print((fails ? fails + ' FAILED' : 'all passed') + ' (' + ((Date.now() - t0) / 1000).toFixed(1) + 's)');
