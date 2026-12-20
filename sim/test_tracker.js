/* Hand tracker rows (js/tracker.js): plays real games (you = seat 0, simple scripted play) and checks the Hands /
   Sessions rows and the Raw JSON built from Game.handRecord / Game.dayRecord. Run: jsc sim/test_tracker.js */
['js/core/rng.js', 'js/core/cards.js', 'js/core/evaluator.js', 'js/core/equity.js', 'js/core/engine.js', 'js/tourney.js', 'js/ai/preflop_data.js',
 'js/ai/ranges.js', 'js/ai/opponentModel.js', 'js/ai/psyche.js', 'js/ai/tourneyPsyche.js', 'js/ai/archetypes.js', 'js/ai/leaks.js', 'js/ai/timing.js',
 'js/ai/chat.js', 'js/ai/brain.js', 'js/game.js', 'js/tracker.js'].forEach(function (f) { load(f); });
var P = globalThis.Poker, T = P.Tracker, fails = 0, checks = 0;
function ok(c, m) { checks++; if (!c) { fails++; print('FAIL ' + m); } }
var HEAD = ['Time (UTC)', 'Player', 'Name', 'Session', 'Game', 'Table', 'Players', 'Hand #', 'Level', 'Blinds', 'Position', 'Cards', 'Stack (bb)', 'Board',
  'Preflop', 'Flop', 'Turn', 'River', 'Pot (bb)', 'Result (bb)', 'Result ($)', 'Folded', 'Showdown', 'Winner', 'Shown cards', 'Decisions graded', 'Mistakes',
  'bb lost to mistakes', 'Worst mistake', 'Avg think (s)', 'Learn mode', 'Opponents', 'App version'];
// the column list in tracker/Code.gs must match the keys the site sends (else columns get appended out of order)
var gs = readFile('tracker/Code.gs'), m = /Hands: \[([\s\S]*?)\],\n\s*Sessions/.exec(gs);
ok(m && JSON.stringify(eval('[' + m[1] + ']')) === JSON.stringify(HEAD), 'Code.gs Hands headers = js/tracker.js keys');

var rows = 0, sd = 0, rng = new P.RNG(11), sample = null, total = 0, nets = 0;
['beginner', 'elite', 'mixed'].forEach(function (mode, k) {
  var g = new P.Game({ mode: mode, seed: 900 + k, humanSeat: 0 });
  while (g.liveCount() > 1 && g.state.handNo < 30 && !g.state.seats[0].busted) {
    g.startHand(); var h = g.state.hand;
    while (!h.done) {
      if (g.isHumanTurn()) { var L = P.Engine.legal(g.state), r = rng.next(); g.apply(r < 0.15 && L.canRaise && L.minTo <= 4 * g.state.bb ? { type: 'raise', to: L.minTo } : L.toCall === 0 ? { type: 'check' } : L.toCall <= 2 * g.state.bb && r < 0.7 ? { type: 'call' } : { type: 'fold' }, { thinkMs: 1500 }); }
      else g.apply(g.decideBot().action);
    }
    var rec = g.dayLog[g.dayLog.length - 1];
    var grades = [{ street: 1, did: 'call', best: 'fold', ok: false, sev: 1.25 }, { street: 0, did: 'raise', best: 'raise', ok: true, sev: 0 }];
    var row = T.handRow(rec, { player: 'abc', session: g.seed, mode: mode, game: 'Day', grades: grades });
    if (!row) continue;
    rows++; total++;
    ok(JSON.stringify(Object.keys(row)) === JSON.stringify(HEAD), 'row keys in column order');
    ok(row['Hand #'] === rec.hand && row['Table'] && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(row['Time (UTC)']), 'basic fields ' + row['Time (UTC)']);
    ok(/^(10|[2-9AKQJ])[\u2660\u2665\u2666\u2663] (10|[2-9AKQJ])[\u2660\u2665\u2666\u2663]$/.test(row['Cards']), 'hero cards ' + row['Cards']);
    var nb = row['Board'] ? row['Board'].replace(/ \| /g, ' ').split(' ').length : 0;
    ok(nb === rec.board.length, 'board cards ' + row['Board'] + ' vs ' + rec.board);
    ok(Math.abs(row['Result (bb)'] * rec.blinds[1] - rec.nets[0]) < 1, 'hero result');
    ok(row['Preflop'].length > 0 && (rec.board.length < 3 || row['Flop'] || /all-in/.test(row['Preflop'])), 'street actions');
    ok(row['Decisions graded'] === 2 && row['Mistakes'] === 1 && /^Flop: you call, better fold/.test(row['Worst mistake']), 'grades ' + row['Worst mistake']);
    ok(row['Avg think (s)'] === 1.5 || !/You/.test(row['Preflop'] + row['Flop'] + row['Turn'] + row['River']) || row['Avg think (s)'] === '', 'think time');
    if (row['Showdown'] === 'Yes') { sd++; ok(row['Winner'].length > 0, 'winner at showdown'); if (!sample) sample = row; }
    var raw = T.rawJSON(rec, { player: 'abc' }), back = JSON.parse(raw);
    ok(raw.length <= 45000 && back.hand.hand === rec.hand, 'raw json');
  }
  var day = g.dayRecord({ date: '2026-12-20', mode: mode, format: 'day', result: g.state.seats[0].stack - 1000, hands: g.state.handNo, reason: 'test' });
  var s = T.sessionRow(day, { player: 'abc' });
  ok(s['Hands'] === g.state.handNo && s['Table'] && s['Game'] === 'Day' && typeof s['Result (bb)'] === 'number', 'session row ' + JSON.stringify(s).slice(0, 200));
  var sh = /Sessions: \[([\s\S]*?)\],\n\s*Raw/.exec(gs);
  ok(sh && JSON.stringify(eval('[' + sh[1] + ']')) === JSON.stringify(Object.keys(s)), 'Code.gs Sessions headers = keys');
});
// oversized record: bot details dropped, still valid JSON
var big = { hand: 1, actions: [{ type: 'call', bot: { options: new Array(30000).join('x'), notes: 'n' } }, { type: 'fold', bot: { options: new Array(30000).join('y') } }] };
var rj = T.rawJSON(big, {}); ok(rj.length <= 45000 && JSON.parse(rj).hand.actions[0].bot.options === undefined, 'raw trimmed');
ok(JSON.parse(T._payload([{ k: 'h', row: { a: 1 }, raw: '{}' }, { k: 's', row: { b: 2 } }])).sessions.length === 1, 'payload');
print('rows', rows, 'showdowns', sd, 'checks', checks);
if (sample) HEAD.forEach(function (k) { if (sample[k] !== '') print('  ' + k + ': ' + sample[k]); });
print(fails ? 'FAIL ' + fails + ' check(s)' : 'ok');
