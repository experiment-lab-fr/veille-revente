// Rapport HTML à onglets : Vinted d'abord (isolé), puis les autres sources.
// Pour ajouter une source : écrire une fonction qui renvoie { id, titre, html } et l'ajouter à `onglets`.

import { calculerIndicateurs, historiserScores } from './indicateurs.js';
import { resumeTendance } from './tendances.js';
import { calculerDecouverte } from './decouverte.js';
import { dernieresTendancesGoogle } from './sources/google.js';

const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const eur = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const VIDE = '<span class="vide">–</span>';

const pct = (v) => (v == null ? VIDE : `${nf0.format(v * 100)} %`);
const evo = (v) => {
  if (v == null) return VIDE;
  const s = `${v > 0 ? '+' : ''}${nf0.format(v * 100)} %`;
  return `<span class="${v > 0.05 ? 'hausse' : v < -0.05 ? 'baisse' : ''}">${s}</span>`;
};
const euros = (v) => (v == null ? VIDE : eur.format(v));
const nombre = (v, f = nf0) => (v == null ? VIDE : f.format(v));
const catalogue = (l) => (l.concurrencePlafonnee ? `${nf0.format(l.concurrence)}+` : nombre(l.concurrence));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const dateFr = (d, opts = { day: 'numeric', month: 'long' }) => new Date(d).toLocaleDateString('fr-FR', opts);

// ---------- Onglet Vinted ----------

function tableDecouverte(lignes, titre, { categorie = true, global = null } = {}) {
  if (!lignes.length) return '<p class="doux">Pas encore assez d’annonces vérifiées pour ce tableau.</p>';
  return `<div class="tableau"><table>
<thead><tr><th>${titre}</th>${categorie ? '<th class="gauche">Catégorie principale</th>' : ''}
  <th>Vendues</th><th>Au moins (prudent)</th><th>Annonces vérifiées</th>
  <th>Prix médian vendu</th><th>Prix médian invendu</th><th>Favoris médians</th></tr></thead>
<tbody>
${lignes.map((l) => `<tr><td>${esc(l.cle)}</td>${categorie ? `<td class="gauche">${esc(l.categorie)}</td>` : ''}
  <td class="score ${global != null && l.tauxBas > global ? 'hausse' : ''}">${pct(l.taux)}</td><td>${pct(l.tauxBas)}</td><td>${nombre(l.n)}</td>
  <td>${euros(l.prixVendues)}</td><td>${euros(l.prixInvendues)}</td><td>${nombre(l.favoris)}</td></tr>`).join('\n')}
</tbody></table></div>`;
}

function sectionDecouverte(dec) {
  const intro = `<h2>Ce qui se vend sur Vinted</h2>
<p class="doux">Chaque jour, l'outil relève les annonces qui viennent d'être mises en ligne : un échantillon de tout Vinted, plus une série de grandes catégories en rotation (mode, enfants et jouets, maison, électronique, livres, loisirs, sport…). Il rouvre un échantillon ${dec.jalon} jours plus tard pour voir lesquelles sont vendues. Rien n'est choisi à l'avance. Zone Ouest du catalogue : France, Belgique, Allemagne, Italie, Espagne, Pays-Bas…</p>`;
  if (!dec.total) {
    const prevu = dec.debut ? dateFr(Date.parse(dec.debut) + (dec.jalon + 1) * 86_400_000) : null;
    return `${intro}<p class="alerte">${nombre(dec.observees)} annonces sont en observation. Les premiers résultats de ventes arrivent ${prevu ? `à partir du ${esc(prevu)}` : `${dec.jalon + 1} jours après la première collecte`}, puis se renforcent chaque jour.</p>`;
  }
  const g = dec.tauxGlobal;
  return `${intro}
<p>${nombre(dec.total)} annonces vérifiées : <strong>${pct(g)}</strong> vendues ou réservées en ${dec.jalon} jours, toutes catégories confondues (${nombre(dec.retirees)} retirées par leur vendeur, non comptées). <span class="hausse">En vert</span> : se vend nettement mieux que la moyenne, même avec l'estimation prudente.</p>
${dec.total < 500 ? '<p class="alerte">Moins de 500 annonces vérifiées : les classements sont encore indicatifs. Ils se stabilisent après 1 à 2 semaines de collecte.</p>' : ''}
<h3>Par univers</h3>
${tableDecouverte(dec.univers, 'Univers', { categorie: false, global: g })}
<h3>Catégories qui se vendent le mieux</h3>
${tableDecouverte(dec.categories, 'Catégorie', { categorie: false, global: g })}
<h3>Sous-catégories qui se vendent le mieux</h3>
${tableDecouverte(dec.sousCategories, 'Sous-catégorie', { categorie: false, global: g })}
<h3>Marques qui se vendent le mieux</h3>
<p class="doux">Triées par taux prudent (borne basse) : une marque vue 5 fois ne passe pas devant une marque vue 80 fois par chance.</p>
${tableDecouverte(dec.marques, 'Marque', { global: g })}
<h3>Mots-clés des titres qui se vendent le mieux</h3>
<p class="doux">Modèles, personnages, matières, styles qui reviennent dans les annonces vendues (la marque est retirée).</p>
${tableDecouverte(dec.mots, 'Mot-clé', { global: g })}
<h3>Par tranche de prix</h3>
<p class="doux">À quel prix les articles partent le plus vite, toutes catégories confondues.</p>
${tableDecouverte(dec.prix, 'Prix affiché', { categorie: false, global: g })}`;
}

