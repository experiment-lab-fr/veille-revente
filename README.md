# Veille Vinted

Outil local qui relève chaque jour les annonces Vinted de recherches choisies, dans plusieurs pays. Il en tire, pour chaque recherche, à quelle vitesse les articles partent, à quel prix et face à combien de concurrence.

Il tourne avec Node.js 22.13 ou plus récent, sans aucune dépendance à installer. La base est un fichier SQLite, `data/veille.db`, et le rapport une page HTML, `rapport/rapport.html`.

## Deux modes

- **Découverte sur tout Vinted (principal)** : sans rien choisir à l'avance. Chaque jour, l'outil relève dans la zone Ouest :
  - un échantillon des annonces qui viennent d'être mises en ligne, toutes catégories confondues (4 pages, environ 380 annonces) ;
  - 16 grandes catégories en rotation sur les 73 de l'arbre Vinted (mode, enfants et jouets, maison, électronique et jeux vidéo, livres, loisirs et collections, sport…). Tout l'arbre est couvert en 5 jours.

  Il rouvre 140 de ces annonces 3 jours plus tard. Il voit alors si elles sont vendues et récupère leur catégorie exacte parmi les 2 500 de Vinted. Le rapport classe ce qui se vend le mieux, avec prix médian vendu et invendu :
  - par univers, catégorie et sous-catégorie ;
  - par marque ;
  - par mot-clé (modèles, personnages, matières) ;
  - par tranche de prix.

  Réglages dans `config.json`, clé `decouverte`. L'arbre des catégories est gardé dans `data/categories.json` et rafraîchi à chaque collecte.
- **Recherches suivies** : marque + modèle précis (`recherches`) dans les pays actifs. Elles servent à confirmer une piste repérée en découverte et à comparer les zones.

## Le rapport

`rapport/rapport.html` a deux onglets :
- **Vinted**, isolé et en premier : ce qui se vend, les recherches suivies, la santé de la collecte.
- **Autres sources** :
  - pour chaque piste Vinted, des liens directs vers eBay (objets vendus), Leboncoin, Vestiaire Collective, Google Trends, Pinterest et TikTok ;
  - les courbes Google Trends importées ;
  - les recherches Google du moment en France (flux public, relevé chaque jour).

eBay (403) et l'interface de Google Trends (429) refusent la collecte automatique, testé le 11/12/2026 : on les consulte par lien.

Pour ajouter une source : un module dans `src/sources/`, appelé depuis `cli.js`, et un onglet dans `src/rapport.js` (tableau `onglets`).

## Commandes

```powershell
node cli.js collect                 # collecte du jour (recherches + vérifications)
node cli.js report                  # calcule les indicateurs, écrit rapport/rapport.html
node cli.js import                  # importe des pages enregistrées à la main (voir plus bas)
node cli.js trends multiTimeline.csv --zone FR   # importe un export Google Trends
npm test                            # tests
```

Options de `collect` :
- `--pays fr,de` : limite à ces pays.
- `--recherche "Adidas Samba"` : limite à une recherche.
- `--pages 1` : nombre de pages par recherche.
- `--verifications 0` : nombre maximal d'annonces à vérifier.

## Lancement quotidien

`run-daily.ps1` enchaîne la collecte et le rapport. La tâche planifiée Windows « Veille Vinted » le lance chaque jour à 10 h. Si l'ordinateur est éteint à 10 h, la tâche part dès qu'il est rallumé (option « exécuter dès que possible »). Elle ne tourne que si la session Windows est ouverte.

```powershell
Start-ScheduledTask -TaskName "Veille Vinted"        # lancer maintenant
Get-ScheduledTask -TaskName "Veille Vinted" | Get-ScheduledTaskInfo   # dernier et prochain lancement
Unregister-ScheduledTask -TaskName "Veille Vinted"   # supprimer
```

Une seule collecte par jour. Deux collectes rapprochées comptent des absences trop vite.

## Réglages (`config.json`)

- `recherches` : ce qu'on surveille. `nom` est le libellé stable dans la base. `recherche` est le texte tapé dans Vinted ; préférer marque + modèle, valable dans toutes les langues. `params` (optionnel) ajoute des filtres d'URL Vinted.
- `pays` : `actif: true` pour suivre un pays. Les 22 pays Vinted sont listés. Vinted partage son catalogue par zones, mesuré le 10/12/2026 :
  - Ouest : FR, BE, LU, DE, AT, PT, IT, ES, NL ;
  - Centre-Est : PL, CZ, RO, HR, HU ;
  - Nord-Baltes : SE, DK, FI, LT, SK ;
  - à part : Royaume-Uni, Irlande et Grèce.

  Un pays actif par zone suffit (FR, PL, SE, UK, IE, GR). Un deuxième pays de la même zone relit surtout les mêmes annonces.
