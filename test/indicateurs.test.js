import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kaplanMeier, mediane, observation, indicateursGroupe, calculerIndicateurs } from '../src/indicateurs.js';
import { ouvrirBase } from '../src/db.js';
import { appliquerReleve } from '../src/suivi.js';

test('Kaplan-Meier sans censure = proportion simple', () => {
  const km = kaplanMeier([1, 2, 3, 4].map((d) => ({ duree: d, evenement: true })));
  assert.equal(km.survie(2), 0.5);
  assert.equal(km.survie(4), 0);
  assert.equal(km.mediane(), 2);
});

test('Kaplan-Meier avec censure : les perdues de vue ne comptent pas comme invendues', () => {
  const km = kaplanMeier([
    { duree: 1, evenement: true }, { duree: 1, evenement: true },
    { duree: 1.5, evenement: false }, { duree: 1.5, evenement: false },
    { duree: 3, evenement: true }, { duree: 20, evenement: false },
  ]);
  // S(1) = 4/6 ; à 3 j il reste 2 à risque → S(3) = 4/6 × 1/2 = 1/3
  assert.ok(Math.abs(km.survie(3) - 1 / 3) < 1e-9);
  assert.ok(Math.abs(km.survie(14) - 1 / 3) < 1e-9);
  assert.equal(km.mediane(), 3);
});

test('Kaplan-Meier renvoie null au-delà de la durée observée', () => {
  const km = kaplanMeier([{ duree: 2, evenement: false }, { duree: 3, evenement: true }, { duree: 5, evenement: false }]);
  assert.equal(km.survie(14), null);
  assert.equal(km.mediane(), 3);
});

test('médiane', () => {
  assert.equal(mediane([3, 1, 2]), 2);
  assert.equal(mediane([4, 1, 2, 3]), 2.5);
  assert.equal(mediane([]), null);
});

test('observation : disparition par fenêtre = milieu entre dernière vue et première absence', () => {
  const o = observation({
    statut: 'disparue', motif: 'fenetre', premiere_vue: '2026-12-01T00:00:00Z', derniere_vue: '2026-12-03T00:00:00Z',
    premiere_absence: '2026-12-05T00:00:00Z', disparue_le: '2026-12-05T00:00:00Z',
  });
  assert.deepEqual(o, { duree: 3, evenement: true });
});

test('observation : vendue vérifiée = événement, retirée = perdue de vue', () => {
  const base = { statut: 'disparue', premiere_vue: '2026-12-01T00:00:00Z', derniere_vue: '2026-12-01T00:00:00Z', premiere_absence: '2026-12-03T00:00:00Z', disparue_le: '2026-12-07T00:00:00Z' };
  assert.deepEqual(observation({ ...base, motif: 'vendue' }), { duree: 4, evenement: true });
  assert.deepEqual(observation({ ...base, motif: 'retiree' }), { duree: 2, evenement: false });
});

test('observation : active vérifiée plus tard = suivie jusqu’à la vérification', () => {
  const o = observation({ statut: 'active', premiere_vue: '2026-12-01T00:00:00Z', derniere_vue: '2026-12-02T00:00:00Z', derniere_verif: '2026-12-08T00:00:00Z' });
  assert.deepEqual(o, { duree: 7, evenement: false });
});

test('indicateurs : cohorte seule pour la rotation, retirées exclues des prix', () => {
  const base = { premiere_vue: '2026-12-01T00:00:00Z', derniere_vue: '2026-12-02T00:00:00Z', premiere_absence: '2026-12-02T00:00:00Z', disparue_le: '2026-12-02T00:00:00Z', prix_eur: 30, favoris: 4 };
  const ind = indicateursGroupe([
    { ...base, statut: 'disparue', motif: 'fenetre', cohorte: false },
    { ...base, statut: 'disparue', motif: 'retiree', cohorte: true, prix_eur: 999 },
    { ...base, statut: 'active', cohorte: true, derniere_vue: '2026-12-20T00:00:00Z' },
  ], { concurrence: 100, joursSuivi: 20 });
  assert.equal(ind.suivies, 2);
  assert.equal(ind.taux14, 0);
  assert.equal(ind.prixMedianDisparues, 30);
  assert.equal(ind.prixAchatMax, 15);
  assert.equal(ind.retirees, 1);
});

test('calcul complet sur une base simulée : la recherche qui tourne passe devant', () => {
  const db = ouvrirBase(':memory:');
  const config = { pays: [{ code: 'fr', nom: 'France' }], recherches: [{ nom: 'rapide', categorie: 'X' }, { nom: 'lente', categorie: 'X' }], coef_achat_max: 0.5 };
  const a = (id) => ({ id, titre: null, marque: null, taille: null, etat: null, url: null, devise: 'EUR', prix: 40, prix_eur: 40, favoris: 5, promue: false });
  const jour = (j) => new Date(Date.UTC(2026, 11, 1 + j, 8)).toISOString();
  for (let j = 0; j < 20; j++) {
    // « rapide » : chaque annonce ne reste qu'un jour (997-999 : anciennes toujours là) ; « lente » : tout reste
    const rapide = [1000 + j * 10, 1000 + j * 10 + 1, 1000 + j * 10 + 2, 997, 998, 999];
    const lente = Array.from({ length: 3 * (j + 1) }, (_, k) => 5000 + 3 * (j + 1) - k);
    appliquerReleve(db, { pays: 'fr', requete: 'rapide', date: jour(j), annonces: rapide.map(a), total: 50, source: 't' });
    appliquerReleve(db, { pays: 'fr', requete: 'lente', date: jour(j), annonces: lente.map(a), total: 50, source: 't' });
  }
  const { global } = calculerIndicateurs(db, config, new Date(jour(20)));
  assert.equal(global[0].requete, 'rapide');
  assert.equal(global[0].score, 100);
  assert.ok(global[0].taux7 > 0.9);
  assert.equal(global[1].taux7, 0);
});
