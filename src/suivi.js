import { transaction } from './db.js';

// Une annonce absente doit manquer ce nombre de relevés consécutifs (en étant dans la
// fenêtre observée) avant d'être comptée comme disparue.
export const ABSENCES_AVANT_DISPARITION = 2;
// Nombre d'annonces « plus anciennes qu'elle » encore présentes pour juger qu'une
// annonce absente était bien dans la fenêtre observée.
export const ANCRES_MIN = 3;
// Relevés gardés par groupe dans la table `vues`.
export const RELEVES_GARDES = 5;

/**
 * Enregistre un relevé (résultats d'une recherche, dans l'ordre affiché : plus récents
 * d'abord) et met à jour le suivi du groupe pays + recherche.
 *
 * Détection de disparition par ancres : si, lors du dernier relevé où l'on a vu l'annonce X,
 * au moins ANCRES_MIN annonces étaient classées APRÈS elle (plus anciennes) et qu'elles sont
 * encore présentes aujourd'hui, alors X devrait l'être aussi. Si elle manque, c'est une
 * absence. Sinon, X est simplement sortie de la fenêtre : on ne sait rien.
 * Les annonces mises en avant (promues) sont ignorées : leur position ne suit pas le temps.
 */
export function appliquerReleve(db, {
  runId = null, pays, requete, date, annonces, total = null, pages = null, source,
  ancresMin = ANCRES_MIN, relevesGardes = RELEVES_GARDES,
}) {
  return transaction(db, () => {
    const liste = annonces.filter((a) => !a.promue);
    const presentes = new Set(liste.map((a) => a.id));

    // rangs des annonces présentes aujourd'hui, dans chacun des relevés précédents gardés
    const rangsParDate = new Map();
    for (const v of db.prepare('SELECT date, id, rang FROM vues WHERE pays = ? AND requete = ?').all(pays, requete)) {
      if (!presentes.has(v.id)) continue;
      if (!rangsParDate.has(v.date)) rangsParDate.set(v.date, []);
      rangsParDate.get(v.date).push(v.rang);
    }

    let disparues = 0;
    if (liste.length > 0) {
      const absentes = db.prepare(`SELECT id, derniere_vue, rang, absences, premiere_absence FROM annonces
        WHERE pays = ? AND requete = ? AND statut = 'active' AND derniere_vue < ?`).all(pays, requete, date);
      const marquer = db.prepare(`UPDATE annonces SET absences = ?, premiere_absence = ?, statut = ?, motif = ?,
        disparue_le = ? WHERE pays = ? AND requete = ? AND id = ?`);
      for (const a of absentes) {
        if (presentes.has(a.id) || a.rang == null) continue;
        const rangs = rangsParDate.get(a.derniere_vue);
        if (!rangs) continue;
        const ancres = rangs.filter((r) => r > a.rang).length;
        if (ancres < ancresMin) continue;
        const absences = a.absences + 1;
        const premiereAbsence = a.premiere_absence ?? date;
        const disparue = absences >= ABSENCES_AVANT_DISPARITION;
        marquer.run(absences, premiereAbsence, disparue ? 'disparue' : 'active', disparue ? 'fenetre' : null,
          disparue ? premiereAbsence : null, pays, requete, a.id);
        if (disparue) disparues++;
      }
    }

    const lire = db.prepare('SELECT 1 FROM annonces WHERE pays = ? AND requete = ? AND id = ?');
    const inserer = db.prepare(`INSERT INTO annonces
      (pays, requete, id, titre, marque, taille, etat, url, devise, prix, prix_eur, prix_initial_eur,
       favoris, favoris_initiaux, premiere_vue, derniere_vue, rang)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const maj = db.prepare(`UPDATE annonces SET
      titre = ?, marque = ?, taille = ?, etat = ?, url = ?, devise = ?, prix = ?, prix_eur = ?,
      favoris = ?, derniere_vue = ?, rang = ?, absences = 0, premiere_absence = NULL,
      statut = 'active', motif = NULL, disparue_le = NULL
      WHERE pays = ? AND requete = ? AND id = ?`);
    const vue = db.prepare('INSERT OR REPLACE INTO vues (pays, requete, date, id, rang) VALUES (?, ?, ?, ?, ?)');

    let nouvelles = 0;
    liste.forEach((a, rang) => {
      if (lire.get(pays, requete, a.id)) {
        maj.run(a.titre, a.marque, a.taille, a.etat, a.url, a.devise, a.prix, a.prix_eur,
          a.favoris, date, rang, pays, requete, a.id);
      } else {
        inserer.run(pays, requete, a.id, a.titre, a.marque, a.taille, a.etat, a.url, a.devise,
          a.prix, a.prix_eur, a.prix_eur, a.favoris, a.favoris, date, date, rang);
        nouvelles++;
      }
      vue.run(pays, requete, date, a.id, rang);
    });

    db.prepare(`DELETE FROM vues WHERE pays = ? AND requete = ? AND date NOT IN
      (SELECT DISTINCT date FROM vues WHERE pays = ? AND requete = ? ORDER BY date DESC LIMIT ?)`)
      .run(pays, requete, pays, requete, relevesGardes);

    db.prepare(`INSERT INTO releves (run_id, pays, requete, date, source, nb_annonces, total_catalogue,
      pages_catalogue, nouvelles, disparues) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(runId, pays, requete, date, source, liste.length, total, pages, nouvelles, disparues);

    return { nouvelles, disparues };
  });
}
