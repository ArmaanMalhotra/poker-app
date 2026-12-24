/* js/ai/compute.js outside the browser: a fake window / Worker / MessageChannel runs the real worker source in this process.
   jsc sim/test_compute.js
   1. real decisions are served by solves started early or pondered (same whole-spec key), also in 3-way pots, and a street-closing
      call finds its observation solve ready
   2. integrity: everything a bot sends to the workers is unchanged when the other players' hole cards and the undealt deck are swapped
   3. timing: a bot's earliest action time (minWait) and think time are fixed by the drawn plan alone
   4. no pondered work is left running after a hand ends
   5. the workers' heads-up solves run on the WebAssembly engine */
var fails = 0; function ok(c, m) { if (!c) { fails++; print('FAIL ' + m); } else print('ok   ' + m); }
var LOG = [], WP = [], WE = { wasm: 0, js: 0 }, blobs = [], jscTimeout = setTimeout;
globalThis.clearTimeout = function () {}; // (jsc has none; every timer callback in compute.js checks whether it is still wanted)
globalThis.setTimeout = function (f, ms) { if (!(ms > 3000)) return jscTimeout(f, ms || 0); }; // watchdogs would only keep the test alive
globalThis.window = globalThis; globalThis.location = { search: '?pool=2', protocol: 'jsc:' }; globalThis.navigator = { hardwareConcurrency: 8, userAgent: 'test' };
globalThis.structuredClone = function (o) { return JSON.parse(JSON.stringify(o)); };
globalThis.Blob = function (a) { this.src = a[0]; };
globalThis.URL = { createObjectURL: function (b) { blobs.push(b.src); return 'b' + (blobs.length - 1); } };
globalThis.MessageChannel = function () { var a = { onmessage: null }, q = this; q.port1 = a; q.port2 = { postMessage: function (d) { setTimeout(function () { if (a.onmessage) a.onmessage({ data: d }); }, 0); } }; };
globalThis.console = { log: function () {}, warn: function (m) { print('warn ' + m); }, error: function (m) { fails++; print('FAIL console.error ' + m); } };
globalThis.Worker = function (url) {
  var W = this, self = { postMessage: function (d) { setTimeout(function () { if (W.onmessage) W.onmessage({ data: d }); }, 0); } };
  (new Function('self', blobs[+url.slice(1)]))(self); W.self = self;
  var wp = self.Poker, S0 = wp.Solver.Solver; WP.push(wp); // count the engines the worker's heads-up solves run on
  wp.Solver.Solver = function (sp) { var s = new S0(sp); WE[s.we ? 'wasm' : 'js']++; return s; };
  W.postMessage = function (d) { LOG.push(d); setTimeout(function () { self.onmessage({ data: d }); }, 0); }; W.terminate = function () {};
};
load('sim/bench/diag/common.js');
var P = DX.loadAll(); load('js/ai/solver_wasm.js'); load('js/ai/compute.js'); // (the order of index.html)
var CP = P.Compute, C = P.Cards; CP.CFG.floorMs = 60; CP.CFG.guardMs = 400; CP.CFG.watchdogMs = 60000; CP.CFG.ponderIterMax = 60;
P.Elite.CONFIG.v3cHands = 'off'; P.Elite.CONFIG.maxHands = 120;
function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function newGame(seed, n) { return new P.Game({ mode: 'elite', seed: seed, humanSeat: 0, numPlayers: n, tiers: new Array(n).fill('elite'), trialScale: 1, sb: 25, bb: 50, startStack: 2000 }); }
/* everyone limps / checks to the flop, `live` players stay */
function toFlop(g, live) {
  g.startHand(); var h = g.state.hand, guard = 0;
  while (h.street === 0 && !h.done && guard++ < 40) { var L = P.Engine.legal(g.state), left = h.p.filter(function (p) { return p.inHand && !p.folded; }).length;
    g.apply(L.toCall > 0 ? (left > live && L.seat !== 0 && L.seat !== h.bbSeat ? { type: 'fold' } : { type: 'call' }) : { type: 'check' }); }
  return h;
}
function hist(ms) { return ms.map(function (m) { var o = {}; for (var k in m) o[k] = m[k] && m[k].ranges ? JSON.stringify([m[k].board, m[k].pot, m[k].must, m[k].path, m[k].ranges.map(function (r) { return Array.prototype.slice.call(r); })]) : m[k]; return JSON.stringify(o); }).join('\n'); }
async function sent(g, ms) { CP.ponder({ state: { hand: null } }, 0); LOG.length = 0; CP.ponderStop(); // (drop earlier work first: a solve already held is not sent again)
  CP.ponder(g, g.toAct(), true); await wait(ms); var L = LOG.filter(function (m) { return m.cmd === 'ponder'; }); return L; }
