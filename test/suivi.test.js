import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ouvrirBase } from '../src/db.js';
import { appliquerReleve } from '../src/suivi.js';

const annonce = (id, extra = {}) => ({ id, titre: `a${id}`, marque: null, taille: null, etat: null, url: `/items/${id}`, devise: 'EUR', prix: 20, prix_eur: 20, favoris: 1, promue: false, ...extra });
const releve = (db, date, ids, extra = {}) =>
  appliquerReleve(db, { pays: 'fr', requete: 'q', date, annonces: ids.map((i) => (typeof i === 'object' ? i : annonce(i))), source: 'test', ...extra });
const ligne = (db, id) => db.prepare("SELECT * FROM annonces WHERE pays='fr' AND requete='q' AND id=?").get(id);
const J1 = '2026-12-01T08:00:00.000Z';
const J2 = '2026-12-02T08:00:00.000Z';
const J3 = '2026-12-03T08:00:00.000Z';
const J4 = '2026-12-04T08:00:00.000Z';

test('nouvelle annonce insérée avec ses valeurs initiales et son rang', () => {
  const db = ouvrirBase(':memory:');
  const r = releve(db, J1, [110, 105, 100]);
  assert.equal(r.nouvelles, 3);
  assert.equal(ligne(db, 105).statut, 'active');
  assert.equal(ligne(db, 105).rang, 1);
  assert.equal(ligne(db, 100).prix_initial_eur, 20);
});

test('absente deux fois alors que des annonces plus anciennes restent = disparue', () => {
  const db = ouvrirBase(':memory:');
  releve(db, J1, [110, 105, 100, 99, 98, 97]);
  releve(db, J2, [120, 110, 100, 99, 98, 97]);
  assert.equal(ligne(db, 105).statut, 'active');
  assert.equal(ligne(db, 105).absences, 1);
  const r = releve(db, J3, [130, 120, 110, 100, 99, 98, 97]);
  assert.equal(r.disparues, 1);
  assert.equal(ligne(db, 105).statut, 'disparue');
  assert.equal(ligne(db, 105).motif, 'fenetre');
  assert.equal(ligne(db, 105).disparue_le, J2);
});

test('fonctionne même quand les identifiants ne suivent pas l’ordre d’affichage', () => {
  const db = ouvrirBase(':memory:');
  releve(db, J1, [5, 900, 3, 700, 1, 2]);
  releve(db, J2, [50, 5, 3, 700, 1, 2]);
  releve(db, J3, [60, 50, 5, 3, 700, 1, 2]);
  assert.equal(ligne(db, 900).statut, 'disparue');
  assert.equal(ligne(db, 5).statut, 'active');
});

test('pas assez d’ancres : on ne conclut rien', () => {
  const db = ouvrirBase(':memory:');
  releve(db, J1, [110, 105, 100, 99]);
  releve(db, J2, [120, 110, 100, 99]);
  releve(db, J3, [130, 120, 110, 100, 99]);
  assert.equal(ligne(db, 105).statut, 'active');
  assert.equal(ligne(db, 105).absences, 0);
});

test('une annonce sortie de la fenêtre reste active', () => {
  const db = ouvrirBase(':memory:');
  releve(db, J1, [110, 105, 100]);
  releve(db, J2, [200, 190, 180]);
  releve(db, J3, [300, 290, 280]);
  assert.equal(ligne(db, 100).statut, 'active');
  assert.equal(ligne(db, 100).absences, 0);
});

test('les annonces mises en avant sont ignorées', () => {
  const db = ouvrirBase(':memory:');
  const r = releve(db, J1, [annonce(1, { promue: true }), annonce(110), annonce(105)]);
  assert.equal(r.nouvelles, 2);
  assert.equal(ligne(db, 1), undefined);
  assert.equal(ligne(db, 110).rang, 0);
});

test('une annonce réapparue redevient active', () => {
  const db = ouvrirBase(':memory:');
  releve(db, J1, [110, 105, 100, 99, 98]);
  releve(db, J2, [110, 100, 99, 98]);
  releve(db, J3, [110, 100, 99, 98]);
  assert.equal(ligne(db, 105).statut, 'disparue');
  releve(db, J4, [110, 105, 100, 99, 98]);
  assert.equal(ligne(db, 105).statut, 'active');
  assert.equal(ligne(db, 105).disparue_le, null);
  assert.equal(ligne(db, 105).motif, null);
});

test('les groupes pays + recherche sont indépendants', () => {
  const db = ouvrirBase(':memory:');
  releve(db, J1, [110, 105, 100, 99, 98]);
  for (const d of [J2, J3]) {
    appliquerReleve(db, { pays: 'de', requete: 'q', date: d, annonces: [110, 100, 99, 98].map((i) => annonce(i)), source: 'test' });
  }
  assert.equal(ligne(db, 105).statut, 'active');
});

test('la table des rangs ne garde que les derniers relevés', () => {
  const db = ouvrirBase(':memory:');
  for (let j = 1; j <= 8; j++) releve(db, `2026-12-0${j}T08:00:00.000Z`, [1, 2, 3]);
  assert.equal(db.prepare('SELECT COUNT(DISTINCT date) n FROM vues').get().n, 5);
});
