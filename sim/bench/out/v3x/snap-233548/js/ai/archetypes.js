/* Personality archetypes. Each bot samples its parameters from these distributions every day ([mean, sd]),
   so two "Calling Stations" on different days are recognisably the same type but never identical.

   Parameter glossary
   - lambda        softmax sharpness over EV (per bb). Low = sloppy, high = precise.
   - eqNoise       sd of the error in the bot's own equity estimate.
   - rangeSkill    0 = level-0 (thinks opponents hold random cards), 1 = full Bayesian hand reading.
   - statsWeight   how much it exploits opponents' observed tendencies (0..1).
   - chartWeight   how much it leans on correct preflop charts (theory knowledge).
   - posAware      position awareness 0..1.
   - trials        Monte Carlo samples (calculation depth).
   - loose/aggr/sticky/bluff/trap/fear   style biases in bb (added to EVs before the softmax).
   - sizeTell      correlation of bet size with hand strength (beginners leak this); reverseTell flips it.
   - tiltRes       resistance to tilt (0..1); tiltDecay per hand; passiveTilt = tilts by calling, not raising.
   - houseMoney    +1 loosens when winning (Thaler-Johnson), -1 locks up wins (Eil-Lien).
   - lossAversion  prospect-theory lambda; drives desperation / break-even chasing when down.
   - leaks         probabilities that specific human mistakes fire when their spot arises. */
