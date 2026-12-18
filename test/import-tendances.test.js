import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ouvrirBase } from '../src/db.js';
import { lireCsvTrends, enregistrerTendances, resumeTendance } from '../src/tendances.js';
import { importerDossier, analyserNom } from '../src/import.js';
import { genererRapport } from '../src/rapport.js';
import { pageCatalogue } from './aides.js';

const ANCIEN = `﻿Catégorie : Toutes catégories

Semaine,adidas samba: (France),new balance 530: (France)
2026-10-04,40,20
2026-10-11,42,<1
2026-10-18,44,21
2026-10-25,46,22
2026-11-01,60,20
2026-11-08,62,19
2026-11-15,64,18
2026-11-22,66,17
`;

const NOUVEAU = `"Time","adidas samba"
"2026-11-30","55"
"2026-12-07","58"
`;

test('lecture CSV Google Trends, ancien format', () => {
  const pts = lireCsvTrends(ANCIEN);
  assert.equal(pts.length, 16);
  assert.deepEqual(pts[0], { terme: 'adidas samba', zone: 'France', date: '2026-10-04', valeur: 40 });
  assert.equal(pts.find((p) => p.terme === 'new balance 530' && p.date === '2026-10-11').valeur, 0.5);
});

test('lecture CSV Google Trends, nouveau format avec zone par défaut', () => {
  const pts = lireCsvTrends(NOUVEAU, 'FR');
  assert.equal(pts.length, 2);
  assert.equal(pts[1].zone, 'FR');
  assert.equal(pts[1].valeur, 58);
});

test('résumé de tendance : évolution 4 dernières semaines vs 4 précédentes', () => {
  const db = ouvrirBase(':memory:');
  enregistrerTendances(db, lireCsvTrends(ANCIEN));
  const r = resumeTendance(db, { nom: 'Adidas Samba', recherche: 'adidas samba' });
  assert.equal(r.derniere, 66);
  assert.ok(Math.abs(r.evolution - (63 / 43 - 1)) < 1e-9);
});

test('nom de fichier de relevé manuel', () => {
  const info = analyserNom('fr__nike air max 90__2026-12-10_0930.html', [{ nom: 'Nike Air Max 90', recherche: 'nike air max 90' }]);
  assert.deepEqual(info, { pays: 'fr', requete: 'Nike Air Max 90', date: '2026-12-10T09:30:00.000Z' });
  assert.equal(analyserNom('de__levis 501__2026-12-10_p2.json', []).pays, 'de');
  assert.equal(analyserNom('nimportequoi.json', []), null);
});

test('import d’un dossier (JSON et HTML) puis génération du rapport', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'releves-'));
  const config = {
    pays: [{ code: 'fr', nom: 'France' }],
    recherches: [{ nom: 'Adidas Samba', recherche: 'adidas samba', categorie: 'Chaussures' }],
    taux_change_eur: { EUR: 1 },
    coef_achat_max: 0.5,
  };
  const json = (ids) => JSON.stringify({ items: ids.map((id) => ({ id, title: `<b>${id}</b>`, price: { amount: '50', currency_code: 'EUR' }, favourite_count: 3 })), pagination: { total_entries: 900 } });
  const page = (ids) => pageCatalogue(ids.map((id) => ({ id, title: `<b>${id}</b>`, url: `/items/${id}`, price: { amount: '50.00', currencyCode: 'EUR' }, favouriteCount: 3 })), { total: 900 });
  writeFileSync(join(dossier, 'fr__adidas samba__2026-12-01.json'), json([110, 105, 100, 99, 98]));
  writeFileSync(join(dossier, 'fr__adidas samba__2026-12-02.html'), page([120, 110, 100, 99, 98]));
  writeFileSync(join(dossier, 'fr__adidas samba__2026-12-03_p1.html'), page([130, 120, 110]));
  writeFileSync(join(dossier, 'fr__adidas samba__2026-12-03_p2.html'), page([100, 99, 98]));
  writeFileSync(join(dossier, 'mauvais-nom.json'), '{}');
  writeFileSync(join(dossier, 'fr__adidas samba__2026-12-04.html'), '<html>captcha</html>');

  const db = ouvrirBase(':memory:');
  const messages = [];
  assert.equal(importerDossier({ db, config, dossier, journal: (m) => messages.push(m) }), 3);
  assert.ok(messages.some((m) => m.startsWith('ERREUR import')));
  assert.ok(existsSync(join(dossier, 'traites', 'fr__adidas samba__2026-12-01.json')));
  assert.equal(db.prepare('SELECT statut FROM annonces WHERE id = 105').get().statut, 'disparue');

  enregistrerTendances(db, lireCsvTrends(ANCIEN));
  const html = genererRapport(db, config, new Date('2026-12-04T00:00:00Z'));
  assert.ok(html.includes('Adidas Samba'));
  assert.ok(html.includes('Recherches suivies'));
  assert.ok(!html.includes('<b>110</b>'));
});
