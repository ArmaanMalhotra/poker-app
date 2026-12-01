"""Download the anonymous day logs that public players' games sent to the Cloudflare site (Workers KV namespace
bound as DAYLOGS) into poker/logs/. Cloudflare counterpart of sim/collect_logs.py (Netlify); same file naming, so
already-downloaded logs are skipped whichever host they came from.
Credentials from ~/.cloudflare-practice-table (never in this folder; the token is never printed):
  CF_ACCOUNT_ID=...        (dashboard: Account home > the account's ... menu > Copy account ID, or any Workers page sidebar)
  CF_API_TOKEN=...         (My Profile > API Tokens > Create token, permission Account > Workers KV Storage > Read; Edit for --delete)
  CF_KV_NAMESPACE_ID=...   (Storage & databases > Workers KV > the namespace's ID; optional if only one namespace title contains "daylogs")
Usage: python3 sim/cf_logs.py [--delete]   (--delete removes each log from KV after saving it locally)"""
import json, os, ssl, sys, urllib.error, urllib.parse, urllib.request
CTX = ssl.create_default_context(cafile='/etc/ssl/cert.pem')
here = os.path.dirname(os.path.abspath(__file__)); dest = os.path.join(here, '..', 'logs'); os.makedirs(dest, exist_ok=True)
cfg = dict(l.strip().split('=', 1) for l in open(os.path.expanduser('~/.cloudflare-practice-table')) if '=' in l)
TOKEN, ACCOUNT = cfg['CF_API_TOKEN'], cfg['CF_ACCOUNT_ID']
API = f'https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/storage/kv/namespaces'

def req(url, method='GET', raw=False):
    r = urllib.request.Request(url, method=method, headers={'Authorization': 'Bearer ' + TOKEN})
    try:
        with urllib.request.urlopen(r, timeout=60, context=CTX) as res: data = res.read()
    except urllib.error.HTTPError as e:
        sys.exit(f'Cloudflare API {method} {url.split("/client/v4")[1].split("?")[0]} failed: HTTP {e.code} {e.read()[:300]!r}')
    if raw: return data
    j = json.loads(data or b'{}')
    if not j.get('success', True): sys.exit(f'Cloudflare API error: {j.get("errors")}')
    return j

NS = cfg.get('CF_KV_NAMESPACE_ID', '').strip()
if not NS:  # fall back to the namespace whose title mentions daylogs (wrangler auto-creates e.g. "practice-table-daylogs")
    found = [n for n in req(API + '?per_page=100')['result'] if 'daylogs' in n['title'].lower()]
    if len(found) != 1: sys.exit(f'Set CF_KV_NAMESPACE_ID in ~/.cloudflare-practice-table (found {[n["title"] for n in found]})')
    NS = found[0]['id']; print(f'Using KV namespace "{found[0]["title"]}" ({NS})')
BASE = f'{API}/{NS}'

keys, cursor = [], None
while True:
    q = {'limit': 1000}
    if cursor: q['cursor'] = cursor
    page = req(BASE + '/keys?' + urllib.parse.urlencode(q))
    keys += [k['name'] for k in page.get('result', [])]
    cursor = (page.get('result_info') or {}).get('cursor')
    if not cursor: break
new = 0
for k in keys:
    out = os.path.join(dest, 'public-' + k.replace('/', '_'))
    if os.path.exists(out): continue
    data = req(f'{BASE}/values/{urllib.parse.quote(k, safe="")}', raw=True)
    open(out, 'wb').write(data); new += 1
    if '--delete' in sys.argv:
        req(f'{BASE}/values/{urllib.parse.quote(k, safe="")}', 'DELETE')
print(f'{len(keys)} log(s) in Cloudflare KV, {new} new saved to {os.path.normpath(dest)}')
