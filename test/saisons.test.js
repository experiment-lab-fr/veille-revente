import test from 'node:test';
import assert from 'node:assert/strict';
import { ouvrirBase } from '../src/db.js';
import { collecterSaisons, calculerSaisons } from '../src/sources/saisons.js';

const serie = (f) => { const items = []; for (let a = 2021; a <= 2026; a++) for (let m = 1; m <= 12; m++) { if (a === 2026 && m > 11) break; items.push({ timestamp: `${a}${String(m).padStart(2, '0')}0100`, views: f(m) }); } return { items }; };
const reponse = (status, corps) => ({ status, json: async () => corps });

test('collecte : relevé, 404 sauté, arrêt au premier refus', async () => {
  const db = ouvrirBase(':memory:');
  const appels = [];
  const fetchImpl = async (url) => { appels.push(url); return url.includes('/Doudoune/') ? reponse(200, serie((m) => (m === 12 || m <= 2 ? 300 : 100))) : url.includes('/Inconnu/') ? reponse(404, {}) : reponse(429, {}); };
  const termes = [{ terme: 'Doudoune', groupe: 'V' }, { terme: 'Inconnu', groupe: 'V' }, { terme: 'Bloque', groupe: 'V' }, { terme: 'Jamais', groupe: 'V' }];
  const n = await collecterSaisons({ db, termes, fetchImpl, dormir: async () => {}, maintenant: new Date('2026-12-14T09:00:00Z') });
  assert.equal(n, 1);
  assert.equal(appels.length, 3); // Jamais n'est pas appelé après le 429
  assert.equal(db.prepare("SELECT statut FROM saisonnalite_maj WHERE terme = 'Inconnu'").get().statut, 'introuvable');
  // relevé déjà fait : rien à refaire avant 30 jours
  assert.equal(await collecterSaisons({ db, termes: [termes[0]], fetchImpl, dormir: async () => {}, maintenant: new Date('2026-12-20T09:00:00Z') }), 0);

  const s = calculerSaisons(db, [termes[0]], new Date('2026-06-15T00:00:00Z'));
  assert.equal(s.length, 1);
  assert.ok(s[0].indice[11] > 1.3 && s[0].indice[5] < 0.9);
  assert.equal(s[0].conseil, 'acheter'); // en juin, pic en décembre/janvier dans 2 à 6 mois
  assert.equal(s[0].mois_conseille, 11);
  const hiver = calculerSaisons(db, [termes[0]], new Date('2026-12-14T00:00:00Z'));
  assert.equal(hiver[0].conseil, 'vendre');
});

test('dernier refus : jour et requêtes du jour, ignorable avec une date', async () => {
  const { dernierRefus } = await import('../src/collecte.js');
  const db = ouvrirBase(':memory:');
  assert.equal(dernierRefus(db), null);
  db.prepare("INSERT INTO runs (debut, source, statut, requetes_http) VALUES ('2026-12-20T09:00:00Z', 'collecte', 'ok', 1500)").run();
  db.prepare("INSERT INTO runs (debut, source, statut, requetes_http) VALUES ('2026-12-20T15:00:00Z', 'collecte', 'arret_refus', 700)").run();
  assert.deepEqual(dernierRefus(db), { jour: '2026-12-20', requetes: 2200 });
  assert.equal(dernierRefus(db, '2026-12-20'), null);
});
