# Suite du travail — note pour la prochaine session

## ▶ NETTETÉ DES TABLEAUX ET TÉLÉCHARGEMENTS (2 janvier 2027, PC NixOS)

- **Netteté devant une œuvre** (`artDetailStep`, `detailBoost` dans main.js) :
  dans la zone spectateur, la résolution monte — ordinateur 1,5 (LÉGER 1,25),
  téléphone jusqu’à sa densité d’écran (max 2). Si ça tombe sous 50 i/s, elle
  redescend et retient ce plafond (`detailBoost.max`) pour la suite.
- **Plus de double téléchargement** : les fichiers préchargés pendant l’accueil
  sont réutilisés (modificateur d’URL du `THREE.DefaultLoadingManager`, bloc
  « PRE » dans main.js) ; les rochers scannés (scanRocks.js) passent aussi par
  lui. Visite : 61,6 Mo, aucune seconde demande (avant : ~35 Mo en double).
- Vérifié : tournée sans erreur, 56 tests, construction publique OK.
- Reste : img-0887 n’a qu’une photo de 811×1060 → refaire une photo (ou un
  scan avec l’atelier) ; les originaux HEIC ne se décodent pas ici.

## ▶ CIEL AUTONOME ET GÉANTE AUX ANNEAUX (1er janvier 2027, PC NixOS)

- **Arêtes du cube visibles dehors quand le temps change** : c'était le
  panorama lointain (MOYEN/LÉGER), refait face par face ; le ciel y était
  dessiné, donc chaque face avait un ciel d'un instant différent. Le ciel
  (dôme, soleil, lune, planètes, étoiles, nuages `cloudDome`) est maintenant
  dessiné EN DIRECT à chaque image ; le panorama ne garde que les îles (et la
  mer de nuages, la brume), sur fond transparent, posé par-dessus le ciel par
  une boîte qui suit le visiteur (`pano`, `farView` dans main.js). Quand le
  soleil avance de plus de 2°/s (la boule du temps), tout le panorama est
  refait d'un coup (toutes les 2 images, 4 sur téléphone) ; en marchant, une
  face par image (îles sans à-coups). Mesuré : ~60 i/s en marchant (MOYEN).
- Nuages du ciel 3× plus mouvants ; étoiles plus denses (3 calques), ciel
  étoilé qui dérive en continu (`t * 0.004` dans sky.js), plus d'étoiles
  filantes.
- **Géante aux anneaux face au balcon** (référence Subnautica 2) — MISE À JOUR : 31° de rayon (immense), anneaux de 1,15 à 1,82 rayon, RING_OPEN 13°, des centaines d’annelets (`ringFine`, `ringSharp`, `ringColor` : octaves de bruit 1D, tons crème/rouille/gris, rayons sombres), tons chauds et plus opaques de jour. Version précédente : l’ancienne
  géante pâle déplacée droit devant (+z, 11° de haut, 18° de rayon), anneaux
  procéduraux nets (`ringAlpha` dans sky.js : bandes, divisions, anneau fin
  extérieur), vus sous `RING_OPEN` = 10° avec le balcon juste SOUS leur plan →
  le bord proche passe en arche au-dessus (le « pont ») ; `RING_ROLL` = 12° de
  biais. Ombre de l'anneau sur la planète, de la planète sur l'anneau.
  Jupiter déplacée à droite (−95°) pour ne pas croiser le pont.
- **Deux soleils (Tatooine), planète bleue, jour moins clair** (suite) :
  second soleil plus petit et orangé (`sun2Dir`, `SUN2_AZ` 0,2 rad, `SUN2_EL`
  0,07, `SUN2_COL` dans sky.js) qui suit le premier ; ses disques sont peints
  après la géante (ils percent les anneaux, cachés par la planète) ; il
  éclaire aussi la géante (second croissant orangé) et réchauffe la lumière
  du soleil (`sun.color.lerp(SUN2_COL, 0.16)`), sans ombre propre. Géante
  passée en BLEU (palette de `giantSurface`). Jour : exposition −17 % en plein
  jour, ciel `#4378bd`, horizon `#c3d1dd`, brume 0,0018 (`ATMOS_DEFAULTS` —
  une atmosphère déjà enregistrée dans le navigateur garde ses valeurs),
  perspective aérienne des îles plus légère (`uAtmo` 0,002 / 0,62, brume
  blanche 0,4 au lieu de 0,7).
- **Double ombre** (ÉLEVÉ seulement) : `sun2`, lumière orangée avec sa propre
  ombre (2048), refaite sur l'image `Q.shadowEvery - 1` ; dedans, le toit
  l'arrête ; sous les fentes, deux séries de bandes (blanche + orangée).
- **Chaussons de l'entrée au choix** : les 3 paires du caillebotis
  (`SLIPPER_PAIRS`) — brun = pressé ×1,5, fauve = promeneur ×1, crème =
  flâneur ×0,65 (`slipperPace`, appliqué à la marche dans le hall). E / toucher
  pour enfiler ; la paire quitte le caillebotis, les chaussons aux pieds
  (`slippers.setColor`) prennent sa couleur ; mémorisé (`inga-chaussons`).
  Mesuré : 1,7 / 2,6 / 3,8 m/s.
- **Fumée** (smokeFlow.js) : plus dense (3 niveaux de volutes), creux autour
  du visiteur selon sa vitesse, fumée repoussée qui bouillonne. Bacs
  (`spill: { floor, rim, margin }` : bassins des salles, bassins du balcon) :
  quand on y entre, la fumée chassée passe la margelle, se dépose au sol en
  nappe qui s'écoule et s'efface à ~1 m ; retombe en ~2 s après. Bac vide :
  le rayon ne parcourt que le bac (coût inchangé). Sous le sol, la fumée
  n'est visible que par l'ouverture du bac (`under`).
- **Relief des peintures** réduit : `ART_RELIEF` 0,3 % (≈ 8 mm), `ART_NORMAL`
  0,16. La hauteur est devinée d'une seule photo ; pour un vrai « scan », il
  faudrait une série de photos (voir note de Claude à Léandre : photométrie).
- **Optimisation petites machines** (téléphone, LÉGER) : ciel allégé
  (`SKY_LITE` : 4 octaves d'anneaux, 2 couches d'étoiles), panorama une face /
  2 images en marchant, / 8 à l'arrêt, îles en direct à 25 m (dedans) et 110 m
  (dehors). Mesuré (moyenne ms, même vue, cette machine) : LÉGER hall 5,47 vs
  5,71 sur l'ancien main ; téléphone simulé (`?q=medium&touch`) 6,09 vs 6,48.
