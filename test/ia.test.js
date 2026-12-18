import test from 'node:test';
import assert from 'node:assert/strict';
import { versFormatIA } from '../src/ia.js';

test('format IA : noms explicites et mode d\'emploi', () => {
  const r = versFormatIA({
    maj: '2026-12-14', provisoire: true, jalonFinal: 3, coefAchat: 0.5, enObservation: 10, debut: 'x',
    serie: [['2026-12-10', 10, 4]], delais: [[1, 10, 4]],
    univers: [], categories: [{ cle: 'Femmes › Chaussures', n: 20, v: 5, pv: 20, pb: 12, pi: 25, f: 3, s: [['2026-12-10', 20, 5]], d: { sc: [['Baskets', 20, 5]], vt: [['Nike 39', 15, 'Nike']] }, dl: [[1, 20, 5]], tp: [[0, 10, 8, 3, [[1, 8, 3]]]] }],
    marques: [], mots: [], prix: [{ cle: '0 à 5 €', n: 4, v: 1 }], echellesPrix: { categories: [], marques: [] }, google: ['x'],
  });
  assert.ok(r.lisez_moi.methode.length > 0 && r.lisez_moi.limites.length > 0);
  const c = r.categories[0];
  assert.equal(c.nom, 'Femmes › Chaussures');
  assert.equal(c.taux_vendu, 0.25);
  assert.equal(c.prix_revente_prudent_eur, 12);
  assert.deepEqual(c.sous_categories[0], { nom: 'Baskets', annonces_verifiees: 20, vendues: 5 });
  assert.equal(c.tranches_de_prix[0].a_eur, 10);
  assert.equal(r.tranches_de_prix_globales[0].tranche, '0 à 5 €');
});
