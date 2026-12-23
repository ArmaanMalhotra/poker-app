['js/ui.js','js/storage.js'].forEach(function(f){ try { new Function(readFile(f)); print('syntax ok', f); } catch(e){ print('SYNTAX', f, e); } });
var FILES = ['js/core/rng.js','js/core/cards.js','js/core/evaluator.js','js/core/equity.js','js/core/engine.js', 'js/tourney.js','js/ai/preflop_data.js','js/ai/ranges.js','js/ai/opponentModel.js','js/ai/psyche.js', 'js/ai/tourneyPsyche.js','js/ai/archetypes.js','js/ai/leaks.js','js/ai/timing.js','js/ai/chat.js','js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js','js/game.js'];
FILES.forEach(function (f) { load(f); });
var P=globalThis.Poker;
// human seat 0 game, human always calls; test JSON round trip mid-hand
['beginner','intermediate','advanced','mixed'].forEach(function(mode){
  var g=new P.Game({mode:mode,seed:99,humanSeat:0});
  var hands=0, maxT=0, sumT=0, nT=0;
  while(g.liveCount()>1 && hands<60 && !g.state.seats[0].busted){
    g.startHand(); hands++;
    while(!g.state.hand.done){
      if(g.isHumanTurn()){ var L=P.Engine.legal(g.state); g.apply({type: L.toCall>0 && L.toCall>200 ? 'fold':'call'}); }
      else { var t0=Date.now(); var d=g.decideBot(); var dt=Date.now()-t0; maxT=Math.max(maxT,dt); sumT+=dt; nT++; g.apply(d.action); }
      // round trip
      var js=JSON.parse(JSON.stringify(g.toJSON())); g=P.Game.fromJSON(js);
    }
  }
  print(mode, 'hands', hands, 'bots', Object.keys(g.bots).map(function(s){return g.bots[s].name+'/'+g.bots[s].arch;}).join(' '), 'stacks', g.state.seats.map(function(s){return s.stack;}).join(','), 'decide ms avg', (sumT/nT).toFixed(1), 'max', maxT);
});
