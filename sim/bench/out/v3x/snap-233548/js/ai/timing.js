/* Human-like thinking time (ms). Log-normal around a median that grows with decision difficulty and pot size,
   plus occasional human noise (distraction, double-checking). Weak players leak timing tells (fast check-folds,
   snap-calls with draws, long tanks before shoving the nuts); strong players keep timing flat and sometimes
   reverse it on purpose. */
(function (P) {
  'use strict';
  var BASE = { beginner: 2300, intermediate: 2600, advanced: 2800 };
  var MIN_MS = 850, MAX_MS = 16000;

  function think(bot, ctx, chosen, gapBB, mods, rng) {
    var p = bot.p, tell = p.timingTell, med = BASE[bot.tier] || 2500;
    var difficulty = 1 - Math.min(1, Math.abs(gapBB) / (1 + 0.12 * ctx.potBB));
    med *= 0.6 + 1.3 * difficulty;
    if (ctx.pre && chosen.cls === 'fold' && ctx.toCall <= ctx.bb) med *= 0.65; // routine preflop folds are quicker
    if (ctx.potBB > 20) med *= 1.3;                                           // big pots get more thought
    if (ctx.street >= 1 && ctx.toCall > 0) med *= 1.1;
    var eq = ctx.eq;
    if (tell > 0) {
      if (chosen.cls === 'call' && ctx.draw && (ctx.draw.flushDraw || ctx.draw.oesd)) med *= 1 - 0.5 * tell; // snap-call with draws
      if ((chosen.cls === 'check' || chosen.cls === 'fold') && eq < 0.3 && rng.chance(0.35 * tell)) return 700 + rng.int(700); // "pre-clicked"
      var strong = eq > 0.8, bigBet = chosen.cls === 'raise' && (chosen.jam || chosen.frac >= 0.9);
      if (p.reverseTell) strong = !strong;
      if (strong && bigBet) med *= 1 + 1.3 * tell;        // Hollywood tank before shoving the goods
      if (!strong && bigBet) med *= 1 - 0.35 * tell;      // fast bluffs
      if (chosen.cls === 'call' && ctx.street === 3 && eq > 0.4 && eq < 0.65) med *= 1 + 0.8 * tell; // agonised river call
    }
    if (bot.tier === 'advanced' && rng.chance(0.1)) med *= rng.chance(0.5) ? 0.6 : 1.8; // deliberate noise
    med *= 1 - 0.4 * bot.psyche.tilt; // tilted players act fast
    var ms = rng.lognormal(med, 0.5);
    // human noise: distracted / re-checking cards
    if (rng.chance(bot.tier === 'beginner' ? 0.07 : 0.04)) ms += 2000 + rng.int(4500);
    return Math.round(Math.max(MIN_MS + rng.int(400), Math.min(ms, MAX_MS)));
  }

  P.Timing = { think: think, MIN_MS: MIN_MS, MAX_MS: MAX_MS };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
