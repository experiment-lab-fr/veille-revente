// Saisonnalité : consultations mensuelles des articles Wikipédia (API publique officielle de Wikimedia)
// sur ~5 ans, comme indicateur de l'intérêt du public pour un produit au fil des mois.
// Peu de requêtes (une par terme, une fois par mois), pauses de 3 à 8 s, arrêt au premier refus.

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export const nomMois = (m) => MOIS[m];
export const nomTerme = (article) => decodeURIComponent(article).replace(/_/g, ' ').replace(/\s*\(.*\)\s*$/, '').replace(/%26/g, '&');

const moisIso = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
const aleatoire = (min, max) => min + Math.random() * (max - min);

export async function collecterSaisons({
  db, termes = [], parJour = 15, userAgent = 'veille-revente/1.0', fetchImpl = globalThis.fetch, journal = () => {},
  maintenant = new Date(), pause = [3000, 8000], dormir = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  const aujourdhui = maintenant.toISOString().slice(0, 10);
  const limite = new Date(maintenant.getTime() - 30 * 86_400_000).toISOString().slice(0, 10);
  const maj = new Map(db.prepare('SELECT terme, date FROM saisonnalite_maj').all().map((r) => [r.terme, r.date]));
  const aFaire = termes.filter((t) => !maj.has(t.terme) || maj.get(t.terme) < limite)
    .sort((a, b) => (maj.get(a.terme) ?? '').localeCompare(maj.get(b.terme) ?? '')).slice(0, parJour);
  if (!aFaire.length) { journal('Saisonnalité : rien à relever aujourd\'hui'); return 0; }

  const fin = new Date(Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth(), 1)); // mois en cours exclu (incomplet)
  const debut = new Date(Date.UTC(fin.getUTCFullYear() - 5, fin.getUTCMonth(), 1));
  const ts = (d) => `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}0100`;
  const insere = db.prepare('INSERT OR REPLACE INTO saisonnalite (terme, mois, vues) VALUES (?, ?, ?)');
  const marque = db.prepare('INSERT OR REPLACE INTO saisonnalite_maj (terme, date, statut) VALUES (?, ?, ?)');
  let faits = 0;
  for (const [i, t] of aFaire.entries()) {
    if (i > 0) await dormir(aleatoire(...pause));
    const url = `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/fr.wikipedia/all-access/user/${t.terme}/monthly/${ts(debut)}/${ts(fin)}`;
    try {
      const res = await fetchImpl(url, { headers: { 'User-Agent': userAgent, Accept: 'application/json' } });
      journal(`GET ${url} -> ${res.status}`);
      if (res.status === 404) { marque.run(t.terme, aujourdhui, 'introuvable'); continue; }
      if (res.status !== 200) { journal(`Saisonnalité : refus ou erreur HTTP ${res.status}, arrêt pour aujourd'hui`); break; }
      const items = (await res.json()).items ?? [];
      for (const it of items) insere.run(t.terme, `${it.timestamp.slice(0, 4)}-${it.timestamp.slice(4, 6)}`, it.views);
      marque.run(t.terme, aujourdhui, 'ok');
      faits++;
    } catch (e) { journal(`Saisonnalité : ${e.message}, arrêt pour aujourd'hui`); break; }
  }
  journal(`Saisonnalité : ${faits} terme(s) relevé(s)`);
  return faits;
}

/** Indice saisonnier par mois (1 = moyenne), mois de pic et conseil d'achat / de vente. */
export function calculerSaisons(db, termes = [], maintenant = new Date()) {
  const courant = maintenant.getUTCMonth();
  const res = [];
  for (const t of termes) {
    const lignes = db.prepare('SELECT mois, vues FROM saisonnalite WHERE terme = ? ORDER BY mois').all(t.terme);
    if (lignes.length < 24) continue;
    const parAn = new Map();
    for (const l of lignes) { const a = l.mois.slice(0, 4); if (!parAn.has(a)) parAn.set(a, []); parAn.get(a).push(l); }
    const somme = Array(12).fill(0), n = Array(12).fill(0);
    for (const ls of parAn.values()) {
      if (ls.length < 10) continue;
      const moy = ls.reduce((s, l) => s + l.vues, 0) / ls.length;
      if (!moy) continue;
      for (const l of ls) { const m = Number(l.mois.slice(5)) - 1; somme[m] += l.vues / moy; n[m]++; }
    }
    if (n.some((x) => x === 0)) continue;
    const indice = somme.map((s, m) => Math.round((s / n[m]) * 100) / 100);
    const pic = indice.indexOf(Math.max(...indice));
    const creux = indice.indexOf(Math.min(...indice));
    const dernier12 = lignes.slice(-12).reduce((s, l) => s + l.vues, 0);
    const avant12 = lignes.slice(-24, -12).reduce((s, l) => s + l.vues, 0);
    // meilleur mois de revente dans les 2 à 6 mois à venir
    let prochain = null;
    for (let k = 2; k <= 6; k++) { const m = (courant + k) % 12; if (!prochain || indice[m] > indice[prochain.m]) prochain = { m, k }; }
    let conseil = null;
    if (indice[courant] >= 1.25) conseil = 'vendre';
    else if (prochain && indice[prochain.m] >= 1.3 && indice[courant] <= 0.9) conseil = 'acheter';
    res.push({
      terme: t.terme, nom: nomTerme(t.terme), groupe: t.groupe ?? '', indice, pic, creux, maintenant: indice[courant],
      evolution_annuelle: avant12 ? Math.round((dernier12 / avant12 - 1) * 100) / 100 : null,
      conseil, mois_conseille: conseil === 'acheter' ? prochain.m : null,
    });
  }
  return res.sort((a, b) => (a.conseil ? 0 : 1) - (b.conseil ? 0 : 1) || a.nom.localeCompare(b.nom, 'fr'));
}
