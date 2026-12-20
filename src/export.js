// Export des résultats au format du tableau de bord (tableau-de-bord/donnees.json).

import { calculerDecouverte } from './decouverte.js';
import { dernieresTendancesGoogle } from './sources/google.js';
import { categoriesNiveau2 } from './categories.js';
import { analyserMesVentes } from './mesventes.js';
import { calculerSaisons } from './sources/saisons.js';
import { calculerEchellesPrix, exemplesParCategorie } from './prix.js';

const ligne = (l, avecCategorie = false) => {
  const r = { cle: l.cle, n: l.n, v: l.vendues, pv: arrondi(l.prixVendues), pb: arrondi(l.prixVenduesBas), pi: arrondi(l.prixInvendues), f: arrondi(l.favorisMoyens), s: l.parJour, d: l.detail, dl: l.delais, tp: l.parPrix };
  if (avecCategorie) r.cat = l.categorie || '';
  return r;
};
const arrondi = (v) => (v == null ? null : Math.round(v * 10) / 10);

// Remise moyenne entre prix affiché et prix vendu (les acheteurs font des offres) : mesurée sur les ventes réelles
// de l'ami si on en a au moins 20, sinon valeur de config (remise_offres, 6 % par défaut).
export function remiseOffres(moi, defaut = 0.06) {
  const v = (moi?.ventes ?? []).filter((x) => x.prixAffiche > 0 && x.prixVendu > 0 && !/annul/i.test(x.statut ?? ''));
  if (v.length < 20) return defaut;
  const r = v.reduce((s, x) => s + (1 - x.prixVendu / x.prixAffiche), 0) / v.length;
  return Math.max(0, Math.round(r * 1000) / 1000);
}

export function exporterTableauDeBord(db, config, { index = null, maintenant = new Date(), arbre = null, choix = null, moi = null } = {}) {
    // minimums de config : en dessous, un taux repose sur trop peu d'annonces pour classer une ligne
  const cfg = config;
  const dec = calculerDecouverte(db, cfg, index);
  const jour = [maintenant.getFullYear(), maintenant.getMonth() + 1, maintenant.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  const donnees = {
    exemple: false,
    maj: jour,
    jalon: dec.jalon,
    jalonFinal: dec.jalonFinal,
    provisoire: dec.provisoire,
    coefAchat: config.coef_achat_max ?? 0.5,
    remise: remiseOffres(moi, config.remise_offres ?? 0.06),
    enObservation: dec.observees,
    debut: dec.debut,
    serie: dec.parJour,
    delais: dec.delais,
    univers: dec.univers.map((l) => ligne(l)),
    prix: dec.prix.map((l) => ({ cle: l.cle, n: l.n, v: l.vendues })),
    categories: dec.categories.map((l) => ligne(l)),
    marques: dec.marques.map((l) => ligne(l, true)),
    mots: dec.mots.map((l) => ligne(l, true)),
    saisons: calculerSaisons(db, config.saisons?.termes ?? [], maintenant),
    google: dernieresTendancesGoogle(db).items.map((i) => i.terme),
    // prix demandés et concurrence (toutes les annonces observées)
    echellesPrix: calculerEchellesPrix(db, index),
    // pour le choix des catégories sur le tableau de bord
    categoriesDisponibles: categoriesNiveau2(arbre).map((c) => ({ id: c.id, nom: c.nom })),
    exemplesCategories: exemplesParCategorie(db, index),
    choix: (choix?.categories ?? []).map(Number),
  };
  // « Mes ventes » : suivi personnel d'un revendeur comparé au marché (absent si aucun fichier importé)
  if (moi) donnees.moi = analyserMesVentes(moi, donnees);
  return donnees;
}
