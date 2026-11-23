/* Duplicate-deal cash benchmark for one target policy against one opponent type.
   jsc sim/bench/dup.js -- opp=advanced n=2 depth=20 blocks=4 hands=50 seed=1 scale=0.35 [target=elite[:arch]]

   opp      advanced | intermediate | beginner | elite | s:<scripted kind> (see sim/bench/scripted.js) | lbr:<action set> (n=2 only)
   n        table size: 2 (heads-up) or 6 (target in one seat, n-1 copies of the opponent)
   depth    stack in big blinds, reset before every hand (cash style). Blinds 25/50.
   blocks   independent matches; each block = `hands` deals, replayed n times with the line-up rotated one seat per
            replay, so the target plays every seat of every deal (fresh Game per replay: opponent models start empty).
   maxsecs  optional time budget: stop starting new blocks after this many seconds (at least 2 blocks)
   scale    Elite trialScale (the browser uses 1; the simulators use 0.35)
   mc       Monte-Carlo trials for preflop equities in the AIVAT correction (default 1500)
   det      1 (default): deterministic Elite. Every solve stops at a fixed iteration count per street
            (P.Elite.CONFIG.iterCap, about what a laptop reaches at browser settings) instead of on the wall clock,
            so results are bit-reproducible and independent of machine load. det=0 restores the wall-clock budgets
            (then `scale` sets them, as in Phase 0).
   caps     multiplier on the iteration caps in det mode (default 1 = browser-equivalent; 0.35 ~ the old sim scale)
   perdeal  1: also print the per-deal AIVAT values (bb), so runs on the same seed can be paired deal by deal
   cfg      Stage 2.2 search switches, key:value list into P.Elite.CONFIG.search (leaf:eq, safe:off, three:false, ...)
   oldjs    directory holding an older solver.js + elite.js (e.g. `git archive HEAD js`): `old` can then be used as
            target or opponent (old Elite, loaded side by side in its own namespace, also iteration-capped)
   Reports bb/100 for the target with 95% CIs: naive (seat-hands as iid), duplicate, duplicate + all-in EV,
   duplicate + AIVAT-lite chance correction (lib.js: aivatCorrections). */
