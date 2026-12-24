var FILES = ['js/core/rng.js','js/core/cards.js','js/core/evaluator.js','js/core/equity.js','js/core/engine.js', 'js/tourney.js','js/ai/preflop_data.js','js/ai/ranges.js','js/ai/opponentModel.js','js/ai/psyche.js', 'js/ai/tourneyPsyche.js','js/ai/archetypes.js','js/ai/leaks.js','js/ai/timing.js','js/ai/chat.js','js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js','js/game.js','js/learn.js'];
FILES.forEach(function (f) { load(f); });
var P=globalThis.Poker, C=P.Cards, Lr=P.Learn; function cs(s){return s.split(' ').map(C.parseCard);}
var o=Lr.handOdds(cs('Ah Kh'),cs('Qh Jh 2c')); print('AhKh on QhJh2c: royal',(o.p[9]*100).toFixed(2)+'% (exact 4.26%) flush',(o.p[5]*100).toFixed(1)+'% straight',(o.p[4]*100).toFixed(1)+'% n',o.n);
o=Lr.handOdds(cs('7c 7d'),[]); print('77 preflop: trips',(o.p[3]*100).toFixed(1)+'% FH',(o.p[6]*100).toFixed(1)+'% quads',(o.p[7]*100).toFixed(2)+'% pair', (o.p[1]*100).toFixed(1)+'%');
// commentary over many hands
var api={getGame:function(){return g;},HUMAN:0}; var g, n=0, lines=0, errs=0, samples=[];

// streetSummary needs api.HUMAN only; emulate by calling through a tiny shim
var shimApi = { getGame: function () { return g; }, HUMAN: 0 };
for (var d=0; d<30; d++){ g=new P.Game({mode:'mixed',seed:50+d,humanSeat:0});
  while(g.liveCount()>1 && g.state.handNo<40 && !g.state.seats[0].busted){ g.startHand(); var h=g.state.hand;
    while(!h.done){ if(g.isHumanTurn()){var L=P.Engine.legal(g.state); g.apply(Math.random()<0.3&&L.canRaise?{type:'raise',to:L.minTo}:{type:L.toCall>300?'fold':'call'});} else g.apply(g.decideBot().action);}
    var streets=[[],[],[],[]], boards=[[],[],[],[]], cur=0;
    h.actions.forEach(function(a){ if(a.type==='deal'){cur=a.street;boards[cur]=a.board;} else streets[a.street].push(a);});
    for(var s=0;s<=cur;s++){ if(!streets[s].length) continue; try{ var r=Lr._summ(g,g.state,h,s,streets[s],0,boards[s]); lines+=r.lines.length; if(samples.length<14 && r.lines.length) samples.push(['PF','F','T','R'][s]+': '+r.lines.join(' / ')); }catch(e){ errs++; if(errs<3) print('ERR',e, e.stack); } }
    n++; } }
print('hands',n,'summary lines',lines,'errors',errs); samples.forEach(function(x){print(' -',x);});
