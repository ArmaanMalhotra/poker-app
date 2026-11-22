/* Solver checks: jsc sim/test_solver.js */
['js/core/rng.js','js/core/cards.js','js/core/evaluator.js','js/core/equity.js','js/ai/preflop_data.js','js/ai/ranges.js','js/ai/solver.js'].forEach(function(f){load(f);});
var P=globalThis.Poker, C=P.Cards, E=P.Eval, S=P.Solver, rng=new P.RNG(7), fails=0;
function ok(c,m){ if(!c){fails++; print('FAIL '+m);} }
function cards(s){ return s.split(' ').map(C.parseCard); }
function randRange(dead){ var w=new Float32Array(1326); for(var k=0;k<1326;k++) w[k]=rng.next()<0.5?rng.next():0; return w; }
// 1. share() vs brute force on river and turn
[['Ks 7d 2c 9h 4s'],['Ks 7d 2c 9h'],['Ks 7d 2c']].forEach(function(b){
  var board=cards(b[0]);
  var sv=new S.Solver({board:board,pot:100,bets:[0,0],stacks:[400,400],toAct:0,ranges:[randRange(),randRange()],maxHands:120,iters:1,rng:new P.RNG(3),flopRunouts:49});
  var r=new Float64Array(sv.H[1].n); for(var o=0;o<r.length;o++) r[o]=rng.next();
  var sh=sv.share(0,r), maxErr=0, H0=sv.H[0], H1=sv.H[1], buf=[];
  for(var h=0;h<Math.min(40,H0.n);h++){
    var tot=0,cnt=0,mm=0;
    sv.ro.list.forEach(function(ro){
      var ex={}; ro.cards.forEach(function(c){ex[c]=1;});
      if(ex[H0.c1[h]]||ex[H0.c2[h]]) return; cnt++;
      var my=E.evaluate([H0.c1[h],H0.c2[h]].concat(ro.cards),7), s=0;
      for(var o=0;o<H1.n;o++){ var a=H1.c1[o],bb=H1.c2[o]; if(ex[a]||ex[bb]||a===H0.c1[h]||a===H0.c2[h]||bb===H0.c1[h]||bb===H0.c2[h]) continue;
        var os=E.evaluate([a,bb].concat(ro.cards),7); s+= r[o]*(my>os?1:my===os?0.5:0); }
      tot+=s; totm=(typeof totm==='undefined'?0:totm);
      for(var o2=0;o2<H1.n;o2++){ var a2=H1.c1[o2],b2=H1.c2[o2]; if(ex[a2]||ex[b2]||a2===H0.c1[h]||a2===H0.c2[h]||b2===H0.c1[h]||b2===H0.c2[h]) continue; mm+=r[o2]; }
    });
    var bf=mm?tot/mm:0.5; maxErr=Math.max(maxErr,Math.abs(bf-sh[h])/(1+Math.abs(bf)));
  }
  ok(maxErr<1e-6,'share matches brute force on '+b[0]+' (err '+maxErr+')');
  print('share check '+b[0]+' runouts '+sv.ro.list.length+' maxErr '+maxErr.toExponential(1));
});
// 2. convergence on river / turn / flop spots with wide ranges
[['Ks 7d 2c 9h 4s',[25,100,300]],['Qh Jh 4c 8s',[25,100,250]],['As 8c 3d',[25,100,200]]].forEach(function(t){
  var board=cards(t[0]);
  var R=[randRange(),randRange()];
  t[1].forEach(function(it){
    var t0=Date.now();
    var sv=S.solve({board:board,pot:200,bets:[0,0],stacks:[800,800],toAct:0,ranges:R,maxHands:250,iters:it,rng:new P.RNG(5)});
    var ms=Date.now()-t0, ex=sv.exploitability();
    print(t[0]+' iters '+it+' nodes '+sv.tree.nodes+' hands '+sv.H[0].n+'/'+sv.H[1].n+' time '+ms+'ms exploitability '+(100*ex).toFixed(2)+'% pot');
  });
});
// 3. classic toy: river, OOP has nuts (AA on board-irrelevant) or air 50/50 vs IP bluff-catchers; pot 100, IP must call a pot bet ~1/3 of the time
var board=cards('2c 7d 9h Js 3s');
var r0=new Float32Array(1326), r1=new Float32Array(1326);
function setCls(w,lbl,val){ var ci=C.LABEL_TO_CLASS[lbl]; C.CLASS_COMBO_LIST[ci].forEach(function(k){w[k]=val;}); }
setCls(r0,'TT',0); // placeholder
// OOP: sets of jacks (nuts-ish) vs air (54o, 64o): IP: one pair of 8s (beats air, loses to sets)
['JJ'].forEach(function(l){setCls(r0,l,1);}); ['54o','64o'].forEach(function(l){setCls(r0,l,0.5);});
setCls(r1,'88',1);
var sv=S.solve({board:board,pot:100,bets:[0,0],stacks:[100,100],toAct:0,ranges:[r0,r1],iters:2000,sizes:{bet:[1.0],raise:[3]}});
var st=sv.rootRangeStrategy(), bluffBet=0, bn=0, valBet=0, vn=0;
for(var h=0;h<st.H.n;h++){ var cls=C.CLASS_LABEL[C.COMBO_CLASS[st.H.combo[h]]], pbet=1-st.st[h*st.A]; if(cls==='JJ'){valBet+=pbet;vn++;} else {bluffBet+=pbet;bn++;} }
print('toy: value bets '+(valBet/vn).toFixed(2)+' bluffs bet '+(bluffBet/bn).toFixed(2)+' acts '+JSON.stringify(st.acts)+' expl '+(100*sv.exploitability()).toFixed(2)+'%');
print(fails?fails+' FAILURES':'ALL OK');