function sectionRecherches(global, detail) {
  if (!global.length) return '';
  const ordre = new Map(global.map((l, i) => [l.requete, i]));
  const detailTrie = [...detail].sort((a, b) =>
    (ordre.get(a.requete) ?? 99) - (ordre.get(b.requete) ?? 99) || (b.score ?? -1) - (a.score ?? -1));
  return `<h2>Recherches suivies</h2>
<p class="doux">Modèles précis suivis chaque jour (config.json, clé « recherches ») : pour creuser une piste trouvée plus haut. Triés par score de tendance.</p>
<div class="tableau"><table>
<thead><tr>
  <th>Recherche</th><th class="gauche">Catégorie</th><th>Score /100</th><th>Évolution 7 j</th>
  <th>Partent en 7 j</th><th>Partent en 14 j</th><th>Délai médian (j)</th><th>Vendues / (vendues + retirées)</th>
  <th>Prix médian parti</th><th>Prix d'achat max</th><th>Favoris moyens</th><th>Annonces au catalogue</th>
  <th>Nouvelles / jour</th><th>Google Trends</th><th>Trends 4 sem.</th><th>Fiabilité</th>
</tr></thead>
<tbody>
${global.map((l) => `<tr>
  <td>${esc(l.requete)}</td><td class="gauche">${esc(l.categorie)}</td><td class="score">${nombre(l.score)}</td><td>${evo(l.evolution)}</td>
  <td>${pct(l.taux7)}</td><td>${pct(l.taux14)}</td><td>${nombre(l.delaiMedian, nf1)}</td><td>${pct(l.partVendues)}</td>
  <td>${euros(l.prixMedianDisparues)}</td><td>${euros(l.prixAchatMax)}</td><td>${nombre(l.favorisMoyens, nf1)}</td><td>${catalogue(l)}</td>
  <td>${nombre(l.nouvellesParJour, nf1)}</td><td>${l.trends ? nombre(l.trends.derniere) : VIDE}</td><td>${evo(l.trends?.evolution)}</td>
  <td class="fiab-${l.fiabilite}">${l.fiabilite} (${l.suivies})</td>
</tr>`).join('\n')}
</tbody></table></div>
<h3>Recherches suivies : comparaison par zone</h3>
<div class="tableau"><table>
<thead><tr>
  <th>Recherche</th><th class="gauche">Pays</th><th>Score /100</th><th>Partent en 14 j</th><th>Délai médian (j)</th>
  <th>Prix médian parti</th><th>Prix médian en ligne</th><th>Favoris moyens</th><th>Annonces au catalogue</th><th>Fiabilité</th>
</tr></thead>
<tbody>
${detailTrie.map((l, i) => `<tr${i > 0 && detailTrie[i - 1].requete !== l.requete ? ' class="separation"' : ''}>
  <td>${i > 0 && detailTrie[i - 1].requete === l.requete ? '' : esc(l.requete)}</td><td class="gauche">${esc(l.nomPays)}</td>
  <td class="score">${nombre(l.score)}</td><td>${pct(l.taux14)}</td><td>${nombre(l.delaiMedian, nf1)}</td>
  <td>${euros(l.prixMedianDisparues)}</td><td>${euros(l.prixMedianActives)}</td><td>${nombre(l.favorisMoyens, nf1)}</td>
  <td>${catalogue(l)}</td><td class="fiab-${l.fiabilite}">${l.fiabilite} (${l.suivies})</td>
</tr>`).join('\n')}
</tbody></table></div>`;
}

