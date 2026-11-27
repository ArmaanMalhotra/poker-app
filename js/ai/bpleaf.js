/* M1 blueprint continuation leaves: data registry for the real-time solver's leaf 'bp' (solver.js bpLeafVals;
   research/m1-blueprint-design.md §5). Used by Elite when P.Elite.CONFIG.search.bpLeaf allows it (elite.js bpGate) AND a
   table is registered; with no table every solve is exactly as before.

   P.BPLeaf.register(obj) with obj = sim/blueprint/leafgen.js output ({stack, nb, B, ctx:[{st, spr, ...}], D: base64 Float32
   [ctx][16][B][B]}), or a shipped data file (js/ai/bp/bp<stack>.js, sim/blueprint/ship.py: D as int16 Dq + per-slice scales
   Ds, the abstraction's centroids `abs` and the offline flop bucket table `flop`), or the decoded form wire() returns (what
   js/ai/compute.js posts to its workers). A table registered again for the same stack replaces the old one.
   D[c][j*4+m][bOOP][bIP] = the OOP player's blueprint betting correction in pot units for continuation pair (j = OOP's,
   m = IP's; 0 blueprint, 1 fold-, 2 call-, 3 raise-biased).
   table(stackBB, street, spr) -> { B, D: Float32Array(16*B*B) } interpolated in log SPR between the two nearest contexts of
   that leaf street, from the registered depth nearest in log stack (cached).
   bucketsFor(board) -> Int16Array(1326) street buckets of every combo (a board cache; the bench's lookup P.BPLeaf.lookup if
   installed, else the shipped flop table for flops, else P.BPAbs from the centroids). */
(function bpleafModule(P) {
  'use strict';
  if (!Object.prototype.hasOwnProperty.call(P, 'SRC')) P.SRC = {};
  P.SRC.bpleaf = bpleafModule;
  var sets = [], cache = {}, bcache = {}, bkeys = [], flop = null, wired = {}, subs = [];
  function bytes(b64) {
    var s = atob(b64), u = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u;
  }
  function decode(b64) { return new Float32Array(bytes(b64).buffer); }
  /* int16 D (sim/blueprint/ship.py): one scale per (context, continuation pair) slice of B*B values */
  function dequant(b64, scales, BB) {
    var q = new Int16Array(bytes(b64).buffer), D = new Float32Array(q.length), r, i;
    for (r = 0; r < scales.length; r++) { var s = scales[r], o = r * BB; for (i = 0; i < BB; i++) D[o + i] = q[o + i] * s; }
    return D;
  }
  function f32(a) { return a instanceof Float32Array ? a : Float32Array.from(a); }
  function register(o) {
    var D = o.Dq ? dequant(o.Dq, o.Ds, o.B * o.B) : typeof o.D === 'string' ? decode(o.D) : o.D;
    var ab = o.abs ? { nb: o.abs.nb, cF: f32(o.abs.cF), cT: f32(o.abs.cT), rEdges: f32(o.abs.rEdges) } : null;
    if (o.flop) {
      var keys = typeof o.flop.keys === 'string' ? new Int32Array(bytes(o.flop.keys).buffer) : o.flop.keys;
      var bkt = typeof o.flop.bkt === 'string' ? bytes(o.flop.bkt) : o.flop.bkt, idx = new Map();
      for (var i = 0; i < keys.length; i++) idx.set(keys[i], i);
      flop = { keys: keys, bkt: bkt, idx: idx };
    }
    sets = sets.filter(function (x) { return x.stack !== o.stack; });
    sets.push({ stack: o.stack, nb: o.nb, B: o.B, ctx: o.ctx, D: D });
    sets.sort(function (a, b) { return a.stack - b.stack; });
    cache = {}; bcache = {}; bkeys = [];
    if (ab && P.BPAbs && !P.BPAbs.data) P.BPAbs.data = ab;
    wired[o.stack] = { stack: o.stack, nb: o.nb, B: o.B, ctx: o.ctx, D: D, abs: ab, flop: flop ? { keys: flop.keys, bkt: flop.bkt } : null };
    subs.forEach(function (f) { f(wired[o.stack]); });
  }
  /* the shipped flop table: buckets of every combo on a 3-card board (the same bytes as sim/blueprint/tables.js reads) */
  function flopLookup(board) {
    var A = P.BPAbs, cn = A.canon(board, 3), r = flop.idx.get(cn.key), out = new Int16Array(1326);
    if (r === undefined) return null;
    r *= 1326;
    for (var k = 0; k < 1326; k++) { var v = flop.bkt[r + A.mapCombo(k, cn.perm)]; out[k] = v === 255 ? -1 : v; }
    return out;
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
    var out = P.BPLeaf.lookup ? P.BPLeaf.lookup(board) : (board.length === 3 && flop && flopLookup(board)) || P.BPAbs.bucketsOf(board);
    if (bkeys.length >= 24) delete bcache[bkeys.shift()];
    bkeys.push(key); bcache[key] = out;
    return out;
  }
  function ready(stackBB) { return sets.length > 0 && !!P.BPAbs && (!!P.BPAbs.data || !!P.BPLeaf.lookup || !!flop); }
  function has(stackBB) { return sets.some(function (x) { return x.stack === stackBB; }); }
  /* subscribe to registrations (js/ai/compute.js forwards each decoded table to its workers); fn(wire) also runs for the
     tables registered so far */
  function listen(fn) { subs.push(fn); Object.keys(wired).forEach(function (k) { fn(wired[k]); }); }
  P.BPLeaf = { register: register, table: table, bucketsFor: bucketsFor, ready: ready, has: has, listen: listen,
    sets: function () { return sets; }, lookup: (P.BPLeaf && P.BPLeaf.lookup) || null };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
