/* M1 blueprint: external-sampling MCCFR over a flat BPGame tree (research/m1-blueprint-design.md §4).
   load('sim/blueprint/mccfr.js') -> new BPMC(G, opts)

   External sampling (Lanctot et al. 2009, "Monte Carlo Sampling for Regret Minimization in Extensive Games"): per
   iteration and traverser, chance (the deal) is sampled once by the caller (deal(): buckets per player per street and the
   showdown result), the traverser explores every action, the opponent samples one action from its current regret-matching
   strategy. Average strategy: "simple" averaging at the opponent's nodes (the sampled player's current strategy is added
   with weight 1, unbiased for the reach-weighted average under external sampling).
   Pluribus-style extras (Brown & Sandholm 2019, "Superhuman AI for multiplayer poker", supplementary):
     - linear CFR discounting early on: every `discEvery` iterations up to `linEnd`, regrets and strategy sums x k/(k+1)
       (k = number of intervals so far);
     - negative-regret pruning after `pruneStart` iterations: with probability 0.95 the traversal skips the traverser's
       actions whose regret is below `pruneC`, except actions that lead to a terminal node and actions on the river;
     - regret floor `rFloor` (so pruned actions can come back).
   Storage: Float64Array regrets + strategy sums, one row of nA per (action node, bucket). (The first version used Float32
   and halved a row's strategy sum past 2^24; inside a data-parallel worker that halving also shrank the base copy, so the
   merge base + sum(worker - base) subtracted it N times and corrupted the most-visited rows - the measured -19.9 bb/100.) */
