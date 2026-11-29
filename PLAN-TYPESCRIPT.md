# Plan : conversion du pilote Kove en TypeScript

État au 2026-11-29. Point de départ : 847 lignes de JavaScript dans `src/` (10 fragments), déjà vérifiées par
`tsc --checkJs` en mode strict, 152 tests, couverture de 100 % des lignes.

## Décision proposée

Convertir **avant** F4 à F9, en gardant l'architecture actuelle : des fichiers « script » (sans `import` ni
`export`) qui partagent un espace global et sont concaténés par ordre de nom. Seule l'extension et la syntaxe des
types changent. Les vrais modules avec un bundler restent une étape facultative, plus tard (étape 5).

Pourquoi ce choix :

- **Le module publié reste lisible** : `moto.js` est la source moins les types. DashLink relit tout le code.
- **Aucun bundler** : la seule dépendance reste `typescript`, déjà installée pour la vérification.
- **Les tests ne changent pas** : ils lisent l'état interne (`link.state`, `CFG`, `txq`…) dans le bac à sable du
  kit, ce qu'un bundle en IIFE cacherait.
- **F4 à F9 s'écrivent directement en TypeScript**, une fonctionnalité par fichier, sans rien migrer deux fois.

Règle de syntaxe : **types effaçables seulement** (`erasableSyntaxOnly`). Pas d'`enum`, pas de `namespace`, pas
de propriétés de paramètre dans les constructeurs ; des unions de chaînes et des objets `as const` à la place.
Enlever les types ne change alors jamais le comportement, et la sortie garde les mêmes lignes que la source.

## Ce qui ne change pas

Format du module (un script classique `module/moto.js`), `manifest.json`, scénarios de test, rejeu du kit,
`npm run push`, seuils de couverture, types de l'API DashLink (toujours `../dashlink-kit/types/dashlink.d.ts`).

## Étapes

| # | Étape | Contenu | Fini quand |
|---|---|---|---|
| 0 | Essai sur un fichier | Convertir `00-bytes` seul et trancher les trois points ouverts ci-dessous | Les trois réponses sont écrites ici |
| 1 | Outillage | `tools/build.mjs` enlève les types puis concatène ; `--check` inchangé ; le banc d'essai charge les `.ts` ; `tsconfig.json` passe de `checkJs` à la vérification des `.ts` | `npm run coverage` vert avec un seul fichier converti |
| 2 | Conversion | Un commit par fichier, dans l'ordre des dépendances : `00-bytes`, `05-core`, `10-proto`, `20-stream`, `30-txq`, `40-link`, `41-session`, `60-wifi-control`, `61-video`, `90-main`. Les annotations JSDoc `@type` et `@param` deviennent des types en ligne ; `types.d.ts` reste | Plus aucun `.js` dans `src/`, 152 tests verts, `moto.js` identique au comportement près |
| 3 | Types du protocole | `KoveJson` devient une union par message (`msg_id`, `func`, `act`) : `send_pairresult`, version, télémétrie items 1 à 3, `CAR_INFO`, musique. Types des constructeurs `MSG` | `sessionOnJson` et les futures fonctionnalités n'ont plus de champ `unknown` à tester à la main |
| 4 | Finitions | CI (Node 18 et 20 : module construit seulement), README, PLAN.md, `.kit-ref` | CI verte sur toute la matrice |
| 5 | Facultatif : vrais modules | `import` / `export` et bundle en IIFE non minifié (esbuild) | Voir « Quand passer aux modules » |

Ordre conseillé : étapes 0 à 2 d'une traite (une demi-journée à une journée), puis F4 à F9 en TypeScript ;
l'étape 3 se fait au fil de F4 (télémétrie) et F6 (musique), qui sont celles qui lisent le plus de messages.

## Points à trancher à l'étape 0

1. **Comment enlever les types à la construction.** Deux candidats :
   - `module.stripTypeScriptTypes` de Node (présent dans Node 24 ici, expérimental) : remplace les types par
     des espaces, donc les lignes ne bougent pas ; laisse quelques lignes vides.
   - émission de `tsc` fichier par fichier, puis concaténation : sortie plus propre, mais à vérifier avec
     TypeScript 7 (version installée : 7.0.2), dont je ne connais pas précisément les options d'émission.

   Critère : `moto.js` lisible à la relecture, et build reproductible à l'octet.
2. **Couverture attribuée aux `.ts`.** Aujourd'hui les fragments sont chargés dans `node:vm` sous une URL
   `file:` et la couverture de Node leur est attribuée. Avec des types remplacés par des espaces, charger le
   résultat sous l'URL du `.ts` devrait donner la couverture ligne à ligne sans source map. À vérifier.
3. **Version de Node pour les tests.** L'enlèvement des types demande Node 22.13 ou plus. Le module construit,
   lui, reste testable en Node 18 : la CI ferait tourner les scénarios « built » partout et les scénarios
   « src » à partir de Node 22.

## Risques

| Risque | Parade |
|---|---|
| Sortie différente de la source (comportement) | Types effaçables seulement ; tous les scénarios tournent déjà sur `src/` et sur `moto.js` |
| Syntaxe trop récente pour le moteur JavaScript de DashLink | Cible ES2020 inchangée ; le module actuel utilise déjà `class`, fonctions fléchées et `for…of` ; premier essai sur le téléphone avant de convertir le reste |
| API de Node expérimentale | Elle ne sert qu'à la construction et aux tests, jamais sur le téléphone ; repli sur l'émission de `tsc` |
| Régression pendant la migration | Un fichier par commit, suite complète à chaque commit |
| Deux styles pendant F4 à F9 | Convertir avant de commencer F4 |

## Quand passer aux modules (étape 5)

Pas maintenant. Le signal : plusieurs motos ou marques dans le même dépôt, des contributeurs réguliers, ou des
collisions de noms dans l'espace global. Coût à prévoir ce jour-là : un bundler en dépendance, un point
d'entrée de test qui expose l'état interne, et la couverture par source map.
