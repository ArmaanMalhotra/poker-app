/* Fuzz for the v3 bug hunt: whole hands at random tables (2-10 players, uneven 1-300bb stacks, antes, odd blinds, tournaments), Elite in
   some seats, random / tier opponents who also make random legal actions. jsc sim/bench/diag/bh_fuzz.js -- seed=1 hands=300 [equal=1] [conf=k:v;k:v] [dump=path substring] [mono=share of preflop decisions]
   Checks every Elite decision (invariants) and prints how often each path fires. */
var A = {}; Array.prototype.slice.call(globalThis.arguments || []).forEach(function (a) { var kv = a.split('='); A[kv[0]] = kv.slice(1).join('='); });
load('sim/bench/diag/bh_lib.js');
var P = BH.P, C = P.Cards, En = P.Engine, seed = +(A.seed || 1), H = +(A.hands || 200), rng = new P.RNG(seed * 7919);
P.EliteBench = { iterCap: true, capScale: +(A.cs || 0.25) };
(A.conf || '').split(';').forEach(function (kv) { var q = kv.split(':'); if (q[0]) P.Elite.CONFIG[q[0]] = q[1] === 'true' ? true : q[1] === 'false' ? false : +q[1]; });
var paths = {}, bad = {}, badEx = [], nDec = 0, surprise = [], shown = 0, r3 = [], tLow = 0;
function flag(k, info) { bad[k] = (bad[k] || 0) + 1; if (badEx.filter(function (x) { return x.k === k; }).length < +(A.ex || 4)) badEx.push({ k: k, info: info }); }
function cs(x) { return x.map(C.cardStr).join(''); }
function desc(g, seat) { var h = g.state.hand, bb = g.state.bb; return 'n' + g.numPlayers + ' seat' + seat + ' btn' + h.btn + ' ' + cs(h.holes[seat]) + ' on ' + cs(h.board) + ' stacks ' + h.startStacks.map(function (s) { return (s / bb).toFixed(1); }).join('/') + ' ante ' + g.state.ante / bb + ' : ' + h.actions.filter(function (a) { return a.seat >= 0; }).map(function (a) { return a.seat + a.type[0] + (a.to / bb).toFixed(1); }).join(' '); }
var S3 = P.Solver.solve3;
P.Solver.solve3 = function (spec) {
  var s = S3(spec), N = s.tree.cur; if (!N || spec.nway) return s;
  var combo = spec.must[N.p], tr = [], own = 1, opp = 1;
  (function f(n) { if (n === N) return true; if (n.t !== 'a') return false; for (var a = 0; a < n.kids.length; a++) { tr.push([n, a]); if (f(n.kids[a])) return true; tr.pop(); } return false; })(s.tree.root);
  tr.forEach(function (x) { var n = x[0], Hh = s.H[n.p], st = P.Solver.regMatch(n.sum, Hh.n, n.acts.length), Am = n.acts.length; if (n.p === N.p) { own *= st[Hh.pos[combo] * Am + x[1]]; return; } var w = 0, m = 0; for (var h = 0; h < Hh.n; h++) { w += Hh.w[h]; m += Hh.w[h] * st[h * Am + x[1]]; } opp = Math.min(opp, m / w); });
  r3.push([tr.length, own, opp]); return s;
};
var nMono = 0, LADDERS = [['2h2d', '5h5d', '8h8d', 'ThTd', 'QhQd', 'KhKd', 'AhAd'], ['Ah8h', 'AhTh', 'AhJh', 'AhQh', 'AhKh'], ['Ah9d', 'AhTd', 'AhJd', 'AhQd', 'AhKd'], ['Kh9d', 'KhTd', 'KhJd', 'KhQd'], ['Kh8h', 'KhTh', 'KhQh']];
var T = ['beginner', 'intermediate', 'advanced', 'elite', 'elite'];
for (var k = 0; k < H; k++) {
  var n = 2 + rng.int(9), bb = rng.pick([10, 20, 50, 100, 200]), tour = rng.next() < 0.25, tiers = [], i;
  if (n < 3 && rng.next() < 0.6) n = 3 + rng.int(4);
  for (i = 0; i < n; i++) tiers.push(rng.pick(T)); tiers[0] = 'elite';
  var g = new P.Game({ mode: 'sim', seed: rng.int(1e9), humanSeat: -1, tiers: tiers, trialScale: 0.2, sb: bb / 2, bb: bb, ante: rng.next() < 0.4 ? bb : 0, startStack: 20 * bb, format: tour ? 'tourney' : 'day' });
  var style = rng.next();
  for (var rep = 0; rep < 2; rep++) {
    if (tour) g.state.handNo = rng.int(100);
    var tb = tour ? 100 : bb;
    g.state.seats.forEach(function (s) { s.stack = A.equal ? 20 * tb : Math.max(1, Math.round(tb * Math.exp(rng.next() * Math.log(style < 0.5 ? 40 : 300)) * (rng.next() < 0.1 ? 0.3 : 1))); s.busted = false; s.place = 0; });
    if (!g.startHand()) continue;
    var h = g.state.hand, guard = 0;
    try {
      while (!h.done && guard++ < 200) {
        var seat = g.toAct(), L = En.legal(g.state), act;
        if (tiers[seat] === 'elite') {
          var d; P.EliteDiag = {}; d = g.decideBot(); P.EliteDiag = undefined; act = d.action; nDec++;
          var pa = d.meta.path; paths[pa] = (paths[pa] || 0) + 1;
          if (A.dump && pa && pa.indexOf(A.dump) >= 0) print('DUMP ' + pa + ' ' + desc(g, seat) + ' ' + JSON.stringify(d.meta.probs, function (k, v) { return typeof v === 'number' ? +v.toFixed(2) : v; }));
          var pr = d.meta.probs || {}, sum = 0, q; for (q in pr) { sum += pr[q]; if (!(pr[q] >= -1e-9 && pr[q] <= 1 + 1e-9)) flag('prob-range', desc(g, seat) + ' ' + JSON.stringify(pr)); }
          if (A.mono && h.street === 0 && L.toCall > 0 && g.aiRng.next() < +(A.mono)) { // a dominating hand must not fold where the dominated one plays
            var keep = h.holes[seat], bot0 = g.bots[seat];
            LADDERS.forEach(function (ld) {
              var pv = -1, ph = '', pp = '';
              ld.forEach(function (hh) {
                h.holes[seat] = BH.cards(hh); P.EliteDiag = {}; var dm = P.Elite.decide(bot0, g.eliteView(seat)).meta; P.EliteDiag = undefined; var f1 = dm.probs.fold || 0; nMono++;
                if (pv >= 0 && f1 > pv + 0.3) flag('mono', hh + ' folds ' + f1.toFixed(2) + ', ' + ph + ' ' + pv.toFixed(2) + ' ' + dm.path + ' ' + desc(g, seat) + ' ' + dm.notes.join('|'));
                pv = f1; ph = hh;
              });
            });
            h.holes[seat] = keep;
          }
          if (Math.abs(sum - 1) > 0.02) flag('prob-sum', desc(g, seat) + ' ' + pa + JSON.stringify(pr));
          var pf = pr.fold || 0;
          if (L.toCall === 0 && (act.type === 'fold' || pf > 0)) flag('fold-free', desc(g, seat) + ' ' + pa + JSON.stringify(pr));
          if (act.type === 'raise' && (!L.canRaise || !(act.to >= L.minTo && act.to <= L.maxTo) || act.to !== Math.round(act.to))) flag('illegal-raise', desc(g, seat) + ' ' + pa + JSON.stringify(act) + JSON.stringify(L));
          if (L.toCall > 0) {
            var fin = h.p[seat].total + L.toCall, win = 0; h.p.forEach(function (p, j) { win += j === seat ? fin : Math.min(p.total, fin); });
            var odds = L.toCall / win, opps = h.p.filter(function (p, j) { return j !== seat && p.inHand && !p.folded; }).length;
            if (h.street === 3) {
              var strs = P.Equity.comboStrengths(h.board), mk = strs.made[C.comboIndex(h.holes[seat][0], h.holes[seat][1])];
              if (mk > 0.985 && pf > 0.1) flag('fold-nutted-river', desc(g, seat) + ' made ' + mk.toFixed(3) + ' ' + pa + JSON.stringify(pr));
              if (mk > 0.9 && pf > 0.3 && odds < 0.3 && opps === 1) flag('fold-strong-river', desc(g, seat) + ' made ' + mk.toFixed(3) + ' ' + pa + JSON.stringify(pr));
            }
            if (h.street > 0 && h.street < 3) {
              var mc = P.Equity.monteCarlo(h.holes[seat], h.board, h.p.map(function (p, j) { return j !== seat && p.inHand && !p.folded ? null : undefined; }).filter(function (x) { return x !== undefined; }), 150, new P.RNG(k), null).eq;
              if (pf > 0.3 && odds < 0.09 && mc > odds * 3) flag('fold-great-odds-post', desc(g, seat) + ' odds ' + odds.toFixed(3) + ' eqRnd ' + mc.toFixed(2) + ' ' + pa + JSON.stringify(pr));
              if (mc > 0.93 && pf > 0.2) flag('fold-monster-post', desc(g, seat) + ' eqRnd ' + mc.toFixed(2) + ' ' + pa + JSON.stringify(pr));
            }
            if (h.street === 0) {
              var cls = C.classOf(h.holes[seat][0], h.holes[seat][1]), er = P.Ranges.EQ1[cls];
              if (pf > 0.3 && odds < 0.12 && er > 0.35 && opps <= 2) flag('fold-great-odds-pre', desc(g, seat) + ' odds ' + odds.toFixed(3) + ' ' + pa + JSON.stringify(pr) + d.meta.notes.join('|'));
              if (er > 0.79 && pf > 0.05) flag('fold-premium', desc(g, seat) + ' ' + pa + JSON.stringify(pr) + d.meta.notes.join('|'));
              if (er < 0.42 && odds > 0.42 && act.type === 'call' && (pr.call || 0) > 0.5) flag('call-trash-pre', desc(g, seat) + ' odds ' + odds.toFixed(3) + ' ' + pa + JSON.stringify(pr) + d.meta.notes.join('|'));
            }
          }
        } else if (rng.next() < 0.25) act = L.toCall === 0 ? (rng.next() < 0.5 && L.canRaise ? { type: 'raise', to: Math.min(L.maxTo, Math.round(L.minTo * (1 + 3 * rng.next()))) } : { type: 'check' }) : rng.next() < 0.7 || !L.canRaise ? { type: 'call' } : { type: 'raise', to: rng.next() < 0.3 ? L.maxTo : Math.min(L.maxTo, L.minTo + rng.int(Math.max(1, L.minTo))) };
        else act = g.decideBot().action;
        g.apply(act);
        // beliefs of every elite: finite, some mass, the real hand of a live player never at zero
        if (!h.done && h.street > 0) for (var es in g.eliteStores) {
          var hb = g.eliteStores[es].hand; if (!hb || hb.id !== h.id || !hb.b) continue;
          hb.b.forEach(function (w, s) {
            if (!w || h.p[s].folded) return; var m = 0; for (var z = 0; z < w.length; z++) m += w[z];
            if (!(m > 0) || !isFinite(m)) flag('belief-mass', desc(g, s));
            if (!(w[C.comboIndex(h.holes[s][0], h.holes[s][1])] > 0)) flag('belief-zero', desc(g, s));
          });
        }
      }
      if (guard >= 200) flag('endless', desc(g, 0));
    } catch (e) { P.EliteDiag = undefined; flag('exception', String(e) + ' ' + String(e.stack).slice(0, 300) + ' @ ' + desc(g, g.toAct() >= 0 ? g.toAct() : 0)); }
  }
}
print('RESULT seed ' + seed + ' decisions ' + nDec + ' ' + JSON.stringify(bad));
print('PATHS ' + JSON.stringify(paths));
var np = r3.filter(function (x) { return x[0] > 0; });
print('THREE n ' + r3.length + ' withPath ' + np.length + ' own<5% ' + np.filter(function (x) { return x[1] < 0.05; }).length + ' opp<2% ' + np.filter(function (x) { return x[2] < 0.02; }).length + ' opp<0.2% ' + np.filter(function (x) { return x[2] < 0.002; }).length);
badEx.forEach(function (x) { print('EX ' + x.k + ' :: ' + x.info); });
