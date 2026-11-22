/* Library of human mistakes. Each leak checks whether its spot is present and, with the bot's personal
   probability, either nudges option values (bias, in bb) or forces a specific (human) action.
   Beginner leaks are blunt; intermediate leaks are the subtler errors decent regulars make. */
(function (P) {
  'use strict';
  var C = P.Cards;

  function find(opts, cls, pred) {
    for (var i = 0; i < opts.length; i++) if (opts[i].cls === cls && (!pred || pred(opts[i]))) return opts[i];
    return null;
  }
  function bias(opts, cls, amt, pred) {
    for (var i = 0; i < opts.length; i++) if (opts[i].cls === cls && (!pred || pred(opts[i]))) opts[i].bias += amt;
  }
  function smallestRaise(opts) {
    var best = null;
    for (var i = 0; i < opts.length; i++) if (opts[i].cls === 'raise' && (!best || opts[i].to < best.to)) best = opts[i];
    return best;
  }
  function closestRaise(opts, frac) {
    var best = null, bd = 1e9;
    for (var i = 0; i < opts.length; i++) if (opts[i].cls === 'raise') {
      var d = Math.abs((opts[i].frac || 0) - frac);
      if (d < bd) { bd = d; best = opts[i]; }
    }
    return best;
  }

  /* returns forced option or null; may mutate biases. ctx fields documented in brain.js */
  function apply(bot, ctx, opts, rng) {
    var L = bot.p.leaks, notes = ctx.notes, forced = null, sc = ctx.scale;
    function fire(name, mult) { var p = (L[name] || 0) * (mult === undefined ? 1 : mult); return p > 0 && rng.chance(p); }
    var callOpt = find(opts, 'call'), checkOpt = find(opts, 'check'), foldOpt = find(opts, 'fold');
    var hi = C.CLASS_HI[ctx.cls], lo = C.CLASS_LO[ctx.cls], pair = C.CLASS_PAIR[ctx.cls], suited = C.CLASS_SUITED[ctx.cls];

    if (bot.tier === 'beginner') {
      if (ctx.pre) {
        // open-limping / over-limping
        if (ctx.raiseNum === 0 && !ctx.isBB && callOpt) {
          var looks = P.Ranges.beginnerLooks(ctx.cls);
          if (ctx.looksQ < ctx.enterTarget * 1.15 && ctx.q > 0.035 && fire('openLimp')) { forced = callOpt; notes.push('limps'); }
          else if (ctx.q <= 0.035 && fire('slowplay', 0.35)) { forced = callOpt; notes.push('limp-traps a monster'); }
        }
        // limp then call a raise
        if (!forced && ctx.raiseNum === 1 && ctx.iLimped && callOpt && ctx.toCall <= 6 * ctx.bb && ctx.q < 0.7 && fire('limpCall')) { forced = callOpt; notes.push('limp-calls'); }
        // calling shoves with "any ace, any pair, two big cards"
        if (!forced && callOpt && (ctx.villainAllIn || ctx.toCall >= 0.45 * (ctx.stack + ctx.myBet))) {
          var shiny = pair || hi === 12 || (hi >= 10 && lo >= 9) || (suited && hi >= 11);
          if (shiny && fire('callJamWide')) { forced = callOpt; notes.push('can\'t fold "a hand like that" to a shove'); }
        }
        // generic: beginners call raises with hands that "look good"
        if (!forced && ctx.raiseNum >= 1 && callOpt && P.Ranges.beginnerLooks(ctx.cls) > 0.5) bias(opts, 'call', 0.5 * (bot.p.loose + 0.5));
      } else {
        var d = ctx.draw || {}, facing = ctx.toCall > 0;
        // slowplaying monsters
        if (ctx.eq >= 0.86 && fire('slowplay')) {
          if (!facing && checkOpt) { forced = checkOpt; notes.push('slowplays'); }
          else if (facing && callOpt && ctx.street < 3) { forced = callOpt; notes.push('just calls with a monster'); }
        }
        // scared of the overcard
        if (!forced && ctx.overcardScare && fire('scaredOvercard')) {
          if (facing && foldOpt) { forced = foldOpt; notes.push('scared by the overcard'); }
          else if (!facing && checkOpt) { forced = checkOpt; notes.push('scared by the overcard'); }
        }
        if (!forced && facing && callOpt) {
          if ((d.flushDraw || d.oesd) && ctx.street < 3 && fire('chaseDraw')) { forced = callOpt; notes.push('chases the draw'); }
          else if (d.gutshot && ctx.street < 3 && fire('chaseDraw', 0.5)) { forced = callOpt; notes.push('chases a gutshot'); }
          else if ((ctx.topPair || ctx.overpair) && fire('topPairStackoff')) { forced = callOpt; notes.push('"I have top pair!"'); }
          else if (ctx.street === 3 && ctx.made >= 0.45 && fire('heroCall')) { forced = callOpt; notes.push('hero calls'); }
        }
        // donk betting "to see where I'm at"
        if (!forced && !facing && ctx.street <= 2 && !ctx.isPFA && ctx.pfaInHand && ctx.pfaActsAfter &&
            ((ctx.made > 0.4 && ctx.made < 0.8) || d.flushDraw || d.oesd) && fire('donk')) {
          var o = closestRaise(opts, 0.4);
          if (o) { forced = o; notes.push('donk-bets to see where it\'s at'); }
        }
        // hopeless river bluffs (into several players or a calling station)
        if (!forced && !facing && ctx.street === 3 && ctx.eq < 0.2 && (ctx.nOpp >= 2 || ctx.vsStation) && fire('hopelessBluff')) {
          var hb = closestRaise(opts, 0.8);
          if (hb) { forced = hb; notes.push('bluffs a hopeless spot'); }
        }
        // fancy-play syndrome
        if (!forced && facing && ctx.street < 3 && ctx.eq < 0.35 && fire('fancy')) {
          var fr = smallestRaise(opts);
          if (fr && rng.chance(0.45)) { forced = fr; notes.push('fancy raise'); }
          else if (callOpt) { forced = callOpt; notes.push('floats'); }
        }
        // "I missed": beginners give up on hands with no pair and no draw (stations much less so)
        if (facing && ctx.made < 0.33 && !(d.flushDraw || d.oesd || d.gutshot) && !ctx.overpair) {
          bias(opts, 'call', -Math.max(0, 1.6 - bot.p.sticky) * sc);
          bias(opts, 'raise', -0.5 * Math.max(0, 1.2 - bot.p.bluff) * sc);
        }
        // sunk cost: "I've put so much in already"
        if (facing && L.sunkCost) bias(opts, 'call', L.sunkCost * ctx.investedFrac * 2.2 * sc);
      }
    } else if (bot.tier === 'intermediate') {
      if (ctx.pre) {
        if (ctx.raiseNum >= 2 && ctx.iOpened && L.overfold3b) { bias(opts, 'call', -1.1 * L.overfold3b); bias(opts, 'raise', -0.9 * L.overfold3b); }
        if (ctx.raiseNum === 1 && L.capped3b) {
          bias(opts, 'raise', -1.0 * L.capped3b, function () { return ctx.q > 0.05; });
          if (ctx.q < 0.025) bias(opts, 'call', 0.6 * L.capped3b);
        }
      } else {
        var s = ctx.facingFrac;
        if (ctx.toCall > 0 && L.overfoldSmall) {
          if (ctx.street < 3 && s <= 0.55) bias(opts, 'call', -0.9 * L.overfoldSmall * sc);
          if (ctx.street === 3 && s >= 0.7) bias(opts, 'call', -1.0 * L.overfoldSmall * sc);
        }
        if (ctx.toCall === 0 && ctx.street === 3 && ctx.eq < 0.3 && L.riverOverbluff) bias(opts, 'raise', 1.6 * L.riverOverbluff * sc);
        if (ctx.toCall === 0 && ctx.street === 1 && ctx.isPFA && L.autoCbet) bias(opts, 'raise', 1.3 * L.autoCbet * sc, function (o) { return o.frac <= 0.55; });
        // image over-adjustment
        if (L.imageOver) {
          if (ctx.toCall > 0 && ctx.villainShowedBluff) { bias(opts, 'call', 1.6 * L.imageOver * sc); notes.push('remembers that bluff'); }
          if (ctx.iWasCaughtBluffing) {
            if (ctx.toCall === 0 && ctx.eq > 0.5 && ctx.eq < 0.78) bias(opts, 'raise', 0.8 * L.imageOver * sc);
            if (ctx.eq < 0.35) bias(opts, 'raise', -1.0 * L.imageOver * sc);
          }
        }
      }
    }
    return forced;
  }

  /* bet sizing tells / beginner sizing habits, applied after an action class is chosen */
  function resize(bot, ctx, chosen, opts, rng) {
    if (chosen.cls !== 'raise' || chosen.forcedSize) return chosen;
    var p = bot.p, raises = opts.filter(function (o) { return o.cls === 'raise'; });
    if (!raises.length) return chosen;
    if (bot.tier === 'beginner') {
      if (!chosen.jam && p.leaks.minRaise && ctx.pre && ctx.raiseNum >= 0 && rng.chance(p.leaks.minRaise)) {
        var mr = raises.reduce(function (a, b) { return a.to < b.to ? a : b; });
        return mr;
      }
      if (rng.chance(p.sizeTell)) {
        raises.sort(function (a, b) { return a.to - b.to; });
        var strong = ctx.eq >= 0.78, weak = ctx.eq <= 0.5;
        var nonJam = raises.filter(function (o) { return !o.jam || o.frac <= 1.6; });
        if (!nonJam.length) nonJam = raises;
        if (p.reverseTell) { // "bet small to get paid" with monsters, medium-sized stabs otherwise
          if (strong) return raises[0];
          if (weak) return nonJam[Math.min(nonJam.length - 1, 1)];
        } else {
          if (strong) return raises[raises.length - 1 - (raises.length > 2 && rng.chance(0.5) ? 1 : 0)];
          if (weak) return raises[0];
        }
      }
    } else if (bot.tier === 'intermediate' && !ctx.pre && rng.chance(p.sizeTell)) {
      raises.sort(function (a, b) { return a.to - b.to; });
      if (ctx.eq >= 0.8 && raises.length > 1) return raises[Math.min(raises.length - 1, raises.indexOf(chosen) + 1)];
      if (ctx.eq <= 0.35 && raises.length > 1) return raises[Math.max(0, raises.indexOf(chosen) - 1)];
    }
    return chosen;
  }

  P.Leaks = { apply: apply, resize: resize };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
