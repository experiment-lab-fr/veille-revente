// Format « pour IA » : mêmes données que le tableau de bord, mais avec des noms de champs explicites
// et un mode d'emploi (lisez_moi) pour qu'une IA puisse tout comprendre sans le code source.

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

const ligne = (l) => ({
  nom: l.cle,
  ...(l.cat !== undefined ? { categorie_principale: l.cat } : {}),
  annonces_verifiees: l.n,
  vendues: l.v,
  taux_vendu: l.n ? Math.round((l.v / l.n) * 1000) / 1000 : null,
  prix_revente_habituel_eur: l.pv,
  prix_revente_prudent_eur: l.pb,
  prix_moyen_invendues_eur: l.pi,
  favoris_moyens: l.f,
  ventes_par_jour: (l.s ?? []).map(([date, annonces, vendues]) => ({ date, annonces_vues: annonces, vendues })),
  delai_de_vente: (l.dl ?? []).map(([jours, annonces, vendues]) => ({ apres_jours: jours, annonces_verifiees: annonces, vendues })),
  sous_categories: (l.d?.sc ?? []).map(([nom, n, v]) => ({ nom, annonces_verifiees: n, vendues: v })),
  exemples_annonces_vendues: (l.d?.vt ?? []).map(([titre, prix, marque]) => ({ titre, prix_eur: prix, marque })),
  tranches_de_prix: (l.tp ?? []).map(([min, max, n, v, dl]) => ({
    de_eur: min, a_eur: max, annonces_verifiees: n, vendues: v,
    delai_de_vente: (dl ?? []).map(([jours, nn, vv]) => ({ apres_jours: jours, annonces_verifiees: nn, vendues: vv })),
  })),
});

const echelle = (l) => ({
  nom: l.cle, ...(l.cat ? { categorie_principale: l.cat } : {}), annonces_observees: l.n,
  prix_demandes_eur: { p10: l.q?.[0], p25: l.q?.[1], mediane: l.q?.[2], p75: l.q?.[3], p90: l.q?.[4] },
  part_annonces_sous_la_moitie_de_la_mediane: l.casses == null ? null : Math.round(l.casses * 1000) / 1000,
});

