/* Emotional / cognitive state machine for each bot.
   Evidence base:
   - Tendler, "The Mental Game of Poker": injustice (bad beat), hate-losing, entitlement, revenge, mistake, desperation tilt.
   - Smith, Levere & Kurtzman 2009 (Mgmt Sci): after big losses players loosen ~2x as often as after big wins; play worse.
   - Eil & Lien 2014 (GEB): recent losses -> more pots entered ("getting even"), recent wins -> tighter ("staying ahead").
     Recency dominates earlier session results.
   - Thaler & Johnson 1990: house-money effect (prior gains -> risk seeking) and break-even effect (prior losses ->
     gambles that offer a chance to get even). In poker this shows up mostly in recreational players.
   - Palomaki et al. 2013: higher loss sensitivity -> more severe tilt; experienced players tilt less per episode. */
(function (P) {
  'use strict';
  var clamp = P.clamp;

  function fresh() {
    return {
      tilt: 0, tiltType: '', focus: -1, grudges: {}, fear: 0, confidence: 0,
      hands: 0, winStreak: 0, lossStreak: 0, missedDraws: 0, regret: 0,
      bigLossRecent: 0, bigWinRecent: 0, raisedBy: {}, recent: [], events: [],
      tiltEpisodes: 0, peakTilt: 0, inTilt: false,
      mood: { loose: 0, aggr: 0, bluff: 0 }, gear: null, rs: 12345
    };
  }

  /* Humans aren't constant: a mean-reverting mood swing every hand, plus occasional deliberate or
     unconscious "gear changes" (tightening up, opening up, getting frisky) that last a stretch of hands. */
  var GEARS = [
    { name: 'tightens up', loose: -0.55, aggr: -0.1, bluff: -0.3 },
    { name: 'opens up', loose: 0.5, aggr: 0.3, bluff: 0.2 },
    { name: 'gets frisky', loose: 0.2, aggr: 0.6, bluff: 0.55 },
    { name: 'goes into a shell', loose: -0.35, aggr: -0.45, bluff: -0.45 },
    { name: 'starts gambling', loose: 0.7, aggr: 0.2, bluff: 0.3 }
  ];
  function driftMood(bot, handNo) {
    var ps = bot.psyche, p = bot.p;
    if (!ps.mood) ps.mood = { loose: 0, aggr: 0, bluff: 0 };
    var rng = new P.RNG(ps.rs || 777), v = p.volatility || 0;
    ['loose', 'aggr', 'bluff'].forEach(function (k) { ps.mood[k] = 0.55 * ps.mood[k] + v * 0.85 * rng.gauss(); });
    if (ps.gear) { if (--ps.gear.left <= 0) { logEvent(bot, handNo, 'shifted back to normal'); ps.gear = null; } }
    else if (rng.chance(p.gearShift || 0)) {
      var gsel = GEARS[rng.int(GEARS.length)], scale = 0.6 + 0.8 * rng.next();
      ps.gear = { name: gsel.name, loose: gsel.loose * scale, aggr: gsel.aggr * scale, bluff: gsel.bluff * scale, left: 8 + rng.int(23) };
      logEvent(bot, handNo, gsel.name);
    }
    ps.rs = rng.s;
  }

  function addTilt(bot, amount, type, focusSeat, handNo, text) {
    var ps = bot.psyche;
    var inc = amount * (1 - bot.p.tiltRes);
    ps.tilt = clamp(ps.tilt + inc, 0, 1);
    if (inc > 0.05) ps.tiltType = type;
    if (focusSeat !== undefined && focusSeat >= 0) {
      ps.grudges[focusSeat] = clamp((ps.grudges[focusSeat] || 0) + inc * 1.2, 0, 1);
    }
    if (ps.tilt > ps.peakTilt) ps.peakTilt = ps.tilt;
    if (!ps.inTilt && ps.tilt >= 0.45) { ps.inTilt = true; ps.tiltEpisodes++; logEvent(bot, handNo, 'went on tilt (' + type + ')'); }
    if (text) logEvent(bot, handNo, text);
  }
  function logEvent(bot, handNo, text) {
    var ev = bot.psyche.events;
    ev.push({ hand: handNo, text: text });
    if (ev.length > 40) ev.shift();
  }

  /* info: { net, startStack, bb, allinEq, lostShowdown, wonShowdown, winners:[seat], myMadeStrength,
             opponentPreflopPct:{seat:pct}, foldedWouldWin, potSize, hadDrawMissed, raisedBy:[seat], handNo, wentAllIn } */
  function afterHand(bot, info) {
    var ps = bot.psyche, bb = info.bb, netBB = info.net / bb;
    ps.hands++;
    driftMood(bot, info.handNo);
    // decay first (state lives across hands)
    ps.tilt *= bot.p.tiltDecay;
    if (ps.inTilt && ps.tilt < 0.25) { ps.inTilt = false; logEvent(bot, info.handNo, 'calmed down'); }
    ps.regret *= 0.75; ps.bigLossRecent *= 0.72; ps.bigWinRecent *= 0.8; ps.fear *= 0.9; ps.confidence *= 0.95;
    for (var g in ps.grudges) { ps.grudges[g] *= 0.965; if (ps.grudges[g] < 0.03) delete ps.grudges[g]; }
    ps.recent.push(netBB); if (ps.recent.length > 8) ps.recent.shift();

    var big = netBB <= -12 || info.net <= -0.4 * info.startStack;
    if (info.net > 0) {
      ps.winStreak++; ps.lossStreak = 0;
      ps.tilt *= netBB > 8 ? 0.6 : 0.8;
      if (netBB >= 12) { ps.bigWinRecent = 1; ps.confidence = clamp(ps.confidence + 0.3, -1, 1); }
    } else if (info.net < 0) {
      ps.lossStreak++; ps.winStreak = 0;
    }
    var winner = info.winners && info.winners.length ? info.winners[0] : -1;
    if (big) {
      ps.bigLossRecent = 1;
      ps.confidence = clamp(ps.confidence - 0.3, -1, 1);
      if (info.wentAllIn && info.allinEq >= 0.68 && info.lostShowdown) {
        addTilt(bot, 0.55, 'injustice', winner, info.handNo, 'bad beat: was ' + Math.round(info.allinEq * 100) + '% to win and lost');
      } else if (info.lostShowdown && info.myMadeStrength >= 0.9) {
        addTilt(bot, 0.3, 'cooler', winner, info.handNo, 'lost a cooler with a very strong hand');
      } else {
        addTilt(bot, 0.2, 'hate-losing', winner, info.handNo);
      }
      if (info.lostShowdown && winner >= 0 && info.opponentPreflopPct && info.opponentPreflopPct[winner] > 0.55) {
        addTilt(bot, 0.25, 'entitlement', winner, info.handNo, 'lost a big pot to a hand that should have folded preflop');
      }
      if (bot.p.fear > 0.8) ps.fear = clamp(ps.fear + 0.6, 0, 2); // scared money
    } else if (netBB <= -5 && info.lostShowdown) {
      addTilt(bot, 0.06, 'running bad', winner, info.handNo);
    }
    // running bad: lost in most recent hands that it played
    var losses = 0;
    for (var i = 0; i < ps.recent.length; i++) if (ps.recent[i] <= -3) losses++;
    if (losses >= 4) addTilt(bot, 0.08, 'running bad');
    // revenge: being raised/3bet by the same opponent repeatedly
    (info.raisedBy || []).forEach(function (s) {
      ps.raisedBy[s] = (ps.raisedBy[s] || 0) + 1;
      if (ps.raisedBy[s] >= 3) { addTilt(bot, 0.12, 'revenge', s, info.handNo, 'is fed up with being raised by seat ' + s); ps.raisedBy[s] = 1; }
    });
    for (var rs in ps.raisedBy) { ps.raisedBy[rs] *= 0.93; }
    // regret: folded a hand that would have won (results-oriented thinking)
    if (info.foldedWouldWin && info.potSize >= 10 * bb) {
      var rg = bot.tier === 'beginner' ? 0.7 : bot.tier === 'intermediate' ? 0.25 : 0;
      ps.regret = clamp(ps.regret + rg, 0, 1.2);
      if (rg > 0) addTilt(bot, 0.08 * rg, 'mistake', -1, info.handNo, rg > 0.5 ? 'folded the winner, and swears not to fold next time' : '');
    }
    if (info.hadDrawMissed) ps.missedDraws++; else if (info.net > 0) ps.missedDraws = 0;
    if (ps.tilt < 0.05) ps.tiltType = '';
    ps.focus = -1; var gmax = 0.15;
    for (var s2 in ps.grudges) if (ps.grudges[s2] > gmax) { gmax = ps.grudges[s2]; ps.focus = +s2; }
  }

  /* Translate current state into decision modifiers. ctx: {stack, bb, startOfDay, maxOtherStack, villain, handsToday} */
  function mods(bot, ctx) {
    var p = bot.p, ps = bot.psyche, t = ps.tilt;
    var m = { loose: 0, aggr: 0, sticky: 0, bluff: 0, fear: ps.fear * 0.8, lambdaMul: 1, noiseMul: 1, risk: 0, chase: 0, posMul: 1, focus: ps.focus };
    var frame = (ctx.stack - ctx.startOfDay) / ctx.startOfDay; // -1 .. +4
    if (ctx.tour) frame *= 0.5; // tournament chips aren't money: being "up" or "down" matters less
    // this hand's mood and any current gear
    var md = ps.mood || { loose: 0, aggr: 0, bluff: 0 }, gr = ps.gear || { loose: 0, aggr: 0, bluff: 0 };
    m.loose += md.loose + gr.loose; m.aggr += md.aggr + gr.aggr; m.bluff += md.bluff + gr.bluff;
    // --- session frame
    if (frame > 0.3) {
      if (p.houseMoney > 0) { m.loose += 0.35 * Math.min(1, frame); m.aggr += 0.2 * Math.min(1, frame); m.risk -= 0.2; }
      else if (p.houseMoney < 0) {
        var lock = p.leaks.lockUp !== undefined ? p.leaks.lockUp : 0.6;
        m.loose -= 0.35 * lock * Math.min(1, frame); m.risk += 0.6 * lock;
      }
    } else if (frame < -0.3) {
      var down = Math.min(1, -frame);
      if (p.fear > 0.8) { m.fear += 0.7 * down; m.loose -= 0.2 * down; } // scared money
      else { m.loose += 0.12 * p.lossAversion * down; m.aggr += 0.1 * p.lossAversion * down; m.risk -= 0.25 * p.lossAversion * down; }
    }
    // --- recency (Eil & Lien)
    m.loose += 0.5 * ps.bigLossRecent - 0.3 * ps.bigWinRecent;
    // --- tilt
    if (t > 0) {
      m.loose += 1.0 * t;
      m.aggr += p.passiveTilt ? -0.1 * t : 0.9 * t;
      m.sticky += (p.passiveTilt ? 1.0 : 0.6) * t;
      m.bluff += (p.passiveTilt ? 0.15 : 1.0) * t;
      m.fear -= 0.5 * t;
      m.lambdaMul *= 1 - 0.5 * t;
      m.noiseMul *= 1 + 0.7 * t;
      m.risk -= 0.4 * t;
    }
    // --- hot hand / gambler's fallacy / regret
    if (ps.winStreak >= 3) { m.loose += 0.25; m.aggr += 0.15; }
    if (ps.missedDraws >= 2) m.chase += 0.12 * Math.min(3, ps.missedDraws - 1);
    m.sticky += 0.8 * ps.regret;
    m.aggr += 0.2 * ps.confidence;
    // --- stack size effects
    var sBB = ctx.stack / ctx.bb;
    if (sBB < 10 && !ctx.tour) { // (tournaments: replaced by pressureResponse in tourneyPsyche.js)
      if (p.fear > 0.8) m.loose -= 0.4; // freezes
      else if (p.aggr > 0 || p.tier !== 'beginner') { m.aggr += 0.15; m.loose += 0.08; }
    }
    if (ctx.maxOtherStack > 0 && ctx.stack >= 1.6 * ctx.maxOtherStack && p.tier !== 'beginner') { m.aggr += 0.25; m.loose += 0.15; }
    // --- fatigue (late in a long session)
    var hands = ctx.handsToday || 0;
    if (hands > 120) {
      var f = Math.min(1.5, (hands - 120) / 100) * p.fatigueRate;
      m.noiseMul *= 1 + 0.2 * f; m.lambdaMul *= 1 - 0.08 * f; m.posMul *= 1 - 0.1 * f;
    }
    // --- grudge against the current villain
    if (ctx.villain >= 0 && ps.grudges[ctx.villain]) {
      var g = ps.grudges[ctx.villain];
      m.bluff += 0.9 * g; m.sticky += 0.7 * g; m.aggr += 0.5 * g; m.fear -= 0.3 * g;
    }
    m.lambdaMul = Math.max(0.3, m.lambdaMul);
    return m;
  }

  function moodWord(bot) {
    var ps = bot.psyche;
    if (ps.tilt >= 0.6) return 'steaming';
    if (ps.tilt >= 0.35) return 'frustrated';
    if (ps.fear >= 0.6) return 'nervous';
    if (ps.winStreak >= 3 || ps.confidence > 0.4) return 'confident';
    if (ps.regret > 0.5) return 'second-guessing';
    return 'calm';
  }

  P.Psyche = { GEARS: GEARS, driftMood: driftMood, fresh: fresh, afterHand: afterHand, mods: mods, addTilt: addTilt, logEvent: logEvent, moodWord: moodWord };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));

