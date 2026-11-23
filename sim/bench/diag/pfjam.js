/* Preflop jam hole (research/elite-diagnosis.md "Preflop jam hole"): Elite's response to an all-in at each heads-up
   vs-jam node, against the 5-max chart's own vs-jam node and an exact heads-up push/fold Nash solve.
   jsc sim/bench/diag/pfjam.js -- depth=20 [jo=N jx=X jsp=sum,n]  (jo/jx: the opponent's preflop jam stats as Elite's
   profile would hold them after N opportunities with X jams at the node's raise level; default: no sample)

   Lines (HU, 5-max chart with three folds in front): O = opponent, E = Elite
     fffa    O (SB) jams first in, E (BB) calls or folds
     fffca   E (SB) limps, O (BB) jams
     fffra   E (SB) opens (chart size), O (BB) jams
     fffcra  O (SB) limps, E (BB) raises, O jams
   For each line: share of hands Elite calls with (combo-weighted), the chart node's call share, the class-level
   disagreement, and the jammer's gain from best-responding (jam-or-fold given the line) against Elite's call policy
   minus the same against the chart's call policy (bb per jam opportunity).
   jn=<key>@<bucket>:<n>:<jams>[;...] sets the per-node jam counts of chartCallOff (e.g. jn=fff@m:30:17).
   With nash=1 also prints the HU push/fold Nash (SB jam / BB call) at the depth. */
