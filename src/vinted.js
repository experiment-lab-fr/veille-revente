// Client HTTP minimal pour les pages publiques de Vinted (aucun compte connecté).
// Garde-fous : pause aléatoire entre chaque requête, budget de requêtes,
// arrêt immédiat au premier refus (401, 403, 429 ou page anti-robot).

import { extraireCatalogue, extraireAnnonce } from './page.js';

export class RefusError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'RefusError';
    this.status = status;
  }
}

export class BudgetError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BudgetError';
  }
}

const STATUTS_REFUS = new Set([401, 403, 429]);

export class ClientVinted {
  constructor({
    userAgent,
    pauseMinS = 3,
    pauseMaxS = 8,
    budget = 200,
    fetchImpl = globalThis.fetch,
    attendre = (ms) => new Promise((r) => setTimeout(r, ms)),
    journal = () => {},
  } = {}) {
    if (pauseMinS < 3) throw new Error('pause_min_s doit être au moins 3 secondes');
    this.userAgent = userAgent;
    this.pauseMinS = pauseMinS;
    this.pauseMaxS = Math.max(pauseMaxS, pauseMinS);
    this.budget = budget;
    this.fetchImpl = fetchImpl;
    this.attendre = attendre;
    this.journal = journal;
    this.requetes = 0;
    this.cookies = new Map();
    this.premiere = true;
  }

  async _get(url) {
    if (this.requetes >= this.budget) {
      throw new BudgetError(`Budget de ${this.budget} requêtes atteint`);
    }
    if (!this.premiere) {
      const ms = (this.pauseMinS + Math.random() * (this.pauseMaxS - this.pauseMinS)) * 1000;
      await this.attendre(ms);
    }
    this.premiere = false;
    this.requetes++;

    const hote = new URL(url).host;
    const headers = {
      'User-Agent': this.userAgent,
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
    };
    const cookie = this.cookies.get(hote);
    if (cookie) headers.Cookie = cookie;

    const res = await this.fetchImpl(url, { headers, redirect: 'manual' });
    this.journal(`GET ${url} -> ${res.status}`);
    this._garderCookies(hote, res);
    if (STATUTS_REFUS.has(res.status)) {
      await res.arrayBuffer().catch(() => {});
      throw new RefusError(`Refus HTTP ${res.status} sur ${url}`, res.status);
    }
    return res;
  }

  _garderCookies(hote, res) {
    const nouveaux = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    if (!nouveaux.length) return;
    const jar = new Map((this.cookies.get(hote) ?? '').split('; ').filter(Boolean).map((c) => [c.split('=')[0], c]));
    for (const c of nouveaux) {
      const paire = c.split(';')[0].trim();
      if (paire) jar.set(paire.split('=')[0], paire);
    }
    this.cookies.set(hote, [...jar.values()].join('; '));
  }

  /** Page de résultats publique, plus récentes d'abord. */
  async rechercher(domaine, texte, { page = 1, params = {}, avecArbre = false } = {}) {
    const url = new URL(`https://${domaine}/catalog`);
    if (texte) url.searchParams.set('search_text', texte);
    url.searchParams.set('order', 'newest_first');
    if (page > 1) url.searchParams.set('page', String(page));
    for (const [k, v] of Object.entries(params ?? {})) url.searchParams.set(k, String(v));

    const res = await this._get(url.toString());
    const html = await res.text();
    if (res.status !== 200) throw new Error(`Recherche « ${texte} » sur ${domaine} : HTTP ${res.status}`);
    const cat = extraireCatalogue(html, { avecArbre });
    if (!cat) throw new RefusError('Page de recherche sans données de catalogue : vérification anti-robot probable, ou format de page changé', res.status);
    return cat;
  }

  /** Page publique d'une annonce → { resultat: active | reservee | vendue | retiree, favoris }. */
  async verifierAnnonce(domaine, chemin) {
    let url = chemin.startsWith('http') ? chemin : `https://${domaine}${chemin.startsWith('/') ? '' : '/'}${chemin}`;
    for (let saut = 0; saut < 2; saut++) {
      const res = await this._get(url);
      if (res.status === 404 || res.status === 410) {
        await res.arrayBuffer().catch(() => {});
        return { resultat: 'retiree', favoris: null, categorieId: null };
      }
      if (res.status >= 300 && res.status < 400) {
        await res.arrayBuffer().catch(() => {});
        const loc = res.headers.get('location');
        // redirection hors d'une page d'annonce : l'annonce n'existe plus
        if (!loc || !/\/items\/\d+/.test(loc)) return { resultat: 'retiree', favoris: null, categorieId: null };
        url = new URL(loc, url).toString();
        continue;
      }
      const html = await res.text();
      if (res.status !== 200) throw new Error(`Annonce ${url} : HTTP ${res.status}`);
      const info = extraireAnnonce(html);
      if (!info) throw new Error(`Annonce ${url} : page sans données lisibles`);
      const resultat = info.fermee ? 'vendue' : info.masquee ? 'retiree' : info.reservee ? 'reservee' : 'active';
      return { resultat, favoris: info.favoris, categorieId: info.categorieId };
    }
    throw new Error(`Annonce ${chemin} : trop de redirections`);
  }
}
