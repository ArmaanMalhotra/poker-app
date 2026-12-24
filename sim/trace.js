var FILES = ['js/core/rng.js','js/core/cards.js','js/core/evaluator.js','js/core/equity.js','js/core/engine.js', 'js/tourney.js','js/ai/preflop_data.js','js/ai/ranges.js','js/ai/opponentModel.js','js/ai/psyche.js', 'js/ai/tourneyPsyche.js','js/ai/archetypes.js','js/ai/leaks.js','js/ai/timing.js','js/ai/chat.js','js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js','js/game.js'];
FILES.forEach(function (f) { load(f); });
var P=globalThis.Poker, C=P.Cards;
var args={}; arguments.forEach(function(a){var kv=a.split('=');args[kv[0]]=kv[1];});
var TM={B:'beginner',I:'intermediate',A:'advanced'};
var g=new P.Game({mode:'sim',seed:+(args.seed||3),humanSeat:-1,tiers:(args.tiers||'A,A,A,A,A').split(',').map(function(t){return TM[t];}),trialScale:0.6});
var H=+(args.hands||3), onlyPre=args.pre==='1';
for(var n=0;n<H && g.liveCount()>1;n++){
  g.startHand(); var h=g.state.hand;
  print('--- hand',g.state.handNo,'btn',h.btn,'bb',h.bbSeat, 'stacks', g.state.seats.map(function(s){return s.stack;}).join(','));
  while(!h.done){
    var seat=g.toAct(), b=g.bots[seat], dec=g.decideBot();
    var hole=h.holes[seat].map(C.cardStr).join('');
    print(' s'+seat+' '+b.arch+' '+hole+' st'+h.street+' board '+h.board.map(C.cardStr).join('')+' eq '+dec.meta.eq.toFixed(2)+'('+dec.meta.eqTrue.toFixed(2)+') -> '+JSON.stringify(dec.action)+' '+dec.meta.notes.join(';'));
    if(!onlyPre || h.street===0) print('     '+dec.meta.opts.map(function(o){return o.cls+'@'+o.to+':'+(o.ev/50).toFixed(2)+'+'+o.bias;}).join('  '));
    g.apply(dec.action);
  }
  print(' result', JSON.stringify(h.result.winners), 'net', h.result.net.join(','));
}
