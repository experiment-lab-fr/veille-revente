// Vérification individuelle d'annonces suivies : on ouvre la page publique de l'annonce
// pour savoir si elle est toujours en vente, vendue ou retirée.

const JOUR = 86_400_000;
export const JALONS_JOURS = [1, 3, 7, 14];
// Une vérification n'a de sens que proche de son jalon : au-delà de ce délai, on la saute.
const TOLERANCE_JOURS = 2;
// La collecte quotidienne repasse ~24 h plus tard, parfois quelques minutes trop tôt :
// on accepte un jalon jusqu’à 6 h avant son échéance, sinon les annonces vues en fin de collecte la veille sont sautées.
const AVANCE = 6 * 3_600_000;

export const PREFIXE_CATEGORIE = 'Catégorie · ';
export const estCategorie = (requete) => requete.startsWith(PREFIXE_CATEGORIE);

/**
 * Choisit les annonces à vérifier : annonces actives dont un jalon d'âge est passé depuis
 * la dernière information connue (et depuis moins de TOLERANCE_JOURS), réparties
 * équitablement entre les groupes.
 *  - `filtre(a)` restreint les annonces candidates ;
 *  - `toutes` : si vrai, toutes les annonces comptent (catégories : elles sont vues
 *    quelques minutes après leur mise en ligne) ; sinon seulement celles apparues après
 *    le premier relevé de leur groupe.
 */
export function choisirAVerifier(db, { maintenant = new Date(), limite, jalons = JALONS_JOURS, filtre = () => true, toutes = false }) {
  if (limite <= 0) return [];
  const debuts = new Map(db.prepare('SELECT pays, requete, MIN(date) AS d FROM releves GROUP BY pays, requete').all()
    .map((r) => [`${r.pays}|${r.requete}`, r.d]));
  const t = maintenant.getTime();
  const parGroupe = new Map();

  for (const a of db.prepare("SELECT * FROM annonces WHERE statut = 'active' AND url IS NOT NULL").all()) {
    if (!filtre(a)) continue;
    const cle = `${a.pays}|${a.requete}`;
    if (!toutes && !(a.premiere_vue > debuts.get(cle))) continue;
    const debut = Date.parse(a.premiere_vue);
    const connue = Math.max(Date.parse(a.derniere_vue), a.derniere_verif ? Date.parse(a.derniere_verif) : 0);
    const du = jalons.find((j) => {
      const echeance = debut + j * JOUR;
      return echeance > connue && echeance <= t + AVANCE && t - echeance <= TOLERANCE_JOURS * JOUR;
    });
    if (du == null) continue;
    if (!parGroupe.has(cle)) parGroupe.set(cle, []);
    parGroupe.get(cle).push({ ...a, jalon: du });
  }

  // les plus anciennes d'abord dans chaque groupe, puis tour à tour entre groupes
  const files = [...parGroupe.values()].map((l) => l.sort((x, y) => x.premiere_vue.localeCompare(y.premiere_vue)));
  const choix = [];
  for (let i = 0; choix.length < limite; i++) {
    let ajout = false;
    for (const f of files) {
      if (i < f.length && choix.length < limite) {
        choix.push(f[i]);
        ajout = true;
      }
    }
    if (!ajout) break;
  }
  return choix;
}

/** Enregistre le résultat d'une vérification : active, reservee, vendue ou retiree. */
export function appliquerVerification(db, annonce, { resultat, favoris = null, categorieId = null }, date) {
  const cle = [annonce.pays, annonce.requete, annonce.id];
  db.prepare('INSERT INTO verifications (pays, requete, id, date, jalon, resultat, favoris) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(...cle, date, annonce.jalon ?? null, resultat, favoris);
  if (resultat === 'active' || resultat === 'reservee') {
    db.prepare(`UPDATE annonces SET derniere_verif = ?, nb_verifs = nb_verifs + 1, favoris = COALESCE(?, favoris),
      categorie_id = COALESCE(?, categorie_id), motif = ? WHERE pays = ? AND requete = ? AND id = ?`)
      .run(date, favoris, categorieId, resultat === 'reservee' ? 'reservee' : null, ...cle);
  } else {
    // disparue : on garde dans premiere_absence la dernière date où elle était encore en ligne
    const dernierActif = [annonce.derniere_vue, annonce.derniere_verif].filter(Boolean).sort().pop();
    db.prepare(`UPDATE annonces SET statut = 'disparue', motif = ?, disparue_le = ?, premiere_absence = ?,
      derniere_verif = ?, nb_verifs = nb_verifs + 1, favoris = COALESCE(?, favoris), categorie_id = COALESCE(?, categorie_id)
      WHERE pays = ? AND requete = ? AND id = ?`).run(resultat, date, dernierActif, date, favoris, categorieId, ...cle);
  }
}
