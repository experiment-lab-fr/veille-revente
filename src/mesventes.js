// « Mes ventes » : import du suivi de ventes Excel d'un revendeur (feuilles « Ventes » et « En ligne »)
// et analyse comparée au marché observé. Données personnelles : jamais dans le dépôt public
// (fichier data/mes-ventes.json, envoyé seulement dans le dépôt privé des données).

import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

/** Lecteur minimal de fichier .xlsx (zip) : renvoie { nomFichier: Buffer }. */
function lireZip(buf) {
  let fin = buf.length - 22;
  while (fin >= 0 && buf.readUInt32LE(fin) !== 0x06054b50) fin--;
  if (fin < 0) throw new Error('Fichier .xlsx invalide');
  const n = buf.readUInt16LE(fin + 10);
  let p = buf.readUInt32LE(fin + 16);
  const fichiers = {};
  for (let i = 0; i < n; i++) {
    const methode = buf.readUInt16LE(p + 10), taille = buf.readUInt32LE(p + 20);
    const lNom = buf.readUInt16LE(p + 28), lExtra = buf.readUInt16LE(p + 30), lCom = buf.readUInt16LE(p + 32);
    const decalage = buf.readUInt32LE(p + 42);
    const nom = buf.toString('utf8', p + 46, p + 46 + lNom);
    const debut = decalage + 30 + buf.readUInt16LE(decalage + 26) + buf.readUInt16LE(decalage + 28);
    const brut = buf.subarray(debut, debut + taille);
    fichiers[nom] = methode === 0 ? brut : inflateRawSync(brut);
    p += 46 + lNom + lExtra + lCom;
  }
  return fichiers;
}

const decoder = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const colNum = (c) => [...c].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

