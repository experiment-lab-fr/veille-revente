// Arbre des catégories Vinted (2 500+ catégories). Il est présent dans chaque page de
// recherche ; on le garde dans data/categories.json et on le rafraîchit à chaque collecte.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';

export function chargerArbre(chemin) {
  if (!existsSync(chemin)) return null;
  try {
    return JSON.parse(readFileSync(chemin, 'utf8'));
  } catch {
    return null;
  }
}

export function enregistrerArbre(chemin, arbre) {
  if (Array.isArray(arbre) && arbre.length) writeFileSync(chemin, JSON.stringify(arbre));
}

/** id → { id, titre, chemin: [titres de la racine à la feuille], racine, niveau2 } */
export function indexerArbre(arbre) {
  const index = new Map();
  const parcourir = (noeud, chemin) => {
    const c = [...chemin, noeud.title];
    index.set(Number(noeud.id), {
      id: Number(noeud.id),
      titre: noeud.title,
      chemin: c,
      racine: c[0],
      niveau2: c.length >= 2 ? `${c[0]} › ${c[1]}` : c[0],
    });
    for (const enfant of noeud.catalogs ?? []) parcourir(enfant, c);
  };
  for (const n of arbre ?? []) parcourir(n, []);
  return index;
}

/** Les grandes catégories de 2e niveau (Femmes › Chaussures, Enfants › Jeux et jouets…). */
export function categoriesNiveau2(arbre) {
  const liste = [];
  for (const racine of arbre ?? []) {
    for (const c of racine.catalogs ?? []) liste.push({ id: Number(c.id), nom: `${racine.title} › ${c.title}` });
  }
  return liste;
}

/** Les `n` catégories du jour, en rotation : toutes sont couvertes en quelques jours. */
export function rotationDuJour(liste, n, date = new Date()) {
  if (!liste.length || n <= 0) return [];
  if (n >= liste.length) return liste;
  const jour = Math.floor(date.getTime() / 86_400_000);
  const debut = (jour * n) % liste.length;
  return Array.from({ length: n }, (_, i) => liste[(debut + i) % liste.length]);
}
