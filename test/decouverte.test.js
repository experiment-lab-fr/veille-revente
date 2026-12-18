import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ouvrirBase } from '../src/db.js';
import { ClientVinted } from '../src/vinted.js';
import { collecter } from '../src/collecte.js';
import { wilsonBas, motsCles, calculerDecouverte } from '../src/decouverte.js';
import { choisirAVerifier } from '../src/verification.js';
import { genererRapport } from '../src/rapport.js';
import { pageCatalogue, pageAnnonce, reponse, fauxFetch } from './aides.js';

test('borne de Wilson : prudente sur les petits effectifs', () => {
  assert.equal(wilsonBas(0, 0), 0);
  assert.ok(wilsonBas(3, 3) < 0.5);
  assert.ok(wilsonBas(60, 80) > wilsonBas(5, 5));
  assert.ok(Math.abs(wilsonBas(50, 100) - 0.4038) < 0.001);
});

test('mots-clés : sans marque, sans mots vides ni nombres', () => {
  assert.deepEqual(motsCles('Nike Air Force 1 blanche taille 42 très bon état', 'Nike'), ['air', 'force', 'blanche']);
  assert.deepEqual(motsCles('Samba OG Samba', 'adidas'), ['samba']);
});

const config = {
  limites: { pages_par_recherche: 1, erreurs_max: 3, verifications_max_par_jour: 0 },
  taux_change_eur: { EUR: 1 },
  pays: [{ code: 'fr', domaine: 'www.vinted.fr', actif: false }],
  recherches: [],
  decouverte: { pays: ['fr'], pages: 1, verifications: 50, jalons_jours: [3], min_marque: 2, min_mot: 2, categories: [{ nom: 'Baskets femme', id: 2632 }] },
};
const item = (id, marque, titre) => ({ id, title: titre, url: `/items/${id}-x`, favouriteCount: 1, price: { amount: '40.00', currencyCode: 'EUR' }, itemBox: { firstLine: marque, secondLine: '38 · Bon état' } });

test('découverte de bout en bout : catégories relevées, vérifiées à J+3, classées par marque', async () => {
  const db = ouvrirBase(':memory:');
  const annonces = [
    item(1, 'Adidas', 'Samba OG blanche'), item(2, 'Adidas', 'Samba noire'), item(3, 'Adidas', 'Samba OG'),
    item(4, 'Kiabi', 'Baskets blanches'), item(5, 'Kiabi', 'Baskets roses'), item(6, 'Kiabi', 'Baskets basses'),
  ];
  const vendues = new Set([1, 2, 3, 4]);
  let jour = 1;
  const f = fauxFetch((url) => {
    // sur une vraie catégorie, les annonces du jour 1 ont quitté la première page depuis longtemps
    if (url.includes('/catalog')) return reponse(200, pageCatalogue(jour === 1 ? annonces : [item(7, 'Zara', 'Bottines'), item(8, 'Zara', 'Mocassins')]));
    const id = Number(url.match(/items\/(\d+)/)[1]);
    return reponse(200, pageAnnonce({ fermee: vendues.has(id) }));
  });
  const client = () => new ClientVinted({ userAgent: 't', fetchImpl: f, attendre: async () => {} });

  // jour 1 : relevé de la catégorie, rien à vérifier encore
  let res = await collecter({ db, config, client: client(), maintenant: () => new Date('2026-12-11T09:00:00Z') });
  assert.equal(res.releves, 1);
  assert.equal(res.verifiees, 0);
  assert.ok(f.appels[0].url.includes('catalog%5B%5D=2632'));
  assert.ok(!f.appels[0].url.includes('search_text'));
  assert.ok(genererRapport(db, config, new Date('2026-12-11T10:00:00Z')).includes('Les premiers résultats de ventes arrivent à partir du 15 décembre'));

  // jour 4 : les 6 annonces ont 3 jours, on les vérifie
  jour = 4;
  res = await collecter({ db, config, client: client(), maintenant: () => new Date('2026-12-14T09:30:00Z') });
  assert.equal(res.verifiees, 6);

  const dec = calculerDecouverte(db, config);
  assert.equal(dec.total, 6);
  assert.ok(Math.abs(dec.tauxGlobal - 4 / 6) < 1e-9);
  assert.equal(dec.marques[0].cle, 'Adidas');
  assert.equal(dec.marques[0].taux, 1);
  assert.equal(dec.mots[0].cle, 'samba');

  const html = genererRapport(db, config, new Date('2026-12-14T10:00:00Z'));
  assert.ok(html.includes('Marques qui se vendent le mieux'));
  assert.ok(html.includes('Adidas'));
});

test('vérification sautée si son jalon est dépassé depuis plus de 2 jours', () => {
  const db = ouvrirBase(':memory:');
  db.prepare(`INSERT INTO releves (pays, requete, date, source) VALUES ('fr', 'Catégorie · X', '2026-12-01T00:00:00Z', 't')`).run();
  db.prepare(`INSERT INTO annonces (pays, requete, id, url, premiere_vue, derniere_vue) VALUES ('fr', 'Catégorie · X', 1, '/items/1', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')`).run();
  const choisir = (d) => choisirAVerifier(db, { maintenant: new Date(d), limite: 10, jalons: [3], toutes: true });
  assert.equal(choisir('2026-12-03T12:00:00Z').length, 0);
  assert.equal(choisir('2026-12-03T23:00:00Z').length, 1); // moins de 6 h avant le jalon
  assert.equal(choisir('2026-12-05T00:00:00Z').length, 1);
  assert.equal(choisir('2026-12-06T12:00:00Z').length, 0);
});

