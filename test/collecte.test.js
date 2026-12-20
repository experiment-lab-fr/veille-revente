import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ouvrirBase } from '../src/db.js';
import { ClientVinted } from '../src/vinted.js';
import { collecter } from '../src/collecte.js';
import { normaliserAnnonce } from '../src/parse.js';
import { extraireCatalogue, extraireAnnonce } from '../src/page.js';
import { appliquerReleve } from '../src/suivi.js';
import { choisirAVerifier } from '../src/verification.js';
import { pageCatalogue, pageAnnonce, reponse, fauxFetch } from './aides.js';

const config = {
  limites: { pages_par_recherche: 2, erreurs_max: 3, verifications_max_par_jour: 0 },
  taux_change_eur: { EUR: 1, PLN: 0.25 },
  pays: [{ code: 'fr', domaine: 'www.vinted.fr', actif: true }, { code: 'de', domaine: 'www.vinted.de', actif: true }],
  recherches: [{ nom: 'Samba', recherche: 'adidas samba' }, { nom: 'Nuptse', recherche: 'nuptse' }],
};
const item = (id, extra = {}) => ({ id, title: `t${id}`, url: `/items/${id}-x`, favouriteCount: 2, price: { amount: '30.00', currencyCode: 'EUR' }, itemBox: { firstLine: 'adidas', secondLine: '42 · Très bon état' }, user: { id: 99, login: 'vendeur' }, ...extra });
const client = (fetchImpl, extra = {}) => new ClientVinted({ userAgent: 'test', fetchImpl, attendre: async () => {}, ...extra });

test('extraction d’une page de recherche', () => {
  const cat = extraireCatalogue(pageCatalogue([item(11), item(10, { isPromoted: true })], { total: 960, pages: 10 }));
  assert.equal(cat.items.length, 2);
  assert.equal(cat.total, 960);
  assert.equal(cat.pages, 10);
  assert.equal(extraireCatalogue('<html>captcha</html>'), null);
});

test('extraction d’une page d’annonce', () => {
  assert.deepEqual(extraireAnnonce(pageAnnonce({ fermee: true, favoris: 12 })),
    { categorieId: 2632, fermee: true, reservee: false, achetable: false, masquee: false, favoris: 12 });
  assert.equal(extraireAnnonce('<html></html>'), null);
});

test('normaliserAnnonce : format page, aucune donnée vendeur, conversion de devise', () => {
  const a = normaliserAnnonce(item(42, { price: { amount: '100.00', currencyCode: 'PLN' }, isPromoted: true }), config.taux_change_eur);
  assert.equal(a.prix_eur, 25);
  assert.equal(a.marque, 'adidas');
  assert.equal(a.taille, '42');
  assert.equal(a.etat, 'Très bon état');
  assert.equal(a.promue, true);
  assert.ok(!JSON.stringify(a).includes('vendeur'));
  assert.deepEqual(Object.keys(a).sort(), ['devise', 'etat', 'favoris', 'id', 'marque', 'prix', 'prix_eur', 'promue', 'taille', 'titre', 'url']);
});

test('pause de 3 à 8 s imposée entre deux requêtes', async () => {
  const pauses = [];
  const c = client(fauxFetch(() => reponse(200, pageCatalogue([item(1)]))), { attendre: async (ms) => pauses.push(ms) });
  await c.rechercher('www.vinted.fr', 'x');
  await c.rechercher('www.vinted.fr', 'y');
  await c.rechercher('www.vinted.fr', 'z');
  assert.equal(pauses.length, 2);
  assert.ok(pauses.every((ms) => ms >= 3000 && ms <= 8000));
  assert.throws(() => new ClientVinted({ pauseMinS: 1 }));
});

test('cookies reçus renvoyés aux requêtes suivantes du même site', async () => {
  const f = fauxFetch(() => reponse(200, pageCatalogue([item(1)])));
  const c = client(f);
  await c.rechercher('www.vinted.fr', 'x');
  await c.rechercher('www.vinted.fr', 'y');
  assert.equal(f.appels[0].options.headers.Cookie, undefined);
  assert.equal(f.appels[1].options.headers.Cookie, 'session=abc');
});

test('collecte normale : un relevé par pays et recherche', async () => {
  const db = ouvrirBase(':memory:');
  const f = fauxFetch(() => reponse(200, pageCatalogue([item(11), item(10)], { total: 345, pages: 1 })));
  const res = await collecter({ db, config, client: client(f) });
  assert.equal(res.statut, 'ok');
  assert.equal(res.releves, 4);
  assert.equal(f.appels.length, 4);
  assert.ok(f.appels[0].url.startsWith('https://www.vinted.fr/catalog?search_text=adidas+samba&order=newest_first'));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM annonces').get().n, 8);
  assert.equal(db.prepare('SELECT total_catalogue t FROM releves LIMIT 1').get().t, 345);
});

