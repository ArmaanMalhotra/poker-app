/* Opening sizes by personality: vary by player and hand, never by cards; jsc sim/test_openstyle.js */
load('sim/bench/diag/bh_lib.js');
var P = BH.P, fails = 0; function ok(c, m) { if (!c) { fails++; print('FAIL ' + m); } else print('ok   ' + m); }
function open(arch, hole, seed, stack) { var o = { n: 6, stacks: { BTN: stack || 20 }, arch: arch, hero: 'BTN', hole: hole, seed: seed, line: [['LJ', 'f'], ['HJ', 'f'], ['CO', 'f']] }, r = BH.spot(o); return r.act.type === 'raise' ? r.act.to / 50 : 0; }
var A = {}, same = true, s;
['machine', 'predator', 'pressurer', 'ghost', 'showman'].forEach(function (a) { A[a] = {}; for (s = 1; s <= 12; s++) { var x = open(a, 'AsKd', s), y = open(a, 'KhQh', s); if (x && y) { A[a][x] = 1; if (x !== y) same = false; } } });
print(JSON.stringify(A));
ok(same, 'the same size with AKo and KQs in the same hand');
ok(Object.keys(A.machine).length === 1 && Object.keys(A.showman).length > 1, 'the machine never varies, the showman does');
ok(Object.keys(A.pressurer).every(function (x) { return +x >= 2.2; }) && Object.keys(A.ghost).every(function (x) { return +x <= 2.1; }), 'the pressurer opens bigger than the ghost');
if (fails) throw new Error(fails + ' failures');
