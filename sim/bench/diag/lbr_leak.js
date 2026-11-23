/* LBR leak test: does anything LBR computes depend on Elite's real hole cards other than through Elite's public actions?
   jsc sim/bench/diag/lbr_leak.js -- mode=ref hands=40 seed=5 > ref.jsonl          (normal play, logs actions + LBR trace)
   jsc sim/bench/diag/lbr_leak.js -- mode=swap in=ref.jsonl > swap.jsonl       (separate process: same deals, Elite's hole
        cards replaced by a random combo X (disjoint from LBR's cards and the board) from the deal until just before the
        hand's last action; Elite still decides with X (so its stores, solves, forced re-solves and RNG see X), but the
        reference action is applied; the real cards are put back before the last action, so the showdown and every
        later hand's public history are identical)
   jsc sim/bench/diag/lbr_leak.js -- mode=cmp a=ref.jsonl b=swap.jsonl
   Every LBR likelihood vector, fold-probability vector and action EV must then be bit-identical: LBR may only learn
   about Elite's cards through the public action sequence. Runs in separate processes so no module-level cache is shared. */
load('sim/bench/lib.js');
load('sim/bench/lbr.js');
(function () {
  var A = BENCH.args, P = BENCH.loadAll(), C = P.Cards, MODE = A.mode || 'ref';
  if (A.ctrl === '1') globalThis.LBR_LEAK_CTRL = true; // negative control: LBR reads the forced decision solve (must be detected)
  if (MODE === 'cmp') {
    var la = read(A.a).trim().split('\n').map(JSON.parse), lb = read(A.b).trim().split('\n').map(JSON.parse);
    var n = 0, bad = 0, maxd = 0, firstBad = null, kinds = {};
    for (var i = 0; i < Math.min(la.length, lb.length); i++) {
      var ta = la[i].trace, tb = lb[i].trace;
      if (ta.length !== tb.length) { bad++; if (!firstBad) firstBad = { hand: i, why: 'trace length ' + ta.length + ' vs ' + tb.length }; continue; }
      for (var j = 0; j < ta.length; j++) {
        n++; kinds[ta[j].k] = (kinds[ta[j].k] || 0) + 1;
        var d = 0; for (var q = 0; q < ta[j].v.length; q++) d = Math.max(d, Math.abs(ta[j].v[q] - tb[j].v[q]));
        if (ta[j].v.length !== tb[j].v.length) d = Infinity;
        if (ta[j].a && JSON.stringify(ta[j].a) !== JSON.stringify(tb[j].a)) d = Infinity;
        if (d > 0) { bad++; if (!firstBad) firstBad = { hand: i, entry: j, k: ta[j].k, idx: ta[j].i, d: d }; }
        maxd = Math.max(maxd, d);
      }
    }
    print(JSON.stringify({ hands: Math.min(la.length, lb.length), entries: n, kinds: kinds, differing: bad, maxAbsDiff: maxd, firstBad: firstBad }));
    return;
  }
  var SEED = +(A.seed || 5), HANDS = +(A.hands || 40), DEPTH = +(A.depth || 20), SET = A.set || 'fcpa';
  var ref = MODE === 'swap' ? read(A['in']).trim().split('\n').map(JSON.parse) : null;
  if (ref) HANDS = ref.length;
  var E = 0, L = 1, lbr = null;
  var g = BENCH.makeGame({ seats: [{ tier: 'elite', arch: A.arch || null }, { factory: function (P, seat, gm) { return (lbr = LBR.make(SET, P, seat, gm, BENCH.mix(SEED, 77))); }, name: 'lbr' }],
    seed: BENCH.mix(SEED, 1), depth: DEPTH, scale: 0.35, eliteBench: { iterCap: true, capScale: +(A.caps || 0.35) } });
  var xr = new P.RNG(BENCH.mix(SEED, 999)), lines = [];
  for (var k = 0; k < HANDS; k++) {
    BENCH.prepHand(g, k % 2, DEPTH, BENCH.mix(SEED, k + 1));
    globalThis.LBR_TRACE = [];
    g.startHand();
    var h = g.state.hand, real = h.holes[E].slice(), R = ref ? ref[k] : null, guard = 0, idx = 0;
    if (R) {
      if (R.eh.join() !== real.join() || R.lh.join() !== h.holes[L].join()) throw new Error('deal mismatch at hand ' + k + ' ' + JSON.stringify([R.eh, real, R.lh, h.holes[L]]));
      var used = {}; R.lh.concat(R.board).forEach(function (c) { used[c] = 1; });
      var x;
      do { x = xr.int(C.NCOMBO); } while (used[C.COMBO_A[x]] || used[C.COMBO_B[x]] || x === C.comboIndex(real[0], real[1]));
      h.holes[E] = [C.COMBO_A[x], C.COMBO_B[x]];
    }
    var acts = [];
    while (!h.done && guard++ < 400) {
      var seat = g.toAct(), action;
      if (seat === L) action = lbr.act(g, seat);
      else { var d = g.decideBot(); action = R ? R.acts[idx] : d.action; }
      if (R && JSON.stringify(action) !== JSON.stringify(R.acts[idx])) { debug('DIVERGED: hand ' + k + ' action ' + idx + ' ' + JSON.stringify(action) + ' vs ' + JSON.stringify(R.acts[idx])); R = null; }
      lbr.observe(g, seat, action);
      if (R && idx === R.acts.length - 1) h.holes[E] = real; // real cards back before the hand-ending action
      acts.push(action); idx++;
      g.apply(action);
    }
    g.dayLog.length = 0;
    lines.push(JSON.stringify({ hand: k, eh: real, lh: h.holes[L], board: h.board, acts: acts, trace: globalThis.LBR_TRACE }));
  }
  print(lines.join('\n'));
})();
