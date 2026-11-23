# python3 pair.py new1.json:old1.json [new2.json:old2.json ...]  -> per pair and pooled: new, old, paired diff (bb/100, 95% CI)
import json,sys,math
def L(f): return json.loads(open(f).read().strip().splitlines()[-1])
def ci(v):
    n=len(v); m=sum(v)/n; sd=math.sqrt(sum((x-m)**2 for x in v)/max(1,n-1)); return '%+.1f ± %.1f (n=%d)'%(100*m,196*sd/math.sqrt(n),n)
AN=[];AO=[];AD=[]
for p in sys.argv[1:]:
    a,b=p.split(':'); A=L(a)['perDealAivat']; B=L(b)['perDealAivat']; k=min(len(A),len(B))
    AN+=A; AO+=B[:len(B)]; AD+=[A[i]-B[i] for i in range(k)]
    print('%-30s new %s | old %s | diff %s'%(a.split('/')[-1],ci(A),ci(B),ci([A[i]-B[i] for i in range(k)])))
if len(sys.argv)>2: print('pooled                         new %s | old %s | diff %s'%(ci(AN),ci(AO),ci(AD)))
