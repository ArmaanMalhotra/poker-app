/* Netlify Function (Lambda-style, as uploaded by sim/netlify_deploy.py): receives an anonymous day log from the
   game (POST JSON to /.netlify/functions/log) and stores it in Netlify Blobs (store "daylogs",
   key "<date>/<time>-<random>.json"). No dependencies: Netlify passes Blobs credentials in event.blobs
   (base64 JSON {url, token}) and the site id in the x-nf-site-id header. GET = health check. */
const MAX_BYTES = 1500000;

function blobs(event) {
  try {
    const d = JSON.parse(Buffer.from(event.blobs || '', 'base64').toString('utf8'));
    const h = event.headers || {};
    const siteID = h['x-nf-site-id'] || h['X-Nf-Site-Id'];
    return d && d.url && d.token && siteID ? { url: d.url, token: d.token, siteID } : null;
  } catch { return null; }
}
const reply = (statusCode, obj) => ({ statusCode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(obj) });

export const handler = async (event) => {
  const ctx = blobs(event);
  if (event.httpMethod === 'GET') return reply(200, { ok: true, storage: !!ctx });
  if (event.httpMethod !== 'POST') return reply(405, { ok: false, error: 'method not allowed' });
  const body = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '');
  if (body.length > MAX_BYTES) return reply(413, { ok: false, error: 'too large' });
  let d;
  try { d = JSON.parse(body); } catch { return reply(400, { ok: false, error: 'bad json' }); }
  if (!d || d.format !== 'practice-table-daylog-v1' || !Array.isArray(d.hands)) return reply(400, { ok: false, error: 'bad format' });
  if (!ctx) return reply(503, { ok: false, error: 'storage unavailable' });
  const day = String(d.date || '').replace(/[^0-9-]/g, '').slice(0, 10) || new Date().toISOString().slice(0, 10);
  const key = `${day}/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.json`;
  d.receivedAt = new Date().toISOString();
  const res = await fetch(new URL(`/${ctx.siteID}/site:daylogs/${key}`, ctx.url), {
    method: 'PUT', headers: { authorization: `Bearer ${ctx.token}` }, body: JSON.stringify(d)
  });
  if (!res.ok) return reply(502, { ok: false, error: 'store failed ' + res.status });
  return reply(200, { ok: true, key });
};
