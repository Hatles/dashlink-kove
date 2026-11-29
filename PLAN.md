# Plan : pilote d'écran DashLink pour Kove (ThinkerRide)

État au 2026-11-29. Sources : `../dashlink-kit` (api 1 et 2, révision `f2787b1`), `../open-cfmoto/docs/KOVE-PROTOCOL.md` et
`../open-cfmoto/app/src/main/java/dev/zanderp/opencfmoto/protocol/kove/`.

## Constats qui cadrent le plan

1. **Un kit est un module JavaScript sandboxé** : `manifest.json` + un script classique `moto.js` qui expose
   `dashlinkModule.onEvent(events) -> actions`. Un seul fil, 200 ms par appel, 64 Mo, 16 minuteries, 8 liaisons.
2. **Le protocole Kove ne chiffre rien.** La vidéo est du H.264 Annex B brut sur TCP. Il n'y a pas de chiffrement
   à optimiser ; la consommation se joue sur le rythme des images, les réveils et les copies (section « Batterie »).
3. **DashLink encode la vidéo lui-même.** Le module choisit seulement taille, fps et format.
4. **La projection demande l'api 2** (kit `1f49eb8`, 2026-11-28, « Contrat 2 pour les écrans Kove ») : écoute TCP
   (`open` `kind:"tcp"`, `server:true`, `localPort`), événement `network` quand le Wi-Fi est rejoint après le
   démarrage, 4 `bleWrite` au plus à l'arrêt, QR code décrit sous `screen.detect.qr`, recherche BLE des écrans
   non appairés. Seul l'envoi périodique (E6, facultatif) n'a pas été repris : les battements restent des minuteries.
5. **Le BLE est couvert**, écran non appairé compris.

D'où deux paliers : **palier 1**, pilote BLE seul ; **palier 2**, projection vidéo. Les deux sont maintenant
réalisables et rejouables avec le kit officiel, manifeste en `"api": 2`, accepté par DashLink à partir de la
version 369.

**Avancement (2026-11-29)** : F0 à F3, F11 et F12 faits, plus les réglages du motard (F13). Version 0.2.2 :
189 tests, 100 % des lignes et 97 % des branches de `src/`, vérification de types (`tsc --checkJs`).
Restent F4 à F9.

Publication : dépôt GitHub public (Apache-2.0) ; 0.2.0 déposée au catalogue DashLink le 2026-11-29 puis relue,
0.2.2 déposée le même jour pour répondre à la relecture (état « DVR » retiré, 450 Rally marquée non essayée).

Validé sur une Kove 800X (Pixel 9, DashLink 374 puis 376) :
- Bluetooth : service `e0ff-3c17`, MTU obtenu 247, appairage, battement 5 s ; l'écran envoie du JSON indenté
  et pousse la télémétrie (items 1 à 3) sans qu'on la demande ;
- projection : les trois ports, écho du contrôle, image en 600 × 1024 portrait avec les bandeaux de l'écran
  (115 px en haut, 91 px en bas) laissés noirs par DashLink ;
- 10 images/s ; environ 140 kbit/s mesurés à l'arrêt ;
- sans l'état 21 (« DVR ») : la projection s'ouvre, le module ne l'envoie plus ;
- battement du port 15457 à 450 ms ;
- module rechargé avec le Wi-Fi déjà rejoint : la projection reprend.

Choix pris en route :
- les écoutes TCP s'ouvrent à l'événement `network` ; une écoute dont la liaison se ferme est rouverte dans le
  même lot, une écoute jamais rejointe 1 s plus tard ;
- au Wi-Fi rejoint, et 2 s après une coupure vidéo, le pilote renvoie `get_pairinfo` et « Mirror ON »
  en BLE pour que l'écran relance ses connexions ;
- la séquence d'activation de 17818 part en un seul envoi (390 octets) ;
- taille de dalle choisie par réglage (600 × 1024 par défaut), pas détectée ;
- débit laissé à DashLink par défaut ; le mode adaptatif des images n'est pas fait.

