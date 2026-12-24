/* Heads-up postflop spot suite (branch v3-postflop): replays scripted lines through the real Game / Elite code and writes,
   for refsolve.c, the street-root game with Elite's own beliefs plus Elite's live public strategy at every decision node.
   jsc sim/bench/post/postspots.js -- street=1 n=6 depth=20 scen=BTN-BB,SB-BB boards=all part=0/3 [mh=200] [caps=1]
       vars='base|eqx3:capMul~3|k4:search.k4FlopMinBB~0'  > spots.txt
   vars: name:path~value,path~value|...  CONFIG overrides that apply from the start of the target street on (earlier streets
   always run the base configuration, so every variant answers the same spot with the same beliefs).
   A variant is one candidate per player: C <name> <player> <nodes>, strategies mapped onto the reference's hands. */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), C = P.Cards, En = P.Engine, S = P.Solver, CF = P.Elite.CONFIG;
if (A.fit) A.fit.split(',').forEach(function (f, i) { if (f) S.FIT[i + 1] = JSON.parse(read(f)); }); // fit=<flop table>[,<turn table>] from fitleaf.c
P.EliteBench = { iterCap: true, capScale: +(A.caps || 1) };
var STREET = +(A.street || 1), NP = +(A.n || 6), DEPTH = +(A.depth || 20), MH = +(A.mh || 200), PART = (A.part || '0/1').split('/').map(Number);
/* boards: 8 texture classes x several flops; turn and river cards fixed per board */
var BOARDS = {
  Adry: ['As7d2c5h9s', 'Ah8c3dKs4c', 'AcTd4s2hTc', 'Ad9h5c7s3h'],
  Khigh: ['Kh7c2d9sTd', 'KdQs6h3c8s', 'Ks8d4c8hJh', 'KcJh5s2dAd'],
  Qmid: ['Qd9s4h6c2s', 'QcTh3dJs5h', 'Jc7d4hAs9d', 'Tc8h3sQd3d'],
  lowcon: ['7h6d5c2sKd', '8s7c5dJh4s', '6c5h3d9dQs', '9h8d6sAc2c'],
  mono: ['Kd9d4d7s2h', 'Jh8h5h2cTs', 'As6s3s9cJd', '9c7c4cQhKs'],
  paired: ['7s7h3dKc5d', 'KhKs5cTd8c', '9d9c5s4h2d', 'QsQd8h7cAh'],
  twotone: ['Kh9h4c6dQh', 'Ts7s3hAd5s', 'QhJh5d8s2h', '8c6c2s4dTc'],
  acetwo: ['AhTh5c9dKh', 'As8d6s2cQs', 'AdJc4c7h3s', 'Ac5d4c6sJc']
};
if (A.boards && A.boards !== 'all') { var keep = {}; A.boards.split(',').forEach(function (b) { keep[b] = BOARDS[b] || [b]; }); BOARDS = keep; }
if (A.rand) { // rand=<n>:<seed>  random flops (training data for leaf models), never one of the suite's flops
  var rr0 = A.rand.split(':'), R0 = new P.RNG(+rr0[1] || 1), used = {}; for (var kb in BOARDS) BOARDS[kb].forEach(function (b) { used[b.slice(0, 6)] = 1; });
  BOARDS = { rand: [] }; for (var ri = 0; ri < +rr0[0]; ri++) { var dk = R0.shuffle(C.freshDeck()).slice(0, 5).map(C.cardStr).join(''); if (!used[dk.slice(0, 6)]) BOARDS.rand.push(dk); }
}
/* scenario: preflop script by seat offset from the button (0 BTN, 1 SB, 2 BB, 3 UTG, 4 HJ, 5 CO); everyone else folds */
var SC = {
  'BTN-BB': { a: 0, b: 2, s: 'rc' }, 'CO-BB': { a: 5, b: 2, s: 'rc' }, 'UTG-BB': { a: 3, b: 2, s: 'rc' }, 'SB-BB': { a: 1, b: 2, s: 'rc' },
  'CO-BTN': { a: 5, b: 0, s: 'rc' }, 'SB-BBl': { a: 1, b: 2, s: 'lx' }, 'BTN-BB3': { a: 0, b: 2, s: 'r3c' }, 'CO-BTN3': { a: 5, b: 0, s: 'r3c' }
};
var PRE = { 1: ['', ''], 2: ['x,x', 'x,b0,c'], 3: ['x,b0,c|x,b0,c', 'x,b0,c|x,x', 'x,x|x,b0,c'] }; // lines that lead to the target street
var LINES = A.lines ? A.lines.split(';') : ['x,b0,r0', 'x,b1', 'b0'];
function setCfg(list) { var undo = []; list.forEach(function (kv) { var ks = kv[0].split('.'), o = CF; for (var i = 0; i < ks.length - 1; i++) o = o[ks[i]]; var k = ks[ks.length - 1]; undo.push([o, k, o[k]]); o[k] = kv[1]; }); return function () { undo.reverse().forEach(function (u) { u[0][u[1]] = u[2]; }); }; }
var VARS = (A.vars || 'base').split('|').map(function (v) { var i = v.indexOf(':'), nm = i < 0 ? v : v.slice(0, i), l = i < 0 ? [] : v.slice(i + 1).split(',').map(function (kv) { var q = kv.split('~'), x = String(q[1]).replace(/;/g, ','); try { x = JSON.parse(x); } catch (e) { } return [q[0], x]; }); return { name: nm, cfg: l }; });
function newHand(sc, boardStr, depth) {
  var tiers = []; for (var i = 0; i < NP; i++) tiers.push('elite');
  var g = new P.Game({ mode: 'sim', seed: 12345, humanSeat: -1, tiers: tiers, trialScale: 1, sb: 25, bb: 50, ante: 0, startStack: depth * 50 });
  g.startHand(); var h = g.state.hand, bd = []; for (var q = 0; q < 10; q += 2) bd.push(C.parseCard(boardStr.substr(q, 2)));
  var s1 = (h.btn + sc.a) % NP, s2 = (h.btn + sc.b) % NP, dead = {}; bd.forEach(function (c) { dead[c] = 1; });
  var pool = []; [12, 11, 10, 9, 8, 7, 6].forEach(function (r) { [3, 2, 1, 0].forEach(function (s) { var c = r * 4 + s; if (!dead[c]) pool.push(c); }); });
  h.holes[s1] = [pool[0], pool[4]]; h.holes[s2] = [pool[1], pool[5]];
  h.deck = h.deck.slice(); for (q = 0; q < 5; q++) h.deck[h.dp + q] = bd[q];
  var bb = 50, open = sc.a === 1 ? 3 : 2.2, st = 0, guard = 0;
  while (h.street === 0 && guard++ < 30) {
    var a = h.toAct, act;
    if (a !== s1 && a !== s2) act = { type: 'fold' };
    else if (st === 0 && a === s1) { act = sc.s[0] === 'l' ? { type: 'call' } : { type: 'raise', to: Math.round(open * bb / 5) * 5 }; st = 1; }
    else if (a === s2 && st === 1) { if (sc.s === 'r3c') act = { type: 'raise', to: Math.round((sc.b === 2 ? 3.7 : 3) * h.currentBet / 5) * 5 }; else act = { type: sc.s === 'lx' ? 'check' : 'call' }; st = 2; }
    else act = { type: 'call' };
    g.apply(act);
  }
  return g;
}
function lastSol(g, seat) { var L = g.eliteStores[seat] && g.eliteStores[seat].lastSolve, h = g.state.hand; return L && L.handId === h.id && L.actionIndex === h.actions.length ? L.sol : null; }
/* apply an abstract action: x, c, f, b<i> / r<i> = the i-th bet / raise size of the acting bot's own tree */
function step(g, tok) {
  var seat = g.toAct(), d = g.decideBot(), sol = lastSol(g, seat), L = En.legal(g.state), act = null;
  if (tok === 'x') act = { type: 'check' }; else if (tok === 'c') act = { type: 'call' };
  else { var rs = sol ? sol.tree.root.acts.filter(function (a) { return a.kind === 'bet' || a.kind === 'raise' || a.kind === 'allin'; }) : [], z = rs[Math.min(rs.length - 1, +tok.slice(1))]; if (!z) return { sol: sol }; act = { type: 'raise', to: Math.min(z.to, L.maxTo) }; }
  return { sol: sol, act: act, to: act.type === 'raise' ? act.to : 0, seat: seat };
}
function stratOf(sol, H) { var rr = sol.rootRangeStrategy(), out = [], Hh = rr.H, a, h, tw = 0, ag = []; for (a = 0; a < rr.A; a++) ag.push(0); for (h = 0; h < Hh.n; h++) { tw += Hh.w[h]; for (a = 0; a < rr.A; a++) ag[a] += Hh.w[h] * rr.st[h * rr.A + a]; }
  for (h = 0; h < H.n; h++) { var m = Hh.map[H.combo[h]]; for (a = 0; a < rr.A; a++) out.push(m >= 0 ? rr.st[m * rr.A + a] : ag[a] / tw); } return out; }
