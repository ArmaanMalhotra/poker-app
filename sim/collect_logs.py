"""Download the anonymous day logs that public players' games sent to the site (Netlify Blobs store "daylogs")
into poker/logs/. Uses ~/.netlify-practice-table (NETLIFY_TOKEN, NETLIFY_SITE_ID). Already-downloaded logs are skipped.
Usage: python3 sim/collect_logs.py [--delete]   (--delete removes each log from Netlify after saving it locally)"""
import json, os, ssl, sys, urllib.request, urllib.parse
CTX = ssl.create_default_context(cafile='/etc/ssl/cert.pem')
here = os.path.dirname(os.path.abspath(__file__)); dest = os.path.join(here, '..', 'logs'); os.makedirs(dest, exist_ok=True)
cfg = dict(l.strip().split('=', 1) for l in open(os.path.expanduser('~/.netlify-practice-table')) if '=' in l)
TOKEN, SITE = cfg['NETLIFY_TOKEN'], cfg['NETLIFY_SITE_ID']
BASE = f'https://api.netlify.com/api/v1/blobs/{SITE}/site:daylogs'
def req(url, method='GET', accept='application/json'):
    r = urllib.request.Request(url, method=method, headers={'Authorization': 'Bearer ' + TOKEN, 'Accept': accept})
    with urllib.request.urlopen(r, timeout=60, context=CTX) as res: return res.read()
keys, cursor = [], None
while True:
    q = '?' + urllib.parse.urlencode({'cursor': cursor}) if cursor else ''
    page = json.loads(req(BASE + q))
    keys += [b['key'] for b in page.get('blobs', [])]
    cursor = page.get('next_cursor')
    if not cursor: break
new = 0
for k in keys:
    out = os.path.join(dest, 'public-' + k.replace('/', '_'))
    if os.path.exists(out): continue
    signed = json.loads(req(f'{BASE}/{k}', accept='application/json;type=signed-url'))['url']
    with urllib.request.urlopen(signed, timeout=60, context=CTX) as res: open(out, 'wb').write(res.read())
    new += 1
    if '--delete' in sys.argv:
        req(f'{BASE}/{k}', 'DELETE')
print(f'{len(keys)} log(s) on Netlify, {new} new saved to {os.path.normpath(dest)}')
