load('js/core/rng.js'); load('js/core/cards.js'); load('js/core/evaluator.js'); load('js/core/engine.js');
var P=globalThis.Poker, En=P.Engine;
var st=En.newGame(['a','b','c','d','e'],0,42);
var bbs=[];
for(var h=0;h<14;h++){
  if(h===3){st.seats[2].stack=0;st.seats[2].busted=true;}
  if(h===7){st.seats[4].stack=0;st.seats[4].busted=true;}
  if(h===10){st.seats[0].stack=0;st.seats[0].busted=true;}
  En.startHand(st); var H=st.hand;
  print('hand',st.handNo,'live',En.liveSeats(st).join(''),'btn',H.btn,'sb',H.sbSeat,'bb',H.bbSeat,'first',H.toAct);
  while(!H.done){ var L=En.legal(st); En.act(st,{type:L.toCall>0?'fold':'check'}); }
  // reset stacks
  st.seats.forEach(function(s){ if(!s.busted) s.stack=1000; });
}