Problèmes ouverts :
- **coupures vidéo** : l'écran ferme les ports vidéo et battement ; coïncide avec l'extinction de l'écran du
  téléphone ou des trous de réception Wi-Fi de 2,5 s, cause non établie ;
- **reprise après coupure** : la relance en BLE ne suffit pas, il faut réactiver la projection dans les menus
  de la moto ;
- **450 Rally** : jamais essayée (dalle 1024 × 600, bandeaux inconnus, profil H.264 Baseline forcé dans
  open-cfmoto alors que le module ne choisit pas le profil) ;
- **800X Pro 2026** : une source en ligne lui attribue un écran d'un autre fabricant ; non vérifié ;
- battement de secours du port vidéo (image figée, 1,8 s) : couvert par les tests, pas essayé sur la moto ;
- fuseau de `Date` dans le bac à sable (heure envoyée à l'écran) : non vérifié.

## Arborescence

```
dashlink-kove/
  module/            seul dossier empaqueté : manifest.json, moto.js (généré, lisible, versionné)
  src/               fragments en script classique, concaténés par ordre de nom
    00-bytes.js      UTF-8 sans TextEncoder, hex, comparaison d'octets
    05-core.js       CFG, actions du lot, registre FEATURES, journal, minuteries, état
    10-proto.js      constructeurs JSON, cadre EE FD, paquets binaires, en-tête vidéo 69 octets
    20-stream.js     réassemblage JSON (BLE)
    30-txq.js        file d'écriture BLE cadencée, clés de fusion
    40-link.js       automate BLE : ouverture, découverte, notifications, reconnexion
    41-session.js    initialisation, appairage applicatif, battement 5 s, version
    60-wifi-control.js  écoutes TCP, port de contrôle 17818
    61-video.js      port vidéo 15456, battement 15457, demande d'images
    62-settings.js   réglages du motard (start.settings, événement settings)
    90-main.js       répartition des événements
    types.d.ts       types pour tsc --checkJs
    (à venir, F4 à F9) 50-telemetry.js  51-nav.js  52-media.js  53-clock.js  54-weather.js  55-call.js
  tools/build.mjs    concaténation sans dépendance ; --check échoue si module/moto.js est périmé
  tools/push.mjs     envoi dans l'Atelier par adb ; --debug, --set clé=nombre pour une copie d'essai
  test/              helpers/ unit/ scenario/ smoke/ fixtures/
  .kit-ref           révision de dashlink-kit utilisée en CI
```

Les fonctionnalités s'enregistrent (`FEATURES.push({onReady, onJson, onRide, onTimer, onClosed, onStop})`) :
chacune tient dans un fichier `src/5x-*.js` et un fichier de test, donc plusieurs agents peuvent travailler
en parallèle sans se marcher dessus.

## Fonctionnalités

| # | Fonctionnalité | Contenu | Dépend de | État |
|---|---|---|---|---|
| F0 | Socle | build, harnais de test, manifeste, CI | | fait |
| F1 | Codec | UTF-8, JSON, réassemblage, cadre `EE FD`, paquets binaires, en-tête 69 octets | F0 | fait |
| F2 | Lien BLE | `open ble` MTU 512, choix parmi 4 services, `bleNotify` FFE2, file d'écriture 150 ms, reconnexion 1 à 16 s | F1 | fait, validé sur 800X |
| F3 | Session | séquence d'initialisation, `send_pairresult` ou repli 3 s, battement 5 s, lecture de la version | F2 | fait, validé sur 800X |
| F4 | Télémétrie | interrogation `msg_id 10` items 1 à 3 + `CAR_INFO` toutes les 30 s, vers `bikeData` (kilométrage, autonomie, essence) | F3 | à faire ; unités à confirmer (l'écran pousse déjà les items 1 à 3) |
| F5 | Guidage par flèches | `ride.guidance` vers `NAVI` (ou `msg_id 1`) | F3 | à faire ; table des icônes inconnue |
| F6 | Musique | `ride.media` vers `MUSIC ret_msg` / `ret_status`, réponse à `get_status` | F3 | à faire ; dans un seul sens |
| F7 | Heure | `msg_id 11`, renvoyée toutes les heures | F3 | à faire (l'heure part déjà une fois à l'initialisation) |
| F8 | Alerte pluie | `rainInMin` vers `msg_type 12` | F3 | à faire ; rendu à confirmer |
| F9 | Appel | front montant de `inCall` vers `msg_id 3`, sans nom | F3 | à faire ; partiel, désactivé par défaut |
| F10 | ~~Patch du kit~~ | sans objet : livré par le kit en api 2 (Broker, rejeu, types, import pcap, exports pour les tests) | | fait par DashLink |
| F11 | Contrôle Wi-Fi 17818 | écoute à l'événement `network`, TUC GET, écho du battement, 5 paquets d'activation, INSIDENAVI ; `closed` avec `replaced` à la reconnexion | F1, F3 | fait, validé sur 800X |
| F12 | Vidéo 15456 et battement 15457 | en-tête, passage direct des images, battements, bandeaux (`insets`), débit | F11 | fait, validé sur 800X |
| F13 | Réglages du motard | images/s, netteté, écran, bandeaux haut et bas, journal détaillé ; appliqués au démarrage et en roulant | F12 | fait (DashLink 376) |

Suite : F4 à F9, un fichier `src/5x-*.js` et un fichier de test chacune, donc faisables en parallèle. La
conversion vers TypeScript (`PLAN-TYPESCRIPT.md`) est à faire avant ou avec elles.

Limites connues : les boutons du guidon n'arrivent pas pendant la projection ; les commandes musique de
l'écran (précédent, suivant) n'ont pas d'action correspondante dans le contrat ; `bikeData` n'a pas de champ vitesse.

## Batterie (palier 2)

Aucun chiffrement : zéro calcul par image. Les leviers, par ordre d'effet :

1. **Pas de vidéo sans écran** : `frames` demandé seulement quand 15456 est ouvert, `frames stop` à sa fermeture.
2. **Rythme des images.** 10 images/s par défaut (validé sur la 800X), réglable par le motard de 5 à 30.
   Mode adaptatif (10 en approche de manœuvre, 5 en croisière, 2 à l'arrêt) : pas fait, à essayer sur la moto.
3. **Envoi sans copie** : `frame.data` passe tel quel dans un `send` ; au-delà de 65 507 octets, découpe par
   `subarray`. Aucune analyse des NAL.
4. **Une seule minuterie de base** : battement 15457, battement vidéo de secours et battement BLE dérivés du
   même tic. Le battement vidéo de 2 s est accroché aux images (horloge `pts`), sans minuterie.
   Période 15457 : 450 ms (valeur du protocole d'origine, validée sur la 800X ; KoveMirror est à 200 ms).
5. **Écho 17818 sur événement**, tampon de réception fixe à indices, un seul `JSON.parse` par message.
6. **Aucun journal dans les chemins chauds** (`CFG.debug` éteint, réglage du motard), `bikeData` seulement sur changement, 1 par seconde.
7. **BLE** : minuterie de cadence armée seulement quand la file n'est pas vide, 3 réessais d'écriture au plus.

Estimation (calculée d'après les constantes, non mesurée) : environ 3 à 13 réveils par seconde hors images,
contre environ 14 à 39 pour la référence Android. La consommation réelle sur un trajet n'a pas été mesurée.

Si un futur micrologiciel imposait un chiffrement : un seul appel `DashLink.crypto.aesCtr` par image, clé dérivée
une fois par session, jamais par paquet. À noter : la crypto du kit est en JavaScript pur ; son coût sur le
téléphone serait à mesurer avant tout.

## Tests

Outillage sans dépendance : `node --test`, `node:assert/strict`, couverture intégrée de Node (seuils à partir de
Node 22). Les fragments `src/` sont chargés dans un contexte `node:vm` avec un nom de fichier absolu, condition
pour que la couverture leur soit attribuée ; la suite de scénarios est rejouée contre `module/moto.js` construit.

Seuils : 95 % des lignes et 90 % des branches sur les unités pures (codec, analyseurs, UTF-8, télémétrie,
guidage) ; 90 % / 85 % sur l'ensemble de `src/`.

Harnais (`test/helpers/rig.mjs`) : `Rig` avec horloge virtuelle (exécute les minuteries, relève les refus), un
faux écran scriptable (GATT et trois pairs TCP, MTU 23 ou 512), les réglages du motard, un générateur
pseudo-aléatoire à graine, et les vrais `Sandbox` et `Broker` du kit pour que toute action refusée fasse
échouer le test.

| Groupe | Contenu | Palier |
|---|---|---|
| A. Vecteurs du codec | octets exacts de la doc et des tests Kotlin : TUC GET (45 o), INSIDENAVI (50 o), 5 paquets d'activation, battement, en-tête 69 o | 1 et 2 |
| B. UTF-8 | 1 à 4 octets, `℃`, paires de substitution, séquences invalides, coupures entre morceaux | 1 |
| C. Flux de contrôle | paquets collés, coupure à chaque octet, longueur > 65 536 et resynchronisation, bruit ASCII `UC=…`, JSON brut avec accolades dans les chaînes, tampon borné | 2 |
| D. Transport BLE | ordre de l'initialisation, 150 ms entre écritures, repli sur les 4 services, réassemblage à MTU 23 et 512, appairage ou repli 3 s (2,9 s et 3,1 s), battement 5 s, reconnexion, `refused`, `stop` | 1 |
| E. Correspondances | télémétrie vers `bikeData`, guidage vers `NAVI`, musique, appel, permissions absentes | 1 |
| F. Session Wi-Fi | trois écoutes, poignée de main dans l'ordre, écho, en-tête une seule fois, images identiques à l'octet, battement jamais au milieu d'une image, attente d'une image clé après reconnexion | 2 |
| G. Fuzz | les analyseurs ne lèvent jamais d'erreur, avancent toujours, donnent le même résultat quelle que soit la découpe ; 2 000 cas par PR, 50 000 la nuit | 1 et 2 |
| H. Invariants de consommation | minuteries armées, actions par seconde, aucune copie d'image, aucun journal en régime établi, durée d'un `onEvent` | 1 et 2 |
| I. Kit réel | `check`, `qr`, `pack` (seulement `manifest.json` et `moto.js`), `replay` de deux captures sans action refusée, avec `--reglages` | 1 et 2 |
| J. Réglages | défauts du manifeste égaux à ceux du code, plafonds de `screen.frames`, changement en roulant, valeurs hors limites | 2 |

CI : matrice Node 18 à 24, dashlink-kit récupéré à la révision de `.kit-ref`, seuils de couverture sur Node 22
et plus, vérification du paquet avant publication.

Le groupe E attend F4 à F9.

Reste à vérifier sur une vraie moto : valeurs et unités de télémétrie, icônes de guidage, reprise après coupure
de contact, fps minimal accepté par l'écran, consommation sur 2 h, et tout ce qui concerne la 450 Rally.

## Points à trancher

- ~~Licence~~ : tranché le 2026-11-29, Apache-2.0 (© Hatles). Le support Kove d'open-cfmoto et la doc du
  protocole sont du même auteur, et le module n'en reprend aucun code.
- **Icônes de guidage Kove** : aucune table connue, une capture de l'application officielle est nécessaire.
- **`NAVI` sans « Mirror ON »** : non vérifié ; conditionne l'intérêt du palier 1 sans projection.
- ~~Réponses de l'équipe DashLink~~ : reçues. Contrat 2 (369), casse du SSID (370), bandeaux, portrait et débit
  (374), réglages par module (376).
- **État « DVR » (21)** : tranché le 2026-11-29, retiré après essai sur la 800X.
- **Profil H.264** : à demander à DashLink si la 450 Rally exige le profil Baseline.
- **Retours attendus par DashLink** : à partir de combien d'images par seconde la différence ne se voit plus,
  et à partir de quel débit les coupures reviennent.