- `limites` : pauses de 3 à 8 s, 600 requêtes par jour au maximum (quota gratuit de GitHub Actions) (200 jusqu’au 2026-12-12), arrêt au premier refus, 3 erreurs avant arrêt. Budget du jour = pays actifs × recherches × pages + vérifications. Par défaut : 6 × 10 × 1 + 120 = 180.
- `taux_change_eur` : conversion des prix PLN, CZK, GBP, etc. Valeurs approximatives, à mettre à jour.
- `coef_achat_max` : prix d'achat maximal conseillé = prix médian parti × ce coefficient (0,5 par défaut).

## Fonctionnement

1. **Recherches.** Pour chaque pays et recherche, on lit la page publique de résultats triée « plus récents d'abord », sans compte connecté. On garde pour chaque annonce : identifiant, titre, marque, taille, état, prix, favoris et rang. Aucune donnée vendeur n'est stockée.
2. **Disparitions par ancres.** Une annonce vue hier avec au moins 3 annonces plus anciennes en dessous d'elle devrait encore être là si ces annonces le sont. Si elle manque deux relevés de suite, elle est comptée disparue. Les annonces mises en avant sont ignorées.
3. **Vérifications.** Avec le budget restant, on ouvre la page d'un échantillon d'annonces suivies, à 1, 3, 7 et 14 jours. On sait alors si elles sont vendues (`is_closed`), réservées, retirées (404) ou encore en ligne.
4. **Indicateurs.** Ils sont calculés pour chaque recherche × pays, et pour chaque recherche tous pays confondus :
   - part des annonces parties en 7 et 14 jours, par estimation de Kaplan-Meier, qui tient compte des annonces perdues de vue ;
   - délai médian avant départ ;
   - part réellement vendue parmi les annonces disparues vérifiées ;
   - prix médian des annonces parties ;
   - favoris moyens ;
   - concurrence (Vinted plafonne l'affichage à 960) ;
   - score de tendance et son évolution sur 7 jours ;
   - courbe Google Trends si elle a été importée.

Seules les annonces apparues après le premier relevé d'un groupe servent aux taux, car on ne connaît pas l'âge des autres. Il faut donc 2 à 3 semaines de collecte quotidienne avant un classement fiable. La colonne « Fiabilité » du rapport l'indique.

## Garde-fous et limites

- Arrêt immédiat, sans nouvelle tentative, au premier refus : HTTP 401, 403, 429, ou page sans données (vérification anti-robot). Tout est noté dans `logs/AAAA-MM-JJ.log` et dans le tableau « Santé de la collecte » du rapport.
- Les conditions d'utilisation de Vinted interdisent l'extraction automatisée. Les garde-fous limitent la charge mais ne rendent pas la collecte autorisée. Le risque est un blocage de l'adresse IP. Ne jamais brancher de compte Vinted sur cet outil.
- Le format des pages Vinted peut changer sans prévenir. Les extracteurs sont dans `src/page.js`, et la collecte s'arrête proprement si elle ne trouve plus les données.
- « Disparue » n'est pas toujours « vendue ». Un vendeur qui supprime puis republie son annonce crée une fausse disparition. La part vendue vérifiée permet de corriger la lecture.
- Pour une recherche très populaire, 96 annonces ne couvrent que quelques heures. Ces recherches reposent surtout sur les vérifications. Les découper (modèle + taille, `params`) améliore la mesure.

## Voie de repli : relevés manuels

Si Vinted bloque la collecte :
1. Ouvrir la recherche dans le navigateur, triée par « plus récents ».
2. Enregistrer la page avec Ctrl+S (« page web, HTML uniquement ») dans `releves/`, sous le nom `<pays>__<recherche>__<AAAA-MM-JJ>.html`, par exemple `fr__adidas samba__2026-12-11.html`. Pour plusieurs pages : `…_p1.html`, `…_p2.html`.
3. Lancer `node cli.js import` puis `node cli.js report`.

Les fichiers importés sont déplacés dans `releves/traites/`.

## Google Trends

Sur trends.google.fr, chercher les termes (jusqu'à 5 par comparaison), pays France, 12 mois. Télécharger le CSV avec la flèche sous la courbe, puis lancer `node cli.js trends <fichier.csv>`. Le terme est rapproché de la recherche par son champ `trends`, sinon par `recherche` ou `nom`.

## Structure

```
cli.js               commandes
config.json          réglages
src/vinted.js        client HTTP (pauses, budget, arrêt au refus)
src/page.js          extraction des données des pages Vinted
src/parse.js         normalisation d'une annonce (sans données vendeur)
src/suivi.js         relevés, rangs, détection des disparitions
src/verification.js  choix et résultat des vérifications d'annonces
src/collecte.js      orchestration d'une collecte
src/indicateurs.js   Kaplan-Meier, prix, score
src/tendances.js     import Google Trends
src/import.js        import des relevés manuels
src/rapport.js       page HTML
test/                tests (node --test)
```
