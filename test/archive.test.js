import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ouvrirBase } from '../src/db.js';
import { archiver, restaurer } from '../src/archive.js';

test('archivage : rien ne se perd, les statistiques restent', () => {
  const db = ouvrirBase(':memory:');
  const dossier = mkdtempSync(join(tmpdir(), 'archive-'));
  const ajouter = db.prepare(`INSERT INTO annonces (pays, requete, id, marque, prix_eur, premiere_vue, derniere_vue, derniere_verif)
    VALUES ('fr', 'r', ?, 'Nike', ?, ?, ?, ?)`);
  const verif = db.prepare("INSERT INTO verifications (pays, requete, id, date, jalon, resultat) VALUES ('fr', 'r', ?, ?, ?, ?)");
  const vieux = '2026-01-01T00:00:00.000Z';
  const neuf = '2026-03-01T00:00:00.000Z';
  ajouter.run(1, 10, vieux, vieux, vieux);
  ajouter.run(2, 20, vieux, vieux, vieux);
  ajouter.run(3, 30, neuf, neuf, null);
  verif.run(1, vieux, 1, 'vendue');
  verif.run(2, vieux, 1, 'active');
  verif.run(2, vieux, 3, 'vendue');

  assert.equal(archiver(db, dossier, { jours: 30, maintenant: new Date('2026-03-02') }), 2);
  assert.deepEqual(db.prepare('SELECT id FROM annonces').all().map((a) => a.id), [3]);
  const s = db.prepare('SELECT * FROM stats_jour').get();
  assert.deepEqual([s.n, s.somme_prix, s.vues_j1, s.vendues_j1, s.vues_j3, s.vendues_j3], [2, 30, 2, 1, 2, 2]);

  assert.equal(restaurer(db, dossier), 2);
  assert.equal(restaurer(db, dossier), 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM verifications').get().n, 3);
  rmSync(dossier, { recursive: true });
});
