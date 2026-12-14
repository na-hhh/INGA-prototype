# Ruisseau et bassins des salles : plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**But :** dans les deux salles, un ruisseau qui se divise en T et tombe en
cascade dans les côtés latéraux du bassin ; des bassins où l'on marche, l'eau
aux genoux ; des dalles-ponts sur les bras ; les bugs du parcours corrigés.

**Architecture :** le tracé de l'eau de chaque salle (rigole d'axe, T, deux
bras, deux becs de chute, dalles-ponts) est calculé par une fonction pure dans
un nouveau module `src/roomStream.js`, testée sous Node. `buildRoom`
(src/main.js) en tire les trous du sol, le lit, les parois, l'eau et les
zones de marche. Les bassins ont leur propre niveau d'eau, plus bas.

**Technique :** Three.js 0.180, Vite 7, `node:test` pour la logique pure,
puppeteer-core et Firefox sans fenêtre pour les essais dans la page (scripts
du scratchpad : `cmp.mjs` captures, `walk2.mjs` marche, `prof.mjs` + `phone.js`
fluidité téléphone).

**Conception :** `docs/superpowers/specs/2026-12-14-ruisseau-bassins-design.md`

## Contraintes générales

- Même principe dans la salle papier (`PAPER`, ouest, sx = −1) et la seconde salle (`ROOM_E`, est, sx = +1).
- Les rigoles et les bras gardent l'eau des couloirs : `CANAL_WATER_Y` = −0,09, lit à −0,47.
- Bassins : eau à `POOL_WATER_Y` = −0,34 (chute d'environ 25 cm), fond à `POOL_BED_Y` = −0,79 (environ 45 cm d'eau).
- On franchit les bras sur des dalles-ponts. On n'entre pas dans les rigoles ni dans les bras, mais on entre dans les bassins.
- Aucune boîte d'eau ou de lit ne traverse un mur ni n'en chevauche une autre.
- Téléphone (390×844, `?touch&q=low`) : pas de perte mesurable au balcon ni dans les salles.
- Commits : `git -c user.name="nah_h" -c user.email="adp.leandre@gmail.com"`, messages en français décrivant ce que voit le visiteur. Pas de push sur `main` sans l'accord de Léandre.

## Points de vigilance

1. **Sortir du bassin par n'importe quel bord** : la marge (0,75 m) doit rester sous la portée de 0,78 m (`reach` en eau, main.js ~9502). Testé dans la tâche 4.
2. **Marcher sur une dalle-pont, puis à côté** : on monte sur la dalle, mais on ne glisse jamais dans le bras qu'elle couvre. Testé dans la tâche 4.
3. **Les poissons du bassin** restent sous la nouvelle surface et ne passent pas dans les bras. Testé dans la tâche 4.
4. **Vue depuis la porte, de nuit** : les cascades ne doivent pas briller comme des néons ni se lire comme des vitres. Captures à 22 h dans la tâche 3.
5. **Le rocher, les bancs et la mousse** ne doivent pas recouvrir les bras ni les dalles-ponts. Testé dans la tâche 1 : le tracé évite les rectangles interdits donnés en entrée.

---

### Tâche 1 : le tracé de l'eau d'une salle (module pur)

**Fichiers :**
- Créer : `src/roomStream.js`
- Test : `tests/roomStream.test.mjs` (lancé avec `node --test tests/`)

