/* Replay Elite's facing-bet spots from an external-benchmark log (sim/bench/ext gtow/slumbot jsonl) through the bridge
   in-process, so the exact public line, Elite's own cards and the opponent model snapshot give the spot Elite saw.
   jsc sim/bench/diag/gtowspots.js -- in=<log.jsonl> [snap=<bridge snapshot json>] [caps=1] [pos=BB] [srp=1] [every=10]
       [max=200] [st=0] [dump=1] [cfg=k:v,..] [econf=k:v,..]
   Prints, like limp.js, one 'E {...}' line per spot: Elite's range-level root frequencies from its public solve
   (weights = solve hand weights), the bet's alpha = toCall / (pot after the bet), and with dump=1 the spec
   (consumed by foldgad.js). Read-only on the log. Elite = positions[0] of each record. */
globalThis.__BRIDGE_LIB = true;
load('sim/bench/lib.js');
load('sim/bench/ext/slumbot_proto.js');
load('sim/bench/ext/bridge.js');
(function () {
  var A = BENCH.args, P = BENCH.loadAll(), C = P.Cards, B = BRIDGE;
  if (A.cfg) A.cfg.split(',').forEach(function (kv) { var p = kv.split(':'), v = p.slice(1).join(':'); try { v = JSON.parse(v); } catch (e) { } P.Elite.CONFIG.search[p[0]] = v; });
  if (A.econf) A.econf.split(',').forEach(function (kv) { var p = kv.split(':'), v = p.slice(1).join(':').replace(/;/g, ','); try { v = JSON.parse(v); } catch (e) { } P.Elite.CONFIG[p[0]] = v; }); // (a list value is written with ';': v3TurnNodes:[2000;1000])
  if (A.pfxconf) A.pfxconf.split(',').forEach(function (kv) { var p = kv.split(':'), v = p.slice(1).join(':'); try { v = JSON.parse(v); } catch (e) { } P.Elite.CONFIG.pfx[p[0]] = v; });
  var lastObs = null, decMs = 0; // the last observation solve on the spot's street: its depth, iterations and tree size (the gadget's alt values come from it)
  P.EliteDiag = { onSolve: function (s, spec, t) { if (/^decide/.test(t.kind)) decMs += t.buildMs + t.runMs; if (t.kind === 'obs') lastObs = { ms: t.buildMs + t.runMs, thin: spec.v3thin || 0, len: spec.board.length, depth: spec.depth || 0, it: s.t, n: spec.v3n || 0, leaf: spec.leaf }; } };
  var lines = read(A['in']).split('\n'), EVERY = +(A.every || 10), MAX = +(A.max || 200), POS = A.pos || 'BB', ST = +(A.st || 0), OFF = +(A.off || 0);
  var snap = A.snap ? JSON.parse(read(A.snap)) : null;
  var r0 = B.handle({ cmd: 'init', restore: snap && (snap.snap || snap) });
  if (!r0.ok) throw new Error('init ' + r0.error);
  function seedOf(i) { return ((((1 * 1000003) ^ (i * 2654435761)) >>> 0) || 1); }
  var n = 0, hands = 0;
  for (var li = OFF; li < lines.length && n < MAX; li += EVERY) {
    if (!lines[li]) continue;
    var r = JSON.parse(lines[li]);
    if (r.positions[0] !== POS) continue;
    var pre = r.action.split('/')[0];
    if (A.srp === '1' && !/^b\d+c$/.test(pre)) continue;
    // Elite's facing-bet points: walk the tokens of the full action string
    var p = SLUMBOT.parse(r.action); if (p.error) continue;
    var toks = p.tokens, cp = r.client_pos, myPos = cp, spots = [];
    // prefix strings: rebuild from the action string by token boundaries
    var str = r.action, cuts = [], k = 0, i = 0;
    while (i < str.length) { var ch = str[i]; if (ch === '/') { i++; continue; } var j = i + 1; if (ch === 'b') while (j < str.length && /\d/.test(str[j])) j++; cuts.push({ end: j }); i = j; }
    for (k = 0; k < toks.length; k++) {
      if (toks[k].pos !== myPos || toks[k].st === 0) continue;
      if (!(k > 0 && toks[k - 1].t === 'b' && toks[k - 1].st === toks[k].st)) continue;
      if (ST && toks[k].st !== ST) continue;
      spots.push(k);
    }
    if (!spots.length) continue;
    hands++;
    var bl = [0, 3, 4, 5];
    for (var q = 0; q < spots.length && n < MAX; q++) {
      var kk = spots[q], prefix = str.slice(0, cuts[kk - 1].end), stt = toks[kk].st;
      if (str[cuts[kk - 1].end] === '/') { /* cannot happen: a bet never ends a street */ }
      var req = { cmd: 'act', hand: r.i, seed: seedOf(r.i), client_pos: cp, hole: r.hole, board: r.board.slice(0, bl[stt]), action: prefix, replay: true };
      decMs = 0; lastObs = null;
      var res = B.handle(req);
      var cur = B.cur(); if (cur) cur.sent = {};
      if (!res.ok) { print('ERR ' + JSON.stringify({ hand: r.i, at: prefix, e: res.error })); break; }
      var g = B.game(), h = g.state.hand, L = P.Engine.legal(g.state), S = g.eliteStores[0], ls = S && S.lastSolve;
      var rec = { k: 'E', hand: r.i, pl: pre, st: stt, line: prefix.split('/').pop(), potBB: L.pot / g.state.bb, toCallBB: L.toCall / g.state.bb, alpha: +(L.toCall / L.pot).toFixed(4), act: res.dec.eliteType, logged: toks[kk].t, path: res.dec.path };
      if (ls && ls.handId === h.id && ls.actionIndex === h.actions.length && ls.sol) {
        var sol = ls.sol, rr = sol.rootRangeStrategy(), Hh = rr.H, fr = {}, tw = 0;
        for (var i2 = 0; i2 < Hh.n; i2++) tw += Hh.w[i2];
        rr.acts.forEach(function (a, j) { var s = 0; for (var i3 = 0; i3 < Hh.n; i3++) s += Hh.w[i3] * rr.st[i3 * rr.A + j]; fr[a.kind + (a.to ? ' ' + a.to : '')] = +(s / tw).toFixed(3); });
        rec.freq = fr; rec.safe = !!sol.safe; rec.it = sol.t; rec.leaf = sol.spec && sol.spec.leaf; rec.obs = lastObs; rec.decMs = decMs; rec.depth = sol.spec && sol.spec.depth || 0; rec.eng = sol.spec && sol.spec.eng || 'js'; rec.spr = sol.spec ? +(Math.min(sol.spec.stacks[0], sol.spec.stacks[1]) / sol.spec.pot).toFixed(1) : 0;
        if (A.dump === '1') {
          var sp = sol.spec, o = {}; for (var q2 in sp) if (q2 !== 'rng' && q2 !== 'ranges' && q2 !== 'gadget' && q2 !== 'lock' && q2 !== 'cancel') o[q2] = sp[q2];
          o.ranges = sp.ranges.map(function (w) { var a = []; for (var c = 0; c < w.length; c++) if (w[c] > 1e-6) a.push([c, +w[c].toPrecision(4)]); return a; });
          if (sp.gadget) o.gadget = { p: sp.gadget.p, alt: Array.prototype.map.call(sp.gadget.alt, function (x) { return +x.toFixed(2); }) };
          o.eliteP = sol.me; rec.spec = o;
        }
      }
      print('E ' + JSON.stringify(rec));
      n++;
    }
  }
  print('DONE spots=' + n + ' hands=' + hands);
})();