/* ==================================================================== Reading an opponent's psychology (Elite only)
   research/v3/psyche.md. The code above *plays* emotions for the lower tiers; this part *reads* them in an opponent, from
   public information only (actions, sizes, showdowns, stacks, public elapsed time). Two small online logistic regressions
   per opponent, each an extended Kalman filter over
       logit P(outcome) = logit(reference rate) + sum_j x_j d_j,   d_j ~ N(0, s0_j^2)
   Every d_j starts at 0, so nothing happens until THIS opponent has shown the pattern; q (variance added per hand) and
   decay let old evidence fade; adjust() only returns a read whose |mean| >= gate x sd, capped.
     B  a river bet / raise shown down was a bluff (made-hand percentile < bluffMade). Reference: the share that makes a
        bluff-catcher indifferent, b / (1 + 2b). base = bluffs less / more than that, raise = the same for raises only,
        size = its big bets are more / less honest than its small ones, fast / slow = bet timing against its own pace
     E  enters the pot at its first preflop decision. base (never part of the advice), loss = shift in the hands after it
        lost a big pot (1 for the first 3 hands, 0.6 up to 10), win = the same after a big win
     R  the same river read learned as a deviation from what people in general do (CFG.pop) instead of from balance
   On about 620k hands of real players these reads (bar timing, never tested) predicted the player's next action better than its
   plain average; postflop tilt, revenge, shown-bluff and stuck / ahead effects did not, so they are not here. */
