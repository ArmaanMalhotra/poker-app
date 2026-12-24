/* v3-solver: shared loader for the solver diagnostics (specs harvested by sv3_corpus.js). */
load('sim/bench/diag/common.js');
var P = DX.loadAll(), S = P.Solver;
['js/ai/bpabs.js', 'js/ai/bpleaf.js', 'js/ai/bp/bp20.js'].forEach(function (f) { load(f); });
var SV = {
  specs: function (files, st, max, off) { // at most max specs per (street, leaf, format) cell
    var out = [], used = {};
    files.split(',').forEach(function (f) { read(f).split('\n').forEach(function (l) {
      if (l.slice(0, 5) !== 'SPEC ') return;
      var o = JSON.parse(l.slice(5)), s = o.board.length - 2; if (st && s !== st) return;
      o.key = 'S' + s + ' ' + (s === 3 ? '-' : o.leaf) + ' ' + o.fmt; used[o.key] = (used[o.key] || 0) + 1;
      if (used[o.key] <= (off || 0) || used[o.key] > (off || 0) + (max || 1e9)) return;
      o.ranges = o.ranges.map(function (x) { return Float32Array.from(x); });
      if (o.gadget) { o.gadget.alt = Float64Array.from(o.gadget.alt); if (o.gadget.e) o.gadget.e = Float64Array.from(o.gadget.e); }
      out.push(o);
    }); });
    return out;
  },
  mk: function (o, x) { var sp = {}, k; for (k in o) sp[k] = o[k]; for (k in x) sp[k] = x[k]; sp.rng = new P.RNG(o.seed); return new S.Solver(sp); }
};
