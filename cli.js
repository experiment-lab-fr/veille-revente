#!/usr/bin/env node
import { readFileSync, writeFileSync, mkdirSync, appendFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ouvrirBase } from './src/db.js';
import { ClientVinted } from './src/vinted.js';
import { collecter, requetesDuJour, dernierRefus } from './src/collecte.js';
import { importerDossier } from './src/import.js';
import { lireCsvTrends, enregistrerTendances } from './src/tendances.js';
import { genererRapport } from './src/rapport.js';
import { chargerArbre, enregistrerArbre, indexerArbre } from './src/categories.js';
import { collecterTendancesGoogle } from './src/sources/google.js';
import { collecterSaisons } from './src/sources/saisons.js';
import { exporterTableauDeBord } from './src/export.js';
import { chiffrer } from './src/chiffrement.js';
import { versFormatIA } from './src/ia.js';
import { importerMesVentes } from './src/mesventes.js';
import { lireChoix, appliquerChoix } from './src/choix.js';
import { archiver, restaurer } from './src/archive.js';

const RACINE = dirname(fileURLToPath(import.meta.url));
const FICHIER_ARBRE = join(RACINE, 'data', 'categories.json');
const FICHIER_CHOIX = join(RACINE, 'data', 'choix-categories.json');
const FICHIER_MES_VENTES = join(RACINE, 'data', 'mes-ventes.json');
const AIDE = `Veille Vinted

  node cli.js collect [--pays fr,de] [--recherche "Adidas Samba"] [--pages 1] [--verifications 0]
      Collecte du jour : découverte par catégories, recherches suivies dans les pays
      actifs, puis vérification d'un échantillon d'annonces.
      --decouverte-seule / --sans-decouverte pour n'en faire qu'une partie.
  node cli.js import
      Importe les pages de recherche enregistrées à la main dans releves/.
  node cli.js trends <fichier.csv> [--zone FR]
      Importe un export CSV de Google Trends.
  node cli.js importer-ventes <fichier.xlsx>
      Importe le suivi de ventes Excel d'un revendeur (data/mes-ventes.json, jamais publié sur GitHub).
  node cli.js archiver
      Déplace les annonces anciennes dans data/archives/ (statistiques par jour conservées).
  node cli.js restaurer <dossier>
      Recharge des archives dans la base (voir restaurer.sh).
  node cli.js report
      Calcule les indicateurs et écrit rapport/rapport.html.
`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    pays: { type: 'string' },
    recherche: { type: 'string' },
    pages: { type: 'string' },
    verifications: { type: 'string' },
    'decouverte-seule': { type: 'boolean', default: false },
    'sans-decouverte': { type: 'boolean', default: false },
    zone: { type: 'string', default: '' },
    base: { type: 'string', default: join(RACINE, 'data', 'veille.db') },
  },
});

const config = JSON.parse(readFileSync(join(RACINE, 'config.json'), 'utf8'));
const commande = positionals[0];

mkdirSync(join(RACINE, 'logs'), { recursive: true });
const fichierLog = join(RACINE, 'logs', `${new Date().toISOString().slice(0, 10)}.log`);
const journal = (msg) => {
  const ligne = `${new Date().toISOString()} ${msg}`;
  console.log(ligne);
  appendFileSync(fichierLog, ligne + '\n');
};

const db = ouvrirBase(values.base);