(function (P) {
  'use strict';

  var TIER_BASE = {
    beginner: {
      lambda: [1.3, 0.15], eqNoise: [0.11, 0.02], rangeSkill: [0.05, 0.05], statsWeight: [0, 0], chartWeight: [0.25, 0.1],
      posAware: [0.2, 0.1], trials: 220, misread: [0.18, 0.06], overvalue: [0.06, 0.02], timingTell: [0.65, 0.1],
      tiltRes: [0.3, 0.1], tiltDecay: [0.95, 0.015], lossAversion: [2.4, 0.3], fatigueRate: [1.2, 0.3]
    },
    intermediate: {
      lambda: [2.4, 0.25], eqNoise: [0.07, 0.012], rangeSkill: [0.45, 0.06], statsWeight: [0.35, 0.1], chartWeight: [0.85, 0.08],
      posAware: [0.85, 0.06], trials: 420, misread: [0.0, 0], overvalue: [0.01, 0.005], timingTell: [0.2, 0.08],
      tiltRes: [0.6, 0.12], tiltDecay: [0.9, 0.02], lossAversion: [2.0, 0.25], fatigueRate: [0.7, 0.2], edgeAversion: 2.0
    },
    advanced: {
      lambda: [6.5, 0.5], eqNoise: [0.012, 0.004], rangeSkill: [1.0, 0], statsWeight: [0.9, 0.06], chartWeight: [1.0, 0],
      posAware: [1.0, 0], trials: 700, misread: [0, 0], overvalue: [0, 0], timingTell: [0.03, 0.02],
      tiltRes: [0.88, 0.05], tiltDecay: [0.82, 0.03], lossAversion: [1.2, 0.1], fatigueRate: [0.2, 0.1], edgeAversion: 2.0
    },
    // Elite decisions come from js/ai/elite.js (solved preflop charts + real-time CFR). These values only drive the
    // fallback hand-reading engine (multiway pots, off-tree lines) and the psychology.
    elite: {
      lambda: [10, 0.5], eqNoise: [0.004, 0.001], rangeSkill: [1.0, 0], statsWeight: [0.9, 0.05], chartWeight: [1.0, 0],
      posAware: [1.0, 0], trials: 900, misread: [0, 0], overvalue: [0, 0], timingTell: [0, 0],
      tiltRes: [0.985, 0.005], tiltDecay: [0.65, 0.05], lossAversion: [0.3, 0.1], fatigueRate: [0.02, 0.01], edgeAversion: 0.6
    }
  };

  var ARCH = {
    // ---------------- BEGINNERS ----------------
    station: {
      tier: 'beginner', label: 'Calling Station',
      blurb: 'Hates folding. Calls with any pair or draw and pays you off on the river; rarely raises.',
      loose: [1.1, 0.2], aggr: [-0.9, 0.2], sticky: [1.5, 0.3], bluff: [-0.2, 0.2], trap: [0.6, 0.2], fear: [0.1, 0.1],
      sizeTell: [0.7, 0.1], houseMoney: 1, passiveTilt: true,
      leaks: { openLimp: 0.7, limpCall: 0.8, minRaise: 0.3, callJamWide: 0.65, chaseDraw: 0.8, topPairStackoff: 0.75,
        slowplay: 0.5, donk: 0.25, hopelessBluff: 0.03, heroCall: 0.6, sunkCost: 0.9, scaredOvercard: 0.05, fancy: 0 }
    },
    fish: {
      tier: 'beginner', label: 'Loose-Passive Fish',
      blurb: 'Limps lots of hands hoping to hit. Check-folds when it misses, but can\'t let go of top pair.',
      loose: [0.9, 0.2], aggr: [-0.6, 0.2], sticky: [0.1, 0.2], bluff: [-0.1, 0.15], trap: [0.4, 0.2], fear: [0.5, 0.15],
      sizeTell: [0.75, 0.1], houseMoney: 1, passiveTilt: true,
      leaks: { openLimp: 0.75, limpCall: 0.7, minRaise: 0.4, callJamWide: 0.45, chaseDraw: 0.65, topPairStackoff: 0.65,
        slowplay: 0.45, donk: 0.35, hopelessBluff: 0.04, heroCall: 0.3, sunkCost: 0.7, scaredOvercard: 0.25, fancy: 0 }
    },
    scared: {
      tier: 'beginner', label: 'Scared Newbie',
      blurb: 'Plays few hands and folds to aggression. When it bets big it almost always has it.',
      loose: [-0.6, 0.2], aggr: [-0.4, 0.2], sticky: [-0.3, 0.2], bluff: [-0.8, 0.2], trap: [0.3, 0.2], fear: [1.3, 0.3],
      sizeTell: [0.85, 0.08], houseMoney: -1, passiveTilt: true,
      leaks: { openLimp: 0.45, limpCall: 0.4, minRaise: 0.45, callJamWide: 0.1, chaseDraw: 0.4, topPairStackoff: 0.35,
        slowplay: 0.6, donk: 0.15, hopelessBluff: 0.0, heroCall: 0.05, sunkCost: 0.4, scaredOvercard: 0.7, fancy: 0 }
    },
    gambler: {
      tier: 'beginner', label: 'Wild Gambler',
      blurb: 'Here for action. Raises and shoves light, bluffs hopeless spots, and gets even wilder when stuck.',
      loose: [1.5, 0.3], aggr: [1.3, 0.3], sticky: [0.7, 0.3], bluff: [1.0, 0.3], trap: [-0.2, 0.2], fear: [-0.3, 0.2],
      sizeTell: [0.45, 0.15], houseMoney: 1, passiveTilt: false,
      leaks: { openLimp: 0.15, limpCall: 0.6, minRaise: 0.2, callJamWide: 0.7, chaseDraw: 0.7, topPairStackoff: 0.8,
        slowplay: 0.1, donk: 0.35, hopelessBluff: 0.3, heroCall: 0.45, sunkCost: 0.8, scaredOvercard: 0.0, fancy: 0.1 }
    },
    wannabe: {
      tier: 'beginner', label: 'TV-Poker Wannabe',
      blurb: 'Has watched a lot of poker on YouTube. Knows the lingo and loves suited connectors, fancy plays and hero calls.',
      loose: [0.7, 0.2], aggr: [0.3, 0.2], sticky: [0.5, 0.2], bluff: [0.4, 0.2], trap: [0.4, 0.2], fear: [0.2, 0.15],
      sizeTell: [0.5, 0.15], houseMoney: 1, passiveTilt: false, chartBoost: 0.2,
      leaks: { openLimp: 0.3, limpCall: 0.55, minRaise: 0.35, callJamWide: 0.5, chaseDraw: 0.6, topPairStackoff: 0.6,
        slowplay: 0.4, donk: 0.25, hopelessBluff: 0.12, heroCall: 0.55, sunkCost: 0.6, scaredOvercard: 0.1, fancy: 0.22 }
    },

    reveler: {
      tier: 'beginner', label: 'Late-Night Reveler',
      blurb: 'Here for a good time. Wildly inconsistent: snug for a few hands, then splashing around with anything.',
      loose: [1.1, 0.3], aggr: [0.4, 0.3], sticky: [0.8, 0.3], bluff: [0.5, 0.3], trap: [0.1, 0.2], fear: [0.0, 0.2],
      sizeTell: [0.5, 0.2], houseMoney: 1, passiveTilt: false, traits: { volatility: [0.6, 0.1], gearShift: [0.07, 0.02], talk: 1.6 },
      leaks: { openLimp: 0.4, limpCall: 0.6, minRaise: 0.3, callJamWide: 0.6, chaseDraw: 0.7, topPairStackoff: 0.7,
        slowplay: 0.25, donk: 0.35, hopelessBluff: 0.15, heroCall: 0.5, sunkCost: 0.7, scaredOvercard: 0.05, fancy: 0.15 }
    },
    showoff: {
      tier: 'beginner', label: 'Show-Off',
      blurb: 'Wants the table to know who\'s boss. Big raises, big bluffs, overbets, and will show you the bluff afterwards.',
      loose: [0.8, 0.2], aggr: [1.0, 0.25], sticky: [0.4, 0.2], bluff: [0.7, 0.2], trap: [-0.2, 0.2], fear: [-0.1, 0.15],
      sizeTell: [0.4, 0.15], houseMoney: 1, passiveTilt: false, traits: { overbet: [0.8, 0.2], volatility: [0.4, 0.1], talk: 1.8 },
      leaks: { openLimp: 0.1, limpCall: 0.4, minRaise: 0.1, callJamWide: 0.5, chaseDraw: 0.5, topPairStackoff: 0.75,
        slowplay: 0.1, donk: 0.3, hopelessBluff: 0.22, heroCall: 0.4, sunkCost: 0.6, scaredOvercard: 0.0, fancy: 0.25 }
    },
    calculator: {
      tier: 'beginner', label: 'Odds Calculator',
      blurb: 'Has just learned pot odds and plays fit-or-fold by the book. Straightforward, rarely bluffs, gives up the moment it misses.',
      loose: [0.1, 0.2], aggr: [-0.2, 0.2], sticky: [-0.4, 0.2], bluff: [-0.5, 0.2], trap: [0.1, 0.1], fear: [0.5, 0.15],
      sizeTell: [0.65, 0.1], houseMoney: -1, passiveTilt: true, chartBoost: 0.35, traits: { fitOrFold: [0.9, 0.1], volatility: [0.2, 0.05] },
      leaks: { openLimp: 0.3, limpCall: 0.5, minRaise: 0.5, callJamWide: 0.2, chaseDraw: 0.2, topPairStackoff: 0.5,
        slowplay: 0.3, donk: 0.2, hopelessBluff: 0.0, heroCall: 0.1, sunkCost: 0.3, scaredOvercard: 0.3, fancy: 0 }
    },

    // ---------------- INTERMEDIATE ----------------
    tag: {
      tier: 'intermediate', label: 'TAG Regular',
      blurb: 'Solid, tight-aggressive and theory-literate. Over-folds to big river bets and c-bets on autopilot.',
      loose: [0.0, 0.1], aggr: [0.25, 0.1], sticky: [-0.15, 0.1], bluff: [0.1, 0.1], trap: [0.0, 0.1], fear: [0.35, 0.1],
      sizeTell: [0.25, 0.08], houseMoney: -1, passiveTilt: false,
      leaks: { riverOverbluff: 0.25, overfoldSmall: 0.5, overfold3b: 0.6, autoCbet: 0.7, leveling: 0.05, imageOver: 0.6,
        shortOvercall: 0.5, capped3b: 0.5, brilliance: 0.04, lockUp: 0.8 }
    },
    lag: {
      tier: 'intermediate', label: 'LAG',
      blurb: 'Loose-aggressive: steals, floats and barrels. Sometimes bluffs too much when it gets frustrated.',
      loose: [0.45, 0.12], aggr: [0.7, 0.15], sticky: [0.1, 0.1], bluff: [0.5, 0.15], trap: [-0.1, 0.1], fear: [0.15, 0.1],
      sizeTell: [0.2, 0.08], houseMoney: 1, passiveTilt: false,
      leaks: { riverOverbluff: 0.6, overfoldSmall: 0.2, overfold3b: 0.25, autoCbet: 0.8, leveling: 0.07, imageOver: 0.4,
        shortOvercall: 0.6, capped3b: 0.2, brilliance: 0.06, lockUp: 0.3 }
    },
    nitreg: {
      tier: 'intermediate', label: 'Nitty Regular',
      blurb: 'Waits for good hands, is very hard to bluff early in a hand but folds to pressure on the river. Steals too little.',
      loose: [-0.45, 0.1], aggr: [0.1, 0.1], sticky: [-0.3, 0.1], bluff: [-0.2, 0.1], trap: [0.15, 0.1], fear: [0.6, 0.15],
      sizeTell: [0.3, 0.1], houseMoney: -1, passiveTilt: true,
      leaks: { riverOverbluff: 0.1, overfoldSmall: 0.6, overfold3b: 0.8, autoCbet: 0.6, leveling: 0.03, imageOver: 0.5,
        shortOvercall: 0.3, capped3b: 0.8, brilliance: 0.03, lockUp: 1.0 }
    },
    thinker: {
      tier: 'intermediate', label: 'Thinking Player',
      blurb: 'Plays multi-level mind games and sometimes levels itself into hero calls or fancy bluffs. Over-adjusts to what it has seen.',
      loose: [0.15, 0.1], aggr: [0.35, 0.1], sticky: [0.1, 0.1], bluff: [0.25, 0.1], trap: [0.2, 0.1], fear: [0.2, 0.1],
      sizeTell: [0.15, 0.08], houseMoney: 0, passiveTilt: false,
      leaks: { riverOverbluff: 0.4, overfoldSmall: 0.3, overfold3b: 0.4, autoCbet: 0.5, leveling: 0.14, imageOver: 0.9,
        shortOvercall: 0.4, capped3b: 0.3, brilliance: 0.08, lockUp: 0.4 }
    },
    tilter: {
      tier: 'intermediate', label: 'Solid but Tilt-Prone',
      blurb: 'Plays well while it\'s running fine, then spews after a bad beat or after being bluffed.',
      loose: [0.1, 0.1], aggr: [0.3, 0.1], sticky: [0.0, 0.1], bluff: [0.15, 0.1], trap: [0.0, 0.1], fear: [0.3, 0.1],
      sizeTell: [0.25, 0.08], houseMoney: 0, passiveTilt: false, tiltResOverride: [0.22, 0.08], tiltDecayOverride: [0.95, 0.01],
      leaks: { riverOverbluff: 0.35, overfoldSmall: 0.35, overfold3b: 0.45, autoCbet: 0.65, leveling: 0.05, imageOver: 0.6,
        shortOvercall: 0.5, capped3b: 0.4, brilliance: 0.04, lockUp: 0.5 }
    },

    grinder: {
      tier: 'intermediate', label: 'Weary Grinder',
      blurb: 'Has played far too many hours. Solid fundamentals, but drifts onto autopilot and gets sloppier as the day goes on.',
      loose: [0.0, 0.1], aggr: [0.25, 0.1], sticky: [0.0, 0.1], bluff: [0.1, 0.1], trap: [0.0, 0.1], fear: [0.3, 0.1],
      sizeTell: [0.3, 0.08], houseMoney: -1, passiveTilt: true, traits: { volatility: [0.2, 0.05] }, fatigueOverride: [2.2, 0.3],
      leaks: { riverOverbluff: 0.2, overfoldSmall: 0.45, overfold3b: 0.55, autoCbet: 0.9, leveling: 0.03, imageOver: 0.3,
        shortOvercall: 0.5, capped3b: 0.6, brilliance: 0.02, lockUp: 0.7 }
    },
    trapper: {
      tier: 'intermediate', label: 'Sneaky Trapper',
      blurb: 'Loves to check-raise and slowplay. Passive-looking lines often hide a monster, so beware the quiet player.',
      loose: [0.1, 0.1], aggr: [0.2, 0.1], sticky: [0.15, 0.1], bluff: [0.15, 0.1], trap: [0.6, 0.15], fear: [0.25, 0.1],
      sizeTell: [0.2, 0.08], houseMoney: 0, passiveTilt: false, traits: { checkRaise: [0.8, 0.15], volatility: [0.3, 0.08] },
      leaks: { riverOverbluff: 0.3, overfoldSmall: 0.3, overfold3b: 0.4, autoCbet: 0.4, leveling: 0.08, imageOver: 0.5,
        shortOvercall: 0.4, capped3b: 0.5, brilliance: 0.05, lockUp: 0.5 }
    },
    bully: {
      tier: 'intermediate', label: 'Table Bully',
      blurb: 'Senses weakness and pounces. Hammers short stacks and timid players, and steals relentlessly with a big stack.',
      loose: [0.4, 0.1], aggr: [0.8, 0.15], sticky: [0.1, 0.1], bluff: [0.4, 0.12], trap: [-0.1, 0.1], fear: [0.1, 0.1],
      sizeTell: [0.2, 0.08], houseMoney: 1, passiveTilt: false, traits: { bullyShort: [0.9, 0.15], overbet: [0.3, 0.1], volatility: [0.3, 0.08] },
      leaks: { riverOverbluff: 0.55, overfoldSmall: 0.2, overfold3b: 0.3, autoCbet: 0.8, leveling: 0.05, imageOver: 0.4,
        shortOvercall: 0.7, capped3b: 0.2, brilliance: 0.04, lockUp: 0.2 }
    },

    // ---------------- ADVANCED ----------------
    wizard: {
      tier: 'advanced', label: 'Balanced Wizard',
      blurb: 'Close to equilibrium: mixes its actions, uses several bet sizes, and is almost impossible to read.',
      loose: [0.0, 0.05], aggr: [0.1, 0.05], sticky: [0.0, 0.05], bluff: [0.0, 0.05], trap: [0.0, 0.05], fear: [0.0, 0.03],
      sizeTell: [0.0, 0.02], houseMoney: 0, passiveTilt: false, statsWeightOverride: [0.65, 0.05],
      leaks: {}
    },
    shark: {
      tier: 'advanced', label: 'Exploitative Shark',
      blurb: 'Sorts the table quickly: value-bets the stations relentlessly, bluffs the folders and isolates the weakest player.',
      loose: [0.05, 0.05], aggr: [0.15, 0.05], sticky: [0.0, 0.05], bluff: [0.05, 0.05], trap: [0.0, 0.05], fear: [0.0, 0.03],
      sizeTell: [0.0, 0.02], houseMoney: 0, passiveTilt: false, statsWeightOverride: [1.0, 0],
      leaks: {}
    },
    pressure: {
      tier: 'advanced', label: 'Pressure Player',
      blurb: 'High-aggression, theory-based style: lots of 3-bets and overbets, and it punishes anyone who folds too much.',
      loose: [0.15, 0.05], aggr: [0.45, 0.08], sticky: [0.05, 0.05], bluff: [0.25, 0.08], trap: [-0.1, 0.05], fear: [-0.05, 0.03],
      sizeTell: [0.0, 0.02], houseMoney: 0, passiveTilt: false, statsWeightOverride: [0.85, 0.05],
      leaks: {}
    },
    chameleon: {
      tier: 'advanced', label: 'Chameleon',
      blurb: 'Shifts gears constantly, tight for a stretch and then suddenly hyper-aggressive. The reads you make on it go stale fast.',
      loose: [0.1, 0.08], aggr: [0.25, 0.08], sticky: [0.0, 0.05], bluff: [0.15, 0.08], trap: [0.1, 0.08], fear: [0.0, 0.03],
      sizeTell: [0.0, 0.02], houseMoney: 0, passiveTilt: false, statsWeightOverride: [0.8, 0.05], traits: { gearShift: [0.1, 0.02], volatility: [0.3, 0.05] },
      leaks: {}
    },
    iceman: {
      tier: 'advanced', label: 'Ice-Cold Pro',
      blurb: 'Tight, patient and relentless once it has a hand. Never tilts, never gives off a tell, and rarely gets out of line.',
      loose: [-0.15, 0.05], aggr: [0.3, 0.05], sticky: [0.0, 0.05], bluff: [0.0, 0.05], trap: [0.05, 0.05], fear: [0.05, 0.03],
      sizeTell: [0.0, 0.01], houseMoney: 0, passiveTilt: false, statsWeightOverride: [0.85, 0.05], tiltResOverride: [0.97, 0.01],
      traits: { volatility: [0.08, 0.03] },
      leaks: {}
    },

    // ---------------- ELITE ----------------
    // elite: exploitWeight = max share of a read it will act on; adaptHands = hands to ~full confidence in a read;
    // aggTilt = lean on top of the equilibrium (raise/bet frequencies); timing / gearStyle = see js/ai/elite.js
    machine: {
      tier: 'elite', label: 'The Machine',
      blurb: 'Plays a solved strategy and almost nothing else. Perfectly balanced, impossible to read, and only adjusts to huge, proven leaks.',
      loose: [0, 0], aggr: [0, 0], sticky: [0, 0], bluff: [0, 0], trap: [0, 0], fear: [0, 0], sizeTell: [0, 0], houseMoney: 0, passiveTilt: false,
      tiltResOverride: [0.99, 0.003], traits: { volatility: [0.02, 0.01] },
      elite: { exploitWeight: [0.15, 0.03], adaptHands: 120, aggTilt: [0, 0], timing: 'flat', gearStyle: null, chat: 0.2 },
      leaks: {}
    },
    predator: {
      tier: 'elite', label: 'The Predator',
      blurb: 'Starts from a solved strategy, then profiles you within a few dozen hands and attacks your biggest leak, one at a time.',
      loose: [0, 0], aggr: [0.05, 0.02], sticky: [0, 0], bluff: [0, 0], trap: [0, 0], fear: [0, 0], sizeTell: [0, 0], houseMoney: 0, passiveTilt: false,
      tiltResOverride: [0.97, 0.01], traits: { volatility: [0.03, 0.01], bullyShort: [0.3, 0.05] },
      elite: { exploitWeight: [0.65, 0.05], adaptHands: 30, aggTilt: [0, 0], timing: 'flat', gearStyle: null, chat: 0.6 },
      leaks: {}
    },
    pressurer: {
      tier: 'elite', label: 'Pressure Machine',
      blurb: 'Hyper-aggressive but still balanced: constant raises, re-raises and big bets, with enough strong hands mixed in that you can\'t just call it down.',
      loose: [0, 0], aggr: [0.1, 0.03], sticky: [0, 0], bluff: [0.05, 0.02], trap: [0, 0], fear: [0, 0], sizeTell: [0, 0], houseMoney: 0, passiveTilt: false,
      tiltResOverride: [0.975, 0.01], traits: { volatility: [0.05, 0.01] },
      elite: { exploitWeight: [0.3, 0.05], adaptHands: 60, aggTilt: [0.08, 0.02], timing: 'fast', gearStyle: 'hyper', chat: 0.5 },
      leaks: {}
    },
    ghost: {
      tier: 'elite', label: 'The Ghost',
      blurb: 'Gives away nothing: the same timing on every decision, consistent sizes, never shows a hand it doesn\'t have to.',
      loose: [0, 0], aggr: [0, 0], sticky: [0, 0], bluff: [0, 0], trap: [0, 0], fear: [0, 0], sizeTell: [0, 0], houseMoney: 0, passiveTilt: false,
      tiltResOverride: [0.99, 0.003], traits: { volatility: [0.0, 0.0] },
      elite: { exploitWeight: [0.25, 0.04], adaptHands: 80, aggTilt: [-0.02, 0.01], timing: 'ghost', gearStyle: null, chat: 0 },
      leaks: {}
    },
    showman: {
      tier: 'elite', label: 'The Showman',
      blurb: 'Uses table image as a weapon: shows bluffs on purpose, tanks and snaps theatrically (at random, so it tells you nothing), and switches gears just as you adjust.',
      loose: [0, 0], aggr: [0.03, 0.02], sticky: [0, 0], bluff: [0.03, 0.02], trap: [0, 0], fear: [0, 0], sizeTell: [0, 0], houseMoney: 0, passiveTilt: false,
      tiltResOverride: [0.98, 0.005], traits: { volatility: [0.06, 0.02] },
      elite: { exploitWeight: [0.4, 0.05], adaptHands: 50, aggTilt: [0, 0.02], timing: 'showman', gearStyle: 'timed', chat: 1.6 },
      leaks: {}
    }
  };

  /* Behaviour traits every bot has (per-tier defaults, overridable per archetype via `traits`):
     volatility  sd of the per-hand mood swing in looseness/aggression/bluffing (humans aren't constant)
     gearShift   chance per hand of starting a "gear change" (tighten up / open up for 8-30 hands)
     shoveLove   preference for shoving over small raises when short-stacked
     bullyShort  extra aggression against short stacks and players who fold a lot
     checkRaise  fondness for check-raising          overbet     preference for big bet sizes
     fitOrFold   gives up quickly when it misses       talk        chattiness multiplier */
  var TRAITS = {
    beginner: { volatility: [0.4, 0.1], gearShift: [0.03, 0.015], shoveLove: [0.0, 0.4], bullyShort: [0.0, 0.2], checkRaise: [0.1, 0.1], overbet: [0.0, 0.3], fitOrFold: [0.1, 0.1], talk: 1 },
    intermediate: { volatility: [0.25, 0.06], gearShift: [0.035, 0.015], shoveLove: [0.0, 0.3], bullyShort: [0.25, 0.2], checkRaise: [0.25, 0.15], overbet: [0.0, 0.2], fitOrFold: [0.0, 0.05], talk: 1 },
    advanced: { volatility: [0.15, 0.04], gearShift: [0.03, 0.01], shoveLove: [0.0, 0.2], bullyShort: [0.3, 0.1], checkRaise: [0.3, 0.1], overbet: [0.1, 0.15], fitOrFold: [0.0, 0.0], talk: 1 },
    elite: { volatility: [0.03, 0.01], gearShift: [0, 0], shoveLove: [0.0, 0.05], bullyShort: [0.2, 0.05], checkRaise: [0.3, 0.05], overbet: [0.1, 0.05], fitOrFold: [0.0, 0.0], talk: 1 }
  };
  /* table-wide style shift applied to everyone (slightly more aggressive game) */
  var GLOBAL_STYLE = { loose: 0.05, aggr: 0.18, bluff: 0.12 };

  var BY_TIER = { beginner: [], intermediate: [], advanced: [], elite: [] };
  for (var k in ARCH) BY_TIER[ARCH[k].tier].push(k);

  /* calibration knobs: scale leak probabilities / noise per tier (tuned by sim/simulate.js) */
  var SKILL = { beginner: 1.2, intermediate: 1.3, advanced: 1.0, elite: 1.0 }; // tuned with sim/simulate.js

  var NAMES = ['Wes', 'Luna', 'Arjun', 'Beatriz', 'Callum', 'Esme', 'Hugo', 'Imani', 'Jasper', 'Keiko', 'Lars', 'Maya', 'Nico',
    'Odette', 'Pablo', 'Quinn', 'Rafa', 'Saoirse', 'Tariq', 'Uma', 'Vince', 'Wren', 'Xavi', 'Yara', 'Zeke', 'Anouk', 'Bodhi',
    'Celine', 'Dmitri', 'Elif', 'Farah', 'Gus', 'Dana', 'Marco', 'Priya', 'Sven', 'Lucia', 'Kenji', 'Omar', 'Hannah', 'Theo', 'Rosa', 'Felix', 'Amara', 'Diego',
    'Ingrid', 'Ravi', 'Chloe', 'Malik', 'Yuki', 'Bram', 'Nadia', 'Otto', 'Zara', 'Leon', 'Mei', 'Jonas', 'Ines', 'Kofi', 'Ada',
    'Viktor', 'Sasha', 'Paulo', 'Freya'];
  var AVATARS = ['\uD83E\uDD9C', '\uD83D\uDC22', '\uD83E\uDD80', '\uD83D\uDC1D', '\uD83E\uDD87', '\uD83D\uDC0A', '\uD83E\uDD94', '\uD83D\uDC33', '🦊', '🐻', '🦉', '🐧', '🐯', '🦁', '🐼', '🐨',
    '🐸', '🐙', '🦈', '🐺', '🦝', '🐵', '🦄', '🐲'];

  function sampleParam(rng, spec) {
    if (typeof spec === 'number' || typeof spec === 'boolean') return spec;
    return spec[0] + spec[1] * rng.gauss();
  }

  function makeBot(rng, archKey, seat, name, avatar) {
    var A = ARCH[archKey], T = TIER_BASE[A.tier], skill = SKILL[A.tier];
    var p = { arch: archKey, tier: A.tier };
    var keys = ['lambda', 'eqNoise', 'rangeSkill', 'statsWeight', 'chartWeight', 'posAware', 'misread', 'overvalue', 'timingTell',
      'tiltRes', 'tiltDecay', 'lossAversion', 'fatigueRate'];
    keys.forEach(function (k2) { p[k2] = sampleParam(rng, T[k2]); });
    p.trials = T.trials;
    p.edgeAversion = T.edgeAversion || 0;
    if (A.tiltResOverride) p.tiltRes = sampleParam(rng, A.tiltResOverride);
    if (A.tiltDecayOverride) p.tiltDecay = sampleParam(rng, A.tiltDecayOverride);
    if (A.statsWeightOverride) p.statsWeight = sampleParam(rng, A.statsWeightOverride);
    if (A.chartBoost) p.chartWeight += A.chartBoost;
    ['loose', 'aggr', 'sticky', 'bluff', 'trap', 'fear', 'sizeTell'].forEach(function (k2) { p[k2] = sampleParam(rng, A[k2]) + (GLOBAL_STYLE[k2] || 0); });
    var TD = TRAITS[A.tier], TA = A.traits || {};
    for (var tk in TD) p[tk] = sampleParam(rng, TA[tk] !== undefined ? TA[tk] : TD[tk]);
    p.volatility = Math.max(0, p.volatility); p.gearShift = P.clamp(p.gearShift, 0, 0.2);
    if (A.fatigueOverride) p.fatigueRate = sampleParam(rng, A.fatigueOverride);
    p.houseMoney = A.houseMoney; p.passiveTilt = A.passiveTilt;
    p.reverseTell = A.tier === 'beginner' && rng.chance(0.2);
    // tier skill scalar: >1 makes the tier worse (more noise / leaks)
    p.eqNoise *= skill; p.lambda /= Math.sqrt(skill);
    p.leaks = {};
    for (var lk in A.leaks) p.leaks[lk] = P.clamp(A.leaks[lk] * skill * (0.8 + 0.4 * rng.next()), 0, 1);
    // clamp
    p.rangeSkill = P.clamp(p.rangeSkill, 0, 1); p.statsWeight = P.clamp(p.statsWeight, 0, 1);
    p.chartWeight = P.clamp(p.chartWeight, 0, 1); p.posAware = P.clamp(p.posAware, 0, 1);
    p.tiltRes = P.clamp(p.tiltRes, 0.05, A.tier === 'elite' ? 0.995 : 0.97); p.tiltDecay = P.clamp(p.tiltDecay, 0.6, 0.985);
    p.eqNoise = Math.max(0.003, p.eqNoise); p.lambda = Math.max(0.4, p.lambda);
    p.misread = P.clamp(p.misread, 0, 0.5); p.sizeTell = P.clamp(p.sizeTell, 0, 1);
    if (A.elite) {
      var EL = A.elite;
      p.exploitWeight = P.clamp(sampleParam(rng, EL.exploitWeight), 0, 1);
      p.adaptHands = EL.adaptHands; p.aggTilt = sampleParam(rng, EL.aggTilt);
      p.timing = EL.timing; p.gearStyle = EL.gearStyle; p.talk = EL.chat;
      p.tiltRes = P.clamp(p.tiltRes, 0.9, 0.995);
    }
    return {
      seat: seat, name: name, avatar: avatar, arch: archKey, label: A.label, blurb: A.blurb, tier: A.tier, p: p,
      psyche: (function () { var ps = P.Psyche ? P.Psyche.fresh() : {}; ps.rs = rng.int(2147483647) + 1; return ps; })(),
      memory: { impressions: {} }
    };
  }

  /* build the bots for a mode: one per entry of botSeats (4 at the default 5-seat table, 2..9 in general).
     Mixed: tiers drawn from a B/I/A pool (doubled when more than 8 bots), always at least one advanced and one
     beginner. Archetypes repeat only once a tier's list is used up; names/avatars are always unique. */
  function buildTable(mode, seed, botSeats) {
    var rng = new P.RNG(seed ^ 0xabcdef), nb = botSeats.length;
    var tiers, i;
    if (mode === 'mixed') {
      var pool = ['beginner', 'beginner', 'intermediate', 'intermediate', 'advanced', 'beginner', 'intermediate', 'advanced'];
      if (nb > pool.length) pool = pool.concat(pool);
      rng.shuffle(pool);
      tiers = pool.slice(0, nb);
      if (tiers.indexOf('advanced') < 0) tiers[0] = 'advanced';
      if (tiers.indexOf('beginner') < 0) tiers[1] = 'beginner';
    } else { tiers = []; for (i = 0; i < nb; i++) tiers.push(mode); }
    var names = rng.shuffle(NAMES.slice()), avs = rng.shuffle(AVATARS.slice());
    var bots = [], used = {};
    for (i = 0; i < botSeats.length; i++) {
      var opts = BY_TIER[tiers[i]].filter(function (a) { return !used[a]; });
      if (!opts.length) { // tier exhausted (e.g. 6+ elite bots): start a fresh round of its archetypes
        BY_TIER[tiers[i]].forEach(function (a) { delete used[a]; });
        opts = BY_TIER[tiers[i]];
      }
      var a = rng.pick(opts); used[a] = true;
      bots.push(makeBot(rng, a, botSeats[i], names[i], avs[i]));
    }
    return bots;
  }

  P.Archetypes = { ARCH: ARCH, TRAITS: TRAITS, GLOBAL_STYLE: GLOBAL_STYLE, TIER_BASE: TIER_BASE, BY_TIER: BY_TIER, SKILL: SKILL, makeBot: makeBot, buildTable: buildTable, NAMES: NAMES, AVATARS: AVATARS };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
