import json,glob,math
def load(f):
    try: return json.loads(open(f).read().strip().splitlines()[-1])
    except Exception as e: return None
def ci(xs):
    n=len(xs); m=sum(xs)/n; sd=math.sqrt(sum((x-m)**2 for x in xs)/(n-1)); return 100*m, 196*sd/math.sqrt(n), n
for name,pat in [('HU20 new vs old','hu_new_old_*'),('6max20 new vs adv','m6_new_*'),('6max20 old vs adv','m6_old_*')]:
    xs=[];raw=[];hands=0;secs=0
    for f in sorted(glob.glob('sim/bench/out/stage1/'+pat+'.json')):
        d=load(f)
        if not d: print('missing',f); continue
        xs+=d['perDealAivat']; hands+=d['tableHands']; secs=max(secs,d['secs'])
        print(' ',f.split('/')[-1],'deals',d['deals'],'dup',d['dup']['mean'],'±',d['dup']['half'],'aivat',d['dupAivat']['mean'],'±',d['dupAivat']['half'],'h/s',d['handsPerSec'])
    if xs: m,h,n=ci(xs); print(name,'pooled AIVAT %.2f ± %.2f bb/100 over %d deals (%d table hands)'%(m,h,n,hands))
# paired new - old in 6-max, same seed, common deal prefix
diffs=[]
for sd in ['201','202']:
    a=load('sim/bench/out/stage1/m6_new_%s.json'%sd); b=load('sim/bench/out/stage1/m6_old_%s.json'%sd)
    if a and b:
        k=min(len(a['perDealAivat']),len(b['perDealAivat'])); diffs+=[a['perDealAivat'][i]-b['perDealAivat'][i] for i in range(k)]
if diffs: m,h,n=ci(diffs); print('6max paired new-old: %.2f ± %.2f bb/100 over %d common deals'%(m,h,n))
