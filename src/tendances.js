// Import des exports CSV de Google Trends (bouton « Télécharger » sous la courbe).
// Gère l'ancien format (« Semaine,terme: (France) ») et le nouveau (« Time,terme »).

const ENTETE = /^(semaine|week|jour|day|mois|month|date|time|heure|hour)/i;

export function lireCsvTrends(texte, zoneParDefaut = '') {
  const lignes = texte.replace(/^﻿/, '').split(/\r?\n/);
  const iEntete = lignes.findIndex((l) => {
    const c = decouper(l);
    return c.length >= 2 && ENTETE.test(c[0]);
  });
  if (iEntete < 0) throw new Error('En-tête Google Trends introuvable dans le fichier');

  const colonnes = decouper(lignes[iEntete]).slice(1).map((col) => {
    const m = col.match(/^(.*?):\s*\((.*)\)\s*$/);
    return m ? { terme: m[1].trim(), zone: m[2].trim() } : { terme: col.trim(), zone: zoneParDefaut };
  });

  const points = [];
  for (const ligne of lignes.slice(iEntete + 1)) {
    const c = decouper(ligne);
    if (c.length < 2 || !c[0]) continue;
    const date = c[0].trim().slice(0, 10);
    colonnes.forEach((col, i) => {
      const brut = (c[i + 1] ?? '').trim();
      if (brut === '') return;
      const valeur = brut === '<1' ? 0.5 : Number(brut);
      if (Number.isFinite(valeur)) points.push({ terme: col.terme, zone: col.zone, date, valeur });
    });
  }
  return points;
}

export function enregistrerTendances(db, points) {
  const st = db.prepare('INSERT OR REPLACE INTO tendances (terme, zone, date, valeur) VALUES (?, ?, ?, ?)');
  db.exec('BEGIN');
  try {
    for (const p of points) st.run(p.terme.toLowerCase(), p.zone, p.date, p.valeur);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return points.length;
}

/** Dernière valeur et évolution (4 derniers points vs 4 précédents) pour une recherche. */
export function resumeTendance(db, recherche) {
  const termes = [recherche.trends, recherche.recherche, recherche.nom].filter(Boolean).map((t) => t.toLowerCase());
  for (const terme of termes) {
    const pts = db.prepare('SELECT date, valeur, zone FROM tendances WHERE terme = ? ORDER BY date').all(terme);
    if (!pts.length) continue;
    const v = pts.map((p) => p.valeur);
    const recents = v.slice(-4);
    const avant = v.slice(-8, -4);
    const moy = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    return {
      terme,
      zone: pts[pts.length - 1].zone,
      derniere: v[v.length - 1],
      date: pts[pts.length - 1].date,
      evolution: avant.length && moy(avant) > 0 ? moy(recents) / moy(avant) - 1 : null,
    };
  }
  return null;
}

function decouper(ligne) {
  const res = [];
  let cur = '';
  let guillemets = false;
  for (let i = 0; i < ligne.length; i++) {
    const ch = ligne[i];
    if (ch === '"') {
      if (guillemets && ligne[i + 1] === '"') {
        cur += '"';
        i++;
      } else guillemets = !guillemets;
    } else if (ch === ',' && !guillemets) {
      res.push(cur);
      cur = '';
    } else cur += ch;
  }
  res.push(cur);
  return res;
}
