# Decompose a tagged dup.js run (tags=1) by preflop line and target position.
# python3 lines.py run.json [run2.json ...]   (pooled; rows: [boardLen, sd, lastAgg, aivat bb, line, pos, pCall, clsE, clsO])
import json,sys,collections,math
rows=[]
for f in sys.argv[1:]:
    try: r=json.loads(open(f).read().strip().splitlines()[-1])
    except Exception as e: print('skip',f,e); continue
    rows+= [x for x in r.get('tagRows',[]) if len(x)>=6]
n=len(rows); print('seat-hands',n,'total bb/100 %+.1f'%(100*sum(x[3] for x in rows)/max(1,n)))
def grp(line):
    t=line.split()
    if not t: return '?'
    # collapse to the jam-relevant shape
    s=' '.join(t)
    return s
agg=collections.defaultdict(list)
for x in rows:
    agg[(x[5],grp(x[4]))].append(x[3])
tot=collections.defaultdict(float)
print('%-4s %-22s %5s %6s %9s %9s'%('pos','line','n','share','bb/hand','contrib'))
for k in sorted(agg,key=lambda k:sum(agg[k])):
    v=agg[k]; m=sum(v)/len(v); sd=math.sqrt(sum((y-m)**2 for y in v)/max(1,len(v)-1)) if len(v)>1 else 0
    if len(v)<5 and abs(sum(v))/n*100<0.5: continue
    print('%-4s %-22s %5d %6.3f %+9.2f %+8.1f ±%.1f'%(k[0],k[1],len(v),len(v)/n,m,100*sum(v)/n,196*sd*len(v)/n/math.sqrt(len(v))))
# jam-centric summary
def cat(x):
    t=x[4].split(); pos=x[5]
    first=None
    for i,a in enumerate(t):
        if a[1]=='a': first=i; break
    if first is None: return pos+' no-jam'
    who=t[first][0]; prev=' '.join(t[:first])
    resp = t[first+1] if first+1<len(t) else '-'
    nm={'':'first-in','Ec':'over E limp','Er':'over E open','Oc Er':'over E iso (O limped)','Ok':'?','Er Or':'over 3bet','Oc':'over O limp','Or':'over O open','Oc Ea':'','Ec Or':'over O iso'}.get(prev,prev)
    return '%s %s jams %s, resp %s'%(pos,who,nm,resp)
agg2=collections.defaultdict(list)
for x in rows: agg2[cat(x)].append(x)
print('\njam lines (E=Elite, O=opponent):')
for k in sorted(agg2,key=lambda k:sum(y[3] for y in agg2[k])):
    v=agg2[k]; s=sum(y[3] for y in v); pc=[y[6] for y in v if y[6]>=0]
    print('  %-44s n=%5d contrib=%+7.1f bb/100  meanPcall=%s'%(k,len(v),100*s/n,('%.2f'%(sum(pc)/len(pc))) if pc else '-'))
