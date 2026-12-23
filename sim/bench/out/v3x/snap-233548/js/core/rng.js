/* Seeded RNG (mulberry32) + sampling helpers. State is a single uint32 so it serializes trivially. */
(function rngModule(P) {
  'use strict';
  // source kept for the browser's solve worker (js/ai/compute.js builds it from these module functions)
  if (!Object.prototype.hasOwnProperty.call(P, 'SRC')) P.SRC = {};
  P.SRC.rng = rngModule;

  function RNG(seed) {
    this.s = (seed >>> 0) || 0x9e3779b9;
  }
  RNG.prototype.next = function () {
    var t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  RNG.prototype.int = function (n) { return Math.floor(this.next() * n); };
  RNG.prototype.range = function (a, b) { return a + (b - a) * this.next(); };
  RNG.prototype.chance = function (p) { return this.next() < p; };
  RNG.prototype.pick = function (arr) { return arr[Math.floor(this.next() * arr.length)]; };
  RNG.prototype.gauss = function () {
    var u = 0, v = 0;
    while (u === 0) u = this.next();
    v = this.next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  /* log-normal with given median and log-sigma */
  RNG.prototype.lognormal = function (median, sigma) {
    return median * Math.exp(sigma * this.gauss());
  };
  RNG.prototype.shuffle = function (arr) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(this.next() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  };
  /* sample from weighted object {key: weight} */
  RNG.prototype.weighted = function (obj) {
    var tot = 0, k;
    for (k in obj) tot += Math.max(0, obj[k]);
    var u = this.next() * tot;
    for (k in obj) { u -= Math.max(0, obj[k]); if (u <= 0) return k; }
    return k;
  };

  function hashSeed(str) {
    var h = 2166136261 >>> 0;
    str = String(str);
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }

  P.RNG = RNG;
  P.hashSeed = hashSeed;
  P.clamp = clamp;
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
