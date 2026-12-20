// Voie de repli si la collecte automatique est bloquée : importer des pages de recherche
// enregistrées à la main depuis le navigateur (Ctrl+S, « page web, HTML uniquement »).
// Nom de fichier attendu : <pays>__<recherche>__<AAAA-MM-JJ>[_HHMM][_pN].html (ou .json)
// ex. fr__nike air max 90__2026-12-10_0930.html

import { readdirSync, readFileSync, mkdirSync, renameSync } from 'node:fs';
import { join, basename } from 'node:path';
import { normaliserAnnonce, extraireReponse } from './parse.js';
import { extraireCatalogue } from './page.js';
import { appliquerReleve } from './suivi.js';

const MOTIF = /^([a-z]{2})__(.+?)__(\d{4}-\d{2}-\d{2})(?:_(\d{2})(\d{2}))?(?:_p\d+)?\.(json|html?)$/i;

export function analyserNom(fichier, recherches) {
  const m = basename(fichier).match(MOTIF);
  if (!m) return null;
  const [, pays, texte, jour, hh = '12', mm = '00'] = m;
  const t = texte.toLowerCase();
  const r = recherches.find((x) => x.nom.toLowerCase() === t || x.recherche.toLowerCase() === t);
  return { pays: pays.toLowerCase(), requete: r ? r.nom : texte, date: new Date(`${jour}T${hh}:${mm}:00Z`).toISOString() };
}

function lireFichier(chemin) {
  const contenu = readFileSync(chemin, 'utf8');
  if (/\.json$/i.test(chemin)) return extraireReponse(JSON.parse(contenu));
  const cat = extraireCatalogue(contenu);
  if (!cat) throw new Error(`Aucune donnée de catalogue dans ${basename(chemin)}`);
  return cat;
}

export function importerDossier({ db, config, dossier, journal = () => {} }) {
  mkdirSync(dossier, { recursive: true });
  const traites = join(dossier, 'traites');
  mkdirSync(traites, { recursive: true });

  // regrouper les pages d'un même relevé (…_p1.html, …_p2.html)
  const groupes = new Map();
  for (const f of readdirSync(dossier).filter((x) => /\.(json|html?)$/i.test(x)).sort()) {
    const info = analyserNom(f, config.recherches);
    if (!info) {
      journal(`Ignoré (nom non reconnu) : ${f}`);
      continue;
    }
    const cle = `${info.pays}|${info.requete}|${info.date}`;
    if (!groupes.has(cle)) groupes.set(cle, { ...info, fichiers: [] });
    groupes.get(cle).fichiers.push(f);
  }

  const ordonnes = [...groupes.values()].sort((a, b) => a.date.localeCompare(b.date));
  let n = 0;
  for (const g of ordonnes) {
    const annonces = [];
    const vus = new Set();
    let total = null;
    let pages = null;
    try {
      for (const f of g.fichiers) {
        const cat = lireFichier(join(dossier, f));
        total ??= cat.total;
        pages ??= cat.pages;
        for (const it of cat.items) {
          const a = normaliserAnnonce(it, config.taux_change_eur);
          if (a && !vus.has(a.id)) {
            vus.add(a.id);
            annonces.push(a);
          }
        }
      }
    } catch (e) {
      journal(`ERREUR import ${g.fichiers.join(', ')} : ${e.message}`);
      continue;
    }
    const res = appliquerReleve(db, { pays: g.pays, requete: g.requete, date: g.date, annonces, total, pages, source: 'import' });
    for (const f of g.fichiers) renameSync(join(dossier, f), join(traites, f));
    journal(`Importé ${g.pays} / ${g.requete} (${g.date.slice(0, 10)}) : ${annonces.length} annonces, ${res.nouvelles} nouvelles, ${res.disparues} disparues`);
    n++;
  }
  return n;
}
