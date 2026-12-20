// Extraction des données intégrées aux pages publiques de Vinted (Next.js).
// Les données sont dans des blocs `self.__next_f.push([1,"..."])` : on les recolle,
// puis on isole le JSON utile par appariement de crochets.

const BLOC = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;

export function extraireFlux(html) {
  let flux = '';
  for (const m of html.matchAll(BLOC)) {
    try {
      flux += JSON.parse(m[1]);
    } catch {
      // bloc illisible : on l'ignore
    }
  }
  return flux;
}

function finBloc(s, debut) {
  let profondeur = 0;
  let chaine = false;
  for (let i = debut; i < s.length; i++) {
    const c = s[i];
    if (chaine) {
      if (c === '\\') i++;
      else if (c === '"') chaine = false;
      continue;
    }
    if (c === '"') chaine = true;
    else if (c === '[' || c === '{') profondeur++;
    else if (c === ']' || c === '}') {
      profondeur--;
      if (profondeur === 0) return i;
    }
  }
  return -1;
}

function lireJsonA(s, debut) {
  const fin = finBloc(s, debut);
  if (fin < 0) return null;
  try {
    return JSON.parse(s.slice(debut, fin + 1));
  } catch {
    return null;
  }
}

/** Arbre des catégories intégré à une page Vinted, ou null. */
export function extraireArbreDuFlux(flux) {
  const cle = '"catalogTree":[';
  const i = flux.indexOf(cle);
  if (i < 0) return null;
  const arbre = lireJsonA(flux, i + cle.length - 1);
  return Array.isArray(arbre) && arbre.length ? arbre : null;
}

/** Page de recherche → { items (annonces brutes, dans l'ordre affiché), total, pages, arbre } ou null. */
export function extraireCatalogue(html, { avecArbre = false } = {}) {
  const flux = extraireFlux(html);
  const cle = '"pagination":{"current_page"';
  const iPag = flux.indexOf(cle);
  if (iPag < 0) return null;
  const pagination = lireJsonA(flux, iPag + '"pagination":'.length);
  const iItems = flux.lastIndexOf('"items":[', iPag);
  const brut = iItems >= 0 ? lireJsonA(flux, iItems + '"items":'.length) : null;
  if (!pagination || !Array.isArray(brut)) return null;
  const items = brut.map((x) => x?.productItem ?? x).filter((x) => x && x.id != null);
  return {
    items,
    total: Number.isFinite(pagination.total_entries) ? pagination.total_entries : null,
    pages: Number.isFinite(pagination.total_pages) ? pagination.total_pages : null,
    arbre: avecArbre ? extraireArbreDuFlux(flux) : null,
  };
}

/** Page d'annonce → { fermee, reservee, achetable, masquee, favoris } ou null. */
export function extraireAnnonce(html) {
  const flux = extraireFlux(html);
  const booleen = (nom) => {
    const m = flux.match(new RegExp(`"${nom}":(true|false)`));
    return m ? m[1] === 'true' : null;
  };
  const fermee = booleen('is_closed');
  if (fermee == null) return null;
  const fav = flux.match(/"favourite_count":(\d+)/);
  const cat = flux.match(/"catalog_id":"?(\d+)/);
  return {
    categorieId: cat ? Number(cat[1]) : null,
    fermee,
    reservee: booleen('is_reserved'),
    achetable: booleen('can_buy'),
    masquee: booleen('is_hidden'),
    favoris: fav ? Number(fav[1]) : null,
  };
}
