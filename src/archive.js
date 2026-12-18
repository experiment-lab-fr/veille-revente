// Archivage : les annonces anciennes (plus vues ni vérifiées depuis `jours` jours) quittent la base
// de travail pour des fichiers compressés conservés à part. Rien n'est effacé : chaque annonce est
// écrite avec ses vérifications, et des statistiques par jour restent dans la base.

import { writeFileSync, readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { transaction } from './db.js';

const JOUR = 86_400_000;
const CLE = 'pays = ? AND requete = ? AND id = ?';

// vendue / observée à J+1 et J+3 (les retirées ne comptent pas)
const STATS = `
INSERT INTO stats_jour (jour, requete, categorie_id, marque, n, somme_prix, vues_j1, vendues_j1, vues_j3, vendues_j3)
SELECT substr(a.premiere_vue, 1, 10), a.requete, COALESCE(a.categorie_id, 0), COALESCE(a.marque, ''),
  COUNT(*), TOTAL(a.prix_eur), TOTAL(x.o1), TOTAL(x.s1), TOTAL(x.o3 OR x.s3), TOTAL(x.s3)
FROM a_archiver t
JOIN annonces a ON a.pays = t.pays AND a.requete = t.requete AND a.id = t.id
JOIN (SELECT t.pays, t.requete, t.id,
    COALESCE(MAX(v.jalon = 1 AND v.resultat <> 'retiree'), 0) AS o1,
    COALESCE(MAX(v.jalon = 1 AND v.resultat = 'vendue'), 0) AS s1,
    COALESCE(MAX(v.jalon = 3 AND v.resultat IN ('active', 'reservee')), 0) AS o3,
    COALESCE(MAX(v.jalon <= 3 AND v.resultat = 'vendue'), 0) AS s3
  FROM a_archiver t LEFT JOIN verifications v ON v.pays = t.pays AND v.requete = t.requete AND v.id = t.id
  GROUP BY t.pays, t.requete, t.id) x ON x.pays = t.pays AND x.requete = t.requete AND x.id = t.id
WHERE true
GROUP BY 1, 2, 3, 4
ON CONFLICT (jour, requete, categorie_id, marque) DO UPDATE SET
  n = n + excluded.n, somme_prix = somme_prix + excluded.somme_prix,
  vues_j1 = vues_j1 + excluded.vues_j1, vendues_j1 = vendues_j1 + excluded.vendues_j1,
  vues_j3 = vues_j3 + excluded.vues_j3, vendues_j3 = vendues_j3 + excluded.vendues_j3`;

/** Déplace les annonces anciennes vers des fichiers .jsonl.gz dans `dossier`. Renvoie leur nombre. */
export function archiver(db, dossier, { jours = 30, maintenant = new Date(), parFichier = 200_000 } = {}) {
  const seuil = new Date(maintenant.getTime() - jours * JOUR).toISOString();
  db.exec('DROP TABLE IF EXISTS temp.a_archiver');
  db.prepare(`CREATE TEMP TABLE a_archiver AS SELECT pays, requete, id FROM annonces
    WHERE derniere_vue < ? AND COALESCE(derniere_verif, '') < ?`).run(seuil, seuil);
  const cles = db.prepare('SELECT pays, requete, id FROM a_archiver').all();
  if (!cles.length) return 0;

  // 1. écrire les fichiers, 2. seulement ensuite retirer de la base
  mkdirSync(dossier, { recursive: true });
  const annonce = db.prepare(`SELECT * FROM annonces WHERE ${CLE}`);
  const verifs = db.prepare(`SELECT * FROM verifications WHERE ${CLE}`);
  const horodatage = maintenant.toISOString().replace(/[:.]/g, '-');
  for (let i = 0; i < cles.length; i += parFichier) {
    const lignes = cles.slice(i, i + parFichier).map((c) => {
      const k = [c.pays, c.requete, c.id];
      return JSON.stringify({ a: annonce.get(...k), v: verifs.all(...k) });
    });
    writeFileSync(join(dossier, `annonces-${horodatage}-${i / parFichier + 1}.jsonl.gz`), gzipSync(lignes.join('\n')));
  }

  transaction(db, () => {
    db.exec(STATS);
    for (const table of ['annonces', 'verifications', 'vues']) {
      db.exec(`DELETE FROM ${table} WHERE (pays, requete, id) IN (SELECT pays, requete, id FROM a_archiver)`);
    }
  });
  db.exec('DROP TABLE a_archiver');
  db.exec('VACUUM');
  return cles.length;
}

const inserer = (db, table, ligne) => {
  const colonnes = Object.keys(ligne);
  return db.prepare(`INSERT OR IGNORE INTO ${table} (${colonnes.join(', ')}) VALUES (${colonnes.map(() => '?').join(', ')})`)
    .run(...Object.values(ligne));
};

/** Recharge tous les fichiers d'archive de `dossier` dans la base (pour analyser tout l'historique). */
export function restaurer(db, dossier) {
  let n = 0;
  for (const nom of readdirSync(dossier).filter((f) => f.endsWith('.jsonl.gz')).sort()) {
    const lignes = gunzipSync(readFileSync(join(dossier, nom))).toString('utf8').split('\n');
    transaction(db, () => {
      for (const ligne of lignes) {
        const { a, v } = JSON.parse(ligne);
        if (!inserer(db, 'annonces', a).changes) continue; // déjà présente : ne pas doubler ses vérifications
        for (const x of v) inserer(db, 'verifications', x);
        n++;
      }
    });
  }
  return n;
}
