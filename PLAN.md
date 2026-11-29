# Plan : pilote d'écran DashLink pour Kove (ThinkerRide)

État au 2026-11-29. Sources : `../dashlink-kit` (api 1 et 2, révision `1f49eb8`), `../open-cfmoto/docs/KOVE-PROTOCOL.md` et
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

**Avancement (2026-11-29)** : F0 à F3, F11 et F12 faits (152 tests, 100 % des lignes et 98 % des branches de
`src/`). Restent F4 à F9. Rien n'est validé sur une moto.

Choix pris en route, à confirmer sur la moto :
- les écoutes TCP s'ouvrent à l'événement `network` ; une écoute fermée est rouverte 1 s plus tard ;
- au Wi-Fi rejoint, et 2 s après une coupure vidéo, le pilote renvoie `get_pairinfo`, « Mirror ON » et
  « DVR ON » en BLE pour que l'écran relance ses connexions ;
- la séquence d'activation de 17818 part en un seul envoi (390 octets) ;
- taille de dalle fixée par réglage (600 × 1024 par défaut), pas détectée ;
- 10 images/s par défaut, validé sur la 800X le 2026-11-29 (DashLink ne dessine que 4 nouvelles images par
  seconde) ; battement 15457 à 200 ms ; le mode adaptatif n'est pas fait ;
