import json,sys
for f in sys.argv[1:]:
  for l in open(f):
    if not l.startswith('JSON '): continue
    d=json.loads(l[5:]); agg={}
    for k,r in d['rows'].items():
      n=int(k.split('|')[0])
      for p,c in r.items():
        a=agg.setdefault(n,[0,0]); a[1]+=c
        if p.startswith('pre:chart') or p=='pre:allin-call' or p.startswith('post:solver'): a[0]+=c
    tot=[0,0]
    row=[]
    for n in sorted(agg):
      row.append(f"{n}:{100*agg[n][0]/agg[n][1]:.1f}")
      if n>=6: tot[0]+=agg[n][0]; tot[1]+=agg[n][1]
    print(f.split('/')[-1], ' '.join(row), '| 6-10:', f"{100*tot[0]/tot[1]:.1f}%", tot[1])