- **Atelier de scan** (à part, PAS sur `main` — demande de Léandre) : branche
  indépendante `atelier-scan`, dossier `~/projets/INGA-atelier-scan`
  (`npm start` → http://localhost:5198/). Des photos d'une œuvre (6 à 8,
  lampe rasante qui tourne, appareil fixe) au fichier fini `<id>.oeuvre.zip`
  (fiche + cartes + compte rendu), installé dans la galerie (bouton ou
  `node outils/installer.mjs`). La galerie lit `"scan": true` (main.js,
  `artNormalK`). Prochaine étape prévue : les sculptures (sculpture/PLAN.md).
- Poussé sur `main` avec l’accord de Léandre (1er janvier 2027). Reste : avis sur le pont de jour (encore un peu pâle sur ciel
  clair).

## ▶ FUSION DU 1er JANVIER 2027 (PC NixOS)

Le travail du PC (branche `inga-proto-boost`, sauvegardé sur GitHub dans
`sauvegarde-nixos-2027-01-01`) est fusionné avec celui du Mac
(`origin/inga-lele-dev` 408564a). Choix faits à la fusion :
- Gardé du Mac : hall agrandi, 7 œuvres (les 3 nouvelles comprises), relief
  3D et toiles encastrées (NICHE_JOUR / NICHE_RETRAIT), deux ruisseaux dans
  l'entrée et les couloirs (ruisseaux de fumée), ruisseaux des salles le long
  des murs, zone unique devant les œuvres (workZone), bancs replacés,
  pantoufles, panorama lointain (farView), réglages téléphone.
- Gardé du PC :
  - le miroir galet (~2,4 × 1,7 m) sur le mur gauche de l'entrée, qui ne
    s'éteint plus de loin ;
  - le passage secret (porte de béton entrouverte + dalle-pont), qui dépose
    maintenant au centre de la zone d'une œuvre au hasard ;
  - le livre « La vie devant soi » ;
  - les îles façon Pandora (colonnes en dôme, végétation en volume
    src/leaves3d.js, roche, lianes qui ne traversent plus la roche) ;
  - les planètes éclairées par le vrai soleil et replacées.
- Tailles des toiles murales : Dondotto 3,4 m, les autres 2,7 m (les
  nouvelles ramenées à 2,7 m comme les anciennes).
- Vérifié : node --test (56), lint sans erreur, les deux compilations,
  prototype et édition visiteur chargés sans erreur de page.

## ▶ REPRISE SUR LE PC NIXOS (note du 27 décembre 2026, écrite depuis le Mac)

État de référence : `origin/inga-lele-dev` = `origin/main` = commit `7141bee`
(« Mains retirées ; toiles encastrées… »), au moins. Tout ce qui a été fait
sur le Mac est poussé.

À faire en arrivant sur le PC NixOS, DANS L'ORDRE :
1. `git fetch origin` puis `git status` / `git log --oneline -5` : regarder
   ce que le PC a en local qui n'est PAS sur GitHub. Le travail « miroir /
   passage secret » fait sur ce PC n'a jamais été poussé (voir la session du
   21 décembre plus bas).
2. Avant toute fusion, mettre ce travail local à l'abri :
   `git branch sauvegarde-nixos-$(date +%F)` puis
   `git push origin sauvegarde-nixos-$(date +%F)`.
3. Fusionner avec le travail du Mac : `git merge origin/inga-lele-dev`
   (plutôt qu'un rebase : l'historique reste lisible). Conflits attendus
   surtout dans `src/main.js` (fichier énorme, ~10 000 lignes) et `SUITE.md` :
   garder LES DEUX côtés (le miroir du PC + tout ce qui suit).
4. Vérifier : `npm run dev -- --port 5180` → la galerie démarre, le miroir est
   là, les toiles des murs est/ouest sont dans leurs niches ; `node --test
   tests/` passe.
5. Pousser : `git push origin HEAD:inga-lele-dev`, puis, avec l'accord de
   Léandre, `git push origin HEAD:main`. `main` = le site public
   inga-proto.art, reconstruit par le NAS d'une amie (avec du retard ;
   l'action GitHub « Deploy » échoue, secrets Tailscale absents : normal).

