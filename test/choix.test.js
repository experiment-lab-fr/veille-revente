import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appliquerChoix } from '../src/choix.js';

const arbre = [
  { id: 1, title: 'Femmes', catalogs: [{ id: 10, title: 'Chaussures' }, { id: 11, title: 'Sacs' }] },
  { id: 2, title: 'Enfants', catalogs: [{ id: 20, title: 'Jeux et jouets' }] },
];
const config = { decouverte: { rotation_par_jour: 16, pages: 1, pages_global: 4, part_global: 0.5, categories: [] } };

test('choix des catégories : seules les choisies, plus de pages chacune, échantillon global réduit', () => {
  const c = appliquerChoix(config, arbre, { categories: [10, 20] });
  assert.deepEqual(c.decouverte.categories, [{ id: 10, nom: 'Femmes › Chaussures' }, { id: 20, nom: 'Enfants › Jeux et jouets' }]);
  assert.equal(c.decouverte.rotation_par_jour, 2);
  assert.equal(c.decouverte.pages, 3);
  assert.equal(c.decouverte.pages_global, 1);
  assert.equal(c.decouverte.part_global, 0.2);
  assert.equal(config.decouverte.pages_global, 4, 'la configuration d\'origine ne change pas');
});

test('choix vide, absent ou inconnu : tout Vinted, configuration inchangée', () => {
  assert.equal(appliquerChoix(config, arbre, null), config);
  assert.equal(appliquerChoix(config, arbre, { categories: [] }), config);
  assert.equal(appliquerChoix(config, arbre, { categories: [999] }), config);
});
