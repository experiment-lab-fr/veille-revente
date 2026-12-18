import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chiffrer, dechiffrer } from '../src/chiffrement.js';

test('chiffrement : aller-retour, mauvais mot de passe refusé, texte illisible', async () => {
  const texte = JSON.stringify({ univers: [{ cle: 'Femmes', n: 120 }] });
  const paquet = await chiffrer(texte, 'un-mot-de-passe');
  assert.equal(await dechiffrer(paquet, 'un-mot-de-passe'), texte);
  await assert.rejects(dechiffrer(paquet, 'autre-mot-de-passe'));
  assert.ok(!JSON.stringify(paquet).includes('Femmes'));
  await assert.rejects(chiffrer(texte, 'court'));
});