(async function () {
  await wait(50);
  ok(CP.mode() === 'worker' && CP.pondering(), 'worker source builds and answers');
  for (var c = 0; c < 2; c++) {
    var live = c ? 3 : 2, g = newGame(77 + c, live), h = toFlop(g, live), n = 0, hits = 0, obsHit = 0, closing = 0;
    ok(h.street === 1 && !h.done, live + '-way flop reached');
    for (var i = 0; i < 6 && !h.done && h.street < 3 && g.toAct() >= 0; i++) {
      var seat = g.toAct(); CP.ponderStop(); CP.ponder(g, seat, true); await wait(700);
      if (g.bots[seat]) {
        var before = CP.ponderStats().hitDec, d = await CP.decideBot(g, { scale: 0.001 }); n++; if (CP.ponderStats().hitDec > before) hits++;
        ok(d.minWait <= CP.CFG.thinkCapMs + 1000 && d.minWait === 60 + (live === 2 && g.bots[1 - seat] ? CP.CFG.obsReserveMs : 0) + 400 || live === 3 && d.minWait === 460, 'minWait is the fixed bound (' + d.minWait + ')');
      }
      var L = P.Engine.legal(g.state), a = { type: L.toCall > 0 ? 'call' : 'check' }, st = h.street, o0 = CP.ponderStats().hitObs;
      await CP.prefetchApply(g, a, {}); CP.apply(g, a);
      if (h.street !== st || h.done) { closing++; if (CP.ponderStats().hitObs > o0) obsHit++; }
    }
    ok(n > 0 && hits === n, live + '-way: every bot decision continued an early solve (' + hits + '/' + n + ')');
    if (live === 2) ok(obsHit === closing && closing > 0, 'street-closing actions found their observation solve ready (' + obsHit + '/' + closing + ')');
  }
  // v3-solver's WebAssembly engine really runs in the worker, with the configured number of solves kept loaded
  ok(blobs.length > 0 && /solver_wasm|SolverWasm/.test(blobs[0]) && WP.length > 0 && WP.every(function (p) { return p.Solver.wasmReady() && p.Solver.WASM.max === CP.CFG.wasmMax; }), WP.length + ' workers: WebAssembly ready, ' + CP.CFG.wasmMax + ' solves kept loaded');
  ok(WE.wasm > 0 && WE.js === 0, 'heads-up worker solves on the WebAssembly engine: ' + WE.wasm + ', on the JS engine: ' + WE.js);
  ok(CP.CFG.ponderMax <= CP.CFG.wasmMax && LOG.filter(function (m) { return m.cmd === 'ponder'; }).every(function (m) { return m.chunk === CP.CFG.ponderChunkMs; }), 'no more pondered solves than stay loaded, longer ponder turns');
  // integrity: same public state, different hidden cards
  for (c = 0; c < 2; c++) {
    live = c ? 3 : 2; var out = [];
    for (var v = 0; v < 2; v++) {
      g = newGame(900 + c, live); h = toFlop(g, live);
      var act = g.toAct(), E = act; if (!g.bots[E]) E = (E + 1) % live; // the bot whose requests are compared
      if (v) { // give every other seat new cards from the undealt deck, and reverse the rest of the deck
        for (var s = 0; s < live; s++) if (s !== E) h.holes[s] = [h.deck[h.dp + 10 + 2 * s], h.deck[h.dp + 11 + 2 * s]];
        h.deck = h.deck.slice(0, h.dp).concat(h.deck.slice(h.dp).reverse());
      }
      var S0 = (await sent(g, 900)).filter(function (m) { return m.owner === E; }); out.push(hist(S0)); if (!v) ok(S0.length > 0, live + '-way: the bot pondered (' + S0.length + ' solves)');
    }
    ok(out[0] === out[1], live + '-way: requests identical whatever the hidden cards are');
  }
  while (!h.done) g.apply({ type: P.Engine.legal(g.state).toCall > 0 ? 'fold' : 'check' });
  LOG.length = 0; CP.ponderStop(); CP.ponder(g, g.toAct(), true); await wait(20);
  ok(LOG.filter(function (m) { return m.cmd === 'pdrop' && m.hand === -1; }).length === 2, 'hand over: every ponder worker is told to stop');
  print(fails ? fails + ' FAILURES' : 'all compute tests passed');
})().catch(function (e) { print('FAIL ' + e + '\n' + e.stack); });