function sectionSante(runs) {
  return `<h2>Santé de la collecte</h2>
<div class="tableau"><table>
<thead><tr><th>Début</th><th class="gauche">Source</th><th class="gauche">Statut</th><th>Requêtes</th><th>Annonces vérifiées</th><th class="gauche">Message</th></tr></thead>
<tbody>
${runs.map((r) => `<tr><td>${esc(new Date(r.debut).toLocaleString('fr-FR'))}</td><td class="gauche">${esc(r.source)}</td>
  <td class="gauche">${esc(statutLisible(r.statut))}</td><td>${nombre(r.requetes_http)}</td><td>${nombre(r.verifications)}</td><td class="gauche">${esc(r.message ?? '')}</td></tr>`).join('\n')}
</tbody></table></div>`;
}

const DEFINITIONS = (config) => `<h2>Lire ce rapport</h2>
<dl>
  <dt>Vendues</dt><dd>Part des annonces vérifiées qui sont vendues (ou réservées) quelques jours après leur mise en ligne. Les annonces retirées par leur vendeur ne comptent pas.</dd>
  <dt>Au moins (prudent)</dt><dd>Borne basse de l'intervalle de confiance à 95 % : le taux réel est très probablement au-dessus. C'est elle qui sert au tri.</dd>
  <dt>Prix médian vendu / invendu</dt><dd>Prix affiché médian des annonces vendues et de celles encore en ligne. Un écart fort indique le prix au-delà duquel ça ne part plus.</dd>
  <dt>Partent en 7 j / 14 j</dt><dd>Recherches suivies : part des nouvelles annonces parties dans ce délai (estimation de Kaplan-Meier).</dd>
  <dt>Prix d'achat max</dt><dd>Prix médian parti × ${nf1.format(config.coef_achat_max ?? 0.5)} (réglable : coef_achat_max).</dd>
  <dt>Annonces au catalogue</dt><dd>Nombre de résultats annoncé par Vinted, plafonné à 960 (« 960+ »).</dd>
  <dt>Score /100</dt><dd>Rotation × (1 + log des favoris) ÷ log de la concurrence, ramené à 100 pour la meilleure ligne.</dd>
</dl>`;

// ---------- Onglet Autres sources ----------

const LIENS = [
  ['Vinted', (q) => `https://www.vinted.fr/catalog?search_text=${encodeURIComponent(q)}&order=newest_first`],
  ['eBay vendus', (q) => `https://www.ebay.fr/sch/i.html?_nkw=${encodeURIComponent(q)}&LH_Sold=1&LH_Complete=1`],
  ['Leboncoin', (q) => `https://www.leboncoin.fr/recherche?text=${encodeURIComponent(q)}`],
  ['Vestiaire', (q) => `https://fr.vestiairecollective.com/search/?q=${encodeURIComponent(q)}`],
  ['Google Trends', (q) => `https://trends.google.fr/trends/explore?geo=FR&q=${encodeURIComponent(q)}`],
  ['Pinterest', (q) => `https://fr.pinterest.com/search/pins/?q=${encodeURIComponent(q)}`],
  ['TikTok', (q) => `https://www.tiktok.com/search?q=${encodeURIComponent(q)}`],
];

function liens(q) {
  return LIENS.map(([nom, url]) => `<a href="${esc(url(q))}" target="_blank" rel="noopener">${nom}</a>`).join(' · ');
}

