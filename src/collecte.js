import { normaliserAnnonce } from './parse.js';
import { appliquerReleve } from './suivi.js';
import { choisirAVerifier, appliquerVerification, JALONS_JOURS, PREFIXE_CATEGORIE, estCategorie } from './verification.js';
import { RefusError, BudgetError } from './vinted.js';
import { categoriesNiveau2, rotationDuJour } from './categories.js';

export const REQUETE_GLOBALE = `${PREFIXE_CATEGORIE}Tout Vinted`;

export function requetesDuJour(db, jour = new Date().toISOString().slice(0, 10)) {
  const r = db.prepare('SELECT COALESCE(SUM(requetes_http), 0) AS n FROM runs WHERE substr(debut, 1, 10) = ?').get(jour);
  return Number(r.n);
}

/** Jour du dernier refus de Vinted (statut arret_refus) et nombre de requêtes faites ce jour-là. */
export function dernierRefus(db, apres = '') {
  const r = db.prepare("SELECT substr(debut, 1, 10) AS jour FROM runs WHERE statut = 'arret_refus' AND substr(debut, 1, 10) > ? ORDER BY debut DESC LIMIT 1").get(apres);
  return r ? { jour: r.jour, requetes: requetesDuJour(db, r.jour) } : null;
}

export function filtrerRecherches(recherches, filtre) {
  if (!filtre) return recherches;
  const f = filtre.toLowerCase();
  return recherches.filter((r) => r.nom.toLowerCase() === f || r.recherche.toLowerCase() === f);
}

const estArret = (e) => e instanceof RefusError || e instanceof BudgetError;

/**
 * Collecte du jour :
 *  1. découverte : pages « plus récentes » de grandes catégories (sans mot-clé) ;
 *  2. recherches suivies (marque + modèle), dans chaque pays actif ;
 *  3. vérifications : ouverture d'annonces suivies pour savoir si elles sont vendues,
 *     d'abord celles des catégories (découverte), puis celles des recherches.
 * Arrêt net au premier refus, au budget atteint ou après `erreurs_max` erreurs.
 */