const MODE_EMPLOI = {
  but: "Veille de revente sur Vinted : savoir ce qui se vend (et à quel prix) parmi toutes les annonces, pour décider quoi acheter et à quel prix revendre.",
  source: "Pages publiques de Vinted, quelques centaines de requêtes par jour, sans compte. Aucune donnée de vendeur n'est stockée.",
  methode: [
    "Chaque jour, des annonces récentes sont relevées (échantillon global + rotation sur les catégories, chaussures suivies davantage).",
    "Un échantillon d'annonces est revérifié individuellement à J+1, J+3 puis J+7 : la page dit si l'annonce est vendue, réservée, retirée ou encore en ligne.",
    "« vendues » = vendues ou réservées au jalon principal. Une annonce retirée n'est pas comptée comme vendue.",
    "Le % vendu principal utilise le jalon indiqué (jalon_pris_en_compte_jours) ; J+7 ne sert qu'aux délais de vente.",
  ],
  champs: {
    annonces_verifiees: "Nombre d'annonces dont l'issue est connue (échantillon, pas tout Vinted).",
    vendues: "Parmi elles, vendues ou réservées.",
    taux_vendu: "vendues / annonces_verifiees. Fiable seulement avec assez d'annonces (>= 30 conseillé) ; sinon utiliser une borne basse prudente.",
    prix_revente_habituel_eur: "Prix médian des annonces vendues.",
    prix_revente_prudent_eur: "25e percentile des prix vendus : prix auquel se placer pour vendre vite face à la concurrence.",
    prix_moyen_invendues_eur: "Prix moyen des annonces non vendues (souvent plus haut : prix trop élevés).",
    prix_demandes_eur: "Prix affichés (pas des prix de vente) de toutes les annonces observées : p10 = les 10 % les moins chers.",
    part_annonces_sous_la_moitie_de_la_mediane: "Indicateur de concurrence : plus c'est haut, plus il y a d'annonces bradées.",
    delai_de_vente: "Vendues après N jours (cumulatif) sur le nombre d'annonces revérifiées à ce jalon. Peut être vide tant que le suivi est récent.",
    saisonnalite: "Intérêt du public (consultations mensuelles Wikipédia FR sur 5 ans) pour un produit : indice_par_mois, 1 = moyenne annuelle, 1.5 = 50 % au-dessus. Indicateur indirect de la demande, pas des ventes Vinted.",
    ventes_par_jour: "Par jour de première observation de l'annonce : annonces vues et vendues.",
  },
  conseils_de_calcul: [
    "Prix d'achat max conseillé = prix_revente_prudent_eur x (1 - remise_offres) x coef_achat_max (0.5 par défaut) ; marge estimée = prix_revente_prudent_eur x (1 - remise_offres) x (1 - coef). remise_offres = remise moyenne entre prix affiché et prix vendu (les acheteurs font des offres), mesurée sur les ventes réelles du revendeur. Hors frais d'envoi et de plateforme.",
    "Ne jamais gonfler les prix : se baser sur prix_revente_prudent_eur, pas sur le haut de la fourchette.",
  ],
  mes_ventes: "Section facultative : suivi des ventes d'un revendeur (résumé, catégories, marques, stock en ligne avec conseils comparés au marché, pistes de marques à explorer).",
  limites: [
    "Les ventes sont déduites de la page de l'annonce, pas de chiffres officiels de Vinted.",
    "Échantillon récent : peu de jours d'historique, saisonnalité inconnue. Résultats provisoires tant que provisoire = true.",
    "Les prix en euros sont ceux de Vinted France et d'autres pays convertis tels quels s'ils sont déjà en euros.",
  ],
};

export function versFormatIA(d) {
  return {
    lisez_moi: MODE_EMPLOI,
    mis_a_jour: d.maj,
    donnees_provisoires: d.provisoire,
    jalon_pris_en_compte_jours: d.jalonFinal,
    coef_achat_max: d.coefAchat,
    remise_offres: d.remise ?? 0,
    annonces_en_observation: d.enObservation,
    debut_observation: d.debut,
    serie_quotidienne: (d.serie ?? []).map(([date, annonces, vendues]) => ({ date, annonces_vues: annonces, vendues })),
    delais_de_vente_global: (d.delais ?? []).map(([jours, annonces, vendues]) => ({ apres_jours: jours, annonces_verifiees: annonces, vendues })),
    univers: (d.univers ?? []).map(ligne),
    categories: (d.categories ?? []).map(ligne),
    marques: (d.marques ?? []).map(ligne),
    mots_des_titres: (d.mots ?? []).map(ligne),
    tranches_de_prix_globales: (d.prix ?? []).map((p) => ({ tranche: p.cle, annonces_verifiees: p.n, vendues: p.v })),
    prix_demandes_et_concurrence: {
      par_categorie: Object.values(d.echellesPrix?.categories ?? {}).map(echelle),
      par_marque: Object.values(d.echellesPrix?.marques ?? {}).map(echelle),
    },
    ...(d.moi ? { mes_ventes: d.moi } : {}),
    saisonnalite: (d.saisons ?? []).map((s) => ({
      terme: s.nom, groupe: s.groupe,
      indice_par_mois: Object.fromEntries(s.indice.map((v, i) => [MOIS[i], v])),
      mois_pic: MOIS[s.pic], mois_creux: MOIS[s.creux], indice_ce_mois_ci: s.maintenant,
      evolution_sur_12_mois: s.evolution_annuelle,
      conseil: s.conseil === 'acheter' ? `acheter maintenant (intérêt bas), revendre vers ${MOIS[s.mois_conseille]}` : s.conseil === 'vendre' ? 'période haute : bon moment pour vendre' : null,
    })),
    tendances_google_du_jour: d.google ?? [],
  };
}
