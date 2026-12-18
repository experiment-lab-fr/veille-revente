// Tendances de recherche Google du jour en France (flux RSS public « Trending now »).
// Une seule requête par jour. En cas de refus ou d'erreur, la source est simplement sautée.

const URL_FLUX = (geo) => `https://trends.google.com/trending/rss?geo=${geo}`;

export function lireFluxTendances(xml) {
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const titre = m[1].match(/<title>([\s\S]*?)<\/title>/)?.[1];
    if (!titre) continue;
    items.push({
      terme: decoder(titre.replace(/^<!\[CDATA\[|\]\]>$/g, '').trim()),
      trafic: m[1].match(/<ht:approx_traffic>([\s\S]*?)<\/ht:approx_traffic>/)?.[1]?.trim() ?? null,
    });
  }
  return items;
}

function decoder(s) {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

export async function collecterTendancesGoogle({ db, userAgent, geo = 'FR', fetchImpl = globalThis.fetch, journal = () => {}, maintenant = new Date() }) {
  try {
    const res = await fetchImpl(URL_FLUX(geo), { headers: { 'User-Agent': userAgent, Accept: 'application/rss+xml, application/xml' } });
    journal(`GET ${URL_FLUX(geo)} -> ${res.status}`);
    if (res.status !== 200) {
      journal(`Tendances Google : refus ou erreur HTTP ${res.status}, source sautée aujourd'hui`);
      return 0;
    }
    const items = lireFluxTendances(await res.text());
    const jour = maintenant.toISOString().slice(0, 10);
    const st = db.prepare('INSERT OR REPLACE INTO tendances_google (date, terme, trafic) VALUES (?, ?, ?)');
    for (const it of items) st.run(jour, it.terme, it.trafic);
    journal(`Tendances Google : ${items.length} recherches du jour enregistrées`);
    return items.length;
  } catch (e) {
    journal(`Tendances Google : ${e.message}, source sautée aujourd'hui`);
    return 0;
  }
}

export function dernieresTendancesGoogle(db) {
  const d = db.prepare('SELECT MAX(date) AS d FROM tendances_google').get().d;
  if (!d) return { date: null, items: [] };
  return { date: d, items: db.prepare('SELECT terme, trafic FROM tendances_google WHERE date = ?').all(d) };
}
