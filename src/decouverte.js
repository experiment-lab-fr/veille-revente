// Mode découverte : parmi les annonces vérifiées quelques jours après leur mise en ligne
// (échantillon de tout Vinted + catégories en rotation), qu'est-ce qui s'est vendu ?
// Agrégé par univers, catégorie, sous-catégorie, marque, mot-clé et tranche de prix.

import { mediane } from './indicateurs.js';
import { quantile } from './prix.js';
import { PREFIXE_CATEGORIE } from './verification.js';

const MOTS_VIDES = new Set(`
the and for with from size taille talla größe grosse gr taglia rozmiar lot set pack
les des une pour avec sans sur dans par aux est pas très tres bon état etat neuf neuve neufs
der die das und mit für fur ein eine von zum sehr gut neu
della con per una molto nuovo nuova usato
los las con para muy nuevo nueva
dla jak bardzo nowe
`.trim().split(/\s+/));

export const TRANCHES_PRIX = [[0, 5], [5, 10], [10, 20], [20, 35], [35, 50], [50, 100], [100, 200], [200, Infinity]];

/** Borne basse de Wilson (95 %) : taux « au moins égal à », prudent pour les petits effectifs. */
const moyenne = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

export function wilsonBas(succes, n, z = 1.96) {
  if (n === 0) return 0;
  const p = succes / n;
  const z2 = z * z;
  return (p + z2 / (2 * n) - z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
}

export function motsCles(titre, marque) {
  const exclus = new Set((marque ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  const mots = (titre ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u)
    .filter((m) => m.length >= 3 && !/^\d+$/.test(m) && !MOTS_VIDES.has(m) && !exclus.has(m));
  return [...new Set(mots)];
}

/** Annonce vérifiée → 1 vendue (ou réservée), 0 encore en ligne, null retirée (ignorée). */
export function issue(a) {
  if (a.motif === 'vendue' || a.motif === 'reservee') return 1;
  if (a.motif === 'retiree') return null;
  return 0;
}

export function tranchePrix(prix) {
  if (prix == null) return null;
  const t = TRANCHES_PRIX.find(([min, max]) => prix >= min && prix < max);
  return t[1] === Infinity ? `${t[0]} € et plus` : `${t[0]} à ${t[1]} €`;
}

/** Catégorie d'une annonce : précise si la vérification l'a donnée, sinon celle du relevé. */
export function classer(a, index) {
  const info = a.categorie_id != null ? index?.get(Number(a.categorie_id)) : null;
  if (info) {
    return { univers: info.racine, categorie: info.niveau2, sousCategorie: info.chemin.join(' › ') };
  }
  const nom = a.requete.slice(PREFIXE_CATEGORIE.length);
  const parties = nom.split(' › ');
  if (parties.length >= 2) return { univers: parties[0], categorie: nom, sousCategorie: null };
  return { univers: null, categorie: null, sousCategorie: null };
}

// Série par jour de mise en ligne : [date, annonces, vendues], sur les derniers jours.
export function parJour(lignes, jours = 21) {
  const m = new Map();
  for (const l of lignes) {
    const d = String(l.premiere_vue ?? '').slice(0, 10);
    if (!d) continue;
    const e = m.get(d) ?? [d, 0, 0];
    e[1]++; if (l.vendu === 1) e[2]++;
    m.set(d, e);
  }
  return [...m.values()].sort((a, b) => a[0].localeCompare(b[0])).slice(-jours);
}

// Vente selon le prix demandé : 4 tranches (quartiles des prix du groupe) ; pour chacune
// [min, max, annonces, vendues au jalon affiché, délais par jalon]. Répond à « ça se vend à 15 € ? ».
export function parTranchePrix(ls) {
  const prix = ls.map((l) => l.prix_eur).filter((p) => p != null).sort((a, b) => a - b);
  if (prix.length < 8) return [];
  const bornes = [...new Set([0.25, 0.5, 0.75].map((q) => Math.round(quantile(prix, q))))];
  const tranches = [];
  let bas = 0;
  for (const b of [...bornes, Infinity]) {
    const e = ls.filter((l) => l.prix_eur != null && l.prix_eur >= bas && l.prix_eur < b);
    if (e.length) tranches.push([bas, b === Infinity ? null : b, e.length, e.filter((l) => l.vendu === 1).length, delais(e)]);
    bas = b;
  }
  return tranches;
}

// Délai de vente : pour chaque jalon J, [J, annonces connues à J, vendues au plus tard à J].
export function delais(ls) {
  const js = Object.keys(ls[0]?.issues ?? {}).map(Number).sort((a, b) => a - b);
  return js.map((J) => {
    const e = ls.filter((l) => l.issues[J] != null);
    return [J, e.length, e.filter((l) => l.issues[J] === 1).length];
  });
}

// Détail de ce qui se vend dans un groupe : sous-catégories Vinted (produits similaires) et exemples vendus.
export function detailVentes(ls, cle = '') {
  const sous = new Map();
  for (const l of ls) {
    const nom = (l.sousCategorie ?? '').split(' › ').slice(2).join(' › ');
    if (!nom) continue;
    const e = sous.get(nom) ?? [nom, 0, 0];
    e[1]++; if (l.vendu === 1) e[2]++;
    sous.set(nom, e);
  }
  const ventes = ls.filter((l) => l.vendu === 1 && l.titre)
    .sort((a, b) => (b.favorisJ1 ?? 0) - (a.favorisJ1 ?? 0))
    .slice(0, 100).map((l) => [l.titre.slice(0, 80), l.prix_eur ?? null, l.marque?.trim() || null]);
  // tout est envoyé : le tableau de bord affiche ces listes dans des encadrés à défilement
  return { sc: [...sous.values()].sort((a, b) => b[2] - a[2] || b[1] - a[1]), vt: ventes };
}

function agreger(lignes, cle, { min, tri = 'taux' }) {
  const groupes = new Map();
  for (const l of lignes) {
    for (const k of [].concat(cle(l))) {
      if (!k) continue;
      if (!groupes.has(k)) groupes.set(k, []);
      groupes.get(k).push(l);
    }
  }
  const res = [];
  for (const [k, ls] of groupes) {
    if (ls.length < min) continue;
    const vendues = ls.filter((l) => l.vendu === 1);
    const categories = new Map();
    for (const l of ls) if (l.categorie) categories.set(l.categorie, (categories.get(l.categorie) ?? 0) + 1);
    res.push({
      cle: k,
      n: ls.length,
      vendues: vendues.length,
      taux: vendues.length / ls.length,
      tauxBas: wilsonBas(vendues.length, ls.length),
      prixVendues: mediane(vendues.map((l) => l.prix_eur)),
      // revente prudente : prix des 25 % de ventes les moins chères (on vend en bas de fourchette face à la concurrence)
      prixVenduesBas: quantile(vendues.map((l) => l.prix_eur).filter((p) => p != null).sort((a, b) => a - b), 0.25),
      prixInvendues: mediane(ls.filter((l) => l.vendu === 0).map((l) => l.prix_eur)),
      favoris: mediane(ls.map((l) => l.favoris)),
      // favoris moyens mesurés à la première vérification : même âge pour toutes les annonces
      favorisMoyens: moyenne(ls.map((l) => l.favorisJ1).filter((f) => f != null)),
      categorie: [...categories.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '',
      parJour: parJour(ls),
      detail: detailVentes(ls, k),
      delais: delais(ls),
      parPrix: parTranchePrix(ls),
    });
  }
  if (tri === 'taux') return res.sort((a, b) => b.tauxBas - a.tauxBas || b.n - a.n);
  return res;
}

/**
 * Issue d'une annonce au jalon J d'après l'historique de ses vérifications :
 * 1 vendue (ou réservée) au plus tard à J, 0 encore en ligne à J, null retirée, undefined inconnue.
 */
export function issueAuJalon(verifs, J, premier = 1) {
  // au-delà du 1er jalon, seules les annonces du panel comptent (revues à chaque jalon) :
  // des vérifications ponctuelles hors panel ne sont jamais revues et fausseraient J+3
  const utiles = J > premier ? verifs.filter((v) => v.panel !== 0) : verifs;
  const avant = utiles.filter((v) => v.jalon != null && v.jalon <= J);
  if (avant.some((v) => v.resultat === 'vendue' || v.resultat === 'reservee')) return 1;
  if (avant.some((v) => v.resultat === 'retiree')) return null;
  if (avant.some((v) => v.jalon === J && v.resultat === 'active')) return 0;
  return undefined;
}

/**
 * Jalon affiché : le plus tardif (J+3) dès qu'il a assez d'annonces, sinon le plus tardif
 * qui a des résultats (J+1 les premiers jours, marqué provisoire).
 */
function choisirJalon(jalons, effectifs, seuil) {
  const desc = [...jalons].sort((a, b) => b - a);
  return desc.find((j) => effectifs.get(j) >= seuil) ?? desc.find((j) => effectifs.get(j) > 0) ?? Math.min(...jalons);
}

export function calculerDecouverte(db, config, index = null) {
  const D = config.decouverte ?? {};
  const jalons = D.jalons_jours ?? [3];
  // jalons du chiffre principal (% vendues) ; les suivants (J+7) ne servent qu'au délai de vente
  const principaux = jalons.filter((j) => j <= (D.jalon_principal_max ?? Infinity));
  const jalonFinal = Math.max(...principaux);
  const brutes = db.prepare('SELECT * FROM annonces WHERE requete LIKE ? AND derniere_verif IS NOT NULL')
    .all(`${PREFIXE_CATEGORIE}%`);
  const historique = new Map();
  for (const v of db.prepare('SELECT pays, requete, id, jalon, resultat, favoris, panel FROM verifications WHERE requete LIKE ?').all(`${PREFIXE_CATEGORIE}%`)) {
    const k = `${v.pays}|${v.requete}|${v.id}`;
    if (!historique.has(k)) historique.set(k, []);
    historique.get(k).push(v);
  }
  // une annonce ne compte pour le jalon J qu'une fois J atteint (sinon les vendues tôt
  // seraient comptées avant que les autres aient été revues)
  const derniere = db.prepare('SELECT MAX(date) AS d FROM verifications').get().d;
  const limite = derniere ? Date.parse(derniere) : Infinity;
  // annonces vérifiées avant l'historique : leur seule vérification compte pour le dernier jalon
  const issueDe = (a, J) => {
    const h = historique.get(`${a.pays}|${a.requete}|${a.id}`);
    if (h) return Date.parse(a.premiere_vue) + J * 86_400_000 <= limite ? issueAuJalon(h, J, premierJalon) : undefined;
    return J === jalonFinal ? issue(a) : undefined;
  };
  const premierJalon = Math.min(...jalons);
  const favorisJ1 = (a) => historique.get(`${a.pays}|${a.requete}|${a.id}`)?.find((v) => v.jalon === premierJalon)?.favoris ?? null;
  const effectifs = new Map(jalons.map((J) => [J, brutes.filter((a) => issueDe(a, J) != null).length]));
  const jalon = choisirJalon(principaux, effectifs, D.min_resultats ?? 300);
  const lignes = brutes
    .map((a) => ({ ...a, vendu: issueDe(a, jalon), issues: Object.fromEntries(jalons.map((J) => [J, issueDe(a, J)])), favorisJ1: favorisJ1(a), ...classer(a, index) }))
    .filter((a) => a.vendu != null);

  const total = lignes.length;
  const vendues = lignes.filter((l) => l.vendu === 1).length;
  const attente = db.prepare('SELECT COUNT(*) AS n, MIN(premiere_vue) AS debut FROM annonces WHERE requete LIKE ?')
    .get(`${PREFIXE_CATEGORIE}%`);
  const ordreTranches = TRANCHES_PRIX.map(([min, max]) => tranchePrix(min));

  return {
    jalon,
    jalonFinal,
    provisoire: jalon < jalonFinal,
    total,
    retirees: brutes.filter((a) => issueDe(a, jalon) === null).length,
    tauxGlobal: total ? vendues / total : null,
    parJour: parJour(lignes),
    delais: delais(lignes),
    observees: attente.n,
    debut: attente.debut,
    univers: agreger(lignes, (l) => l.univers, { min: 1 }),
    categories: agreger(lignes, (l) => l.categorie, { min: D.min_categorie ?? 3 }).slice(0, 40),
    sousCategories: agreger(lignes, (l) => l.sousCategorie, { min: D.min_sous_categorie ?? 5 }).slice(0, 40),
    marques: agreger(lignes, (l) => l.marque?.trim(), { min: D.min_marque ?? 5 }).slice(0, 40),
    mots: agreger(lignes, (l) => motsCles(l.titre, l.marque), { min: D.min_mot ?? 8 }).slice(0, 40),
    prix: agreger(lignes, (l) => tranchePrix(l.prix_eur), { min: 1, tri: 'aucun' })
      .sort((a, b) => ordreTranches.indexOf(a.cle) - ordreTranches.indexOf(b.cle)),
  };
}
