import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ouvrirBase } from '../src/db.js';
import { ClientVinted } from '../src/vinted.js';
import { collecter, REQUETE_GLOBALE } from '../src/collecte.js';
import { indexerArbre, categoriesNiveau2, rotationDuJour } from '../src/categories.js';
import { calculerDecouverte, classer, tranchePrix } from '../src/decouverte.js';
import { extraireCatalogue } from '../src/page.js';
import { lireFluxTendances, collecterTendancesGoogle } from '../src/sources/google.js';
import { genererRapport } from '../src/rapport.js';
import { pageCatalogue, pageAnnonce, reponse, fauxFetch, ARBRE } from './aides.js';

test('arbre des catégories : index, 2e niveau, rotation', () => {
  const index = indexerArbre(ARBRE);
  assert.deepEqual(index.get(1730), { id: 1730, titre: 'Figurines', chemin: ['Enfants', 'Jeux et jouets', 'Figurines'], racine: 'Enfants', niveau2: 'Enfants › Jeux et jouets' });
  assert.deepEqual(categoriesNiveau2(ARBRE), [{ id: 16, nom: 'Femmes › Chaussures' }, { id: 1499, nom: 'Enfants › Jeux et jouets' }]);
  const liste = Array.from({ length: 10 }, (_, i) => i);
  const j1 = rotationDuJour(liste, 4, new Date('2026-12-11T10:00:00Z'));
  const j2 = rotationDuJour(liste, 4, new Date('2026-12-12T10:00:00Z'));
  assert.equal(j1.length, 4);
  assert.notDeepEqual(j1, j2);
  // en 3 jours, les 10 catégories sont toutes passées
  const vues = new Set([...j1, ...j2, ...rotationDuJour(liste, 4, new Date('2026-12-13T10:00:00Z'))]);
  assert.equal(vues.size, 10);
});

test('extraction de l’arbre depuis une page de recherche', () => {
  assert.deepEqual(extraireCatalogue(pageCatalogue([{ id: 1 }]), { avecArbre: true }).arbre, ARBRE);
  assert.equal(extraireCatalogue(pageCatalogue([{ id: 1 }])).arbre, null);
});

test('classement d’une annonce : catégorie précise si vérifiée, sinon celle du relevé', () => {
  const index = indexerArbre(ARBRE);
  assert.deepEqual(classer({ categorie_id: 1730, requete: 'Catégorie · Tout Vinted' }, index),
    { univers: 'Enfants', categorie: 'Enfants › Jeux et jouets', sousCategorie: 'Enfants › Jeux et jouets › Figurines' });
  assert.deepEqual(classer({ categorie_id: null, requete: 'Catégorie · Maison › Décoration' }, index),
    { univers: 'Maison', categorie: 'Maison › Décoration', sousCategorie: null });
  assert.equal(tranchePrix(7), '5 à 10 €');
  assert.equal(tranchePrix(250), '200 € et plus');
});

test('migration : une ancienne base reçoit la colonne categorie_id', () => {
  const chemin = join(mkdtempSync(join(tmpdir(), 'base-')), 'v.db');
  const ancienne = new DatabaseSync(chemin);
  ancienne.exec("CREATE TABLE annonces (pays TEXT, requete TEXT, id INTEGER, premiere_vue TEXT, derniere_vue TEXT, statut TEXT NOT NULL DEFAULT 'active', PRIMARY KEY (pays, requete, id))");
  ancienne.close();
  const db = ouvrirBase(chemin);
  assert.ok(db.prepare('PRAGMA table_info(annonces)').all().some((c) => c.name === 'categorie_id'));
  db.close();
});

