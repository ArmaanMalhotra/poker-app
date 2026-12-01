/* Cloudflare Worker entry (wrangler.jsonc "main"). Static files in dist/practice-table are served directly by
   Workers static assets (the Worker never runs for them); anything else lands here. /api/log is the day-log
   endpoint shared with the Pages Function; everything else falls through to the assets (404 if missing). */
import { onRequest as log } from '../functions/api/log.js';

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/log' || pathname === '/api/log/') return log({ request, env, waitUntil: (p) => ctx.waitUntil(p) });
    return env.ASSETS.fetch(request);
  }
};