load('sim/bench/lib.js');
(function () {
  var P = BENCH.loadAll(), A = BENCH.args, C = P.Cards, R = P.Ranges, En = P.Engine;
  var DEPTH = +(A.depth || 20), BB = 50;
  if (A.old === '1') P.Elite.CONFIG.pfJamChart = false; // old=1: the pre-fix range-vs-hand call-off (allInCall)
  var eArch = A.arch || P.Archetypes.BY_TIER.elite[0];
  var dummy = { factory: function () { return { act: function () { return { type: 'fold' }; } }; }, name: 'dummy' };
  var M = new Float64Array(169 * 169);
  for (var i = 0; i < 169; i++) { var one = new Float32Array(169); for (var j = 0; j < 169; j++) { one[j] = 1; M[i * 169 + j] = R.eqVsClassWeights(i, one); one[j] = 0; } }
  var W = C.CLASS_COMBOS;
  function pairW(i, j) { // combo pairs (i, j) with no shared card
    if (i !== j) { var n = 0, L1 = C.CLASS_COMBO_LIST[i], L2 = C.CLASS_COMBO_LIST[j]; for (var a = 0; a < L1.length; a++) for (var b = 0; b < L2.length; b++) { var x = L1[a], y = L2[b]; if (C.COMBO_A[x] !== C.COMBO_A[y] && C.COMBO_A[x] !== C.COMBO_B[y] && C.COMBO_B[x] !== C.COMBO_A[y] && C.COMBO_B[x] !== C.COMBO_B[y]) n++; } return n; }
    return C.CLASS_PAIR[i] ? 6 : C.CLASS_SUITED[i] ? 12 : 12 * 6; // rough same-class count
  }
  var PW = new Float64Array(169 * 169);
  for (i = 0; i < 169; i++) for (j = 0; j < 169; j++) PW[i * 169 + j] = pairW(i, j);

  function setup(line) { // returns { g, e } with the line applied up to the point where E faces the jam
    var eSeat = 0, oSeat = 1, eSB = line === 'fffca' || line === 'fffra';
    var g = BENCH.makeGame({ seats: [{ tier: 'elite', arch: eArch }, dummy], seed: 7, depth: DEPTH, scale: 0.35, eliteBench: { iterCap: true, capScale: 0.35 } });
    // HU: prepHand(g, btn): btn = sb
    BENCH.prepHand(g, eSB ? eSeat : oSeat, DEPTH, 12345);
    g.startHand();
    var h = g.state.hand;
    if ((h.sbSeat === eSeat) !== eSB) throw new Error('seat setup ' + h.sbSeat);
    var st = g.state;
    function L() { return En.legal(st); }
    var seq = { fffa: ['Oa'], fffca: ['Ec', 'Oa'], fffra: ['Er', 'Oa'], fffcra: ['Oc', 'Er', 'Oa'] }[line];
    seq.forEach(function (t) {
      var l = L(), a = t[1] === 'c' ? { type: l.toCall > 0 ? 'call' : 'check' } : t[1] === 'a' ? { type: 'raise', to: l.maxTo } : null;
      if (t[1] === 'r') { var ch = P.Elite.chart(false, DEPTH, line === 'fffra' ? 'fff' : 'fffc'), r = ch.near.acts.filter(function (x) { return x.t === 'r'; })[0]; a = { type: 'raise', to: Math.round(r.to * BB) }; }
      g.apply(a);
    });
    if (h.toAct !== eSeat) throw new Error('E not to act');
    return { g: g, e: eSeat, o: oSeat };
  }
  function eliteCall(line, prof) { // Elite's call probability per class at the line
    var s = setup(line), g = s.g, h = g.state.hand, out = new Float64Array(169);
    if (prof) { var pr = P.Elite.prof(g.worldFor(s.e), s.o); for (var k in prof) pr[k] = prof[k]; }
    var oh = h.holes[s.o];
    for (var c = 0; c < 169; c++) {
      var list = C.CLASS_COMBO_LIST[c], combo = -1;
      for (var q = 0; q < list.length; q++) { var x = list[q]; if (C.COMBO_A[x] !== oh[0] && C.COMBO_A[x] !== oh[1] && C.COMBO_B[x] !== oh[0] && C.COMBO_B[x] !== oh[1]) { combo = x; break; } }
      h.holes[s.e] = [C.COMBO_A[combo], C.COMBO_B[combo]];
      var rs = g.aiRng.s, d = P.Elite.decide(g.bots[s.e], g.eliteView(s.e)); g.aiRng.s = rs;
      out[c] = d.meta.probs.call !== undefined ? d.meta.probs.call : (d.action.type === 'call' ? 1 : 0);
      if (c === 0) print('  path ' + d.meta.path + ' notes ' + (d.meta.notes || []).join('; '));
    }
    return out;
  }
  function chartAt(key) { var ch = P.Elite.chart(false, DEPTH, key); var o = []; for (var c = 0; c < 169; c++) o.push(ch.probs(c)); return o; }
  // pot geometry per line, in bb: what the jammer wins uncontested (net vs folding), and the all-in pot / stake
  function geom(line) {
    var S = DEPTH;
    // jammer: invested before the jam (inv), its fold value = -inv; caller's investment before facing the jam (cinv)
    return { fffa: { inv: 0.5, cinv: 1 }, fffca: { inv: 1, cinv: 1 }, fffra: { inv: 1, cinv: 3 }, fffcra: { inv: 1, cinv: 3.5 } }[line] || null;
  }
  function jammerRange(line) { // the chart's own jam range at the line (class weights), from its reach
    var keyBefore = { fffa: 'fff', fffca: 'fffc', fffra: 'fffr', fffcra: 'fffcr' }[line], pre = chartAt(keyBefore), w = new Float64Array(169);
    var lim = line === 'fffcra' ? chartAt('fff') : null;
    for (var c = 0; c < 169; c++) w[c] = pre[c].a * (lim ? lim[c].c : 1);
    return w;
  }
  /* jammer's EV per class (net bb, relative to the start of the hand) of jamming against a caller policy call[169],
     with the caller's range at the node cw[169] (class weights before the jam) */
  function jamEV(line, call, cw) {
    var gm = geom(line), S = DEPTH, ev = new Float64Array(169);
    for (var i = 0; i < 169; i++) {
      var t = 0, v = 0;
      for (var j = 0; j < 169; j++) {
        var m = cw[j] * PW[i * 169 + j]; if (m <= 0) continue;
        t += m;
        v += m * (call[j] * (M[i * 169 + j] * 2 * S - S) + (1 - call[j]) * gm.cinv);
      }
      ev[i] = t > 0 ? v / t : 0;
    }
    return ev;
  }
  function callerRange(line) { // the caller's range on reaching the node (chart)
    var w = new Float64Array(169), c;
    if (line === 'fffa') { for (c = 0; c < 169; c++) w[c] = 1; return w; }
    var pre = chartAt(line === 'fffcra' ? 'fffc' : 'fff');
    var t = line === 'fffca' ? 'c' : 'r';
    for (c = 0; c < 169; c++) w[c] = pre[c][t];
    return w;
  }
  function share(call, cw) { var s = 0, t = 0; for (var c = 0; c < 169; c++) { s += W[c] * cw[c] * call[c]; t += W[c] * cw[c]; } return s / t; }
  function eqVs(cls, jw) { var s = 0, t = 0; for (var j = 0; j < 169; j++) { var m = jw[j] * PW[cls * 169 + j]; s += m * M[cls * 169 + j]; t += m; } return t > 0 ? s / t : 0.5; }
  // best response of the caller to a jam range (call iff eq * 2S - S >= -cinv)
  function brCall(line, jw) { var gm = geom(line), S = DEPTH, o = new Float64Array(169); for (var c = 0; c < 169; c++) o[c] = eqVs(c, jw) * 2 * S - S >= -gm.cinv ? 1 : 0; return o; }

  var prof = null;
  if (A.jn) { prof = { jn: {} }; A.jn.split(';').forEach(function (e) { var q = e.split(':'); prof.jn[q[0]] = [+q[1], +q[2]]; }); } // e.g. jn=fff@m:30:17
  if (A.jo) { var L2 = +(A.lvl || 0); prof = { jo: [0, 0, 0], jx: [0, 0, 0] }; prof.jo[L2] = +A.jo; prof.jx[L2] = +(A.jx || 0); if (A.jsp) prof.jsp = A.jsp.split(',').map(Number); }
  var out = {};
  ['fffa', 'fffca', 'fffra', 'fffcra'].forEach(function (line) {
    print('== ' + line + ' depth ' + DEPTH + (prof ? ' prof ' + JSON.stringify(prof) : ''));
    if (!P.Elite.chart(false, DEPTH, line) || !P.Elite.chart(false, DEPTH, line.slice(0, -1)).near.acts.some(function (x) { return x.t === 'a'; }) || (line.indexOf('r') >= 0 && !P.Elite.chart(false, DEPTH, line.slice(0, line.indexOf('r'))).near.acts.some(function (x) { return x.t === 'r'; }))) { print('  not on the chart at this depth'); return; }
    var e = eliteCall(line, prof), ch = chartAt(line), chc = ch.map(function (x) { return x.c; });
    var cw = callerRange(line), jw = jammerRange(line), br = brCall(line, jw);
    var gm = geom(line);
    var evE = jamEV(line, e, cw), evC = jamEV(line, chc, cw);
    // jammer's gain from jamming the classes where jamming beats folding, vs Elite and vs the chart (bb per hand dealt)
    var gE = 0, gC = 0, tw = 0, jamE = 0, jamC = 0;
    for (var c = 0; c < 169; c++) { tw += W[c]; var fe = -gm.inv; gE += W[c] * Math.max(0, evE[c] - fe); gC += W[c] * Math.max(0, evC[c] - fe); if (evE[c] > fe) jamE += W[c]; if (evC[c] > fe) jamC += W[c]; }
    var dis = [];
    for (c = 0; c < 169; c++) if (Math.abs(e[c] - chc[c]) > 0.25 && cw[c] > 0.05) dis.push(C.CLASS_LABEL[c] + ' E' + e[c].toFixed(2) + '/ch' + chc[c].toFixed(2));
    print('  chart jam share at the node before: ' + (share(jw.map ? Array.prototype.slice.call(jw).map(function () { return 1; }) : null, jw) * 0 + (function () { var s = 0, t = 0; for (var c2 = 0; c2 < 169; c2++) { s += W[c2] * jw[c2]; t += W[c2] * (line === 'fffcra' ? chartAt('fff')[c2].c : 1); } return s / t; })()).toFixed(3));
    print('  call share of caller range: Elite ' + share(e, cw).toFixed(3) + '  chart ' + share(chc, cw).toFixed(3) + '  BR-to-chart-jam-range ' + share(br, cw).toFixed(3));
    print('  jam-or-fold BR gain over folding, bb per dealt hand: vs Elite ' + (gE / tw).toFixed(3) + ' (jams ' + (jamE / tw).toFixed(2) + ')  vs chart ' + (gC / tw).toFixed(3) + ' (jams ' + (jamC / tw).toFixed(2) + ')');
    print('  disagreements (|dp|>0.25): ' + dis.length + ' ' + dis.slice(0, 40).join(', '));
    out[line] = { elite: Array.prototype.map.call(e, function (x) { return +x.toFixed(3); }), chart: chc.map(function (x) { return +x.toFixed(3); }) };
  });
  if (A.nash === '1') { // HU push/fold Nash at DEPTH (SB jam / BB call), chip EV, CFR+ on 169 x 169 classes
    var S = DEPTH, jam = new Float64Array(169), call = new Float64Array(169), it;
    // exact: alternate best responses with averaging (fictitious play), converges for this 2-player zero-sum game
    jam.fill(1); call.fill(0); var aj = new Float64Array(169), ac = new Float64Array(169);
    for (it = 1; it <= 3000; it++) {
      var bj = new Float64Array(169), bc = new Float64Array(169);
      for (i = 0; i < 169; i++) { var v1 = 0, t1 = 0; for (j = 0; j < 169; j++) { var m1 = PW[i * 169 + j]; t1 += m1; v1 += m1 * (call[j] * (M[i * 169 + j] * 2 * S - S) + (1 - call[j])); } bj[i] = v1 / t1 > -0.5 ? 1 : 0; }
      for (j = 0; j < 169; j++) { var v2 = 0, t2 = 0; for (i = 0; i < 169; i++) { var m2 = PW[i * 169 + j] * jam[i]; t2 += m2; v2 += m2 * M[j * 169 + i]; } bc[j] = t2 > 0 && (v2 / t2) * 2 * S - S > -1 ? 1 : 0; }
      for (i = 0; i < 169; i++) { jam[i] += (bj[i] - jam[i]) / (it + 1); call[i] += (bc[i] - call[i]) / (it + 1); }
    }
    var js = 0, cs = 0, tt = 0; for (i = 0; i < 169; i++) { js += W[i] * jam[i]; cs += W[i] * call[i]; tt += W[i]; }
    print('== Nash push/fold HU ' + S + 'bb: SB jams ' + (js / tt).toFixed(3) + ', BB calls ' + (cs / tt).toFixed(3));
    var ef = eliteCall('fffa', prof), chf = chartAt('fffa').map(function (x) { return x.c; }), d1 = [], d2 = [];
    for (i = 0; i < 169; i++) { if (Math.abs(call[i] - chf[i]) > 0.3) d1.push(C.CLASS_LABEL[i] + ' N' + call[i].toFixed(2) + '/ch' + chf[i].toFixed(2)); if (Math.abs(call[i] - ef[i]) > 0.3) d2.push(C.CLASS_LABEL[i] + ' N' + call[i].toFixed(2) + '/E' + ef[i].toFixed(2)); }
    print('  BB call vs SB jam: chart ' + share(chf, new Float64Array(169).fill(1)).toFixed(3) + ', Elite ' + share(ef, new Float64Array(169).fill(1)).toFixed(3));
    print('  Nash vs chart (|d|>0.3): ' + d1.join(', '));
    print('  Nash vs Elite (|d|>0.3): ' + d2.join(', '));
    // exploitability of each BB call policy vs a jam/fold SB best response (bb per SB hand), relative to Nash value
    function sbBR(cp) { var g0 = 0, t0 = 0; for (var i2 = 0; i2 < 169; i2++) { var v3 = 0, t3 = 0; for (var j2 = 0; j2 < 169; j2++) { var m3 = PW[i2 * 169 + j2]; t3 += m3; v3 += m3 * (cp[j2] * (M[i2 * 169 + j2] * 2 * S - S) + (1 - cp[j2])); } g0 += W[i2] * Math.max(-0.5, v3 / t3); t0 += W[i2]; } return g0 / t0; }
    print('  SB jam/fold best-response value (bb/hand): vs Nash BB ' + sbBR(call).toFixed(3) + ', vs chart BB ' + sbBR(chf).toFixed(3) + ', vs Elite BB ' + sbBR(ef).toFixed(3));
  }
  if (A.json) print(JSON.stringify(out));
})();
