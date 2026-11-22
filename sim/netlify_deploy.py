"""Publish dist/practice-table (+ netlify/functions/*.mjs) to Netlify via the file-digest deploy API.
Credentials from ~/.netlify-practice-table (NETLIFY_TOKEN, NETLIFY_SITE_ID). Never prints the token."""
import hashlib, io, json, os, ssl, sys, time, urllib.request, zipfile
CTX = ssl.create_default_context(cafile="/etc/ssl/cert.pem")
here = os.path.dirname(os.path.abspath(__file__)); root = os.path.normpath(os.path.join(here, '..'))
cfg = {}
for line in open(os.path.expanduser('~/.netlify-practice-table')):
    if '=' in line: k, v = line.strip().split('=', 1); cfg[k] = v
TOKEN, SITE = cfg['NETLIFY_TOKEN'], cfg['NETLIFY_SITE_ID']
API = 'https://api.netlify.com/api/v1'
def call(method, url, data=None, ctype='application/json'):
    req = urllib.request.Request(url, data=data, method=method, headers={'Authorization': 'Bearer ' + TOKEN, 'Content-Type': ctype})
    try:
        with urllib.request.urlopen(req, timeout=120, context=CTX) as r: return json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e: sys.exit(f'Netlify API {method} {url.split("/api/v1")[1]} failed: HTTP {e.code} {e.read()[:300]!r}')
site_dir = os.path.join(root, 'dist', 'practice-table')
files, paths = {}, {}
for dp, _, fns in os.walk(site_dir):
    for fn in fns:
        full = os.path.join(dp, fn); rel = '/' + os.path.relpath(full, site_dir).replace(os.sep, '/')
        data = open(full, 'rb').read(); files[rel] = hashlib.sha1(data).hexdigest(); paths[rel] = data
funcs, fzips = {}, {}
fdir = os.path.join(root, 'netlify', 'functions')
for fn in sorted(os.listdir(fdir)) if os.path.isdir(fdir) else []:
    if not fn.endswith('.mjs'): continue
    name = fn[:-4]; buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
        zi = zipfile.ZipInfo(fn, date_time=(2020, 1, 1, 0, 0, 0)); zi.external_attr = 0o644 << 16
        z.writestr(zi, open(os.path.join(fdir, fn), 'rb').read())
    data = buf.getvalue(); funcs[name] = hashlib.sha256(data).hexdigest(); fzips[name] = data
dep = call('POST', f'{API}/sites/{SITE}/deploys', json.dumps({'files': files, 'functions': funcs, 'async': False}).encode())
did = dep['id']
for sha in dep.get('required', []):
    for rel, h in files.items():
        if h == sha: call('PUT', f'{API}/deploys/{did}/files{urllib.request.quote(rel)}', paths[rel], 'application/octet-stream')
for sha in dep.get('required_functions', []):
    for name, h in funcs.items():
        if h == sha: call('PUT', f'{API}/deploys/{did}/functions/{name}?runtime=js', fzips[name], 'application/octet-stream')
for _ in range(60):
    d = call('GET', f'{API}/deploys/{did}')
    if d.get('state') in ('ready', 'error'): break
    time.sleep(2)
if d.get('state') != 'ready': sys.exit(f"Deploy ended in state {d.get('state')}: {d.get('error_message')}")
print(f"Deployed to Netlify: {d.get('ssl_url') or d.get('url')} ({len(files)} files, {len(funcs)} function(s), uploaded {len(dep.get('required', []))} changed files)")
