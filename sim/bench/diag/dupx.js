/* dup.js with Phase 2 switches (and an honest LBR): jsc sim/bench/diag/dupx.js -- <dup.js args> [p2=key:val,...]
   p3=...   sets P.Elite.CONFIG.p3 fields (on:true = Phase 3 postflop exploitation; lik/locks/gadget:false, zGate, hudK ...)
   p2=...   sets P.Elite.CONFIG.p2 fields (on:false = the pre-Phase-2 exploitation; maxSpeed:true; budget:false ...)
   LBR reads Elite's real postflop policy: lastSolve.xsol (the exploit-adjusted root policy of every hand) when Elite
   exploited at that decision, else lastSolve.sol as before. Without it LBR would best-respond to the plain solve while
   Elite plays the exploit mix, i.e. a weaker LBR. lbr.js itself is not changed (patched copy evaluated here).
   nxopp=1  head-to-head: every Elite seat that is not the target plays with CONFIG.noExploit (equilibrium-only Elite),
            set around each of its own Elite calls (decide / preAct / postAct / afterHand), so both share one process. */
load('sim/bench/lib.js');
load('sim/bench/scripted.js');
(function () {
  var src = read('sim/bench/lbr.js'), n = 0;
  src = src.replace(/last\.sol(?![A-Za-z])(?! &&)/g, function (m) { n++; return '(last.xsol || last.sol)'; });
  (0, eval)(src);
  globalThis.__lbrPatched = n;
  var P = BENCH.loadAll(), A = BENCH.args;
  if (A.nxopp === '1') {
    var mk = BENCH.makeGame, TP = null, E = P.Elite;
    BENCH.makeGame = function (spec) { if (!TP) TP = spec.seats[0]; var g = mk(spec); spec.seats.forEach(function (pol, s) { if (pol !== TP && g.bots[s]) g.bots[s].__nx = true; }); return g; };
    var wrap = function (fn, botOf) { return function () { var b = botOf(arguments), save = E.CONFIG.noExploit; E.CONFIG.noExploit = !!(b && b.__nx) || save; try { return fn.apply(this, arguments); } finally { E.CONFIG.noExploit = save; } }; };
    E.decide = wrap(E.decide, function (a) { return a[0]; });
    ['preAct', 'postAct', 'afterHand'].forEach(function (k) { E[k] = wrap(E[k], function (a) { return a[0] && a[0].bot; }); });
  }
  if (A.p3) A.p3.split(',').forEach(function (kv) { var p = kv.split(':'), v = p.slice(1).join(':'); try { v = JSON.parse(v); } catch (e) { } P.Elite.CONFIG.p3[p[0]] = v; });
  if (A.p2) A.p2.split(',').forEach(function (kv) { var p = kv.split(':'), v = p.slice(1).join(':'); try { v = JSON.parse(v); } catch (e) { } P.Elite.CONFIG.p2[p[0]] = v; });
})();
(0, eval)(read('sim/bench/dup.js').replace(/^load\('sim\/bench\/(lib|scripted|lbr)\.js'\);\s*$/mg, ''));
