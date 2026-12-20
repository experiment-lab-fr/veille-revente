// Échelles de prix et concurrence, à partir des prix DEMANDÉS de toutes les annonces observées
// (pas seulement celles vérifiées) : disponible dès le premier jour de collecte.
//  - quantiles 10 / 25 / 50 / 75 / 90 % du prix ;
//  - « prix cassés » : part des annonces à moins de la moitié du prix médian. Une part élevée
//    signale une concurrence forte (des vendeurs qui bradent pour partir).

import { PREFIXE_CATEGORIE } from './verification.js';
import { classer } from './decouverte.js';

export function quantile(tries, q) {
  if (!tries.length) return null;
  const pos = (tries.length - 1) * q;
  const bas = Math.floor(pos);
  const haut = Math.ceil(pos);
  return tries[bas] + (tries[haut] - tries[bas]) * (pos - bas);
}

const arrondi = (v) => (v == null ? null : Math.round(v * 10) / 10);

export function echelle(prix) {
  const t = prix.filter((p) => p != null && p > 0).sort((a, b) => a - b);
  if (!t.length) return null;
  const q = [0.1, 0.25, 0.5, 0.75, 0.9].map((x) => arrondi(quantile(t, x)));
  const casses = t.filter((p) => p < q[2] / 2).length;
  return { n: t.length, q, casses: casses / t.length };
}

function grouper(annonces, cle, min) {
  const groupes = new Map();
  for (const a of annonces) {
    const k = cle(a);
    if (!k) continue;
    if (!groupes.has(k)) groupes.set(k, []);
    groupes.get(k).push(a);
  }
  const res = [];
  for (const [k, ls] of groupes) {
    if (ls.length < min) continue;
    const e = echelle(ls.map((a) => a.prix_eur));
    if (!e) continue;
    const cats = new Map();
    for (const a of ls) if (a.categorie) cats.set(a.categorie, (cats.get(a.categorie) ?? 0) + 1);
    res.push({ cle: k, cat: [...cats].sort((x, y) => y[1] - x[1])[0]?.[0] ?? '', ...e });
  }
  return res.sort((a, b) => b.n - a.n);
}

// Exemples de produits vus par catégorie (pour les réglages : « qu'y a-t-il dans cette catégorie ? »).
// Un titre par sous-catégorie d'abord (variété), puis les plus mis en favoris.
export function exemplesParCategorie(db, index = null, { titres = 10, sous = 8 } = {}) {
  const res = {};
  const groupes = new Map();
  for (const a of db.prepare('SELECT requete, marque, titre, prix_eur, favoris, categorie_id FROM annonces WHERE requete LIKE ? AND titre IS NOT NULL').all(`${PREFIXE_CATEGORIE}%`)) {
    const c = classer(a, index);
    if (!c.categorie) continue;
    if (!groupes.has(c.categorie)) groupes.set(c.categorie, []);
    groupes.get(c.categorie).push({ ...a, sc: (c.sousCategorie ?? '').split(' › ').slice(2).join(' › ') });
  }
  for (const [cat, ls] of groupes) {
    const parSous = new Map();
    for (const a of ls.sort((x, y) => (y.favoris ?? 0) - (x.favoris ?? 0))) {
      if (!parSous.has(a.sc)) parSous.set(a.sc, []);
      parSous.get(a.sc).push(a);
    }
    const choisis = [];
    for (const [, as] of [...parSous].sort((x, y) => y[1].length - x[1].length)) if (choisis.length < titres) choisis.push(as[0]);
    for (const a of ls) if (choisis.length < titres && !choisis.includes(a)) choisis.push(a);
    res[cat] = {
      n: ls.length,
      sc: [...parSous].filter(([k]) => k).sort((x, y) => y[1].length - x[1].length).slice(0, sous).map(([k]) => k),
      t: choisis.map((a) => [a.titre.slice(0, 70), a.prix_eur ?? null]),
    };
  }
  return res;
}

export function calculerEchellesPrix(db, index = null, { minCategorie = 30, minMarque = 30, max = 40 } = {}) {
  const annonces = db.prepare('SELECT requete, marque, prix_eur, categorie_id FROM annonces WHERE requete LIKE ? AND prix_eur IS NOT NULL')
    .all(`${PREFIXE_CATEGORIE}%`)
    .map((a) => ({ ...a, ...classer(a, index) }));
  return {
    categories: grouper(annonces, (a) => a.categorie, minCategorie).slice(0, max),
    marques: grouper(annonces, (a) => a.marque?.trim(), minMarque).slice(0, max),
  };
}
