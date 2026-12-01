# Hosting on Cloudflare (free)

The site moves from Netlify to **Cloudflare Workers with static assets**, deployed by Cloudflare's own Git
integration ("Workers Builds"): every push to `main` on GitHub (`ArmaanMalhotra/poker-app`) rebuilds and redeploys.
Nothing needs to be installed on the Mac (the build runs on Cloudflare's machines).

Why Workers and not Pages: as of late 2026 Cloudflare's Pages docs say *"For new Git-connected web applications,
use Workers Builds"*. Pages still works, and this repo supports it too (see the end), but Workers is the
recommended path. Static file requests are free and unlimited on both; only `/api/log` runs code
(free plan: 100,000 requests/day; Workers KV free plan: 1,000 writes/day, one per finished day of play).

What is in the repo:

| File | Role |
|---|---|
| `build.sh` | Copies `index.html`, `style.css`, `_headers`, `js/` into `dist/practice-table` (plain bash). `deploy.sh` uses it too. |
| `wrangler.jsonc` | Cloudflare config: Worker name `practice-table`, assets = `dist/practice-table`, KV binding `DAYLOGS`, runs `bash build.sh`. |
| `worker/index.js` | Worker entry: sends `/api/log` to the log handler; everything else is the static site. |
| `functions/api/log.js` | The day-log endpoint (stores each log in KV). Also works as a Pages Function. |
| `_headers` | `Cache-Control: max-age=0, must-revalidate` on everything, so players get new JS right after a deploy. |
| `sim/cf_logs.py` | Downloads the stored logs into `logs/`. |

## 1. Create the site (one time, about 5 minutes)

1. Go to <https://dash.cloudflare.com/sign-up>, sign up (free plan) and verify your email.
2. In the left sidebar open **Workers & Pages** (under "Compute"). If asked, pick your `workers.dev`
   subdomain (e.g. `armaan`); the site URL will be `https://practice-table.<subdomain>.workers.dev`.
3. Click **Create application**.
4. Choose **Import a repository** / **Continue with GitHub**. Authorise the **Cloudflare Workers and Pages** GitHub
   app; giving it access to only the `poker-app` repository is enough.
5. Pick **ArmaanMalhotra/poker-app** and click **Next** / **Begin setup**.
6. Fill in the project settings:
   - **Project name**: `practice-table`  (must match `"name"` in `wrangler.jsonc`, or the build fails)
   - **Build command**: `bash build.sh`
   - **Deploy command**: `npx wrangler deploy` (the default, leave it)
   - **Non-production branch deploy command / Preview command**: leave the default
   - **Root directory** (under Advanced settings): leave empty (`/`)
   - **Git branch / Production branch**: `main`
   - Leave API token and variables empty.
7. Click **Create and deploy** / **Save and Deploy**. The build log should show `Built dist/practice-table`,
   then `Uploaded ... assets`, and a line like `Provisioning DAYLOGS (KV Namespace)... ✨ DAYLOGS provisioned`.
   That last step creates the log storage automatically (no manual KV setup needed) and keeps it on every later deploy.
8. Open `https://practice-table.<subdomain>.workers.dev`: the game should load.
   Check the log endpoint: `https://practice-table.<subdomain>.workers.dev/api/log` should show
   `{"ok":true,"storage":true}`.

If it shows `"storage":false` (the KV namespace was not created), do it by hand:
**Storage & databases → Workers KV → Create instance**, name `practice-table-daylogs`, copy its **ID**, and put it in
`wrangler.jsonc` as `{ "binding": "DAYLOGS", "id": "<that id>" }` (edit on github.com or ask Claude), then push.
Do not add the binding only in the dashboard: each Git deploy resets bindings to what `wrangler.jsonc` says.

After this, every `git push` to `main` deploys automatically (Workers & Pages → practice-table → **Deployments**
shows each build). `./deploy.sh` is now only for the old Netlify site.

## 2. Optional: custom domain

Workers & Pages → **practice-table** → **Settings** → **Domains & Routes** → **Add** → **Custom domain** → type the
domain (it must be a domain whose DNS is on this Cloudflare account; add it first under **Add a domain** on the
account home if needed) → **Add domain**. HTTPS is automatic.

## 3. Downloading the anonymous day logs

One-time: create `~/.cloudflare-practice-table` (in your home folder, never in the repo) with:

```
CF_ACCOUNT_ID=...
CF_API_TOKEN=...
CF_KV_NAMESPACE_ID=...
```

- **CF_ACCOUNT_ID**: Workers & Pages overview page, right-hand column **Account details → Account ID**
  (or account home → the `...` next to the account name → **Copy account ID**).
- **CF_KV_NAMESPACE_ID**: **Storage & databases → Workers KV**; the namespace created by the first deploy
  (named like `practice-table-daylogs`) → copy its **ID**. Optional: if left out, the script uses the one
  namespace whose name contains `daylogs`.
- **CF_API_TOKEN**: top-right person icon → **Profile** → **API Tokens** → **Create Token** → **Create Custom Token**
  → **Get started**. Name `practice-table logs`; Permissions: **Account** / **Workers KV Storage** / **Read**
  (choose **Edit** instead if you want `--delete`); Account Resources: Include / your account →
  **Continue to summary** → **Create Token**. Copy it once (it is shown only once).

Then `chmod 600 ~/.cloudflare-practice-table` and run:

```
python3 sim/cf_logs.py            # saves new logs to logs/public-<date>_<time>-<rand>.json
python3 sim/cf_logs.py --delete   # same, and removes each downloaded log from Cloudflare
```

`sim/collect_logs.py` still downloads anything left on Netlify (same file names, so nothing is duplicated).

## How the game picks the log endpoint

`js/ui.js` `shareDayLog`: on `*.netlify.app` it posts to `/.netlify/functions/log` (old site keeps working);
everywhere else (workers.dev, pages.dev, a custom domain) to `/api/log`. Nothing is sent from `localhost`/`file://`.

## Alternative: Cloudflare Pages instead of Workers

Also supported by the same repo, if you prefer Pages (URL `https://<project>.pages.dev`):
Workers & Pages → **Create application** → link at the bottom **Looking to deploy Pages? Get started** →
**Import an existing Git repository** → GitHub → `poker-app` → **Begin setup** →
Framework preset **None**, Build command `bash build.sh`, Build output directory `dist/practice-table`,
Root directory empty → **Save and Deploy**. (The build log says it is skipping `wrangler.jsonc` because it has no
`pages_build_output_dir`; that is expected.) Pages picks up `functions/api/log.js` from the repo root automatically.
Then **Storage & databases → Workers KV → Create instance** `practice-table-daylogs`; in the Pages project
**Settings → Bindings → Add → KV namespace**, Variable name `DAYLOGS`, namespace `practice-table-daylogs`, **Save**;
then **Deployments → ... → Retry deployment** (bindings apply to new deployments only).
