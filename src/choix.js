// Choix des catégories fait sur le tableau de bord (enregistré par le relais Cloudflare,
// récupéré par la collecte dans data/choix-categories.json).
// Moins de catégories = plus d'annonces vérifiées par catégorie = chiffres plus fiables.

import { readFileSync, existsSync } from 'node:fs';
import { categoriesNiveau2 } from './categories.js';

export function lireChoix(chemin) {
  if (!existsSync(chemin)) return null;
  try {
    const c = JSON.parse(readFileSync(chemin, 'utf8'));
    return Array.isArray(c?.categories) ? c : null;
  } catch {
    return null;
  }
}

/**
 * Applique le choix à la configuration de la découverte :
 *  - seules les catégories choisies sont relevées, toutes chaque jour ;
 *  - les pages par catégorie augmentent quand il y en a peu (même budget de requêtes) ;
 *  - l'échantillon « tout Vinted » est réduit : il ne sert plus qu'à donner la moyenne.
 * Sans choix (ou choix vide), la configuration est rendue telle quelle : tout Vinted en rotation.
 */
export function appliquerChoix(config, arbre, choix) {
  const ids = new Set((choix?.categories ?? []).map(Number));
  if (!ids.size || !config.decouverte) return config;
  const categories = categoriesNiveau2(arbre).filter((c) => ids.has(c.id));
  if (!categories.length) return config;
  const D = config.decouverte;
  const pagesDuJour = (D.rotation_par_jour ?? 16) * (D.pages ?? 1);
  return {
    ...config,
    decouverte: {
      ...D,
      categories,
      rotation_par_jour: categories.length,
      pages: Math.max(1, Math.min(3, Math.floor(pagesDuJour / categories.length))),
      pages_global: Math.min(D.pages_global ?? 0, 1),
      part_global: Math.min(D.part_global ?? 0.5, 0.2),
    },
  };
}
