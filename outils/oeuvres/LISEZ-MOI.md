# Préparer une œuvre pour la galerie

Tout se fait dans un navigateur (pas besoin de Python ni d'ImageMagick).

1. Mettre la photo détourée (PNG, fond transparent) dans `outils/oeuvres/in/<id>.png`.
2. `node outils/oeuvres/srv.mjs` (sert le dossier sur http://localhost:5199,
   reçoit les images produites dans `outils/oeuvres/out/`).
3. Ouvrir http://localhost:5199/index.html, puis dans la console :
   ```js
   const id = A.imgData(await A.load('/in/<id>.png'));
   const c = A.corners(id);                 // coins de la toile (droites robustes)
   // largeur / hauteur moyennes des bords → taille redressée
   const r = A.rectify(id, [c.tl, c.tr, c.br, c.bl], W, H);
   // une main sur la toile : A.offsetFill(r, x0, y0, x1, y1, dx, dy)
   // (recopie la peinture décalée de dx, dy ; teinte ajustée, bords fondus)
   // → enregistrer couleur.jpg (pleine déf.) et couleur-m.jpg (1 536 px)
   await A.maps(imageData2048, '<id>/');  // hauteur, relief, ombre, brillance
   ```
4. Copier `out/<id>/*` dans `public/assets/oeuvres/<id>/`, écrire `meta.json`
   (`px`, `aspect`, `detail` = point le plus riche, `wall`, `gain`) et ajouter
   l'œuvre dans `src/oeuvres.json` (mur, z, hauteur_m, relief).

Cartes : `hauteur.jpg` (1 024 px) soulève vraiment la toile (déplacement,
amplitude 1,2 % de la hauteur affichée × `relief`) ; `relief.jpg` (normales),
`ombre.jpg` (creux) et `brillance.jpg` viennent de la même hauteur.

## Scanner le vrai relief d'une toile (photométrie)

La hauteur tirée d'UNE photo (ci-dessus) est devinée d'après les couleurs.
Pour le vrai relief de la matière (empâtements, coups de couteau, zones
grattées), on le mesure sur les ombres d'une série de photos.

**Les photos**
- Appareil ou téléphone **fixe sur un pied**, face à la toile (à peu près
  perpendiculaire), pièce dans le noir, ni zoom ni flash.
- **6 à 8 photos**, en déplaçant **seulement une lampe** (une lampe de poche
  ou une baladeuse suffit) : à droite, en haut à droite, en haut, en haut à
  gauche, à gauche, en bas à gauche, en bas, en bas à droite. Lampe
  **rasante** : 20 à 30° au-dessus du plan de la toile, à 1–2 m.
- Rien d'autre ne bouge entre les photos ; si possible, mise au point et
  exposition bloquées (appui long sur l'écran d'un téléphone).

**Le calcul**
1. `node outils/oeuvres/srv.mjs`, puis ouvrir http://localhost:5199/scan.html.
2. Identifiant, largeur et hauteur en cm, hauteur de la lampe (25° par défaut).
3. Choisir les photos, cliquer les 4 coins de la toile (haut gauche, haut
   droit, bas droit, bas gauche), « Redresser les photos ».
4. Vérifier le côté de la lampe deviné pour chaque photo (corriger au besoin),
   « Calculer le relief » : regarder les aperçus (la lampe virtuelle doit
   faire ressortir la matière comme en vrai).
5. « Enregistrer » : `out/<id>/` reçoit `hauteur`, `relief` (les normales
   mesurées), `ombre`, `brillance` (+ `couleur` si coché) et `scan.json`.
   Les copier dans `public/assets/oeuvres/<id>/`.
6. Dans `src/oeuvres.json`, pour l'œuvre : `"scan": true` et la valeur
   `"relief"` proposée par l'outil — la galerie montre alors la vraie
   épaisseur de la peinture, à l'échelle de la toile.

Le calcul (`photometrie-core.js`, testé dans `tests/photometrie.test.mjs`) :
chaque photo est divisée par sa version floue (chute de lumière de la lampe
proche, vignettage), les normales sont résolues par moindres carrés (la plus
sombre et la plus claire des prises écartées en chaque point : ombres
portées, reflets), les pentes très lentes retirées (toile bombée), puis la
hauteur est intégrée d'un coup par FFT (Frankot–Chellappa).
