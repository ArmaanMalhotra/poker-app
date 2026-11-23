import json,sys,math
def ld(f): return json.loads(open(f).read().strip().splitlines()[-1])
for n in sys.argv[1:]:
  try: a=ld(f'{sys.argv[0].rsplit("/",1)[0]}/dup_{n}_elite.json'); b=ld(f'{sys.argv[0].rsplit("/",1)[0]}/dup_{n}_old.json')
  except Exception as e: print(n,'missing',e); continue
  for nm,r in (('new',a),('old',b)): print(n, nm, 'deals',r['deals'],'aivat',r['dupAivat'],'raw',r['dup']['mean'],'±',r['dup']['half'],'h/s',r['handsPerSec'])
  x=a['perDealAivat']; y=b['perDealAivat']; k=min(len(x),len(y)); d=[x[i]-y[i] for i in range(k)]
  m=sum(d)/k; sd=math.sqrt(sum((v-m)**2 for v in d)/(k-1))
  print(n,'paired new-old on',k,'deals: %+.1f ± %.1f bb/100'%(100*m,196*sd/math.sqrt(k)))
