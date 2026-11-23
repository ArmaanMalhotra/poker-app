import sys, json, collections
for fn in sys.argv[1:]:
    R=[json.loads(l[3:]) for l in open(fn) if l.startswith('BL ')]
    g=collections.defaultdict(list)
    for r in R: g[(r['kind'], r['street'])].append(r)
    out=[]
    for k in sorted(g):
        v=g[k]; n=len(v)
        drop=sum(1 for r in v if not r['inSolve'])/n
        unmap=sum(1 for r in v if not r.get('inMap', r['inSolve']))/n
        fl=sum(1 for r in v if r['floorish'])/n
        pct=sorted(r['pct'] for r in v)[n//2]
        out.append('%s/%d n=%d notLiteral=%.0f%% notRepresented=%.0f%% floor=%.0f%% pctMed=%.2f'%(k[0],k[1],n,100*drop,100*unmap,100*fl,pct))
    print(fn); print('\n'.join(out))
