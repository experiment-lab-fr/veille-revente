import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

// Une annonce est suivie par groupe (pays + recherche) : la même annonce peut
// apparaître dans plusieurs catalogues nationaux. Aucune donnée vendeur stockée.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS annonces (
  pays TEXT NOT NULL,
  requete TEXT NOT NULL,
  id INTEGER NOT NULL,
  titre TEXT,
  marque TEXT,
  taille TEXT,
  etat TEXT,
  url TEXT,
  devise TEXT,
  prix REAL,
  prix_eur REAL,
  prix_initial_eur REAL,
  favoris INTEGER,
  favoris_initiaux INTEGER,
  premiere_vue TEXT NOT NULL,
  derniere_vue TEXT NOT NULL,
  rang INTEGER,
  absences INTEGER NOT NULL DEFAULT 0,
  premiere_absence TEXT,
  statut TEXT NOT NULL DEFAULT 'active',
  motif TEXT,
  disparue_le TEXT,
  derniere_verif TEXT,
  nb_verifs INTEGER NOT NULL DEFAULT 0,
  categorie_id INTEGER,
  PRIMARY KEY (pays, requete, id)
);
CREATE INDEX IF NOT EXISTS idx_annonces_groupe ON annonces (pays, requete, statut);

-- Rang de chaque annonce dans les derniers relevés de son groupe (purgé au fil de l'eau).
CREATE TABLE IF NOT EXISTS vues (
  pays TEXT NOT NULL,
  requete TEXT NOT NULL,
  date TEXT NOT NULL,
  id INTEGER NOT NULL,
  rang INTEGER NOT NULL,
  PRIMARY KEY (pays, requete, date, id)
);

CREATE TABLE IF NOT EXISTS releves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER,
  pays TEXT NOT NULL,
  requete TEXT NOT NULL,
  date TEXT NOT NULL,
  source TEXT NOT NULL,
  nb_annonces INTEGER,
  total_catalogue INTEGER,
  pages_catalogue INTEGER,
  nouvelles INTEGER,
  disparues INTEGER
);
CREATE INDEX IF NOT EXISTS idx_releves_groupe ON releves (pays, requete, date);

CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  debut TEXT NOT NULL,
  fin TEXT,
  source TEXT NOT NULL,
  requetes_http INTEGER NOT NULL DEFAULT 0,
  verifications INTEGER NOT NULL DEFAULT 0,
  statut TEXT NOT NULL,
  message TEXT
);

CREATE TABLE IF NOT EXISTS tendances (
  terme TEXT NOT NULL,
  zone TEXT NOT NULL,
  date TEXT NOT NULL,
  valeur REAL,
  PRIMARY KEY (terme, zone, date)
);

CREATE TABLE IF NOT EXISTS saisonnalite (
  terme TEXT NOT NULL,
  mois TEXT NOT NULL,
  vues INTEGER NOT NULL,
  PRIMARY KEY (terme, mois)
);
CREATE TABLE IF NOT EXISTS saisonnalite_maj (
  terme TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  statut TEXT
);

CREATE TABLE IF NOT EXISTS tendances_google (
  date TEXT NOT NULL,
  terme TEXT NOT NULL,
  trafic TEXT,
  PRIMARY KEY (date, terme)
);

-- historique des vérifications : le résultat à chaque jalon (J+1, J+3…), pour calculer
-- « vendue en 1 jour » et « vendue en 3 jours » sur les mêmes annonces
CREATE TABLE IF NOT EXISTS verifications (
  pays TEXT NOT NULL,
  requete TEXT NOT NULL,
  id INTEGER NOT NULL,
  date TEXT NOT NULL,
  jalon INTEGER,
  resultat TEXT NOT NULL,
  favoris INTEGER
);
CREATE INDEX IF NOT EXISTS idx_verifications_annonce ON verifications (pays, requete, id);

-- résumé permanent des annonces archivées (voir src/archive.js)
CREATE TABLE IF NOT EXISTS stats_jour (
  jour TEXT NOT NULL,
  requete TEXT NOT NULL,
  categorie_id INTEGER NOT NULL,
  marque TEXT NOT NULL,
  n INTEGER, somme_prix REAL, vues_j1 INTEGER, vendues_j1 INTEGER, vues_j3 INTEGER, vendues_j3 INTEGER,
  PRIMARY KEY (jour, requete, categorie_id, marque)
);

CREATE TABLE IF NOT EXISTS scores (
  date TEXT NOT NULL,
  requete TEXT NOT NULL,
  pays TEXT NOT NULL,
  score_brut REAL,
  PRIMARY KEY (date, requete, pays)
);
`;

export function ouvrirBase(chemin) {
  if (chemin !== ':memory:') mkdirSync(dirname(chemin), { recursive: true });
  const db = new DatabaseSync(chemin);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  migrer(db);
  return db;
}

// Colonnes ajoutées après la création de bases existantes.
const COLONNES_AJOUTEES = [['annonces', 'categorie_id', 'INTEGER'], ['verifications', 'panel', 'INTEGER NOT NULL DEFAULT 1']];

function migrer(db) {
  for (const [table, colonne, type] of COLONNES_AJOUTEES) {
    const existe = db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === colonne);
    if (!existe) db.exec(`ALTER TABLE ${table} ADD COLUMN ${colonne} ${type}`);
  }
}

export function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
