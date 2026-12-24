/* Pass 2 over a recovered session (replay.js output): replays it with every action forced to the recovered one and
   (1) computes the human's all-in-adjusted result (exact enumeration of the remaining board at each all-in),
   (2) values every Elite decision taken while the human was still in the hand, by decision path:
       solver   - re-solves the same spot with 1500 iterations and no time cap and reads each root action's EV for
                  Elite's actual combo against Elite's own belief range for the human (built from the public action),
                  plus a hindsight value against the human's actual combo when that combo is in the solved range;
       call-off - EV(call) = eq * pot - cost vs (a) the human's equilibrium jam range for that line, (b) Elite's own
                  blended estimate (from its notes), (c) the human's actual hand (hindsight);
       chart    - preflop chart decisions: if Elite jammed, EV(jam) vs EV(fold) against the equilibrium response of the
                  human at that node (the solved chart) and against the human's actual hand + actual response;
                  every chart decision also gets the reads engine's option EVs (Brain.optionEVs, observed stats);
       reads    - fallback heuristic brain: its own option EVs (meta.opts).
   usage: jsc sim/bench/sessions/analyze.js -- <saved_v1.json> <replay.json> <out.json>   (run from poker/) */
var FILES = ['js/core/rng.js','js/core/cards.js','js/core/evaluator.js','js/core/equity.js','js/core/engine.js','js/tourney.js','js/ai/preflop_data.js','js/ai/ranges.js','js/ai/opponentModel.js','js/ai/psyche.js','js/ai/tourneyPsyche.js','js/ai/archetypes.js','js/ai/leaks.js','js/ai/timing.js','js/ai/chat.js','js/ai/brain.js','js/ai/solver.js','js/ai/elite_preflop.js','js/ai/icmpf.js','js/ai/elite.js','js/game.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker, C = P.Cards, En = P.Engine, R = P.Ranges, E = P.Eval;
var sv = JSON.parse(readFile(arguments[0])).current.game, rep = JSON.parse(readFile(arguments[1])), outPath = arguments[2];
var HS = sv.humanSeat, HI_ITERS = 1500;
var g = new P.Game({ mode: sv.mode, seed: sv.seed, humanSeat: HS, numPlayers: sv.numPlayers || sv.state.seats.length, startStack: sv.startStack, sb: sv.sb, bb: sv.bb, ante: sv.ante, risingBlinds: !!sv.sched, sched: sv.sched });
var lastSol = null, origSolve = P.Solver.solve;
P.Solver.solve = function (spec) { var s = origSolve(spec); lastSol = s; return s; };

/* ---------- exact equity: share of each pot for each eligible seat over all remaining boards ---------- */
function exactShares(holes, board, seatsList) {
  var dead = {}, k; board.forEach(function (c) { dead[c] = 1; }); seatsList.forEach(function (s) { dead[holes[s][0]] = dead[holes[s][1]] = 1; });
  var rest = []; for (k = 0; k < 52; k++) if (!dead[k]) rest.push(k);
  var need = 5 - board.length, n = seatsList.length, share = new Float64Array(n), tot = 0, cards = new Array(7), sc = new Array(n);
  function evalBoard(b) {
    var best = -1, nb = 0, i;
    for (i = 0; i < n; i++) {
      var hs = holes[seatsList[i]]; cards[0] = hs[0]; cards[1] = hs[1]; for (var j = 0; j < 5; j++) cards[2 + j] = b[j];
      sc[i] = E.evaluate(cards, 7); if (sc[i] > best) { best = sc[i]; nb = 1; } else if (sc[i] === best) nb++;
    }
    for (i = 0; i < n; i++) if (sc[i] === best) share[i] += 1 / nb;
    tot++;
  }
  var b = board.slice(); b.length = 5;
  (function rec(start, d) {
    if (d === need) { evalBoard(b); return; }
    for (var i = start; i < rest.length; i++) { b[board.length + d] = rest[i]; rec(i + 1, d + 1); }
  })(0, 0);
  var o = {}; for (k = 0; k < n; k++) o[seatsList[k]] = share[k] / tot;
  return o;
}
// all-in EV for every seat: sum over pots of (equity share among the pot's eligible, non-folded seats) * amount - put in
function allinEV(h) {
  var snap = h.allinSnapshot; if (!snap || snap.board.length >= 5) return null;
  var ev = {}, put = {}, s;
  for (s = 0; s < h.p.length; s++) if (h.p[s].inHand) { ev[s] = 0; put[s] = h.p[s].total; }
  var cache = {};
  h.result.pots.forEach(function (pt) {
    var el = pt.eligible.filter(function (x) { return !h.p[x].folded; });
    if (el.length === 1) { ev[el[0]] += pt.amount; return; }
    var key = el.join(','); var sh = cache[key] || (cache[key] = exactShares(h.holes, snap.board, el));
    el.forEach(function (x) { ev[x] += sh[x] * pt.amount; });
  });
  for (s in ev) ev[s] -= put[s];
  return { ev: ev, street: snap.street, seats: snap.seats };
}

function pathOf(notes) {
  notes = notes || [];
  var j = notes.join(' | ');
  if (/reads \(multiway/.test(j)) return 'fallback-reads';
  if (/solved/.test(j)) return 'solver';
  if (/call-off EV/.test(j)) return 'preflop-calloff';
  if (/chart/.test(j)) return 'preflop-chart';
  return 'unknown';
}
function key(toks) { return toks.map(function (t) { return t.t; }).join(''); }
function effStart(st, seat) { var h = st.hand, me = h.startStacks[seat], mx = 0; for (var i = 0; i < h.p.length; i++) if (i !== seat && h.p[i].inHand) mx = Math.max(mx, h.startStacks[i]); return Math.min(me, mx); }
function classEqHand(cls, holeA, w169) { return R.eqVsClassWeights(cls, w169); }
// hand-vs-hand all-in equity preflop/postflop (exact)
function hvh(hA, hB, board) { var holes = [hA, hB]; var sh = exactShares(holes, board, [0, 1]); return sh[0]; }

function actKey(a, L) { if (a.type === 'fold') return 'fold'; if (a.type === 'check') return 'check'; if (a.type === 'call') return 'call'; return a.to >= L.maxTo ? 'allin' : 'raise'; }

function normFloor(w) { var mx = 0, i, o = new Float32Array(C.NCOMBO); for (i = 0; i < w.length; i++) mx = Math.max(mx, w[i]); for (i = 0; i < o.length; i++) o[i] = Math.max(0.015, (w[i] || 0) / (mx || 1)); return o; }
function classToCombo(w169) { var o = new Float32Array(C.NCOMBO); for (var c = 0; c < C.NCOMBO; c++) o[c] = w169[C.classOf(C.COMBO_A[c], C.COMBO_B[c])]; return o; }
// alternative human ranges built from public information without Elite's own belief updates
function altRange(kind) {
  var st = g.state, h = st.hand;
  if (kind === 'tracker') return normFloor(g.tracker.w[HS]);
  if (kind === 'pfEq') { var w = P.Elite.pfRangeOf(st, HS, effStart(st, HS) / st.bb, st.ante > 0); return w ? normFloor(classToCombo(w)) : null; }
  return null;
}
function valueSolver(bot, d, forced) {
  var main = valueSolverWith(bot, d, forced, null);
  if (!main) return null;
  ['tracker', 'pfEq'].forEach(function (k) { var v = valueSolverWith(bot, d, forced, k); main[k] = v ? { vals: v.vals, best: v.best, lossChosen: v.lossChosen, lossPolicy: v.lossPolicy } : null; });
  return main;
}
function valueSolverWith(bot, d, forced, rangeKind) {
  var st = g.state, h = st.hand, S = g.eliteStore || {}, saveLS = S.lastSolve, saveR = g.aiRng.s, ci = P.Elite.CONFIG.iters, cm = P.Elite.CONFIG.msBudget;
  var saveB = null;
  if (rangeKind) { var alt = altRange(rangeKind); if (!alt || !S.hand || !S.hand.b) return null; saveB = S.hand.b[HS]; S.hand.b[HS] = alt; }
  P.Elite.CONFIG.iters = HI_ITERS; P.Elite.CONFIG.msBudget = 0; lastSol = null;
  try { P.Elite.decide(bot, g); } finally { P.Elite.CONFIG.iters = ci; P.Elite.CONFIG.msBudget = cm; g.aiRng.s = saveR; S.lastSolve = saveLS; if (saveB) S.hand.b[HS] = saveB; }
  var sol = lastSol; if (!sol) return null;
  var hole = h.holes[bot.seat], combo = C.comboIndex(hole[0], hole[1]), acts = sol.tree.root.acts;
  var vals = sol.rootActionValues(combo); if (!vals) return null;
  var L = En.legal(st), ch = -1, bd = 1e18;
  acts.forEach(function (A, i) {
    var k = A.kind, ok = forced.type === 'fold' ? k === 'fold' : (forced.type === 'check' || forced.type === 'call') ? (k === 'check' || k === 'call') : (k === 'bet' || k === 'raise' || k === 'allin');
    if (!ok) return; var dd = forced.to && A.to ? Math.abs(A.to - forced.to) : 0; if (dd < bd) { bd = dd; ch = i; }
  });
  var names = acts.map(function (x) { return x.kind + (x.to && x.kind !== 'call' && x.kind !== 'check' ? ' ' + x.to : ''); });
  var probs = d.meta.probs || {}, best = Math.max.apply(null, vals), pol = 0, pm = 0;
  names.forEach(function (nm, i) { var p = probs[nm] || 0; pol += p * vals[i]; pm += p; });
  pol = pm > 0 ? pol / pm : vals[ch];
  // hindsight: same solve, but against the human's actual combo only
  var opp = 1 - sol.tree.root.p, hc = h.holes[HS], hcombo = C.comboIndex(hc[0], hc[1]), hpos = sol.H[opp].pos[hcombo], hind = null;
  if (hpos >= 0) {
    var rO = new Float64Array(sol.H[opp].n); rO[hpos] = 1;
    var hb = sol.H[sol.tree.root.p].pos[combo];
    hind = acts.map(function (A, i) { return sol.br(sol.tree.root.kids[i], sol.tree.root.p, rO)[hb]; });
  }
  // how much belief mass did Elite put on the human's actual hand class?
  return { acts: names, vals: vals, chosen: ch, best: best, lossChosen: best - vals[ch], lossPolicy: best - pol, hiProbs: sol.rootProbs(combo),
    hind: hind, hindLoss: hind ? Math.max.apply(null, hind) - hind[ch] : null, humanInRange: hpos >= 0, iters: sol.t, rangeSizes: [sol.H[0].n, sol.H[1].n] };
}

function valueCallOff(bot, d, forced) {
  var st = g.state, h = st.hand, L = En.legal(st), seat = bot.seat, ante = st.ante > 0, cls = C.classOf(h.holes[seat][0], h.holes[seat][1]);
  var live = [];
  for (var s = 0; s < h.p.length; s++) { if (s === seat || !h.p[s].inHand || h.p[s].folded) continue; if (h.p[s].allIn || h.p[s].bet >= h.currentBet) live.push(s); }
  if (!live.length) return null;
  var callAmt = Math.min(L.toCall, L.stack), myFinal = h.p[seat].total + callAmt, winPot = 0;
  for (var j = 0; j < h.p.length; j++) if (h.p[j].inHand) winPot += j === seat ? myFinal : Math.min(h.p[j].total, myFinal);
  var eqR = live.map(function (x) { var w = P.Elite.pfRangeOf(st, x, effStart(st, x) / st.bb, ante); return w; });
  var eqEq = eqR.every(Boolean) ? (eqR.length === 1 ? R.eqVsClassWeights(cls, eqR[0]) : R.multiwayEq(cls, eqR)) : null;
  var m = /call-off EV (-?[\d.]+)bb \(eq (\d+)%\)/.exec((d.meta.notes || []).join(' ')), eqElite = m ? +m[2] / 100 : null;
  var holes = h.holes, seatsL = [seat].concat(live), shares = exactShares(holes, h.board, seatsL), eqAct = shares[seat];
  function ev(e) { return e === null ? null : e * winPot - callAmt; }
  var chosenCall = forced.type === 'call';
  function loss(e) { if (e === null) return null; var v = ev(e); return Math.max(v, 0) - (chosenCall ? v : 0); }
  return { callAmt: callAmt, winPot: winPot, eqEquilibrium: eqEq, eqElite: eqElite, eqActual: eqAct, evCallEq: ev(eqEq), evCallElite: ev(eqElite), evCallActual: ev(eqAct),
    lossEq: loss(eqEq), lossElite: loss(eqElite), lossActual: loss(eqAct), chosen: forced.type, pCall: d.meta.probs && d.meta.probs.call, jammers: live };
}

function valueChart(bot, d, forced) {
  var st = g.state, h = st.hand, L = En.legal(st), seat = bot.seat, ante = st.ante > 0, bb = st.bb;
  var out = {};
  // reads-engine option EVs with observed stats (statsWeight 1)
  try {
    var oe = P.Brain.optionEVs(bot, st, g.world(), new P.RNG((st.seed ^ (h.id * 7919) ^ seat) >>> 0), 1);
    out.readsOpts = oe.opts.map(function (o) { return { cls: o.cls, to: Math.round(o.to || 0), jam: !!o.jam, ev: +(o.ev / bb).toFixed(2) }; });
  } catch (e) { out.readsErr = String(e); }
  // jam vs fold vs the human's equilibrium response and vs the human's actual hand
  var isJam = forced.type === 'raise' && forced.to >= L.maxTo;
  if (isJam && h.p[HS].inHand && !h.p[HS].folded && !h.p[HS].allIn) {
    var toks = P.Elite.pfHistory(st);
    var effBB = Math.min(st.seats[seat].stack + h.p[seat].bet, st.seats[HS].stack + h.p[HS].bet) / bb;
    var ch = toks ? P.Elite.chart(ante, effBB, key(toks) + 'a' + (function () { // seats between Elite and the human fold
      var k = '', N = h.p.length; for (var q = 1; q < N; q++) { var s = (seat + q) % N; if (s === HS) break; if (h.p[s].inHand && !h.p[s].folded && !h.p[s].allIn) k += 'f'; } return k; })()) : null;
    var risk = Math.min(L.maxTo, st.seats[HS].stack + h.p[HS].bet) - h.p[seat].bet; // chips Elite adds that can be called
    var deadNow = En.potTotal(h);  // pot before the jam (includes Elite's own chips already in)
    var humanCallTo = Math.min(L.maxTo, st.seats[HS].stack + h.p[HS].bet);
    var potCalled = deadNow + (humanCallTo - h.p[seat].bet) + (humanCallTo - h.p[HS].bet);
    var hole = h.holes[seat];
    if (ch) {
      var num = 0, den = 0, fold = 0, eqSum = 0, w = 0;
      for (var c = 0; c < 169; c++) { var pr = ch.probs(c), cc = C.CLASS_COMBOS[c], pc = (pr.c || 0) + (pr.a || 0) + (pr.r || 0); fold += cc * (pr.f || 0); w += cc * pc; den += cc; }
      var callW = new Float32Array(169); for (c = 0; c < 169; c++) { var p2 = ch.probs(c); callW[c] = (p2.c || 0) + (p2.a || 0) + (p2.r || 0); }
      var pf = fold / den, eqc = R.eqVsClassWeights(C.classOf(hole[0], hole[1]), callW);
      // relative to folding now: win the current pot when the human folds, else equity in the called pot minus what Elite adds
      out.jamEq = { pFold: pf, eqVsCall: eqc, evJam: (pf * deadNow + (1 - pf) * (eqc * potCalled - (humanCallTo - h.p[seat].bet)) - 0) / bb, evFold: 0 };
    }
    // hindsight: the human's actual hand, and what the human really did next is not needed: if the human would call
    var eqA = hvh(hole, h.holes[HS], h.board);
    out.jamHindCall = { eqActual: eqA, evJamIfCalled: (eqA * potCalled - (humanCallTo - h.p[seat].bet)) / bb, evJamIfFold: deadNow / bb };
  }
  return out;
}

var results = [], decisions = [], ok = true;
rep.hands.forEach(function (rec) {
  g.startHand(); var h = g.state.hand, di = 0;
  if (JSON.stringify(h.holes.map(function (x) { return x ? x.map(C.cardStr) : null; })) !== JSON.stringify(rec.holes)) { print('card mismatch hand ' + rec.hand); ok = false; }
  while (!h.done) {
    var seat = g.toAct(), rd = rec.decisions[di++];
    if (!rd || rd.seat !== seat) { print('decision order mismatch hand ' + rec.hand); ok = false; break; }
    if (rd.human) { g.apply(rd.action); continue; }
    var bot = g.bots[seat], d = g.decideBot(), L = En.legal(g.state);
    var humanIn = h.p[HS].inHand && !h.p[HS].folded;
    if (bot.tier === 'elite' && humanIn) {
      var path = pathOf(d.meta.notes), v = null;
      try {
        if (path === 'solver') v = valueSolver(bot, d, rd.action);
        else if (path === 'preflop-calloff') v = valueCallOff(bot, d, rd.action);
        else if (path === 'preflop-chart') v = valueChart(bot, d, rd.action);
        else if (path === 'fallback-reads') v = { readsOpts: (d.meta.opts || []).map(function (o) { return { cls: o.cls, to: Math.round(o.to || 0), ev: +(o.ev / g.state.bb).toFixed(2) }; }) };
      } catch (e) { v = { error: String(e) }; }
      var live = 0; for (var q = 0; q < h.p.length; q++) if (h.p[q].inHand && !h.p[q].folded) live++;
      decisions.push({ hand: rec.hand, seat: seat, name: bot.name, arch: bot.arch, street: h.street, board: h.board.map(C.cardStr), hole: h.holes[seat].map(C.cardStr), humanHole: h.holes[HS].map(C.cardStr),
        bb: g.state.bb, pot: L.pot, toCall: L.toCall, stack: L.stack, live: live, action: rd.action, actionKey: actKey(rd.action, L), recordedProbs: rd.meta && rd.meta.probs, nowProbs: d.meta.probs, notes: d.meta.notes, path: path, value: v,
        history: h.actions.filter(function (a) { return a.type !== 'deal'; }).map(function (a) { return a.street + ':' + (a.seat === HS ? 'H' : a.seat) + ':' + a.type + (a.to ? a.to : ''); }).join(' ') });
    }
    g.apply(rd.action);
  }
  var net = h.result.net, match = net.every(function (x, i) { return (x || 0) === (rec.net[i] || 0); });
  if (!match) { print('net mismatch hand ' + rec.hand); ok = false; }
  var ai = allinEV(h), humanAI = ai && ai.ev[HS] !== undefined && ai.seats.indexOf(HS) >= 0;
  results.push({ hand: rec.hand, bb: g.state.bb, net: net[HS], evNet: humanAI ? ai.ev[HS] : net[HS], allin: humanAI ? { street: ai.street, seats: ai.seats, ev: ai.ev } : null,
    vsElite: true, showdown: !h.result.uncontested });
});
print('pass-2 consistent with replay: ' + ok + '; elite decisions with human in hand: ' + decisions.length);
writeFile(outPath, JSON.stringify({ seed: sv.seed, consistent: ok, hands: results, decisions: decisions }, null, 1));
