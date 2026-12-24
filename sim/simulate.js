/* Headless calibration simulator (runs in macOS JavaScriptCore: `jsc sim/simulate.js -- <args>`; see sim/run.sh).
   args: days=200 hands=150 tiers=B,B,I,I,I seed=1 scale=0.6 verbose=0 archs=station,...
   Uses duplicate seating: each seed is replayed with the tier line-up rotated through all seats (table size = number of tiers, e.g. tiers=B,B,I,I,A,E,B for 7-handed). */
var FILES = ['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
  'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
  'js/ai/chat.js', 'js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js', 'js/game.js'];
FILES.forEach(function (f) { load(f); });
var P = globalThis.Poker;
var args = {};
(typeof arguments !== 'undefined' ? arguments : scriptArgs).forEach(function (a) { var kv = a.split('='); args[kv[0]] = kv[1]; });
var CASH = args.cash === '1', STACK = +(args.stack || 1000);
var DAYS = +(args.days || 100), HANDS = +(args.hands || 150), SEED = +(args.seed || 1), SCALE = +(args.scale || 0.6);
var TMAP = { B: 'beginner', I: 'intermediate', A: 'advanced', E: 'elite' };
var LINEUP = (args.tiers || 'B,B,I,I,I').split(',').map(function (t) { return TMAP[t] || t; });
var NP = LINEUP.length; // table size
var ARCHS = args.archs ? args.archs.split(',') : null;
if (args.skill) { var sk = args.skill.split(','); P.Archetypes.SKILL.beginner = +sk[0]; P.Archetypes.SKILL.intermediate = +sk[1]; P.Archetypes.SKILL.advanced = +sk[2]; }

// experiment overrides: adv=lambda:10,trials:1500  (sets TIER_BASE.advanced means; sd kept)
if (args.adv) args.adv.split(',').forEach(function (kv) { var a = kv.split(':'), T = P.Archetypes.TIER_BASE.advanced;
  if (Array.isArray(T[a[0]])) T[a[0]] = [+a[1], T[a[0]][1]]; else T[a[0]] = +a[1]; });
if (args.noexploit === '1') P.Brain.CONFIG.exploit = false;
var tiers = ['beginner', 'intermediate', 'advanced', 'elite'];
var pair = {}, tierNet = {}, tierHands = {}, tierBust = {}, tierCount = {}, archAgg = {};
tiers.forEach(function (a) { tierNet[a] = 0; tierHands[a] = 0; tierBust[a] = 0; tierCount[a] = 0; tiers.forEach(function (b) { pair[a + '>' + b] = 0; pair[a + '|' + b] = 0; }); });
var t0 = Date.now(), totalHands = 0, decisions = 0;
var forcedCount = 0, firstBust = {}, bustHandSum = {}, bustN = {};

