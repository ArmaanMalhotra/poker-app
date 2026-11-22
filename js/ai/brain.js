/* Decision pipeline for every AI action.
   1 perceive (equity vs *believed* ranges, degraded by skill, noise, tilt, fatigue, misreads)
   2 estimate EV of every legal option (fold-equity from range mass + opponent stats; equity when called)
   3 add personality + psychological biases (in bb)
   4 inject human leaks (may force an action)
   5 quantal-response choice: softmax over EV with skill-dependent sharpness (mixed strategies)
   6 sizing habits / tells, and human-like thinking time */
(function (P) {
  'use strict';
  var C = P.Cards, R = P.Ranges, Eq = P.Equity, En = P.Engine, M = P.Model, clamp = P.clamp;

  /* ------------------------------------------------------------------ context */
  function buildCtx(bot, state, world) {
    var h = state.hand, seat = bot.seat, L = En.legal(state), bb = state.bb;
    var hole = h.holes[seat], board = h.board.slice();
    var opps = [], i, N = h.p.length; // table size (3..10)
    for (i = 0; i < N; i++) if (i !== seat && h.p[i].inHand && !h.p[i].folded) opps.push(i);
    var myTot = state.seats[seat].stack + h.p[seat].bet;
    var maxOpp = 0;
    opps.forEach(function (o) { maxOpp = Math.max(maxOpp, state.seats[o].stack + h.p[o].bet); });
    var eff = Math.min(myTot, maxOpp);
    var order = [];
    for (i = 1; i <= N; i++) { var s = (h.btn + i) % N; if (h.p[s].inHand && !h.p[s].folded) order.push(s); }
    var IP = order[order.length - 1] === seat;
    var villain = h.streetAggressor >= 0 && h.streetAggressor !== seat ? h.streetAggressor : -1;
    if (villain < 0 && opps.length === 1) villain = opps[0];
    if (villain < 0 && h.preflopAggressor >= 0 && h.preflopAggressor !== seat && opps.indexOf(h.preflopAggressor) >= 0) villain = h.preflopAggressor;
    var cls = C.classOf(hole[0], hole[1]);
    var iLimped = false, iOpened = false, firstRaiser = -1;
    h.actions.forEach(function (a) {
      if (a.street !== 0) return;
      if (a.seat === seat && a.type === 'call' && a.raiseNum === 0) iLimped = true;
      if ((a.type === 'raise' || a.type === 'bet') && firstRaiser < 0) firstRaiser = a.seat;
    });
    iOpened = firstRaiser === seat;
    var potBB = L.pot / bb;
    var ctx = {
      state: state, h: h, L: L, bb: bb, seat: seat, hole: hole, board: board, street: h.street, pre: h.street === 0,
      opps: opps, nOpp: opps.length, pot: L.pot, potBB: potBB, toCall: L.toCall, stack: L.stack, myBet: L.myBet,
      eff: eff, effBB: eff / bb, IP: IP, villain: villain, cls: cls,
      q: R.classPercentile[cls], qHU: R.huPercentile[cls],
      raiseNum: h.raises, isBB: seat === h.bbSeat, isSB: seat === h.sbSeat,
      pb: M.playersBehindAt(h, seat, h.actions.length),
      villainAllIn: M.lastAggAllIn(h, h.actions.length) || (villain >= 0 && h.p[villain].allIn),
      isPFA: h.preflopAggressor === seat, iLimped: iLimped, iOpened: iOpened,
      investedFrac: h.p[seat].total / Math.max(1, h.startStacks[seat]),
      facingFrac: L.toCall > 0 ? L.toCall / Math.max(1, L.pot - L.toCall) : 0,
      scale: clamp(Math.sqrt(Math.max(1, potBB)) / 1.6, 0.6, 3.0),
      notes: [], world: world
    };
    ctx.capPot = function (myFinal) { // pot I can actually win if my total commitment becomes myFinal
      var t = 0;
      for (var j = 0; j < N; j++) t += j === seat ? myFinal : Math.min(h.p[j].total, myFinal);
      return t;
    };
    var pfa = h.preflopAggressor;
    ctx.pfaInHand = pfa >= 0 && pfa !== seat && opps.indexOf(pfa) >= 0;
    ctx.pfaActsAfter = ctx.pfaInHand && order.indexOf(pfa) > order.indexOf(seat);
    return ctx;
  }

  /* ------------------------------------------------------------------ perception */
  function perceive(bot, ctx, mods, rng) {
    var p = bot.p, tracker = ctx.world.tracker, stats = ctx.world.stats;
    var skill = p.rangeSkill, noise = p.eqNoise * mods.noiseMul;
    // flash of brilliance: an intermediate occasionally reads the spot perfectly
    if (p.leaks.brilliance && ctx.potBB >= 8 && rng.chance(p.leaks.brilliance)) { skill = 1; noise *= 0.2; ctx.notes.push('sees it clearly'); }
    ctx.skill = skill;
    var fearBias = 0;
    // level-0 players still read bet size crudely: "a big bet means a big hand"
    if (bot.tier === 'beginner' && ctx.toCall > 0 && !ctx.pre) fearBias = 0.12 + 0.14 * Math.min(3, ctx.facingFrac) + 0.3 * Math.max(0, p.fear + mods.fear);
    if (bot.tier === 'beginner' && ctx.toCall > 0 && ctx.pre && ctx.villainAllIn) fearBias = 0.25 + 0.3 * Math.max(0, p.fear + mods.fear);
    ctx.ranges = ctx.opps.map(function (o) { return M.perceivedRange(tracker, o, skill, o === ctx.villain ? fearBias : 0); });
    var dead = new Uint8Array(52);
    dead[ctx.hole[0]] = 1; dead[ctx.hole[1]] = 1;
    ctx.board.forEach(function (c) { dead[c] = 1; });
    ctx.dead = dead;

    if (ctx.pre) {
      ctx.classRanges = ctx.ranges.map(function (w) { return w ? R.classWeights(w, dead) : R.uniform169(); });
      // relevant opponents: those who have voluntarily put chips in (not players still to act behind)
      var h = ctx.h, rel = [];
      ctx.opps.forEach(function (o, k) {
        var vol = false;
        h.actions.forEach(function (a) { if (a.seat === o && a.street === 0 && (a.type === 'call' || a.type === 'raise' || a.type === 'bet')) vol = true; });
        if (vol) rel.push(ctx.classRanges[k]);
      });
      ctx.relRanges = rel;
      var eq = R.multiwayEq(ctx.cls, rel.length ? rel : [R.uniform169()]);
      if (p.overvalue) {
        var hi = C.CLASS_HI[ctx.cls], lo = C.CLASS_LO[ctx.cls], b = 0;
        if (hi === 12) b += 1; if (C.CLASS_SUITED[ctx.cls]) b += 0.6; if (hi >= 9 && lo >= 9) b += 0.5; if (C.CLASS_PAIR[ctx.cls]) b += 0.4;
        eq += p.overvalue * b;
      }
      ctx.eqTrue = eq;
      ctx.eq = clamp(eq + noise * rng.gauss(), 0.01, 0.99);
      return;
    }
    var S = Eq.comboStrengths(ctx.board);
    ctx.S = S;
    var trials = Math.round(p.trials * (ctx.world.trialScale || 1));
    var mc = Eq.monteCarlo(ctx.hole, ctx.board, ctx.ranges, trials, rng, S.str);
    ctx.mc = mc;
    var e = mc.eq;
    var ci = C.comboIndex(ctx.hole[0], ctx.hole[1]);
    ctx.made = S.made[ci];
    ctx.str = S.str[ci];
    ctx.draw = Eq.draws(ctx.hole, ctx.board);
    ctx.tex = Eq.texture(ctx.board);
    // top pair / overpair / overcard scare
    var bHi = 0, bRanks = ctx.board.map(function (c) { return c >> 2; });
    bRanks.forEach(function (r) { if (r > bHi) bHi = r; });
    var h0 = ctx.hole[0] >> 2, h1 = ctx.hole[1] >> 2;
    ctx.overpair = h0 === h1 && h0 > bHi;
    ctx.topPair = (h0 === bHi || h1 === bHi) && h0 !== h1;
    if (ctx.street >= 2) {
      var newCard = ctx.board[ctx.board.length - 1] >> 2, prevHi = 0;
      for (var k = 0; k < ctx.board.length - 1; k++) prevHi = Math.max(prevHi, ctx.board[k] >> 2);
      var myPair = h0 === h1 ? h0 : (bRanks.indexOf(h0) >= 0 ? h0 : bRanks.indexOf(h1) >= 0 ? h1 : -1);
      ctx.overcardScare = myPair >= 0 && newCard > myPair && newCard > prevHi && newCard >= 10 && P.Eval.category(P.Eval.evaluate(ctx.hole.concat(ctx.board))) <= 1;
    }
    // board misread: beginner judges own hand by how it "feels", ignoring the board
    if (p.misread && (ctx.tex.flushPossible || ctx.tex.fourStraight || ctx.tex.paired) && rng.chance(p.misread)) {
      var cat = P.Eval.category(P.Eval.evaluate(ctx.hole.concat(ctx.board)));
      var feel = [0.25, ctx.topPair || ctx.overpair ? 0.75 : 0.5, 0.85, 0.9, 0.93, 0.96, 0.98, 0.99, 1][cat];
      if (feel > e) { e = 0.4 * e + 0.6 * feel; ctx.notes.push('misreads the board'); }
    }
    if (p.overvalue && (ctx.topPair || ctx.overpair)) e += p.overvalue;
    ctx.eqTrue = mc.eq;
    ctx.eq = clamp(e + noise * rng.gauss(), 0.005, 0.995);
    var vs = false;
    ctx.opps.forEach(function (o) { if (stats.get(o, 'wtsd', 1) > 0.36 || stats.get(o, 'foldVsBet', 1) < 0.3) vs = true; });
    ctx.vsStation = vs;
  }

  /* ------------------------------------------------------------------ EV models */
  function statAdj(bot, ctx, seat, key, base) {
    var w = bot.p.statsWeight;
    if (w <= 0) return base;
    var st = ctx.world.stats, obs = st.get(seat, key), prior = M.PRIOR[key];
    var n = st.sample(seat), conf = Math.min(1, n / (bot.tier === 'advanced' ? 25 : 60)); // strong players profile fast
    return base * (1 + w * conf * (obs / prior - 1));
  }

  function opt(cls, to, ev, extra) {
    var o = { cls: cls, to: to, ev: ev, bias: 0, frac: 0, jam: false };
    if (extra) for (var k in extra) o[k] = extra[k];
    return o;
  }

  function preflopOptions(bot, ctx, mods) {
    var L = ctx.L, bb = ctx.bb, pot = ctx.pot, toCall = ctx.toCall, h = ctx.h, st = ctx.state, out = [];
    var cls = ctx.cls, eq = ctx.eq, myBet = ctx.myBet, maxTo = L.maxTo, effChips = ctx.eff;
    var jamTo = maxTo;
    var behind = [];
    // seats yet to act behind me preflop (in hand, not folded, not me)
    var ord = [];
    var N = h.p.length;
    for (var i = 1; i <= N; i++) { var s = (h.bbSeat + i) % N; if (h.p[s].inHand) ord.push(s); }
    var me = ord.indexOf(ctx.seat);
    for (i = me + 1; i < ord.length; i++) if (!h.p[ord[i]].folded && !h.p[ord[i]].allIn) behind.push(ord[i]);
    var limpers = ctx.opps.filter(function (o) { return behind.indexOf(o) < 0 && !h.p[o].allIn; });
    var pa = bot.p.posAware * mods.posMul;
    var pbUsed = Math.round(pa * Math.max(1, ctx.pb) + (1 - pa) * 2.5);
    var ipVsCaller = !(ctx.isSB || ctx.isBB);
    var sk = ctx.skill;
    function rangeOf(seat) { var k = ctx.opps.indexOf(seat); return k >= 0 ? ctx.classRanges[k] : R.uniform169(); }
    function eqVsTop(w, frac, hu) { var t = R.topOf(w, Math.max(0.01, Math.min(1, frac)), hu); return R.eqVsClassWeights(cls, t); }
    // perception-adjusted eq relative to a range: scale raw class equity by the bot's noise offset
    var eqOffset = ctx.eq - ctx.eqTrue;
    function adj(e) { return clamp(e + eqOffset, 0.01, 0.99); }

    if (ctx.raiseNum === 0) {
      // ---------- unopened (maybe limped) pot
      var nLimp = limpers.length;
      if (toCall > 0) out.push(opt('fold', 0, 0));
      // limp / check
      var nSee = 1 + nLimp + (ctx.isBB ? 0 : 1);
      var eqMw = adj(R.multiwayEq(cls, (function () { var a = []; for (var k = 0; k < nSee; k++) a.push(limpers[k] !== undefined ? rangeOf(limpers[k]) : R.uniform169()); return a; })()));
      var pRaised = 0;
      behind.forEach(function (b) { pRaised = 1 - (1 - pRaised) * (1 - clamp(statAdj(bot, ctx, b, 'pfr', 0.13), 0.02, 0.6)); });
      var Rl = ctx.IP ? 0.85 : 0.72;
      if (toCall === 0) out.push(opt('check', 0, (1 - pRaised) * Rl * eqMw * pot + pRaised * 0.15 * pot));
      else out.push(opt('call', myBet + toCall, (1 - pRaised) * (Rl * eqMw * (pot + toCall + 0.5 * bb) - toCall) - pRaised * toCall * 0.75, { limp: true }));
      // raise sizes
      var openBB = nLimp > 0 ? 3 + nLimp : (ctx.effBB <= 14 ? 2.0 : ctx.effBB <= 22 ? 2.1 : 2.4);
      if (ctx.isSB) openBB = nLimp > 0 ? 3.5 + nLimp : 3;
      if (bot.tier === 'beginner') openBB = nLimp > 0 ? 3 + nLimp : 3;
      var openTo = Math.round(openBB * bb);
      var sizes = [];
      // small raises stay available down to ~7bb so short stacks don't flip into shove-or-fold overnight
      if (openTo < 0.4 * maxTo && ctx.effBB > 7) sizes.push(openTo);
      if (bot.tier !== 'advanced' && ctx.effBB > 14 && openTo * 1.4 < 0.4 * maxTo) sizes.push(Math.round(openTo * 1.35));
      // fold/defend probabilities for players behind and limpers
      var defs = [], callJ = [];
      var allD = behind.concat(limpers);
      allD.forEach(function (b) {
        var isBB = b === h.bbSeat, isSB = b === h.sbSeat;
        var base = R.defendPct(isBB, isSB, Math.max(1, ctx.pb), openBB);
        if (limpers.indexOf(b) >= 0) base = Math.max(base, 0.45);
        var d = clamp(sk > 0.2 ? statAdj(bot, ctx, b, 'vpip', base) : 0.3, 0.03, 0.95);
        defs.push(d);
        var cj = R.callJamPct(Math.max(1, ctx.pb), ctx.effBB, isBB);
        if (limpers.indexOf(b) >= 0) cj *= 1.15;
        callJ.push(clamp(sk > 0.2 ? statAdj(bot, ctx, b, 'callJam', cj) : 0.25, 0.02, 0.95));
      });
      sizes.forEach(function (to) {
        var fe = 1, best = 0, bi = -1;
        defs.forEach(function (d, k) { fe *= 1 - d; if (d > best) { best = d; bi = k; } });
        var caller = bi >= 0 ? allD[bi] : -1;
        var eqC = caller >= 0 ? adj(eqVsTop(limpers.indexOf(caller) >= 0 ? rangeOf(caller) : R.uniform169(), best, false)) : eq;
        var expCallers = defs.reduce(function (a, d) { return a + d; }, 0);
        if (expCallers > 1.4 && caller >= 0) eqC *= 0.8;
        var cost = to - myBet, callerBet = caller >= 0 ? h.p[caller].bet : 0;
        var potC = pot + cost + (to - callerBet) * Math.max(1, Math.min(2, expCallers));
        var Rr = (ipVsCaller ? 1.0 : 0.85) * (1 - 0.06 * behind.length);
        var ev = fe * pot + (1 - fe) * (Rr * eqC * potC - cost);
        out.push(opt('raise', to, ev, { frac: to / Math.max(1, pot), eqC: eqC, fe: fe }));
      });
      // jam
      if (L.canRaise) {
        var feJ = 1, bJ = 0, bJi = -1;
        callJ.forEach(function (c, k) { feJ *= 1 - c; if (c > bJ) { bJ = c; bJi = k; } });
        var jc = bJi >= 0 ? allD[bJi] : -1;
        var eqJ = jc >= 0 ? adj(eqVsTop(limpers.indexOf(jc) >= 0 ? rangeOf(jc) : R.uniform169(), bJ, true)) : eq;
        var costJ = jamTo - myBet;
        var jcStack = jc >= 0 ? st.seats[jc].stack + h.p[jc].bet : 0;
        var potJ = pot + costJ + (Math.min(jamTo, jcStack) - (jc >= 0 ? h.p[jc].bet : 0));
        var evJ = feJ * pot + (1 - feJ) * (eqJ * potJ - costJ - (jamTo - Math.min(jamTo, jcStack)) * 0);
        out.push(opt('raise', jamTo, evJ, { jam: true, frac: jamTo / Math.max(1, pot), eqC: eqJ, fe: feJ }));
      }
    } else {
      // ---------- facing a raise / 3-bet / shove
      var v = ctx.villain >= 0 ? ctx.villain : h.lastAggressor;
      var vRange = rangeOf(v);
      var others = ctx.opps.filter(function (o) { return o !== v && behind.indexOf(o) < 0; });
      var eqCall = adj(R.multiwayEq(cls, [vRange].concat(others.map(rangeOf))));
      var callAllIn = ctx.villainAllIn || toCall >= ctx.stack;
      out.push(opt('fold', 0, 0));
      var Rc = callAllIn ? 1 : (ctx.IP ? 0.9 : (ctx.isBB ? 0.8 : 0.74));
      var squeeze = behind.length * 0.03 * pot;
      var winPot = ctx.capPot(h.p[ctx.seat].total + toCall);
      out.push(opt('call', myBet + toCall, Rc * eqCall * winPot - toCall - (callAllIn ? 0 : squeeze)));
      if (L.canRaise && !ctx.villainAllIn) {
        var vStack = st.seats[v].stack + h.p[v].bet;
        var lastTo = h.currentBet;
        var effJ = Math.min(30, Math.max(5, ctx.effBB));
        var contJam0 = ctx.raiseNum === 1 ? 0.42 * Math.sqrt(20 / effJ) : ctx.raiseNum === 2 ? 0.6 : 0.8;
        var cont = clamp(sk > 0.2 ? 1 - statAdj(bot, ctx, v, 'foldTo3b', 1 - contJam0) : 0.5, 0.1, 0.95);
        if (sk > 0.2) cont = clamp(statAdj(bot, ctx, v, 'callJam', cont), 0.1, 0.95); // players who call shoves light
        var othersFold = Math.pow(0.88, others.length + behind.length);
        // jam
        var costJ2 = jamTo - myBet;
        var feJ2 = (1 - cont) * othersFold;
        var eqJ2 = adj(R.eqVsClassWeights(cls, R.topOf(vRange, cont, true)));
        var potJ2 = pot + costJ2 + (Math.min(h.p[ctx.seat].total + costJ2, vStack + (h.p[v].total - h.p[v].bet)) - h.p[v].total);
        out.push(opt('raise', jamTo, feJ2 * pot + (1 - feJ2) * (eqJ2 * potJ2 - costJ2), { jam: true, frac: jamTo / Math.max(1, pot), eqC: eqJ2, fe: feJ2 }));
        // non-all-in reraise when deep enough: villain folds / calls / 4-bet shoves
        var rr = Math.round((ctx.IP ? 3 : 3.8) * lastTo);
        if (ctx.raiseNum >= 2) rr = Math.round(2.3 * lastTo);
        if (rr < 0.42 * maxTo && rr >= L.minTo) {
          var cost3 = rr - myBet;
          var cont3 = clamp(sk > 0.2 ? 1 - statAdj(bot, ctx, v, 'foldTo3b', ctx.raiseNum === 1 ? 0.55 : 0.45) : 0.5, 0.15, 0.95);
          var fe3 = (1 - cont3) * othersFold;
          var eq3 = adj(R.eqVsClassWeights(cls, R.topOf(vRange, cont3, false)));
          var pot3 = pot + cost3 + (rr - h.p[v].bet);
          var flat = (ctx.IP ? 0.92 : 0.78) * eq3 * pot3 - cost3;
          var eq4 = adj(R.eqVsClassWeights(cls, R.topOf(vRange, cont3 * 0.35, true)));
          var pot4 = 2 * effChips;
          var vs4 = Math.max(-cost3, eq4 * pot4 - (effChips - myBet));
          out.push(opt('raise', rr, fe3 * pot + (1 - fe3) * (0.68 * flat + 0.32 * vs4), { frac: rr / Math.max(1, pot), eqC: eq3, fe: fe3 }));
        }
      }
    }
    preflopHumanLayer(bot, ctx, mods, out, behind, limpers, pbUsed);
    return out;
  }

  /* ------------------------------------------------------------------ preflop "human" layer
     Humans don't solve preflop EV. Regulars follow learned ranges (charts) shifted by style and mood;
     beginners judge how a hand *looks*. This layer sets the probability of each action class, and the EV
     model above is kept for choosing sizes (and, for strong players, for spots facing raises/shoves). */
  function sigm(x) { return 1 / (1 + Math.exp(-x)); }
  function setClassProbs(opts, pc, lambda, blend, bb) {
    var best = {};
    opts.forEach(function (o) { var u = o.ev / bb; if (best[o.cls] === undefined || u > best[o.cls]) best[o.cls] = u; });
    opts.forEach(function (o) {
      var pcl = pc[o.cls];
      if (pcl === undefined) return;
      var chartU = Math.log(Math.max(pcl, 2e-5)) / lambda;
      var target = blend * chartU + (1 - blend) * best[o.cls];
      o.bias += target - best[o.cls];
      o.chart = true;
    });
  }
  function preflopHumanLayer(bot, ctx, mods, opts, behind, limpers, pbUsed) {
    var p = bot.p, h = ctx.h, lam = p.lambda * mods.lambdaMul, bb = ctx.bb;
    var loose = p.loose + mods.loose, aggr = p.aggr + mods.aggr, fear = Math.max(0, p.fear + mods.fear);
    var looksQ = P.Ranges.looksPercentile[ctx.cls];
    ctx.looksQ = looksQ; ctx.enterTarget = clamp(0.3 * Math.exp(0.38 * loose), 0.06, 0.92);
    var has = {}; opts.forEach(function (o) { has[o.cls] = true; });
    var pc = {}, blend;
    var beginner = bot.tier === 'beginner', adv = bot.tier === 'advanced';
    // exploitation: widen steals when the players behind fold too much (strong players only)
    var widen = 1;
    if (!beginner && behind.length && p.statsWeight > 0) {
      var f = 0;
      behind.forEach(function (b) { f += ctx.world.stats.get(b, 'vpip') / P.Model.PRIOR.vpip; });
      f /= behind.length;
      var conf = Math.min(1, behind.reduce(function (a, b) { return a + ctx.world.stats.sample(b); }, 0) / behind.length / 60);
      widen = clamp(1 + p.statsWeight * conf * (1 / Math.max(0.4, f) - 1) * 0.6, 0.7, 1.6);
    }
    var styleMul = Math.exp((ctx.effBB < 10 ? 0.19 : 0.38) * loose); // very short stacks: ranges are dictated by maths more than style
    if (ctx.raiseNum === 0) {
      var nLimp = limpers.length;
      var pbC = Math.max(1, pbUsed);
      if (beginner) {
        var target = clamp(0.3 * styleMul + 0.05 * (ctx.isSB ? 1 : 0), 0.06, 0.92);
        var qq = (1 - p.posAware) * looksQ + p.posAware * ctx.q;
        var pEnter = sigm((target - qq) / 0.06);
        var pRaise = clamp(0.22 + 0.22 * aggr + (looksQ < 0.06 ? 0.45 : 0), 0.02, 0.95);
        if (ctx.isBB && !has.fold) { pc.check = 1 - pEnter * pRaise; pc.raise = pEnter * pRaise; }
        else { pc.fold = 1 - pEnter; pc.call = pEnter * (1 - pRaise); pc.raise = pEnter * pRaise; }
        blend = 1;
      } else {
        // blend from open-raise ranges (13bb+) to push/fold ranges (7bb and below) instead of a hard switch
        var jamShare = clamp((13 - ctx.effBB) / 6, 0, 1);
        var shortJam = jamShare >= 0.5;
        var base = jamShare * P.Ranges.jamPct(pbC, ctx.effBB) + (1 - jamShare) * P.Ranges.openPct(pbC, ctx.effBB);
        if (nLimp) base *= 0.72;
        if (ctx.isBB && nLimp === 0) base = 0;
        var tgt = clamp(base * styleMul * widen, 0.02, 0.95);
        var qref = shortJam ? ctx.qHU : ctx.q;
        var width = adv ? 0.012 : 0.022;
        var pIn = ctx.isBB && nLimp === 0 ? 0 : sigm((tgt - qref) / width);
        if (ctx.isBB) {
          var pIso = nLimp ? sigm((tgt - qref) / width) : 0;
          pc.check = 1 - pIso; pc.raise = Math.max(1e-4, pIso);
        } else {
          // over-limping behind limpers with speculative hands (looser regs), SB completes sometimes
          var pLimp = 0;
          if (nLimp && ctx.q < tgt * 1.9 && C.CLASS_SUITED[ctx.cls] | C.CLASS_PAIR[ctx.cls]) pLimp = 0.5 * (1 - pIn);
          if (ctx.isSB && nLimp === 0 && ctx.effBB > 15 && ctx.q < tgt * 1.6) pLimp = (adv ? 0.35 : 0.2) * (1 - pIn);
          pc.raise = Math.max(1e-4, pIn); pc.call = Math.max(1e-4, pLimp); pc.fold = Math.max(1e-4, 1 - pIn - pLimp);
        }
        blend = adv ? 0.85 : 0.95;
      }
      setClassProbs(opts, pc, lam, blend, bb);
      // regulars prefer small raises to open-shoves once stacks are deeper than ~13bb (jams only with
      // hands that play badly postflop: small pairs, weak aces), especially against wide callers
      var jamFriendly = (C.CLASS_PAIR[ctx.cls] && C.CLASS_HI[ctx.cls] <= 7) || (C.CLASS_HI[ctx.cls] === 12 && C.CLASS_LO[ctx.cls] <= 7);
      if (!beginner && ctx.effBB > 13) {
        var depth = Math.min(1.5, (ctx.effBB - 13) / 7);
        opts.forEach(function (o) { if (o.jam && o.cls === 'raise') o.bias -= depth * (jamFriendly ? 0.4 : 1.6) * (adv ? 0.7 : 1); });
      } else if (ctx.effBB > 6) {
        // 7-13bb: shoving gradually takes over from small raises; personal taste for shoving varies
        var js2 = clamp((13 - ctx.effBB) / 6, 0, 1);
        opts.forEach(function (o) {
          if (o.cls !== 'raise') return;
          if (o.jam) o.bias += (js2 - 0.55) * 1.6 * (jamFriendly ? 0.6 : 1) + 0.6 * (p.shoveLove || 0) + 0.8 * (mods.shove || 0) - (beginner ? 0.5 : 0);
          else o.bias += (0.55 - js2) * 1.0;
        });
      }
      return;
    }
    // ---- facing a raise
    var allin = ctx.villainAllIn || ctx.toCall >= 0.45 * (ctx.stack + ctx.myBet);
    var sizeBB = ctx.toCall / bb;
    if (beginner) {
      // call a raise if the hand "looks" good enough; tighter for scared players and big raises / shoves
      var thrC = clamp(0.17 * Math.exp(0.45 * loose) - 0.03 * fear * Math.min(3, sizeBB / 3), 0.03, 0.75);
      if (allin) thrC = clamp(0.1 * Math.exp(0.4 * loose) - 0.025 * fear, 0.02, 0.5);
      var thr3 = 0.05 * Math.exp(0.5 * aggr) * (allin ? 0 : 1);
      var pk = looksQ * (1 - p.posAware * 0.3) + ctx.q * p.posAware * 0.3;
      var p3 = has.raise ? sigm((thr3 - pk) / 0.02) : 0;
      var pCall = sigm((thrC - pk) / 0.07) * (1 - p3);
      pc.raise = Math.max(1e-4, p3); pc.call = Math.max(1e-4, pCall); pc.fold = Math.max(1e-4, 1 - p3 - pCall);
      setClassProbs(opts, pc, lam, 1, bb);
      return;
    }
    if (allin || ctx.raiseNum >= 2) return; // facing shoves / 3-bets: strong players use the EV model directly
    var dp = P.Ranges.defendPct(ctx.isBB, ctx.isSB, 2, h.currentBet / bb), tp = 1.3 * P.Ranges.threeBetPct(ctx.isBB, 2);
    var vOpen = ctx.villain >= 0 ? ctx.world.stats.get(ctx.villain, 'pfr', p.statsWeight) / P.Model.PRIOR.pfr : 1;
    var adjV = clamp(Math.pow(vOpen, 0.5), 0.7, 1.5);
    var t3 = clamp(tp * Math.exp(0.45 * aggr) * adjV, 0.015, 0.4), dcont = clamp(dp * styleMul * adjV, 0.04, 0.9);
    var w2 = adv ? 0.01 : 0.02;
    var pr3 = has.raise ? sigm((t3 - ctx.q) / w2) : 0;
    // light 3-bets with suited wheel aces / suited broadways (blocker bluffs) for aggressive players
    if (has.raise && aggr > 0.2 && C.CLASS_SUITED[ctx.cls] && C.CLASS_HI[ctx.cls] === 12 && C.CLASS_LO[ctx.cls] <= 3) pr3 = Math.max(pr3, 0.35 * Math.min(1, aggr));
    var pcall = Math.max(0, sigm((dcont - ctx.q) / (w2 * 1.5)) - pr3);
    pc.raise = Math.max(1e-4, pr3); pc.call = Math.max(1e-4, pcall); pc.fold = Math.max(1e-4, 1 - pr3 - pcall);
    setClassProbs(opts, pc, lam, adv ? 0.55 : 0.85, bb);
  }

  function postflopOptions(bot, ctx, mods) {
    var L = ctx.L, pot = ctx.pot, toCall = ctx.toCall, h = ctx.h, st = ctx.state, mc = ctx.mc, out = [];
    var eq = ctx.eq, off = ctx.eq - ctx.eqTrue, myBet = ctx.myBet, river = ctx.street === 3;
    var str = ctx.S.str, dead = ctx.dead;
    var sk = ctx.skill;
    function adj(e) { return clamp(e + off, 0.005, 0.995); }
    var oppIdx = ctx.opps.map(function (o, k) { return k; });
    // fold thresholds per opponent for a bet of fraction s of the pot
    function foldThresholds(s, isRaise) {
      return ctx.opps.map(function (o) {
        if (h.p[o].allIn) return -1; // can't fold
        var base = s / (1 + s);
        if (isRaise) base *= 0.85; // players who already put money in fold less
        var adjF = 1;
        if (sk > 0.2 && bot.p.statsWeight > 0) {
          var key = (ctx.street === 1 && ctx.isPFA && !isRaise) ? 'foldToCbet' : 'foldVsBet';
          adjF = statAdj(bot, ctx, o, key, 1);
        } else if (bot.tier === 'beginner') adjF = 0.95;
        var ff = clamp(base * adjF, 0.03, 0.92);
        if (sk <= 0.2) return ff; // level-0: thinks of opponents as random hands
        // range-relative: they fold the weakest ff of their range, but nobody folds a genuinely strong hand
        var k = ctx.opps.indexOf(o);
        var thr = Eq.quantile(ctx.ranges[k], ctx.S, ff, dead);
        var estar = s / (1 + 2 * s); // equity they need to continue
        return Math.min(thr, 0.46 + 0.4 * estar);
      });
    }
    function feAndEq(T) {
      var fe = 1;
      ctx.opps.forEach(function (o, k) {
        if (T[k] < 0) { fe = 0; return; }
        var w = ctx.ranges[k];
        fe *= Eq.massBelow(w, str, T[k], dead);
      });
      var eqC = adj(Eq.conditionalEq(mc, T.map(function (t) { return t < 0 ? -1 : t; })));
      return { fe: fe, eqC: eqC };
    }
    var rb = bot.tier === 'advanced' ? 0.05 : 0; // strong players realise more of their equity postflop
    var Rlater = river ? 1 : (ctx.IP ? 0.95 : 0.84) + rb;
    var anyAllIn = ctx.opps.some(function (o) { return h.p[o].allIn; });
    var maxOppTot = 0;
    ctx.opps.forEach(function (o) { maxOppTot = Math.max(maxOppTot, st.seats[o].stack + h.p[o].bet); });
    var sizes = bot.tier === 'advanced' ? [0.33, 0.5, 0.75, 1.0, 1.5] : bot.tier === 'intermediate' ? [0.33, 0.5, 0.75, 1.0] : [0.35, 0.6, 1.0];

    if (toCall === 0) {
      var Rch = river ? 1 : (ctx.IP ? 0.92 : 0.8) + rb;
      // strong hands lose value by checking; weak hands realise less
      out.push(opt('check', 0, Rch * eq * pot));
      if (L.canRaise) {
        var seen = {};
        sizes.forEach(function (f) {
          var b = Math.max(L.minTo, Math.round(f * pot / 5) * 5);
          if (b >= 0.75 * L.maxTo) b = L.maxTo;
          if (seen[b]) return; seen[b] = 1;
          out.push(betOpt(b, b / Math.max(1, pot)));
        });
        if (!seen[L.maxTo] && (L.maxTo <= 2.5 * pot || ctx.effBB <= 25)) out.push(betOpt(L.maxTo, L.maxTo / Math.max(1, pot)));
      }
    } else {
      out.push(opt('fold', 0, 0));
      var callAllIn = toCall >= ctx.stack || anyAllIn && ctx.opps.every(function (o) { return h.p[o].allIn; });
      var Rc = callAllIn ? 1 : Rlater;
      var implied = 0;
      if (!river && !callAllIn && ctx.draw && ctx.draw.outs >= 8) implied = Math.min(ctx.stack - toCall, pot) * 0.18 * (ctx.draw.outs / 46);
      var callO = opt('call', myBet + toCall, Rc * eq * ctx.capPot(h.p[ctx.seat].total + toCall) - toCall + implied);
      // strong players refuse to be run over: vs a frequent bettor, defend hands with real equity (MDF thinking)
      if (bot.tier === 'advanced' && ctx.villain >= 0 && ctx.facingFrac <= 0.8 && eq >= 0.22) {
        var vb = ctx.street === 1 && h.preflopAggressor === ctx.villain ? ctx.world.stats.get(ctx.villain, 'cbet') : ctx.world.stats.get(ctx.villain, 'afq') + 0.25;
        if (vb > 0.7) callO.ev += (vb - 0.7) * 3 * ctx.bb * Math.min(1, ctx.potBB / 6);
      }
      out.push(callO);
      if (L.canRaise) {
        var cur = h.currentBet, rs = [Math.round(cur * 2.6 + (pot - cur) * 0.3)];
        if (bot.tier === 'advanced') rs.push(Math.round(cur * 3.4 + (pot - cur) * 0.4));
        var seenR = {};
        rs.forEach(function (to) {
          to = Math.max(L.minTo, to);
          if (to >= 0.6 * L.maxTo) to = L.maxTo;
          if (seenR[to]) return; seenR[to] = 1;
          out.push(raiseOpt(to));
        });
        if (!seenR[L.maxTo]) out.push(raiseOpt(L.maxTo));
      }
    }
    return out;

    function betOpt(b, f) {
      var to = myBet + b; // myBet is 0 when unbet
      var T = foldThresholds(f, false), r = feAndEq(T);
      var callers = 0;
      ctx.opps.forEach(function (o, k) { callers += T[k] < 0 ? 1 : 1 - Eq.massBelow(ctx.ranges[k], str, T[k], dead); });
      var callAmt = Math.min(b, maxOppTot);
      var potC = pot + b + callAmt * Math.max(1, callers);
      var Rb = (to >= L.maxTo || callAmt >= maxOppTot - 1) ? 1 : Rlater;
      var ev = r.fe * pot + (1 - r.fe) * (Rb * r.eqC * potC - b);
      return opt('raise', to, ev, { frac: f, jam: to >= L.maxTo, fe: r.fe, eqC: r.eqC });
    }
    function raiseOpt(to) {
      var add = to - myBet, extra = to - h.currentBet;
      var s = extra / Math.max(1, pot + toCall);
      var T = foldThresholds(s, true), r = feAndEq(T);
      var v = ctx.villain >= 0 ? ctx.villain : ctx.opps[0];
      var vTot = st.seats[v].stack + h.p[v].bet;
      var potC = pot + add + Math.max(0, Math.min(to, vTot) - h.p[v].bet);
      var Rr = to >= L.maxTo ? 1 : 0.95;
      var ev = r.fe * pot + (1 - r.fe) * (Rr * r.eqC * potC - add);
      return opt('raise', to, ev, { frac: s, jam: to >= L.maxTo, fe: r.fe, eqC: r.eqC });
    }
  }

  /* ------------------------------------------------------------------ personality + psyche biases */
  function applyStyle(bot, ctx, opts, mods) {
    var p = bot.p, sc = ctx.scale, eq = ctx.eq;
    var loose = p.loose + mods.loose, aggr = p.aggr + mods.aggr, sticky = p.sticky + mods.sticky;
    var bluff = p.bluff + mods.bluff, trap = p.trap, fear = p.fear + mods.fear, risk = mods.risk;
    var stackTot = ctx.stack + ctx.myBet;
    // how much personality may override the maths: beginners play their style, strong players mostly play the spot
    var styleScale = bot.tier === 'beginner' ? 1 : bot.tier === 'intermediate' ? 0.5 : 0.25;
    if (!ctx.pre && bot.tier !== 'beginner') sc = Math.min(sc, 1.6);
    opts.forEach(function (o) {
      var b = 0;
      if (ctx.pre) {
        if (!o.chart) {
          var voluntary = o.cls === 'call' || (o.cls === 'raise');
          if (voluntary) b += 0.8 * loose;
          if (o.cls === 'raise') b += 0.45 * aggr;
          if (o.cls === 'call') b -= 0.25 * aggr;
        }
        if (ctx.toCall > 0 && (ctx.villainAllIn || ctx.facingFrac > 1.2) && o.cls !== 'fold') b -= 0.6 * fear;
      } else {
        if (ctx.toCall > 0) {
          // stickiness needs something to stick with: any pair or draw (stations don't call off with air)
          var attach = (ctx.made >= 0.42 || (ctx.draw && ctx.draw.outs >= 4)) ? 1 : ctx.made >= 0.3 ? 0.4 : 0.12;
          if (o.cls === 'call') b += 0.6 * sticky * sc * attach + mods.chase * sc * ((ctx.draw && ctx.draw.outs >= 4) ? 1 : 0);
          if (o.cls === 'raise') b += 0.4 * aggr * sc;
          if (o.cls !== 'fold' && ctx.facingFrac >= 0.6) b -= 0.5 * fear * sc * Math.min(1.5, ctx.facingFrac);
        } else if (o.cls === 'raise') {
          b += 0.35 * aggr * sc;
          if (eq < 0.35) b += 0.6 * bluff * sc;
        }
        if (eq > 0.8) {
          if (o.cls === 'check' || o.cls === 'call') b += 0.6 * trap * sc;
          if (o.cls === 'raise') b -= 0.4 * trap * sc;
        }
        // traits
        if (o.cls === 'raise' && p.overbet) b += (o.frac >= 1 ? 0.35 : o.frac <= 0.4 ? -0.2 : 0) * p.overbet * sc;
        if (o.cls === 'raise' && ctx.toCall > 0 && p.checkRaise && iCheckedThisStreet(ctx)) b += 0.5 * p.checkRaise * sc;
        if (ctx.toCall > 0 && p.fitOrFold && ctx.made < 0.35 && !(ctx.draw && ctx.draw.outs >= 4)) {
          if (o.cls === 'call') b -= p.fitOrFold * sc;
          if (o.cls === 'raise') b -= 0.5 * p.fitOrFold * sc;
        }
      }
      // bullying short stacks / habitual folders
      if (o.cls === 'raise' && p.bullyShort && ctx.villain >= 0) {
        var vst = ctx.state.seats[ctx.villain].stack + ctx.h.p[ctx.villain].bet;
        var weakV = (vst < 12 * ctx.bb || mods.bully) && vst < (mods.bully ? 0.75 : 0.6) * stackTot ? 1 : 0;
        weakV += Math.max(0, ctx.world.stats.get(ctx.villain, 'foldVsBet') - 0.5) * 2;
        b += 0.4 * p.bullyShort * Math.min(1.5, weakV) * (ctx.pre ? 1 : sc);
      }
      // risk attitude (lock-up vs break-even chasing) on big commitments
      if (o.cls !== 'fold' && o.cls !== 'check') {
        var commit = (o.to - ctx.myBet) / Math.max(1, stackTot);
        if (commit >= 0.35) b -= risk * 1.2 * commit * sc;
        // skill-adjusted chip value: with an edge over the table, avoid marginal stack-offs (no coin flips)
        if (commit >= 0.3 && ctx.edgeAversion > 0) {
          var eqU = o.eqC !== undefined ? o.eqC : eq, fe = o.fe || 0;
          var commitBB = (o.to - ctx.myBet) / ctx.bb;
          b -= ctx.edgeAversion * commitBB * clamp(0.64 - eqU, 0, 0.5) * (1 - fe);
        }
      }
      o.bias += b * styleScale;
    });
  }

  var CONFIG = { exploit: true }; // experiment switches (sim/simulate.js noexploit=1)

  /* ------------------------------------------------------------------ exploit layer
     Strong players turn specific reads into specific adjustments. Each read compares an opponent's measured
     tendency with the population norm and is weighted by sample size and the bot's statsWeight. */
  function exploitLayer(bot, ctx, opts) {
    var w = bot.p.statsWeight * (bot.tier === 'advanced' ? 1 : bot.tier === 'intermediate' ? 0.3 : 0);
    if (w <= 0 || ctx.villain < 0) return;
    var st = ctx.world.stats, v = ctx.villain, n = st.sample(v);
    var conf = w * Math.min(1, n / 25);
    if (conf <= 0.05) return;
    var sc = Math.min(ctx.scale, 2), eq = ctx.eq;
    function dev(key) { return st.get(v, key) - P.Model.PRIOR[key]; }
    function add(cls, amt, pred) { opts.forEach(function (o) { if (o.cls === cls && (!pred || pred(o))) o.bias += amt * conf; }); }
    var notes = [];
    if (ctx.pre) {
      // folds too much to 3-bets: 3-bet them lighter.  Calls 3-bets / shoves a lot: 3-bet only for value
      var f3 = dev('foldTo3b');
      if (ctx.raiseNum === 1 && v === ctx.h.preflopAggressor && !ctx.villainAllIn) {
        if (f3 > 0.08 && ctx.q < 0.45) { add('raise', 4 * f3); notes.push('3-bets the over-folder'); }
        if (f3 < -0.1 && ctx.q > 0.12) add('raise', 3 * f3);
      }
      // calls shoves light: shove tighter; folds to shoves: shove wider
      var cj = dev('callJam');
      if (ctx.toCall >= 0 && ctx.effBB < 16) add('raise', -3 * cj * (eq < 0.6 ? 1 : 0), function (o) { return o.jam; });
      return;
    }
    var facing = ctx.toCall > 0, river = ctx.street === 3;
    if (facing) {
      // c-bets everything: float / raise them more on the flop
      if (ctx.street === 1 && v === ctx.h.preflopAggressor) {
        var cb = dev('cbet');
        if (cb > 0.1 && eq > 0.22) { add('call', 3 * cb * sc); if (eq < 0.4 && ctx.draw && ctx.draw.outs >= 4) add('raise', 2 * cb * sc); notes.push('floats the auto c-bettor'); }
      }
      // over-bluffs rivers: pick off with bluff-catchers; never bluffs: fold the bluff-catchers
      if (river) {
        var rb = dev('riverBluff');
        if (eq > 0.25 && eq < 0.7) { add('call', 5 * rb * sc); if (Math.abs(rb) > 0.08) notes.push(rb > 0 ? 'hero-calls the over-bluffer' : 'gives the nit credit'); }
      }
      // very aggressive opponent: call down lighter rather than folding to every barrel
      var af = dev('afq');
      if (af > 0.1 && eq > 0.3) add('call', 2 * af * sc);
    } else {
      // folds too often: bluff more (small sizes are enough); calling station: stop bluffing, value-bet thinner
      var fv = dev('foldVsBet');
      if (eq < 0.35) add('raise', 4 * fv * sc, function (o) { return o.frac <= 0.8; });
      if (eq > 0.55 && fv < -0.08) { add('raise', -3 * fv * sc, function (o) { return o.frac >= 0.5; }); notes.push('value-bets the station thin'); }
      if (fv > 0.1 && eq < 0.35) notes.push('bluffs the folder');
    }
    if (notes.length) ctx.notes.push(notes[0]);
  }

  function iCheckedThisStreet(ctx) {
    var acts = ctx.h.actions;
    for (var k = acts.length - 1; k >= 0; k--) {
      if (acts[k].type === 'deal') return false;
      if (acts[k].seat === ctx.seat && acts[k].type === 'check') return true;
    }
    return false;
  }

  /* ------------------------------------------------------------------ choice */
  function choose(bot, ctx, opts, lambda, rng) {
    // best option per class
    var classes = {}, k;
    opts.forEach(function (o) {
      o.u = o.ev / ctx.bb + o.bias;
      if (!classes[o.cls] || o.u > classes[o.cls].u) classes[o.cls] = o;
    });
    var keys = Object.keys(classes), mx = -1e9;
    keys.forEach(function (c) { if (classes[c].u > mx) mx = classes[c].u; });
    var w = {}, tot = 0;
    keys.forEach(function (c) { w[c] = Math.exp(lambda * (classes[c].u - mx)); tot += w[c]; });
    var sorted = keys.slice().sort(function (a, b) { return classes[b].u - classes[a].u; });
    var cls;
    // levelling: big spot, talks itself into the second-best line
    if (bot.p.leaks.leveling && sorted.length > 1 && ctx.potBB >= 12 && (ctx.toCall > 0 || ctx.street === 3) &&
        classes[sorted[0]].u - classes[sorted[1]].u < 0.12 * ctx.potBB + 1 && rng.chance(bot.p.leaks.leveling)) {
      cls = sorted[1]; ctx.notes.push('levels itself');
    } else {
      var u = rng.next() * tot;
      for (k = 0; k < keys.length; k++) { u -= w[keys[k]]; if (u <= 0) { cls = keys[k]; break; } }
      if (!cls) cls = keys[keys.length - 1];
    }
    // size within class
    var members = opts.filter(function (o) { return o.cls === cls; });
    if (members.length === 1) return { chosen: members[0], probs: normalize(w, tot), sorted: sorted, classes: classes };
    var mx2 = -1e9; members.forEach(function (o) { if (o.u > mx2) mx2 = o.u; });
    var ws = members.map(function (o) { return Math.exp(lambda * 1.3 * (o.u - mx2)); });
    var t2 = ws.reduce(function (a, b) { return a + b; }, 0), u2 = rng.next() * t2, pick = members[members.length - 1];
    for (k = 0; k < members.length; k++) { u2 -= ws[k]; if (u2 <= 0) { pick = members[k]; break; } }
    return { chosen: pick, probs: normalize(w, tot), sorted: sorted, classes: classes };
  }
  function normalize(w, tot) { var o = {}; for (var k in w) o[k] = w[k] / tot; return o; }

  /* How much a skilled bot should shy away from marginal all-ins: proportional to its perceived edge over
     the live opponents (judged from their observed VPIP/PFR gap and showdown tendencies). */
  function edgeAversion(bot, state, world) {
    var base = bot.p.edgeAversion || 0;
    if (base <= 0) return 0;
    var st = world.stats, weak = 0, n = 0;
    for (var i = 0; i < state.seats.length; i++) {
      if (i === bot.seat || state.seats[i].busted) continue;
      var v = st.get(i, 'vpip'), r = st.get(i, 'pfr'), wt = st.get(i, 'wtsd');
      weak += clamp((v - r - 0.08) * 2.2 + (wt - 0.3) * 1.5, 0, 1); n++;
    }
    var fishiness = n ? weak / n : 0;
    return base * (0.35 + 0.65 * fishiness) * (1 - 0.5 * bot.psyche.tilt);
  }

  /* ------------------------------------------------------------------ main */
  function decide(bot, state, world, rng) {
    var ctx = buildCtx(bot, state, world);
    var h = state.hand, TP = P.TourneyPsyche;
    // tournament: where we are in it, and the stack depth this bot *feels* it has (see ai/tourneyPsyche.js)
    var tour = state.tour && TP ? P.Tourney.situation(state, bot.seat) : null;
    ctx.tour = tour; ctx.effBBTrue = ctx.effBB;
    if (tour) ctx.effBB = TP.feltEffBB(bot, state, ctx.eff);
    var maxOther = 0;
    for (var i = 0; i < state.seats.length; i++) if (i !== bot.seat && !state.seats[i].busted) maxOther = Math.max(maxOther, state.seats[i].stack + (h.p[i] ? h.p[i].total : 0));
    var mods = P.Psyche.mods(bot, {
      stack: state.seats[bot.seat].stack + h.p[bot.seat].total, bb: state.bb, startOfDay: world.startStack || 1000,
      maxOtherStack: maxOther, villain: ctx.villain, handsToday: state.handNo, tour: !!tour
    });
    if (tour) TP.mods(bot, tour, mods, state.handNo);
    perceive(bot, ctx, mods, rng);
    ctx.edgeAversion = edgeAversion(bot, state, world);
    // in a tournament the value of an edge fades as stacks get shallow (less poker left to out-play anyone)
    if (tour) ctx.edgeAversion *= clamp((ctx.effBBTrue - 6) / 24, 0.1, 1);
    var opts = ctx.pre ? preflopOptions(bot, ctx, mods) : postflopOptions(bot, ctx, mods);
    if (tour) TP.adjustEV(bot, ctx, opts);
    // never fold when checking is free
    if (ctx.toCall === 0) opts = opts.filter(function (o) { return o.cls !== 'fold'; });
    applyStyle(bot, ctx, opts, mods);
    if (CONFIG.exploit) exploitLayer(bot, ctx, opts);
    var forced = P.Leaks.apply(bot, ctx, opts, rng);
    if (!forced && tour) forced = TP.leaks(bot, ctx, opts, rng);
    var lambda = bot.p.lambda * mods.lambdaMul;
    var res = choose(bot, ctx, opts, lambda, rng);
    var chosen = forced || res.chosen;
    chosen = P.Leaks.resize(bot, ctx, chosen, opts, rng);
    var action = toAction(chosen, ctx);
    // difficulty for timing: gap between best two classes (bb)
    var gap = res.sorted.length > 1 ? res.classes[res.sorted[0]].u - res.classes[res.sorted[1]].u : 5;
    var think = P.Timing ? P.Timing.think(bot, ctx, chosen, gap, mods, rng) : 1000;
    return {
      action: action, think: think,
      meta: { eq: ctx.eq, eqTrue: ctx.eqTrue, probs: res.probs, notes: ctx.notes, forced: !!forced, cls: chosen.cls, street: ctx.street, potBB: ctx.potBB,
        tilt: bot.psyche.tilt, opts: opts.map(function (o) { return { cls: o.cls, to: o.to, ev: Math.round(o.ev), bias: +o.bias.toFixed(2) }; }) }
    };
  }

  function toAction(o, ctx) {
    var L = ctx.L;
    if (o.cls === 'fold') return { type: 'fold' };
    if (o.cls === 'check') return { type: 'check' };
    if (o.cls === 'call') return { type: L.toCall > 0 ? 'call' : 'check' };
    var to = clamp(Math.round(o.to), L.minTo, L.maxTo);
    if (to > 0.92 * L.maxTo) to = L.maxTo;
    return { type: 'raise', to: to };
  }

  /* EV of every legal option with no personality, psychology or leaks (used by the Elite tier to measure how much
     an opponent's observed tendencies change the value of each action). statsWeight 0 = population priors only. */
  function optionEVs(bot, state, world, rng, statsWeight) {
    var proxy = Object.create(bot);
    proxy.tier = 'advanced';
    proxy.p = Object.create(bot.p);
    proxy.p.statsWeight = statsWeight; proxy.p.rangeSkill = 1; proxy.p.eqNoise = 0; proxy.p.leaks = {}; proxy.p.overvalue = 0; proxy.p.misread = 0;
    var ctx = buildCtx(proxy, state, world);
    ctx.effBBTrue = ctx.effBB; ctx.tour = null;
    var mods = { loose: 0, aggr: 0, sticky: 0, bluff: 0, fear: 0, lambdaMul: 1, noiseMul: 0, risk: 0, chase: 0, posMul: 1, focus: -1, shove: 0 };
    perceive(proxy, ctx, mods, rng);
    ctx.edgeAversion = 0;
    var opts = ctx.pre ? preflopOptions(proxy, ctx, mods) : postflopOptions(proxy, ctx, mods);
    return { ctx: ctx, opts: opts };
  }

  P.Brain = { CONFIG: CONFIG, decide: decide, buildCtx: buildCtx, optionEVs: optionEVs };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