Ce qui a été fait sur le Mac depuis le 21 décembre (détails dans les sessions
plus bas) :
- Fumée plus fluide ; deux ruisseaux de fumée dans l'entrée et les couloirs,
  qui longent les murs des salles et plongent dans les bassins (bassins
  d'équerre) ; jointures de l'entrée et petit pont réparés.
- Bancs, jardinières, etc. replacés après l'agrandissement du hall.
- Fluidité : hall et salles (résolution qui ne change plus sans arrêt,
  ombres et plantes allégées, plus de recompilations de matériaux en cours de
  route). Marche dans le hall : p50 ≈ 18 ms, p95 ≈ 35–40 ms.
- 3 nouvelles œuvres (gris-blanc, visage, jaune-bleu : titres, dimensions,
  années À CONFIRMER par Léandre) ; VRAI RELIEF 3D sur toutes les toiles
  (surface déplacée par la carte de hauteur, 3 niveaux de détail) ;
  couleurs FIDÈLES à la toile (`artTrue` : pas de tone mapping sur les toiles).
- Domaines (îles flottantes, plantes) retirés pour la fluidité ; leur code
  est gardé dans la branche `sauvegarde-domaines`.
- Corps puis mains de béton qui tenaient les toiles : essayés, puis RETIRÉS à
  la demande de Léandre (code inactif gardé : `src/handSculpt.js`).
- DERNIER ÉTAT : chaque toile des murs est/ouest est ENCASTRÉE dans une
  niche du mur de béton (6 cm de jour autour = un cadre, face 1,5 cm en
  retrait). Réglages : `NICHE_JOUR`, `NICHE_RETRAIT` dans `src/main.js`.

Reste à faire / idées en attente :
- Titres, dimensions, années des 3 nouvelles œuvres.
- Peut-être un cadre plus large ou une toile plus enfoncée (à voir avec
  Léandre).
- Le petit à-coup au premier geste (création du contexte audio).


Dernière session : 22 novembre 2026. Prochaine étape : la 3 (textures en relief). Aussi fait depuis : néons au sol en rubans de lumière, poussière dans les rayons, archipel aléatoire, oiseaux, brouillard des îles, boule du temps, balcon, plantes suspendues qui poussent jusqu'aux fleurs (voir README). Branche de travail : `inga-lele-dev`
(poussée aussi sur `main`). Le site public (inga-proto.art) est servi par le
NAS d'une amie : il ne se met à jour que lorsqu'elle le reconstruit depuis
`main` (l'action GitHub « Deploy » échoue faute de secrets Tailscale).

## Session du 21 décembre 2026 (Mac Intel ; fluidité, téléphone)

Le travail du miroir / passage secret fait sur le PC NixOS n'a JAMAIS été
poussé : il est resté sur ce PC (à pousser dès qu'on y a accès :
`git push origin HEAD:inga-lele-dev`, puis fusionner avec ce qui suit).
- `main` = édition VISITEUR (`npm run build`, par défaut) : galerie seule,
  pas de domaines ni de mode créatif. Le prototype (`npm run dev`, port
  5180) garde le mode créatif et l'éditeur pour le JSON du monde.
- Panorama du paysage lointain (LÉGER et MOYEN) : îles, ciel, nuages, brume
  dessinés dans un cube autour du visiteur, une face toutes les 3 images
  (calque FAR_LAYER = 4, `farView` dans main.js). Mac Intel Iris Plus :
  ~29 → ~8 ms par image. ÉLEVÉ dessine encore le paysage en vrai.
- Résolution : plafonds relevés, analyse au chargement par paliers, après
  préparation des îles ; descend d'une qualité si < ~45 i/s. Clés
  `inga2-*` (tout le monde se recalibre une fois).
- Téléphones : MOYEN par défaut (LÉGER si trop lent, retenu). Œuvres en
  1 536 px puis pleine définition devant l'œuvre ; ordinateur en LÉGER :
  pleine définition dès l'entrée.
- Smartphone : paysage obligatoire (invitation à l'accueil, écran « Tournez
  votre téléphone » + pause dans la galerie) ; pouce gauche = joystick FIXE
  (déplacement), pouce droit = caméra (glisser, sans joystick) ; mode app
  plein écran (manifest, icônes public/app, invitation iPhone « Partager →
  Sur l'écran d'accueil »).
- Plus de flou d'arrière-plan (backdrop-filter) au-dessus de la 3D :
  ~17 ms par image sur écran de téléphone.
- Œuvres : UNE seule zone, un rectangle tracé au sol devant chaque œuvre
  (workZone) ; dedans, vue idéale (l'œuvre entière) ; dehors, les yeux.
  Téléphone : plus de cartel ni de loupe ni de « Touchez pour découvrir »
  (ils recouvraient l'œuvre) — à refaire proprement plus tard.
- Joystick plus petit (112 px), épuré (anneau fin, traînée centre → galet) ;
  regard au pouce droit ralenti (LOOK_K 0,0032), validé fluide sur iPhone.
- Test téléphone : `npx vite --mode public --host 0.0.0.0 --port 5181`, puis
  http://<IP du Mac>:5181 sur l'iPhone (même Wi-Fi).
- À vérifier sur un vrai iPhone : fluidité en MOYEN, vitesse du regard
  (LOOK_K), confort du joystick.

## Sessions du 14 et 15 décembre 2026 (branche `inga-proto-boost`)

Deux sessions Claude en parallèle le 14 (Claude 1 : végétation des îles,
miroir, antenne ; Claude 2 : le reste), puis Claude 2 seul.
- Îles : feuillage en cartes de vraies feuilles, puis plus fourni (couronnes
  dressées, touffes de falaise ×1,5) — coût téléphone non mesurable.
- Épuration du prototype : domaines FUMÉE, BÉTON, ATELIER retirés, mode
  créatif réduit au vol libre (G) et à l'éditeur (F2). main.js 13 654 →
  ~9 700 lignes ; édition publique 1,94 → 1,36 Mo de JS. Sauvegarde :
  branche `sauvegarde-avant-epuration`. Restent : galerie, atelier des îles,
  pages Plantes (smoke3d.js gardé pour la page Liane).
- Œuvres : en première personne, la zone 1 cadre de nouveau l'œuvre.
  Poussé sur `main` (accord de Léandre) le 14.
- Ruisseau et bassins (conception : docs/superpowers/specs/2026-12-14-ruisseau-bassins-design.md,
  plan : docs/superpowers/plans/2026-12-14-ruisseau-bassins.md) :
  - tracé des salles calculé dans src/roomStream.js (testé : `node --test tests/*.test.mjs`) :
    rigole d'axe, T, deux bras, deux becs ; dalles-ponts sur la barre et les bras ;
  - cascades (src/waterFall.js) : nappe courbe, écume, bulles ;
  - bassins plus bas (eau −0,34, fond −0,79) : on y marche, l'eau aux genoux,
    les carpes s'écartent ; le courant des couloirs file vers les salles ;
  - salles en ÎLOT (choix de Léandre) : mousse dans le T, dalles des œuvres
    autour tournées vers l'îlot, rochers près des chutes, grand rocher au bout ;
  - bugs : mousse au-dessus de l'eau (blocs de mousse en double retirés),
    eau en double à la jonction et aux seuils.
- Galerie : deux bancs de béton sur la ligne du milieu, bout à bout ; le
  livre sur celui du nord ; plus de bancs dans les salles.
- Scripts de test (scratchpad de session, à recopier si besoin) : walk2,
  walkpool, bancs, ilot, eau, keys, cmp (captures), prof + phone2 (téléphone).

Fait le 15 décembre :
- Entrée : miroir galet (~2,4 × 1,7 m) sur le mur gauche au-dessus du
  ruisseau, qui ne s'éteint plus de loin ; passage secret (porte de béton
  entrouverte + dalle-pont) qui téléporte devant une œuvre au hasard, en zone 1.
- Livre « La vie devant soi » (Romain Gary / Émile Ajar, Folio), agrandi.
- Toiles des murs est/ouest dans des niches de 28 cm, plus petites.
- Îles façon Pandora (spec : docs/superpowers/specs/2026-12-15-iles-planetes-design.md,
  plan : docs/superpowers/plans/2026-12-15-iles.md) :
  - colonnes hautes au sommet en dôme de jungle, sans pics, variées ;
  - plus de feuilles sur les parois, dans le vide, ni sur les lianes ;
  - végétation en volume (src/leaves3d.js : feuilles pliées, vraies tiges) ;
  - canopée bosselée au loin ;
  - roche en strates et veines, sol de mousse ;
  - nouvelle clé d'archipel : `ingaWorld:hall:pandora`.
- Tests : `node --test tests/*.test.mjs` (69) + scripts de page du scratchpad.

À FAIRE ensuite : les planètes (plus réalistes, mieux placées — même spec,
points 5 et 6, plan à écrire).

Anciennes demandes (faites) :
- Miroir de l'entrée : pas en forme de porte, un peu surélevé, sur le côté
  gauche de l'entrée ; il n'affiche plus rien quand on s'éloigne (bug : reflet
  calculé seulement à < 14 m). Derrière lui, un passage secret mais visible
  (porte de béton entrouverte) qui téléporte devant une œuvre au hasard, la
  caméra en zone 1, cadrée sur l'œuvre.
- Le livre : « La vie devant soi », Romain Gary (Émile Ajar), Folio — plus
  grand, titre lisible.
- Reflet du soleil en bâtonnets dans les bassins, vu de haut seulement (vol
  libre) : source = soleil sur les ondes qui tournent ; anti-crénelage essayé,
  pire — à reprendre.

## Session du 10 décembre 2026

- Œuvres : catalogue src/oeuvres.json, photos redressées + relief (hauts/bas),
  brillance, ombre des creux, loupe de détail (meta.json). Dondotto seul sur
  le mur est, N°117 + bleu sur le mur ouest, IMG_0887 en salle papier
  (au bout du couloir ouest, présentoir). Sous chaque œuvre au mur, une
  plateforme de béton au-dessus du canal.
- Vue : avatar-antenne bleu (3ᵉ personne) ; devant une œuvre, zone
  spectateur (cadrage idéal, avatar effacé) puis première personne de près
  — mélange selon la seule position (viewBegin / viewEnd).
- Sol : canal transversal du milieu retiré (NO_CROSS) ; eau non
  franchissable sauf ponts/plateformes ; canal nord prolongé sur le balcon
  (rigole x = -10) jusqu'à une cascade dans le vide.
- Chargement : accueil sans calcul, écran de chargement réel, autotest de
  qualité (calibrate), éclairage en boucle (compilation 1ʳᵉ visite ~92 s →
  ~21 s), préchargement pendant l'accueil, roches/textures livrées.
- À FAIRE : réduire encore la 1ʳᵉ compilation ; retirer complètement béton /
  fumée de l'édition publique ; refaire l'entrée ; vraies dimensions,
  textes, titres, photo originale d'IMG_0887 ; tester sur téléphone.

## Édition publique — FAITE le 5 décembre 2026 (sur inga-lele-dev, pas encore sur main)

- Règle des branches : `main` = site public (galerie seule, aucun réglage),
  mis à jour seulement avec l'accord de Léandre ; on travaille sur
  `inga-lele-dev`.
- PUBLIC par défaut pour TOUTE compilation (`vite build`, `npm run build`,
  quoi que lance le NAS) et `npm run dev:public`. PROTOTYPE seulement avec
  `npm run dev` (serveur local) ou `npm run build:proto`. Drapeau :
  `src/edition.js`.
- Public : seules les touches de visite passent (ZQSD/WASD, flèches, Espace,
  Maj, E, Échap) ; pas de menu, domaines, créatif, éditeur, vol, 3ᵉ personne,
  aide H ; invite « Cliquez pour reprendre la visite » quand la souris est
  libérée ; mémoire du navigateur isolée (préfixe inga-public:) ; pages
  /plants/ non construites.
- Fluidité (toutes éditions) : ombres des projecteurs et rubans éteints
  sautés dans les shaders, filtre d'ombre léger pour les néons, soleil et
  néons rafraîchis à tour de rôle, îles lointaines allégées (végétation et
  roches), reflets SSR sans passe de normales, à demi-résolution.
  Mesuré (temps carte graphique, 1600×900) : ÉLEVÉ ~33-38 ms → 13 (jour) à
  20 (nuit) ; MOYEN 12-15 → 6-8 ms ; LÉGER ~4,5 ms.
- Encore possible : MOYEN pourrait recevoir l'occlusion ambiante (~2 ms) et
  le brouillard volumétrique (~1 ms) d'ÉLEVÉ ; la nuit, les 11 rubans de
  néon coûtent ~5 ms en ÉLEVÉ (une limite de portée assombrit le plafond :
  abandonnée).

## (Archive) édition publique « galerie seule » — demande du 4 décembre 2026

Beaucoup de gens ont accès au site : `main` ne doit plus montrer que la
galerie finie. Tout le reste (fumée, béton, atelier des îles, plantes,
outils, construction, éditeur) reste dans le prototype : c'est la base de
travail, on ne supprime rien.

**Ce que le visiteur peut faire (édition publique)** : marcher, sauter,
regarder, s'asseoir, ouvrir la porte, voir et interagir avec les tableaux et
ce qui est posé dans la galerie (boule du temps, etc.). Les îles restent
visibles comme paysage par la baie.
**Ce qu'il ne voit plus** : menu (Échap), sélecteur de domaines (Tab,
1-2-3-4…), fumée (bac et fumée du hall), béton, atelier des îles, plantes,
mode créatif (X), outils (1-9, B, F, V, G), éditeur (F2), troisième personne
(T), vol libre, panneaux de réglage, pages /plants/. Pas de menu au
lancement.

**Page d'accueil : on la GARDE** (Léandre : « géniale », le craquellement
aussi). Mais à optimiser ensuite :
- elle saccade encore un peu pendant le chargement (à-coups ~0,2 s) ;
- dès que la barre est glissée jusqu'au bout, on doit entrer DIRECTEMENT :
  aujourd'hui il reste ~1,6-2 s figé (première image : ombres et effets
  compilés d'un bloc, Firefox n'a pas la compilation parallèle) + le fondu.
  Pistes : préparer les matériaux d'ombre et les passes d'effets pendant
  l'accueil (sans dessiner hors de la boucle : ça a déjà figé la page),
  raccourcir le délai `enter(750)` et le fondu.