for (var d = 0; d < DAYS; d++) {
  var seed = SEED * 100003 + Math.floor(d / NP);
  var rot = d % NP;
  var lineup = [], archs = [];
  for (var i = 0; i < NP; i++) { lineup.push(LINEUP[(i + rot) % NP]); archs.push(ARCHS ? ARCHS[(i + rot) % NP] : null); }
  var g = new P.Game({ mode: 'sim', seed: seed, humanSeat: -1, tiers: lineup, archs: ARCHS ? archs : null, trialScale: SCALE, stack: STACK });
  var hands = 0;
  var cashNet = [0, 0, 0, 0, 0];
  while (hands < HANDS && g.liveCount() > 1) {
    if (CASH) for (var cs = 0; cs < NP; cs++) { cashNet[cs] += g.state.seats[cs].stack - 1000; g.state.seats[cs].stack = 1000; g.state.seats[cs].busted = false; }
    g.startHand(); hands++;
    var guard = 0;
    while (!g.state.hand.done && guard++ < 300) {
      var dec = g.decideBot(); decisions++;
      if (dec.meta.forced) forcedCount++;
      g.apply(dec.action);
    }
  }
  totalHands += hands;
  var st = g.state;
  var firstB = -1, fh = 1e9;
  for (var q = 0; q < NP; q++) if (st.seats[q].busted && st.seats[q].bustHand < fh) { fh = st.seats[q].bustHand; firstB = q; }
  if (firstB >= 0) { var ft = g.bots[firstB].tier; firstBust[ft] = (firstBust[ft] || 0) + 1; }
  for (q = 0; q < NP; q++) if (st.seats[q].busted) { var bt = g.bots[q].tier; bustHandSum[bt] = (bustHandSum[bt] || 0) + st.seats[q].bustHand; bustN[bt] = (bustN[bt] || 0) + 1; }
  if (CASH) for (var cs2 = 0; cs2 < NP; cs2++) { cashNet[cs2] += st.seats[cs2].stack - 1000; st.seats[cs2].stack = 1000 + cashNet[cs2]; st.seats[cs2].busted = false; }
  for (i = 0; i < NP; i++) {
    var b = g.bots[i], t = b.tier;
    tierNet[t] += st.seats[i].stack - STACK; tierHands[t] += hands; tierCount[t]++;
    if (st.seats[i].busted) tierBust[t]++;
    var s = g.stats.s[i], A = archAgg[b.arch] || (archAgg[b.arch] = { n: 0, net: 0, hands: 0, vpip: 0, pfr: 0, t3: 0, t3o: 0, agg: 0, pass: 0, folds: 0, saw: 0, wtsd: 0, wsd: 0, busts: 0, tiltEp: 0, cb: 0, cbo: 0, fcb: 0, fcbo: 0, limp: 0, limpo: 0 });
    A.n++; A.net += st.seats[i].stack - STACK; A.hands += s.hands; A.vpip += s.vpip; A.pfr += s.pfr; A.t3 += s.threeBet; A.t3o += s.threeBetOpp;
    A.agg += s.agg; A.pass += s.pass; A.folds += s.folds; A.saw += s.sawFlop; A.wtsd += s.wtsd; A.wsd += s.wsd; A.busts += st.seats[i].busted ? 1 : 0;
    A.tiltEp += b.psyche.tiltEpisodes; A.cb += s.cbet; A.cbo += s.cbetOpp; A.fcb += s.foldToCbet; A.fcbo += s.foldToCbetOpp; A.limp += s.limp; A.limpo += s.limpOpp;
    for (var j = 0; j < NP; j++) {
      if (j === i) continue;
      var tj = g.bots[j].tier;
      if (tj === t) continue;
      pair[t + '|' + tj] += 1;
      var si = st.seats[i].stack, sj = st.seats[j].stack;
      if (si > sj) pair[t + '>' + tj] += 1;
      else if (si === sj) {
        pair[t + '=' + tj] = (pair[t + '=' + tj] || 0) + 1;
        var bi = st.seats[i].bustHand, bj = st.seats[j].bustHand;
        pair[t + '>' + tj] += bi > bj ? 1 : bi === bj ? 0.5 : 0;
      }
    }
  }
  if (args.verbose === '1') print('day', d, 'hands', hands, st.seats.map(function (s, k) { return g.bots[k].arch + ':' + s.stack; }).join(' '));
}
var secs = (Date.now() - t0) / 1000;
print('=== ' + DAYS + ' days, lineup ' + LINEUP.join(',') + ', avg hands/day ' + (totalHands / DAYS).toFixed(0) + ', ' + secs.toFixed(0) + 's, ' + (decisions / secs).toFixed(0) + ' dec/s, forced ' + (100 * forcedCount / decisions).toFixed(1) + '%');
tiers.forEach(function (a) { tiers.forEach(function (b) { if (pair[a + '|' + b] > 0 && a < b || (pair[a + '|' + b] > 0 && tiers.indexOf(a) > tiers.indexOf(b))) print('P(' + a + ' ahead of ' + b + ') = ' + (100 * pair[a + '>' + b] / pair[a + '|' + b]).toFixed(1) + '%  [both busted ' + (100 * (pair[a + '=' + b] || 0) / pair[a + '|' + b]).toFixed(0) + '%] (n=' + pair[a + '|' + b] + ')'); }); });
tiers.forEach(function (t) { if (tierCount[t]) print(t + ': bb/100 ' + (tierNet[t] / 50 / (tierHands[t] / tierCount[t] * tierCount[t]) * 100).toFixed(1) + ', avg net $' + (tierNet[t] / tierCount[t]).toFixed(0) + ', bust ' + (100 * tierBust[t] / tierCount[t]).toFixed(0) + '%'); });
tiers.forEach(function (t) { if (tierCount[t]) print(t + ': first to bust ' + (100 * (firstBust[t] || 0) / DAYS).toFixed(0) + '% of days, avg bust hand ' + ((bustHandSum[t] || 0) / Math.max(1, bustN[t] || 0)).toFixed(0)); });
print('arch           n   net$   VPIP  PFR  3bet  AFq  cbet fcb  limp  WTSD W$SD bust tilts/day');
for (var k in archAgg) {
  var A = archAgg[k];
  function pc(x, y) { return y ? (100 * x / y).toFixed(0) : '-'; }
  print((k + '              ').slice(0, 13) + ' ' + ('   ' + A.n).slice(-4) + ' ' + ('      ' + (A.net / A.n).toFixed(0)).slice(-6) + '   ' + pc(A.vpip, A.hands) + '   ' + pc(A.pfr, A.hands) + '   ' + pc(A.t3, A.t3o) + '   ' + pc(A.agg, A.agg + A.pass + A.folds) + '   ' + pc(A.cb, A.cbo) + '  ' + pc(A.fcb, A.fcbo) + '   ' + pc(A.limp, A.limpo) + '   ' + pc(A.wtsd, A.saw) + '   ' + pc(A.wsd, A.wtsd) + '   ' + pc(A.busts, A.n) + '  ' + (A.tiltEp / A.n).toFixed(2));
}
