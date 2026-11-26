/* M1 parallel training: merge worker checkpoints that all started from one base (train.js worker=1 in=<base>).
   jsc sim/blueprint/merge.js -- base=<prefix> out=<prefix> w=<prefix1>,<prefix2>,... [disc=<factor applied after the merge>]
   Regrets and strategy sums are additive across samples, so the merged state is base + sum_k (worker_k - base) and
   t = base.t + sum_k (t_k - base.t): equivalent to one run whose iterations were interleaved with a delay of one round
   (the workers saw each other's updates only at the merge - the staleness of lock-free parallel MCCFR, made explicit).
   With no base (first round from scratch) base = zeros. Linear-CFR discounting is applied here (disc=k/(k+1)), not in the
   workers. */
['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/ai/bpabs.js'].forEach(function (f) { load(f); });
load('sim/blueprint/tables.js');
var args = {}; arguments.forEach(function (a) { var kv = a.split('='); args[kv[0]] = kv.slice(1).join('='); });
var W = args.w.split(','), base = args.base ? BPTables.loadCkpt(args.base) : null, first = BPTables.loadCkpt(W[0]);
var n = first.R.length, R = new Float32Array(n), S = new Float32Array(n), t0 = base ? base.meta.t : 0, t = t0, f = +(args.disc || 1), i;
if (base) { R.set(base.R); S.set(base.S); }
W.forEach(function (w, k) {
  var c = k === 0 ? first : BPTables.loadCkpt(w);
  if (c.R.length !== n) throw new Error('size mismatch ' + w);
  for (i = 0; i < n; i++) { R[i] += c.R[i] - (base ? base.R[i] : 0); S[i] += c.S[i] - (base ? base.S[i] : 0); }
  t += c.meta.t - t0;
});
if (f !== 1) for (i = 0; i < n; i++) { R[i] *= f; S[i] *= f; }
var meta = {}; for (var key in first.meta) meta[key] = first.meta[key];
meta.t = t; meta.merged = W; meta.base = args.base || null; meta.disc = f;
BPTables.saveCkpt(args.out, { R: R, S: S }, meta);
print('merged ' + W.length + ' workers: t ' + t0 + ' -> ' + t + ' -> ' + args.out);