test('arrêt net au premier 403, sans aucune requête supplémentaire', async () => {
  const db = ouvrirBase(':memory:');
  const f = fauxFetch((url, n) => (n === 3 ? reponse(403, 'blocked') : reponse(200, pageCatalogue([item(n)]))));
  const res = await collecter({ db, config, client: client(f) });
  assert.equal(res.statut, 'arret_refus');
  assert.equal(f.appels.length, 3);
  assert.equal(db.prepare('SELECT statut FROM runs').get().statut, 'arret_refus');
});

test('429 (trop de requêtes) = refus', async () => {
  const db = ouvrirBase(':memory:');
  const f = fauxFetch(() => reponse(429, ''));
  const res = await collecter({ db, config, client: client(f) });
  assert.equal(res.statut, 'arret_refus');
  assert.equal(f.appels.length, 1);
});

test('une page anti-robot servie en 200 est traitée comme un refus', async () => {
  const db = ouvrirBase(':memory:');
  const f = fauxFetch(() => reponse(200, '<html>captcha</html>'));
  const res = await collecter({ db, config, client: client(f) });
  assert.equal(res.statut, 'arret_refus');
  assert.equal(f.appels.length, 1);
});

test('budget atteint : arrêt propre', async () => {
  const db = ouvrirBase(':memory:');
  const f = fauxFetch(() => reponse(200, pageCatalogue([item(1)], { pages: 3 })));
  const res = await collecter({ db, config, client: client(f, { budget: 3 }) });
  assert.equal(res.statut, 'arret_budget');
  assert.equal(f.appels.length, 3);
});

test('erreurs serveur : on continue puis on s’arrête après erreurs_max', async () => {
  const db = ouvrirBase(':memory:');
  const f = fauxFetch(() => reponse(500, 'oups'));
  const res = await collecter({ db, config, client: client(f) });
  assert.equal(res.statut, 'arret_erreurs');
  assert.equal(res.erreurs, 3);
  assert.equal(f.appels.length, 3);
});

// --- vérifications ---

function baseAvecCohorte() {
  const db = ouvrirBase(':memory:');
  const a = (id) => normaliserAnnonce(item(id), config.taux_change_eur);
  appliquerReleve(db, { pays: 'fr', requete: 'Samba', date: '2026-12-01T08:00:00.000Z', annonces: [a(1)], source: 't' });
  appliquerReleve(db, { pays: 'fr', requete: 'Samba', date: '2026-12-02T08:00:00.000Z', annonces: [a(4), a(3), a(2), a(1)], source: 't' });
  return db;
}

test('choix des annonces à vérifier : cohorte seulement, au jalon dû', () => {
  const db = baseAvecCohorte();
  // 1 vue au premier relevé : hors cohorte ; 2-4 apparues le 2/12
  assert.equal(choisirAVerifier(db, { maintenant: new Date('2026-12-02T20:00:00Z'), limite: 10 }).length, 0);
  const choix = choisirAVerifier(db, { maintenant: new Date('2026-12-03T09:00:00Z'), limite: 10 });
  assert.deepEqual(choix.map((c) => c.id).sort(), [2, 3, 4]);
  assert.equal(choix[0].jalon, 1);
  assert.equal(choisirAVerifier(db, { maintenant: new Date('2026-12-03T09:00:00Z'), limite: 2 }).length, 2);
});

test('vérifications : vendue, retirée (404), retirée (redirection), en ligne', async () => {
  const db = baseAvecCohorte();
  const f = fauxFetch((url) => {
    if (url.includes('/catalog')) return reponse(200, pageCatalogue([item(9)]));
    if (url.includes('/items/2-')) return reponse(200, pageAnnonce({ fermee: true }));
    if (url.includes('/items/3-')) return reponse(404, '');
    if (url.includes('/items/4-')) return reponse(307, null, { location: '/catalog' });
    return reponse(200, pageAnnonce());
  });
  const res = await collecter({
    db, config: { ...config, pays: [config.pays[0]], recherches: [config.recherches[1]] }, client: client(f),
    verifications: 10, maintenant: () => new Date('2026-12-03T09:00:00Z'),
  });
  assert.equal(res.statut, 'ok');
  assert.equal(res.verifiees, 3);
  const st = (id) => db.prepare("SELECT statut, motif FROM annonces WHERE requete='Samba' AND id=?").get(id);
  assert.deepEqual({ ...st(2) }, { statut: 'disparue', motif: 'vendue' });
  assert.deepEqual({ ...st(3) }, { statut: 'disparue', motif: 'retiree' });
  assert.deepEqual({ ...st(4) }, { statut: 'disparue', motif: 'retiree' });
  assert.equal(db.prepare('SELECT verifications v FROM runs').get().v, 3);
});

test('vérification : redirection vers l’URL complète de l’annonce suivie', async () => {
  const f = fauxFetch((url) => (url.endsWith('/items/5')
    ? reponse(307, null, { location: 'https://www.vinted.fr/items/5-samba' })
    : reponse(200, pageAnnonce({ reservee: true, favoris: 8 }))));
  const res = await client(f).verifierAnnonce('www.vinted.fr', '/items/5');
  assert.deepEqual(res, { resultat: 'reservee', favoris: 8, categorieId: 2632 });
  assert.equal(f.appels.length, 2);
});
