#!/bin/sh
# Publication manuelle du tableau de bord depuis ce PC (la collecte GitHub le fait aussi chaque jour).
# Lit les accès dans ACCES-PRIVE-CLES.txt (jamais envoyé sur GitHub).
set -e
cd "$(dirname "$0")"
f=ACCES-PRIVE-CLES.txt
export TABLEAU_MOT_DE_PASSE=$(grep -o 'basket-[a-z0-9-]*' "$f") CLOUDFLARE_API_TOKEN=$(grep -o 'cfut_[A-Za-z0-9]*' "$f") CLOUDFLARE_ACCOUNT_ID=$(grep -o '[0-9a-f]\{32\}' "$f" | head -1)
node --no-warnings cli.js chiffrer
mkdir -p cloudflare/public
cp tableau-de-bord/index.html tableau-de-bord/donnees.chiffre.json cloudflare/public/
cd cloudflare && npx --yes wrangler@3 pages deploy --project-name veille-revente --branch main --commit-dirty=true