function BPMC(G, o) {
  o = o || {};
  this.G = G;
  this.R = new Float64Array(G.size);
  this.S = new Float64Array(G.size);
  this.t = 0;
  this.discEvery = o.discEvery || 0; this.linEnd = o.linEnd || 0;
  // linW: linear CFR by update WEIGHTS instead of discounting the stored sums. Discounting by k/(k+1) at every interval
  // boundary is the same as weighting the updates of interval j by j/K (K = intervals so far), and constant after linEnd:
  // w(t) = min(floor(t / discEvery) + 1, linEnd / discEvery) / (linEnd / discEvery). Weights depend only on the global
  // iteration index, so data-parallel workers (stride = number of workers, t = base t + stride x local iterations) apply
  // exactly the schedule of one process and their sums stay additive (merge.js). The old in-place discount ignored
  // workers (worker=1 disabled it), which is why merged runs lost to single runs (research/m1-blueprint-design.md 6.2).
  this.linW = !!o.linW; this.stride = o.stride || 1; this.wt = 1;
  this.pruneStart = o.pruneStart === undefined ? Infinity : o.pruneStart;
  this.pruneC = o.pruneC === undefined ? -1e9 : o.pruneC; this.rFloor = o.rFloor === undefined ? -1.03e9 : o.rFloor;
  this.rng = o.rng; this.nodesVisited = 0;
  this.sig = new Float64Array(16 * 64); // per-depth scratch strategy rows
  this.vb = []; for (var d = 0; d < 64; d++) this.vb.push(new Float64Array(16)); // per-depth action values
  this.bk = [new Int32Array(4), new Int32Array(4)]; // buckets [player][street], set by the deal
  this.res = 0; // showdown: +1 player 0 wins, -1 player 1 wins, 0 tie
}
/* regret-matching strategy of row (off, A) into this.sig at depth d */
BPMC.prototype.strat = function (off, A, d) {
  var R = this.R, sg = this.sig, base = d * 16, tot = 0, a, x;
  for (a = 0; a < A; a++) { x = R[off + a]; if (x > 0) tot += x; }
  if (tot > 0) for (a = 0; a < A; a++) { x = R[off + a]; sg[base + a] = x > 0 ? x / tot : 0; }
  else for (a = 0; a < A; a++) sg[base + a] = 1 / A;
  return base;
};
BPMC.prototype.util = function (n, i) {
  var G = this.G, k = G.kind[n], share;
  if (k === 1) share = G.w[n] === i ? 1 : 0;
  else share = this.res === 0 ? 0.5 : ((this.res > 0) === (i === 0) ? 1 : 0);
  return (i === 0 ? G.base0[n] : G.base1[n]) + share * G.T[n];
};
BPMC.prototype.trav = function (n, i, d, prune) {
  var G = this.G, k = G.kind[n];
  this.nodesVisited++;
  if (k === 1 || k === 2) return this.util(n, i);
  if (k === 3) return this.trav(G.kid[G.ka[n]], i, d, prune);
  var p = G.p[n], A = G.nA[n], off = G.off[n] + this.bk[p][G.st[n]] * A, sb = this.strat(off, A, d), sg = this.sig, ka = G.ka[n], a;
  if (p === i) {
    var vals = this.vb[d], v = 0, river = G.st[n] === 3, R = this.R, skip = null;
    for (a = 0; a < A; a++) {
      if (prune && !river && !G.termKid[ka + a] && R[off + a] < this.pruneC) { (skip || (skip = new Uint8Array(A)))[a] = 1; continue; }
      vals[a] = this.trav(G.kid[ka + a], i, d + 1, prune);
      v += sg[sb + a] * vals[a];
    }
    for (a = 0; a < A; a++) {
      if (skip && skip[a]) continue;
      var r = R[off + a] + this.wt * (vals[a] - v);
      R[off + a] = r < this.rFloor ? this.rFloor : r;
    }
    return v;
  }
  // opponent: accumulate the average strategy, sample one action
  var S = this.S, tot = 0;
  var wt = this.wt;
  for (a = 0; a < A; a++) S[off + a] += wt * sg[sb + a];
  var u = this.rng.next(), pick = A - 1;
  for (a = 0; a < A; a++) { u -= sg[sb + a]; if (u <= 0) { pick = a; break; } }
  return this.trav(G.kid[ka + pick], i, d + 1, prune);
};
/* one iteration: deal(this) sets this.bk and this.res (a fresh deal per traverser, as in Pluribus' per-traverser sampling) */
BPMC.prototype.iter = function (deal) {
  this.t += this.stride;
  if (this.linW && this.discEvery && this.linEnd) { var KE = Math.max(1, this.linEnd / this.discEvery); this.wt = Math.min(Math.floor(this.t / this.discEvery) + 1, KE) / KE; }
  var prune = this.t > this.pruneStart && this.rng.next() < 0.95;
  for (var i = 0; i < 2; i++) { deal(this); this.trav(this.G.root, i, 0, prune); }
  if (!this.linW && this.discEvery && this.t <= this.linEnd && this.t % this.discEvery === 0) {
    var kk = this.t / this.discEvery, f = kk / (kk + 1), R = this.R, S = this.S;
    for (var j = 0; j < R.length; j++) { R[j] *= f; S[j] *= f; }
  }
};
/* average strategy of a row (falls back to uniform when never reached) */
BPMC.prototype.avg = function (n, b, out) {
  var G = this.G, A = G.nA[n], off = G.off[n] + b * A, S = this.S, tot = 0, a;
  out = out || new Float64Array(A);
  for (a = 0; a < A; a++) tot += S[off + a];
  for (a = 0; a < A; a++) out[a] = tot > 0 ? S[off + a] / tot : 1 / A;
  return out;
};
/* current (regret-matching) strategy of a row */
BPMC.prototype.cur = function (n, b, out) {
  var G = this.G, A = G.nA[n], off = G.off[n] + b * A, R = this.R, tot = 0, a;
  out = out || new Float64Array(A);
  for (a = 0; a < A; a++) if (R[off + a] > 0) tot += R[off + a];
  for (a = 0; a < A; a++) out[a] = tot > 0 ? Math.max(0, R[off + a]) / tot : 1 / A;
  return out;
};
/* convergence proxy: mean over visited rows of the positive regret sum / t (the average-regret bound driver) */
BPMC.prototype.regretStats = function () {
  var G = this.G, R = this.R, S = this.S, rows = 0, visited = 0, pos = 0;
  for (var n = 0; n < G.N; n++) {
    if (G.kind[n] !== 0) continue;
    var A = G.nA[n], nb = G.nb[G.st[n]];
    for (var b = 0; b < nb; b++) {
      var off = G.off[n] + b * A, m = 0, s = 0;
      for (var a = 0; a < A; a++) { if (R[off + a] > m) m = R[off + a]; s += S[off + a]; }
      rows++; if (s > 0) { visited++; pos += m; }
    }
  }
  return { rows: rows, visited: visited, meanMaxPosRegret: visited ? pos / visited / Math.max(1, this.t) : 0 };
};
