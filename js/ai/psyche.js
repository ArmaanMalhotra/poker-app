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
   research/v3/psyche.md. The code above *plays* emotions for the lower tiers; this part *reads* them in an opponent,
   from public information only (actions, sizes, showdowns, stacks and the public elapsed time of each action).
   Three small online logistic regressions per opponent, each an extended Kalman filter over
       logit P(outcome) = logit(reference rate) + base + sum_j x_j d_j
   with prior d_j ~ N(m0_j, s0_j^2), d_j = how much that player's play moves when condition j holds. Means start at 0
   (or at the small effect measured on real players), so nothing happens until this opponent has shown the pattern;
   process noise q per hand lets old evidence fade.
     F  folds facing a postflop bet    loss (<= lossN own hands after losing a big pot), stuck (session down), shown (the
                                       bettor showed down a bluff <= shownN hands ago), hot (the bettor has bet more than
                                       usual lately), fast / slow (its own check earlier this street was a snap / a tank)
     G  bets when it could check       loss, stuck, hot
     C  a shown-down bet was a bluff   size (+1 big, -1 small), fast, slow, loss
   'base' (the player's general tendency) is estimated only so that it cannot leak into the d_j; it is NOT part of the
   advice: general tendencies belong to the ordinary exploit layer.
   adjust(psy, spot) -> { fold, bet, bluff: log-odds shifts, conf: {fold, bet, bluff} in 0..1, why: [...] } */
(function (P) {
  'use strict';
  var clamp = P.clamp;
  var CFG = {
    lossN: 10, bigLoss: 0.5, shownN: 20, stuck: 1.5, hotWin: 10, decay: 0.998, q: 0.0004, gate: 1,
    F: { x: ['base', 'loss', 'stuck', 'shown', 'hot', 'fast', 'slow'], m0: [0, 0, 0, 0, 0, 0, 0], s0: [0.8, 0.45, 0.35, 0.5, 0.35, 0.6, 0.5] },
    G: { x: ['base', 'loss', 'stuck', 'hot'], m0: [0, 0, 0, 0], s0: [0.8, 0.45, 0.35, 0.35] },
    C: { x: ['base', 'size', 'fast', 'slow', 'loss'], m0: [0, 0, 0, 0, 0], s0: [0.8, 0.7, 0.7, 0.7, 0.45] },
    cap: 1.2, big: 0.72, bluffMade: 0.45, tMin: 12, tFast: -0.9, tSlow: 0.9, tInstant: 400
  };
  // reference rates: fold by street and size bucket, bet when checked to / first in by street (online pools, coarse on purpose)
  var FOLD = { 1: [0.38, 0.47, 0.54, 0.62, 0.66], 2: [0.36, 0.47, 0.55, 0.62, 0.66], 3: [0.42, 0.52, 0.58, 0.66, 0.70] }, BET = { 1: 0.42, 2: 0.38, 3: 0.35 }, BLUFF = { 1: 0.42, 2: 0.36, 3: 0.3 };
  function bucket(x) { return x < 0.4 ? 0 : x < 0.7 ? 1 : x < 1.0 ? 2 : x < 1.6 ? 3 : 4; }
  function logit(p) { return Math.log(p / (1 - p)); }
  function r5(x) { return Math.round(x * 1e5) / 1e5; }
  function filt(S) { var n = S.x.length, V = [], i, j; for (i = 0; i < n; i++) for (j = 0; j < n; j++) V.push(i === j ? S.s0[i] * S.s0[i] : 0); return { m: S.m0.slice(), V: V, n: 0 }; }
  function fresh() { return { v: 1, h: 0, sl: 999, tl: 0, F: filt(CFG.F), G: filt(CFG.G), C: filt(CFG.C), ag: {}, tm: {} }; }
  function get(pr) { if (!pr.psy || pr.psy.v !== 1) pr.psy = fresh(); return pr.psy; }
  /* one observation y (0 / 1) with features x and reference rate e */
  function upd(f, x, y, e) {
    var n = x.length, z = logit(e), i, j, g = [], s = 0;
    for (i = 0; i < n; i++) z += x[i] * f.m[i];
    var p = clamp(1 / (1 + Math.exp(-z)), 0.03, 0.97), I = p * (1 - p);
    for (i = 0; i < n; i++) { var t = 0; for (j = 0; j < n; j++) t += f.V[i * n + j] * x[j]; g.push(t); s += x[i] * t; }
    var k = 1 / (s + 1 / I), r = (y - p) / I;
    for (i = 0; i < n; i++) f.m[i] = r5(f.m[i] + k * g[i] * r);
    for (i = 0; i < n; i++) for (j = 0; j < n; j++) f.V[i * n + j] = r5(f.V[i * n + j] - k * g[i] * g[j]);
    f.n++;
  }
  function fade(f, S) { // forget: means drift back to the prior, variances back up (never above the prior)
    var n = S.x.length;
    for (var i = 0; i < n; i++) {
      f.m[i] = r5(S.m0[i] + (f.m[i] - S.m0[i]) * CFG.decay);
      var v = f.V[i * n + i], v0 = S.s0[i] * S.s0[i]; f.V[i * n + i] = r5(Math.min(Math.max(v, v0), v + CFG.q));
    }
  }
  /* own-baseline timing: log elapsed time per class (check, bet / raise), -1 snap, 1 tank, 0 normal, null unknown */
  function pace(psy, cls, ms) {
    if (!(ms >= 0)) return null;
    var B = psy.tm[cls], l = Math.log(ms + 1);
    if (!B || B[0] < CFG.tMin) return null;
    var z = (l - B[1]) / Math.sqrt(Math.max(0.02, B[2]));
    return z < CFG.tFast ? -1 : z > CFG.tSlow ? 1 : 0;
  }
  function learnPace(psy, cls, ms) {
    if (!(ms >= 0)) return;
    var B = psy.tm[cls] || (psy.tm[cls] = [0, 0, 0.3]), l = Math.log(ms + 1), w = Math.max(0.03, 1 / (B[0] + 1)), d = l - B[1];
    if (!B[0]) { B[0] = 1; B[1] = r5(l); return; }
    B[1] = r5(B[1] + w * d); B[2] = r5((1 - w) * (B[2] + w * d * d)); B[0]++;
  }
  function isAct(a) { return a.seat >= 0 && a.type !== 'sb' && a.type !== 'bb' && a.type !== 'ante' && a.type !== 'return' && a.type !== 'deal'; }
  function sizeOf(a) { var cur = a.to - (a.add || 0) + (a.facing || 0); return (a.to - cur) / Math.max(1, (a.pot || 0) + (a.facing || 0)); }
  /* the bettor's recent aggression against its own long run, -1..1. T = table-level store {seat: [short, long, n]} */
  function heat(T, s) { var A = T && T.ag && T.ag[s]; return A && A[2] >= 30 ? clamp((A[0] - A[1]) / 0.15, -1, 1) : 0; }
  function shownRecently(T, s, handNo) { var b = T && T.bl && T.bl[s]; return b !== undefined && handNo - b <= CFG.shownN && handNo > b ? 1 : 0; }
  function state(psy) { return { loss: psy.sl <= CFG.lossN ? 1 : 0, stuck: psy.tl >= CFG.stuck ? 1 : 0 }; }
  function fx(S, o) { return S.x.map(function (k) { return k === 'base' ? 1 : o[k] || 0; }); }
  /* its last check on this street before action index idx: snap / tank? */
  function lastCheckPace(psy, h, seat, idx) {
    for (var k = idx - 1; k >= 0; k--) { var a = h.actions[k]; if (a.type === 'deal') return null; if (a.seat === seat && a.type === 'check') return h.el ? pace(psy, 'k' + a.street, h.el[k]) : null; }
    return null;
  }
  /* end of hand. T: table-level reads shared by all opponents (this observer's own store), updated once per hand by table() after
     every opponent's endHand. strs(board) = comboStrengths; shown = combo index or -1 */
  function endHand(psy, h, seat, handNo, T, shown, strs) {
    var S = state(psy), k, a, last = -1, nb = 0, st = 0, board = [], n = 0;
    fade(psy.F, CFG.F); fade(psy.G, CFG.G); fade(psy.C, CFG.C);
    var live = 0; for (k = 0; k < h.p.length; k++) if (h.p[k].inHand) live++;
    for (k = 0; k < h.actions.length; k++) {
      a = h.actions[k];
      if (a.type === 'deal') { st = a.street; nb = 0; last = -1; board = a.board || board; continue; }
      if (!isAct(a)) continue;
      if (a.type === 'fold') live--;
      var ag = a.type === 'bet' || a.type === 'raise';
      if (a.seat === seat) {
        n++;
        var ms = h.el ? h.el[k] : undefined, cls = (ag ? 'b' : a.type === 'check' ? 'k' : a.type === 'call' ? 'c' : 'f') + a.street;
        if (st > 0) {
          if (nb === 1 && last >= 0 && last !== seat) {
            var pc = lastCheckPace(psy, h, seat, k), pot0 = Math.max(1, (a.pot || 0) - (a.facing || 0)), e = FOLD[st][bucket((a.facing || 0) / pot0)];
            if (live + (a.type === 'fold' ? 1 : 0) > 2) e = clamp(e + 0.15, 0, 0.9);
            upd(psy.F, fx(CFG.F, { loss: S.loss, stuck: S.stuck, shown: shownRecently(T, last, handNo), hot: heat(T, last), fast: pc === -1 ? 1 : 0, slow: pc === 1 ? 1 : 0 }), a.type === 'fold' ? 1 : 0, e);
          } else if (nb === 0) upd(psy.G, fx(CFG.G, { loss: S.loss, stuck: S.stuck, hot: 0 }), ag ? 1 : 0, BET[st]);
          if (ag && shown >= 0 && strs && board.length >= 3) {
            var q = strs(board), sv = st === 3 ? q.made[shown] : q.str[shown], pb = pace(psy, cls, ms), z = sizeOf(a);
            upd(psy.C, fx(CFG.C, { size: z >= CFG.big ? 1 : -1, fast: pb === -1 ? 1 : 0, slow: pb === 1 ? 1 : 0, loss: S.loss }), sv < CFG.bluffMade ? 1 : 0, BLUFF[st]);
          }
        }
        learnPace(psy, cls, ms);
      }
      if (ag) { last = a.seat; nb++; }
    }
    psy.h++;
    var net = h.result && h.result.net ? h.result.net[seat] || 0 : 0, st0 = Math.max(1, h.startStacks[seat]);
    if (psy.sl < 999) psy.sl++;
    if (net <= -CFG.bigLoss * st0) psy.sl = 1;
    psy.tl = r5(clamp(psy.tl * 0.99 - net / st0, 0, 5)); // session pressure: losses in stacks, wins pay it back
  }
  /* table-level reads: every seat's recent and long-run aggression, and who showed down a river bluff */
  function table(T, h, handNo, shownList, comboOf, strs) {
    T.ag = T.ag || {}; T.bl = T.bl || {};
    var cn = {}, k, a, river = {};
    for (k = 0; k < h.actions.length; k++) { a = h.actions[k]; if (!isAct(a)) continue; var c = cn[a.seat] || (cn[a.seat] = [0, 0]); c[1]++; if (a.type === 'bet' || a.type === 'raise') { c[0]++; if (a.street === 3) river[a.seat] = 1; } }
    for (var s in cn) { var x = cn[s][0] / cn[s][1], A = T.ag[s] || (T.ag[s] = [x, x, 0]); A[2]++; A[0] = r5(A[0] + (x - A[0]) * 2 / (CFG.hotWin + 1)); A[1] = r5(A[1] + (x - A[1]) / Math.min(A[2] + 4, 200)); }
    if (h.board && h.board.length === 5) (shownList || []).forEach(function (s2) { if (river[s2] && strs(h.board).made[comboOf(s2)] < CFG.bluffMade) T.bl[s2] = handNo; });
  }
  /* advice for one linear predictor: sum of the active d_j whose |mean| >= gate x sd; conf = share of prior variance removed */
  function read(f, S, o, why, tag, on) {
    var x = fx(S, o), n = x.length, s = 0, c = 0, w = 0;
    for (var i = 1; i < n; i++) {
      if (!x[i] || (on && on.indexOf(S.x[i]) < 0)) continue;
      var sd = Math.sqrt(Math.max(1e-6, f.V[i * n + i])), m = f.m[i];
      if (Math.abs(m) < CFG.gate * sd) continue;
      var d = x[i] * m, cf = clamp(1 - sd * sd / (S.s0[i] * S.s0[i]), 0, 1);
      s += d; c += Math.abs(d) * cf; w += Math.abs(d); why.push(tag + ':' + S.x[i] + ' ' + (d > 0 ? '+' : '') + d.toFixed(2));
    }
    return { d: clamp(s, -CFG.cap, CFG.cap), c: w > 0 ? c / w : 0 };
  }
  /* spot: { h, seat (the opponent), me (the bettor it would face), handNo, T, idx (its bet / raise to interpret, or -1), on (signal names, null = all) } */
  function adjust(psy, spot) {
    var S = state(psy), h = spot.h, why = [], pc = lastCheckPace(psy, h, spot.seat, h.actions.length);
    var o = { loss: S.loss, stuck: S.stuck, shown: shownRecently(spot.T, spot.me, spot.handNo), hot: heat(spot.T, spot.me), fast: pc === -1 ? 1 : 0, slow: pc === 1 ? 1 : 0 };
    var F = read(psy.F, CFG.F, o, why, 'fold', spot.on), G = read(psy.G, CFG.G, { loss: S.loss, stuck: S.stuck }, why, 'bet', spot.on), C = { d: 0, c: 0 };
    if (spot.idx >= 0) {
      var a = h.actions[spot.idx], pb = h.el ? pace(psy, 'b' + a.street, h.el[spot.idx]) : null;
      C = read(psy.C, CFG.C, { size: sizeOf(a) >= CFG.big ? 1 : -1, fast: pb === -1 ? 1 : 0, slow: pb === 1 ? 1 : 0, loss: S.loss }, why, 'bluff', spot.on);
    }
    return { fold: F.d, bet: G.d, bluff: C.d, conf: { fold: F.c, bet: G.c, bluff: C.c }, why: why };
  }
  P.PsyRead = { CFG: CFG, fresh: fresh, get: get, endHand: endHand, table: table, adjust: adjust, state: state, heat: heat, pace: pace, upd: upd };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
