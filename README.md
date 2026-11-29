# dashlink-kove

Pilote d'écran [DashLink](https://dashlink.quentin-sixt.workers.dev/developpeurs/) pour les Kove (écrans
ThinkerRide : 800X, 450 Rally). Module en `"api": 2` : il faut **DashLink 369 ou plus récent**.

État : liaison Bluetooth (F0 à F3 de [PLAN.md](PLAN.md)). Le pilote se connecte à l'écran en BLE, envoie
l'initialisation, suit l'appairage et tient le battement de 5 s. La télémétrie, le guidage et la projection
vidéo viennent ensuite.

## Organisation

```
module/     ce qui part sur le téléphone : manifest.json et moto.js (généré, ne pas modifier)
src/        les sources, concaténées par ordre de nom
tools/      build.mjs
test/       unit/ (codec), scenario/ (faux écran Kove), smoke/ (check, pack, replay du kit), fixtures/
```

Le kit DashLink est attendu dans `../dashlink-kit` (ou `DASHLINK_KIT=<chemin>`), à la révision de `.kit-ref`.
Aucune dépendance npm ; Node 18 ou plus (22 ou plus pour les seuils de couverture).

```
npm run build       src/ → module/moto.js
npm test            build à jour + tous les tests
npm run coverage    tests + seuils (90 % des lignes, 85 % des branches)
npm run replay      rejoue test/fixtures/capture-ble.txt avec l'outil du kit
npm run pack        → io.github.hatles.kove-<version>.dlx
```

## Sur le téléphone

1. DashLink › Réglages › Appli : 7 appuis sur « Version », puis Serveur et développeur › **Atelier des modules**.
2. Débogage USB activé, téléphone branché :
   ```
   npm run push
   ```
   (copie `module/manifest.json` et `module/moto.js` dans `modules-dev/kove/` ; le module est rechargé à chaque envoi).
3. Dans l'Atelier : « Piloter l'écran avec ce module ». Choisis l'écran : photo du QR code de connexion de la
   moto, ou Moto › Modules sous le pilote (recherche des écrans à portée).

## Déboguer

- **Journal en direct** dans l'Atelier : les `log` du pilote, les refus de DashLink, et en option chaque octet.
- **Journal détaillé** (chaque message JSON reçu de l'écran) : `debug: true` dans `src/05-core.js`, puis
  `npm run build` et `npm run push`. À remettre à `false` ensuite.
- **Capture** : Atelier › « Exporter la capture », puis sur l'ordinateur :
  ```
  adb pull /sdcard/Download/<nom>.txt captures/
  node ../dashlink-kit/tools/dashlink.mjs replay module captures/<nom>.txt
  ```
  Le rejeu refait tourner le pilote face à ce que l'écran a réellement envoyé. `--full` montre les octets entiers.
- **Bluetooth qui refuse** : l'événement `closed` (étape et erreur d'Android) est au journal ; l'Atelier montre
  la fiche de l'appareil dans « Bluetooth de la moto ».

## Licence

À trancher (voir PLAN.md) : le protocole vient de la documentation d'open-cfmoto, sous AGPL-3.0.
