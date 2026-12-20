// Transforme une annonce brute (page de recherche Vinted, ou ancienne API JSON) en ligne
// de la table `annonces`. On ne garde volontairement AUCUN champ lié au vendeur.

export function normaliserAnnonce(raw, taux = {}) {
  if (!raw || raw.id == null) return null;
  const id = Number(raw.id);
  if (!Number.isSafeInteger(id)) return null;

  let prix = null;
  let devise = null;
  if (raw.price && typeof raw.price === 'object') {
    prix = toNumber(raw.price.amount);
    devise = raw.price.currencyCode ?? raw.price.currency_code ?? null;
  } else if (raw.price != null) {
    prix = toNumber(raw.price);
    devise = raw.currency ?? raw.currency_code ?? null;
  }
  const t = devise ? taux[devise] : undefined;
  const prixEur = prix != null && typeof t === 'number' ? arrondi(prix * t) : null;

  // format page : itemBox.secondLine = « 39 · Bon état »
  const ligne2 = typeof raw.itemBox?.secondLine === 'string' ? raw.itemBox.secondLine.split('·').map((s) => s.trim()) : [];
  const tailleBox = ligne2.length >= 2 ? ligne2[0] : null;
  const etatBox = ligne2.length >= 1 ? ligne2[ligne2.length - 1] : null;

  const favoris = toNumber(raw.favouriteCount ?? raw.favourite_count ?? raw.favorite_count);

  return {
    id,
    titre: texte(raw.title),
    marque: texte(raw.brand_title ?? raw.brand?.title ?? raw.itemBox?.firstLine),
    taille: texte(raw.size_title ?? (typeof raw.size === 'string' ? raw.size : raw.size?.title) ?? tailleBox),
    etat: texte(raw.status ?? raw.item_status ?? etatBox),
    url: texte(raw.url),
    devise,
    prix,
    prix_eur: prixEur,
    favoris: favoris == null ? null : Math.round(favoris),
    promue: Boolean(raw.isPromoted ?? raw.promoted ?? false),
  };
}

/** Ancienne API JSON (fichiers importés à la main). */
export function extraireReponse(json) {
  const items = Array.isArray(json?.items) ? json.items : [];
  const total = toNumber(json?.pagination?.total_entries);
  const pages = toNumber(json?.pagination?.total_pages);
  return { items, total: total == null ? null : Math.round(total), pages };
}

function toNumber(v) {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function texte(v) {
  if (v == null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}

function arrondi(n) {
  return Math.round(n * 100) / 100;
}
