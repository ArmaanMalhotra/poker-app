var NOSHOW=1; load('sim/bench/diag/icm_dev.js');
/* same game as the offline charts (equal stacks, chip EV): my solve vs the chart, first-in frequencies and jam calls */
function ch(ante,S,k){ var x=P.Elite.chart(ante,S,k,5), o={}; if(!x) return 'none'; for(var c=0;c<169;c++){var p=x.probs(c); for(var a in p) o[a]=(o[a]||0)+p[a]*C.CLASS_COMBOS[c]/13.26;} return Object.keys(o).map(function(a){return a+' '+o[a].toFixed(1);}).join('  ')+' ['+x.near.acts.map(function(a){return a.t+(a.to||'');}).join(' ')+']'; }
[[10,0],[15,0],[20,0],[10,1],[15,1],[20,1]].forEach(function(z){ var S=z[0], bb=100, s=S*bb, st=[s,s,s,s,s]; if(z[1]) st[4]+=0; var g=G(st,bb,z[1]?bb:0,null, P.ElitePreflop[z[1]?'ante':'noante']&&P.ElitePreflop[z[1]?'ante':'noante'][S]?P.ElitePreflop[z[1]?'ante':'noante'][S].open:2.1);
 var T=new I.Tree(g.G,g.s0,g.G.start.map(I.fullReach)).run(90); print('--- '+S+'bb ante '+z[1]+' open '+g.G.open);
 function line(k){ var N=T.root; for(var i=0;i<k.length;i++){ var j=N.acts.map(function(a){return a.t;}).indexOf(k[i]); if(j<0) return 'n/a'; N=N.kids[j]; if(N.T) return 'term'; } return pct(N); }
 ['','f','ff','fff','aaaa'.slice(0,1)+'fff','ffa','fffa','fffac'.slice(0,4),'rfff','fffr','ffrf','fffc'].forEach(function(k){ print(('  '+k+'       ').slice(0,8)+' solve '+line(k)+'\n           chart '+ch(!!z[1],S,k)); }); });