switch (commande) {
  case 'collect': {
    const L = config.limites;
    const deja = requetesDuJour(db);
    const aujourdhui = new Date().toISOString().slice(0, 10);
    // refus de Vinted aujourd'hui : on ne reprend pas (ni avec une autre collecte, ni depuis une autre adresse)
    const refus = dernierRefus(db, L.ignorer_refus_avant ?? '');
    if (refus?.jour === aujourdhui) {
      journal(`Vinted a refusé une requête aujourd'hui (${refus.requetes} requêtes faites). Plus de collecte jusqu'à demain.`);
      process.exitCode = 2;
      break;
    }
    // après un refus, la limite quotidienne devient 80 % du nombre de requêtes atteint ce jour-là : on ne le redépasse plus
    const limiteJour = refus ? Math.min(L.max_requetes_par_jour ?? Infinity, Math.floor(refus.requetes * 0.8)) : (L.max_requetes_par_jour ?? Infinity);
    if (refus) journal(`Dernier refus de Vinted le ${refus.jour} après ${refus.requetes} requêtes : limite du jour ramenée à ${limiteJour}`);
    const budget = Math.min(limiteJour - deja, L.max_requetes_par_collecte ?? Infinity);
    if (budget <= 0) {
      journal(`Budget du jour déjà utilisé (${deja} requêtes). Rien à faire.`);
      break;
    }
    const client = new ClientVinted({
      userAgent: config.user_agent, pauseMinS: L.pause_min_s, pauseMaxS: L.pause_max_s, budget, journal,
    });
    journal(`Début de collecte (budget restant : ${budget} requêtes)`);
    const arbre = chargerArbre(FICHIER_ARBRE);
    const choix = lireChoix(FICHIER_CHOIX);
    const configDuJour = appliquerChoix(config, arbre, choix);
    if (configDuJour !== config) journal(`Catégories choisies sur le tableau de bord : ${configDuJour.decouverte.categories.length}`);
    const res = await collecter({
      db, config: configDuJour, client, journal,
      pays: values.pays?.split(',').map((s) => s.trim().toLowerCase()),
      recherche: values.recherche,
      pages: values.pages ? Number(values.pages) : undefined,
      verifications: values.verifications != null ? Number(values.verifications) : undefined,
      decouverte: !values['sans-decouverte'],
      avecRecherches: !values['decouverte-seule'],
      arbre,
      surArbre: (arbre) => enregistrerArbre(FICHIER_ARBRE, arbre),
    });
    if (!values.pays && !values.recherche) {
      await collecterTendancesGoogle({ db, userAgent: config.user_agent, journal });
      await collecterSaisons({ db, termes: config.saisons?.termes ?? [], parJour: config.saisons?.par_jour ?? 15, userAgent: config.saisons?.user_agent ?? config.user_agent, journal });
    }
    journal(`Fin : ${res.statut}, ${res.releves} relevés, ${res.verifiees} vérifications, ${res.requetes} requêtes${res.message ? ` (${res.message})` : ''}`);
    // budget de la collecte atteint = fin normale (pas un problème) ; refus ou erreurs = arrêt
    if (res.statut !== 'ok' && res.statut !== 'arret_budget') process.exitCode = 2;
    // collecte continue : la suivante n'est relancée que si celle-ci s'est terminée sans le moindre problème et a travaillé
    else if (res.verifiees > 0 || res.releves > 0) writeFileSync(join(RACINE, 'data', 'continuer.txt'), new Date().toISOString());
    break;
  }
  case 'import': {
    const n = importerDossier({ db, config, dossier: join(RACINE, 'releves'), journal });
    journal(`${n} relevé(s) importé(s)`);
    break;
  }
  case 'trends': {
    const fichier = positionals[1];
    if (!fichier) {
      console.error('Indique le fichier CSV : node cli.js trends multiTimeline.csv');
      process.exitCode = 1;
      break;
    }
    const points = lireCsvTrends(readFileSync(resolve(fichier), 'utf8'), values.zone);
    journal(`${enregistrerTendances(db, points)} points Google Trends importés`);
    break;
  }
  case 'importer-ventes': {
    const fichier = positionals[1];
    if (!fichier) throw new Error('Usage : node cli.js importer-ventes <fichier.xlsx>');
    const moi = importerMesVentes(fichier);
    mkdirSync(join(RACINE, 'data'), { recursive: true });
    writeFileSync(join(RACINE, 'data', 'mes-ventes.json'), JSON.stringify(moi));
    journal(`Mes ventes importées : ${moi.ventes.length} ventes, ${moi.enLigne.length} annonces en ligne (data/mes-ventes.json)`);
    break;
  }
  case 'archiver': {
    const n = archiver(db, join(RACINE, 'data', 'archives'), { jours: config.archive?.jours ?? 30 });
    journal(`${n} annonce(s) archivée(s)`);
    break;
  }
  case 'restaurer': {
    if (!positionals[1]) throw new Error('Usage : node cli.js restaurer <dossier> --base data/complete.db');
    journal(`${restaurer(db, resolve(positionals[1]))} annonce(s) rechargée(s) dans ${values.base}`);
    break;
  }
  case 'report': {
    const index = indexerArbre(chargerArbre(FICHIER_ARBRE));
    const html = genererRapport(db, config, new Date(), { index });
    mkdirSync(join(RACINE, 'rapport'), { recursive: true });
    const sortie = join(RACINE, 'rapport', 'rapport.html');
    writeFileSync(sortie, html);
    journal(`Rapport écrit : ${sortie}`);
    // données du tableau de bord en ligne
    const fichierDonnees = join(RACINE, 'tableau-de-bord', 'donnees.json');
    writeFileSync(fichierDonnees, JSON.stringify(exporterTableauDeBord(db, config, { index, arbre: chargerArbre(FICHIER_ARBRE), choix: lireChoix(FICHIER_CHOIX), moi: existsSync(FICHIER_MES_VENTES) ? JSON.parse(readFileSync(FICHIER_MES_VENTES, 'utf8')) : null })));
    journal(`Données du tableau de bord écrites : ${fichierDonnees}`);
    break;
  }
  case 'chiffrer': {
    // tableau-de-bord/donnees.json → donnees.chiffre.json (mot de passe : variable TABLEAU_MOT_DE_PASSE)
    const clair = readFileSync(join(RACINE, 'tableau-de-bord', 'donnees.json'), 'utf8');
    const paquet = await chiffrer(clair, process.env.TABLEAU_MOT_DE_PASSE);
    writeFileSync(join(RACINE, 'tableau-de-bord', 'donnees.chiffre.json'), JSON.stringify(paquet));
    // version « pour IA » : embarquée dans la fonction /api/ia (cloudflare/functions/donnees-ia.json)
    const ia = JSON.stringify(versFormatIA(JSON.parse(clair)));
    writeFileSync(join(RACINE, 'cloudflare', 'functions', 'donnees-ia.json'), ia);
    writeFileSync(join(RACINE, 'tableau-de-bord', 'donnees-ia.json'), ia);
    journal('Données du tableau de bord chiffrées (+ version pour IA)');
    break;
  }
  default:
    console.log(AIDE);
}

db.close();