**Plan proposé (à valider)** : une seule base de code, deux éditions, pour que
`main` et `inga-lele-dev` gardent le même code :
- `npm run dev` → PROTOTYPE (tout, comme aujourd'hui) ;
- `npm run build` → PUBLIC (ce que le NAS construit depuis `main`) ;
- `npm run dev:public` pour tester l'édition publique en local ;
- un drapeau `PUBLIC` (variable d'env. Vite `VITE_INGA_EDITION`) qui coupe
  les commandes/menus ET évite de construire ce qui n'est pas la galerie
  (fumée 3D + worker FFT, monde de l'atelier `labWorld`, domaine béton,
  armes, mannequin…) → chargement plus rapide ; retirer les pages /plants/
  des entrées de `vite.config.js` en public.

Repérage déjà fait (src/main.js, numéros de ligne au 4 décembre) — gestionnaires
de touches : F brouillard (~1202), T troisième personne (~6068, ~9992),
outils 1-9 (~7281), béton P/R/1-9 (~9139), E/Échap/F2/G (~10156), X créatif
et CREATIVE_KEYS (~11123-11142), Tab sélecteur (~11324), menu Échap
(~11658, `openMenu`), entrée directe `/?station` (~12320).

Aussi à faire : Léandre redémarre VS Code (l'aperçu intégré tournait sans
carte graphique → rendu logiciel, tout le PC ramait ; dans Firefox c'est
fluide).

## Fluidité (session du 4 décembre 2026)

Mesuré sur la RTX 3060 Ti (Firefox, 1600×900) : la galerie tombait à 12 i/s
en ÉLEVÉ. Causes et corrections :
- 13 projecteurs des néons refaisaient leur ombre (rendu complet de la scène)
  à chaque image, même de jour : ombres figées, rafraîchies une à la fois et
  seulement néons allumés (`neonShadowLights`, main.js).
- Plantes suspendues : un seul objet géant jamais écarté hors champ, feuilles
  de 32 triangles → cases de 4 m (9 m en LÉGER) qui se masquent hors champ,
  feuilles 8 triangles, perles 20, tiges 3 facettes (hangingPlants.js).
- Roches scannées des îles : 65-110 k triangles chacune → simplifiées à 5 k au
  chargement (meshoptimizer, scanRocks.js) ; boulder_01 (non simplifiable)
  remplacé sur les îles.
- SSR : la passe « métal » redessinait toute la scène pour le seul sol, et le
  GTAO refaisait les normales du SSR → supprimés (réutilisation).
- LÉGER : buissons/arbres des montagnes et touffes des lianes allégés.
- Délestage automatique (adaptResolution) : résolution au minimum et < 40 i/s
  → coupe GTAO, brouillard, bloom, SMAA, puis espace les ombres ; retient un
  cran de qualité plus bas pour la visite suivante (`inga-quality-auto`).
- Les ordinateurs démarrent en MOYEN (ÉLEVÉ dans le menu).
Résultat : ÉLEVÉ ~30-38 i/s, MOYEN et LÉGER 60 i/s (plafond de l'écran).
Reste lourd en ÉLEVÉ : les plantes suspendues (~1 M triangles par passe) et
~1 000 appels de dessin (fusionner les petits objets statiques de la galerie).
À vérifier sur un vrai téléphone.

Aussi : orbe blanche devant la caméra retirée ; marche plus rapide et coulée,
balancement de tête, saut plané (JUMP_V, FLOAT_FALL) ; joystick téléphone
refait (tap bref = saut, poussé au bout = pas pressé).

## Le plan « lumière » en cours

Proposé après une recherche (ombres, textures en relief, ciel, AO) et validé :

1. **Ciel et lumière unifiés** — FAIT : temps du monde (`src/worldTime.js`),
   ciel, lune, géante gazeuse (`src/sky.js`), ambiance recalculée depuis le
   ciel, exposition, néons, tableau de bord Échap → MONDE.
2. **Meilleures ombres** — FAIT (session du 21-22 novembre) :
   - ombres du soleil à pénombre variable **PCSS** en MOYEN/ÉLEVÉ (bloc
     « Ombres du soleil à pénombre variable » en haut de `src/main.js`,
     injecté dans `THREE.ShaderChunk.shadowmap_pars_fragment` ; réglages :
     `PCSS_SOFT`, `PCSS_SEARCH`, nombre d'échantillons) ; LÉGER garde le PCF ;
   - **micro-ombres** des trous de banche (croissant d'ombre selon le soleil)
     dans `src/beton.js` (BT_Q > 0) ;
   - reste possible : cadrer plus serré la caméra d'ombre (`setSunRig`).
3. **Textures vraiment en 3D** (COMPLET seulement) : parallax occlusion
   mapping avec auto-ombrage à partir des cartes de hauteur des bétons
   (ambientCG fournit `Displacement`) ; limites : silhouette plate, ombres
   portées et AO ne suivent pas le relief.
4. **Occlusion ambiante N8AO** à la place de GTAO (mode demi-résolution,
   plus léger sur le Mac Intel) — à mesurer sur les deux machines.
5. Plus tard : **lightmaps précalculées dans Blender** quand l'architecture
   sera figée.

## À vérifier sur une vraie carte graphique

Les tests de cette session ont été faits en rendu logiciel (Brave headless) :
- l'effet réel des néons la nuit et leur amorçage ;
- la luminosité de nuit (curseurs « Adaptation de l'œil », « Intensité des
  néons » dans MONDE) et du sol (« Reflets » dans BÉTON, touche P) ;
- la fluidité réelle sur le MacBook Pro Intel (qualité LÉGER) et sur le PC
  puissant (COMPLET) — le compteur d'images par seconde est en haut à droite.
- le coût des plantes suspendues (beaucoup d'instances) en MOYEN/ÉLEVÉ et
  sur téléphone ; si besoin, baisser `dens` dans HANG_ANCHORS (main.js).

## Repères

- Domaines (Tab) : GALERIE, ÎLES FLOTTANTES, FUMÉE, BÉTON, ATELIER, PLANTES.
- Galerie : création en pause (`CREATIVE_PAUSED` dans `src/main.js`).
- BÉTON : arrivée en avatar, X construire (`src/craft.js`), P réglages
  (`src/beton.js`), qualité LÉGER / MOYEN / COMPLET.
- T dans les domaines : marcher avec l'avatar.
- Téléphone : écran épuré, joystick sous le pouce, caméra automatique.

### Galerie principale agrandie, œuvres réparties (21 décembre 2026, soir)
- Salle : `HALL.x` 18.5 (≈ 37 m de large), `HALL.north` 30.4 (≈ 35 m de
  profondeur). Les murs utiles vont de z ≈ 0,5 à z ≈ 29 (avant : couloirs au
  sud).
- Accrochage actuel (`src/oeuvres.json`, champ `z`) : ouest n117 à 7,5 et
  img-0866 à 22,5 ; est dondotto à 14,5.
- Places prévues pour au moins 5 nouvelles œuvres (≈ 7 m entre centres pour
  un format de 3,6 m) : OUEST z ≈ 15 et 28 ; EST z ≈ 4, 24 et 28 (dondotto
  fait 7,6 m de large : 10,7 → 18,3). Il suffit d'ajouter l'entrée avec
  `mur` et `z` dans `oeuvres.json`.
- Dalle de chaque œuvre (workZone) : 1,9 à 3,4 m de large × 1,7 m, joint
  creusé lumineux (shader `zoneGlowMat`).
- Mousse du salon : commence à ≈ 5,5 m du mur ouest (`LOUNGE.x0`), pour
  laisser les dalles sur le béton.
- Dalles (workZone) : à 3,6–6 m du mur, 1,9–3,4 × 1,7 m. Fente VRAIMENT en
  3D : un anneau « perce » la profondeur du sol (`zonePunchMat`, gl_FragDepth
  = 1), puis la boîte ouverte de la fente s'y dessine (`zoneTrenchMat`). Le
  néon est caché sous la dalle : seule sa lumière sur les tranches se voit
  (démarcation discrète). Réglages : ZG_G (largeur), ZG_D (profondeur),
  ZG_S (épaisseur de la dalle).
- Chaussons : pieds ancrés au sol qui se lèvent en arc un après l'autre,
  ombre de contact sous chacun (le halo bleu de l'antenne est éteint quand
  ils sont visibles). Mousse : à ≈ 8,5 m du mur ouest.

### Ruisseaux en fumée (21 décembre 2026, nuit)
- Toute l'eau des ruisseaux est remplacée par de la FUMÉE (`src/smokeFlow.js`,
  `SMOKE_STREAMS = true` dans main.js) : canal du hall (elle tourne autour de
  la salle), ruisseau de l'entrée (vers le hall), ruisseaux des couloirs (vers
  les salles), rigoles des salles (de la porte vers le bassin).
- Bassins des deux salles = piscines de fumée (pleines à ras bord, tournent
  lentement). Aux becs, la fumée passe la lèvre et tombe (parabole).
- Salle est : la colonne de fumée qui tombait du plafond a été RETIRÉE
  (22 déc., à la demande de Léandre) — seules les piscines de fumée restent.
  (`SMOKE.column` existe toujours dans smokeFlow.js si on la veut ailleurs.)
- Poissons et feuilles flottantes retirés, reflets dansants (caustiques)
  coupés. Fumée EN VOLUME (`SMOKE.volume` / `SMOKE.column`) : une boîte par
  ruisseau / piscine, lancer de rayons dans un bruit 3D (texture 32³) emporté
  par le courant — 8 pas (téléphone), 12 (MOYEN), 16 (ÉLEVÉ), une seule
  couche à l'écran. `SMOKE.lum` suit le jour et la nuit. L'ancien simulateur GPU (smoke3d.js) reste pour la page Liane.
- Restent en eau : les deux bassins de la terrasse (au bord de la baie).

### Lumières — bilan après l'agrandissement (21 décembre 2026, nuit)
- Fentes du plafond (`sunBars`) : elles s'arrêtaient à z = 16,6 (ancienne
  salle) → toute la moitié nord n'avait plus de jour. Elles couvrent
  maintenant jusqu'à `HALL.north − 1,6`, et vont presque jusqu'aux murs
  (~0,45 m) : le soleil vient glisser sur les murs et les tableaux selon
  l'heure (les lianes restent au milieu, jamais devant les toiles).
- Ombre du soleil : cadre FIXE pensé pour l'ancienne salle → remplacé par
  `fitSunShadow()`, recalculé à chaque image pour la direction du soleil
  (boîte de la salle + terrasse, ou de la salle papier / est quand on y est).
- Spots des œuvres : le jour, ils portent la lumière NATURELLE (couleur du
  ciel, plus forte et dorée sur le mur tourné vers le soleil) ; les spots
  chauds ne montent qu'avec le soir, plus doux qu'avant (`warmK`).
- Bassins de la terrasse en fumée ; filets d'eau des rochers retirés.
- Soleil adouci (×0,48) et sol moins brillant (clearcoat ×0,7, rugosité 0,5) :
  les bandes de soleil sur le béton ne brûlent plus au blanc.

### Session du 23 décembre 2026 (fin) — mains RETIRÉES, toiles encastrées
- Léandre n'aime pas les mains : retirées de `oeuvres.json` (plus de champ
  `mains`). Le code (`handSculpt.js`, `concreteHands`) reste, inactif.
- Toiles des murs est/ouest ENCASTRÉES : `ART_NICHES` (main.js) creuse dans
  le mur latéral une niche = toile + 6 cm de jour tout autour (`NICHE_JOUR`),
  la face de la toile 1,5 cm en retrait (`NICHE_RETRAIT`). Le mur est
  découpé en blocs (`sideWall`) ; pas de trous de banche dans/près des niches.
  `artDims(o)` donne taille, épaisseur, hauteur du centre (partagé).

### Session du 23 décembre 2026 (nuit, suite) — mains affinées, toiles posées dedans
- Doigts affinés et effilés (`slimFingers` : chaque sommet ramené vers l'axe
  de sa phalange, k = 0,78, rien à la jointure, plus fin vers le bout).
- Avant-bras refait (`addForearm`) : il part des sommets mêmes du bord coupé
  du poignet (aucune couture), devient ovale, s'élargit vers le coude.
- Nouvelle pose `cradle` (porter) : paume vers le haut, avant-bras qui SORT
  DU MUR, la toile posée au milieu de la paume (elle s'y enfonce de 4 mm :
  plus d'écart), doigts qui se relèvent devant. gris-blanc et jaune-bleu :
  deux mains (t 0,27 / 0,73, pouces vers l'extérieur).
- Les toiles tenues par des mains s'écartent du mur (`handStandoff` :
  l'avant-bras visible = ARM_OUT × échelle, ≈ 27 cm) ; posées dessous, elles
  PENCHENT, le haut appuyé contre le mur (`lean`). Le visage (deux mains qui
  agrippent les côtés) est décollé de ~33 cm : on voit les bras sortir du mur.

### Session du 23 décembre 2026 (nuit) — mains de béton en vraie 3D
- Les corps « photo » (silhouettes gonflées, puis profondeur Depth Anything)
  ne plaisaient pas : REMPLACÉS par de vraies mains 3D sculptées en béton
  (`src/handSculpt.js`). Modèle : « generic-hand » de WebXR (Meta, licence
  MIT, `public/assets/galerie/mains/`). Ses articulations ne sont PAS
  chaînées (toutes filles de l'armature) : cinématique maison (plier une
  phalange fait tourner toutes les suivantes autour de sa charnière).
  Pose → forme figée → affinée (féminine : −10 % largeur, −12 % épaisseur) →
  coupe au poignet → subdivision de Loop (2 niveaux, 1 sur téléphone) →
  avant-bras (fût ovale le long d'un chemin, courbé pour rentrer dans le mur).
  Béton poreux généré (texture + relief), projection triplanaire.
- `oeuvres.json` → `mains: [{ pose: 'grip' | 'lift', bord, t, dir }]` :
  visage = deux mains qui agrippent les côtés ; gris-blanc = deux mains
  debout qui portent le bas de la toile ; jaune-bleu = une main dessous.
  Page de test locale (non versionnée) : `handtest.html` → `show(pose, opts, vue)`.
- À savoir : à l'échelle des toiles (× 3,6), une main fait ~65 cm : elle doit
  rester parallèle au mur (sinon elle plonge dedans) — d'où les poses.

### Session du 23 décembre 2026 (suite) — domaines retirés, salles fluides
- DOMAINES RETIRÉS (Léandre, pour la fluidité) : ÎLES FLOTTANTES (l'atelier
  reste vide, rien construit au chargement) et PLANTES (plus de lien) ne sont
  plus dans le sélecteur ni le menu. TOUT LE CODE est gardé dans la branche
  `sauvegarde-domaines` (poussée sur GitHub) — pour reprendre ces idées.
- Salles et couloirs : les gros blocages (jusqu'à 2 s) venaient des
  changements de résolution (chaque changement réalloue toutes les images
  intermédiaires) : au plus un changement toutes les 4 s (sauf < 20 i/s) ;
  détail devant une œuvre après 1,2 s d'arrêt, relâché après 0,8 s de
  marche. Panorama lointain : une face toutes les 5 images hors ÉLEVÉ.
  Marche dans les salles : p95 ≈ 22 ms, plus de pics (sauf le 1er geste :
  création du contexte audio).

### Session du 23 décembre 2026 — couleurs fidèles, à-coups, corps qui tiennent les toiles
- Toiles FIDÈLES (Léandre : un acheteur doit voir les vraies couleurs) :
  `artTrue` — l'éclairage ne change que la luminosité (la couleur de la
  photo × l'intensité reçue, comprimée), pas de courbe ACES, plus de carte
  d'ombre ni de brillance, relief des normales à 0,32.
- À-coups (pics de 100 à 700 ms) : (1) transparents double face dessinés en 2
  passes avec recompilation à chaque objet → `forceSinglePass` ; (2) matériaux
  partagés avec des réglages d'ombre différents → `unifyMaterialFlags()`
  (avant la compilation, puis toutes les 240 images) ; (3) textures envoyées
  à la carte graphique pendant le chargement (`renderer.initTexture`) ; (4)
  son : boucles de bruit courtes, écho posé 1,5 s après ; (5) fenêtre de
  phase simulée seulement à moins de 22 m. Marche dans le hall : p95 ≈ 40 ms,
  plus de pics (sauf le 1er geste — le son — et l'arrivée d'îles proches).
- CORPS qui sortent du mur et tiennent les toiles (gris-blanc : main + bras +
  robe ; visage : deux mains + robe ; jaune-bleu : la main dessous) :
  `A.body` (outils/oeuvres) découpe la silhouette dans le repère de la toile
  et la « gonfle » (profil circulaire selon la largeur) → corps.webp,
  corps-h.jpg, corps-n.jpg ; `bodySurface` dans main.js (surface maillée au
  mur, LOD, ombre portée) ; la toile monte pour que le corps s'arrête au sol.
  `corps` (u0..v1) dans oeuvres.json.

### Session du 22 décembre 2026 (fin de nuit) — fluidité du hall, œuvres en relief, 3 nouvelles œuvres
- Fluidité (MOYEN) : plantes suspendues allégées (`createHangingPlants({ mid })` :
  60 % des tiges, feuilles à 4 triangles, cases de 7 m, touffes à plus de
  26 m non dessinées via `hangingPlants.cull`) ; dedans, îles en direct
  seulement à moins de 45 m (`NEAR_IN`). Mesuré 60 → 27 ms dans le hall
  (navigateur de test ; mesures bruitées). Au plus 2 spots par œuvre (chaque
  lumière pèse sur tous les pixels).
- ŒUVRES EN RELIEF 3D : face avant = surface maillée déplacée par
  `hauteur.jpg` (`artSurface` : LOD 3 niveaux ; `ART_SEG` 460 / 300 / 200
  selon ÉLEVÉ / MOYEN / téléphone-LÉGER ; amplitude 1,2 % de la hauteur ×
  `relief`). relief / ombre / brillance recalculés pour les 7 œuvres depuis la
  même hauteur. Outil : `outils/oeuvres/` (voir LISEZ-MOI).
- 3 nouvelles œuvres (photos de Léandre, mains effacées) : `gris-blanc`
  (ouest z 15), `visage` (est z 4,2), `jaune-bleu` (est z 24,6). Titres,
  dimensions, technique, année À CONFIRMER (oeuvres.json). Bancs : un par
  œuvre, fusionnés quand deux œuvres se font face (< 3,5 m).

### Session du 22 décembre 2026 (nuit) — deux ruisseaux, bassins, fumée fluide
- DEUX ruisseaux de fumée dans l'entrée et dans chaque couloir, un contre
  chaque mur (à la place des lueurs au pied du mur). Entrée : le dépôt
  (banc, plateau, bol, caillebotis, chaussons) avancé de 1 m devant le second
  ruisseau ; l'étagère à serviettes reste au mur, au-dessus de la fumée.
- Salles (choix de Léandre) : les deux ruisseaux LONGENT LES MURS —
  le long du mur d'entrée jusqu'à l'angle, le long du mur latéral jusqu'à
  hauteur du bassin, puis traversée vers le bassin où chacun plonge par son
  côté (bec). `roomStreamLayout({ zIns, Z0, Z1, ... })` : 3 rigoles par
  ruisseau, une dalle-pont sur chaque traversée ; courant : `roomChanFlow`.
  Bassin cadré par une margelle de béton nette (d'équerre), la mousse s'en
  écarte. Salle papier : la 5e dalle (vide) déplacée à u = 14,4 (elle
  barrait la traversée sud) ; salle est : socle à vases à X0 + 13,5.
  Tests : `node --test tests/` (11 OK). Les rigoles sont praticables.
- Galerie agrandie : un banc en face de chaque œuvre des murs est/ouest
  (tiré de oeuvres.json, le livre sur celui de Dondotto) ; jardinières
  suspendues réparties sur toute la longueur (7). Entrée : sol jusqu'au
  canal, dessous fermé, petit pont d'un seul tablier.
- Fumée : grain de tramage fixe (plus de scintillement), formes qui se
  transforment en coulant, 10/16/20 pas, sillage à 12 tourbillons qui
  naissent et meurent en douceur ; plus de « gros rectangles » quand on
  marche dedans (dessus effiloché, bords des bassins arrondis au-dessus du
  sol, le bourrelet ne monte plus au plafond de la boîte).

### Session du 22 décembre 2026 (soir) — mousse, murs, fumée vivante, dehors
- **Mousse** : la lisière côté mur (ouest, à droite en entrant) fait
  maintenant des langues et des baies comme côté allée (`loungeWestX`, sans
  approcher des dalles). Plus d'escalier au bord : hors de la mousse, la
  nappe plonge en continu avec la distance signée à la lisière
  (`loungeSD`), le bord est donc interpolé entre les sommets. Même chose
  pour les îlots de mousse des salles (forme plus organique). Mousse des
  rochers (`addMossCap`) : grain continu au lieu d'un bruit en cases (les
  « petits rectangles »).
- **Trous de banche** : box() pose sur chaque face son rectangle
  (`aBtFace`) ; un trou n'est dessiné que tout entier dans une face d'au
  moins 1,2 m, à 12 cm des bords (plus de trous coupés par un angle ou une
  ouverture, ni sur les tablettes, margelles, poutres, lèvres).
- **La fumée réagit au visiteur** (comme le corps du domaine FUMÉE, mais
  sans simulation) : `SMOKE.body(pieds, dt)` à chaque image ; dans chaque
  boîte, la fumée s'écarte autour des jambes (creux + bourrelet), est
  entraînée dans le sens de la marche, et 6 tourbillons alternés restent
  dans le sillage (~2 s).
- **Tous les ruisseaux sont praticables** : canaux du hall (−0,56 m),
  ruisseau des couloirs (−0,44 m), rigoles des salles (−0,47 m), bassins,
  ruisseau de l'entrée ; on en ressort par la règle du pas (0,78 m depuis
  l'eau).
- **Dehors (MOYEN / LÉGER)** : le panorama lointain n'était refait qu'à
  ~3 i/s → chutes de fumée saccadées et îles proches qui sautaient en
  marchant. Les chutes (`userData.farLive`) et les îles à moins de 110 m
  (téléphone) / 170 m (ordinateur) sont maintenant dessinées en direct.
- **Mesuré, PAS corrigé** : le hall lui-même est lourd en MOYEN (≈ 900–1100
  appels de dessin, 2,4–3,3 M triangles, surtout des milliers de feuilles
  en instances — plantes suspendues, végétation) ; ~20 i/s dans le
  navigateur de test en regardant la galerie depuis la terrasse, déjà le
  cas avant cette session. Chantier d'optimisation à faire (LOD / culling
  des feuilles, fusion des petits objets).

## À FAIRE — bugs connus et améliorations (note du 21 décembre 2026, fin de session)

### Bugs à corriger
- **Ruisseaux de fumée** (signalés, « on gérera plus tard ») : à revoir en
  détail. Pistes :
  - jonctions entre les boîtes de fumée (angles du canal, T des salles) :
    coutures visibles, courant qui change d'un coup ;
  - ponts au-dessus du canal : la fumée doit passer dessous proprement ;
  - chutes aux becs (`spillFall`) encore en nappe plate, pas en volume ;
  - sons de l'eau (clapotis, pas dans l'eau, bulles) toujours actifs alors
    qu'il n'y a plus d'eau → à remplacer par un souffle sourd ou à couper ;
  - vérifier la fumée sur iPhone (fluidité, rendu à 8 pas).
- **Miroir / passage secret** : fait sur le PC NixOS, JAMAIS poussé. À pousser
  dès que possible (`git push origin HEAD:inga-lele-dev`) puis fusionner avec
  tout ce qui a été fait depuis (salle agrandie, dalles, fumée…).
- **iPhone, regard bloqué au pouce droit** : corrigé par précaution (un
  nouveau pouce reprend la main), non vérifié sur un vrai iPhone.
- **Galerie agrandie** : contrôler les recoins (couloirs, jonction avec les
  salles, terrasse, îles autour) ; objets du monde JSON (éditeur F2) placés
  pour l'ancienne taille, peut-être à replacer.
- **Nuit** : les projecteurs au sol avec ombres (qualité ÉLEVÉ) alourdissent
  le rendu ; vérifier la fluidité de nuit.
- **Spots des œuvres** : vérifier qu'aucun spot ne tombe sur une lame de
  lumière ou une liane (avec les nouvelles fentes près des murs).

### Améliorations prévues
- **Œuvres** : au moins 5 nouvelles à accrocher (places prévues : ouest
  z ≈ 15 et 28 ; est z ≈ 4, 24 et 28 — voir plus haut). Le cartel et la
  loupe sont désactivés (`CARTEL_ON = false`) : à refaire proprement
  (surtout sur téléphone, sans masquer la toile).
- **Dalles devant les œuvres** : propositions faites, à choisir — lumière qui
  respire, dalle qui s'enfonce sous le pas, numéro gravé, lumière à la
  couleur de l'œuvre, chemin de dalles entre les œuvres, dalle de mousse.
- **Fumée** : (la réaction au passage du visiteur est faite, 22 décembre)
  reprendre davantage le domaine FUMÉE (smoke3d.js, simulation GPU) en
  qualité ÉLEVÉ sur ordinateur — fumée qui coule le long des murs ; garder
  la version légère sur téléphone.
- **Fluidité du hall** (MOYEN) : voir la mesure du 22 décembre au-dessus.
- **Lumière** : régler finement à l'œil sur le vrai matériel (soleil ×0,48,
  spots de jour / soir), éventuellement une lumière de jour un peu plus
  présente sur les toiles du mur à l'ombre.
- **Chaussons** : pas encore vus sur téléphone ; peut-être un léger bruit de
  pas feutré synchronisé avec chaque pied posé.
- **Aide à l'arrivée** : vérifier sur iPhone que le voile s'envole bien en
  sortant de l'entrée.
