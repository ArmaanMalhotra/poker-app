/* v3-preflop: what Elite does with every hand class in a scripted preflop spot (the live decide() path, no evidence on anyone).
   spots are strings  "<n> <depth[,POS:depth..]> <hero POS> <actions>"  with actions in order from the first seat to act:
   f fold, c call/check, r<bb> raise to, a all-in. POS: UTG.. HJ CO BTN SB BB (heads-up SB BB).
   jsc sim/bench/diag/pfspots.js -- set=human [econf=key:json;key:json] [ante=0] [grid=1]
   Library use: load it with PFS_LIB = 1 set, then PFS.run(spot). */
load('sim/bench/diag/common.js');
var PFS = (function () {
  var P = DX.loadAll(), En = P.Engine, C = P.Cards, A = DX.args;
  P.EliteBench = { iterCap: true };
  (A.econf || '').split(';').forEach(function (kv) { var i = kv.indexOf(':'); if (i < 0) return; var k = kv.slice(0, i), v = kv.slice(i + 1); try { v = JSON.parse(v); } catch (e) { /* string */ }
    if (v && typeof v === 'object' && P.Elite.CONFIG[k] && typeof P.Elite.CONFIG[k] === 'object') { for (var q in v) P.Elite.CONFIG[k][q] = v[q]; } else P.Elite.CONFIG[k] = v; });
  function names(n) { return n === 2 ? ['SB', 'BB'] : ['UTG', 'UTG1', 'UTG2', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'].slice(-n); }
  var CLS = {}, REP = [];
  (function () { var R = '23456789TJQKA'; for (var k = 0; k < C.NCOMBO; k++) { var c = C.COMBO_CLASS[k]; if (!REP[c]) REP[c] = [C.COMBO_A[k], C.COMBO_B[k]]; }
    for (var c2 = 0; c2 < 169; c2++) CLS[R[C.CLASS_HI[c2]] + R[C.CLASS_LO[c2]] + (C.CLASS_PAIR[c2] ? '' : C.CLASS_SUITED[c2] ? 's' : 'o')] = c2; })();
  function setup(spot, ante) {
    var w = spot.trim().split(/\s+/), n = +w[0], ds = w[1].split(','), hero = w[2], acts = w[3] && w[3] !== '-' ? w[3].split(',') : [], nm = names(n), depth = {};
    nm.forEach(function (x) { depth[x] = +ds[0]; }); ds.slice(1).forEach(function (x) { var kv = x.split(':'); depth[kv[0]] = +kv[1]; });
    var tiers = []; for (var i = 0; i < n; i++) tiers.push('elite');
    var g = new P.Game({ mode: 'sim', seed: 5, humanSeat: -1, tiers: tiers, trialScale: 1, sb: 25, bb: 50, ante: ante || 0, startStack: 5000 });
    g.startHand();
    var st = g.state, h = st.hand, seatOf = {}, s = h.bbSeat, k = 0;
    if (n === 2) { seatOf.SB = h.sbSeat; seatOf.BB = h.bbSeat; }
    else for (k = 1; k <= n; k++) seatOf[nm[k - 1]] = (h.bbSeat + k) % n;
    nm.forEach(function (x) { var q = seatOf[x], ch = Math.round(depth[x] * st.bb); h.startStacks[q] = ch; st.seats[q].stack = ch - h.p[q].total; });
    acts.forEach(function (a) {
      var q = h.toAct, L = En.legal(st);
      var act = a === 'f' ? { type: 'fold' } : a === 'c' ? { type: L.toCall > 0 ? 'call' : 'check' } : a === 'a' ? { type: 'raise', to: L.maxTo } : { type: 'raise', to: Math.round(+a.slice(1) * st.bb) };
      if (a === 'a' && L.toCall >= L.stack) act = { type: 'call' };
      En.act(st, act);
    });
    if (h.toAct !== seatOf[hero]) throw new Error('hero ' + hero + ' is not to act in "' + spot + '" (seat ' + h.toAct + ')');
    return { g: g, seat: seatOf[hero], st: st };
  }
  function run(spot, ante) { // -> { p: 169 x [fold, call/check, raise, allin], path, to, notes }
    var X = setup(spot, ante), h = X.st.hand, g = X.g, bot = g.bots[X.seat], out = { p: [], path: {}, to: null, notes: '' }, orig = h.holes[X.seat].slice();
    for (var c = 0; c < 169; c++) {
      h.holes[X.seat] = REP[c].slice();
      var d = P.Elite.decide(bot, g.eliteView(X.seat)), pr = d.meta.probs || {}, path = d.meta.path || '?';
      out.path[path] = (out.path[path] || 0) + 1;
      if (Array.isArray(pr)) pr = {};
      var v = [pr.fold || 0, (pr.call || 0) + (pr.check || 0), pr.raise || 0, pr.allin || 0], t = v[0] + v[1] + v[2] + v[3];
      if (!(t > 0)) { var a = d.action; v = [a.type === 'fold' ? 1 : 0, a.type === 'call' || a.type === 'check' ? 1 : 0, 0, 0]; if (a.type === 'raise') v[a.to >= En.legal(X.st).maxTo ? 3 : 2] = 1; }
      if (d.action.type === 'raise' && d.action.to < En.legal(X.st).maxTo) out.to = d.action.to / X.st.bb;
      out.p.push(v); if (c === 1) out.notes = (d.meta.notes || []).join('; ');
    }
    h.holes[X.seat] = orig;
    return out;
  }
  function freq(p, w) { var o = [0, 0, 0, 0], t = 0; for (var c = 0; c < 169; c++) { var x = C.CLASS_COMBOS[c] * (w ? w[c] : 1); t += x; for (var a = 0; a < 4; a++) o[a] += x * p[c][a]; } return o.map(function (x) { return x / t; }); }
  var HANDS = (A.hands || 'AA QQ TT 77 44 AKs AQo AJs ATo A5s A5o KQs KJo KTs QJs JTs T9s 87s 54s K9o QTo J8s 97o 72o').split(' ');
  function fmt(v) { var L = 'FCRJ', s = ''; for (var a = 0; a < 4; a++) if (v[a] >= 0.05) s += L[a] + (v[a] > 0.95 ? '' : Math.round(v[a] * 100)); return s; }
  function show(spot, ante) {
    var r = run(spot, ante), f = freq(r.p);
    print(spot + (ante ? ' ante' : '') + '  | F ' + (100 * f[0]).toFixed(0) + ' C ' + (100 * f[1]).toFixed(0) + ' R ' + (100 * f[2]).toFixed(0) + (r.to ? '(' + r.to.toFixed(1) + ')' : '') + ' J ' + (100 * f[3]).toFixed(0) + ' | ' + Object.keys(r.path).map(function (k) { return k + ':' + r.path[k]; }).join(' '));
    print('    ' + HANDS.map(function (x) { return x + ' ' + fmt(r.p[CLS[x]]); }).join('  '));
    return r;
  }
  return { P: P, run: run, show: show, freq: freq, setup: setup, CLS: CLS, REP: REP, A: A, names: names };
})();
if (typeof PFS_LIB === 'undefined') {
  var SETS = {
    human: ['6 20 BB f,f,f,r2,f', '6 20 BB f,f,f,r3,f', '6 20 BB f,f,f,r4,f', '6 20 BB f,f,f,r5,f', '6 20 BTN f,f,r4,', '6 20 BTN f,r2.2,c', '6 20 BB f,r2.2,c,f,f', '6 20 BB f,r2.2,c,c,f', '6 20 SB f,r2.2,c,f', '6 20 BB r2.2,c,c,c,c',
      '6 20 BTN c,f,f', '6 20 BTN c,c,f', '6 20 BTN c,c,c', '6 20 SB c,c,f,f', '6 20 BB c,c,f,c,c', '6 20 BB f,f,f,f,c', '6 20 BTN c,f,f,r4,f,f,r9', '6 20 BTN c,f,f,r4,f,f,a',
      '6 20 CO f,f,r2.2,r4.4,f,f', '6 20 CO f,f,r2.2,f,f,r8', '6 20 CO f,f,r2.2,f,f,r5', '6 40 CO f,f,r2.2,f,f,r6', '6 40 CO f,f,r2.2,f,f,r12', '6 40 BB f,f,r2.2,f,f,r9,r20'],
    multi: ['5 20 BB r2.1,c,f,f', '5 20 BB f,r2.1,c,f', '5 20 SB f,r2.1,c', '4 20 BB r2.1,c,f', '7 20 BB f,f,r2.1,c,f,f', '6 20 BB f,r2.2,c,f,f', '6 20 BB f,r2.2,c,c,f', '5 40 BB r2.3,c,f,f', '6 100 BB f,r2.5,c,f,f', '6 100 BB f,r2.5,c,c,f', '6 100 BTN f,r2.5,c', '6 100 SB f,r2.5,c,f'],
    squeeze: ['6 20 BB f,r2.2,c,c,f', '6 20 HJ f,r2.2,c,c,f,r8', '6 20 CO f,r2.2,c,c,f,r8,f', '6 20 CO f,r2.2,c,c,f,r8,a', '6 20 BTN f,r2.2,c,c,f,r8,a,f', '6 20 BB f,r2.2,c,c,f,r8,a,f,f', '6 20 HJ f,r2.2,c,c,f,a', '6 20 CO f,r2.2,c,c,f,a,f', '6 20 BTN f,r2.2,c,c,f,a,f,f',
      '6 20 SB f,r2.2,c,a', '6 20 BB f,r2.2,c,a,f', '6 20 HJ f,r2.2,c,a,f,f', '6 20 BTN f,r2.2,a', '6 20 BB f,f,f,a,f', '6 20 BB f,f,f,a,a', '6 20 BB c,f,f,a,f', '6 20 UTG c,f,f,a,f,f', '6 20 UTG c,f,f,r4,f,f', '6 20 UTG c,c,f,r5,f,f', '6 20 BB c,f,f,r4,f', '6 40 BB f,r2.3,c,f,f', '6 40 HJ f,r2.3,c,f,f,r11', '6 40 CO f,r2.3,c,f,f,r11,f', '5 20 CO r2.1,f,f,f,r7', '5 20 UTG r2.1,c,f,f,a', '7 20 BTN f,f,r2.1,c'],
    stacks: ['6 20,BTN:6 BB f,f,f,a,f', '6 30,HJ:8 BB f,a,c,f,f', '6 30,HJ:8 BTN f,a,f', '6 30,HJ:8 BTN f,r2.2,f', '6 40,BB:8 BTN f,f,f', '6 40,SB:5,BB:5 BTN f,f,f', '6 20,BB:3 SB f,f,f,f', '6 40,CO:12 BB f,r2.2,a,f,f', '6 40,CO:12 HJ f,r2.2,a,f,f,f', '6 40,SB:10 CO f,f,r2.2,f,a,f'],
    hu: ['2 20 SB -', '2 20 BB r2.1', '2 20 BB r3', '2 20 BB c', '2 100 SB -', '2 100 BB r2.5', '2 100 SB r2.5,r10', '2 100 BB r2.5,r10,r23', '2 200 SB -', '2 200 BB r2.25', '2 200 BB r2.5', '2 200 BB r3', '2 200 BB r5', '2 200 BB r2', '2 200 SB r2.5,r11', '2 200 BB r2.5,r11,r25', '2 200 BB c']
  };
  (PFS.A.spot ? [PFS.A.spot.replace(/_/g, ' ')] : SETS[PFS.A.set || 'human']).forEach(function (s) { try { PFS.show(s.replace(/,$/, ''), +(PFS.A.ante || 0)); } catch (e) { print(s + '  ERROR ' + e); } });
}
