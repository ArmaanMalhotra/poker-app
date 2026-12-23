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
