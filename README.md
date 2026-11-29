# dashlink-kove

Pilote d'écran [DashLink](https://dashlink.quentin-sixt.workers.dev/developpeurs/) pour les Kove (écrans
ThinkerRide : 800X, 450 Rally). Module en `"api": 2` : il faut **DashLink 369 ou plus récent**.

État (voir [PLAN.md](PLAN.md)) :

- **Bluetooth** (F0 à F3) : connexion BLE, initialisation, appairage, battement de 5 s.
- **Projection** (F11, F12) : quand DashLink a rejoint le Wi-Fi de la moto, le pilote écoute les ports 17818,
  15456 et 15457, fait la poignée de main de contrôle (écho du battement compris) et transmet les images du
  guidage encodées par DashLink.
- Pas encore : télémétrie, guidage par flèches, musique (F4 à F9).

Validé sur une Kove 800X avec DashLink 374 (Bluetooth, projection, 10 images/s). La 450 Rally n'a pas été essayée : avec ce réglage d'écran, les bandeaux de la 800X ne sont pas appliqués.

Pour ouvrir la projection, le module envoie à l'écran l'état « Mirror » (23) après l'appairage, et l'éteint à
l'arrêt. L'état « DVR » (21) des applis de référence n'est pas envoyé : la projection fonctionne sans lui (essai
sur une 800X). Le port 15457 bat toutes les 450 ms.

Réglages proposés au motard (DashLink 376 ou plus récent, Moto › Modules › Réglages du module) : images par
seconde, netteté (débit), écran (800X ou 450 Rally), hauteur des bandeaux que l'écran recouvre, journal détaillé.
Leurs valeurs par défaut sont celles de `src/05-core.js` ; un test vérifie que le manifeste et le code concordent.

## Organisation

```
module/     ce qui part sur le téléphone : manifest.json et moto.js (généré, ne pas modifier)
src/        les sources, concaténées par ordre de nom
tools/      build.mjs
test/       unit/ (codec), scenario/ (faux écran Kove), smoke/ (check, pack, replay du kit), fixtures/
```

Le kit DashLink est attendu dans `../dashlink-kit` (ou `DASHLINK_KIT=<chemin>`), à la révision de `.kit-ref`.
Une seule dépendance de développement, `typescript`, pour vérifier les types de `src/*.js` (`npm install` une fois).
Le module lui-même n'a aucune dépendance. Node 18 ou plus (22 ou plus pour les seuils de couverture).
Conversion en TypeScript : voir [PLAN-TYPESCRIPT.md](PLAN-TYPESCRIPT.md).

```
npm run build       src/ → module/moto.js
npm run types       vérification des types (tsc --checkJs, mode strict)
npm test            build à jour + types + tous les tests
npm run push        envoie module/ sur le téléphone (adb)
npm run coverage    tests + seuils (90 % des lignes, 85 % des branches)
npm run replay      rejoue test/fixtures/capture-projection.txt avec l'outil du kit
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
- **Journal détaillé** (chaque message échangé, débit vidéo mesuré toutes les 5 s) : réglage « Journal
  détaillé » du module dans DashLink, ou `npm run push:debug` pour l'avoir dès le démarrage.
- **Capture** : Atelier › « Exporter la capture », puis sur l'ordinateur :
  ```
  adb pull /sdcard/Download/<nom>.txt captures/
  node ../dashlink-kit/tools/dashlink.mjs replay module captures/<nom>.txt
  ```
  Le rejeu refait tourner le pilote face à ce que l'écran a réellement envoyé. `--full` montre les octets entiers.
- **Bluetooth qui refuse** : l'événement `closed` (étape et erreur d'Android) est au journal ; l'Atelier montre
  la fiche de l'appareil dans « Bluetooth de la moto ».

## Licence

Apache-2.0, © 2026 Hatles : voir [LICENSE](LICENSE) et [NOTICE](NOTICE).
