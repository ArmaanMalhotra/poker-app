/* M1 parallel training: merge worker checkpoints that all started from one base (train.js worker=1 in=<base>).
   jsc sim/blueprint/merge.js -- base=<prefix> out=<prefix> w=<prefix1>,<prefix2>,... [disc=<factor applied after the merge>]
   Regrets and strategy sums are additive across samples, so the merged state is base + sum_k (worker_k - base) and
   t = base.t + sum_k (t_k - base.t): equivalent to one run whose iterations were interleaved with a delay of one round
   (the workers saw each other's updates only at the merge - the staleness of lock-free parallel MCCFR, made explicit).
   With no base (first round from scratch) base = zeros. Linear CFR: workers weight their updates by the global iteration
   index (mccfr.js linW), so nothing is discounted here (disc= stays available for experiments). */
['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/ai/bpabs.js'].forEach(function (f) { load(f); });
load('sim/blueprint/tables.js');
var args = {}; arguments.forEach(function (a) { var kv = a.split('='); args[kv[0]] = kv.slice(1).join('='); });
var W = args.w.split(','), base = args.base ? BPTables.loadCkpt(args.base) : null, first = BPTables.loadCkpt(W[0]);
var n = first.R.length, R = new Float64Array(n), S = new Float64Array(n), t0 = base ? base.meta.t : 0, t = t0, f = +(args.disc || 1), i;
if (base) { R.set(base.R); S.set(base.S); }
W.forEach(function (w, k) {
  var c = k === 0 ? first : BPTables.loadCkpt(w);
  if (c.R.length !== n) throw new Error('size mismatch ' + w);
  for (i = 0; i < n; i++) { R[i] += c.R[i] - (base ? base.R[i] : 0); S[i] += c.S[i] - (base ? base.S[i] : 0); }
  t += args.indep === '1' ? c.meta.t : c.meta.local !== undefined ? c.meta.local : c.meta.t - t0; // (workers advance t by stride per local iteration; indep=1: independent full runs, t = sum of their t)
});
// regret floor: workers clip at rFloor, so a merged regret below it (N workers' floors summed) would be clipped back up by
// every worker's first update next round and the N jumps of +(N-1)|floor| summed - a large spurious positive regret on
// actions that were heavily negative (the -19.9 bb/100 bug). Clamp the merged state at the same floor.
var FL = first.meta.rFloor !== undefined ? first.meta.rFloor : (args.rFloor !== undefined ? +args.rFloor : null), clamped = 0;
if (FL === null) throw new Error('merge: no rFloor in worker meta (pass rFloor=)');
for (i = 0; i < n; i++) if (R[i] < FL) { R[i] = FL; clamped++; }
if (f !== 1) for (i = 0; i < n; i++) { R[i] *= f; S[i] *= f; }
var meta = {}; for (var key in first.meta) meta[key] = first.meta[key];
meta.t = t; delete meta.local; meta.merged = W; meta.base = args.base || null; meta.disc = f;
BPTables.saveCkpt(args.out, { R: R, S: S }, meta);
print('merged ' + W.length + ' workers: t ' + t0 + ' -> ' + t + ' -> ' + args.out + ' (' + clamped + ' regrets clamped at the floor)');
