# bivio — contexte du projet

App mobile suisse (iPhone d'abord, Android ensuite) qui prévient **avant ou au départ** s'il y a un accident, un bouchon ou une route fermée sur le trajet que l'utilisateur s'apprête à faire. Développeur : Thomas (Vevey, Windows, PowerShell). Langue de l'app et des échanges : français.

## Principes non négociables
- **Simplicité extrême** : très peu de texte, compréhensible au premier coup d'œil. Oser sortir des chemins battus, mais sobre.
- **On ne demande que la maison.** Tout le reste (lieux, trajets, horaires) est appris automatiquement. L'utilisateur peut aussi tout paramétrer lui-même s'il le souhaite (écran « Mes lieux et horaires »).
- **L'app ne doit jamais bloquer** l'utilisateur (autorisations refusées, recherche indisponible, etc.) : toujours un chemin pour continuer.
- **Notifications seulement quand ça compte** : retard réel au-dessus du seuil, ou route fermée. Silence si fluide. Pas de travaux.
- **Suisse et visible** : rouge suisse #D52B1E, logo = croix suisse dont un bras part en diagonale (« bivio » = bifurcation). Données en Suisse (Supabase région Zurich, plus tard). 4 langues prévues : FR, DE, IT, RM (romanche à faire relire).
- **Confidentialité** : historique de position uniquement sur le téléphone.

## Stack
- Expo (React Native, TypeScript), compilation via EAS (`eas build --profile preview --platform ios`), compte Expo `ploutche`, bundle `ch.bonnant.bivio`.
- TomTom : Routing API (temps de trajet + retard + sections trafic) et Search API (adresses). Clé dans `src/config.ts` (ne jamais écraser ce fichier).
- Modules : expo-location (suivi en arrière-plan + géorepérage), expo-task-manager, expo-notifications, expo-background-task, @react-native-async-storage/async-storage, expo-splash-screen.

## Fichiers
- `App.tsx` : écrans (Maison → Habitudes facultatives → Autorisations → Accueil), journal, essai d'alerte.
- `src/EcranLieux.tsx` : lieux (plusieurs maisons, ajouter/renommer/déplacer/supprimer) et horaires (de, vers, jours, heure, ajustement auto).
- `src/apprentissage.ts` : modèle (Lieu, Navette, Horaire, Etat), règles d'apprentissage, prédiction de destination, oubli.
- `src/background.ts` : tâches en arrière-plan (positions, géorepérage repères + voiture garée, contrôle avant horaire), notifications.
- `src/tomtom.ts` : appels TomTom, seuil d'alerte.

## Règles actuelles (réglables)
- Arrêt = 20 min au même endroit (rayon 250 m). Positions plus floues que 100 m ignorées.
- Repère proposé après 2 jours différents ; nommé automatiquement d'après le quartier/village (Apple). Vocabulaire : « repères » (lieux) et « navettes » (trajets).
- Destination : horaire correspondant (±90 min) → navette déjà faite (même type de jour, ±90 min, 1 fois suffit) → sinon retour à la maison si arrêt ≥ 20 min à plus de 2 km d'une maison.
- Plusieurs maisons : on vise celle où on a dormi le plus récemment.
- Retard = temps actuel − temps HABITUEL à cette heure (historique TomTom), pas le temps sans trafic. Seuil : max(5 min, 20 % du trajet habituel) ; accident dès 3 min ; route fermée toujours.
- Pas de répétition dans les 30 min, sauf si le retard augmente de 5 min ou plus, ou si la route ferme.
- Pendant le trajet : nouveau contrôle toutes les 5 min en voiture ; alerte « Sur ta route » si ça empire, « C'est dégagé » si ça se libère.
- Voiture garée : vitesse > 25 km/h puis < 11 km/h ; zone de 200 m. Il faut d'abord s'en éloigner à pied (zone « armée »), puis y revenir après au moins 10 min → contrôle « Avant de partir ». Double détection : géorepérage iOS + positions.
- Horaires : ajustés automatiquement si, sur 3 vrais départs, la médiane s'écarte de 15 min ou plus (désactivable).
- Oubli : navettes et repères non utilisés depuis 1 mois ; endroits à plus de 50 km d'une maison effacés dès le retour (sauf gardés ou ajoutés à la main). Maisons et lieux manuels jamais effacés.

## Historique des bugs corrigés
- Onboarding qui forçait à être au travail → on ne demande plus que la maison.
- Autorisations : on pouvait rester bloqué ; la 2e question iOS (« Toujours ») était lue trop tôt.
- Trajet Villeneuve → Vevey (12 km, 2 h) sans vérification : ancienne règle trop stricte (15 km / 3 h) → assouplie.

## Prochaines étapes
- Tester en conditions réelles avec le Journal (lien sur l'accueil).
- Serveur Supabase (Zurich) : alertes fiables 10 min avant un horaire, abonnement anonyme par tronçons d'autoroute (même principe iPhone et Android), clé TomTom côté serveur.
- Transports publics plus tard (flux SIRI-SX opentransportdata.swiss) — décision : route d'abord.
- Modèle : gratuit au lancement (membres fondateurs gratuits à vie), puis environ 5 CHF/an. Pas de publicité, pas de sponsors.
- Design de référence : canevas « App trajet — design » sur claude.ai.

## v6 (7 déc. 2026) — corrigé après le terrain
- Journal plein de « TomTom 429 » : rafales d'appels. Toutes les demandes TomTom passent par une file (1,2 s d'écart, 2 nouveaux essais sur 429) + cache 3 min par trajet (~300 m).
- Écritures concurrentes (tâches position / repères / horaires + écran) : chacun écrasait l'autre → lignes du Journal perdues, contrôles en double. Tout passe par `avecEtat()` (verrou + relire/modifier/enregistrer).
- Un départ vu deux fois (iOS + positions) : un seul contrôle par destination en 10 min (`dernierControle`).
- GPS qui saute en intérieur remettait le repère à zéro (départ ignoré car « simple passage ») : il faut 2 positions de suite hors du repère à pied (`horsAncre`).
- Accueil : TomTom appelé une seule fois à l'ouverture (plus à chaque changement d'état).
- Journal : nouvelle ligne « Sortie de X » quand iOS signale la sortie d'un repère.

