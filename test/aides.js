// Fabrique de fausses pages Vinted (même structure que les vraies) pour les tests.

const script = (flux) => `<script>self.__next_f.push([1,${JSON.stringify(flux)}])</script>`;

export const ARBRE = [
  { id: 1904, title: 'Femmes', catalogs: [{ id: 16, title: 'Chaussures', catalogs: [{ id: 2632, title: 'Baskets', catalogs: [] }] }] },
  { id: 1193, title: 'Enfants', catalogs: [{ id: 1499, title: 'Jeux et jouets', catalogs: [{ id: 1730, title: 'Figurines', catalogs: [] }] }] },
];

export function pageCatalogue(items, { total = 345, pages = 1, arbre = ARBRE } = {}) {
  const liste = items.map((it) => ({ id: it.id, productItem: { isPromoted: false, ...it }, catalogTracking: { ownerId: 1 } }));
  const flux = `2:["$","$L1",null,{"catalogTree":${JSON.stringify(arbre)}}]\n5:["$","div",null,{"items":${JSON.stringify(liste)},"pagination":{"current_page":1,"per_page":96,"time":1,"total_entries":${total},"total_pages":${pages}},"x":1}]\n`;
  // le flux est coupé en deux blocs, comme sur le vrai site
  const milieu = Math.floor(flux.length / 2);
  return `<html><body>${script(flux.slice(0, milieu))}${script(flux.slice(milieu))}</body></html>`;
}

export function pageAnnonce({ fermee = false, reservee = false, masquee = false, favoris = 3, categorie = 2632 } = {}) {
  const flux = `a1:{"breadcrumbs":[{"title":"Baskets","url":"/catalog/${categorie}-x"}],"catalog_id":"${categorie}","item_id":"1"}\nb5:["$","$L1",null,{"data":{"is_closed":${fermee},"item_id":"1"}}]\nc1:{"can_buy":${!fermee},"is_hidden":${masquee},"is_reserved":${reservee},"favourite_count":${favoris}}\n`;
  return `<html>${script(flux)}</html>`;
}

export function reponse(status, corps, { type = 'text/html; charset=utf-8', location } = {}) {
  const headers = { 'content-type': type, 'set-cookie': 'session=abc; Path=/' };
  if (location) headers.location = location;
  return new Response(status >= 300 && status < 400 ? null : corps, { status, headers });
}

export function fauxFetch(regle) {
  const appels = [];
  const f = async (url, options) => {
    appels.push({ url, options });
    return regle(url, appels.length);
  };
  f.appels = appels;
  return f;
}
