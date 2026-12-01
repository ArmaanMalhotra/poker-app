#!/bin/bash
# Build dist/practice-table (build.sh, the same build Cloudflare runs) and, if Netlify credentials are set up, publish it.
# Cloudflare deploys itself on every push to main (see HOSTING.md); this script only covers the old Netlify site.
# Credentials live in ~/.netlify-practice-table (never in this folder):
#   NETLIFY_TOKEN=...   (Netlify: User settings > Applications > Personal access tokens)
#   NETLIFY_SITE_ID=... (Netlify: Site configuration > Site details > Site ID)
set -e
cd "$(dirname "$0")"
bash build.sh
(cd dist/practice-table && zip -qr ../practice-table.zip .)
echo "Zipped dist/practice-table.zip"
CFG="$HOME/.netlify-practice-table"
if [ -f "$CFG" ]; then
  python3 sim/netlify_deploy.py
else
  echo "No Netlify credentials ($CFG) - upload dist/practice-table manually."
fi