(function (P) {
  'use strict';
  var clamp = P.clamp;
  var CFG = {
    q: 2e-5, decay: 0.9995, gate: 1, capB: 1.2, capE: 0.6, bigLoss: 0.5, bluffMade: 0.45,
    /* share of bluffs among people's called river bets by size (< .4, .4-.7, .7-1, 1-1.6, > 1.6 pot; mean of the 25/50NL and 600/1000NL
       groups, HandHQ 2009), and for river raises one number that also counts weak pairs as bluffs (the strict count is 4-15%) */
    pop: [0.175, 0.23, 0.23, 0.235, 0.185], popRaise: 0.16, popC: 0.7, tMin: 12, tFast: -0.9, tSlow: 0.9,
    B: { x: ['base', 'raise', 'size', 'fast', 'slow'], s0: [0.5, 0.5, 0.4, 0.6, 0.6] },
    E: { x: ['base', 'loss', 'win'], s0: [0.8, 0.35, 0.25] }
  };
  function logit(p) { return Math.log(p / (1 - p)); }
  function r6(x) { return Math.round(x * 1e6) / 1e6; }
  function filt(S) { var n = S.x.length, V = [], m = [], i, j; for (i = 0; i < n; i++) { m.push(0); for (j = 0; j < n; j++) V.push(i === j ? S.s0[i] * S.s0[i] : 0); } return { m: m, V: V, n: 0 }; }
  function fresh() { return { v: 3, h: 0, sl: 999, sw: 999, B: filt(CFG.B), R: filt(CFG.B), E: filt(CFG.E), tm: {} }; }
  function get(pr) { if (!pr.psy || pr.psy.v !== 3) pr.psy = fresh(); return pr.psy; }
  function upd(f, x, y, e) { // one observation y (0 / 1), features x, reference rate e
    var n = x.length, z = logit(e), i, j, g = [], s = 0;
    for (i = 0; i < n; i++) z += x[i] * f.m[i];
    var p = clamp(1 / (1 + Math.exp(-z)), 0.02, 0.98), I = p * (1 - p);
    for (i = 0; i < n; i++) { var t = 0; for (j = 0; j < n; j++) t += f.V[i * n + j] * x[j]; g.push(t); s += x[i] * t; }
    var k = 1 / (s + 1 / I), r = (y - p) / I;
    for (i = 0; i < n; i++) f.m[i] = r6(f.m[i] + k * g[i] * r);
    for (i = 0; i < n; i++) for (j = 0; j < n; j++) f.V[i * n + j] = r6(f.V[i * n + j] - k * g[i] * g[j]);
    f.n++;
  }
  function fade(f, S) { var n = S.x.length; for (var i = 0; i < n; i++) { f.m[i] = r6(f.m[i] * CFG.decay); var v = f.V[i * n + i], v0 = S.s0[i] * S.s0[i]; f.V[i * n + i] = r6(Math.min(Math.max(v, v0), v + CFG.q)); } }
  /* a river bet's think time against this player's own postflop bets: -1 fast, 1 slow, 0 normal / unknown */
  function pace(psy, ms) {
    var B = psy.tm.b;
    if (!(ms >= 0) || !B || B[0] < CFG.tMin) return 0;
    var z = (Math.log(ms + 1) - B[1]) / Math.sqrt(Math.max(0.02, B[2]));
    return z < CFG.tFast ? -1 : z > CFG.tSlow ? 1 : 0;
  }
  function learnPace(psy, ms) {
    if (!(ms >= 0)) return;
    var B = psy.tm.b || (psy.tm.b = [0, 0, 0.3]), l = Math.log(ms + 1), w = Math.max(0.03, 1 / (B[0] + 1)), d = l - B[1];
    if (!B[0]) { B[0] = 1; B[1] = r6(l); return; }
    B[1] = r6(B[1] + w * d); B[2] = r6((1 - w) * (B[2] + w * d * d)); B[0]++;
  }
  function isAct(a) { return a.seat >= 0 && a.type !== 'sb' && a.type !== 'bb' && a.type !== 'ante' && a.type !== 'return' && a.type !== 'deal'; }
  function sizeOf(a) { var cur = a.to - (a.add || 0) + (a.facing || 0); return clamp((a.to - cur) / Math.max(1, (a.pot || 0) + (a.facing || 0)), 0.05, 5); }
  function after(n) { return n <= 3 ? 1 : n <= 10 ? 0.6 : 0; }
  function betX(psy, a, ms) { var p = pace(psy, ms); return [1, a.facing > 0 ? 1 : 0, clamp(Math.log(sizeOf(a) / 0.6) / 0.6, -1.5, 1.5), p < 0 ? 1 : 0, p > 0 ? 1 : 0]; }
  function indiff(a) { var b = sizeOf(a); return clamp(b / (1 + 2 * b), 0.08, 0.45); }
  function people(a) { var b = sizeOf(a); return a.facing > 0 ? CFG.popRaise : CFG.pop[b < 0.4 ? 0 : b < 0.7 ? 1 : b < 1 ? 2 : b < 1.6 ? 3 : 4]; }
  /* end of hand, one opponent. shown = its combo index if it showed its cards, else -1; strs(board) = Equity.comboStrengths */
  function endHand(psy, h, seat, shown, strs) {
    var k, a, nr = 0, seen = false, last = null, lastMs, hu = 0;
    fade(psy.B, CFG.B); fade(psy.R, CFG.B); fade(psy.E, CFG.E);
    for (k = 0; k < h.p.length; k++) if (h.p[k].inHand) hu++;
    for (k = 0; k < h.actions.length; k++) {
      a = h.actions[k];
      if (!isAct(a)) continue;
      var ag = a.type === 'bet' || a.type === 'raise';
      if (a.seat === seat) {
        if (a.street === 0 && !seen) {
          seen = true;
          if (a.type !== 'check') upd(psy.E, [1, after(psy.sl), after(psy.sw)], a.type === 'fold' ? 0 : 1, hu === 2 ? (nr ? 0.6 : 0.85) : nr === 0 ? 0.28 : nr === 1 ? 0.22 : 0.1);
        }
        if (a.street > 0 && ag) { if (a.street === 3) { last = a; lastMs = h.el ? h.el[k] : undefined; } else learnPace(psy, h.el ? h.el[k] : undefined); }
      } else if (ag && a.street === 3) last = null; // someone raised after its bet: not the last river aggressor
      if (ag && a.street === 0) nr++;
    }
    if (last && shown >= 0 && h.board.length === 5) {
      var bl = strs(h.board).made[shown] < CFG.bluffMade ? 1 : 0, bx = betX(psy, last, lastMs);
      upd(psy.B, bx, bl, indiff(last)); upd(psy.R, bx, bl, people(last));
    }
    if (last) learnPace(psy, lastMs);
    psy.h++; if (psy.sl < 999) psy.sl++; if (psy.sw < 999) psy.sw++;
    var net = h.result && h.result.net ? h.result.net[seat] || 0 : 0, st0 = Math.max(1, h.startStacks[seat]);
    if (net <= -CFG.bigLoss * st0) psy.sl = 1; else if (net >= CFG.bigLoss * st0) psy.sw = 1;
  }
  function read(f, S, x, from, on, cap, why) { // sum of the active reads and the share of prior variance removed
    var n = x.length, s = 0, c = 0, w = 0;
    for (var i = from; i < n; i++) {
      if (!x[i] || (on && on.indexOf(S.x[i]) < 0)) continue;
      var sd = Math.sqrt(Math.max(1e-6, f.V[i * n + i])), m = f.m[i];
      if (Math.abs(m) < CFG.gate * sd) continue;
      s += x[i] * m; w += Math.abs(x[i] * m); c += Math.abs(x[i] * m) * clamp(1 - sd * sd / (S.s0[i] * S.s0[i]), 0, 1); why.push(S.x[i] + ' ' + (x[i] * m > 0 ? '+' : '') + (x[i] * m).toFixed(2));
    }
    return { d: clamp(s, -cap, cap), c: w > 0 ? c / w : 0, why: why };
  }
  /* log-odds that this river bet / raise is a bluff, relative to a balanced one; {d, c (confidence 0..1), why}.
     pop: start from people's average instead of from balance */
  function riverBluff(psy, a, ms, on, pop) {
    if (pop) {
      var o = read(psy.R, CFG.B, betX(psy, a, ms), 0, on, 9, []), d0 = logit(people(a)) - logit(indiff(a)), t = Math.abs(d0) + Math.abs(o.d);
      o.why.unshift('people ' + (d0 > 0 ? '+' : '') + d0.toFixed(2));
      return { d: clamp(d0 + o.d, -CFG.capB, CFG.capB), c: t > 0 ? (Math.abs(d0) * CFG.popC + Math.abs(o.d) * o.c) / t : 0, why: o.why };
    }
    return read(psy.B, CFG.B, betX(psy, a, ms), 0, on, CFG.capB, []);
  }
  /* log-odds shift of its entering a pot in the current hand (its general looseness is NOT included) */
  function entry(psy, on) { return read(psy.E, CFG.E, [1, after(psy.sl), after(psy.sw)], 1, on, CFG.capE, []); }
  P.PsyRead = { CFG: CFG, fresh: fresh, get: get, endHand: endHand, riverBluff: riverBluff, entry: entry, upd: upd };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
