/* v3-preflop regression: spots the charts do not have get sensible answers (jsc sim/test_v3preflop.js; prints "FAIL ..." lines) */
PFS_LIB = 1; load('sim/bench/diag/pfspots.js');
var bad = 0, n = 0;
function ok(c, m) { n++; if (!c) { bad++; print('FAIL ' + m); } }
function R(s, ante) { var r = PFS.run(s, ante), f = PFS.freq(r.p); return { f: f[0], c: f[1], r: f[2] + f[3], at: function (h) { return r.p[PFS.CLS[h]]; }, path: Object.keys(r.path).join(' ') }; }
var a, b, c;
// a bigger open folds more hands (the size mapping used to read every size as the tree's)
a = R('6 20 BB f,f,f,r2,f'); b = R('6 20 BB f,f,f,r3,f'); c = R('6 20 BB f,f,f,r5,f');
ok(a.f + 0.08 < b.f && b.f < c.f, 'BB folds more to a bigger open: ' + [a.f, b.f, c.f]);
// behind a raise and a cold call there is a call, and it is neither nothing nor everything
['6 20 BB r2.1,c,f,f,f', '6 20 BB r2.1,f,f,f,c', '5 20 BB f,r2.1,c,f', '7 20 BB f,f,r2.1,c,f,f', '6 100 BB f,r2.2,c,f,f'].forEach(function (s) {
  var x = R(s); ok(x.f > 0.25 && x.f < 0.75 && x.c > 0.15, s + ' folds ' + x.f.toFixed(2)); ok(x.at('AA')[0] < 0.02 && x.at('87s')[0] < 0.1, s + ' folds AA / 87s'); ok(x.at('72o')[0] > 0.9, s + ' plays 72o'); });
// a squeeze over two callers is a strong range, and the jam behind it is only called by premiums
a = R('6 20 BB f,r2.2,c,c,f'); ok(a.r < 0.2 && a.at('K9o')[2] + a.at('K9o')[3] < 0.1, 'BB squeezes ' + a.r.toFixed(2));
a = R('6 20 CO f,r2.2,c,c,f,r8,a'); ok(a.f > 0.9 && a.at('AA')[0] < 0.02 && a.at('AJo')[0] > 0.9, 'CO against squeeze and jam folds ' + a.f.toFixed(2));
a = R('6 20 BTN c,f,f,r4,f,f,r9'); ok(a.at('72o')[2] + a.at('72o')[3] < 0.05, 'BTN raises 72o over a limp-reraise');
// a deep opener folds about half its range to a big 3-bet in position (the first fit folded far too little), keeps AA, and folds more to a bigger one
a = R('6 100 CO f,f,r2.3,r7.5,f,f'); b = R('6 100 CO f,f,r2.3,r11,f,f'); ok(/opener-vs-3-bet/.test(a.path) && a.at('AA')[0] < 0.02 && a.at('K9o')[0] > 0.8 && a.f + 0.02 < b.f, 'CO against a 3-bet folds ' + [a.f, b.f]);
// heads-up v3 charts
a = R('2 20 SB -'); ok(a.f < 0.15, 'heads-up 20bb SB folds ' + a.f.toFixed(2)); a = R('2 200 BB r2.5'); ok(a.f < 0.32 && a.f > 0.2, 'heads-up 200bb BB folds ' + a.f.toFixed(2));
print(n + ' checks, ' + bad + ' FAILURES');
if (bad) throw new Error(bad + ' failures');
