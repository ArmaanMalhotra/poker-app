/* M1 blueprint continuation leaves: data registry for the real-time solver's leaf 'bp' (solver.js bpLeafVals;
   research/m1-blueprint-design.md §5). Off unless P.Elite.CONFIG.search.bpLeaf is set AND a table is registered.

   P.BPLeaf.register(obj) with obj = sim/blueprint/leafgen.js output ({stack, nb, B, ctx:[{st, spr, ...}], D: base64 Float32
   [ctx][16][B][B]}) or a shipped data file calling the same. D[c][j*4+m][bOOP][bIP] = the OOP player's blueprint betting
   correction in pot units for continuation pair (j = OOP's, m = IP's; 0 blueprint, 1 fold-, 2 call-, 3 raise-biased).
   table(stackBB, street, spr) -> { B, D: Float32Array(16*B*B) } interpolated in log SPR between the two nearest contexts of
   that leaf street, from the registered depth nearest in log stack (cached).
   bucketsFor(board) -> Int16Array(1326) street buckets of every combo (P.BPAbs; a board cache, and an optional fast
   lookup P.BPLeaf.lookup(board) installed by the bench from the offline tables). */
(function bpleafModule(P) {
  'use strict';
  if (!Object.prototype.hasOwnProperty.call(P, 'SRC')) P.SRC = {};
  P.SRC.bpleaf = bpleafModule;
  var sets = [], cache = {}, bcache = {}, bkeys = [];
  function decode(b64) {
    var s = atob(b64), u = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return new Float32Array(u.buffer);
  }
  function register(o) {
    var D = typeof o.D === 'string' ? decode(o.D) : o.D;
    sets.push({ stack: o.stack, nb: o.nb, B: o.B, ctx: o.ctx, D: D });
    sets.sort(function (a, b) { return a.stack - b.stack; });
    cache = {};
    if (o.abs && P.BPAbs && !P.BPAbs.data) P.BPAbs.data = o.abs;
  }
  function pick(stackBB) {
    var best = null, bd = 1e9;
    sets.forEach(function (s) { var d = Math.abs(Math.log(s.stack / Math.max(1, stackBB))); if (d < bd) { bd = d; best = s; } });
    return best;
  }
  function table(stackBB, street, spr) {
    var S = pick(stackBB); if (!S) return null;
    var cs = [], i;
    for (i = 0; i < S.ctx.length; i++) if (S.ctx[i].st === street) cs.push(i);
    if (!cs.length) return null;
    var B = S.B, n = 16 * B * B, ls = Math.log(Math.max(1e-3, spr)), lo = cs[0], hi = cs[0], w = 0;
    if (ls <= Math.log(S.ctx[cs[0]].spr)) { lo = hi = cs[0]; }
    else if (ls >= Math.log(S.ctx[cs[cs.length - 1]].spr)) { lo = hi = cs[cs.length - 1]; }
    else for (i = 0; i + 1 < cs.length; i++) {
      var a = Math.log(S.ctx[cs[i]].spr), b = Math.log(S.ctx[cs[i + 1]].spr);
      if (ls >= a && ls <= b) { lo = cs[i]; hi = cs[i + 1]; w = b > a ? (ls - a) / (b - a) : 0; break; }
    }
    w = Math.round(w * 20) / 20; // (cache key granularity)
    var key = S.stack + ':' + lo + ':' + hi + ':' + w;
    if (cache[key]) return cache[key];
    var D = new Float32Array(n), A0 = lo * n, A1 = hi * n;
    for (i = 0; i < n; i++) D[i] = (1 - w) * S.D[A0 + i] + w * S.D[A1 + i];
    return (cache[key] = { B: B, D: D, nb: S.nb });
  }
  function bucketsFor(board) {
    var key = board.slice().sort(function (a, b) { return a - b; }).join(',');
    if (bcache[key]) return bcache[key];
    var out = P.BPLeaf.lookup ? P.BPLeaf.lookup(board) : P.BPAbs.bucketsOf(board);
    if (bkeys.length >= 24) delete bcache[bkeys.shift()];
    bkeys.push(key); bcache[key] = out;
    return out;
  }
  function ready(stackBB) { return sets.length > 0 && !!P.BPAbs && (!!P.BPAbs.data || !!P.BPLeaf.lookup); }
  P.BPLeaf = { register: register, table: table, bucketsFor: bucketsFor, ready: ready, sets: sets, lookup: (P.BPLeaf && P.BPLeaf.lookup) || null };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