## v7 (7 déc. 2026) — passe de cohérence de l'interface
- Accueil réduit à l'essentiel : logo + bouton « Lieux » en haut à droite, puis le trajet (ou « Rien à faire »). Plus de pile de boutons en bas.
- Actualiser : tirer l'écran vers le bas, ou toucher le chiffre. Le bouton « Actualiser » est supprimé.
- Outils de test (Journal, Essayer une alerte, Tout effacer) déplacés en petits liens gris tout en bas de l'écran Lieux. L'appui long caché sur le logo est supprimé.
- Écran Lieux : l'interrupteur « Ajuster les horaires tout seul » n'apparaît que s'il y a au moins un horaire.
- Bug : « Je suis ici » pendant la mise en route demandait la position sans la permission → il la demande maintenant.
- Exporter / Importer (petits liens en bas de Lieux) : copie tout l'état en texte (partage iOS) et le recolle. Pour les tests uniquement ; une réinstallation par-dessus garde déjà les données.

## v8 (8 déc. 2026)
- Notifications réécrites. Titre = quoi + où + coût (« Bouchon de 2 km à Chexbres · +5 min »), corps = contexte + résultat (« Avant de partir · Maison en 27 min au lieu de 22 »). L'endroit vient du point de départ de la perturbation (points de l'itinéraire TomTom → reverseGeocode).
- (Le déclencheur par raccourci Bluetooth a été retiré en v9 : Thomas ne veut rien à configurer.)

## v9 (8 déc. 2026) — le plus intelligent possible sans rien régler
- Contrôle au DÉMARRAGE : dès la première position à vitesse voiture (~150 m), sans attendre la sortie du repère (250 m). Si la voiture était garée ailleurs → retourVoiture.
- Zones iOS des repères réduites à 150 m (sortie détectée plus tôt).
- Contrôle AVANT le départ habituel, appris tout seul : departsHabituels() (≥ 2 départs semblables ±45 min, même type de jour) ; la tâche de fond (et l'ouverture de l'app) vérifie dans les 30 min avant, une fois par jour. Notification « Départ vers 16:30 · Maison en 27 min au lieu de 22 ». La tâche de fond est désormais toujours inscrite.
- Anti-doublon unique dans verifierEtPrevenir (même destination < 10 min).
- Limite iOS : la tâche de fond tourne quand iOS le décide (souvent toutes les 15-60 min) ; le contrôle au démarrage reste la garantie. L'alerte exacte 10 min avant demandera le serveur.

