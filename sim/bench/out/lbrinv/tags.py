import json,sys,collections
for f in sys.argv[1:]:
    r=json.loads(open(f).read().strip().splitlines()[-1]); rows=r.get('tagRows',[])
    n=len(rows); agg=collections.defaultdict(lambda:[0,0.0])
    for bl,sd,la,v in rows:
        st={0:'pre',3:'flop',4:'turn',5:'river'}[bl]
        key=(st,'sd' if sd else 'nosd','eliteAgg' if la==1 else 'lbrAgg' if la==0 else 'noAgg')
        agg[key][0]+=1; agg[key][1]+=v
    print(f.split('/')[-1], 'seat-hands',n, 'total bb/100 %.1f'%(100*sum(x[3] for x in rows)/max(1,n)))
    for k in sorted(agg, key=lambda k:agg[k][1]):
        c,s=agg[k]; print('  %-28s n=%5d share=%.2f  contrib bb/100=%+7.1f'%(' '.join(k),c,c/n,100*s/n))
