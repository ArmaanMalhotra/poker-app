import sys, json, math
def mci(a):
    n=len(a); m=sum(a)/n; sd=math.sqrt(sum((x-m)**2 for x in a)/max(1,n-1)); return m, 1.96*sd/math.sqrt(n)
for fn in sys.argv[1:]:
    R=[json.loads(l[3:]) for l in open(fn) if l.startswith('RG ')]
    if not R: continue
    fb=[r for r in R if r['acts'][0].startswith('fold')]
    f=lambda k: '%.3f±%.3f'%mci([r[k] for r in R])
    d=lambda a,b,V=R: '%.3f±%.3f'%mci([r[a]-r[b] for r in V])
    s='%s n=%d actual=%s prune(capConv-full)=%s timecut=%s' % (fn.split('/')[-1], len(R), f('rActual'), d('rCapConv','rFull'), d('rNoLock','rCapConv'))
    if fb:
        s+=' | facing bet n=%d fold: actual %.3f cap %.3f full %.3f; prune cost there %s' % (len(fb), sum(r['pAct'][0] for r in fb)/len(fb), sum(r['pCap'][0] for r in fb)/len(fb), sum(r['pFull'][0] for r in fb)/len(fb), d('rCapConv','rFull',fb))
    big=sum(1 for r in R if r['rCapConv']-r['rFull']>0.2)
    s+=' | >0.2bb prune errors: %d' % big
    print(s)
