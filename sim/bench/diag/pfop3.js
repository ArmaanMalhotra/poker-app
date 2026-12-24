/* v3: openers facing a 3-bet (heads-up, 6-max 100bb), the live solve and the charts against real decisions of strong players.
   data (not committed): {"6 100 CO f,f,r2.5,r9.25,f,f": [["K9o","F"],..]}, the first raiser named as in pfspots.js (LJ = UTG).
   jsc sim/bench/diag/pfop3.js -- data=<json> models='["charts",{},{"kip":1.4,"ip":0.15}]' */
PFS_LIB=1; load('sim/bench/diag/pfspots.js'); var P=PFS.P||Poker,D=JSON.parse(read(PFS.A.data)),M=JSON.parse(PFS.A.models||'["charts",{}]');
var prep={}; M.forEach(function(m){ var ch=m==='charts'; P.Elite.CONFIG.pfRS=true; if(!ch) P.Elite.CONFIG.pfRSOpt.model3=m; if(P.Elite.rsClear)P.Elite.rsClear(); var B={},err=0;
 Object.keys(D).forEach(function(k){ var r; try{ if(ch){P.Elite.CONFIG.pfRS=false; var q=PFS.run(k,0).p; r=function(c){return [q[c][0],q[c][1],q[c][2]+q[c][3]]};} else {var X=PFS.setup(k,0),s=P.Elite.rsAt(X.st,null,-1,false,X.st.hand.actions.length,X.st.hand.toAct); r=function(c){var o=s.probs(c);return [o.f,o.c,o.r+o.a]};} }catch(e){ if(!err++)print('ERR',k,e); return; }
  var w=k.split(' '),rz=w[3].split(',').filter(function(x){return x[0]==='r'}).map(function(x){return +x.slice(1)}), ip=['LJ','HJ','CO','BTN'].indexOf(w[2])>=0&&w[3].split(',').length>=5&&/(,|^)r[\d.]+(,f)?$/.test(w[3])&&w[3].split(',').length-(/,f$/.test(w[3])?1:0)>=5;
  var lab=[(ip?'IP':'OOP')+' all',(ip?'IP':'OOP')+' ratio '+(rz[1]/rz[0]<3.2?'<3.2':rz[1]/rz[0]<4?'3.2-4':'>4')];
  D[k].forEach(function(x){ var p=r(PFS.CLS[x[0]]),t=p[0]+p[1]+p[2]; lab.forEach(function(L){ var b=B[L]||(B[L]={n:0,m:[0,0,0],h:[0,0,0],ll:0}); b.n++; for(var i=0;i<3;i++)b.m[i]+=p[i]/t; b.h['FCR'.indexOf(x[1])]++; b.ll+=Math.log(.97*p['FCR'.indexOf(x[1])]/t+.01); }); }); });
 print(JSON.stringify(m),'errors',err); Object.keys(B).sort().forEach(function(L){var b=B[L],f=function(v){return v.map(function(x){return Math.round(100*x/b.n)}).join('/')}; print('  ',L,'n',b.n,'real',f(b.h),'model',f(b.m),'ll',(b.ll/b.n).toFixed(3));}); });
