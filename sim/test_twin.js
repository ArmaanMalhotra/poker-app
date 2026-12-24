/* Suit-twin hand lists (CONFIG.twin, P.Solver.twinPos); jsc sim/test_twin.js */
load('sim/bench/diag/bh_lib.js');
var P = BH.P, C = P.Cards, S = P.Solver, fails = 0; function ok(c, m) { if (!c) { fails++; print('FAIL ' + m); } else print('ok   ' + m); }
function cs(s) { return BH.cards(s); } function cb(s) { var c = cs(s); return C.comboIndex(c[0], c[1]); }
P.EliteBench = { iterCap: true, capScale: 0.2 };
var R = new Float32Array(C.NCOMBO), k; for (k = 0; k < C.NCOMBO; k++) R[k] = P.Ranges.PLAY.pct[C.COMBO_CLASS[k]] < 0.35 ? 1 : 0.004;
function sv(twin, must, N) { return new S.Solver({ board: cs('5s4s9h'), pot: 240, bets: [0, 0], stacks: [900, 900], toAct: 0, ranges: [R, R], must: [must === undefined ? -1 : must, -1], maxHands: N || 200, resid: 20, twin: twin, leaf: 'eq', flopRunouts: 10, bb: 50, iters: 1, rng: new P.RNG(3) }); }
var a = sv(true), b = sv(false), H = a.H[0], tot = 0, inR = 0, lost = 0, twins = 0;
for (k = 0; k < C.NCOMBO; k++) { var x = C.COMBO_A[k], y = C.COMBO_B[k], dead = cs('5s4s9h').some(function (c) { return c === x || c === y; }); if (dead) continue; inR += R[k]; if (H.map[k] < 0) lost++; else if (R[k] === 1) twins += S.twinPos(H, k, cs('5s4s9h')) >= 0 ? 0 : 1; }
for (k = 0; k < H.n; k++) tot += H.w[k];
ok(H.n === 200 && b.H[0].n === 200, 'both lists hold 200 hands'); ok(Math.abs(tot - inR) < 1e-3 * inR, 'the list carries the whole range (' + tot.toFixed(1) + ' of ' + inR.toFixed(1) + ')');
ok(lost === 0, 'every combo of the range is mapped'); ok(twins < 60, 'full-weight hands without a twin: ' + twins);
var ak = S.twinPos(H, cb('KdAc'), cs('5s4s9h')); ok(ak >= 0 && C.COMBO_CLASS[H.combo[ak]] === C.classOf(cs('As')[0], cs('Kd')[0]), 'Kd Ac has an A-K twin');
ok(ak >= 0 && (C.COMBO_A[H.combo[ak]] & 3) !== (cs('As')[0] & 3) && (C.COMBO_B[H.combo[ak]] & 3) !== (cs('As')[0] & 3), '... and it holds no spade (the flush-draw suit)');
var m = sv(true, cb('7c2d')); ok(m.H[0].pos[cb('7c2d')] >= 0, 'a forced hand is always in the list');
var o = { n: 6, hero: 'BTN', hole: 'KdAc', board: '5s4sAh', stacks: { BTN: 20, BB: 20, SB: 20, CO: 20, HJ: 20, LJ: 20 }, line: [['LJ', 'f'], ['HJ', 'f'], ['CO', 'f'], ['BTN', 2.1], ['SB', 'f'], ['BB', 'c'], ['BB', 'c']] }, r = BH.spot(o);
ok(r.path === 'post:solver' && !(r.probs['allin 895'] > 0), 'AK on 5s4sAh is played from one solve and does not shove: ' + BH.fmt(r));
if (fails) throw new Error(fails + ' failures');