- fuseau de `Date` dans le bac à sable (heure envoyée à l'écran).

## Arborescence

```
dashlink-kove/
  module/            seul dossier empaqueté : manifest.json, moto.js (généré, lisible, versionné)
  src/               fragments en script classique, concaténés par ordre de nom
    00-bytes.js      UTF-8 sans TextEncoder, hex, comparaison d'octets
    10-proto.js      constructeurs JSON, cadre EE FD, WifiMessageHead, en-tête vidéo 69 octets
    20-stream.js     réassemblage JSON (BLE) et analyseur du flux de contrôle (TCP)
    30-txq.js        file d'écriture BLE cadencée, clés de fusion
    40-link.js       automate BLE : ouverture, découverte, notifications, reconnexion
    41-session.js    initialisation, appairage applicatif, battement 5 s, version
    50-telemetry.js  51-nav.js  52-media.js  53-clock.js  54-weather.js  55-call.js
    60-wifi-control.js  61-video.js        (palier 2)
    90-main.js       répartition des événements vers les fonctionnalités
  tools/build.mjs    concaténation sans dépendance ; --check échoue si module/moto.js est périmé
  test/              helpers/ unit/ scenario/ fuzz/ perf/ replay/ smoke/ fixtures/
  kit-patches/       patch du Broker et du rejeu pour le palier 2, en attendant le kit
  .kit-ref           révision de dashlink-kit utilisée en CI
```

Les fonctionnalités s'enregistrent (`FEATURES.push({onReady, onJson, onRide, onTimer, onClosed, onStop})`) :
chacune tient dans un fichier `src/5x-*.js` et un fichier de test, donc plusieurs agents peuvent travailler
en parallèle sans se marcher dessus.

## Fonctionnalités

| # | Fonctionnalité | Contenu | Dépend de | Faisable |
|---|---|---|---|---|
| F0 | Socle | build, harnais de test, manifeste, CI | | oui |
| F1 | Codec | UTF-8, JSON, réassemblage, cadre `EE FD`, paquets binaires, en-tête 69 octets | F0 | oui |
| F2 | Lien BLE | `open ble` MTU 512, choix parmi 4 services, `bleNotify` FFE2, file d'écriture 150 ms, reconnexion 1 à 16 s | F1 | oui |
| F3 | Session | séquence d'initialisation, `send_pairresult` ou repli 3 s, battement 5 s, lecture de la version | F2 | oui |
| F4 | Télémétrie | interrogation `msg_id 10` items 1 à 3 + `CAR_INFO` toutes les 30 s, vers `bikeData` (kilométrage, autonomie, essence) | F3 | oui ; unités à confirmer |
| F5 | Guidage par flèches | `ride.guidance` vers `NAVI` (ou `msg_id 1`) | F3 | à confirmer : table des icônes inconnue |
| F6 | Musique | `ride.media` vers `MUSIC ret_msg` / `ret_status`, réponse à `get_status` | F3 | oui, dans un sens |
| F7 | Heure | `msg_id 11`, renvoyée toutes les heures | F3 | oui |
| F8 | Alerte pluie | `rainInMin` vers `msg_type 12` | F3 | rendu à confirmer |
| F9 | Appel | front montant de `inCall` vers `msg_id 3`, sans nom | F3 | partiel, désactivé par défaut |
| F10 | ~~Patch du kit~~ | sans objet : livré par le kit en api 2 (Broker, rejeu, types, import pcap, exports pour les tests) | | fait par DashLink |
| F11 | Contrôle Wi-Fi 17818 | écoute à l'événement `network`, TUC GET, écho du battement, 5 paquets d'activation, INSIDENAVI ; `closed` avec `replaced` à la reconnexion | F1, F3 | oui (api 2) |
| F12 | Vidéo 15456 et battement 15457 | en-tête, passage direct des images, battements | F11 | oui (api 2) |

Ordre : F0, F1, F2, F3 en série (un agent). Ensuite F4 à F9 et F11 en parallèle (un agent par fichier),
puis F12. Le dossier `kit-patches/` n'est plus nécessaire.

Limites connues : les boutons du guidon n'arrivent pas pendant la projection ; les commandes musique de
l'écran (précédent, suivant) n'ont pas d'action correspondante dans l'api 1 ; `bikeData` n'a pas de champ vitesse.

## Batterie (palier 2)

Aucun chiffrement : zéro calcul par image. Les leviers, par ordre d'effet :

1. **Pas de vidéo sans écran** : `frames` demandé seulement quand 15456 est ouvert, `frames stop` à sa fermeture.
2. **Rythme des images.** Par défaut le rythme vérifié sur la moto. Mode adaptatif derrière un drapeau
   (10 img/s en approche de manœuvre, 5 en croisière, 2 à l'arrêt, descente après 5 s, un changement par 10 s
   au plus) : à valider sur une moto, l'écran n'a été testé qu'à 30 img/s.
3. **Envoi sans copie** : `frame.data` passe tel quel dans un `send` ; au-delà de 65 507 octets, découpe par
   `subarray`. Aucune analyse des NAL.
4. **Une seule minuterie de base** : battement 15457, battement vidéo de secours et battement BLE dérivés du
   même tic. Le battement vidéo de 2 s est accroché aux images (horloge `pts`), sans minuterie.
   Période 15457 : 200 ms par défaut (valeur éprouvée), constante `HB_MS` à essayer à 400 ms une fois une
   capture disponible (l'application officielle est à 450 ms).
5. **Écho 17818 sur événement**, tampon de réception fixe à indices, un seul `JSON.parse` par message.
6. **Aucun journal dans les chemins chauds** (`DEBUG = false`), `bikeData` seulement sur changement, 1 par seconde.
7. **BLE** : minuterie de cadence armée seulement quand la file n'est pas vide, 3 réessais d'écriture au plus.

Estimation (calculée d'après les constantes, non mesurée) : environ 6 à 15 réveils par seconde contre environ
14 à 39 pour la référence Android.

Si un futur micrologiciel imposait un chiffrement : un seul appel `DashLink.crypto.aesCtr` par image, clé dérivée
une fois par session, jamais par paquet. À noter : la crypto du kit est en JavaScript pur ; son coût sur le
téléphone serait à mesurer avant tout.

## Tests

Outillage sans dépendance : `node --test`, `node:assert/strict`, couverture intégrée de Node (seuils à partir de
Node 22). Les fragments `src/` sont chargés dans un contexte `node:vm` avec un nom de fichier absolu, condition
pour que la couverture leur soit attribuée ; la suite de scénarios est rejouée contre `module/moto.js` construit.

Seuils : 95 % des lignes et 90 % des branches sur les unités pures (codec, analyseurs, UTF-8, télémétrie,
guidage) ; 90 % / 85 % sur l'ensemble de `src/`.

Harnais : `drive(module)` avec horloge virtuelle (exécute les minuteries, renvoie les refus), un faux écran
scriptable `FakeTft` (GATT et trois pairs TCP, variantes 2024 et 2026, MTU 23 ou 512), un générateur
pseudo-aléatoire à graine, et le vrai `Broker` du kit pour que toute action refusée fasse échouer le test.

| Groupe | Contenu | Palier |
|---|---|---|
| A. Vecteurs du codec | octets exacts de la doc et des tests Kotlin : TUC GET (45 o), INSIDENAVI (46 o), 5 paquets d'activation, battement, en-tête 69 o | 1 et 2 |
| B. UTF-8 | 1 à 4 octets, `℃`, paires de substitution, séquences invalides, coupures entre morceaux | 1 |
| C. Flux de contrôle | paquets collés, coupure à chaque octet, longueur > 65 536 et resynchronisation, bruit ASCII `UC=…`, JSON brut avec accolades dans les chaînes, tampon borné | 2 |
| D. Transport BLE | ordre de l'initialisation, 150 ms entre écritures, repli sur les 4 services, réassemblage à MTU 23 et 512, appairage ou repli 3 s (2,9 s et 3,1 s), battement 5 s, reconnexion, `refused`, `stop` | 1 |
| E. Correspondances | télémétrie vers `bikeData`, guidage vers `NAVI`, musique, appel, permissions absentes | 1 |
| F. Session Wi-Fi | trois écoutes, poignée de main dans l'ordre, écho, en-tête une seule fois, images identiques à l'octet, battement jamais au milieu d'une image, attente d'une image clé après reconnexion | 2 |
| G. Fuzz | les analyseurs ne lèvent jamais d'erreur, avancent toujours, donnent le même résultat quelle que soit la découpe ; 2 000 cas par PR, 50 000 la nuit | 1 et 2 |
| H. Invariants de consommation | minuteries armées, actions par seconde, aucune copie d'image, aucun journal en régime établi, durée d'un `onEvent` | 1 et 2 |
| I. Kit réel | `check`, `pack` (seulement `manifest.json` et `moto.js`), `replay` d'une capture sans action refusée | 1 |

CI : matrice Node 18 à 24, dashlink-kit récupéré à la révision de `.kit-ref`, seuils de couverture sur Node 22
et plus, vérification du paquet avant publication.

À vérifier sur une vraie moto seulement : service BLE exposé et MTU obtenu, présence de `send_pairresult`,
tolérance de l'écho, décodage du H.264 de DashLink, fps minimal accepté, valeurs de télémétrie, icônes de
guidage, reprise après coupure de contact, consommation sur 2 h.

## Points à trancher

- **Licence.** open-cfmoto est sous AGPL-3.0 ; le kit sous Apache-2.0. Soit le module est publié sous AGPL,
  soit le code et les vecteurs de test sont réécrits à partir de la seule documentation du protocole.
- **Icônes de guidage Kove** : aucune table connue, une capture de l'application officielle est nécessaire.
- **`NAVI` sans « Mirror ON »** : non vérifié ; conditionne l'intérêt du palier 1 sans projection.
- **Réponses de l'équipe DashLink** aux questions de la demande d'évolution (remise des événements, images
  fixes, réglages de l'encodeur).
