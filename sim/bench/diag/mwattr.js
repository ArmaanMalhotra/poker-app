/* Overnight (ov-multi): where does the target's AIVAT go at 6-max? jsc sim/bench/diag/mwattr.js -- <dup.js args>
   Runs dup.js unchanged and, for every target seat-hand, records its AIVAT value (bb) with:
     cat    the "deepest" postflop path class the target used in the hand (pre = no postflop decision; hu = heads-up solver;
            s3 = 3-way solver; fb4 = 4+-way fallback; fb3a = 3-way fallback because someone is all-in; fb3o = 3-way off-path;
            fb3b = 3-way budget; fbo = any other postflop fallback)
     flopN  players dealt the flop (0 if no flop), tIn = target saw the flop, pos = target position (0 = BTN, 1 = SB, 2 = BB, 3.. = UTG..)
     pre    preflop path tags of the target (first one)
   Prints the dup.js JSON line (with res.attr = rows [cat, flopN, tIn, pos, aiv, prePath, nPostDec]) and a summary table "ATTR ...". */
load('sim/bench/lib.js');
load('sim/bench/scripted.js');
load('sim/bench/lbr.js');
var __AT = { rows: [], cur: null, ms: {} }, __SHOW = null;
function __atDec(g, seat, d, ms) {
  var h = g.state.hand, pth = (d && d.meta && d.meta.path) || '?';
  var live = 0; for (var q = 0; q < h.p.length; q++) if (h.p[q].inHand && !h.p[q].folded) live++;
  var tk = pth + (h.street ? '|s' + h.street + '|n' + live : ''), tm = __AT.ms[tk] || (__AT.ms[tk] = { n: 0, s: 0, mx: 0 });
  tm.n++; tm.s += ms; if (ms > tm.mx) tm.mx = ms;
  if (__SHOW && __SHOW.test(pth)) { // show=<regex>: print the target's decisions on matching paths
    var C = Poker.Cards, hole = h.holes[seat], L = Poker.Engine.legal(g.state);
    print('SHOW ' + pth + ' hand ' + h.id + ' st' + h.street + ' live ' + live + ' ' + C.cardStr(hole[0]) + C.cardStr(hole[1]) + ' | ' + h.board.map(C.cardStr).join(' ') +
      ' pot ' + (L.pot / g.state.bb).toFixed(1) + 'bb toCall ' + (L.toCall / g.state.bb).toFixed(1) + 'bb stack ' + (g.state.seats[seat].stack / g.state.bb).toFixed(1) + 'bb -> ' + d.action.type + (d.action.to ? ' ' + (d.action.to / g.state.bb).toFixed(1) : '') + ' ' + JSON.stringify(d.meta.probs));
  }
  if (!__AT.cur || __AT.cur.id !== h.id) __AT.cur = { id: h.id, cls: 'pre', pre: null, npd: 0 };
  var c = __AT.cur;
  if (h.street === 0) { if (!c.pre) c.pre = pth; return; }
  c.npd++;
  var rank = { pre: 0, hu: 1, s3: 2, sN: 3, fb3b: 4, fb3o: 5, fb3a: 6, fbo: 7, fb4: 8 };
  var k = /^post:solver3/.test(pth) ? 's3' : /^post:solverN/.test(pth) ? 'sN' : /^post:solver/.test(pth) ? 'hu' : /multiway4/.test(pth) ? 'fb4' : /multiway-allin/.test(pth) ? 'fb3a'
    : /3way-offpath/.test(pth) ? 'fb3o' : /3way-budget/.test(pth) ? 'fb3b' : 'fbo';
  if (rank[k] > rank[c.cls]) c.cls = k;
}
function __atHand(h, r, aiv) {
  var c = __AT.cur && __AT.cur.id === h.id ? __AT.cur : { cls: 'pre', pre: null, npd: 0 };
  var N = h.p.length, flopN = 0, tIn = 0;
  if (h.board.length >= 3) {
    // players still in at the first flop deal
    var folded = {}, seen = false;
    for (var i = 0; i < h.actions.length; i++) { var a = h.actions[i]; if (a.type === 'deal' && a.street === 1) { seen = true; break; } if (a.type === 'fold') folded[a.seat] = 1; }
    for (var s = 0; s < N; s++) if (h.p[s].inHand && !folded[s]) { flopN++; if (s === r) tIn = 1; }
  }
  var pos = r === h.btn ? 0 : r === h.sbSeat ? 1 : r === h.bbSeat ? 2 : 3 + ((r - h.bbSeat - 1 + N) % N);
  __AT.rows.push([c.cls, flopN, tIn, pos, +aiv.toFixed(3), c.pre || '-', c.npd]);
  __AT.cur = null;
}
(function () { for (var i = 0; i < arguments.length; i++) { var m = /^show=(.*)$/.exec(arguments[i]); if (m) __SHOW = new RegExp(m[1]); } }).apply(null, typeof arguments !== 'undefined' ? arguments : []);
var __src = read('sim/bench/dup.js').replace(/^load\('sim\/bench\/(lib|scripted|lbr)\.js'\);\s*$/mg, '');
__src = __src.replace("var pth = (d.meta && d.meta.path) || '?';", "var pth = (d.meta && d.meta.path) || '?'; __atDec(g, seat, d, ms);");
__src = __src.replace('naive.push(net); naiveAiv.push(net + cAiv);', 'naive.push(net); naiveAiv.push(net + cAiv); __atHand(h, r, net + cAiv);');
__src = __src.replace('var line = JSON.stringify(res);', 'res.attr = __AT.rows; var line = JSON.stringify(res);');
// opp=mix:t1,t2,... -> opponent seat k plays tier t[(k-1) % len] (a mixed table; archetypes still rotate per block)
__src = __src.replace("return withConf(tierPolicy(OPP, b, k), OPPCONF);", "if (OPP.indexOf('mix:') === 0) { var mt = OPP.slice(4).split(','); return withConf(tierPolicy(mt[(k - 1) % mt.length], b, k), OPPCONF); } return withConf(tierPolicy(OPP, b, k), OPPCONF);");
if (__src.indexOf('__atDec') < 0 || __src.indexOf('__atHand') < 0) throw new Error('mwattr: dup.js hook points changed');
(0, eval)(__src);
(function () {
  var R = __AT.rows, tot = R.length, by = {};
  function add(k, v) { var o = by[k] || (by[k] = { n: 0, s: 0, s2: 0 }); o.n++; o.s += v; o.s2 += v * v; }
  R.forEach(function (x) { add('cat:' + x[0], x[4]); add('flop:' + (x[2] ? x[1] : 'out'), x[4]); add('pos:' + x[3], x[4]); add('pre:' + x[5].split(':').slice(0, 2).join(':'), x[4]); });
  Object.keys(__AT.ms).sort().forEach(function (k) { var o = __AT.ms[k]; if (/^post/.test(k)) print('PATHMS ' + k + ' n=' + o.n + ' avg=' + (o.s / o.n).toFixed(0) + 'ms max=' + o.mx + 'ms'); });
  Object.keys(by).sort().forEach(function (k) {
    var o = by[k], m = o.s / o.n, sd = Math.sqrt(Math.max(0, o.s2 / o.n - m * m)), se = sd / Math.sqrt(o.n);
    print('ATTR ' + k + ' n=' + o.n + ' freq=' + (100 * o.n / tot).toFixed(1) + '% mean=' + m.toFixed(3) + 'bb +-' + (1.96 * se).toFixed(3) + ' contrib=' + (100 * o.s / tot).toFixed(2) + 'bb/100');
  });
})();