test('tout Vinted de bout en bout : échantillon global + rotation, vérifié, classé par univers', async () => {
  const db = ouvrirBase(':memory:');
  const config = {
    limites: { pages_par_recherche: 1, erreurs_max: 3, verifications_max_par_jour: 0 },
    taux_change_eur: { EUR: 1 },
    pays: [{ code: 'fr', domaine: 'www.vinted.fr', actif: false }],
    recherches: [],
    decouverte: { pays: ['fr'], pages_global: 1, rotation_par_jour: 2, pages: 1, verifications: 20, part_global: 0.5, jalons_jours: [3], min_marque: 1, min_mot: 1, min_categorie: 1, min_sous_categorie: 1, categories: [] },
  };
  const item = (id, marque, titre) => ({ id, title: titre, url: `/items/${id}-x`, price: { amount: '12.00', currencyCode: 'EUR' }, itemBox: { firstLine: marque, secondLine: 'Bon état' } });
  const lots = {
    global: [item(1, 'Lego', 'Lego Star Wars'), item(2, 'Zara', 'Robe')],
    16: [item(3, 'Nike', 'Air Max')],
    1499: [item(4, 'Lego', 'Lego City'), item(5, 'Playmobil', 'Ferme')],
  };
  const categoriesAnnonces = { 1: 1730, 2: 2632, 3: 2632, 4: 1730, 5: 1730 };
  const vendues = new Set([1, 4]);
  let jour = 1;
  const f = fauxFetch((url) => {
    if (url.includes('/catalog')) {
      if (jour > 1) return reponse(200, pageCatalogue([item(100 + jour, 'X', 'autre')]));
      const cat = new URL(url).searchParams.get('catalog[]');
      return reponse(200, pageCatalogue(cat ? lots[cat] : lots.global));
    }
    const id = Number(url.match(/items\/(\d+)/)[1]);
    return reponse(200, pageAnnonce({ fermee: vendues.has(id), categorie: categoriesAnnonces[id] }));
  });
  const client = () => new ClientVinted({ userAgent: 't', fetchImpl: f, attendre: async () => {} });
  let arbreRecu = null;

  let res = await collecter({ db, config, client: client(), arbre: ARBRE, surArbre: (a) => { arbreRecu = a; }, maintenant: () => new Date('2026-12-11T09:00:00Z') });
  assert.equal(res.releves, 3);
  assert.deepEqual(arbreRecu, ARBRE);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM annonces WHERE requete = ?').get(REQUETE_GLOBALE).n, 2);
  assert.ok(db.prepare("SELECT 1 FROM annonces WHERE requete = 'Catégorie · Enfants › Jeux et jouets'").get());

  jour = 4;
  res = await collecter({ db, config, client: client(), arbre: ARBRE, maintenant: () => new Date('2026-12-14T09:30:00Z') });
  assert.equal(res.verifiees, 5);
  assert.equal(db.prepare('SELECT categorie_id c FROM annonces WHERE id = 4').get().c, 1730);

  const dec = calculerDecouverte(db, config, indexerArbre(ARBRE));
  assert.equal(dec.univers[0].cle, 'Enfants');
  assert.ok(Math.abs(dec.univers[0].taux - 2 / 3) < 1e-9);
  assert.equal(dec.sousCategories[0].cle, 'Enfants › Jeux et jouets › Figurines');
  assert.equal(dec.marques[0].cle, 'Lego');
  assert.equal(dec.marques[0].taux, 1);

  const html = genererRapport(db, config, new Date('2026-12-14T10:00:00Z'), { index: indexerArbre(ARBRE) });
  assert.ok(html.indexOf('id="tab-vinted"') < html.indexOf('id="tab-autres"'));
  assert.ok(html.includes('Ce qui se vend sur Vinted'));
  assert.ok(html.includes('Par tranche de prix'));
  assert.ok(html.includes('https://www.ebay.fr/sch/i.html?_nkw=Lego&amp;LH_Sold=1'));
});

test('tendances Google : lecture du flux et refus sans erreur', async () => {
  const xml = `<rss><channel><item><title>jeu &amp; console</title><ht:approx_traffic>2000+</ht:approx_traffic></item><item><title>série x</title></item></channel></rss>`;
  assert.deepEqual(lireFluxTendances(xml), [{ terme: 'jeu & console', trafic: '2000+' }, { terme: 'série x', trafic: null }]);
  const db = ouvrirBase(':memory:');
  assert.equal(await collecterTendancesGoogle({ db, userAgent: 't', fetchImpl: async () => new Response(xml, { status: 200 }) }), 2);
  assert.equal(await collecterTendancesGoogle({ db, userAgent: 't', fetchImpl: async () => new Response('', { status: 429 }) }), 0);
});
