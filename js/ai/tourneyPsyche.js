/* How each personality adapts to the tournament format (see TOURNAMENT_PLAN.md, "Psychology").
   Only used when the table is a tournament; day-mode play never touches this file.

   Three per-bot dials, sampled from the archetype (mean, sd) like every other trait:
   - clockSense        0..1  how quickly it notices the blinds rising. Low = still plays level 6 like level 1
                             (limps, min-raises, folds and blinds out) because it *feels* deeper than it is.
   - winDrive          0..1  plays for 1st ($4,000), or just to get the buy-in back (2nd place, $1,000).
   - pressureResponse -1..1  what a dwindling stack does to it: negative freezes up, positive panics into shoving.
   On top of those: stage gears (early / middle / late / heads-up), chip-leader swagger, blind-up jolts,
   a knockout high, "second life" after doubling up, tilt with a deadline, and a felt bubble factor. */
(function (P) {
  'use strict';
  var clamp = P.clamp;
  var CONFIG = { psyche: true }; // false = tournament structure only, no adapted psychology (A/B testing in sim/tourney_sim.js)

  var TIER_DIALS = {
    beginner: { clockSense: [0.2, 0.1], winDrive: [0.5, 0.2], pressureResponse: [0, 0.45] },
    intermediate: { clockSense: [0.65, 0.1], winDrive: [0.55, 0.15], pressureResponse: [0, 0.25] },
    advanced: { clockSense: [0.97, 0.02], winDrive: [0.85, 0.07], pressureResponse: [0, 0.08] },
    elite: { clockSense: [1.0, 0], winDrive: [0.9, 0.04], pressureResponse: [0, 0.02] }
  };
  /* archetype overrides (means; the tier sd is kept) */
  var ARCH_DIALS = {
    station: { winDrive: 0.75, pressureResponse: 0.2 },
    fish: { winDrive: 0.45, pressureResponse: -0.2 },
    scared: { winDrive: 0.1, pressureResponse: -0.8, clockSense: 0.25 },
    gambler: { winDrive: 0.95, pressureResponse: 0.8 },
    wannabe: { winDrive: 0.7, pressureResponse: 0.3, clockSense: 0.4 },
    reveler: { winDrive: 0.85, pressureResponse: 0.5 },
    showoff: { winDrive: 0.9, pressureResponse: 0.4 },
    calculator: { winDrive: 0.2, pressureResponse: -0.3, clockSense: 0.45 },
    tag: { winDrive: 0.55 }, lag: { winDrive: 0.8, pressureResponse: 0.2 }, nitreg: { winDrive: 0.2, pressureResponse: -0.3 },
    thinker: { winDrive: 0.6 }, tilter: { winDrive: 0.6, pressureResponse: 0.3 }, grinder: { winDrive: 0.3, clockSense: 0.75 },
    trapper: { winDrive: 0.5 }, bully: { winDrive: 0.85, pressureResponse: 0.3 },
    wizard: { winDrive: 0.85 }, shark: { winDrive: 0.9 }, pressure: { winDrive: 0.95 }, chameleon: { winDrive: 0.85 }, iceman: { winDrive: 0.8 },
    machine: { winDrive: 0.9 }, predator: { winDrive: 0.92 }, pressurer: { winDrive: 0.97 }, ghost: { winDrive: 0.88 }, showman: { winDrive: 0.92 }
  };

  /* dials are created lazily the first time a bot plays a tournament hand (own RNG stream, so day-mode
     bots and old saves are unaffected) */
  function ensure(bot) {
    if (bot.t) return bot.t;
    var rng = new P.RNG(((bot.psyche.rs || 99) ^ 0x7f4a7c15) >>> 0);
    var T = TIER_DIALS[bot.tier] || TIER_DIALS.intermediate, A = ARCH_DIALS[bot.arch] || {};
    function samp(k) { return (A[k] !== undefined ? A[k] : T[k][0]) + T[k][1] * rng.gauss(); }
    bot.t = { clockSense: clamp(samp('clockSense'), 0, 1), winDrive: clamp(samp('winDrive'), 0, 1), pressureResponse: clamp(samp('pressureResponse'), -1, 1) };
    bot.psyche.tour = { ko: 0, second: 0, joltLevel: 1 };
    return bot.t;
  }

  /* the big blind as the bot *feels* it: low clock sense lags a few levels behind the real one */
  function feltBB(bot, state) {
    var d = ensure(bot), t = state.tour, idx = P.Engine.levelIndex(state, Math.max(1, state.handNo));
    var lag = (1 - d.clockSense) * 2.5, j = idx - lag;
    if (j <= 0) return Math.min(state.bb, t.levels[0][1]);
    var lo = Math.floor(j), fr = j - lo;
    return t.levels[lo][1] * (1 - fr) + t.levels[Math.min(idx, lo + 1)][1] * fr;
  }
  /* effective stack (bb) the bot plays by: antes make every stack effectively shorter (more dead money to
     win), but only players who notice them adjust; low clock sense feels deeper than it really is */
  function feltEffBB(bot, state, effChips) {
    if (!CONFIG.psyche) return effChips / state.bb;
    var d = ensure(bot), anteF = state.ante > 0 ? Math.pow(1.5 / (1.5 + state.ante / state.bb), 0.7) : 1;
    var aware = 1 - (1 - anteF) * d.clockSense;
    return effChips / feltBB(bot, state) * aware;
  }

  /* bubble factor the bot acts on (1 = chips are worth face value). Advanced: the real ICM number.
     Intermediates over-respect it; beginners don't calculate, they just dread busting (unless they're
     here to win, in which case they ignore it altogether). Heads-up it's 1 for everyone. */
  function feltBF(bot, ctx, trueBF) {
    var d = ensure(bot), s = ctx.tour;
    if (s.nLeft <= 2) return 1;
    if (bot.tier === 'advanced' || bot.tier === 'elite') return trueBF;
    if (bot.tier === 'intermediate') return 1 + (trueBF - 1) * 1.3 + (1 - d.winDrive) * (s.bubble ? 0.12 : 0.04);
    return 1 + (1 - d.winDrive) * (s.bubble ? 0.5 : 0.2);
  }
  /* turn chip EV into "tournament EV" for big commitments: losing hurts BF times more than winning helps */
  function adjustEV(bot, ctx, opts) {
    if (!CONFIG.psyche && bot.tier !== 'advanced' && bot.tier !== 'elite') return;
    var st = ctx.state, stackTot = ctx.stack + ctx.myBet, cache = {};
    opts.forEach(function (o) {
      if (o.cls !== 'call' && o.cls !== 'raise') return;
      var cost = o.to - ctx.myBet;
      if (!(o.jam || cost >= 0.3 * stackTot)) return;
      var vs = ctx.villain;
      if (vs < 0) { var big = -1; ctx.opps.forEach(function (x) { var c = P.Tourney.stackOf(st, x); if (c > big) { big = c; vs = x; } }); }
      if (cache[vs] === undefined) cache[vs] = feltBF(bot, ctx, P.Tourney.bubbleFactor(st, ctx.seat, vs));
      var bf = cache[vs];
      if (bf <= 1.001) return;
      var eqC = o.eqC !== undefined ? o.eqC : ctx.eq, fe = o.fe || 0;
      o.ev -= (bf - 1) * (1 - fe) * (1 - eqC) * cost;
    });
    ctx.feltBF = cache[ctx.villain];
  }

  /* add tournament psychology to the psyche modifiers (m from P.Psyche.mods) */
  function mods(bot, s, m, handNo) {
    if (!CONFIG.psyche) return m;
    var d = ensure(bot), ps = bot.psyche, pt = ps.tour, beginner = bot.tier === 'beginner';
    m.shove = m.shove || 0;
    // --- stage gears
    if (s.stage === 'early') {
      if (beginner) m.loose += (d.winDrive - 0.5) * 0.4;           // "it's early, chips are cheap" vs "long way to go, be careful"
    } else if (s.stage === 'middle') {
      m.loose += 0.15 * d.clockSense; m.aggr += 0.22 * d.clockSense; // antes in: the stealing war (for those who notice)
    } else if (s.stage === 'late' && s.bubble) {                  // on the bubble (3 left with 2 paid; paid+1 generally)
      var mb = Math.max(0, 0.5 - d.winDrive) * 2;                   // "just get my money back" (2nd place)
      m.loose -= 0.45 * mb; m.risk += 0.5 * mb; m.fear += 0.3 * mb;
    } else if (s.stage === 'hu') {
      m.loose += 0.15 + 0.3 * d.winDrive; m.aggr += 0.35 * d.winDrive; m.risk -= 0.3; m.fear *= 0.5; // 2nd is locked: play for 1st
    }
    // --- chip-leader swagger (and bullying the medium stacks)
    if (s.leader && s.nLeft >= 3 && s.M > 0 && P.Tourney && s.myChips >= 1.3 * s.bigOther) {
      m.aggr += 0.3 * (0.4 + 0.6 * d.winDrive); m.loose += 0.12; m.bully = 1;
    }
    // --- the level clock: as M falls, pressure response decides freeze vs panic (strong clock sense = maths, not nerves)
    var nerves = 1 - 0.75 * d.clockSense, pr = d.pressureResponse;
    if (s.M < 6 && s.nLeft > 2) {
      var k = (6 - Math.max(0, s.M)) / 6 * nerves;
      if (pr > 0) { m.aggr += 0.6 * pr * k; m.loose += 0.45 * pr * k; m.shove += pr * k; }
      else { m.loose += 0.6 * pr * k; m.fear -= 0.5 * pr * k; }
    }
    // --- blind-up jolt: the nervous ones react all at once ("I have to do something")
    if (s.level > 1 && s.handsIntoLevel < 2 && d.clockSense < 0.5 && pr > 0.3) {
      m.aggr += 0.4 * pr; m.loose += 0.3 * pr; m.shove += 0.5 * pr;
      if (pt.joltLevel !== s.level) { pt.joltLevel = s.level; P.Psyche.logEvent(bot, handNo, 'panics as the blinds go up'); }
    }
    // --- knockout high / second life
    if (pt.ko > 0.05) { m.loose += 0.3 * pt.ko; m.aggr += 0.25 * pt.ko; }
    if (pt.second > 0) { if (beginner) m.loose -= 0.35; else m.aggr += 0.1; }
    // --- tilt with a deadline: a tilted short stack shoves instead of calling down
    var t = ps.tilt;
    if (t > 0.25 && s.M < 10) { m.aggr += 0.5 * t; m.sticky -= 0.4 * t; m.shove += 0.6 * t; }
    return m;
  }

  /* after each tournament hand. info: Psyche.afterHand info + {nLeftBefore, bustedOthers:[seat], tiltBefore} */
  function afterHand(bot, info) {
    ensure(bot);
    var ps = bot.psyche, pt = ps.tour;
    pt.ko *= 0.7; if (pt.second > 0) pt.second--;
    if (info.net > 0 && info.bustedOthers.length && info.winners.indexOf(bot.seat) >= 0) {
      pt.ko = 1; ps.confidence = clamp(ps.confidence + 0.25, -1, 1);
      P.Psyche.logEvent(bot, info.handNo, 'knocked someone out and feels invincible');
    }
    if (info.startStack < 8 * info.bb && info.net >= 0.8 * info.startStack) {
      pt.second = 6;
      P.Psyche.logEvent(bot, info.handNo, bot.tier === 'beginner' ? 'doubled up and plays it safe ("second life")' : 'doubled up and keeps pushing');
    }
    // bad beats with only three left sting more: the pay jump is right there
    var dt = ps.tilt - info.tiltBefore;
    if (info.nLeftBefore <= 3 && dt > 0.05) ps.tilt = clamp(ps.tilt + 0.5 * dt, 0, 1);
  }

  /* tournament-only mistakes. Returns a forced option or null (may also nudge biases). */
  function leaks(bot, ctx, opts, rng) {
    if (!CONFIG.psyche) return null;
    var d = ensure(bot), s = ctx.tour;
    if (!ctx.pre) return null;
    var callOpt = null, small = null, jam = null;
    opts.forEach(function (o) {
      if (o.cls === 'call') callOpt = o;
      if (o.cls === 'raise' && o.jam) jam = o;
      if (o.cls === 'raise' && !o.jam && (!small || o.to < small.to)) small = o;
    });
    var tBB = ctx.effBBTrue;
    if (bot.tier === 'beginner') {
      // limping with a short stack instead of shoving or folding
      if (ctx.raiseNum === 0 && !ctx.isBB && callOpt && tBB < 10 && ctx.q < 0.5 && rng.chance((1 - d.clockSense) * 0.45)) {
        ctx.notes.push('limps with a short stack'); return callOpt;
      }
      // "it's a tournament, you have to gamble": any ace / any pair calls a shove
      if (callOpt && ctx.villainAllIn && s.nLeft >= 3 && (P.Cards.CLASS_PAIR[ctx.cls] || P.Cards.CLASS_HI[ctx.cls] === 12)) callOpt.bias += 1.0 * d.winDrive;
    } else if (bot.tier === 'intermediate') {
      // opening small with 8-13bb instead of shoving (doesn't feel how short it is)
      if (ctx.raiseNum === 0 && small && jam && tBB >= 8 && tBB <= 13 && rng.chance((1 - d.clockSense) * 0.6)) {
        small.bias += 1.2; ctx.notes.push('opens small when it should shove');
      }
    }
    return null;
  }

  function describe(bot) {
    var d = ensure(bot), out = [];
    out.push(d.winDrive > 0.7 ? 'played to win' : d.winDrive < 0.35 ? 'played to get its money back' : 'balanced survival and winning');
    if (d.clockSense < 0.35) out.push('barely noticed the blinds going up');
    if (d.pressureResponse > 0.4) out.push('panicked into shoving when short');
    else if (d.pressureResponse < -0.4) out.push('froze up when short');
    return out.join(', ');
  }

  P.TourneyPsyche = { CONFIG: CONFIG, TIER_DIALS: TIER_DIALS, ARCH_DIALS: ARCH_DIALS, ensure: ensure, feltBB: feltBB, feltEffBB: feltEffBB, feltBF: feltBF,
    adjustEV: adjustEV, mods: mods, afterHand: afterHand, leaks: leaks, describe: describe };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