## v10 (8 déc. 2026) — passe de cohérence complète
- `src/ui.tsx` : couleurs (C), styles de texte (T) et briques communes (Page, Logo, Bouton, Retour, Centre). Plus de couleurs recopiées par écran.
- Écran Lieux : bouton retour rond en haut (comme partout), plus de « Terminé » en bas ; en mise en route, logo + « Tes habitudes ? » + « Continuer ». Outils de test regroupés sur une seule ligne qui passe à la ligne.
- Accueil, alerte : la perturbation est posée sur la ligne du trajet (pastille ! + carte « Bouchon · Chexbres · 2 km »), sous le chiffre « d'habitude 22 min ». Fluide : « comme d'habitude ».
- App uniquement en français pour l'instant (aucune traduction dans le code ; l'artboard Langues du canvas est retiré).

## v11 (9 déc. 2026)
- Plus de notification « Nouveau repère » ni de carte à valider : un lieu vu 2 jours différents est gardé tout seul (supprimable dans Lieux). Les « proposés » existants passent en gardés.
- Rien n'est appris à moins de 600 m d'une maison (place de parc, rue d'à côté) ; ceux déjà appris là sont oubliés.
- « bivio a ajusté un horaire » : plus de notification, seulement le Journal. Règle : les notifications ne parlent que de la route.

## Dépôt GitHub et mises à jour (9 déc. 2026)
- Dépôt TridelSA/Bivio. Chaque push sur main → GitHub Actions → `eas update` (branche preview) : le téléphone se met à jour à la réouverture. « Run workflow » + case build → nouvelle app complète (seulement si un module natif change).
- Clé TomTom : variable Expo EXPO_PUBLIC_TOMTOM_KEY (environnement preview) ; `src/config.ts` ne contient plus de secret.
- **À chaque envoi : augmenter `VERSION` de 1 dans `src/version.ts`.** Le numéro s'affiche en bas de l'écran Lieux (« bivio 12 · 9.12 08:20 »).
- À l'ouverture et au retour dans l'app, `appliquerMiseAJour()` télécharge et applique aussitôt une mise à jour disponible (une seule ouverture suffit).

## v16 (9 déc. 2026) — boucle « Sortie de Maison / Travail »
- Cause : la tâche des zones iOS réinscrivait les zones après chaque événement ; à chaque inscription iOS renvoie « dehors » pour toutes les zones → nouvel événement → boucle (Journal inondé à 22:41).
- Correctifs : plus de réinscription depuis la tâche des zones ; demarrerSurveillance ne réinscrit que si les zones ont changé ; une sortie ne compte que si le repère actuel (ancre) est ce lieu et que la dernière position en est à plus de 150 m.

## v17 (9 déc. 2026) — encore des « Sortie de Travail » en rafale
- Le filtre v16 laissait passer : l'ancre restait sur Travail et la « dernière position connue » pouvait être vieille. Maintenant : position fraîche (≤ 2 min, sinon demande, 8 s max), il faut être à ≥ 250 m du lieu, et UNE seule sortie par visite (`e.sorties[lieu]` ; une nouvelle n'est comptée qu'après un nouveau repère posé sur le lieu).
- demarrerSurveillance : un seul démarrage à la fois.

## v18 (10 déc. 2026) — « Devant toi » : alerte en roulant, sans destination
- Idée de Thomas : sur l'autoroute ou une route évidente, prévenir d'un accident/bouchon/fermeture DEVANT pour pouvoir sortir à temps, même si bivio ne sait pas où l'on va.
- `incidentsDevant()` (tomtom.ts) : API TomTom Traffic Incident Details (bbox d'un couloir de 15 km devant). Garde accidents, danger, gros bouchons (magnitude ≥ 2), route fermée, inondation, véhicule en panne ; ignore travaux et voies fermées. Incident retenu s'il commence devant (±30° du cap), entre 300 m et 15 km, et s'il va dans notre sens (géométrie ±70°, sinon c'est l'autre chaussée).
- `regarderDevant()` (background.ts) : quand on roule > 50 km/h, au plus toutes les 2 min (ou après 1,5 km). Une notification par incident (« Accident dans 6,2 km · +12 min » / « A9 · Chexbres → Vevey »), répétée seulement s'il s'aggrave de 10 min. Journal : « Devant : … ».

## v19 (12 déc. 2026) — « Devant toi » trop tardif
- Cause probable : couloir droit (±30°, 15 km) → sur une route qui tourne (A9 Chexbres), le bouchon sortait du cône jusqu'au dernier moment ; contrôle seulement toutes les 2 min.
- Maintenant : d'abord le long de l'ITINÉRAIRE vers la destination suivie (enRoute) ou la maison (si à > 3 km) : `verifierTrajet().devant` liste chaque perturbation avec sa distance le long de la route ; alerte jusqu'à 40 km devant si retard ≥ 3 min, accident ≥ 1 min ou route fermée. Sinon couloir 20 km, ±45°. Contrôle chaque minute ou chaque km.