function padActs(st, map, nA) { var A = map.length, n = st.length / A, o = [], h, a, r; for (h = 0; h < n; h++) { r = []; for (a = 0; a < nA; a++) r.push(0); for (a = 0; a < A; a++) r[map[a]] = st[h * A + a]; o = o.concat(r); } return o; }
function runSpot(id, sc, board, depth, pre) {
  var ref = null, cands = {}, order = [], start;
  for (var vi = 0; vi < VARS.length; vi++) {
    for (var li = 0; li < LINES.length; li++) {
      var g = newHand(sc, board, depth), h = g.state.hand, bad = false, i;
      if (h.done || h.street !== 1) return null;
      if (pre) { var strs = pre.split('|'); for (var si = 0; si < strs.length && !bad; si++) { var tk = strs[si].split(','); for (i = 0; i < tk.length && !bad; i++) { var s0 = step(g, tk[i]); if (!s0.act) { bad = true; break; } g.apply(s0.act); if (h.done) bad = true; } } }
      if (bad || h.done || h.street !== STREET || h.toAct < 0) return null;
      var undo = setCfg(VARS[vi].cfg), toks = LINES[li].split(','), node = null, path = '';
      try {
        for (i = 0; i <= toks.length; i++) {
          if (h.done || h.street !== STREET) break;
          var s1 = i < toks.length ? step(g, toks[i]) : { sol: (g.decideBot(), lastSol(g, g.toAct())) };
          if (!s1.sol) break;
          if (!ref) {
            var sp = {}, k; for (k in s1.sol.spec) sp[k] = s1.sol.spec[k]; sp.must = null; sp.gadget = null; sp.lock = null; sp.leaf = 'eq'; sp.maxHands = MH; sp.resid = Math.round(MH / 10); sp.rng = new P.RNG(7); sp.noRaise = false; sp.rootSizes = null; sp.extraTo = null; sp.depth = 0; delete sp.net;
            ref = new S.Solver(sp); start = ref; var idc = 0; (function num(x) { x._id = idc++; if (x.kids) x.kids.forEach(num); })(ref.tree.root);
          }
          node = i === 0 ? ref.tree.root : node; if (!node || node.t !== 'a') break;
          // a candidate may offer fewer actions than the reference tree (its missing ones count as never played), not other ones
          var ac = s1.sol.tree.root.acts, mapA = ac.map(function (a) { for (var j = 0; j < node.acts.length; j++) { var b = node.acts[j]; if ((a.kind === 'fold' || a.kind === 'check' || a.kind === 'call') ? b.kind === a.kind : b.kind !== 'fold' && b.kind !== 'check' && b.kind !== 'call' && Math.abs(a.to - b.to) < 1) return j; } return -1; }), same = mapA.indexOf(-1) < 0;
          var key = VARS[vi].name + ' ' + node.p; if (!cands[key]) { cands[key] = {}; order.push(key); }
          if (same) { if (!cands[key][node._id]) cands[key][node._id] = { lab: path || 'root', st: padActs(stratOf(s1.sol, ref.H[node.p]), mapA, node.acts.length) }; }
          else if (!A.quiet) printErr('# mismatch ' + id + ' ' + VARS[vi].name + ' ' + path + ' ' + JSON.stringify(ac.map(function (a) { return a.to; })) + ' ' + JSON.stringify(node.acts.map(function (a) { return a.to; })));
          if (i === toks.length || !s1.act) break;
          var next = null; node.acts.forEach(function (a, j) { if ((toks[i] === 'x' && a.kind === 'check') || (toks[i] === 'c' && a.kind === 'call') || (s1.to && a.kind !== 'call' && a.kind !== 'check' && a.kind !== 'fold' && Math.abs(a.to - s1.to) < 1)) next = node.kids[j]; });
          path += (path ? '-' : '') + toks[i]; node = next; g.apply(s1.act);
        }
      } finally { undo(); }
    }
  }
  if (!ref) return null;
  var o = ['SPOT ' + id, 'B ' + ref.spec.board.length + ' ' + ref.spec.board.join(' '), 'P ' + [ref.spec.pot, ref.spec.stacks[0], ref.spec.stacks[1], 50].join(' ')];
  ref.H.forEach(function (H) { var l = []; for (var x = 0; x < H.n; x++) l.push(H.combo[x] + ' ' + H.c1[x] + ' ' + H.c2[x] + ' ' + H.w[x].toPrecision(5)); o.push('H ' + H.n + ' ' + l.join(' ')); });
  (function em(x) { var t = x.t === 'a' ? 'a' : x.t === 'f' ? 'f' : 's'; o.push('N ' + [t, x.p, x.acts ? x.acts.length : 0, x.b[0], x.b[1], x.s[0], x.s[1], x.pc !== undefined ? x.pc : ref.potCommon, x.t === 's' ? 0 : x.w || 0].join(' ') + (x.acts ? ' ' + x.acts.map(function (a) { return a.to; }).join(' ') : '')); if (x.kids) x.kids.forEach(em); })(ref.tree.root);
  if (A.nocand !== '1') { o.push('C REF 0 0'); o.push('C REF 1 0');
    order.forEach(function (key) { var c = cands[key], ids = Object.keys(c); o.push('C ' + key + ' ' + ids.length); ids.forEach(function (q) { o.push('L ' + q + ' ' + c[q].lab + ' ' + c[q].st.map(function (z) { return +z.toFixed(4); }).join(' ')); }); }); }
  o.push('END'); return o.join('\n');
}
var cnt = 0, pick = 0, depths = String(A.depth || 20).split(',').map(Number);
(A.scen || 'BTN-BB,SB-BB,CO-BTN,UTG-BB').split(',').forEach(function (sn) { depths.forEach(function (dep) { for (var cls in BOARDS) BOARDS[cls].forEach(function (b, bi) { if (A.per && bi >= +A.per) return; (STREET === 1 ? [''] : (A.pre ? A.pre.split(';') : PRE[STREET])).forEach(function (pre) {
  if (A.rot && (Math.imul(++pick, 2654435761) >>> 8) % +A.rot !== 0) return; // rot=k: a pseudo-random 1/k of the grid
  if (cnt++ % PART[1] !== PART[0]) return;
  var r = runSpot([sn, dep, cls, b.slice(0, 4 + 2 * STREET), pre.replace(/,/g, '').replace(/\|/g, '/') || 'f', cnt].join('_'), SC[sn], b, dep, pre); if (r) print(r); }); }); }); });
