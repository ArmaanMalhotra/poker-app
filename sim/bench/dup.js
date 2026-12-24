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
   rs       per-hand RNG streams (pairing fix, research/phase0/bench.md "Pairing fix and suite trim"): default 1 with det=1,
            0 restores the single session-long controller stream (the pre-fix behaviour). With rs=1 every decision's
            random draws (Elite, Brain bots, scripted/LBR bots) come from a stream keyed by (deal seed, seat, decision
            ordinal in the hand), and the AIVAT Monte-Carlo stream is reseeded per deal, so paired runs on the same seed
            share all draws except downstream of their own differing decisions within a hand.
   perdeal  1: also print the per-deal AIVAT values (bb), so runs on the same seed can be paired deal by deal
   perseat  1 (heads-up): also the target's per-deal AIVAT (bb) in the replay where it is the BB (perDealBB) / the SB (perDealSB)
   only     (heads-up, v3-turnfix) JSON file with a list of deal indices: play only the target's BB hand of those deals (the other
            deals stay 0). For a switch that can only change deals a wider switch changed, this re-measures it at a fraction
            of the cost; run the baseline with the same list, as the opponent models then see only these hands.
   cfg      Stage 2.2 search switches, key:value list into P.Elite.CONFIG.search (leaf:eq, safe:off, three:false, ...)
   oldjs    directory holding an older solver.js + elite.js (e.g. `git archive HEAD js`): `old` can then be used as
            target or opponent (old Elite, loaded side by side in its own namespace, also iteration-capped)
   ref      name of a frozen reference Elite under sim/bench/ref/<name>/ (roadmap M0: ref=elite-ref = the Elite shipped at
            309417d, md5s in sim/bench/ref/elite-ref/MANIFEST.md5). `ref` (or ref:<arch>) can then be used as opponent or target,
            e.g. opp=ref; with ref= and no opp= the opponent defaults to ref. Same eliteView API and det-mode iteration
            caps as the live Elite, its own frozen CONFIG (lib.js loadRef). Smoke test: sim/bench/test_ref.sh
   Phase 2 (long-memory exploitation bench; all optional, defaults reproduce the Phase 0/1 runs):
   hands    the session length. Opponent models (Elite's per-bot store, HUD stats, scripted bots' own state) live for
            the whole replay, so hands=500..2000 is a long-memory session per (opponent, seat rotation); every replay
            of the same deal sequence is a fresh long session. Stacks still reset every hand (cash style).
   sopt     options for the scripted bots, key:value list (tiltWin, tiltLoss, tiltLen, tiltold, stab, switch)
   tgtconf  Elite CONFIG overrides (top-level keys) for the target seat only, key:value list
   oppconf  Elite CONFIG overrides for the opponent Elite seats only (opp=elite / old); opp=eq is opp=elite with
            noExploit:true (equilibrium-only Elite), merged with oppconf
   curve    bucket size B: bb/100 (dup + AIVAT) by hand index within the session, buckets [0,B), [B,2B), ...
   memcheck 1: verify the long-memory duplicate structure (target seat per replay, identical cards per deal across
            replays, Elite's per-opponent hand counts grow 1 per hand and restart with each replay, scripted state fresh)
   ediag    1: install P.EliteDiag and aggregate every field Elite logs there (and unknown decision-meta fields) on the
            target's decisions: numbers -> mean/min/max, strings -> counts, arrays drained in place (tolerant reader)
   fcal=1   (ov-pop) the target's predicted vs actual opponent fold frequency after its heads-up postflop bets (res.foldCal)
   opp=h:<pool>  human-model bots (sim/bench/humanbots.js: pros | hhq | low | sticky); hum=1 flags every opponent seat as a
            human seat (state.seats[s].isHuman, which the app sets for the player's seat), so Elite's human-only layers apply
   opp=psy:<kind>[:strength]  opponents with one psychological habit (sim/bench/psybots.js; research/v3/psyche.md)
   uneven   lo-hi: random stacks (log-uniform, bb) per seat and deal instead of `depth` for everyone, e.g. uneven=5-150 (lib.js prepHand)
   tiltthr  thresholds for the tilt-detection precision/recall (default 0.15,0.25,0.4); tiltkey = profile field to read.
            Tilt metrics are produced automatically when the opponent is s:tilter.
   Reports bb/100 for the target with 95% CIs: naive (seat-hands as iid), duplicate, duplicate + all-in EV,
   duplicate + AIVAT-lite chance correction (lib.js: aivatCorrections). */
load('sim/bench/lib.js');
load('sim/bench/scripted.js');
load('sim/bench/humanbots.js');
load('sim/bench/psybots.js');
load('sim/bench/lbr.js');
(function () {
  var P = BENCH.loadAll(), A = BENCH.args;
  var N = +(A.n || 2), DEPTH = +(A.depth || 20), BLOCKS = +(A.blocks || 2), H = +(A.hands || 30), SEED = +(A.seed || 1), SCALE = +(A.scale || 0.35);
  var MC = +(A.mc || 1500), OPP = A.opp || (A.ref ? 'ref' : 'advanced'), TGT = A.target || 'elite', MAXSECS = +(A.maxsecs || 0);
  if (A.bp) BENCH.loadBP(A.bp, A.bpabs); // M1 blueprint leaves (used with cfg=bpLeaf:true)
  if (A.msmul) { P.Elite.CONFIG.msBudget *= +A.msmul; P.Elite.CONFIG.obsMsBudget *= +A.msmul; }
  // Stage 2.2 switches for A/B runs: cfg=key:value,key:value sets P.Elite.CONFIG.search (e.g. cfg=three:false,safe:off,leaf:eq)
  if (A.cfg) A.cfg.split(',').forEach(function (kv) { var p = kv.split(':'), v = p.slice(1).join(':'); try { v = JSON.parse(v); } catch (e) { /* plain string */ } P.Elite.CONFIG.search[p[0]] = v; });
  // investigation: econf=key:value,... sets P.Elite.CONFIG directly (e.g. econf=forcedFrac:1,alwaysForce:true)
  if (A.econf) A.econf.split(',').forEach(function (kv) { var p = kv.split(':'), v = p.slice(1).join(':'); try { v = JSON.parse(v); } catch (e) { } P.Elite.CONFIG[p[0]] = v; });
  var DET = A.det !== '0', CAPS = +(A.caps || 1), EB = DET ? { iterCap: true, capScale: CAPS } : null;
  var RS = A.rs !== undefined ? A.rs !== '0' : DET; // per-hand RNG streams (lib.js seedHand)
  // Phase 2 options
  var SOPT = BENCH.parseKV(A.sopt), TGTCONF = A.tgtconf ? BENCH.parseKV(A.tgtconf) : null, OPPCONF = A.oppconf ? BENCH.parseKV(A.oppconf) : null;
  if (OPP === 'eq') { OPP = 'elite'; OPPCONF = OPPCONF || {}; if (OPPCONF.noExploit === undefined) OPPCONF.noExploit = true; }
  if (TGTCONF || OPPCONF) BENCH.installSeatConf();
  var HUM = A.hum === '1'; // (ov-pop) flag the opponent seats as human seats (state.seats[s].isHuman, public in the app)
  var ONLY = A.only ? (function () { var o = {}; JSON.parse(read(A.only)).forEach(function (i) { o[i] = 1; }); return o; })() : null; // (v3-turnfix) see the header
  var CURVE = +(A.curve || 0), MEMCHECK = A.memcheck === '1', EDIAG = A.ediag === '1';
  var TILT_THR = (A.tiltthr || '0.15,0.25,0.4').split(',').map(Number), TILTKEY = A.tiltkey || null;
  var ediagAgg = {}, ediagN = 0, KNOWN_D = { path: 1, pfx: 1, kind: 1, combo: 1, pfK: 1, pfMapped: 1, pfmap: 1, onDecision: 1 };
  var KNOWN_META = { eq: 1, eqTrue: 1, probs: 1, notes: 1, forced: 1, cls: 1, street: 1, potBB: 1, tilt: 1, opts: 1, path: 1, solver: 1 };
  function aggField(name, v) {
    var a = ediagAgg[name] || (ediagAgg[name] = { n: 0 });
    a.n++;
    if (typeof v === 'number') { if (!isFinite(v)) return; a.sum = (a.sum || 0) + v; a.min = a.min === undefined ? v : Math.min(a.min, v); a.max = a.max === undefined ? v : Math.max(a.max, v); return; }
    var key = typeof v === 'string' || typeof v === 'boolean' ? String(v) : (function () { try { return JSON.stringify(v).slice(0, 80); } catch (e) { return '?'; } })();
    a.vals = a.vals || {}; if (a.vals[key] !== undefined || Object.keys(a.vals).length < 40) a.vals[key] = (a.vals[key] || 0) + 1; else a.other = (a.other || 0) + 1;
  }
  function scanObj(prefix, o, known) {
    for (var k in o) {
      if (known && known[k]) continue;
      var v = o[k];
      if (v === undefined || v === null || typeof v === 'function') continue;
      if (Array.isArray(v)) {
        for (var i = 0; i < v.length && i < 200; i++) {
          var el = v[i];
          if (el && typeof el === 'object' && !Array.isArray(el)) { // a log record: aggregate its fields (skip other seats' records)
            if (typeof el.seat === 'number' && el.seat !== tgtSeat) continue;
            for (var ek in el) {
              if (ek === 'hand' || ek === 'seat') continue;
              var ev = el[ek];
              if (ev === null || ev === undefined || typeof ev === 'function') continue;
              if (Array.isArray(ev) && ev.length && ev[0] && typeof ev[0] === 'object') { // e.g. leaks: [{what, ...}, ...] -> top entry's label
                var lab = ev[0].what || ev[0].name || ev[0].key;
                if (lab !== undefined) { aggField(prefix + k + '[].' + ek + '.top', String(lab)); continue; }
              }
              aggField(prefix + k + '[].' + ek, ev);
            }
          } else aggField(prefix + k + '[]', el);
        }
        if (prefix === 'D.') v.length = 0; // drained in place (the logger keeps pushing to the same array)
        continue;
      }
      if (typeof v === 'object') { for (var k2 in v) { var v2 = v[k2]; if (v2 !== null && typeof v2 !== 'function' && typeof v2 !== 'object') aggField(prefix + k + '.' + k2, v2); else if (v2 && typeof v2 === 'object') aggField(prefix + k + '.' + k2, v2); } continue; }
      aggField(prefix + k, v);
    }
  }
  if (EDIAG) {
    P.EliteDiag = { onDecision: function (x) {
      try { if (!x || !x.bot || x.bot.seat !== tgtSeat || curGame.bots[tgtSeat] !== x.bot) return; ediagN++; scanObj('D.', P.EliteDiag, KNOWN_D); } catch (e) { aggField('readerError', String(e).slice(0, 60)); }
    } };
  }
  var OLD = A.oldjs ? BENCH.loadOld(A.oldjs, DET ? null : 'clock', CAPS) : null;
  var REF = A.ref || /^ref(:|$)/.test(OPP) || /^ref(:|$)/.test(TGT) ? BENCH.loadRef(A.ref || 'elite-ref') : null; // after installSeatConf: the ref dispatcher wraps outermost
  var ELITE_ARCHS = P.Archetypes.BY_TIER.elite;
  function tierPolicy(spec, b, k) {
    var parts = spec.split(':'), tier = parts[0], impl = null, ref = null;
    if (tier === 'old') { if (!OLD) throw new Error('old needs oldjs=<dir>'); tier = 'elite'; impl = OLD; }
    if (tier === 'ref') { tier = 'elite'; ref = REF; }
    var list = P.Archetypes.BY_TIER[tier];
    if (!list) throw new Error('unknown tier ' + tier);
    var arch = parts[1] || list[(b + k) % list.length];
    return { tier: tier, arch: arch, label: (impl ? 'old' : ref ? 'ref' : tier) + ':' + arch, impl: impl, ref: ref };
  }
  function withConf(pol, conf) { if (conf) pol.conf = conf; return pol; }
  function oppPolicy(b, k) {
    if (OPP.indexOf('h:') === 0) { var hp = OPP.slice(2); return { factory: function (P, seat, g) { return HUMANBOTS.make(hp, P, seat, g, BENCH.mix(SEED, b * 41 + k), SOPT); }, name: 'h:' + hp, label: 'h:' + hp }; } // (ov-pop human-model bots)
    if (OPP.indexOf('psy:') === 0) { var py = OPP.slice(4); return { factory: function (P, seat, g) { return PSYBOTS.make(py, P, seat, g, BENCH.mix(SEED, b * 43 + k), SOPT); }, name: 'psy:' + py, label: 'psy:' + py }; } // (v3-psyche)
    if (OPP.indexOf('s:') === 0) { var kind = OPP.slice(2); return { factory: function (P, seat, g) { return SCRIPTED.make(kind, P, seat, g, BENCH.mix(SEED, b * 31 + k), SOPT); }, name: 's:' + kind, label: 's:' + kind }; }
    if (OPP.indexOf('lbr:') === 0) { var set = OPP.slice(4); return { factory: function (P, seat, g) { return LBR.make(set, P, seat, g, BENCH.mix(SEED, b * 37 + k)); }, name: 'lbr:' + set, label: 'lbr:' + set }; }
    return withConf(tierPolicy(OPP, b, k), OPPCONF);
  }
  var K = BLOCKS * H;
  var dRaw = new Float64Array(K), dAll = new Float64Array(K), dAiv = new Float64Array(K), naive = [], naiveAiv = [];
  var dBB = new Float64Array(K), dSB = new Float64Array(K); // perseat=1 (heads-up): the target's AIVAT per deal in its BB / SB hand
  var blockRaw = [], blockAiv = [];
  var implDec = 0, refDec = 0, paths = {}, tagRows = [], pfCall = {};
  var t0 = Date.now(), hands = 0, eliteDec = 0, eliteMs = 0, solved = 0, budgetHit = 0, maxMs = 0, oppDiag = {};
  var rng = new P.RNG(BENCH.mix(SEED, 0xabc));
  /* (ov-pop) fcal=1: calibration of the target's fold predictions. After each heads-up postflop bet/raise of the target
     from a solve, the opponent's predicted fold frequency at the child node (the solve's average strategy at that node,
     after the solve's own exploit locks, over its belief range minus the target's hole cards), then whether the
     opponent actually folded; aggregated per street|size bucket (res.foldCal) */
  var FCAL = A.fcal === '1', fcal = {}, fpend = null;
  function fcalDecision(g, seat, d) {
    fpend = null;
    if (!d || !d.action || d.action.type !== 'raise' || !g.eliteStores) return;
    var S = g.eliteStores[seat], ls = S && S.lastSolve, h = g.state.hand;
    if (!ls || ls.handId !== h.id || !ls.decSol || ls.actionIndex !== h.actions.length) return;
    var sol = ls.decSol, R = sol.tree.root, bi = -1, bd = 1e18;
    R.acts.forEach(function (x, i) { if (x.kind !== 'fold' && x.kind !== 'check' && x.kind !== 'call' && Math.abs(x.to - d.action.to) < bd) { bd = Math.abs(x.to - d.action.to); bi = i; } });
    var ch = bi >= 0 ? R.kids[bi] : null;
    if (!ch || ch.t !== 'a' || ch.p === R.p || !ch.acts || ch.acts[0].kind !== 'fold') return;
    var q = ch.p, Hq = sol.H[q], rO = sol.rootReach(q), st = sol.strategy(ch, true), hole = h.holes[seat], A2 = ch.acts.length;
    if (sol.lock) st = sol.locked(ch, st, rO);
    var tw = 0, f = 0;
    for (var x = 0; x < Hq.n; x++) { if (Hq.c1[x] === hole[0] || Hq.c1[x] === hole[1] || Hq.c2[x] === hole[0] || Hq.c2[x] === hole[1]) continue; tw += rO[x]; f += rO[x] * st[x * A2]; }
    if (!(tw > 0)) return;
    var fx = ch.fx, b = fx < 0.4 ? 0 : fx < 0.7 ? 1 : fx < 1.0 ? 2 : fx < 1.6 ? 3 : 4;
    fpend = { hand: h.id, opp: sol.seats[q], pred: f / tw, key: h.street + '|' + b + (ch.nb > 1 ? 'r' : '') };
  }
  var hooks = {
    beforeApply: function (seat, action, g) {
      if (!FCAL || !fpend || fpend.hand !== g.state.hand.id || seat !== fpend.opp) return;
      var c = fcal[fpend.key] || (fcal[fpend.key] = { n: 0, pred: 0, fold: 0 });
      c.n++; c.pred += fpend.pred; c.fold += action.type === 'fold' ? 1 : 0; fpend = null;
    },
    timing: function (seat, d, ms) {
      var g = curGame; if (g.bots[seat].impl) implDec++; if (g.bots[seat].eliteRef) refDec++;
      if (FCAL && seat === tgtSeat && g.bots[seat].tier === 'elite') try { fcalDecision(g, seat, d); } catch (e) { fpend = null; }
      if (g.bots[seat].tier !== 'elite' || seat !== tgtSeat) return;
      eliteDec++; eliteMs += ms; if (ms > maxMs) maxMs = ms;
      if (EDIAG && d && d.meta) try { scanObj('meta.', d.meta, KNOWN_META); } catch (e) { /* tolerant */ }
      var pth = (d.meta && d.meta.path) || '?'; paths[pth] = (paths[pth] || 0) + 1;
      if ((pth === 'pre:allin-call' || pth === 'pre:allin-chart') && d.meta.probs) pfCall[g.state.hand.id] = d.meta.probs.call || 0;
      var nt = (d.meta.notes || []).join(' '), m = /solved (\d+) it\/(\d+)ms/.exec(nt);
      if (m && DET) solved++;
      else if (m) { solved++; var itTarget = Math.round(P.Elite.CONFIG.iters * Math.max(0.15, Math.min(1, SCALE))); if (+m[1] < itTarget) budgetHit++; }
    }
  };
  var curGame = null, tgtSeat = -1, psyD = {}; // psyd=1: (v3-psyche) learned psychology reads at the end of each session
  var done = 0;
  /* ---- Phase 2: long-memory checks */
  var mc = { seatOk: 0, seatBad: 0, dealsCompared: 0, dealMismatch: 0, countOk: 0, countBad: 0, countSkipped: 0, sessions: [], freshOk: 0, freshBad: 0, errors: [] };
  var dealSig = {};
  function mcErr(m) { if (mc.errors.length < 20) mc.errors.push(m); }
  function memCheckSeats(g, seats, r, pols) {
    var ok = g.bots[r] && g.bots[r].tier === pols[0].tier && !g.bots[r].bench && g.bots[r].arch === pols[0].arch;
    for (var s = 0; s < N; s++) if (s !== r && seats[s] === pols[0]) ok = false;
    if (ok) mc.seatOk++; else { mc.seatBad++; mcErr('target not at seat ' + r); }
    var fresh = true;
    for (var s2 in g.bots) if (g.bots[s2].bench && g.bots[s2].bench.handsPlayed) fresh = false;
    if (fresh) mc.freshOk++; else { mc.freshBad++; mcErr('scripted state not fresh at replay ' + r); }
  }
  function memCheckHand(g, h, b, k, r, seats) {
    var key = b + ':' + k, sig = JSON.stringify({ sb: h.sbSeat, bb: h.bbSeat, holes: h.holes });
    if (r === 0) dealSig[key] = { sig: sig, board: h.board.slice() };
    else {
      var o = dealSig[key]; mc.dealsCompared++;
      var m = Math.min(o.board.length, h.board.length), same = o.sig === sig;
      for (var i = 0; i < m; i++) if (o.board[i] !== h.board[i]) same = false;
      if (!same) { mc.dealMismatch++; mcErr('deal ' + key + ' differs in replay ' + r); }
    }
    if (!g.eliteStores || !g.eliteStores[r]) { mc.countSkipped++; return; }
    for (var s = 0; s < N; s++) if (s !== r) {
      var rd = BENCH.eliteRead(g, r, s);
      if (rd.n === null) { mc.countSkipped++; continue; }
      if (rd.n === k + 1) mc.countOk++; else { mc.countBad++; mcErr('replay ' + r + ' hand ' + k + ' seat ' + s + ': Elite count ' + rd.n + ' expected ' + (k + 1)); }
    }
  }
  function memCheckEnd(g, r, seats) {
    var row = { block: done - 1, replay: r, eliteSeat: r, oppHands: {}, oppSample: {}, scriptedHands: {} };
    row.oppModelHands = {};
    for (var s = 0; s < N; s++) if (s !== r) { var rd = BENCH.eliteRead(g, r, s); row.oppHands[s] = rd.n; row.oppSample[s] = rd.sample; row.oppModelHands[s] = rd.omHands; if (g.bots[s].bench) row.scriptedHands[s] = g.bots[s].bench.handsPlayed; }
    if (mc.sessions.length < 60) mc.sessions.push(row);
  }
  /* ---- Phase 2: tilt detection (truth = the tilter's own state during the hand; score = Elite's estimate before it) */
  var tiltPairs = [], tiltSrc = null, tvIn = [], tvOut = [], tiltAlt = {};
  function tiltHand(tn, val) {
    var any = false;
    tn.forEach(function (x) {
      tiltPairs.push([x.truth ? 1 : 0, x.score === null || x.score === undefined ? NaN : x.score]); if (x.truth) any = true;
      for (var src in x.all || {}) (tiltAlt[src] = tiltAlt[src] || []).push([x.truth ? 1 : 0, x.all[src]]);
    });
    (any ? tvIn : tvOut).push(val);
  }
  function tiltReport() {
    if (!tiltPairs.length) return null;
    var main = tiltStats(tiltPairs);
    main.source = tiltSrc;
    main.eliteInTilt = tvIn.length > 1 ? fci(BENCH.ci95(tvIn)) : null;    // target bb/100 (AIVAT, per seat-hand) in hands with >= 1 tilted tilter
    main.eliteNotTilt = tvOut.length > 1 ? fci(BENCH.ci95(tvOut)) : null;
    main.bySource = {};
    for (var src in tiltAlt) { var o = tiltStats(tiltAlt[src]); main.bySource[src] = { auc: o.auc, thresholds: o.thresholds, scored: o.scored }; }
    return main;
  }
  function tiltStats(tiltPairs) {
    var pos = 0, scored = 0; tiltPairs.forEach(function (p) { pos += p[0]; if (!isNaN(p[1])) scored++; });
    var out = { pairs: tiltPairs.length, tiltedRate: +(pos / tiltPairs.length).toFixed(4), scored: scored, thresholds: [] };
    TILT_THR.forEach(function (t) {
      var tp = 0, fp = 0, fn = 0;
      tiltPairs.forEach(function (p) { var pred = !isNaN(p[1]) && p[1] >= t; if (pred && p[0]) tp++; else if (pred) fp++; else if (p[0]) fn++; });
      out.thresholds.push({ thr: t, tp: tp, fp: fp, fn: fn, precision: tp + fp ? +(tp / (tp + fp)).toFixed(3) : null, recall: tp + fn ? +(tp / (tp + fn)).toFixed(3) : null });
    });
    // AUC (rank statistic; unscored = 0)
    var xs = tiltPairs.map(function (p) { return [isNaN(p[1]) ? 0 : p[1], p[0]]; }).sort(function (a, b) { return a[0] - b[0]; });
    var rk = 0, i = 0, sumPos = 0;
    while (i < xs.length) { var j = i; while (j < xs.length && xs[j][0] === xs[i][0]) j++; var avg = (i + j + 1) / 2; for (var q = i; q < j; q++) if (xs[q][1]) sumPos += avg; i = j; }
    var nP = pos, nN = xs.length - pos;
    out.auc = nP && nN ? +((sumPos - nP * (nP + 1) / 2) / (nP * nN)).toFixed(3) : null;
    return out;
  }
  function fci(o) { return { mean: +(100 * o.mean).toFixed(2), lo: +(100 * o.lo).toFixed(2), hi: +(100 * o.hi).toFixed(2), half: +(196 * o.se).toFixed(2), n: o.n }; }
  var curveSecs = {};
  for (var b = 0; b < BLOCKS; b++) {
    if (MAXSECS && b >= 2 && (Date.now() - t0) / 1000 > MAXSECS) break; // time budget: only whole blocks (outcome-independent stopping)
    done++;
    var pols = [withConf(tierPolicy(TGT, b, 0), TGTCONF)];
    for (var i = 1; i < N; i++) pols.push(oppPolicy(b, i));
    var gseed = BENCH.mix(SEED, b + 1), bR = 0, bA = 0;
    for (var r = 0; r < N; r++) {
      var seats = []; for (var s = 0; s < N; s++) seats.push(pols[((s - r) % N + N) % N]); // policy i sits at seat (i + r) % N
      var g = BENCH.makeGame({ seats: seats, seed: gseed, depth: DEPTH, scale: SCALE, eliteBench: EB, reseed: RS });
      curGame = g; tgtSeat = r;
      seats.forEach(function (pol, s) { if (pol.conf) g.bots[s].eliteConf = pol.conf; });
      if (HUM) for (var hs = 0; hs < N; hs++) if (hs !== r) g.state.seats[hs].isHuman = true; // (ov-pop) hum=1: every opponent seat is flagged as the human (public "You" flag)
      if (MEMCHECK) memCheckSeats(g, seats, r, pols);
      var tilters = []; for (var ts in g.bots) if (g.bots[ts].bench && g.bots[ts].bench.kind === 'tilter') tilters.push(+ts);
      for (var k = 0; k < H; k++) {
        var dealSeed = BENCH.mix(gseed, k + 1);
        if (ONLY && !(ONLY[b * H + k] && (N !== 2 || r === (k + 1) % 2))) continue; // (only=: the target's BB hand of the listed deals)
        BENCH.prepHand(g, k % N, DEPTH, dealSeed);
        var tiltNow = tilters.map(function (ts) { var rd = BENCH.eliteRead(g, r, ts, TILTKEY); if (rd.tiltSrc) tiltSrc = rd.tiltSrc; return { truth: !!g.bots[ts].bench.tilted, score: rd.tilt, all: rd.tilts }; });
        var th0 = Date.now();
        var h = BENCH.playHand(g, hooks); hands++;
        if (CURVE) { var cb = Math.floor(k / CURVE); curveSecs[cb] = (curveSecs[cb] || 0) + (Date.now() - th0) / 1000; }
        if (MEMCHECK) memCheckHand(g, h, b, k, r, seats);
        var bb = g.state.bb;
        var c = BENCH.aivatCorrections(h, MC, RS ? new P.RNG(BENCH.mix(dealSeed, 0xa17a7) || 3) : rng);
        var net = h.result.net[r] / bb, cAiv = c.all[r] / bb, cAll = c.allin[r] / bb;
        var idx = b * H + k;
        dRaw[idx] += net / N; dAll[idx] += (net + cAll) / N; dAiv[idx] += (net + cAiv) / N;
        if (h.bbSeat === r) dBB[idx] += net + cAiv; else if (h.sbSeat === r) dSB[idx] += net + cAiv;
        naive.push(net); naiveAiv.push(net + cAiv);
        if (tilters.length) tiltHand(tiltNow, net + cAiv);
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
      if (MEMCHECK) memCheckEnd(g, r, seats);
      if (A.psyd === '1' && g.eliteStores && g.eliteStores[r] && g.eliteStores[r].prof) for (var ps in g.eliteStores[r].prof) { var py2 = g.eliteStores[r].prof[ps].psy; if (py2 && +ps !== r) ['B', 'E'].forEach(function (fk3) { P.PsyRead.CFG[fk3].x.forEach(function (nm, j, X) { var c = psyD[fk3 + '.' + nm] || (psyD[fk3 + '.' + nm] = []); c.push([py2[fk3].m[j], Math.sqrt(py2[fk3].V[j * X.length + j])]); }); }); }
      for (var q in g.bots) if (g.bots[q].bench && g.bots[q].bench.diag) { var dg = g.bots[q].bench.diag(); for (var dk in dg) oppDiag[dk] = (oppDiag[dk] || 0) + dg[dk]; }
    }
    blockRaw.push(bR / (H * N)); blockAiv.push(bA / (H * N));
  }
  var secs = (Date.now() - t0) / 1000;
  K = done * H; dRaw = dRaw.subarray(0, K); dAll = dAll.subarray(0, K); dAiv = dAiv.subarray(0, K);
  function f(o) { return { mean: +(100 * o.mean).toFixed(2), lo: +(100 * o.lo).toFixed(2), hi: +(100 * o.hi).toFixed(2), half: +(196 * o.se).toFixed(2), n: o.n }; }
  var res = {
    opp: OPP, target: TGT, n: N, depth: DEPTH, blocks: done, handsPerBlock: H, seed: SEED, scale: SCALE, det: DET, caps: CAPS, rs: RS,
    deals: K, seatHands: K * N, tableHands: hands, secs: +secs.toFixed(1), handsPerSec: +(hands / secs).toFixed(2),
    eliteDecisions: eliteDec, eliteMsAvg: +(eliteMs / Math.max(1, eliteDec)).toFixed(1), eliteMsMax: maxMs, solves: solved, solvesHitBudget: DET ? null : budgetHit, oldEliteDecisions: implDec, ref: REF ? REF.__ref.name : null, refEliteDecisions: refDec,
    naive: f(BENCH.ci95(naive)), naiveAivat: f(BENCH.ci95(naiveAiv)),
    dup: f(BENCH.ci95(Array.prototype.slice.call(dRaw))), dupAllin: f(BENCH.ci95(Array.prototype.slice.call(dAll))), dupAivat: f(BENCH.ci95(Array.prototype.slice.call(dAiv))),
    blockMeansRaw: blockRaw.length > 1 ? f(BENCH.ci95(blockRaw)) : null, blockMeansAivat: blockAiv.length > 1 ? f(BENCH.ci95(blockAiv)) : null,
    oppDiag: oppDiag, paths: paths
  };
  if (A.tags === '1') res.tagRows = tagRows;
  if (ONLY) { res.onlyIdx = Object.keys(ONLY).map(Number); res.onlyBB = res.onlyIdx.map(function (i) { return +dBB[i].toFixed(3); }); }
  if (FCAL) { res.foldCal = {}; for (var fk2 in fcal) { var fc = fcal[fk2]; res.foldCal[fk2] = { n: fc.n, pred: +(fc.pred / fc.n).toFixed(4), fold: +(fc.fold / fc.n).toFixed(4) }; } }
  if (A.sopt) res.sopt = SOPT;
  if (TGTCONF) res.tgtconf = TGTCONF;
  if (A.psyd === '1') { res.psyReads = {}; for (var pk in psyD) { var pv = psyD[pk], pm = 0, pn = 0, pp = 0; pv.forEach(function (x) { pm += x[0]; pn += x[1]; pp += Math.abs(x[0]) >= x[1] ? (x[0] > 0 ? 1 : -1) : 0; }); res.psyReads[pk] = { mean: +(pm / pv.length).toFixed(3), sd: +(pn / pv.length).toFixed(3), net_on: +(pp / pv.length).toFixed(2), n: pv.length }; } }
  if (OPPCONF) res.oppconf = OPPCONF;
  if (A.econf) res.econf = A.econf;
  if (CURVE) {
    res.curve = [];
    for (var cb = 0; cb * CURVE < H; cb++) {
      var xs = [], xr = [];
      for (var bb2 = 0; bb2 < done; bb2++) for (var kk = cb * CURVE; kk < Math.min(H, (cb + 1) * CURVE); kk++) { xs.push(dAiv[bb2 * H + kk]); xr.push(dRaw[bb2 * H + kk]); }
      res.curve.push({ from: cb * CURVE, to: Math.min(H, (cb + 1) * CURVE), aivat: xs.length > 1 ? f(BENCH.ci95(xs)) : null, raw: xr.length > 1 ? f(BENCH.ci95(xr)) : null, secs: +(curveSecs[cb] || 0).toFixed(1) });
    }
  }
  if (MEMCHECK) { mc.pass = mc.seatBad === 0 && mc.dealMismatch === 0 && mc.countBad === 0 && mc.freshBad === 0 && mc.dealsCompared > 0; res.memcheck = mc; }
  var tr = tiltReport(); if (tr) res.tilt = tr;
  if (EDIAG) {
    var ed = { decisions: ediagN, fields: {} };
    for (var fk in ediagAgg) { var a = ediagAgg[fk], o = { n: a.n }; if (a.sum !== undefined) { o.mean = +(a.sum / a.n).toFixed(4); o.min = a.min; o.max = a.max; } if (a.vals) o.vals = a.vals; if (a.other) o.other = a.other; ed.fields[fk] = o; }
    res.eliteDiag = ed;
  }
  if (A.perseat === '1') { res.perDealBB = Array.prototype.map.call(dBB.subarray(0, K), function (x) { return +x.toFixed(4); }); res.perDealSB = Array.prototype.map.call(dSB.subarray(0, K), function (x) { return +x.toFixed(4); }); }
  if (A.perdeal === '1') res.perDealAivat = Array.prototype.map.call(dAiv, function (x) { return +x.toFixed(4); }); // bb per deal (pair runs on the same seed)
  var line = JSON.stringify(res);
  print(line);
})();
