const JOUR = 86_400_000;

/**
 * Estimateur de Kaplan-Meier : probabilité qu'une annonce soit encore en ligne après t jours,
 * en tenant compte des annonces qu'on a perdues de vue sans savoir si elles sont parties.
 * obs : [{ duree (jours), evenement (true = disparue) }]
 */
export function kaplanMeier(obs) {
  const pts = obs.filter((o) => Number.isFinite(o.duree) && o.duree >= 0).sort((a, b) => a.duree - b.duree);
  const paliers = [];
  let aRisque = pts.length;
  let s = 1;
  let i = 0;
  while (i < pts.length) {
    const t = pts[i].duree;
    let d = 0;
    let c = 0;
    while (i < pts.length && pts[i].duree === t) {
      if (pts[i].evenement) d++;
      else c++;
      i++;
    }
    if (d > 0) {
      s *= 1 - d / aRisque;
      paliers.push({ t, s });
    }
    aRisque -= d + c;
  }
  const maxT = pts.length ? pts[pts.length - 1].duree : 0;
  return {
    n: pts.length,
    // null quand on n'a pas encore observé assez longtemps pour conclure
    survie(t) {
      if (!pts.length) return null;
      let v = 1;
      for (const p of paliers) {
        if (p.t <= t) v = p.s;
        else break;
      }
      if (t > maxT && v > 0) return null;
      return v;
    },
    mediane() {
      const p = paliers.find((x) => x.s <= 0.5);
      return p ? p.t : null;
    },
  };
}

