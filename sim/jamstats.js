// Measures how often bots shove preflop by effective-stack bucket and tier (unopened pots and facing a raise).
var FILES = ['js/core/rng.js','js/core/cards.js','js/core/evaluator.js','js/core/equity.js','js/core/engine.js', 'js/tourney.js','js/ai/preflop_data.js','js/ai/ranges.js','js/ai/opponentModel.js','js/ai/psyche.js', 'js/ai/tourneyPsyche.js','js/ai/archetypes.js','js/ai/leaks.js','js/ai/timing.js','js/ai/chat.js','js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js','js/game.js'];
FILES.forEach(function (f) { load(f); });
var P=globalThis.Poker; var args={}; arguments.forEach(function(a){var kv=a.split('=');args[kv[0]]=kv[1];});
var TM={B:'beginner',I:'intermediate',A:'advanced'};
var agg={}; function k(t,b,s){return t+' '+s+' '+b;}
for(var d=0; d<+(args.days||150); d++){
  var g=new P.Game({mode:'sim',seed:900+d,humanSeat:-1,tiers:(args.tiers||'B,B,I,I,A').split(',').map(function(t){return TM[t];}),trialScale:0.5});
  while(g.liveCount()>1 && g.state.handNo<150){
    g.startHand(); var h=g.state.hand;
    while(!h.done){ var seat=g.toAct(), dec=g.decideBot(), L=P.Engine.legal(g.state);
      if(h.street===0 && h.raises<=1){
        var eff=Math.min(L.stack+L.myBet, Math.max.apply(null,[0,1,2,3,4].filter(function(i){return i!==seat&&h.p[i].inHand&&!h.p[i].folded;}).map(function(i){return g.state.seats[i].stack+h.p[i].bet;})))/50;
        var b=eff<=6?'<=6':eff<=9?'6-9':eff<=12?'9-12':eff<=16?'12-16':eff<=22?'16-22':'>22';
        var key=k(g.bots[seat].tier,b,h.raises===0?'open':'vsRaise');
        var A=agg[key]||(agg[key]={n:0,jam:0,raise:0,vol:0});
        A.n++; var t=dec.action.type;
        if(t==='raise'){ if(dec.action.to>=L.maxTo) A.jam++; else A.raise++; }
        if(t==='raise'||(t==='call'&&L.toCall>0)) A.vol++;
      }
      g.apply(dec.action);}
  }
}
Object.keys(agg).sort().forEach(function(x){var A=agg[x]; if(A.n>=30) print((x+'                         ').slice(0,30),'n',A.n,'jam',(100*A.jam/A.n).toFixed(0)+'%','smallRaise',(100*A.raise/A.n).toFixed(0)+'%','VPIP',(100*A.vol/A.n).toFixed(0)+'%');});
