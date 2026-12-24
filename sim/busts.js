var FILES = ['js/core/rng.js','js/core/cards.js','js/core/evaluator.js','js/core/equity.js','js/core/engine.js', 'js/tourney.js','js/ai/preflop_data.js','js/ai/ranges.js','js/ai/opponentModel.js','js/ai/psyche.js', 'js/ai/tourneyPsyche.js','js/ai/archetypes.js','js/ai/leaks.js','js/ai/timing.js','js/ai/chat.js','js/ai/brain.js', 'js/ai/solver.js', 'js/ai/elite_preflop.js', 'js/ai/icmpf.js', 'js/ai/elite.js','js/game.js'];
FILES.forEach(function (f) { load(f); });
var P=globalThis.Poker, C=P.Cards; var args={}; arguments.forEach(function(a){var kv=a.split('=');args[kv[0]]=kv[1];});
var TM={B:'beginner',I:'intermediate',A:'advanced'}; var who=args.who||'intermediate';
var cnt={}, eqs=[];
for (var d=0; d<+(args.days||30); d++){
var g=new P.Game({mode:'sim',seed:500+d,humanSeat:-1,tiers:(args.tiers||'B,B,I,I,I').split(',').map(function(t){return TM[t];}),trialScale:0.6});
while(g.liveCount()>1 && g.state.handNo<150){
  g.startHand(); var h=g.state.hand; var last={};
  while(!h.done){ var seat=g.toAct(), dec=g.decideBot(); last[seat]={a:dec.action.type, st:h.street, eq:dec.meta.eqTrue, pe:dec.meta.eq, notes:dec.meta.notes.join(';'), board:h.board.length, tilt:dec.meta.tilt};
    g.apply(dec.action); }
  for(var i=0;i<5;i++) if(g.state.seats[i].bustHand===g.state.handNo && g.bots[i].tier===who){
    var l=last[i]||{a:'blind',st:0,eq:0,pe:0,notes:'',tilt:0}; var ae = h.result.allinEq && h.result.allinEq[i];
    var key=(l.a)+'@st'+l.st; cnt[key]=(cnt[key]||0)+1;
    var winners=h.result.winners.map(function(w){return g.bots[w.seat].arch;}).join('/');
    print(g.bots[i].arch, h.holes[i].map(C.cardStr).join(''), 'board', h.board.map(C.cardStr).join(''), 'last', l.a, 'st', l.st, 'eqTrue', l.eq.toFixed(2), 'perceived', l.pe.toFixed(2), 'allinEq', ae!==undefined?ae.toFixed(2):'-', 'vs', winners, h.holes[h.result.winners[0].seat].map(C.cardStr).join(''), 'tilt', l.tilt.toFixed(2), l.notes);
  }
}}
print(JSON.stringify(cnt));
