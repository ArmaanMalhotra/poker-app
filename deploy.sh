#!/bin/bash
# Build dist/practice-table (the files the website needs) and, if Netlify credentials are set up, publish it.
# Credentials live in ~/.netlify-practice-table (never in this folder):
#   NETLIFY_TOKEN=...   (Netlify: User settings > Applications > Personal access tokens)
#   NETLIFY_SITE_ID=... (Netlify: Site configuration > Site details > Site ID)
set -e
cd "$(dirname "$0")"
rm -rf dist && mkdir -p dist/practice-table
cp -R index.html style.css js dist/practice-table/
find dist -name .DS_Store -delete
(cd dist/practice-table && zip -qr ../practice-table.zip .)
echo "Built dist/practice-table ($(du -sh dist/practice-table | cut -f1)) and dist/practice-table.zip"
CFG="$HOME/.netlify-practice-table"
if [ -f "$CFG" ]; then
  python3 sim/netlify_deploy.py
else
  echo "No Netlify credentials ($CFG) - upload dist/practice-table manually."
fi
