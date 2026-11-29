/* Heads-up host for sim/play/play.py: the GTO Wizard / Slumbot bridge (sim/bench/ext/bridge.js, loaded unchanged in its
   library mode) driven line by line over stdin/stdout. Run by play.py with the working directory = the code root:
     jsc <this file> -- stack=20000 arch=machine caps=1 det=1 seed=1

   Everything about Elite is the bridge's: one Game, Elite at seat 0, the player mirrored into seat 1 (a placeholder bot
   that never decides), deterministic det mode (iteration caps, per-hand RNG streams keyed by the hand seed). The
   player's hole cards never enter this process before a showdown (the bridge holds placeholders), and the board is
   written in only as it is revealed. Elite's opponent model lives in the Game for the life of the process.

   stack != 20000 (hu100): slumbot_proto.js is evaluated with its STACK constant replaced and bridge.js without its own
   load() of the protocol file; no file is modified.

   Protocol: bridge requests (init / act / end / snapshot). Replies are the bridge's; an `act` reply gets one extra
   field x = what Elite's decision carried that the bridge does not forward: {probs, notes (full), solver, cls}. */
(function () {
  var A = {};
  Array.prototype.slice.call(globalThis.arguments || []).forEach(function (a) { var kv = String(a).split('='); A[kv[0]] = kv.slice(1).join('='); });
  var STACK = +(A.stack || 20000);
  globalThis.__BRIDGE_LIB = true;
  if (STACK === 20000) load('sim/bench/ext/bridge.js');
  else {
    var ps = read('sim/bench/ext/slumbot_proto.js'), k0 = 'STACK = 20000';
    if (ps.split(k0).length !== 2) throw new Error('slumbot_proto.js: STACK constant not found');
    (0, eval)(ps.replace(k0, 'STACK = ' + STACK));
    var bs = read('sim/bench/ext/bridge.js'), k1 = "load('sim/bench/ext/slumbot_proto.js');";
    if (bs.split(k1).length !== 2) throw new Error('bridge.js: protocol load not found');
    (0, eval)(bs.replace(k1, ''));
  }
})();
(function () {
  'use strict';
  var B = BRIDGE;
  function extra() {
    var g = B.game(), ld = g && g._lastDecision, d = ld && ld.dec, m = d && d.meta || {};
    return { probs: m.probs || null, notes: m.notes || [], solver: m.solver || null, cls: m.cls || null };
  }
  while (true) {
    var line = readline();
    if (line === null || line === undefined || line === '') break;
    if (!line.trim()) continue;
    var req = null, res;
    try { req = JSON.parse(line); } catch (e) { req = null; }
    if (!req) res = { ok: false, error: 'bad JSON' };
    else {
      res = B.handle(req);
      if (req.cmd === 'act' && res.ok) { try { res.x = extra(); } catch (e) { res.x = { error: String(e) }; } }
    }
    print(JSON.stringify(res));
    if (req && req.cmd === 'quit') break;
  }
})();
