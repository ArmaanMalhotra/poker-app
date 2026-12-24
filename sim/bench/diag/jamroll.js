/* Preflop shoves against the alternatives, played out by the real bots. Heads-up, the big blind holds a given hand class after the
   small blind raises (line=r) or limps (line=c); the same deal is then played three times: call / check, a normal raise, all-in.
   Results in bb for the big blind relative to all-in, luck removed (aivatCorrections, the same deal in all three).
   jsc sim/bench/diag/jamroll.js -- depth=45 line=r hands=KQo,66,AJo seed=1 secs=60 [vars as CONFIG json: cfg={"jamRaise":{"1":1.5}}] */
load('sim/bench/lib.js');
(function () {
  var A = BENCH.args, P = BENCH.loadAll(), C = P.Cards, En = P.Engine, S = +(A.depth || 45), LINE = A.line || 'r', T0 = Date.now(), SEC = +(A.secs || 60) * 1000;
  P.Elite.CONFIG.v3cHands = 'fast'; var cf = A.cfg ? JSON.parse(A.cfg) : {}; for (var k in cf) P.Elite.CONFIG[k] = cf[k];
  var RK = '23456789TJQKA', rng = new P.RNG(+(A.seed || 1) * 7919), cls = A.hands.split(',');
  function combo(nm) { var a = RK.indexOf(nm[0]), b = RK.indexOf(nm[1]), s = rng.int(4), t = nm[2] === 's' ? s : (s + 1 + rng.int(3)) % 4; return [a * 4 + s, b * 4 + t]; }
  function shuffled(dead) { var d = []; for (var c = 0; c < 52; c++) if (dead.indexOf(c) < 0) d.push(c); return rng.shuffle(d); }
  function start(D) {
    var g = BENCH.makeGame({ seats: [{ tier: 'elite', arch: A.arch || 'machine' }, { tier: 'elite', arch: A.arch || 'machine' }], seed: D.seed, depth: S, eliteBench: { iterCap: true }, reseed: true });
    BENCH.prepHand(g, 0, S, D.seed); g.startHand(); var h = g.state.hand, sb = h.toAct, bb = 1 - sb;
    h.holes[bb] = D.me; h.holes[sb] = D.op; h.deck = h.deck.slice(); for (var q = 0; q < 5; q++) h.deck[h.dp + q] = D.board[q];
    D.bb = bb; return g;
  }
  function bot(g) { var R = g.__benchRs, s = g.toAct(); g.aiRng = new P.RNG(((R.base ^ ((R.n[s] = (R.n[s] || 0) + 1) * 7919 + s * 104729)) >>> 0) || 7); return g.decideBot().action; }
  function play(D, how) {
    var g = start(D), h = g.state.hand; g.apply(D.first);
    var L = En.legal(g.state), cur = h.currentBet, act = how === 'jam' ? { type: 'raise', to: L.maxTo } : how === 'raise' ? { type: 'raise', to: Math.round((LINE === 'c' ? 3.5 * 50 : (A.x ? +A.x : S <= 45 ? 3.2 : 3.8) * cur) / 5) * 5 } : { type: LINE === 'c' ? 'check' : 'call' };
    g.apply(act); var gd = 0; while (!h.done && gd++ < 100) g.apply(bot(g));
    var w = BENCH.aivatCorrections(h, 3000, new P.RNG(D.seed + 5)), put = 0; h.actions.forEach(function (a) { if (a.seat === D.bb) put += a.add || 0; });
    return { v: (h.p ? net(g, D) + w.all[D.bb] : 0) / 50 };
  }
  function net(g, D) { return g.state.seats[D.bb].stack - S * 50; }
  var out = {}; cls.forEach(function (c) { out[c] = { c: [], r: [], j: [] }; });
  for (var n = 0; Date.now() - T0 < SEC; n++) {
    var c = cls[n % cls.length], D = null, tries = 0;
    while (!D && tries++ < 60) {
      var me = combo(c), dk = shuffled(me), d = { me: me, op: [dk[0], dk[1]], board: dk.slice(2, 7), seed: 1 + rng.int(1e9) }, g = start(d), a = bot(g);
      if (LINE === 'c' ? a.type === 'call' : a.type === 'raise' && a.to < 0.3 * S * 50) { d.first = a; D = d; }
    }
    if (!D) continue; var j = play(D, 'jam').v; out[c].c.push(play(D, 'call').v - j); out[c].r.push(play(D, 'raise').v - j); out[c].j.push(j);
  }
  print(JSON.stringify({ depth: S, line: LINE, out: out }));
})();