export function lireFeuilles(chemin) {
  const z = lireZip(readFileSync(chemin));
  const texte = (nom) => (z[nom] ? z[nom].toString('utf8') : '');
  const ss = [...texte('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map((m) => decoder([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join('')));
  const rels = new Map([...texte('xl/_rels/workbook.xml.rels').matchAll(/<Relationship [^>]*?Id="([^"]+)"[^>]*?Target="([^"]+)"/g)].map((m) => [m[1], m[2]]));
  const feuilles = {};
  for (const m of texte('xl/workbook.xml').matchAll(/<sheet [^>]*?name="([^"]+)"[^>]*?r:id="([^"]+)"/g)) {
    const cible = rels.get(m[2])?.replace(/^\/?(xl\/)?/, 'xl/');
    const xml = texte(cible);
    feuilles[decoder(m[1])] = [...xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)].map((r) => {
      const ligne = [];
      for (const c of (r[1] ?? '').matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const v = (c[3] ?? '').match(/<v>([\s\S]*?)<\/v>/)?.[1];
        ligne[colNum(c[1])] = v == null ? '' : /t="s"/.test(c[2]) ? ss[Number(v)] : /t="str"/.test(c[2]) ? decoder(v) : Number(v);
      }
      return ligne;
    });
  }
  return feuilles;
}

const dateExcel = (n) => (typeof n === 'number' && n > 30000 ? new Date(Date.UTC(1899, 11, 30) + n * 86_400_000).toISOString().slice(0, 10) : null);
const num = (v) => (typeof v === 'number' ? v : null);

export function importerMesVentes(chemin, maintenant = new Date()) {
  const f = lireFeuilles(chemin);
  // les colonnes sont repérées par leur titre (le tableau ne commence pas forcément en colonne A)
  const table = (rows) => {
    const i = rows.findIndex((r) => r?.includes('Article'));
    if (i < 0) return [];
    const col = Object.fromEntries(rows[i].map((t, k) => [t, k]).filter(([t]) => typeof t === 'string'));
    return rows.slice(i + 1).filter((r) => r?.[col.Article]).map((r) => (nom) => r[col[nom]] ?? '');
  };
  const ventes = table(f.Ventes ?? []).map((g) => ({
    date: dateExcel(g('Date')), article: String(g('Article')), categorie: g('Catégorie') || '', marque: g('Marque') || '', taille: String(g('Taille') || ''), etat: g('État') || '',
    statut: g('Statut') || '', prixAffiche: num(g('Prix affiché')), prixVendu: num(g('Prix vendu')), achat: num(g("Prix d'achat")), frais: num(g('Frais (boost…)')), jours: num(g('Jours')), vues: num(g('Vues')),
  }));
  const enLigne = table(f['En ligne'] ?? []).map((g) => ({
    article: String(g('Article')), marque: g('Marque') || '', taille: String(g('Taille') || ''), etat: g('État') || '', prix: num(g('Prix')), vues: num(g('Vues')), favoris: num(g('Favoris')),
    miseEnLigne: dateExcel(g('Mise en ligne')), jours: num(g('Jours en ligne')),
  }));
  return { maj: maintenant.toISOString().slice(0, 10), ventes, enLigne };
}

const moy = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

/** Analyse des ventes du revendeur, comparée au marché (`marche` = données du tableau de bord). */
export function analyserMesVentes(moi, marche = {}) {
  const finalisees = moi.ventes.filter((v) => v.statut === 'Finalisée' && v.prixVendu != null);
  const ca = finalisees.reduce((s, v) => s + v.prixVendu, 0);
  const groupe = (cle) => {
    const m = new Map();
    for (const v of finalisees) { const k = v[cle] || 'Sans marque'; if (!m.has(k)) m.set(k, []); m.get(k).push(v); }
    return [...m.entries()].map(([nom, l]) => ({
      nom, ventes: l.length, ca: Math.round(l.reduce((s, v) => s + v.prixVendu, 0)), panier: r1(moy(l.map((v) => v.prixVendu))),
      delai_jours: r1(med(l.map((v) => v.jours).filter((x) => x != null))),
    })).sort((a, b) => b.ca - a.ca);
  };
  const marques = new Map((marche.marques ?? []).map((l) => [norm(l.cle), l]));
  const delaiMed = med(finalisees.map((v) => v.jours).filter((x) => x != null)) ?? 5;

  const stock = moi.enLigne.map((a) => {
    const m = marques.get(norm(a.marque));
    const conseils = [];
    if (m && m.n >= 10 && m.pv != null && a.prix != null) {
      if (a.prix > m.pv * 1.25) conseils.push(`Ton prix (${a.prix} €) dépasse la revente habituelle de la marque sur Vinted (${m.pv} €)`);
      else if (m.pb != null && a.prix < m.pb * 0.8) conseils.push(`Tu peux monter : la revente prudente de la marque est ${m.pb} €`);
    }
    if (a.jours != null && a.jours > 3 * delaiMed && (a.favoris ?? 0) < 3) conseils.push('Peu d’intérêt après longtemps : baisser le prix ou refaire les photos');
    else if (a.jours != null && a.jours > delaiMed && (a.favoris ?? 0) >= 5) conseils.push('Intérêt réel : une petite offre aux intéressés peut conclure');
    return {
      article: a.article, marque: a.marque, prix: a.prix, vues: a.vues, favoris: a.favoris, jours: a.jours,
      marche: m ? { annonces_verifiees: m.n, taux_vendu: m.n ? Math.round((m.v / m.n) * 100) / 100 : null, revente_habituelle: m.pv, revente_prudente: m.pb } : null,
      conseils,
    };
  });

  // pistes : marques bien vendues sur Vinted que ce revendeur n'a pas encore vendues
  const siennes = new Set(finalisees.map((v) => norm(v.marque)));
  const pistes = (marche.marques ?? []).filter((l) => l.n >= 10 && !siennes.has(norm(l.cle)) && l.pb != null)
    .sort((a, b) => b.v / b.n - a.v / a.n).slice(0, 8)
    .map((l) => ({ marque: l.cle, taux_vendu: Math.round((l.v / l.n) * 100) / 100, annonces_verifiees: l.n, revente_prudente: l.pb }));

  const statuts = (s) => moi.ventes.filter((v) => v.statut === s).length;
  return {
    maj: moi.maj,
    resume: {
      ventes_finalisees: finalisees.length, chiffre_affaires: Math.round(ca), panier_moyen: r1(moy(finalisees.map((v) => v.prixVendu))),
      delai_median_jours: r1(delaiMed), annulees: statuts('Annulée'), en_route: statuts('En route'), a_expedier: statuts('À expédier'), annonces_en_ligne: moi.enLigne.length,
    },
    par_categorie: groupe('categorie'), par_marque: groupe('marque').slice(0, 12), stock, pistes,
  };
}