test('panel : vérifiées à J+1 (résultat provisoire), puis revues à J+3 tant qu\'elles sont en ligne', async () => {
  const db = ouvrirBase(':memory:');
  const cfg = { ...config, decouverte: { ...config.decouverte, jalons_jours: [1, 3], min_resultats: 1 } };
  const annonces = [1, 2, 3, 4, 5, 6].map((i) => item(i, i <= 3 ? 'Adidas' : 'Kiabi', 'Baskets'));
  let vendues = new Set([1]);
  let jour = 1;
  const f = fauxFetch((url) => {
    if (url.includes('/catalog')) return reponse(200, pageCatalogue(jour === 1 ? annonces : [item(100 + jour, 'Zara', 'Bottines')]));
    const id = Number(url.match(/items\/(\d+)/)[1]);
    return reponse(200, pageAnnonce({ fermee: vendues.has(id) }));
  });
  const client = () => new ClientVinted({ userAgent: 't', fetchImpl: f, attendre: async () => {} });

  await collecter({ db, config: cfg, client: client(), maintenant: () => new Date('2026-12-11T09:00:00Z') });
  jour = 2;
  let res = await collecter({ db, config: cfg, client: client(), maintenant: () => new Date('2026-12-12T09:30:00Z') });
  assert.equal(res.verifiees, 6);
  let dec = calculerDecouverte(db, cfg);
  assert.equal(dec.jalon, 1);
  assert.equal(dec.provisoire, true);
  assert.equal(dec.total, 6);
  assert.ok(Math.abs(dec.tauxGlobal - 1 / 6) < 1e-9);

  // J+3 : seules les 5 encore en ligne sont revues ; l'annonce 1, vendue à J+1, compte aussi à J+3
  jour = 4;
  vendues = new Set([1, 2, 3, 4]);
  res = await collecter({ db, config: cfg, client: client(), maintenant: () => new Date('2026-12-14T09:30:00Z') });
  assert.equal(res.verifiees, 5 + 1); // les 5 du panel + l'annonce du jour 2 à son J+1
  dec = calculerDecouverte(db, cfg);
  assert.equal(dec.jalon, 3);
  assert.equal(dec.provisoire, false);
  assert.equal(dec.total, 6);
  assert.ok(Math.abs(dec.tauxGlobal - 4 / 6) < 1e-9);
});

test('vérification hors panel : compte à J+1, jamais à J+3', async () => {
  const { issueAuJalon } = await import('../src/decouverte.js');
  const horsPanel = [{ jalon: 1, resultat: 'vendue', panel: 0 }];
  assert.equal(issueAuJalon(horsPanel, 1), 1);
  assert.equal(issueAuJalon(horsPanel, 3), undefined);
  assert.equal(issueAuJalon([{ jalon: 1, resultat: 'vendue', panel: 1 }], 3), 1);
});

test('série par jour de mise en ligne', async () => {
  const { parJour } = await import('../src/decouverte.js');
  const s = parJour([
    { premiere_vue: '2026-12-10T08:00:00Z', vendu: 1 },
    { premiere_vue: '2026-12-10T09:00:00Z', vendu: 0 },
    { premiere_vue: '2026-12-11T09:00:00Z', vendu: 0 },
  ]);
  assert.deepEqual(s, [['2026-12-10', 2, 1], ['2026-12-11', 1, 0]]);
});

test('détail des ventes : sous-catégories et exemples vendus', async () => {
  const { detailVentes } = await import('../src/decouverte.js');
  const d = detailVentes([
    { sousCategorie: 'Maison › Linge de maison › Literie › Housses', vendu: 1, titre: 'Housse de couette', prix_eur: 12, favorisJ1: 3 },
    { sousCategorie: 'Maison › Linge de maison › Literie › Housses', vendu: 0, titre: 'Housse', prix_eur: 8 },
    { sousCategorie: 'Maison › Linge de maison › Rideaux', vendu: 0, titre: 'Rideau', prix_eur: 5 },
  ]);
  assert.deepEqual(d.sc, [['Literie › Housses', 2, 1], ['Rideaux', 1, 0]]);
  assert.deepEqual(d.vt, [['Housse de couette', 12, null]]);
});

test('vente par tranche de prix demandé', async () => {
  const { parTranchePrix } = await import('../src/decouverte.js');
  const ls = [5, 6, 8, 10, 12, 15, 20, 30].map((p, i) => ({ prix_eur: p, vendu: i < 3 ? 1 : 0, issues: { 1: i < 3 ? 1 : 0 } }));
  const t = parTranchePrix(ls);
  assert.equal(t.reduce((s, x) => s + x[2], 0), 8);
  assert.equal(t[0][0], 0);
  assert.equal(t.at(-1)[1], null);
  assert.equal(t[0][3], 2); // 5 et 6 € vendus dans la première tranche
});