function ongletAutres(dec, recherches, tendancesGoogle, db) {
  const pistes = [
    ...dec.marques.slice(0, 15).map((l) => ({ ...l, type: 'Marque' })),
    ...dec.mots.slice(0, 15).map((l) => ({ ...l, type: 'Mot-clé' })),
  ].sort((a, b) => b.tauxBas - a.tauxBas);
  const trends = recherches.map((r) => ({ r, t: resumeTendance(db, r) })).filter((x) => x.t);

  return `<h2>Vérifier une piste ailleurs</h2>
<p class="doux">Les marques et mots-clés qui se vendent le mieux sur Vinted, avec un lien direct vers chaque autre source. eBay et Google Trends refusent la collecte automatique (testé le 11/12/2026) : on les consulte d'un clic. Sur eBay, le lien ouvre les objets vendus avec leur prix final et leur date de vente.</p>
${pistes.length ? `<div class="tableau"><table>
<thead><tr><th>Piste</th><th class="gauche">Type</th><th>Vendues sur Vinted</th><th>Prix médian vendu</th><th class="gauche">Ouvrir sur</th></tr></thead>
<tbody>${pistes.map((p) => `<tr><td>${esc(p.cle)}</td><td class="gauche">${p.type}</td><td>${pct(p.taux)}</td><td>${euros(p.prixVendues)}</td><td class="gauche liens">${liens(p.cle)}</td></tr>`).join('\n')}</tbody>
</table></div>` : '<p class="alerte">Les pistes apparaîtront ici dès les premiers résultats de ventes Vinted.</p>'}

${recherches.length ? `<h3>Recherches suivies</h3>
<div class="tableau"><table><thead><tr><th>Recherche</th><th class="gauche">Ouvrir sur</th></tr></thead>
<tbody>${recherches.map((r) => `<tr><td>${esc(r.nom)}</td><td class="gauche liens">${liens(r.recherche)}</td></tr>`).join('\n')}</tbody></table></div>` : ''}

<h2>Google Trends (courbes importées)</h2>
${trends.length ? `<div class="tableau"><table><thead><tr><th>Terme</th><th>Dernière valeur (0-100)</th><th>Évolution 4 semaines</th><th class="gauche">Au</th></tr></thead>
<tbody>${trends.map(({ t }) => `<tr><td>${esc(t.terme)}</td><td>${nombre(t.derniere)}</td><td>${evo(t.evolution)}</td><td class="gauche">${esc(t.date)}</td></tr>`).join('\n')}</tbody></table></div>`
    : '<p class="doux">Aucune courbe importée. Sur trends.google.fr, télécharger le CSV sous la courbe puis : <code>node cli.js trends fichier.csv</code>.</p>'}

<h2>Recherches Google du moment en France</h2>
<p class="doux">Flux public « Trending now », relevé chaque jour : surtout de l'actualité, mais utile pour repérer un film, une série, un personnage ou un événement qui fera vendre des produits dérivés.</p>
${tendancesGoogle.items.length ? `<p class="doux">Au ${esc(dateFr(tendancesGoogle.date, { day: 'numeric', month: 'long', year: 'numeric' }))}</p>
<div class="tableau"><table><thead><tr><th>Recherche</th><th>Volume approximatif</th></tr></thead>
<tbody>${tendancesGoogle.items.map((i) => `<tr><td>${esc(i.terme)}</td><td>${esc(i.trafic ?? '')}</td></tr>`).join('\n')}</tbody></table></div>`
    : '<p class="doux">Pas encore relevé.</p>'}

<h2>À consulter à la main</h2>
<ul>
  <li><a href="https://trends.pinterest.com/" target="_blank" rel="noopener">Pinterest Trends</a> : tendances mode, déco et loisirs, souvent en avance de quelques semaines.</li>
  <li><a href="https://ads.tiktok.com/business/creativecenter/inspiration/popular/hashtag/pc/fr" target="_blank" rel="noopener">TikTok Creative Center</a> : hashtags qui montent en France.</li>
  <li><a href="https://trends.google.fr/trending?geo=FR" target="_blank" rel="noopener">Google Trends, tendances du moment</a> et <a href="https://trends.google.fr/trends/explore?geo=FR&cat=18" target="_blank" rel="noopener">catégorie Shopping</a>.</li>
</ul>`;
}

// ---------- Assemblage ----------

