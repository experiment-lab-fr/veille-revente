#!/bin/sh
# Reconstitue toute la donnée (base de travail + archives) dans data/complete.db, pour l'analyser avec une IA ou du code.
# Nécessite gh connecté au compte propriétaire du dépôt privé des données.
set -e
cd "$(dirname "$0")"
DEPOT="${DEPOT:-https://github.com/experiment-lab-fr/veille-donnees.git}"
tmp=$(mktemp -d)
git init -q "$tmp/git"
g() { git -C "$tmp/git" -c credential.helper= -c "credential.helper=!gh auth git-credential" "$@"; }

g fetch -q --depth=1 "$DEPOT" main
mkdir -p data "$tmp/archives"
morceaux=$(g ls-tree --name-only FETCH_HEAD | grep '^veille\.db\.gz' || true)
if [ -n "$morceaux" ]; then
  for f in $morceaux; do g show "FETCH_HEAD:$f"; done | gunzip > data/complete.db
else
  g show FETCH_HEAD:veille.db > data/complete.db   # ancienne forme, non compressée
fi

for ref in $(g ls-remote --heads "$DEPOT" 'archives/*' | cut -f2); do
  g fetch -q --depth=1 "$DEPOT" "$ref"
  for f in $(g ls-tree --name-only FETCH_HEAD); do g show "FETCH_HEAD:$f" > "$tmp/archives/$f"; done
done

node --no-warnings cli.js restaurer "$tmp/archives" --base data/complete.db
rm -rf "$tmp"
