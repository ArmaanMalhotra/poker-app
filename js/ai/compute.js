/* Browser-only compute layer for the Elite tier's postflop search (research/elite-diagnosis.md, "Stage 2.3 compute").
   Never loaded by the sims / jsc: there every solve stays synchronous (and iteration-capped in bench mode), so the
   headless bench, the deterministic hashes and the tests are untouched.

   - Where solves run. A Web Worker built from a Blob of the solver's own module sources (P.SRC: rng, cards, evaluator,
     equity, solver register their module functions), which works on file:// as well as http(s). If a worker cannot be
     made (or dies, or misses the watchdog) every solve runs on the main thread in short slices with a yield between
     them (MessageChannel), so the page stays responsive. ?compute=slice forces that fallback, ?compute=off restores the
     old synchronous path.
   - How elite.js is driven without changing its synchronous code: P.Solver.provider intercepts P.Solver.solve/solve3.
     A decision (or the observation hooks of an action, Game._elitePre) is run as a pure dry run; the first solve that
     has no result yet throws NEED, the solve is computed asynchronously, cached, and the call is replayed. Nothing
     before a solve call has side effects in elite.js (beliefs are built idempotently, aiRng is only used after the
     solves), so the replay that completes is exactly the synchronous call with the solves' results filled in.
   - Search time = think time. When an Elite bot's postflop turn starts, its think time is drawn first
     (P.Elite.thinkPlan: same distribution as before, public information only), and the decision solve runs for that
     long (anytime: the average strategy when time runs out), clamped to [floorMs, capMs] after the turn started and
     never past hardMs. The bot then waits out the rest of its think time; meanwhile the observation solves that its
     action will trigger (another Elite's range update) are computed, so applying the action costs nothing.
   - Flat timing (Phase 2): the bot acts at max(think time, minWait), where minWait is fixed from the plan when the turn
     starts and every solve of the turn is cut off by then, so the realised delay never reveals how hard the solve was.
   - Fallback: a solve that produced nothing (worker failure) yields an empty result; elite.js then takes its usual
     brain.js fallback for that decision.
   - Pondering (M2, research/elite-diagnosis.md "M2 speed and pondering"; CFG.ponder, ?ponder=0 turns it off). While
     the opponent of an Elite bot in a heads-up postflop pot is thinking (a person or a bot), a second worker pre-solves
     the decision that bot would face after the opponent's likely actions that keep the betting round going (a check
     by the first player; bets/raises at the table's preset sizes and min / all-in). Each branch is a dry run of the
     bot's own observation hook and decision on a copy of ITS OWN view (seat view, its own store, tracker and RNG
     copies): only public information plus its own cards, nothing of another bot, no card that is not dealt yet
     (branches that would end the betting round are never pondered). The observation solve of a branch runs with the
     same budget a live one gets and is then frozen; the decision solve keeps iterating while the worker is idle. When
     the real action matches, the real requests carry the same fingerprint (fp + a hash of the whole spec) and owner
     seat: the observation result is handed over as is (so the beliefs, hence the decision spec, are identical) and the
     decision solve continues from its pondered state for the usual think-time window. Think time is untouched (the
     search window is still fixed by the plan when the turn starts), so pondering only adds iterations.
   Dev: ?perf=1 logs PERF / PERFOBS lines per Elite decision and LONGTASK lines (PerformanceObserver 'longtask'). */
