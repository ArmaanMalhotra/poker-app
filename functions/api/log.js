/* Cloudflare handler for the anonymous day log (port of netlify/functions/log.mjs). POST JSON to /api/log;
   stored in the Workers KV namespace bound as DAYLOGS, key "<date>/<time>-<random>.json". GET = health check.
   Used two ways: as a Pages Function (this file's path = the route) and imported by worker/index.js
   (Workers with static assets). No dependencies. */
const MAX_BYTES = 1500000;
const reply = (status, obj) => new Response(JSON.stringify(obj), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
});

export async function onRequestGet({ env }) {
  return reply(200, { ok: true, storage: !!(env && env.DAYLOGS) });
}

export async function onRequestPost({ request, env }) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_BYTES) return reply(413, { ok: false, error: 'too large' });
  const body = await request.text();
  if (body.length > MAX_BYTES) return reply(413, { ok: false, error: 'too large' });
  let d;
  try { d = JSON.parse(body); } catch { return reply(400, { ok: false, error: 'bad json' }); }
  if (!d || d.format !== 'practice-table-daylog-v1' || !Array.isArray(d.hands)) return reply(400, { ok: false, error: 'bad format' });
  const kv = env && env.DAYLOGS;
  if (!kv) return reply(503, { ok: false, error: 'storage unavailable' });
  const day = String(d.date || '').replace(/[^0-9-]/g, '').slice(0, 10) || new Date().toISOString().slice(0, 10);
  const key = `${day}/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.json`;
  d.receivedAt = new Date().toISOString();
  try { await kv.put(key, JSON.stringify(d)); } catch (e) { return reply(502, { ok: false, error: 'store failed' }); }
  return reply(200, { ok: true, key });
}

export async function onRequest(context) {
  const m = context.request.method;
  if (m === 'POST') return onRequestPost(context);
  if (m === 'GET' || m === 'HEAD') return onRequestGet(context);
  return reply(405, { ok: false, error: 'method not allowed' });
}
