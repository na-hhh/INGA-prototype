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

## Scanner le vrai relief d'une toile

Le scan par photométrie (série de photos, lampe rasante qui tourne) vit à
part, dans l'atelier de scan : branche `atelier-scan` (dossier
`~/projets/INGA-atelier-scan`, `npm start`). Il produit un fichier fini
`<id>.oeuvre.zip` à installer dans la galerie. La galerie lit `"scan": true`
dans `src/oeuvres.json` (normales mesurées à pleine force).
