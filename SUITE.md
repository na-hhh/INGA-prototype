# Suite du travail — note pour la prochaine session

Dernière session : 22 novembre 2026. Prochaine étape : la 3 (textures en relief). Aussi fait depuis : néons au sol en rubans de lumière, poussière dans les rayons, archipel aléatoire, oiseaux, brouillard des îles, boule du temps, balcon, plantes suspendues qui poussent jusqu'aux fleurs (voir README). Branche de travail : `inga-lele-dev`
(poussée aussi sur `main`). Le site public (inga-proto.art) est servi par le
NAS d'une amie : il ne se met à jour que lorsqu'elle le reconstruit depuis
`main` (l'action GitHub « Deploy » échoue faute de secrets Tailscale).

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