export function genererRapport(db, config, maintenant = new Date(), { index = null } = {}) {
  const { global, detail } = calculerIndicateurs(db, config, maintenant);
  historiserScores(db, global, maintenant);
  historiserScores(db, detail, maintenant);
  const recherches = config.recherches ?? [];
  const parNom = new Map(recherches.map((r) => [r.nom, r]));
  for (const l of global) l.trends = parNom.has(l.requete) ? resumeTendance(db, parNom.get(l.requete)) : null;

  const dec = calculerDecouverte(db, config, index);
  const stats = db.prepare("SELECT COUNT(*) AS annonces, SUM(derniere_verif IS NOT NULL) AS verifiees FROM annonces").get();
  const runs = db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 10').all();
  const dernier = runs[0];
  const date = dateFr(maintenant, { day: 'numeric', month: 'long', year: 'numeric' });

  const onglets = [
    {
      id: 'vinted',
      titre: 'Vinted',
      html: `${sectionDecouverte(dec)}\n${sectionRecherches(global, detail)}\n${sectionSante(runs)}\n${DEFINITIONS(config)}`,
    },
    { id: 'autres', titre: 'Autres sources', html: ongletAutres(dec, recherches, dernieresTendancesGoogle(db), db) },
  ];

  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Veille revente – ${esc(date)}</title>
<style>
  :root { --texte:#1d1d1f; --doux:#6b6b70; --ligne:#e4e4e8; --fond:#fafafa; --carte:#fff; --hausse:#1a7f37; --baisse:#c0392b; --accent:#09777f; }
  @media (prefers-color-scheme: dark) { :root { --texte:#ececf0; --doux:#9a9aa2; --ligne:#2e2e33; --fond:#161618; --carte:#1e1e21; --hausse:#4cc26b; --baisse:#ff6b5b; --accent:#3cc4cc; } }
  body { font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--texte); background: var(--fond); margin: 0; padding: 32px; }
  main { max-width: 1400px; margin: 0 auto; }
  h1 { font-size: 24px; margin: 0 0 4px; }
  h2 { font-size: 18px; margin: 40px 0 6px; }
  h3 { font-size: 15px; margin: 28px 0 6px; }
  p { margin: 4px 0 12px; max-width: 85ch; }
  a { color: var(--accent); }
  .doux { color: var(--doux); }
  .alerte { border-left: 3px solid var(--accent); padding: 8px 12px; background: color-mix(in srgb, var(--accent) 8%, transparent); max-width: 85ch; }
  nav { display: flex; gap: 4px; border-bottom: 1px solid var(--ligne); margin: 24px 0 8px; }
  nav button { font: inherit; font-weight: 600; padding: 10px 18px; border: 1px solid transparent; border-bottom: none; background: none; color: var(--doux); cursor: pointer; border-radius: 6px 6px 0 0; }
  nav button[aria-selected="true"] { color: var(--texte); background: var(--carte); border-color: var(--ligne); margin-bottom: -1px; }
  section[hidden] { display: none; }
  .tableau { overflow-x: auto; }
  table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
  th, td { padding: 7px 10px; border-bottom: 1px solid var(--ligne); text-align: right; white-space: nowrap; }
  th { font-weight: 600; color: var(--doux); font-size: 12px; vertical-align: bottom; white-space: normal; }
  th:first-child, td:first-child, .gauche { text-align: left; }
  td:first-child { white-space: normal; min-width: 14ch; }
  td.liens { white-space: normal; }
  tr.separation td { border-top: 2px solid var(--ligne); }
  .score { font-weight: 700; }
  .hausse { color: var(--hausse); } .baisse { color: var(--baisse); }
  .vide { color: var(--doux); }
  .fiab-faible { color: var(--doux); font-style: italic; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; max-width: 110ch; }
  dt { font-weight: 600; } dd { margin: 0; }
</style>
</head>
<body><main>
<h1>Veille revente</h1>
<p class="doux">Rapport du ${esc(date)} · ${nombre(stats.annonces)} annonces suivies, dont ${nombre(stats.verifiees)} vérifiées
${dernier ? ` · dernière collecte : ${esc(statutLisible(dernier.statut))}` : ''}</p>
<nav role="tablist">
${onglets.map((o, i) => `<button role="tab" id="tab-${o.id}" aria-controls="${o.id}" aria-selected="${i === 0}">${esc(o.titre)}</button>`).join('\n')}
</nav>
${onglets.map((o, i) => `<section role="tabpanel" id="${o.id}" aria-labelledby="tab-${o.id}"${i === 0 ? '' : ' hidden'}>\n${o.html}\n</section>`).join('\n')}
<script>
  const boutons = document.querySelectorAll('nav button');
  function ouvrir(id) {
    boutons.forEach((b) => b.setAttribute('aria-selected', String(b.getAttribute('aria-controls') === id)));
    document.querySelectorAll('section[role=tabpanel]').forEach((s) => { s.hidden = s.id !== id; });
  }
  boutons.forEach((b) => b.addEventListener('click', () => { ouvrir(b.getAttribute('aria-controls')); history.replaceState(null, '', '#' + b.getAttribute('aria-controls')); }));
  if (location.hash && document.getElementById(location.hash.slice(1))) ouvrir(location.hash.slice(1));
</script>
</main></body>
</html>
`;
}

function statutLisible(s) {
  return ({
    ok: 'terminée',
    partiel: 'terminée avec erreurs',
    vide: 'aucune donnée',
    en_cours: 'en cours ou interrompue',
    arret_refus: 'arrêtée : refus de Vinted',
    arret_budget: 'arrêtée : budget du jour atteint',
    arret_erreurs: 'arrêtée : trop d’erreurs',
  })[s] ?? s;
}
