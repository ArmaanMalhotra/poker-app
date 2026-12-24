/* v3-turnfix: real solve time of Elite's turn answers to a bet, heads-up self-play: the observation solve of the bet + every decision solve after it.
   jsc sim/bench/diag/turntime.js -- [depth=100] [hands=60] [seed=1] [econf=..] (lists with ';'). Iterations as in the browser (det caps 1). */
load('sim/bench/diag/common.js');
var A = DX.args, P = DX.loadAll(), D = +(A.depth || 100), obs = 0, dec = 0, T = [], O = [], thin = 0, street = 0;
if (A.econf) A.econf.split(',').forEach(function (kv) { var p = kv.split(':'), v = p.slice(1).join(':').replace(/;/g, ','); try { v = JSON.parse(v); } catch (e) { } P.Elite.CONFIG[p[0]] = v; });
P.EliteBench = { iterCap: true, capScale: 1 };
var g = DX.makeGame(P, { seed: +(A.seed || 1) * 77, tiers: ['elite', 'elite'], depth: D }), th = 0;
P.EliteDiag = { onSolve: function (s, spec, t) { if (spec.board.length !== 4) return; var ms = t.buildMs + t.runMs; if (t.kind === 'obs') { if (spec.bets[0] + spec.bets[1] === 0) { obs = ms; th = spec.v3thin || 0; } } else if (spec.bets[0] !== spec.bets[1]) dec += ms; } };
for (var k = 0; k < +(A.hands || 60); k++) DX.playHand(P, g, D, { onDecide: function (seat, d) { var h = g.state.hand; if (h.street === 2 && dec > 0) { T.push(obs + dec); O.push(obs); thin += th; } dec = 0; } });
function q(v, p) { v = v.slice().sort(function (a, b) { return a - b; }); return v.length ? v[Math.min(v.length - 1, Math.floor(p * v.length))] : null; }
print('depth ' + D + ' turn answers to a bet n=' + T.length + ' thin ' + thin + ' | observation ms p50 ' + q(O, 0.5) + ' p95 ' + q(O, 0.95) + ' | observation + decision ms p50 ' + q(T, 0.5) + ' p95 ' + q(T, 0.95) + ' max ' + q(T, 1));