(function (P) {
  'use strict';
  if (typeof window === 'undefined' || !P.Solver) return;

  var CFG = {
    capMs: 2300,         // the decision's search ends at most this long after the turn started
    hardMs: 2500,        // no solve of a turn (decision, forced re-solve, observation prefetch) runs past this
    floorMs: 800,        // never less search than the old fixed browser budget (420 ms x 1.9), even at fast speeds
    marginMs: 120,       // search ends this long before the think time does
    obsReserveMs: 450,   // kept free when another Elite will run an observation solve of this action
    iterMax: 2000,       // iteration cap of a decision solve in the browser (normally the clock stops it first)
    ownFrac: 1 / 1.6,    // decision solve without the bot's hand in its list: share left for the forced re-solve = 0.6/1.6
    sliceMs: 24,         // main-thread fallback: longest run of solver iterations between yields
    workerChunkMs: 60,   // worker: yields this often so cancel messages get through
    ponderChunkMs: 150,  // ponder worker: longer turns per solve, because switching solves can mean reloading one into WebAssembly memory
    wasmMax: 6, wasmMaxSmall: 3, // solves kept loaded per worker by the WebAssembly engine (about 10 MB each); Small = phones, tablets, few cores
    watchdogMs: 900,     // a worker answer this late past the hard cap: the worker is dropped for the fallback
    ponder: true,        // M2: pre-solve the bot's likely next decision while its opponent thinks (?ponder=0 / =1)
    ponderMax: 6, ponderMaxSmall: 3, // pondered solves kept in a ponder worker (lowest priority dropped first): no more than stay loaded (wasmMax)
    ponderObsWaitMs: 6000, // a pondered observation solve that has not frozen by then is given up (main side)
    // --- v3-compute (research/v3/compute.md): use the time the table already shows. Each switch off = the old behaviour.
    fullThink: true,     // a decision's search may run for the whole drawn think time (up to thinkCapMs), not just the first capMs of it
    thinkCapMs: 5000,    //   (think times are unchanged: about a third of them are longer than the old 2.3 s search cap)
    early: true,         // start the next player's own decision solve the moment the previous action is applied, i.e. while
                         //   the table still shows the bet, collects the chips and deals the card (~2 s at Normal speed)
    pool: true,          // 2-3 ponder workers that keep running during live solves where the machine has the cores (poolSize);
                         //   false = one ponder worker that pauses for every live solve
    ponder3: true,       // ponder in pots of 3+ players too: the next Elite's decision after the actor's fold / check / call / bet
    ponderClose: true,   // also pre-solve the observation of a call / check that closes the street (it needs no card), so
                         //   the click applies at once and the next street starts from a finished belief update
    ponderSizes: 2,      // extra bet sizes pondered: the pot fractions this seat used most in this session (public actions only)
    obsLiveMul: 3,       // a live observation solve on a bot's turn may use up to this many times its budget, inside the turn's fixed wait
    ponderObsMul: 3,     // a pondered observation solve may run this many times the live budget before it is frozen
    ponderObsMinIt: 60,  //   ... but not before this many iterations (if the player acts first, the live solve takes it over)
    ponderIterMax: 1500, // a pondered decision stops here (converged long before; saves battery)
    adaptLo: 90, adaptHi: 350, // average flop / turn iterations below / above which the hand lists shrink / grow (adaptHands)
    guardMs: 250         // flat timing: every solve of the turn (decision, forced re-solve, observation prefetch) must end by
                         // span + reserve + guardMs, and the bot never acts before that (dec.minWait), so the realised delay
                         // is max(think time, a bound fixed when the turn starts): it cannot depend on the hand or the solve
  };
  var Q = location.search || '';
  var qm = /[?&]compute=(worker|slice|off)\b/.exec(Q);
  var PERF = /[?&]perf=1\b/.test(Q);
  var mode = qm ? qm[1] : 'worker', modeWhy = qm ? 'url' : 'default';
  var NC = P.Cards.NCOMBO;
  /* v3-compute: ponder workers for this device. Phones and tablets, and machines with fewer than 4 cores, keep one ponder
     worker that pauses during live solves (at most one busy core), as before. ?pool=N forces N (tests; 0 = the old rule). */
  function poolSize() {
    var q = /[?&]pool=(\d)\b/.exec(Q), nav = window.navigator || {}, hc = nav.hardwareConcurrency || 2;
    if (q) return Math.min(4, +q[1]);
    if (!CFG.pool || hc < 4) return 0;
    if (/Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent || '') || (/Mac/.test(nav.platform || '') && nav.maxTouchPoints > 1)) return 0;
    if (nav.deviceMemory && nav.deviceMemory < 4) return 0;
    return hc >= 8 ? 3 : 2;
  }
  var POOL = poolSize();
  if (!POOL) { CFG.ponderMax = CFG.ponderMaxSmall; CFG.wasmMax = CFG.wasmMaxSmall; }
  function now() { return Date.now(); }

  /* ------------------------------------------------------------------ worker */
  /* runs inside the worker (its source is shipped as text, so it may only use P = the worker's own Poker namespace) */
  function workerMain(P, wasmMax) {
    if (P.Solver.WASM) P.Solver.WASM.max = wasmMax;
    var jobs = {}, queue = [], ch = new MessageChannel(), real = 0, held = false, pc = {}, pumping = false;
    ch.port1.onmessage = function () { var f = queue.shift(); if (f) f(); };
    function later(f) { queue.push(f); ch.port2.postMessage(0); }
    self.onmessage = function (e) {
      var m = e.data;
      if (m.cmd === 'ping') { self.postMessage({ id: m.id, pong: 1 }); return; }
      if (m.cmd === 'bp') { if (P.BPLeaf) P.BPLeaf.register(m.data); return; } // M1: a blueprint leaf table (decoded on the main thread)
      if (m.cmd === 'ponder') { addPonder(m); return; }
      if (m.cmd === 'pdrop') { dropPonder(m); return; }
      if (m.cmd === 'hold') { held = !!m.on; if (!held) pump(); return; } // a real solve runs in the other worker
      if (m.cmd === 'cancel') { if (jobs[m.id]) jobs[m.id].stop = true; return; }
      if (m.cmd === 'csolve') { var cj = jobs[m.id] = { stop: false }; try { runCoach(m, cj); } catch (err) { delete jobs[m.id]; self.postMessage({ id: m.id, error: String((err && err.stack) || err) }); } return; }
      if (m.cmd !== 'solve') return;
      var job = jobs[m.id] = { stop: false };
      try { run(m, job); } catch (err) { delete jobs[m.id]; real = 0; self.postMessage({ id: m.id, error: String((err && err.stack) || err) }); }
    };
    function snapshot(s, m, build) {
      var H = s.H.map(function (x) { return { n: x.n, combo: x.combo, c1: x.c1, c2: x.c2, w: x.w, pos: x.pos, map: x.map, nRep: x.nRep }; });
      var o = { t: s.t, ms: s.ms || 0, build: build, H: H, three: m.three, we: !!s.we };
      if (m.three) {
        var N = s.tree.cur;
        o.cur = N ? { p: N.p, acts: N.acts, st: P.Solver.regMatch(N.sum, s.H[N.p].n, N.acts.length) } : null;
        if (m.cev && N && s.t > 0) o.cev = s.curActionEVs(); // (Learn-mode review solves only)
      } else {
        var R = s.tree.root;
        o.root = { p: R.p, acts: R.acts }; o.st = s.strategy(R, true);
        if ((m.wantEV || m.spec.wantEV) && s.t > 0) o.ev = s.rootActionEVs();
        if (m.spec.wantBR !== undefined && m.spec.wantBR !== null && s.t > 0) o.br = s.brValue(m.spec.wantBR); // Phase 2 budget
      }
      return o;
    }
    /* M2 pondering (ponder worker only): pc[key] = { owner, kind 'obs' | 'dec', tag {hand, idx}, prio, m, s, frozen }.
       Real solves always come first; pondering runs in chunks only while no real solve is in progress. */
    function addPonder(m) {
      if (pc[m.key]) return;
      pc[m.key] = { owner: m.owner, kind: m.kind, tag: m.tag, prio: m.prio, m: m, s: null, frozen: null, runMs: 0, build: 0 };
      var keys = Object.keys(pc);
      while (keys.length > m.max) { // drop the lowest-priority unfrozen decision entry
        var lo = null;
        keys.forEach(function (k) { var e = pc[k]; if (e.kind === 'dec' && (!lo || e.prio < pc[lo].prio)) lo = k; });
        if (!lo) break; delete pc[lo]; keys = Object.keys(pc);
      }
      pump();
    }
    function dropPonder(m) {
      Object.keys(pc).forEach(function (k) {
        var e = pc[k];
        if (e.tag.hand !== m.hand || e.tag.idx < m.idx) { if (e.kind === 'obs' && !e.frozen) self.postMessage({ pondered: k, gone: true }); delete pc[k]; }
      });
    }
    function pump() { if (!pumping) { pumping = true; later(tick); } }
    function tick() {
      if (real > 0 || held) { pumping = false; return; } // resumed when the real solve ends
      var best = null, bk = null;
      Object.keys(pc).forEach(function (k) {
        var e = pc[k];
        if (e.frozen || (e.s && e.s.t >= e.m.iters)) return;
        // the decision of the bot to act (prio 1000) comes first until it is usable, then observation solves, then the rest
        var et = e.s ? e.s.t : 0, sc = e.kind === 'obs' ? 1e9 + e.prio : e.prio >= 1000 && et < 150 ? 2e9 : e.prio / (1 + et);
        if (!best || sc > best.sc) { best = { sc: sc }; bk = k; }
      });
      if (!bk) { pumping = false; return; }
      var e = pc[bk], tc = Date.now();
      try {
        if (!e.s) {
          var sp = e.m.spec; if (e.m.rng !== null) sp.rng = new P.RNG(e.m.rng);
          e.s = e.m.three ? new P.Solver.Solver3(sp) : new P.Solver.Solver(sp); e.build = Date.now() - tc;
          if (e.m.three && !e.s.tree.cur) delete pc[bk]; // off its tree: the live call finds out by itself
          else if (e.m.own >= 0 && e.s.H[e.s.tree.root.p].pos[e.m.own] < 0) self.postMessage({ pondered: bk, noOwn: true }); // a forced re-solve will follow
        } else {
          while (e.s.t < e.m.iters && Date.now() - tc < e.m.chunk) e.s.run(1, 0);
          e.runMs += Date.now() - tc;
          if (e.kind === 'obs' && (e.s.t >= e.m.iters || (e.runMs >= e.m.ms && e.s.t >= e.m.minIt))) {
            e.frozen = snapshot(e.s, e.m, e.build); e.s = null;
            self.postMessage({ pondered: bk, r: e.frozen });
          }
        }
      } catch (err) { delete pc[bk]; if (e.kind === 'obs') self.postMessage({ pondered: bk, gone: true }); }
      later(tick);
    }
    /* Learn-mode review solves (coach worker only, js/coach.js): budgeted by iterations and by active time; while held (a
       bot is solving in another worker) the job pauses without counting time */
    function runCoach(m, job) {
      var spec = m.spec, t0 = Date.now();
      if (m.rng !== null) spec.rng = new P.RNG(m.rng);
      var s = m.three ? new P.Solver.Solver3(spec) : new P.Solver.Solver(spec), build = Date.now() - t0, active = 0;
      var runnable = !m.three || !!s.tree.cur;
      function step() {
        if (held && !job.stop) { setTimeout(step, 40); return; }
        var tc = Date.now();
        while (runnable && !job.stop && s.t < m.iters && !(s.t >= m.minIt && active + (Date.now() - tc) >= m.ms)) {
          if (Date.now() - tc >= m.chunk) { active += Date.now() - tc; later(step); return; }
          s.run(1, 0);
        }
        active += Date.now() - tc;
        delete jobs[m.id];
        var snap = snapshot(s, m, build); snap.active = active;
        self.postMessage({ id: m.id, r: snap });
      }
      step();
    }
    function run(m, job) {
      var spec = m.spec, pe = m.pkey ? pc[m.pkey] : null, s, build, pt = 0, t0 = Date.now();
      if (pe && pe.owner === m.owner && !!pe.m.three === !!m.three) { // a pondered solve of this exact spec, by this bot
        delete pc[m.pkey];
        if (pe.frozen) { delete jobs[m.id]; pe.frozen.pondered = 'frozen'; self.postMessage({ id: m.id, r: pe.frozen }); return; }
        if (pe.kind === 'obs') self.postMessage({ pondered: m.pkey, gone: true }); // the real solve takes it over
        if (pe.s) { s = pe.s; pt = s.t; build = pe.build; }
        if (pe.kind === 'obs' && m.liveMs && pe.runMs) m.deadline = Math.min(m.deadline, t0 + Math.max(0, m.liveMs - pe.runMs)); // it already had part of its budget
      }
      if (!s) {
        if (m.rng !== null) spec.rng = new P.RNG(m.rng);
        s = m.three ? new P.Solver.Solver3(spec) : new P.Solver.Solver(spec); build = Date.now() - t0;
      }
      real++;
      var deadline = m.deadline, est = 0, runnable = !m.three || !!s.tree.cur;
      // the bot's own hand is not in this (public) solve's list: a forced re-solve follows, leave it its share
      if (m.own >= 0 && !m.three && s.H[s.tree.root.p].pos[m.own] < 0) deadline = t0 + (deadline - t0) * m.ownFrac;
      function step() {
        var tc = Date.now();
        while (runnable && !job.stop && s.t < m.iters) {
          var tn = Date.now();
          if (s.t >= 1 && tn + 0.5 * est >= m.hard) break;
          if (s.t >= m.minIt && tn + 0.5 * est >= deadline) break;
          if (tn - tc >= m.chunk) { later(step); return; }
          s.run(1, 0);
          var d = Date.now() - tn; est = est ? 0.7 * est + 0.3 * d : d;
        }
        delete jobs[m.id];
        var snap = snapshot(s, m, build); snap.pt = pt; if (pt) snap.pondered = 'warm';
        real--;
        self.postMessage({ id: m.id, r: snap });
        if (real === 0 && Object.keys(pc).length) pump();
      }
      step();
    }
  }

  var worker = null, wReady = null, jobs = {}, nextId = 1, cw = null, cwDead = false;
  // pws = the ponder workers (one, or POOL of them); preg[key].w = the index of the worker that holds a pondered solve
  var PON = CFG.ponder && !/[?&]ponder=0\b/.test(Q), pws = [], preg = {}, nown = {}, pwait = {}, pobs = {}, ptok = 0;
  var PST = { branches: 0, obsPondered: 0, decPondered: 0, hitObs: 0, hitDec: 0, decMiss: 0, ponderIt: 0 };
  function workerSource() {
    var S = P.SRC || {}, names = ['rng', 'cards', 'evaluator', 'equity', 'solver'];
    names.forEach(function (n) { if (typeof S[n] !== 'function') throw new Error('module source missing: ' + n); });
    if (typeof S.solver_wasm === 'function') names.push('solver_wasm'); // v3-solver: the solver's WebAssembly engine
    if (typeof S.bpabs === 'function' && typeof S.bpleaf === 'function') names = names.concat(['bpabs', 'bpleaf']); // M1 (code only; tables arrive by message)
    return 'self.Poker = {};\n' + names.map(function (n) { return '(' + S[n].toString() + ')(self.Poker);'; }).join('\n') +
      '\n(' + workerMain.toString() + ')(self.Poker, ' + CFG.wasmMax + ');\n';
  }
  function toFallback(why) {
    if (mode === 'slice') return;
    mode = 'slice'; modeWhy = why; ponderOff('fallback');
    if (worker) { try { worker.terminate(); } catch (e) { /* already gone */ } worker = null; }
    Object.keys(jobs).forEach(function (id) { var j = jobs[id]; delete jobs[id]; if (j.ping) j.ping(false); else j.resolve(null); });
    console.log('COMPUTE mode=slice (' + why + ')');
  }
  function onWorkerMsg(e) {
    var m = e.data;
    if (m.pondered && m.noOwn) { var nf = nown[m.pondered]; delete nown[m.pondered]; if (nf) nf(); return; }
    if (m.pondered) { var w = pwait[m.pondered]; if (w) { delete pwait[m.pondered]; w(m.gone ? null : m.r); } if (m.gone) delete preg[m.pondered]; return; }
    var j = jobs[m.id];
    if (!j) return;
    delete jobs[m.id];
    if (j.ping) j.ping(true); else j.resolve(m);
  }
  var holds = 0;
  function toPonder(m) { pws.forEach(function (W) { W.postMessage(m); }); }
  /* the least loaded ponder worker for a new entry (own decisions count more: they should get a core to themselves) */
  function pickWorker() {
    var load = pws.map(function () { return 0; }), b = 0, k;
    for (k in preg) if (load[preg[k].w] !== undefined && !preg[k].done) load[preg[k].w] += preg[k].load || 1;
    for (k = 1; k < load.length; k++) if (load[k] < load[b]) b = k;
    return b;
  }
  function holdPonder(d) {
    var was = holds > 0; holds = Math.max(0, holds + d);
    if (!POOL && was !== (holds > 0)) toPonder({ cmd: 'hold', on: holds > 0 });
    if (cw && was !== (holds > 0)) cw.postMessage({ cmd: 'hold', on: holds > 0 }); // Learn-mode review solves wait too
  }
  function ponderOff(why) {
    if (!PON) return;
    PON = false; preg = {}; pobs = {}; nown = {};
    pws.forEach(function (W) { try { W.terminate(); } catch (e) { /* gone */ } }); pws = [];
    Object.keys(pwait).forEach(function (k) { var w = pwait[k]; delete pwait[k]; w(null); });
    console.log('COMPUTE ponder off (' + why + ')');
  }
  /* the ponder workers are made at the first Elite postflop pot, so tables without Elites never pay for them */
  var workerUrl = null;
  function makePool() {
    if (pws.length || !PON || !workerUrl) return;
    try {
      for (var i = 0; i < Math.max(1, POOL); i++) {
        var W = new Worker(workerUrl);
        W.onmessage = onWorkerMsg; W.onerror = function (e) { ponderOff('ponder worker error: ' + (e && e.message)); };
        pws.push(W);
      }
    } catch (e) { ponderOff('no ponder worker: ' + e.message); return; }
    if (!POOL && holds > 0) toPonder({ cmd: 'hold', on: true });
    if (P.BPLeaf && P.BPLeaf.listen) P.BPLeaf.listen(function (w) { // (tables registered before now are replayed)
      try { toPonder({ cmd: 'bp', data: w }); } catch (e) { console.warn('COMPUTE: blueprint table not sent: ' + e.message); }
    });
  }
  function startWorker() {
    var url;
    try {
      url = URL.createObjectURL(new Blob([workerSource()], { type: 'text/javascript' }));
      worker = new Worker(url);
    } catch (e) { toFallback('no worker: ' + e.message); wReady = Promise.resolve(false); return; }
    worker.onmessage = onWorkerMsg;
    worker.onerror = function (e) { toFallback('worker error: ' + (e && e.message)); };
    workerUrl = url;
    // M1: every blueprint leaf table the page registers (js/ai/bp/, loaded on demand by elite.js) goes to the workers, before
    // any solve that uses it (elite.js only picks leaf 'bp' once the table is registered here, and messages arrive in order)
    if (P.BPLeaf && P.BPLeaf.listen) P.BPLeaf.listen(function (w) {
      var t0 = now();
      if (worker) try { worker.postMessage({ cmd: 'bp', data: w }); } catch (e) { console.warn('COMPUTE: blueprint table not sent: ' + e.message); }
      if (PERF) console.log('PERFBP ' + JSON.stringify({ stack: w.stack, post: now() - t0 }));
    });
    wReady = new Promise(function (res) {
      var id = nextId++;
      jobs[id] = { ping: function (ok) { if (ok) console.log('COMPUTE mode=worker (' + location.protocol + ')'); res(ok); } };
      worker.postMessage({ cmd: 'ping', id: id });
      setTimeout(function () { if (jobs[id]) { delete jobs[id]; toFallback('worker ping timeout'); res(false); } }, 4000);
    });
  }
  /* the spec as data (no RNG object, no callbacks) */
  function wire(spec) {
    var o = {}, k;
    for (k in spec) if (k !== 'rng' && k !== 'cancel' && typeof spec[k] !== 'function') o[k] = spec[k];
    return o;
  }

  /* a worker result with the interface elite.js uses (the methods mirror Solver / Solver3) */
  function Remote(r, spec) {
    this.t = r.t; this.ms = r.ms; this.buildMs = r.build; this.we = r.we; this.H = r.H; this.spec = spec; this.remote = true;
    this.tree = r.three ? { root: null, cur: r.cur } : { root: r.root };
    this._st = r.st || null; this._ev = r.ev || null; this._br = r.br !== undefined ? r.br : null; this._cev = r.cev || null;
    this.pt = r.pt || 0; this.pondered = r.pondered || null; // M2: iterations done while pondering / 'warm' | 'frozen'
  }
  Remote.prototype.brValue = function () { return this._br !== null ? this._br : 0; };
  Remote.prototype.rootProbs = function (combo) {
    var R = this.tree.root, h = this.H[R.p].pos[combo];
    if (h < 0) return null;
    var A = R.acts.length, out = [];
    for (var a = 0; a < A; a++) out.push(this._st[h * A + a]);
    return out;
  };
  Remote.prototype.rootRangeStrategy = function () { var R = this.tree.root; return { H: this.H[R.p], A: R.acts.length, st: this._st, acts: R.acts }; };
  Remote.prototype.rootActionEVs = function () {
    if (this._ev) return this._ev;
    console.warn('COMPUTE: rootActionEVs missing (solve with 0 iterations)');
    var R = this.tree.root, n = this.H[R.p].n;
    return R.acts.map(function () { return new Float64Array(n); });
  };
  Remote.prototype.curActionEVs = function () { return this._cev; };
  Remote.prototype.curProbs = function (combo) {
    var N = this.tree.cur; if (!N) return null;
    var h = this.H[N.p].pos[combo]; if (h < 0) return null;
    var A = N.acts.length, out = [];
    for (var a = 0; a < A; a++) out.push(N.st[h * A + a]);
    return out;
  };
  /* no solve completed: no combo is solved, so elite.js takes its brain.js fallback; never reused as an observation
     (forced reads true), and an observation hook that gets one keeps only the HUD-model update */
  function empty(three) {
    var map = new Int16Array(NC); map.fill(-1);
    var H0 = { n: 0, combo: new Int16Array(0), w: new Float64Array(0), pos: map, map: map, nRep: 0 };
    var o = { t: 0, ms: 0, H: [H0, H0, H0], empty: true, tree: three ? { root: null, cur: null } : { root: { p: 0, acts: [] } },
      rootProbs: function () { return null; }, curProbs: function () { return null; },
      rootRangeStrategy: function () { return { H: H0, A: 0, st: new Float64Array(0), acts: [] }; },
      rootActionEVs: function () { return []; }, brValue: function () { return 0; } };
    Object.defineProperty(o, 'forced', { get: function () { return true; }, set: function () {} });
    return o;
  }

  function workerSolve(spec, three, j, viaPonder) { // viaPonder: the ponder worker holding this solve
    var W = viaPonder || worker;
    return new Promise(function (resolve) {
      var id = nextId++, done = false;
      var timer = setTimeout(function () {
        if (done) return; done = true; delete jobs[id];
        if (viaPonder) ponderOff('watchdog'); else toFallback('watchdog: no answer ' + CFG.watchdogMs + ' ms past the hard cap');
        resolve(null);
      }, Math.max(0, j.hard - now()) + CFG.watchdogMs);
      jobs[id] = { resolve: function (m) {
        if (done) return; done = true; clearTimeout(timer);
        if (!m) { resolve(null); return; }
        if (m.error) { console.error('COMPUTE worker solve failed: ' + m.error); resolve(null); return; }
        resolve(new Remote(m.r, spec));
      } };
      W.postMessage({ cmd: 'solve', id: id, spec: wire(spec), rng: spec.rng ? spec.rng.s : null, three: three, iters: j.iters,
        deadline: j.deadline, hard: j.hard, minIt: j.minIt, own: j.own, ownFrac: CFG.ownFrac, wantEV: j.wantEV, chunk: CFG.workerChunkMs,
        pkey: viaPonder ? j.pkey : null, owner: ownerOf(spec, j.seat), liveMs: j.liveMs || 0 });
    });
  }
  /* main-thread fallback: the same loop as the worker's, in slices of at most sliceMs (one iteration can be longer) */
  var mq = [], mch = new MessageChannel();
  mch.port1.onmessage = function () { var f = mq.shift(); if (f) f(); };
  function yieldMain(f) { mq.push(f); mch.port2.postMessage(0); }
  function sliceSolve(spec, three, j) {
    return new Promise(function (resolve) {
      yieldMain(function () { // the construction is one task of its own (measured 1-25 ms)
        var t0 = now(), s = three ? new P.Solver.Solver3(spec) : new P.Solver.Solver(spec), build = now() - t0;
        var deadline = j.deadline, est = 0, runnable = !three || !!s.tree.cur;
        if (j.own >= 0 && !three && s.H[s.tree.root.p].pos[j.own] < 0) deadline = t0 + (deadline - t0) * CFG.ownFrac;
        s.buildMs = build;
        function step() {
          var tc = now();
          while (runnable && s.t < j.iters) {
            var tn = now();
            if (s.t >= 1 && tn + 0.5 * est >= j.hard) break;
            if (s.t >= j.minIt && tn + 0.5 * est >= deadline) break;
            if (tn - tc + est >= CFG.sliceMs && tn > tc) { yieldMain(step); return; }
            s.run(1, 0);
            var d = now() - tn; est = est ? 0.7 * est + 0.3 * d : d;
          }
          resolve(s);
        }
        yieldMain(step);
      });
    });
  }
  async function solveAsync(spec, three, j) {
    if (mode === 'worker' && wReady) await wReady;
    var pe = PON && pws.length && j.pkey ? preg[j.pkey] : null, r = null;
    if (pe && pe.owner === ownerOf(spec, j.seat)) { // M2: this bot pondered exactly this solve: continue it in the ponder worker
      delete preg[j.pkey];
      r = await workerSolve(spec, three, j, pws[pe.w]);
      if (r) { if (pe.kind === 'obs') PST.hitObs++; else { PST.hitDec++; PST.ponderIt += r.pt || 0; } return r; }
      if (now() >= j.hard) return null;
    } else if (PON && j.dec) PST.decMiss++;
    // pondering pauses while a real solve runs elsewhere, so it never takes CPU from a live decision
    holdPonder(1);
    try { r = mode === 'worker' && worker ? await workerSolve(spec, three, j) : await sliceSolve(spec, three, j); } finally { holdPonder(-1); }
    if (r === null && mode === 'slice' && now() < j.hard) r = await sliceSolve(spec, three, j); // the worker died mid-solve
    return r;
  }

  /* ------------------------------------------------------------------ replay driver */
  var NEED = { computeNeed: true }, cur = null;
  /* the bot a solve belongs to: spec.owner, or (3+ player specs do not carry it) the seat whose code asked for it */
  function ownerOf(spec, seat) { return spec.owner !== undefined ? spec.owner : seat; }
  function fp(spec, three) {
    var s = (three ? '3|' : '2|') + spec.board.join(',') + '|' + spec.pot + '|' + spec.bets.join(',') + '|' + spec.stacks.join(',') + '|' + spec.toAct + '|' +
      (spec.must || []).join(',') + '|' + spec.leaf + '|' + (spec.gadget ? spec.gadget.p : '-') + '|' + (spec.extraTo ? spec.extraTo.join(',') : '') + '|' +
      (spec.path ? JSON.stringify(spec.path) : '') + '|' + (spec.rng ? spec.rng.s : '') + '|' + (spec.lock ? spec.lock.shift + JSON.stringify(spec.lock.sh || null) + JSON.stringify(spec.lock.fq || null) + (spec.lock.mdl ? JSON.stringify(spec.lock.mdl) : '') : '') + '|' +
      (spec.gadget && spec.gadget.pg ? spec.gadget.pg : '') + '|' + (spec.wantBR !== undefined ? spec.wantBR : '');
    var sum = 0;
    spec.ranges.forEach(function (r, q) { if (r) for (var k = q; k < r.length; k += 5) sum += r[k] * (k + 1); });
    return s + '|' + sum;
  }
  /* M2: fingerprint of the WHOLE spec (fp plus a hash of every range / gadget weight and the remaining tree fields): the
     key under which a pondered solve is matched, so a hit is always a solve of the identical spec */
  var hbuf = new Float32Array(1), hbits = new Uint32Array(hbuf.buffer);
  function hashArr(h, a) { if (!a) return Math.imul(h ^ 0x9e37, 16777619) >>> 0; for (var i = 0; i < a.length; i++) { hbuf[0] = a[i]; h = Math.imul(h ^ hbits[0], 16777619) >>> 0; } return h; }
  function pkeyOf(spec, f) {
    var h = 2166136261 >>> 0;
    (spec.ranges || []).forEach(function (r) { h = hashArr(h, r); });
    if (spec.gadget) { h = hashArr(h, spec.gadget.alt); h = hashArr(h, spec.gadget.e || null); }
    var rest = {}, k; // every remaining plain field of the spec, so a field added later can never cause a false match
    for (k in spec) if (k !== 'ranges' && k !== 'gadget' && k !== 'rng' && k !== 'cancel' && typeof spec[k] !== 'function') rest[k] = spec[k];
    return f + '#' + (h >>> 0).toString(36) + '#' + JSON.stringify(rest);
  }
  P.Solver.provider = function (spec, three) {
    var c = cur;
    if (!c) return null;
    if (c.byFp) { // a Learn-mode review step (coachTry): solves keyed by fingerprint, any order
      var cf = fp(spec, three), got = c.byFp[cf];
      if (got) return got;
      c.miss = { spec: spec, three: three, fp: cf };
      throw NEED;
    }
    var k = c.k++, f = fp(spec, three), hit = c.cache[k];
    if (hit && hit.fp === f) return hit.sol;
    if (hit) c.cache.length = k; // the call diverged from the dry run (should not happen): recompute from here
    if (c.final) { c.syncMiss = (c.syncMiss || 0) + 1; return null; } // inside a real Game.apply: solve here, synchronously
    c.miss = { spec: spec, three: three, k: k, fp: f, pkey: PON ? pkeyOf(spec, f) : null, stage: c.stage || null };
    throw NEED;
  };
  async function drive(ctx, fn, plan) {
    for (;;) {
      ctx.k = 0; ctx.miss = null; cur = ctx;
      var out, err = null;
      try { out = fn(); } catch (e) { err = e; } finally { cur = null; }
      if (!err) return { ok: true, out: out };
      if (err !== NEED) throw err;
      var m = ctx.miss, j = plan(ctx, m), t0 = now();
      j.pkey = m.pkey; j.dec = ctx.phase === 'decide'; j.seat = ctx.seat;
      var sol = await solveAsync(m.spec, m.three, j);
      if (ctx.alive && !ctx.alive()) return { ok: false };
      ctx.cache[m.k] = { fp: m.fp, sol: sol || empty(m.three) };
      ctx.solves.push({ it: sol ? sol.t : 0, pt: sol && sol.pt ? sol.pt : 0, pond: sol && sol.pondered ? sol.pondered : undefined, ms: now() - t0, run: sol ? Math.round(sol.ms) : 0, build: sol ? sol.buildMs : 0, three: m.three,
        forced: !!(m.spec.must && m.spec.must.some(function (x) { return x >= 0; })), empty: !sol, street: m.spec.board.length - 2, leaf: m.three ? undefined : m.spec.leaf, wasm: sol ? !!sol.we : undefined });
    }
  }
  function liveSeats(h) { var o = []; for (var i = 0; i < h.p.length; i++) if (h.p[i].inHand && !h.p[i].folded) o.push(i); return o; }
  function isElite(game, s) { var b = game.bots[s]; return !!(b && b.tier === 'elite' && !b.impl && !b.bench); }
  function active() { return mode !== 'off'; }

  /* ------------------------------------------------------------------ Learn-mode hand review (js/coach.js)
     A third worker, made on the first review solve (none while the review is off), runs the review's solves at low
     priority: a job pauses while any bot solve is in flight (holdPonder), and its budget counts active time only. The
     review's replay steps are dry runs like the bots' (coachTry: a solve not computed yet throws NEED). */
  function coachWorker() {
    if (cw || cwDead || mode !== 'worker') return cw;
    try {
      cw = new Worker(URL.createObjectURL(new Blob([workerSource()], { type: 'text/javascript' })));
      cw.onmessage = onWorkerMsg;
      cw.onerror = function (e) { console.warn('COMPUTE coach worker error: ' + (e && e.message)); cwDead = true; try { cw.terminate(); } catch (x) { /* gone */ } cw = null;
        Object.keys(jobs).forEach(function (id) { var j = jobs[id]; if (j.coach) { delete jobs[id]; j.resolve(null); } }); };
      console.log('COMPUTE coach worker started');
      if (holds > 0) cw.postMessage({ cmd: 'hold', on: true });
      if (P.BPLeaf && P.BPLeaf.listen) P.BPLeaf.listen(function (w) { if (cw) try { cw.postMessage({ cmd: 'bp', data: w }); } catch (e) { /* table not sent: that solve keeps the old leaves */ } });
    } catch (e) { cwDead = true; cw = null; console.warn('COMPUTE no coach worker: ' + e.message); }
    return cw;
  }
  function coachTry(ctx, fn) {
    ctx.miss = null; cur = ctx;
    try { return { ok: true, out: fn() }; } catch (e) { if (e === NEED) return { ok: false, need: ctx.miss }; throw e; } finally { cur = null; }
  }
  /* b: {iters, ms (active time)} -> a Remote, or null when it failed */
  function coachSolve(spec, three, b) {
    var W = coachWorker();
    if (!W) { // no worker: the main-thread slices (yielding), wall-clock budget
      var t = now();
      return sliceSolve(spec, three, { iters: b.iters, deadline: t + b.ms, hard: t + b.ms * 3, minIt: three ? 12 : 9, own: -1 });
    }
    return new Promise(function (resolve) {
      var id = nextId++;
      jobs[id] = { coach: true, resolve: function (m) {
        if (!m || m.error) { if (m && m.error) console.warn('COMPUTE coach solve failed: ' + m.error); resolve(null); return; }
        resolve(new Remote(m.r, spec));
      } };
      W.postMessage({ cmd: 'csolve', id: id, spec: wire(spec), rng: spec.rng ? spec.rng.s : null, three: three, iters: b.iters, ms: b.ms, minIt: three ? 12 : 9,
        wantEV: true, cev: three, chunk: CFG.workerChunkMs });
    });
  }

  /* ------------------------------------------------------------------ public API (ui.js) */
  var pend = null, thinkIv = [], thinkOpen = null;
  /* v3-icm: a tournament hand's preflop solve (js/ai/icmpf.js, ~0.2-0.5 s on a laptop, once or twice per hand), and the on-the-fly cash
     solves (elite.js rsJob, up to 1-2 s with 6-7 players in), in slices of
     sliceMs on the main thread so the page stays responsive; it counts as think time. false = the table was left */
  async function icmWarm(game, seat, o) {
    if (!P.Elite || !P.Elite.icmJob) return true;
    for (var j; (j = P.Elite.icmJob(game.eliteView(seat)) || P.Elite.rsJob(game.eliteView(seat)));) {
      for (var t0 = now(), mx = 0, n = 0, fin = false, t; !fin;) {
        t = now(); fin = j.step(CFG.sliceMs); n++; mx = Math.max(mx, now() - t);
        if (!fin) { await new Promise(yieldMain); if (o && o.alive && !o.alive()) return false; }
      }
      if (PERF) console.log('PERFPF ' + JSON.stringify({ seat: seat, slices: n, longest: mx, ms: now() - t0 }));
    }
    return true;
  }
  /* o: {scale: think-time multiplier (table speed), alive: () => false once the table was left} -> the decision */
  async function decideBot(game, o) {
    var seat = game.toAct(), bot = game.bots[seat], h = game.state.hand;
    if (h && h.street === 0) adaptHands();
    if (active() && bot && h && isElite(game, seat) && !(await icmWarm(game, seat, o))) return null; // (v3-icm)
    if (!active() || !bot || !isElite(game, seat) || !h || h.street === 0 || !P.Elite || !P.Elite.thinkPlan) return game.decideBot();
    var t0 = now(), scale = (o && o.scale) || 1;
    var plan = P.Elite.thinkPlan(bot, game.eliteView(seat));
    var live = liveSeats(h), reserve = live.length === 2 && live.some(function (s) { return s !== seat && isElite(game, s); }) ? CFG.obsReserveMs : 0;
    var cap = CFG.fullThink ? CFG.thinkCapMs : CFG.capMs, hardCap = cap + CFG.hardMs - CFG.capMs;
    var span = Math.max(CFG.floorMs, Math.min(cap, plan.min * scale - CFG.marginMs) - reserve);
    var minWait = Math.min(hardCap, span + reserve + CFG.guardMs); // public: fixed before anything is solved
    var hole = h.holes[seat], ctx = { phase: 'decide', cache: [], solves: [], alive: o && o.alive, end: t0 + span, hard: t0 + Math.min(hardCap, span + CFG.guardMs),
      own: hole ? P.Cards.comboIndex(hole[0], hole[1]) : -1, seat: seat };
    var rt = { seat: seat, plan: plan };
    var r = await drive(ctx, function () { P.EliteRT = rt; try { return game.decideBot(); } finally { P.EliteRT = null; } }, function (c, m) {
      var unforced = !m.three && !(m.spec.must && m.spec.must.some(function (x) { return x >= 0; }));
      // Phase 2: a plain solve followed by an exploit solve leaves the rest of the window to it (spec.share)
      var dl = m.spec.share ? now() + Math.max(0, c.end - now()) * m.spec.share : c.end;
      return { iters: CFG.iterMax, deadline: dl, hard: c.hard, minIt: m.three ? 12 : 9, own: unforced ? c.own : -1, wantEV: !!m.spec.wantEV };
    });
    if (!r.ok) return null;
    var dec = r.out;
    noteIters(ctx);
    if (dec) dec.minWait = minWait;
    if (PERF && dec) console.log('PERF ' + JSON.stringify({ mode: mode, seat: seat, street: h.street, n: game.numPlayers, live: live.length, bb: Math.round(game.startStack / game.bb),
      think: dec.think, plan: plan.min, span: Math.round(span), ms: now() - t0, path: dec.meta && dec.meta.path, solves: ctx.solves }));
    return dec;
  }
  /* compute the observation solves `action` will trigger (other Elites' range updates) before it is applied;
     o.hard: absolute time no solve may pass (the bot's turn cap), o.alive as above */
  async function prefetchApply(game, action, o) {
    if (active()) for (var ws in game.bots) if (isElite(game, +ws)) await icmWarm(game, +ws, o); // (v3-icm) the watching bots' ranges (the tournament solve is shared, so only the first one waits)
    pend = null;
    var h = game.state.hand;
    if (!active() || !h || h.done || h.street === 0 || !P.Elite) return;
    var live = liveSeats(h);
    if (live.length !== 2 || !live.some(function (s) { return isElite(game, s); })) return;
    var t0 = now(), ctx = { phase: 'obs', cache: [], solves: [], alive: o && o.alive };
    var r = await drive(ctx, function () { game._elitePre(action); }, function (c, m) {
      var t = now(), ms = m.spec.msBudget || 400, dl = t + ms;
      // v3-compute: on a bot's turn the table waits until o.hard anyway, so the range update may use that time (a human's click never waits longer)
      if (o && o.hard) dl = Math.min(CFG.fullThink ? t + CFG.obsLiveMul * ms : dl, o.hard - 20);
      var hd = Math.max(dl, t + 1500); if (o && o.hard) hd = Math.min(hd, o.hard); // a bot's turn: never past its fixed bound
      return { iters: m.spec.iters || 200, deadline: dl, hard: hd, minIt: m.spec.msBudget ? 9 : 1, own: -1, wantEV: !m.three, liveMs: o && o.hard ? dl - t : ms };
    });
    if (!r.ok) return;
    pend = { game: game, hand: h.id, n: h.actions.length, key: JSON.stringify(action), ctx: ctx };
    if (PERF && ctx.solves.length) console.log('PERFOBS ' + JSON.stringify({ mode: mode, ms: now() - t0, turn: o && o.t0 ? now() - o.t0 : null, street: h.street, solves: ctx.solves }));
  }
  /* Game.apply with the prefetched observation solves (a mismatch or a miss just solves synchronously as before) */
  function apply(game, action, hinfo) {
    var p = pend, h = game.state.hand; pend = null;
    noteSize(game, action);
    if (!p || p.game !== game || !h || p.hand !== h.id || p.n !== h.actions.length || p.key !== JSON.stringify(action)) return game.apply(action, hinfo);
    p.ctx.final = true; p.ctx.k = 0; cur = p.ctx;
    try { return game.apply(action, hinfo); } finally {
      cur = null;
      if (p.ctx.syncMiss) console.warn('COMPUTE: ' + p.ctx.syncMiss + ' observation solve(s) missed the prefetch');
    }
  }
  /* ------------------------------------------------------------------ M2 pondering (main side) */
  function cloneView(v) { return typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v)); }
  function cloneTracker(tr) {
    var t = Object.create(Object.getPrototypeOf(tr)), k;
    for (k in tr) if (Object.prototype.hasOwnProperty.call(tr, k)) t[k] = tr[k];
    t.w = tr.w.map(function (a) { return Float32Array.from(a); });
    return t;
  }
  function cloneStore(S) {
    var o = {}, k;
    for (k in S) o[k] = S[k];
    if (S.prof) { o.prof = {}; for (k in S.prof) o.prof[k] = S.prof[k]; }
    if (S.hand) {
      var hb = {}; for (k in S.hand) hb[k] = S.hand[k];
      if (hb.b) hb.b = hb.b.map(function (w) { return w ? Float32Array.from(w) : w; });
      ['sigs', 'gifts'].forEach(function (a) { if (hb[a]) hb[a] = hb[a].slice(); });
      o.hand = hb;
    }
    return o;
  }
  /* the Elite bot's own view (Game.eliteView) on private copies: its seat view, store, tracker and RNG; nothing else */
  function hypoView(game, E) {
    var view = game.seatView(E), W = game.worldFor(E, view), W2 = {}, k;
    for (k in W) W2[k] = W[k];
    W2.tracker = cloneTracker(W.tracker); W2.elite = cloneStore(W.elite || {});
    return { seat: E, bot: game.bots[E], state: cloneView(view), world: function () { return W2; }, tracker: W2.tracker, aiRng: new P.RNG(game.aiRng.s),
      trialScale: game.trialScale, botSeed: game._botSeed(E), bench: null };
  }
  /* public candidate actions of `actor` that keep the betting round going with E to act next */
  function raiseStep(bb) { var half = bb / 2, best = 1; for (var p = 1; p <= half; p *= 10) [1, 2, 2.5, 5].forEach(function (m) { var v = m * p; if (v <= half && v === Math.round(v) && v > best) best = v; }); return best; }
  /* the pot fractions a seat has bet / raised postflop in this session (public actions; the table's own bookkeeping) */
  var tally = { game: null, f: {} };
  function noteSize(game, action) {
    var h = game.state.hand;
    if (tally.game !== game) tally = { game: game, f: {} };
    if (!h || h.done || h.street === 0 || action.type !== 'raise') return;
    var L = P.Engine.legal(game.state); if (!L || action.to >= L.maxTo || action.to <= L.minTo) return;
    var fr = Math.round(50 * (action.to - L.currentBet) / Math.max(1, L.pot + L.toCall)) / 50, T = tally.f[L.seat] || (tally.f[L.seat] = {});
    for (var k in T) T[k] *= 0.9;
    T[fr] = (T[fr] || 0) + 1;
  }
  function usualSizes(game, seat) {
    var T = tally.game === game ? tally.f[seat] : null;
    return T ? Object.keys(T).sort(function (a, b) { return T[b] - T[a]; }).slice(0, CFG.ponderSizes).map(Number) : [];
  }
  /* sizes: exact raise-to amounts tried first (the sizes of the pondering bot's own solve tree for this node) */
  function hypoActions(game, actor, E, multi, sizes) {
    var En = P.Engine, st = game.state, L = En.legal(st), out = [], seen = {};
    if (!L || L.seat !== actor) return out;
    function add(a) {
      var key = a.type + (a.to || ''); if (seen[key]) return; seen[key] = 1;
      try {
        var s2 = cloneView(game.seatView(E));
        if (!En.act(s2, a)) return;
        var h2 = s2.hand;
        if (!h2.done && h2.street === st.hand.street && h2.toAct === E) out.push(a);
      } catch (e) { /* would deal a card: not pondered */ }
    }
    if (multi && L.toCall > 0) { add({ type: 'fold' }); add({ type: 'call' }); } // (3+ players: these can leave the round open)
    if (L.canCheck) add({ type: 'check' });
    if (L.canRaise) {
      if (sizes) sizes.forEach(function (t) { t = Math.round(t); add({ type: 'raise', to: t >= 0.9 * L.maxTo ? L.maxTo : Math.max(t, L.minTo) }); });
      if (sizes && !multi) return out; // a bot that bets solver sizes: nothing else is worth the time
      var RS = raiseStep(st.bb), potAfterCall = L.pot + L.toCall;
      usualSizes(game, actor).concat([0.75, 0.5, 1]).forEach(function (f) { // the table's preset buttons (ui.js preset / snapRaise)
        var v = Math.round((L.currentBet + f * potAfterCall) / RS) * RS;
        add({ type: 'raise', to: v >= L.maxTo ? L.maxTo : v <= L.minTo ? L.minTo : v });
      });
      add({ type: 'raise', to: L.minTo }); add({ type: 'raise', to: L.maxTo });
    }
    return out;
  }
  /* one branch: E's observation hook for action a, the action on the copy, E's belief update and decision (dry run) */
  function hypoRun(game, E, a, ctx) {
    var V = hypoView(game, E), street = V.state.hand.street;
    if (!a) { ctx.stage = 'dec'; return P.Elite.decide(game.bots[E], V); } // v3-compute: E is next to act: its own decision
    ctx.stage = 'obs';
    var pend = P.Elite.preAct(V, a);
    if (ctx.obsOnly) return null; // v3-compute: the action closes the street; only its observation solve is wanted
    if (!P.Engine.act(V.state, a)) return null;
    V.tracker.sync(V.state);
    ctx.stage = 'dec';
    P.Elite.postAct(V, pend);
    var h1 = V.state.hand;
    if (h1.done || h1.toAct !== E || h1.street !== street) return null;
    return P.Elite.decide(game.bots[E], V);
  }
  var pinfl = {}; // pondered observation solves in flight: key -> promise (several branches can need the same one)
  function ponderObs(m, E, tag, prio) {
    if (pobs[m.pkey]) return Promise.resolve(pobs[m.pkey]);
    if (pinfl[m.pkey]) return pinfl[m.pkey];
    var prom = pinfl[m.pkey] = new Promise(function (resolve) {
      var done = false, fin = function (r) {
        if (done) return; done = true; if (pinfl[m.pkey] === prom) delete pinfl[m.pkey];
        var sol = r ? new Remote(r, m.spec) : null; if (sol) { pobs[m.pkey] = sol; PST.obsPondered++; if (preg[m.pkey]) preg[m.pkey].done = true; } resolve(sol);
      };
      pwait[m.pkey] = fin;
      setTimeout(function () { if (pwait[m.pkey] === fin) delete pwait[m.pkey]; fin(null); }, CFG.ponderObsWaitMs);
      var w = pickWorker(), mul = Math.max(1, CFG.ponderObsMul);
      preg[m.pkey] = { owner: E, kind: 'obs', tag: tag, w: w };
      pws[w].postMessage({ cmd: 'ponder', key: m.pkey, owner: E, kind: 'obs', tag: tag, prio: prio, spec: wire(m.spec), rng: m.spec.rng ? m.spec.rng.s : null,
        iters: Math.round((m.spec.iters || 200) * mul), ms: (m.spec.msBudget || 400) * mul, minIt: m.spec.msBudget ? CFG.ponderObsMinIt : 1, wantEV: true, chunk: CFG.ponderChunkMs, max: CFG.ponderMax });
    });
    return prom;
  }
  /* a pondered decision solve; onNoOwn: called when E's own hand is not in its hand list (a forced re-solve will follow) */
  function ponderDec(m, E, tag, prio, load, onNoOwn) {
    if (preg[m.pkey]) return;
    var w = pickWorker(), dt = { hand: tag.hand, idx: tag.idx }, hole = onNoOwn && !m.three ? tag.hole : null;
    preg[m.pkey] = { owner: E, kind: 'dec', tag: dt, w: w, load: load }; PST.decPondered++;
    if (hole) nown[m.pkey] = onNoOwn;
    pws[w].postMessage({ cmd: 'ponder', key: m.pkey, owner: E, kind: 'dec', tag: dt, prio: prio, spec: wire(m.spec), rng: m.spec.rng ? m.spec.rng.s : null, three: m.three,
      iters: CFG.ponderIterMax, ms: 0, minIt: 1, wantEV: !!m.spec.wantEV, own: hole ? P.Cards.comboIndex(hole[0], hole[1]) : -1, chunk: CFG.ponderChunkMs, max: CFG.ponderMax });
  }
  function stale(game, h, tok, idx) { return tok !== ptok || !PON || game.state.hand !== h || h.actions.length !== idx; }
  /* a = null: E's own decision at the current node; obsOnly: only the observation solve of a */
  async function branch(game, E, a, prio, tok, tag, obsOnly) {
    var h = game.state.hand, ctx = { phase: 'ponder', cache: [], solves: [], stage: null, obsOnly: obsOnly, seat: E };
    PST.branches++;
    var hole = h.holes[E], dt = { hand: tag.hand, idx: tag.idx + (a ? 1 : 0), hole: hole };
    for (var guard = 0; guard < 5; guard++) {
      if (stale(game, h, tok, tag.idx)) return;
      ctx.k = 0; ctx.miss = null; cur = ctx;
      var err = null;
      try { hypoRun(game, E, a, ctx); } catch (e) { err = e; } finally { cur = null; }
      if (obsOnly && !err) return ctx.cache.length ? ctx.cache[0].sol : null;
      if (err !== NEED) { if (err && PERF) console.warn('COMPUTE ponder branch failed: ' + (err.stack || err)); return; }
      var m = ctx.miss;
      if (!m.pkey) return;
      if (m.stage === 'dec') {
        var forced = (m.spec.must || []).some(function (x) { return x >= 0; });
        if (forced || m.three) { ponderDec(m, E, dt, prio, a ? 1 : 3, null); return; }
        var no = await new Promise(function (res) { // resolves only when the hand is missing: then the forced solve is pondered as well
          if (preg[m.pkey]) { res(false); return; }
          ponderDec(m, E, dt, prio, a ? 1 : 3, function () { res(true); });
          setTimeout(function () { res(false); }, 1500);
          if (!POOL && a) res(false); // one worker: do not hold up the other branches
        });
        if (!no) return;
        ctx.cache[m.k] = { fp: m.fp, sol: empty(false) };
        continue;
      }
      var sol = await ponderObs(m, E, tag, prio);
      if (!sol) return;
      ctx.cache[m.k] = { fp: m.fp, sol: sol };
    }
  }
  function dropAll() { if (Object.keys(preg).length) { toPonder({ cmd: 'pdrop', hand: -1, idx: 0 }); preg = {}; pobs = {}; nown = {}; pinfl = {}; } }
  /* The seat `actor` is next to act. Called by ui.js as soon as the previous action is applied (CFG.early: the table is still
     showing it) and again when the turn starts. An Elite actor's own decision solve starts at once; every Elite that would
     act right after it ponders its answers to the actor's likely actions. Only public information plus the pondering bot's
     own cards, exactly as in a live turn, and nothing here can change when a bot acts (dec.minWait / think are fixed by the
     drawn plan), only how many iterations its solve has done by then. */
  var pcall = null;
  async function ponder(game, actor, early) {
    if (!PON || mode !== 'worker') return;
    if (early && !CFG.early) return;
    var h = game.state.hand;
    if (!h || h.done || h.street === 0 || !P.Elite) { dropAll(); return; }
    var tag = { hand: h.id, idx: h.actions.length };
    if (pcall && pcall.tok === ptok && pcall.game === game && pcall.hand === tag.hand && pcall.idx === tag.idx && pcall.actor === actor) return; // already on it
    var tok = ++ptok;
    pcall = { tok: tok, game: game, hand: tag.hand, idx: tag.idx, actor: actor };
    toPonder({ cmd: 'pdrop', hand: tag.hand, idx: tag.idx });
    Object.keys(preg).forEach(function (k) { var e = preg[k]; if (e.tag.hand !== tag.hand || e.tag.idx < tag.idx) { delete preg[k]; delete nown[k]; } });
    Object.keys(pobs).forEach(function (k) { if (!preg[k]) delete pobs[k]; });
    var live = liveSeats(h), multi = live.length > 2, CE = P.Elite.CONFIG;
    if (multi && (!CFG.ponder3 || !(live.length === 3 || CE.mwnOn))) return;
    if (!live.some(function (s) { return isElite(game, s); })) return;
    if (wReady) await wReady;
    makePool();
    if (!pws.length || stale(game, h, tok, tag.idx)) return;
    if (CFG.early && isElite(game, actor)) branch(game, actor, null, 1000, tok, tag); // (not awaited: it can run for the whole turn)
    var E = -1, n = h.p.length, i;
    for (i = 1; i < n && E < 0; i++) { var s = (actor + i) % n; if (live.indexOf(s) >= 0 && !h.p[s].allIn) E = s; }
    if (E < 0 || E === actor || !isElite(game, E)) return;
    await new Promise(function (r) { yieldMain(r); });
    if (stale(game, h, tok, tag.idx)) return;
    var L = P.Engine.legal(game.state), solverSizes = isElite(game, actor), sizes = null, acts, passive = null;
    if (!L) return;
    if (!multi && CFG.ponderClose) { // the solve behind every fold / check / call of this node (one spec), closing the street or not
      passive = branch(game, E, { type: L.toCall > 0 ? 'call' : 'check' }, 20, tok, tag, true);
      if (!POOL || solverSizes) passive = await passive;
      if (stale(game, h, tok, tag.idx)) return;
    }
    if (solverSizes && multi && P.Solver.SIZES3) sizes = L.isBet ? P.Solver.SIZES3[h.street].bet.map(function (f) { return f * L.pot; }) : P.Solver.SIZES3[h.street].raise.map(function (x) { return x * L.currentBet; });
    else if (solverSizes && passive && passive.tree && passive.tree.root.acts.length) sizes = passive.tree.root.acts.filter(function (a) { return a.kind !== 'fold' && a.kind !== 'check' && a.kind !== 'call'; }).map(function (a) { return a.to; });
    acts = hypoActions(game, actor, E, multi, sizes);
    for (i = 0; i < acts.length; i++) {
      if (stale(game, h, tok, tag.idx)) return;
      var b = branch(game, E, acts[i], acts.length - i, tok, tag);
      if (!POOL) await b;
      await new Promise(function (r) { yieldMain(r); });
    }
  }
  function ponderStop() { ptok++; }

  /* bot thinking window (for the long-task log) */
  function thinking(on) {
    var t = performance.now();
    if (on && thinkOpen === null) thinkOpen = t;
    if (!on && thinkOpen !== null) { thinkIv.push([thinkOpen, t]); if (thinkIv.length > 50) thinkIv.shift(); thinkOpen = null; }
  }
  function inThink(t0, t1) {
    if (thinkOpen !== null && t1 >= thinkOpen) return true;
    for (var i = 0; i < thinkIv.length; i++) if (t0 < thinkIv[i][1] && t1 > thinkIv[i][0]) return true;
    return false;
  }
  if (PERF && typeof PerformanceObserver !== 'undefined') {
    try {
      new PerformanceObserver(function (list) {
        list.getEntries().forEach(function (e) {
          console.log('LONGTASK ' + JSON.stringify({ dur: Math.round(e.duration), think: inThink(e.startTime, e.startTime + e.duration), mode: mode, at: Math.round(e.startTime) }));
        });
      }).observe({ entryTypes: ['longtask'] });
    } catch (e) { console.log('LONGTASK observer unavailable: ' + e.message); }
  }

  /* v3-compute: hands per side follow the speed this machine actually reaches. Flop / turn decisions need about 120 iterations; if
     they get fewer on average (slow or busy machine) the hand lists shrink to the standard 300, with room to spare they grow
     back. Changed between hands only, so every solve of a hand (pondered or live, one belief to the next) uses one table. */
  var fastOk = false, itAvg = 0, itN = 0;
  function noteIters(ctx) {
    ctx.solves.forEach(function (x) { if (!x.three && !x.empty && x.street < 3) { itAvg = itN ? 0.8 * itAvg + 0.2 * x.it : x.it; itN++; } });
  }
  function adaptHands() {
    if (!fastOk || itN < 5) return;
    var E = P.Elite.CONFIG, to = E.v3cHands === 'fast' ? (itAvg < CFG.adaptLo ? 'off' : 'fast') : itAvg > CFG.adaptHi ? 'fast' : E.v3cHands;
    if (to !== E.v3cHands) { E.v3cHands = to; itN = 0; if (PERF) console.log('PERFHANDS ' + to + ' (avg ' + Math.round(itAvg) + ' iterations)'); }
  }
  // v3-compute: a desktop with a worker pool solves with (nearly) whole ranges, CONFIG.v3cHands in elite.js
  if (mode === 'worker' && POOL && P.Elite && P.Elite.CONFIG.v3cTab && !/[?&]hands=off\b/.test(Q)) { P.Elite.CONFIG.v3cHands = 'fast'; fastOk = true; }
  if (mode === 'worker') startWorker(); else console.log('COMPUTE mode=' + mode + ' (' + modeWhy + ')');
  P.Compute = { CFG: CFG, decideBot: decideBot, prefetchApply: prefetchApply, apply: apply, thinking: thinking,
    ponder: ponder, ponderStop: ponderStop, ponderStats: function () { return PST; }, pondering: function () { return PON; },
    mode: function () { return mode; }, active: active, _solve: solveAsync, // _solve: tests only
    coachTry: coachTry, coachSolve: coachSolve, emptySolve: empty, busy: function () { return holds > 0; } };
})(typeof globalThis !== 'undefined' ? (globalThis.Poker = globalThis.Poker || {}) : (this.Poker = this.Poker || {}));