load('sim/bench/lib.js');
load('sim/bench/scripted.js');
load('sim/bench/lbr.js');
(function () {
  var P = BENCH.loadAll(), A = BENCH.args;
  var N = +(A.n || 2), DEPTH = +(A.depth || 20), BLOCKS = +(A.blocks || 2), H = +(A.hands || 30), SEED = +(A.seed || 1), SCALE = +(A.scale || 0.35);
  var MC = +(A.mc || 1500), OPP = A.opp || 'advanced', TGT = A.target || 'elite', MAXSECS = +(A.maxsecs || 0);
  if (A.msmul) { P.Elite.CONFIG.msBudget *= +A.msmul; P.Elite.CONFIG.obsMsBudget *= +A.msmul; }
  // Stage 2.2 switches for A/B runs: cfg=key:value,key:value sets P.Elite.CONFIG.search (e.g. cfg=three:false,safe:off,leaf:eq)
  if (A.cfg) A.cfg.split(',').forEach(function (kv) { var p = kv.split(':'), v = p.slice(1).join(':'); try { v = JSON.parse(v); } catch (e) { /* plain string */ } P.Elite.CONFIG.search[p[0]] = v; });
  // investigation: econf=key:value,... sets P.Elite.CONFIG directly (e.g. econf=forcedFrac:1,alwaysForce:true)
  if (A.econf) A.econf.split(',').forEach(function (kv) { var p = kv.split(':'), v = p.slice(1).join(':'); try { v = JSON.parse(v); } catch (e) { } P.Elite.CONFIG[p[0]] = v; });
  var DET = A.det !== '0', CAPS = +(A.caps || 1), EB = DET ? { iterCap: true, capScale: CAPS } : null;
  var OLD = A.oldjs ? BENCH.loadOld(A.oldjs, DET ? null : 'clock', CAPS) : null;
  var ELITE_ARCHS = P.Archetypes.BY_TIER.elite;
  function tierPolicy(spec, b, k) {
    var parts = spec.split(':'), tier = parts[0], impl = null;
    if (tier === 'old') { if (!OLD) throw new Error('old needs oldjs=<dir>'); tier = 'elite'; impl = OLD; }
    var list = P.Archetypes.BY_TIER[tier];
    if (!list) throw new Error('unknown tier ' + tier);
    var arch = parts[1] || list[(b + k) % list.length];
    return { tier: tier, arch: arch, label: (impl ? 'old' : tier) + ':' + arch, impl: impl };
  }
  function oppPolicy(b, k) {
    if (OPP.indexOf('s:') === 0) { var kind = OPP.slice(2); return { factory: function (P, seat, g) { return SCRIPTED.make(kind, P, seat, g, BENCH.mix(SEED, b * 31 + k)); }, name: 's:' + kind, label: 's:' + kind }; }
    if (OPP.indexOf('lbr:') === 0) { var set = OPP.slice(4); return { factory: function (P, seat, g) { return LBR.make(set, P, seat, g, BENCH.mix(SEED, b * 37 + k)); }, name: 'lbr:' + set, label: 'lbr:' + set }; }
    return tierPolicy(OPP, b, k);
  }
  var K = BLOCKS * H;
  var dRaw = new Float64Array(K), dAll = new Float64Array(K), dAiv = new Float64Array(K), naive = [], naiveAiv = [];
  var blockRaw = [], blockAiv = [];
  var implDec = 0, paths = {}, tagRows = [], pfCall = {};
  var t0 = Date.now(), hands = 0, eliteDec = 0, eliteMs = 0, solved = 0, budgetHit = 0, maxMs = 0, oppDiag = {};
  var rng = new P.RNG(BENCH.mix(SEED, 0xabc));
  var hooks = {
    timing: function (seat, d, ms) {
      var g = curGame; if (g.bots[seat].impl) implDec++;
      if (g.bots[seat].tier !== 'elite' || seat !== tgtSeat) return;
      eliteDec++; eliteMs += ms; if (ms > maxMs) maxMs = ms;
      var pth = (d.meta && d.meta.path) || '?'; paths[pth] = (paths[pth] || 0) + 1;
      if ((pth === 'pre:allin-call' || pth === 'pre:allin-chart') && d.meta.probs) pfCall[g.state.hand.id] = d.meta.probs.call || 0;
      var nt = (d.meta.notes || []).join(' '), m = /solved (\d+) it\/(\d+)ms/.exec(nt);
      if (m && DET) solved++;
      else if (m) { solved++; var itTarget = Math.round(P.Elite.CONFIG.iters * Math.max(0.15, Math.min(1, SCALE))); if (+m[1] < itTarget) budgetHit++; }
    }
  };
  var curGame = null, tgtSeat = -1;
  var done = 0;
  for (var b = 0; b < BLOCKS; b++) {
    if (MAXSECS && b >= 2 && (Date.now() - t0) / 1000 > MAXSECS) break; // time budget: only whole blocks (outcome-independent stopping)
    done++;
    var pols = [tierPolicy(TGT, b, 0)];
    for (var i = 1; i < N; i++) pols.push(oppPolicy(b, i));
    var gseed = BENCH.mix(SEED, b + 1), bR = 0, bA = 0;
    for (var r = 0; r < N; r++) {
      var seats = []; for (var s = 0; s < N; s++) seats.push(pols[((s - r) % N + N) % N]); // policy i sits at seat (i + r) % N
      var g = BENCH.makeGame({ seats: seats, seed: gseed, depth: DEPTH, scale: SCALE, eliteBench: EB });
      curGame = g; tgtSeat = r;
      for (var k = 0; k < H; k++) {
        BENCH.prepHand(g, k % N, DEPTH, BENCH.mix(gseed, k + 1));
        var h = BENCH.playHand(g, hooks); hands++;
        var bb = g.state.bb;
        var c = BENCH.aivatCorrections(h, MC, rng);
        var net = h.result.net[r] / bb, cAiv = c.all[r] / bb, cAll = c.allin[r] / bb;
        var idx = b * H + k;
        dRaw[idx] += net / N; dAll[idx] += (net + cAll) / N; dAiv[idx] += (net + cAiv) / N;
        naive.push(net); naiveAiv.push(net + cAiv);
        if (A.tags === '1') { // investigation: where the target's (AIVAT) money goes - street the hand ended, showdown, last aggressor
          var la = -1, lst = 0; h.actions.forEach(function (x) { if (x.type === 'deal') lst++; else if (x.seat >= 0 && (x.type === 'raise' || x.type === 'bet')) la = x.seat === r ? 1 : 0; });
          // + preflop line (E = target, O = opponent; f/c/k/r/a), target position (HU: sb/bb), target's call-off
          // probability when it faced a preflop all-in (-1 if none), both hole classes (evaluator side, after the hand)
          var line = [], posT = h.sbSeat === r ? 'sb' : h.bbSeat === r ? 'bb' : 'o';
          h.actions.forEach(function (x) { if (x.street !== 0 || x.seat < 0 || x.type === 'sb' || x.type === 'bb' || x.type === 'ante' || x.type === 'deal' || x.type === 'return') return; line.push((x.seat === r ? 'E' : 'O') + (x.type === 'fold' ? 'f' : x.type === 'call' ? 'c' : x.type === 'check' ? 'k' : x.allIn ? 'a' : 'r')); });
          var post = []; h.actions.forEach(function (x) { if (x.type === 'deal' && x.street > 0) post.push('|'); else if (x.street > 0 && x.seat >= 0 && x.type !== 'return') post.push((x.seat === r ? 'E' : 'O') + (x.type === 'fold' ? 'f' : x.type === 'call' ? 'c' : x.type === 'check' ? 'k' : x.allIn ? 'a' : x.type === 'bet' ? 'b' : 'r')); });
          var ho = h.holes[r], oq = (r + 1) % N;
          tagRows.push([h.board.length, h.result && !h.result.uncontested ? 1 : 0, la, +(net + cAiv).toFixed(3), line.join(' '), posT, pfCall.hasOwnProperty(h.id) ? +pfCall[h.id].toFixed(3) : -1, P.Cards.classOf(ho[0], ho[1]), P.Cards.classOf(h.holes[oq][0], h.holes[oq][1]), post.join(' ')]);
          pfCall = {};
        }
        bR += net; bA += net + cAiv;
      }
      for (var q in g.bots) if (g.bots[q].bench && g.bots[q].bench.diag) { var dg = g.bots[q].bench.diag(); for (var dk in dg) oppDiag[dk] = (oppDiag[dk] || 0) + dg[dk]; }
    }
    blockRaw.push(bR / (H * N)); blockAiv.push(bA / (H * N));
  }
  var secs = (Date.now() - t0) / 1000;
  K = done * H; dRaw = dRaw.subarray(0, K); dAll = dAll.subarray(0, K); dAiv = dAiv.subarray(0, K);
  function f(o) { return { mean: +(100 * o.mean).toFixed(2), lo: +(100 * o.lo).toFixed(2), hi: +(100 * o.hi).toFixed(2), half: +(196 * o.se).toFixed(2), n: o.n }; }
  var res = {
    opp: OPP, target: TGT, n: N, depth: DEPTH, blocks: done, handsPerBlock: H, seed: SEED, scale: SCALE, det: DET, caps: CAPS,
    deals: K, seatHands: K * N, tableHands: hands, secs: +secs.toFixed(1), handsPerSec: +(hands / secs).toFixed(2),
    eliteDecisions: eliteDec, eliteMsAvg: +(eliteMs / Math.max(1, eliteDec)).toFixed(1), eliteMsMax: maxMs, solves: solved, solvesHitBudget: DET ? null : budgetHit, oldEliteDecisions: implDec,
    naive: f(BENCH.ci95(naive)), naiveAivat: f(BENCH.ci95(naiveAiv)),
    dup: f(BENCH.ci95(Array.prototype.slice.call(dRaw))), dupAllin: f(BENCH.ci95(Array.prototype.slice.call(dAll))), dupAivat: f(BENCH.ci95(Array.prototype.slice.call(dAiv))),
    blockMeansRaw: blockRaw.length > 1 ? f(BENCH.ci95(blockRaw)) : null, blockMeansAivat: blockAiv.length > 1 ? f(BENCH.ci95(blockAiv)) : null,
    oppDiag: oppDiag, paths: paths
  };
  if (A.tags === '1') res.tagRows = tagRows;
  if (A.perdeal === '1') res.perDealAivat = Array.prototype.map.call(dAiv, function (x) { return +x.toFixed(4); }); // bb per deal (pair runs on the same seed)
  var line = JSON.stringify(res);
  print(line);
})();