**Interfaces :**
- Produit : `roomStreamLayout({ sx, near, zIn, zW, pool, keepOut }) -> { channels, spouts, bridges }`
  - `sx` : −1 ou +1 ; `near` : x du mur d'entrée ; `zIn` : z du centre de la rigole qui arrive du couloir (`CORR.z1 - CORR.stream / 2`) ; `zW` : largeur d'eau (`CORR.stream` = 0,5) ;
  - `pool` : `[x0, x1, z0, z1]` ; `keepOut` : liste de rectangles `[x0, x1, z0, z1]` (dalles, bancs, rochers) ;
  - `channels` : rectangles d'eau alignés sur les axes, sans recouvrement, qui partent du mur d'entrée (rigole d'axe jusqu'au T, barre du T, deux bras parallèles à x le long des côtés z = z0 et z = z1 du bassin, à `GAP` = 0,9 m du bord) ;
  - `spouts` : deux becs `{ x, z, dir: -1 | 1 }` (dir = sens z vers le bassin), placés au milieu en x du bassin, sur ses bords z0 et z1 ;
  - `bridges` : rectangles de dalles-ponts, au moins un par bras, sur le chemin le plus court entre la porte et chaque côté du bassin (largeur 1,2 m, débord 0,15 m de chaque côté de l'eau).

- [ ] **Étape 1 : écrire les tests qui échouent**

`tests/roomStream.test.mjs` (node:test, assert) : pour la salle est (sx = 1, near = 28,26, zIn = −0,92, zW = 0,5, pool = [36,16, 39,56, −3,87, −0,47]) et la salle papier (sx = −1, near = −28,26, pool = [−40,96, −36,76, −4,27, −0,07]) :
- `channels non vides, aucun recouvrement deux à deux (aire d'intersection < 1e-6)`
- `le premier canal touche le mur d'entrée (bord à near ± 0,01)`
- `les canaux forment une seule chaîne connexe (rectangles qui se touchent)`
- `aucun canal n'entre dans le bassin agrandi de 0,3 m`
- `deux becs, un sur chaque bord z du bassin, dir orienté vers le bassin, x dans [x0 + 0,4, x1 − 0,4]`
- `chaque bec touche le bout d'un bras`
- `chaque bras est couvert par au moins un pont qui le dépasse de 0,15 m de chaque côté`
- `aucun canal ni pont ne recoupe un rectangle keepOut` (keepOut = un banc [31,0, 33,4, −1,4, −0,4])

- [ ] **Étape 2 : lancer les tests, ils échouent**

Commande : `node --test tests/` · Attendu : ÉCHEC, `roomStreamLayout` introuvable.

- [ ] **Étape 3 : écrire `roomStreamLayout` dans `src/roomStream.js`**

Constantes exportées : `GAP` = 0,9, `BRIDGE_W` = 1,2, `POOL_WATER_Y` = −0,34, `POOL_BED_Y` = −0,79. Le T se place à `GAP` du bord proche du bassin. Si un keepOut coupe un bras, on écarte ce bras jusqu'à 1,6 m au plus, puis on renvoie une erreur explicite (pas de tracé silencieusement faux).

- [ ] **Étape 4 : lancer les tests, ils passent**

Commande : `node --test tests/` · Attendu : tous les tests réussis.

- [ ] **Étape 5 : commit**

`git add src/roomStream.js tests/roomStream.test.mjs` puis commit : « Salles : tracé du ruisseau en T vers les deux côtés du bassin (module roomStream, testé) ».

---

### Tâche 2 : construire le tracé dans les salles

**Fichiers :**
- Modifier : `src/main.js`, `buildRoom` (~5026-5200 : trous `holes`/`runnel`, bassin, rigole, mousse `avoid`, bancs) et les deux appels (salle papier, seconde salle).

**Interfaces :**
- Consomme : `roomStreamLayout`, `POOL_WATER_Y`, `POOL_BED_Y`, `BRIDGE_W` (tâche 1).
- Produit : `R.stream = { channels, spouts, bridges, pool }` sur chaque salle, lu par les tâches 3 et 4.

- [ ] **Étape 1 : capture de référence**

Commande (scratchpad) : `FP=1 HOURS='[11,22]' VIEWS='[[29,1.6,-2.2,-1.5708,-0.35],[37.9,7.0,-2.2,-1.5708,-1.45],[-29,1.6,-2.2,1.5708,-0.35],[-38.9,6.3,-2.2,1.5708,-1.45]]' node cmp.mjs avant-ru http://localhost:5173/` · Attendu : 8 captures, « no errors ».

- [ ] **Étape 2 : remplacer la rigole par le tracé**

- Supprimer `runnel` et son encoche dans la margelle.
- Trous du sol : bassin + `channels`.
- Pour chaque canal : lit `riverBedMat.box` à −0,47, parois de béton fermées aux extrémités, sauf là où deux canaux se touchent et au bec. Eau `canalWaterMat` à `CANAL_WATER_Y`.
- Bassin : lit à `POOL_BED_Y`, eau à `POOL_WATER_Y`, quatre parois pleines de `POOL_BED_Y` à 0, la paroi côté bec y compris (l'eau tombe par-dessus).
- Dalles-ponts : `benchMat()`, dessus à +0,06, posées sur les deux margelles.
- Mousse : `avoid` reçoit le bassin, les canaux et les ponts.
- `keepOut` reçoit les dalles d'œuvres, les bancs et les rochers de la salle.
- Si un banc gêne le tracé, on déplace le banc (les bancs restent dans l'axe, de part et d'autre du passage).

- [ ] **Étape 3 : vérifier**

Commandes : `eslint` (config du scratchpad) sur `src/main.js` → 0 erreur ; puis les captures de l'étape 1 avec le tag `t2`.
Attendu :
- les deux bras et les ponts sont visibles depuis la porte ;
- pas d'encoche dans la margelle ;
- aucune eau visible à travers un mur ;
- « no errors ».

- [ ] **Étape 4 : commit** : « Salles : le ruisseau se divise en T et contourne le bassin ; dalles-ponts sur les bras ; bassin plus bas, parois pleines ».

---

### Tâche 3 : les cascades

**Fichiers :**
- Modifier : `src/roomStream.js` (ajouter `createFall({ x, z, dir, width, top, bottom, time })`, qui renvoie un `THREE.Group`) et `src/main.js` (une chute par bec, temps branché sur `causticUniforms.uCausticTime`).

**Interfaces :**
- Consomme : `R.stream.spouts` (tâche 2), `CANAL_WATER_Y`, `POOL_WATER_Y`.
- Produit : rien pour les autres tâches.

- [ ] **Étape 1 : écrire `createFall`**

- La nappe : bord incurvé au départ (lèvre), qui tombe en parabole de `top` à `bottom`, sur toute la largeur du bec (`zW`).
- Le shader : filets qui défilent vers le bas, transparence qui s'ouvre en bas, couleur et clarté qui suivent l'éclairage de la scène (MeshStandard + `onBeforeCompile`, pas MeshBasic), pour que la nuit elle ne brille pas.
- Au pied : une écume en anneau animé et quelques bulles (InstancedMesh de 12 au plus) à la surface du bassin.

- [ ] **Étape 2 : vérifier en captures**

Commandes : vues de près de chaque bec à 11 h et à 22 h (caméra à 2 m du bec, à 1,2 m de haut, tournée vers lui) ; captures depuis la porte (tâche 2, étape 1).
Attendu :
- la nappe a du volume et du mouvement (deux captures à 0,5 s d'intervalle diffèrent) ;
- de nuit, elle n'est pas plus claire que l'eau autour ;
- « no errors ».

- [ ] **Étape 3 : commit** : « Bassins : le ruisseau tombe en petite cascade de chaque côté, écume et bulles au pied ».

---

### Tâche 4 : marcher dans les bassins, sur les ponts ; les poissons

**Fichiers :**
- Modifier : `src/main.js`, `hallGround` (~6997, branche des salles), les `stands` de `buildRoom`, les poissons (~4386-4420 : `LOOPS_EXTRA[sx+'p']`, `depth` des poissons `shallow`).
- Test : `walk2.mjs` du scratchpad, complété (points ci-dessous).

**Interfaces :**
- Consomme : `R.stream` (tâche 2), `POOL_BED_Y`, `POOL_WATER_Y`.

- [ ] **Étape 1 : ajouter les points de marche (ils échouent)**

Dans `walk2.mjs`, pour chaque salle (calculés depuis `I.rooms`, à exposer dans `window.__inga` en dev) :
- `centre du bassin` : `canOccupy` vrai, sol `water`, y = `POOL_BED_Y` + 0,04 (± 0,01) ;
- `bord du bassin, côté banc` : vrai, sol `stone`, y = 0 ;
- `milieu d'un bras` : faux ;
- `sur une dalle-pont` : vrai, y = +0,06 ;
- `dans la rigole d'axe` : faux.

Un essai de marche : partir du centre du bassin vers chaque côté (4 directions, 3 s de pas). Attendu : on sort à chaque fois (y final ≥ 0).

- [ ] **Étape 2 : lancer, constater l'échec**

Commande : `node walk2.mjs http://localhost:5173/` · Attendu : les lignes « centre du bassin » et « sur une dalle-pont » marquées XX.

- [ ] **Étape 3 : marche et poissons**

- `hallGround` : bassin → `{ y: POOL_BED_Y + 0.04, surface: 'water' }` ; pont → `{ y: 0.06, surface: 'stone' }`.
- Stands : retirer le bassin, garder les canaux, sauf sous les ponts.
- Poissons du bassin : profondeur entre `POOL_BED_Y` + 0,08 et `POOL_WATER_Y` − 0,06 ; boucle `LOOPS_EXTRA[sx+'p']` dans le bassin seulement. Quand le visiteur est dans le bassin, à moins de 1,2 m, le poisson s'en éloigne (même logique que la fuite au passage rapide).
- Les rides (`rippleData`) suivent le visiteur dans le bassin.

- [ ] **Étape 4 : lancer, tout passe**

Commande : `node walk2.mjs http://localhost:5173/` · Attendu : toutes les lignes en OK, sorties du bassin réussies dans les 4 directions.

- [ ] **Étape 5 : commit** : « Bassins : on y entre et on y marche, l'eau aux genoux ; dalles-ponts praticables ; les carpes s'écartent du visiteur ».

---

### Tâche 5 : les bugs du parcours

**Fichiers :**
- Modifier : `src/main.js`, ruisseau des couloirs et jonction sous le mur de la galerie (~2180-2215, `CORR_STREAMS` ~3823), matériau de l'eau si les reflets en bâtonnets viennent de là.

- [ ] **Étape 1 : faire le tour en captures**

Commande : 10 vues sur tout le parcours, à 11 h et 22 h. Coordonnées :
- jonction ouest et est sous le mur : `[±12,0, 1,6, −1,5, …]` et vue basse `[±13,2, 0,4, −0,9, …]` ;
- milieu de chaque couloir ;
- seuil de chaque salle ;
- bout de chaque bras.

Attendu : la liste des défauts encore visibles. Ne corriger que ceux de la conception et ceux que ce tour révèle.

- [ ] **Étape 2 : corriger la jonction**

L'eau et le lit du couloir s'arrêtent dans l'épaisseur du mur, sans en sortir. Le mur garde une ouverture basse, juste à la hauteur de l'eau. La mousse ne se pose que sur du sol (contrôle par `hallGround`, rien au-dessus du vide).

- [ ] **Étape 3 : corriger les reflets en bâtonnets**

Trouver leur source, avant toute retouche, en les coupant tour à tour : reflets SSR, scintillement de l'eau, rides. Corriger ensuite à la source.

- [ ] **Étape 4 : refaire le tour de l'étape 1** · Attendu : plus aucun des défauts listés.

- [ ] **Étape 5 : commit** : « Ruisseau : jonction propre sous le mur de la galerie, plus de reflets en bâtonnets ».

---

### Tâche 6 : vérification d'ensemble et note de suite

**Fichiers :**
- Modifier : `SUITE.md` (session du 14 décembre : épuration, zones, ruisseau).

- [ ] **Étape 1 : la batterie complète**

Commandes :
- `node --test tests/` ;
- eslint ;
- `walk2.mjs` ;
- `keys.mjs` (touches X, G, F2, T, Tab, Échap) ;
- `npx vite build` (public) et `npx vite build --mode proto` ;
- fluidité téléphone avant et après dans une salle et au balcon, avec `prof.mjs` + `phone.js`, la vue « salle est depuis la porte » en plus.

Attendu :
- tout passe ;
- au téléphone, le rendu ne prend pas plus de 1 ms de plus par image qu'avant la tâche 2.

- [ ] **Étape 2 : mettre SUITE.md à jour, puis commit** : « Note de suite : session du 14 décembre ».
