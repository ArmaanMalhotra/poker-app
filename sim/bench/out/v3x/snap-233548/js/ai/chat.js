/* Light table talk, triggered by events. Beginners chat more; advanced bots rarely say anything. */
(function (P) {
  'use strict';
  var LINES = {
    badBeat: ['unreal', 'every single time', 'how is that possible', 'nice river...', 'of course', 'rigged lol', 'wow. just wow'],
    bigWin: ['ship it', 'thank you', 'nice hand', ':)', 'needed that', 'lets gooo'],
    bigWinBeginner: ['I knew it!!', 'woohoo', 'is that good? haha', 'I had a feeling', 'yesss'],
    tilt: ['whatever', 'I\'m not folding anymore', 'unbelievable', 'this table...', 'sure, again'],
    bust: ['gg', 'gg all', 'well, that\'s me done', 'gl everyone', 'that\'s poker I guess'],
    niceHand: ['nh', 'nice hand', 'wp', 'gj'],
    bluffShown: ['had to try', 'lol', 'it was a good story'],
    folded: ['would have hit that...', 'ugh I folded a full house', 'knew I should have called'],
    // elite: sparse, dry, occasionally needling (never mid-hand)
    eliteWin: ['nh', 'ty', 'gg', 'thanks'], eliteNeedle: ['interesting', 'you always have it there, huh', 'noted', 'brave', 'sure'],
    eliteBust: ['gg', 'gg wp', 'well played'], eliteBad: ['nice river', 'that\'s poker', 'sure']
  };
  var RATE = { beginner: 0.55, intermediate: 0.25, advanced: 0.08, elite: 0.07 };

  function say(bot, kind, rng) {
    if (bot.tier === 'elite' && !(bot.p.talk > 0)) return null; // the Ghost says nothing, ever
    var rate = RATE[bot.tier] || 0.2;
    if (bot.arch === 'gambler' || bot.arch === 'wannabe') rate *= 1.4;
    if (bot.arch === 'scared' || bot.arch === 'nitreg') rate *= 0.6;
    rate *= bot.p.talk || 1;
    if (kind === 'bust') rate = Math.max(rate, 0.6);
    if (!rng.chance(rate)) return null;
    if (kind === 'bigWin' && bot.tier === 'beginner' && rng.chance(0.5)) kind = 'bigWinBeginner';
    if (bot.tier === 'elite') {
      if (kind === 'tilt' || kind === 'folded' || kind === 'bluffShown') return null; // elite players don't do this
      kind = kind === 'bigWin' ? (bot.arch === 'showman' || bot.arch === 'predator') && rng.chance(0.5) ? 'eliteNeedle' : 'eliteWin'
        : kind === 'bust' ? 'eliteBust' : kind === 'badBeat' ? 'eliteBad' : kind === 'niceHand' ? 'eliteWin' : kind;
    }
    var l = LINES[kind];
    return l ? rng.pick(l) : null;
  }

  P.Chat = { say: say };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
