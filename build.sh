#!/bin/bash
# Build dist/practice-table: exactly the files the website needs (index.html, style.css, _headers, js/).
# No node needed. Used by deploy.sh (Netlify) and by Cloudflare's Git build (wrangler.jsonc "build.command",
# or the Pages "Build command" field). Server code is NOT copied: Cloudflare finds it via wrangler.jsonc
# (worker/index.js) or, for Pages, in ./functions next to this file.
set -e
cd "$(dirname "$0")"
rm -rf dist && mkdir -p dist/practice-table
cp -R index.html style.css _headers js dist/practice-table/
find dist -name .DS_Store -delete
echo "Built dist/practice-table ($(du -sh dist/practice-table | cut -f1))"
