load('js/core/rng.js'); load('js/core/cards.js'); load('js/core/evaluator.js');
var P=globalThis.Poker, E=P.Eval, C=P.Cards, rng=new P.RNG(1);
var cats=new Array(9).fill(0), N=2000000, deck=C.freshDeck(), h=[0,0,0,0,0,0,0];
var t=Date.now();
for(var i=0;i<N;i++){ for(var j=0;j<7;j++){var k=j+rng.int(52-j);var x=deck[j];deck[j]=deck[k];deck[k]=x;h[j]=deck[j];} cats[E.evaluate(h,7)>>20]++; }
print('ms',Date.now()-t, 'Mevals/s', (N/(Date.now()-t)/1000).toFixed(2));
print(cats.map(function(c,i){return E.CAT_NAMES[i]+' '+(100*c/N).toFixed(3)+'%';}).join('\n'));
function ev(s){return E.evaluate(s.split(' ').map(C.parseCard));}
var tests=[['As Ks Qs Js Ts 2c 3d','Royal'],['Ah 2d 3c 4s 5h Kd Kc','wheel'],['Ah Ad Ac Kd Kc Ks 2c','FH AAAKK'],['2h 3h 4h 5h 7h 6d 9c','flush? 3-7 SF'],['Ah Kh 2h 3h 9h Ad Ac','flush A'],['Th Td 9c 9d 8s 8h Ac','two pair TT99A']];
tests.forEach(function(t){var s=ev(t[0]);print(t[0],'->',E.describe(s),'|',t[1]);});
print(ev('Ah Ad Kc Qd Js 3c 2d') > ev('Ah Ad Kc Qd Ts 3c 2d'), ev('Kh Kd Kc 2d 2s 3c 3d')>ev('Kh Kd Kc 2d 2s 4c 5d')===false);
print(C.rangePct(C.parseRange('22+, A2s+, K9s+, ATo+, KJo+')), C.CLASS_LABEL[C.classOf(C.parseCard('Ah'),C.parseCard('Kh'))], C.CLASS_LABEL[C.classOf(C.parseCard('7d'),C.parseCard('Ah'))]);
