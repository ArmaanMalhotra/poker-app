load('js/core/rng.js'); load('js/core/cards.js'); load('js/core/evaluator.js'); load('js/core/engine.js');
var P=globalThis.Poker, En=P.Engine, rng=new P.RNG(7), bad=0, hands=0, games=0;
for(var g=0; g<3000; g++){
  var st=En.newGame(['a','b','c','d','e'],0,1000+g);
  games++;
  while(En.liveSeats(st).length>1 && st.handNo<400){
    En.startHand(st); hands++;
    var guard=0;
    while(!st.hand.done && guard++<200){
      var L=En.legal(st); var r=rng.next();
      if(r<0.15 && L.toCall>0) En.act(st,{type:'fold'});
      else if(r<0.75 || !L.canRaise) En.act(st,{type:L.toCall>0?'call':'check'});
      else En.act(st,{type:'raise', to: rng.chance(0.3)? L.maxTo : L.minTo + rng.int(Math.max(1,L.maxTo-L.minTo))});
    }
    var tot=st.seats.reduce(function(a,s){return a+s.stack;},0);
    if(tot!==5000 || !st.hand.done){ bad++; if(bad<5) print('BAD', tot, st.hand.done, JSON.stringify(st.hand.result)); }
    // blind sanity: BB seat must be live
    if(st.seats.some(function(s){return s.stack<0;})) {bad++; print('neg');}
  }
}
print('games',games,'hands',hands,'bad',bad);
// side pot scenario
var st=En.newGame(['a','b','c','d','e'],0,5);
st.seats[0].stack=100; st.seats[1].stack=300; st.seats[2].stack=1000; st.seats[3].busted=true; st.seats[3].stack=0; st.seats[4].busted=true; st.seats[4].stack=0;
En.startHand(st);
while(!st.hand.done){ var L=En.legal(st); En.act(st, L.canRaise? {type:'raise',to:L.maxTo}:{type:'call'}); }
print(JSON.stringify(st.hand.result.pots), st.seats.map(function(s){return s.stack;}));