export async function collecter({
  db, config, client, journal = () => {}, pays: filtrePays, recherche: filtreRecherche, pages,
  verifications, decouverte: avecDecouverte = true, avecRecherches = true, avecReleves = true, maintenant = () => new Date(),
  arbre = null, surArbre = () => {},
}) {
  const L = config.limites;
  const D = config.decouverte;
  const nbPages = pages ?? L.pages_par_recherche ?? 1;
  const listePays = config.pays.filter((p) => (filtrePays ? filtrePays.includes(p.code) : p.actif));
  const domaines = new Map(config.pays.map((p) => [p.code, p.domaine]));
  const recherches = avecRecherches ? filtrerRecherches(config.recherches ?? [], filtreRecherche) : [];
  const decouverteActive = avecDecouverte && D && !filtreRecherche;
  // catégories de la découverte : liste fixe si fournie, sinon tout l'arbre Vinted en rotation
  const toutesCategories = (D?.categories ?? []).length ? D.categories : categoriesNiveau2(arbre);
  // catégories prioritaires (ex. chaussures) : relevées chaque jour, avec plus de pages et une part des vérifications
  const prio = D?.prioritaires?.motif ? D.prioritaires : null;
  const estPrio = (nom) => !!prio && String(nom).split(' › ').slice(1).join(' › ').toLowerCase().includes(prio.motif.toLowerCase());
  const prioritaires = toutesCategories.filter((c) => estPrio(c.nom));
  const autres = toutesCategories.filter((c) => !estPrio(c.nom));
  const categoriesDuJour = decouverteActive
    ? [...prioritaires.map((c) => ({ ...c, pages: prio.pages ?? D.pages ?? 1 })), ...rotationDuJour(autres, D.rotation_par_jour ?? autres.length, maintenant())]
    : [];

  const runId = Number(db.prepare("INSERT INTO runs (debut, source, statut) VALUES (?, 'collecte', 'en_cours')")
    .run(maintenant().toISOString()).lastInsertRowid);

  let statut = 'ok';
  let message = '';
  let erreurs = 0;
  let releves = 0;
  let verifiees = 0;

  const compterErreur = (e) => {
    erreurs++;
    journal(`ERREUR : ${e.message}`);
    if (erreurs >= L.erreurs_max) throw new Error(`Arrêt après ${erreurs} erreurs`);
  };

  // Lit les pages d'une recherche (ou d'une catégorie) et enregistre le relevé.
  let arbreRafraichi = false;
  const relever = async ({ pays, domaine, requete, texte, params, pagesMax }) => {
    const annonces = [];
    const vus = new Set();
    let total = null;
    let nbPagesCatalogue = null;
    let arret = null;
    for (let page = 1; page <= pagesMax; page++) {
      try {
        const cat = await client.rechercher(domaine, texte, { page, params, avecArbre: !arbreRafraichi });
        if (cat.arbre) {
          arbreRafraichi = true;
          surArbre(cat.arbre);
        }
        total ??= cat.total;
        nbPagesCatalogue ??= cat.pages;
        for (const it of cat.items) {
          const a = normaliserAnnonce(it, config.taux_change_eur);
          if (a && !vus.has(a.id)) {
            vus.add(a.id);
            annonces.push(a);
          }
        }
        if (cat.pages != null && page >= cat.pages) break;
      } catch (e) {
        if (estArret(e)) arret = e;
        else compterErreur(e);
        break;
      }
    }
    if (annonces.length > 0) {
      const res = appliquerReleve(db, {
        runId, pays, requete, date: maintenant().toISOString(), annonces, total, pages: nbPagesCatalogue, source: 'collecte',
      });
      releves++;
      journal(`${pays} / ${requete} : ${annonces.length} annonces lues, ${res.nouvelles} nouvelles, ${res.disparues} disparues, ${total ?? '?'} au catalogue`);
    } else if (!arret) {
      journal(`${pays} / ${requete} : aucune annonce`);
    }
    if (arret) throw arret;
  };

  const verifier = async (liste, libelle) => {
    if (!liste.length) return;
    journal(`Vérification de ${liste.length} annonces (${libelle})`);
    const bilan = { active: 0, reservee: 0, vendue: 0, retiree: 0 };
    for (const a of liste) {
      try {
        const res = await client.verifierAnnonce(domaines.get(a.pays), a.url);
        appliquerVerification(db, a, res, maintenant().toISOString());
        bilan[res.resultat]++;
        verifiees++;
      } catch (e) {
        if (estArret(e)) throw e;
        compterErreur(e);
      }
    }
    journal(`Vérifications ${libelle} : ${bilan.vendue} vendues, ${bilan.reservee} réservées, ${bilan.active} en ligne, ${bilan.retiree} retirées`);
  };

  try {
    // 1. découverte : échantillon de tout Vinted, puis catégories du jour en rotation
    if (decouverteActive && avecReleves) {
      for (const code of D.pays ?? ['fr']) {
        if (filtrePays && !filtrePays.includes(code)) continue;
        if ((D.pages_global ?? 0) > 0) {
          await relever({ pays: code, domaine: domaines.get(code), requete: REQUETE_GLOBALE, texte: '', params: {}, pagesMax: D.pages_global });
        }
        for (const c of categoriesDuJour) {
          await relever({
            pays: code, domaine: domaines.get(code), requete: PREFIXE_CATEGORIE + c.nom, texte: '',
            params: { 'catalog[]': c.id, ...(c.params ?? {}) }, pagesMax: c.pages ?? D.pages ?? 1,
          });
        }
      }
    }

    // 2. recherches suivies
    for (const p of avecReleves ? listePays : []) {
      for (const r of recherches) {
        await relever({ pays: p.code, domaine: p.domaine, requete: r.nom, texte: r.recherche, params: r.params, pagesMax: nbPages });
      }
    }

    // 3. vérifications : découverte d'abord, puis recherches, dans la limite du budget
    const restant = () => client.budget - client.requetes;
    const dansPays = (a) => !filtrePays || filtrePays.includes(a.pays);
    if (decouverteActive) {
      // une part du budget pour l'échantillon global (représentatif de tout Vinted),
      // le reste réparti entre les catégories (pour couvrir jouets, maison, électronique…)
      // Panel : une annonce est tirée au premier jalon (J+1), puis revue aux jalons suivants (J+3)
      // tant qu'elle est en ligne. Les mêmes annonces donnent « vendue en 1 jour » et « en 3 jours ».
      const total = Math.min(verifications ?? D.verifications ?? 0, restant());
      const [premier, ...suivants] = D.jalons_jours ?? [3];
      const globale = (a) => a.requete === REQUETE_GLOBALE && dansPays(a);
      const categorie = (a) => estCategorie(a.requete) && a.requete !== REQUETE_GLOBALE && dansPays(a);
      const suivi = suivants.length ? choisirAVerifier(db, {
        maintenant: maintenant(), limite: Math.floor(total * (D.part_revues ?? suivants.length / (1 + suivants.length))), jalons: suivants, toutes: true,
        filtre: (a) => (globale(a) || categorie(a)) && a.nb_verifs > 0,
      }) : [];
      const reste = total - suivi.length; // revues J+3/J+7 : au plus 2/3 du budget ; ce qu'elles n'utilisent pas retourne aux nouvelles annonces (J+1)
      const prioCategorie = (a) => categorie(a) && estPrio(a.requete.slice(PREFIXE_CATEGORIE.length));
      const prioritairesAVerifier = prio ? choisirAVerifier(db, {
        maintenant: maintenant(), limite: Math.round(reste * (prio.part ?? 0.3)), jalons: [premier], toutes: true,
        filtre: (a) => prioCategorie(a) && !a.nb_verifs,
      }) : [];
      const reste2 = reste - prioritairesAVerifier.length;
      const globales = choisirAVerifier(db, {
        maintenant: maintenant(), limite: Math.round(reste2 * (D.part_global ?? 0.5)), jalons: [premier], toutes: true,
        filtre: (a) => globale(a) && !a.nb_verifs,
      });
      const parCategorie = choisirAVerifier(db, {
        maintenant: maintenant(), limite: reste2 - globales.length, jalons: [premier], toutes: true,
        filtre: (a) => categorie(a) && !prioCategorie(a) && !a.nb_verifs,
      });
      await verifier([...suivi, ...prioritairesAVerifier, ...globales, ...parCategorie], 'découverte');
    }
    const limite = avecRecherches ? Math.min(verifications ?? L.verifications_max_par_jour ?? 0, restant()) : 0;
    await verifier(choisirAVerifier(db, {
      maintenant: maintenant(), limite, jalons: L.jalons_verification_jours ?? JALONS_JOURS,
      filtre: (a) => !estCategorie(a.requete) && dansPays(a),
    }), 'recherches');
  } catch (e) {
    statut = e instanceof RefusError ? 'arret_refus' : e instanceof BudgetError ? 'arret_budget' : 'arret_erreurs';
    message = e.message;
    journal(`ARRÊT : ${e.message}`);
  }

  if (statut === 'ok' && erreurs > 0) {
    statut = 'partiel';
    message = `${erreurs} erreur(s), voir le journal`;
  }
  if (statut === 'ok' && releves === 0 && verifiees === 0) {
    statut = 'vide';
    message = 'Aucun relevé enregistré';
  }

  db.prepare('UPDATE runs SET fin = ?, requetes_http = ?, verifications = ?, statut = ?, message = ? WHERE id = ?')
    .run(maintenant().toISOString(), client.requetes, verifiees, statut, message, runId);

  return { runId, statut, message, releves, verifiees, requetes: client.requetes, erreurs };
}
