['js/core/rng.js','js/core/cards.js','js/core/evaluator.js','js/core/equity.js','js/ai/preflop_data.js','js/ai/ranges.js'].forEach(function(f){load(f);});
var P=globalThis.Poker,R=P.Ranges,C=P.Cards;
function top(pct,which){ var o=which.order,cum=0,out=[]; for(var k=0;k<169&&cum<pct*1326;k++){out.push(C.CLASS_LABEL[o[k]]);cum+=C.CLASS_COMBOS[o[k]];} return out.join(' ');}
print('PLAY top15:',top(0.15,R.PLAY)); print('HU top15:',top(0.15,R.HU)); print('PLAY top 40:', top(0.40,R.PLAY));
var AA=C.LABEL_TO_CLASS['AA'],KK=C.LABEL_TO_CLASS['KK'],AKs=C.LABEL_TO_CLASS['AKs'],QQ=C.LABEL_TO_CLASS['QQ'];
print('AA v KK',R.M[AA*169+KK].toFixed(3),'AKs v QQ',R.M[AKs*169+QQ].toFixed(3));
var w=C.parseRange('22+,A2s+,ATo+,KTs+,KQo'); print('A5s vs range', R.eqVsClassWeights(C.LABEL_TO_CLASS['A5s'],w).toFixed(3), '72o vs uniform', R.eqVsClassWeights(C.LABEL_TO_CLASS['72o'],R.uniform169()).toFixed(3));
print('mw AA vs 3 uniform',R.multiwayEq(AA,[R.uniform169(),R.uniform169(),R.uniform169()]).toFixed(3),'76s',R.multiwayEq(C.LABEL_TO_CLASS['76s'],[R.uniform169(),R.uniform169(),R.uniform169()]).toFixed(3));
// equity MC check: AKs vs QQ
var E=P.Equity, rng=new P.RNG(3); var w1326=new Float32Array(1326); C.CLASS_COMBO_LIST[QQ].forEach(function(k){w1326[k]=1;});
var t=Date.now(); var r=E.monteCarlo([C.parseCard('Ah'),C.parseCard('Kh')],[],[w1326],20000,rng,null); print('AKs v QQ MC',r.eq.toFixed(3),'ms',Date.now()-t);
t=Date.now(); r=E.monteCarlo([C.parseCard('Ah'),C.parseCard('Kh')],[C.parseCard('2h'),C.parseCard('7h'),C.parseCard('Td')],[null,null,null],1000,rng,E.comboStrengths([C.parseCard('2h'),C.parseCard('7h'),C.parseCard('Td')]).str); print('AKhh on 27hTd vs 3 random', r.eq.toFixed(3),'ms',Date.now()-t);
print(JSON.stringify(E.texture([C.parseCard('9h'),C.parseCard('8h'),C.parseCard('6d')])), JSON.stringify(E.texture([C.parseCard('Ah'),C.parseCard('7c'),C.parseCard('2d')])));
