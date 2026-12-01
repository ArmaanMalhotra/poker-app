/* Feature flags for the newer, optional features. Each one can be switched off here (default for everyone) or by the
   player under Settings → New features (saved in settings.features). With a flag off the feature adds nothing to the
   page and changes no behaviour. A feature's own module must be loaded for its toggle to appear. */
(function (P) {
  'use strict';
  P.Features = { pushFold: true, rating: true, historyTools: true, leakReport: true, mistakesDeck: true };

  var DEFAULTS = {}, listeners = [];
  Object.keys(P.Features).forEach(function (k) { DEFAULTS[k] = P.Features[k]; });
  var LIST = [
    { id: 'pushFold', module: 'Trainer', label: 'Push/fold trainer: a quick shove-or-fold drill (from Learn mode and the start screen)' },
    { id: 'rating', module: 'Rating', label: 'Decision rating and streaks: a rating per difficulty, from the quality of your decisions' },
    { id: 'historyTools', module: 'HandTools', label: 'Hand history tools: star hands, filter and sort Previous hands' },
    { id: 'leakReport', module: 'LeakReport', label: 'Leak report: today\'s decisions graded Perfect / OK / Mistake / Blunder, with your biggest leaks' },
    { id: 'mistakesDeck', module: 'Deck', label: 'Mistakes deck: a quiz of your own mistakes that come back until you get them right twice (from Learn mode)' }
  ];

  P.FeatureFlags = {
    /* features whose module is loaded (only these get a Settings toggle) */
    list: function () { return LIST.filter(function (f) { return !!P[f.module]; }); },
    /* apply the player's saved overrides (settings.features) on top of the defaults */
    apply: function (settings) {
      var o = (settings && settings.features) || {};
      Object.keys(DEFAULTS).forEach(function (k) { P.Features[k] = typeof o[k] === 'boolean' ? o[k] : DEFAULTS[k]; });
    },
    set: function (settings, id, on) {
      settings.features = settings.features || {};
      settings.features[id] = !!on;
      P.Features[id] = !!on;
      listeners.forEach(function (fn) { try { fn(id, !!on); } catch (e) { console.warn('feature toggle', id, e); } });
    },
    onChange: function (fn) { listeners.push(fn); }
  };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
