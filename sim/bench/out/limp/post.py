# decompose tagged dup.js runs (rows with postflop line at index 9) for limped pots
import json,sys,collections,math
rows=[]
for f in sys.argv[1:]:
    r=json.loads(open(f).read().strip().splitlines()[-1]); rows+=r['tagRows']
n=len(rows); print('seat-hands',n,'total %+.1f'%(100*sum(x[3] for x in rows)/n))
def summ(title,key,minn=8):
    agg=collections.defaultdict(list)
    for x in rows:
        k=key(x)
        if k is None: continue
        agg[k].append(x[3])
    print(title)
    for k in sorted(agg,key=lambda k:sum(agg[k])):
        v=agg[k]; m=sum(v)/len(v); sd=math.sqrt(sum((y-m)**2 for y in v)/max(1,len(v)-1))
        if len(v)<minn: continue
        print('  %-44s n=%5d mean=%+6.2f contrib=%+6.1f ±%.1f'%(k,len(v),m,100*sum(v)/n,196*sd*len(v)/n/math.sqrt(len(v))))
summ('pf line',lambda x:x[4],20)
lim=lambda x: x[4] in ('Ec Ok','Oc Ek')
def ending(x):
    p=x[9].split('|')[1:] if len(x)>9 else []
    # last street with actions
    st=len([s for s in p if s.strip()])
    last=[s.strip() for s in p if s.strip()]
    lst=last[-1] if last else ''
    return lst
summ('limped: last street line (E=Elite)',lambda x:(x[4],len(x[9].split('|'))-1 if len(x)>9 else -1,ending(x)) if lim(x) else None)
