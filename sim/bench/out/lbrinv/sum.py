import json,sys,math,glob,os
d={}
for f in sorted(glob.glob(sys.argv[1]+'/*.json')):
    try: r=json.loads(open(f).read().strip().splitlines()[-1])
    except Exception as e: continue
    n=os.path.basename(f)[:-5]; d[n]=r
    a=r['dupAivat']; od=r.get('oppDiag',{})
    dec=od.get('lbr.decisions',1)
    print("%-14s seed=%s deals=%4d aivat=%+7.1f ± %5.1f  dup=%+7.1f  h/s=%.2f  lbrRaise=%.2f fold=%.2f paths=%s"%(n,r['seed'],r['deals'],a['mean'],a['half'],r['dup']['mean'],r['handsPerSec'],od.get('lbr.raises',0)/dec,od.get('lbr.folds',0)/dec, json.dumps(r.get('paths',{}))[:200]))
pairs=[p.split('-') for p in sys.argv[2:]]
for a,b in pairs:
    if a not in d or b not in d: continue
    x=d[a]['perDealAivat']; y=d[b]['perDealAivat']; n=min(len(x),len(y))
    df=[x[i]-y[i] for i in range(n)]; m=sum(df)/n; sd=math.sqrt(sum((v-m)**2 for v in df)/(n-1))
    print("paired %s - %s: n=%d diff=%+.1f ± %.1f bb/100"%(a,b,n,100*m,196*sd/math.sqrt(n)))