export function mediane(valeurs) {
  const v = valeurs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

function moyenne(valeurs) {
  const v = valeurs.filter((x) => Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/**
 * Durée d'observation d'une annonce, en jours, et si elle est partie.
 * Une annonce retirée par son vendeur (vérifiée) n'est pas une vente : elle est traitée
 * comme perdue de vue à la dernière date où elle était en ligne.
 */
export function observation(a) {
  const debut = Date.parse(a.premiere_vue);
  if (a.statut === 'disparue') {
    // vérifiée : premiere_absence = dernière date connue en ligne ; fenêtre : derniere_vue
    const dernierActif = Date.parse(a.motif === 'vendue' || a.motif === 'retiree' ? a.premiere_absence : a.derniere_vue);
    if (a.motif === 'retiree') return { duree: (dernierActif - debut) / JOUR, evenement: false };
    // disparue entre la dernière date en ligne et la date constatée : on prend le milieu
    const fin = (dernierActif + Date.parse(a.disparue_le)) / 2;
    return { duree: (fin - debut) / JOUR, evenement: true };
  }
  const connue = Math.max(Date.parse(a.derniere_vue), a.derniere_verif ? Date.parse(a.derniere_verif) : 0);
  return { duree: (connue - debut) / JOUR, evenement: false };
}

const partie = (a) => a.statut === 'disparue' && a.motif !== 'retiree';

export function scoreBrut({ rotation, favorisMoyens, concurrence }) {
  if (rotation == null) return null;
  return (rotation * 100 * (1 + Math.log1p(favorisMoyens ?? 0))) / Math.log10(10 + (concurrence ?? 0));
}

export function fiabilite(n) {
  if (n >= 100) return 'bonne';
  if (n >= 30) return 'moyenne';
  return 'faible';
}

/**
 * Calcule les indicateurs d'un ensemble d'annonces.
 * `annonces` : lignes de la table, chacune avec `cohorte` (true si apparue après le
 * premier relevé de son groupe, donc d'âge connu).
 */
export function indicateursGroupe(annonces, { concurrence, concurrencePlafonnee = false, joursSuivi, coefAchatMax = 0.5 }) {
  const cohorte = annonces.filter((a) => a.cohorte);
  const km = kaplanMeier(cohorte.map(observation));
  const s7 = km.survie(7);
  const s14 = km.survie(14);
  const taux7 = s7 == null ? null : 1 - s7;
  const taux14 = s14 == null ? null : 1 - s14;

  const parties = annonces.filter(partie);
  const actives = annonces.filter((a) => a.statut === 'active');
  const prixDisparues = mediane(parties.map((a) => a.prix_eur));
  const favorisMoyens = moyenne(actives.map((a) => a.favoris));
  const rotation = taux7 ?? taux14;
  const vendues = annonces.filter((a) => a.motif === 'vendue').length;
  const retirees = annonces.filter((a) => a.motif === 'retiree').length;

  return {
    suivies: cohorte.length,
    disparues: cohorte.filter(partie).length,
    vendues,
    retirees,
    partVendues: vendues + retirees >= 5 ? vendues / (vendues + retirees) : null,
    concurrencePlafonnee,
    taux7,
    taux14,
    delaiMedian: km.mediane(),
    prixMedianDisparues: prixDisparues,
    prixMedianActives: mediane(actives.map((a) => a.prix_eur)),
    prixAchatMax: prixDisparues == null ? null : prixDisparues * coefAchatMax,
    favorisMoyens,
    concurrence,
    nouvellesParJour: joursSuivi > 0 ? cohorte.length / joursSuivi : null,
    scoreBrut: scoreBrut({ rotation, favorisMoyens, concurrence }),
    fiabilite: fiabilite(cohorte.length),
  };
}

/** Indicateurs par recherche × pays et par recherche (tous pays confondus). */
export function calculerIndicateurs(db, config, maintenant = new Date()) {
  const debuts = new Map();
  const concurrences = new Map();
  for (const r of db.prepare(`SELECT pays, requete, MIN(date) AS debut FROM releves GROUP BY pays, requete`).all()) {
    debuts.set(`${r.pays}|${r.requete}`, r.debut);
  }
  // Vinted plafonne le total affiché (10 pages × 96 = 960) : au-delà, on sait seulement « 960+ »
  const plafonnees = new Set();
  for (const r of db.prepare(`SELECT pays, requete, total_catalogue, pages_catalogue FROM releves r1
      WHERE date = (SELECT MAX(date) FROM releves r2 WHERE r2.pays = r1.pays AND r2.requete = r1.requete)`).all()) {
    concurrences.set(`${r.pays}|${r.requete}`, r.total_catalogue);
    if (r.total_catalogue != null && r.pages_catalogue != null && r.total_catalogue >= 960) plafonnees.add(`${r.pays}|${r.requete}`);
  }

  const parGroupe = new Map();
  // les catégories (mode découverte) ont leur propre analyse : voir decouverte.js
  for (const a of db.prepare("SELECT * FROM annonces WHERE requete NOT LIKE 'Catégorie · %'").all()) {
    const cle = `${a.pays}|${a.requete}`;
    a.cohorte = a.premiere_vue > debuts.get(cle);
    if (!parGroupe.has(cle)) parGroupe.set(cle, []);
    parGroupe.get(cle).push(a);
  }

  const coef = config.coef_achat_max ?? 0.5;
  const nomsPays = new Map(config.pays.map((p) => [p.code, p.zone ? `${p.nom} (zone ${p.zone})` : p.nom]));
  const categories = new Map(config.recherches.map((r) => [r.nom, r.categorie]));
  const joursDepuis = (iso) => (maintenant.getTime() - Date.parse(iso)) / JOUR;

  const detail = [];
  for (const [cle, annonces] of parGroupe) {
    const [pays, requete] = cle.split('|');
    const actives = annonces.filter((a) => a.statut === 'active').length;
    detail.push({
      requete, pays, nomPays: nomsPays.get(pays) ?? pays, categorie: categories.get(requete) ?? '',
      ...indicateursGroupe(annonces, {
        concurrence: concurrences.get(cle) ?? actives,
        concurrencePlafonnee: plafonnees.has(cle),
        joursSuivi: joursDepuis(debuts.get(cle)),
        coefAchatMax: coef,
      }),
    });
  }

  // Agrégat par recherche : une même annonce peut figurer dans plusieurs catalogues
  // nationaux, on la compte une fois (première apparition).
  const parRequete = new Map();
  for (const [cle, annonces] of parGroupe) {
    const requete = cle.split('|')[1];
    if (!parRequete.has(requete)) parRequete.set(requete, { annonces: new Map(), concurrence: 0, plafonnee: false, jours: 0 });
    const g = parRequete.get(requete);
    for (const a of annonces) {
      const deja = g.annonces.get(a.id);
      if (!deja || a.premiere_vue < deja.premiere_vue) g.annonces.set(a.id, a);
    }
    g.concurrence = Math.max(g.concurrence, concurrences.get(cle) ?? 0);
    g.plafonnee ||= plafonnees.has(cle);
    g.jours = Math.max(g.jours, joursDepuis(debuts.get(cle)));
  }
  const global = [];
  for (const [requete, g] of parRequete) {
    global.push({
      requete, pays: 'tous', nomPays: 'Tous pays', categorie: categories.get(requete) ?? '',
      ...indicateursGroupe([...g.annonces.values()], {
        concurrence: g.concurrence, concurrencePlafonnee: g.plafonnee, joursSuivi: g.jours, coefAchatMax: coef,
      }),
    });
  }

  normaliserScores(global);
  normaliserScores(detail);
  return { global, detail };
}

function normaliserScores(lignes) {
  const max = Math.max(0, ...lignes.map((l) => l.scoreBrut ?? 0));
  for (const l of lignes) l.score = l.scoreBrut == null || max === 0 ? null : Math.round((100 * l.scoreBrut) / max);
  lignes.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.requete.localeCompare(b.requete));
}

/** Enregistre les scores du jour et renvoie l'évolution par rapport à il y a ~7 jours. */
export function historiserScores(db, lignes, maintenant = new Date()) {
  const jour = maintenant.toISOString().slice(0, 10);
  const ecrire = db.prepare('INSERT OR REPLACE INTO scores (date, requete, pays, score_brut) VALUES (?, ?, ?, ?)');
  const avant = db.prepare(`SELECT score_brut FROM scores WHERE requete = ? AND pays = ? AND date <= ?
    ORDER BY date DESC LIMIT 1`);
  const ilYa7j = new Date(maintenant.getTime() - 6 * JOUR).toISOString().slice(0, 10);
  for (const l of lignes) {
    const ancien = avant.get(l.requete, l.pays, ilYa7j);
    l.evolution = ancien && ancien.score_brut && l.scoreBrut != null
      ? (l.scoreBrut - ancien.score_brut) / ancien.score_brut
      : null;
    if (l.scoreBrut != null) ecrire.run(jour, l.requete, l.pays, l.scoreBrut);
  }
}
