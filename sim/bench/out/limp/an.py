import json,sys,collections
def load(f):
    E=[];L=[];Hs=[]
    for line in open(f):
        if line.startswith('E '): E.append(json.loads(line[2:]))
        elif line.startswith('L '): L.append(json.loads(line[2:]))
        elif line.startswith('H '): Hs.append(json.loads(line[2:]))
    return E,L,Hs
for f in sys.argv[1:]:
    E,L,Hs=load(f)
    print('==',f,'hands',len(Hs),'E',len(E),'L',len(L))
    g=collections.defaultdict(list)
    for r in E:
        if 'freq' not in r: continue
        fr=r['freq']; face=r['toCallBB']>0
        fold=fr.get('fold',0); passive=sum(v for k,v in fr.items() if k.startswith('check') or k.startswith('call')); agg=1-fold-passive
        g[(r['pl'],r['st'],r['line'])].append((fold,passive,agg))
    print(' Elite range freq (fold/passive/agg) by pf line, street, street line')
    for k in sorted(g, key=lambda k:(k[0],k[1],-len(g[k]))):
        v=g[k]
        if len(v)<3: continue
        print('  %-6s st%d %-12s n=%4d  f=%.3f p=%.3f a=%.3f'%(k[0],k[1],k[2],len(v),*[sum(x[i] for x in v)/len(v) for i in range(3)]))
    g=collections.defaultdict(list)
    for r in L:
        # first raise option = pot-ish
        fav=[x for x in r['fav'] if x>=0]; 
        pick=r['pick']
        evs=r['evs']; base=evs[1] if r['toCallBB']>0 else evs[0]
        g[(r['pl'],r['st'],r['line'])].append((fav[0] if fav else -1, 1 if pick=='raise' else 0, max(evs)-base))
    print(' LBR: avg Elite fold prob vs its smallest bet, LBR raise rate, avg EV gain of best over passive (bb)')
    for k in sorted(g, key=lambda k:(k[0],k[1],-len(g[k]))):
        v=g[k]
        if len(v)<3: continue
        fv=[x[0] for x in v if x[0]>=0]
        print('  %-6s st%d %-12s n=%4d  fav=%.3f raise=%.2f gain=%.3f'%(k[0],k[1],k[2],len(v),sum(fv)/max(1,len(fv)),sum(x[1] for x in v)/len(v),sum(x[2] for x in v)/len(v)))
    tot=collections.defaultdict(float); n=collections.Counter()
    for h in Hs: tot[h['pl']]+=h['net']; n[h['pl']]+=1
    print(' net by pf line (bb, raw):', {k:(n[k],round(tot[k],1)) for k in ('Oc Ek','Ec Ok')})
